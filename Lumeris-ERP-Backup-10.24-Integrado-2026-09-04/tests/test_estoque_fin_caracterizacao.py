"""Caracterização do controle financeiro do estoque (antes da divisão do estoque_fin.py em arquivos, 16/11/2026): cada operação de
estoque_fin_casos.py responde com a mesma forma (tipo, chaves ou erro). Se um caso mudar de propósito, regenere com
LUMERIS_GRAVAR_ESTOQUE_FIN=1."""
import json
import os
import unittest
from pathlib import Path

import test_core  # noqa: F401,E402  (põe o backend no caminho)
import estoque_fin_casos as bc  # noqa: E402
from fiscal_casos import forma  # noqa: E402

ARQ = Path(__file__).with_name("estoque_fin_formas.json")


class CaracterizacaoEstoqueFin(unittest.TestCase):
    def test_mesma_forma_em_todas_as_operacoes(self):
        atual = [[nome, forma(r)] for nome, r in bc.rodar()]
        if os.environ.get("LUMERIS_GRAVAR_ESTOQUE_FIN") == "1" or not ARQ.exists():
            ARQ.write_text(json.dumps(atual, ensure_ascii=False, indent=1), encoding="utf-8")
            self.skipTest(f"referência gravada em {ARQ.name}")
        esperado = json.loads(ARQ.read_text(encoding="utf-8"))
        self.assertEqual([n for n, _ in atual], [n for n, _ in esperado], "a lista de casos mudou: regenere a referência")
        for (nome, f), (_, e) in zip(atual, esperado):
            with self.subTest(caso=nome):
                self.assertEqual(f, e)




class BugsEstoqueFin(unittest.TestCase):
    """Item 15 de BUGS_ENCONTRADOS_REFATORACAO.md: resolver com ação desconhecida diz "Ação inválida." e não grava nada."""

    def setUp(self):
        from lumeris import db, estoque, estoque_fin, server
        self.antes = bc.ambiente_isolado()
        self.con = db.connect()
        db.init_db(self.con)
        self.e, self.f, self.s = estoque, estoque_fin, server
        iid = estoque.salvar_item(self.con, {"nome": "CABO 6mm (PRETO) METROS", "categoria": "ELETRICA"})
        self.f.salvar_config(self.con, {"desde": "2026-11-01"})
        estoque.salvar_entrada(self.con, {"data": "2026-11-03", "fornecedor": "Condex", "nf": "777", "item_id": iid, "qtd": 10, "preco_unit": 5})

    def tearDown(self):
        self.con.close()
        bc.restaurar(self.antes)

    def notas(self):
        return self.con.execute("SELECT COUNT(*) FROM estoque_nf").fetchone()[0]

    def test_15_acao_desconhecida(self):
        chave = self.f.pendencias(self.con, bc.HOJE)["lista"][0]["chave"]        # pendência real (grupo de entradas sem conta)
        for corpo in ({"acao": "xyz"}, {"acao": "xyz", "chave": chave}, {"chave": chave}):
            with self.subTest(corpo=corpo):
                with self.assertRaises(self.s.ApiError) as e:
                    self.s.route("POST", "estoque/pendencias/resolver", {}, corpo, self.con)
                self.assertEqual((e.exception.status, str(e.exception)), (400, "Ação inválida."))
        self.assertEqual(self.notas(), 0)                                       # nada foi criado
        self.assertEqual(self.f.resolver(self.con, {"acao": "sem_conta", "chave": chave})["ok"], True)   # as ações da tela seguem iguais
        self.assertEqual(self.notas(), 1)


if __name__ == "__main__":
    unittest.main()



