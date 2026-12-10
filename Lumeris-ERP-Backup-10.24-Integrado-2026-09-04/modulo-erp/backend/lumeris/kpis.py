"""Indicadores (KPIs), resumo executivo e fluxo de caixa."""
from __future__ import annotations

import datetime as dt

from . import db, dre as dre_mod
from .util import MESES, MESES_LONGOS, month_end, norm_empresa, num, parse_date, safe_div

# (chave, nome, unidade, grupo)
KPI_DEF = [
    ("receita_bruta", "Receita bruta", "R$", "RESULTADO E RENTABILIDADE"),
    ("receita_liquida", "Receita líquida", "R$", "RESULTADO E RENTABILIDADE"),
    ("crescimento_rl", "Crescimento da receita líquida (mês a mês)", "%", "RESULTADO E RENTABILIDADE"),
    ("margem_bruta", "Margem bruta", "%", "RESULTADO E RENTABILIDADE"),
    ("ebitda", "EBITDA", "R$", "RESULTADO E RENTABILIDADE"),
    ("margem_ebitda", "Margem EBITDA", "%", "RESULTADO E RENTABILIDADE"),
    ("lucro_liquido", "Lucro líquido", "R$", "RESULTADO E RENTABILIDADE"),
    ("margem_liquida", "Margem líquida", "%", "RESULTADO E RENTABILIDADE"),
    ("cmv_rl", "CMV (equipamentos) / receita líquida", "%", "ESTRUTURA DE CUSTOS E PONTO DE EQUILÍBRIO"),
    ("comercial_rl", "Despesas comerciais / receita líquida", "%", "ESTRUTURA DE CUSTOS E PONTO DE EQUILÍBRIO"),
    ("adm_rl", "Despesas administrativas / receita líquida", "%", "ESTRUTURA DE CUSTOS E PONTO DE EQUILÍBRIO"),
    ("margem_contribuicao", "Margem de contribuição (% da receita bruta)", "%", "ESTRUTURA DE CUSTOS E PONTO DE EQUILÍBRIO"),
    ("custos_fixos", "Custos e despesas fixos", "R$", "ESTRUTURA DE CUSTOS E PONTO DE EQUILÍBRIO"),
    ("ponto_equilibrio", "Ponto de equilíbrio (receita bruta mensal)", "R$", "ESTRUTURA DE CUSTOS E PONTO DE EQUILÍBRIO"),
    ("margem_seguranca", "Margem de segurança sobre o ponto de equilíbrio", "%", "ESTRUTURA DE CUSTOS E PONTO DE EQUILÍBRIO"),
    ("ticket_medio", "Ticket médio por projeto entregue", "R$", "EFICIÊNCIA DO NEGÓCIO SOLAR"),
    ("receita_colaborador", "Receita bruta por colaborador", "R$", "EFICIÊNCIA DO NEGÓCIO SOLAR"),
    ("bookings", "Receita contratada (bookings)", "R$", "COMERCIAL"),
    ("ticket_venda", "Ticket médio de venda (receita contratada ÷ contratos)", "R$", "COMERCIAL"),
    ("backlog", "Carteira a instalar (backlog)", "R$", "COMERCIAL"),
    ("leads", "Leads", "Qntd", "COMERCIAL"),
    ("propostas", "Propostas", "Qntd", "COMERCIAL"),
    ("conv_proposta", "Conversão de leads em propostas", "%", "COMERCIAL"),
    ("conv_contrato", "Conversão de propostas em contratos", "%", "COMERCIAL"),
    ("cac", "CAC (comissões + marketing + equipe comercial) por contrato", "R$", "COMERCIAL"),
    ("financiadas_pct", "Vendas financiadas / receita contratada", "%", "COMERCIAL"),
    ("saldo_estoque", "Saldo de estoque", "R$", "CAIXA, CRÉDITO E LIQUIDEZ"),
    ("giro_estoque", "Giro do estoque (saídas do mês ÷ saldo final)", "x", "CAIXA, CRÉDITO E LIQUIDEZ"),
    ("cobertura_estoque", "Cobertura do estoque (saldo ÷ requisição do mês)", "dias", "CAIXA, CRÉDITO E LIQUIDEZ"),
    ("compras_estoque", "Entradas de estoque no mês (compras)", "R$", "CAIXA, CRÉDITO E LIQUIDEZ"),
    ("contas_receber", "Contas a receber (total em aberto)", "R$", "CAIXA, CRÉDITO E LIQUIDEZ"),
    ("contas_pagar", "Contas a pagar (total em aberto)", "R$", "CAIXA, CRÉDITO E LIQUIDEZ"),
    ("dso", "Prazo médio de recebimento (DSO)", "dias", "CAIXA, CRÉDITO E LIQUIDEZ"),
    ("inadimplencia", "Inadimplência (vencido há mais de 30 dias) / contas a receber", "%", "CAIXA, CRÉDITO E LIQUIDEZ"),
    ("pdd_pct", "PDD (vencido há mais de 90 dias) / receita bruta", "%", "CAIXA, CRÉDITO E LIQUIDEZ"),
    ("resultado_fin_rl", "Resultado financeiro líquido / receita líquida", "%", "CAIXA, CRÉDITO E LIQUIDEZ"),
]

NOTAS = [
    "Margem de contribuição = margem mínima do contrato (Parâmetros).",
    'Ponto de equilíbrio = custos operacionais (custos e despesas de natureza "Fixo") ÷ margem mínima do contrato. A natureza de cada conta está em Parâmetros e pode ser ajustada.',
    "Receita e custos de projetos entram na DRE no mês da CONCLUSÃO (entrega técnica).",
    "DSO = contas a receber ÷ receita bruta do mês × 30. CAC = comissões + marketing + salários comerciais ÷ contratos fechados no mês.",
    "Contas a receber, inadimplência e PDD vêm do módulo Contas a receber / pagar (foto de hoje, no mês de fechamento): vale a data prevista do recebimento; "
    "o que não foi baixado e está vencido há mais de 30 dias é inadimplência, e há mais de 90 dias, PDD (prazos em Parâmetros).",
    "Estoque: saldo, entradas e requisição são do grupo (não separam por empresa).",
    "As metas estão em branco de propósito: defina-as com a diretoria. A coluna Acum. ano soma ou consolida os 12 meses do ano de referência.",
]


def _in_visao(r, visao, p, tabela=None):
    return visao == "TOTAL" or dre_mod.empresa_do(r, p, tabela) == visao


def dm_series(data, ano, indicador, visao):
    """Série mensal (12 posições) do bloco 'dados mensais' de Parâmetros para a visão.
    Estoque vale para o grupo todo (empresa GERAL); os demais somam as empresas no Total.
    Mês sem valor informado (ou soma zero) fica None, como na planilha."""
    geral = indicador in db.INDICADORES_GERAIS
    vals = [None] * 12
    for r in data.get("dados_mensais", []):
        if r["indicador"] != indicador or int(r["ano"]) != ano or r["valor"] is None:
            continue
        if geral != (r["empresa"] == "GERAL"):
            continue
        if not geral and visao != "TOTAL" and r["empresa"] != visao:
            continue
        m = int(r["mes"]) - 1
        if 0 <= m < 12:
            vals[m] = (vals[m] or 0.0) + float(r["valor"])
    return [v if v else None for v in vals]


def _ratio(a, b):
    return [safe_div(x, y) for x, y in zip(a, b)]


def _month_of(d, ano):
    return d.month - 1 if d and d.year == ano else None


def operacional_series(p, data, ano):
    leads, props, ent, sai = [None] * 12, [None] * 12, [None] * 12, [None] * 12
    for r in data["operacional"]:
        if int(r.get("ano") or 0) != ano:
            continue
        m = int(r.get("mes") or 0) - 1
        if 0 <= m < 12:
            leads[m] = r.get("leads")
            props[m] = r.get("propostas")
            ent[m] = r.get("estoque_entradas")
            sai[m] = r.get("estoque_saidas")
    return leads, props, ent, sai


def contas_receber_fechamento(p, data, visao, ano, mes):
    """Contas a receber no mês de fechamento (regra da planilha): saldo a receber de todos os projetos de instalação
    e manutenção (venda − entrada − final) + parcelas de manutenção contínua não pagas com vencimento até o fim do mês.
    Retorna (total, vencido_há_mais_de_30_dias)."""
    ref = month_end(ano, mes)
    total = 0.0
    for t in ("instalacao", "manutencao"):
        for r in data[t]:
            if not _in_visao(r, visao, p) or num(r.get("venda_valor")) < 0:
                continue
            bx = data.get("contas_baixas", {}).get((t, str(r.get("id"))))
            total += num(r.get("venda_valor")) - num(r.get("entrada")) - num(r.get("final")) - (bx[0] if bx else 0.0)
    late = 0.0
    for r in data["continua"]:
        if not _in_visao(r, visao, p, "continua"):
            continue
        if str(r.get("status") or "").strip().upper() == "PAGO":
            continue
        venc = parse_date(r.get("vencimento"))
        if venc is None or venc > ref:
            continue
        v = num(r.get("venda_valor"))
        total += v
        if (ref - venc).days > 30:
            late += v
    return total, late


def compute_kpis(con=None, visao="TOTAL", ano=None, loaded=None, dre_result=None):
    p, data = loaded if loaded else dre_mod.load_all(con)
    visao = (visao or "TOTAL").upper()
    ano = int(ano or p["ano"])
    D = dre_result or dre_mod.compute(visao=visao, ano=ano, loaded=(p, data))
    S = D["series"]
    lines = {r["codigo"]: r["valores"] for r in D["linhas"] if r["tipo"] == "conta"}
    z = [0.0] * 12

    # ---- séries de projetos
    entregues = [0] * 12
    bookings, book_inst, contratos, financ = [0.0] * 12, [0.0] * 12, [0] * 12, [0.0] * 12
    backlog = [0.0] * 12
    for r in data["instalacao"]:
        if not _in_visao(r, visao, p):
            continue
        d = parse_date(r.get("data_conclusao"))
        m = _month_of(d, ano)
        if m is not None:
            entregues[m] += 1
        i = parse_date(r.get("inicio"))
        m = _month_of(i, ano)
        if m is not None:
            v = num(r.get("venda_valor"))
            bookings[m] += v
            book_inst[m] += v
            contratos[m] += 1
            if str(r.get("mod_pagto") or "").strip().upper().startswith("FIN"):
                financ[m] += v
        for mm in range(12):
            ref = month_end(ano, mm + 1)
            if i is not None and i <= ref and (d is None or d > ref):
                backlog[mm] += num(r.get("venda_valor"))
    entregues_man = [0] * 12
    for r in data["manutencao"]:
        if not _in_visao(r, visao, p):
            continue
        m = _month_of(parse_date(r.get("data_conclusao")), ano)
        if m is not None:
            entregues_man[m] += 1
        m = _month_of(parse_date(r.get("data")), ano)
        if m is not None:
            bookings[m] += num(r.get("venda_valor"))
            contratos[m] += 1

    leads, props, ent, sai_op = operacional_series(p, data, ano)
    # Estoque (regra da planilha v2): saldo de fim de mês e saídas informados por empresa em Parâmetros.
    saldo = dm_series(data, ano, "estoque_saldo", visao)
    sai = dm_series(data, ano, "estoque_saidas", visao)
    if not any(v is not None for v in saldo) and any(v is not None for v in ent + sai_op):
        # compatibilidade: quem já lançava entradas/saídas na aba Operacional continua com o saldo calculado
        run = num(p.get("estoque_inicial"))
        for m in range(12):
            if ent[m] is None and sai_op[m] is None:
                continue
            run += num(ent[m]) - num(sai_op[m])
            saldo[m] = run
        sai = [sai_op[m] if sai_op[m] else None for m in range(12)]
    compras = dm_series(data, ano, "estoque_entradas", visao)
    if not any(v is not None for v in compras) and any(v is not None for v in ent):
        compras = [ent[m] if ent[m] else None for m in range(12)]
    headcount = dm_series(data, ano, "headcount", visao)
    colab_padrao = num(p.get("colaboradores"))
    if not any(v is not None for v in headcount) and colab_padrao and visao == "TOTAL":
        headcount = [colab_padrao] * 12
    mes_f0 = int(p["mes_fechamento"])
    cr, venc30, pdd_v, cp = [None] * 12, [None] * 12, [None] * 12, [None] * 12
    rec = None
    if 1 <= mes_f0 <= 12:
        if con is not None:
            # fonte única: Contas a receber / pagar (itens em aberto com a data prevista de cada recebimento)
            from . import contas as contas_mod
            its = contas_mod.itens(con)["itens"]
            rec = contas_mod.resumo_receber(its, visao, dias_inad=int(p.get("inadimplencia_dias") or 30),
                                            dias_pdd=int(p.get("pdd_dias") or 90))
            cr[mes_f0 - 1], venc30[mes_f0 - 1], pdd_v[mes_f0 - 1] = rec["total"], rec["inadimplencia"], rec["pdd"]
            cp[mes_f0 - 1] = round(sum(i["valor"] for i in its if i["tipo"] == "pagar" and i["status"] != "Baixado"
                                       and (visao == "TOTAL" or i.get("empresa") == visao)), 2)
        else:
            cr[mes_f0 - 1], venc30[mes_f0 - 1] = contas_receber_fechamento(p, data, visao, ano, mes_f0)

    rb, rl = S["rb"], S["rl"]
    # Regra definida pela diretoria: a margem de contribuição é a margem mínima do contrato (Parâmetros)
    # e o ponto de equilíbrio = custos operacionais (fixos) ÷ margem mínima.
    mm = num(p.get("margem_minima"))
    mc = [mm if mm > 0 else None] * 12
    pe = [safe_div(f, mm) if (mm > 0 and f) else None for f in S["fixos"]]
    cac_num = [lines[28][m] + lines[29][m] + lines[30][m] for m in range(12)]
    growth = [None] + [safe_div(rl[m] - rl[m - 1], rl[m - 1]) if rl[m - 1] else None for m in range(1, 12)]

    K = {
        "receita_bruta": rb, "receita_liquida": rl, "crescimento_rl": growth,
        "margem_bruta": _ratio(S["lb"], rl), "ebitda": S["ebitda"],
        "margem_ebitda": _ratio(S["ebitda"], rl), "lucro_liquido": S["ll"],
        "margem_liquida": _ratio(S["ll"], rl),
        "cmv_rl": _ratio(S["cmv"], rl), "comercial_rl": _ratio(S["com"], rl),
        "adm_rl": _ratio(S["adm"], rl), "margem_contribuicao": mc, "custos_fixos": S["fixos"],
        "ponto_equilibrio": pe,
        "margem_seguranca": [safe_div(rb[m] - pe[m], rb[m]) if pe[m] is not None else None for m in range(12)],
        "ticket_medio": [safe_div(lines[1][m], entregues[m]) for m in range(12)],
        "receita_colaborador": [safe_div(rb[m], headcount[m]) for m in range(12)],
        "bookings": bookings, "backlog": backlog, "leads": leads, "propostas": props,
        "ticket_venda": [safe_div(bookings[m], contratos[m]) for m in range(12)],
        "conv_proposta": [safe_div(props[m], leads[m]) if (leads[m] and props[m] is not None) else None for m in range(12)],
        "conv_contrato": [safe_div(contratos[m], props[m]) if (props[m] and contratos[m]) else None for m in range(12)],
        "compras_estoque": compras, "contas_pagar": cp,
        "cac": [safe_div(cac_num[m], contratos[m]) for m in range(12)],
        "financiadas_pct": [safe_div(financ[m], bookings[m]) for m in range(12)],
        "saldo_estoque": saldo,
        "giro_estoque": [safe_div(sai[m], saldo[m]) if (saldo[m] and sai[m]) else None for m in range(12)],
        "cobertura_estoque": [safe_div(saldo[m], sai[m]) * 30 if (saldo[m] and sai[m]) else None
                              for m in range(12)],
        "contas_receber": cr,
        "dso": [safe_div(cr[m], rb[m]) * 30 if (cr[m] is not None and rb[m]) else None for m in range(12)],
        "inadimplencia": [safe_div(venc30[m], cr[m]) if cr[m] else None for m in range(12)],
        "pdd_pct": _ratio(lines[33], rb), "resultado_fin_rl": _ratio(S["fin"], rl),
    }
    if rec is not None and 1 <= mes_f0 <= 12:
        # no mês de fechamento, PDD vem do contas a receber (vencido há mais de N dias), não do lançamento manual
        K["pdd_pct"][mes_f0 - 1] = safe_div(pdd_v[mes_f0 - 1], rb[mes_f0 - 1])

    # coluna "Acum. ano": soma os fluxos e recalcula as razões com os totais do ano
    T = lambda a: sum(x for x in a if x is not None)
    mes_f = int(p["mes_fechamento"])
    last = lambda a: next((a[m] for m in range(min(mes_f, 12) - 1, -1, -1) if a[m] is not None), None)
    acum = {
        "receita_bruta": T(rb), "receita_liquida": T(rl), "crescimento_rl": None,
        "margem_bruta": safe_div(T(S["lb"]), T(rl)), "ebitda": T(S["ebitda"]),
        "margem_ebitda": safe_div(T(S["ebitda"]), T(rl)), "lucro_liquido": T(S["ll"]),
        "margem_liquida": safe_div(T(S["ll"]), T(rl)), "cmv_rl": safe_div(T(S["cmv"]), T(rl)),
        "comercial_rl": safe_div(T(S["com"]), T(rl)), "adm_rl": safe_div(T(S["adm"]), T(rl)),
        "margem_contribuicao": mm if mm > 0 else None,
        "custos_fixos": T(S["fixos"]), "ponto_equilibrio": None, "margem_seguranca": None,
        "ticket_medio": safe_div(T(lines[1]), T(entregues)),
        "receita_colaborador": None, "bookings": T(bookings),
        "backlog": last(backlog), "leads": T(leads), "propostas": T(props),
        "cac": safe_div(T(cac_num), T(contratos)), "financiadas_pct": safe_div(T(financ), T(bookings)),
        "ticket_venda": safe_div(T(bookings), T(contratos)),
        "conv_proposta": safe_div(T(props), T(leads)) if T(leads) else None,
        "conv_contrato": safe_div(T(contratos), T(props)) if T(props) else None,
        "compras_estoque": T(compras) or None, "contas_pagar": last(cp),
        "saldo_estoque": last(saldo), "giro_estoque": None, "cobertura_estoque": None,
        "contas_receber": last(cr), "dso": None, "inadimplencia": None,
        "pdd_pct": safe_div(T(lines[33]), T(rb)), "resultado_fin_rl": safe_div(T(S["fin"]), T(rl)),
    }
    if mm > 0 and T(S["fixos"]):
        acum["ponto_equilibrio"] = T(S["fixos"]) / mm
    metas = {r["chave"]: dict(r) for r in con.execute("SELECT * FROM kpi_metas")} if con else {}
    itens = []
    for chave, nome, un, grupo in KPI_DEF:
        meta_row = metas.get(chave, {})
        meta, direcao = meta_row.get("meta"), meta_row.get("direcao") or "maior"
        val = K[chave][mes_f - 1] if 1 <= mes_f <= 12 else None
        status = ""
        if meta is not None and val is not None:
            ok = val >= meta if direcao == "maior" else val <= meta
            if ok:
                status = "OK"
            else:
                gap = abs(val - meta) / abs(meta) if meta else 1
                status = "Atenção" if gap <= 0.10 else "Fora da meta"
        itens.append({"chave": chave, "nome": nome, "unidade": un, "grupo": grupo,
                      "valores": K[chave], "acum": acum[chave], "fechamento": val,
                      "meta": meta, "direcao": direcao, "status": status})
    return {"visao": visao, "ano": ano, "itens": itens, "notas": NOTAS, "mes_fechamento": mes_f,
            "extras": {"entregues": entregues, "entregues_manutencao": entregues_man, "contratos": contratos,
                       "receber": rec}}


def sem_nf(p, data, visao, ano, mes):
    """Obras concluídas (até o fim do mês de fechamento) cuja NF ainda não foi emitida, e a receita a faturar."""
    return sem_nf_ate(p, data, visao, month_end(ano, mes))


def sem_nf_ate(p, data, visao, ref):
    qtd, valor = 0, 0.0
    for t in ("instalacao", "manutencao"):
        for r in data[t]:
            if not _in_visao(r, visao, p):
                continue
            d = parse_date(r.get("data_conclusao"))
            if d is None or d > ref:
                continue
            if str(r.get("status_nf") or "").strip().upper() != "NÃO EMITIDA":
                continue
            qtd += 1
            valor += num(r.get("venda_valor"))
    return qtd, valor


def a_faturar(p, data, visao):
    """Receita a faturar: venda dos projetos (instalação e manutenção) ainda NÃO entregues (sem data de conclusão)."""
    qtd, valor = 0, 0.0
    for t in ("instalacao", "manutencao"):
        for r in data[t]:
            if not _in_visao(r, visao, p) or parse_date(r.get("data_conclusao")) is not None:
                continue
            v = num(r.get("venda_valor"))
            if v > 0:
                qtd += 1
                valor += v
    return qtd, round(valor, 2)


def resumo(con, visao="TOTAL", ano=None):
    loaded = dre_mod.load_all(con)
    p, data = loaded
    visao = (visao or "TOTAL").upper()
    ano = int(ano or p["ano"])
    D = dre_mod.compute(visao=visao, ano=ano, loaded=loaded)
    K = compute_kpis(con, visao, ano, loaded=loaded, dre_result=D)
    S = D["series"]
    m = int(p["mes_fechamento"]) - 1
    kp = {i["chave"]: i for i in K["itens"]}
    T = lambda a: sum(x for x in a if x is not None)
    caixa_inf = dm_series(data, ano, "caixa_saldo", visao)[m] if 0 <= m < 12 else None
    caixa_extrato = saldo_caixa(con, visao)
    qtd_sem_nf, val_sem_nf = sem_nf(p, data, visao, ano, m + 1)
    qtd_fat, val_fat = a_faturar(p, data, visao)
    from . import contas as contas_mod
    its_r = [i for i in contas_mod.itens(con)["itens"] if i["tipo"] == "receber" and (visao == "TOTAL" or i.get("empresa") == visao)]
    soma_st = lambda st: round(sum(i["valor"] for i in its_r if i["status"] == st), 2)
    rec_av = {"a_vencer": soma_st("Em aberto"), "vencido": soma_st("Vencido"), "sem_previsao": soma_st("Sem previsão")}
    cards = {
        "receita_bruta": S["rb"][m], "receita_liquida": S["rl"][m], "lucro_bruto": S["lb"][m],
        "ebitda": S["ebitda"][m], "lucro_liquido": S["ll"][m],
        "margem_bruta": kp["margem_bruta"]["valores"][m],
        "ponto_equilibrio": kp["ponto_equilibrio"]["valores"][m],
        # regra da planilha: "Custos operacionais" = custos e despesas de natureza Fixo
        "custos_operacionais": S["fixos"][m],
        "contas_receber": rec_av["a_vencer"],                       # = cartão "A vencer" da tela Contas a receber
        "saldo_caixa": caixa_inf if caixa_inf is not None else caixa_extrato,
    }
    ex = K["extras"]
    obras_inst, obras_man = ex["entregues"][m], ex["entregues_manutencao"][m]
    obras = obras_inst + obras_man                       # todas as obras entregues no mês, com ou sem NF
    cmv_mes = S["cmv"][m]
    lin = {r["codigo"]: r["valores"] for r in D["linhas"] if r["tipo"] == "conta"}
    rec_projetos = lin[1][m] + lin[2][m]                 # receita bruta dos projetos reconhecidos no mês
    cards["cmv_medio"] = safe_div(cmv_mes, obras)         # CMV médio por obra entregue (R$)
    cards["cmv_medio_pct"] = safe_div(cmv_mes, rec_projetos)   # CMV ÷ receita dos projetos reconhecidos
    acum = {"receita_bruta": T(S["rb"]), "receita_liquida": T(S["rl"]), "lucro_bruto": T(S["lb"]),
            "ebitda": T(S["ebitda"]), "lucro_liquido": T(S["ll"]),
            "margem_bruta": kp["margem_bruta"]["acum"], "custos_operacionais": T(S["fixos"])}
    mensal = []
    for i in range(12):
        mensal.append({"mes": MESES[i], "receita_liquida": S["rl"][i], "ebitda": S["ebitda"][i],
                       "lucro_liquido": S["ll"][i],
                       "margem_bruta": safe_div(S["lb"][i], S["rl"][i]),
                       "margem_ebitda": safe_div(S["ebitda"][i], S["rl"][i]),
                       "vendas_contratadas": kp["bookings"]["valores"][i],
                       "obras_concluidas": K["extras"]["entregues"][i] + K["extras"]["entregues_manutencao"][i]})
    return {"visao": visao, "ano": ano, "mes_fechamento": m + 1, "mes_nome": MESES_LONGOS[m],
            "cards": cards, "acum": acum, "mensal": mensal,
            "caixa_origem": "informado" if caixa_inf is not None else "extratos",
            "vendas_mes": kp["bookings"]["valores"][m], "obras_mes": obras,
            "obras_mes_instalacao": obras_inst, "obras_mes_manutencao": obras_man,
            "sem_nf_qtd": qtd_sem_nf, "sem_nf_valor": val_sem_nf,
            "a_faturar_qtd": qtd_fat, "a_faturar_valor": val_fat, "receber_detalhe": rec_av,
            "avisos": D["avisos"]}


# ------------------------------------------------------------------ caixa
def _saldo_inicial(p, visao, con=None):
    """Saldo anterior ao primeiro extrato: soma dos saldos iniciais das contas financeiras (Banco). Se nenhuma foi
    informada, valem os campos antigos dos Parâmetros."""
    if con is not None:
        from .banco_base import saldo_exposto
        rows = con.execute("SELECT empresa, tipo, saldo_inicial FROM contas_fin WHERE ativa=1").fetchall()
        tot = {"ILUMINAR": 0.0, "LUMERIS": 0.0}
        for r in rows:
            if r["empresa"] in tot and saldo_exposto(r["tipo"]):     # 1º/12/2026: só contas correntes
                tot[r["empresa"]] += num(r["saldo_inicial"])
        if tot["ILUMINAR"] or tot["LUMERIS"]:
            return tot["ILUMINAR"] + tot["LUMERIS"] if visao == "TOTAL" else tot.get(visao, 0.0)
    ilu, lum = num(p.get("saldo_inicial_iluminar")), num(p.get("saldo_inicial_lumeris"))
    if not ilu and not lum:
        return num(p.get("saldo_inicial_caixa")) if visao == "TOTAL" else 0.0
    return ilu + lum if visao == "TOTAL" else (ilu if visao == "ILUMINAR" else lum)


def saldo_caixa(con, visao="TOTAL"):
    """Saldo inicial informado em Parâmetros + movimento dos extratos importados (da empresa, ou das duas no Total)."""
    from . import conciliacao
    from .banco_base import ids_expostas
    p = db.get_params(con)
    correntes = ids_expostas(con)                 # 1º/12/2026: o saldo de caixa é o das contas correntes
    ext = [e for e in conciliacao.extrato_unificado(con, todos=True) if e["conta_id"] in correntes]
    mov = sum(e["valor"] for e in ext if isinstance(e.get("valor"), (int, float)) and (visao == "TOTAL" or e["banco"] == visao))
    from . import banco
    extra = sum(b["valor"] for b in banco.baixas_sem_extrato(con) if b["conta_id"] in correntes and (visao == "TOTAL" or b["empresa"] == visao))
    return _saldo_inicial(p, visao, con) + mov + extra


def fluxo_caixa(con, horizonte_dias=90, visao="TOTAL"):
    """Fluxo realizado (extratos) + projetado. O projetado sai da lista única de Contas a receber / pagar:
    saldos de clientes com data prevista (conforme as formas de pagamento confirmadas), contas a pagar vindas de Custos
    e lançamentos avulsos. Itens já baixados ou conciliados com o extrato não entram (já estão no realizado)."""
    from . import conciliacao, contas as contas_mod
    visao = (visao or "TOTAL").upper()
    p = db.get_params(con)
    hoje = dt.date.today()
    from .banco_base import ids_expostas
    correntes = ids_expostas(con)                 # 1º/12/2026: só contas correntes (aplicação conta como saída)
    ext = [e for e in conciliacao.extrato_unificado(con, todos=True)
           if e["conta_id"] in correntes and (visao == "TOTAL" or e["banco"] == visao)]

    realizado = {}
    for e in ext:
        d = parse_date(e.get("data"))
        if d is None or not isinstance(e.get("valor"), (int, float)):
            continue
        k = d.strftime("%Y-%m")
        r = realizado.setdefault(k, {"mes": k, "entradas": 0.0, "saidas": 0.0})
        if e["valor"] >= 0:
            r["entradas"] += e["valor"]
        else:
            r["saidas"] += -e["valor"]
    from . import banco as banco_mod
    saldo = _saldo_inicial(p, visao, con) + sum(b["valor"] for b in banco_mod.baixas_sem_extrato(con)
                                                 if b["conta_id"] in correntes and (visao == "TOTAL" or b["empresa"] == visao))
    meses = []
    for k in sorted(realizado):
        r = realizado[k]
        saldo += r["entradas"] - r["saidas"]
        r["saldo_final"] = saldo
        meses.append(r)
    saldo_atual = saldo

    fim = hoje + dt.timedelta(days=horizonte_dias)
    itens = [i for i in contas_mod.itens(con, hoje)["itens"] if visao == "TOTAL" or i.get("empresa") == visao]
    abertos = [i for i in itens if i["status"] != "Baixado" and not i["conciliado"]]
    com_data, sem_data = [], []
    for i in abertos:
        d = parse_date(i["data_efetiva"])
        (com_data if d else sem_data).append(dict(i, _d=d, valor_sinal=i["valor"] if i["tipo"] == "receber" else -i["valor"]))
    atrasados, fora_periodo, futuros = [], [], []
    for i in com_data:
        if i["_d"] >= hoje:
            if i["_d"] <= fim:
                futuros.append(i)
        elif i["origem"] in contas_mod.ORIGENS_PROJETO:
            atrasados.append(i)                       # cliente que deveria ter pago: ainda vai entrar
        elif i["status_conciliacao"] == "Atrasado / não localizado":
            atrasados.append(i)                       # dentro do período do extrato e sem baixa
        else:
            fora_periodo.append(i)                    # anterior ao extrato: provavelmente já pago, fica fora da projeção
    sinal = lambda l: l["valor_sinal"] or 0.0
    atras_total = sum(sinal(l) for l in atrasados)
    semanas, acc = [], saldo_atual
    for w in range(0, (horizonte_dias + 6) // 7):
        ini = hoje + dt.timedelta(days=7 * w)
        fimw = ini + dt.timedelta(days=6)
        sel = [l for l in futuros if ini <= l["_d"] <= fimw]
        ent = sum(sinal(l) for l in sel if sinal(l) > 0)
        sai = -sum(sinal(l) for l in sel if sinal(l) < 0)
        if w == 0:
            ent += sum(sinal(l) for l in atrasados if sinal(l) > 0)
            sai += -sum(sinal(l) for l in atrasados if sinal(l) < 0)
        acc += ent - sai
        semanas.append({"inicio": ini.isoformat(), "fim": fimw.isoformat(), "entradas": ent, "saidas": sai, "saldo": acc})
    menor = min(semanas, key=lambda s: s["saldo"]) if semanas else None
    ult3 = meses[-3:]
    saida_media = sum(m["saidas"] for m in ult3) / len(ult3) if ult3 else None
    ent_media = sum(m["entradas"] for m in ult3) / len(ult3) if ult3 else None
    burn = (saida_media - ent_media) if ult3 else None
    runway = saldo_atual / burn if (burn is not None and burn > 0 and saldo_atual > 0) else None
    rec_dat = [i for i in com_data if i["tipo"] == "receber" and i["origem"] in contas_mod.ORIGENS_PROJETO and i["_d"] <= fim]
    soma = lambda lst: round(sum(i["valor"] for i in lst), 2)
    return {"hoje": hoje.isoformat(), "visao": visao, "saldo_atual": saldo_atual, "meses": meses, "semanas": semanas,
            "menor_saldo": menor, "atrasados_total": atras_total, "atrasados_qtd": len(atrasados),
            "saida_media_3m": saida_media, "entrada_media_3m": ent_media, "burn_liquido": burn,
            "runway_meses": runway, "horizonte_dias": horizonte_dias,
            "tem_extrato": bool(ext), "clientes_incluidos": soma(rec_dat),
            "clientes_sem_previsao": soma([i for i in sem_data if i["tipo"] == "receber" and i["origem"] in contas_mod.ORIGENS_PROJETO]),
            "pagar_sem_previsao": soma([i for i in sem_data if i["tipo"] == "pagar"]),
            "fora_periodo_qtd": len(fora_periodo), "fora_periodo_total": round(sum(sinal(l) for l in fora_periodo), 2),
            "possiveis_duplicados": sum(1 for i in itens if i.get("possivel_duplicado")),
            "previsto_entradas": round(sum(sinal(l) for l in futuros if sinal(l) > 0), 2),
            "previsto_saidas": round(-sum(sinal(l) for l in futuros if sinal(l) < 0), 2)}
