"""Comercial › Configurações (2/12/2026): regras de comissão, metas e bônus com vigência.

Cada regra tem uma data de início e vale até a véspera da regra seguinte. Ao gravar, a regra ganha um compromisso na
Agenda no dia em que entra em vigor (o sistema passa a usá-la sozinho nessa data; a agenda é o aviso).

Decisões do usuário (2/12/2026):
- Comissão: % por vendedor sobre o valor da venda, em TODOS os tipos (instalação, manutenção, preventiva, seguro e
  monitoramento). Continua na linha 28 da DRE como hoje (no mês da entrega técnica / do boleto pago / do seguro). A taxa
  é a da regra em vigor na DATA DA VENDA (início do projeto). Comissão digitada no projeto continua valendo.
  Antes da primeira regra vale o de sempre: Parâmetros › Comissão automática, só na instalação.
- Bônus: só relatório (não gera conta a pagar), mas entra na DRE na linha 70, no mês em que o período fecha.
  Tipos de bônus por pessoa: "individual" (meta do vendedor: decêndio, mês com faixa, trimestre, semestre e ano),
  "equipe" (meta da equipe: mês, trimestre, semestre e ano, sem faixa) e "nenhum" (Eduardo, CEO: só a comissão).
- A regra em vigor no ÚLTIMO dia do período decide meta e percentuais desse período.

dados (JSON):
  comissao_padrao     taxa de quem vende e não está na lista de pessoas
  meta_individual     meta mensal de cada pessoa com meta
  meta_equipe         meta mensal da equipe (vazio = sem meta de equipe)
  decendio_valor / decendio_minimo   R$ pago por decêndio com venda >= mínimo
  mensal_pct          bônus do mês com a meta batida
  mensal_faixa_min / mensal_faixa_pct   a partir de X da meta (fração), paga Y (só no mês, só individual)
  trimestre_pct, semestre_pct, anual_pct   sobre o realizado do período, com a meta batida
  pessoas             [{nome, comissao, bonus: individual|equipe|nenhum, meta: bool}]
"""
from __future__ import annotations

import datetime as dt
import json
import math

from . import db, trilha
from .util import parse_date

BONUS = ("individual", "equipe", "nenhum")
CAMPOS_PCT = ("comissao_padrao", "mensal_pct", "mensal_faixa_min", "mensal_faixa_pct", "trimestre_pct", "semestre_pct", "anual_pct")
CAMPOS_RS = ("meta_individual", "meta_equipe", "decendio_valor", "decendio_minimo")

# regras passadas pelo usuário em 2/12/2026 (entram uma vez, pela migração)
_P26 = [{"nome": "GILBERTO ALVES", "comissao": 0.04, "bonus": "individual", "meta": True},
        {"nome": "MARCIO ALEXANDRE PIRES PASSOS", "comissao": 0.04, "bonus": "individual", "meta": True},
        {"nome": "Victor Hugo", "comissao": 0.04, "bonus": "individual", "meta": True},
        {"nome": "Pedro Rosso", "comissao": 0.0, "bonus": "nenhum", "meta": True},
        {"nome": "Eduardo", "comissao": 0.04, "bonus": "nenhum", "meta": False}]
_BASE = {"comissao_padrao": 0.04, "meta_individual": 200000.0, "meta_equipe": None, "decendio_valor": 400.0,
         "decendio_minimo": 67000.0, "mensal_pct": 0.005, "mensal_faixa_min": 0.8, "mensal_faixa_pct": 0.0025,
         "trimestre_pct": 0.004, "semestre_pct": 0.003, "anual_pct": 0.002}
INICIAIS = [
    ("Regras comerciais 2026", "2026-12-01", {**_BASE, "pessoas": _P26}),
    ("Regras comerciais 2027", "2027-01-01", {**_BASE, "meta_equipe": 600000.0,
                                              "pessoas": [x if x["nome"] != "Pedro Rosso" else {**x, "bonus": "equipe"} for x in _P26]}),
]


def chave(nome) -> str:
    from .comercial import _chave
    return _chave(nome)


# ---------------------------------------------------------------- leitura
def carregar(con) -> list[dict]:
    """Todas as regras, da mais antiga para a mais nova, com 'fim' (véspera da seguinte)."""
    try:
        rows = [dict(r) for r in con.execute("SELECT * FROM comercial_regras ORDER BY inicio")]
    except Exception:              # banco antigo, antes da migração
        return []
    out = []
    for r in rows:
        d = json.loads(r["dados"] or "{}")
        out.append({**_BASE, **d, "id": r["id"], "nome": r["nome"], "inicio": r["inicio"], "agenda_id": r["agenda_id"],
                    "alterado_em": r.get("alterado_em")})
    for a, b in zip(out, out[1:]):
        a["fim"] = (parse_date(b["inicio"]) - dt.timedelta(days=1)).isoformat()
    if out:
        out[-1]["fim"] = None
    return out


def em(regras: list[dict], data) -> dict | None:
    """Regra em vigor na data (None antes da primeira)."""
    d = parse_date(data) if not isinstance(data, dt.date) else data
    if d is None:
        return None
    iso = d.isoformat()
    atual = None
    for r in regras:
        if r["inicio"] <= iso:
            atual = r
        else:
            break
    return atual


def pessoa(regra: dict | None, nome) -> dict | None:
    if not regra:
        return None
    k = chave(nome)
    return next((x for x in regra.get("pessoas") or [] if chave(x.get("nome")) == k), None)


def aliquota(regras: list[dict], p: dict, vendedor, data_venda, tab: str) -> float:
    """Taxa de comissão da venda: a da regra em vigor na data da venda; antes das regras, a de Parâmetros (só instalação)."""
    r = em(regras, data_venda)
    if r is None:
        return float(p.get("comissao_aliquota") or 0) if tab == "instalacao" else 0.0
    x = pessoa(r, vendedor)
    return float(x["comissao"] if x and x.get("comissao") is not None else r.get("comissao_padrao") or 0)


def aliquota_hoje(p: dict) -> float:
    """Comissão padrão de hoje (Precificação, que ainda não tem vendedor)."""
    r = em(p.get("_regras_com") or [], dt.date.today())
    return float(r.get("comissao_padrao") or 0) if r else float(p.get("comissao_aliquota") or 0)


# ---------------------------------------------------------------- gravação
def _num(v, nome, pct=False, vazio=False):
    if v in (None, ""):
        if vazio:
            return None
        raise ValueError(f"Preencha {nome}.")
    try:
        v = float(str(v).replace(",", ".")) if isinstance(v, str) else float(v)
    except (TypeError, ValueError):
        raise ValueError(f"{nome}: número inválido.")
    if not math.isfinite(v) or v < 0:
        raise ValueError(f"{nome}: precisa ser maior ou igual a zero.")
    if pct and v > 1:
        raise ValueError(f"{nome}: use a fração (4% = 0,04).")
    return round(v, 6 if pct else 2)


NOMES = {"comissao_padrao": "a comissão de quem não está na lista", "meta_individual": "a meta individual do mês",
         "meta_equipe": "a meta da equipe", "decendio_valor": "o bônus do decêndio", "decendio_minimo": "a venda mínima do decêndio",
         "mensal_pct": "o bônus do mês", "mensal_faixa_min": "o início da faixa do mês", "mensal_faixa_pct": "o bônus da faixa do mês",
         "trimestre_pct": "o bônus do trimestre", "semestre_pct": "o bônus do semestre", "anual_pct": "o bônus do ano"}


def validar(d: dict, nomes_vendedores: dict) -> tuple[str, str, dict]:
    nome = str(d.get("nome") or "").strip()
    if not nome:
        raise ValueError("Dê um nome à regra (ex.: Regras comerciais 2027).")
    ini = parse_date(d.get("inicio"))
    if not ini or not 2000 <= ini.year <= 2100:
        raise ValueError("Informe a data em que a regra começa a valer.")
    out = {}
    for k in CAMPOS_PCT:
        out[k] = _num(d.get(k), NOMES[k], pct=True)
    for k in CAMPOS_RS:
        out[k] = _num(d.get(k), NOMES[k], vazio=(k == "meta_equipe"))
    if out["mensal_faixa_min"] > 1:
        raise ValueError("O início da faixa do mês é uma fração da meta (80% = 0,8).")
    pessoas, vistos = [], set()
    for x in d.get("pessoas") or []:
        n = str(x.get("nome") or "").strip()
        if not n:
            continue
        k = chave(n)
        if k in vistos:
            raise ValueError(f"{n} aparece duas vezes na regra.")
        if k not in nomes_vendedores:
            raise ValueError(f"{n} não está na lista de vendedores (RH área Comercial ou Parâmetros).")
        vistos.add(k)
        b = x.get("bonus") or "nenhum"
        if b not in BONUS:
            raise ValueError(f"Tipo de bônus inválido para {n}.")
        pessoas.append({"nome": nomes_vendedores[k], "comissao": _num(x.get("comissao"), f"a comissão de {n}", pct=True),
                        "bonus": b, "meta": bool(x.get("meta"))})
    out["pessoas"] = pessoas
    return nome, ini.isoformat(), out


def _brl(v):
    return "R$ " + f"{v:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".") if v is not None else "sem meta"


def _pct(v):
    return f"{v * 100:.2f}".rstrip("0").rstrip(",.").replace(".", ",") + "%"


def resumo(nome, inicio, d) -> str:
    linhas = [f"A partir de {parse_date(inicio).strftime('%d/%m/%Y')} o sistema passa a usar \"{nome}\" no Comercial (Orçado × Realizado) e na DRE.",
              f"Meta individual do mês: {_brl(d['meta_individual'])}. Meta da equipe: {_brl(d.get('meta_equipe'))}.",
              f"Decêndio: {_brl(d['decendio_valor'])} com venda de {_brl(d['decendio_minimo'])} ou mais.",
              f"Mês: {_pct(d['mensal_pct'])} com a meta batida; {_pct(d['mensal_faixa_pct'])} a partir de {_pct(d['mensal_faixa_min'])} da meta.",
              f"Trimestre {_pct(d['trimestre_pct'])}, semestre {_pct(d['semestre_pct'])}, ano {_pct(d['anual_pct'])} com a meta batida.",
              f"Comissão de quem não está na lista: {_pct(d['comissao_padrao'])}."]
    for x in d.get("pessoas") or []:
        b = {"individual": "bônus pela meta individual", "equipe": "bônus pela meta da equipe", "nenhum": "sem bônus"}[x["bonus"]]
        linhas.append(f"{x['nome']}: comissão {_pct(x['comissao'])}, {b}" + ("" if x.get("meta") else ", sem meta individual") + ".")
    return "\n".join(linhas)


def _agenda(cur, agenda_id, nome, inicio, d):
    """Compromisso único na Agenda no dia em que a regra entra em vigor (cria ou atualiza)."""
    titulo = f"Entram em vigor as {nome}" if nome.lower().startswith("regras") else f"Entra em vigor: {nome}"
    desc = resumo(nome, inicio, d)
    agora = dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    if agenda_id and cur.execute("SELECT 1 FROM agenda_itens WHERE id=?", (agenda_id,)).fetchone():
        cur.execute("UPDATE agenda_itens SET titulo=?, descricao=?, data=?, rec='unica', modo='dia', tela='comercial' WHERE id=?",
                    (titulo, desc, inicio, agenda_id))
        return agenda_id
    return cur.execute("INSERT INTO agenda_itens (titulo, descricao, categoria, rec, data, modo, ajuste, responsavel, tela, ativo, criado_em) "
                       "VALUES (?,?,?,?,?,?,?,?,?,1,?)", (titulo, desc, "Gestão", "unica", inicio, "dia", "manter", None, "comercial", agora)).lastrowid


def salvar(con, d: dict, rid=None) -> int:
    from . import comercial
    p = db.get_params(con)
    nomes = {chave(v["nome"]): v["nome"] for v in comercial.lista_vendedores(con, p)}
    nome, inicio, dados = validar(d if isinstance(d, dict) else {}, nomes)
    agora = dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    with db.WRITE_LOCK:
        outra = con.execute("SELECT id FROM comercial_regras WHERE inicio=?", (inicio,)).fetchone()
        if outra and (not rid or outra["id"] != int(rid)):
            raise ValueError("Já existe uma regra começando nessa data: edite a regra existente.")
        if rid:
            antes = con.execute("SELECT * FROM comercial_regras WHERE id=?", (int(rid),)).fetchone()
            if not antes:
                raise ValueError("Regra não encontrada.")
            ag = _agenda(con, antes["agenda_id"], nome, inicio, dados)
            con.execute("UPDATE comercial_regras SET nome=?, inicio=?, dados=?, agenda_id=?, alterado_em=? WHERE id=?",
                        (nome, inicio, json.dumps(dados, ensure_ascii=False), ag, agora, int(rid)))
            trilha.registrar(con, "regra comercial", "comercial_regras", str(rid),
                             {"nome": antes["nome"], "inicio": antes["inicio"], "dados": antes["dados"]},
                             {"nome": nome, "inicio": inicio, "dados": json.dumps(dados, ensure_ascii=False)})
        else:
            ag = _agenda(con, None, nome, inicio, dados)
            rid = con.execute("INSERT INTO comercial_regras (nome, inicio, dados, agenda_id, criado_em, alterado_em) VALUES (?,?,?,?,?,?)",
                              (nome, inicio, json.dumps(dados, ensure_ascii=False), ag, agora, agora)).lastrowid
            trilha.registrar(con, "regra comercial", "comercial_regras", str(rid), {}, {"nome": nome, "inicio": inicio,
                                                                                      "dados": json.dumps(dados, ensure_ascii=False)})
        con.commit()
    return int(rid)


def excluir(con, rid) -> None:
    with db.WRITE_LOCK:
        r = con.execute("SELECT * FROM comercial_regras WHERE id=?", (int(rid),)).fetchone()
        if not r:
            raise ValueError("Regra não encontrada.")
        if r["agenda_id"]:
            con.execute("DELETE FROM agenda_feitos WHERE tipo='cal' AND ref=?", (r["agenda_id"],))
            con.execute("DELETE FROM agenda_itens WHERE id=?", (r["agenda_id"],))
        con.execute("DELETE FROM comercial_regras WHERE id=?", (int(rid),))
        trilha.registrar(con, "regra comercial excluída", "comercial_regras", str(rid),
                         {"nome": r["nome"], "inicio": r["inicio"], "dados": r["dados"]}, {})
        con.commit()


def migrar(cur) -> None:
    """Uma vez: cria as regras de 2026 e 2027 passadas pelo usuário, com o compromisso na Agenda."""
    if cur.execute("SELECT 1 FROM params WHERE chave='regras_comerciais_v1'").fetchone():
        return
    if not cur.execute("SELECT 1 FROM comercial_regras LIMIT 1").fetchone():
        agora = dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        for nome, inicio, d in INICIAIS:
            ag = _agenda(cur, None, nome, inicio, d)
            cur.execute("INSERT INTO comercial_regras (nome, inicio, dados, agenda_id, criado_em, alterado_em) VALUES (?,?,?,?,?,?)",
                        (nome, inicio, json.dumps(d, ensure_ascii=False), ag, agora, agora))
    cur.execute("INSERT INTO params (chave, valor) VALUES ('regras_comerciais_v1', '1') ON CONFLICT DO NOTHING")
