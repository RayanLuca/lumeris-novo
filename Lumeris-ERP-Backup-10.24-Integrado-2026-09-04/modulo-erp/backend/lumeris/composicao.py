"""Composição de um mês da DRE: quais projetos e quais lançamentos gerais formam cada total (Painel executivo).
Cada projeto é passado sozinho pelo mesmo motor da DRE (dre.collect), então a soma dos projetos + os lançamentos gerais
fecha exatamente com a DRE do mês."""
from __future__ import annotations

from . import dre as dre_mod
from .util import parse_date

TIPOS = {"instalacao": "Instalação", "manutencao": "Manutenção", "continua": "Manutenção preventiva", "seguros": "Seguro / monitoramento"}
TABELAS = ("instalacao", "manutencao", "continua", "seguros", "custos", "operacional")


def _grupo(c: int):
    """(grupo, sinal no resultado) de um código da DRE."""
    if c in dre_mod.RB_COD:
        return "rb", 1
    if c <= 13:
        return "ded", -1
    if c <= 19:
        return "cmv", -1
    if c == dre_mod.COD_REPASSE:                 # repasse do kit: abate o CMV (3/12/2026)
        return "cmv", 1
    if c in dre_mod.FORA_DRE:                    # dívidas, investimentos e participação: fora do resultado
        return "fora", 0
    if c in dre_mod.INST_COD:
        return "inst", -1
    if c in dre_mod.COM_COD:
        return "com", -1
    if c in dre_mod.ADM_COD:
        return "adm", -1
    if c in dre_mod.OUTRAS_REC:
        return "outras", 1
    if c in dre_mod.OUTRAS_DESP:
        return "outras", -1
    if 53 <= c <= 59:
        return "fin", 1 if c <= 55 else -1
    return "ir", -1


def _data(tab: str, r: dict):
    if tab == "continua":
        return parse_date(r.get("vencimento")) if str(r.get("status") or "").strip().upper() == "PAGO" else None
    if tab == "seguros":
        return parse_date(r.get("data")) or parse_date(r.get("data_recebimento"))
    return parse_date(r.get("data_conclusao"))


def composicao(con, visao: str, ano: int, mes: int) -> dict:
    visao = (visao or "TOTAL").upper()
    if not 1 <= int(mes) <= 12:
        raise ValueError("Mês inválido.")
    m = int(mes) - 1
    p, data = dre_mod.load_all(con)
    L, _ = dre_mod.collect(p, data, ano)
    lines, _ = dre_mod.consolidar(L, visao)
    S = dre_mod.series_from_lines(lines, data["plano"])
    nome = {c["codigo"]: c["nome"] for c in data["plano"]}
    vazio = {**data, **{t: [] for t in TABELAS}, "estoque_internas": [], "nfe_vendas": [], "bonus_comercial": []}

    projetos, soma = [], {c: 0.0 for c in lines}
    for tab in ("instalacao", "manutencao", "continua", "seguros"):
        for r in data[tab]:
            d = _data(tab, r)
            if d is None or d.year != ano or d.month != int(mes):
                continue
            emp = dre_mod.empresa_do(r, p, tab if tab in ("continua", "seguros") else None)
            if visao != "TOTAL" and emp != visao:
                continue
            Li, _ = dre_mod.collect(p, {**vazio, tab: [r]}, ano)
            li = Li[emp]
            Si = dre_mod.series_from_lines(li, data["plano"])
            if not any(abs(li[c][m]) > 0.004 for c in li):
                continue
            for c in li:
                soma[c] += li[c][m]
            propria = tab in ("instalacao", "manutencao") and not dre_mod.tem_terceiro(r.get("equipe"))
            projetos.append({
                "tab": tab, "id": r["id"], "tipo": TIPOS[tab], "id_projeto": r.get("id_projeto") or r.get("id_contrato") or r.get("numero"),
                "cliente": r.get("cliente"), "empresa": emp, "equipe_propria": bool(propria),
                **{k: round(Si[k][m], 2) for k in ("rb", "ded", "rl", "cmv", "inst", "lb", "com", "outras")},
                "resultado": round(Si["ebitda"][m], 2)})
    projetos.sort(key=lambda x: -x["rb"])

    gerais = []
    for c in sorted(lines):
        resto = lines[c][m] - soma[c]
        if abs(resto) > 0.004:
            g, sinal = _grupo(c)
            gerais.append({"codigo": c, "nome": nome.get(c, ""), "grupo": g, "sinal": sinal, "valor": round(resto, 2),
                           # Estoque, Material externo e ART: o lançamento manual em Custos entra na DRE no lugar do automático dos projetos
                           "substitui": c in (15, 16, 21) and abs(soma[c]) > 0.004,
                           "na_dre": round(lines[c][m], 2), "nos_projetos": round(soma[c], 2)})
    tot = {k: round(S[k][m], 2) for k in ("rb", "ded", "rl", "cmv", "inst", "lb", "com", "adm", "outras", "ebitda", "fin", "ir", "ll")}
    return {"visao": visao, "ano": ano, "mes": int(mes), "totais": tot, "projetos": projetos, "gerais": gerais}
