"""IBS/CBS a partir de 2027 (Fase 1, 19/11/2026): alíquotas por ano, imposto por fora, PIS/COFINS extintos, Simples no
DAS na NF-e (NT 2026.005) e indFinal da NFS-e. Execute:  python tests/test_reforma_2027.py"""
import datetime as dt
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

from lumeris import db, fiscal  # noqa: E402
from lumeris import fiscal_regras as fr  # noqa: E402
from lumeris import nfe_emissao as ne  # noqa: E402
from lumeris import nfse_nacional as nn  # noqa: E402

D26, D27 = dt.date(2026, 11, 20), dt.date(2027, 1, 10)
A27 = dt.datetime(2027, 1, 10, 10, 0, tzinfo=dt.timezone(dt.timedelta(hours=-3)))
TOM = {"nome": "Cliente", "cpf_cnpj": "529.982.247-25", "logradouro": "R", "numero": "1", "bairro": "B", "cep": "18150000",
       "cod_municipio": "3519709", "uf": "SP", "ind_ie": "9"}
PJ = {**TOM, "cpf_cnpj": "45.563.388/0001-77"}
CABO = {"descricao": "CABO", "ncm": "85444900", "cfop": "5102", "cst": "00", "aliq_icms": 18, "qtd": 1, "v_unit": 1000}


class Aliquotas(unittest.TestCase):
    def test_por_ano_e_regime(self):
        reg, sn = {"crt": "3"}, {"crt": "1"}
        a = fr.aliquotas_ibs_cbs(reg, D26)
        self.assertEqual((a["cbs"], a["ibs_uf"], a["ibs_mun"], a["teste"], a["cobrado"], a["pis_cofins"]), (0.9, 0.1, 0.0, True, False, True))
        a = fr.aliquotas_ibs_cbs(reg, D27)                        # sem resolução do Senado: 11,2% provisória
        self.assertEqual((a["cbs"], a["ibs_uf"], a["ibs_mun"], a["cobrado"], a["provisoria"], a["pis_cofins"]),
                         (11.2, 0.05, 0.05, True, True, False))
        a = fr.aliquotas_ibs_cbs({**reg, "cbs_pct_2027": "11.3"}, D27)
        self.assertEqual((a["cbs"], a["provisoria"]), (11.3, False))
        a = fr.aliquotas_ibs_cbs({**sn, "sn_p_cbs": "2.1", "sn_p_ibs": "0.02"}, D27)
        self.assertEqual((a["simples_das"], a["cobrado"], a["sn_cbs"], a["sn_ibs"]), (True, False, 2.1, 0.02))
        a = fr.aliquotas_ibs_cbs({**sn, "ibs_cbs_por_fora": "1"}, D27)
        self.assertEqual((a["simples_das"], a["cobrado"]), (False, True))
        self.assertFalse(fr.aliquotas_ibs_cbs(sn, D26)["simples_das"])         # 2026: Simples sem IBS/CBS


class Calculo(unittest.TestCase):
    def test_nfe_regime_normal_2027_por_fora(self):
        n = {"tipo": "NFE", "itens": [CABO], "servico": {"frete": 100}}
        v = fr.calcular(n, {"crt": "3"}, D27)
        # ICMS 18% sobre 1000 + frete 100 = 198 (23/11/2026: frete na base do ICMS, LC 87 art. 13 §1º II b)
        # base IBS/CBS = 1100 − ICMS 198 (PIS/COFINS zerados) = 902; CBS 11,2% = 101,02; IBS 0,1% = 0,90
        self.assertEqual((v["icms"], v["base_ibs_cbs"], v["cbs"], v["ibs"], v["vnf"], v["total"]), (198.0, 902.0, 101.02, 0.9, 1100.0, 1201.92))
        self.assertTrue(v["ibs_cbs_cobrado"] and v["cbs_provisoria"])
        v26 = fr.calcular(n, {"crt": "3"}, D26)                     # 2026: só destaque, total = valor da nota
        self.assertEqual((v26["base_ibs_cbs"], v26["cbs"], v26["total"], v26["ibs_cbs_por_fora"]), (1100.0, 9.9, 1100.0, 0.0))

    def test_nfe_simples_no_das_nao_cobra_cbs(self):
        v = fr.calcular({"tipo": "NFE", "itens": [{**CABO, "cst": "102"}]}, {"crt": "1", "sn_p_cbs": 2, "sn_p_ibs": 0.02}, D27)
        self.assertEqual((v["cbs"], v["ibs"], v["total"], v["sn_cbs"], v["sn_ibs"]), (0.0, 0.0, 1000.0, 20.0, 0.2))

    def test_nfse_iluminar_2027_sem_pis_cofins_e_com_cbs_por_fora(self):
        fz = dict(fr.MODELOS_INICIAIS[1]["dados"])                  # NFS-e Sorocaba: ISS 5%, PIS/COFINS próprios, base líquida
        n = {"tipo": "NFSE", "servico": {"valor": 10000, "fiscal": fz,
                                         "retencoes": {"pis": 0.65, "cofins": 3.0, "csll": 1.0, "irrf": 1.5}}}
        v = fr.calcular(n, {"crt": "3"}, D27)
        self.assertEqual((v["pis_proprio"], v["cofins_proprio"], v["base_ibs_cbs"]), (0.0, 0.0, 9500.0))
        self.assertEqual(set(v["retencoes"]), {"csll", "irrf"})                 # retenção de PIS/COFINS acaba
        self.assertEqual((v["cbs"], v["ibs"], v["total"]), (1064.0, 9.5, 11073.5))
        self.assertEqual(v["liquido"], round(10000 - 100 - 150 + 1073.5, 2))
        v26 = fr.calcular(n, {"crt": "3"}, D26)                     # 2026 como antes
        self.assertEqual((v26["pis_proprio"], v26["cofins_proprio"], v26["total"]), (165.0, 760.0, 10000.0))
        self.assertEqual(set(v26["retencoes"]), {"pis", "cofins", "csll", "irrf"})


class Xml(unittest.TestCase):
    def setUp(self):
        self.con = con = db.connect()
        db.init_db(con)
        con.execute("DELETE FROM fiscal_empresas")         # na suíte o banco é compartilhado: outro teste liga "por fora"
        con.commit()
        fiscal.modelos(con)

    def tearDown(self):
        self.con.close()

    def nota(self, emp, itens, tom=TOM):
        return {"id": 1, "empresa": emp, "tipo": "NFE", "tomador": tom, "servico": {"operacao": "venda",
                "parcelas": [{"vencimento": "2027-02-10", "valor": 1}]}, "itens": itens}

    def test_nfe_iluminar_2027(self):
        cfg = fiscal.empresa_cfg(self.con, "ILUMINAR")
        _, x = ne.montar(self.con, self.nota("ILUMINAR", [CABO]), cfg, 900, "1", "homologacao", agora=A27)
        self.assertIn("<PISNT><CST>08</CST></PISNT>", x)                        # grupo obrigatório (745), zerado
        self.assertIn("<COFINSNT><CST>08</CST></COFINSNT>", x)
        self.assertIn("<gIBSCBS><vBC>820.00</vBC><gIBSUF><pIBSUF>0.0500</pIBSUF><vIBSUF>0.41</vIBSUF></gIBSUF>"
                      "<gIBSMun><pIBSMun>0.0500</pIBSMun><vIBSMun>0.41</vIBSMun></gIBSMun><vIBS>0.82</vIBS>"
                      "<gCBS><pCBS>11.2000</pCBS><vCBS>91.84</vCBS></gCBS></gIBSCBS>", x)
        self.assertIn("<vItem>1092.66</vItem></det>", x)
        self.assertIn("<vNF>1000.00</vNF></ICMSTot>", x)                         # vNF tradicional não soma IBS/CBS
        self.assertIn("<vIBSMun>0.41</vIBSMun></gIBSMun><vIBS>0.82</vIBS>", x)
        self.assertIn("</IBSCBSTot><vNFTot>1092.66</vNFTot></total>", x)
        self.assertIn("<vOrig>1092.66</vOrig>", x)                              # fatura e pagamento cobram com o imposto
        self.assertIn("<vPag>1092.66</vPag>", x)
        self.assertNotIn("tpRegimeIBSCBS", x)

    def test_nfe_iluminar_2026_igual_a_antes(self):
        cfg = fiscal.empresa_cfg(self.con, "ILUMINAR")
        _, x = ne.montar(self.con, self.nota("ILUMINAR", [CABO]), cfg, 900, "1", "homologacao")
        self.assertIn("<PISAliq><CST>01</CST>", x)
        self.assertIn("<gIBSCBS><vBC>1000.00</vBC><gIBSUF><pIBSUF>0.1000</pIBSUF><vIBSUF>1.00</vIBSUF></gIBSUF>", x)
        self.assertNotIn("vItem", x)
        self.assertNotIn("vNFTot", x)
        self.assertIn("<vPag>1000.00</vPag>", x)

    def test_icms_com_frete_e_desconto_na_base(self):
        """23/11/2026 (achado do agente fiscal): base do ICMS = produto + frete rateado − desconto (LC 87/96 art. 13)."""
        cfg = fiscal.empresa_cfg(self.con, "ILUMINAR")
        n = self.nota("ILUMINAR", [CABO, {**CABO, "descricao": "MODULO", "ncm": "85414300", "cst": "40", "cbenef": "SP010300",
                                          "aliq_icms": 0, "v_unit": 3000}])
        n["servico"].update(frete=200, desconto_nfe=40)        # rateio 1/4 e 3/4: cabo frete 50, desconto 10
        _, x = ne.montar(self.con, n, cfg, 900, "1", "homologacao")
        self.assertIn("<vFrete>50.00</vFrete><vDesc>10.00</vDesc>", x)
        self.assertIn("<ICMS00><orig>0</orig><CST>00</CST><modBC>3</modBC><vBC>1040.00</vBC><pICMS>18.0000</pICMS><vICMS>187.20</vICMS>", x)
        self.assertIn("<ICMSTot><vBC>1040.00</vBC><vICMS>187.20</vICMS>", x)
        v = fiscal.calcular(n, cfg)                               # a tela mostra o mesmo ICMS do XML
        self.assertEqual(v["icms"], 187.2)

    def test_nfe_lumeris_2027_no_das(self):
        n = self.nota("LUMERIS", [{**CABO, "cst": "102"}])
        with self.assertRaises(ValueError) as e:                                 # sem as alíquotas do DAS não monta
            ne.montar(self.con, n, fiscal.empresa_cfg(self.con, "LUMERIS"), 900, "1", "homologacao", agora=A27)
        self.assertIn("alíquotas efetivas de CBS e IBS do DAS", str(e.exception))
        fiscal.salvar_empresa(self.con, "LUMERIS", {"sn_p_cbs": "2.1", "sn_p_ibs": "0.02"})
        _, x = ne.montar(self.con, n, fiscal.empresa_cfg(self.con, "LUMERIS"), 900, "1", "homologacao", agora=A27)
        self.assertIn("<indTot>1</indTot><cAtivSN>01</cAtivSN></prod>", x)
        self.assertIn("<IBSCBS><CST>000</CST><cClassTrib>000001</cClassTrib><gTribSN><gIBSSN><pIBSSN>0.0200</pIBSSN>"
                      "<vIBSSN>0.20</vIBSSN></gIBSSN><gCBSSN><pCBSSN>2.1000</pCBSSN><vCBSSN>21.00</vCBSSN></gCBSSN></gTribSN></IBSCBS>", x)
        self.assertIn("<IBSCBSTot><vBCIBSCBS>1000.00</vBCIBSCBS><gTribSN><vIBSSN>0.20</vIBSSN><vCBSSN>21.00</vCBSSN></gTribSN></IBSCBSTot>", x)
        self.assertNotIn("gIBSCBS", x)
        self.assertNotIn("vNFTot", x)                                           # no DAS o cliente não paga CBS à parte
        self.assertIn("<vPag>1000.00</vPag>", x)
        # Simples por fora do DAS: grupo completo e tpRegimeIBSCBS = 1
        fiscal.salvar_empresa(self.con, "LUMERIS", {"ibs_cbs_por_fora": "1"})
        _, x = ne.montar(self.con, n, fiscal.empresa_cfg(self.con, "LUMERIS"), 900, "1", "homologacao", agora=A27)
        self.assertIn("<CRT>1</CRT><tpRegimeIBSCBS>1</tpRegimeIBSCBS></emit>", x)
        self.assertIn("<gCBS><pCBS>11.2000</pCBS><vCBS>112.00</vCBS></gCBS>", x)
        self.assertIn("<vNFTot>1113.00</vNFTot>", x)

    def test_cclasstrib_do_modelo(self):
        n = self.nota("ILUMINAR", [CABO])
        n["servico"]["fiscal"] = {"ibs_cst": "200", "cclasstrib": "200052"}
        _, x = ne.montar(self.con, n, fiscal.empresa_cfg(self.con, "ILUMINAR"), 900, "1", "homologacao", agora=A27)
        self.assertIn("<IBSCBS><CST>200</CST><cClassTrib>200052</cClassTrib>", x)

    def test_nfse_indfinal_e_sem_piscofins_2027(self):
        md = dict(fr.MODELOS_INICIAIS[1]["dados"])
        cfg = fiscal.empresa_cfg(self.con, "ILUMINAR")
        base = {"empresa": "ILUMINAR", "tipo": "NFSE", "servico": {"descricao": "Instalação", "valor": 10000, "fiscal": md,
                                                                    "retencoes": {"pis": 0.65, "cofins": 3.0, "csll": 1.0}}}
        _, dps = nn.montar(self.con, {**base, "tomador": PJ}, cfg, 1, "10001", "homologacao", agora=A27, leiaute="2026-02")
        self.assertIn("<indFinal>0</indFinal>", dps)                            # empresa: não é consumo pessoal
        self.assertNotIn("piscofins", dps)
        self.assertIn("<vRetCSLL>100.00</vRetCSLL>", dps)
        _, dps = nn.montar(self.con, {**base, "tomador": TOM}, cfg, 1, "10001", "homologacao", leiaute="2026-02")
        self.assertIn("<indFinal>1</indFinal>", dps)                            # pessoa física
        self.assertIn("<piscofins><CST>01</CST>", dps)                          # 2026: como antes


if __name__ == "__main__":
    unittest.main()
