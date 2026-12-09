"""Caracterização da server.route(): cada bloco de rota responde com a mesma forma (tipo, chaves ou erro) de antes da
refatoração de 2026-11-16. Se algum caso mudar de propósito, regenere com LUMERIS_GRAVAR_ROTAS=1."""
import json
import os
import unittest
from pathlib import Path

from test_core import novo_banco  # noqa: E402  (prepara o banco temporário)
from lumeris import server  # noqa: E402
import rotas_casos as rc  # noqa: E402

ARQ = Path(__file__).with_name("rotas_formas.json")


class CaracterizacaoRotas(unittest.TestCase):
    def setUp(self):
        self.antes = rc.ambiente_isolado()
        self.con = novo_banco()
        rc.preparar(self.con)

    def tearDown(self):
        self.con.close()
        rc.restaurar(self.antes)

    def test_mesma_forma_de_resposta_em_todas_as_rotas(self):
        atual = [[f"{m} /{c} {json.dumps(q, sort_keys=True)}", rc.forma(r)] for (m, c, q), r in rc.executar(server.route, self.con)]
        if os.environ.get("LUMERIS_GRAVAR_ROTAS") == "1" or not ARQ.exists():
            ARQ.write_text(json.dumps(atual, ensure_ascii=False, indent=1), encoding="utf-8")
            self.skipTest(f"referência gravada em {ARQ.name}")
        esperado = json.loads(ARQ.read_text(encoding="utf-8"))
        self.assertEqual([c for c, _ in atual], [c for c, _ in esperado], "a lista de casos mudou: regenere a referência")
        for (caso, f), (_, e) in zip(atual, esperado):
            with self.subTest(caso=caso):
                self.assertEqual(f, e)


class BugsDasRotas(unittest.TestCase):
    """Os 8 itens de BUGS_ENCONTRADOS_REFATORACAO.md: endereço mal formado dá mensagem clara (400/404), nunca erro interno."""

    def setUp(self):
        self.antes = rc.ambiente_isolado()
        self.con = novo_banco()
        rc.preparar(self.con)

    def tearDown(self):
        self.con.close()
        rc.restaurar(self.antes)

    def erro(self, metodo, caminho, corpo=None, q=None):
        with self.assertRaises(server.ApiError) as e:
            server.route(metodo, caminho, q or {}, corpo or {}, self.con)
        return e.exception.status, str(e.exception)

    def test_1_meta_invalida_nao_grava_nenhuma(self):
        self.con.execute("UPDATE kpi_metas SET meta=NULL"); self.con.commit()
        st, msg = self.erro("PUT", "kpis/metas", {"receita_bruta": {"meta": "100"}, "ebitda": {"meta": "abc"}})
        self.assertEqual(st, 400)
        self.assertIn("ebitda", msg)
        self.assertEqual(self.con.execute("SELECT COUNT(*) FROM kpi_metas WHERE meta IS NOT NULL").fetchone()[0], 0)
        self.assertEqual(server.route("PUT", "kpis/metas", {}, {"receita_bruta": {"meta": "100"}}, self.con), {"ok": True})
        self.assertEqual(self.con.execute("SELECT meta FROM kpi_metas WHERE chave='receita_bruta'").fetchone()[0], 100.0)

    def test_2_a_5_numero_no_endereco(self):
        for metodo, caminho in (("PUT", "plano/xyz"), ("DELETE", "depara/abc"), ("PUT", "custos/abc"),
                                ("DELETE", "instalacao/abc"), ("PUT", "custos/preparar-mes")):
            with self.subTest(caminho=caminho):
                self.assertEqual(self.erro(metodo, caminho), (404, "Rota não encontrada."))

    def test_6_forma_pagamento_com_id_texto(self):
        for metodo in ("GET", "PUT"):
            self.assertEqual(self.erro(metodo, "forma-pagamento/instalacao/abc"), (404, "Cadastro não encontrado."))
        self.assertEqual(server.route("GET", "forma-pagamento/instalacao/1", {}, {}, self.con)["ref"], 1)

    def test_7_contas_so_le_na_raiz(self):
        self.assertEqual(self.erro("GET", "contas/qualquer-coisa"), (404, "Rota não encontrada."))
        self.assertIn("itens", server.route("GET", "contas", {}, {}, self.con))

    def test_8_backup_endereco_errado(self):
        self.assertEqual(self.erro("POST", "backup/qualquer-coisa"), (404, "Rota não encontrada."))
        self.assertEqual(self.erro("GET", "backup/qualquer-coisa"), (404, "Rota não encontrada."))
        criado = server.route("POST", "backup", {}, {}, self.con)["arquivo"]
        self.assertIn(criado, [b["arquivo"] for b in server.route("GET", "backup", {}, {}, self.con)])


if __name__ == "__main__":
    unittest.main()
