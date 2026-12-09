"""Bloco Fiscal, melhorias de 19/11/2026: carta de correção, inutilização, contingência SVC-AN, DIFAL, devolução espelhando
o IBS/CBS, apuração de IBS/CBS, simulador, agenda, crédito vedado e NFS-e recebidas pelo ADN.
Execute:  python tests/test_fiscal_extras.py"""
import base64
import datetime as dt
import gzip
import json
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

from lumeris import adn, db, fiscal, sefaz  # noqa: E402
from lumeris import fiscal_reforma as frm  # noqa: E402
from lumeris import fiscal_regras as fr  # noqa: E402
from lumeris import nfe, nfe_emissao as ne  # noqa: E402

A27 = dt.datetime(2027, 1, 10, 10, 0, tzinfo=dt.timezone(dt.timedelta(hours=-3)))
TOM = {"nome": "Cliente", "cpf_cnpj": "529.982.247-25", "logradouro": "Rua Teste", "numero": "1", "bairro": "Centro", "cep": "18150000",
       "cod_municipio": "3519709", "municipio": "Itu", "uf": "SP", "ind_ie": "9"}
TOM_MG = {**TOM, "uf": "MG", "cod_municipio": "3106200", "municipio": "Belo Horizonte", "cep": "30110000"}
CABO = {"descricao": "CABO", "codigo": "C1", "ncm": "85444900", "cfop": "5102", "cst": "00", "aliq_icms": 18, "qtd": 1, "v_unit": 1000, "origem": "0"}
CNPJ_ILU = "45563388000177"


class Base(unittest.TestCase):
    def setUp(self):
        self.con = con = db.connect()
        db.init_db(con)
        for t in ("fiscal_empresas", "fiscal_notas", "fiscal_recebidas", "fiscal_eventos"):
            con.execute(f"DELETE FROM {t}")
        con.execute("DELETE FROM params WHERE chave LIKE 'adn_%' OR chave LIKE 'apuracao_%'")
        con.commit()
        fiscal.modelos(con)
        self._cred = sefaz._credenciais
        sefaz._credenciais = lambda c, e: (fiscal.empresa_cfg(c, e), fiscal.empresa_cfg(c, e)["cnpj"], "cert.pfx", "senha")

    def tearDown(self):
        sefaz._credenciais = self._cred
        self.con.close()


class Eventos(Base):
    def test_carta_de_correcao(self):
        visto = {}

        def sefaz_sim(servico, amb, doc, assinar):
            visto.update(servico=servico, doc=doc, assinar=assinar)
            return "<retEnvEvento><retEvento><infEvento><cStat>135</cStat><xMotivo>Evento registrado</xMotivo><nProt>135260000000001</nProt></infEvento></retEvento></retEnvEvento>"
        n = {"empresa": "ILUMINAR", "chave": "3" * 44}
        r = ne.carta_correcao(self.con, n, "Onde se lê Rua A, leia-se Rua Ação nº 10", 2, executar=sefaz_sim)
        self.assertEqual((visto["servico"], visto["assinar"], r["protocolo"]), ("evento_sp", "infEvento", "135260000000001"))
        self.assertIn(f'Id="ID110110{"3" * 44}02"', visto["doc"])
        self.assertIn("<nSeqEvento>2</nSeqEvento>", visto["doc"])
        self.assertIn("<xCorrecao>Onde se le Rua A, leia-se Rua Acao no 10</xCorrecao>", visto["doc"])   # sem acento
        self.assertIn("<xCondUso>A Carta de Correcao e disciplinada", visto["doc"])
        with self.assertRaises(ValueError):
            ne.carta_correcao(self.con, n, "curto", 1, executar=sefaz_sim)
        with self.assertRaises(ValueError):
            ne.carta_correcao(self.con, n, "texto com mais de quinze letras", 21, executar=sefaz_sim)

    def test_inutilizacao(self):
        visto = {}

        def sefaz_sim(servico, amb, doc, assinar):
            visto.update(servico=servico, doc=doc, assinar=assinar)
            return "<retInutNFe><infInut><cStat>102</cStat><xMotivo>Inutilizacao homologada</xMotivo><nProt>135260000000009</nProt></infInut></retInutNFe>"
        r = ne.inutilizar(self.con, "ILUMINAR", 1, 40, 42, "Numeracao pulada por falha do sistema", executar=sefaz_sim, ano=2026)
        self.assertEqual((visto["servico"], visto["assinar"], r["protocolo"]), ("inutilizacao", "infInut", "135260000000009"))
        self.assertIn(f'Id="ID3526{CNPJ_ILU}55001000000040000000042"', visto["doc"])
        self.assertIn("<nNFIni>40</nNFIni><nNFFin>42</nNFFin>", visto["doc"])
        with self.assertRaises(ValueError):
            ne.inutilizar(self.con, "ILUMINAR", 1, 42, 40, "Numeracao pulada por falha do sistema", executar=sefaz_sim)
        # SP: serviço extinto em 11/11/2026 (NT 2023.002; SEFAZ-SP homologação respondeu 998 em 19/11/2026)
        with self.assertRaises(ValueError) as e:
            fiscal.inutilizar(self.con, "ILUMINAR", {"inicio": 40, "motivo": "Numeracao pulada por falha do sistema"})
        self.assertIn("não existe mais inutilização", str(e.exception))

    def test_contingencia_svc_an(self):
        cfg = {**fiscal.empresa_cfg(self.con, "ILUMINAR"),
               "nfe_contingencia": {"ativa": True, "motivo": "SEFAZ-SP fora do ar desde as 9h", "desde": "2026-11-19T09:00:00-03:00"}}
        cont = ne.contingencia(cfg)
        self.assertTrue(cont)
        self.assertIsNone(ne.contingencia({"nfe_contingencia": {"ativa": True, "motivo": "curto", "desde": "x"}}))
        n = {"id": 1, "empresa": "ILUMINAR", "tipo": "NFE", "tomador": TOM, "servico": {"operacao": "venda"}, "itens": [CABO]}
        chave, x = ne.montar(self.con, n, cfg, 50, "1", "homologacao", cont=cont)
        self.assertEqual(chave[34], "6")                                         # tpEmis na chave
        self.assertIn("<tpEmis>6</tpEmis>", x)
        self.assertIn("<verProc>", x)
        self.assertIn("<dhCont>2026-11-19T09:00:00-03:00</dhCont><xJust>SEFAZ-SP fora do ar desde as 9h</xJust>", x)
        self.assertEqual(ne._servico_consulta(chave), "consulta_svc")
        self.assertEqual(ne._servico_consulta("3" * 34 + "1" + "3" * 9), "consulta")
        for s in ("autorizacao_svc", "ret_autorizacao_svc", "consulta_svc", "inutilizacao"):
            self.assertIn(s, sefaz.URL)
            self.assertIn(s, sefaz.ACTION)
            self.assertIn(s, sefaz.ENVELOPE)


class Difal(Base):
    def test_calculo_base_unica_e_dupla(self):
        d = fr.difal_item(1000, 7, {"interna": 18, "fcp": 2, "base_dupla": False})
        self.assertEqual((d["vBCUFDest"], d["vICMSUFDest"], d["vFCPUFDest"]), (1000, 110.0, 20.0))
        d = fr.difal_item(1000, 7, {"interna": 18, "fcp": 0, "base_dupla": True})
        # base dupla: (1000 − 70) / (1 − 0,18) = 1134,15; DIFAL = 1134,15 × 18% − 70 = 134,15
        self.assertEqual((d["vBCUFDest"], d["vICMSUFDest"]), (1134.15, 134.15))

    def test_nfe_para_consumidor_de_outra_uf(self):
        n = {"id": 1, "empresa": "ILUMINAR", "tipo": "NFE", "tomador": TOM_MG, "servico": {"operacao": "venda"},
             "itens": [{**CABO, "cfop": "6108", "aliq_icms": 7}]}
        with self.assertRaises(ValueError) as e:                                # UF não confirmada: não emite
            ne.montar(self.con, n, fiscal.empresa_cfg(self.con, "ILUMINAR"), 51, "1", "homologacao")
        self.assertIn("DIFAL", str(e.exception))
        self.assertTrue(any("DIFAL" in x for x in fiscal.validar(self.con, n)["erros"]))
        fiscal.salvar_empresa(self.con, "ILUMINAR", {"difal_uf": {"MG": {"interna": 18, "fcp": 2, "confirmada": True}}})
        cfg = fiscal.empresa_cfg(self.con, "ILUMINAR")
        _, x = ne.montar(self.con, n, cfg, 51, "1", "homologacao")
        self.assertIn("<ICMSUFDest><vBCUFDest>1000.00</vBCUFDest><vBCFCPUFDest>1000.00</vBCFCPUFDest><pFCPUFDest>2.0000</pFCPUFDest>"
                      "<pICMSUFDest>18.0000</pICMSUFDest><pICMSInter>7.00</pICMSInter><pICMSInterPart>100.0000</pICMSInterPart>"
                      "<vFCPUFDest>20.00</vFCPUFDest><vICMSUFDest>110.00</vICMSUFDest><vICMSUFRemet>0.00</vICMSUFRemet></ICMSUFDest>", x)
        self.assertIn("<vICMSDeson>0.00</vICMSDeson><vFCPUFDest>20.00</vFCPUFDest><vICMSUFDest>110.00</vICMSUFDest>", x)
        v = fiscal.calcular(n, cfg)
        self.assertEqual((v["difal"], v["difal_fcp"]), (110.0, 20.0))
        self.assertTrue(any("GNRE" in a for a in fiscal.validar(self.con, n)["avisos"]))


class Devolucao(Base):
    def test_devolucao_em_2027_espelha_a_venda_de_2026(self):
        ch = "35261145563388000177550010000000331000000011"
        with db.WRITE_LOCK:
            self.con.execute("INSERT INTO fiscal_notas (empresa, tipo, padrao, tomador, servico, itens, valores, status, chave, data_emissao, "
                             "criado_em, atualizado_em) VALUES ('ILUMINAR','NFE','sefaz','{}',?,?,'{}','autorizada',?,'2026-12-15','x','x')",
                             (json.dumps({"fiscal": {"cclasstrib": "000001"}}), json.dumps([{**CABO, "ibs_cst": "000", "cclasstrib": "000001"}]), ch))
            self.con.commit()
        n = {"id": 9, "empresa": "ILUMINAR", "tipo": "NFE", "tomador": {**TOM, "ind_ie": "9"},
             "servico": {"operacao": "devolucao_venda", "ref_chave": ch}, "itens": [{**CABO, "cfop": "1202"}]}
        _, x = ne.montar(self.con, n, fiscal.empresa_cfg(self.con, "ILUMINAR"), 60, "1", "homologacao", agora=A27)
        self.assertIn("<pCBS>0.9000</pCBS>", x)                                 # alíquota de 2026 (da venda), não a de 2027
        self.assertIn("<gIBSUF><pIBSUF>0.1000</pIBSUF>", x)
        self.assertNotIn("vNFTot", x)


class Apuracao(Base):
    def _nota(self, emp, data, cbs, ibs, op="venda"):
        with db.WRITE_LOCK:
            self.con.execute("INSERT INTO fiscal_notas (empresa, tipo, padrao, tomador, servico, itens, valores, status, data_emissao, criado_em, "
                             "atualizado_em) VALUES (?, 'NFE', 'sefaz', '{}', ?, '[]', ?, 'autorizada', ?, 'x', 'x')",
                             (emp, json.dumps({"operacao": op}), json.dumps({"cbs": cbs, "ibs": ibs}), data))
            self.con.commit()

    def _compra(self, emp, data, cbs, ibs, extra=None):
        d = {"tem_ibs_cbs": True, "cbs": cbs, "ibs": ibs, "rev_credito": 2, **(extra or {})}
        with db.WRITE_LOCK:
            rid = self.con.execute("INSERT INTO fiscal_recebidas (empresa, numero, emissao, emitente, valor, dados, tipo, chave, situacao, "
                                   "manifestacao, origem, criado_em) VALUES (?, '1', ?, 'Forn', 100, ?, 'NFE', ?, 'completa', 'confirmada', "
                                   "'xml', 'x')", (emp, data, json.dumps(d), f"{data}{cbs}{ibs}")).lastrowid
            self.con.commit()
        return rid

    def test_debito_credito_saldo_e_pis_cofins(self):
        self._nota("ILUMINAR", "2027-01-10", 100.0, 1.0)
        self._compra("ILUMINAR", "2027-01-05", 150.0, 0.5)                     # jan: sobra crédito de CBS 50
        self._nota("ILUMINAR", "2027-02-10", 200.0, 2.0)
        self._nota("ILUMINAR", "2027-02-11", 30.0, 0.0, op="devolucao_venda")   # devolução abate
        rid = self._compra("ILUMINAR", "2027-02-05", 20.0, 0.2)
        self._compra("ILUMINAR", "2027-02-06", 5.0, 0.0, {"credito_vedado": "presente para funcionário"})
        a = {e["empresa"]: e for e in frm.apuracao_ibs_cbs(self.con, "2027-01")["empresas"]}["ILUMINAR"]
        self.assertEqual((a["cbs"]["a_pagar"], a["cbs"]["saldo_credor"], a["ibs"]["a_pagar"]), (0.0, 50.0, 0.5))
        b = {e["empresa"]: e for e in frm.apuracao_ibs_cbs(self.con, "2027-02")["empresas"]}["ILUMINAR"]
        # CBS fev: débito 200 − 30 = 170; crédito 20; saldo anterior 50 → 100 a pagar; vedado 5 fora
        self.assertEqual((b["cbs"]["debito"], b["cbs"]["credito"], b["cbs"]["saldo_anterior"], b["cbs"]["a_pagar"]), (170.0, 20.0, 50.0, 100.0))
        self.assertEqual(b["vedado"]["cbs"], 5.0)
        frm.salvar_apuracao(self.con, {"empresa": "ILUMINAR", "mes": "2027-02", "saldo_inicial": 300, "uso_pis_cofins": 60})
        b = {e["empresa"]: e for e in frm.apuracao_ibs_cbs(self.con, "2027-02")["empresas"]}["ILUMINAR"]
        self.assertEqual((b["cbs"]["uso_pis_cofins"], b["cbs"]["a_pagar"], b["pis_cofins"]["disponivel"]), (60.0, 40.0, 240.0))
        with self.assertRaises(ValueError):
            frm.salvar_apuracao(self.con, {"empresa": "ILUMINAR", "mes": "2027-03", "uso_pis_cofins": 500})
        fiscal.marcar_credito(self.con, rid, True, "uso pessoal do sócio")
        b = {e["empresa"]: e for e in frm.apuracao_ibs_cbs(self.con, "2027-02")["empresas"]}["ILUMINAR"]
        self.assertEqual(b["cbs"]["credito"], 0.0)
        lum = {e["empresa"]: e for e in frm.apuracao_ibs_cbs(self.con, "2027-02")["empresas"]}["LUMERIS"]
        self.assertTrue(lum["simples_das"])

    def test_simulador_e_agenda(self):
        fiscal.salvar_empresa(self.con, "LUMERIS", {"nfse_p_tot_trib_sn": "7.58"})
        r = frm.simular_projeto(self.con, {"valor": 100000, "pct_equip": 70, "pct_isento": 100, "ano": 2027})
        c = {x["nome"].split(":")[0].split(" (")[0]: x for x in r["cenarios"]}
        self.assertEqual(c["Lumeris"]["impostos"]["DAS"], 7580.0)
        sep = r["cenarios"][1]
        # serviço 30.000: ISS 1.500; base CBS/IBS = 100.000 − 1.500 = 98.500 × 11,3% = 11.130,50
        self.assertEqual((sep["impostos"]["ISS"], sep["impostos"]["CBS+IBS (por fora)"], sep["preco_cliente"]), (1500.0, 11130.5, 111130.5))
        emp = r["cenarios"][2]
        self.assertEqual(emp["impostos"]["CBS+IBS (por fora)"], round((100000 - 5000) * 11.3 / 100 * 0.5, 2))
        # 26/11/2026: compras em % do valor, IRPJ+CSLL pela margem e DAS do equipamento (Anexo I) à parte
        r2 = frm.simular_projeto(self.con, {"valor": 100000, "pct_equip": 70, "pct_isento": 100, "ano": 2027,
                                            "pct_compras": 50, "margem": 20, "aliq_das_equip": 6})
        lum2, sep2 = r2["cenarios"][0]["impostos"], r2["cenarios"][1]["impostos"]
        self.assertEqual((lum2["DAS do equipamento (Anexo I)"], lum2["DAS da instalação"]), (4200.0, 2274.0))
        self.assertEqual(sep2["Crédito das compras"], -5650.0)                  # 50.000 × 11,3%
        self.assertEqual(sep2["IRPJ+CSLL (34% do lucro)"], 6800.0)              # 20.000 × 34%
        self.assertEqual(r2["cenarios"][1]["impostos"]["CBS+IBS (por fora)"], 11130.5)   # IRPJ não mexe na base
        ag = frm.agenda_reforma(self.con, dt.date(2026, 11, 20))
        senado = next(a for a in ag if "Senado" in a["titulo"])
        self.assertEqual((senado["situacao"], senado["dias"]), ("urgente", 25))       # 30 dias ou menos
        self.assertEqual(next(a for a in ag if "2029" in a["data"])["situacao"], "a fazer")


class Recebidas(Base):
    def test_credito_de_fornecedor_do_simples_no_das(self):
        x = ("<NFe><infNFe><emit><CRT>1</CRT></emit><total><IBSCBSTot><vBCIBSCBS>1000.00</vBCIBSCBS><gTribSN><vIBSSN>0.20</vIBSSN>"
             "<vCBSSN>21.00</vCBSSN></gTribSN></IBSCBSTot></total></infNFe></NFe>")
        import xml.etree.ElementTree as ET
        r = nfe.ibs_cbs_da_nota(ET.fromstring(x).find("infNFe"))
        self.assertEqual((r["cbs"], r["ibs"], r["fornecedor_simples"], r["ibs_cbs_das"]), (21.0, 0.2, True, True))

    def test_nfse_recebida_pelo_adn(self):
        def dps(tomador, prestador, chave, nsu):
            xml = (f'<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse"><infNFSe Id="NFS{chave}"><nNFSe>12</nNFSe><dhProc>2027-01-05T10:00:00-03:00</dhProc>'
                   f'<emit><CNPJ>{prestador}</CNPJ><xNome>Contador LTDA</xNome></emit>'
                   '<IBSCBS><totCIBS><gIBS><vIBSTot>1.00</vIBSTot></gIBS><gCBS><vCBS>112.00</vCBS></gCBS></totCIBS></IBSCBS>'
                   f'<DPS><infDPS><tpAmb>1</tpAmb><dhEmi>2027-01-05T09:00:00-03:00</dhEmi><prest><regTrib><opSimpNac>1</opSimpNac></regTrib></prest>'
                   f'<toma><CNPJ>{tomador}</CNPJ><xNome>Iluminar</xNome></toma><serv><cServ><xDescServ>Contabilidade</xDescServ></cServ></serv>'
                   '<valores><vServPrest><vServ>1000.00</vServ></vServPrest></valores></infDPS></DPS></infNFSe></NFSe>')
            return {"NSU": nsu, "ChaveAcesso": chave, "TipoDocumento": "NFSE", "ArquivoXml": base64.b64encode(gzip.compress(xml.encode())).decode()}
        lote = [dps(CNPJ_ILU, "11444777000161", "1" * 50, 7), dps("11444777000161", CNPJ_ILU, "2" * 50, 8)]   # 2ª: emitida pela própria
        chamadas = []

        def rest(m, url, corpo):
            chamadas.append(url)
            return (200, json.dumps({"LoteDFe": lote})) if "/DFe/0?" in url else (404, "")
        r = adn.distribuir(self.con, "ILUMINAR", "producao", rest=rest)
        self.assertEqual((r["novas"], r["ultimo_nsu"]), (1, 8))
        self.assertEqual(chamadas[0], f"https://adn.nfse.gov.br/contribuintes/DFe/0?cnpjConsulta={CNPJ_ILU}&lote=true")
        rec = self.con.execute("SELECT tipo, emitente, valor, dados FROM fiscal_recebidas").fetchall()
        self.assertEqual(len(rec), 1)
        self.assertEqual((rec[0]["tipo"], rec[0]["emitente"], rec[0]["valor"]), ("NFSE", "Contador LTDA", 1000.0))
        cred = [c for c in fiscal.creditos_ibs_cbs(self.con) if c["empresa"] == "ILUMINAR"]
        self.assertEqual((cred[0]["cbs"], cred[0]["ibs"]), (112.0, 1.0))
        # 25/11/2026: a emitida pela própria empresa vai para Notas emitidas (antes era ignorada)
        self.assertEqual(r["emitidas"], 1)
        em = self.con.execute("SELECT empresa, tipo, status, numero, chave, tomador, valores FROM fiscal_notas").fetchall()
        self.assertEqual([(e["empresa"], e["tipo"], e["status"], e["numero"], e["chave"]) for e in em],
                         [("ILUMINAR", "NFSE", "emitida_fora", "12", "2" * 50)])
        self.assertEqual((json.loads(em[0]["tomador"])["cpf_cnpj"], json.loads(em[0]["valores"])["total"]), ("11444777000161", 1000.0))
        r = adn.distribuir(self.con, "ILUMINAR", "producao", rest=rest)          # continua do NSU 8: nada novo
        self.assertEqual(r["novas"], 0)
        self.assertIn("/DFe/8?", chamadas[-1])
        self.assertEqual(self.con.execute("SELECT COUNT(*) FROM fiscal_notas").fetchone()[0], 1)

    def test_adn_recomeca_do_inicio_uma_vez_para_trazer_emitidas_antigas(self):
        db.set_params(self.con, {adn.CHAVE_NSU.format("ILUMINAR"): "500"})       # banco que já buscava antes desta versão
        chamadas = []

        def rest(m, url, corpo):
            chamadas.append(url)
            return 404, ""
        adn.distribuir(self.con, "ILUMINAR", "producao", rest=rest)
        adn.distribuir(self.con, "ILUMINAR", "producao", rest=rest)
        self.assertIn("/DFe/0?", chamadas[0])
        self.assertIn("/DFe/0?", chamadas[1])      # nada veio: NSU guardado continua 0 e a 2ª segue de onde parou


class EmitidasImportadas(Base):
    """25/11/2026: XML de NF-e emitida fora do sistema entra em Notas emitidas; cancelamento também."""
    CH = "35261145563388000177550010000004561000004567"

    def xml_nfe(self, cnpj_emit=CNPJ_ILU, amb="1", prot=True):
        return (f'<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe{self.CH}"><ide><nNF>456</nNF><serie>1</serie>'
                f'<dhEmi>2026-11-20T10:00:00-03:00</dhEmi><tpAmb>{amb}</tpAmb></ide><emit><CNPJ>{cnpj_emit}</CNPJ><xNome>Iluminar</xNome></emit>'
                '<dest><CNPJ>11444777000161</CNPJ><xNome>Cliente Teste</xNome></dest>'
                '<det nItem="1"><prod><cProd>1</cProd><xProd>INVERSOR</xProd><NCM>85044090</NCM><CFOP>5102</CFOP><uCom>UN</uCom>'
                '<qCom>1</qCom><vUnCom>2500.00</vUnCom><vProd>2500.00</vProd></prod></det><total><ICMSTot><vProd>2500.00</vProd><vNF>2500.00</vNF>'
                '</ICMSTot></total></infNFe></NFe>' + (f'<protNFe><infProt><chNFe>{self.CH}</chNFe><cStat>100</cStat></infProt></protNFe>' if prot else '')
                + '</nfeProc>')

    def cancel(self):
        return (f'<procEventoNFe xmlns="http://www.portalfiscal.inf.br/nfe"><evento><infEvento><chNFe>{self.CH}</chNFe><tpEvento>110111</tpEvento>'
                '</infEvento></evento><retEvento><infEvento><cStat>135</cStat></infEvento></retEvento></procEventoNFe>')

    def lote(self, *xmls):
        from lumeris import fiscal_emitidas_import as fei
        return fei.importar_lote(self.con, [{"nome": f"a{k}.xml", "base64": base64.b64encode(x.encode()).decode()} for k, x in enumerate(xmls)])

    def test_importa_nfe_uma_vez_e_cancela(self):
        r = self.lote(self.xml_nfe(), self.xml_nfe())
        self.assertEqual((r["nova"], r["repetida"], r["erros"]), (1, 1, []))
        n = fiscal.notas(self.con)[0]
        self.assertEqual((n["tipo"], n["status"], n["numero"], n["valores"]["total"], n["tomador"]["cpf_cnpj"]),
                         ("NFE", "emitida_fora", "456", 2500.0, "11444777000161"))
        self.assertTrue(Path(n["xml_path"]).exists())
        self.assertEqual(fiscal.pdf_emitida(self.con, n["id"])[0][:4], b"%PDF")
        # Excel das emitidas: aba da empresa, TIPO NF = Produto e link do PDF (arquivo existe) antes do XML
        import io
        from openpyxl import load_workbook
        from urllib.request import url2pathname
        ws = load_workbook(io.BytesIO(fiscal.planilha_notas(self.con, "2026-11")))["Iluminar"]
        self.assertEqual((ws.cell(2, 6).value, ws.cell(1, 11).value, ws.cell(1, 12).value), ("Produto", "PDF", "NF"))
        pdf = Path(url2pathname(ws.cell(2, 11).hyperlink.target.replace("file:", "", 1)))
        self.assertEqual(pdf.read_bytes()[:4], b"%PDF")
        r = self.lote(self.cancel())
        self.assertEqual(r["cancelada"], 1)
        self.assertEqual(fiscal.notas(self.con)[0]["status"], "cancelada")

    def test_recusa_de_outro_cnpj_homologacao_e_sem_autorizacao(self):
        r = self.lote(self.xml_nfe(cnpj_emit="11444777000161"), self.xml_nfe(amb="2"), self.xml_nfe(prot=False), "<x/>")
        self.assertEqual((r["nova"], len(r["erros"])), (0, 4))
        self.assertIn("Notas recebidas", r["erros"][0]["erro"])

    def test_completa_a_nota_registrada_a_mao(self):
        with db.WRITE_LOCK:
            self.con.execute("INSERT INTO fiscal_notas (empresa, tipo, padrao, status, numero, tomador, servico, itens, valores, criado_em) "
                             "VALUES ('ILUMINAR','NFE','sefaz','emitida_fora','0456','{}','{}','[]','{\"total\": 2500}','2026-11-20')")
            self.con.commit()
        r = self.lote(self.xml_nfe())
        self.assertEqual(r["anexada"], 1)
        ns = fiscal.notas(self.con)
        self.assertEqual((len(ns), ns[0]["chave"]), (1, self.CH))


if __name__ == "__main__":
    unittest.main()
