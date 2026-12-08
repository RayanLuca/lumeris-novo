"""Consulta de CEP/CNPJ (26/11/2026) e cadastro de clientes. Sem internet: a função _get é trocada por respostas prontas."""
import unittest

import test_core  # noqa: F401  (põe o backend no caminho)
import pessoas_casos as bc


class Consulta(unittest.TestCase):
    def setUp(self):
        from lumeris import consulta
        self.c = consulta
        self.get_orig = consulta._get
        consulta._cache.clear()
        self.chamadas = []

    def tearDown(self):
        self.c._get = self.get_orig
        self.c._cache.clear()

    def falso(self, respostas):
        def get(url):
            self.chamadas.append(url)
            for trecho, r in respostas.items():
                if trecho in url:
                    if isinstance(r, Exception):
                        raise r
                    return r
            raise self.c.ConsultaErro("HTTP 404")
        self.c._get = get

    def test_cep_brasilapi_com_ibge_do_viacep(self):
        self.falso({"brasilapi.com.br/api/cep": {"street": "Rua Atanazio Soares", "neighborhood": "Vila Olímpia", "city": "Sorocaba", "state": "sp"},
                    "viacep": {"logradouro": "x", "bairro": "y", "localidade": "Sorocaba", "uf": "SP", "ibge": "3552205"}})
        r = self.c.cep("18075-000")
        self.assertEqual((r["logradouro"], r["bairro"], r["municipio"], r["uf"], r["cod_municipio"], r["fonte"]),
                         ("Rua Atanazio Soares", "Vila Olímpia", "Sorocaba", "SP", "3552205", "BrasilAPI"))
        n = len(self.chamadas)
        self.c.cep("18075000")                          # guardado: não consulta de novo
        self.assertEqual(len(self.chamadas), n)

    def test_cep_reserva_viacep(self):
        self.falso({"brasilapi": self.c.ConsultaErro("HTTP 500"),
                    "viacep": {"logradouro": "Rua B", "bairro": "Centro", "localidade": "Ibiúna", "uf": "SP", "ibge": "3519709"}})
        r = self.c.cep("18150000")
        self.assertEqual((r["fonte"], r["cod_municipio"], r["municipio"]), ("ViaCEP", "3519709", "Ibiúna"))

    def test_cep_invalido_e_nao_encontrado(self):
        with self.assertRaises(self.c.ConsultaErro):
            self.c.cep("123")
        self.falso({"viacep": {"erro": True}})
        with self.assertRaises(self.c.ConsultaErro):
            self.c.cep("00000000")

    def test_cnpj_brasilapi(self):
        self.falso({"brasilapi.com.br/api/cnpj": {
            "razao_social": "EMPRESA TESTE LTDA", "nome_fantasia": "TESTE", "cep": "18075000", "descricao_tipo_de_logradouro": "RUA",
            "logradouro": "ATANAZIO SOARES", "numero": "1684", "bairro": "VILA OLIMPIA", "municipio": "SOROCABA", "uf": "SP",
            "codigo_municipio_ibge": 3552205, "cnae_fiscal": 3321000, "cnae_fiscal_descricao": "Instalação de máquinas",
            "descricao_situacao_cadastral": "ATIVA", "opcao_pelo_simples": True, "opcao_pelo_mei": False}})
        r = self.c.cnpj("11.444.777/0001-61")
        self.assertEqual((r["razao"], r["logradouro"], r["cod_municipio"], r["cnae"], r["regime"], r["situacao"]),
                         ("EMPRESA TESTE LTDA", "RUA ATANAZIO SOARES", "3552205", "3321000", "Simples Nacional", "ATIVA"))

    def test_cnpj_reserva_receitaws_busca_ibge_pelo_cep(self):
        self.falso({"brasilapi.com.br/api/cnpj": self.c.ConsultaErro("HTTP 429"),
                    "receitaws": {"nome": "OUTRA LTDA", "fantasia": "", "cep": "18.150-000", "logradouro": "R B", "numero": "2",
                                  "bairro": "Centro", "municipio": "IBIUNA", "uf": "SP", "situacao": "ATIVA",
                                  "atividade_principal": [{"code": "47.42-3-00", "text": "Comércio"}]},
                    "brasilapi.com.br/api/cep": {"street": "R B", "neighborhood": "Centro", "city": "Ibiúna", "state": "SP"},
                    "viacep": {"localidade": "Ibiúna", "uf": "SP", "ibge": "3519709"}})
        r = self.c.cnpj("11444777000161")
        self.assertEqual((r["fonte"], r["cep"], r["cnae"], r["cod_municipio"]), ("ReceitaWS", "18150000", "4742300", "3519709"))

    def test_cnpj_digito_errado_nao_consulta(self):
        self.falso({})
        with self.assertRaises(self.c.ConsultaErro):
            self.c.cnpj("11.444.777/0001-62")
        self.assertEqual(self.chamadas, [])

    def test_rota(self):
        from lumeris import server
        self.falso({"viacep": {"logradouro": "Rua B", "bairro": "C", "localidade": "Sorocaba", "uf": "SP", "ibge": "3552205"},
                    "brasilapi": self.c.ConsultaErro("x")})
        self.assertEqual(server.route("GET", "/consulta/cep/18075000", {}, {}, None)["cod_municipio"], "3552205")
        with self.assertRaises(server.ApiError):
            server.route("GET", "/consulta/cnpj/123", {}, {}, None)


class Clientes(unittest.TestCase):
    def setUp(self):
        from lumeris import db, fiscal_cadastros
        self.antes = bc.ambiente_isolado()
        self.con = db.connect()
        db.init_db(self.con)
        self.fc = fiscal_cadastros

    def tearDown(self):
        self.con.close()
        bc.restaurar(self.antes)

    def test_criar_editar_excluir_e_nota_do_projeto_puxa(self):
        r = self.fc.salvar_cliente(self.con, {"nome": "Maria Souza", "cpf_cnpj": "529.982.247-25", "cep": "18150-000", "uf": "sp",
                                              "logradouro": "Rua B", "numero": "5", "bairro": "Centro", "municipio": "Ibiúna", "cod_municipio": "3519709"})
        cid = r["id"]
        lista = self.fc.tomadores(self.con, "", 2000)
        self.assertEqual((lista[0]["cep"], lista[0]["uf"], lista[0]["cpf_cnpj"]), ("18150000", "SP", "52998224725"))
        self.fc.salvar_cliente(self.con, {"id": cid, "nome": "Maria Souza", "cpf_cnpj": "52998224725", "email": "m@x.com"})
        self.assertEqual(self.fc.tomadores(self.con, "Maria")[0]["email"], "m@x.com")
        self.con.execute("INSERT INTO instalacao (id_projeto, cliente, empresa) VALUES ('P1', 'Maria Souza (Hibrido)', 'LUMERIS')")
        pid = self.con.execute("SELECT id FROM instalacao").fetchone()[0]
        t = self.fc.cliente_do_projeto(self.con, "instalacao", pid)
        self.assertEqual((t["fonte"], t["tomador"]["cpf_cnpj"], t["tomador"]["email"]), ("clientes", "52998224725", "m@x.com"))
        with self.assertRaises(ValueError):
            self.fc.salvar_cliente(self.con, {"nome": "", "cpf_cnpj": "1"})
        self.fc.excluir_cliente(self.con, cid)
        self.assertEqual(self.fc.tomadores(self.con, ""), [])
        self.assertTrue(self.con.execute("SELECT COUNT(*) FROM trilha WHERE tabela='fiscal_tomadores'").fetchone()[0] >= 3)

    def test_cpf_duplicado_em_outro_cadastro(self):
        a = self.fc.salvar_cliente(self.con, {"nome": "A", "cpf_cnpj": "52998224725"})["id"]
        b = self.fc.salvar_cliente(self.con, {"nome": "B", "cpf_cnpj": "11444777000161"})["id"]
        self.assertNotEqual(a, b)
        with self.assertRaises(ValueError):
            self.fc.salvar_cliente(self.con, {"id": b, "nome": "B", "cpf_cnpj": "52998224725"})

    def test_vinculo_projeto_cliente_e_historico(self):
        fc, con = self.fc, self.con
        con.execute("INSERT INTO instalacao (id_projeto, cliente, inicio, venda_valor, empresa) VALUES ('IE 1', 'Laércio Suguimoto (Hibrido)', '2026-03-01', 30000, 'ILUMINAR')")
        con.execute("INSERT INTO manutencao (id_projeto, cliente, data, venda_valor, empresa) VALUES ('MN 1', 'LAERCIO SUGUIMOTO', '2026-09-01', 800, 'ILUMINAR')")
        con.execute("INSERT INTO manutencao (id_projeto, cliente, data, venda_valor, empresa) VALUES ('MN 2', 'Outro Cliente', '2026-09-02', 500, 'ILUMINAR')")
        con.commit()
        r = fc.salvar_cliente(con, {"nome": "Laercio Suguimoto", "cpf_cnpj": "52998224725", "email": "l@x.com"})
        self.assertEqual(r["projetos_ligados"], 2)                       # ignora acento, caixa e "(Hibrido)"
        h = fc.projetos_do_cliente(con, r["id"])
        self.assertEqual((h["qtd"], h["total"]), (2, 30800.0))
        self.assertEqual(con.execute("SELECT cliente FROM instalacao").fetchone()[0], "Laércio Suguimoto (Hibrido)")   # nome fica
        sem = fc.projetos_sem_cliente(con)
        self.assertEqual([p["codigo"] for p in sem], ["MN 2"])
        outro = fc.salvar_cliente(con, {"nome": "Empresa X Ltda", "cpf_cnpj": "11444777000161", "email": "x@x.com"})["id"]
        fc.vincular_projeto(con, "manutencao", sem[0]["id"], outro)
        t = fc.cliente_do_projeto(con, "manutencao", sem[0]["id"])      # nome diferente, mas ligado: puxa o cadastro
        self.assertEqual((t["tomador"]["cpf_cnpj"], t["tomador"]["email"]), ("11444777000161", "x@x.com"))
        fc.excluir_cliente(con, outro)
        self.assertEqual(len(fc.projetos_sem_cliente(con)), 1)          # excluir o cliente desliga, não apaga o projeto
        with self.assertRaises(ValueError):
            fc.vincular_projeto(con, "instalacao", 1, 9999)

    def test_vinculo_automatico_na_migracao(self):
        from lumeris import db
        con = self.con
        con.execute("DELETE FROM params WHERE chave='vinculo_clientes_v1'")
        con.execute("INSERT INTO fiscal_tomadores (nome, cpf_cnpj, dados) VALUES ('Maria Souza', '52998224725', '{}')")
        con.execute("INSERT INTO instalacao (id_projeto, cliente) VALUES ('IE 9', 'Maria Souza')")
        con.commit()
        db.init_db(con)
        self.assertIsNotNone(con.execute("SELECT cliente_id FROM instalacao").fetchone()[0])

    def test_colunas_novas(self):
        cols = {r[1] for r in self.con.execute("PRAGMA table_info(instalacao)")}
        self.assertIn("vendedor", cols)
        self.assertIn("cep", {r[1] for r in self.con.execute("PRAGMA table_info(funcionarios)")})
        from lumeris import db
        self.assertIn("Pedro Rosso", db.get_params(self.con)["vendedores"])


if __name__ == "__main__":
    unittest.main()
