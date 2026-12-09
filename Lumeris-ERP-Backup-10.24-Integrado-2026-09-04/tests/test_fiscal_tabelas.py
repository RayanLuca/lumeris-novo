"""Tabelas oficiais da Receita (CST/cClassTrib/NBS/NCM) e conferente com a calculadora oficial (23/11/2026).
Execute:  python tests/test_fiscal_tabelas.py
A parte "CalculadoraReal" só roda se a calculadora estiver no ar em 127.0.0.1:8080 (senão é pulada)."""
import datetime as dt
import json
import os
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "vendor"))
sys.path.insert(0, str(ROOT / "backend"))
os.environ["LUMERIS_DB"] = str(Path(tempfile.mkdtemp()) / "t.db")
os.environ["LUMERIS_BACKUP"] = str(Path(tempfile.mkdtemp()))

from lumeris import fiscal_produtos as fp  # noqa: E402
from lumeris import fiscal_regras as fr  # noqa: E402
from lumeris import fiscal_tabelas as ft  # noqa: E402

D26, D27 = dt.date(2026, 11, 20), dt.date(2027, 3, 10)
TOM = {"nome": "Cliente", "cpf_cnpj": "529.982.247-25", "cod_municipio": "3552205", "uf": "SP", "ind_ie": "9"}
MOD = {"descricao": "MODULO", "ncm": "85414300", "cfop": "5102", "cst": "00", "aliq_icms": 18, "qtd": 10, "v_unit": 1000}


class Tabelas(unittest.TestCase):
    def test_tabela_carregada(self):
        i = ft.info()
        self.assertTrue(i["carregada"])
        self.assertGreater(i["qtd_cclasstrib"], 100)
        self.assertGreater(i["qtd_ncm"], 5000)

    def test_codigos_certos_nao_avisam(self):
        self.assertEqual(ft.problemas("000", "000001", ncm="85414300"), [])
        self.assertEqual(ft.problemas("000", "000001", nbs="120029000", documento="NFS-e"), [])

    def test_codigos_errados_avisam(self):
        p = ft.problemas("200", "000001", ncm="85414399")
        self.assertTrue(any("é do CST 000" in x for x in p))
        self.assertTrue(any("778" in x for x in p))
        self.assertTrue(ft.problemas("000", "999999"))

    def test_cadastro_recusa_codigo_inexistente(self):
        with self.assertRaises(ValueError):
            fp._limpar("cclasstrib", "999999")
        with self.assertRaises(ValueError):
            fp._limpar("ibs_cst", "123")
        self.assertEqual(fp._limpar("cclasstrib", "200046"), "200046")      # operações com bens imóveis (redução 50%)

    def test_busca(self):
        r = ft.buscar("cclasstrib", "bens imóveis")
        self.assertTrue(any(x["codigo"] == "200046" and x["reducao"].get("CBS") == 50.0 for x in r))


class _Fake(BaseHTTPRequestHandler):
    resposta = {}
    recebido = []

    def do_POST(self):                                     # noqa: N802
        corpo = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        _Fake.recebido.append(corpo)
        b = json.dumps(_Fake.resposta).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def log_message(self, *a):
        pass


def _obj(vbc, vcbs, vuf, vmun, estado="CALCULADO"):
    return {"objetos": [{"nObj": 1, "estadoItem": estado, "tribCalc": {"IBSCBS": {"gIBSCBS": {
        "vBC": f"{vbc:.2f}", "gIBSUF": {"vIBSUF": f"{vuf:.2f}"}, "gIBSMun": {"vIBSMun": f"{vmun:.2f}"}, "gCBS": {"vCBS": f"{vcbs:.2f}"}}}}}]}


class Conferente(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = HTTPServer(("127.0.0.1", 0), _Fake)
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
        os.environ["LUMERIS_CALCULADORA"] = "1"
        os.environ["LUMERIS_CALCULADORA_URL"] = f"http://127.0.0.1:{cls.srv.server_port}/api/calculadora"

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()
        os.environ.pop("LUMERIS_CALCULADORA", None)
        os.environ.pop("LUMERIS_CALCULADORA_URL", None)

    def setUp(self):
        ft._RESP.clear()
        _Fake.recebido.clear()

    def nota(self):
        return {"tipo": "NFE", "tomador": TOM, "itens": [MOD], "servico": {}}

    def test_bate_sem_aviso_e_manda_aliquota_em_2027(self):
        cfg = {"crt": "3"}
        n = self.nota()
        v = fr.calcular(n, cfg, D27)          # base 10000 − ICMS 1800 = 8200; CBS 11,2% = 918,40; IBS 4,10 + 4,10
        _Fake.resposta = _obj(8200, 918.40, 4.10, 4.10)
        self.assertEqual(ft.conferir(n, cfg, v, D27), [])
        it = _Fake.recebido[0]["itens"][0]
        self.assertEqual((it["cst"], it["cClassTrib"], it["ncm"], it["baseCalculo"]), ("000", "000001", "85414300", 8200.0))
        self.assertEqual(it["aliquotasNominais"], {"cbs": 11.2, "ibsEstadual": 0.05, "ibsMunicipal": 0.05})

    def test_2026_nao_manda_aliquota(self):
        cfg = {"crt": "3"}
        n = self.nota()
        _Fake.resposta = _obj(10000, 90, 10, 0)
        self.assertEqual(ft.conferir(n, cfg, fr.calcular(n, cfg, D26), D26), [])
        self.assertNotIn("aliquotasNominais", _Fake.recebido[0]["itens"][0])

    def test_diferenca_vira_aviso(self):
        cfg = {"crt": "3"}
        n = self.nota()
        _Fake.resposta = _obj(8200, 918.41, 4.10, 4.10)
        av = ft.conferir(n, cfg, fr.calcular(n, cfg, D27), D27)
        self.assertEqual(len(av), 1)
        self.assertIn("vCBS", av[0])

    def test_inconsistencia_vira_aviso(self):
        cfg = {"crt": "3"}
        n = self.nota()
        _Fake.resposta = {"objetos": [{"nObj": 1, "estadoItem": "INCONSISTENCIA_ENTRADA",
                                       "erros": [{"code": "REG-011", "title": "NCM não vinculada", "detail": "x"}]}]}
        av = ft.conferir(n, cfg, fr.calcular(n, cfg, D27), D27)
        self.assertTrue(av and "REG-011" in av[0])

    def test_simples_no_das_nao_confere(self):
        cfg = {"crt": "1", "sn_p_cbs": 2, "sn_p_ibs": 0.02}
        n = self.nota()
        self.assertEqual(ft.conferir(n, cfg, fr.calcular(n, cfg, D27), D27), [])
        self.assertEqual(_Fake.recebido, [])

    def test_desligada_so_avisa(self):
        os.environ["LUMERIS_CALCULADORA_URL"] = "http://127.0.0.1:9/api/calculadora"
        try:
            cfg = {"crt": "3"}
            n = self.nota()
            av = ft.conferir(n, cfg, fr.calcular(n, cfg, D27), D27)
            self.assertTrue(av and "desligada" in av[0])
        finally:
            os.environ["LUMERIS_CALCULADORA_URL"] = f"http://127.0.0.1:{self.srv.server_port}/api/calculadora"


class CalculadoraReal(unittest.TestCase):
    """Confere o cálculo do sistema contra a calculadora oficial de verdade (se estiver rodando)."""
    def setUp(self):
        os.environ["LUMERIS_CALCULADORA"] = "1"
        os.environ.pop("LUMERIS_CALCULADORA_URL", None)
        ft._RESP.clear()
        if not ft.no_ar():
            self.skipTest("calculadora oficial não está rodando em 127.0.0.1:8080")

    def tearDown(self):
        os.environ.pop("LUMERIS_CALCULADORA", None)

    def test_nfe_iluminar_2026_e_2027(self):
        cfg = {"crt": "3"}
        n = {"tipo": "NFE", "tomador": TOM, "servico": {"frete": 150},
             "itens": [MOD, {"descricao": "CABO", "ncm": "85444900", "cfop": "5102", "cst": "00", "aliq_icms": 18, "qtd": 3, "v_unit": 333.33}]}
        for d in (D26, D27):
            self.assertEqual(ft.conferir(n, cfg, fr.calcular(n, cfg, d), d), [], d)

    def test_nfse_iluminar_2026(self):
        cfg = {"crt": "3", "cbs_pct": 0.9, "ibs_pct": 0.1}
        n = {"tipo": "NFSE", "tomador": TOM, "servico": {"valor": 3500, "fiscal": {
            "nbs": "1.2002.90.00", "ibs_cst": "000", "cclasstrib": "000001", "aliq_iss": 5, "pis_pct": 1.65, "cofins_pct": 7.6,
            "base_ibs_cbs": "liquida", "cbs_pct": 0.9, "ibs_pct": 0.1}}}
        self.assertEqual(ft.conferir(n, cfg, fr.calcular(n, cfg, D26), D26), [])


if __name__ == "__main__":
    unittest.main(verbosity=2)
