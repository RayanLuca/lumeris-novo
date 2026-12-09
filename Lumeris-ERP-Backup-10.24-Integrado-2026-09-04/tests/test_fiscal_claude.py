"""Botão "Conferir com o Claude" (23/11/2026): resumo mascarado, chamada em segundo plano e acesso só local.
Usa um claude.exe FALSO (script) — não chama o Claude de verdade. Execute:  python tests/test_fiscal_claude.py"""
import json
import os
import sys
import tempfile
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "vendor"))
sys.path.insert(0, str(ROOT / "backend"))
os.environ["LUMERIS_DB"] = str(Path(tempfile.mkdtemp()) / "t.db")
os.environ["LUMERIS_BACKUP"] = str(Path(tempfile.mkdtemp()))

from lumeris import db, fiscal_claude as fc, server  # noqa: E402

PASTA = Path(tempfile.mkdtemp())
FAKE_PY = PASTA / "fake.py"
FAKE_PY.write_text(
    "import sys, json\n"
    "entrada = sys.stdin.read()\n"
    "open(sys.argv[0] + '.in', 'w', encoding='utf-8').write(json.dumps({'args': sys.argv[1:], 'stdin': entrada}))\n"
    "print(json.dumps({'type': 'result', 'is_error': False, 'result': 'PODE EMITIR (Verde)\\nTudo certo.', 'duration_ms': 1200}))\n",
    encoding="utf-8")
FAKE = PASTA / "claude_fake.cmd"
FAKE.write_text(f'@"{sys.executable}" "{FAKE_PY}" %*\n', encoding="utf-8")

NOTA = {"tipo": "NFE", "empresa": "ILUMINAR", "tomador": {"nome": "João da Silva", "cpf_cnpj": "529.982.247-25", "uf": "SP",
        "cod_municipio": "3552205", "email": "joao@exemplo.com", "telefone": "15999999999", "logradouro": "Rua X", "ind_ie": "9"},
        "itens": [{"descricao": "MODULO", "ncm": "85414300", "cfop": "5102", "cst": "40", "cbenef": "SP010300", "qtd": 2, "v_unit": 900}],
        "servico": {}}


class Resumo(unittest.TestCase):
    def setUp(self):
        self.con = db.connect()
        db.init_db(self.con)

    def tearDown(self):
        self.con.close()

    def test_mascara(self):
        self.assertEqual(fc.mascarar_doc("529.982.247-25"), "***.982.247-**")
        self.assertEqual(fc.mascarar_doc("45.563.388/0001-77"), "**.563.388/0001-**")

    def test_resumo_sem_dados_pessoais(self):
        from lumeris import fiscal
        r = fc.resumo(self.con, NOTA, fiscal.validar(self.con, NOTA))
        texto = json.dumps(r, ensure_ascii=False)
        for proibido in ("João", "Silva", "joao@exemplo.com", "15999999999", "Rua X", "529.982.247-25", "52998224725"):
            self.assertNotIn(proibido, texto)
        self.assertEqual(r["destinatario"]["tipo"], "PF")
        self.assertEqual(r["itens"][0]["cbenef"], "SP010300")


class Chamada(unittest.TestCase):
    def setUp(self):
        os.environ["LUMERIS_CLAUDE_CLI"] = str(FAKE)
        self.con = db.connect()
        db.init_db(self.con)

    def tearDown(self):
        os.environ.pop("LUMERIS_CLAUDE_CLI", None)
        self.con.close()

    def test_roda_em_segundo_plano_com_agente_e_sem_ferramentas_de_escrita(self):
        job = fc.iniciar(self.con, NOTA)["job"]
        for _ in range(100):
            s = fc.situacao(job)
            if s["status"] != "rodando":
                break
            time.sleep(0.1)
        self.assertEqual(s["status"], "pronto", s)
        self.assertTrue(s["resposta"].startswith("PODE EMITIR"))
        ent = json.loads(Path(str(FAKE_PY) + ".in").read_text(encoding="utf-8"))
        a = ent["args"]
        self.assertIn("--agent", a)
        self.assertEqual(a[a.index("--agent") + 1], "fiscal-lumeris")
        proib = a[a.index("--disallowedTools") + 1:]
        for t in ("Bash", "PowerShell", "Edit", "Write"):
            self.assertIn(t, proib)
        self.assertIn("***.982.247-**", ent["stdin"])
        self.assertNotIn("João", ent["stdin"])

    def test_indisponivel(self):
        os.environ["LUMERIS_CLAUDE_CLI"] = str(PASTA / "nao_existe.exe")
        self.assertFalse(fc.disponivel()["disponivel"])
        with self.assertRaises(ValueError):
            fc.iniciar(self.con, NOTA)


class Acesso(unittest.TestCase):
    def test_pela_rede_recusa(self):
        con = db.connect()
        db.init_db(con)
        try:
            for papel in ("master", "operador"):
                with self.assertRaises(server.ApiError) as e:
                    server.route("GET", "fiscal/conferir-claude", {}, {}, con, papel)
                self.assertEqual(e.exception.args[1] if len(e.exception.args) > 1 else getattr(e.exception, "status", 403), 403)
        finally:
            con.close()


if __name__ == "__main__":
    unittest.main(verbosity=2)
