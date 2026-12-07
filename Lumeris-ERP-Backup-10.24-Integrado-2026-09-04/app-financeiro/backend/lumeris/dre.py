"""Motor da DRE gerencial (regime de competência; projetos reconhecidos na entrega técnica)."""
from __future__ import annotations

import datetime as dt

from . import db, projetos
from .util import EMPRESAS, norm_empresa, num, parse_date, safe_div

VISOES = ("TOTAL",) + EMPRESAS
# linhas criadas depois da numeração original: 62 = EPI (custos de instalação), 63 = Uniformes (administrativas)
INST_COD = (*range(20, 28), 62, 73)         # 73 = Bonificação da equipe de instalação (4/12/2026)
ADM_COD = (*range(34, 49), 63, 65)          # 65 = Rescisões trabalhistas (criada em 16/11/2026)
RB_COD = (*range(1, 7), 64)                 # receita bruta: 64 = venda de mercadorias pela NF-e
DED_COD = (*range(7, 14), 66, 67)           # deduções: 66 = CBS, 67 = IBS (reforma tributária, a partir de 2027)
COM_COD = (*range(28, 34), 70)              # 70 = Bonificação da equipe comercial (2/12/2026)
TODOS_COD = (*range(1, 69), 70, 73)           # linha nova: aumentar aqui e no ADM_COD/INST_COD/RB_COD/DED_COD/COM_COD
CMV_COD = range(14, 20)
# 3/12/2026 (usuário): a Promoção de vendas (68, repasse do kit) passou para o bloco CMV e abate o custo do kit:
# Total CMV = linhas 14–19 − linha 68. Antes ficava em Outras receitas operacionais.
COD_REPASSE = 68
OUTRAS_REC = (49, 52)
OUTRAS_DESP = (50, 51)
# fora do resultado: só caixa e contas a pagar. 69 = compra de participação societária (1º/12/2026); 71 = dívidas
# (parcela de empréstimo, financiamento e parcelamento, sem os juros, que são a 56) e 72 = investimentos (equipamentos,
# veículos, obras), 3/12/2026. Aparecem na DRE num bloco abaixo do lucro líquido e não mudam o resultado.
FORA_DRE = {69, 71, 72}
FORA_COD = (71, 72, 69)
ANO_CBS = 2027                              # LC 214/2025: PIS/COFINS extintos e CBS cobrada de verdade a partir de 2027

# 1º/12/2026 (usuário): folha e DAS por competência na DRE gerencial. O lançamento em Custos fica no mês do pagamento
# (é o que o caixa e as contas a pagar usam); a DRE leva para o mês a que o gasto se refere.
COD_FOLHA = {25, 26, 30, 34, 35, 42, 46}    # salários, pró-labore, cooperados, estágio (benefícios 43 ficam no mês de uso)
COD_GUIA_MES_SEGUINTE = {10, 44, 45}        # DAS, FGTS e INSS: pagos no mês seguinte ao de competência
DIA_LIMITE_FOLHA = 10                       # salário pago até o dia 10 (5º dia útil) é do mês anterior


def competencia_custo(r: dict, ano: int, mes: int) -> tuple[int, int]:
    """Mês da DRE de um lançamento de Custos. Folha gerada pelo RH: o mês da folha (folha_ref). DAS, FGTS e INSS: mês
    anterior ao do pagamento. Salário lançado à mão e pago até o dia 10: mês anterior. O resto: o mês do lançamento."""
    try:
        code = int(r.get("codigo"))
    except (TypeError, ValueError):
        return ano, mes
    ref = str(r.get("folha_ref") or "")
    if ref[:4].isdigit() and ref[4:5] == "-" and ref[5:7].isdigit() and code in COD_FOLHA | COD_GUIA_MES_SEGUINTE:
        return int(ref[:4]), int(ref[5:7])
    anterior = (ano - 1, 12) if mes == 1 else (ano, mes - 1)
    if code in COD_GUIA_MES_SEGUINTE:
        return anterior
    if code in COD_FOLHA:
        d = parse_date(r.get("vencimento")) or parse_date(r.get("data_pagamento"))
        dia = d.day if d else int(num(r.get("dia")) or 0)
        if 1 <= dia <= DIA_LIMITE_FOLHA:
            return anterior
    return ano, mes


def load_all(con):
    """Lê parâmetros e todas as tabelas de uma vez (usado por DRE, KPIs, Resumo e exportações)."""
    p = db.get_params(con)
    data = {}
    for t in ("instalacao", "manutencao", "continua", "seguros", "custos", "operacional"):
        data[t] = [dict(r) for r in con.execute(f"SELECT * FROM {t}")]
    data["dados_mensais"] = [dict(r) for r in con.execute("SELECT * FROM dados_mensais")]
    data["contas_baixas"] = {}
    for b in con.execute("SELECT origem, ref, SUM(COALESCE(baixa_valor, valor)) AS s, MAX(baixa_data) AS d "
                         "FROM contas_parcelas WHERE baixa_data IS NOT NULL GROUP BY origem, ref"):
        data["contas_baixas"][(b["origem"], str(b["ref"]))] = (b["s"] or 0.0, b["d"])
    data["parcelas"] = {}             # programação de recebimento de cada projeto (aba Forma de pagamento)
    for b in con.execute("SELECT * FROM contas_parcelas ORDER BY data_prevista, n"):
        data["parcelas"].setdefault((b["origem"], str(b["ref"])), []).append(dict(b))
    from . import estoque as estoque_mod
    data["estoque_internas"] = estoque_mod.saidas_internas(con)      # requisições para Uniforme/EPI/Ferramentas…
    from . import fiscal as fiscal_mod
    data["nfe_vendas"] = fiscal_mod.vendas_para_dre(con)              # NF-e de produto sem projeto: receita, ICMS, devoluções
    data["creditos_ibs_cbs"] = fiscal_mod.creditos_ibs_cbs(con)       # CBS/IBS das notas de compra (crédito, reforma tributária)
    data["dados_mensais"] = aplicar_requisicao(data["dados_mensais"], estoque_mod.requisicao_por_mes(con))
    data["plano"] = [dict(r) for r in con.execute("SELECT * FROM plano_contas ORDER BY codigo")]
    data["empresas"] = {r["nome"]: dict(r) for r in con.execute("SELECT * FROM empresas")}
    # 2/12/2026: comissão dos boletos da Preventiva pela data da venda do contrato; bônus comercial na linha 70
    data["preventiva_venda"] = {r["id"]: (r["vig_inicio"] or r["primeiro_vencimento"]) for r in con.execute(
        "SELECT id, vig_inicio, primeiro_vencimento FROM preventiva")}
    from . import comercial_metas
    data["bonus_comercial"] = comercial_metas.itens_dre(con, p)
    from . import bonus_operacional                   # 4/12/2026: bonificação da equipe de instalação na linha 73
    data["bonus_operacional"] = bonus_operacional.custos_equipe(con)
    return p, data


def aplicar_requisicao(linhas, req):
    """'Requisição do mês' (estoque_saidas, grupo) passa a vir do módulo Estoque nos meses em que ele tem dados."""
    if not req:
        return linhas
    out = [r for r in linhas if not (r["indicador"] == "estoque_saidas" and (r["ano"], r["mes"]) in req)]
    out += [{"ano": a, "mes": m, "indicador": "estoque_saidas", "empresa": "GERAL", "valor": v} for (a, m), v in req.items()]
    return out


def is_terceirizada(equipe) -> bool:
    return str(equipe or "").strip().lower().startswith("terc")


def is_mista(equipe) -> bool:
    """Equipe mista (27/11/2026): equipe própria + terceirizados contratados na mesma obra."""
    return str(equipe or "").strip().lower().startswith("mist")


def tem_terceiro(equipe) -> bool:
    """Terceirizada ou mista: o valor de Instalação do cadastro é o pago aos terceirizados (linha 20)."""
    return is_terceirizada(equipe) or is_mista(equipe)


def empresa_do(r: dict, p: dict, tabela: str | None = None) -> str:
    """Empresa da linha. Manutenção Contínua e ISS-IMS usam a "empresa padrão" quando a linha está sem empresa
    (regra da aba PARÂMETROS); as demais usam a empresa dos lançamentos do Conta Azul."""
    chave = "empresa_padrao_abas" if tabela in ("continua", "seguros") else "empresa_conta_azul"
    return norm_empresa(r.get("empresa"), norm_empresa(p.get(chave) or p.get("empresa_conta_azul")))


def _flag(p: dict, chave: str) -> bool:
    return str(p.get(chave, "0")).strip().lower() in ("1", "true", "sim", "s", "on")


def tipo_seguro(r: dict) -> int | None:
    """Código da DRE do registro de ISS-IMS: número começando em IMS = Monitoramento (5); ISS = Seguros (6)."""
    n = str(r.get("numero") or "").strip().upper()
    if n.startswith("IMS"):
        return 5
    if n.startswith("ISS"):
        return 6
    return None


def _corte_reais(p) -> dt.date:
    """A partir desta data de conclusão, a DRE geral só leva imposto de projeto que veio de NOTA EMITIDA no sistema
    (Parâmetros › impostos_reais_desde). Antes dela vale a regra antiga do cadastro (notas emitidas fora do sistema)."""
    return parse_date(p.get("impostos_reais_desde")) or dt.date(2026, 12, 1)


def collect(p: dict, data: dict, ano: int, so_reais: bool = True, rastro: dict | None = None):
    """Soma, por empresa, código da DRE e mês, tudo o que alimenta a DRE (mesmas regras das fórmulas da planilha).
    so_reais=False (DRE de um projeto): aceita o imposto simulado/do cadastro mesmo depois do corte.
    rastro (26/11/2026, DRE clicável): dicionário que recebe, por (empresa, código, mês 0-11), a lista do que formou o
    valor ({tipo, tab, id, rotulo, data, valor, …}). Não muda nenhum número."""
    orig = {}                       # origem do registro que está sendo somado agora (só usada com rastro)
    pis_rastro = {}                 # (empresa, mês) -> parcelas do PIS/COFINS calculado

    def de(**kw):
        if rastro is not None:
            orig.clear()
            orig.update({k: v for k, v in kw.items() if v not in (None, "")})

    def anota(emp, code, m, v, **extra):
        if rastro is not None and v:
            rastro.setdefault((emp, code, m), []).append({**orig, **extra, "valor": round(v, 2)})
    L = {e: {c["codigo"]: [0.0] * 12 for c in data["plano"]} for e in EMPRESAS}
    aviso = {"sem_codigo": [], "sem_equipe": [], "pis_cofins_estimado": [], "status_fora": [],
             "seguro_sem_prefixo": [], "pis_cofins_real_ignorado": 0, "pagamento_via_projeto": [],
             "ibs_cbs_teste": {e: [0.0] * 12 for e in EMPRESAS}, "custos_receita_64": [], "nfe_avulsa_cliente_projeto": [],
             "ibs_cbs_credito_teste": {e: [0.0] * 12 for e in EMPRESAS}, "ibs_cbs_credito": {e: [0.0] * 12 for e in EMPRESAS},
             "credito_sem_direito": 0.0, "projeto_sem_nota": [], "impostos_reais_desde": None, "provisao_competencia": []}
    corte = _corte_reais(p)
    aviso["impostos_reais_desde"] = corte.isoformat()
    via_projeto = {}   # custos lançados só como pagamento: a DRE já recebe esse valor dos cadastros
    auto_amt = {}      # custos automáticos dos projetos (materiais e ART) que um lançamento manual pode substituir

    def add(emp, code, d, v, auto=False):
        if d is None or d.year != ano or not v or code not in L[emp]:
            return
        L[emp][code][d.month - 1] += v
        anota(emp, code, d.month - 1, v, **({"auto": True} if auto else {}))
        if auto:
            auto_amt.setdefault((emp, code), [0.0] * 12)[d.month - 1] += v

    auto_kit, auto_com, auto_seg = _flag(p, "auto_kit"), _flag(p, "auto_comissao"), _flag(p, "auto_seguradora")
    auto_iss = _flag(p, "auto_iss")
    pis_auto = {e: [0.0] * 12 for e in EMPRESAS}     # PIS/COFINS calculado: alíquota sobre o valor de cada NF emitida

    def ibs_cbs(emp, d, ibs, cbs):
        """IBS/CBS destacados nas notas. 2026 = ano de teste (0,9% + 0,1%, compensados com PIS/COFINS): só informativo,
        não é custo. A partir de 2027 a CBS é cobrada (linha 66) e o IBS também (linha 67), no lugar do PIS/COFINS."""
        if d is None or d.year != ano:
            return
        if ano >= ANO_CBS:
            add(emp, 66, d, cbs)
            add(emp, 67, d, ibs)
        else:
            aviso["ibs_cbs_teste"][emp][d.month - 1] += ibs + cbs

    def tributos(tab, r, emp, d):
        """Impostos do projeto no mês da receita (entrega técnica). Com notas emitidas no sistema, são os das NOTAS
        (ISS das NFS-e, ICMS das NF-e, IBS/CBS destacados); sem elas, a regra do cadastro (status e valor da NF).
        Simples: nada aqui, o DAS vem de Custos."""
        imp = projetos.impostos(tab, r, p)
        if so_reais and d is not None and d >= corte and imp.get("fonte") != "notas":     # todos: projetos, Preventiva, Seguro/Monitoramento
            # 19/11/2026: depois do corte, só imposto de nota emitida pelo sistema (ou registrada nele). O projeto continua
            # mostrando a simulação na tela dele; na DRE geral entra quando a nota sai.
            if d.year == ano and (imp["emitida"] or str(r.get("simular_impostos") or "") in ("1", "1.0", "True")):
                aviso["projeto_sem_nota"].append({"projeto": r.get("id_projeto") or r.get("id_contrato") or r.get("numero"),
                                                  "cliente": r.get("cliente"), "conclusao": d.isoformat(),
                                                  "tab": tab, "id": r.get("id")})
            return
        if rastro is not None:
            orig["fonte_imposto"] = "notas emitidas no sistema" if imp.get("fonte") == "notas" else "cadastro do projeto (status e valor da NF)"
            if imp.get("notas"):
                orig["notas"] = imp["notas"]
            orig["base"] = round(imp.get("base") or 0.0, 2)
        if auto_iss:
            add(emp, 9, d, imp["iss"])
        add(emp, 7, d, imp.get("icms", 0.0))                 # ICMS da NF-e de material do projeto (antes ficava fora)
        ibs_cbs(emp, d, imp.get("ibs", 0.0), imp.get("cbs", 0.0))
        if not imp["simples"] and d is not None and d.year == ano and ano < ANO_CBS:
            pis_auto[emp][d.month - 1] += imp["venda"]
            if rastro is not None and imp["venda"]:
                pis_rastro.setdefault((emp, d.month - 1), []).append({**orig, "valor": round(imp["venda"], 2)})
        for k in ("fonte_imposto", "notas", "base"):
            orig.pop(k, None)

    for r in data["instalacao"]:
        d = parse_date(r.get("data_conclusao"))
        if d is None:
            continue
        emp = empresa_do(r, p)
        de(tipo="projeto", tab="instalacao", id=r.get("id"), rotulo=f"{r.get('id_projeto') or ''} · {r.get('cliente') or ''}",
           data=d.isoformat(), regra="entrega técnica (data de conclusão)")
        add(emp, 1, d, num(r.get("venda_valor")))
        if auto_kit:
            add(emp, 14, d, num(r.get("compra_kit")))
            # nota de repasse do kit: Promoção de vendas (cód. 68; até 1º/12/2026 era a 49) e abate o custo total do projeto
            add(emp, 68, d, num(r.get("repasse_valor")))
        add(emp, 15, d, num(r.get("material")), auto=True)
        add(emp, 16, d, num(r.get("material_externo")), auto=True)   # material comprado fora (Estoque fica na 15)
        # equipe própria: a folha já está nos custos fixos -> não entra como custo do projeto na DRE
        # mista: só a parte dos terceirizados (valor de Instalação) entra na 20; a própria já está na folha (25/26)
        if tem_terceiro(r.get("equipe")):
            add(emp, 20, d, projetos.instalacao_efetiva(r, p))
        elif not str(r.get("equipe") or "").strip() and d.year == ano:
            aviso["sem_equipe"].append(r.get("id_projeto"))
        add(emp, 21, d, num(r.get("art")), auto=True)
        if auto_com:
            add(emp, 28, d, projetos.comissao_efetiva(r, p))
        tributos("instalacao", r, emp, d)

    for r in data["manutencao"]:
        d = parse_date(r.get("data_conclusao"))
        if d is None:
            continue
        emp = empresa_do(r, p)
        de(tipo="projeto", tab="manutencao", id=r.get("id"), rotulo=f"{r.get('id_projeto') or ''} · {r.get('cliente') or ''}",
           data=d.isoformat(), regra="entrega técnica (data de conclusão)")
        add(emp, 2, d, num(r.get("venda_valor")))
        if tem_terceiro(r.get("equipe")):
            add(emp, 20, d, num(r.get("instalacao")))
        add(emp, 15, d, num(r.get("material")), auto=True)
        add(emp, 16, d, num(r.get("material_externo")), auto=True)   # material comprado fora (Estoque fica na 15)
        add(emp, 21, d, num(r.get("art")), auto=True)
        if auto_com:                                   # 2/12/2026: comissão em todos os tipos (regras comerciais)
            add(emp, 28, d, projetos.comissao_efetiva(r, p, "manutencao"))
        tributos("manutencao", r, emp, d)

    # Manutenção Contínua: só entra quando o status é PAGO, no mês do vencimento (como na planilha).
    # Receita = valor da parcela; os custos da linha (instalação terceirizada, material, ART e ISS) seguem a mesma regra.
    for r in data["continua"]:
        if str(r.get("status") or "").strip().upper() != "PAGO":
            continue
        d = parse_date(r.get("vencimento"))
        if d is None:
            continue
        emp = empresa_do(r, p, "continua")
        de(tipo="projeto", tab="continua", id=r.get("id"), rotulo=f"{r.get('id_contrato') or ''} · {r.get('cliente') or ''} (boleto pago)",
           data=d.isoformat(), regra="boleto PAGO, no mês do vencimento")
        add(emp, 3, d, num(r.get("venda_valor")))
        if tem_terceiro(r.get("equipe")):
            add(emp, 20, d, num(r.get("instalacao")))
        add(emp, 15, d, num(r.get("material")), auto=True)
        add(emp, 16, d, num(r.get("material_externo")), auto=True)   # material comprado fora (Estoque fica na 15)
        add(emp, 21, d, num(r.get("art")), auto=True)
        if auto_com:                                   # comissão do boleto pela regra da data em que o contrato foi vendido
            venda_ct = (data.get("preventiva_venda") or {}).get(r.get("contrato_id")) or r.get("vencimento")
            add(emp, 28, d, projetos.comissao_efetiva(r, p, "continua", data_venda=venda_ct))
        tributos("continua", r, emp, d)

    # ISS-IMS: "IMS…" = Monitoramento (código 5); "ISS…" = Seguros cobrados do cliente (código 6)
    for r in data["seguros"]:
        d = parse_date(r.get("data")) or parse_date(r.get("data_recebimento"))
        if d is None or d.year != ano:
            continue
        emp = empresa_do(r, p, "seguros")
        de(tipo="projeto", tab="seguros", id=r.get("id"), rotulo=f"{r.get('numero') or ''} · {r.get('cliente') or ''}", data=d.isoformat())
        code = tipo_seguro(r)
        if code is None:
            if num(r.get("valor")):
                aviso["seguro_sem_prefixo"].append(r.get("numero"))
            continue
        add(emp, code, d, num(r.get("valor")))
        tributos("seguros", r, emp, d)
        if auto_seg:
            add(emp, 27, d, num(r.get("seguradora")))
        if auto_com:
            add(emp, 28, d, projetos.comissao_efetiva(r, p, "seguros", base=num(r.get("valor"))))

    # bônus da equipe comercial (Comercial › Configurações): no mês em que o período fecha, dividido entre as empresas
    # pela venda do período. Só cálculo: não gera conta a pagar.
    for b in data.get("bonus_comercial", []):
        d = parse_date(b.get("data"))
        if d is None or d.year != ano:
            continue
        de(tipo="bonus", rotulo=b.get("rotulo"), data=d.isoformat(), regra=b.get("regra"))
        for emp, v in (b.get("por_empresa") or {}).items():
            if emp in L:
                add(emp, 70, d, v)

    # bonificação operacional da equipe própria (coordenador e ajudantes), na empresa da obra: módulos no mês da entrega
    # técnica, homologação no mês da homologação. Só cálculo (não gera conta a pagar). Terceiros já estão na linha 20.
    for b in data.get("bonus_operacional", []):
        d = parse_date(b.get("data"))
        if d is None or d.year != ano:
            continue
        de(tipo="projeto", tab="instalacao", id=b.get("ref"), rotulo=b.get("rotulo"), data=d.isoformat(), regra="bonificação operacional")
        add(empresa_do(b, p), 73, d, num(b.get("valor")))

    # NF-e de produto sem projeto (no mês da emissão): venda na 64, ICMS na 7, devolução de venda na 11; o valor da nota
    # entra na base do PIS/COFINS calculado (Lucro Real). O custo dos produtos vem da baixa no estoque (15 · CMV – Estoque).
    for v in data.get("nfe_vendas", []):
        d = parse_date(v.get("data"))
        emp = norm_empresa(v.get("empresa"), "ILUMINAR")
        de(tipo="nota", nota_id=v.get("id"), notas=[v.get("id")], rotulo=f"NF-e {v.get('numero') or ''} · {v.get('cliente') or ''}",
           data=str(v.get("data") or "")[:10], regra="NF-e de produto sem projeto, no mês da emissão")
        for code, val in v.get("linhas", []):
            add(emp, code, d, val)
        ibs_cbs(emp, d, num(v.get("ibs")), num(v.get("cbs")))
        if d is not None and d.year == ano and ano < ANO_CBS and not db.eh_simples((data["empresas"].get(emp) or {}).get("regime")):
            pis_auto[emp][d.month - 1] += num(v.get("base_pis")) * num((p.get("_pis") or {}).get(emp))
            if rastro is not None and num(v.get("base_pis")):
                pis_rastro.setdefault((emp, d.month - 1), []).append(
                    {**orig, "base": round(num(v.get("base_pis")), 2), "valor": round(num(v.get("base_pis")) * num((p.get("_pis") or {}).get(emp)), 2)})
        # NF-e avulsa (linha 64) para um cliente que tem projeto: se a venda for do projeto, a receita conta 2 vezes
        if v.get("linhas") and v["linhas"][0][0] == 64 and d is not None and d.year == ano:
            proj = _projeto_do_cliente(data, v.get("tomador"), v.get("cliente"))
            if proj:
                aviso["nfe_avulsa_cliente_projeto"].append({"nota": v.get("numero"), "empresa": emp, "data": v.get("data"),
                                                            "cliente": v.get("cliente"), "projeto": proj})

    # créditos de CBS/IBS das notas de compra, no mês da emissão. 2026 = teste (informativo); 2027+ abatem as linhas 66/67
    for c in data.get("creditos_ibs_cbs", []):
        d = parse_date(c.get("data"))
        if d is None or d.year != ano:
            continue
        emp = norm_empresa(c.get("empresa"), "ILUMINAR")
        if not c.get("credito"):
            aviso["credito_sem_direito"] += num(c.get("cbs")) + num(c.get("ibs"))
            continue
        cred = num(c.get("cbs")) + num(c.get("ibs"))
        aviso["ibs_cbs_credito"][emp][d.month - 1] += cred
        if ano >= ANO_CBS:
            L[emp][66][d.month - 1] -= num(c.get("cbs"))
            L[emp][67][d.month - 1] -= num(c.get("ibs"))
            de(tipo="nota_recebida", recebida_id=c.get("id"), rotulo=f"Crédito da NF de compra {c.get('numero') or ''} · {c.get('fornecedor') or ''}",
               data=str(c.get("data") or "")[:10])
            anota(emp, 66, d.month - 1, -num(c.get("cbs")))
            anota(emp, 67, d.month - 1, -num(c.get("ibs")))
        else:
            aviso["ibs_cbs_credito_teste"][emp][d.month - 1] += cred

    manual = set()
    for r in data["custos"]:
        v = num(r.get("valor"))
        if not v:
            continue
        a_l, mes_l = int(r.get("ano") or 0), int(r.get("mes") or 0)
        if not 1 <= mes_l <= 12 or a_l not in (ano, ano + 1):
            continue
        a_c, mes = competencia_custo(r, a_l, mes_l)       # folha e DAS: mês de competência (1º/12/2026)
        if a_c != ano or not 1 <= mes <= 12:
            continue
        # a planilha só considera linhas com status "OK" (PAUSADO ou vazio ficam fora)
        st = str(r.get("status") or "").strip().upper()
        if st == "AGENDADO" and (a_c, mes) != (a_l, mes_l):
            # competência: a folha/DAS do mês pagos no mês seguinte entram já como provisão (valor agendado)
            aviso["provisao_competencia"].append({"descricao": r.get("descricao"), "mes": mes, "valor": v})
        elif st != "OK":
            aviso["status_fora"].append({"descricao": r.get("descricao"), "mes": mes, "status": r.get("status") or "(vazio)"})
            continue
        emp = empresa_do(r, p)
        de(tipo="custo", tab="custos", id=r.get("id"), rotulo=r.get("descricao") or "(sem descrição)", fornecedor=r.get("fornecedor"),
           data=r.get("data_pagamento") or r.get("vencimento") or f"{ano}-{mes:02d}-01",
           regra="Custos fixos / variáveis (mês do lançamento)" if (a_c, mes) == (a_l, mes_l)
           else f"competência {mes:02d}/{a_c} (lançado em {mes_l:02d}/{a_l}: folha e guias entram no mês a que se referem)")
        code = r.get("codigo")
        # "Só pagamento" (1) nunca entra na DRE; vazio = automático: custos que os cadastros já geram
        # (kit, comissão, ISS e instalador terceirizado) são tratados como pagamento; 0 força a entrada na DRE.
        sp = r.get("so_pagamento")
        if code not in (None, ""):
            gerado = {14: auto_kit, 28: auto_com, 9: auto_iss, 20: True}.get(int(code), False)
        else:
            gerado = False
        if sp == 1 or (sp in (None, "") and gerado):
            if code not in (None, ""):
                x = via_projeto.setdefault(int(code), {"codigo": int(code), "qtd": 0, "valor": 0.0})
                x["qtd"] += 1
                x["valor"] += v
            continue
        if code in (None, ""):
            aviso["sem_codigo"].append({"descricao": r.get("descricao"), "mes": mes,
                                        "empresa": emp, "valor": v})
            continue
        code = int(code)
        if code == 8 and p.get("pis_cofins_modo", "planilha") == "planilha":
            aviso["pis_cofins_real_ignorado"] += 1      # a planilha calcula o PIS/COFINS por alíquota, não pelo lançamento
            continue
        if code in (15, 16, 21):
            manual.add((emp, code, mes - 1))
        if code == 64:                                   # receita de mercadoria vem das NF-e: lançamento manual duplica
            aviso["custos_receita_64"].append({"descricao": r.get("descricao"), "mes": mes, "empresa": emp, "valor": v})
        add(emp, code, dt.date(ano, mes, 1), v)

    # requisições do Estoque para centros internos (Uniforme, EPI, Ferramentas…): no mês da retirada
    for s in data.get("estoque_internas", []):
        de(tipo="estoque", id=s.get("id"), rotulo=f"Requisição do estoque · {s.get('centro') or 'centro interno'}", data=str(s.get("data") or "")[:10])
        add(norm_empresa(s.get("empresa"), "ILUMINAR"), int(s["codigo"]), parse_date(s.get("data")), num(s.get("valor")))

    aviso["pagamento_via_projeto"] =sorted(via_projeto.values(), key=lambda x: x["codigo"])

    # lançamento manual de Estoque (15) / Material externo (16) / ART (21) em Custos substitui o valor automático dos projetos no mês
    for emp, code, m in manual:
        L[emp][code][m] -= auto_amt.get((emp, code), [0.0] * 12)[m]
        if rastro is not None and (emp, code, m) in rastro:      # o lançamento manual substitui o automático dos projetos
            rastro[(emp, code, m)] = [x for x in rastro[(emp, code, m)] if not x.get("auto")]

    # PIS/COFINS: alíquota da empresa sobre o valor das notas emitidas no mês (projetos, contínua e ISS/IMS).
    # Receita lançada em Custos (ex.: energia/assinatura) não gera imposto automático. Simples Nacional não tem
    # PIS/COFINS: o DAS entra pelo lançamento em Custos (cód. 10).
    modo = p.get("pis_cofins_modo", "planilha")
    for emp in EMPRESAS:
        cfg = data["empresas"].get(emp, {})
        if db.eh_simples(cfg.get("regime")):
            continue
        for m in range(12):
            if modo == "planilha":
                L[emp][8][m] = pis_auto[emp][m]          # calculado; lançamento manual no código 8 é ignorado
                if rastro is not None:
                    rastro[(emp, 8, m)] = pis_rastro.get((emp, m), [])
            elif cfg.get("estimar_pis_cofins") and pis_auto[emp][m] and not L[emp][8][m]:
                L[emp][8][m] = pis_auto[emp][m]
                if rastro is not None:
                    rastro[(emp, 8, m)] = pis_rastro.get((emp, m), [])
                aviso["pis_cofins_estimado"].append({"empresa": emp, "mes": m + 1})
    return L, aviso


def _projeto_do_cliente(data, doc, nome):
    """Projeto de instalação/manutenção do mesmo cliente (pelo CPF/CNPJ do cadastro fiscal ou pelo nome)."""
    import re
    d = re.sub(r"\D", "", doc or "")
    alvo = re.sub(r"\s+", " ", str(nome or "")).strip().upper()
    for tab in ("instalacao", "manutencao"):
        for r in data.get(tab) or []:
            cli = re.sub(r"\s+", " ", str(r.get("cliente") or "")).strip().upper()
            doc_r = re.sub(r"\D", "", str(r.get("cpf_cnpj") or r.get("documento") or ""))
            if (d and doc_r and d == doc_r) or (alvo and len(alvo) >= 6 and cli and (alvo in cli or cli in alvo)):
                return f"{r.get('id_projeto') or ''} {r.get('cliente') or ''}".strip()
    return None


def consolidar(L: dict, visao: str):
    visao = (visao or "TOTAL").upper()
    codes = L[EMPRESAS[0]].keys()
    if visao == "TOTAL":
        out = {c: [sum(L[e][c][m] for e in EMPRESAS) for m in range(12)] for c in codes}
        eliminado = {c: list(out[c]) for c in (51, 52)}
        out[51] = [0.0] * 12      # intragrupo é eliminado no Total
        out[52] = [0.0] * 12
        return out, eliminado
    return {c: list(L[visao][c]) for c in codes}, {51: [0.0] * 12, 52: [0.0] * 12}


def _sum(lines, codes):
    return [sum(lines[c][m] for c in codes) for m in range(12)]


def _sub(a, b):
    return [x - y for x, y in zip(a, b)]


def _add(*arrs):
    return [sum(v) for v in zip(*arrs)]


def series_from_lines(lines: dict, plano: list[dict]) -> dict:
    """Totais e subtotais da DRE (mesmas fórmulas da planilha, com os sinais corrigidos)."""
    S = {}
    S["rb"] = _sum(lines, RB_COD)
    S["ded"] = _sum(lines, DED_COD)
    S["rl"] = _sub(S["rb"], S["ded"])
    S["cmv_bruto"] = _sum(lines, CMV_COD)
    S["cmv"] = _sub(S["cmv_bruto"], lines[COD_REPASSE]) if COD_REPASSE in lines else S["cmv_bruto"]
    S["inst"] = _sum(lines, INST_COD)
    S["lb"] = _sub(_sub(S["rl"], S["cmv"]), S["inst"])
    S["com"] = _sum(lines, [c for c in COM_COD if c in lines])
    S["adm"] = _sum(lines, ADM_COD)
    S["outras"] = _sub(_add(*(lines[c] for c in OUTRAS_REC if c in lines)), _add(*(lines[c] for c in OUTRAS_DESP)))
    S["ebitda"] = _sub(_sub(_add(S["lb"], S["outras"]), S["com"]), S["adm"])
    S["ebit"] = list(S["ebitda"])
    S["fin"] = _sub(_add(lines[53], lines[54], lines[55]),
                    _add(lines[56], lines[57], lines[58], lines[59]))
    S["lair"] = _add(S["ebit"], S["fin"])
    S["ir"] = _sum(lines, (60, 61))
    S["ll"] = _sub(S["lair"], S["ir"])
    nat = {c["codigo"]: c["natureza"] for c in plano}
    S["fixos"] = _sum(lines, [c for c, n in nat.items() if n == "Fixo"])
    S["variaveis"] = _sum(lines, [c for c, n in nat.items() if n == "Variável"])
    return S


def _pct(a, b):
    return [safe_div(x, y) for x, y in zip(a, b)]


def compute(con=None, visao="TOTAL", ano=None, loaded=None):
    p, data = loaded if loaded else load_all(con)
    ano = int(ano or p["ano"])
    L, aviso = collect(p, data, ano)
    lines, eliminado = consolidar(L, visao)
    S = series_from_lines(lines, data["plano"])
    rl_total = sum(S["rl"])

    def row(tipo, codigo, nome, vals, **extra):
        tot = sum(vals)
        d = {"tipo": tipo, "codigo": codigo, "nome": nome, "valores": vals, "total": tot,
             "av": safe_div(tot, rl_total)}
        d.update(extra)
        return d

    def pct_row(nome, num_arr, den_arr):
        vals = _pct(num_arr, den_arr)
        return {"tipo": "pct", "codigo": None, "nome": nome, "valores": vals,
                "total": safe_div(sum(num_arr), sum(den_arr)), "av": None}

    rows = []
    plano = {c["codigo"]: c for c in data["plano"]}

    def section(title, codes):
        rows.append({"tipo": "secao", "codigo": None, "nome": title, "valores": None})
        for c in codes:
            rows.append(row("conta", c, plano[c]["nome"], lines[c], natureza=plano[c]["natureza"]))

    section("RECEITA BRUTA", RB_COD)
    rows.append(row("subtotal", None, "(=) Receita bruta", S["rb"]))
    section("DEDUÇÕES DA RECEITA", [c for c in DED_COD if c in plano])
    rows.append(row("subtotal", None, "(−) Total de deduções", S["ded"]))
    rows.append(row("total", None, "(=) RECEITA LÍQUIDA", S["rl"]))
    section("CMV – EQUIPAMENTOS E MATERIAIS", CMV_COD)
    if COD_REPASSE in plano:                     # repasse do kit: abate o CMV
        rows.append(row("conta", COD_REPASSE, "(−) " + plano[COD_REPASSE]["nome"], lines[COD_REPASSE],
                        natureza=plano[COD_REPASSE]["natureza"], reduz=True))
    rows.append(row("subtotal", None, "(−) Total CMV", S["cmv"]))
    section("CUSTOS DE INSTALAÇÃO E SERVIÇOS", INST_COD)
    rows.append(row("subtotal", None, "(−) Total custos de instalação e serviços", S["inst"]))
    rows.append(row("total", None, "(=) LUCRO BRUTO", S["lb"]))
    rows.append(pct_row("Margem bruta %", S["lb"], S["rl"]))
    section("DESPESAS COMERCIAIS", [c for c in COM_COD if c in plano])
    rows.append(row("subtotal", None, "(−) Total despesas comerciais", S["com"]))
    section("DESPESAS ADMINISTRATIVAS", ADM_COD)
    rows.append(row("subtotal", None, "(−) Total despesas administrativas", S["adm"]))
    section("OUTRAS RECEITAS E DESPESAS OPERACIONAIS", [c for c in (49, 50, 51, 52) if c in plano])
    rows.append(row("subtotal", None, "(+/−) Total outras operacionais", S["outras"]))
    rows.append(row("total", None, "(=) EBITDA", S["ebitda"]))
    rows.append(pct_row("Margem EBITDA %", S["ebitda"], S["rl"]))
    rows.append(row("total", None, "(=) EBIT – RESULTADO OPERACIONAL", S["ebit"]))
    rows.append(pct_row("Margem EBIT %", S["ebit"], S["rl"]))
    section("RESULTADO FINANCEIRO", range(53, 60))
    rows.append(row("subtotal", None, "(+/−) Resultado financeiro líquido", S["fin"]))
    rows.append(row("total", None, "(=) LUCRO ANTES DO IR/CSLL", S["lair"]))
    section("IMPOSTOS SOBRE O LUCRO", (60, 61))
    rows.append(row("subtotal", None, "(−) Total IRPJ e CSLL", S["ir"]))
    rows.append(row("total", None, "(=) LUCRO LÍQUIDO DO PERÍODO", S["ll"]))
    rows.append(pct_row("Margem líquida %", S["ll"], S["rl"]))
    # 3/12/2026: dívidas e investimentos ficam abaixo do lucro: saem do caixa, mas não são despesa
    fora = [c for c in FORA_COD if c in plano]
    if fora:
        section("MOVIMENTOS DE CAIXA FORA DO RESULTADO", fora)
        rows.append(row("subtotal", None, "(−) Total fora do resultado (não muda o lucro)", _sum(lines, fora)))

    return {"visao": (visao or "TOTAL").upper(), "ano": ano, "linhas": rows, "series": S,
            "avisos": aviso, "eliminado_intragrupo": eliminado,
            "mes_fechamento": p["mes_fechamento"]}


def origem(con, visao="TOTAL", ano=None, codigo=None, mes=None, loaded=None) -> dict:
    """DRE clicável (26/11/2026): o que formou o valor de uma linha da DRE num mês (mes 1-12) ou no ano (mes vazio/0).
    Volta {codigo, nome, mes, valor (o da DRE), itens [...], soma (dos itens), diferenca}. Itens com o mesmo registro
    somam numa linha só; notas fiscais ligadas vêm com número, data e valor."""
    p, data = loaded if loaded else load_all(con)
    ano = int(ano or p["ano"])
    codigo = int(codigo)
    mes = int(mes or 0)
    visao = (visao or "TOTAL").upper()
    rastro = {}
    L, _ = collect(p, data, ano, rastro=rastro)
    lines, _ = consolidar(L, visao)
    plano = {c["codigo"]: c for c in data["plano"]}
    if codigo not in plano:
        raise ValueError("Linha da DRE inexistente.")
    meses = [mes - 1] if 1 <= mes <= 12 else list(range(12))
    emps = EMPRESAS if visao == "TOTAL" else (visao,)
    valor = round(sum(lines[codigo][m] for m in meses), 2)
    agrup = {}
    if not (visao == "TOTAL" and codigo in (51, 52)):            # intragrupo é eliminado no Total
        for e in emps:
            for m in meses:
                for it in rastro.get((e, codigo, m), []):
                    chave = (it.get("tipo"), it.get("tab"), it.get("id"), it.get("nota_id"), it.get("recebida_id"), it.get("rotulo"), e)
                    x = agrup.get(chave)
                    if x is None:
                        x = agrup[chave] = {k: v for k, v in it.items() if k not in ("valor", "auto")}
                        x["empresa"], x["valor"] = e, 0.0
                    x["valor"] = round(x["valor"] + it["valor"], 2)
    itens = sorted((x for x in agrup.values() if abs(x["valor"]) >= 0.005), key=lambda x: (-abs(x["valor"]), str(x.get("rotulo"))))
    ids = sorted({n for x in itens for n in (x.get("notas") or []) if n})
    if ids and con is not None:
        info = {r["id"]: r for r in con.execute(f"SELECT id, tipo, numero, data_emissao, competencia, status, valores FROM fiscal_notas "
                                                f"WHERE id IN ({','.join('?' * len(ids))})", ids)}
        import json as _json
        for x in itens:
            ns = []
            for n in x.get("notas") or []:
                r = info.get(n)
                if r:
                    v = _json.loads(r["valores"] or "{}") if r["valores"] else {}
                    ns.append({"id": n, "tipo": r["tipo"], "numero": r["numero"], "data": (r["data_emissao"] or "")[:10],
                               "status": r["status"], "total": num(v.get("total")), "iss": num(v.get("iss")), "icms": num(v.get("icms"))})
            x["notas"] = ns
    soma = round(sum(x["valor"] for x in itens), 2)
    return {"codigo": codigo, "nome": plano[codigo]["nome"], "natureza": plano[codigo].get("natureza"), "visao": visao, "ano": ano,
            "mes": mes or None, "valor": valor, "itens": itens, "soma": soma, "diferenca": round(valor - soma, 2),
            "regra": REGRA_LINHA.get(codigo)}


REGRA_LINHA = {
    1: "Venda dos projetos de instalação, no mês da entrega técnica (data de conclusão).",
    2: "Venda dos projetos de manutenção, no mês da entrega técnica.",
    3: "Boletos da Manutenção Preventiva com status PAGO, no mês do vencimento.",
    7: "ICMS das NF-e (de projeto, no mês da entrega técnica; sem projeto, no mês da emissão). Devolução estorna.",
    8: "PIS/COFINS calculado: alíquota da empresa (Lucro Real) sobre o valor das notas do mês. Simples não tem.",
    9: "ISS das NFS-e dos projetos, no mês da entrega técnica. A partir do corte de impostos, só de nota emitida no sistema.",
    64: "NF-e de venda de mercadoria sem projeto, no mês da emissão.",
    68: "Nota de repasse do kit dos projetos de instalação, no mês da entrega técnica.",
    28: "Comissão dos projetos no mês da entrega técnica (Preventiva: boleto pago; seguro: data do registro). Taxa do vendedor "
        "na regra comercial em vigor na data da venda (Comercial › Configurações); comissão digitada no projeto vale.",
    70: "Bônus dos vendedores calculado no Orçado × Realizado, no mês em que o período (decêndio, mês, trimestre, semestre ou ano) "
        "fecha, dividido entre as empresas pela venda do período. Não gera conta a pagar.",
    73: "Bonificação operacional da equipe própria (Pessoas › Bonificação operacional): módulos × valor de cada pessoa no mês "
        "da entrega técnica e homologação no mês da homologação, na empresa da obra. Não gera conta a pagar.",
    10: "DAS do Simples por competência: o pago num mês vai para o mês anterior.",
    66: "CBS das notas (cobrada a partir de 2027) menos o crédito das notas de compra.",
    67: "IBS das notas (cobrado a partir de 2027) menos o crédito das notas de compra.",
}
