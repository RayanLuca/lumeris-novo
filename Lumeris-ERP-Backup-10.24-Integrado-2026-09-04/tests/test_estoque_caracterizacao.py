"""Caracterização do bloco Estoque (antes da divisão do estoque.py em arquivos, 16/11/2026): cada operação de
estoque_casos.py responde com a mesma forma (tipo, chaves ou erro). Se um caso mudar de propósito, regenere com
LUMERIS_GRAVAR_ESTOQUE=1."""
import json
import os
import unittest
from pathlib import Path

import test_core  # noqa: F401,E402  (põe o backend no caminho)
import estoque_casos as bc  # noqa: E402
from fiscal_casos import forma  # noqa: E402

ARQ = Path(__file__).with_name("estoque_formas.json")


class CaracterizacaoEstoque(unittest.TestCase):
    def test_mesma_forma_em_todas_as_operacoes(self):
        atual = [[nome, forma(r)] for nome, r in bc.rodar()]
        if os.environ.get("LUMERIS_GRAVAR_ESTOQUE") == "1" or not ARQ.exists():
            ARQ.write_text(json.dumps(atual, ensure_ascii=False, indent=1), encoding="utf-8")
            self.skipTest(f"referência gravada em {ARQ.name}")
        esperado = json.loads(ARQ.read_text(encoding="utf-8"))
        self.assertEqual([n for n, _ in atual], [n for n, _ in esperado], "a lista de casos mudou: regenere a referência")
        for (nome, f), (_, e) in zip(atual, esperado):
            with self.subTest(caso=nome):
                self.assertEqual(f, e)



class BugsEstoque(unittest.TestCase):
    """Item 14 de BUGS_ENCONTRADOS_REFATORACAO.md: centro com nome repetido dá mensagem clara (antes: erro genérico)."""

    def setUp(self):
        from lumeris import db, estoque, server
        self.antes = bc.ambiente_isolado()
        self.con = db.connect()
        db.init_db(self.con)
        self.e, self.s = estoque, server

    def tearDown(self):
        self.con.close()
        bc.restaurar(self.antes)

    def centros(self, nome):
        return self.con.execute("SELECT COUNT(*) FROM estoque_centros WHERE nome=?", (nome,)).fetchone()[0]

    def test_14_centro_repetido(self):
        with self.assertRaises(self.s.ApiError) as e:                         # criar com nome que já existe
            self.s.route("POST", "estoque/centros", {}, {"nome": "EPI"}, self.con)
        self.assertEqual((e.exception.status, str(e.exception)), (400, "Já existe um centro com esse nome."))
        self.assertEqual(self.centros("EPI"), 1)
        novo = self.s.route("POST", "estoque/centros", {}, {"nome": "Ferramentas teste", "codigo_dre": 62}, self.con)["id"]
        with self.assertRaises(ValueError) as e2:                              # renomear para um nome que já existe
            self.e.salvar_centro(self.con, {"nome": "EPI"}, novo)
        self.assertEqual(str(e2.exception), "Já existe um centro com esse nome.")
        self.e.salvar_centro(self.con, {"nome": "Ferramentas teste", "codigo_dre": 62, "ativo": 0}, novo)   # o próprio nome: pode
        self.assertEqual(self.centros("Ferramentas teste"), 1)

    def test_14_centro_igual_ao_mesmo_tempo(self):
        from test_core import simultaneas
        res = simultaneas(lambda c: self.e.salvar_centro(c, {"nome": "Centro duplo"}), n=3)
        self.assertEqual(sum(1 for r, err in res if err is None), 1, res)
        self.assertTrue(all(str(err) == "Já existe um centro com esse nome." for _, err in res if err is not None), res)
        self.assertEqual(self.centros("Centro duplo"), 1)


if __name__ == "__main__":
    unittest.main()

