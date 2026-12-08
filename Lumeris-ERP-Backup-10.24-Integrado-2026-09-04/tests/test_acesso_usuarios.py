"""Login de cada funcionário pela rede (27/11/2026): liberação de abas, recusa rota a rota no servidor, senha provisória,
bloqueio depois de 5 erros, master que libera, trilha. Banco e configuração temporários (nunca o banco real)."""
import http.client
import json
import os
import sys
import tempfile
import threading
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "vendor"))
sys.path.insert(0, str(ROOT / "backend"))
os.environ.setdefault("LUMERIS_DB", str(Path(tempfile.mkdtemp()) / "t.db"))
os.environ.setdefault("LUMERIS_BACKUP", str(Path(tempfile.mkdtemp())))

from lumeris import acesso, acesso_usuarios as au, config, db, server, trilha  # noqa: E402


class _Rede(server.Handler):
    """Como se viesse de outro aparelho no Wi-Fi (o teste roda em 127.0.0.1, sem HTTPS)."""
    def _local(self):
        return False

    def _host_ok(self):
        return True


class _Cliente:
    def __init__(self, porta):
        self.porta, self.cookie = porta, None

    def req(self, metodo, rota, corpo=None):
        c = http.client.HTTPConnection("127.0.0.1", self.porta, timeout=20)
        h = {"Content-Type": "application/json", "X-Lumeris": "1"}
        if self.cookie:
            h["Cookie"] = self.cookie
        c.request(metodo, "/api/" + rota, body=None if corpo is None else json.dumps(corpo), headers=h)
        r = c.getresponse()
        dados = r.read()
        ck = r.getheader("Set-Cookie")
        if ck:
            self.cookie = ck.split(";")[0]
        c.close()
        try:
            return r.status, json.loads(dados or b"null")
        except ValueError:
            return r.status, dados


class Base(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.cfg_orig = config.CONFIG_FILE
        config.CONFIG_FILE = Path(tempfile.mkdtemp()) / "configuracao.json"
        config.CONFIG_FILE.write_text(json.dumps({"acesso_rede": True}), encoding="utf-8")
        con = db.connect()
        db.init_db(con)
        con.close()
        cls.srv = server.QuietServer(("127.0.0.1", 0), _Rede)
        cls.loc = server.QuietServer(("127.0.0.1", 0), server.Handler)          # o computador principal
        for s in (cls.srv, cls.loc):
            threading.Thread(target=s.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        for s in (cls.srv, cls.loc):
            s.shutdown(); s.server_close()
        config.CONFIG_FILE = cls.cfg_orig

    def setUp(self):
        acesso.zerar_tentativas()
        self.con = db.connect()
        au.tabela(self.con)
        acesso._tabela(self.con)
        self.con.execute("DELETE FROM acesso_usuarios")
        self.con.execute("DELETE FROM sessoes")
        self.con.execute("DELETE FROM envios")          # trava de envio repetido (10 s) entre um teste e outro
        self.con.execute("DELETE FROM funcionarios")
        self.con.execute("INSERT INTO funcionarios (id, nome, area, funcao, ativo, salario, cpf) VALUES (901, 'João da Silva', 'OBRA', 'Eletricista', 1, 3200, '12345678909')")
        self.con.execute("INSERT INTO funcionarios (id, nome, area, funcao, ativo, salario) VALUES (902, 'Maria Souza', 'ADM', 'Financeiro', 1, 4500)")
        self.con.commit()
        from admin_teste import cookie_admin
        self.cookie_admin, self.seg_admin = cookie_admin(self.con)     # o computador principal também entra com login

    def tearDown(self):
        self.con.close()
        acesso.zerar_tentativas()

    def admin(self):
        c = _Cliente(self.loc.server_address[1])
        c.cookie = self.cookie_admin
        return c

    def rede(self):
        return _Cliente(self.srv.server_address[1])

    def novo(self, **dados):
        st, r = self.admin().req("POST", "acesso/usuarios", dados)
        self.assertEqual(st, 200, r)
        return r

    def entrar(self, u, trocar=True):
        c = self.rede()
        st, r = c.req("POST", "login", {"usuario": u["usuario"], "senha": u["senha"]})
        self.assertEqual(st, 200, r)
        if trocar:
            st, r = c.req("POST", "acesso/minha-senha", {"atual": u["senha"], "nova": "minhaSenha77"})
            self.assertEqual(st, 200, r)
        return c


class Cadastro(Base):
    def test_senha_de_8_numeros_guardada_so_como_hash(self):
        u = self.novo(func_id=901, abas=["estoque"])
        self.assertRegex(u["senha"], r"^\d{8}$")
        self.assertEqual(u["usuario"], "joao.silva")
        r = self.con.execute("SELECT senha_hash, nome, trocar_senha FROM acesso_usuarios WHERE id=?", (u["id"],)).fetchone()
        self.assertTrue(r["senha_hash"].startswith("scrypt$"))
        self.assertNotIn(u["senha"], r["senha_hash"])
        self.assertEqual((r["nome"], r["trocar_senha"]), ("João da Silva", 1))
        # o cadastro de funcionários não muda
        self.assertEqual(self.con.execute("SELECT salario FROM funcionarios WHERE id=901").fetchone()[0], 3200)

    def test_pessoa_fora_do_quadro_e_lista_sem_dados_de_rh(self):
        u = self.novo(nome="Eduardo Sócio", tipo="master")
        self.assertEqual(u["usuario"], "eduardo.socio")
        st, lst = self.admin().req("GET", "acesso/usuarios")
        self.assertEqual(st, 200)
        self.assertEqual({f["id"] for f in lst["funcionarios"]}, {901, 902})
        for f in lst["funcionarios"]:
            self.assertEqual(set(f), {"id", "nome", "area", "funcao"})
        self.assertNotIn("senha_hash", json.dumps(lst))

    def test_aba_que_nao_pode_ser_liberada(self):
        for aba in ("parametros", "dados", "fiscal_config"):
            st, r = self.admin().req("POST", "acesso/usuarios", {"func_id": 901, "abas": [aba]})
            self.assertEqual(st, 400, aba)


class Operacional(Base):
    def test_senha_provisoria_obriga_a_trocar(self):
        u = self.novo(func_id=901, abas=["estoque"])
        c = self.entrar(u, trocar=False)
        st, s = c.req("GET", "sessao")
        self.assertTrue(s["usuario"]["trocar_senha"])
        self.assertEqual(c.req("GET", "estoque/itens")[0], 403)
        self.assertEqual(c.req("POST", "acesso/minha-senha", {"atual": u["senha"], "nova": "12345678"})[0], 400)   # sequência
        self.assertEqual(c.req("POST", "acesso/minha-senha", {"atual": "00000000", "nova": "minhaSenha77"})[0], 400)
        self.assertEqual(c.req("POST", "acesso/minha-senha", {"atual": u["senha"], "nova": "minhaSenha77"})[0], 200)
        self.assertEqual(c.req("GET", "estoque/itens")[0], 200)
        # a senha provisória não vale mais
        self.assertEqual(self.rede().req("POST", "login", {"usuario": u["usuario"], "senha": u["senha"]})[0], 401)

    def test_ve_so_o_liberado_e_o_servidor_recusa_o_resto(self):
        u = self.novo(func_id=901, abas=["estoque", "presenca"])
        c = self.entrar(u)
        for rota in ("estoque/itens", "pessoas/presenca?ano=2026&mes=11", "meta", "params"):
            self.assertEqual(c.req("GET", rota)[0], 200, rota)
        for metodo, rota in (("GET", "contas"), ("GET", "dre"), ("GET", "kpis"), ("GET", "pessoas/funcionarios"),
                             ("GET", "rh/ferias"), ("GET", "acesso/usuarios"), ("GET", "acesso"), ("GET", "trilha"),
                             ("GET", "backup"), ("GET", "export/dados.xlsx"), ("GET", "fiscal/painel"), ("GET", "banco/opcoes"),
                             ("GET", "instalacao"), ("POST", "instalacao"), ("GET", "estoque/controle"),
                             ("PUT", "params"), ("PUT", "dados-mensais"), ("POST", "acesso/usuarios")):
            st, r = c.req(metodo, rota, {} if metodo != "GET" else None)
            self.assertEqual(st, 403, f"{metodo} {rota}: {r}")
        # sem a aba RH: a presença vem sem salário e sem CPF; meta sem caminhos do computador nem plano de contas
        st, pres = c.req("GET", "pessoas/presenca?ano=2026&mes=11")
        self.assertNotIn("salario", json.dumps(pres))
        self.assertNotIn("12345678909", json.dumps(pres))
        st, meta = c.req("GET", "meta")
        self.assertEqual((meta["banco"], meta["pasta_backup"], meta["plano"], meta["papel"]), ("", "", [], "usuario"))

    def test_rh_liberado_ve_o_cadastro(self):
        u = self.novo(func_id=902, abas=["rh"])
        c = self.entrar(u)
        st, r = c.req("GET", "pessoas/funcionarios")
        self.assertEqual(st, 200, r)
        self.assertEqual(c.req("GET", "estoque/itens")[0], 403)

    def test_mudar_abas_vale_na_hora(self):
        u = self.novo(func_id=901, abas=["estoque"])
        c = self.entrar(u)
        self.assertEqual(self.admin().req("PUT", f"acesso/usuarios/{u['id']}", {"abas": ["presenca"]})[0], 200)
        self.assertEqual(c.req("GET", "estoque/itens")[0], 401)          # sessão derrubada
        c = self.rede()
        c.req("POST", "login", {"usuario": u["usuario"], "senha": "minhaSenha77"})
        self.assertEqual(c.req("GET", "estoque/itens")[0], 403)
        self.assertEqual(c.req("GET", "pessoas/presenca?ano=2026&mes=11")[0], 200)

    def test_desligado_perde_o_acesso(self):
        u = self.novo(func_id=901, abas=["estoque"])
        c = self.entrar(u)
        self.con.execute("UPDATE funcionarios SET desligamento='2000-01-01' WHERE id=901")   # banco de teste
        self.con.commit()
        self.assertEqual(c.req("GET", "estoque/itens")[0], 401)
        self.assertEqual(self.rede().req("POST", "login", {"usuario": u["usuario"], "senha": "minhaSenha77"})[0], 401)


class Bloqueio(Base):
    def test_5_erros_bloqueia_ate_o_master_gerar_senha_nova(self):
        u = self.novo(func_id=901, abas=["estoque"])
        for i in range(4):
            acesso.zerar_tentativas()                    # isola o bloqueio por aparelho (15 min) do bloqueio do usuário
            self.assertEqual(self.rede().req("POST", "login", {"usuario": u["usuario"], "senha": "99999999"})[0], 401)
        acesso.zerar_tentativas()
        st, r = self.rede().req("POST", "login", {"usuario": u["usuario"], "senha": "99999999"})
        self.assertEqual(st, 403)
        self.assertIn("bloqueado", r["erro"])
        acesso.zerar_tentativas()
        self.assertEqual(self.rede().req("POST", "login", {"usuario": u["usuario"], "senha": u["senha"]})[0], 403)
        st, nova = self.admin().req("POST", f"acesso/usuarios/{u['id']}/senha", {})
        self.assertEqual(st, 200)
        self.assertNotEqual(nova["senha"], u["senha"])
        acesso.zerar_tentativas()
        self.assertEqual(self.rede().req("POST", "login", {"usuario": u["usuario"], "senha": nova["senha"]})[0], 200)

    def test_usuario_inexistente_tem_a_mesma_resposta(self):
        st, r = self.rede().req("POST", "login", {"usuario": "nao.existe", "senha": "12345678"})
        self.assertEqual((st, r["erro"]), (401, "Usuário ou senha incorretos."))


class Master(Base):
    def test_master_libera_operacional_mas_nao_cria_master(self):
        m = self.novo(nome="Eduardo Sócio", tipo="master")
        c = self.entrar(m)
        self.assertEqual(c.req("GET", "contas")[0], 200)                         # vê tudo
        st, op = c.req("POST", "acesso/usuarios", {"func_id": 902, "abas": ["pagar"]})
        self.assertEqual(st, 200, op)
        self.assertEqual(c.req("POST", "acesso/usuarios", {"nome": "Outro Sócio", "tipo": "master"})[0], 403)
        self.assertEqual(c.req("PUT", f"acesso/usuarios/{op['id']}", {"tipo": "master"})[0], 403)
        self.assertEqual(c.req("POST", f"acesso/usuarios/{m['id']}/senha", {})[0], 403)
        self.assertEqual(c.req("PUT", "acesso", {"ativo": False})[0], 403)        # senhas gerais: só no computador principal
        self.assertEqual(c.req("POST", f"acesso/usuarios/{op['id']}/senha", {})[0], 200)

    def test_operacional_nao_libera_ninguem(self):
        u = self.novo(func_id=902, abas=["pagar", "receber", "conciliacao"])
        c = self.entrar(u)
        self.assertEqual(c.req("GET", "acesso/usuarios")[0], 403)
        self.assertEqual(c.req("POST", "acesso/usuarios", {"func_id": 901, "abas": ["rh"]})[0], 403)


class Trilha(Base):
    def test_trilha_com_nome_e_sem_senha(self):
        u = self.novo(func_id=901, abas=["estoque"])
        self.entrar(u)
        linhas = trilha.listar(self.con, tabela="acesso_usuarios", ref=u["id"])
        acoes = [l["acao"] for l in linhas]
        for a in ("acesso: criar usuário", "acesso: entrou", "acesso: trocou a senha"):
            self.assertIn(a, acoes)
        self.assertIn("joao.silva (operacional)", {l["papel"] for l in linhas})
        texto = json.dumps(linhas)
        self.assertNotIn(u["senha"], texto)
        self.assertNotIn("minhaSenha77", texto)


class Regras(unittest.TestCase):
    """Mapa aba -> rotas (sem servidor): o que cada aba abre e o que continua fechado."""

    def test_cada_aba_abre_so_as_suas_rotas(self):
        pode = au.pode_operacional
        casos = {
            "comercial": [("GET", "comercial"), ("POST", "operacional")],
            "financeiro": [("GET", "dre"), ("GET", "dre/origem"), ("GET", "kpis"), ("PUT", "kpis/metas"), ("GET", "painel/composicao"),
                           ("GET", "export/relatorio.xlsx")],
            "dre_contabil": [("GET", "dre-contabil")],
            "planejamento": [("GET", "planejamento")],
            "precificacao": [("POST", "precificacao/calcular")],
            "instalacao": [("GET", "instalacao"), ("PUT", "instalacao/3"), ("PUT", "forma-pagamento/instalacao/3")],
            "continua": [("GET", "preventiva"), ("PUT", "continua/2")],
            "seguro": [("POST", "seguros")],
            "clientes": [("PUT", "fiscal/tomadores/4")],
            "custos": [("POST", "custos"), ("POST", "custos/preparar-mes")],
            "conciliacao": [("POST", "banco/conciliar"), ("GET", "conciliacao")],
            "extrato": [("GET", "banco/extrato")],
            "fluxo": [("GET", "banco/fluxo")],
            "fiscal": [("GET", "fiscal/painel")],
            "fiscal_emitidas": [("POST", "fiscal/notas/5/emitir"), ("GET", "fiscal/notas")],
            "fiscal_recebidas": [("POST", "fiscal/recebidas/distribuir")],
            "presenca": [("PUT", "pessoas/presenca"), ("POST", "pessoas/alocar")],
            "rh": [("GET", "pessoas/funcionarios"), ("POST", "rh/ferias")],
        }
        # 8/12/2026: todo login tem agenda (o servidor separa pelo dono), qualquer que seja a aba
        for aba in ("comercial", "estoque", "presenca"):
            self.assertTrue(pode([aba], "GET", "agenda") and pode([aba], "POST", "agenda/itens") and pode([aba], "GET", "agenda/avisos"))
        todos = {r for lst in casos.values() for r in lst}
        for aba, rotas in casos.items():
            for m, r in rotas:
                self.assertTrue(pode([aba], m, r), f"{aba}: {m} {r}")
            outras = [x for x in todos if not any(au._casa(x[1], x[0], rg) for rg in au.REGRAS[aba])]
            for m, r in outras:
                self.assertFalse(pode([aba], m, r), f"{aba} não deveria abrir {m} {r}")

    def test_fechado_para_qualquer_operacional(self):
        todas = list(au.CHAVES_ABAS)
        for m, r in (("POST", "fiscal/config/certificado/ILUMINAR"), ("PUT", "banco/contas/1/api"), ("GET", "acesso"),
                     ("GET", "acesso/usuarios"), ("GET", "trilha"), ("POST", "backup/restaurar"), ("GET", "export/dados.xlsx"),
                     ("POST", "importar/dre"), ("PUT", "dados-mensais"), ("POST", "categorias"), ("PUT", "empresas"),
                     ("POST", "fiscal/conferir-claude"), ("PUT", "params")):
            self.assertFalse(au.pode_operacional(todas, m, r, {"x": 1}), f"{m} {r}")
        self.assertTrue(au.pode_operacional(["dre_contabil"], "PUT", "params", {"ano": 2026}))
        self.assertFalse(au.pode_operacional(["dre_contabil"], "PUT", "params", {"ano": 2026, "regime": "x"}))

    def test_estoque_sem_contas_a_pagar_segue_as_travas_do_operador(self):
        self.assertTrue(au.pode_operacional(["estoque"], "GET", "estoque/itens"))
        self.assertFalse(au.pode_operacional(["estoque"], "GET", "estoque/controle"))
        self.assertFalse(au.pode_operacional(["estoque"], "PUT", "estoque/liberacoes/3"))
        self.assertTrue(au.pode_operacional(["estoque", "pagar"], "GET", "estoque/controle"))
        self.assertEqual(au.papel_rotas({"tipo": "operacional", "abas": ["estoque"]}), "operador")
        self.assertEqual(au.papel_rotas({"tipo": "operacional", "abas": ["estoque", "pagar"]}), "financeiro")

    def test_entrega_tecnica_tem_aba_propria(self):
        # 3/12/2026: Entrega técnica saiu do Estoque; quem tem só Estoque não abre a entrega, e vice-versa
        self.assertFalse(au.pode_operacional(["estoque"], "GET", "entrega/projetos"))
        self.assertTrue(au.pode_operacional(["entregas"], "GET", "entrega/projetos"))
        self.assertFalse(au.pode_operacional(["entregas"], "GET", "estoque/itens"))
        self.assertIn("entregas", au.CHAVES_ABAS)

    def test_contas_a_pagar_nao_grava_conta_a_receber(self):
        con = db.connect()
        try:
            db.init_db(con)
            self.assertTrue(au.pode_operacional(["pagar"], "POST", "contas/nova", {"tipo": "Pagar"}, con))
            self.assertFalse(au.pode_operacional(["pagar"], "POST", "contas/nova", {"tipo": "Receber"}, con))
            self.assertFalse(au.pode_operacional(["pagar"], "POST", "contas/baixar", {"origem": "instalacao", "ref": 1}, con))
            self.assertTrue(au.pode_operacional(["pagar"], "POST", "contas/baixar", {"origem": "custo", "ref": 1}, con))
            self.assertTrue(au.pode_operacional(["receber"], "POST", "contas/baixar", {"origem": "instalacao", "ref": 1}, con))
            self.assertFalse(au.pode_operacional(["pagar"], "POST", "contas/excluir",
                                                 {"itens": [{"origem": "custo", "ref": 1}, {"origem": "instalacao", "ref": 2}]}, con))
            u = {"tipo": "operacional", "abas": ["pagar"], "id": 1, "usuario": "x", "nome": "x"}
            res = au.filtrar_resposta(u, "contas", {"itens": [{"tipo": "pagar"}, {"tipo": "receber"}]})
            self.assertEqual(res["itens"], [{"tipo": "pagar"}])
        finally:
            con.close()

    def test_projeto360_sem_rh_nao_ve_custo_por_pessoa(self):
        # auditoria 27/11/2026, F1: custo por pessoa e valor da hora deixam deduzir o salário
        linha = {"destino": "instalacao:1", "ano": 2026, "mes": 11, "func_id": 7, "nome": "Fulano", "dias": 3.0, "horas": 27.0,
                 "horas_extras": 0.0, "valor": 450.0, "base": "dia", "valor_hora": 16.67}
        self.assertTrue(au.pode_operacional(["projeto360"], "GET", "pessoas/rateio"))
        u = {"tipo": "operacional", "abas": ["projeto360"], "id": 1, "usuario": "x", "nome": "x"}
        res = au.filtrar_resposta(u, "pessoas/rateio", [dict(linha)])
        self.assertEqual(res, [{k: linha[k] for k in ("destino", "ano", "mes", "func_id", "nome", "dias", "horas", "horas_extras")}])
        com_rh = au.filtrar_resposta(dict(u, abas=["projeto360", "rh"]), "pessoas/rateio", [dict(linha)])
        self.assertEqual(com_rh[0]["valor"], 450.0)
        master = au.filtrar_resposta(dict(u, tipo="master", abas=[]), "pessoas/rateio", [dict(linha)])
        self.assertEqual(master[0]["valor_hora"], 16.67)


if __name__ == "__main__":
    unittest.main()
