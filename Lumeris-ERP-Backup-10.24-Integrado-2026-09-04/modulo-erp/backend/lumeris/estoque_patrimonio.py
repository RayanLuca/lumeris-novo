"""Bloco Estoque – Patrimônio (4/12/2026): ferramentas e outros bens que não são estoque de obra.

- Ficam fora do valor do estoque, do giro e da curva ABC; não saem por requisição.
- Depreciação linear pela vida útil (meses, padrão 60 = 20% ao ano) a partir da data de aquisição. Sem data gravada,
  vale a primeira entrada do produto; sem entrada, a primeira movimentação; sem nada, hoje.
- Base da depreciação = o que está no patrimônio hoje (saldo × custo médio). É controle gerencial: a depreciação
  contábil continua a informada pelo contador em Parâmetros (lr_depreciacao_mensal), para não contar duas vezes.
- Sugestões: produtos de material de obra com nome de ferramenta, para o usuário confirmar antes de mover.
"""
from __future__ import annotations

import datetime as dt
import re

from . import db
from .estoque_base import TIPOS, VIDA_UTIL_PADRAO, _norm, itens, tipo_de

PALAVRAS_FERRAMENTA = re.compile(
    r"FURADEIRA|PARAFUSADEIRA|ESMERILHADEIRA|LIXADEIRA|\bSERRA\b|SERRA (MARMORE|CIRCULAR|COPO|TICO)|ESCADA|ALICATE|"
    r"CHAVE (DE |FENDA|PHILIPS|PHILLIPS|BOCA|ALLEN|CATRACA|COMBINADA|ESTRELA|TORX)|MARTELO|MARRETA|TRENA|MULTIMETRO|"
    r"AMPERIMETRO|MEGOMETRO|TERROMETRO|\bNIVEL\b|CRIMPADOR|TORQUIMETRO|FERRAMENTA|SOPRADOR|PE DE CABRA|CARRINHO DE MAO|"
    r"ANDAIME|EXTENSAO|LANTERNA|MALETA|COMPRESSOR|GERADOR|MAQUINA DE SOLDA|PISTOLA|DECAPADOR|TALHA|MACACO|NOTEBOOK|"
    r"CAMERA TERMICA|DRONE")
NAO_FERRAMENTA = re.compile(r"PRENSA CABO|SECCIONADORA|DISJUNTOR|MODULO|INVERSOR")


def _meses_entre(a: dt.date, b: dt.date) -> int:
    """Meses inteiros completos de a até b (a compra de 10/03 deprecia o primeiro mês em 10/04)."""
    m = (b.year - a.year) * 12 + (b.month - a.month)
    return max(0, m - (1 if b.day < a.day else 0))


def _inicio(con) -> dict:
    out = {}
    for r in con.execute("SELECT item_id, MIN(data) d FROM estoque_entradas GROUP BY item_id"):
        out[r["item_id"]] = r["d"]
    for r in con.execute("SELECT item_id, MIN(data) d FROM estoque_saidas GROUP BY item_id"):
        out.setdefault(r["item_id"], r["d"])
    return out


def listar(con, hoje=None) -> dict:
    hoje = hoje or dt.date.today()
    ini = _inicio(con)
    linhas = []
    for it in itens(con):
        if it["tipo"] != "PATRIMONIO":
            continue
        vida = int(it.get("vida_util_meses") or VIDA_UTIL_PADRAO)
        aq = it.get("aquisicao") or ini.get(it["id"]) or hoje.isoformat()
        try:
            d0 = dt.date.fromisoformat(str(aq)[:10])
        except ValueError:
            d0 = hoje
        base = round(it["valor"], 2)
        mensal = round(base / vida, 2) if vida else 0.0
        meses = min(vida, _meses_entre(d0, hoje))
        acum = round(min(base, mensal * meses), 2)
        fim_m = d0.month - 1 + vida
        linhas.append({"id": it["id"], "codigo": it["codigo"], "nome": it["nome"], "categoria": it["categoria"], "saldo": it["saldo"],
                       "custo_medio": it["custo_medio"], "valor": base, "aquisicao": d0.isoformat(), "aquisicao_gravada": bool(it.get("aquisicao")),
                       "vida_util_meses": vida, "meses": meses, "depreciacao_mensal": mensal if meses < vida else 0.0,
                       "depreciacao_acumulada": acum, "valor_liquido": round(base - acum, 2),
                       "fim": dt.date(d0.year + fim_m // 12, fim_m % 12 + 1, 1).isoformat()[:7], "ativo": it["ativo"]})
    linhas.sort(key=lambda x: -x["valor"])
    soma = lambda k: round(sum(x[k] for x in linhas), 2)
    return {"linhas": linhas, "valor": soma("valor"), "depreciacao_acumulada": soma("depreciacao_acumulada"),
            "valor_liquido": soma("valor_liquido"), "depreciacao_mes": soma("depreciacao_mensal"), "vida_padrao": VIDA_UTIL_PADRAO}


def sugestoes(con) -> list:
    """Produtos ainda como estoque de obra com nome de ferramenta (o usuário confirma antes de mover)."""
    out = []
    for it in itens(con):
        n = _norm(it["nome"])
        if it["ativo"] != 0 and tipo_de(it) == "MATERIAL" and PALAVRAS_FERRAMENTA.search(n) and not NAO_FERRAMENTA.search(n):
            out.append({"id": it["id"], "codigo": it["codigo"], "nome": it["nome"], "categoria": it["categoria"],
                        "saldo": it["saldo"], "valor": it["valor"]})
    return sorted(out, key=lambda x: -x["valor"])


def mover(con, ids, tipo) -> int:
    """Muda o tipo de vários produtos de uma vez (eles passam para a aba da nova finalidade)."""
    tipo = str(tipo or "").strip().upper()
    if tipo not in TIPOS:
        raise ValueError("Tipo do produto inválido.")
    ids = [int(x) for x in ids or [] if str(x).strip().isdigit()]
    if not ids:
        raise ValueError("Marque pelo menos um produto.")
    with db.WRITE_LOCK:
        n = con.execute(f"UPDATE estoque_itens SET tipo=? WHERE id IN ({','.join('?' * len(ids))})", [tipo, *ids]).rowcount
        con.commit()
    return n
