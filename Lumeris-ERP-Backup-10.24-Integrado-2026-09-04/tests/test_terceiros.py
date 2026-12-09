"""Cadastro de terceiros (2/12/2026): empresas prestadoras e pessoas, validações, avisos de documentos e ligação com o
App de campo."""
import datetime as dt
import unittest

import test_core  # noqa: F401  (põe o backend no caminho)
import pessoas_casos as bc


class Terceiros(unittest.TestCase):
    def setUp(self):
        from lumeris import db, terceiros
        self.t = terceiros
        self.antes = bc.ambiente_isolado()
        self.con = db.connect()
        db.init_db(self.con)

    def tearDown(self):
        self.con.close()
        bc.restaurar(self.antes)

    def test_empresa_e_pessoa(self):
        t = self.t
        eid = t.salvar_empresa(self.con, {"razao": "Montadora Solar Ltda", "cnpj": "11.222.333/0001-81", "telefone": "(15) 99999-0000"})
        with self.assertRaises(ValueError):
            t.salvar_empresa(self.con, {"razao": "Outra", "cnpj": "11.222.333/0001-81"})          # CNPJ repetido
        with self.assertRaises(ValueError):
            t.salvar_empresa(self.con, {"razao": "Errada", "cnpj": "11.222.333/0001-00"})         # CNPJ inválido
        hoje = dt.date.today()
        tid = t.salvar_pessoa(self.con, {"nome": "  Carlos   Souza ", "cpf": "529.982.247-25", "empresa_id": eid, "funcao": "Eletricista",
                                         "aso_validade": (hoje - dt.timedelta(days=1)).isoformat(),
                                         "nr35_validade": (hoje + dt.timedelta(days=10)).strftime("%d/%m/%Y")})
        with self.assertRaises(ValueError):
            t.salvar_pessoa(self.con, {"nome": "X", "cpf": "123.456.789-00"})                     # CPF inválido
        with self.assertRaises(ValueError):
            t.salvar_pessoa(self.con, {"nome": "Y", "cpf": "52998224725"})                        # CPF repetido
        p = t.pessoas(self.con)[0]
        self.assertEqual((p["nome"], p["cpf"], p["empresa"]), ("Carlos Souza", "52998224725", "Montadora Solar Ltda"))
        self.assertEqual(p["docs"], {"ASO": "vencido", "NR-35": "vencendo", "NR-10": "sem"})
        self.assertEqual(p["alerta"], "vencido")
        self.assertEqual(t.empresas(self.con)[0]["pessoas_ativas"], 1)
        with self.assertRaises(ValueError):
            t.excluir_empresa(self.con, eid)                                                       # tem gente ligada
        self.assertTrue(self.con.execute("SELECT 1 FROM trilha WHERE acao='criar terceiro' AND ref=?", (str(tid),)).fetchone())

    def test_app_de_campo(self):
        from lumeris import campo_app
        t = self.t
        eid = t.salvar_empresa(self.con, {"razao": "Montadora X"})
        tid = t.salvar_pessoa(self.con, {"nome": "Ana Lima", "empresa_id": eid})
        lista = campo_app.rota("GET", ["campo", "pessoas"], {}, {}, self.con, "admin")
        self.assertEqual([x["nome"] for x in lista["terceiros"]], ["Ana Lima"])
        with self.assertRaises(ValueError):
            campo_app.salvar_pessoa(self.con, {"nome": "Nome livre"})                              # só do cadastro
        pid = campo_app.salvar_pessoa(self.con, {"terc_id": tid})
        with self.assertRaises(ValueError):
            campo_app.salvar_pessoa(self.con, {"terc_id": tid})                                    # já tem login
        p = next(x for x in campo_app.pessoas(self.con) if x["id"] == pid)
        self.assertEqual((p["nome"], p["empresa"], p["login"], p["vale"]), ("Ana Lima", "Montadora X", "ana.lima", True))
        t.salvar_pessoa(self.con, {"nome": "Ana Lima Souza", "empresa_id": eid, "ativo": False}, tid)   # inativou no cadastro
        p = next(x for x in campo_app.pessoas(self.con) if x["id"] == pid)
        self.assertEqual((p["nome"], p["vale"]), ("Ana Lima Souza", False))                     # sai do app
        with self.assertRaises(ValueError):
            t.excluir_pessoa(self.con, tid)                                                        # tem login: só inativar


if __name__ == "__main__":
    unittest.main()
