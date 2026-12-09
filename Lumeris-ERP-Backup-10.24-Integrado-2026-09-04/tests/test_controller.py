"""Relatórios › Análise Controller (30/11/2026): pacote de evidências, conferência dos números, chamada em segundo plano
com um claude.exe FALSO e acesso só do administrador. Execute:  python tests/test_controller.py"""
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

from lumeris import controller_claude as cc, controller_pacote as cp, db, server  # noqa: E402

PASTA = Path(tempfile.mkdtemp())
FAKE_PY = PASTA / "fake.py"
RESPOSTA = ("**Situação: AMARELO** — saldos divergem.\\n\\n## 1. Resumo executivo\\nReceita de R$ 1.000,00 e "
            "valor inventado de R$ 777.777,77.")
FAKE_PY.write_text(
    "import sys, json\n"
    "entrada = sys.stdin.read()\n"
    "open(sys.argv[0] + '.in', 'w', encoding='utf-8').write(json.dumps({'args': sys.argv[1:], 'stdin': entrada}))\n"
    f"print(json.dumps({{'type': 'result', 'is_error': False, 'result': \"{RESPOSTA}\", 'duration_ms': 61000}}))\n",
    encoding="utf-8")
FAKE = PASTA / "claude_fake.cmd"
FAKE.write_text(f'@"{sys.executable}" "{FAKE_PY}" %*\n', encoding="utf-8")


def _con():
    con = db.connect()
    db.init_db(con)
    return con


class Pacote(unittest.TestCase):
    def test_banco_vazio_nao_quebra_e_avisa_limitacoes(self):
        con = _con()
        try:
            p = cp.montar(con, "TOTAL", 2026, 11)
        finally:
            con.close()
        self.assertEqual(p["meta"]["mes_ref"], "2026-11")
        self.assertFalse(p["projecao"]["estatistica"]["suficiente"])
        self.assertTrue(any("balanço" in l for l in p["limitacoes"]))
        json.dumps(p, ensure_ascii=False)           # serializável

    def test_adiantamentos_de_clientes(self):
        """3/12/2026: recebido de obra não entregue é adiantamento; obra entregue fica fora do ajuste."""
        import datetime as dt
        con = _con()
        try:
            con.execute("INSERT INTO instalacao (id_projeto, venda_valor, entrada, data_conclusao, empresa) "
                        "VALUES ('T1', 100000, 30000, NULL, 'ILUMINAR')")
            con.execute("INSERT INTO instalacao (id_projeto, venda_valor, entrada, data_conclusao, empresa) "
                        "VALUES ('T2', 50000, 10000, '2026-11-05', 'ILUMINAR')")
            con.commit()
            a = cp._adiantamentos(con, "TOTAL", dt.date(2026, 11, 30))
            p = cp.montar(con, "TOTAL", 2026, 11, hoje=dt.date(2026, 12, 3))
        finally:
            con.close()
        self.assertEqual(a["adiantamentos_clientes"], 30000.0)
        self.assertEqual(a["receber_obras_nao_entregues"], 70000.0)
        self.assertEqual(a["projetos_nao_entregues"], 1)
        aj = p["capital_de_giro"]["ajuste_adiantamentos"]
        self.assertEqual(aj["ncg_ajustada"], round(p["capital_de_giro"]["ncg_aproximada"] - 100000.0, 2))
        self.assertIn("comercial", p)

    def test_mes_em_andamento(self):
        import datetime as dt
        con = _con()
        try:
            aberto = cp.montar(con, "TOTAL", 2026, 11, hoje=dt.date(2026, 11, 10))
            fechado = cp.montar(con, "TOTAL", 2026, 10, hoje=dt.date(2026, 11, 10))
        finally:
            con.close()
        self.assertTrue(aberto["meta"]["mes_em_andamento"])
        self.assertEqual(aberto["meta"]["dias_decorridos_no_mes"], 10)
        self.assertTrue(aberto["limitacoes"][0].startswith("MÊS EM ANDAMENTO"))
        self.assertTrue(aberto["procedimentos_analiticos"]["mes_parcial"])
        self.assertFalse(fechado["meta"]["mes_em_andamento"])
        # 1º/12/2026: aplicações aparecem à parte (não somam ao saldo das contas correntes)
        self.assertIn("aplicacoes_financeiras", aberto["caixa"])
        self.assertEqual(aberto["caixa"]["saldo_contas_correntes"], 0.0)

    def test_mascara_estavel(self):
        m = cp.Mascara()
        self.assertEqual(m("João"), "Cliente A")
        self.assertEqual(m("Maria"), "Cliente B")
        self.assertEqual(m(" joão "), "Cliente A")

    def test_folha_e_pix_nao_levam_nome(self):
        self.assertEqual(cp._favorecido("José Pereira", "Salários CLT"), "Pessoa (folha)")
        self.assertEqual(cp._favorecido('Pix enviado: "Cp :123-FULANO DE TAL"', None), "Pix (descrição do banco)")
        self.assertEqual(cp._favorecido("AVT DISTRIBUIDORA", "KIT Fotovoltaico"), "AVT DISTRIBUIDORA")

    def test_limiar_nbc_ta_520(self):
        contas = {1: {"codigo": 1, "nome": "X", "natureza": "Fixo", "valores": {"2026-09": 10000, "2026-10": 10000, "2026-11": 12000}}}
        S = {"rb": {"2026-09": 100000, "2026-10": 100000, "2026-11": 100000}}
        r = cp._procedimentos(contas, S, ["2026-09", "2026-10"], "2026-11")
        it = r["itens"][0]
        self.assertEqual(it["esperado"], 10000)
        self.assertEqual(it["limiar"], 1500)        # 15% de 10.000 > 1% de 100.000 > R$ 1.000
        self.assertTrue(it["acima"])                # diferença de 2.000


class Conferencia(unittest.TestCase):
    PAC = {"dre": {"linhas": {"rb": {"mes_ref": 569361.86, "mes_anterior": 283393.5}, "rl": {"mes_ref": 544177.46}}},
           "caixa": {"saldos": {"por_extratos": 189111.48, "por_contas_do_banco": 199115.27}, "realizado_mes_ref": {}},
           "x": {"margem_pct": 22.76, "lucro": 137562.45}}

    def test_aceita_numero_do_pacote_arredondado_e_conta(self):
        t = ("Receita de R$ 569.361,86 (R$ 569 mil), margem de 22,8%. Diferença de saldo: "
             "R$ 189.111,48 − R$ 199.115,27 = R$ 10.003,79. Lucro de R$ 137,6 mil; 24,2% da receita.")
        v = cc.conferir_numeros(t, self.PAC)
        self.assertEqual(v["sem_origem"], [], v)
        self.assertEqual(v["total"], 8)

    def test_aceita_conta_escrita_sem_rs(self):
        pac = {"a": 11503.60, "b": -6373.91, "c": 3076.0, "d": 2500.0}
        t = ("Em 3 meses, 11.503,60 × 3 = R$ 34.510,80, e o saldo fica em −6.373,91 − 34.510,80 = −R$ 40.884,71. "
             "Soma: 3.076,00 + 2.500,00 = R$ 5.576,00. Errado: 3.076,00 + 2.500,00 = R$ 9.999,00.")
        v = cc.conferir_numeros(t, pac)
        self.assertEqual([s["valor"] for s in v["sem_origem"]], ["R$ 9.999,00"], v)

    def test_marca_numero_inventado(self):
        v = cc.conferir_numeros("O caixa vai a R$ 777.777,77 e a margem a 61,3%.", self.PAC)
        self.assertEqual(v["conferidos"], 0)
        self.assertEqual(len(v["sem_origem"]), 2)

    def test_ignora_datas_e_codigos(self):
        v = cc.conferir_numeros("Projeto IE 1251-07-26 entregue em 16/11/2026.", self.PAC)
        self.assertEqual(v["total"], 0)

    def test_situacao(self):
        self.assertEqual(cc.situacao_do_texto("**Situação: VERMELHO** — falta caixa"), "VERMELHO")


class Chamada(unittest.TestCase):
    def setUp(self):
        os.environ["LUMERIS_CLAUDE_CLI"] = str(FAKE)

    def tearDown(self):
        os.environ.pop("LUMERIS_CLAUDE_CLI", None)

    def test_gera_guarda_e_confere(self):
        con = _con()
        con.close()
        job = cc.iniciar("TOTAL", 2026, 11, "teste")["job"]
        for _ in range(300):
            s = cc.situacao(job)
            if s["status"] != "rodando":
                break
            time.sleep(0.1)
        self.assertEqual(s["status"], "pronto", s)
        ent = json.loads(Path(str(FAKE_PY) + ".in").read_text(encoding="utf-8"))
        a = ent["args"]
        self.assertEqual(a[a.index("--agent") + 1], "controller-lumeris")
        proib = a[a.index("--disallowedTools") + 1:]
        for t in ("Bash", "PowerShell", "Edit", "Write", "WebFetch"):
            self.assertIn(t, proib)
        self.assertIn('"versao_pacote"', ent["stdin"])
        con = _con()
        try:
            r = cc.obter(con, s["id"])
            self.assertEqual(r["situacao"], "AMARELO")
            self.assertEqual(r["autor"], "teste")
            self.assertTrue(any("777.777,77" in x["valor"] for x in r["verificacao"]["sem_origem"]))
            self.assertEqual(cc.listar(con)[0]["id"], s["id"])
        finally:
            con.close()

    def test_indisponivel(self):
        os.environ["LUMERIS_CLAUDE_CLI"] = str(PASTA / "nao_existe.exe")
        self.assertFalse(cc.disponivel()["disponivel"])
        with self.assertRaises(ValueError):
            cc.iniciar("TOTAL", 2026, 11)

    def test_empresa_invalida(self):
        with self.assertRaises(ValueError):
            cc.iniciar("XPTO", 2026, 11)


class Acesso(unittest.TestCase):
    def test_so_admin(self):
        con = _con()
        try:
            for papel in ("master", "operador", "financeiro"):
                for metodo in ("GET", "POST"):
                    with self.assertRaises(server.ApiError) as e:
                        server.route(metodo, "controller", {}, {}, con, papel)
                    self.assertEqual(e.exception.args[1] if len(e.exception.args) > 1 else getattr(e.exception, "status", 403), 403)
            r = server.route("GET", "controller", {}, {}, con, "admin")
            self.assertIn("historico", r)
        finally:
            con.close()


if __name__ == "__main__":
    unittest.main(verbosity=2)
