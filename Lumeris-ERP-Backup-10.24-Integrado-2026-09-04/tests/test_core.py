"""Testes das regras principais. Execute:  python tests/test_core.py   (não precisa de nada além do Python)."""
import os
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "vendor"))
sys.path.insert(0, str(ROOT / "backend"))
os.environ["LUMERIS_DB"] = str(Path(tempfile.mkdtemp()) / "t.db")
os.environ["LUMERIS_BACKUP"] = str(Path(tempfile.mkdtemp()))

from lumeris import banco, conciliacao, contas, db, importers, dre, kpis, relatorio, tables, util  # noqa: E402


CONTA_EMP = {"ILUMINAR": "Banco Inter Iluminar", "LUMERIS": "Banco Inter Lumeris"}


def conta_id(con, nome):
    return con.execute("SELECT id FROM contas_fin WHERE nome=?", (nome,)).fetchone()[0]


def mov(con, emp, data, desc, valor):
    """Linha de extrato direto na conta (Inter) da empresa; devolve o id."""
    cur = con.execute("INSERT INTO extrato_mov (conta_id, data, descricao, valor, arquivado, manual) VALUES (?,?,?,?,0,0)",
                      (conta_id(con, CONTA_EMP.get(emp, emp)), data, desc, valor))
    con.commit()
    return cur.lastrowid


def novo_banco():
    con = db.connect()
    db.init_db(con)
    for t in ("instalacao", "manutencao", "continua", "seguros", "custos", "lancamentos", "extrato_bruto", "extrato_mov", "extrato_import", "conc_link", "centros_custo", "operacional", "dados_mensais", "relatorio_manual", "contratos_visto", "contas_plano", "contas_parcelas", "funcionarios", "presenca", "presenca_locais", "folha_ajustes", "estoque_saidas", "estoque_entradas", "estoque_itens", "estoque_destinos", "estoque_devolucoes", "estoque_nf", "estoque_nf_mapa", "estoque_liberacoes", "estoque_dispensas", "estoque_fornecedores", "estoque_forn_nomes", "estoque_pedidos", "estoque_pedido_itens", "bonus_participantes", "bonus_valores", "bonus_obra", "bonus_descontos", "rh_ferias"):
        con.execute(f"DELETE FROM {t}")
    con.execute("DELETE FROM params")
    con.execute("DELETE FROM contas_fin")
    db.init_db(con)
    con.execute("DELETE FROM sqlite_sequence")
    con.commit()
    return con


class Util(unittest.TestCase):
    def test_formulas_simples(self):
        self.assertAlmostEqual(util.eval_simple_formula("=167.71+167.71+167.7"), 503.12)
        self.assertEqual(util.eval_simple_formula("=4277*6"), 25662)
        self.assertIsNone(util.eval_simple_formula("=E5-J5"))
        self.assertIsNone(util.eval_simple_formula("=__import__('os')"))

    def test_datas(self):
        self.assertEqual(util.iso("05/11/2026"), "2026-11-05")
        self.assertEqual(util.iso("2026-11-05T00:00:00"), "2026-11-05")
        self.assertIsNone(util.iso("30/06/2026 E 28/07/26"))

    def test_valor_extrato(self):
        self.assertEqual(conciliacao.parse_valor("R$ 1.234,56"), 1234.56)
        self.assertEqual(conciliacao.parse_valor("-1.234,56"), -1234.56)
        self.assertEqual(conciliacao.parse_valor("(10,00)"), -10.0)
        self.assertIsNone(conciliacao.parse_valor("abc"))


class Dre(unittest.TestCase):
    def test_projeto_e_custos(self):
        con = novo_banco()
        tables.insert(con, "instalacao", {
            "id_projeto": "P1", "cliente": "A", "inicio": "2026-08-01", "venda_valor": 100000, "status_nf": "EMITIDA",
            "valor_nf": 40000, "data_conclusao": "2026-09-10", "entrada": 100000, "compra_kit": 50000, "repasse_valor": 5000,
            "instalacao": 4000, "material": 1000, "art": 100, "comissao": 2000, "equipe": "Terceirizada", "empresa": "ILUMINAR"})
        tables.insert(con, "instalacao", {   # equipe própria: instalação não entra na DRE
            "id_projeto": "P2", "cliente": "B", "venda_valor": 10000, "data_conclusao": "2026-09-12",
            "instalacao": 900, "equipe": "Própria", "empresa": "ILUMINAR"})
        tables.insert(con, "custos", {"ano": 2026, "mes": 9, "codigo": 36, "descricao": "Aluguel", "empresa": "ILUMINAR", "valor": 1000, "status": "OK"})
        tables.insert(con, "custos", {"ano": 2026, "mes": 9, "codigo": 36, "descricao": "Pausado", "empresa": "ILUMINAR", "valor": 777, "status": "PAUSADO"})
        tables.insert(con, "custos", {"ano": 2026, "mes": 9, "codigo": None, "descricao": "Cartão", "empresa": "ILUMINAR", "valor": 500, "status": "OK"})
        tables.insert(con, "custos", {"ano": 2026, "mes": 9, "codigo": 52, "descricao": "intragrupo", "empresa": "ILUMINAR", "valor": 300, "status": "OK"})
        D = dre.compute(con, "ILUMINAR", 2026)
        S = D["series"]
        m = 8
        self.assertEqual(S["rb"][m], 110000)
        # kit cheio + material (automático dos projetos) − repasse do kit (linha 68 abate o CMV desde 3/12/2026)
        self.assertEqual(S["cmv"][m], 50000 + 1000 - 5000)
        self.assertEqual(S["inst"][m], 4000 + 100)                   # só a equipe terceirizada + ART
        self.assertEqual(S["com"][m], 2000 + 500)                    # comissão informada + 5% do projeto sem comissão
        self.assertEqual(S["adm"][m], 1000)                          # pausado fora
        self.assertEqual(len(D["avisos"]["sem_codigo"]), 1)          # cartão sem código fica fora
        self.assertEqual(S["outras"][m], 300)                        # só a receita intragrupo (o repasse foi para o CMV)
        self.assertAlmostEqual(S["ded"][m], 40000 * 0.0925 + 40000 * 0.05)    # PIS/COFINS 9,25% + ISS 5%, só sobre a NF emitida (P2 não tem NF)
        self.assertAlmostEqual(S["lb"][m], 110000 - S["ded"][m] - 46000 - 4100)
        T = dre.compute(con, "TOTAL", 2026)["series"]
        self.assertEqual(T["outras"][m], 0)                          # intragrupo eliminado no Total
        # regra antiga (automáticos desligados): kit, comissão e ISS voltam a depender de Custos
        db.set_params(con, {"auto_kit": "0", "auto_comissao": "0", "auto_iss": "0"})
        S2 = dre.compute(con, "ILUMINAR", 2026)["series"]
        self.assertEqual(S2["cmv"][m], 1000)
        self.assertEqual(S2["com"][m], 0)
        self.assertAlmostEqual(S2["ded"][m], 40000 * 0.0925)
        self.assertEqual(S2["outras"][m], 300)

    def test_simples_nacional_sem_pis_cofins_e_iss(self):
        # Lumeris (Simples): sem PIS/COFINS e sem ISS; o DAS entra na DRE geral pelo lançamento em Custos e, no projeto, por 8% da NF
        from lumeris import dre_projeto
        con = novo_banco()
        base = {"cliente": "A", "venda_valor": 10000, "compra_kit": 5000, "comissao": 0, "equipe": "Própria", "status_nf": "EMITIDA",
                "valor_nf": 5000, "data_conclusao": "2026-04-10"}
        lum = tables.insert(con, "instalacao", dict(base, id_projeto="L1", empresa="LUMERIS"))
        ilu = tables.insert(con, "instalacao", dict(base, id_projeto="I1", empresa="ILUMINAR"))
        tables.insert(con, "manutencao", {"id_projeto": "MN L", "venda_valor": 2000, "status_nf": "EMITIDA", "empresa": "LUMERIS", "data_conclusao": "2026-04-12"})
        tables.insert(con, "continua", {"id_contrato": "C L", "venda_valor": 1000, "status": "PAGO", "vencimento": "2026-04-15", "empresa": "LUMERIS"})
        # 1º/12/2026: DAS por competência — o pago em maio é o de abril
        tables.insert(con, "custos", {"ano": 2026, "mes": 5, "codigo": 10, "descricao": "DAS", "empresa": "LUMERIS", "valor": 700, "status": "OK"})
        linhas = lambda v: {r["codigo"]: r["valores"][3] for r in dre.compute(con, v, 2026)["linhas"] if r["tipo"] == "conta"}
        L, I = linhas("LUMERIS"), linhas("ILUMINAR")
        self.assertEqual((L[8], L[9], L[10]), (0, 0, 700))                      # só o DAS lançado em Custos
        self.assertAlmostEqual(I[8], 462.5); self.assertAlmostEqual(I[9], 250); self.assertEqual(I[10], 0)
        R = {r["id"]: r for r in tables.list_rows(con, "instalacao")}
        self.assertEqual((R[lum]["iss"], R[lum]["pis_cofins"], R[lum]["resultado"]), (0, 400, 4600))      # 8% do Simples sobre a NF de 5.000
        self.assertEqual((R[ilu]["iss"], R[ilu]["pis_cofins"], R[ilu]["resultado"]), (250, 462.5, 4287.5))
        self.assertEqual(tables.list_rows(con, "manutencao")[0]["imposto"], 0)
        self.assertEqual(tables.list_rows(con, "continua")[0]["imposto"], 0)
        D = dre_projeto.dre_projeto(con, "instalacao", lum)
        nomes = {l.get("codigo"): l["valor"] for l in D["linhas"] if l["tipo"] == "conta"}
        self.assertEqual((nomes.get(8), nomes.get(9), nomes.get(10)), (None, None, 400))
        self.assertEqual(D["resultado_dre"], 4600)
        self.assertAlmostEqual(D["margem"], R[lum]["margem"])
        self.assertEqual(D["imposto_venda"], {"simples": True, "aliquota": 0.08, "base": 5000, "emitida": True, "simulado": False})
        det = {l.get("codigo"): l.get("detalhe") for l in dre_projeto.dre_projeto(con, "instalacao", ilu)["linhas"]}
        self.assertEqual((det[9], det[8]), ("5% sobre a NF de R$ 5.000,00", "9,25% sobre a NF de R$ 5.000,00"))
        # trocar a empresa do projeto muda os impostos nas duas DREs e no custo do projeto
        tables.update(con, "instalacao", lum, {"empresa": "ILUMINAR"})
        self.assertAlmostEqual(linhas("ILUMINAR")[8], 925)
        self.assertAlmostEqual(linhas("ILUMINAR")[9], 500)
        self.assertEqual({r["id"]: r for r in tables.list_rows(con, "instalacao")}[lum]["resultado"], 4287.5)
        # alíquota do Simples é da empresa (Parâmetros › Empresas)
        con.execute("UPDATE empresas SET aliq_simples=0.06 WHERE nome='LUMERIS'"); con.commit()
        tables.update(con, "instalacao", lum, {"empresa": "LUMERIS"})
        self.assertEqual({r["id"]: r for r in tables.list_rows(con, "instalacao")}[lum]["pis_cofins"], 300)
        con.execute("UPDATE empresas SET aliq_simples=0.08 WHERE nome='LUMERIS'"); con.commit()

    def test_pis_cofins_estimado_lucro_real(self):
        con = novo_banco()
        db.set_params(con, {"pis_cofins_modo": "real"})
        tables.insert(con, "instalacao", {"id_projeto": "X", "venda_valor": 1000, "data_conclusao": "2026-03-05", "empresa": "ILUMINAR", "equipe": "Própria", "status_nf": "EMITIDA"})
        db.set_params(con, {"auto_iss": "0"})
        S = dre.compute(con, "ILUMINAR", 2026)["series"]
        self.assertAlmostEqual(S["ded"][2], 92.5)
        tables.insert(con, "custos", {"ano": 2026, "mes": 3, "codigo": 8, "descricao": "DARF", "empresa": "ILUMINAR", "valor": 50, "status": "OK"})
        S = dre.compute(con, "ILUMINAR", 2026)["series"]
        self.assertEqual(S["ded"][2], 50)                            # lançamento real substitui a estimativa

    def test_regras_planilha_v2(self):
        con = novo_banco()
        tables.insert(con, "continua", {"id_contrato": "C1", "vencimento": "2026-05-15", "venda_valor": 100, "status": "PAGO", "empresa": "LUMERIS"})
        tables.insert(con, "continua", {"id_contrato": "C2", "vencimento": "2026-05-20", "venda_valor": 900, "status": "", "empresa": "LUMERIS"})
        tables.insert(con, "seguros", {"data": "2026-05-02", "numero": "IMS-1", "valor": 40, "empresa": "LUMERIS", "seguradora": 10})
        tables.insert(con, "seguros", {"data": "2026-05-03", "numero": "ISS-2", "valor": 60, "empresa": "LUMERIS", "seguradora": 20})
        tables.insert(con, "custos", {"ano": 2026, "mes": 5, "codigo": 36, "descricao": "sem status", "empresa": "LUMERIS", "valor": 70, "status": ""})
        tables.insert(con, "instalacao", {"id_projeto": "A", "venda_valor": 1000, "data_conclusao": "2026-05-10", "material": 80, "empresa": "LUMERIS", "equipe": "Própria"})
        D = dre.compute(con, "LUMERIS", 2026)
        L = {r["codigo"]: r["valores"] for r in D["linhas"] if r["tipo"] == "conta"}
        self.assertEqual(L[3][4], 100)                               # só PAGO
        self.assertEqual(L[5][4], 40)                                # IMS = monitoramento
        self.assertEqual(L[6][4], 60)                                # ISS = seguros
        self.assertEqual(L[27][4], 0)                                # custo da seguradora vem de Custos
        self.assertEqual(L[36][4], 0)                                # status vazio fica fora
        self.assertEqual(L[15][4], 80)
        tables.insert(con, "custos", {"ano": 2026, "mes": 5, "codigo": 15, "descricao": "Materiais", "empresa": "LUMERIS", "valor": 95, "status": "OK"})
        L = {r["codigo"]: r["valores"] for r in dre.compute(con, "LUMERIS", 2026)["linhas"] if r["tipo"] == "conta"}
        self.assertEqual(L[15][4], 95)                               # lançamento manual substitui o automático

    def test_estoque_caixa_headcount_mensais(self):
        con = novo_banco()
        tables.insert(con, "instalacao", {"id_projeto": "E", "venda_valor": 3000, "data_conclusao": "2026-09-05", "empresa": "ILUMINAR", "equipe": "Própria"})
        db.set_dados_mensais(con, 2026, {"estoque_saldo": {"GERAL": [None] * 8 + [1500.0, None, None, None]},
                                         "estoque_saidas": {"GERAL": [None] * 8 + [300.0, None, None, None]},
                                         "estoque_entradas": {"GERAL": [None] * 8 + [800.0, None, None, None]},
                                         "caixa_saldo": {"LUMERIS": [None] * 8 + [777.0, None, None, None]},
                                         "headcount": {"ILUMINAR": [None] * 8 + [2.0, None, None, None], "LUMERIS": [None] * 8 + [1.0, None, None, None]}})
        K = {i["chave"]: i for i in kpis.compute_kpis(con, "TOTAL", 2026)["itens"]}
        self.assertEqual(K["saldo_estoque"]["valores"][8], 1500)     # estoque é do grupo, não separa por empresa
        self.assertEqual(K["compras_estoque"]["valores"][8], 800)
        self.assertAlmostEqual(K["giro_estoque"]["valores"][8], 300 / 1500)
        self.assertAlmostEqual(K["cobertura_estoque"]["valores"][8], 1500 * 30 / 300)
        self.assertEqual(K["receita_colaborador"]["valores"][8], 3000 * (1 - 0.0925) / 3 if False else 3000 / 3)
        self.assertIsNone(K["saldo_estoque"]["valores"][0])
        K2 = {i["chave"]: i for i in kpis.compute_kpis(con, "LUMERIS", 2026)["itens"]}
        self.assertEqual(K2["saldo_estoque"]["valores"][8], 1500)    # mesmo valor em qualquer visão
        R = kpis.resumo(con, "LUMERIS", 2026)
        self.assertEqual(R["cards"]["saldo_caixa"], 777)
        self.assertEqual(R["caixa_origem"], "informado")

    def test_contas_receber_e_sem_nf(self):
        con = novo_banco()
        tables.insert(con, "instalacao", {"id_projeto": "R", "venda_valor": 1000, "entrada": 400, "final": 100, "data_conclusao": "2026-08-01", "status_nf": "NÃO EMITIDA", "empresa": "ILUMINAR", "equipe": "Própria"})
        tables.insert(con, "continua", {"id_contrato": "Z", "vencimento": "2026-09-10", "venda_valor": 50, "status": "", "empresa": "ILUMINAR"})
        tables.insert(con, "continua", {"id_contrato": "Y", "vencimento": "2026-12-10", "venda_valor": 70, "status": "", "empresa": "ILUMINAR"})
        K = {i["chave"]: i for i in kpis.compute_kpis(con, "TOTAL", 2026)["itens"]}
        self.assertEqual(K["contas_receber"]["valores"][8], 500 + 50 + 70)   # total em aberto (igual à tela Contas a receber)
        self.assertIsNone(K["contas_receber"]["valores"][7])
        R = kpis.resumo(con, "TOTAL", 2026)
        self.assertEqual((R["sem_nf_qtd"], R["sem_nf_valor"]), (1, 1000))

    def test_ponto_equilibrio_margem_minima(self):
        con = novo_banco()
        tables.insert(con, "instalacao", {"id_projeto": "P", "venda_valor": 5000, "data_conclusao": "2026-09-05", "empresa": "LUMERIS", "equipe": "Própria"})
        tables.insert(con, "custos", {"ano": 2026, "mes": 9, "codigo": 36, "descricao": "Aluguel", "empresa": "LUMERIS", "valor": 3000, "status": "OK"})
        K = {i["chave"]: i for i in kpis.compute_kpis(con, "LUMERIS", 2026)["itens"]}
        self.assertAlmostEqual(K["ponto_equilibrio"]["valores"][8], 3000 / 0.2)   # custos fixos ÷ margem mínima (20%)
        self.assertAlmostEqual(K["margem_contribuicao"]["valores"][8], 0.2)
        self.assertEqual(kpis.resumo(con, "LUMERIS", 2026)["cards"]["ponto_equilibrio"], 15000)

    def test_relatorio_semanal(self):
        con = novo_banco()
        tables.insert(con, "manutencao", {"id_projeto": "MN 1", "cliente": "A", "data": "2026-10-01", "venda_valor": 1000,
                                          "entrada": 500, "data_entrada": "2026-10-02", "final": 500, "data_final": "2026-10-21", "empresa": "LUMERIS"})
        tables.insert(con, "manutencao", {"id_projeto": "MN 2", "cliente": "B", "data": "2026-10-20", "venda_valor": 800, "empresa": "LUMERIS"})
        tables.insert(con, "instalacao", {"id_projeto": "IE 1", "cliente": "C", "inicio": "2026-09-01", "venda_valor": 9000, "entrada": 1000, "empresa": "ILUMINAR"})
        R = relatorio.relatorio(con, "2026-10-19", "2026-10-25")
        P = R["projetos"]
        self.assertEqual((P["total_anterior"], P["encerrados"], P["novos"], P["total_atualizado"]), (2, 1, 1, 2))
        self.assertEqual(P["encerrados_lista"]["MN"], ["MN 1 A"])
        self.assertEqual(P["atualizado_por_tipo"], {"MN": 1, "IE/LE": 1, "IMS/ISS": 0})
        self.assertEqual(relatorio.grupo_padrao("Salários - CLT"), "Folha")
        self.assertEqual(relatorio.grupo_padrao("DAS Simples"), "Impostos")
        self.assertEqual(relatorio.grupo_padrao("Aluguel Escritório"), "Despesas Fixas")
        relatorio.salvar_manual(con, "2026-10-19", "2026-10-25", {"saldo_inter_iluminar": 100, "saldo_santander_lumeris": 50.5}, None)
        self.assertEqual(relatorio.relatorio(con, "2026-10-19", "2026-10-25")["saldo_atual"], 150.5)
        self.assertEqual(relatorio.relatorio(con, "2026-10-26", "2026-11-01")["saldo_anterior"], 150.5)

    def test_projetos_continua_e_saldo_aberto(self):
        con = novo_banco()
        tables.insert(con, "manutencao", {"id_projeto": "MN 1", "cliente": "A", "data": "2026-09-01", "venda_valor": 1000, "entrada": 1000, "data_entrada": "2026-09-02", "empresa": "LUMERIS"})
        for idc, cli in [("MN 10-01-26", "X"), ("MN 10-02-27", "X"), ("MN 11-01-26", "Y")]:  # 2 contratos; o sufixo pode variar
            tables.insert(con, "continua", {"id_contrato": idc, "cliente": cli, "venda_valor": 100, "vencimento": "2026-10-15", "status": "", "empresa": "ILUMINAR"})
        tables.insert(con, "instalacao", {"id_projeto": "IE 9", "cliente": "Z", "inicio": "2026-09-01", "venda_valor": 5000, "entrada": 2000, "data_entrada": "2026-09-05", "empresa": "ILUMINAR"})
        P = relatorio.relatorio(con, "2026-10-19", "2026-10-25")["projetos"]
        self.assertEqual(P["mn_detalhe"], {"manutencao": 0, "continua": 2})
        self.assertEqual(P["atualizado_por_tipo"]["IE/LE"], 1)  # saldo a receber mantém aberto
        tables.update(con, "instalacao", tables.list_rows(con, "instalacao")[0]["id"], {"final": 3000, "data_final": "2026-10-20"})
        P = relatorio.relatorio(con, "2026-10-19", "2026-10-25")["projetos"]
        self.assertEqual(P["atualizado_por_tipo"]["IE/LE"], 0)
        self.assertEqual(P["encerrados_lista"]["IE/LE"], ["IE 9 Z"])

    def test_contas_receber_pagar(self):
        con = novo_banco()
        tables.insert(con, "instalacao", {"id_projeto": "IE 1", "cliente": "C", "inicio": "2026-09-01", "venda_valor": 9000, "entrada": 1000, "empresa": "ILUMINAR"})
        conciliacao.cadastrar_lancamento(con, {"tipo": "Pagar", "vencimento": "2026-10-30", "valor": 300, "fornecedor_cliente": "F"})
        R = contas.itens(con, hoje=__import__("datetime").date(2026, 10, 24))
        rec = [i for i in R["itens"] if i["tipo"] == "receber"]
        self.assertEqual((len(rec), rec[0]["valor"], rec[0]["status"]), (1, 8000.0, "Sem previsão"))
        self.assertEqual([i["valor"] for i in R["itens"] if i["tipo"] == "pagar"], [300.0])
        contas.salvar_plano(con, "instalacao", rec[0]["ref"], {"data_prevista": "2026-10-10", "forma": "PIX", "parcelas": 4, "banco": "Inter Iluminar"})
        r = [i for i in contas.itens(con, hoje=__import__("datetime").date(2026, 10, 24))["itens"] if i["tipo"] == "receber"][0]
        self.assertEqual((r["status"], r["banco"]), ("Vencido", "Inter Iluminar"))
        with self.assertRaises(ValueError):
            contas.salvar_plano(con, "instalacao", rec[0]["ref"], {"parcelas": 0})

    def test_importar_custos(self):
        import openpyxl
        con = novo_banco()
        wb = openpyxl.Workbook(); ws = wb.active
        ws.append(["MÊS", "DRE", "Custos Fixos", "Iluminar", "Lumeris", "Data:", "Status:"])
        ws.append([10, 34, "Salários", None, 1500, "05", "OK"])
        ws.append([10, None, "Cartão", 900, None, "10", "OK"])
        f = os.path.join(tempfile.mkdtemp(), "c.xlsx"); wb.save(f)
        r = importers.import_custos(con, f, "substituir", 2026)
        self.assertEqual(r["custos"], 2)
        rows = tables.list_rows(con, "custos")
        self.assertEqual(sorted((x["empresa"], x["valor"], x["codigo"]) for x in rows), [("ILUMINAR", 900.0, None), ("LUMERIS", 1500.0, 34)])
        importers.import_custos(con, f, "acrescentar", 2026)           # acrescentar não duplica o que já existe
        self.assertEqual(len(tables.list_rows(con, "custos")), 2)
        importers.import_custos(con, f, "meses", 2026)
        self.assertEqual(len(tables.list_rows(con, "custos")), 2)
        importers.import_custos(con, f, "substituir", 2026)
        self.assertEqual(len(tables.list_rows(con, "custos")), 2)

    def test_parcelas_baixa_contrato_e_fluxo(self):
        import datetime as _dt
        con = novo_banco()
        iid = tables.insert(con, "instalacao", {"id_projeto": "IE 5", "cliente": "Laercio", "inicio": "2026-09-01", "venda_valor": 20000, "empresa": "ILUMINAR"})
        hoje = _dt.date(2026, 10, 28)
        contas.salvar_plano(con, "instalacao", iid, {"forma": "Boleto", "parcelas": 2, "parcelas_lista": [
            {"data_prevista": "2026-11-05", "valor": 10000}, {"data_prevista": "2026-12-05", "valor": 10000}]})
        it = [i for i in contas.itens(con, hoje)["itens"] if i["origem"] == "instalacao"]
        self.assertEqual([(i["n"], i["valor"], i["status"]) for i in it], [(1, 10000.0, "Em aberto"), (2, 10000.0, "Em aberto")])
        contas.baixar(con, "instalacao", iid, 1, "2026-11-05")
        it = [i for i in contas.itens(con, hoje)["itens"] if i["origem"] == "instalacao"]
        self.assertEqual(sorted(i["status"] for i in it), ["Baixado", "Em aberto"])
        P = relatorio.relatorio(con, "2026-10-19", "2026-10-25")["projetos"]
        self.assertEqual(P["atualizado_por_tipo"]["IE/LE"], 1)
        contas.baixar(con, "instalacao", iid, 2, "2026-12-05")  # recebeu tudo: projeto encerra
        P = relatorio.relatorio(con, "2026-12-01", "2026-12-07")["projetos"]
        self.assertEqual((P["atualizado_por_tipo"]["IE/LE"], P["encerrados_lista"]["IE/LE"]), (0, ["IE 5 Laercio"]))
        contas.baixar(con, "instalacao", iid, 2, "")  # desfazer baixa
        self.assertEqual(sum(1 for i in contas.itens(con, hoje)["itens"] if i["origem"] == "instalacao" and i["status"] == "Baixado"), 1)
        # contrato contínuo: 1 cadastro -> 12 parcelas; baixa muda status para PAGO
        ids = contas.gerar_contrato_continuo(con, {"cliente": "Cli", "id_contrato": "MN 9", "valor": 500, "parcelas": 12, "primeiro_vencimento": "2026-11-30"})
        rows = tables.list_rows(con, "continua")
        self.assertEqual((len(ids), rows[1]["vencimento"]), (12, "2026-12-30"))
        self.assertEqual(rows[3]["vencimento"], "2027-02-28")
        contas.baixar(con, "continua", ids[0], 0, "2026-11-30")
        self.assertEqual(tables.list_rows(con, "continua")[0]["status"], "PAGO")
        # conta a pagar parcelada nasce do bloco Custos (mesmo cadastro da DRE e da conciliação)
        contas.criar_conta(con, {"tipo": "Pagar", "fornecedor_cliente": "Forn", "valor": 300, "vencimento": "2026-11-10", "parcelas": 3, "empresa": "ILUMINAR"})
        pag = [i for i in contas.itens(con, hoje)["itens"] if i["tipo"] == "pagar"]
        self.assertEqual(len(pag), 3)
        self.assertEqual(len(tables.list_rows(con, "custos")), 3)
        self.assertEqual({i["empresa"] for i in pag}, {"ILUMINAR"})
        # relatório semanal lê saldos de clientes e baixas
        R = relatorio.relatorio(con, "2026-11-30", "2026-12-06")["entradas"]
        self.assertEqual(R["realizados"], 500.0)
        self.assertEqual(R["realizados_lista"][0]["cliente"], "Cli")
        # fluxo inclui saldos de clientes com data
        con.execute("INSERT INTO extrato_bruto (banco, linha, dados) VALUES ('Inter', 1, '[]')"); con.commit()
        F = kpis.fluxo_caixa(con, 90)
        self.assertGreater(F["clientes_incluidos"], 0)

    def test_encerramento_total_recebido_e_data_m(self):
        con = novo_banco()
        tables.insert(con, "instalacao", {"id_projeto": "IE 7", "cliente": "W", "inicio": "2026-08-01", "venda_valor": 10000, "entrada": 4000,
                                          "data_entrada": "2026-08-05", "total_recebido_planilha": 10000, "data_final": "2026-10-21", "empresa": "ILUMINAR"})
        tables.insert(con, "instalacao", {"id_projeto": "IE 8", "cliente": "V", "inicio": "2026-08-01", "venda_valor": 10000, "entrada": 4000,
                                          "total_recebido_planilha": 4000, "empresa": "ILUMINAR"})
        for sufixo in ("26", "27", "28"):  # mesmo contrato, só o sufixo do ID varia
            tables.insert(con, "continua", {"id_contrato": f"MN 316-08-{sufixo}", "cliente": "UPH", "venda_valor": 100, "vencimento": "2026-10-01", "empresa": "ILUMINAR"})
        P = relatorio.relatorio(con, "2026-10-19", "2026-10-25")["projetos"]
        self.assertEqual(P["encerrados_lista"]["IE/LE"], ["IE 7 W"])
        self.assertEqual(P["atualizado_por_tipo"], {"MN": 1, "IE/LE": 1, "IMS/ISS": 0})

    def test_sem_valor_e_contrato_futuro(self):
        import datetime as _dt
        con = novo_banco()
        tables.insert(con, "manutencao", {"id_projeto": "MN 1", "cliente": "SemPreco", "data": "2026-09-10", "status_fin": "EM ANDAMENTO", "empresa": "LUMERIS"})
        tables.insert(con, "manutencao", {"id_projeto": "MN 2", "cliente": "Fin", "data": "2026-09-10", "status_fin": "FINALIZADO", "data_final": "2026-10-21", "empresa": "LUMERIS"})
        amanha = (_dt.date.today() + _dt.timedelta(days=20)).isoformat()
        tables.insert(con, "continua", {"id_contrato": "MN 9-08-26", "cliente": "Futuro", "venda_valor": 100, "vencimento": amanha, "empresa": "ILUMINAR"})
        hoje = _dt.date.today()
        P = relatorio.relatorio(con, hoje.isoformat(), (hoje + _dt.timedelta(days=6)).isoformat())["projetos"]
        self.assertEqual(P["mn_detalhe"], {"manutencao": 1, "continua": 1})
        P = relatorio.relatorio(con, "2026-10-19", "2026-10-25")["projetos"]
        self.assertEqual(P["encerrados_lista"]["MN"], ["MN 2 Fin"])

    def test_margem_projeto(self):
        # impostos só com NF emitida, sobre o valor da nota (venda − kit); margem oficial = resultado com impostos ÷ venda
        con = novo_banco()
        rid = tables.insert(con, "instalacao", {"id_projeto": "M", "venda_valor": 1000, "compra_kit": 600, "material": 100, "comissao": 0, "equipe": "Própria",
                                                "empresa": "ILUMINAR", "data_conclusao": "2026-02-10"})
        linha = lambda: tables.list_rows(con, "instalacao")[0]
        ded = lambda: dre.compute(con, "ILUMINAR", 2026)["series"]["ded"][1]
        r = linha()                                                  # sem NF: nenhum imposto
        self.assertEqual((r["iss"], r["pis_cofins"], r["resultado"], r["impostos_simulados"]), (0, 0, 300, False))
        self.assertAlmostEqual(r["margem"], 0.3)
        self.assertEqual(ded(), 0)
        tables.update(con, "instalacao", rid, {"simular_impostos": 1})       # botão "Calcular impostos": só no projeto
        r = linha()
        self.assertEqual((r["iss"], r["pis_cofins"], r["resultado"], r["impostos_simulados"], r["base_impostos"]), (20, 37, 243, True, 400))
        self.assertEqual(ded(), 0)                                   # a DRE mensal não leva imposto simulado
        tables.update(con, "instalacao", rid, {"status_nf": "EMITIDA"})      # emitiu: automático, sem duplicar a simulação
        r = linha()
        self.assertEqual((r["iss"], r["pis_cofins"], r["resultado"], r["lucro"], r["impostos_simulados"]), (20, 37, 243, 280, False))
        self.assertAlmostEqual(r["margem_planilha"], 0.28)
        self.assertAlmostEqual(r["margem"], 0.243)
        self.assertEqual(r["alerta"], "")
        self.assertAlmostEqual(ded(), 57)
        tables.update(con, "instalacao", rid, {"valor_nf": 1000})            # nota saiu com outro valor: a base acompanha
        self.assertEqual((linha()["iss"], linha()["pis_cofins"]), (50, 92.5))
        tables.update(con, "instalacao", rid, {"valor_nf": None, "compra_kit": 700})
        self.assertEqual(linha()["alerta"], "NEGATIVO")
        tables.update(con, "instalacao", rid, {"compra_kit": 600, "comissao": None})      # vazio = 5% da venda
        r = linha()
        self.assertEqual(r["comissao_calc"], 50)
        self.assertAlmostEqual(r["margem"], 0.193)

    def test_status_nf_em_continua_e_seguros(self):
        con = novo_banco()
        c1 = tables.insert(con, "continua", {"id_contrato": "C1", "venda_valor": 1000, "status": "PAGO", "vencimento": "2026-06-10", "empresa": "ILUMINAR"})
        s1 = tables.insert(con, "seguros", {"data": "2026-06-05", "numero": "IMS-1", "cliente": "S", "valor": 2000, "empresa": "ILUMINAR"})
        tables.insert(con, "custos", {"ano": 2026, "mes": 6, "codigo": 4, "descricao": "Energia", "empresa": "ILUMINAR", "valor": 9000, "status": "OK"})
        L = lambda: {r["codigo"]: r["valores"][5] for r in dre.compute(con, "ILUMINAR", 2026)["linhas"] if r["tipo"] == "conta"}
        self.assertEqual((L()[4], L()[9]), (9000, 50))
        self.assertAlmostEqual(L()[8], 92.5)                         # contínua sai sempre com NF; ISS/IMS sem status e energia: sem imposto
        tables.update(con, "seguros", s1, {"status_nf": "EMITIDA"})
        self.assertAlmostEqual(L()[8], 92.5 + 185)
        self.assertEqual(L()[9], 50)                                 # ISS/IMS não leva ISS automático
        tables.update(con, "continua", c1, {"status_nf": "NÃO EMITIDA"})
        self.assertAlmostEqual(L()[8], 185)
        self.assertEqual(L()[9], 0)
        self.assertEqual(tables.list_rows(con, "continua")[0]["pis_cofins"], 0)

    def test_margem_do_cadastro_igual_a_dre_do_projeto(self):
        from lumeris import dre_projeto
        con = novo_banco()
        casos = [("instalacao", {"id_projeto": "IE 1", "cliente": "A", "venda_valor": 244996.30, "compra_kit": 147880.55, "material": 8334.49, "material_externo": 36915.14,
                                 "instalacao": 21620, "art": 108.39, "repasse_valor": 71000, "status_nf": "EMITIDA", "valor_nf": 58619.40, "equipe": "Própria",
                                 "empresa": "ILUMINAR", "data_conclusao": "2026-11-05"}),
                 ("instalacao", {"id_projeto": "IE 2", "cliente": "B", "venda_valor": 20000, "compra_kit": 9000, "modulos": 10, "equipe": "Terceirizada", "empresa": "LUMERIS"}),
                 ("manutencao", {"id_projeto": "MN 1", "cliente": "C", "venda_valor": 3000, "instalacao": 500, "material": 200, "art": 50, "status_nf": "EMITIDA",
                                 "equipe": "Própria", "empresa": "LUMERIS", "data_conclusao": "2026-10-03"}),
                 ("continua", {"id_contrato": "MN 9", "cliente": "D", "venda_valor": 800, "instalacao": 100, "status": "PAGO", "vencimento": "2026-10-10", "empresa": "ILUMINAR"})]
        for tab, d in casos:
            rid = tables.insert(con, tab, d)
            linha = next(x for x in tables.list_rows(con, tab) if x["id"] == rid)
            D = dre_projeto.dre_projeto(con, tab, rid)
            self.assertAlmostEqual(linha["margem"], D["margem"], 6, d.get("id_projeto"))
            self.assertAlmostEqual(linha["resultado"], D["resultado_dre"], 2)
        ie1 = tables.list_rows(con, "instalacao")[0]
        self.assertEqual((round(ie1["margem"], 3), round(ie1["margem_planilha"], 3)), (0.329, 0.351))      # caso real: PIS/COFINS sobre a NF de 58.619,40, não sobre a venda
        # empresa que lança o PIS/COFINS real e não estima: o projeto não leva o imposto
        db.set_params(con, {"pis_cofins_modo": "real"})
        con.execute("UPDATE empresas SET estimar_pis_cofins=0 WHERE nome='ILUMINAR'"); con.commit()
        self.assertEqual(tables.list_rows(con, "instalacao")[0]["pis_cofins"], 0)
        con.execute("UPDATE empresas SET estimar_pis_cofins=1 WHERE nome='ILUMINAR'"); con.commit()

    def test_composicao_do_mes_fecha_com_a_dre(self):
        from lumeris import composicao
        con = novo_banco()
        tables.insert(con, "instalacao", {"id_projeto": "IE 1", "cliente": "A", "venda_valor": 50000, "compra_kit": 30000, "material": 2000, "instalacao": 4000,
                                          "equipe": "Terceirizada", "empresa": "ILUMINAR", "data_conclusao": "2026-10-05", "status_nf": "EMITIDA"})
        tables.insert(con, "instalacao", {"id_projeto": "IE 2", "cliente": "B", "venda_valor": 20000, "compra_kit": 9000, "instalacao": 1500,
                                          "equipe": "Própria", "empresa": "LUMERIS", "data_conclusao": "2026-10-20"})
        tables.insert(con, "instalacao", {"id_projeto": "IE 3", "cliente": "Outro mês", "venda_valor": 9000, "empresa": "ILUMINAR", "data_conclusao": "2026-09-20"})
        tables.insert(con, "manutencao", {"id_projeto": "MN 1", "cliente": "C", "venda_valor": 3000, "material": 200, "empresa": "LUMERIS", "data_conclusao": "2026-10-03"})
        tables.insert(con, "continua", {"id_contrato": "MN 9", "cliente": "D", "venda_valor": 800, "status": "PAGO", "vencimento": "2026-10-10", "empresa": "ILUMINAR"})
        tables.insert(con, "continua", {"id_contrato": "MN 8", "cliente": "Não pago", "venda_valor": 800, "vencimento": "2026-10-10", "empresa": "ILUMINAR"})
        tables.insert(con, "custos", {"ano": 2026, "mes": 10, "codigo": 34, "descricao": "Aluguel", "empresa": "ILUMINAR", "valor": 5000, "status": "OK"})
        tables.insert(con, "custos", {"ano": 2026, "mes": 10, "codigo": 56, "descricao": "Juros", "empresa": "LUMERIS", "valor": 300, "status": "OK"})
        tables.insert(con, "custos", {"ano": 2026, "mes": 10, "codigo": 15, "descricao": "Compra p/ estoque", "empresa": "ILUMINAR", "valor": 900, "status": "OK", "so_pagamento": 1})
        for visao in ("TOTAL", "ILUMINAR", "LUMERIS"):
            C = composicao.composicao(con, visao, 2026, 10)
            S = dre.compute(con, visao, 2026)["series"]
            self.assertAlmostEqual(C["totais"]["ll"], S["ll"][9], 2)
            ger = lambda g: sum(x["valor"] * x["sinal"] for x in C["gerais"] if x["grupo"] in g)
            self.assertAlmostEqual(sum(x["rb"] for x in C["projetos"]) + ger(("rb",)), S["rb"][9], 2, visao)
            self.assertAlmostEqual(sum(x["lb"] for x in C["projetos"]) + ger(("rb", "ded", "cmv", "inst")), S["lb"][9], 2, visao)
            self.assertAlmostEqual(sum(x["resultado"] for x in C["projetos"]) + ger(("rb", "ded", "cmv", "inst", "com", "adm", "outras")), S["ebitda"][9], 2, visao)
            self.assertAlmostEqual(sum(x["resultado"] for x in C["projetos"]) + ger(("rb", "ded", "cmv", "inst", "com", "adm", "outras", "fin", "ir")), S["ll"][9], 2, visao)
        C = composicao.composicao(con, "TOTAL", 2026, 10)
        self.assertEqual([x["id_projeto"] for x in C["projetos"]], ["IE 1", "IE 2", "MN 1", "MN 9"])
        self.assertEqual([(x["codigo"], x["valor"]) for x in C["gerais"]], [(34, 5000), (56, 300)])        # "só pagamento" fica fora
        ie2 = C["projetos"][1]
        self.assertTrue(ie2["equipe_propria"])
        self.assertEqual(ie2["inst"], 0)             # equipe própria: a folha está nos custos fixos, não no projeto
        self.assertRaises(ValueError, composicao.composicao, con, "TOTAL", 2026, 13)

    def test_kpis_basicos(self):
        con = novo_banco()
        tables.insert(con, "instalacao", {"id_projeto": "K", "venda_valor": 1000, "inicio": "2026-01-10", "mod_pagto": "FIN-PROPRIO",
                                          "data_conclusao": "2026-02-10", "empresa": "ILUMINAR", "equipe": "Própria"})
        K = {i["chave"]: i for i in kpis.compute_kpis(con, "TOTAL", 2026)["itens"]}
        self.assertEqual(K["bookings"]["valores"][0], 1000)
        self.assertEqual(K["financiadas_pct"]["valores"][0], 1.0)
        self.assertEqual(K["backlog"]["valores"][0], 1000)
        self.assertEqual(K["backlog"]["valores"][2], 0)
        self.assertEqual(K["ticket_medio"]["valores"][1], 1000)


class Conciliacao(unittest.TestCase):
    def setUp(self):
        self.con = novo_banco()

    def lan(self, tipo, venc, valor, **kw):
        return conciliacao.cadastrar_lancamento(self.con, {"tipo": tipo, "vencimento": venc, "valor": valor, "fornecedor_cliente": "X", **kw})

    def extrato(self, banco, csv):
        grid, _ = conciliacao.parse_extrato_arquivo("x.csv", csv.encode("utf-8"))
        conciliacao.save_extrato_raw(self.con, banco, grid)

    def test_ofx(self):
        ofx = "<OFX><STMTTRN><DTPOSTED>20261005120000<TRNAMT>-250.00<MEMO>PIX</STMTTRN></OFX>"
        grid, cfg = conciliacao.parse_extrato_arquivo("a.ofx", ofx.encode())
        self.assertEqual(grid[0], ["2026-10-05", "PIX", -250.0])
        self.assertEqual(cfg["col_valor"], 3)

class Relacoes(unittest.TestCase):
    """Relações entre cadastros, DRE, contas a pagar/receber, conciliação, fluxo e KPIs (versão 2)."""

    def setUp(self):
        import datetime
        self.dt = datetime
        self.con = novo_banco()
        self.hoje = datetime.date.today()
        db.set_params(self.con, {"ano": str(self.hoje.year), "mes_fechamento": str(self.hoje.month)})

    def d(self, n):
        return (self.hoje + self.dt.timedelta(days=n)).isoformat()

    def linhas(self, visao, mes):
        D = dre.compute(self.con, visao, self.hoje.year)
        return {r["codigo"]: r["valores"][mes - 1] for r in D["linhas"] if r["tipo"] == "conta"}, D

    def test_custo_status_ok_e_pago_e_a_faturar(self):
        from lumeris import contas, kpis
        c = self.con
        ok = tables.insert(c, "custos", {"mes": 1, "ano": self.hoje.year, "descricao": "Aluguel", "valor": 100, "empresa": "ILUMINAR", "status": "OK", "dia": "05"})
        ag = tables.insert(c, "custos", {"mes": 1, "ano": self.hoje.year, "descricao": "Luz", "valor": 50, "empresa": "ILUMINAR", "status": "AGENDADO", "dia": "05"})
        st = {i["ref"]: i["status"] for i in contas.itens(c)["itens"] if i["origem"] == "custo"}
        self.assertEqual(st[ok], "Baixado")
        self.assertNotEqual(st[ag], "Baixado")
        contas.baixar(c, "custo", ag, None, "2026-01-06")
        self.assertEqual({i["ref"]: i["status"] for i in contas.itens(c)["itens"] if i["origem"] == "custo"}[ag], "Baixado")
        contas.baixar(c, "custo", ag, None, "")
        self.assertNotEqual({i["ref"]: i["status"] for i in contas.itens(c)["itens"] if i["origem"] == "custo"}[ag], "Baixado")
        tables.insert(c, "instalacao", {"id_projeto": "P1", "venda_valor": 1000, "empresa": "ILUMINAR"})            # não entregue
        tables.insert(c, "instalacao", {"id_projeto": "P2", "venda_valor": 500, "data_conclusao": "2026-01-10", "empresa": "ILUMINAR"})
        r = kpis.resumo(c, "TOTAL", self.hoje.year)
        self.assertEqual(r["a_faturar_valor"], 1000)

    def test_dre_automatica_manutencao_e_continua(self):
        c = self.con
        tables.insert(c, "manutencao", {"id_projeto": "MN1", "venda_valor": 2000, "data_conclusao": "2026-05-10", "status_nf": "EMITIDA",
                                        "instalacao": 300, "material": 100, "art": 50, "equipe": "Terceirizada", "empresa": "ILUMINAR"})
        tables.insert(c, "continua", {"id_contrato": "C1", "vencimento": "2026-05-15", "venda_valor": 1000, "status": "PAGO",
                                      "instalacao": 200, "material": 40, "art": 10, "equipe": "Terceirizada", "empresa": "ILUMINAR"})
        tables.insert(c, "continua", {"id_contrato": "C2", "vencimento": "2026-05-20", "venda_valor": 900, "status": "",   # não pago: nada entra
                                      "instalacao": 999, "equipe": "Terceirizada", "empresa": "ILUMINAR"})
        tables.insert(c, "continua", {"id_contrato": "C3", "vencimento": "2026-05-25", "venda_valor": 500, "status": "PAGO",
                                      "instalacao": 777, "equipe": "Própria", "empresa": "ILUMINAR"})   # equipe própria: não entra em instaladores
        L = {r["codigo"]: r["valores"] for r in dre.compute(c, "ILUMINAR", 2026)["linhas"] if r["tipo"] == "conta"}
        self.assertEqual(L[2][4], 2000)
        self.assertEqual(L[3][4], 1500)
        self.assertEqual(L[20][4], 300 + 200)                        # só terceirizada
        self.assertEqual(L[15][4], 100 + 40)
        self.assertEqual(L[21][4], 50 + 10)
        self.assertAlmostEqual(L[9][4], 2000 * 0.05 + 1500 * 0.05)   # ISS 5% (manutenção com NF emitida + contínua paga)

    def test_custos_so_pagamento_nao_duplica_dre(self):
        c = self.con
        tables.insert(c, "instalacao", {"id_projeto": "P", "venda_valor": 10000, "compra_kit": 6000, "data_conclusao": "2026-06-10",
                                        "equipe": "Própria", "empresa": "ILUMINAR", "comissao": 0})
        # pagamento do kit em 2 parcelas lançadas em Custos: é caixa, a DRE já tem o kit do projeto
        for v in (3000, 3000):
            tables.insert(c, "custos", {"ano": 2026, "mes": 6, "codigo": 14, "descricao": "Kit", "empresa": "ILUMINAR", "valor": v, "status": "OK"})
        D = dre.compute(c, "ILUMINAR", 2026)
        L = {r["codigo"]: r["valores"] for r in D["linhas"] if r["tipo"] == "conta"}
        self.assertEqual(L[14][5], 6000)
        self.assertEqual(D["avisos"]["pagamento_via_projeto"], [{"codigo": 14, "qtd": 2, "valor": 6000.0}])
        # 0 = força a entrada na DRE (ex.: compra de kit sem projeto cadastrado)
        tables.insert(c, "custos", {"ano": 2026, "mes": 6, "codigo": 14, "descricao": "Kit avulso", "empresa": "ILUMINAR", "valor": 500,
                                    "status": "OK", "so_pagamento": 0})
        L = {r["codigo"]: r["valores"] for r in dre.compute(c, "ILUMINAR", 2026)["linhas"] if r["tipo"] == "conta"}
        self.assertEqual(L[14][5], 6500)
        # despesa comum (aluguel) continua entrando; marcada "só pagamento" sai
        tables.insert(c, "custos", {"ano": 2026, "mes": 6, "codigo": 36, "descricao": "Aluguel", "empresa": "ILUMINAR", "valor": 800, "status": "OK"})
        tables.insert(c, "custos", {"ano": 2026, "mes": 6, "codigo": 36, "descricao": "Aluguel 2", "empresa": "ILUMINAR", "valor": 111, "status": "OK", "so_pagamento": 1})
        L = {r["codigo"]: r["valores"] for r in dre.compute(c, "ILUMINAR", 2026)["linhas"] if r["tipo"] == "conta"}
        self.assertEqual(L[36][5], 800)

    def test_contas_a_pagar_nasce_de_custos(self):
        c = self.con
        ids = contas.criar_conta(c, {"tipo": "Pagar", "fornecedor_cliente": "Forn Kit", "valor": 9000, "valor_e_total": True,
                                     "vencimento": "2026-10-30", "parcelas": 3, "empresa": "LUMERIS", "categoria": "KIT Fotovoltaico"})
        rows = tables.list_rows(c, "custos")
        self.assertEqual(len(ids), 3)
        self.assertEqual([(r["mes"], r["codigo"], r["empresa"], r["parcela"]) for r in rows],
                         [(10, 14, "LUMERIS", "1/3"), (11, 14, "LUMERIS", "2/3"), (12, 14, "LUMERIS", "3/3")])
        self.assertEqual(rows[1]["vencimento"], "2026-11-30")
        # vencimento a partir do "dia" do custo fixo; PAUSADO não vira conta a pagar
        tables.insert(c, "custos", {"ano": 2026, "mes": 2, "codigo": 36, "descricao": "Aluguel", "empresa": "ILUMINAR", "valor": 1000, "dia": "31", "status": "OK"})
        tables.insert(c, "custos", {"ano": 2026, "mes": 2, "codigo": 36, "descricao": "Pausado", "empresa": "ILUMINAR", "valor": 5, "status": "PAUSADO"})
        it = contas.itens(c, hoje=self.dt.date(2026, 2, 10))["itens"]
        al = [i for i in it if i["descricao"] == "Aluguel"][0]
        self.assertEqual((al["vencimento"], al["origem"], al["empresa"]), ("2026-02-28", "custo", "ILUMINAR"))
        self.assertFalse([i for i in it if i["descricao"] == "Pausado"])
        # baixa manual (empresa sem conciliação, como a Lumeris)
        contas.baixar(c, "custo", al["ref"], 0, "2026-02-27")
        al = [i for i in contas.itens(c, hoje=self.dt.date(2026, 2, 10))["itens"] if i["descricao"] == "Aluguel"][0]
        self.assertEqual((al["status"], al["baixa_data"]), ("Baixado", "2026-02-27"))
        # avulso a receber continua como lançamento, com empresa
        contas.criar_conta(c, {"tipo": "Receber", "fornecedor_cliente": "Cli", "valor": 100, "vencimento": "2026-03-01", "empresa": "LUMERIS"})
        self.assertEqual(c.execute("SELECT empresa FROM lancamentos").fetchone()[0], "LUMERIS")

    def test_dre_do_projeto_equipe_sempre_soma(self):
        from lumeris import dre_projeto, exporters
        c = self.con
        base = {"id_projeto": "IE9", "cliente": "X", "venda_valor": 30000, "compra_kit": 15000, "material": 1000, "art": 100,
                "instalacao": 2000, "empresa": "ILUMINAR", "status_nf": "EMITIDA", "valor_nf": 30000, "data_conclusao": "2026-05-10",
                "repasse_valor": 1000}
        res = []
        for eq in ("Própria", "Terceirizada", "Mista"):
            rid = tables.insert(c, "instalacao", dict(base, equipe=eq))
            res.append(dre_projeto.dre_projeto(c, "instalacao", rid))
        for D in res:                       # a instalação soma em qualquer equipe, cada uma na sua linha (27/11/2026)
            self.assertEqual(D["resultado_dre"], res[0]["resultado_dre"])
            self.assertEqual(D["planilha"]["custo_total"], 20100)
            self.assertFalse(D["info"]["simulado"])
        cods = [{l["codigo"]: l["valor"] for l in D["linhas"] if l["tipo"] == "conta"} for D in res]
        self.assertEqual((cods[0].get(26), cods[0].get(20)), (2000, None))            # própria: Mão de obra CLT – instalação
        self.assertEqual((cods[1].get(20), cods[1].get(26)), (2000, None))            # terceirizada: Instaladores terceirizados
        self.assertEqual((cods[2].get(20), cods[2].get(26)), (2000, None))            # mista sem presença: só os terceirizados
        self.assertEqual([D["info"]["equipe"] for D in res], ["Própria", "Terceirizada", "Mista"])
        rid = tables.insert(c, "instalacao", {"id_projeto": "IE10", "venda_valor": 1000, "empresa": "LUMERIS"})
        self.assertTrue(dre_projeto.dre_projeto(c, "instalacao", rid)["info"]["simulado"])
        mid = tables.insert(c, "manutencao", {"id_projeto": "MN1", "venda_valor": 2000, "instalacao": 300, "equipe": "Própria", "empresa": "LUMERIS", "data_conclusao": "2026-05-10"})
        self.assertEqual({l["codigo"]: l["valor"] for l in dre_projeto.dre_projeto(c, "manutencao", mid)["linhas"] if l["tipo"] == "conta"}[26], 300)
        # DRE geral: mista leva a parte terceirizada à 20 (instalação e manutenção); própria continua fora (está na folha)
        antes = {r["codigo"]: r["valores"] for r in dre.compute(c, "ILUMINAR", 2026)["linhas"] if r["tipo"] == "conta"}[20][4]
        self.assertEqual(antes, 2000 + 2000)                                           # IE9 terceirizada + IE9 mista; própria fora
        tables.insert(c, "instalacao", dict(base, id_projeto="A", equipe="Mista", modulos=10, instalacao=700))
        tables.insert(c, "instalacao", dict(base, id_projeto="B", equipe="Mista", modulos=10, instalacao=None))   # vazio: sem estimativa
        tables.insert(c, "instalacao", dict(base, id_projeto="C", equipe="Própria", instalacao=900))
        tables.insert(c, "manutencao", {"id_projeto": "MN2", "venda_valor": 2000, "instalacao": 300, "equipe": "Mista", "empresa": "ILUMINAR", "data_conclusao": "2026-05-10"})
        Lg = {r["codigo"]: r["valores"] for r in dre.compute(c, "ILUMINAR", 2026)["linhas"] if r["tipo"] == "conta"}
        self.assertEqual(Lg[20][4], antes + 700 + 300)
        self.assertGreater(len(exporters.projeto_dre_xlsx(c, "instalacao", rid)), 1000)
        with self.assertRaises(ValueError):
            dre_projeto.dre_projeto(c, "instalacao", 99999)

    def test_importar_custos_do_proximo_mes_sem_perder_nada(self):
        import tempfile, pathlib, openpyxl
        from lumeris import importers
        c = self.con
        tables.insert(c, "instalacao", {"id_projeto": "IE1", "venda_valor": 1000, "empresa": "ILUMINAR"})
        tables.insert(c, "custos", {"mes": 10, "ano": 2026, "codigo": 36, "descricao": "Aluguel", "valor": 1000, "empresa": "ILUMINAR", "status": "OK"})
        db.set_params(c, {"comissao_aliquota": "0.07"})
        wb = openpyxl.Workbook(); ws = wb.active; ws.title = "CUSTOS"
        ws.append(["Mês", "Código", "Descrição", "Iluminar", "Lumeris", "Dia", "Status"])
        ws.append([10, 36, "Aluguel", 1000, None, "05", "OK"])          # já existe: não duplica
        ws.append([11, 36, "Aluguel", 1000, None, "05", ""])            # mês novo
        ws.append([11, 34, "Salário", None, 2500, "05", ""])
        with tempfile.TemporaryDirectory() as t:
            f = pathlib.Path(t) / "c.xlsx"; wb.save(f)
            r = importers.import_custos(c, f, "acrescentar", 2026)
            self.assertEqual(r["custos"], 2)
            r2 = importers.import_custos(c, f, "acrescentar", 2026)      # reenviar a mesma planilha não duplica
            self.assertEqual(r2["custos"], 0)
        self.assertEqual(len(tables.list_rows(c, "custos")), 3)
        self.assertEqual(len(tables.list_rows(c, "instalacao")), 1)       # o resto fica intacto
        self.assertEqual(db.get_params(c)["comissao_aliquota"], 0.07)

    def test_fluxo_por_empresa_sem_duplicidade(self):
        c = self.con
        tables.insert(c, "instalacao", {"id_projeto": "IE1", "cliente": "A", "inicio": self.d(-30), "venda_valor": 30000, "entrada": 20000, "empresa": "ILUMINAR"})
        tables.insert(c, "instalacao", {"id_projeto": "IE2", "cliente": "B", "inicio": self.d(-30), "venda_valor": 8000, "empresa": "LUMERIS"})
        contas.salvar_plano(c, "instalacao", 1, {"parcelas_lista": [{"data_prevista": self.d(10), "valor": 10000}]})
        contas.salvar_plano(c, "instalacao", 2, {"data_prevista": self.d(20)})          # forma de pagamento ainda sem parcelas: saldo todo na data
        contas.criar_conta(c, {"tipo": "Pagar", "fornecedor_cliente": "Folha", "descricao": "Salários", "valor": 4000, "vencimento": self.d(5), "empresa": "ILUMINAR", "categoria": "Aluguel"})
        contas.criar_conta(c, {"tipo": "Pagar", "fornecedor_cliente": "Imob", "valor": 1000, "vencimento": self.d(7), "empresa": "LUMERIS"})
        mov(c, "ILUMINAR", self.d(-5), "PIX", 100.0)
        F = kpis.fluxo_caixa(c, 60, "ILUMINAR")
        self.assertEqual((F["previsto_entradas"], F["previsto_saidas"]), (10000.0, 4000.0))   # só o saldo (não 20.000: não duplica lançamento)
        FL = kpis.fluxo_caixa(c, 60, "LUMERIS")
        self.assertEqual((FL["previsto_entradas"], FL["previsto_saidas"]), (8000.0, 1000.0))
        FT = kpis.fluxo_caixa(c, 60, "TOTAL")
        self.assertEqual((FT["previsto_entradas"], FT["previsto_saidas"]), (18000.0, 5000.0))
        self.assertEqual(F["saldo_atual"], 100.0)
        # saldo de cliente sem data prevista não entra na projeção, mas é informado
        tables.insert(c, "instalacao", {"id_projeto": "IE3", "cliente": "C", "inicio": self.d(-30), "venda_valor": 5000, "empresa": "ILUMINAR"})
        self.assertEqual(kpis.fluxo_caixa(c, 60, "ILUMINAR")["clientes_sem_previsao"], 5000.0)

    def test_resumo_cards_receber_cmv_obras(self):
        c = self.con
        m = self.hoje.month
        db.set_params(c, {"mes_fechamento": str(m)})
        conc = self.d(0)
        tables.insert(c, "instalacao", {"id_projeto": "A", "venda_valor": 10000, "compra_kit": 4000, "data_conclusao": conc,
                                        "status_nf": "NÃO EMITIDA", "empresa": "ILUMINAR", "equipe": "Própria", "entrada": 3000})
        tables.insert(c, "manutencao", {"id_projeto": "M", "venda_valor": 2000, "data_conclusao": conc, "status_nf": "EMITIDA",
                                        "empresa": "ILUMINAR", "equipe": "Própria"})
        R = kpis.resumo(c, "TOTAL", self.hoje.year)
        self.assertEqual(R["obras_mes"], 2)                           # com ou sem NF, instalação + manutenção
        self.assertEqual(R["cards"]["contas_receber"], 0)             # cartão = "A vencer" da tela de contas; sem data prevista ainda
        self.assertEqual(R["receber_detalhe"]["sem_previsao"], 7000 + 2000)
        contas.salvar_plano(c, "instalacao", 1, {"data_prevista": self.d(10)})   # com data futura vira "A vencer"
        self.assertEqual(kpis.resumo(c, "TOTAL", self.hoje.year)["cards"]["contas_receber"], 7000)
        self.assertEqual(R["cards"]["cmv_medio"], 4000 / 2)           # CMV do mês ÷ obras entregues
        self.assertAlmostEqual(R["cards"]["cmv_medio_pct"], 4000 / 12000)
        a_vencer = sum(i["valor"] for i in contas.itens(c)["itens"] if i["tipo"] == "receber" and i["status"] == "Em aberto")
        self.assertEqual(kpis.resumo(c, "TOTAL", self.hoje.year)["cards"]["contas_receber"], a_vencer)

    def test_inadimplencia_e_pdd_automaticas(self):
        c = self.con
        base = [("Em dia", 1000, 10), ("Atraso 20d", 2000, -20), ("Atraso 45d", 3000, -45), ("Atraso 120d", 4000, -120)]
        for nome, v, off in base:
            tables.insert(c, "continua", {"id_contrato": nome, "cliente": nome, "venda_valor": v, "vencimento": self.d(off), "empresa": "ILUMINAR"})
        tables.insert(c, "continua", {"id_contrato": "Pago", "cliente": "Pago", "venda_valor": 9999, "vencimento": self.d(-200), "status": "PAGO",
                                      "data_recebimento": self.d(-199), "empresa": "ILUMINAR"})
        rec = contas.resumo_receber(contas.itens(c)["itens"], "TOTAL")
        self.assertEqual((rec["total"], rec["vencido"], rec["inadimplencia"], rec["pdd"]), (10000.0, 9000.0, 7000.0, 4000.0))
        K = {i["chave"]: i for i in kpis.compute_kpis(c, "TOTAL", self.hoje.year)["itens"]}
        m = self.hoje.month - 1
        self.assertEqual(K["contas_receber"]["valores"][m], 10000)
        self.assertAlmostEqual(K["inadimplencia"]["valores"][m], 0.7)
        self.assertEqual(K["contas_pagar"]["valores"][m], 0)

    def test_extrato_aceita_nome_antigo_e_migracao_banco_antigo(self):
        conciliacao.save_extrato_raw(self.con, "Inter", [["x"]])
        self.assertEqual(len(conciliacao.get_extrato_raw(self.con, "ILUMINAR")), 1)
        self.assertEqual(conciliacao.norm_banco("Santander"), "LUMERIS")
        self.assertIsNone(conciliacao.norm_banco("Bradesco"))
        # banco criado por versão antiga: sem as colunas novas, automáticos desligados e estoque por empresa
        import sqlite3
        f = os.path.join(tempfile.mkdtemp(), "velho.db")
        old = sqlite3.connect(f)
        old.executescript("""CREATE TABLE params (chave TEXT PRIMARY KEY, valor TEXT);
            INSERT INTO params VALUES ('auto_kit','0'),('auto_comissao','0');
            CREATE TABLE custos (id INTEGER PRIMARY KEY AUTOINCREMENT, ano INTEGER, mes INTEGER, codigo INTEGER, descricao TEXT,
                empresa TEXT, valor REAL, dia TEXT, status TEXT, observacao TEXT);
            INSERT INTO custos (ano, mes, codigo, descricao, empresa, valor, status) VALUES (2026, 9, 36, 'Aluguel', 'LUMERIS', 100, 'OK');
            CREATE TABLE lancamentos (id INTEGER PRIMARY KEY AUTOINCREMENT, tipo TEXT, vencimento TEXT, valor REAL, fornecedor_cliente TEXT,
                categoria TEXT, centro_custos TEXT, observacao TEXT, conciliar_manual INTEGER);
            CREATE TABLE dados_mensais (ano INTEGER, mes INTEGER, indicador TEXT, empresa TEXT, valor REAL, PRIMARY KEY (ano, mes, indicador, empresa));
            INSERT INTO dados_mensais VALUES (2026, 9, 'estoque_saldo', 'ILUMINAR', 1000), (2026, 9, 'estoque_saldo', 'LUMERIS', 500),
                                             (2026, 9, 'caixa_saldo', 'LUMERIS', 77);""")
        old.commit(); old.close()
        con = db.connect(f)
        db.init_db(con)
        cols = {r[1] for r in con.execute("PRAGMA table_info(custos)")}
        self.assertTrue({"vencimento", "fornecedor", "so_pagamento", "data_pagamento", "conciliar_manual"} <= cols)
        self.assertIn("empresa", {r[1] for r in con.execute("PRAGMA table_info(lancamentos)")})
        p = db.get_params(con)
        self.assertEqual((p["auto_kit"], p["auto_comissao"], p["auto_iss"], p["comissao_aliquota"]), ("1", "1", "1", 0.05))
        self.assertEqual(con.execute("SELECT valor FROM dados_mensais WHERE indicador='estoque_saldo' AND empresa='GERAL'").fetchone()[0], 1500)
        self.assertEqual(con.execute("SELECT COUNT(*) FROM dados_mensais WHERE indicador='estoque_saldo' AND empresa<>'GERAL'").fetchone()[0], 0)
        self.assertEqual(con.execute("SELECT valor FROM dados_mensais WHERE indicador='caixa_saldo'").fetchone()[0], 77)   # caixa continua por empresa
        self.assertEqual(con.execute("SELECT valor FROM custos").fetchone()[0], 100)                                      # dados preservados
        db.init_db(con)                                                                                                    # idempotente
        con.execute("UPDATE params SET valor='0' WHERE chave='auto_kit'"); con.commit()
        db.init_db(con)
        self.assertEqual(db.get_params(con)["auto_kit"], "0")        # escolha do usuário respeitada depois da migração

    def test_repasse_abate_custo_total_do_projeto(self):
        tables.insert(self.con, "instalacao", {"id_projeto": "R", "venda_valor": 10000, "compra_kit": 5000, "repasse_valor": 1000,
                                               "comissao": 0, "equipe": "Própria"})
        r = tables.list_rows(self.con, "instalacao")[0]
        self.assertEqual(r["custo_total"], 4000)                      # repasse abate o custo do projeto
        self.assertEqual(r["lucro"], 6000)


class BancoModelo(unittest.TestCase):
    """Bloco Banco no modelo Conta Azul: extrato permanente, conciliação gravada, extrato, fluxo e custos fixos."""

    def setUp(self):
        import datetime
        self.dt = datetime
        self.con = novo_banco()
        self.hoje = datetime.date.today()
        self.cid = conta_id(self.con, "Banco Inter Iluminar")

    def d(self, n):
        return (self.hoje + self.dt.timedelta(days=n)).isoformat()

    def csv_inter(self, linhas):
        return "Extrato\n\nData Lançamento;Histórico;Descrição;Valor;Saldo\n" + "\n".join(linhas)

    def enviar(self, cid, texto, nome="x.csv"):
        grid, sug = conciliacao.parse_extrato_arquivo(nome, texto.encode("utf-8"))
        return banco.importar(self.con, cid, nome, grid, cfg_sugerida=sug)

    def custo(self, valor, venc, desc="Fornecedor", empresa="ILUMINAR", **kw):
        return tables.insert(self.con, "custos", {"ano": self.hoje.year, "mes": self.hoje.month, "descricao": desc, "valor": valor,
                                                  "empresa": empresa, "status": "AGENDADO", "vencimento": venc, **kw})

    def br(self, iso, v):
        a, m, d = iso.split("-")
        return f"{d}/{m}/{a};PIX;X;{v:.2f}".replace(".", ",", 1) if False else f"{d}/{m}/{a};PIX;X;" + f"{v:.2f}".replace(".", ",") + ";0,00"

    def test_upload_continuo_acumula_e_nao_duplica(self):
        r1 = self.enviar(self.cid, self.csv_inter([self.br(self.d(-2), -100.0), self.br(self.d(-2), 50.0)]))
        self.assertEqual((r1["lidas"], r1["novas"], r1["repetidas"]), (2, 2, 0))
        # extrato do dia seguinte repete uma linha e traz uma nova
        r2 = self.enviar(self.cid, self.csv_inter([self.br(self.d(-2), -100.0), self.br(self.d(-1), -30.0)]))
        self.assertEqual((r2["novas"], r2["repetidas"]), (1, 1))
        # reenviar o mesmo arquivo não duplica; nada é perdido
        r3 = self.enviar(self.cid, self.csv_inter([self.br(self.d(-2), -100.0), self.br(self.d(-1), -30.0)]))
        self.assertEqual(r3["novas"], 0)
        self.assertEqual(self.con.execute("SELECT COUNT(*) FROM extrato_mov").fetchone()[0], 3)
        # duas transações iguais no mesmo dia são mantidas (contagem), não confundidas com repetição
        r4 = self.enviar(self.cid, self.csv_inter([self.br(self.d(-1), -30.0), self.br(self.d(-1), -30.0)]))
        self.assertEqual(r4["novas"], 1)

    def test_credito_debito_separados_e_cabecalho_santander(self):
        cs = conta_id(self.con, "Santander Lumeris")
        txt = "Conta;1\nData;Histórico;Docto;Situação;Crédito (R$);Débito (R$);Saldo (R$)\n01/10/2026;PIX;1;OK;;50,00;10,00\n02/10/2026;TED;2;OK;70,00;;80,00\n"
        r = self.enviar(cs, txt)
        self.assertEqual(r["novas"], 2)
        vals = [m[0] for m in self.con.execute("SELECT valor FROM extrato_mov WHERE conta_id=? ORDER BY data", (cs,))]
        self.assertEqual(vals, [-50.0, 70.0])

    def test_sem_cabecalho_reconhecido_pede_configuracao(self):
        r = banco.importar(self.con, self.cid, "x", [["abc", "def"], ["1", "2"]])
        self.assertTrue(r["precisa_config"])

    def test_conciliar_da_baixa_persiste_e_desvincula(self):
        c = self.con
        cid_c = self.custo(700, self.d(-1))
        outra = self.custo(700, self.d(-20), desc="Outro mês")
        mid = mov(c, "ILUMINAR", self.d(-1), "PIX FORN", -700.0)
        sug = banco._sugestoes(c)
        self.assertTrue(sug[mid]["auto"])                                    # só um candidato dentro da tolerância
        self.assertEqual(sug[mid]["candidatos"][0]["ref"], cid_c)
        banco.conciliar(c, mid, [{"origem": "custo", "ref": cid_c, "n": 0}])
        row = c.execute("SELECT status, data_pagamento FROM custos WHERE id=?", (cid_c,)).fetchone()
        self.assertEqual((row[0], row[1]), ("OK", self.d(-1)))
        it = {i["ref"]: i for i in contas.itens(c)["itens"] if i["origem"] == "custo"}
        self.assertEqual((it[cid_c]["status"], it[cid_c]["conciliado"]), ("Baixado", True))
        # extrato novo no dia seguinte: o vínculo de ontem continua
        mov(c, "ILUMINAR", self.d(0), "PIX", -10.0)
        it = {i["ref"]: i for i in contas.itens(c)["itens"] if i["origem"] == "custo"}
        self.assertTrue(it[cid_c]["conciliado"])
        with self.assertRaises(ValueError):
            banco.conciliar(c, mid, [{"origem": "custo", "ref": outra, "n": 0}])      # linha já conciliada
        banco.desvincular(c, mid)
        self.assertEqual(c.execute("SELECT status FROM custos WHERE id=?", (cid_c,)).fetchone()[0], "AGENDADO")
        self.assertEqual(c.execute("SELECT COUNT(*) FROM conc_link").fetchone()[0], 0)

    def test_baixa_previa_nao_e_desfeita_ao_desvincular(self):
        c = self.con
        cid_c = self.custo(300, self.d(-3), status="OK", data_pagamento=self.d(-3))
        mid = mov(c, "ILUMINAR", self.d(-3), "PIX", -300.0)
        banco.conciliar(c, mid, [{"origem": "custo", "ref": cid_c, "n": 0}])
        banco.desvincular(c, mid)
        self.assertEqual(c.execute("SELECT status FROM custos WHERE id=?", (cid_c,)).fetchone()[0], "OK")

    def test_receber_de_projeto_cria_e_remove_parcela(self):
        c = self.con
        tables.insert(c, "instalacao", {"id_projeto": "P1", "cliente": "Cli", "inicio": self.d(-60), "venda_valor": 30000, "entrada": 20000, "empresa": "ILUMINAR"})
        mid = mov(c, "ILUMINAR", self.d(-1), "PIX CLI", 10000.0)
        banco.conciliar(c, mid, [{"origem": "instalacao", "ref": 1, "n": 0}])
        self.assertEqual(c.execute("SELECT baixa_data, baixa_valor FROM contas_parcelas").fetchone()[:], (self.d(-1), 10000.0))
        self.assertEqual(sum(i["valor"] for i in contas.itens(c)["itens"] if i["tipo"] == "receber" and i["status"] != "Baixado"), 0)
        banco.desvincular(c, mid)
        self.assertEqual(c.execute("SELECT COUNT(*) FROM contas_parcelas").fetchone()[0], 0)
        self.assertEqual(sum(i["valor"] for i in contas.itens(c)["itens"] if i["tipo"] == "receber" and i["status"] != "Baixado"), 10000.0)

    def test_lote_folha_um_pix_e_diferenca(self):
        c = self.con
        ids = [self.custo(v, self.d(-1), desc=f"Salário {i}") for i, v in enumerate((1000, 1500, 2500), 1)]
        mid = mov(c, "ILUMINAR", self.d(-1), "PIX FOLHA", -5000.0)
        itens = [{"origem": "custo", "ref": r, "n": 0} for r in ids]
        with self.assertRaises(ValueError) as cm:
            banco.conciliar(c, mid, itens[:2])
        self.assertAlmostEqual(cm.exception.diferenca, 2500.0)
        banco.conciliar(c, mid, itens)
        self.assertEqual(c.execute("SELECT COUNT(*) FROM conc_link WHERE mov_id=?", (mid,)).fetchone()[0], 3)
        ex = banco.extrato(c, {"conta_id": self.cid})
        linha = [l for l in ex["linhas"] if l["mov_id"] == mid][0]
        self.assertEqual((linha["situacao"], linha["resumo"]), ("Pago", "Lote de 3 lançamentos"))

    def test_diferenca_confirmada_ajusta_o_valor_do_lancamento(self):
        c = self.con
        cid_c = self.custo(1000, self.d(-1))
        mid = mov(c, "ILUMINAR", self.d(-1), "PIX", -1050.0)           # juros
        with self.assertRaises(ValueError):
            banco.conciliar(c, mid, [{"origem": "custo", "ref": cid_c, "n": 0}])
        banco.conciliar(c, mid, [{"origem": "custo", "ref": cid_c, "n": 0}], forcar=True)
        self.assertEqual(c.execute("SELECT valor FROM custos WHERE id=?", (cid_c,)).fetchone()[0], 1050.0)

    def test_sentido_errado_e_arquivar(self):
        c = self.con
        cid_c = self.custo(100, self.d(-1))
        entrada = mov(c, "ILUMINAR", self.d(-1), "DEP", 100.0)
        with self.assertRaises(ValueError):
            banco.conciliar(c, entrada, [{"origem": "custo", "ref": cid_c, "n": 0}])
        banco.arquivar(c, entrada)
        T = banco.tela_conciliacao(c, self.cid)
        self.assertEqual(T["cards"], [])
        self.assertEqual(banco.tela_conciliacao(c, self.cid, arquivados=True)["cards"][0]["id"], entrada)

    def test_novo_lancamento_a_partir_do_banco(self):
        c = self.con
        mid = mov(c, "ILUMINAR", self.d(-1), "TARIFA PIX", -12.5)
        banco.novo_lancamento(c, mid, {"fornecedor_cliente": "Inter", "categoria": "Tarifas Bancárias"})
        row = c.execute("SELECT valor, empresa, conta_id, status, codigo FROM custos").fetchone()
        self.assertEqual((row[0], row[1], row[2], row[3], row[4]), (12.5, "ILUMINAR", self.cid, "OK", 57))
        rec = mov(c, "ILUMINAR", self.d(-1), "PIX CLIENTE", 80.0)
        banco.novo_lancamento(c, rec, {"fornecedor_cliente": "Cliente"})
        l = c.execute("SELECT baixa_data, conta_id FROM lancamentos").fetchone()
        self.assertEqual((l[0], l[1]), (self.d(-1), self.cid))

    def test_transferencia_entre_contas_nao_entra_como_receita(self):
        c = self.con
        cs = conta_id(c, "Santander Iluminar")
        a = mov(c, "ILUMINAR", self.d(-1), "TED", -500.0)
        b = c.execute("INSERT INTO extrato_mov (conta_id, data, descricao, valor, arquivado, manual) VALUES (?,?,?,?,0,0)", (cs, self.d(-1), "TED REC", 500.0)).lastrowid
        c.commit()
        self.assertTrue(banco.transferencia(c, a, cs)["par_encontrado"])
        self.assertEqual(c.execute("SELECT COUNT(*) FROM conc_link WHERE origem='transferencia'").fetchone()[0], 2)
        F = banco.fluxo(c, {"modo": "mensal", "ano": self.hoje.year, "previstos": "0"})
        tot = F["totais"]
        self.assertEqual((tot["recebimentos"], tot["pagamentos"]), (0, 0))
        self.assertEqual((tot["transf_entrada"], tot["transf_saida"]), (500.0, 500.0))
        self.assertEqual(banco.extrato(c, {"situacao": "transferido"})["linhas"][0]["situacao"], "Transferido")
        banco.desvincular(c, a)
        self.assertEqual(c.execute("SELECT COUNT(*) FROM conc_link").fetchone()[0], 0)

    def test_investimento_fica_dentro_da_conta(self):
        """1º/12/2026: o saldo à mostra é só o das contas correntes; aplicar tira do saldo, resgatar põe, e o
        movimento aparece como investimento (não como receita, despesa ou transferência)."""
        c = self.con
        apl = banco.salvar_conta(c, {"nome": "Fundo Teste", "tipo": "Aplicação", "empresa": "ILUMINAR", "saldo_inicial": 10000})
        a = mov(c, "ILUMINAR", self.d(-2), "APLICACAO FUNDO", -3000.0)
        r = mov(c, "ILUMINAR", self.d(-1), "RESGATE FUNDO", 1000.0)
        banco.transferencia(c, a, apl)
        banco.transferencia(c, r, apl)
        contas_ = {x["id"]: x for x in banco.listar_contas(c)}
        self.assertTrue(contas_[self.cid]["exposto"])
        self.assertFalse(contas_[apl]["exposto"])
        self.assertEqual(contas_[apl]["saldo"], 12000.0)                    # o saldo do fundo continua certo lá dentro
        F = banco.fluxo(c, {"modo": "mensal", "ano": self.hoje.year, "previstos": "0"})
        t = F["totais"]
        self.assertEqual((t["invest_saida"], t["invest_entrada"]), (3000.0, 1000.0))
        self.assertEqual((t["recebimentos"], t["pagamentos"], t["transf_entrada"], t["transf_saida"]), (0, 0, 0, 0))
        self.assertEqual(round(t["saldo_final"] - F["saldo_inicial"], 2), -2000.0)   # só a conta corrente: −3000 + 1000
        sit = {l["situacao"] for l in banco.extrato(c, {"situacao": "transferido"})["linhas"]}
        self.assertEqual(sit, {"Aplicação", "Resgate"})
        # escolhendo a conta do fundo, o extrato dela continua completo
        E = banco.extrato(c, {"conta_id": apl})
        self.assertEqual(E["saldo_final"], 12000.0)
        # caixa do período (conta única do Relatório mensal, Fluxo e Controller): aplicação/resgate à parte
        mov(c, "ILUMINAR", self.d(-1), "PIX RECEBIDO", 500.0)
        from lumeris import banco_relatorios
        cx = banco_relatorios.caixa_realizado(c, self.d(-5), self.d(0))
        self.assertEqual((cx["recebimentos"], cx["pagamentos"], cx["aplicacoes"], cx["resgates"]), (500.0, 0.0, 3000.0, 1000.0))
        self.assertEqual(cx["nao_conciliado_recebimentos"], 500.0)

    def test_extrato_cards_e_saldo(self):
        c = self.con
        c.execute("UPDATE contas_fin SET saldo_inicial=1000 WHERE id=?", (self.cid,)); c.commit()
        cid_c = self.custo(200, self.d(-1))
        mid = mov(c, "ILUMINAR", self.d(-1), "PIX", -200.0)
        mov(c, "ILUMINAR", self.d(-1), "DEP", 500.0)
        self.custo(90, self.d(5), desc="Futuro")
        banco.conciliar(c, mid, [{"origem": "custo", "ref": cid_c, "n": 0}])
        E = banco.extrato(c, {"conta_id": self.cid, "de": self.d(-2), "ate": self.d(10), "sem_extrato": "0"})
        self.assertEqual(E["saldo_inicial"], 1000.0)
        self.assertEqual(E["saldo_final"], 1300.0)
        self.assertEqual((E["cards"]["despesas_realizadas"], E["cards"]["receitas_realizadas"]), (200.0, 0.0))   # só o conciliado é realizado
        self.assertEqual(banco.extrato(c, {"de": self.d(-2), "ate": self.d(10)})["cards"]["despesas_aberto"], 90.0)   # sem filtro de conta entram os sem conta
        # filtros da tela: situação e busca
        self.assertEqual(len(banco.extrato(c, {"situacao": "nao_conciliado"})["linhas"]), 1)
        self.assertEqual(len(banco.extrato(c, {"q": "fornecedor"})["linhas"]), 1)
        # fluxo do mês: pagamento realizado + previsto aparecem separados
        F = banco.fluxo(c, {"modo": "mensal", "ano": self.hoje.year, "conta_id": self.cid})
        self.assertEqual(F["totais"]["recebimentos"], 500.0)

    def test_receita_em_custos_nao_gera_pagar_e_mes_preparado_aparece_a_preencher(self):
        c = self.con
        tables.insert(c, "custos", {"ano": self.hoje.year, "mes": self.hoje.month, "codigo": 3, "descricao": "Receita", "valor": 900, "empresa": "ILUMINAR", "status": "OK"})
        tables.insert(c, "custos", {"ano": self.hoje.year, "mes": self.hoje.month, "codigo": 36, "descricao": "Aluguel", "valor": 0, "empresa": "ILUMINAR", "status": "AGENDADO"})
        its = [i for i in contas.itens(c)["itens"] if i["origem"] == "custo"]
        self.assertEqual([(i["descricao"], i["status"]) for i in its], [("Aluguel", "A preencher")])

    def test_criar_conta_nova_com_conta_financeira_centro_e_ja_pago(self):
        c = self.con
        ids = contas.criar_conta(c, {"tipo": "Pagar", "fornecedor_cliente": "Forn", "valor": 100, "vencimento": self.d(2), "empresa": "ILUMINAR",
                                     "conta_id": self.cid, "centro_custos": "Obra X", "categoria": "Aluguel", "pago": True, "data_pagamento": self.d(0)})
        r = c.execute("SELECT conta_id, centro_custos, status, data_pagamento FROM custos WHERE id=?", (ids[0],)).fetchone()
        self.assertEqual((r[0], r[1], r[2], r[3]), (self.cid, "Obra X", "OK", self.d(0)))
        t = [i for i in contas.itens(c)["itens"] if i["ref"] == ids[0]][0]
        self.assertEqual((t["banco"], t["centro_custos"]), ("Banco Inter Iluminar", "Obra X"))
        # já pago: o valor fica travado (auditoria 19/11/2026, A1); o resto do cadastro continua editável
        with self.assertRaises(ValueError):
            contas.editar_conta(c, "custo", ids[0], {"valor": 120, "descricao": "Novo nome"})
        contas.editar_conta(c, "custo", ids[0], {"valor": 100, "descricao": "Novo nome"})
        contas.baixar(c, "custo", ids[0], None, "")                       # desfaz a baixa e aí corrige o valor
        contas.editar_conta(c, "custo", ids[0], {"valor": 120})
        self.assertEqual(c.execute("SELECT valor, descricao FROM custos WHERE id=?", (ids[0],)).fetchone()[:], (120.0, "Novo nome"))

    def test_nao_exclui_lancamento_conciliado(self):
        c = self.con
        cid_c = self.custo(10, self.d(-1))
        mid = mov(c, "ILUMINAR", self.d(-1), "x", -10.0)
        banco.conciliar(c, mid, [{"origem": "custo", "ref": cid_c, "n": 0}])
        with self.assertRaises(ValueError):
            contas.excluir_conta(c, "custo", cid_c)

    def test_migracao_traz_extrato_antigo_e_conciliacoes(self):
        c = self.con
        c.execute("DELETE FROM params WHERE chave='schema_v3'"); c.commit()
        conciliacao.save_config(c, "ILUMINAR", {"primeira_linha": 2, "col_data": 1, "col_desc": 2, "col_valor": 3})
        conciliacao.save_extrato_raw(c, "ILUMINAR", [["Data", "Desc", "Valor"], [self.d(-2), "PIX FORN", -700.0], [self.d(-1), "DEP", 90.0]])
        cid_c = self.custo(700, self.d(-2))
        banco.migrar_v3(c)
        self.assertEqual(c.execute("SELECT COUNT(*) FROM extrato_mov WHERE conta_id=?", (self.cid,)).fetchone()[0], 2)
        self.assertEqual(c.execute("SELECT status, data_pagamento FROM custos WHERE id=?", (cid_c,)).fetchone()[:], ("OK", self.d(-2)))
        self.assertEqual(c.execute("SELECT COUNT(*) FROM conc_link").fetchone()[0], 1)
        banco.migrar_v3(c)                                                # roda uma vez só
        self.assertEqual(c.execute("SELECT COUNT(*) FROM extrato_mov").fetchone()[0], 2)

    def test_contas_financeiras_cinco_e_pendencias(self):
        L = banco.listar_contas(self.con)
        self.assertEqual([x["nome"] for x in L], ["Caixa físico", "Banco Inter Iluminar", "Banco Inter Lumeris", "Santander Iluminar", "Santander Lumeris"])
        mov(self.con, "ILUMINAR", self.d(-1), "x", -10.0)
        self.assertEqual(banco.listar_contas(self.con)[1]["pendentes"], 1)
        with self.assertRaises(ValueError):
            banco.excluir_conta_fin(self.con, self.cid)                    # tem histórico: não apaga

    def test_buscar_lancamento_manual(self):
        c = self.con
        self.custo(321.55, self.d(-1), desc="Material elétrico")
        mid = mov(c, "ILUMINAR", self.d(-1), "PIX", -321.0)
        r = banco.buscar_titulos(c, mid, q="elétrico")
        self.assertEqual(len(r), 1)
        self.assertEqual(banco.buscar_titulos(c, mid, q="xyz"), [])


class SaldoCentros(BancoModelo):
    def saldo(self):
        return next(c for c in banco.listar_contas(self.con) if c["id"] == self.cid)["saldo"]

    def test_ajustar_saldo_deposito_e_retirada(self):
        banco.ajustar_saldo(self.con, self.cid, 1000)
        self.assertEqual(self.saldo(), 1000)
        banco.deposito_retirada(self.con, self.cid, "deposito", {"valor": 250, "data": self.d(0)})
        banco.deposito_retirada(self.con, self.cid, "retirada", {"valor": 100, "data": self.d(0), "descricao": "Sangria"})
        self.assertEqual(self.saldo(), 1150)
        self.assertEqual(banco.listar_contas(self.con)[0]["pendentes"], 0)            # não vira pendência de conciliação
        ex = banco.extrato(self.con, {"conta_id": self.cid})
        self.assertEqual({l["situacao"] for l in ex["linhas"]}, {"Depósito", "Retirada"})
        self.assertEqual(ex["saldo_final"], 1150)
        mid = ex["linhas"][0]["mov_id"]
        banco.excluir_mov(self.con, mid)
        self.assertNotEqual(self.saldo(), 1150)
        banco.ajustar_saldo(self.con, self.cid, 500)
        self.assertEqual(self.saldo(), 500)

    def test_corrida_conciliacao(self):
        """Corrida 2: duas conciliações ao mesmo tempo não ligam o mesmo lançamento ou a mesma linha duas vezes."""
        from lumeris import server
        c = self.con
        rota = lambda sub, body: (lambda cn: server.route("POST", f"banco/{sub}", {}, body, cn))        # noqa: E731
        links = lambda sql, *a: c.execute(f"SELECT COUNT(*) FROM conc_link WHERE {sql}", a).fetchone()[0]  # noqa: E731
        sucesso = lambda r: sum(1 for x in r if x[1] is None)                                           # noqa: E731
        for _ in range(3):
            # a mesma conciliação enviada 2 vezes
            t = self.custo(500, self.d(-1)); m = mov(c, "ILUMINAR", self.d(-1), "PIX", -500.0)
            r = simultaneas(rota("conciliar", {"mov_id": m, "itens": [{"origem": "custo", "ref": t, "n": 0}]}))
            self.assertEqual((sucesso(r), links("mov_id=?", m)), (1, 1), r)
            # o mesmo lançamento em duas linhas do extrato
            t = self.custo(500, self.d(-1)); m1 = mov(c, "ILUMINAR", self.d(-1), "PIX A", -500.0); m2 = mov(c, "ILUMINAR", self.d(-1), "PIX B", -500.0)
            r = simultaneas([rota("conciliar", {"mov_id": mm, "itens": [{"origem": "custo", "ref": t, "n": 0}]}) for mm in (m1, m2)])
            self.assertEqual((sucesso(r), links("origem='custo' AND ref=?", str(t))), (1, 1), r)
            self.assertEqual(links("mov_id IN (?,?)", m1, m2), 1)
            # a mesma linha com dois lançamentos diferentes
            t1 = self.custo(500, self.d(-1), desc="Forn 1"); t2 = self.custo(500, self.d(-1), desc="Forn 2"); m = mov(c, "ILUMINAR", self.d(-1), "PIX", -500.0)
            r = simultaneas([rota("conciliar", {"mov_id": m, "itens": [{"origem": "custo", "ref": tt, "n": 0}]}) for tt in (t1, t2)])
            pagos = c.execute("SELECT COUNT(*) FROM custos WHERE id IN (?,?) AND status='OK'", (t1, t2)).fetchone()[0]
            self.assertEqual((sucesso(r), links("mov_id=?", m), pagos), (1, 1, 1), r)
            # "criar lançamento a partir da linha" 2 vezes: uma conta a pagar só
            m = mov(c, "ILUMINAR", self.d(-1), "TARIFA", -321.0)
            antes = c.execute("SELECT COUNT(*) FROM custos WHERE valor=321").fetchone()[0]
            r = simultaneas(rota("novo-lancamento", {"mov_id": m, "descricao": "Tarifa"}))
            self.assertEqual((sucesso(r), links("mov_id=?", m), c.execute("SELECT COUNT(*) FROM custos WHERE valor=321").fetchone()[0] - antes), (1, 1, 1), r)
            # transferência 2 vezes: um par de vínculos só
            m = mov(c, "ILUMINAR", self.d(-1), "TED", -800.0); p = mov(c, "LUMERIS", self.d(-1), "TED", 800.0)
            dest = conta_id(c, "Banco Inter Lumeris")
            r = simultaneas(rota("transferencia", {"mov_id": m, "conta_destino_id": dest}))
            self.assertEqual((sucesso(r), links("mov_id IN (?,?)", m, p)), (1, 2), r)

    def test_indice_nao_e_criado_com_duplicados_e_nada_e_apagado(self):
        c = self.con
        self.assertTrue(c.execute("SELECT 1 FROM sqlite_master WHERE name='ux_conc_link_titulo'").fetchone())
        c.execute("DROP INDEX ux_conc_link_titulo")
        for mid in (901, 902):
            c.execute("INSERT INTO conc_link (mov_id, origem, ref, n, valor) VALUES (?, 'custo', '77', 0, 10)", (mid,))
        c.commit()
        db.init_db(c)
        self.assertFalse(c.execute("SELECT 1 FROM sqlite_master WHERE name='ux_conc_link_titulo'").fetchone())
        self.assertEqual(db.INDICES_PENDENTES[0]["duplicados"], 1)
        self.assertEqual(c.execute("SELECT COUNT(*) FROM conc_link WHERE ref='77'").fetchone()[0], 2)    # nada apagado
        c.execute("DELETE FROM conc_link WHERE ref='77'"); c.commit()
        db.init_db(c)
        self.assertTrue(c.execute("SELECT 1 FROM sqlite_master WHERE name='ux_conc_link_titulo'").fetchone())

    def test_baixa_por_conta_soma_no_saldo_e_nao_duplica_ao_conciliar(self):
        banco.ajustar_saldo(self.con, self.cid, 1000)
        cid_t = self.custo(300, self.d(0), conta_id=self.cid)
        contas.baixar(self.con, "custo", cid_t, 0, self.d(0))
        self.assertEqual(self.saldo(), 700)
        contas.baixar(self.con, "custo", cid_t, 0, "")
        self.assertEqual(self.saldo(), 1000)
        contas.baixar(self.con, "custo", cid_t, 0, self.d(0))
        self.enviar(self.cid, self.csv_inter([self.br(self.d(0), -300.0)]))
        mid = self.con.execute("SELECT id FROM extrato_mov").fetchone()[0]
        banco.conciliar(self.con, mid, [{"origem": "custo", "ref": cid_t, "n": 0}])
        self.assertEqual(self.saldo(), 700)                                          # conta uma vez só

    def test_centro_de_custo_automatico_por_cliente(self):
        tables.insert(self.con, "instalacao", {"id_projeto": "P9", "cliente": "Maria", "venda_valor": 1000})
        tables.insert(self.con, "manutencao", {"id_projeto": "M1", "cliente": "João", "venda_valor": 500})
        tables.insert(self.con, "continua", {"id_contrato": "C1", "cliente": "Loja", "venda_valor": 100, "vencimento": self.d(5)})
        tables.insert(self.con, "seguros", {"numero": "S1", "cliente": "Ana", "valor": 100})
        cc = banco.opcoes(self.con)["centros_custo"]
        for n in ("P9 - Maria", "M1 - João", "C1 - Loja", "S1 - Ana"):
            self.assertIn(n, cc)
        itens = contas.itens(self.con)["itens"]
        self.assertTrue(any(i["centro_custos"] == "P9 - Maria" for i in itens))     # a receber já vem vinculado
        from lumeris import centros
        centros.criar(self.con, "Escritório")
        self.assertIn("Escritório", banco.opcoes(self.con)["centros_custo"])
        with self.assertRaises(ValueError):
            centros.criar(self.con, "escritório")


class EditarParcela(BancoModelo):
    def test_desconto_juros_refletem_no_projeto(self):
        rid = tables.insert(self.con, "instalacao", {"id_projeto": "P7", "cliente": "Zé", "venda_valor": 10000, "empresa": "ILUMINAR"})
        tit = next(i for i in contas.itens(self.con)["itens"] if i["origem"] == "instalacao" and str(i["ref"]) == str(rid))
        self.assertEqual((tit["n"], tit["valor"]), (0, 10000))
        r = contas.editar_parcela(self.con, "instalacao", rid, 0, {"desconto": 500, "juros": 20, "data_prevista": self.d(5), "conta_id": self.cid, "forma": "Pix"})
        self.assertEqual((r["venda_antes"], r["venda_depois"]), (10000, 9500))
        tit = next(i for i in contas.itens(self.con)["itens"] if i["origem"] == "instalacao" and str(i["ref"]) == str(rid))
        self.assertEqual((tit["valor"], tit["data_efetiva"], tit["conta_id"], tit["desconto"]), (9520, self.d(5), self.cid, 500))
        proj = next(x for x in tables.list_rows(self.con, "instalacao") if x["id"] == rid)
        self.assertEqual((proj["venda_valor"], proj["desconto_total"], proj["a_receber"]), (9500, 500, 9500))
        self.assertIn("Desconto", proj["observacao"])
        contas.baixar(self.con, "instalacao", rid, tit["n"], self.d(0), 9520)
        proj = next(x for x in tables.list_rows(self.con, "instalacao") if x["id"] == rid)
        self.assertEqual((proj["a_receber"], proj["total_recebido"]), (0, 9500))
        self.assertEqual(next(c for c in banco.listar_contas(self.con) if c["id"] == self.cid)["saldo_baixas"], 9520)
        with self.assertRaises(ValueError):
            contas.editar_parcela(self.con, "instalacao", rid, tit["n"], {"desconto": 1})   # já recebida
        with self.assertRaises(ValueError):
            contas.editar_parcela(self.con, "custo", 1, 0, {})


class FormaPagamento(BancoModelo):
    def _tit(self, rid, tab="instalacao"):
        return [i for i in contas.itens(self.con)["itens"] if i["origem"] == tab and str(i["ref"]) == str(rid)]

    def test_migracao_entrada_final_vira_parcela_recebida(self):
        rid = tables.insert(self.con, "instalacao", {"id_projeto": "LE 1", "cliente": "G", "venda_valor": 10000, "entrada": 4000,
                                                     "data_entrada": "2026-03-05", "final": 1000, "data_final": "2026-04-01", "empresa": "LUMERIS"})
        mid = tables.insert(self.con, "manutencao", {"id_projeto": "MN 1", "cliente": "H", "venda_valor": 800, "entrada": 800,
                                                     "data_entrada": "2026-03-10", "instalacao": 200, "empresa": "LUMERIS"})
        sid = tables.insert(self.con, "seguros", {"numero": "ISS 1", "cliente": "S", "valor": 500, "recebido": 500, "data_recebimento": "2026-03-02"})
        antes = {t: {x["id"]: x for x in tables.list_rows(self.con, t)} for t in ("instalacao", "manutencao", "seguros")}
        self.con.execute("DELETE FROM params WHERE chave='schema_v4_forma_pagto'")
        self.assertEqual(db.migrar_forma_pagamento(self.con), 4)
        self.assertEqual(db.migrar_forma_pagamento(self.con), 0)            # uma vez só
        depois = {t: {x["id"]: x for x in tables.list_rows(self.con, t)} for t in ("instalacao", "manutencao", "seguros")}
        for t, i, campos in (("instalacao", rid, ("total_recebido", "a_receber", "lucro")), ("manutencao", mid, ("total", "a_receber", "lucro", "margem")),
                             ("seguros", sid, ("total_recebido", "lucro"))):
            for c in campos:
                self.assertAlmostEqual(antes[t][i][c], depois[t][i][c], 2, f"{t}.{c}")
        self.assertIsNone(depois["instalacao"][rid]["entrada"])
        fp = contas.forma_pagamento(self.con, "instalacao", rid)
        self.assertEqual([(x["rotulo"], x["valor"], x["baixa_data"]) for x in fp["parcelas"]],
                         [("entrada", 4000, "2026-03-05"), ("parcela 1/1", 1000, "2026-04-01")])
        self.assertEqual((fp["recebido"], fp["nao_programado"]), (5000, 5000))
        tits = self._tit(rid)
        self.assertEqual(sorted(t["valor"] for t in tits if t["status"] == "Baixado"), [1000, 4000])
        self.assertAlmostEqual(sum(t["valor"] for t in tits if t["status"] != "Baixado"), 5000, 2)   # saldo não programado

    def test_programar_receber_e_refletir_em_contas(self):
        rid = tables.insert(self.con, "instalacao", {"id_projeto": "LE 2", "cliente": "G", "venda_valor": 9000, "empresa": "LUMERIS"})
        parc = [{"tipo": "entrada", "valor": 3000, "data_prevista": self.d(-2), "forma": "PIX", "conta_id": self.cid, "baixa_data": self.d(-2)}]
        parc += [{"tipo": "parcela", "valor": 2000, "data_prevista": self.d(30 * k), "forma": "Boleto"} for k in (1, 2, 3)]
        fp = contas.salvar_forma_pagamento(self.con, "instalacao", rid, {"parcelas": parc})
        self.assertEqual((fp["recebido"], fp["programado_aberto"], fp["nao_programado"]), (3000, 6000, 0))
        tits = sorted(self._tit(rid), key=lambda t: t["data_efetiva"])
        self.assertEqual([(t["descricao"].split("· ")[1], t["status"], t["forma"]) for t in tits],
                         [("entrada", "Baixado", "PIX"), ("parcela 1/3", "Em aberto", "Boleto"), ("parcela 2/3", "Em aberto", "Boleto"), ("parcela 3/3", "Em aberto", "Boleto")])
        proj = next(x for x in tables.list_rows(self.con, "instalacao") if x["id"] == rid)
        self.assertEqual((proj["total_recebido"], proj["a_receber"]), (3000, 6000))
        # baixa por Contas a receber aparece na aba do projeto
        contas.baixar(self.con, "instalacao", rid, tits[1]["n"], self.d(0))
        fp = contas.forma_pagamento(self.con, "instalacao", rid)
        self.assertEqual(fp["recebido"], 5000)
        # cartão antecipado: uma entrada no banco, mas registra as vezes do cliente
        lista = [dict(x) for x in fp["parcelas"] if x["rotulo"] != "parcela 3/3"]
        lista.append({"tipo": "parcela", "valor": 2000, "data_prevista": self.d(40), "forma": "Cartão de crédito", "antecipado": True, "vezes": 10})
        contas.salvar_forma_pagamento(self.con, "instalacao", rid, {"parcelas": lista})
        self.assertIn("Cartão de crédito 10x (antecipado)", [t["forma"] for t in self._tit(rid)])
        with self.assertRaises(ValueError):                                       # passa do valor da venda
            contas.salvar_forma_pagamento(self.con, "instalacao", rid, {"parcelas": lista + [{"valor": 1, "data_prevista": self.d(50)}]})

    def test_parcela_conciliada_fica_travada(self):
        rid = tables.insert(self.con, "instalacao", {"id_projeto": "LE 3", "cliente": "G", "venda_valor": 1000, "empresa": "ILUMINAR"})
        fp = contas.salvar_forma_pagamento(self.con, "instalacao", rid, {"parcelas": [{"valor": 1000, "data_prevista": self.d(0)}]})
        n = fp["parcelas"][0]["n"]
        self.con.execute("INSERT INTO conc_link (mov_id, origem, ref, n, valor, baixa_previa, criado_em) VALUES (1,'instalacao',?,?,1000,0,'x')", (str(rid), n))
        self.con.commit()
        with self.assertRaises(ValueError):
            contas.salvar_forma_pagamento(self.con, "instalacao", rid, {"parcelas": []})
        with self.assertRaises(ValueError):
            contas.salvar_forma_pagamento(self.con, "instalacao", rid, {"parcelas": [{"n": n, "valor": 900, "data_prevista": self.d(0)}]})
        fp = contas.salvar_forma_pagamento(self.con, "instalacao", rid, {"parcelas": [{"n": n, "valor": 1000, "data_prevista": self.d(3), "forma": "PIX"}]})
        self.assertEqual((fp["parcelas"][0]["forma"], fp["parcelas"][0]["conciliada"]), ("PIX", True))


class EstoqueMaterialComissao(unittest.TestCase):
    def test_estoque_linha15_externo_linha16_e_comissao(self):
        con = novo_banco()
        nomes = {r["codigo"]: r["nome"] for r in con.execute("SELECT codigo, nome FROM plano_contas WHERE codigo IN (15,16)")}
        self.assertEqual(nomes, {15: "Estoque", 16: "Material externo"})
        base = {"venda_valor": 10000, "data_conclusao": "2026-05-10", "empresa": "LUMERIS", "equipe": "Própria", "material": 300, "material_externo": 200}
        a = tables.insert(con, "instalacao", {"id_projeto": "A", **base})                       # comissão vazia = 5% automático
        b = tables.insert(con, "instalacao", {"id_projeto": "B", **base, "comissao": 0})        # apagada = sem comissão
        tables.insert(con, "manutencao", {"id_projeto": "M", "venda_valor": 1000, "data_conclusao": "2026-05-12", "empresa": "LUMERIS",
                                          "material": 50, "material_externo": 70})
        rows = {r["id"]: r for r in tables.list_rows(con, "instalacao")}
        self.assertEqual((rows[a]["comissao_calc"], rows[b]["comissao_calc"]), (500, 0))
        self.assertEqual(rows[a]["custo_total"] - rows[b]["custo_total"], 500)
        self.assertEqual(rows[b]["custo_total"], 500)                                           # 300 estoque + 200 externo
        tables.update(con, "instalacao", a, {"venda_valor": 20000})                            # comissão automática acompanha a venda
        self.assertEqual(next(r for r in tables.list_rows(con, "instalacao") if r["id"] == a)["comissao_calc"], 1000)
        p, data = dre.load_all(con)
        L, _ = dre.collect(p, data, 2026)
        self.assertEqual((L["LUMERIS"][15][4], L["LUMERIS"][16][4]), (650, 470))
        con.close()


class Estoque(unittest.TestCase):
    def setUp(self):
        from lumeris import estoque
        self.e = estoque
        self.con = novo_banco()
        for t in ("estoque_itens", "estoque_entradas", "estoque_saidas", "estoque_destinos", "estoque_devolucoes", "estoque_nf", "estoque_nf_mapa", "estoque_liberacoes", "estoque_dispensas"):
            self.con.execute(f"DELETE FROM {t}")
        self.con.commit()

    def tearDown(self):
        self.con.close()

    def test_custo_do_dia_projeto_centro_dre_e_kpi(self):
        e, con = self.e, self.con
        iid = e.salvar_item(con, {"nome": "Cabo 6mm", "categoria": "eletrica", "minimo": 50, "saldo_inicial": 100, "custo_inicial": 2})
        e.salvar_entrada(con, {"data": "2026-06-10", "item_id": iid, "qtd": 100, "preco_unit": 4})       # custo médio 3,00 a partir de 10/06
        pid = tables.insert(con, "instalacao", {"id_projeto": "IE 1251-07-26", "cliente": "S", "venda_valor": 10000,
                                                 "data_conclusao": "2026-07-20", "empresa": "LUMERIS", "material": 999})
        s1 = e.salvar_saida(con, {"data": "2026-06-05", "item_id": iid, "qtd": 10, "destino": f"instalacao:{pid}"})   # antes da compra: 2,00
        e.salvar_saida(con, {"data": "2026-06-15", "item_id": iid, "qtd": 10, "destino": f"instalacao:{pid}"})        # depois: 3,00
        epi = con.execute("SELECT id FROM estoque_centros WHERE nome='EPI'").fetchone()[0]
        e.salvar_saida(con, {"data": "2026-06-20", "item_id": iid, "qtd": 5, "destino": f"centro:{epi}"})
        e.salvar_saida(con, {"data": "2026-06-21", "item_id": iid, "qtd": 1, "destino_texto": "Obra não cadastrada"})  # só baixa o estoque
        proj = next(r for r in tables.list_rows(con, "instalacao") if r["id"] == pid)
        self.assertEqual((proj["material"], proj["estoque_auto"]), (50, 1))                                # 10×2 + 10×3, o manual (999) sai
        it = next(i for i in e.itens(con) if i["id"] == iid)
        self.assertEqual((it["saldo"], it["custo_medio"], it["status"]), (174, 3, "OK"))
        p, data = dre.load_all(con)
        L, _ = dre.collect(p, data, 2026)
        self.assertEqual((L["LUMERIS"][15][6], L["ILUMINAR"][62][5]), (50, 15))                           # projeto em jul; EPI em jun
        self.assertEqual(db.get_dados_mensais(con, 2026)["estoque_saidas"]["GERAL"][5], 68)              # requisição de junho (20+30+15+3)
        e.salvar_saida(con, {"data": "2026-06-05", "item_id": iid, "qtd": 20, "destino": f"instalacao:{pid}"}, s1)    # corrige a qtd: custo do dia mantido
        self.assertEqual(next(r for r in tables.list_rows(con, "instalacao") if r["id"] == pid)["material"], 70)
        e.vincular_destino(con, "obra não cadastrada", f"instalacao:{pid}")
        self.assertEqual(next(r for r in tables.list_rows(con, "instalacao") if r["id"] == pid)["material"], 73)
        with self.assertRaises(ValueError):
            e.excluir_item(con, iid)

    def test_importar_planilha_e_reimportar(self):
        import datetime as dt
        import openpyxl
        e, con = self.e, self.con
        pid = tables.insert(con, "manutencao", {"id_projeto": "MN 315-08-26", "cliente": "Carneiro", "venda_valor": 5000, "empresa": "LUMERIS"})
        wb = openpyxl.Workbook()
        b = wb.active
        b.title = "Base_Estoque"
        b.append(["ID", "", "CÓDIGO", "ITEM", "CATEGORIA", "MÍN", "MÁX", "SALDO INICIAL", "CUSTO INICIAL"])
        b.append([1, "ok", "IE01", "Disjuntor 20A", "ELETRICA", 2, 10, 10, 10])
        r = wb.create_sheet("Requisicao")
        r.append(["REQUISIÇÃO"]); r.append(["DATA", "QUEM", "PROJETO", "ITEM", "CÓD", "QTD"])
        r.append([dt.datetime(2026, 8, 1), "Marcos", "MN 315-08-26 Carneiro", "Disjuntor 20A", None, 2])
        r.append([dt.datetime(2026, 8, 2), "Rafael", "Uniforme", "Camisa G", None, 1])
        r.append([dt.datetime(2026, 8, 3), "Rafael", "Laurinda", "Disjuntor 20A", None, 1])
        a = wb.create_sheet("Abastecimento")
        a.append(["ABASTECIMENTO"]); a.append(["DATA", "FORNECEDOR", "NF", "ITEM", "CÓD", "QTD", "PREÇO"])
        a.append([dt.datetime(2026, 7, 1), "Ferrari", 1, "Disjuntor 20A", None, 10, 20])
        f = Path(tempfile.mkdtemp()) / "est.xlsx"
        wb.save(f)
        res = e.importar_planilha(con, f)
        self.assertEqual((res["requisicoes"], res["vinculadas"], res["itens_sem_cadastro"]), (3, 2, ["Camisa G"]))
        self.assertEqual(next(x for x in tables.list_rows(con, "manutencao") if x["id"] == pid)["material"], 30)   # 2 × custo do dia 15,00
        e.salvar_entrada(con, {"data": "2026-09-01", "item_id": res and con.execute("SELECT id FROM estoque_itens WHERE codigo='IE01'").fetchone()[0], "qtd": 1, "preco_unit": 15})
        e.importar_planilha(con, f)                                                     # reimportar não duplica; o lançado no sistema fica
        self.assertEqual(con.execute("SELECT COUNT(*) FROM estoque_saidas").fetchone()[0], 3)
        self.assertEqual(con.execute("SELECT COUNT(*) FROM estoque_entradas").fetchone()[0], 2)
        self.assertEqual(next(i for i in e.itens(con) if i["codigo"] == "IE01")["saldo"], 18)
        # transição: a mesma retirada lançada no sistema E na planilha não conta duas vezes
        iid = con.execute("SELECT id FROM estoque_itens WHERE codigo='IE01'").fetchone()[0]
        e.salvar_saida(con, {"data": "2026-08-01", "item_id": iid, "qtd": 2, "destino": f"manutencao:{pid}"})
        e.salvar_entrada(con, {"data": "2026-07-01", "fornecedor": "Ferrari", "item_id": iid, "qtd": 10, "preco_unit": 20})
        res = e.importar_planilha(con, f)
        self.assertEqual(len(res["duplicadas_ignoradas"]), 2)
        self.assertEqual((res["requisicoes"], res["entradas"]), (2, 0))
        self.assertEqual(con.execute("SELECT COUNT(*) FROM estoque_saidas").fetchone()[0], 3)
        self.assertEqual(con.execute("SELECT COUNT(*) FROM estoque_entradas").fetchone()[0], 2)
        self.assertEqual(next(i for i in e.itens(con) if i["codigo"] == "IE01")["saldo"], 18)
        self.assertEqual(next(x for x in tables.list_rows(con, "manutencao") if x["id"] == pid)["material"], 30)   # sem custo em dobro


class EstoqueDevolucao(unittest.TestCase):
    def setUp(self):
        from lumeris import estoque
        self.e, self.con = estoque, novo_banco()

    def tearDown(self):
        self.con.close()

    def test_devolucao_parcial_completa_e_sugestao(self):
        e, con = self.e, self.con
        iid = e.salvar_item(con, {"nome": "Cabo 4mm", "saldo_inicial": 100, "custo_inicial": 3})
        pid = tables.insert(con, "instalacao", {"id_projeto": "IEV 0219-07-26", "cliente": "Julio Yaedu Okamoto", "venda_valor": 9000,
                                                 "data_conclusao": "2026-08-10", "empresa": "LUMERIS"})
        epi = con.execute("SELECT id FROM estoque_centros WHERE nome='EPI'").fetchone()[0]
        s1 = e.salvar_saida(con, {"data": "2026-07-01", "item_id": iid, "qtd": 50, "destino": f"instalacao:{pid}"})
        s2 = e.salvar_saida(con, {"data": "2026-07-02", "item_id": iid, "qtd": 10, "destino": f"centro:{epi}"})
        e.devolver(con, {"saida_id": s1, "qtd": 20, "data": "2026-07-05"})                  # parcial
        with self.assertRaises(ValueError):
            e.devolver(con, {"saida_id": s1, "qtd": 31, "data": "2026-07-06"})              # passa do que resta (30)
        e.devolver(con, {"saida_id": s2, "qtd": 10, "data": "2026-08-01"})                  # completa, no mês seguinte
        it = next(i for i in e.itens(con) if i["id"] == iid)
        self.assertEqual(it["saldo"], 70)                                                     # 100 − 60 + 30
        self.assertEqual(next(r for r in tables.list_rows(con, "instalacao") if r["id"] == pid)["material"], 90)   # 30 × 3
        s = next(x for x in e.saidas(con) if x["id"] == s1)
        self.assertEqual((s["devolvido"], s["valor_liquido"]), (20, 90))
        p, data = dre.load_all(con)
        L, _ = dre.collect(p, data, 2026)
        self.assertEqual((L["ILUMINAR"][62][6], L["ILUMINAR"][62][7]), (30, -30))           # EPI: julho +30, agosto −30
        self.assertEqual(e.requisicao_por_mes(con)[(2026, 7)], 180 - 60)                      # 150 + 30 − 60 devolvido em julho
        with self.assertRaises(ValueError):
            e.salvar_saida(con, {"data": "2026-07-01", "item_id": iid, "qtd": 10, "destino": f"instalacao:{pid}"}, s1)
        sug = e.sugerir(con, "IE 0219-07-26 Julio Okamoto")
        self.assertTrue(sug["forte"])
        self.assertEqual(sug["candidatos"][0]["destino"], f"instalacao:{pid}")
        self.assertFalse(e.sugerir(con, "Giovanni")["forte"])


class Pessoas(unittest.TestCase):
    def setUp(self):
        from lumeris import pessoas
        self.p = pessoas
        self.con = novo_banco()
        for t in ("funcionarios", "presenca", "presenca_locais", "folha_ajustes"):
            self.con.execute(f"DELETE FROM {t}")
        self.con.commit()
        db.set_params(self.con, {"folha_inss_iluminar_pct": "20"})

    def tearDown(self):
        self.con.close()

    def _mes(self, fid, sit_por_dia, locais=None):
        marc = [{"func_id": fid, "data": f"2026-11-{d:02d}", "situacao": s, "locais": locais or []} for d, s in sit_por_dia]
        self.p.marcar(self.con, marc)

    def test_calculadora_rateio_e_contas_a_pagar(self):
        p, con = self.p, self.con
        self.assertIn("2026-11-20", {f["data"] for f in p.feriados(con, 2026)})
        pid = tables.insert(con, "instalacao", {"id_projeto": "IE 9", "cliente": "Obra", "venda_valor": 50000, "equipe": "Própria",
                                                 "modulos": 10, "empresa": "ILUMINAR"})
        clt = p.salvar_funcionario(con, {"nome": "Marcos", "tipo": "CLT", "area": "OBRA", "empresa": "ILUMINAR", "salario": 3000,
                                         "vt_dia": 10, "adiantamento_pct": 40})
        coop = p.salvar_funcionario(con, {"nome": "Renan", "tipo": "COOPERADO", "area": "OBRA", "empresa": "ILUMINAR", "salario": 150,
                                          "remuneracao_base": "dia", "flash_valor": 20, "flash_base": "dia", "taxa_coop_pct": 10})
        adm = p.salvar_funcionario(con, {"nome": "Renato", "tipo": "CLT", "area": "ADM", "empresa": "ILUMINAR", "salario": 4000})
        # Marcos: 10 dias na obra, 10 no escritório, 1 falta
        self._mes(clt, [(d, "P") for d in (3, 4, 5, 6, 9, 10, 11, 12, 13, 16)], [f"instalacao:{pid}"])
        self._mes(clt, [(d, "P") for d in (17, 18, 19, 23, 24, 25, 26, 27, 30, 3)], ["escritorio"])   # dia 3 vira escritório
        self._mes(clt, [(3, "P")], [f"instalacao:{pid}", "escritorio"])                               # dia 3: meio a meio
        self._mes(clt, [(24, "F")])
        self._mes(coop, [(d, "P") for d in (3, 4, 5)], [f"instalacao:{pid}"])
        self._mes(adm, [(d, "P") for d in (3, 4, 5, 6, 9, 10, 11, 12, 13, 16, 17, 18, 19, 23, 24, 25, 26, 27, 30)], ["escritorio"])
        # 4/12/2026: saldo, cooperado e estágio só geram com a presença do mês completa → diarista marca folga nos outros dias
        self._mes(coop, [(d, "FO") for d in (6, 9, 10, 11, 12, 13, 16, 17, 18, 19, 23, 24, 25, 26, 27, 30)])
        f = {l["funcionario"]["nome"]: l for l in p.folha(con, 2026, 11)["linhas"]}
        m = f["Marcos"]
        self.assertEqual((m["contagem"]["presentes"], m["contagem"]["faltas"]), (18, 1))
        self.assertEqual(m["verbas"]["salario_bruto"], 2800)                  # 3000 − 3000/30 (falta) − 3000/30 (DSR do domingo 29/11, 4/12/2026)
        # VT (18/11/2026): custo do mês = vales usados em nov (19 dias úteis × R$ 10) − desconto de 6% do salário (R$ 180)
        self.assertEqual((m["verbas"]["adiantamento"], m["verbas"]["vt"], m["verbas"]["fgts"], m["verbas"]["inss_patronal"]), (1200, 10, 224, 560))
        r = f["Renan"]["verbas"]
        self.assertEqual((r["remuneracao"], r["flash"], r["taxa_cooperativa"], f["Renan"]["custo"], f["Renan"]["pagar"]), (450, 60, 45, 555, 935))   # paga Flash de dez (22 × 20)
        # rateio: Marcos 9,5 dias na obra de 18; Renan 3 de 3
        mo = p.mao_obra_projetos(con)[("instalacao", pid)]
        self.assertAlmostEqual(mo, round(3000 / 220 * 8 * 9.5 + 3 * 150, 2), 1)      # Marcos: hora = salário ÷ 220 × 8 h × 9,5 dias; Renan: 3 diárias de 150
        proj = next(x for x in tables.list_rows(con, "instalacao") if x["id"] == pid)
        self.assertEqual((proj["mao_obra"], proj["instalacao_calc"]), (mo, 0))     # presença substitui a estimativa por módulo
        # DRE do projeto (27/11/2026): equipe própria pela presença, cada vínculo na sua linha, nada em "terceirizados"
        from lumeris import dre_projeto
        Lp = {l["codigo"]: l["valor"] for l in dre_projeto.dre_projeto(con, "instalacao", pid)["linhas"] if l["tipo"] == "conta"}
        self.assertNotIn(20, Lp)
        self.assertAlmostEqual(Lp[25], 450, 1)                                        # Renan, cooperado
        self.assertAlmostEqual(Lp[26], round(mo - 450, 2), 1)                         # Marcos, CLT
        # mista: os terceirizados (valor digitado) na 20 e a equipe própria da presença na 25/26
        tables.update(con, "instalacao", pid, {"equipe": "Mista", "instalacao": 1234})
        Lm = {l["codigo"]: l["valor"] for l in dre_projeto.dre_projeto(con, "instalacao", pid)["linhas"] if l["tipo"] == "conta"}
        self.assertEqual((Lm[20], round(Lm[25] + Lm[26], 2)), (1234, round(mo, 2)))
        tables.update(con, "instalacao", pid, {"equipe": "Própria", "instalacao": None})
        # contas a pagar
        g = p.gerar_contas(con, 2026, 11)
        rows = {r["folha_ref"]: r for r in con.execute("SELECT * FROM custos WHERE folha_ref IS NOT NULL")}
        a = rows[f"2026-11:{clt}:adiantamento"]
        self.assertEqual((a["codigo"], a["valor"], a["vencimento"], a["status"], a["mes"]), (26, 1200, "2026-11-15", "AGENDADO", 11))     # dia 15 (4/12/2026)
        self.assertEqual(rows[f"2026-11:{adm}:saldo"]["codigo"], 34)
        self.assertEqual(rows[f"2026-11:{coop}:pagamento"]["codigo"], 25)
        self.assertEqual(rows["2026-11:ILUMINAR:fgts"]["valor"], round(224 + 4000 * 0.08, 2))
        self.assertEqual((rows[f"2026-11:{clt}:saldo"]["vencimento"], rows[f"2026-11:{clt}:saldo"]["mes"]), ("2026-12-05", 12))  # dia 5 fixo (4/12/2026); entra no mês do pagamento
        vt = rows[f"2026-11:{clt}:vt"]                                           # VT de dezembro pago no fim de novembro
        self.assertEqual((vt["valor"], vt["vencimento"], vt["mes"]), (220, "2026-11-30", 11))   # 22 dias úteis em dez × R$ 10
        prev = p.gerar_contas(con, 2026, 11, simular=True)
        self.assertTrue(all(c["situacao"] in ("gerada", "paga", "conciliada") for c in prev["contas"]))
        # contabilidade informa o saldo real; recalcular mantém o que já foi pago
        con.execute("UPDATE custos SET status='OK', data_pagamento='2026-11-20' WHERE id=?", (a["id"],)); con.commit()
        p.salvar_ajuste(con, 2026, 11, clt, "saldo", 1500)
        g2 = p.gerar_contas(con, 2026, 11)
        self.assertEqual((g2["mantidas_pagas"], g["criadas"] - 1), (1, g2["criadas"]))
        rows = {r["folha_ref"]: r for r in con.execute("SELECT * FROM custos WHERE folha_ref IS NOT NULL")}
        self.assertEqual((rows[f"2026-11:{clt}:saldo"]["valor"], len(rows)), (1500, g["criadas"]))


class PresencaHoras(unittest.TestCase):
    def setUp(self):
        from lumeris import pessoas
        self.p, self.con = pessoas, novo_banco()

    def tearDown(self):
        self.con.close()

    def test_diaria_hora_extra_sabado_meio_periodo_e_alocacao(self):
        p, con = self.p, self.con
        pid = tables.insert(con, "instalacao", {"id_projeto": "IE 1", "cliente": "Obra A", "venda_valor": 10000, "empresa": "LUMERIS"})
        pid2 = tables.insert(con, "instalacao", {"id_projeto": "IE 2", "cliente": "Obra B", "venda_valor": 10000, "empresa": "LUMERIS"})
        el = p.salvar_funcionario(con, {"nome": "Eletricista", "tipo": "COOPERADO", "area": "OBRA", "salario": 204, "remuneracao_base": "dia"})
        aj = p.salvar_funcionario(con, {"nome": "Felipe", "tipo": "COOPERADO", "area": "OBRA", "salario": 160, "remuneracao_base": "dia"})
        # alocação: os dois na obra A de 02/11 a 06/11 (dias úteis; 02/11 é Finados) → 4 dias
        self.assertEqual(p.alocar(con, {"funcionarios": [el, aj], "locais": [f"instalacao:{pid}"], "de": "2026-11-02", "ate": "2026-11-08"})["marcados"], 8)
        p.marcar(con, [{"func_id": el, "data": "2026-11-07", "situacao": "P", "locais": [f"instalacao:{pid2}"]},                 # sábado: tudo extra
                       {"func_id": el, "data": "2026-11-09", "situacao": "M", "locais": [f"instalacao:{pid2}"]},                 # meio período
                       {"func_id": el, "data": "2026-11-10", "situacao": "P", "locais": [f"instalacao:{pid2}"], "horas_extra": 2}])
        l = {x["funcionario"]["nome"]: x for x in p.folha(con, 2026, 11)["linhas"]}["Eletricista"]
        # 4/12/2026: dia inteiro = 8 h; diarista: hora = diária ÷ 8; extra em dia útil e sábado +50%
        self.assertEqual((l["valor_hora"], l["valor_hora_extra"]), (25.5, 38.25))
        self.assertEqual((l["contagem"]["horas_normais"], l["contagem"]["horas_extras"], l["contagem"]["sabados"]), (4 * 8 + 4 + 8, 8 + 2, 1))
        self.assertAlmostEqual(l["verbas"]["remuneracao"], 44 * 204 / 8 + 10 * 204 / 8 * 1.5, 2)
        r = {(x["destino"], x["nome"]): x for x in p.rateio(con, 2026, 11)}
        b = r[(f"instalacao:{pid2}", "Eletricista")]
        self.assertAlmostEqual(b["valor"], (8 + 2) * 204 / 8 * 1.5 + (4 + 8) * 204 / 8, 1)   # sábado e 2h extras a 50%; meio período + dia normal
        self.assertEqual(r[(f"instalacao:{pid}", "Felipe")]["valor"], 4 * 160)
        # mensalista: a obra recebe pela mesma hora da folha (salário ÷ 220); a "diária de obra" do cadastro não é mais usada.
        # Domingo (22/11) trabalhado: todas as horas a +100%
        men = p.salvar_funcionario(con, {"nome": "Renam", "tipo": "COOPERADO", "area": "OBRA", "salario": 2625, "diaria_obra": 160})
        p.marcar(con, [{"func_id": men, "data": "2026-11-03", "situacao": "P", "locais": [f"instalacao:{pid}"]},
                       {"func_id": men, "data": "2026-11-04", "situacao": "M", "locais": [f"instalacao:{pid}"]},
                       {"func_id": men, "data": "2026-11-14", "situacao": "P", "locais": [f"instalacao:{pid}"]},          # sábado
                       {"func_id": men, "data": "2026-11-22", "situacao": "P", "locais": [f"instalacao:{pid}"]}])         # domingo
        vh = 2625 / 220
        r = {(x["destino"], x["nome"]): x for x in p.rateio(con, 2026, 11)}
        self.assertAlmostEqual(r[(f"instalacao:{pid}", "Renam")]["valor"], (8 + 4) * vh + 8 * vh * 1.5 + 8 * vh * 2, 1)
        self.assertEqual(r[(f"instalacao:{pid}", "Renam")]["base"], "salário ÷ 220 h")
        lr = {x["funcionario"]["nome"]: x for x in p.folha(con, 2026, 11)["linhas"]}["Renam"]
        self.assertEqual((lr["contagem"]["horas_extras_50"], lr["contagem"]["horas_extras_100"], lr["contagem"]["domingos"]), (8, 8, 1))
        self.assertEqual(lr["verbas"]["remuneracao"], round(2625 + 8 * vh * 1.5 + 8 * vh * 2, 2))     # folha: mensal + sábado 50% + domingo 100%        # alocar de novo não sobrescreve o que já está marcado
        self.assertEqual(p.alocar(con, {"funcionarios": [el], "locais": ["escritorio"], "de": "2026-11-03", "ate": "2026-11-10"})["marcados"], 0)


class Fiscal(unittest.TestCase):
    XML = """<?xml version="1.0"?><nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe35261112345678000195550010000012341000012345">
      <ide><nNF>1234</nNF><serie>1</serie><dhEmi>2026-11-10T10:00:00-03:00</dhEmi></ide>
      <emit><CNPJ>12345678000195</CNPJ><xNome>FORNECEDOR SOLAR LTDA</xNome></emit>
      <dest><CNPJ>{dest}</CNPJ><xNome>LUMERIS ENGENHARIA</xNome></dest>
      <det nItem="1"><prod><cProd>A1</cProd><xProd>CABO SOLAR 6MM</xProd><NCM>85444900</NCM><CFOP>5102</CFOP><uCom>M</uCom><qCom>100</qCom><vUnCom>5.00</vUnCom><vProd>500.00</vProd></prod></det>
      <total><ICMSTot><vProd>500.00</vProd><vNF>500.00</vNF></ICMSTot></total>
      <cobr><dup><nDup>001</nDup><dVenc>2026-12-10</dVenc><vDup>250.00</vDup></dup><dup><nDup>002</nDup><dVenc>2027-01-10</dVenc><vDup>250.00</vDup></dup></cobr>
    </infNFe></NFe></nfeProc>"""

    def setUp(self):
        from lumeris import fiscal
        self.f, self.con = fiscal, novo_banco()
        for t in ("fiscal_empresas", "fiscal_notas", "fiscal_recebidas", "fiscal_eventos", "fiscal_tomadores", "fiscal_integracoes"):
            self.con.execute(f"DELETE FROM {t}")
        self.con.commit()

    def tearDown(self):
        self.con.close()

    def test_documentos_calculo_validacao_e_registro(self):
        f, con = self.f, self.con
        self.assertTrue(f.cnpj_ok("11.222.333/0001-81") and f.cpf_ok("529.982.247-25"))
        self.assertFalse(f.cnpj_ok("11.222.333/0001-82") or f.cpf_ok("111.111.111-11"))
        f.salvar_empresa(con, "ILUMINAR", {"razao": "Iluminar Engenharia", "cnpj": "11222333000181", "im": "123", "logradouro": "Rua A",
                                           "numero": "1", "bairro": "Centro", "cep": "18000000", "nfse_cod_servico": "07.02"})
        pid = tables.insert(con, "instalacao", {"id_projeto": "IE 9", "cliente": "Cliente PJ", "venda_valor": 10000, "empresa": "ILUMINAR"})
        nota = {"empresa": "ILUMINAR", "tipo": "NFSE", "vinc_tab": "instalacao", "vinc_ref": pid,
                "tomador": {"nome": "Cliente PJ", "cpf_cnpj": "11.444.777/0001-61", "logradouro": "Rua B", "numero": "2", "bairro": "X",
                            "cep": "18000-000", "cod_municipio": "3552205", "uf": "SP"},
                "servico": {"descricao": "Instalação de sistema fotovoltaico", "valor": 10000, "retencoes": {"pis": 0.65, "cofins": 3, "csll": 1}}}
        v = f.validar(con, nota)
        self.assertTrue(v["pode_emitir"], v["erros"])
        self.assertEqual((v["valores"]["iss"], v["valores"]["total_retencoes"], v["valores"]["liquido"]), (500, 465, 9535))
        nid = f.salvar_nota(con, nota)
        r = f.emitir(con, nid)                                    # sem integração: fica pronta para emitir no site
        self.assertEqual(r["status"], "pronta")
        f.registrar_emitida(con, nid, {"numero": "4521", "data_emissao": "2026-11-12"})
        proj = next(x for x in tables.list_rows(con, "instalacao") if x["id"] == pid)
        self.assertEqual((proj["status_nf"], proj["valor_nf"]), ("EMITIDA", 10000))
        with self.assertRaises(ValueError):
            f.salvar_nota(con, nota, nid)                          # emitida não se altera
        # NF-e: CFOP fora do estado com destino em SP e CSOSN em empresa normal
        ruim = f.validar(con, {"empresa": "ILUMINAR", "tipo": "NFE", "tomador": nota["tomador"],
                               "itens": [{"descricao": "Inversor", "ncm": "85044090", "cfop": "6102", "cst": "102", "qtd": 1, "v_unit": 5000}]})
        self.assertTrue(any("CFOP 6102" in e for e in ruim["erros"]) and any("CST do ICMS" in e for e in ruim["erros"]))

    def test_modelos_fiscais_reproduzem_as_notas_reais(self):
        f, con = self.f, self.con
        con.execute("DELETE FROM fiscal_modelos")
        con.commit()
        ms = f.modelos(con)
        self.assertEqual(sorted((m["empresa"], m["tipo"]) for m in ms), [("ILUMINAR", "NFE"), ("ILUMINAR", "NFSE"), ("LUMERIS", "NFE"), ("LUMERIS", "NFSE")])
        self.assertEqual((f.empresa_cfg(con, "ILUMINAR")["cnpj"], f.empresa_cfg(con, "LUMERIS")["cnpj"]), ("45563388000177", "59320089000116"))
        pega = lambda e, t: next(m for m in ms if m["empresa"] == e and m["tipo"] == t)      # noqa: E731
        tom = {"nome": "Cliente", "cpf_cnpj": "11.444.777/0001-61", "logradouro": "Rua B", "numero": "2", "bairro": "X",
               "cep": "18150-000", "cod_municipio": "3519709", "uf": "SP"}
        # NFS-e 290 da Iluminar: ISS 5%, PIS/COFINS próprios, IBS/CBS sobre a base sem ISS/PIS/COFINS
        v = f.validar(con, {"empresa": "ILUMINAR", "tipo": "NFSE", "tomador": tom,
                            "servico": {"descricao": "Serviço", "valor": 29125, "fiscal": pega("ILUMINAR", "NFSE")["dados"]}})
        x = v["valores"]
        self.assertTrue(v["pode_emitir"], v["erros"])
        self.assertEqual((x["iss"], x["pis_proprio"], x["cofins_proprio"], x["exclusoes_ibs_cbs"], x["base_ibs_cbs"], x["ibs"], x["cbs"], x["liquido"]),
                         (1456.25, 480.56, 2213.5, 4150.31, 24974.69, 24.97, 224.77, 29125))
        # NFS-e 3 da Lumeris (Simples, Portal Nacional, sem inscrição municipal): IBS/CBS sobre o valor cheio
        nota_lum = {"empresa": "LUMERIS", "tipo": "NFSE", "tomador": tom,
                    "servico": {"descricao": "Serviço", "valor": 19214.84, "fiscal": pega("LUMERIS", "NFSE")["dados"]}}
        self.assertTrue(any("total de tributos do Simples" in e for e in f.validar(con, nota_lum)["erros"]))   # DPS exige (E0712)
        f.salvar_empresa(con, "LUMERIS", {"nfse_p_tot_trib_sn": 6.0})
        v = f.validar(con, {"empresa": "LUMERIS", "tipo": "NFSE", "tomador": tom,
                            "servico": {"descricao": "Serviço", "valor": 19214.84, "fiscal": pega("LUMERIS", "NFSE")["dados"]}})
        self.assertTrue(v["pode_emitir"], v["erros"])
        self.assertEqual((v["valores"]["iss"], v["valores"]["ibs"], v["valores"]["cbs"]), (0, 19.21, 172.93))
        # NF-e 23 da Iluminar: kit isento (CST 40), parcelas têm de fechar com o total
        md = pega("ILUMINAR", "NFE")["dados"]
        self.assertNotIn("RICMS", md["info_legal"])          # 17/11/2026: isenção sai do modelo, a emissão escreve pelo artigo
        con.execute("UPDATE fiscal_modelos SET dados=? WHERE tipo='NFE'", (f._js({**md, "info_legal": "OBS " + f.TEXTO_ISENCAO_SP}),))
        self.assertEqual(next(m for m in f.modelos(con) if m["tipo"] == "NFE")["dados"]["info_legal"], "OBS")   # banco já semeado: limpa
        nfe = {"empresa": "ILUMINAR", "tipo": "NFE", "tomador": {**tom, "ind_ie": "9"},
               "itens": [{"descricao": md["descricao"], "ncm": md["ncm"], "cfop": md["cfop_dentro"], "cst": md["cst"], "qtd": 1, "v_unit": 40000, "aliq_icms": 0}],
               "servico": {"fiscal": md, "parcelas": [{"vencimento": "2026-09-05", "valor": 10000}] * 4}}
        self.assertEqual((f.empresa_cfg(con, "ILUMINAR")["cnae"], f.empresa_cfg(con, "LUMERIS")["complemento"]), ("3321000", "CASA 1695"))
        f.salvar_empresa(con, "LUMERIS", {"cnae": "", "cadastro_rev": 1})        # quem abriu a revisão anterior também é completado
        f.salvar_empresa(con, "ILUMINAR", {"cnae": "9999999"})                     # o que já está preenchido não é trocado
        f.modelos(con)
        self.assertEqual((f.empresa_cfg(con, "LUMERIS")["cnae"], f.empresa_cfg(con, "ILUMINAR")["cnae"]), ("3321000", "9999999"))
        v = f.validar(con, nfe)
        self.assertEqual((v["erros"], v["valores"]["total"], v["valores"]["icms"]), ([], 40000, 0))
        nfe["servico"]["parcelas"] = nfe["servico"]["parcelas"][:3]
        self.assertTrue(any("Parcelas somam" in e for e in f.validar(con, nfe)["erros"]))
        # modelos: novo padrão tira o padrão do anterior; excluir só desativa; não semeia de novo
        novo = f.salvar_modelo(con, {"empresa": "ILUMINAR", "tipo": "NFE", "nome": "Módulos avulsos", "padrao": True,
                                     "dados": {**md, "ncm": "85414300", "descricao": "MÓDULO FOTOVOLTAICO"}})
        self.assertEqual([m["id"] for m in f.modelos(con) if m["padrao"] and m["tipo"] == "NFE" and m["empresa"] == "ILUMINAR"], [novo])
        for m in f.modelos(con):
            f.excluir_modelo(con, m["id"])
        self.assertEqual(f.modelos(con), [])
        with self.assertRaises(ValueError):
            f.salvar_modelo(con, {"empresa": "ILUMINAR", "tipo": "NFE", "nome": "x", "dados": {"ncm": "123"}})

    def test_operacoes_produtos_do_estoque_e_baixa(self):
        con0 = novo_banco()          # banco novo já nasce com o centro de vendas ligado à linha 15 da DRE
        self.assertEqual(tuple(con0.execute("SELECT codigo_dre, empresa FROM estoque_centros WHERE nome='Venda de mercadorias (NF-e)'").fetchone()), (15, "ILUMINAR"))
        con0.close()
        from lumeris import estoque
        f, con = self.f, self.con
        for t in ("fiscal_modelos", "fiscal_produtos", "estoque_saidas", "estoque_itens"):
            con.execute(f"DELETE FROM {t}")
        con.commit()
        f.modelos(con)
        f.salvar_empresa(con, "ILUMINAR", {"cnae": "3321000"})
        inv = estoque.salvar_item(con, {"codigo": "IE0001", "nome": "INVERSOR 5KW", "categoria": "ELETRICA", "saldo_inicial": 3, "custo_inicial": 4000})
        estoque.salvar_item(con, {"codigo": "IE0002", "nome": "CAMISA", "categoria": "UNIFORME", "saldo_inicial": 5})
        mod = estoque.salvar_item(con, {"nome": "MODULO 550W", "categoria": "MÓDULOS", "saldo_inicial": 10, "custo_inicial": 600})
        self.assertEqual(sorted(p["nome"] for p in f.produtos_venda(con)), ["INVERSOR 5KW", "MODULO 550W"])    # só categorias vendáveis
        self.assertTrue(all(m["dados"]["local_prestacao"] == "tomador" for m in f.modelos(con) if m["tipo"] == "NFSE"))
        tom = {"nome": "Cliente", "cpf_cnpj": "529.982.247-25", "logradouro": "Rua B", "numero": "2", "bairro": "X", "cep": "18150-000",
               "cod_municipio": "3519709", "uf": "SP", "ind_ie": "9"}
        item = {"item_id": inv, "descricao": "INVERSOR 5KW", "ncm": "85044090", "cfop": "5102", "un": "UN", "cst": "00", "qtd": 2, "v_unit": 6000, "aliq_icms": 18}
        nota = {"empresa": "ILUMINAR", "tipo": "NFE", "tomador": tom, "itens": [item], "servico": {"operacao": "venda", "variante": 0}}
        # 17/11/2026: produto sem regra fiscal cadastrada não passa
        self.assertTrue(any("sem regra fiscal completa" in e for e in f.validar(con, nota)["erros"]))
        f._fprod.salvar_produto(con, [inv], {"ncm": "85044090", "empresas": {"ILUMINAR": {"cst": "00", "aliq_icms": 18}}})
        self.assertEqual(f.validar(con, nota)["erros"], [])
        # devolução de venda: entrada (CFOP 1202) e precisa da nota referenciada
        dev = {**nota, "servico": {"operacao": "devolucao_venda"}}
        e = f.validar(con, dev)["erros"]
        self.assertTrue(any("nota referenciada" in x for x in e) and any("é de saída" in x for x in e))
        dev["itens"] = [{**item, "cfop": "1202"}]
        dev["servico"]["ref_chave"] = "3" * 44
        self.assertEqual(f.validar(con, dev)["erros"], [])
        # salvar lembra o NCM do produto; registrar com baixa tira do estoque; cancelar devolve
        nid = f.salvar_nota(con, nota)
        self.assertEqual(next(p for p in f.produtos_venda(con) if p["id"] == inv)["fiscal"]["ncm"], "85044090")
        f.registrar_emitida(con, nid, {"numero": "24", "data_emissao": "2026-11-13", "baixa_estoque": True})
        saldo = lambda: next(i for i in estoque.itens(con) if i["id"] == inv)["saldo"]       # noqa: E731
        self.assertEqual(saldo(), 1)
        self.assertEqual(con.execute("SELECT c.nome FROM estoque_saidas s JOIN estoque_centros c ON c.id=s.centro_id").fetchone()[0], f.CENTRO_VENDA)
        self.assertEqual([(x["codigo"], x["valor"], x["empresa"]) for x in estoque.saidas_internas(con)], [(15, 8000, "ILUMINAR")])   # DRE: 15 · CMV – Estoque
        from lumeris import dre
        def linhas():
            pp, data = dre.load_all(con)
            L, _ = dre.collect(pp, data, 2026)
            r = dre.compute(con, "ILUMINAR", 2026)
            return {c: round(L["ILUMINAR"][c][10], 2) for c in (64, 7, 15)}, round(r["series"]["rb"][10], 2)
        lin, rb = linhas()
        self.assertEqual((lin, rb), ({64: 12000, 7: 2160, 15: 8000}, 12000))      # venda em receita, ICMS em dedução, custo no CMV
        f.cancelar(con, nid, "Venda desfeita pelo cliente antes da entrega")
        self.assertEqual(saldo(), 3)
        self.assertEqual(linhas(), ({64: 0, 7: 0, 15: 0}, 0))
        # operação editável por empresa
        f.salvar_empresa(con, "ILUMINAR", {"nfe_operacoes": {"remessa": {"natureza": "Remessa p/ conserto", "variantes": [{"dentro": "5949"}]}}})
        op = f.operacoes_nfe(f.empresa_cfg(con, "ILUMINAR"))["remessa"]
        self.assertEqual((op["natureza"], op["variantes"][0]["dentro"], op["variantes"][0]["fora"]), ("Remessa p/ conserto", "5949", "6910"))
        with self.assertRaises(ValueError):
            f.salvar_produto_fiscal(con, mod, {"ncm": "123"})

    def test_recebida_xml_contas_e_master(self):
        import base64
        from lumeris import acesso
        f, con = self.f, self.con
        f.salvar_empresa(con, "LUMERIS", {"cnpj": "11444777000161"})
        b64 = base64.b64encode(self.XML.format(dest="11444777000161").encode()).decode()
        r = f.importar_xml(con, "nota.xml", b64)
        self.assertEqual(r["empresa"], "LUMERIS")
        self.assertTrue(f.importar_xml(con, "nota.xml", b64)["duplicada"])
        rec = f.recebidas(con)[0]
        self.assertEqual((rec["numero"], rec["valor"], rec["manifestacao"]), ("1234", 500, "pendente"))
        self.assertEqual(f.gerar_contas(con, rec["id"], 15)["criadas"], 2)
        c = con.execute("SELECT mes, valor, parcela, codigo FROM custos WHERE observacao LIKE 'Chave %' ORDER BY vencimento").fetchall()
        self.assertEqual([tuple(x) for x in c], [(12, 250, "1/2", 15), (1, 250, "2/2", 15)])
        with self.assertRaises(ValueError):
            f.gerar_contas(con, rec["id"])
        f.manifestar(con, rec["id"], "ciencia")
        with self.assertRaises(ValueError):
            f.manifestar(con, rec["id"], "nao_realizada", "curta")
        self.assertFalse(acesso.pode("master", "POST", "fiscal/config/certificado/ILUMINAR"))
        self.assertTrue(acesso.pode("master", "GET", "fiscal/config"))
        self.assertFalse(acesso.pode("operador", "GET", "fiscal/painel"))


class OperadorContaPagar(unittest.TestCase):
    """M2: pelo acesso da rede, o operador lança a nota de compra no estoque mas não cria nem liga conta a pagar."""

    def test_operador_so_deixa_para_o_financeiro(self):
        from lumeris import server, estoque
        con = novo_banco()
        iid = estoque.salvar_item(con, {"nome": "CABO 6MM", "categoria": "ELETRICA"})
        nota = {"fornecedor": "Fornecedor X", "numero": "77", "data": "2026-11-13", "empresa": "ILUMINAR", "total_nota": 300,
                "linhas": [{"descricao": "CABO", "acao": "item", "item_id": iid, "qtd": 100, "custo_total": 300}]}
        # a 1ª gravação do mês abre os custos fixos do modelo (desde dez/2026): abre antes, para contar só o que a nota criar
        from lumeris import modelo_mes
        modelo_mes.garantir_mes_atual(con)
        antes = con.execute("SELECT COUNT(*) FROM custos").fetchone()[0]
        for conta in ({"modo": "criar", "parcelas": [{"vencimento": "2026-12-10", "valor": 99999}]}, {"modo": "vincular", "custo_ids": [1]},
                      {"modo": "sem_conta"}):
            with self.assertRaises(server.ApiError) as e:
                server.route("POST", "estoque/nf/lancar", {}, {**nota, "conta": conta}, con, "operador")
            self.assertEqual(e.exception.status, 403)
        self.assertEqual(con.execute("SELECT COUNT(*) FROM estoque_entradas").fetchone()[0], 0)     # nada foi gravado
        r = server.route("POST", "estoque/nf/lancar", {}, {**nota, "conta": {"modo": "nenhuma"}}, con, "operador")
        self.assertEqual((r["lancadas"], con.execute("SELECT COUNT(*) FROM custos").fetchone()[0]), (1, antes))
        # o financeiro (master / este computador) continua criando a conta normalmente
        r = server.route("POST", "estoque/nf/lancar", {}, {**nota, "numero": "78", "conta": {"modo": "criar"}}, con, "master")
        self.assertTrue(r["conta_ids"])
        con.close()


class OperadorDadosDaDre(unittest.TestCase):
    """M3: pelo acesso da rede, o operador não muda o que entra no custo da DRE."""

    def test_travas_do_operador_no_estoque(self):
        import json
        from lumeris import server, estoque
        con = novo_banco()
        R = lambda m, path, body=None, papel="operador": server.route(m, path, {}, body or {}, con, papel)      # noqa: E731
        def negado(m, path, body=None):
            with self.assertRaises(server.ApiError) as e:
                R(m, path, body)
            self.assertEqual(e.exception.status, 403)
        # centros de custo
        negado("POST", "estoque/centros", {"nome": "Novo", "codigo_dre": 50})
        cid = R("GET", "estoque/centros")[0]["id"]
        negado("PUT", f"estoque/centros/{cid}", {"nome": "EPI", "codigo_dre": 15})
        # itens: saldo e custo inicial
        negado("POST", "estoque/itens", {"nome": "ITEM A", "saldo_inicial": 10, "custo_inicial": 50})
        iid = R("POST", "estoque/itens", {"nome": "ITEM A", "categoria": "ELETRICA"})["id"]
        R("PUT", f"estoque/itens/{iid}", {"nome": "ITEM A", "categoria": "ELETRICA"}, "admin")
        con.execute("UPDATE estoque_itens SET saldo_inicial=5, custo_inicial=20 WHERE id=?", (iid,)); con.commit()
        negado("PUT", f"estoque/itens/{iid}", {"nome": "ITEM A", "saldo_inicial": 50, "custo_inicial": 20})
        R("PUT", f"estoque/itens/{iid}", {"nome": "ITEM A 2", "minimo": 3})                     # renomear e mínimo: pode; não zera o saldo
        it = con.execute("SELECT nome, saldo_inicial, custo_inicial, minimo FROM estoque_itens WHERE id=?", (iid,)).fetchone()
        self.assertEqual(tuple(it), ("ITEM A 2", 5, 20, 3))
        # compra que veio de nota de compra x compra avulsa
        e1 = R("POST", "estoque/entradas", {"data": "2026-11-13", "item_id": iid, "qtd": 2, "preco_unit": 10})["id"]
        e2 = R("POST", "estoque/entradas", {"data": "2026-11-13", "item_id": iid, "qtd": 2, "preco_unit": 10})["id"]
        con.execute("UPDATE estoque_entradas SET nf_id=9 WHERE id=?", (e2,)); con.commit()
        negado("DELETE", f"estoque/entradas/{e2}")
        R("DELETE", f"estoque/entradas/{e1}")
        # baixa de NF-e de venda
        s1 = R("POST", "estoque/saidas", {"data": "2026-11-13", "item_id": iid, "qtd": 1, "destino": f"centro:{cid}"})["id"]
        s2 = R("POST", "estoque/saidas", {"data": "2026-11-13", "item_id": iid, "qtd": 1, "destino": f"centro:{cid}"})["id"]
        con.execute("INSERT INTO fiscal_notas (empresa, tipo, status, servico) VALUES ('ILUMINAR','NFE','emitida_fora',?)", (json.dumps({"saidas_estoque": [s2]}),)); con.commit()
        lista = {x["id"]: x["nfe"] for x in R("GET", "estoque/saidas")}
        self.assertEqual((lista[s1], lista[s2]), (False, True))
        negado("PUT", f"estoque/saidas/{s2}", {"data": "2026-11-13", "item_id": iid, "qtd": 5, "destino": f"centro:{cid}"})
        negado("DELETE", f"estoque/saidas/{s2}")
        negado("POST", "estoque/devolucoes", {"saida_id": s2, "qtd": 1})
        R("DELETE", f"estoque/saidas/{s1}")
        # o financeiro (master) continua podendo tudo
        R("DELETE", f"estoque/saidas/{s2}", None, "master")
        nome_c = next(c["nome"] for c in R("GET", "estoque/centros") if c["id"] == cid)
        R("PUT", f"estoque/centros/{cid}", {"nome": nome_c, "codigo_dre": 62}, "master")
        con.close()


def simultaneas(fn, n=2):
    """Dispara n chamadas ao mesmo tempo (cada uma com a sua conexão, como requisições diferentes) e devolve
    [(resultado, erro)]."""
    import threading
    fns = fn if isinstance(fn, list) else [fn] * n
    n = len(fns)
    barreira, saida = threading.Barrier(n), [None] * n

    def roda(i):
        con = db.connect()
        try:
            barreira.wait()
            saida[i] = (fns[i](con), None)
        except Exception as e:                      # noqa: BLE001
            saida[i] = (None, e)
        finally:
            con.close()
    ts = [threading.Thread(target=roda, args=(i,)) for i in range(n)]
    for t in ts:
        t.start()
    for t in ts:
        t.join(60)
    return saida


class CorridaExtrato(unittest.TestCase):
    """Corrida 1: o mesmo extrato enviado 2 vezes ao mesmo tempo entra uma vez só."""

    def test_importacao_simultanea_nao_duplica(self):
        import base64
        from lumeris import server
        con = novo_banco()
        cid = conta_id(con, "Banco Inter Iluminar")
        con.execute("DELETE FROM extrato_mov WHERE conta_id=?", (cid,)); con.commit()
        linhas = [f"{d:02d}/10/2026;PIX;Cliente {d};{d * 100},00;0,00" for d in range(1, 21)]
        texto = "Extrato\n\nData Lançamento;Histórico;Descrição;Valor;Saldo\n" + "\n".join(linhas)
        corpo = {"nome": "extrato.csv", "base64": base64.b64encode(texto.encode("utf-8")).decode()}
        for rodada in range(3):                       # repete para não depender da sorte do agendador
            con.execute("DELETE FROM extrato_mov WHERE conta_id=?", (cid,)); con.commit()
            r = simultaneas(lambda c: server.route("POST", f"banco/contas/{cid}/importar", {}, corpo, c))
            self.assertEqual([x[1] for x in r], [None, None], r)
            self.assertEqual(sorted(x[0]["novas"] for x in r), [0, 20])            # um grava, o outro acha tudo repetido
            self.assertEqual(con.execute("SELECT COUNT(*) FROM extrato_mov WHERE conta_id=?", (cid,)).fetchone()[0], 20)
        con.close()


class CorridaNotaCompra(unittest.TestCase):
    """Corrida 3: a mesma nota de compra lançada 2 vezes ao mesmo tempo entra uma vez só no estoque e nas contas a pagar."""

    def test_nota_simultanea_entra_uma_vez(self):
        from lumeris import server, estoque
        con = novo_banco()
        for t in ("estoque_nf", "estoque_entradas", "estoque_itens"):
            con.execute(f"DELETE FROM {t}")
        con.commit()
        iid = estoque.salvar_item(con, {"nome": "CABO 6MM", "categoria": "ELETRICA"})
        base = {"fornecedor": "Fornecedor X", "data": "2026-11-13", "empresa": "ILUMINAR", "total_nota": 300,
                "linhas": [{"descricao": "CABO", "acao": "item", "item_id": iid, "qtd": 100, "custo_total": 300}],
                "conta": {"modo": "criar", "parcelas": [{"vencimento": "2026-12-10", "valor": 300}]}}
        casos = [  # pela chave de acesso; por CNPJ + número (com e sem zeros à esquerda)
            [{**base, "numero": "55", "chave": "3" * 44}] * 2,
            [{**base, "numero": "000123", "cnpj": "11.444.777/0001-61"}, {**base, "numero": "123", "cnpj": "11444777000161"}],
        ]
        for rodada in range(3):
            for corpos in casos:
                for t in ("estoque_nf", "estoque_entradas"):
                    con.execute(f"DELETE FROM {t}")
                con.execute("DELETE FROM custos WHERE descricao LIKE '%Fornecedor X%'"); con.commit()
                r = simultaneas([(lambda b: (lambda c: server.route("POST", "estoque/nf/lancar", {}, b, c)))(b) for b in corpos])
                erros = [x[1] for x in r if x[1] is not None]
                self.assertEqual(len(erros), 1, r)
                self.assertIn("já foi lançada", str(erros[0]))
                conta = lambda sql: con.execute(sql).fetchone()[0]          # noqa: E731
                self.assertEqual((conta("SELECT COUNT(*) FROM estoque_nf"), conta("SELECT COUNT(*) FROM estoque_entradas"),
                                  conta("SELECT COUNT(*) FROM custos WHERE descricao LIKE '%Fornecedor X%'")), (1, 1, 1))
                self.assertEqual(next(i for i in estoque.itens(con) if i["id"] == iid)["saldo"], 100)
        con.close()


class CorridaContasNotaRecebida(unittest.TestCase):
    """Corrida 4: "Contas a pagar" da nota recebida pedido 2 vezes ao mesmo tempo cria as contas uma vez só."""

    def test_contas_da_nota_recebida_uma_vez(self):
        import json
        from lumeris import server
        con = novo_banco()
        for rodada in range(3):
            con.execute("DELETE FROM fiscal_recebidas"); con.execute("DELETE FROM custos WHERE observacao LIKE 'Chave 9%'")
            dados = {"duplicatas": [{"vencimento": "2026-12-10", "valor": 250}, {"vencimento": "2027-01-10", "valor": 250}]}
            rid = con.execute("INSERT INTO fiscal_recebidas (empresa, tipo, chave, numero, emissao, emitente, valor, dados, manifestacao) "
                              "VALUES ('ILUMINAR','NFE',?, '10', '2026-11-10', 'Fornecedor Z', 500, ?, 'ciencia')",
                              ("9" * 43 + str(rodada), json.dumps(dados))).lastrowid
            con.commit()
            r = simultaneas(lambda c: server.route("POST", f"fiscal/recebidas/{rid}/contas", {}, {"codigo": 15}, c))
            erros = [x[1] for x in r if x[1] is not None]
            self.assertEqual(len(erros), 1, r)
            self.assertIn("já foram geradas", str(erros[0]))
            self.assertEqual(con.execute("SELECT COUNT(*) FROM custos WHERE observacao LIKE 'Chave 9%'").fetchone()[0], 2)   # 2 parcelas, uma vez
            ids = con.execute("SELECT custo_ids FROM fiscal_recebidas WHERE id=?", (rid,)).fetchone()[0]
            self.assertEqual(len(ids.split(",")), 2)
        con.close()


class CorridaSituacaoNota(unittest.TestCase):
    """Corrida 5: registrar, cancelar, excluir e emitir a mesma nota 2 vezes ao mesmo tempo só tem efeito uma vez."""

    def setUp(self):
        from lumeris import fiscal, estoque
        self.f, self.e, self.con = fiscal, estoque, novo_banco()
        for t in ("fiscal_notas", "fiscal_eventos", "fiscal_modelos", "fiscal_integracoes", "estoque_saidas", "estoque_itens"):
            self.con.execute(f"DELETE FROM {t}")
        self.con.commit()
        fiscal.modelos(self.con)                                         # completa o cadastro das empresas
        fiscal.salvar_empresa(self.con, "ILUMINAR", {"cnae": "3321000"})
        self.iid = estoque.salvar_item(self.con, {"nome": "INVERSOR X", "categoria": "ELETRICA", "saldo_inicial": 5, "custo_inicial": 1000})
        self.tom = {"nome": "Cliente", "cpf_cnpj": "529.982.247-25", "logradouro": "R", "numero": "1", "bairro": "B", "cep": "18150000",
                    "cod_municipio": "3519709", "uf": "SP", "ind_ie": "9"}

    def tearDown(self):
        self.f.ADAPTADORES.pop("focus", None)
        self.con.close()

    def nfe(self):
        return self.f.salvar_nota(self.con, {"empresa": "ILUMINAR", "tipo": "NFE", "tomador": self.tom, "servico": {"operacao": "venda"},
                                             "itens": [{"item_id": self.iid, "descricao": "INVERSOR X", "ncm": "85044090", "cfop": "5102",
                                                        "cst": "00", "qtd": 2, "v_unit": 3000, "aliq_icms": 18}]})

    def r(self, nid, acao, body):
        from lumeris import server
        return lambda c: server.route("POST", f"fiscal/notas/{nid}/{acao}", {}, body, c)

    def saldo(self):
        return next(i for i in self.e.itens(self.con) if i["id"] == self.iid)["saldo"]

    def eventos(self, nid, tipo):
        return self.con.execute("SELECT COUNT(*) FROM fiscal_eventos WHERE nota_id=? AND tipo=?", (nid, tipo)).fetchone()[0]

    def test_registrar_e_cancelar_simultaneos(self):
        for _ in range(3):
            nid = self.nfe()
            antes = self.saldo()
            res = simultaneas(self.r(nid, "registrar", {"numero": "77", "data_emissao": "2026-11-13", "baixa_estoque": True}))
            self.assertEqual(sum(1 for x in res if x[1] is None), 1, res)
            self.assertEqual((self.saldo(), self.eventos(nid, "emitida_fora"), self.eventos(nid, "estoque")), (antes - 2, 1, 1))
            res = simultaneas(self.r(nid, "cancelar", {"motivo": "Venda desfeita pelo cliente antes da entrega"}))
            self.assertEqual(sum(1 for x in res if x[1] is None), 1, res)
            self.assertEqual((self.saldo(), self.eventos(nid, "cancelada")), (antes, 1))     # estorno uma vez só

    def test_excluir_rascunho_e_editar_nota_emitida(self):
        nid = self.nfe()
        res = simultaneas(self.r(nid, "cancelar", {"motivo": "Rascunho feito por engano aqui"}))
        self.assertEqual(sum(1 for x in res if x[1] is None), 1, res)
        nid = self.nfe()
        self.f.registrar_emitida(self.con, nid, {"numero": "78", "data_emissao": "2026-11-13"})
        with self.assertRaises(ValueError):
            self.f.salvar_nota(self.con, self.f.nota(self.con, nid), nid)

    def test_emitir_chama_o_provedor_uma_vez(self):
        import time
        chamadas = []

        class Falso(self.f._Adaptador):
            def emitir(self, nota):
                chamadas.append(nota["id"]); time.sleep(0.2)
                return {"status": "autorizada", "numero": "1"}
        self.f.ADAPTADORES["focus"] = Falso
        self.con.execute("INSERT INTO fiscal_integracoes (empresa, servico, provedor, ativo) VALUES ('ILUMINAR','nfse','focus',1)"); self.con.commit()
        for _ in range(3):
            nid = self.f.salvar_nota(self.con, {"empresa": "ILUMINAR", "tipo": "NFSE", "tomador": self.tom,
                                                "servico": {"descricao": "Instalação", "valor": 1000}})
            chamadas.clear()
            res = simultaneas(self.r(nid, "emitir", {"confirmado": True}))   # mesma nota 3x: "Sei que é outra nota" (3.63.0)
            self.assertEqual((len(chamadas), sum(1 for x in res if x[1] is None)), (1, 1), res)
            self.assertEqual(self.f.nota(self.con, nid)["status"], "autorizada")


class CorridaDesconto(unittest.TestCase):
    """Corrida 6: o mesmo desconto/ajuste enviado 2 vezes ao mesmo tempo é aplicado uma vez só."""

    def test_desconto_da_parcela_e_ajuste_da_conciliacao(self):
        from lumeris import server, contas
        con = novo_banco()
        rota = lambda sub, body: (lambda c: server.route("POST", sub, {}, body, c))      # noqa: E731
        ok = lambda r: sum(1 for x in r if x[1] is None)                                  # noqa: E731
        for rodada in range(3):
            # parcela de projeto (saldo ainda não programado): desconto de 500 na venda de 10.000
            pid = tables.insert(con, "instalacao", {"id_projeto": f"IE 9{rodada}", "cliente": "Cliente", "venda_valor": 10000,
                                                    "empresa": "ILUMINAR", "data_conclusao": "2026-11-01"})
            tit = next(t for t in contas.itens(con)["itens"] if t["origem"] == "instalacao" and str(t["ref"]) == str(pid))
            body = {"origem": "instalacao", "ref": pid, "n": tit["n"], "desconto": 500, "valor_atual": tit["valor"]}
            r = simultaneas(rota("contas/editar-parcela", body))
            venda = con.execute("SELECT venda_valor FROM instalacao WHERE id=?", (pid,)).fetchone()[0]
            ajustes = con.execute("SELECT COUNT(*) FROM contas_ajustes WHERE origem='instalacao' AND ref=?", (str(pid),)).fetchone()[0]
            self.assertEqual((ok(r), venda, ajustes), (1, 9500, 1), r)
            self.assertIn("Atualize a tela", str(next(x[1] for x in r if x[1] is not None)))
            # conta a pagar ajustada na conciliação: desconto de 100 numa conta de 1.000
            cid = tables.insert(con, "custos", {"ano": 2026, "mes": 11, "descricao": f"Forn {rodada}", "valor": 1000, "empresa": "ILUMINAR",
                                                "status": "AGENDADO", "vencimento": "2026-11-20"})
            r = simultaneas(rota("banco/ajustar", {"origem": "custo", "ref": cid, "n": 0, "desconto": 100, "valor_atual": 1000}))
            self.assertEqual((ok(r), con.execute("SELECT valor FROM custos WHERE id=?", (cid,)).fetchone()[0]), (1, 900), r)
        for t in ("contas_ajustes", "contas_parcelas", "instalacao", "custos"):     # não deixa nada para os outros testes
            con.execute(f"DELETE FROM {t}")
        con.commit()
        con.close()


class CorridaDevolucao(unittest.TestCase):
    """Corrida 7: duas devoluções da mesma retirada ao mesmo tempo nunca passam do que foi retirado."""

    def test_devolucoes_simultaneas(self):
        from lumeris import server, estoque
        con = novo_banco()
        iid = estoque.salvar_item(con, {"nome": "CABO DEVOLUCAO", "categoria": "ELETRICA", "saldo_inicial": 100, "custo_inicial": 2})
        cid = con.execute("SELECT id FROM estoque_centros WHERE nome='EPI'").fetchone()[0]
        for rodada in range(3):
            sid = estoque.salvar_saida(con, {"data": "2026-11-10", "item_id": iid, "qtd": 10, "destino": f"centro:{cid}"})
            r = simultaneas(lambda c: server.route("POST", "estoque/devolucoes", {}, {"saida_id": sid, "qtd": 8, "data": "2026-11-12"}, c))
            erros = [x[1] for x in r if x[1] is not None]
            devolvido = con.execute("SELECT SUM(qtd) FROM estoque_devolucoes WHERE saida_id=?", (sid,)).fetchone()[0]
            self.assertEqual((len(erros), devolvido), (1, 8), r)
            self.assertIn("Só restam 2", str(erros[0]))
            # e o que ainda cabe continua entrando
            server.route("POST", "estoque/devolucoes", {}, {"saida_id": sid, "qtd": 2, "data": "2026-11-12"}, con)
            self.assertEqual(con.execute("SELECT SUM(qtd) FROM estoque_devolucoes WHERE saida_id=?", (sid,)).fetchone()[0], 10)
        con.execute("DELETE FROM estoque_devolucoes"); con.execute("DELETE FROM estoque_saidas"); con.execute("DELETE FROM estoque_itens"); con.commit()
        con.close()


class CorridaContagem(unittest.TestCase):
    """Corrida 8: a mesma contagem de inventário enviada 2 vezes ao mesmo tempo ajusta o saldo uma vez só."""

    def test_contagem_simultanea(self):
        from lumeris import server, estoque
        con = novo_banco()
        a = estoque.salvar_item(con, {"nome": "ITEM FALTA", "categoria": "ELETRICA", "saldo_inicial": 10, "custo_inicial": 5})
        b = estoque.salvar_item(con, {"nome": "ITEM SOBRA", "categoria": "ELETRICA", "saldo_inicial": 10, "custo_inicial": 5})
        saldo = lambda i: next(x for x in estoque.itens(con) if x["id"] == i)["saldo"]          # noqa: E731
        for rodada in range(3):
            fa, fb = 7 - rodada, 13 + rodada                                     # cada rodada conta um número diferente
            corpo = {"data": "2026-11-13", "quem": "Teste", "itens": [{"item_id": a, "contado": fa}, {"item_id": b, "contado": fb}]}
            r = simultaneas(lambda c: server.route("POST", "estoque/contagem", {}, corpo, c))
            self.assertEqual([x[1] for x in r], [None, None], r)
            self.assertEqual(sorted(x[0]["ajustados"] for x in r), [0, 2])           # uma ajusta, a outra já não acha diferença
            self.assertEqual((saldo(a), saldo(b)), (fa, fb))
        for t in ("estoque_entradas", "estoque_saidas", "estoque_itens"):
            con.execute(f"DELETE FROM {t}")
        con.commit()
        con.close()


class EmissaoDireta(unittest.TestCase):
    """NF-e na SEFAZ-SP e NFS-e no Sistema Nacional, com servidores simulados (sem internet e sem certificado real)."""

    def setUp(self):
        from lumeris import fiscal, segredo, estoque
        if not segredo.disponivel():
            self.skipTest("DPAPI só no Windows")
        self.f, self.con = fiscal, novo_banco()
        con = self.con
        for t in ("fiscal_notas", "fiscal_eventos", "fiscal_modelos", "fiscal_empresas", "fiscal_certificados", "fiscal_integracoes", "fiscal_produtos"):
            con.execute(f"DELETE FROM {t}")
        con.execute("DELETE FROM params WHERE chave='fiscal_modelo_nfe_lumeris'")
        cert = Path(tempfile.mkdtemp()) / "c.pfx"
        cert.write_bytes(b"x" * 600)
        for emp in ("ILUMINAR", "LUMERIS"):
            con.execute("INSERT INTO fiscal_certificados (empresa, arquivo, valido_ate, senha_cifrada) VALUES (?, ?, '2099-01-01', ?)",
                        (emp, str(cert), segredo.proteger("senha")))
            for serv, prov in (("nfe", "sefaz"), ("nfse", "nacional")):
                con.execute("INSERT INTO fiscal_integracoes (empresa, servico, provedor, ambiente, ativo) VALUES (?,?,?,'homologacao',1)", (emp, serv, prov))
        con.commit()
        fiscal.modelos(con)
        fiscal.salvar_empresa(con, "ILUMINAR", {"nfe_proximo": "23"})
        fiscal.salvar_empresa(con, "LUMERIS", {"nfse_proximo": "32", "nfse_serie": "70000", "nfse_p_tot_trib_sn": 6.0})
        self.tom = {"nome": "LAERCIO YOSHIMASSA SUGUIMOTO", "cpf_cnpj": "08.364.399/0001-00", "logradouro": "DO PAIOL GRANDE", "numero": "SN",
                    "bairro": "PAIOL GRANDE", "cep": "18150-000", "municipio": "Ibiuna", "cod_municipio": "3519709", "uf": "SP", "ind_ie": "1",
                    "ie": "345092671112"}

    def tearDown(self):
        for t in ("fiscal_notas", "fiscal_integracoes", "fiscal_certificados"):
            self.con.execute(f"DELETE FROM {t}")
        self.con.commit()
        self.con.close()

    def nota23(self):
        md = next(m for m in self.f.modelos(self.con) if m["empresa"] == "ILUMINAR" and m["tipo"] == "NFE")["dados"]
        return self.f.salvar_nota(self.con, {"empresa": "ILUMINAR", "tipo": "NFE", "tomador": self.tom, "info_adicional": md["info_legal"],
            "servico": {"operacao": "venda", "fiscal": md, "parcelas": [{"vencimento": f"2026-{m:02d}-05", "valor": 10000} for m in (9, 10, 11, 12)]},
            "itens": [{"codigo": "KITGE7", "descricao": "KIT GERADOR FOTOVOLTAICO", "ncm": "85013220", "cfop": "5102", "un": "QT", "origem": "2",
                       "cst": "40", "qtd": 1, "v_unit": 40000, "aliq_icms": 0}]})

    def test_chave_de_acesso_confere_com_nota_real(self):
        from lumeris import nfe_emissao as ne
        real = "35260845563388000177550010000000231955164640"           # NF-e 23 da Iluminar (DANFE)
        self.assertEqual(ne.dv_chave(real[:43]), real[-1])
        self.assertEqual(ne.montar_chave("35", __import__("datetime").date(2026, 8, 31), "45563388000177", "55", 1, 23, "1", real[35:43]), real)

    def test_nfe_autorizada_rejeitada_recibo_e_cancelamento(self):
        import xml.etree.ElementTree as ET
        from lumeris import nfe_emissao as ne
        f, con = self.f, self.con
        chamadas = []

        def prot(cstat, motivo, ch="0" * 44):
            return (f'<protNFe versao="4.00"><infProt><tpAmb>2</tpAmb><chNFe>{ch}</chNFe><dhRecbto>2026-11-13T10:00:00-03:00</dhRecbto>'
                    f'<nProt>135260000000001</nProt><cStat>{cstat}</cStat><xMotivo>{motivo}</xMotivo></infProt></protNFe>')
        respostas = []

        def exe(servico, amb, doc, assinar):
            chamadas.append((servico, amb, assinar, doc))
            return respostas.pop(0)
        nid = self.nota23()
        n = f.nota(con, nid)
        cfg = f.empresa_cfg(con, "ILUMINAR")
        chave, xml = ne.montar(con, n, cfg, 23, "1", "homologacao")
        raiz = ET.fromstring(xml)
        ns = {"n": "http://www.portalfiscal.inf.br/nfe"}
        acha = lambda p: raiz.find(p, ns).text                          # noqa: E731
        self.assertEqual((len(chave), acha(".//n:ide/n:nNF"), acha(".//n:ide/n:idDest"), acha(".//n:emit/n:IE"), acha(".//n:emit/n:CRT")),
                         (44, "23", "1", "798647982119", "3"))
        self.assertEqual(acha(".//n:dest/n:xNome"), ne.NOME_HOMOLOGACAO)                     # homologação: nome obrigatório
        self.assertEqual((acha(".//n:ICMS40/n:CST"), acha(".//n:ICMSTot/n:vNF"), acha(".//n:ICMSTot/n:vPIS"), acha(".//n:ICMSTot/n:vCOFINS")),
                         ("40", "40000.00", "660.00", "3040.00"))
        self.assertEqual(len(raiz.findall(".//n:dup", ns)), 4)
        self.assertIn("ARTIGO 30 DO ANEXO I DO RICMS/SP", acha(".//n:infCpl"))       # kit isento: texto pelo artigo, automático
        # autorizada (síncrona)
        respostas.append(f'<retEnviNFe versao="4.00"><cStat>104</cStat><xMotivo>Lote processado</xMotivo>{prot(100, "Autorizado o uso da NF-e")}</retEnviNFe>')
        from lumeris import sefaz
        orig = sefaz.chamar
        sefaz.chamar = lambda *a, **k: orig(*a, **{**k, "executar": exe})
        try:
            f.emitir(con, nid)
            n = f.nota(con, nid)
            self.assertEqual((n["status"], n["numero"], n["protocolo"]), ("autorizada", "23", "135260000000001"))
            self.assertEqual((chamadas[0][0], chamadas[0][2]), ("autorizacao", "infNFe"))
            self.assertIn("<nfeProc", Path(n["xml_path"]).read_text(encoding="utf-8"))
            self.assertEqual(f.empresa_cfg(con, "ILUMINAR")["nfe_proximo"], "24")
            # rejeitada: guarda o número para o reenvio
            nid2 = self.nota23()
            respostas.append(f'<retEnviNFe versao="4.00"><cStat>104</cStat><xMotivo>ok</xMotivo>{prot(778, "Rejeicao: NCM inexistente")}</retEnviNFe>')
            r = f.emitir(con, nid2, True)      # mesma venda de novo: confirmada como outra nota (trava de duplicidade, 3.63.0)
            self.assertEqual((f.nota(con, nid2)["status"], f.nota(con, nid2)["numero"]), ("rejeitada", "24"))
            self.assertIn("O que fazer: NCM inexistente", f.nota(con, nid2)["retorno"])          # recusa explicada
            self.assertIn("NÃO foi autorizada", r["mensagem"])
            # reenvio assíncrono (recibo): mesmo número, consulta até sair do "em processamento"
            respostas += ['<retEnviNFe versao="4.00"><cStat>103</cStat><xMotivo>Lote recebido</xMotivo><infRec><nRec>351000000000001</nRec></infRec></retEnviNFe>',
                          '<retConsReciNFe versao="4.00"><cStat>105</cStat><xMotivo>Em processamento</xMotivo></retConsReciNFe>',
                          f'<retConsReciNFe versao="4.00"><cStat>104</cStat><xMotivo>ok</xMotivo>{prot(100, "Autorizado")}</retConsReciNFe>']
            f.emitir(con, nid2, True)
            n2 = f.nota(con, nid2)
            self.assertEqual((n2["status"], n2["numero"], f.empresa_cfg(con, "ILUMINAR")["nfe_proximo"]), ("autorizada", "24", "25"))
            # número já usado no site (539): pula para o seguinte e reenvia sozinho
            nid3 = self.nota23()
            respostas += [f'<retEnviNFe versao="4.00"><cStat>104</cStat><xMotivo>ok</xMotivo>{prot(539, "Duplicidade de NF-e com diferenca na Chave de Acesso")}</retEnviNFe>',
                          f'<retEnviNFe versao="4.00"><cStat>104</cStat><xMotivo>ok</xMotivo>{prot(100, "Autorizado o uso da NF-e")}</retEnviNFe>']
            r = f.emitir(con, nid3, True)
            n3 = f.nota(con, nid3)
            self.assertEqual((n3["status"], n3["numero"], f.empresa_cfg(con, "ILUMINAR")["nfe_proximo"]), ("autorizada", "26", "27"))
            self.assertIn("25 já existia", n3["retorno"])
            self.assertIn("Autorizada: nº 26", r["mensagem"])
            # cancelamento na SEFAZ-SP
            respostas.append('<retEnvEvento><cStat>128</cStat><retEvento><infEvento><cStat>135</cStat><xMotivo>Evento registrado</xMotivo></infEvento></retEvento></retEnvEvento>')
            f.cancelar(con, nid, "Venda desfeita pelo cliente antes da entrega")
            self.assertEqual(f.nota(con, nid)["status"], "cancelada")
            ev = chamadas[-1]
            self.assertEqual((ev[0], ev[2]), ("evento_sp", "infEvento"))
            self.assertIn("<tpEvento>110111</tpEvento>", ev[3]); self.assertIn("<nProt>135260000000001</nProt>", ev[3])
        finally:
            sefaz.chamar = orig

    def test_emissao_automatica_marca_o_projeto(self):
        from lumeris import sefaz
        f, con = self.f, self.con
        con.execute("INSERT INTO instalacao (id_projeto, cliente, empresa, status_nf, venda_valor) VALUES ('LEV 9999-11-26','Teste','ILUMINAR','NÃO EMITIDA',40000)")
        pid = con.execute("SELECT max(id) FROM instalacao").fetchone()[0]
        con.commit()
        nid = self.nota23()
        con.execute("UPDATE fiscal_notas SET vinc_tab='instalacao', vinc_ref=? WHERE id=?", (pid, nid)); con.commit()
        resp = ('<retEnviNFe versao="4.00"><cStat>104</cStat><xMotivo>ok</xMotivo><protNFe versao="4.00"><infProt><chNFe>' + "0" * 44
                + '</chNFe><nProt>135260000000002</nProt><cStat>100</cStat><xMotivo>Autorizado</xMotivo></infProt></protNFe></retEnviNFe>')
        orig = sefaz.chamar
        sefaz.chamar = lambda *a, **k: orig(*a, **{**k, "executar": lambda *x: resp})
        try:
            f.emitir(con, nid, True)
        finally:
            sefaz.chamar = orig
        r = con.execute("SELECT status_nf, valor_nf FROM instalacao WHERE id=?", (pid,)).fetchone()
        # 19/11/2026: a NF-e (mercadoria) não sobrescreve o "valor da NF" do projeto; os impostos saem da própria nota
        self.assertEqual((r[0], r[1]), ("EMITIDA", None))
        from lumeris import db as dbm, projetos
        imp = projetos.impostos("instalacao", {"id": pid, "empresa": "ILUMINAR", "status_nf": "EMITIDA"}, dbm.get_params(con))
        self.assertEqual((imp["fonte"], imp["nfe"], imp["iss"]), ("notas", 40000.0, 0.0))
        con.execute("DELETE FROM instalacao WHERE id=?", (pid,)); con.commit()

    def test_nfe_sem_resposta_recupera_e_nao_emite_outra(self):
        from lumeris import sefaz
        f, con = self.f, self.con
        chamadas, respostas = [], []

        def exe(servico, amb, doc, assinar):
            chamadas.append(servico)
            r = respostas.pop(0)
            if isinstance(r, Exception):
                raise r
            return r
        orig, orig_ass = sefaz.chamar, sefaz.assinar_documento
        sefaz.chamar = lambda *a, **k: orig(*a, **{**k, "executar": exe})
        sefaz.assinar_documento = lambda arq, senha, doc, tag, alg=None: doc               # certificado do teste é falso
        try:
            nid = self.nota23()
            respostas.append(ValueError("A SEFAZ não respondeu a tempo."))           # caiu no meio do envio
            with self.assertRaises(ValueError):
                f.emitir(con, nid)
            n = f.nota(con, nid)
            t = n["servico"]["tentativa"]
            self.assertEqual((n["status"], t["numero"], len(t["chave"])), ("rascunho", 23, 44))
            # 2º clique em emitir: pergunta pela chave ANTES de enviar; a SEFAZ já tinha autorizado -> recupera
            respostas.append(f'<retConsSitNFe versao="4.00"><cStat>100</cStat><xMotivo>Autorizado</xMotivo><protNFe versao="4.00"><infProt>'
                             f'<chNFe>{t["chave"]}</chNFe><nProt>135260000000777</nProt><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo>'
                             f'</infProt></protNFe></retConsSitNFe>')
            r = f.emitir(con, nid)
            n = f.nota(con, nid)
            self.assertEqual((n["status"], n["numero"], n["chave"], n["protocolo"]), ("autorizada", "23", t["chave"], "135260000000777"))
            self.assertEqual(chamadas, ["autorizacao", "consulta"])                     # nenhum 2º envio de autorização
            self.assertIn("recuperada", n["retorno"])
            self.assertIn("<protNFe", Path(n["xml_path"]).read_text(encoding="utf-8"))
            self.assertNotIn("tentativa", n["servico"])
            self.assertEqual(f.empresa_cfg(con, "ILUMINAR")["nfe_proximo"], "24")
            # outra nota: caiu, mas a SEFAZ NÃO recebeu (217) -> botão Consultar libera e o envio segue com o mesmo número
            nid2 = self.nota23()
            respostas.append(ValueError("sem internet"))
            with self.assertRaises(ValueError):
                f.emitir(con, nid2, True)
            respostas.append('<retConsSitNFe versao="4.00"><cStat>217</cStat><xMotivo>NF-e nao consta na base de dados da SEFAZ</xMotivo></retConsSitNFe>')
            self.assertIn("pode emitir de novo", f.consultar(con, nid2)["mensagem"])
            self.assertNotIn("tentativa", f.nota(con, nid2)["servico"])
        finally:
            sefaz.chamar, sefaz.assinar_documento = orig, orig_ass

    def test_nfse_sem_resposta_recupera_pela_dps(self):
        import base64, gzip, json
        from lumeris import nfse_nacional as nn
        f, con = self.f, self.con
        md = next(m for m in f.modelos(con) if m["empresa"] == "LUMERIS" and m["tipo"] == "NFSE")["dados"]
        nid = f.salvar_nota(con, {"empresa": "LUMERIS", "tipo": "NFSE", "tomador": {**self.tom, "nome": "WAGNER", "cpf_cnpj": "17.977.079/0001-08"},
                                  "competencia": "2026-11-10", "servico": {"descricao": "Serviço", "valor": 1000, "fiscal": md}})
        urls = []
        xml = "<NFSe><infNFSe><nNFSe>36</nNFSe></infNFSe></NFSe>"

        def rest(metodo, url, corpo):
            urls.append((metodo, url.rsplit("/SefinNacional", 1)[1][:8]))
            if metodo == "POST":
                raise ValueError("O servidor não respondeu a tempo.")
            if "/dps/" in url:
                return 200, json.dumps({"chaveAcesso": "4" * 50})
            return 200, json.dumps({"chaveAcesso": "4" * 50, "nfseXmlGZipB64": base64.b64encode(gzip.compress(xml.encode())).decode()})
        with self.assertRaises(ValueError):
            nn.emitir(con, f.nota(con, nid), rest=rest)
        self.assertIn("dps", f.nota(con, nid)["servico"]["tentativa"])
        r = nn.emitir(con, f.nota(con, nid), rest=rest)                    # reenvio: acha a NFS-e pela DPS, não posta de novo
        self.assertEqual((r["status"], r["numero"], r["chave"]), ("autorizada", "36", "4" * 50))
        self.assertEqual([m for m, _ in urls], ["POST", "GET", "GET"])
        self.assertNotIn("tentativa", f.nota(con, nid)["servico"])

    def test_nfse_sorocaba_mesma_api_leiaute_de_fevereiro(self):
        """Iluminar na Prefeitura de Sorocaba (DSF): mesma API do nacional, esquema v1.01 de 02/2026, SHA-1, série 10001+
        (autorizada e cancelada na homologação de Sorocaba em 17/11/2026)."""
        import base64, gzip, json
        from lumeris import nfse_nacional as nn
        f, con = self.f, self.con
        f.salvar_integracao(con, {"empresa": "ILUMINAR", "servico": "nfse", "provedor": "sorocaba", "ambiente": "homologacao", "ativo": True})
        f.salvar_empresa(con, "ILUMINAR", {"nfse_proximo": "7", "im": "401888"})
        d = nn._destino(con, "ILUMINAR")
        self.assertEqual((d["url"], d["leiaute"], d["alg"], d["dps"]),
                         ("https://nfse2-sod.dsfweb.com.br/notafiscal-ws", "2026-02", "sha1", "/nfse/dps/{id}"))
        md = next(m for m in f.modelos(con) if m["empresa"] == "ILUMINAR" and m["tipo"] == "NFSE")["dados"]
        nid = f.salvar_nota(con, {"empresa": "ILUMINAR", "tipo": "NFSE", "padrao": "municipal", "tomador": {**self.tom, "cod_municipio": "3552205"},
                                  "competencia": "2026-11-17", "servico": {"descricao": "Serviço", "valor": 1000, "fiscal": md}})
        enviado = []

        def rest(metodo, url, corpo):
            enviado.append((metodo, url, corpo))
            xml = "<NFSe><infNFSe><nNFSe>291</nNFSe></infNFSe></NFSe>"
            return 201, json.dumps({"chaveAcesso": "NFS" + "5" * 50, "nfseXmlGZipB64": base64.b64encode(gzip.compress(xml.encode())).decode()})
        r = nn.emitir(con, f.nota(con, nid), rest=rest)
        self.assertEqual((r["status"], r["numero"], r["chave"]), ("autorizada", "291", "5" * 50))     # "NFS" tirado da chave
        self.assertEqual(enviado[0][1], "https://nfse2-sod.dsfweb.com.br/notafiscal-ws/nfse")
        dps = gzip.decompress(base64.b64decode(json.loads(enviado[0][2])["dpsXmlGZipB64"])).decode()
        self.assertIn("<serie>10001</serie>", dps)                                    # L0022: 1–10000 são do site
        self.assertIn("<tpEmit>1</tpEmit><cLocEmi>", dps)                             # sem finNFSe no início
        self.assertIn("<xDescServ>Serviço</xDescServ><cNBS>120029000</cNBS></cServ>", dps)
        self.assertIn("<tpRetISSQN>1</tpRetISSQN><pAliq>5.00</pAliq></tribMun>", dps)
        self.assertIn("<tribFed><piscofins><CST>01</CST><vBCPisCofins>1000.00</vBCPisCofins><pAliqPis>1.65</pAliqPis>"
                      "<pAliqCofins>7.60</pAliqCofins><vPis>16.50</vPis><vCofins>76.00</vCofins><tpRetPisCofins>0</tpRetPisCofins>", dps)
        self.assertIn("<IBSCBS><finNFSe>0</finNFSe><indFinal>0</indFinal>", dps)      # tomador CNPJ: não é consumo pessoal (19/11/2026)
        self.assertIn("<gIBSCBS><CST>000</CST><cClassTrib>000001</cClassTrib></gIBSCBS>", dps)
        self.assertIn("<IM>401888</IM>", dps)
        self.assertNotIn("nfse.gov.br", r["link"])
        self.assertEqual(nn._cod_ret_pis_cofins({"pis": 6.5, "cofins": 30, "csll": 10}), "3")

    def test_nfse_cancelamento_so_vale_com_evento_de_cancelamento(self):
        import base64, gzip, json
        from lumeris import nfse_nacional as nn
        f, con = self.f, self.con
        n = {"empresa": "LUMERIS", "chave": "3" * 50}
        ev = lambda tipo: json.dumps({"eventoXmlGZipB64": base64.b64encode(gzip.compress(                        # noqa: E731
            f"<evento><infEvento><pedRegEvento><infPedReg><{tipo}><xDesc>x</xDesc></{tipo}></infPedReg></pedRegEvento></infEvento></evento>".encode())).decode()})
        self.assertEqual(nn.cancelar(con, n, "Cancelamento de teste da nota", rest=lambda m, u, c: (200, ev("e101101"))), {"ok": True})
        with self.assertRaises(ValueError) as e:            # ex.: pedido que depende do aceite do tomador / análise fiscal
            nn.cancelar(con, n, "Cancelamento de teste da nota", rest=lambda m, u, c: (200, ev("e101103")))
        self.assertIn("NÃO é o cancelamento", str(e.exception))
        with self.assertRaises(ValueError) as e:
            nn.cancelar(con, n, "Cancelamento de teste da nota", rest=lambda m, u, c: (400, json.dumps({"erros": [{"codigo": "E9999", "descricao": "Tomador precisa aceitar"}]})))
        self.assertIn("aceite do tomador", str(e.exception))

    def test_nfse_nacional_dps_envio_e_erro(self):
        import base64, gzip, json, xml.etree.ElementTree as ET
        from lumeris import nfse_nacional as nn
        f, con = self.f, self.con
        md = next(m for m in f.modelos(con) if m["empresa"] == "LUMERIS" and m["tipo"] == "NFSE")["dados"]
        nid = f.salvar_nota(con, {"empresa": "LUMERIS", "tipo": "NFSE", "tomador": {**self.tom, "nome": "WAGNER", "cpf_cnpj": "17.977.079/0001-08"},
                                  "competencia": "2026-11-10", "servico": {"descricao": "Serviço de Instalação LEV 0233-10-26 Wagner", "valor": 19214.84, "fiscal": md}})
        n = f.nota(con, nid)
        ident, dps = nn.montar(con, n, f.empresa_cfg(con, "LUMERIS"), 32, "70000", "homologacao")
        self.assertEqual(ident, "DPS355220525932008900011670000000000000000032")
        self.assertEqual(len(ident), 45)
        raiz = ET.fromstring(dps)
        ns = {"n": "http://www.sped.fazenda.gov.br/nfse"}
        acha = lambda p: raiz.find(p, ns).text                          # noqa: E731
        self.assertEqual((acha(".//n:cTribNac"), acha(".//n:cTribMun"), acha(".//n:cNBS"), acha(".//n:vServ"), acha(".//n:opSimpNac"),
                          acha(".//n:cLocPrestacao"), acha(".//n:tpRetISSQN")), ("140101", "044", "120029000", "19214.84", "3", "3519709", "1"))
        enviado = []

        def rest(metodo, url, corpo):
            enviado.append((metodo, url, corpo))
            if len(enviado) == 1:
                return 400, json.dumps({"erros": [{"Codigo": "E0312", "Descricao": "Código de tributação nacional inexistente"}]})
            xml = "<NFSe><infNFSe><nNFSe>4</nNFSe></infNFSe></NFSe>"
            return 201, json.dumps({"chaveAcesso": "3" * 50, "nfseXmlGZipB64": base64.b64encode(gzip.compress(xml.encode())).decode()})
        r = nn.emitir(con, n, rest=rest)
        self.assertEqual(r["status"], "rejeitada")
        self.assertIn("E0312", r["retorno"])
        self.assertTrue(enviado[0][1].endswith("producaorestrita.nfse.gov.br/SefinNacional/nfse"))
        dps_enviada = gzip.decompress(base64.b64decode(json.loads(enviado[0][2])["dpsXmlGZipB64"])).decode()
        self.assertIn('Id="DPS355220525932008900011600001', dps_enviada)   # série 70000 é do site (E0010): pela API vai a 1
        self.assertTrue(dps_enviada.startswith('<?xml version="1.0" encoding="UTF-8"?>'))       # E1229
        # leiaute da Sefin 1.6.0 (autorizada em produção restrita 17/11/2026)
        self.assertIn("<tpEmit>1</tpEmit><finNFSe>0</finNFSe><cLocEmi>", dps_enviada)
        self.assertIn("<cTribMun>044</cTribMun><cNBS>120029000</cNBS><xDescServ>", dps_enviada)
        self.assertIn("<totTrib><pTotTribSN>6.00</pTotTribSN></totTrib>", dps_enviada)
        self.assertIn("<valores><trib><CST>000</CST><cClassTrib>000001</cClassTrib></trib></valores>", dps_enviada)
        r = nn.emitir(con, f.nota(con, nid), rest=rest)                   # reenvio: mesmo número de DPS (32)
        self.assertEqual((r["status"], r["numero"], r["chave"]), ("autorizada", "4", "3" * 50))
        self.assertIn('nDPS>32<', gzip.decompress(base64.b64decode(json.loads(enviado[1][2])["dpsXmlGZipB64"])).decode())


class NfeLumeris(unittest.TestCase):
    """NF-e de produto da Lumeris (Simples Nacional): modelo com CSOSN, dados fiscais do produto por empresa, IE do cadastro,
    custo da venda na DRE da Lumeris e receita sem PIS/COFINS."""

    def test_venda_da_lumeris(self):
        from lumeris import fiscal, estoque, dre
        con = novo_banco()
        for t in ("fiscal_notas", "fiscal_modelos", "fiscal_produtos", "fiscal_empresas", "estoque_saidas", "estoque_itens"):
            con.execute(f"DELETE FROM {t}")
        con.execute("DELETE FROM params WHERE chave='fiscal_modelo_nfe_lumeris'"); con.commit()
        m = next(x for x in fiscal.modelos(con) if x["empresa"] == "LUMERIS" and x["tipo"] == "NFE")
        self.assertEqual((m["dados"]["cst"], m["padrao"]), ("400", True))
        self.assertIn("SIMPLES NACIONAL", m["dados"]["info_legal"])
        cfg = fiscal.empresa_cfg(con, "LUMERIS")
        self.assertEqual((cfg["ie"], cfg["crt"], fiscal.pendencias_empresa(cfg, "nfe")), ("160536690113", "1", []))
        iid = estoque.salvar_item(con, {"nome": "INVERSOR LUMERIS", "categoria": "ELETRICA", "saldo_inicial": 4, "custo_inicial": 3000})
        # o mesmo produto: CST 00 na Iluminar e CSOSN 102 na Lumeris, com o NCM em comum
        fiscal.salvar_produto_fiscal(con, iid, {"ncm": "85044090", "cst": "00", "aliq_icms": 18}, "ILUMINAR")
        fiscal.salvar_produto_fiscal(con, iid, {"ncm": "85044090", "cst": "102", "aliq_icms": 0}, "LUMERIS")
        p = next(x for x in fiscal.produtos_venda(con) if x["id"] == iid)["fiscal"]
        self.assertEqual((p["empresas"]["ILUMINAR"]["cst"], p["empresas"]["LUMERIS"]["cst"]), ("00", "102"))
        tom = {"nome": "Cliente", "cpf_cnpj": "529.982.247-25", "logradouro": "R", "numero": "1", "bairro": "B", "cep": "18150000",
               "cod_municipio": "3519709", "uf": "SP", "ind_ie": "9"}
        nota = {"empresa": "LUMERIS", "tipo": "NFE", "tomador": tom, "servico": {"operacao": "venda"},
                "itens": [{"item_id": iid, "descricao": "INVERSOR", "ncm": "85044090", "cfop": "5102", "cst": "102", "qtd": 1, "v_unit": 5000, "aliq_icms": 0}]}
        self.assertEqual(fiscal.validar(con, nota)["erros"], [])
        ruim = fiscal.validar(con, {**nota, "itens": [{**nota["itens"][0], "cst": "00"}]})["erros"]
        self.assertTrue(any("CSOSN" in e for e in ruim))                         # Simples não aceita CST de 2 dígitos
        nid = fiscal.salvar_nota(con, nota)
        fiscal.registrar_emitida(con, nid, {"numero": "1", "data_emissao": "2026-11-13", "baixa_estoque": True})
        centro = con.execute("SELECT c.nome, c.empresa, c.codigo_dre FROM estoque_saidas s JOIN estoque_centros c ON c.id=s.centro_id").fetchone()
        self.assertEqual(tuple(centro), ("Venda de mercadorias (NF-e) – Lumeris", "LUMERIS", 15))
        pp, data = dre.load_all(con)
        L, _ = dre.collect(pp, data, 2026)
        self.assertEqual((L["LUMERIS"][64][10], L["LUMERIS"][15][10], L["ILUMINAR"][15][10], L["LUMERIS"][8][10]), (5000, 3000, 0, 0))
        for t in ("fiscal_notas", "fiscal_produtos", "estoque_saidas", "estoque_itens"):     # não deixa nada para os outros testes
            con.execute(f"DELETE FROM {t}")
        con.commit()
        con.close()


class CorridasFinais(unittest.TestCase):
    """Corridas 9, 10, 12, 13 e 14."""

    def setUp(self):
        self.con = novo_banco()

    def tearDown(self):
        self.con.close()

    def test_9_abertura_do_mes_uma_vez(self):
        from lumeris import server, modelo_mes
        con = self.con
        esperado = modelo_mes.gerar_mes(con, 2027, 3, simular=True)["a_criar"]
        self.assertGreater(esperado, 0)
        conta = lambda a, m: con.execute("SELECT COUNT(*) FROM custos WHERE ano=? AND mes=? AND modelo_id IS NOT NULL", (a, m)).fetchone()[0]  # noqa: E731
        r = simultaneas(lambda c: server.route("POST", "custos/preparar-mes", {}, {"ano": 2027, "mes": 3}, c))
        self.assertEqual(([x[1] for x in r], conta(2027, 3)), ([None, None], esperado), r)
        # a rotina de fundo e uma gravação na virada do mês, juntas
        import datetime as dt
        esperado = modelo_mes.gerar_mes(con, 2027, 4, simular=True)["a_criar"]
        modelo_mes._feito["mes"] = None
        simultaneas(lambda c: modelo_mes.garantir_mes_atual(c, hoje=dt.date(2027, 4, 2)))
        self.assertEqual(conta(2027, 4), esperado)
        self.assertEqual(con.execute("SELECT valor FROM params WHERE chave='modelo_ultimo_mes'").fetchone()[0], "2027-04")
        con.execute("DELETE FROM custos WHERE ano=2027"); con.execute("DELETE FROM params WHERE chave='modelo_ultimo_mes'"); con.commit()
        modelo_mes._feito["mes"] = None

    def test_10_teto_nao_e_furado_por_compras_simultaneas(self):
        from lumeris import server, estoque, estoque_fin
        con = self.con
        for t in ("estoque_nf", "estoque_entradas", "estoque_liberacoes"):
            con.execute(f"DELETE FROM {t}")
        con.commit()
        estoque_fin.salvar_config(con, {"teto": 1000, "desde": "2026-11-01"})
        iid = estoque.salvar_item(con, {"nome": "MODULO TETO", "categoria": "MÓDULOS"})
        try:
            for rodada in range(3):
                for t in ("estoque_nf", "estoque_entradas", "estoque_liberacoes"):
                    con.execute(f"DELETE FROM {t}")
                con.commit()
                corpo = lambda n: {"fornecedor": f"Forn {n}", "numero": f"{rodada}{n}", "data": "2026-11-13", "empresa": "ILUMINAR",      # noqa: E731
                                   "linhas": [{"descricao": "MOD", "acao": "item", "item_id": iid, "qtd": 1, "custo_total": 600}],
                                   "conta": {"modo": "nenhuma"}, "liberacao": {"motivo": "obra grande"}}
                r = simultaneas([(lambda b: (lambda c: server.route("POST", "estoque/nf/lancar", {}, b, c)))(corpo(n)) for n in (1, 2)])
                self.assertEqual([x[1] for x in r], [None, None], r)
                pedido = con.execute("SELECT COALESCE(SUM(valor),0) FROM estoque_liberacoes WHERE mes='2026-11'").fetchone()[0]
                self.assertEqual(pedido, 200)                   # 600 + 600 = 1.200 com teto de 1.000: pede liberação de 200
        finally:
            estoque_fin.salvar_config(con, {"teto": 0})
            for t in ("estoque_nf", "estoque_entradas", "estoque_liberacoes"):
                con.execute(f"DELETE FROM {t}")
            con.commit()

    def test_12_item_com_mesmo_nome(self):
        from lumeris import server
        con = self.con
        for rodada in range(3):
            r = simultaneas(lambda c: server.route("POST", "estoque/itens", {}, {"nome": f"Disjuntor {rodada}", "categoria": "ELETRICA"}, c))
            self.assertEqual(sum(1 for x in r if x[1] is None), 1, r)
            self.assertEqual(con.execute("SELECT COUNT(*) FROM estoque_itens WHERE UPPER(TRIM(nome))=UPPER(?)", (f"Disjuntor {rodada}",)).fetchone()[0], 1)
        con.execute("DELETE FROM estoque_itens WHERE nome LIKE 'Disjuntor%'"); con.commit()

    def test_13_cliente_e_14_modelos_uma_vez(self):
        from lumeris import fiscal
        con = self.con
        con.execute("DELETE FROM fiscal_tomadores"); con.execute("DELETE FROM fiscal_modelos"); con.commit()
        for rodada in range(3):
            tom = {"nome": f"Cliente {rodada}", "cpf_cnpj": "529.982.247-25" if rodada % 2 == 0 else "11.444.777/0001-61"}
            simultaneas(lambda c: fiscal._guardar_tomador(c, tom))
            self.assertEqual(con.execute("SELECT COUNT(*) FROM fiscal_tomadores WHERE cpf_cnpj=?", (fiscal.so_digitos(tom["cpf_cnpj"]),)).fetchone()[0], 1)
            con.execute("DELETE FROM fiscal_modelos"); con.commit()
            r = simultaneas(lambda c: len(fiscal.modelos(c)))
            self.assertEqual(([x[1] for x in r], con.execute("SELECT COUNT(*) FROM fiscal_modelos").fetchone()[0]), ([None, None], 4), r)


class LeituraNaoGrava(unittest.TestCase):
    """B5: GET não abre o mês (nem grava nada); gravação e a rotina de fundo sim."""

    def test_abertura_do_mes(self):
        import threading, time
        from lumeris import server, modelo_mes
        orig, chamadas = modelo_mes.garantir_mes_atual, []
        modelo_mes.garantir_mes_atual = lambda con, hoje=None: chamadas.append(1)
        con = novo_banco()
        try:
            server.route("GET", "meta", {}, {}, con)
            server.route("GET", "params", {}, {}, con)
            self.assertEqual(chamadas, [])
            server.route("PUT", "params", {}, {}, con)
            self.assertEqual(len(chamadas), 1)
            stop = threading.Event()
            t = server.start_mes_thread(stop, intervalo=0.05)
            time.sleep(0.3); stop.set(); t.join(2)
            self.assertGreaterEqual(len(chamadas), 3)                     # roda ao iniciar e de novo a cada intervalo
        finally:
            modelo_mes.garantir_mes_atual = orig
            con.close()


class XmlSeguro(unittest.TestCase):
    """B7: XML com DOCTYPE/ENTITY é recusado antes de ser lido (NF-e importada e respostas da SEFAZ)."""

    def test_recusa_doctype(self):
        import base64
        from lumeris import nfe, fiscal, sefaz
        bomba = ('<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;">]>'
                 '<nfeProc><NFe><infNFe Id="NFe1"><ide><nNF>&lol2;</nNF></ide></infNFe></NFe></nfeProc>')
        externo = '<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e SYSTEM "file:///C:/Windows/win.ini">]><nfeProc>&e;</nfeProc>'
        for x in (bomba, externo, bomba.replace("DOCTYPE", "doctype"), bomba.encode("utf-8")):
            with self.assertRaises(ValueError):
                nfe.ler_xml(x)
            with self.assertRaises(ValueError):
                sefaz._sem_ns(x)
        con = novo_banco()
        with self.assertRaises(ValueError):
            fiscal.importar_xml(con, "nota.xml", base64.b64encode(bomba.encode()).decode())
        con.close()
        self.assertEqual(nfe.xml_seguro("<a><b>1</b></a>").find("b").text, "1")      # XML normal continua sendo lido


class SegredoWebhook(unittest.TestCase):
    """B3: o segredo do webhook só aparece inteiro no computador principal; master e operador veem mascarado."""

    def test_mascara(self):
        from lumeris import server
        res = {"integracoes": [{"servico": "nfse", "webhook_segredo": "abcdefghijklmnopqrstu"}, {"servico": "nfe", "webhook_segredo": None}],
               "empresas": [{"integracoes": {"nfse": {"webhook_segredo": "xyz12345"}}}], "outro": "abcdefghijklmnopqrstu"}
        m = server._mascarar_segredos(res)
        self.assertEqual(m["integracoes"][0]["webhook_segredo"], "••••rstu")
        self.assertIsNone(m["integracoes"][1]["webhook_segredo"])
        self.assertEqual(m["empresas"][0]["integracoes"]["nfse"]["webhook_segredo"], "••••2345")
        self.assertEqual(m["outro"], "abcdefghijklmnopqrstu")
        self.assertEqual(res["integracoes"][0]["webhook_segredo"], "abcdefghijklmnopqrstu")   # o original não é alterado


class TunelProxy(unittest.TestCase):
    """M4: conexão local que veio por túnel/proxy não ganha o acesso completo; só o webhook com segredo passa."""

    def setUp(self):
        import json, threading
        from lumeris import config, server
        self.cfg_orig = config.CONFIG_FILE
        config.CONFIG_FILE = Path(tempfile.mkdtemp()) / "configuracao.json"
        config.CONFIG_FILE.write_text(json.dumps({"acesso_rede": False}), encoding="utf-8")
        self.con = novo_banco()
        self.con.execute("DELETE FROM fiscal_eventos")
        self.con.execute("INSERT OR REPLACE INTO fiscal_integracoes (empresa, servico, provedor, webhook_segredo, ativo) VALUES ('ILUMINAR','nfse','focus','segredo-certo-123',0)")
        self.con.commit()
        self.srv = server.QuietServer(("127.0.0.1", 0), server.Handler)
        self.porta = self.srv.server_address[1]
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.json = json
        from admin_teste import cookie_admin
        self.cookie = cookie_admin(self.con)[0]          # desde 27/11/2026 o computador principal também entra com login

    def tearDown(self):
        from lumeris import config
        self.srv.shutdown(); self.srv.server_close()
        config.CONFIG_FILE = self.cfg_orig
        self.con.close()

    def req(self, metodo, caminho, corpo=None, cab=None):
        import urllib.request, urllib.error
        h = {"Content-Type": "application/json", "Host": f"localhost:{self.porta}", "Cookie": self.cookie, **(cab or {})}
        rq = urllib.request.Request(f"http://127.0.0.1:{self.porta}{caminho}", method=metodo, headers=h,
                                    data=self.json.dumps(corpo).encode() if corpo is not None else None)
        try:
            with urllib.request.urlopen(rq, timeout=10) as r:
                return r.status
        except urllib.error.HTTPError as e:
            return e.code

    def test_auditoria_18_11_cabecalhos_e_cross_site(self):
        """M1: toda resposta proíbe abrir o painel dentro de outro site; M3: chamada marcada como de outro site é recusada;
        a entrega técnica foi retirada do sistema (rota some)."""
        import urllib.request
        rq = urllib.request.Request(f"http://127.0.0.1:{self.porta}/api/meta", headers={"Host": f"localhost:{self.porta}", "Cookie": self.cookie})
        with urllib.request.urlopen(rq, timeout=10) as r:
            self.assertEqual((r.headers["X-Frame-Options"], r.headers["X-Content-Type-Options"]), ("DENY", "nosniff"))
            csp = r.headers["Content-Security-Policy"]
            for parte in ("frame-ancestors 'none'", "script-src 'self' 'wasm-unsafe-eval';", "object-src 'none'", "default-src 'self'"):
                self.assertIn(parte, csp)                                      # auditoria 02/12/2026, B5
            self.assertNotIn("unsafe-inline' 'unsafe-eval", csp)
        for sfs, esperado in (("cross-site", 403), ("same-site", 403), ("same-origin", 200), ("none", 200)):
            with self.subTest(sec_fetch_site=sfs):
                self.assertEqual(self.req("GET", "/api/meta", cab={"Sec-Fetch-Site": sfs}), esperado)
        # a entrega técnica voltou em 19/11/2026 (bloco Estoque, com as correções): a rota existe de novo
        self.assertEqual(self.req("GET", "/api/entrega/projetos"), 200)
        self.assertEqual(self.req("GET", "/api/entrega/projetos", cab={"Sec-Fetch-Site": "cross-site"}), 403)

    def test_auditoria_18_11_limite_do_corpo(self):
        """B3: só as rotas que recebem arquivo aceitam corpo grande (80 MB); as demais param em 25 MB."""
        from lumeris import server
        self.assertTrue("/api/importar/dre".startswith(server.ROTAS_ARQUIVO))
        self.assertFalse("/api/parametros".startswith(server.ROTAS_ARQUIVO))
        self.assertEqual(self.req("PUT", "/api/parametros", cab={"X-Lumeris": "1", "Content-Length": str(server.MAX_BODY_JSON + 1)}), 413)

    def test_auditoria_18_11_danfe_recusa_doctype(self):
        """B1: o DANFE e o DANFSe leem o XML pelo mesmo leitor seguro da NF-e (recusa DOCTYPE/ENTITY)."""
        from lumeris import danfe, danfse
        ruim = '<?xml version="1.0"?><!DOCTYPE a [<!ENTITY x "y">]><a>&x;</a>'
        with self.assertRaises(ValueError):
            danfe.ler_xml(ruim)
        with self.assertRaises(ValueError):
            danfse._sem_ns(ruim)

    def test_erro_interno_nao_mostra_detalhe(self):
        import io, contextlib, sqlite3, urllib.request, urllib.error
        from lumeris import server
        orig = server.route
        try:
            for exc, status in ((RuntimeError(r"falhou em C:\\Users\\x\\dados\\lumeris.db linha 42"), 500),
                                (sqlite3.IntegrityError("UNIQUE constraint failed: estoque_centros.nome"), 409)):
                def quebra(*a, **k):
                    raise exc
                server.route = quebra
                saida = io.StringIO()
                with contextlib.redirect_stdout(saida), contextlib.redirect_stderr(io.StringIO()):
                    rq = urllib.request.Request(f"http://127.0.0.1:{self.porta}/api/meta", headers={"Host": f"localhost:{self.porta}", "Cookie": self.cookie})
                    with self.assertRaises(urllib.error.HTTPError) as e:
                        urllib.request.urlopen(rq, timeout=10)
                corpo = e.exception.read().decode("utf-8")
                self.assertEqual(e.exception.code, status)
                self.assertNotIn("lumeris.db", corpo); self.assertNotIn("estoque_centros", corpo)
                cod = self.json.loads(corpo)["erro"].split("código ")[1][:6]
                self.assertIn(f"[erro {cod}]", saida.getvalue())                  # o mesmo código na janela preta, com o detalhe
        finally:
            server.route = orig

    def test_15_envio_repetido_em_10_segundos(self):
        import threading
        from lumeris import estoque
        con = self.con
        iid = estoque.salvar_item(con, {"nome": "ITEM ENVIO", "categoria": "ELETRICA", "saldo_inicial": 50, "custo_inicial": 1})
        cid = con.execute("SELECT id FROM estoque_centros WHERE nome='EPI'").fetchone()[0]
        corpo = {"data": "2026-11-13", "item_id": iid, "qtd": 3, "destino": f"centro:{cid}", "quem": "Teste"}
        h = {"X-Lumeris": "1"}
        b, st = threading.Barrier(2), []

        def envia():
            b.wait(); st.append(self.req("POST", "/api/estoque/saidas", corpo, h))
        ts = [threading.Thread(target=envia) for _ in range(2)]
        [t.start() for t in ts]; [t.join() for t in ts]
        self.assertEqual(sorted(st), [200, 409])
        self.assertEqual(con.execute("SELECT COUNT(*) FROM estoque_saidas WHERE item_id=?", (iid,)).fetchone()[0], 1)
        self.assertEqual(self.req("POST", "/api/estoque/saidas", corpo, h), 409)                 # ainda dentro dos 10 s
        con.execute("UPDATE envios SET criado='2000-01-01T00:00:00.000'"); con.commit()          # passaram os 10 s
        self.assertEqual(self.req("POST", "/api/estoque/saidas", corpo, h), 200)
        ruim = {**corpo, "qtd": 0}                                                                # erro não "gasta" o envio
        self.assertEqual((self.req("POST", "/api/estoque/saidas", ruim, h), self.req("POST", "/api/estoque/saidas", ruim, h)), (400, 400))
        con.execute("DELETE FROM estoque_saidas WHERE item_id=?", (iid,)); con.execute("DELETE FROM estoque_itens WHERE id=?", (iid,))
        con.execute("DELETE FROM envios"); con.commit()

    def test_tunel_bloqueado_e_webhook_so_com_segredo(self):
        self.assertEqual(self.req("GET", "/api/meta"), 200)                                       # este computador: normal
        for h in ({"X-Forwarded-For": "200.1.2.3"}, {"CF-Connecting-IP": "200.1.2.3"}, {"Forwarded": "for=200.1.2.3"}, {"X-Real-IP": "1.1.1.1"}):
            self.assertEqual(self.req("GET", "/api/meta", cab=h), 403, h)                        # túnel: bloqueado
            self.assertEqual(self.req("GET", "/", cab=h), 403, h)
            self.assertEqual(self.req("PUT", "/api/params", {"ano": 2020}, {**h, "X-Lumeris": "1"}), 403, h)
        tunel = {"X-Forwarded-For": "200.1.2.3"}
        self.assertEqual(self.req("POST", "/api/fiscal/webhook/nfse?s=errado", {"evento": "x"}, tunel), 403)
        self.assertEqual(self.req("POST", "/api/fiscal/webhook/nfse", {"evento": "x"}, tunel), 403)
        self.assertEqual(self.req("POST", "/api/fiscal/webhook/nfse?s=segredo-certo-123", {"evento": "autorizada"}, tunel), 200)
        ev = self.con.execute("SELECT descricao FROM fiscal_eventos WHERE tipo='webhook'").fetchall()
        self.assertEqual(len(ev), 1)
        self.assertIn("autorizada", ev[0][0])

    def _avisos(self):
        return self.con.execute("SELECT COUNT(*) FROM fiscal_eventos WHERE tipo='webhook'").fetchone()[0]

    def test_webhook_repetido_vale_uma_vez(self):
        """O mesmo aviso do provedor chegando 2 vezes seguidas: as duas respondem 200, o efeito acontece uma vez."""
        self.con.execute("DELETE FROM fiscal_webhook_recebidos"); self.con.commit()
        url, aviso = "/api/fiscal/webhook/nfse?s=segredo-certo-123", {"ref": "NF-77", "status": "autorizado"}
        self.assertEqual((self.req("POST", url, aviso), self.req("POST", url, aviso)), (200, 200))
        self.assertEqual(self._avisos(), 1)
        self.assertEqual(self.req("POST", url, {**aviso, "status": "cancelado"}), 200)          # aviso diferente: vale
        self.assertEqual(self._avisos(), 2)
        self.assertEqual(self.req("POST", "/api/fiscal/webhook/nfse?s=errado", {"x": 1}), 403)   # conferido antes de tudo
        self.assertEqual(self.con.execute("SELECT COUNT(*) FROM fiscal_webhook_recebidos").fetchone()[0], 2)
        self.assertEqual(self._avisos(), 2)
        chaves = [r[0] for r in self.con.execute("SELECT chave FROM fiscal_webhook_recebidos")]
        self.assertTrue(all(c.startswith("nfse:focus:") and "NF-77" not in c for c in chaves))   # chave = hash, sem dado do aviso

    def test_webhook_repetido_ao_mesmo_tempo(self):
        """O mesmo aviso chegando 2 (e 5) vezes ao mesmo tempo, pelo servidor: todas 200, efeito uma vez só."""
        import threading
        self.con.execute("DELETE FROM fiscal_webhook_recebidos"); self.con.commit()
        url = "/api/fiscal/webhook/nfse?s=segredo-certo-123"
        for n, aviso in ((2, {"ref": "NF-88", "status": "autorizado"}), (5, {"ref": "NF-99", "status": "autorizado"})):
            antes, b, st = self._avisos(), threading.Barrier(n), []

            def envia():
                b.wait(); st.append(self.req("POST", url, aviso))
            ts = [threading.Thread(target=envia) for _ in range(n)]
            [t.start() for t in ts]; [t.join() for t in ts]
            self.assertEqual(st, [200] * n)
            self.assertEqual(self._avisos() - antes, 1, n)

    def test_webhook_simultaneo_direto_no_banco(self):
        """Mesma prova sem o servidor no meio: 2 conexões gravando o mesmo aviso no mesmo instante."""
        from lumeris import fiscal
        self.con.execute("DELETE FROM fiscal_webhook_recebidos"); self.con.commit()
        bruto = b'{"ref": "NF-55", "status": "autorizado"}'
        res = simultaneas(lambda c: fiscal.registrar_webhook(c, "nfse", "segredo-certo-123", bruto))
        self.assertEqual([e for _, e in res], [None, None])
        self.assertEqual(sorted(bool(r.get("repetido")) for r, _ in res), [False, True])
        self.assertEqual(self._avisos(), 1)


@unittest.skipUnless(sys.platform == "win32", "certificado gerado pelo Windows")
class RedeHttps(unittest.TestCase):
    """M1: acesso pela rede só por HTTPS (certificado deste computador); HTTP só em 127.0.0.1; cookie Secure."""

    def test_https_na_rede_e_http_so_local(self):
        import json, ssl, threading, types, urllib.request
        from lumeris import config, server, tls, acesso
        orig = config.CONFIG_FILE
        config.CONFIG_FILE = Path(tempfile.mkdtemp()) / "configuracao.json"
        try:
            config.CONFIG_FILE.write_text(json.dumps({"acesso_rede": True, "senha_master_hash": acesso._hash("SenhaForte9")}), encoding="utf-8")
            loc = server.make_server(0)
            self.assertEqual(loc.server_address[0], "127.0.0.1")                 # HTTP nunca no Wi-Fi
            loc.server_close()
            meta = tls.garantir(["127.0.0.1"])
            self.assertEqual(tls.garantir(["127.0.0.1"])["digital"], meta["digital"])   # reaproveita
            srv = server.HttpsServer(("127.0.0.1", 0), server.Handler, tls.contexto())
            porta = srv.server_address[1]
            threading.Thread(target=srv.serve_forever, daemon=True).start()
            # 1) o certificado é válido para "localhost" e fecha a cadeia (aperto de mão em memória: antivírus que inspeciona
            #    HTTPS neste computador, como o Avast, não interfere)
            cli = ssl.create_default_context(cafile=str(tls.pasta() / "certificado.pem"))
            a_c, a_s, b_c, b_s = ssl.MemoryBIO(), ssl.MemoryBIO(), ssl.MemoryBIO(), ssl.MemoryBIO()
            c = cli.wrap_bio(a_c, b_c, server_hostname="localhost")
            sv = tls.contexto().wrap_bio(b_s, a_s, server_side=True)
            feito = [False, False]
            for _ in range(20):
                for i, obj in enumerate((c, sv)):
                    if not feito[i]:
                        try:
                            obj.do_handshake(); feito[i] = True
                        except ssl.SSLWantReadError:
                            pass
                if b_c.pending: b_s.write(b_c.read())
                if a_s.pending: a_c.write(a_s.read())
                if all(feito):
                    break
            self.assertTrue(all(feito))
            self.assertEqual(c.getpeercert()["subjectAltName"][0], ("DNS", "localhost"))
            # 2) o servidor da rede responde por HTTPS
            sem = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT); sem.check_hostname = False; sem.verify_mode = ssl.CERT_NONE
            with urllib.request.urlopen(f"https://localhost:{porta}/api/ping", context=sem, timeout=10) as r:
                self.assertEqual(r.status, 200)
            with self.assertRaises(Exception):                                     # HTTP puro na porta da rede: recusado
                urllib.request.urlopen(f"http://127.0.0.1:{porta}/api/ping", timeout=5).read()
            srv.shutdown(); srv.server_close()
            ck = server.Handler._cookie(types.SimpleNamespace(server=srv), "tok", 10)
            self.assertIn("; Secure", ck)
            self.assertNotIn("Secure", server.Handler._cookie(types.SimpleNamespace(server=types.SimpleNamespace(https=False)), "tok", 10))
            self.assertTrue(acesso.info(8766, True, meta["digital"])["enderecos"][0].startswith("https://") if acesso.ips_locais() else True)
            config.CONFIG_FILE.write_text(json.dumps({"acesso_rede": False}), encoding="utf-8")
            self.assertEqual(server.make_server_rede(), (None, None))
        finally:
            config.CONFIG_FILE = orig


class AcessoSenha(unittest.TestCase):
    """Senha do acesso pela rede: scrypt com sal, conversão do hash antigo, mínimo de caracteres e bloqueio de tentativas."""

    def setUp(self):
        import json
        from lumeris import acesso, config
        self.a, self.cfg_orig = acesso, config.CONFIG_FILE
        self.tmp = Path(tempfile.mkdtemp()) / "configuracao.json"
        config.CONFIG_FILE = self.tmp
        self.json = json
        acesso.zerar_tentativas()
        acesso.arquivo_senhas().unlink(missing_ok=True)
        self.con = novo_banco()

    def tearDown(self):
        from lumeris import config
        config.CONFIG_FILE = self.cfg_orig
        self.a.zerar_tentativas()
        self.con.close()

    def test_hash_novo_conversao_e_minimo(self):
        a = self.a
        with self.assertRaises(ValueError):
            a.salvar_config(True, "1234")                                   # curta demais
        with self.assertRaises(ValueError):
            a.salvar_config(True, "operador123", "operador123")             # iguais
        a.salvar_config(True, "operador123", "Master2026x")
        self.assertNotIn("senha_rede_hash", self.tmp.read_text(encoding="utf-8"))          # B1: nada de senha no configuracao.json
        d = self.json.loads(a.arquivo_senhas().read_text(encoding="utf-8"))
        self.assertTrue(d["senha_rede_hash"].startswith("scrypt$") and d["senha_master_hash"].startswith("scrypt$"))
        self.assertTrue(self.json.loads(self.tmp.read_text(encoding="utf-8"))["acesso_rede"])
        self.assertNotEqual(a._hash("x" * 8), a._hash("x" * 8))             # sal aleatório
        self.assertEqual(a.login(self.con, "Master2026x", "10.0.0.5")[1], "master")
        self.assertEqual(a.login(self.con, "operador123", "10.0.0.5")[1], "operador")
        self.assertIsNone(a.login(self.con, "errada000", "10.0.0.5"))
        with self.assertRaises(ValueError):
            a.salvar_config(True, None, "operador123")                      # master igual à do operador já gravada
        # arquivo antigo (SHA-256 com sal fixo, senha curta): continua entrando, vira scrypt e pede troca
        self.tmp.write_text(self.json.dumps({"acesso_rede": True, "senha_rede_hash": a._hash_antigo("1234"),
                                             "senha_master_hash": a._hash_antigo("abcd")}), encoding="utf-8")
        self.assertTrue(a.info(8765, True)["operador_trocar"] and a.info(8765, True)["master_trocar"])
        self.assertEqual(a.login(self.con, "abcd", "10.0.0.5")[1], "master")
        self.assertEqual(self.json.loads(self.tmp.read_text(encoding="utf-8")), {"acesso_rede": True})   # senhas saíram de lá
        d = self.json.loads(a.arquivo_senhas().read_text(encoding="utf-8"))
        self.assertTrue(d["senha_master_hash"].startswith("scrypt$") and d["senha_master_fraca"])
        self.assertEqual(a.login(self.con, "abcd", "10.0.0.5")[1], "master")     # depois de convertida, a mesma senha entra
        self.assertTrue(a.info(8765, True)["master_trocar"])                     # mas segue pedindo troca (curta)
        a.salvar_config(True, None, "NovaMaster99")
        self.assertFalse(a.info(8765, True)["master_trocar"])
        # senha em texto (formato bem antigo) também é convertida e apagada do arquivo
        self.tmp.write_text(self.json.dumps({"acesso_rede": True, "senha_rede": "texto1"}), encoding="utf-8")
        self.assertEqual(a.login(self.con, "texto1", "10.0.0.6")[1], "operador")
        self.assertNotIn("senha_rede", self.json.loads(self.tmp.read_text(encoding="utf-8")))
        self.assertNotIn("senha_rede", self.json.loads(a.arquivo_senhas().read_text(encoding="utf-8")))

    def test_sessao_expira_parada_e_vencidas_sao_limpas(self):
        import datetime as dt
        a, con = self.a, self.con
        a.salvar_config(True, "operador123", "Master2026x")
        con.execute("DELETE FROM sessoes") if con.execute("SELECT 1 FROM sqlite_master WHERE name='sessoes'").fetchone() else None
        tok, papel = a.login(con, "Master2026x", "10.0.0.5")
        ck = f"{a.COOKIE}={tok}"
        self.assertEqual(a.papel_da_sessao(con, ck), "master")
        h = lambda **k: (dt.datetime.now() - dt.timedelta(**k)).isoformat(timespec="seconds")      # noqa: E731
        con.execute("UPDATE sessoes SET ultimo=?", (h(hours=1),)); con.commit()
        self.assertEqual(a.papel_da_sessao(con, ck), "master")                     # 1 h parada: vale e renova o último uso
        self.assertGreater(con.execute("SELECT ultimo FROM sessoes").fetchone()[0], h(minutes=1))
        con.execute("UPDATE sessoes SET ultimo=?", (h(hours=13),)); con.commit()
        self.assertIsNone(a.papel_da_sessao(con, ck))                              # 13 h parada: expirou
        self.assertEqual(con.execute("SELECT COUNT(*) FROM sessoes").fetchone()[0], 0)
        tok2, _ = a.login(con, "Master2026x", "10.0.0.5")
        con.execute("UPDATE sessoes SET criado=?, ultimo=?", (h(days=31), h(minutes=2))); con.commit()
        self.assertIsNone(a.papel_da_sessao(con, f"{a.COOKIE}={tok2}"))            # passou de 30 dias, mesmo em uso
        con.execute("INSERT INTO sessoes (token_hash, papel, criado, ip, ultimo) VALUES ('x','master',?,?,?)", (h(days=2), "1", h(days=2)))
        con.execute("INSERT INTO sessoes (token_hash, papel, criado, ip, ultimo) VALUES ('y','master',?,?,NULL)", (h(days=3), "1"))
        con.commit()
        a.login(con, "operador123", "10.0.0.6")                                    # entrar limpa as vencidas
        self.assertEqual([r[0] for r in con.execute("SELECT papel FROM sessoes")], ["operador"])

    def test_bloqueio_por_aparelho_e_geral(self):
        a = self.a
        for _ in range(a.ERROS_POR_IP - 1):
            a.registrar_erro("10.0.0.7")
        self.assertEqual(a.bloqueio("10.0.0.7"), 0)
        a.registrar_erro("10.0.0.7")
        self.assertGreater(a.bloqueio("10.0.0.7"), 14 * 60)                 # 5º erro: 15 minutos
        self.assertEqual(a.bloqueio("10.0.0.8"), 0)                          # outro aparelho segue livre
        a.registrar_acerto("10.0.0.8")
        for i in range(a.ERROS_GERAL):                                       # muitos erros de vários aparelhos: trava geral
            a.registrar_erro(f"10.1.{i}.1")
        self.assertGreater(a.bloqueio("10.0.0.9"), 9 * 60)

class SefazDistribuicao(unittest.TestCase):
    CH_A = "35261112345678000195550010000012341000012345"
    CH_B = "35261112345678000195550010000056781000056789"

    def setUp(self):
        import base64, gzip
        from lumeris import fiscal, sefaz, segredo
        self.f, self.s, self.con = fiscal, sefaz, novo_banco()
        for t in ("fiscal_empresas", "fiscal_recebidas", "fiscal_eventos", "fiscal_certificados", "fiscal_integracoes"):
            self.con.execute(f"DELETE FROM {t}")
        self.con.execute("DROP TABLE IF EXISTS fiscal_dist")
        cert = Path(tempfile.mkdtemp()) / "c.pfx"
        cert.write_bytes(b"x" * 600)
        self.con.execute("INSERT INTO fiscal_certificados (empresa, arquivo, valido_ate, senha_cifrada) VALUES ('LUMERIS', ?, '2099-01-01', ?)",
                         (str(cert), segredo.proteger("senha") if segredo.disponivel() else ""))
        self.con.commit()
        fiscal.salvar_empresa(self.con, "LUMERIS", {"cnpj": "11444777000161"})
        self.con.execute("INSERT INTO fiscal_integracoes (empresa, servico, provedor, ambiente, ativo) VALUES ('LUMERIS', 'recebimento', 'sefaz', 'producao', 1)")
        self.con.commit()
        z = lambda t: base64.b64encode(gzip.compress(t.encode())).decode()      # noqa: E731
        self.res_a = z(f'<resNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01"><chNFe>{self.CH_A}</chNFe><CNPJ>12345678000195</CNPJ>'
                       f'<xNome>FORNECEDOR SOLAR</xNome><dhEmi>2026-11-10T10:00:00-03:00</dhEmi><vNF>500.00</vNF><cSitNFe>1</cSitNFe></resNFe>')
        self.proc_b = z(Fiscal.XML.format(dest="11444777000161").replace("NFe35261112345678000195550010000012341000012345", "NFe" + self.CH_B))
        self.canc_b = z(f'<procEventoNFe xmlns="http://www.portalfiscal.inf.br/nfe"><evento><infEvento><chNFe>{self.CH_B}</chNFe><tpEvento>110111</tpEvento></infEvento></evento></procEventoNFe>')
        self.proc_a = z(Fiscal.XML.format(dest="11444777000161"))
        self.chamadas = []

    def tearDown(self):
        self.con.close()

    def ret(self, cstat, ult, maxn, docs=()):
        zips = "".join(f'<docZip NSU="{n:015d}" schema="{s}">{d}</docZip>' for n, s, d in docs)
        return (f'<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><retDistDFeInt xmlns="http://www.portalfiscal.inf.br/nfe">'
                f'<cStat>{cstat}</cStat><xMotivo>ok</xMotivo><ultNSU>{ult:015d}</ultNSU><maxNSU>{maxn:015d}</maxNSU>'
                f'{"<loteDistDFeInt>" + zips + "</loteDistDFeInt>" if zips else ""}</retDistDFeInt></soap:Body></soap:Envelope>')

    def test_11_uma_consulta_por_vez(self):
        if not __import__("lumeris.segredo", fromlist=["x"]).disponivel():
            self.skipTest("DPAPI só no Windows")
        import time
        chamadas = []

        def exe(servico, amb, doc, assinar):
            chamadas.append(servico); time.sleep(0.4)
            return self.ret(137, 0, 0)
        r = simultaneas(lambda c: self.s.distribuir(c, "LUMERIS", executar=exe))
        self.assertEqual(([x[1] for x in r], chamadas), ([None, None], ["dist"]), r)
        self.assertTrue(any("em andamento" in (x[0].get("mensagem") or "") for x in r))
        self.assertIsNone(self.con.execute("SELECT em_uso_ate FROM fiscal_dist WHERE empresa='LUMERIS'").fetchone()[0])   # reserva liberada

    def test_distribuicao_ciencia_xml_cancelamento_e_espera(self):
        if not __import__("lumeris.segredo", fromlist=["x"]).disponivel():
            self.skipTest("DPAPI só no Windows")
        s, f, con = self.s, self.f, self.con
        respostas = [self.ret(138, 3, 3, [(1, "resNFe_v1.01.xsd", self.res_a), (2, "procNFe_v4.00.xsd", self.proc_b), (3, "procEventoNFe_v1.00.xsd", self.canc_b)])]

        def exe(servico, amb, doc, assinar):
            self.chamadas.append((servico, amb, assinar, doc))
            if servico == "evento":
                self.assertIn(f'Id="ID210210{self.CH_A}01"', doc)
                return '<retEnvEvento xmlns="http://www.portalfiscal.inf.br/nfe"><cStat>128</cStat><retEvento><infEvento><cStat>135</cStat><xMotivo>Evento registrado</xMotivo></infEvento></retEvento></retEnvEvento>'
            return respostas.pop(0)
        r = s.distribuir(con, "LUMERIS", executar=exe)
        self.assertEqual((r["novas"], r["xmls"], r["ciencias"]), (2, 1, 1))
        self.assertIn("<ultNSU>000000000000000</ultNSU>", self.chamadas[0][3])
        self.assertEqual(self.chamadas[1][2], "infEvento")                      # ciência vai assinada
        self.assertEqual(self.chamadas[0][1], "producao")                       # ambiente vem da integração de recebimento
        rec = {x["chave"]: x for x in f.recebidas(con)}
        self.assertEqual((rec[self.CH_A]["situacao"], rec[self.CH_A]["manifestacao"], rec[self.CH_A]["numero"]), ("resumo", "ciencia", "1234"))
        self.assertEqual(rec[self.CH_B]["situacao"], "cancelada")
        self.assertTrue(r["aguardar_ate"])                                       # chegou ao fim: espera 1 hora
        self.assertEqual(s.distribuir(con, "LUMERIS", executar=exe)["novas"], 0)  # antes de 1 hora não consulta
        self.assertEqual(len(self.chamadas), 2)
        respostas.append(self.ret(138, 4, 4, [(4, "procNFe_v4.00.xsd", self.proc_a)]))   # depois da ciência vem o XML completo
        r2 = s.distribuir(con, "LUMERIS", executar=exe, forcar=True)
        self.assertIn("<ultNSU>000000000000003</ultNSU>", self.chamadas[-1][3])
        a = {x["chave"]: x for x in f.recebidas(con)}[self.CH_A]
        self.assertEqual((a["situacao"], a["valor"], len(a["dados"]["duplicatas"]), r2["novas"]), ("completa", 500, 2, 0))
        respostas.append(self.ret(656, 4, 4))
        self.assertIn("bloqueou", s.distribuir(con, "LUMERIS", executar=exe, forcar=True)["mensagem"])
        st = '<retConsStatServ xmlns="http://www.portalfiscal.inf.br/nfe"><cStat>107</cStat><xMotivo>Servico em Operacao</xMotivo></retConsStatServ>'
        self.assertTrue(s.testar(con, "LUMERIS", executar=lambda *a: st)["ok"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
