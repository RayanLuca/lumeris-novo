"""Banco › Configurações (2/12/2026): centros de custo (renomear, excluir movendo) e subcategorias da DRE."""
import unittest

import test_core  # noqa: F401  (põe o backend no caminho)
import pessoas_casos as bc


class Base(unittest.TestCase):
    def setUp(self):
        from lumeris import db
        self.antes = bc.ambiente_isolado()
        self.con = db.connect()
        db.init_db(self.con)

    def tearDown(self):
        self.con.close()
        bc.restaurar(self.antes)

    def custo(self, cc=None, categoria=None, codigo=36, valor=100):
        self.con.execute("INSERT INTO custos (ano, mes, codigo, descricao, empresa, valor, status, centro_custos, categoria) "
                         "VALUES (2026, 11, ?, 'x', 'ILUMINAR', ?, 'OK', ?, ?)", (codigo, valor, cc, categoria))
        self.con.commit()

    def trilha(self, acao):
        return self.con.execute("SELECT COUNT(*) FROM trilha WHERE acao=?", (acao,)).fetchone()[0]


class Centros(Base):
    def test_renomear_leva_o_nome_aos_lancamentos(self):
        from lumeris import banco_config as bc_, centros
        centros.criar(self.con, "Escritório")
        self.custo("Escritório")
        self.con.execute("INSERT INTO lancamentos (tipo, valor, centro_custos) VALUES ('Receber', 50, 'Escritório')")
        r = bc_.renomear_centro(self.con, "Escritório", "Administrativo")
        self.assertEqual(r["lancamentos"], 2)
        nomes = {c["nome"]: c for c in bc_.listar_centros(self.con)}
        self.assertNotIn("Escritório", nomes)
        self.assertEqual(nomes["Administrativo"]["lancamentos"], 2)
        self.assertEqual(self.trilha("renomear centro de custo"), 1)

    def test_renomear_para_nome_existente_recusa(self):
        from lumeris import banco_config as bc_, centros
        centros.criar(self.con, "A")
        centros.criar(self.con, "B")
        with self.assertRaises(ValueError):
            bc_.renomear_centro(self.con, "A", "b")

    def test_excluir_com_lancamentos_pede_destino_e_move(self):
        from lumeris import banco_config as bc_, centros
        centros.criar(self.con, "Velho")
        centros.criar(self.con, "Novo")
        self.custo("Velho")
        with self.assertRaises(ValueError):
            bc_.excluir_centro(self.con, "Velho")
        with self.assertRaises(ValueError):
            bc_.excluir_centro(self.con, "Velho", "Não existe")
        self.assertEqual(bc_.excluir_centro(self.con, "Velho", "Novo")["movidos"], 1)
        nomes = {c["nome"]: c for c in bc_.listar_centros(self.con)}
        self.assertNotIn("Velho", nomes)
        self.assertEqual(nomes["Novo"]["lancamentos"], 1)
        self.assertEqual(self.trilha("excluir centro de custo"), 1)

    def test_centro_do_projeto_nao_muda_aqui(self):
        from lumeris import banco_config as bc_, centros
        self.con.execute("INSERT INTO instalacao (id_projeto, cliente) VALUES ('IEV 1', 'Maria')")
        self.con.commit()
        centros.sincronizar(self.con)
        c = next(x for x in bc_.listar_centros(self.con) if x["nome"] == "IEV 1 - Maria")
        self.assertTrue(c["do_projeto"])
        with self.assertRaises(ValueError):
            bc_.renomear_centro(self.con, "IEV 1 - Maria", "Outro")
        with self.assertRaises(ValueError):
            bc_.excluir_centro(self.con, "IEV 1 - Maria")


class Subcategorias(Base):
    def test_categorias_antigas_ganham_a_linha(self):
        from lumeris import banco_config as bc_
        subs = {s["nome"]: s["codigo"] for s in bc_.listar_sub(self.con)}
        self.assertEqual(subs.get("Tarifas Bancárias"), 57)

    def test_criar_editar_excluir(self):
        from lumeris import banco_config as bc_
        bc_.criar_sub(self.con, "Combustível", 32)
        with self.assertRaises(ValueError):
            bc_.criar_sub(self.con, "combustível", 32)          # nome repetido
        with self.assertRaises(ValueError):
            bc_.criar_sub(self.con, "Outra", 9999)               # linha que não existe
        self.custo(categoria="Combustível", codigo=32)
        self.con.execute("INSERT INTO depara_extrato (palavra, categoria) VALUES ('POSTO', 'Combustível')")
        r = bc_.editar_sub(self.con, "Combustível", {"nome": "Combustível e pedágio", "codigo": 32})
        self.assertEqual(r["lancamentos"], 2)                    # custo + de-para
        self.assertEqual(self.con.execute("SELECT categoria, codigo FROM custos").fetchone()[:], ("Combustível e pedágio", 32))
        self.assertEqual(bc_.categoria_codigo(self.con)["Combustível e pedágio"], 32)
        bc_.excluir_sub(self.con, "Combustível e pedágio")
        self.assertEqual(self.con.execute("SELECT categoria, codigo FROM custos").fetchone()[:], ("Combustível e pedágio", 32))
        self.assertEqual(self.trilha("criar subcategoria") + self.trilha("editar subcategoria") + self.trilha("excluir subcategoria"), 3)

    def test_subcategoria_nao_muda_a_dre(self):
        from lumeris import banco_config as bc_, dre
        self.custo(codigo=32, valor=300, categoria="Viagens comerciais")
        antes = dre.compute(self.con, "TOTAL", 2026)
        bc_.criar_sub(self.con, "Combustível", 32)
        self.custo(codigo=32, valor=200, categoria="Combustível")
        depois = dre.compute(self.con, "TOTAL", 2026)
        linha = lambda r: next(l for l in r["linhas"] if l.get("codigo") == 32)["valores"][10]
        self.assertAlmostEqual(abs(linha(depois)) - abs(linha(antes)), 200)


class Permissao(unittest.TestCase):
    def test_operacional_nao_mexe(self):
        from lumeris import acesso_usuarios as au
        abas = list(au.CHAVES_ABAS)
        self.assertTrue(au.pode_operacional(abas, "GET", "banco/centros-custo"))
        for m in ("PUT", "DELETE"):
            self.assertFalse(au.pode_operacional(abas, m, "banco/centros-custo"))
        self.assertFalse(au.pode_operacional(abas, "POST", "banco/centros-custo/excluir"))
        for p in ("categorias", "categorias/Combustível", "depara", "plano/36", "custos_modelo"):
            self.assertFalse(au.pode_operacional(abas, "POST", p))
            self.assertFalse(au.pode_operacional(abas, "PUT", p))

    def test_rota_excluir_le_o_corpo(self):
        """2/12/2026: o servidor só lê corpo de POST/PUT; a exclusão com "mover para" precisa ir por POST."""
        from lumeris import centros, db, server_rotas
        antes = bc.ambiente_isolado()
        con = db.connect()
        try:
            db.init_db(con)
            centros.criar(con, "Velho")
            centros.criar(con, "Novo")
            con.execute("INSERT INTO custos (ano, mes, codigo, descricao, valor, centro_custos) VALUES (2026, 11, 36, 'x', 1, 'Velho')")
            con.commit()
            r = server_rotas._rota_banco("POST", ["banco", "centros-custo", "excluir"], "centros-custo", {},
                                         {"nome": "Velho", "destino": "Novo"}, con)
            self.assertEqual(r["movidos"], 1)
        finally:
            con.close()
            bc.restaurar(antes)


if __name__ == "__main__":
    unittest.main()
