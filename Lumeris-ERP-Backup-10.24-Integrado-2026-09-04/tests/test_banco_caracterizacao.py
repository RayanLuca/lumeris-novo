"""Caracterização do bloco Banco (antes da divisão do banco.py em arquivos, 16/11/2026): cada operação de
banco_casos.py responde com a mesma forma (tipo, chaves ou erro). Se um caso mudar de propósito, regenere com
LUMERIS_GRAVAR_BANCO=1."""
import json
import os
import unittest
from pathlib import Path

import test_core  # noqa: F401,E402  (põe o backend no caminho)
import banco_casos as bc  # noqa: E402
from fiscal_casos import forma  # noqa: E402

ARQ = Path(__file__).with_name("banco_formas.json")


class CaracterizacaoBanco(unittest.TestCase):
    def test_mesma_forma_em_todas_as_operacoes(self):
        atual = [[nome, forma(r)] for nome, r in bc.rodar()]
        if os.environ.get("LUMERIS_GRAVAR_BANCO") == "1" or not ARQ.exists():
            ARQ.write_text(json.dumps(atual, ensure_ascii=False, indent=1), encoding="utf-8")
            self.skipTest(f"referência gravada em {ARQ.name}")
        esperado = json.loads(ARQ.read_text(encoding="utf-8"))
        self.assertEqual([n for n, _ in atual], [n for n, _ in esperado], "a lista de casos mudou: regenere a referência")
        for (nome, f), (_, e) in zip(atual, esperado):
            with self.subTest(caso=nome):
                self.assertEqual(f, e)


class BugsBanco(unittest.TestCase):
    """Item 12 de BUGS_ENCONTRADOS_REFATORACAO.md: tipo da conta financeira fora da lista é recusado."""

    def setUp(self):
        from lumeris import banco, db, server
        self.antes = bc.ambiente_isolado()
        self.con = db.connect()
        db.init_db(self.con)
        self.b, self.s = banco, server

    def tearDown(self):
        self.con.close()
        bc.restaurar(self.antes)

    def contas(self):
        return self.con.execute("SELECT COUNT(*) FROM contas_fin").fetchone()[0]

    def test_12_tipo_de_conta_fora_da_lista(self):
        antes = self.contas()
        with self.assertRaises(self.s.ApiError) as e:
            self.s.route("POST", "banco/contas", {}, {"nome": "X", "tipo": "Cofre"}, self.con)
        self.assertEqual(e.exception.status, 400)
        self.assertIn("Tipo de conta inválido", str(e.exception))
        self.assertEqual(self.contas(), antes)                                  # nada gravado
        with self.assertRaises(ValueError):                                    # alterar também confere
            self.b.salvar_conta(self.con, {"tipo": "Cofre"}, 1)
        for t in self.b.TIPOS_CONTA:                                           # todos os da lista continuam valendo
            self.b.salvar_conta(self.con, {"nome": f"Conta {t}", "tipo": t})
        self.assertEqual(self.contas(), antes + len(self.b.TIPOS_CONTA))
        cid = self.b.salvar_conta(self.con, {"nome": "Sem tipo"})              # sem tipo: continua "Conta corrente"
        self.assertEqual(self.b._conta(self.con, cid)["tipo"], "Conta corrente")
        self.b.salvar_conta(self.con, {"nome": "Só renomear"}, cid)            # editar sem mandar tipo: não confere tipo
        self.assertEqual(self.b._conta(self.con, cid)["nome"], "Só renomear")


if __name__ == "__main__":
    unittest.main()
