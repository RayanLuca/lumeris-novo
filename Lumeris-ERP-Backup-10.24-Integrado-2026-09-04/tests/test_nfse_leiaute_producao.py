"""NFS-e Nacional (Lumeris): leiaute por ambiente (24/11/2026, v3.95.2). A produção do Sistema Nacional recusou o leiaute
"atual" (E1235) e aceita o v1.01 de 02/2026; a produção restrita continua com o "atual".
Banco temporário. Execute:  python tests/test_nfse_leiaute_producao.py"""
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "vendor"))
sys.path.insert(0, str(ROOT / "backend"))
os.environ["LUMERIS_DB"] = str(Path(tempfile.mkdtemp()) / "t.db")
os.environ["LUMERIS_BACKUP"] = str(Path(tempfile.mkdtemp()))

from lumeris import db, fiscal as f, nfse_nacional as nn  # noqa: E402

XSD = ROOT / "dados" / "fiscal" / "xsd" / "nfse" / "DPS_v1.01.xsd"
VALIDA = """import javax.xml.XMLConstants; import javax.xml.transform.stream.StreamSource; import javax.xml.validation.*;
import java.io.File; import org.xml.sax.*;
public class Valida { public static void main(String[] a) throws Exception {
  Validator v = SchemaFactory.newInstance(XMLConstants.W3C_XML_SCHEMA_NS_URI).newSchema(new File(a[0])).newValidator();
  v.setErrorHandler(new ErrorHandler() { public void warning(SAXParseException e) {}
    public void error(SAXParseException e) { System.out.println("ERRO: " + e.getMessage()); }
    public void fatalError(SAXParseException e) throws SAXException { throw e; } });
  v.validate(new StreamSource(new File(a[1]))); } }"""


def _java():
    try:
        from lumeris import config
        j = (config.settings().get("calculadora_rtc") or {}).get("java")
    except Exception:
        j = None
    return j if j and Path(j).exists() else shutil.which("java")


class LeiautePorAmbiente(unittest.TestCase):
    def setUp(self):
        self.con = db.connect()
        db.init_db(self.con)

    def _integ(self, emp, prov, amb):     # direto no banco: ativar pela tela exige o certificado A1
        self.con.execute("DELETE FROM fiscal_integracoes WHERE empresa=? AND servico='nfse'", (emp,))
        self.con.execute("INSERT INTO fiscal_integracoes (empresa, servico, provedor, ambiente, ativo) VALUES (?,?,?,?,1)", (emp, "nfse", prov, amb))
        self.con.commit()

    def _destino(self, amb):
        self._integ("LUMERIS", "nacional", amb)
        return nn._destino(self.con, "LUMERIS")

    def test_producao_usa_leiaute_de_fevereiro(self):
        d = self._destino("producao")
        self.assertEqual((d["leiaute"], d["nacional"], d["url"]), ("2026-02", True, "https://sefin.nfse.gov.br/SefinNacional"))

    def test_producao_restrita_continua_no_atual(self):
        d = self._destino("homologacao")
        self.assertEqual((d["leiaute"], d["nacional"]), ("atual", True))

    def test_sorocaba_nao_muda(self):
        self._integ("ILUMINAR", "sorocaba", "producao")
        d = nn._destino(self.con, "ILUMINAR")
        self.assertEqual((d["leiaute"], d["nacional"], d["alg"]), ("2026-02", False, "sha1"))

    def test_dps_simples_de_fevereiro_passa_no_xsd(self):
        java = _java()
        if not java or not XSD.exists():
            self.skipTest("sem Java ou sem o XSD")
        f.salvar_empresa(self.con, "LUMERIS", {"cnpj": "11222333000181", "nfse_p_tot_trib_sn": "7.58", "cod_municipio": "3552205"})
        cfg = f.empresa_cfg(self.con, "LUMERIS")
        md = next(m for m in f.modelos(self.con) if m["empresa"] == "LUMERIS" and m["tipo"] == "NFSE")["dados"]
        tom = {"nome": "Cliente Teste Ltda", "cpf_cnpj": "11.444.777/0001-61", "logradouro": "Rua A", "numero": "1",
               "bairro": "Centro", "cep": "18078467", "cod_municipio": "3552205", "municipio": "Sorocaba", "uf": "SP"}
        nid = f.salvar_nota(self.con, {"empresa": "LUMERIS", "tipo": "NFSE", "padrao": "nacional", "tomador": tom,
                                       "competencia": "2026-11-24", "servico": {"descricao": "Servico", "valor": 1000,
                                                                                "fiscal": {**md, "nbs": "1.2002.90.00"}}})
        _, dps = nn.montar(self.con, f.nota(self.con, nid), cfg, 36, "1", "producao", leiaute="2026-02")
        self.assertIn("<gIBSCBS><CST>000</CST>", dps)
        self.assertIn("<pTotTribSN>7.58</pTotTribSN>", dps)
        pasta = Path(tempfile.mkdtemp())
        (pasta / "Valida.java").write_text(VALIDA, encoding="utf-8")
        (pasta / "dps.xml").write_text(dps, encoding="utf-8")
        out = subprocess.run([java, str(pasta / "Valida.java"), str(XSD), str(pasta / "dps.xml")],
                             capture_output=True, text=True, encoding="latin-1", errors="replace", timeout=120).stdout
        # o padrão da série no XSD usa ^ e $ (que o validador Java lê como letras): a Iluminar é autorizada com esse campo
        erros = [l for l in out.splitlines() if l.startswith("ERRO") and "serie" not in l.lower() and "TSSerieDPS" not in l]
        self.assertEqual(erros, [])


if __name__ == "__main__":
    unittest.main()
