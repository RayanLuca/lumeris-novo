"""Exportação para Excel (.xlsx) com a identidade visual da Lumeris."""
from __future__ import annotations

import io

from . import conciliacao, db, dre as dre_mod, kpis, tables
from .config import APP_DIR
from .util import MESES, MESES_LONGOS

GOLD = "FBBF07"
INK = "14130F"
MONEY = '#,##0.00;[Red]-#,##0.00;"-"'
PCT = "0.0%"


def _imports():
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter
    return Workbook, Alignment, Border, Font, PatternFill, Side, get_column_letter


def _logo(ws, anchor="A1"):
    try:
        from openpyxl.drawing.image import Image
        img = Image(str(APP_DIR / "logo_lumeris.png"))
        img.width, img.height = 150, 60
        ws.add_image(img, anchor)
        return True
    except Exception:
        return False


def _title(ws, title, subtitle, ncols):
    Workbook, Alignment, Border, Font, PatternFill, Side, L = _imports()
    for r in (1, 2, 3):
        for c in range(1, max(ncols, 6) + 1):
            ws.cell(r, c).fill = PatternFill("solid", fgColor=INK)
    if not _logo(ws):
        ws["A1"] = "LUMERIS ENGENHARIA"
        ws["A1"].font = Font(bold=True, size=14, color=GOLD)
    ws["D1"] = title
    ws["D1"].font = Font(bold=True, size=14, color="FFFFFF")
    ws["D2"] = subtitle
    ws["D2"].font = Font(size=10, color="D9D9D9")
    for r in (1, 2, 3):
        ws.row_dimensions[r].height = 24
    ws.sheet_view.showGridLines = False


def _head(ws, row, headers, start_col=1):
    Workbook, Alignment, Border, Font, PatternFill, Side, L = _imports()
    for i, h in enumerate(headers):
        c = ws.cell(row, start_col + i, h)
        c.font = Font(bold=True, color=INK)
        c.fill = PatternFill("solid", fgColor=GOLD)
        c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)


def _dre_sheet(wb, D, p):
    Workbook, Alignment, Border, Font, PatternFill, Side, L = _imports()
    ws = wb.create_sheet("DRE")
    _title(ws, "DRE gerencial", f"Visão: {D['visao'].title()}  |  Ano {D['ano']}", 17)
    _head(ws, 5, ["Código", "Demonstração do Resultado"] + MESES + ["Total no ano", "AV % (s/ Rec. Líquida)"])
    r = 6
    thin = Side(style="thin", color="BFBFBF")
    for ln in D["linhas"]:
        if ln["tipo"] == "secao":
            ws.cell(r, 2, ln["nome"]).font = Font(bold=True, color=INK)
            for c in range(1, 16):
                ws.cell(r, c).fill = PatternFill("solid", fgColor="EDEDED")
            r += 1
            continue
        ws.cell(r, 1, ln["codigo"])
        ws.cell(r, 2, ("   " if ln["tipo"] == "conta" else "") + ln["nome"])
        for m, v in enumerate(ln["valores"]):
            cell = ws.cell(r, 3 + m, v)
            cell.number_format = PCT if ln["tipo"] == "pct" else MONEY
        t = ws.cell(r, 15, ln["total"])
        t.number_format = PCT if ln["tipo"] == "pct" else MONEY
        if ln["av"] is not None:
            ws.cell(r, 16, ln["av"]).number_format = PCT
        if ln["tipo"] in ("subtotal", "total"):
            for c in range(1, 17):
                cell = ws.cell(r, c)
                cell.font = Font(bold=True)
                cell.border = Border(top=thin)
                if ln["tipo"] == "total":
                    cell.fill = PatternFill("solid", fgColor="FFF3C4")
        if ln["tipo"] == "pct":
            for c in range(1, 17):
                ws.cell(r, c).font = Font(italic=True, color="595959")
        r += 1
    ws.column_dimensions["A"].width = 8
    ws.column_dimensions["B"].width = 56
    for c in range(3, 16):
        ws.column_dimensions[L(c)].width = 13
    ws.column_dimensions["P"].width = 12
    ws.freeze_panes = "C6"


def _kpi_sheet(wb, K):
    Workbook, Alignment, Border, Font, PatternFill, Side, L = _imports()
    ws = wb.create_sheet("KPIs")
    _title(ws, "KPIs gerenciais", f"Visão: {K['visao'].title()}  |  Ano {K['ano']}  |  Fechamento: {MESES_LONGOS[K['mes_fechamento'] - 1]}", 18)
    _head(ws, 5, ["Indicador", "Unid."] + MESES + ["Acum. ano", "Mês de fechamento", "Meta", "Status"])
    r, grupo = 6, None
    for it in K["itens"]:
        if it["grupo"] != grupo:
            grupo = it["grupo"]
            ws.cell(r, 1, grupo).font = Font(bold=True)
            for c in range(1, 19):
                ws.cell(r, c).fill = PatternFill("solid", fgColor="EDEDED")
            r += 1
        ws.cell(r, 1, it["nome"])
        ws.cell(r, 2, it["unidade"])
        fmt = PCT if it["unidade"] == "%" else ('#,##0.00' if it["unidade"] == "R$" else '#,##0.0')
        vals = list(it["valores"]) + [it["acum"], it["fechamento"], it["meta"]]
        for i, v in enumerate(vals):
            if v is not None:
                ws.cell(r, 3 + i, v).number_format = fmt
        ws.cell(r, 18, it["status"])
        r += 1
    ws.column_dimensions["A"].width = 58
    ws.column_dimensions["B"].width = 7
    for c in range(3, 18):
        ws.column_dimensions[L(c)].width = 13
    ws.freeze_panes = "C6"
    r += 1
    for n in K["notas"]:
        ws.cell(r, 1, "• " + n).alignment = Alignment(wrap_text=False)
        r += 1


def relatorio_gerencial(con, visao="TOTAL", ano=None) -> bytes:
    Workbook, Alignment, Border, Font, PatternFill, Side, L = _imports()
    loaded = dre_mod.load_all(con)
    p = loaded[0]
    R = kpis.resumo(con, visao, ano)
    D = dre_mod.compute(visao=visao, ano=ano or p["ano"], loaded=loaded)
    K = kpis.compute_kpis(con, visao, ano or p["ano"], loaded=loaded, dre_result=D)
    wb = Workbook()
    ws = wb.active
    ws.title = "Resumo"
    _title(ws, "Resumo executivo – fechamento mensal",
           f"Fechamento: {R['mes_nome']}/{R['ano']}  |  Visão: {R['visao'].title()}", 14)
    labels = [("Receita bruta", "receita_bruta", MONEY), ("Receita líquida", "receita_liquida", MONEY),
              ("Lucro bruto", "lucro_bruto", MONEY), ("EBITDA", "ebitda", MONEY),
              ("Lucro líquido", "lucro_liquido", MONEY), ("Margem bruta", "margem_bruta", PCT),
              ("Ponto de equilíbrio (mês)", "ponto_equilibrio", MONEY),
              ("Custos operacionais", "custos_operacionais", MONEY),
              ("Contas a receber", "contas_receber", MONEY), ("Saldo de caixa", "saldo_caixa", MONEY)]
    _head(ws, 5, ["Indicador do mês de fechamento", "Valor"])
    for i, (lab, key, fmt) in enumerate(labels):
        ws.cell(6 + i, 1, lab)
        c = ws.cell(6 + i, 2, R["cards"].get(key))
        c.number_format = fmt
    ws.cell(17, 1, "Vendas contratadas no mês (R$)")
    ws.cell(17, 2, R["vendas_mes"]).number_format = MONEY
    ws.cell(18, 1, "Obras concluídas no mês (nº)")
    ws.cell(18, 2, R["obras_mes"])
    _head(ws, 20, ["Mês", "Receita líquida", "EBITDA", "Lucro líquido", "Margem bruta", "Margem EBITDA"])
    for i, m in enumerate(R["mensal"]):
        ws.cell(21 + i, 1, m["mes"])
        for j, k in enumerate(["receita_liquida", "ebitda", "lucro_liquido", "margem_bruta", "margem_ebitda"]):
            c = ws.cell(21 + i, 2 + j, m[k])
            c.number_format = PCT if "margem" in k else MONEY
    ws.column_dimensions["A"].width = 38
    for c in "BCDEF":
        ws.column_dimensions[c].width = 18
    _dre_sheet(wb, D, p)
    _kpi_sheet(wb, K)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


LABELS = {
    "instalacao": ("Projetos Instalação", [
        ("id_projeto", "ID PROJETO"), ("cliente", "CLIENTE"), ("inicio", "INÍCIO"), ("mod_pagto", "MOD PAGTO"),
        ("venda_valor", "VENDA VALOR"), ("status_projeto", "STATUS PROJETO"), ("status_nf", "STATUS NF"),
        ("valor_nf_calc", "VALOR NF"), ("data_conclusao", "DATA DE CONCLUSÃO"), ("entrada", "ENTRADA"),
        ("data_entrada", "DATA"), ("final", "FINAL"), ("data_final", "DATA"), ("total_recebido", "TOTAL RECEBIDO"),
        ("nf_repasse", "NF REPASSE"), ("repasse_valor", "R$ REPASSE"), ("repasse_data", "DATA REPASSE"),
        ("compra_kit", "COMPRA KIT"), ("instalacao", "INSTALAÇÃO"), ("material", "ESTOQUE"), ("material_externo", "MATERIAL EXTERNO"), ("art", "ART"),
        ("iss", "ISS"), ("comissao_calc", "COMISSÃO"), ("custo_total", "CUSTO TOTAL"), ("lucro", "LUCRO"),
        ("pct_custo", "% CUSTO s/ VENDA"), ("margem", "MARGEM REAL %"), ("alerta", "ALERTA MARGEM"),
        ("equipe", "EQUIPE"), ("empresa", "EMPRESA"), ("a_receber", "A RECEBER")]),
    "manutencao": ("Projetos Manutenção", [
        ("id_projeto", "IE/IEV/MN"), ("cliente", "CLIENTE"), ("data", "DATA"), ("mod_pagto", "MOD PAGTO"),
        ("venda_valor", "VENDA VALOR"), ("status_fin", "STATUS-FIN"), ("status_nf", "NF"), ("valor_nf_calc", "VALOR NF"),
        ("data_conclusao", "DATA DE CONCLUSÃO"), ("entrada", "ENTRADA"), ("data_entrada", "DATA"), ("final", "FINAL"),
        ("data_final", "DATA"), ("total", "TOTAL"), ("instalacao", "INSTALAÇÃO"), ("imposto", "IMPOSTO"),
        ("material", "ESTOQUE"), ("material_externo", "MATERIAL EXTERNO"), ("art", "ART"), ("custo_total", "CUSTO TOTAL"), ("lucro", "LUCRO"),
        ("pct_custo", "% CUSTO s/ VENDA"), ("margem", "MARGEM %"), ("alerta", "ALERTA MARGEM"),
        ("equipe", "EQUIPE"), ("empresa", "EMPRESA"), ("a_receber", "A RECEBER")]),
    "continua": ("Manutenção Contínua", [
        ("id_contrato", "IE/IEV/MN"), ("cliente", "CLIENTE"), ("mod_pagto", "MOD PAGTO"), ("venda_valor", "VENDA VALOR"),
        ("nf", "NF"), ("vencimento", "VENCTO"), ("status", "RECEBIDO"), ("data_recebimento", "DATA"),
        ("instalacao", "INSTALAÇÃO"), ("imposto", "IMPOSTO"), ("material", "ESTOQUE"), ("material_externo", "MATERIAL EXTERNO"), ("art", "ART"),
        ("custo_total", "CUSTO TOTAL"), ("lucro", "LUCRO"), ("pct_custo", "% CUSTO s/ VENDA"),
        ("margem", "MARGEM %"), ("alerta", "ALERTA MARGEM"), ("equipe", "EQUIPE"), ("empresa", "EMPRESA")]),
    "seguros": ("ISS - IMS", [
        ("data", "DATA"), ("numero", "ISS/IMS"), ("cliente", "CLIENTE"), ("mod_pagto", "MOD PAGTO"), ("valor", "VALOR"),
        ("status_fin", "STATUS-FIN"), ("recebido", "RECEBIDO"), ("data_recebimento", "DATA"),
        ("total_recebido", "TOTAL RECEBIDO"), ("seguradora", "SEGURADORA"), ("custo_total", "CUSTO TOTAL"),
        ("lucro", "LUCRO"), ("pct_custo", "% CUSTO s/ VENDA"), ("margem", "MARGEM %"), ("empresa", "EMPRESA")]),
    "custos": ("CUSTOS", [
        ("mes", "MÊS"), ("codigo", "DRE"), ("descricao", "Custos Fixos"), ("empresa", "EMPRESA"),
        ("valor", "VALOR"), ("dia", "Data:"), ("status", "Status:"), ("ano", "ANO"), ("fornecedor", "FORNECEDOR"),
        ("categoria", "CATEGORIA"), ("vencimento", "VENCIMENTO"), ("parcela", "PARCELA"), ("so_pagamento", "SÓ PAGAMENTO"),
        ("data_pagamento", "DATA PAGAMENTO")]),
}


def _table_sheet(wb, title, headers, rows):
    Workbook, Alignment, Border, Font, PatternFill, Side, L = _imports()
    ws = wb.create_sheet(title[:31])
    _title(ws, title, "Exportado da aplicação Lumeris Financeiro", len(headers))
    _head(ws, 5, [h for _, h in headers])
    for i, r in enumerate(rows):
        for j, (k, _) in enumerate(headers):
            v = r.get(k)
            c = ws.cell(6 + i, 1 + j, v)
            if isinstance(v, float):
                c.number_format = PCT if ("pct" in k or k == "margem") else MONEY
    for j, (k, h) in enumerate(headers):
        ws.column_dimensions[L(j + 1)].width = 34 if k in ("cliente", "descricao") else 15
    ws.freeze_panes = "A6"


def dados_completos(con) -> bytes:
    Workbook = _imports()[0]
    wb = Workbook()
    wb.remove(wb.active)
    for name, (title, headers) in LABELS.items():
        _table_sheet(wb, title, headers, tables.list_rows(con, name))
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def conciliacao_xlsx(con) -> bytes:
    Workbook, Alignment, Border, Font, PatternFill, Side, L = _imports()
    ext = conciliacao.extrato_unificado(con)
    lans = conciliacao.lancamentos_com_status(con, ext=ext)
    exs = conciliacao.extrato_com_status(con, ext=ext, lans=lans)
    P = conciliacao.painel(con)
    wb = Workbook()
    ws = wb.active
    ws.title = "Painel"
    _title(ws, "Painel de conciliação", f"Período do extrato: {P['periodo']['inicio']} a {P['periodo']['fim']}", 4)
    _head(ws, 5, ["Extrato bancário (período colado)", "Qtde", "Valor (R$)"])
    linhas = [("Linhas no extrato", P["extrato"]["linhas"]), ("Conciliadas", P["extrato"]["conciliadas"]),
              ("Só no banco", P["extrato"]["so_no_banco"]), ("Verificar leitura", P["extrato"]["verificar_leitura"]),
              (None, None), ("Lançamentos cadastrados", P["lancamentos"]["cadastrados"]),
              ("Conciliados", P["lancamentos"]["conciliados"]), ("Em aberto", P["lancamentos"]["em_aberto"]),
              ("Atrasados / não localizados", P["lancamentos"]["atrasados"]),
              ("Fora do período do extrato", P["lancamentos"]["fora_periodo"]),
              ("Com problema", P["lancamentos"]["com_problema"])]
    for i, (lab, d) in enumerate(linhas):
        if lab:
            ws.cell(6 + i, 1, lab)
            ws.cell(6 + i, 2, d["qtd"])
            ws.cell(6 + i, 3, d["valor"]).number_format = MONEY
    ws.column_dimensions["A"].width = 42
    ws.column_dimensions["B"].width = 10
    ws.column_dimensions["C"].width = 18
    _table_sheet(wb, "Lançamentos", [
        ("cod", "ID"), ("origem", "Origem"), ("empresa", "Empresa"), ("tipo", "Tipo"), ("vencimento", "Vencimento"), ("valor", "Valor"),
        ("fornecedor_cliente", "Fornecedor / Cliente"), ("categoria", "Categoria"), ("centro_custos", "Centro de custos"),
        ("observacao", "Observação"), ("conciliar_manual", "Conciliar manual (nº extrato)"),
        ("valor_sinal", "Valor com sinal"), ("n_extrato", "Nº do extrato"), ("data_baixa", "Data da baixa"),
        ("status", "Status")], lans)
    _table_sheet(wb, "Extrato unificado", [
        ("n", "Nº"), ("banco", "Banco"), ("linha_banco", "Linha na aba do banco"), ("data", "Data"),
        ("descricao", "Descrição"), ("valor", "Valor"), ("lancamento", "Lançamento conciliado"),
        ("status", "Status"), ("categoria_sugerida", "Categoria sugerida")], exs)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def projeto_dre_xlsx(con, tab, rid) -> bytes:
    from .dre_projeto import dre_projeto
    Workbook, Alignment, Border, Font, PatternFill, Side, L = _imports()
    D = dre_projeto(con, tab, rid)
    i = D["info"]
    wb = Workbook()
    ws = wb.active
    ws.title = "DRE do projeto"
    _title(ws, f"DRE do projeto {i['id_projeto'] or ''}", f"{i['tipo']} · {i['cliente'] or ''} · {i['empresa']} · competência {i['competencia']}", 4)
    r = 5
    for lab, v in (("Cliente", i["cliente"]), ("Empresa", i["empresa"]), ("Equipe", i["equipe"]), ("Status", i["status"]),
                   ("Modalidade de pagamento", i["mod_pagto"]), ("Status NF", i["status_nf"]),
                   ("Data de conclusão (competência)", i["data_conclusao"] + (" (simulada: projeto ainda não entregue)" if i["simulado"] else "")),
                   ("Valor da venda", i["venda"]), ("Total recebido", i["total_recebido"]), ("A receber", i["a_receber"])):
        ws.cell(r, 1, lab).font = Font(bold=True)
        c = ws.cell(r, 2, v)
        if isinstance(v, (int, float)):
            c.number_format = MONEY
        r += 1
    r += 1
    _head(ws, r, ["Conta", "Valor (R$)", "% da receita bruta"])
    r += 1
    for l in D["linhas"]:
        forte = l["tipo"] in ("subtotal", "total")
        ws.cell(r, 1, (("  " if l["tipo"] == "conta" else "") + l["nome"]) + (f" (cód. {l['codigo']})" if l.get("codigo") else ""))
        ws.cell(r, 2, l["valor"]).number_format = MONEY
        if l["av"] is not None:
            ws.cell(r, 3, l["av"]).number_format = PCT
        for col in (1, 2, 3):
            ws.cell(r, col).font = Font(bold=forte)
            if l["tipo"] == "total":
                ws.cell(r, col).fill = PatternFill("solid", fgColor="FFF3C4")
        r += 1
    ws.cell(r, 1, "Margem do projeto (resultado com impostos ÷ venda)").font = Font(bold=True)
    c = ws.cell(r, 3, D["margem"])
    c.number_format = PCT
    r += 2
    pl = D["planilha"]
    ws.cell(r, 1, "Conta antiga da planilha, sem o imposto sobre a venda (só para conferência)").font = Font(bold=True)
    r += 1
    for lab, v, f in (("Custo total", pl["custo_total"], MONEY), ("Lucro", pl["lucro"], MONEY), ("Margem", pl["margem"], PCT)):
        ws.cell(r, 1, lab)
        c = ws.cell(r, 2, v)
        c.number_format = f
        r += 1
    if D["equipe_propria_custo"]:
        ws.cell(r, 1, "Custo de instalação da equipe própria (não entra na DRE do projeto: a folha está nos custos fixos)")
        ws.cell(r, 2, D["equipe_propria_custo"]).number_format = MONEY
    ws.column_dimensions["A"].width = 62
    ws.column_dimensions["B"].width = 22
    ws.column_dimensions["C"].width = 20
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


TIPOS_FUNC = {"CLT": "CLT", "COOPERADO": "Cooperado (PJ)", "ESTAGIARIO": "Estagiário", "TERCEIRIZADO": "Terceirizado"}
AREAS_FUNC = {"OBRA": "Obra / instalação", "ADM": "Administrativo (escritório)", "COMERCIAL": "Comercial"}


def funcionarios_ativos_xlsx(con) -> bytes:
    """Lista de funcionários ativos, com as colunas da tela Funcionários. Quem já tem data de saída vencida fica de fora,
    como na Folha ativa do RH."""
    from datetime import date
    from .util import parse_date
    Workbook, Alignment, Border, Font, PatternFill, Side, L = _imports()
    hoje = date.today()
    lista = []
    for f in con.execute("SELECT nome, funcao, tipo, area, empresa, admissao, desligamento, ativo FROM funcionarios "
                         "ORDER BY ordem, nome COLLATE NOCASE"):
        saida = parse_date(f["desligamento"]) if f["desligamento"] else None
        if not f["ativo"] or (saida and saida <= hoje):
            continue
        lista.append((f, saida))
    wb = Workbook()
    ws = wb.active
    ws.title = "Funcionários ativos"
    cab = ["Nome", "Função", "Tipo", "Área", "Empresa", "Admissão", "Desligamento", "Situação"]
    _title(ws, "Funcionários ativos", f"{len(lista)} pessoa(s) · {hoje.strftime('%d/%m/%Y')}", len(cab))
    _head(ws, 5, cab)
    for i, (f, saida) in enumerate(lista):
        r = 6 + i
        adm = parse_date(f["admissao"]) if f["admissao"] else None
        vals = [f["nome"], f["funcao"], TIPOS_FUNC.get(f["tipo"] or "CLT", f["tipo"]), AREAS_FUNC.get(f["area"], f["area"]),
                f["empresa"], adm, saida, "ATIVO"]
        for j, v in enumerate(vals):
            c = ws.cell(r, 1 + j, v)
            if j in (5, 6):
                c.number_format = "DD/MM/YYYY"
                c.alignment = Alignment(horizontal="center")
            if i % 2:
                c.fill = PatternFill("solid", fgColor="F3F2EE")
    for j, w in enumerate((34, 26, 18, 28, 12, 13, 14, 11)):
        ws.column_dimensions[L(j + 1)].width = w
    ws.freeze_panes = "A6"
    if lista:
        ws.auto_filter.ref = f"A5:H{5 + len(lista)}"
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
