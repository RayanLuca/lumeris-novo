"""Caracterização do bloco Pessoas (antes da divisão do pessoas.py em arquivos, 16/11/2026): cada operação de
pessoas_casos.py responde com a mesma forma (tipo, chaves ou erro). Se um caso mudar de propósito, regenere com
LUMERIS_GRAVAR_PESSOAS=1."""
import json
import os
import unittest
from pathlib import Path

import test_core  # noqa: F401,E402  (põe o backend no caminho)
import pessoas_casos as bc  # noqa: E402
from fiscal_casos import forma  # noqa: E402

ARQ = Path(__file__).with_name("pessoas_formas.json")


class CaracterizacaoPessoas(unittest.TestCase):
    def test_mesma_forma_em_todas_as_operacoes(self):
        atual = [[nome, forma(r)] for nome, r in bc.rodar()]
        if os.environ.get("LUMERIS_GRAVAR_PESSOAS") == "1" or not ARQ.exists():
            ARQ.write_text(json.dumps(atual, ensure_ascii=False, indent=1), encoding="utf-8")
            self.skipTest(f"referência gravada em {ARQ.name}")
        esperado = json.loads(ARQ.read_text(encoding="utf-8"))
        self.assertEqual([n for n, _ in atual], [n for n, _ in esperado], "a lista de casos mudou: regenere a referência")
        for (nome, f), (_, e) in zip(atual, esperado):
            with self.subTest(caso=nome):
                self.assertEqual(f, e)




class BugsPessoas(unittest.TestCase):
    """Item 16 de BUGS_ENCONTRADOS_REFATORACAO.md: excluir escala com texto no lugar do id dá 404 com mensagem clara."""

    def setUp(self):
        from lumeris import db, pessoas, server
        self.antes = bc.ambiente_isolado()
        self.con = db.connect()
        db.init_db(self.con)
        self.p, self.s = pessoas, server
        fid = pessoas.salvar_funcionario(self.con, {"nome": "Teste", "tipo": "CLT", "area": "ADM", "salario": 1000})
        pessoas.salvar_escala(self.con, {"funcionarios": [fid], "destino": "escritorio", "de": "2026-11-17", "ate": "2026-11-18"})

    def tearDown(self):
        self.con.close()
        bc.restaurar(self.antes)

    def escalas(self):
        return self.con.execute("SELECT COUNT(*) FROM escala").fetchone()[0]

    def test_16_excluir_escala_com_texto(self):
        for rid in ("abc", "None", "1x"):
            with self.subTest(rid=rid):
                with self.assertRaises(self.s.ApiError) as e:
                    self.s.route("DELETE", f"pessoas/escala/{rid}", {}, {}, self.con)
                self.assertEqual((e.exception.status, str(e.exception)), (404, "Escala não encontrada."))
        self.assertEqual(self.escalas(), 1)                                      # nada apagado
        eid = self.con.execute("SELECT id FROM escala").fetchone()[0]
        self.assertEqual(self.s.route("DELETE", f"pessoas/escala/{eid}", {}, {}, self.con), [])   # o normal segue igual
        self.assertEqual(self.escalas(), 0)

    def test_17_editar_e_excluir_funcionario_com_texto(self):
        nome = lambda: self.con.execute("SELECT nome FROM funcionarios").fetchone()[0]          # noqa: E731
        for metodo in ("PUT", "DELETE"):
            for rid in ("abc", "1x"):
                with self.subTest(metodo=metodo, rid=rid):
                    with self.assertRaises(self.s.ApiError) as e:
                        self.s.route(metodo, f"pessoas/funcionarios/{rid}", {}, {"nome": "Outro", "tipo": "CLT"}, self.con)
                    self.assertEqual((e.exception.status, str(e.exception)), (404, "Funcionário não encontrado."))
        self.assertEqual((self.con.execute("SELECT COUNT(*) FROM funcionarios").fetchone()[0], nome()), (1, "Teste"))   # nada mudou
        fid = self.con.execute("SELECT id FROM funcionarios").fetchone()[0]
        self.s.route("PUT", f"pessoas/funcionarios/{fid}", {}, {"nome": "Teste 2", "tipo": "CLT", "area": "ADM", "salario": 1000}, self.con)
        self.assertEqual(nome(), "Teste 2")                                    # com o número certo segue igual


if __name__ == "__main__":
    unittest.main()



