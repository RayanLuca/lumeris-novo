"""DRE de um projeto: reaproveita dre.collect com só aquele projeto (mesmas regras da DRE geral).
Única diferença: aqui o custo de instalação da equipe SEMPRE soma, cada parte na sua linha (terceirizados na 20, equipe
própria na 26 CLT / 25 cooperado); na DRE geral só a parte terceirizada entra, porque a própria já está na folha."""
from __future__ import annotations

import datetime as dt

from . import dre as dre_mod, projetos
from .util import num, parse_date, safe_div

TABELAS = {"instalacao": "Projeto de instalação", "manutencao": "Projeto de manutenção", "continua": "Manutenção contínua (parcela)"}


def dre_projeto(con, tab: str, rid: int) -> dict:
    if tab not in TABELAS:
        raise ValueError("Tipo de projeto inválido.")
    p, data = dre_mod.load_all(con)
    row = next((r for r in data[tab] if r["id"] == int(rid)), None)
    if row is None:
        raise ValueError("Projeto não encontrado.")
    r2, simulado = dict(row), False
    bx = data.get("contas_baixas", {}).get((tab, str(row["id"])))
    if bx and tab != "continua":
        r2["recebido_contas"] = bx[0]          # parcelas recebidas entram no total recebido / a receber do projeto
    if tab == "continua":
        d = parse_date(r2.get("vencimento")) or dt.date.today()
        if str(r2.get("status") or "").strip().upper() != "PAGO":
            r2["status"], simulado = "PAGO", True
        r2["vencimento"] = d.isoformat()
    else:
        d = parse_date(r2.get("data_conclusao"))
        if d is None:
            d, simulado = dt.date.today(), True
            r2["data_conclusao"] = d.isoformat()
    # a equipe sempre soma, cada parte na sua linha (27/11/2026): terceirizados na 20 (como na DRE geral); a equipe própria
    # pela presença, pelo vínculo de cada pessoa, na 26 (CLT) ou 25 (cooperado); custo interno digitado/estimado da
    # equipe própria na 26. Mista = as duas partes.
    proprio = {}                         # {código: valor}: entra depois do collect, que só conhece a linha 20
    if tab in ("instalacao", "manutencao"):
        from . import pessoas_folha
        proprio = dict(pessoas_folha.mao_obra_projetos_linhas(con).get((tab, int(rid)), {}))
        r2["mao_obra"] = round(sum(proprio.values()), 2)
    if tab == "instalacao":                  # bonificação operacional da equipe própria (4/12/2026), linha 73
        from . import bonus_operacional
        bon = bonus_operacional.por_obra(con).get(int(rid), 0.0)
        r2["bonificacao"] = bon
        if bon:
            proprio[73] = bon
    inst = projetos.instalacao_efetiva(r2, p) if tab == "instalacao" else num(r2.get("instalacao"))
    if dre_mod.tem_terceiro(row.get("equipe")):
        r2["instalacao"] = inst
    else:
        r2["instalacao"] = 0.0
        if inst:
            proprio[26] = round(proprio.get(26, 0.0) + inst, 2)
    r2["equipe"] = "Terceirizada"        # para o collect levar r2["instalacao"] à linha 20
    # impostos: com NF emitida, automáticos; sem NF, só se a simulação foi pedida no cadastro ("Calcular impostos")
    imp = projetos.impostos(tab, r2, p, projeto=True)
    if imp["simulado"]:
        r2["status_nf"] = "EMITIDA"          # só neste quadro: a DRE mensal continua sem o imposto simulado
    for t in ("instalacao", "manutencao", "continua", "seguros", "custos", "operacional", "estoque_internas", "nfe_vendas", "creditos_ibs_cbs", "bonus_comercial", "bonus_operacional"):
        data[t] = []
    data[tab] = [r2]
    L, _ = dre_mod.collect(p, data, d.year, so_reais=False)      # no projeto vale a simulação
    emp = dre_mod.empresa_do(r2, p, "continua" if tab == "continua" else None)
    lines = L[emp]
    m = d.month - 1
    # Simples Nacional: na DRE geral o DAS entra pelo lançamento real em Custos; aqui, para fechar a conta do projeto,
    # ele entra pela alíquota da empresa sobre a venda (Parâmetros › Empresas)
    eh_simples = emp in (p.get("_simples") or ())
    aliq_venda = num((p.get("_pis") or {}).get(emp))
    if eh_simples:
        lines[10][m] = imp["venda"]
    for cod, v in proprio.items():
        if v and cod in lines:
            lines[cod][m] += v
    S = dre_mod.series_from_lines(lines, data["plano"])
    V = lambda c: lines[c][m]
    nome = {c["codigo"]: c["nome"] for c in data["plano"]}
    rb = S["rb"][m]
    out = []

    pc = lambda x: f"{x * 100:.2f}".rstrip("0").rstrip(".").replace(".", ",") + "%"
    brl = lambda x: "R$ " + f"{x:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
    iss_aliq = num(p.get("iss_aliquota"))
    # a coluna "% da receita bruta" mostra o peso do imposto na venda; a alíquota e a base ficam escritas ao lado do nome
    if imp.get("fonte") == "notas":         # 19/11/2026: impostos das notas emitidas ligadas ao projeto
        sobre = f"sobre as notas ({brl(imp['base'])})"
        detalhe = {8: f"{pc(aliq_venda)} {sobre}", 10: f"{pc(aliq_venda)} {sobre}", 9: f"ISS das NFS-e ({brl(imp.get('nfse', 0))})",
                   7: f"ICMS das NF-e ({brl(imp.get('nfe', 0))})", 66: "CBS destacada nas notas", 67: "IBS destacado nas notas"}
    else:
        sobre = f"sobre a NF de {brl(imp['base'])}" + (" (simulado)" if imp["simulado"] else "")
        detalhe = {8: f"{pc(aliq_venda)} {sobre}", 10: f"{pc(aliq_venda)} {sobre}", 9: f"{pc(iss_aliq)} {sobre}"}

    def conta(c):
        if abs(V(c)) > 0.004:
            out.append({"tipo": "conta", "nome": nome[c], "codigo": c, "valor": round(V(c), 2), "av": safe_div(V(c), rb),
                        "detalhe": detalhe.get(c)})

    def tot(tipo, n, v):
        out.append({"tipo": tipo, "nome": n, "valor": round(v, 2), "av": safe_div(v, rb) if tipo != "pct" else None})

    for c in (1, 2, 3):
        conta(c)
    tot("subtotal", "(=) Receita bruta", rb)
    for c in (7, 8, 9, 10, 66, 67):
        conta(c)
    tot("subtotal", "(−) Total de deduções", S["ded"][m])
    tot("total", "(=) RECEITA LÍQUIDA", S["rl"][m])
    for c in (14, 15, 16):
        conta(c)
    if abs(V(68)) > 0.004:                        # repasse do kit (Promoção de vendas): abate o CMV desde 3/12/2026
        out.append({"tipo": "conta", "nome": "(−) " + nome[68], "codigo": 68, "valor": round(V(68), 2), "av": safe_div(V(68), rb),
                    "detalhe": None, "reduz": True})
    tot("subtotal", "(−) Total CMV (kit e materiais, menos o repasse)", S["cmv"][m])
    for c in (20, 25, 26, 73, 21):
        conta(c)
    tot("subtotal", "(−) Total custos de instalação e serviços", S["inst"][m])
    tot("total", "(=) LUCRO BRUTO", S["lb"][m])
    conta(28)
    tot("subtotal", "(−) Despesas comerciais (comissão)", S["com"][m])
    tot("total", "(=) RESULTADO DO PROJETO NA DRE", S["ebitda"][m])
    margem = safe_div(S["ebitda"][m], rb)          # margem oficial do projeto: resultado com PIS/COFINS ÷ venda

    # indicadores da planilha do projeto (não considera PIS/COFINS)
    r_calc = {**r2, "instalacao": row.get("instalacao"), "equipe": row.get("equipe")}     # cadastro original + presença
    calc = (projetos.calc_instalacao if tab == "instalacao" else projetos.calc_manutencao if tab == "manutencao" else projetos.calc_continua)(r_calc, p)
    propria = 0.0
    info = {
        "tipo": TABELAS[tab], "id_projeto": r2.get("id_projeto") or r2.get("id_contrato"), "cliente": r2.get("cliente"),
        "empresa": emp, "equipe": row.get("equipe"), "status": r2.get("status_projeto") or r2.get("status_fin") or r2.get("status"),
        "mod_pagto": r2.get("mod_pagto"), "status_nf": r2.get("status_nf"),
        "competencia": f"{d.month:02d}/{d.year}", "data_conclusao": d.isoformat(), "simulado": simulado,
        "venda": round(num(r2.get("venda_valor")), 2),
        "total_recebido": calc.get("total_recebido", calc.get("total")), "a_receber": calc.get("a_receber"),
    }
    return {"info": info, "linhas": out, "margem": margem, "resultado_dre": round(S["ebitda"][m], 2),
            "equipe_propria_custo": round(propria, 2),
            "margem_rl": safe_div(S["ebitda"][m], S["rl"][m]), "margem_cadastro": calc.get("margem"),
            "planilha": {"custo_total": calc.get("custo_total"), "lucro": calc.get("lucro"), "margem": calc.get("margem_planilha")},
            "imposto_venda": {"simples": eh_simples, "aliquota": aliq_venda, "base": round(imp["base"], 2),
                              "emitida": imp["emitida"], "simulado": imp["simulado"]}}
