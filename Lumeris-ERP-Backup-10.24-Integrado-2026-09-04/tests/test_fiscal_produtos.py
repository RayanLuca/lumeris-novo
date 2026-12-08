"""Produtos da NF-e e regras fiscais por NCM (17/11/2026). Execute:  python tests/test_fiscal_produtos.py"""
import base64
import io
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

from lumeris import db, estoque, fiscal  # noqa: E402
from lumeris import fiscal_produtos as fp  # noqa: E402

TOM = {"nome": "Cliente", "cpf_cnpj": "529.982.247-25", "logradouro": "R", "numero": "1", "bairro": "B", "cep": "18150000",
       "cod_municipio": "3519709", "uf": "SP", "ind_ie": "9"}


class ProdutosRegras(unittest.TestCase):
    def setUp(self):
        self.con = con = db.connect()
        db.init_db(con)
        for t in ("fiscal_produtos", "fiscal_regras", "fiscal_notas", "estoque_saidas", "estoque_entradas", "estoque_itens", "fiscal_recebidas"):
            con.execute(f"DELETE FROM {t}")
        con.commit()
        fp._CACHE["chave"] = None
        fiscal.modelos(con)                                   # preenche o cadastro das empresas (CNPJ, endereço…)
        fiscal.salvar_empresa(con, "ILUMINAR", {"cnae": "3321000"})
        self.cabo = estoque.salvar_item(con, {"codigo": "C1", "nome": "CABO FLEX 2,5MM VERMELHO", "categoria": "ELETRICA", "saldo_inicial": 100, "custo_inicial": 2})
        self.canal = estoque.salvar_item(con, {"codigo": "C2", "nome": "CANALETA RECORTE ABERTO 50X50", "categoria": "ELETRICA", "saldo_inicial": 10, "custo_inicial": 30})
        estoque.salvar_item(con, {"nome": "CAMISA", "categoria": "UNIFORME", "saldo_inicial": 1})

    def tearDown(self):
        self.con.close()

    def nota(self, emp, itens):
        return {"empresa": emp, "tipo": "NFE", "tomador": TOM, "servico": {"operacao": "venda"}, "itens": itens}

    def test_regra_por_ncm_excecao_do_produto_e_padrao_da_empresa(self):
        con = self.con
        fp.salvar_produto(con, [self.cabo, self.canal], {"ncm": "85444900"}, parcial=True)        # edição de vários
        fp.salvar_produto(con, [self.canal], {"ncm": "39162000", "cest": "1000500"}, parcial=True)
        fp.salvar_regra(con, {"empresa": "ILUMINAR", "ncm": "8544", "nome": "Cabos", "dados": {"cst": "00", "aliq_icms": 18}})
        fp.salvar_regra(con, {"empresa": "ILUMINAR", "ncm": "85444900", "dados": {"pis_cst": "04"}})     # prefixo mais longo ganha
        p = {x["id"]: x for x in fp.produtos(con)["produtos"]}
        self.assertEqual(len(p), 2)                                           # só categorias vendáveis
        r = p[self.cabo]["regra"]["ILUMINAR"]
        self.assertEqual((r["valores"]["cst"], r["valores"]["pis_cst"], r["valores"]["cofins_cst"], r["pendencias"]), ("00", "04", "01", []))
        self.assertEqual((r["fonte"]["pis_cst"], r["fonte"]["cofins_cst"]), ("NCM 85444900", "empresa"))
        # sem regra para o NCM 3916: falta o CST; exceção no produto resolve; CST 60 (ST) exige CEST (já tem)
        self.assertEqual(p[self.canal]["regra"]["ILUMINAR"]["pendencias"], ["CST do ICMS"])
        fp.salvar_produto(con, [self.canal], {"ncm": "39162000", "cest": "1000500", "empresas": {"ILUMINAR": {"cst": "60", "cfop_dentro": "5405"}}})
        r = fp.regra_do_item(con, self.canal, "ILUMINAR")
        self.assertEqual((r["valores"]["cst"], r["valores"]["cfop_dentro"], r["fonte"]["cst"], r["pendencias"]), ("60", "5405", "produto", []))
        # salvar um produto completo (parcial=False) com campo vazio apaga o dado
        fp.salvar_produto(con, [self.canal], {"ncm": "39162000", "cest": "", "empresas": {"ILUMINAR": {"cst": "60"}}})
        self.assertIn("CEST (obrigatório com substituição tributária)", fp.regra_do_item(con, self.canal, "ILUMINAR")["pendencias"])
        # Lumeris (Simples) não herda a regra da Iluminar e exige CSOSN
        self.assertEqual(fp.regra_do_item(con, self.cabo, "LUMERIS")["pendencias"], ["CSOSN do ICMS"])
        with self.assertRaises(ValueError):
            fp.salvar_produto(con, [self.cabo], {"empresas": {"LUMERIS": {"cst": "00"}}}, parcial=True)
        with self.assertRaises(ValueError):
            fp.salvar_produto(con, [self.cabo], {"empresas": {"ILUMINAR": {"cfop_dentro": "6102"}}}, parcial=True)
        with self.assertRaises(ValueError):
            fp.salvar_regra(con, {"empresa": "ILUMINAR", "ncm": "8544", "dados": {"cst": "40"}})        # NCM repetido

    def test_nfe_bloqueia_sem_regra_e_libera_com_regra(self):
        con = self.con
        item = {"item_id": self.cabo, "descricao": "CABO", "ncm": "85444900", "cfop": "5102", "cst": "00", "qtd": 1, "v_unit": 10, "aliq_icms": 18}
        e = fiscal.validar(con, self.nota("ILUMINAR", [item]))["erros"]
        self.assertTrue(any("sem regra fiscal completa da Iluminar" in x and "NCM" in x for x in e))
        fp.salvar_produto(con, [self.cabo], {"ncm": "85444900"}, parcial=True)
        fp.salvar_regra(con, {"empresa": "ILUMINAR", "ncm": "8544", "dados": {"cst": "00", "aliq_icms": 18}})
        v = fiscal.validar(con, self.nota("ILUMINAR", [item]))
        self.assertEqual(v["erros"], [])
        v = fiscal.validar(con, self.nota("ILUMINAR", [{**item, "cst": "40"}]))           # nota diferente do cadastro: só avisa
        self.assertTrue(any("diferente do cadastro" in a for a in v["avisos"]))
        # salvar a nota não troca a regra já cadastrada
        fiscal.salvar_nota(con, self.nota("ILUMINAR", [{**item, "ncm": "85444200"}]))
        self.assertEqual(fp.regra_do_item(con, self.cabo, "ILUMINAR")["valores"]["ncm"], "85444900")
        # item digitado à mão (sem produto do estoque) segue as regras de antes
        self.assertEqual(fiscal.validar(con, self.nota("ILUMINAR", [{**item, "item_id": None}]))["erros"], [])

    def test_planilha_ida_e_volta(self):
        from openpyxl import load_workbook
        con = self.con
        fp.salvar_produto(con, [self.cabo], {"ncm": "85444900"}, parcial=True)
        wb = load_workbook(io.BytesIO(fp.planilha(con)))
        self.assertEqual(wb.sheetnames, ["Instruções", "Regras por NCM", "Produtos"])
        wr, wp = wb["Regras por NCM"], wb["Produtos"]
        self.assertEqual([(c.value) for c in wr[2]][:2], ["Iluminar", "85444900"])          # NCM dos produtos já listado
        wr.cell(row=2, column=4).value = 0                       # CST 00 que o Excel transformou em número
        wr.cell(row=2, column=5).value = 18
        linha = next(r for r in wp.iter_rows(min_row=2) if r[0].value == self.canal)
        linha[4].value = 39162000.0                               # NCM como número
        linha[5].value = 1000500
        linha[10 + len(fp.COLS_REGRA)].value = 500                                 # Lumeris CSOSN 500 (exceção do produto)
        buf = io.BytesIO()
        wb.save(buf)
        r = fp.importar_planilha(con, base64.b64encode(buf.getvalue()).decode())
        self.assertTrue(r["ok"], r)
        self.assertEqual(fp.regra_do_item(con, self.cabo, "ILUMINAR")["pendencias"], [])
        rc = fp.regra_do_item(con, self.canal, "LUMERIS")
        self.assertEqual((rc["valores"]["ncm"], rc["valores"]["cest"], rc["valores"]["cst"], rc["pendencias"]), ("39162000", "1000500", "500", []))
        # erro em qualquer linha: nada é gravado
        linha[4].value = "123"
        wr.cell(row=2, column=4).value = "40"
        buf = io.BytesIO()
        wb.save(buf)
        r = fp.importar_planilha(con, base64.b64encode(buf.getvalue()).decode())
        self.assertFalse(r["ok"])
        self.assertTrue(any("NCM deve ter 8 dígitos" in e for e in r["erros"]))
        self.assertEqual(fp.regras(con, "ILUMINAR")[0]["dados"]["cst"], "00")
        with self.assertRaises(ValueError):
            fp.importar_planilha(con, base64.b64encode(b"nao e xlsx").decode())

    def test_sugestao_vem_da_nota_de_compra(self):
        con = self.con
        xml = Path(tempfile.mkdtemp()) / "n.xml"
        xml.write_text('<NFe><det nItem="1"><prod><cEAN>7893401265542</cEAN><xProd>CANAL RECORTE ABERTO 50X50 2M</xProd><NCM>39162000</NCM>'
                       '<CEST>1000500</CEST><CFOP>5405</CFOP></prod><imposto><ICMS><ICMS60><orig>0</orig><CST>60</CST></ICMS60></ICMS></imposto></det></NFe>',
                       encoding="utf-8")
        dados = {"itens": [{"n": 1, "descricao": "CANAL RECORTE ABERTO 50X50 2M STECK", "ncm": "39162000", "cfop": "5405", "v_unit": 30.53, "custo_unit": 28.4}]}
        con.execute("INSERT INTO fiscal_recebidas (empresa, tipo, chave, numero, emissao, emitente, valor, xml_path, dados) VALUES "
                    "('ILUMINAR','NFE','1','000262878','2026-08-01','FERRARI',305.3,?,?)", (str(xml), fiscal._js(dados)))
        con.execute("INSERT INTO estoque_entradas (data, fornecedor, nf, item_id, qtd, preco_unit) VALUES ('2026-08-02','Ferrari','262878',?,10,28.40)", (self.canal,))
        con.commit()
        s = fp.sugestoes(con)[self.canal]
        self.assertEqual((s["ncm"], s["cest"], s["gtin"], s["cst_compra"], s["st"], s["confianca"]), ("39162000", "1000500", "7893401265542", "60", True, "nota"))
        self.assertEqual(fp.sugestao_regra(s, True)["empresa"], {"cst": "500", "cfop_dentro": "5405", "cfop_fora": "6404"})
        self.assertNotIn(self.cabo, fp.sugestoes(con))
        self.assertIsNone(fp.st_retido_compra(con, self.canal))           # CST 60 sem valores retidos na compra → zero

    def test_st_retido_vem_da_nota_de_compra(self):
        from lumeris import nfe_emissao as ne
        con = self.con
        xml = Path(tempfile.mkdtemp()) / "st.xml"
        xml.write_text('<NFe><det nItem="1"><prod><xProd>CANAL 50X50</xProd><NCM>39162000</NCM><CFOP>5401</CFOP><qCom>10.0000</qCom></prod>'
                       '<imposto><ICMS><ICMS10><orig>0</orig><CST>10</CST><vBC>300.00</vBC><pICMS>18.00</pICMS><vICMS>54.00</vICMS>'
                       '<vBCST>400.00</vBCST><pICMSST>18.00</pICMSST><vICMSST>18.00</vICMSST></ICMS10></ICMS></imposto></det></NFe>', encoding="utf-8")
        dados = {"itens": [{"n": 1, "descricao": "CANAL 50X50", "ncm": "39162000", "cfop": "5401", "v_unit": 30.0, "custo_unit": 31.8}]}
        con.execute("INSERT INTO fiscal_recebidas (empresa, tipo, chave, numero, emissao, emitente, valor, xml_path, dados) VALUES "
                    "('ILUMINAR','NFE','2','000000777','2026-09-01','FORN',300,?,?)", (str(xml), fiscal._js(dados)))
        con.execute("INSERT INTO estoque_entradas (data, fornecedor, nf, item_id, qtd, preco_unit) VALUES ('2026-09-02','Forn','777',?,10,30.00)", (self.canal,))
        con.commit()
        r = fp.st_retido_compra(con, self.canal)
        self.assertEqual((round(r["v_bc_st_ret"], 2), r["p_st"], round(r["v_icms_substituto"], 2), round(r["v_icms_st_ret"], 2)), (40.0, 18.0, 5.4, 1.8))
        contrib = {**TOM, "cpf_cnpj": "45.563.388/0001-77", "ind_ie": "1", "ie": "798647982119"}
        it = {"item_id": self.canal, "descricao": "CANAL", "ncm": "39162000", "cest": "1000500", "cfop": "5405", "cst": "60", "qtd": 3, "v_unit": 50}
        n = {"id": 3, "empresa": "ILUMINAR", "tipo": "NFE", "tomador": contrib, "servico": {"operacao": "venda"}, "itens": [it]}
        _, x = ne.montar(con, n, fiscal.empresa_cfg(con, "ILUMINAR"), 50, "1", "homologacao")
        self.assertIn("<CST>60</CST><vBCSTRet>120.00</vBCSTRet><pST>18.0000</pST><vICMSSubstituto>16.20</vICMSSubstituto>"
                      "<vICMSSTRet>5.40</vICMSSTRet></ICMS60>", x)
        _, x = ne.montar(con, {**n, "tomador": TOM}, fiscal.empresa_cfg(con, "ILUMINAR"), 51, "1", "homologacao")
        self.assertIn("<ICMS60><orig>0</orig><CST>60</CST></ICMS60>", x)    # consumidor final: sem o grupo

    def test_xml_da_nfe_leva_cest_gtin_st_e_pis_do_produto(self):
        from lumeris import nfe_emissao as ne
        icms, bc, v = ne._icms({"cst": "60", "origem": "0", "qtd": 1, "v_unit": 10}, False)
        self.assertEqual((icms, bc, v), ("<ICMS60><orig>0</orig><CST>60</CST></ICMS60>", 0.0, 0.0))
        self.assertIn("<CSOSN>500</CSOSN>", ne._icms({"cst": "500", "qtd": 1, "v_unit": 10}, True)[0])
        cfg = fiscal.empresa_cfg(self.con, "ILUMINAR")
        n = {"id": 1, "empresa": "ILUMINAR", "tipo": "NFE", "tomador": TOM, "servico": {"operacao": "venda"},
             "itens": [{"descricao": "CANAL", "ncm": "39162000", "cest": "1000500", "gtin": "7893401265542", "cfop": "5405", "cst": "60",
                        "qtd": 2, "v_unit": 50, "pis_cst": "04", "cofins_cst": "04"},
                       {"descricao": "CABO", "ncm": "85444900", "cfop": "5102", "cst": "00", "aliq_icms": 18, "qtd": 1, "v_unit": 100}]}
        _, x = ne.montar(self.con, n, cfg, 30, "1", "homologacao")
        self.assertIn("<NCM>39162000</NCM><CEST>1000500</CEST><CFOP>5405</CFOP>", x)
        self.assertIn("<cEAN>7893401265542</cEAN>", x)
        self.assertIn("<PISNT><CST>04</CST></PISNT>", x)                     # produto monofásico
        self.assertIn("<PISAliq><CST>01</CST><vBC>100.00</vBC><pPIS>1.6500</pPIS>", x)  # padrão da empresa no outro item
        # reforma tributária: regime normal leva IBS/CBS em todo item (SEFAZ-SP rejeita 1115 sem ele) — autorizado em homologação 17/11/2026
        self.assertEqual(x.count("<IBSCBS><CST>000</CST><cClassTrib>000001</cClassTrib>"), 2)
        self.assertIn("<gCBS><pCBS>0.9000</pCBS><vCBS>0.90</vCBS></gCBS>", x)        # CABO: base 100,00
        self.assertIn("<IBSCBSTot><vBCIBSCBS>200.00</vBCIBSCBS>", x)
        x_sn = ne.montar(self.con, {**n, "empresa": "LUMERIS", "itens": [{**it, "cst": "102"} for it in n["itens"]]},
                         fiscal.empresa_cfg(self.con, "LUMERIS"), 31, "1", "homologacao")[1]
        self.assertNotIn("IBSCBS", x_sn)                                                # Simples: ainda não exigido em 2026

    def test_csosn_101_usa_o_credito_da_empresa_e_escreve_o_texto(self):
        from lumeris import nfe_emissao as ne
        contrib = {**TOM, "cpf_cnpj": "45.563.388/0001-77", "ind_ie": "1", "ie": "798647982119"}
        n = {"id": 2, "empresa": "LUMERIS", "tipo": "NFE", "tomador": contrib, "servico": {"operacao": "venda"},
             "info_adicional": "DOCUMENTO EMITIDO POR ME OU EPP OPTANTE PELO SIMPLES NACIONAL.",
             "itens": [{"descricao": "CABO", "ncm": "85444900", "cfop": "5102", "cst": "101", "qtd": 2, "v_unit": 500},
                       {"descricao": "MODULO", "ncm": "85414300", "cfop": "5102", "cst": "400", "qtd": 1, "v_unit": 800}]}
        self.assertTrue(any("crédito do Simples" in e for e in fiscal.validar(self.con, n)["erros"]))
        with self.assertRaises(ValueError):
            ne.montar(self.con, n, fiscal.empresa_cfg(self.con, "LUMERIS"), 40, "1", "homologacao")
        fiscal.salvar_empresa(self.con, "LUMERIS", {"nfe_p_cred_sn": "1.25"})
        self.assertFalse(any("crédito do Simples" in e for e in fiscal.validar(self.con, n)["erros"]))
        _, x = ne.montar(self.con, n, fiscal.empresa_cfg(self.con, "LUMERIS"), 40, "1", "homologacao")
        self.assertIn("<ICMSSN101><orig>0</orig><CSOSN>101</CSOSN><pCredSN>1.2500</pCredSN><vCredICMSSN>12.50</vCredICMSSN></ICMSSN101>", x)
        self.assertIn("<ICMSSN102><orig>0</orig><CSOSN>400</CSOSN></ICMSSN102>", x)
        self.assertIn("SIMPLES NACIONAL. PRODUTO ISENTO DE ICMS CONFORME ARTIGO 30 DO ANEXO I", x)       # módulo 400: texto pelo artigo
        self.assertIn("101/1997. PERMITE O APROVEITAMENTO DO CREDITO DE ICMS NO VALOR DE R$ 12,50; "
                      "CORRESPONDENTE A ALIQUOTA DE 1,25%, NOS TERMOS DO ART. 23 DA LEI COMPLEMENTAR 123/2006.", x)
        self.assertIn("<vICMS>0.00</vICMS>", x)                                          # sem destaque de ICMS
        # cliente não contribuinte (CPF): SEFAZ rejeita 101 (600) → sai 102, sem crédito nem texto
        nf = {**n, "tomador": TOM}
        self.assertTrue(any("sai como CSOSN 102" in a for a in fiscal.validar(self.con, nf)["avisos"]))
        _, x = ne.montar(self.con, nf, fiscal.empresa_cfg(self.con, "LUMERIS"), 41, "1", "homologacao")
        self.assertIn("<ICMSSN102><orig>0</orig><CSOSN>102</CSOSN></ICMSSN102>", x)
        self.assertNotIn("CSOSN>101", x)
        self.assertNotIn("APROVEITAMENTO", x)


class PlanilhaNotas(unittest.TestCase):
    def test_uma_aba_por_empresa_e_tipo_com_total_das_emitidas(self):
        import io
        from openpyxl import load_workbook
        con = db.connect(); db.init_db(con)
        con.execute("DELETE FROM fiscal_notas"); con.commit()
        for numero, tipo, status, valor in (("12", "NFSE", "autorizada", 1000), ("13", "NFSE", "cancelada", 500), ("7", "NFE", "autorizada", 300)):
            nid = fiscal.salvar_nota(con, {"empresa": "ILUMINAR", "tipo": tipo, "tomador": {**TOM, "municipio": "Ibiúna"},
                                           "servico": {"valor": valor, "descricao": "x"}, "itens": [{"qtd": 1, "v_unit": valor}] if tipo == "NFE" else []})
            con.execute("UPDATE fiscal_notas SET status=?, numero=?, data_emissao='2026-11-10' WHERE id=?", (status, numero, nid))
        con.execute("UPDATE fiscal_notas SET data_emissao='2026-10-30' WHERE numero='7'")       # outro mês: fica de fora
        con.commit()
        wb = load_workbook(io.BytesIO(fiscal.planilha_notas(con, "2026-11")))
        # 25/11/2026: uma aba por empresa, coluna TIPO NF (Serviço/Produto) e link do PDF antes do NF
        self.assertEqual(wb.sheetnames, ["Iluminar", "Lumeris"])
        ws = wb["Iluminar"]
        linhas = [r for r in ws.iter_rows(values_only=True) if any(v not in (None, "") for v in r)]
        self.assertEqual(linhas[0], ("Nº NF", "DATA", "FORNECEDOR", "CIDADE", "ESTADO", "TIPO NF", "CNPJ/CPF CLIENTE", "VALOR", "IE / MN", "STATUS", "PDF", "NF"))
        self.assertEqual(linhas[1][:10], (12, "10/11/2026", "Cliente", "Ibiúna", "SP", "Serviço", "529.982.247-25", 1000, None, "Emitida"))
        self.assertEqual(linhas[2][9], "Cancelada")
        self.assertEqual(linhas[-1][6:8], ("TOTAL EMITIDO", 1000))                      # cancelada fora do total
        self.assertIn("Nenhuma nota", [r for r in wb["Lumeris"].iter_rows(values_only=True)][1][2])


class BackupXmlFiscais(unittest.TestCase):
    def test_backup_leva_xml_das_notas_e_nunca_o_certificado(self):
        from lumeris import config
        base = config.db_path().parent / "fiscal"
        (base / "emitidas" / "lumeris").mkdir(parents=True, exist_ok=True)
        (base / "certificados").mkdir(parents=True, exist_ok=True)
        (base / "emitidas" / "lumeris" / "nfe_1.xml").write_text("<nfeProc/>", encoding="utf-8")
        (base / "certificados" / "LUMERIS.pfx").write_bytes(b"segredo")
        con = db.connect(); db.init_db(con)
        destino = db.make_backup(con, "teste").parent
        self.assertTrue((destino / "xml_fiscais" / "emitidas" / "lumeris" / "nfe_1.xml").exists())
        self.assertFalse(any(destino.rglob("*.pfx")))
        self.assertEqual(db.espelhar_xml_fiscais(destino), 0)                 # já copiado: não copia de novo


class IcmsInterestadual(unittest.TestCase):
    def test_aliquotas(self):
        a = fp.aliq_icms_operacao
        self.assertEqual((a(18, "SP", "SP", "0"), a(18, "SP", "PR", "0"), a(18, "SP", "BA", "0"), a(18, "SP", "ES", "0"),
                          a(18, "SP", "MG", "2"), a(18, "SP", None, "0")), (18, 12, 7, 7, 4, 18))


class TestarSefaz(unittest.TestCase):
    def test_quatro_consultas_cada_uma_com_seu_resultado(self):
        from lumeris import sefaz
        con = db.connect()
        db.init_db(con)
        orig = sefaz._credenciais
        sefaz._credenciais = lambda con, emp: ({}, "1", "a.pfx", "x") if emp == "ILUMINAR" else (_ for _ in ()).throw(ValueError("Falta o certificado A1."))

        def exe(servico, amb, doc, assinar):
            self.assertEqual(servico, "status_sp")
            if amb == "homologacao":
                return '<!DOCTYPE HTML PUBLIC "x"><HTML><HEAD><TITLE>Service Unavailable</TITLE></HEAD></HTML>'
            return ('<retConsStatServ xmlns="http://www.portalfiscal.inf.br/nfe"><tpAmb>1</tpAmb><cStat>107</cStat>'
                    '<xMotivo>Servico em Operacao</xMotivo><tMed>1</tMed></retConsStatServ>')
        try:
            r = {(x["empresa"], x["ambiente"]): x for x in sefaz.status_geral(con, executar=exe)["resultados"]}
        finally:
            sefaz._credenciais = orig
        self.assertEqual((r[("ILUMINAR", "producao")]["situacao"], r[("ILUMINAR", "producao")]["cStat"]), ("no_ar", "107"))
        self.assertEqual(r[("ILUMINAR", "homologacao")]["situacao"], "fora_do_ar")
        self.assertEqual({r[("LUMERIS", a)]["situacao"] for a in ("homologacao", "producao")}, {"certificado"})
        con.close()


class ClienteDoProjeto(unittest.TestCase):
    """Destinatário automático ao escolher o projeto (centro de custo) na nota."""

    def test_fontes_em_ordem(self):
        from lumeris import fiscal_cadastros as fc
        con = db.connect()
        db.init_db(con)
        for t in ("fiscal_notas", "fiscal_tomadores", "instalacao"):
            con.execute(f"DELETE FROM {t}")
        pid = con.execute("INSERT INTO instalacao (id_projeto, cliente, empresa) VALUES ('IE 1194-04-26', 'José da Silva (Hibrido)', 'ILUMINAR')").lastrowid
        con.commit()
        r = fiscal.cliente_do_projeto(con, "instalacao", pid)
        self.assertEqual((r["fonte"], r["tomador"]), ("projeto", {"nome": "José da Silva"}))
        fc._guardar_tomador(con, {"nome": "JOSE DA SILVA", "cpf_cnpj": "529.982.247-25", "cep": "18150000", "uf": "SP"})
        r = fiscal.cliente_do_projeto(con, "instalacao", pid)                 # mesmo nome, sem acento/maiúscula
        self.assertEqual((r["fonte"], r["tomador"]["cpf_cnpj"], r["tomador"]["cep"]), ("clientes", "52998224725", "18150000"))
        fiscal.salvar_nota(con, {"empresa": "ILUMINAR", "tipo": "NFSE", "vinc_tab": "instalacao", "vinc_ref": pid,
                                 "tomador": {"nome": "José da Silva", "cpf_cnpj": "111.444.777-35", "bairro": "Centro"}, "servico": {}})
        r = fiscal.cliente_do_projeto(con, "instalacao", pid)
        self.assertEqual((r["fonte"], r["tomador"]["cpf_cnpj"]), ("nota", "111.444.777-35"))
        try:                                                                  # o ERP, quando ligado, vem primeiro
            fc.CADASTRO_CLIENTES_ERP = lambda con, tab, ref, nome: {"nome": nome.upper(), "cpf_cnpj": "00000000000191", "lixo": 1}
            r = fiscal.cliente_do_projeto(con, "instalacao", pid)
            self.assertEqual((r["fonte"], r["tomador"]), ("erp", {"nome": "JOSÉ DA SILVA", "cpf_cnpj": "00000000000191"}))
            fc.CADASTRO_CLIENTES_ERP = lambda *a: 1 / 0                        # ERP com erro: cai para as outras fontes
            self.assertEqual(fiscal.cliente_do_projeto(con, "instalacao", pid)["fonte"], "nota")
        finally:
            fc.CADASTRO_CLIENTES_ERP = None
        with self.assertRaises(ValueError):
            fiscal.cliente_do_projeto(con, "custos", pid)
        con.close()


if __name__ == "__main__":
    unittest.main(verbosity=1)
