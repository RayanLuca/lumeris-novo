"""Login do administrador (27/11/2026): login obrigatório também no computador principal, primeira configuração só na
tela do próprio computador, código do app do celular (TOTP), senhas gerais desligadas, RESETAR_ADMIN. Banco temporário."""
import http.client
import json
import os
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "vendor"))
sys.path.insert(0, str(ROOT / "backend"))
os.environ.setdefault("LUMERIS_DB", str(Path(tempfile.mkdtemp()) / "t.db"))
os.environ.setdefault("LUMERIS_BACKUP", str(Path(tempfile.mkdtemp())))

from lumeris import acesso, acesso_usuarios as au, config, db, server, totp  # noqa: E402

SENHA = "Lumeris#Teste2026"


class _Rede(server.Handler):
    def _local(self):
        return False

    def _host_ok(self):
        return True


class _Cliente:
    def __init__(self, porta, cookie=None):
        self.porta, self.cookie = porta, cookie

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


class Totp(unittest.TestCase):
    def test_vetor_da_rfc_6238(self):
        seg = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"            # "12345678901234567890" em base32
        self.assertEqual(totp.codigo(seg, 59 // 30, 8), "94287082")
        self.assertEqual(totp.codigo(seg, 1111111109 // 30, 8), "07081804")
        agora = 1111111109
        p = totp.conferir(seg, totp.codigo(seg, agora // 30), agora=agora)
        self.assertEqual(p, agora // 30)
        self.assertIsNone(totp.conferir(seg, totp.codigo(seg, agora // 30), ultimo_passo=p, agora=agora))   # não reaproveita
        self.assertIsNone(totp.conferir(seg, totp.codigo(seg, agora // 30 - 5), agora=agora))              # velho demais
        self.assertIsNone(totp.conferir(seg, "12a", agora=agora))


class Admin(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.cfg_orig = config.CONFIG_FILE
        config.CONFIG_FILE = Path(tempfile.mkdtemp()) / "configuracao.json"
        config.CONFIG_FILE.write_text(json.dumps({"acesso_rede": True}), encoding="utf-8")
        con = db.connect()
        db.init_db(con)
        con.close()
        cls.loc = server.QuietServer(("127.0.0.1", 0), server.Handler)
        cls.rede_srv = server.QuietServer(("127.0.0.1", 0), _Rede)
        for s in (cls.loc, cls.rede_srv):
            threading.Thread(target=s.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        for s in (cls.loc, cls.rede_srv):
            s.shutdown(); s.server_close()
        config.CONFIG_FILE = cls.cfg_orig

    def setUp(self):
        acesso.zerar_tentativas()
        au._PENDENTES.clear()
        self.con = db.connect()
        au.tabela(self.con)
        acesso._tabela(self.con)
        self.con.execute("DELETE FROM acesso_usuarios")
        self.con.execute("DELETE FROM sessoes")
        self.con.commit()

    def tearDown(self):
        self.con.close()
        acesso.zerar_tentativas()

    def local(self, cookie=None):
        return _Cliente(self.loc.server_address[1], cookie)

    def rede(self):
        return _Cliente(self.rede_srv.server_address[1])

    def configurar(self, usuario="adm"):
        c = self.local()
        st, r = c.req("POST", "acesso/admin/iniciar", {"usuario": usuario, "nome": "Administrador", "senha": SENHA, "confirmar": SENHA})
        self.assertEqual(st, 200, r)
        seg = r["segredo"]
        self.assertTrue(r["qr"] and all(set(l) <= {0, 1} for l in r["qr"]))
        st, r2 = c.req("POST", "acesso/admin/confirmar", {"token": r["token"], "codigo": "000000" if totp.codigo(seg, totp.passo_atual()) != "000000" else "111111"})
        self.assertEqual(st, 400)                                                  # código errado: nada gravado
        self.assertFalse(au.admin_configurado(self.con))
        st, r2 = c.req("POST", "acesso/admin/confirmar", {"token": r["token"], "codigo": totp.codigo(seg, totp.passo_atual())})
        self.assertEqual(st, 200, r2)
        return c, seg

    def test_computador_principal_pede_login_e_configura_o_admin(self):
        c = self.local()
        self.assertEqual(c.req("GET", "sessao")[1], {"papel": None, "local": True, "criar_admin": True})
        self.assertEqual(c.req("GET", "meta")[0], 401)                             # sem login, nada (antes: admin sem senha)
        self.assertEqual(c.req("GET", "ping")[0], 200)                             # INICIAR.bat confere se está no ar
        # pela rede não configura o administrador
        self.assertEqual(self.rede().req("POST", "acesso/admin/iniciar", {"usuario": "x", "nome": "x", "senha": SENHA, "confirmar": SENHA})[0], 403)
        # senha curta
        st, r = c.req("POST", "acesso/admin/iniciar", {"usuario": "adm", "nome": "Administrador", "senha": "curta123", "confirmar": "curta123"})
        self.assertEqual(st, 400)
        c, seg = self.configurar()
        st, s = c.req("GET", "sessao")
        self.assertEqual((s["papel"], s["criar_admin"], s["usuario"]["tipo"]), ("admin", False, "admin"))
        self.assertEqual(c.req("GET", "meta")[0], 200)
        self.assertEqual(c.req("GET", "acesso")[0], 200)                           # configuração do acesso: só o administrador
        u = self.con.execute("SELECT senha_hash, totp_cifrado FROM acesso_usuarios WHERE tipo='admin'").fetchone()
        self.assertTrue(u["senha_hash"].startswith("scrypt$") and seg not in u["totp_cifrado"])   # nada em texto aberto
        # já configurado: não dá para configurar de novo
        self.assertEqual(self.local().req("POST", "acesso/admin/iniciar", {"usuario": "outro", "nome": "Outro", "senha": SENHA, "confirmar": SENHA})[0], 403)
        self.assertFalse(self.local().req("GET", "sessao")[1]["criar_admin"])

    def test_login_do_admin_pede_o_codigo_do_celular(self):
        _, seg = self.configurar()
        for cli in (self.local(), self.rede()):                                    # neste computador e pela rede
            st, r = cli.req("POST", "login", {"usuario": "adm", "senha": SENHA})
            self.assertEqual((st, r), (200, {"precisa_codigo": True}))
            self.assertIsNone(cli.cookie)                                           # só a senha não abre sessão
        passo = int(self.con.execute("SELECT totp_passo FROM acesso_usuarios WHERE tipo='admin'").fetchone()[0])
        cli = self.rede()
        self.assertEqual(cli.req("POST", "login", {"usuario": "adm", "senha": SENHA, "codigo": totp.codigo(seg, passo)})[0], 401)  # já usado
        st, _ = cli.req("POST", "login", {"usuario": "adm", "senha": SENHA, "codigo": totp.codigo(seg, passo + 1)})
        self.assertEqual(st, 200)
        self.assertEqual(cli.req("GET", "trilha")[0], 200)

    def test_cinco_erros_bloqueiam_o_admin_por_15_minutos(self):
        self.configurar()
        for _ in range(4):
            self.assertEqual(self.rede().req("POST", "login", {"usuario": "adm", "senha": "errada-errada"})[0], 401)
            acesso.zerar_tentativas()                                               # o bloqueio por aparelho é outro teste
        st, r = self.rede().req("POST", "login", {"usuario": "adm", "senha": "errada-errada"})
        self.assertEqual(st, 403)
        self.assertIn("15 minutos", r["erro"])
        acesso.zerar_tentativas()
        self.assertEqual(self.rede().req("POST", "login", {"usuario": "adm", "senha": SENHA})[0], 403)   # ainda bloqueado
        self.con.execute("UPDATE acesso_usuarios SET bloqueado_ate='2000-01-01T00:00:00' WHERE tipo='admin'"); self.con.commit()
        self.assertEqual(self.rede().req("POST", "login", {"usuario": "adm", "senha": SENHA})[1], {"precisa_codigo": True})

    def test_senha_geral_desligada_e_sessao_antiga_nao_vale(self):
        self.assertEqual(self.rede().req("POST", "login", {"senha": "qualquer"})[0], 401)
        import hashlib
        tok = "sessao-antiga-master"
        self.con.execute("INSERT INTO sessoes (token_hash, papel, criado, ip, ultimo) VALUES (?, 'master', ?, '10.0.0.5', ?)",
                         (hashlib.sha256(tok.encode()).hexdigest(), au._agora(), au._agora()))
        self.con.commit()
        cli = self.rede()
        cli.cookie = f"{acesso.COOKIE}={tok}"
        self.assertEqual(cli.req("GET", "meta")[0], 401)

    def test_ninguem_mexe_no_admin_pela_tela_de_acesso(self):
        self.configurar()
        aid = self.con.execute("SELECT id FROM acesso_usuarios WHERE tipo='admin'").fetchone()[0]
        for f in (lambda: au.nova_senha(self.con, aid, True), lambda: au.remover(self.con, aid, True),
                  lambda: au.alterar(self.con, aid, {"abas": ["estoque"]}, True), lambda: au.criar(self.con, {"tipo": "admin", "nome": "X Y"}, True)):
            with self.assertRaises(PermissionError):
                f()
        self.assertNotIn("admin", [u["tipo"] for u in au.listar(self.con)["usuarios"]])

    def test_resetar_admin_volta_para_a_configuracao(self):
        c, _ = self.configurar()
        self.assertEqual(au.resetar_admin(self.con), 1)
        self.assertEqual(c.req("GET", "meta")[0], 401)                             # a sessão aberta caiu
        self.assertTrue(self.local().req("GET", "sessao")[1]["criar_admin"])
        self.assertEqual(self.rede().req("POST", "login", {"usuario": "adm", "senha": SENHA})[0], 401)
        self.configurar()                                                          # configura de novo
        acoes = [r[0] for r in self.con.execute("SELECT acao FROM trilha WHERE tabela='acesso_usuarios' ORDER BY id")]
        self.assertIn("acesso: administrador zerado", acoes)


if __name__ == "__main__":
    unittest.main()
