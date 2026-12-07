"""Pessoas – folha e rateio: contagem do mês de cada pessoa (dias, faltas, horas normais e extras), calculadora do
custo e do que pagar (CLT: salário, faltas, adiantamento, VT, FGTS, INSS, provisões; cooperado: remuneração, Flash e
taxa), a folha do mês com os ajustes manuais da contabilidade, e o rateio do custo de mão de obra nos projetos.
Separado do pessoas.py em 16/11/2026 sem mudar comportamento (nenhum cálculo mudou); o pessoas.py continua oferecendo
todos estes nomes."""
from __future__ import annotations

import calendar
import datetime as dt

from . import db
from .util import norm_empresa, num
from .pessoas_base import SITUACOES, TRABALHO, _dias, _no_mes, _prox, _r2, _vinculado, atraso_horas, desligado, regras
from .pessoas_cadastro import funcionarios


def _horas_dia(sit, tipo_dia, extra, rg, atraso=0.0):
    """(horas normais, extras a 50%, extras a 100%, horas de atraso descontadas) de um dia. tipo_dia: 'util', 'sabado'
    ou 'domingo' (domingo ou feriado). Regra de 4/12/2026, igual para todos os vínculos: extra em dia útil e sábado +50%,
    domingo e feriado +100%; no sábado, domingo e feriado todas as horas trabalhadas são extras. Atraso / saída antecipada
    (2/12/2026) sai das horas do dia: das normais em dia útil, das extras no fim de semana e feriado. As horas extras do
    mesmo dia não compensam o atraso (usuário: os dois aparecem separados)."""
    if sit not in TRABALHO:
        return 0.0, 0.0, 0.0, 0.0
    h = rg["jornada"] if sit == "P" else rg["meio"]
    if tipo_dia == "sabado":
        return 0.0, max(h - atraso, 0.0) + extra, 0.0, 0.0
    if tipo_dia == "domingo":
        return 0.0, 0.0, max(h - atraso, 0.0) + extra, 0.0
    at = min(atraso, h)
    return h - at, extra, 0.0, at


def _tipo_dia(d, fer):
    """'domingo' (domingo ou feriado), 'sabado' ou 'util'. d em texto ISO."""
    wd = dt.date.fromisoformat(d).weekday()
    return "domingo" if wd == 6 or d in fer else "sabado" if wd == 5 else "util"


def _contagem(con, f, ano, mes, fer, rg):
    ini, fim = f"{ano}-{mes:02d}-01", f"{ano}-{mes:02d}-31"
    marc = {r["data"]: (r["situacao"], num(r["horas_extra"]), atraso_horas(r["atraso_min"], rg)) for r in con.execute(
        "SELECT data, situacao, horas_extra, atraso_min FROM presenca WHERE func_id=? AND data BETWEEN ? AND ?", (f["id"], ini, fim))}
    dias = [d for d in _dias(ano, mes) if _vinculado(f, d)]
    uteis = [d for d in dias if d.weekday() < 5 and d.isoformat() not in fer]
    c = {k: sum(1 for v in marc.values() if v[0] == k) for k in SITUACOES}
    por_dia = {}
    atraso_total, atraso_min, dias_atraso = 0.0, 0.0, 0
    sabados = domingos = 0
    for d, (s, he, at) in marc.items():
        td = _tipo_dia(d, fer)
        hn, h50, h100, at_dia = _horas_dia(s, td, he, rg, at)
        atraso_total += at_dia
        if at:
            atraso_min += at * 60
            dias_atraso += 1
        if s in TRABALHO and td == "sabado":
            sabados += 1
        elif s in TRABALHO and td == "domingo":
            domingos += 1
        if hn or h50 or h100:
            por_dia[d] = (hn, h50, h100)
    # DSR perdido (CLT, 4/12/2026): falta sem justificativa num dia útil tira o descanso remunerado do domingo da mesma
    # semana (Lei 605/49, art. 6º) — um por semana, só domingos deste mês dentro do vínculo
    dom_perdidos = set()
    for d, (s, _, _) in marc.items():
        x = dt.date.fromisoformat(d)
        if s == "F" and x.weekday() < 6:
            dom = x + dt.timedelta(days=6 - x.weekday())
            if dom.month == mes and _vinculado(f, dom):
                dom_perdidos.add(dom)
    pa, pm = _prox(ano, mes)
    uteis_prox = [d for d in _dias(pa, pm) if d.weekday() < 5 and d.isoformat() not in fer and _vinculado(f, d)]
    # VT é comprado no fim do mês para o mês seguinte (18/11/2026): os dias de férias já marcados não levam vale
    def _ferias(a, m):
        return {r[0] for r in con.execute("SELECT data FROM presenca WHERE func_id=? AND situacao='FE' AND data BETWEEN ? AND ?",
                                          (f["id"], f"{a}-{m:02d}-01", f"{a}-{m:02d}-31"))}
    fe_prox, fe_mes = _ferias(pa, pm), _ferias(ano, mes)
    # reflexo das horas extras no DSR: domingos + feriados ÷ dias úteis (seg a sáb) do mês
    dsr = [d for d in _dias(ano, mes) if d.weekday() == 6 or d.isoformat() in fer]
    return {"dias_uteis_vt_prox": sum(1 for d in uteis_prox if d.isoformat() not in fe_prox),
            "dias_uteis_vt_mes": sum(1 for d in uteis if d.isoformat() not in fe_mes),
            "dsr_dias": len(dsr), "dsr_uteis": len(_dias(ano, mes)) - len(dsr),
            "dias_vinculo": len(dias), "dias_uteis": len(uteis), "dias_uteis_prox": len(uteis_prox),
            # feriado de segunda a sexta é dia remunerado do contrato (usuário, 4/12/2026): soma aos dias úteis nos "dias pagos"
            "feriados_pagos": sum(1 for d in dias if d.weekday() < 5 and d.isoformat() in fer),
            "presentes": c["P"] + c["M"], "meio_periodo": c["M"], "faltas": c["F"], "atestados": c["A"],
            "ferias": c["FE"], "folgas": c["FO"],
            "extras": sabados + domingos, "sabados": sabados, "domingos": domingos, "dsr_perdidos": len(dom_perdidos),
            "horas_normais": round(sum(x[0] for x in por_dia.values()), 2),
            "horas_extras_50": round(sum(x[1] for x in por_dia.values()), 2), "horas_extras_100": round(sum(x[2] for x in por_dia.values()), 2),
            "horas_extras": round(sum(x[1] + x[2] for x in por_dia.values()), 2),
            "atraso_min": round(atraso_min), "dias_atraso": dias_atraso,
            "horas_atraso": round(atraso_total, 4),       # em dia útil, já fora das horas normais (4 casas: 11 min = 0,1833 h)
            "por_dia": por_dia, "nao_marcados": sum(1 for d in uteis if d.isoformat() not in marc)}


def _arred(x):
    """Centavos arredondados para cima a partir de 0,5 (como a contabilidade: 6% de 2.302,75 = 138,17)."""
    from decimal import ROUND_HALF_UP, Decimal
    return float(Decimal(str(round(x, 6))).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def _clt(f, cont, p, ajustes, rg, real):
    """CLT (18/11/2026), como a contabilidade calcula: salário − faltas + horas extras 60% + reflexo no DSR; desconta
    INSS (tabela progressiva), contribuição assistencial (1% do salário), VT (6% do salário, até o valor dos vales) e o
    adiantamento (40%). VT: comprado no fim do mês para o mês seguinte; o custo entra no mês em que é usado.
    Com o Extrato Mensal da contabilidade importado (folha_contabil), os valores reais substituem os estimados."""
    from .folha_contabil import resumo_pessoa
    from .pessoas_base import inss_empregado
    s = num(f.get("salario"))
    dias_mes = calendar.monthrange(cont["_ano"], cont["_mes"])[1]
    fator = min(cont["dias_vinculo"], 30) / 30 if cont["dias_vinculo"] < dias_mes else 1.0
    emp = norm_empresa(f.get("empresa"), "ILUMINAR")
    inss_pct = num(p.get(f"folha_inss_{emp.lower()}_pct")) / 100
    fgts_pct = num(p.get("folha_fgts_pct") or 8) / 100
    prov = str(p.get("folha_provisoes", "1")) == "1"
    aj = ajustes.get
    vh = s / rg["horas_mes"]
    vt_dia = num(f.get("vt_dia"))
    v = {}
    # VT: compra deste mês (para o próximo) e o que foi comprado no mês passado para usar neste
    v["vt_a_pagar"] = aj("vt") if aj("vt") is not None else vt_dia * cont["dias_uteis_vt_prox"]
    vt_uso = vt_dia * cont["dias_uteis_vt_mes"]
    desc_vt_uso = min(rg["vt_desconto"] * s, vt_uso)
    mensal, adiant = (real or {}).get("mensal"), (real or {}).get("adiantamento")
    if mensal:
        r, ra = resumo_pessoa(mensal), resumo_pessoa(adiant) if adiant else {}
        extras = sum(x["valor"] for x in mensal["rubricas"] if x["tipo"] == "P" and "EXTRA" in x["descricao"].upper())
        bruto = r.get("salario", 0.0)
        v.update({"salario_base": num(mensal.get("salario")) or s, "horas_extras": extras, "salario_bruto": bruto,
                  "ferias_pagas": r.get("ferias", 0.0), "vale_alimentacao": r.get("va", 0.0),
                  "inss_empregado": r.get("inss", 0.0), "irrf": round(r.get("irrf", 0.0) + ra.get("irrf", 0.0), 2),
                  "contribuicao": r.get("sindicato", 0.0),
                  "consignado": round(r.get("consignado", 0.0) + ra.get("consignado", 0.0) - r.get("consignado_estorno", 0.0), 2),
                  "seguro": r.get("seguro", 0.0) + ra.get("seguro", 0.0), "vt_desconto": r.get("vt", 0.0),
                  "adiantamento": ra.get("adiantamento") if adiant else num(mensal.get("salario") or s) * num(f.get("adiantamento_pct") if f.get("adiantamento_pct") is not None else 40) / 100,
                  "fgts": num(mensal.get("valor_fgts"))})
        v["adiantamento_liquido"] = num(adiant.get("liquido")) if adiant else v["adiantamento"]
        v["saldo_salario"] = aj("saldo") if aj("saldo") is not None else num(mensal.get("liquido"))
        base_prov = bruto
        fonte = "contabilidade"
    else:
        # 4/12/2026 (usuário): hora = salário ÷ 220; extra +50% (dia útil e sábado) e +100% (domingo e feriado), com reflexo
        # no DSR; falta desconta salário ÷ 30 por dia e o DSR da semana; IRRF pela tabela de 2026 (Lei 15.270/2025)
        from .pessoas_base import irrf_mensal
        base = s * fator
        # férias no mês (4/12/2026): os dias de férias são pagos no recibo de férias (pessoas_ferias); o salário do mês
        # paga os outros, no mês comercial de 30 dias (ex.: férias de 21 a 31/12 = 11 dias → salário de 19 dias)
        fe = cont.get("ferias_dias", 0)
        if fe:
            vinc = min(cont["dias_vinculo"], 30) if cont["dias_vinculo"] < dias_mes else 30
            dias_sal = 0 if fe >= min(cont["dias_vinculo"], dias_mes) else max(vinc - fe, 0)
            base = s * dias_sal / 30
            v["ferias_dias"], v["dias_salario"] = fe, dias_sal
        desc = s / 30 * cont["faltas"]
        desc_dsr = s / 30 * cont.get("dsr_perdidos", 0)
        desc_atraso = cont.get("horas_atraso", 0.0) * vh       # atraso / saída antecipada: hora normal, sem adicional
        ex50 = cont.get("horas_extras_50", 0.0) * vh * (1 + rg["adicional_clt"])
        ex100 = cont.get("horas_extras_100", 0.0) * vh * (1 + rg["adicional_100"])
        extras = ex50 + ex100
        dsr = extras * cont["dsr_dias"] / cont["dsr_uteis"] if cont["dsr_uteis"] else 0.0
        bruto = max(base - desc - desc_dsr - desc_atraso, 0) + extras + dsr
        if desc_atraso:
            v["desconto_atraso"] = -desc_atraso
        if desc_dsr:
            v["desconto_dsr"] = -desc_dsr
        adiantamento = s * num(f.get("adiantamento_pct") if f.get("adiantamento_pct") is not None else 40) / 100 * fator
        if fe and cont.get("ferias_no_adiant"):      # de férias no dia do vale: o vale é só dos dias de salário do mês
            adiantamento = s * num(f.get("adiantamento_pct") if f.get("adiantamento_pct") is not None else 40) / 100 * v["dias_salario"] / 30
        if aj("adiantamento") is not None:
            adiantamento = aj("adiantamento")
        inss_e = inss_empregado(bruto, rg["inss_faixas"])
        v.update({"salario_base": base, "desconto_faltas": -desc, "horas_extras_50": ex50, "horas_extras_100": ex100, "reflexo_dsr": dsr,
                  "salario_bruto": bruto, "vale_alimentacao": num(f.get("va_mensal")) * fator, "inss_empregado": inss_e,
                  "irrf": aj("irrf") if aj("irrf") is not None else irrf_mensal(bruto, inss_e),
                  "contribuicao": _arred(s * rg["contribuicao"] * fator), "consignado": 0.0, "seguro": 0.0,
                  "vt_desconto": _arred(min(rg["vt_desconto"] * s * fator, v["vt_a_pagar"])), "adiantamento": adiantamento,
                  "fgts": bruto * fgts_pct})
        v["adiantamento_liquido"] = adiantamento
        if adiant:                               # adiantamento do mês já importado (a folha mensal ainda não chegou)
            ra = resumo_pessoa(adiant)
            v["adiantamento"] = adiantamento = ra.get("adiantamento", adiantamento)
            v["adiantamento_liquido"] = num(adiant.get("liquido"))
        # o IR e o consignado retidos no adiantamento já saíram dele: no saldo só sai a diferença do IR do mês
        irrf_mes = v["irrf"]
        if adiant:
            ir_ad = ra.get("irrf", 0.0)
            irrf_mes = max(v["irrf"] - ir_ad, 0.0) if aj("irrf") is None else v["irrf"]
            v["irrf"] = round(irrf_mes + ir_ad, 2)
            v["consignado"] = ra.get("consignado", 0.0)
        v["irrf_saldo"] = irrf_mes
        liquido =(bruto + v["vale_alimentacao"] - v["inss_empregado"] - irrf_mes - v["contribuicao"] - v["vt_desconto"]
                   - adiantamento)
        v["saldo_salario"] = aj("saldo") if aj("saldo") is not None else max(liquido, 0)
        base_prov = bruto
        fonte = "adiantamento" if adiant else "estimado"
    if aj("fgts") is not None:
        v["fgts"] = aj("fgts")
    v["inss_patronal"] = aj("inss") if aj("inss") is not None else bruto * inss_pct
    v["vt"] = max(vt_uso - desc_vt_uso, 0.0)            # custo do VT usado neste mês (vales − desconto de 6%)
    v["provisao_ferias"] = base_prov / 12 * 4 / 3 if prov else 0.0
    v["provisao_13"] = base_prov / 12 if prov else 0.0
    v["encargos_provisoes"] = (v["provisao_ferias"] + v["provisao_13"]) * (fgts_pct + inss_pct)
    v["outros_beneficios"] = num(f.get("outros_beneficios"))
    retencoes = v["inss_empregado"] + v["irrf"] + v["contribuicao"] + v["consignado"] + v["seguro"]
    pagar = (v["adiantamento_liquido"] + v["saldo_salario"] + v["vt_a_pagar"] + v["fgts"] + v["inss_patronal"] + retencoes
             + v["outros_beneficios"])
    custo = (bruto + v["vale_alimentacao"] + v["vt"] + v["fgts"] + v["inss_patronal"] + v["provisao_ferias"] + v["provisao_13"]
             + v["encargos_provisoes"] + v["outros_beneficios"])
    return v, pagar, custo, extras, vh, fonte


def calcular_funcionario(f, cont, p, ajustes, ano, mes, real=None):
    """Calculadora de um funcionário no mês. Devolve as verbas, o total a pagar e o custo total da empresa.
    Regra de 4/12/2026, a mesma para todos os vínculos: valor da hora = salário ÷ 220 h; hora extra +50% em dia útil e
    sábado, +100% em domingo e feriado; falta desconta salário ÷ 30; atraso desconta a hora normal.
    Cooperado: o que vai para a cooperativa = remuneração + taxa (7%); o Flash é à parte (fechado no dia 25).
    CLT: veja _clt (DSR, INSS, IRRF 2026, contribuição, VT 6%; valores reais da contabilidade quando importados).
    Ajustes da tela (folha_ajustes) trocam o valor calculado numa exceção: adiantamento, saldo, remuneracao, vt, irrf…"""
    rg = regras(p)
    tipo = (f.get("tipo") or "CLT").upper()
    s = num(f.get("salario"))
    dias_mes = calendar.monthrange(ano, mes)[1]
    fator = min(cont["dias_vinculo"], 30) / 30 if cont["dias_vinculo"] < dias_mes else 1.0   # admissão/desligamento no mês
    P, F = cont["presentes"], cont["faltas"]
    hn = cont["horas_normais"]
    h50, h100 = cont.get("horas_extras_50", cont["horas_extras"]), cont.get("horas_extras_100", 0.0)
    emp = norm_empresa(f.get("empresa"), "ILUMINAR")
    inss_pct = num(p.get(f"folha_inss_{emp.lower()}_pct")) / 100
    fgts_pct = num(p.get("folha_fgts_pct") or 8) / 100
    prov = str(p.get("folha_provisoes", "1")) == "1"
    aj = lambda k: ajustes.get(k)
    v = {}
    if tipo == "TERCEIRIZADO":
        return {"tipo": tipo, "verbas": {}, "pagar": 0.0, "custo": 0.0, "valor_extras": 0.0, "valor_hora": None,
                "observacao": "Terceirizado: custo vem do cadastro do projeto."}
    diarista = tipo != "CLT" and (f.get("remuneracao_base") or "mensal") == "dia"
    vh = s / rg["jornada"] if diarista else s / rg["horas_mes"]
    ex50, ex100 = h50 * vh * (1 + rg["adicional"]), h100 * vh * (1 + rg["adicional_100"])
    extras = ex50 + ex100
    horas = {"valor_hora_extra": round(vh * (1 + rg["adicional"]), 2), "valor_hora_extra_100": round(vh * (1 + rg["adicional_100"]), 2)}
    if tipo == "CLT":
        v, pagar, custo, extras, vh, fonte = _clt(f, {**cont, "_ano": ano, "_mes": mes}, p, ajustes, rg, real)
        return {"tipo": tipo, "verbas": {k: _r2(x) for k, x in v.items()}, "pagar": _r2(pagar), "custo": _r2(custo),
                "valor_extras": _r2(extras), "valor_hora": round(vh, 2), **horas,
                "valor_hora_extra": round(vh * (1 + rg["adicional_clt"]), 2), "diarista": False, "fonte": fonte,
                "ajustado": sorted(k for k, x in ajustes.items() if x is not None)}
    else:   # COOPERADO e ESTAGIARIO
        at = cont.get("horas_atraso", 0.0)          # atraso / saída antecipada (2/12/2026): hora normal, sem adicional
        if diarista:                                 # hn já vem sem as horas de atraso (arredondado a 2 casas)
            v["horas_normais_valor"] = round(hn + at, 2) * vh
            valor = v["horas_normais_valor"] - at * vh + extras
        else:
            v["salario_base"] = s * fator
            v["desconto_faltas"] = -s / 30 * F
            valor = max(s * fator - s / 30 * F - at * vh, 0) + extras
        if at:
            v["desconto_atraso"] = -at * vh
        v["horas_extras_50"], v["horas_extras_100"] = ex50, ex100
        if aj("remuneracao") is not None:            # exceção digitada na tela
            valor = aj("remuneracao")
        v["remuneracao"] = valor
        if tipo == "COOPERADO":
            fb = num(f.get("flash_valor"))
            por_dia = (f.get("flash_base") or "mensal") == "dia"
            v["flash"] = fb * P if por_dia else fb * fator
            v["flash_a_pagar"] = aj("vt") if aj("vt") is not None else (fb * cont["dias_uteis_prox"] if por_dia else fb)
            v["taxa_cooperativa"] = valor * num(f.get("taxa_coop_pct")) / 100
            ben_custo, ben_pagar = v["flash"], v["flash_a_pagar"]
        else:
            v["vt"] = num(f.get("vt_dia")) * P
            v["vt_a_pagar"] = aj("vt") if aj("vt") is not None else num(f.get("vt_dia")) * cont["dias_uteis_prox"]
            ben_custo, ben_pagar = v["vt"], v["vt_a_pagar"]
        v["outros_beneficios"] = num(f.get("outros_beneficios"))
        base_v = valor + v.get("taxa_cooperativa", 0.0) + v["outros_beneficios"]
        pagar = base_v + ben_pagar          # benefício pago no fim do mês, referente ao mês seguinte
        custo = base_v + ben_custo          # benefício usado neste mês (dias trabalhados)
    return {"tipo": tipo, "verbas": {k: _r2(x) for k, x in v.items()}, "pagar": _r2(pagar), "custo": _r2(custo),
            "valor_extras": _r2(extras), "valor_hora": round(vh, 2), **horas, "diarista": diarista,
            "ajustado": sorted(k for k, x in ajustes.items() if x is not None)}


def folha(con, ano, mes, quadro=False):
    """4/12/2026 (usuário): desligado nunca aparece em contas ou quadros, só na aba Desligados. Desligado até o fim do
    mês (data de desligamento ou inativo), com rescisão em rascunho ou sem rescisão, é tratado como a rescisão
    confirmada: a folha só paga o adiantamento CLT que venceu antes da saída; o resto vai na rescisão/acerto.
    quadro=True (tela da folha): tira essas linhas. quadro=False (contas, custo das obras, recibo): a linha fica
    marcada, porque o trabalho até a saída é custo real da obra. Exceção: rescisão confirmada com o salário do mês
    pago pela folha normal (salario_na_folha)."""
    ano, mes = int(ano), int(mes)
    fim_mes = dt.date(ano, mes, calendar.monthrange(ano, mes)[1])
    pela_folha = {r[0] for r in con.execute(
        "SELECT func_id FROM rescisoes WHERE status='confirmada' AND COALESCE(salario_na_folha,0)=1 AND data_saida BETWEEN ? AND ?",
        (f"{ano}-{mes:02d}-01", f"{ano}-{mes:02d}-31"))}
    p = db.get_params(con)
    rg = regras(p)
    fer = {r["data"] for r in con.execute("SELECT data FROM feriados")}
    ajustes = {}
    for r in con.execute("SELECT * FROM folha_ajustes WHERE ano=? AND mes=?", (ano, mes)):
        ajustes.setdefault(r["func_id"], {})[r["campo"]] = r["valor"]
    # rescisão confirmada no mês com o salário do mês pago na própria rescisão (pessoas_rescisao): a linha fica (custo e
    # rateio do mês), marcada, e as contas a pagar dessa pessoa não são geradas pela folha (só o adiantamento já vencido)
    saidas = {r["func_id"]: {"id": r["id"], "data_saida": r["data_saida"]} for r in con.execute(
        "SELECT id, func_id, data_saida FROM rescisoes WHERE status='confirmada' AND COALESCE(salario_na_folha,0)=0 "
        "AND data_saida BETWEEN ? AND ?", (f"{ano}-{mes:02d}-01", f"{ano}-{mes:02d}-31"))}
    from .folha_contabil import registros
    reais = registros(con, ano, mes)              # Extrato Mensal da contabilidade importado (valores reais)
    linhas = []
    for f in funcionarios(con):
        if not _no_mes(f, ano, mes):
            continue
        cont = _contagem(con, f, ano, mes, fer, rg)
        if not f["ativo"] and cont["presentes"] == 0:
            continue
        if str(f.get("tipo") or "").upper() == "CLT":     # férias (4/12/2026): o salário do mês só paga os dias fora delas
            from .pessoas_ferias import dias_no_mes, em_ferias
            dia_ad = min(max(int(num(p.get("folha_dia_adiantamento") or 15)), 1), calendar.monthrange(ano, mes)[1])
            cont["ferias_dias"] = dias_no_mes(con, f["id"], ano, mes)
            cont["ferias_no_adiant"] = bool(cont["ferias_dias"]) and em_ferias(con, f["id"], dt.date(ano, mes, dia_ad))
        calc = calcular_funcionario(f, cont, p, ajustes.get(f["id"], {}), ano, mes, reais.get(f["id"]))
        # custo por hora: a parte "base" (salário, benefícios, encargos) dividida pelas horas normais;
        # as horas extras levam o próprio valor (com 50%) para o dia em que aconteceram
        hn, hx = cont["horas_normais"], cont["horas_extras"]
        base = calc["custo"] - calc["valor_extras"]
        ch_base = base / hn if hn else (base / hx if hx else 0.0)
        ch_extra = (calc["valor_extras"] / hx if hx else 0.0) + (0.0 if hn else ch_base)
        horas = hn + hx
        linhas.append({"funcionario": f, "contagem": {k: v for k, v in cont.items() if k != "por_dia"}, **calc,
                       "ajustes": ajustes.get(f["id"], {}), "_por_dia": cont["por_dia"],
                       "custo_hora": _r2(calc["custo"] / horas) if horas else None, "_ch_base": ch_base, "_ch_extra": ch_extra,
                       # custo por dia: o custo do mês ÷ os dias do mês (marcados + dias úteis ainda sem marcação). Antes
                       # dividia só pelos dias já marcados e no começo do mês dava valores enormes (4/12/2026)
                       "custo_dia": _r2(calc["custo"] / (cont["presentes"] + cont["nao_marcados"])) if cont["presentes"] else None})
        saida = saidas.get(f["id"])
        if saida is None and f["id"] not in pela_folha and desligado(f, fim_mes):
            saida = {"id": None, "data_saida": str(f.get("desligamento") or "")[:10]}
        if saida is not None:      # a pagar pela folha = só o adiantamento que vence até a saída (o resto vai na rescisão)
            dia_adiant = min(max(int(num(p.get("folha_dia_adiantamento") or 15)), 1), calendar.monthrange(ano, mes)[1])
            fica = calc["tipo"] == "CLT" and f"{ano}-{mes:02d}-{dia_adiant:02d}" <= saida["data_saida"]
            linhas[-1]["rescisao"] = saida
            linhas[-1]["pagar"] = calc["verbas"].get("adiantamento", 0.0) if fica else 0.0
            linhas[-1]["_desligado"] = True
    if quadro:
        linhas = [l for l in linhas if not l.get("_desligado")]
    ger = {r["folha_ref"]: dict(r) for r in con.execute("SELECT id, folha_ref, valor, status, data_pagamento FROM custos WHERE folha_ref LIKE ?", (f"{ano}-{mes:02d}:%",))}
    return {"ano": ano, "mes": mes, "linhas": linhas, "total_pagar": _r2(sum(l["pagar"] for l in linhas)),
            "total_custo": _r2(sum(l["custo"] for l in linhas)), "contas_geradas": len(ger), "regras": rg,
            "contas_pagas": sum(1 for g in ger.values() if g["data_pagamento"] or str(g["status"] or "").upper() == "OK")}


def folha_publica(con, ano, mes):
    """Folha para a tela (sem os campos internos do rateio)."""
    r = folha(con, ano, mes, quadro=True)
    for l in r["linhas"]:
        for k in ("_por_dia", "_ch_base", "_ch_extra", "_desligado"):
            l.pop(k, None)
    from .pessoas_ferias import ferias_mes
    r["ferias"] = ferias_mes(con, int(ano), int(mes))          # aba Férias da Folha de pagamento (4/12/2026)
    return r


CAMPOS_AJUSTE = ("saldo", "fgts", "inss", "vt", "adiantamento", "remuneracao", "irrf")


def salvar_ajuste(con, ano, mes, fid, campo, valor):
    # 4/12/2026: exceções digitadas na Folha de pagamento — adiantamento, saldo e IRRF (CLT), remuneração (cooperado e
    # estagiário), VT/Flash do mês seguinte, FGTS e INSS. Vazio volta ao valor calculado.
    if campo not in CAMPOS_AJUSTE:
        raise ValueError("Campo inválido.")
    with db.WRITE_LOCK:
        if valor in (None, ""):
            con.execute("DELETE FROM folha_ajustes WHERE ano=? AND mes=? AND func_id=? AND campo=?", (int(ano), int(mes), int(fid), campo))
        else:
            con.execute("INSERT INTO folha_ajustes (ano, mes, func_id, campo, valor) VALUES (?,?,?,?,?) ON CONFLICT(ano, mes, func_id, campo) DO UPDATE SET valor=excluded.valor",
                        (int(ano), int(mes), int(fid), campo, num(valor)))
        con.commit()


# ------------------------------------------------------------------ custo de mão de obra nos projetos
def _meses_com_presenca(con):
    return sorted({(int(r[0][:4]), int(r[0][5:7])) for r in con.execute("SELECT DISTINCT substr(data,1,7) FROM presenca") if r[0]})


def _custo_horas(l, rg):
    """(custo da hora normal, hora extra 50%, hora extra 100%, base) para as OBRAS: valor da hora × horas do dia
    (dia inteiro = jornada, meio período = 4 h). 4/12/2026 (usuário): a hora é a mesma da folha, salário ÷ 220, para
    todos; a "diária de obra" do cadastro deixou de ser usada. Extra +50% em dia útil e sábado, +100% domingo e feriado.
    (A DRE mensal usa sempre o valor pago; isto vale só para custo/DRE do projeto.)"""
    f = l["funcionario"]
    if l.get("diarista"):
        vh, base = num(f.get("salario")) / rg["jornada"], "diária"
    else:
        vh, base = num(f.get("salario")) / rg["horas_mes"], f"salário ÷ {rg['horas_mes']:g} h"
    ad = rg["adicional_clt"] if l.get("tipo") == "CLT" else rg["adicional"]
    return vh, vh * (1 + ad), vh * (1 + rg["adicional_100"]), base


def rateio(con, ano=None, mes=None):
    """Custo de cada dia trabalhado (horas normais × custo da hora + horas extras × valor da extra) distribuído pelos
    locais do dia. Dia inteiro = jornada (9 h), meio período = 4 h. Devolve linhas (local, mês, pessoa, dias, horas, valor)."""
    meses = [(int(ano), int(mes))] if ano and mes else _meses_com_presenca(con)
    out = []
    for a, m in meses:
        fl = {l["funcionario"]["id"]: l for l in folha(con, a, m)["linhas"]}
        ini, fim = f"{a}-{m:02d}-01", f"{a}-{m:02d}-31"
        locais = {}
        for r in con.execute("SELECT func_id, data, destino FROM presenca_locais WHERE data BETWEEN ? AND ?", (ini, fim)):
            locais.setdefault((r["func_id"], r["data"]), []).append(r["destino"])
        acc = {}
        rg = regras(db.get_params(con))
        for fid, l in fl.items():
            ch, cx, cx100, base = _custo_horas(l, rg)
            for d, (hn, h50, h100) in l["_por_dia"].items():
                hx = h50 + h100
                valor = hn * ch + h50 * cx + h100 * cx100
                if valor <= 0:
                    continue
                ls = locais.get((fid, d)) or ["(sem local)"]
                for dest in ls:
                    x = acc.setdefault((dest, fid), {"destino": dest, "ano": a, "mes": m, "func_id": fid, "nome": l["funcionario"]["nome"],
                                                     "dias": 0.0, "horas": 0.0, "horas_extras": 0.0, "valor": 0.0, "base": base,
                                                     "valor_hora": round(ch, 2)})
                    x["dias"] += 1 / len(ls)
                    x["horas"] += (hn + hx) / len(ls)
                    x["horas_extras"] += hx / len(ls)
                    x["valor"] += valor / len(ls)
        for x in acc.values():
            x["dias"], x["horas"], x["horas_extras"], x["valor"] = round(x["dias"], 2), round(x["horas"], 1), round(x["horas_extras"], 1), _r2(x["valor"])
            out.append(x)
    return out


LINHA_EQUIPE = {"CLT": 26, "COOPERADO": 25, "TERCEIRIZADO": 20}     # linha da DRE da mão de obra da presença, pelo vínculo


def mao_obra_projetos_linhas(con):
    """{(tabela, id): {código da DRE: custo}}: a mesma soma de mao_obra_projetos, separada pelo vínculo de quem trabalhou
    (27/11/2026), como a folha já lança: CLT na 26, cooperado na 25, diarista terceirizado na 20; outros (estágio) na 26."""
    tipos = {r["id"]: str(r["tipo"] or "CLT").upper() for r in con.execute("SELECT id, tipo FROM funcionarios")}
    out = {}
    for x in rateio(con):
        t, _, r = x["destino"].partition(":")
        if r.isdigit():
            cod = LINHA_EQUIPE.get(tipos.get(x["func_id"], "CLT"), 26)
            d = out.setdefault((t, int(r)), {})
            d[cod] = _r2(d.get(cod, 0.0) + x["valor"])
    return out


def mao_obra_projetos(con):
    """{(tabela, id): custo de mão de obra própria} para somar no custo dos projetos."""
    out = {}
    for x in rateio(con):
        t, _, r = x["destino"].partition(":")
        if r.isdigit():
            out[(t, int(r))] = _r2(out.get((t, int(r)), 0.0) + x["valor"])
    return out
