"""Botão PDF das notas emitidas (23/11/2026, v3.95.1): PDF anexado, senão DANFSe/DANFE gerado do XML; sem arquivo, erro claro.
Banco temporário. Execute:  python tests/test_fiscal_pdf_emitida.py"""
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

PASTA = Path(tempfile.mkdtemp())
# NFS-e de Sorocaba vem no leiaute nacional (sped.fazenda.gov.br/nfse): o mesmo gerador de DANFSe serve
XML_NFSE = ('<?xml version="1.0" encoding="UTF-8"?><NFSe versao="1.01" xmlns="http://www.sped.fazenda.gov.br/nfse">'
            '<infNFSe Id="NFS35522051245563388000177000000000029426110892630787"><xLocEmi>SOROCABA</xLocEmi><nNFSe>294</nNFSe>'
            '<dhProc>2026-11-23T12:45:13-03:00</dhProc><emit><CNPJ>45563388000177</CNPJ><xNome>ILUMINAR TESTE</xNome></emit>'
            '<valores><vBC>1680.00</vBC><pAliqAplic>5.00</pAliqAplic><vISSQN>84.00</vISSQN><vLiq>1680.00</vLiq></valores>'
            '<DPS><infDPS><dCompet>2026-11-23</dCompet><prest><CNPJ>45563388000177</CNPJ></prest><toma><CNPJ>55141725000191</CNPJ>'
            '<xNome>CLIENTE TESTE</xNome></toma><serv><cServ><cTribNac>140101</cTribNac><xDescServ>SERVICO TESTE</xDescServ></cServ></serv>'
            '<valores><vServPrest><vServ>1680.00</vServ></vServPrest></valores></infDPS></DPS></infNFSe></NFSe>')


class PdfEmitida(unittest.TestCase):
    def setUp(self):
        self.con = db.connect()
        db.init_db(self.con)

    def _nota(self, **arquivos):
        cur = self.con.execute(
            "INSERT INTO fiscal_notas (empresa, tipo, padrao, status, numero, data_emissao, tomador, servico, itens, valores, criado_em) "
            "VALUES ('ILUMINAR','NFSE','municipal','autorizada','294','2026-11-23','{\"nome\":\"Cliente Teste\"}','{}','[]','{}','2026-11-23')")
        nid = cur.lastrowid
        for k, v in arquivos.items():
            self.con.execute(f"UPDATE fiscal_notas SET {k}=? WHERE id=?", (v, nid))
        self.con.commit()
        return nid

    def test_sorocaba_gera_danfse_do_xml(self):
        x = PASTA / "nfse294.xml"
        x.write_text(XML_NFSE, encoding="utf-8")
        pdf, nome = fiscal.pdf_emitida(self.con, self._nota(xml_path=str(x)))
        self.assertTrue(pdf.startswith(b"%PDF"))
        self.assertEqual(nome, "2026-11-23_NF 294_Cliente Teste.pdf")

    def test_xml_tem_preferencia_e_sai_com_a_marca(self):
        """25/11/2026: com XML sai o PDF no visual da marca (logo + QR Code), mesmo com PDF anexado."""
        p = PASTA / "anexo.pdf"
        p.write_bytes(b"%PDF-1.4 anexado")
        x = PASTA / "outro.xml"
        x.write_text(XML_NFSE, encoding="utf-8")
        pdf, _ = fiscal.pdf_emitida(self.con, self._nota(pdf_path=str(p), xml_path=str(x)))
        self.assertNotEqual(pdf, b"%PDF-1.4 anexado")
        self.assertIn(b"/Subtype /Image", pdf)                    # logo da Iluminar
        self.assertIn(b"/URI (https://www.nfse.gov.br/ConsultaPublica", pdf)    # QR Code clicável

    def test_pdf_anexado_quando_nao_tem_xml(self):
        p = PASTA / "anexo2.pdf"
        p.write_bytes(b"%PDF-1.4 anexado")
        pdf, _ = fiscal.pdf_emitida(self.con, self._nota(pdf_path=str(p)))
        self.assertEqual(pdf, b"%PDF-1.4 anexado")

    def test_recebida_continua_neutra(self):
        from lumeris import danfse
        self.assertNotIn(b"/Subtype /Image", danfse.gerar(XML_NFSE))

    def test_sem_arquivo_da_erro_claro(self):
        with self.assertRaises(ValueError) as e:
            fiscal.pdf_emitida(self.con, self._nota())
        self.assertIn("não tem XML nem PDF", str(e.exception))


if __name__ == "__main__":
    unittest.main()
