"""Relatórios › Comercial › Orçado × Realizado (1º/12/2026; regras com vigência desde 2/12/2026).

As regras (metas, comissão e bônus) ficam em Comercial › Configurações (comercial_regras.py). A regra em vigor no ÚLTIMO
dia de cada período (decêndio, mês, trimestre, semestre, ano) decide a meta e o bônus desse período. Antes da primeira
regra não há bônus (só a meta da equipe de Parâmetros, como antes).

Regras do usuário (2/12/2026):
- Meta mensal de cada vendedor (Pedro, Gilberto, Marcio, Victor Hugo): R$ 200.000. Em 2027 também a da equipe: R$ 600.000.
- Venda = a do relatório Vendas mês (valor total, na data de início), das duas empresas.
- Bônus individual (Gilberto, Marcio, Victor Hugo):
    decêndio (1–10, 11–20, 21–fim) com venda >= R$ 67.000 -> R$ 400;
    mês: venda >= meta -> 0,5% da venda; venda >= 80% da meta (R$ 160.000) -> 0,25%;
    trimestre / semestre / ano: venda >= meta (soma das metas dos meses) -> 0,4% / 0,3% / 0,2% da venda do período.
- Bônus pela equipe (Pedro, a partir de 2027): venda da EQUIPE >= meta da equipe -> 0,5% / 0,4% / 0,3% / 0,2% da venda
  da equipe no mês / trimestre / semestre / ano (sem faixa e sem decêndio).
- Eduardo (CEO): sem meta e sem bônus; só a comissão.
- O bônus é só cálculo (não gera conta a pagar), mas entra na DRE na linha 70 no mês em que o período fecha.

Meta de um mês específico pode ser ajustada (tabela metas_vendas; vendedor '*' = equipe). Trimestre, semestre e ano
podem ter meta própria; sem ela, somam as metas dos meses, e só quando todos os meses têm meta.

CAC (custo de aquisição de cliente) = gasto comercial do período ÷ clientes novos do período.
    gasto  = comissão das vendas do período (pela data de início, pela regra do vendedor) + bônus calculado aqui
             + Marketing (29) + Salários da equipe comercial (30) + Viagens comerciais (32) da DRE Financeiro.
             Fora: comissão de financiadora (31) e inadimplência (33).
    novo   = cliente cuja PRIMEIRA venda (em qualquer ano, qualquer tipo) caiu no período.
"""
from __future__ import annotations

import calendar
import datetime as dt
import math

from . import comercial, comercial_regras as CR, db, trilha
from .util import EMPRESAS, num, parse_date

EQUIPE = "*"
PROPRIOS = ("T1", "T2", "T3", "T4", "S1", "S2", "A")
PERIODOS = tuple(f"M{m:02d}" for m in range(1, 13)) + PROPRIOS
CONTAS_CAC = (29, 30, 32)
ROTULO = {**{f"M{m:02d}": f"mês {m:02d}" for m in range(1, 13)}, "T1": "1º trimestre", "T2": "2º trimestre", "T3": "3º trimestre",
          "T4": "4º trimestre", "S1": "1º semestre", "S2": "2º semestre", "A": "ano"}


def decendio(d: dt.date) -> int:
    return 1 if d.day <= 10 else 2 if d.day <= 20 else 3


def metas_gravadas(con, ano: int) -> dict:
    """{vendedor: {periodo: valor}} como está no banco (vendedor '*' = equipe)."""
    out: dict = {}
    for r in con.execute("SELECT periodo, vendedor, valor FROM metas_vendas WHERE ano=?", (int(ano),)):
        if r["valor"] is not None:
            out.setdefault(r["vendedor"], {})[r["periodo"]] = r["valor"]
    return out


def _valor(v):
    if v in (None, ""):
        return None
    try:
        v = float(str(v).replace(",", ".")) if isinstance(v, str) else float(v)
    except (TypeError, ValueError):
        raise ValueError(f"Valor inválido: {v!r}.")
    if not math.isfinite(v) or v < 0:
        raise ValueError("A meta precisa ser um número maior ou igual a zero.")
    return round(v, 2)


def salvar(con, ano, metas: dict | None) -> dict:
    """Ajuste de meta de um período: {vendedor: {periodo: valor|None}}; None/vazio volta para a meta da regra."""
    try:
        ano = int(ano)
    except (TypeError, ValueError):
        raise ValueError("Ano inválido.")
    if not 2000 <= ano <= 2100:
        raise ValueError("Ano inválido.")
    p = db.get_params(con)
    nomes = {comercial._chave(v["nome"]): v["nome"] for v in comercial.lista_vendedores(con, p)}
    atuais = metas_gravadas(con, ano)
    with db.WRITE_LOCK:
        for vend, per_val in (metas or {}).items():
            if vend != EQUIPE:
                if comercial._chave(vend) not in nomes:
                    raise ValueError(f"{vend} não está na lista de vendedores (RH área Comercial ou Parâmetros).")
                vend = nomes[comercial._chave(vend)]
            if not isinstance(per_val, dict):
                raise ValueError("Formato inválido das metas.")
            for per, v in per_val.items():
                if per not in PERIODOS:
                    raise ValueError(f"Período inválido: {per}.")
                v = _valor(v)
                antes = (atuais.get(vend) or {}).get(per)
                if v == antes:
                    continue
                if v is None:
                    con.execute("DELETE FROM metas_vendas WHERE ano=? AND periodo=? AND vendedor=?", (ano, per, vend))
                else:
                    con.execute("INSERT INTO metas_vendas (ano, periodo, vendedor, valor) VALUES (?,?,?,?) "
                                "ON CONFLICT(ano, periodo, vendedor) DO UPDATE SET valor=excluded.valor", (ano, per, vend, v))
                trilha.registrar(con, "meta de vendas", "metas_vendas", f"{ano}/{per}/{vend}", {"valor": antes}, {"valor": v})
        con.commit()
    return {"ok": True}


def _ating(real, meta):
    return round(real / meta, 4) if meta else None


def _fim_mes(ano, m) -> dt.date:
    return dt.date(ano, m, calendar.monthrange(ano, m)[1])


def _vazio():
    return {e: 0.0 for e in EMPRESAS}


class _Ano:
    """Vendas do ano em decêndios por empresa, para uma pessoa ou para a equipe."""

    def __init__(self, ano, vendas):
        self.ano = ano
        self.rd = [[_vazio() for _ in range(3)] for _ in range(12)]
        for v in vendas:
            e = v["empresa"] if v["empresa"] in EMPRESAS else EMPRESAS[0]
            self.rd[v["mes"] - 1][decendio(parse_date(v["data"])) - 1][e] += v["valor"]

    def emp(self, meses, dec=None) -> dict:
        out = _vazio()
        for m in meses:
            for k in ((dec,) if dec is not None else range(3)):
                for e, v in self.rd[m - 1][k].items():
                    out[e] += v
        return out

    def real(self, meses, dec=None) -> float:
        return round(sum(self.emp(meses, dec).values()), 2)


def _meses_de(per: str):
    if per.startswith("M"):
        return [int(per[1:])]
    if per.startswith("T"):
        q = int(per[1]) - 1
        return list(range(q * 3 + 1, q * 3 + 4))
    if per.startswith("S"):
        s = int(per[1]) - 1
        return list(range(s * 6 + 1, s * 6 + 7))
    return list(range(1, 13))


def _pct_periodo(R, per):
    return R["mensal_pct"] if per.startswith("M") else R["trimestre_pct"] if per.startswith("T") else \
        R["semestre_pct"] if per.startswith("S") else R["anual_pct"]


def _quadro(ano, nome, grav: dict, vendas: _Ano, regras, hoje, p, equipe_q=None) -> dict:
    """nome = vendedor ou EQUIPE. equipe_q = quadro da equipe (para quem ganha bônus pela equipe)."""
    eh_equipe = nome == EQUIPE

    def meta_mes(m, R):
        g = grav.get(f"M{m:02d}")
        if g is not None:
            return g
        if eh_equipe:
            if R is not None:
                return R.get("meta_equipe")
            return num(p.get("meta_vendas_mes")) or None          # antes das regras: a meta de Parâmetros, como antes
        x = CR.pessoa(R, nome)
        return R["meta_individual"] if x and x.get("meta") else None

    def tipo(R):
        if eh_equipe:
            return "equipe"
        x = CR.pessoa(R, nome)
        return x["bonus"] if x else "nenhum"

    def periodo(per):
        meses = _meses_de(per)
        fim = _fim_mes(ano, meses[-1])
        R = CR.em(regras, fim)
        if per.startswith("M"):
            meta = meta_mes(meses[0], R)
        else:
            meta = grav.get(per)
            if meta is None:
                vs = [meta_mes(m, R) for m in meses]
                meta = None if any(v is None for v in vs) else round(sum(vs), 2)
        real = vendas.real(meses)
        t = tipo(R) if R else "nenhum"
        bonus, base_emp = 0.0, None
        if R and t == "individual" and meta:
            if real >= meta:
                bonus, base_emp = real * _pct_periodo(R, per), vendas.emp(meses)
            elif per.startswith("M") and real >= meta * R["mensal_faixa_min"]:
                bonus, base_emp = real * R["mensal_faixa_pct"], vendas.emp(meses)
        elif R and t == "equipe" and not eh_equipe and equipe_q is not None:
            eq = equipe_q["_per"][per]
            bonus, base_emp = eq["_bonus_equipe"], eq["_emp"]
        elif eh_equipe and R and meta and real >= meta:
            bonus = real * _pct_periodo(R, per)            # o que ganha quem tem bônus pela equipe (o quadro não mostra)
        out = {"periodo": per, "meta": meta, "meta_propria": (not per.startswith("M")) and grav.get(per) is not None,
               "real": real, "ating": _ating(real, meta), "bonus": round(bonus, 2) if not eh_equipe else 0.0,
               "tipo": t, "regra": R["nome"] if R else None, "fechado": fim < hoje,
               "_emp": vendas.emp(meses), "_base": base_emp, "_bonus_equipe": round(bonus, 2) if eh_equipe else 0.0, "_fim": fim}
        return out

    per = {k: periodo(k) for k in PERIODOS}
    meses = []
    for m in range(1, 13):
        x = per[f"M{m:02d}"]
        decs = []
        for k in range(3):
            ult = (10, 20, calendar.monthrange(ano, m)[1])[k]
            fim = dt.date(ano, m, ult)
            R = CR.em(regras, fim)
            real = vendas.real([m], k)
            t = tipo(R) if R else "nenhum"
            if R and t == "individual":
                md = R["decendio_minimo"]
                bon = R["decendio_valor"] if real >= md else 0.0
            else:
                md, bon = (round(x["meta"] / 3, 2) if x["meta"] else None), 0.0
            decs.append({"decendio": k + 1, "meta": md, "real": real, "ating": _ating(real, md), "bonus": bon, "fechado": fim < hoje,
                         "tipo": t, "_emp": vendas.emp([m], k), "_fim": fim, "regra": R["nome"] if R else None})
        meses.append({**x, "mes": m, "decendios": decs})
    tri = [per[f"T{q}"] for q in range(1, 5)]
    sem = [per[f"S{s}"] for s in range(1, 3)]
    anual = per["A"]
    por_mes = [round(sum(d["bonus"] for d in x["decendios"]) + x["bonus"], 2) for x in meses]
    for q, t in enumerate(tri):
        por_mes[q * 3 + 2] = round(por_mes[q * 3 + 2] + t["bonus"], 2)
    for s, x in enumerate(sem):
        por_mes[s * 6 + 5] = round(por_mes[s * 6 + 5] + x["bonus"], 2)
    por_mes[11] = round(por_mes[11] + anual["bonus"], 2)
    tipos = {d["tipo"] for x in meses for d in x["decendios"]} | {x["tipo"] for x in per.values()}
    return {"meses": meses, "trimestres": tri, "semestres": sem, "ano": anual, "bonus_por_mes": por_mes,
            "bonus_total": round(sum(por_mes), 2), "tipos_bonus": sorted(tipos - {"nenhum"}), "_per": per}


def _limpa(q: dict) -> dict:
    """Tira os campos internos (empresa, data de fim) antes de mandar para a tela."""
    def lp(x):
        return {k: v for k, v in x.items() if not k.startswith("_")}
    return {**{k: v for k, v in q.items() if not k.startswith("_")},
            "meses": [{**lp(x), "decendios": [lp(d) for d in x["decendios"]]} for x in q["meses"]],
            "trimestres": [lp(x) for x in q["trimestres"]], "semestres": [lp(x) for x in q["semestres"]], "ano": lp(q["ano"])}


def _quadros(con, ano: int, hoje: dt.date, p: dict, todas: list[dict]):
    regras = p.get("_regras_com") if p.get("_regras_com") is not None else CR.carregar(con)
    lista = comercial.lista_vendedores(con, p, hoje)
    do_ano = [v for v in todas if v["ano"] == ano]
    gravadas = metas_gravadas(con, ano)
    nomes = [v["nome"] for v in lista]
    for v in do_ano:                                    # quem vendeu e não está mais na lista (ou o legado) também aparece
        if v["vendedor"] not in nomes:
            nomes.append(v["vendedor"])
    info = {v["nome"]: v for v in lista}
    equipe = _quadro(ano, EQUIPE, gravadas.get(EQUIPE, {}), _Ano(ano, do_ano), regras, hoje, p)
    pessoas = []
    for n in nomes:
        legado = n == comercial.LEGADO
        q = _quadro(ano, n, {} if legado else gravadas.get(n, {}), _Ano(ano, [v for v in do_ano if v["vendedor"] == n]),
                    [] if legado else regras, hoje, p, equipe)
        if legado and not any(x["real"] for x in q["meses"]):
            continue
        pessoas.append({"nome": n, "sem_bonus": not q["tipos_bonus"], "legado": legado,
                        "desligado": bool((info.get(n) or {}).get("desligado")), "origem": (info.get(n) or {}).get("origem"), **q})
    return pessoas, equipe, gravadas, lista, regras


def itens_dre(con, p: dict, hoje: dt.date | None = None) -> list[dict]:
    """Bônus para a DRE (linha 70): um item por pessoa e período com bônus, na data em que o período fecha,
    dividido entre as empresas pela venda que serviu de base."""
    regras = p.get("_regras_com") or []
    if not regras:
        return []
    hoje = hoje or dt.date.today()
    todas = comercial.vendas(con, None, p)
    anos = range(int(regras[0]["inicio"][:4]), max(hoje.year, int(regras[-1]["inicio"][:4])) + 1)
    out = []
    for ano in anos:
        pessoas, *_ = _quadros(con, ano, hoje, p, todas)
        for pe in pessoas:
            per = pe["_per"]
            itens = [(d, f"decêndio {d['decendio']} de {m['mes']:02d}/{ano}") for m in pe["meses"] for d in m["decendios"] if d["bonus"]]
            itens += [(x, f"{ROTULO[k]} de {ano}" if not k.startswith("M") else f"mês {k[1:]}/{ano}") for k, x in per.items() if x["bonus"]]
            for x, rot in itens:
                base = x.get("_base") or x["_emp"]
                tot = sum(base.values())
                if tot <= 0:
                    base, tot = {EMPRESAS[0]: 1.0}, 1.0
                split = {e: round(x["bonus"] * v / tot, 2) for e, v in base.items() if v}
                dif = round(x["bonus"] - sum(split.values()), 2)
                if dif:
                    k0 = max(split, key=lambda e: split[e])
                    split[k0] = round(split[k0] + dif, 2)
                pelo = " (pela meta da equipe)" if x.get("tipo") == "equipe" else ""
                out.append({"data": x["_fim"].isoformat(), "valor": x["bonus"], "por_empresa": split, "vendedor": pe["nome"],
                            "rotulo": f"Bônus {rot} · {pe['nome']}{pelo}", "regra": x.get("regra")})
    return out


def _novos_clientes(todas: list[dict]) -> set:
    """(tab, id) das vendas que foram o PRIMEIRO negócio do cliente (cliente_id; sem ele, o nome)."""
    primeiro: dict = {}
    for v in sorted(todas, key=lambda x: (x["data"], x["tab"], x["id"])):
        chave = ("id", v["cliente_id"]) if v.get("cliente_id") else ("nome", comercial._chave(v["cliente"]))
        if chave[1] in (None, "") or chave in primeiro:
            continue
        primeiro[chave] = (v["tab"], v["id"])
    return set(primeiro.values())


def calcular(con, ano: int, hoje: dt.date | None = None) -> dict:
    from . import dre
    hoje = hoje or dt.date.today()
    p = db.get_params(con)
    todas = comercial.vendas(con, None, p)
    pessoas, equipe, gravadas, lista, regras = _quadros(con, ano, hoje, p, todas)
    do_ano = [v for v in todas if v["ano"] == ano]

    # ---- cartão do vendedor (3/12/2026): comissão das vendas de cada mês (pela regra da data da venda, como na DRE
    # linha 28) e as vendas que formam o realizado, para o detalhe "quanto recebe" e a análise ao clicar no cartão
    campos = ("data", "mes", "codigo", "cliente", "tipo_nome", "valor", "empresa", "comissao", "status")
    for pe in pessoas:
        vs = [v for v in do_ano if v["vendedor"] == pe["nome"]]
        pe["comissao_por_mes"] = [round(sum(v["comissao"] for v in vs if v["mes"] == m), 2) for m in range(1, 13)]
        pe["vendas"] = [{k: v[k] for k in campos} for v in vs]

    # ---- CAC
    novos = _novos_clientes(todas)
    D = dre.compute(con, "TOTAL", ano)
    linhas = {r["codigo"]: r["valores"] for r in D["linhas"] if r.get("tipo") == "conta"}
    cac_mes = []
    bonus_mes = [round(sum(x["bonus_por_mes"][m] for x in pessoas), 2) for m in range(12)]
    for m in range(12):
        vs = [v for v in do_ano if v["mes"] == m + 1]
        com = sum(v["comissao"] for v in vs)
        nv = [v for v in vs if (v["tab"], v["id"]) in novos]
        contas = {c: round(num((linhas.get(c) or [0.0] * 12)[m]), 2) for c in CONTAS_CAC}
        cac_mes.append({"mes": m + 1, "comissao": round(com, 2), "bonus": bonus_mes[m], "marketing": contas[29],
                        "equipe": contas[30], "viagens": contas[32], "novos": len(nv), "vendas": len(vs),
                        "valor_novos": round(sum(v["valor"] for v in nv), 2)})

    def fecha(x):
        gasto = round(x["comissao"] + x["bonus"] + x["marketing"] + x["equipe"] + x["viagens"], 2)
        cac = round(gasto / x["novos"], 2) if x["novos"] else None
        ticket = round(x["valor_novos"] / x["novos"], 2) if x["novos"] else None
        return {**x, "gasto": gasto, "cac": cac, "ticket_novos": ticket, "cac_ticket": round(cac / ticket, 4) if cac and ticket else None}

    def junta(ms, rotulo):
        x = {"periodo": rotulo}
        for k in ("comissao", "bonus", "marketing", "equipe", "viagens", "novos", "vendas", "valor_novos"):
            x[k] = round(sum(cac_mes[m - 1][k] for m in ms), 2) if k not in ("novos", "vendas") else sum(cac_mes[m - 1][k] for m in ms)
        return fecha(x)

    cac = {"meses": [fecha(x) for x in cac_mes],
           "trimestres": [junta(range(q * 3 + 1, q * 3 + 4), f"T{q + 1}") for q in range(4)],
           "ano": junta(range(1, 13), "A"),
           "contas": {c: next((r["nome"] for r in D["linhas"] if r.get("codigo") == c), str(c)) for c in CONTAS_CAC}}

    do_ano_regras = [r for r in regras if r["inicio"] <= f"{ano}-12-31" and (not r.get("fim") or r["fim"] >= f"{ano}-01-01")]
    return {"ano": ano, "hoje": hoje.isoformat(), "pessoas": [_limpa(x) for x in pessoas], "equipe": _limpa(equipe),
            "metas": gravadas, "vendedores": [v["nome"] for v in lista if not v["desligado"]],
            "regras": do_ano_regras, "meta_equipe_padrao": num(p.get("meta_vendas_mes")) or None, "cac": cac}


def config(con) -> dict:
    """Comercial › Configurações: as regras com vigência e a lista de vendedores para montar uma regra."""
    p = db.get_params(con)
    lista = comercial.lista_vendedores(con, p)
    return {"regras": CR.carregar(con), "vendedores": [{"nome": v["nome"], "origem": v["origem"], "desligado": v["desligado"]} for v in lista],
            "padrao": CR._BASE, "comissao_parametros": num(p.get("comissao_aliquota"))}


def rota(method, parts, q, body, con, papel):
    """GET /comercial/orcado?ano= ; PUT /comercial/metas {ano, metas};
    GET /comercial/regras ; POST /comercial/regras ; PUT /comercial/regras/{id} ; POST /comercial/regras/{id}/excluir.
    Gravar: só administrador e master."""
    sub = parts[1] if len(parts) > 1 else ""
    body = body if isinstance(body, dict) else {}
    if sub == "orcado" and method == "GET":
        return calcular(con, int(q.get("ano") or db.get_params(con)["ano"]))
    if sub == "regras" and method == "GET" and len(parts) == 2:
        return config(con)
    if method in ("PUT", "POST", "DELETE") and papel not in ("admin", "master"):
        raise PermissionError("Só o administrador ou um master pode mudar metas e regras comerciais.")
    if sub == "metas" and method == "PUT":
        return salvar(con, body.get("ano"), body.get("metas"))
    if sub == "regras":
        if method == "POST" and len(parts) == 2:
            return {"id": CR.salvar(con, body)}
        if method == "PUT" and len(parts) == 3:
            return {"id": CR.salvar(con, body, int(parts[2]))}
        if method == "POST" and len(parts) == 4 and parts[3] == "excluir":
            CR.excluir(con, int(parts[2]))
            return {"ok": True}
    raise ValueError("Rota inexistente.")
