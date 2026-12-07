"""Pessoas – recibo de férias do CLT (4/12/2026, usuário: "como a lei diz").

  pagamento     até 2 dias antes do início (CLT art. 145); se cair em sábado, domingo ou feriado, no dia útil anterior
  valor         salário ÷ 30 × dias de férias (art. 142) + médias de variáveis (horas extras, §5º; digitadas) + 1/3
                (Constituição art. 7º XVII); abono pecuniário (art. 143, dias vendidos) + 1/3 do abono, sem INSS e sem IR
  descontos     INSS pela tabela progressiva sobre férias + 1/3 (confere com o recibo da contabilidade de 12/2026);
                IRRF calculado à parte do salário do mês, pela tabela mensal de 2026
  encargos      FGTS 8% sobre férias + 1/3 e INSS patronal da empresa (Lumeris no Simples: 0)
  salário       no mês, a folha paga só os dias fora das férias (mês comercial de 30 dias): pessoas_folha._clt
  contas        "Férias · nome" no dia do pagamento, e INSS/IRRF/FGTS nas guias do mês: pessoas_contas._planejar

Cada valor pode ser trocado à mão (rh_ferias.ajustes); vazio volta ao calculado. Estagiário (recesso) não tem recibo:
a bolsa continua normal."""
from __future__ import annotations

import calendar
import datetime as dt
import json

from . import db
from .util import norm_empresa, num, parse_date
from .pessoas_base import COD_SALARIO, _r2, inss_empregado, irrf_mensal, regras

CAMPOS = ("ferias", "medias", "terco", "inss", "irrf")


def data_pagamento(inicio: dt.date, fer) -> dt.date:
    d = inicio - dt.timedelta(days=2)
    while d.weekday() >= 5 or d.isoformat() in fer:
        d -= dt.timedelta(days=1)
    return d


def dias_no_mes(con, fid, ano, mes) -> int:
    """Dias corridos de férias programadas (RH › Férias) dentro do mês."""
    ini, fim = dt.date(ano, mes, 1), dt.date(ano, mes, calendar.monthrange(ano, mes)[1])
    n = 0
    for g in con.execute("SELECT inicio, dias FROM rh_ferias WHERE func_id=?", (fid,)):
        gi = parse_date(g["inicio"])
        if not gi:
            continue
        gf = gi + dt.timedelta(days=int(g["dias"]) - 1)
        a, b = max(gi, ini), min(gf, fim)
        if a <= b:
            n += (b - a).days + 1
    return n


def em_ferias(con, fid, dia: dt.date) -> bool:
    for g in con.execute("SELECT inicio, dias FROM rh_ferias WHERE func_id=?", (fid,)):
        gi = parse_date(g["inicio"])
        if gi and gi <= dia <= gi + dt.timedelta(days=int(g["dias"]) - 1):
            return True
    return False


def _ajustes(g):
    try:
        return {k: v for k, v in json.loads(g.get("ajustes") or "{}").items() if k in CAMPOS and v is not None}
    except (ValueError, TypeError):
        return {}


def recibo(g, f, p, fer):
    """Recibo estimado de uma programação de férias (g = linha de rh_ferias, f = funcionário)."""
    rg = regras(p)
    aj = _ajustes(g)
    s = num(f.get("salario"))
    ini = parse_date(g["inicio"])
    dias, abono_d = int(g["dias"]), int(g.get("abono_dias") or 0)
    v = {"ferias": s / 30 * dias, "medias": 0.0}
    for k in ("ferias", "medias"):
        if k in aj:
            v[k] = num(aj[k])
    v["terco"] = num(aj["terco"]) if "terco" in aj else (v["ferias"] + v["medias"]) / 3
    v["abono"] = s / 30 * abono_d
    v["terco_abono"] = v["abono"] / 3
    trib = v["ferias"] + v["medias"] + v["terco"]
    v["inss"] = num(aj["inss"]) if "inss" in aj else inss_empregado(trib, rg["inss_faixas"])
    v["irrf"] = num(aj["irrf"]) if "irrf" in aj else irrf_mensal(trib, v["inss"])
    v["bruto"] = trib + v["abono"] + v["terco_abono"]
    v["liquido"] = v["bruto"] - v["inss"] - v["irrf"]
    emp = norm_empresa(f.get("empresa"), "ILUMINAR")
    v["fgts"] = trib * num(p.get("folha_fgts_pct") or 8) / 100
    v["inss_patronal"] = trib * num(p.get(f"folha_inss_{emp.lower()}_pct")) / 100
    fim = ini + dt.timedelta(days=dias - 1)
    return {"id": g["id"], "func_id": f["id"], "nome": f["nome"], "empresa": emp, "area": (f.get("area") or "OBRA").upper(),
            "salario": s, "inicio": ini.isoformat(), "fim": fim.isoformat(), "retorno": (fim + dt.timedelta(days=1)).isoformat(),
            "dias": dias, "abono_dias": abono_d, "pagamento": data_pagamento(ini, fer).isoformat(),
            "codigo": COD_SALARIO.get(("CLT", (f.get("area") or "OBRA").upper()), 26),
            "valores": {k: _r2(x) for k, x in v.items()}, "ajustado": sorted(aj)}


def ferias_mes(con, ano, mes):
    """Recibos das férias de CLT pagas no mês (pela data de pagamento) e quem está de férias no mês."""
    p = db.get_params(con)
    fer = {r["data"] for r in con.execute("SELECT data FROM feriados")}
    funcs = {r["id"]: dict(r) for r in con.execute("SELECT * FROM funcionarios")}
    pagar, gozo = [], []
    ini_m, fim_m = dt.date(ano, mes, 1), dt.date(ano, mes, calendar.monthrange(ano, mes)[1])
    for r in con.execute("SELECT * FROM rh_ferias ORDER BY inicio"):
        g, f = dict(r), funcs.get(r["func_id"])
        if not f or str(f.get("tipo") or "").upper() != "CLT" or not parse_date(g["inicio"]):
            continue
        rc = recibo(g, f, p, fer)
        if rc["pagamento"][:7] == f"{ano}-{mes:02d}":
            pagar.append(rc)
        a, b = max(dt.date.fromisoformat(rc["inicio"]), ini_m), min(dt.date.fromisoformat(rc["fim"]), fim_m)
        if a <= b:
            gozo.append({"id": rc["id"], "func_id": rc["func_id"], "nome": rc["nome"], "inicio": rc["inicio"], "fim": rc["fim"],
                         "dias_no_mes": (b - a).days + 1, "pagamento": rc["pagamento"]})
    return {"pagar": pagar, "gozo": gozo, "total_liquido": _r2(sum(x["valores"]["liquido"] for x in pagar))}


def salvar_ajuste(con, gid, campo, valor):
    if campo not in CAMPOS:
        raise ValueError("Campo inválido.")
    with db.WRITE_LOCK:
        g = con.execute("SELECT * FROM rh_ferias WHERE id=?", (int(gid),)).fetchone()
        if not g:
            raise ValueError("Férias não encontradas.")
        aj = _ajustes(dict(g))
        if valor in (None, ""):
            aj.pop(campo, None)
        else:
            aj[campo] = num(valor)
        con.execute("UPDATE rh_ferias SET ajustes=? WHERE id=?", (json.dumps(aj) if aj else None, int(gid)))
        con.commit()
