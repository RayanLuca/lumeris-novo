"""Rank de vendas e painel da TV do escritório (8/12/2026), no padrão do ERP oficial.

- Meta mensal da empresa e o andamento por dezena (dias 1-10, 11-20, 21-fim): a meta de cada dezena é 1/3 da mensal e o
  que passar de uma dezena entra na seguinte (como no oficial).
- Dados manuais para a TV: propostas, vendas e faturamento por vendedor, por faixa de dias (TV mês) ou do ano (TV ano).
  Quando existe lançamento manual para o vendedor naquela faixa, propostas e vendas vêm dele; o faturamento manual, quando
  preenchido, substitui o do sistema. Sem lançamento manual vale o sistema: vendas = projetos do Financeiro pela data de
  início (mesmo número do Relatório comercial) e propostas = OPs abertas no CRM no período.
- A TV mostra a equipe inteira (nome, quantidade e valor vendido; sem comissão), porque fica exposta no escritório.

Quem grava (meta e dados da TV): acesso total ou gestor de área. O servidor confere; a tela só esconde os botões.
"""
from __future__ import annotations

import calendar
import datetime as dt

from . import db, trilha
from .util import num

SCHEMA = """
CREATE TABLE IF NOT EXISTS ranking_metas (
    periodo TEXT PRIMARY KEY, meta REAL NOT NULL, atualizado_por TEXT, atualizado_em TEXT);
CREATE TABLE IF NOT EXISTS ranking_metas_vendedor (
    periodo TEXT NOT NULL, vendedor TEXT NOT NULL, meta REAL NOT NULL, atualizado_por TEXT, atualizado_em TEXT,
    PRIMARY KEY (periodo, vendedor));
CREATE TABLE IF NOT EXISTS ranking_tv (
    id INTEGER PRIMARY KEY AUTOINCREMENT, modo TEXT NOT NULL, periodo TEXT NOT NULL, faixa TEXT NOT NULL DEFAULT '',
    vendedor TEXT NOT NULL, propostas INTEGER, vendas INTEGER, faturamento REAL, criado_por TEXT, criado_em TEXT,
    UNIQUE (modo, periodo, faixa, vendedor));
"""
FAIXAS = {"1-10": (1, 10), "11-20": (11, 20), "21-31": (21, 31), "all": (1, 31)}
NOMES_FAIXA = {"1-10": "Dias 1 a 10", "11-20": "Dias 11 a 20", "21-31": "Dias 21 a 31", "all": "Mês completo"}


def garantir(con) -> None:
    con.executescript(SCHEMA)


def _agora():
    return dt.datetime.now().isoformat(timespec="seconds")


def _chave(nome) -> str:
    return " ".join(str(nome or "").split()).casefold()


def _pode_gravar():
    if not (trilha.chefe() or trilha.gestor()):
        raise PermissionError("Só acesso total ou gestor de área mudam a meta e os dados da TV.")


def _periodo_mes(p) -> str:
    p = str(p or "").strip()[:7]
    try:
        dt.date(int(p[:4]), int(p[5:7]), 1)
    except (ValueError, IndexError):
        raise ValueError("Período inválido (use ano-mês).")
    return p


def _periodo_ano(p) -> str:
    p = str(p or "").strip()[:4]
    if not (p.isdigit() and 2000 <= int(p) <= 2100):
        raise ValueError("Ano inválido.")
    return p


# ===================================================================== meta
def meta(con, periodo: str) -> float:
    r = con.execute("SELECT meta FROM ranking_metas WHERE periodo=?", (periodo,)).fetchone()
    return float(r["meta"]) if r else 0.0


def salvar_meta(con, d: dict) -> dict:
    _pode_gravar()
    periodo, valor = _periodo_mes(d.get("periodo")), round(num(d.get("meta")), 2)
    if valor < 0:
        raise ValueError("A meta não pode ser negativa.")
    with db.WRITE_LOCK:
        antes = meta(con, periodo)
        con.execute("INSERT INTO ranking_metas (periodo, meta, atualizado_por, atualizado_em) VALUES (?,?,?,?) "
                    "ON CONFLICT (periodo) DO UPDATE SET meta=excluded.meta, atualizado_por=excluded.atualizado_por, "
                    "atualizado_em=excluded.atualizado_em", (periodo, valor, trilha.lancador(), _agora()))
        trilha.registrar(con, "alterar", "ranking_metas", periodo, {"meta": antes}, {"meta": valor})
        con.commit()
    return {"periodo": periodo, "meta": valor}


def metas_vendedor(con, periodo: str) -> dict:
    """{chave do nome: meta do mês} (8/12/2026: meta individual, como no oficial)."""
    return {_chave(r["vendedor"]): float(r["meta"]) for r in con.execute(
        "SELECT vendedor, meta FROM ranking_metas_vendedor WHERE periodo=?", (periodo,))}


def salvar_meta_vendedor(con, d: dict) -> dict:
    _pode_gravar()
    periodo, valor = _periodo_mes(d.get("periodo")), round(num(d.get("meta")), 2)
    vendedor = " ".join(str(d.get("vendedor") or "").split())[:120]
    if not vendedor:
        raise ValueError("Informe o vendedor.")
    if valor < 0:
        raise ValueError("A meta não pode ser negativa.")
    with db.WRITE_LOCK:
        antes = metas_vendedor(con, periodo).get(_chave(vendedor))
        if valor == 0:
            con.execute("DELETE FROM ranking_metas_vendedor WHERE periodo=? AND vendedor=?", (periodo, vendedor))
        else:
            con.execute("INSERT INTO ranking_metas_vendedor (periodo, vendedor, meta, atualizado_por, atualizado_em) VALUES (?,?,?,?,?) "
                        "ON CONFLICT (periodo, vendedor) DO UPDATE SET meta=excluded.meta, atualizado_por=excluded.atualizado_por, "
                        "atualizado_em=excluded.atualizado_em", (periodo, vendedor, valor, trilha.lancador(), _agora()))
        trilha.registrar(con, "alterar", "ranking_metas_vendedor", f"{periodo}:{vendedor}", {"meta": antes}, {"meta": valor})
        con.commit()
    return {"periodo": periodo, "vendedor": vendedor, "meta": valor}


def _com_meta(rows, metas, fracao=1.0):
    """Põe a meta individual (do mês, ou a parte da dezena) e o % atingido em cada linha."""
    for r in rows:
        m = metas.get(_chave(r["vendedor"]), 0.0) * fracao
        r["meta"] = round(m, 2) if m else None
        r["pct_meta"] = round(r["valor"] / m * 100, 1) if m else None
    return rows


# ===================================================================== dados manuais da TV
def listar_tv(con, modo: str, periodo: str) -> list[dict]:
    return [dict(r) for r in con.execute("SELECT * FROM ranking_tv WHERE modo=? AND periodo=? ORDER BY faixa, vendedor",
                                         (modo, periodo))]


def salvar_tv(con, d: dict, rid: int | None = None) -> dict:
    _pode_gravar()
    modo = "ano" if d.get("modo") in ("ano", "year") else "mes"
    periodo = _periodo_ano(d.get("periodo")) if modo == "ano" else _periodo_mes(d.get("periodo"))
    faixa = "" if modo == "ano" else str(d.get("faixa") or "1-10")
    if modo == "mes" and faixa not in FAIXAS:
        raise ValueError("Faixa de dias inválida.")
    vendedor = " ".join(str(d.get("vendedor") or "").split())[:120]
    if not vendedor:
        raise ValueError("Selecione o vendedor.")
    prop, vend = int(num(d.get("propostas"))), int(num(d.get("vendas")))
    fat = round(num(d.get("faturamento")), 2)
    if prop < 0 or vend < 0 or fat < 0:
        raise ValueError("Os números não podem ser negativos.")
    linha = {"modo": modo, "periodo": periodo, "faixa": faixa, "vendedor": vendedor, "propostas": prop, "vendas": vend,
             "faturamento": fat}
    with db.WRITE_LOCK:
        if rid is not None:
            antes = con.execute("SELECT * FROM ranking_tv WHERE id=?", (int(rid),)).fetchone()
            if not antes:
                raise LookupError("Lançamento não encontrado.")
            con.execute("UPDATE ranking_tv SET modo=?, periodo=?, faixa=?, vendedor=?, propostas=?, vendas=?, faturamento=? "
                        "WHERE id=?", (*linha.values(), int(rid)))
            trilha.registrar(con, "alterar", "ranking_tv", rid, dict(antes), linha)
        else:      # o mesmo vendedor na mesma faixa: substitui (não soma em dobro)
            rid = con.execute(
                "INSERT INTO ranking_tv (modo, periodo, faixa, vendedor, propostas, vendas, faturamento, criado_por, criado_em) "
                "VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT (modo, periodo, faixa, vendedor) DO UPDATE SET "
                "propostas=excluded.propostas, vendas=excluded.vendas, faturamento=excluded.faturamento RETURNING id",
                (*linha.values(), trilha.lancador(), _agora())).fetchone()[0]
            trilha.registrar(con, "criar", "ranking_tv", rid, None, linha)
        con.commit()
    return {**linha, "id": rid}


def excluir_tv(con, rid: int) -> dict:
    _pode_gravar()
    with db.WRITE_LOCK:
        antes = con.execute("SELECT * FROM ranking_tv WHERE id=?", (int(rid),)).fetchone()
        if not antes:
            raise LookupError("Lançamento não encontrado.")
        con.execute("DELETE FROM ranking_tv WHERE id=?", (int(rid),))
        trilha.registrar(con, "excluir", "ranking_tv", rid, dict(antes), None)
        con.commit()
    return {"ok": True}


# ===================================================================== números do sistema
def _vendas(con, ano: int) -> list[dict]:
    from . import comercial
    return comercial.vendas(con, ano)


def _propostas(con, prefixo: str) -> list[dict]:
    return [dict(r) for r in con.execute(
        "SELECT vendedor, substr(criado_em,1,10) AS data FROM crm_oportunidades WHERE substr(criado_em,1,?)=? AND vendedor<>''",
        (len(prefixo), prefixo))]


def _dia(data) -> int:
    return int(str(data)[8:10])


def dezenas(con, periodo: str, vendas: list[dict], m: float) -> list[dict]:
    """Andamento da meta por dezena: meta de cada dezena = mensal / 3; o que sobra passa para a dezena seguinte."""
    ano, mes = int(periodo[:4]), int(periodo[5:7])
    fim = calendar.monthrange(ano, mes)[1]
    hoje = dt.date.today()
    alvo, sobra, out = m / 3 if m else 0.0, 0.0, []
    for n, (ini, ult) in enumerate(((1, 10), (11, 20), (21, fim)), 1):
        vendido = round(sum(v["valor"] for v in vendas if ini <= _dia(v["data"]) <= ult), 2)
        efetivo = vendido + sobra
        pct = efetivo / alvo * 100 if alvo else 0.0
        entrou, sobra = sobra, max(0.0, efetivo - alvo) if alvo else 0.0
        acabou = dt.date(ano, mes, ult) < hoje
        out.append({"numero": n, "inicio": ini, "fim": ult, "nome": f"{n}ª dezena", "meta": round(alvo, 2), "vendido": vendido,
                    "efetivo": round(efetivo, 2), "veio_da_anterior": round(entrou, 2), "pct": round(pct, 1),
                    "situacao": "atingida" if alvo and pct >= 100 else "perdida" if acabou else "em andamento"})
    return out


def _juntar(vendas, propostas, manuais):
    """Uma linha por vendedor: sistema + lançamento manual (propostas/vendas do manual; faturamento manual se > 0)."""
    por = {}

    def linha(nome):
        return por.setdefault(_chave(nome), {"vendedor": " ".join(str(nome).split()), "propostas": 0, "vendas": 0, "valor": 0.0,
                                             "manual": False})
    for v in vendas:
        x = linha(v["vendedor"])
        x["vendas"] += 1
        x["valor"] += v["valor"]
    for p in propostas:
        linha(p["vendedor"])["propostas"] += 1
    for mt in manuais:
        x = linha(mt["vendedor"])
        x.update(propostas=int(mt["propostas"] or 0), vendas=int(mt["vendas"] or 0), manual=True)
        if num(mt["faturamento"]) > 0:
            x["valor"] = num(mt["faturamento"])
    rows = sorted(por.values(), key=lambda x: (-x["valor"], -x["vendas"], x["vendedor"]))
    for i, r in enumerate(rows, 1):
        r["posicao"], r["valor"] = i, round(r["valor"], 2)
        r["conversao"] = round(min(100.0, r["vendas"] / r["propostas"] * 100), 1) if r["propostas"] else 0.0
    return rows


def _kpis(rows):
    prop, vend = sum(r["propostas"] for r in rows), sum(r["vendas"] for r in rows)
    return {"faturamento": round(sum(r["valor"] for r in rows), 2), "vendas": vend, "propostas": prop,
            "conversao": round(min(100.0, vend / prop * 100), 1) if prop else 0.0, "vendedores": len([r for r in rows if r["valor"] > 0])}


def tv(con, modo: str, periodo: str) -> dict:
    """Tudo o que a TV mostra: KPIs, pódio/ranking, meta e (TV mês) as dezenas com os vendedores de cada uma."""
    modo = "ano" if modo in ("ano", "year") else "mes"
    periodo = _periodo_ano(periodo) if modo == "ano" else _periodo_mes(periodo)
    ano = int(periodo[:4])
    vendas = [v for v in _vendas(con, ano) if modo == "ano" or v["data"].startswith(periodo)]
    propostas = _propostas(con, periodo)
    manuais = listar_tv(con, modo, periodo)
    gerais = [m for m in manuais if modo == "ano" or m["faixa"] == "all"]
    rows = _juntar(vendas, propostas, gerais)
    out = {"modo": modo, "periodo": periodo, "ranking": rows, "kpis": _kpis(rows), "atualizado_em": _agora()}
    if modo == "mes":
        mv = metas_vendedor(con, periodo)
        _com_meta(rows, mv)
        m = meta(con, periodo)
        out["meta"] = {"meta": m, "vendido": out["kpis"]["faturamento"],
                       "pct": round(out["kpis"]["faturamento"] / m * 100, 1) if m else None}
        out["dezenas"] = dezenas(con, periodo, vendas, m)
        for dz in out["dezenas"]:
            chave = "21-31" if dz["inicio"] == 21 else f"{dz['inicio']}-{dz['fim']}"
            dentro = lambda d: d.startswith(periodo) and dz["inicio"] <= _dia(d) <= dz["fim"]   # noqa: E731
            dz["vendedores"] = _com_meta(_juntar([v for v in vendas if dentro(v["data"])], [p for p in propostas if dentro(p["data"])],
                                                 [x for x in manuais if x["faixa"] == chave]), mv, 1 / 3)
    else:
        metas = [meta(con, f"{periodo}-{mm:02d}") for mm in range(1, 13)]
        mv = {}
        for mm in range(1, 13):
            for k, v in metas_vendedor(con, f"{periodo}-{mm:02d}").items():
                mv[k] = mv.get(k, 0.0) + v
        _com_meta(rows, mv)
        total = sum(metas)
        out["meta"] = {"meta": total, "vendido": out["kpis"]["faturamento"],
                       "pct": round(out["kpis"]["faturamento"] / total * 100, 1) if total else None}
        out["meses"] = [{"mes": mm, "meta": metas[mm - 1],
                         "vendido": round(sum(v["valor"] for v in vendas if v["mes"] == mm), 2)} for mm in range(1, 13)]
    return out


def painel(con, periodo: str) -> dict:
    """Tela Rank Vendas: meta e dezenas do mês, ranking do mês (o mesmo da tela Vendas) e os dados manuais da TV."""
    from . import vendas_crm
    periodo = _periodo_mes(periodo or dt.date.today().isoformat())
    ano, mes = int(periodo[:4]), int(periodo[5:7])
    rk = vendas_crm.ranking(con, ano, mes)
    equipe = vendas_crm.ve_equipe()
    nomes = vendas_crm._nomes_equipe(con)          # o vendedor vê o andamento só com as vendas dele
    vendas = [v for v in _vendas(con, ano) if v["data"].startswith(periodo)
              and (nomes is None or _chave(v["vendedor"]) in nomes)]
    m = meta(con, periodo)
    mv = metas_vendedor(con, periodo)
    for r in rk:
        mm = mv.get(_chave(r["vendedor"]), 0.0)
        r["meta"] = mm or None
        r["pct_meta"] = round(r["valor"] / mm * 100, 1) if mm else None
    vendido = round(sum(v["valor"] for v in vendas), 2)
    return {"periodo": periodo, "meta": m, "vendido": vendido, "pct": round(vendido / m * 100, 1) if m else None,
            "dezenas": dezenas(con, periodo, vendas, m), "ranking": rk, "equipe": equipe,
            "pode_editar": trilha.chefe() or trilha.gestor(),
            "tv_mes": listar_tv(con, "mes", periodo), "tv_ano": listar_tv(con, "ano", periodo[:4]),
            "metas_vendedor": {r["vendedor"]: float(r["meta"]) for r in con.execute(
                "SELECT vendedor, meta FROM ranking_metas_vendedor WHERE periodo=? ORDER BY vendedor", (periodo,))}}


def rota(method, parts, q, body, con):
    """/api/crm/rank/*: painel, meta, tv-dados, tv."""
    sub = parts[2] if len(parts) > 2 else "painel"
    rid = int(parts[3]) if len(parts) > 3 and parts[3].isdigit() else None
    if sub == "painel" and method == "GET":
        return painel(con, q.get("periodo"))
    if sub == "meta" and method == "PUT":
        return salvar_meta(con, body)
    if sub == "meta-vendedor" and method == "PUT":
        return salvar_meta_vendedor(con, body)
    if sub == "tv-dados":
        if method == "GET":
            modo = "ano" if q.get("modo") == "ano" else "mes"
            return listar_tv(con, modo, q.get("periodo") or "")
        if method == "POST" and rid is None:
            return salvar_tv(con, body)
        if method == "PUT" and rid is not None:
            return salvar_tv(con, body, rid)
        if method == "DELETE" and rid is not None:
            return excluir_tv(con, rid)
    if sub == "tv" and method == "GET":
        return tv(con, q.get("modo") or "mes", q.get("periodo") or dt.date.today().isoformat())
    raise LookupError("Rota não encontrada.")
