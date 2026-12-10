"""Bloco Estoque – peças comuns: constantes (abas de projeto, centros de ajuste e perdas, dias de consumo), normalização
de texto (MAIÚSCULAS, sem acento), ID do projeto no texto, data/hora, custo médio do dia e o saldo de cada item.
Separado do estoque.py em 16/11/2026 sem mudar comportamento; o estoque.py continua oferecendo todos estes nomes."""
from __future__ import annotations

import datetime as dt
import re
import unicodedata

from .util import num, parse_date

PROJ_TABS = ("instalacao", "manutencao")

ROTULO_TAB = {"instalacao": "Instalação", "manutencao": "Manutenção"}

# Tipo do produto (4/12/2026): só MATERIAL (estoque de obra) entra no valor do estoque, no giro e na curva ABC.
# USO_INTERNO (copa, limpeza, EPI, uniforme…) sai por retirada com centro de custo e linha da DRE; PATRIMONIO
# (ferramentas) não sai por requisição e só deprecia. Sem tipo gravado = pela categoria.
TIPOS = ("MATERIAL", "USO_INTERNO", "PATRIMONIO")
VIDA_UTIL_PADRAO = 60                                    # meses (ferramentas: 20% ao ano)
CATEGORIAS_USO_INTERNO = {"EPI", "UNIFORME", "LIMPEZA", "COPA", "MATERIAL ESCRITORIO", "CARRO"}


def tipo_padrao(categoria) -> str:
    return "USO_INTERNO" if _norm(categoria) in CATEGORIAS_USO_INTERNO else "MATERIAL"


def tipo_de(item) -> str:
    """Tipo gravado; sem tipo, o da categoria (EPI, uniforme, limpeza, copa, escritório e carro = uso interno)."""
    t = item["tipo"] if "tipo" in item.keys() else None
    if t == "FERRAMENTA":
        t = "PATRIMONIO"
    return t or tipo_padrao(item["categoria"] if "categoria" in item.keys() else None)


def de_giro(item) -> bool:
    return tipo_de(item) == "MATERIAL"


def _norm(s) -> str:
    s = unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode()
    return re.sub(r"\s+", " ", s).strip().upper()


def _chave_id(s):
    """'IE 1251-07-26- Salvador' -> ('IE', 1251, '07', '26'); None se não tiver um ID de projeto."""
    m = re.match(r"([A-Z]+)\s*-?\s*0*(\d+)\s*-\s*(\d{1,2})\s*-\s*(\d{2})", _norm(s))
    return (m.group(1), int(m.group(2)), m.group(3).zfill(2), m.group(4)) if m else None


def _agora():
    return dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def _data(v, nome="Data"):
    d = parse_date(v)
    if d is None:
        raise ValueError(f"{nome} inválida.")
    return d.isoformat()


# ------------------------------------------------------------------ custo médio e saldos
def _entradas_por_item(con):
    out = {}
    for e in con.execute("SELECT item_id, data, qtd, preco_unit FROM estoque_entradas ORDER BY data, id"):
        out.setdefault(e["item_id"], []).append((e["data"], num(e["qtd"]), num(e["preco_unit"])))
    return out


def _custo_no_dia(item, entradas, data=None):
    si, ci = num(item["saldo_inicial"]), num(item["custo_inicial"])
    q, v = si, si * ci
    for d, qtd, preco in entradas:
        if data is None or d <= data:
            q += qtd
            v += qtd * preco
    return round(v / q, 4) if q > 0 else round(ci, 4)


def custo_no_dia(con, item_id, data=None):
    it = con.execute("SELECT * FROM estoque_itens WHERE id=?", (item_id,)).fetchone()
    if not it:
        raise ValueError("Item não encontrado.")
    return _custo_no_dia(it, _entradas_por_item(con).get(item_id, []), data)


def itens(con):
    ent = _entradas_por_item(con)
    sai = {r["item_id"]: (num(r["q"]), num(r["v"])) for r in
           con.execute("SELECT item_id, SUM(qtd) q, SUM(valor) v FROM estoque_saidas GROUP BY item_id")}
    for r in con.execute("SELECT s.item_id, SUM(d.qtd) q FROM estoque_devolucoes d JOIN estoque_saidas s ON s.id=d.saida_id GROUP BY s.item_id"):
        q, v = sai.get(r["item_id"], (0.0, 0.0))
        sai[r["item_id"]] = (q - num(r["q"]), v)          # devolução volta para o estoque
    out = []
    for it in con.execute("SELECT * FROM estoque_itens ORDER BY nome COLLATE NOCASE"):
        e = ent.get(it["id"], [])
        q_ent = sum(x[1] for x in e)
        q_sai = sai.get(it["id"], (0.0, 0.0))[0]
        saldo = round(num(it["saldo_inicial"]) + q_ent - q_sai, 4)
        cm = _custo_no_dia(it, e)
        mn, mx = num(it["minimo"]), num(it["maximo"])
        abaixo = mn > 0 and saldo < mn
        out.append({**dict(it), "tipo": tipo_de(it), "entradas": round(q_ent, 4), "saidas": round(q_sai, 4), "saldo": saldo,
                    "custo_medio": round(cm, 4), "valor": round(max(saldo, 0) * cm, 2),
                    "status": "NEGATIVO" if saldo < 0 else "COMPRAR" if abaixo else "OK", "abaixo_min": abaixo,
                    "acima_max": mx > 0 and saldo > mx, "zerado": saldo <= 0})
    return out


# ------------------------------------------------------------------ reposição automática
AJUSTE = "Ajuste de inventário"

PERDAS = "Perdas de estoque"                             # avaria, extravio, descarte: entra na DRE (linha do centro)

FORA_FORNECEDOR = {"RETORNO OBRA", _norm(AJUSTE)}       # entradas que não são compra de fornecedor

DIAS_CONSUMO, DIAS_MIN, DIAS_MAX, DIAS_ALERTA = 90, 15, 60, 30
