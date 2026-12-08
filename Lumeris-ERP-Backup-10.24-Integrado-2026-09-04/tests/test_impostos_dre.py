"""Auditoria da linha 64 e do caminho dos impostos na DRE (19/11/2026).
Regra: o projeto entra na DRE no mês da entrega técnica (data de conclusão). Com notas emitidas no sistema, os impostos
do projeto saem das NOTAS: ISS das NFS-e, ICMS das NF-e, PIS/COFINS (ou DAS) sobre a soma das notas. NF-e ligada a
projeto nunca entra na linha 64. IBS/CBS: 2026 = teste (informativo); 2027+ = linhas 66 (CBS) e 67 (IBS)."""
import json
import unittest

from test_core import novo_banco  # noqa: E402
from lumeris import db, dre, fiscal, projetos, tables  # noqa: E402


class ImpostosPelasNotas(unittest.TestCase):
    def setUp(self):
        self.con = novo_banco()
        for t in ("fiscal_notas", "fiscal_eventos", "fiscal_recebidas"):
            self.con.execute(f"DELETE FROM {t}")
        self.con.commit()
        db.set_params(self.con, {"ano": "2026", "iss_aliquota": "0.05", "auto_iss": "1", "pis_cofins_modo": "planilha"})
        self.pid = tables.insert(self.con, "instalacao", {"id_projeto": "IE 1-11-26", "cliente": "Cliente Auditoria", "venda_valor": 30000,
                                                          "compra_kit": 18000, "empresa": "ILUMINAR", "data_conclusao": "2026-11-10",
                                                          "status_nf": "NÃO EMITIDA"})

    def tearDown(self):
        self.con.close()

    def nota(self, tipo, total, iss=0.0, icms=0.0, ibs=0.0, cbs=0.0, vinc=True, data="2026-11-12", operacao="venda", cliente="Cliente Auditoria"):
        nid = fiscal.salvar_nota(self.con, {"empresa": "ILUMINAR", "tipo": tipo, "tomador": {"nome": cliente, "cpf_cnpj": "12345678909"},
                                            "servico": {"descricao": "x", "valor": total, "operacao": operacao},
                                            "itens": [{"descricao": "kit", "qtd": 1, "v_unit": total, "ncm": "85414300", "cfop": "5102"}] if tipo == "NFE" else [],
                                            **({"vinc_tab": "instalacao", "vinc_ref": self.pid} if vinc else {})})
        self.con.execute("UPDATE fiscal_notas SET status='emitida_fora', numero=?, data_emissao=?, valores=? WHERE id=?",
                         (str(nid), data, json.dumps({"total": total, "iss": iss, "icms": icms, "ibs": ibs, "cbs": cbs}), nid))
        self.con.commit()
        n = fiscal.nota(self.con, nid)
        if vinc:
            fiscal._marcar_projeto(self.con, n, n["numero"])
        return n

    def linhas(self, ano=2026, mes=11, visao="ILUMINAR"):
        r = dre.compute(self.con, visao, ano)
        return {x["codigo"]: round(x["valores"][mes - 1], 2) for x in r["linhas"] if x["tipo"] == "conta"}, r["avisos"]

    def test_servico_mais_kit_no_mesmo_projeto(self):
        self.nota("NFSE", 12000, iss=600, ibs=12, cbs=108)
        self.nota("NFE", 18000, icms=3240, ibs=18, cbs=162)
        L, av = self.linhas()
        self.assertEqual((L[1], L[64]), (30000.0, 0.0))                 # receita só no projeto, nada na 64
        self.assertEqual(L[9], 600.0)                                   # ISS só da NFS-e (antes: 5% sobre a NF-e)
        self.assertEqual(L[7], 3240.0)                                  # ICMS da NF-e do projeto (antes: fora da DRE)
        self.assertEqual(L[8], round(30000 * 0.0925, 2))                # PIS/COFINS sobre as duas notas (antes: só a última)
        self.assertEqual((L[66], L[67]), (0.0, 0.0))                    # 2026: IBS/CBS só informativos
        self.assertEqual(round(av["ibs_cbs_teste"]["ILUMINAR"][10], 2), 300.0)
        self.assertEqual(self.con.execute("SELECT valor_nf FROM instalacao WHERE id=?", (self.pid,)).fetchone()[0], 12000)   # NF-e não sobrescreve

    def test_mes_e_a_entrega_tecnica(self):
        self.nota("NFSE", 12000, iss=600, data="2026-09-05")            # nota antes da conclusão
        L, _ = self.linhas(mes=11)
        self.assertEqual((L[1], L[9]), (30000.0, 600.0))
        L9, _ = self.linhas(mes=9)
        self.assertEqual((L9[1], L9[9]), (0.0, 0.0))

    def test_avulsa_e_devolucao(self):
        self.nota("NFE", 5000, icms=900, vinc=False)                    # NF-e sem projeto para cliente que tem projeto
        L, av = self.linhas()
        self.assertEqual((L[64], L[7], L[1]), (5000.0, 900.0, 30000.0))
        self.assertEqual(av["nfe_avulsa_cliente_projeto"][0]["projeto"], "IE 1-11-26 Cliente Auditoria")
        val = fiscal.validar(self.con, {"empresa": "ILUMINAR", "tipo": "NFE", "tomador": {"nome": "Cliente Auditoria", "cpf_cnpj": "12345678909"},
                                        "itens": [], "servico": {}})
        self.assertTrue(any("ESCOLHA O PROJETO" in a for a in val["confirmar"]))
        self.nota("NFE", 2000, icms=360, operacao="devolucao_venda", data="2026-12-03")   # devolução de venda do projeto
        L12, _ = self.linhas(mes=12)
        self.assertEqual((L12[11], L12[7]), (2000.0, -360.0))

    def test_lancamento_manual_na_64_avisa(self):
        self.con.execute("INSERT INTO custos (ano, mes, codigo, descricao, empresa, valor, status) VALUES (2026, 11, 64, 'venda', 'ILUMINAR', 100, 'OK')")
        self.con.commit()
        _, av = self.linhas()
        self.assertEqual(av["custos_receita_64"][0]["valor"], 100)

    def test_2027_cbs_e_ibs_no_lugar_do_pis_cofins(self):
        self.con.execute("UPDATE instalacao SET data_conclusao='2027-01-15' WHERE id=?", (self.pid,))
        self.con.commit()
        self.nota("NFSE", 12000, iss=600, ibs=12, cbs=1344, data="2027-01-10")
        L, _ = self.linhas(ano=2027, mes=1)
        self.assertEqual((L[8], L[66], L[67], L[9]), (0.0, 1344.0, 12.0, 600.0))

    def test_sem_notas_no_sistema_continua_pelo_cadastro(self):
        self.con.execute("UPDATE instalacao SET status_nf='EMITIDA', valor_nf=12000 WHERE id=?", (self.pid,))
        self.con.commit()
        imp = projetos.impostos("instalacao", dict(self.con.execute("SELECT * FROM instalacao WHERE id=?", (self.pid,)).fetchone()), db.get_params(self.con))
        self.assertEqual((imp["fonte"], imp["iss"], imp["base"]), ("cadastro", 600.0, 12000.0))

    def test_simples_usa_a_aliquota_efetiva_da_configuracao_fiscal(self):
        fiscal.salvar_empresa(self.con, "LUMERIS", {"nfse_p_tot_trib_sn": 7.58})
        self.con.execute("UPDATE empresas SET regime='Simples Nacional', aliq_simples=0.08 WHERE nome='LUMERIS'")
        self.con.commit()
        self.assertEqual(db.get_params(self.con)["_pis"]["LUMERIS"], 0.0758)


XML_COMPRA = """<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe35261199999999000199550010000012341000012345">
<ide><nNF>1234</nNF><serie>1</serie><dhEmi>{data}T09:00:00-03:00</dhEmi></ide>
<emit><CNPJ>99999999000199</CNPJ><xNome>FORNECEDOR SOLAR LTDA</xNome></emit>
<dest><CNPJ>{dest}</CNPJ><xNome>{nome}</xNome></dest>
<det nItem="1"><prod><cProd>1</cProd><xProd>MODULO 600W</xProd><NCM>85414300</NCM><CFOP>5102</CFOP><uCom>UN</uCom><qCom>10</qCom>
<vUnCom>1000.00</vUnCom><vProd>10000.00</vProd></prod><imposto><IBSCBS><CST>000</CST><gIBSCBS><vBC>10000.00</vBC><gIBSUF><vIBSUF>10.00</vIBSUF></gIBSUF>
<gIBSMun><vIBSMun>0.00</vIBSMun></gIBSMun><vIBS>10.00</vIBS><gCBS><vCBS>90.00</vCBS></gCBS></gIBSCBS></IBSCBS></imposto></det>
<total><ICMSTot><vProd>10000.00</vProd><vNF>10000.00</vNF></ICMSTot><IBSCBSTot><vBCIBSCBS>10000.00</vBCIBSCBS>
<gIBS><gIBSUF><vIBSUF>10.00</vIBSUF></gIBSUF><gIBSMun><vIBSMun>0.00</vIBSMun></gIBSMun><vIBS>10.00</vIBS><vCredPres>0.00</vCredPres></gIBS>
<gCBS><vCBS>90.00</vCBS><vCredPres>5.00</vCredPres></gCBS></IBSCBSTot></total>
</infNFe></NFe></nfeProc>"""


class CreditosECorte(ImpostosPelasNotas):
    def compra(self, data="2026-11-05", emp="ILUMINAR"):
        from lumeris import fiscal as f
        f.salvar_empresa(self.con, emp, {"cnpj": "45563388000177" if emp == "ILUMINAR" else "59320089000116"})
        xml = XML_COMPRA.format(data=data, dest="45563388000177" if emp == "ILUMINAR" else "59320089000116", nome=f"{emp} ENGENHARIA LTDA")
        return f.salvar_xml_recebido(self.con, xml.replace("1234</nNF>", f"{abs(hash(data + emp)) % 9999}</nNF>")
                                     .replace("0000012341000012345", f"{abs(hash(data + emp)) % 10**19:019d}"), "xml", emp)["id"]

    def test_le_o_ibs_cbs_da_nota_de_compra(self):
        from lumeris import nfe
        n = nfe.ler_xml(XML_COMPRA.format(data="2026-11-05", dest="45563388000177", nome="ILUMINAR ENGENHARIA LTDA"))
        self.assertEqual((n["cbs"], n["ibs"], n["cbs_cred_presumido"], n["tem_ibs_cbs"]), (90.0, 10.0, 5.0, True))

    def test_credito_2026_informativo_e_2027_abate(self):
        self.compra("2026-11-05")
        _, av = self.linhas()
        self.assertEqual(round(av["ibs_cbs_credito_teste"]["ILUMINAR"][10], 2), 105.0)       # 90 + 5 presumido + 10
        self.compra("2027-01-05")
        self.con.execute("UPDATE instalacao SET data_conclusao='2027-01-15' WHERE id=?", (self.pid,))
        self.con.commit()
        self.nota("NFSE", 12000, iss=600, ibs=12, cbs=1344, data="2027-01-10")
        L, _ = self.linhas(ano=2027, mes=1)
        self.assertEqual((L[66], L[67]), (1344.0 - 95.0, 12.0 - 10.0))                       # débito − crédito

    def test_sem_credito_simples_cancelada_ou_desconhecida(self):
        self.con.execute("UPDATE empresas SET regime='Simples Nacional' WHERE nome='LUMERIS'")
        from lumeris import fiscal as f
        f.salvar_empresa(self.con, "LUMERIS", {"crt": "1"})
        self.compra("2026-11-05", "LUMERIS")
        rid = self.compra("2026-11-06")
        self.con.execute("UPDATE fiscal_recebidas SET manifestacao='desconhecida' WHERE id=?", (rid,))
        self.con.commit()
        _, av = self.linhas(visao="TOTAL")
        self.assertEqual((av["ibs_cbs_credito_teste"]["ILUMINAR"][10], av["ibs_cbs_credito_teste"]["LUMERIS"][10]), (0.0, 0.0))
        self.assertEqual(round(av["credito_sem_direito"], 2), 105.0)                           # Simples "por dentro"
        f.salvar_empresa(self.con, "LUMERIS", {"crt": "1", "ibs_cbs_por_fora": True})
        _, av = self.linhas(visao="TOTAL")
        self.assertEqual(round(av["ibs_cbs_credito_teste"]["LUMERIS"][10], 2), 105.0)          # optou por fora: tem crédito

    def test_corte_so_impostos_de_nota_na_dre(self):
        self.con.execute("UPDATE instalacao SET data_conclusao='2026-12-10', status_nf='EMITIDA', valor_nf=12000 WHERE id=?", (self.pid,))
        self.con.commit()
        L, av = self.linhas(mes=12)
        self.assertEqual((L[1], L[9], L[8]), (30000.0, 0.0, 0.0))                               # marcada "emitida" sem nota: sem imposto
        self.assertEqual(av["projeto_sem_nota"][0]["projeto"], "IE 1-11-26")
        from lumeris import dre_projeto
        dp = dre_projeto.dre_projeto(self.con, "instalacao", self.pid)
        self.assertTrue(any(x.get("codigo") == 9 and x["valor"] == 600.0 for x in dp["linhas"]))    # no projeto: simulação
        self.nota("NFSE", 12000, iss=600, data="2026-12-05")
        L, av = self.linhas(mes=12)
        self.assertEqual((L[9], L[8], av["projeto_sem_nota"]), (600.0, round(12000 * 0.0925, 2), []))   # nota saiu: real
        self.con.execute("UPDATE instalacao SET data_conclusao='2026-11-10' WHERE id=?", (self.pid,))
        self.con.execute("DELETE FROM fiscal_notas")
        self.con.commit()
        L, _ = self.linhas(mes=11)
        self.assertEqual(L[9], 600.0)                                                          # antes do corte: regra antiga


class CortePreventivaESeguro(ImpostosPelasNotas):
    """Depois do corte, Manutenção Preventiva (no mês do boleto pago) e Seguro/Monitoramento (na data) também só levam
    imposto de nota emitida no sistema ligada ao registro."""

    def nota_em(self, tab, ref, tipo, total, iss=0.0, data="2026-12-05"):
        nid = fiscal.salvar_nota(self.con, {"empresa": "ILUMINAR", "tipo": tipo, "tomador": {"nome": "Cliente X", "cpf_cnpj": "12345678909"},
                                            "servico": {"descricao": "x", "valor": total}, "itens": [], "vinc_tab": tab, "vinc_ref": ref})
        self.con.execute("UPDATE fiscal_notas SET status='emitida_fora', numero=?, data_emissao=?, valores=? WHERE id=?",
                         (str(nid), data, json.dumps({"total": total, "iss": iss}), nid))
        self.con.commit()

    def test_preventiva(self):
        cid = tables.insert(self.con, "continua", {"id_contrato": "MN 7", "cliente": "Prev", "venda_valor": 1000, "empresa": "ILUMINAR",
                                                   "status": "PAGO", "vencimento": "2026-12-10"})
        L, av = self.linhas(mes=12)
        self.assertEqual((L[3], L[9], L[8]), (1000.0, 0.0, 0.0))                       # boleto pago, sem nota: sem imposto
        self.assertIn("MN 7", [x["projeto"] for x in av["projeto_sem_nota"]])
        self.nota_em("continua", cid, "NFSE", 1000, iss=50)
        L, av = self.linhas(mes=12)
        self.assertEqual((L[9], L[8]), (50.0, 92.5))                                   # ISS da nota + PIS/COFINS sobre ela
        self.assertNotIn("MN 7", [x["projeto"] for x in av["projeto_sem_nota"]])

    def test_seguro_e_monitoramento(self):
        sid = tables.insert(self.con, "seguros", {"numero": "IMS 9", "cliente": "Mon", "valor": 500, "empresa": "ILUMINAR",
                                                  "status_nf": "EMITIDA", "data": "2026-12-03"})
        L, av = self.linhas(mes=12)
        self.assertEqual((L[5], L[8]), (500.0, 0.0))
        self.assertIn("IMS 9", [x["projeto"] for x in av["projeto_sem_nota"]])
        self.nota_em("seguros", sid, "NFSE", 500, iss=25)
        L, _ = self.linhas(mes=12)
        self.assertEqual((L[5], L[9], L[8]), (500.0, 25.0, 46.25))


if __name__ == "__main__":
    unittest.main()
