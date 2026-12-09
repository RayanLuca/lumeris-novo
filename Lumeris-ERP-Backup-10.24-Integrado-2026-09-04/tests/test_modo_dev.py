"""Modo desenvolvimento (7/12/2026): o administrador entra só com usuário e senha, sem o código do celular. A senha
continua obrigatória; o modo não vale com PostgreSQL configurado nem fora deste computador."""
import unittest
from unittest import mock

import test_core  # noqa: F401  (põe o backend no caminho e isola o banco)
import pessoas_casos as bc

SENHA = "SenhaDeTeste123x"


class ModoDev(unittest.TestCase):
    def setUp(self):
        from lumeris import db
        self.antes = bc.ambiente_isolado()
        self.con = db.connect()
        db.init_db(self.con)

    def tearDown(self):
        self.con.close()
        bc.restaurar(self.antes)

    def test_admin_sem_celular_mas_com_senha(self):
        from lumeris import acesso_usuarios as au
        au.configurar_admin_sem_celular(self.con, {"usuario": "admin", "nome": "Admin Teste", "senha": SENHA, "confirmar": SENHA}, "127.0.0.1")
        self.assertTrue(au.admin_configurado(self.con))
        ok = au.login(self.con, "admin", SENHA, "127.0.0.1", None, True, sem_codigo=True)
        self.assertIsInstance(ok, tuple, "modo dev: a senha basta")
        self.assertIsNone(au.login(self.con, "admin", "errada" + SENHA, "127.0.0.1", None, True, sem_codigo=True), "senha errada não entra")
        self.assertEqual(au.login(self.con, "admin", SENHA, "127.0.0.1", None, True), au.PRECISA_CODIGO, "fora do modo: pede o código")

    def test_modo_nao_vale_com_postgres_nem_fora_daqui(self):
        from lumeris import config, server
        with mock.patch.object(config, "_user_settings", return_value={"modo_desenvolvimento": True}), \
                mock.patch.object(config, "postgres_url", return_value=None), \
                mock.patch("lumeris.acesso.rede_ativa", return_value=False):
            self.assertTrue(config.modo_desenvolvimento())
            self.assertTrue(server._modo_dev(True))
            self.assertFalse(server._modo_dev(False), "pedido de outro aparelho")
        with mock.patch.object(config, "_user_settings", return_value={"modo_desenvolvimento": True}), \
                mock.patch.object(config, "postgres_url", return_value="postgres://x"):
            self.assertFalse(config.modo_desenvolvimento(), "no Neon/servidor, nunca")
        with mock.patch.object(config, "_user_settings", return_value={"modo_desenvolvimento": True}), \
                mock.patch.object(config, "postgres_url", return_value=None), \
                mock.patch("lumeris.acesso.rede_ativa", return_value=True):
            self.assertFalse(server._modo_dev(True), "acesso pela rede ligado")
        with mock.patch.object(config, "_user_settings", return_value={}):
            self.assertFalse(config.modo_desenvolvimento(), "desligado por padrão")


if __name__ == "__main__":
    unittest.main()
