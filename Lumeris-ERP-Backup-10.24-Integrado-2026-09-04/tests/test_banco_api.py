"""Extrato e saldo pela API do Banco Inter (18/11/2026), com o banco simulado."""
import datetime as dt
import json
import unittest

import test_core  # noqa: F401  (backend no caminho, banco temporário)
from lumeris import banco_api, db, segredo


class ApiInter(unittest.TestCase):
    def setUp(self):
        self.con = db.connect(); db.init_db(self.con)
        self.con.execute("INSERT INTO contas_fin (nome, tipo, banco, empresa, saldo_inicial, ativa) VALUES ('Inter Teste','Conta corrente','Inter','LUMERIS',1000,1)")
        self.cid = self.con.execute("SELECT max(id) FROM contas_fin").fetchone()[0]
        # já existe uma linha que veio pelo arquivo CSV: a API não pode duplicar
        self.con.execute("INSERT INTO extrato_mov (conta_id, data, descricao, valor, arquivado, manual, criado_em) VALUES (?,?,?,?,0,0,'x')",
                         (self.cid, "2026-11-16", 'Pix enviado: "Cp :1-Fulano"', -700.0))
        self.con.execute("INSERT INTO banco_api (conta_id, banco, ambiente, client_id, segredo_cifrado, pfx_path, pfx_senha_cifrada, ativo) "
                         "VALUES (?,?,?,?,?,?,?,1)", (self.cid, "inter", "homologacao", "cli", segredo.proteger("seg"), "x.pfx", segredo.proteger("s")))
        self.con.commit()
        banco_api._TOKENS.clear()
        self.chamadas = []

    def tearDown(self):
        for t in ("extrato_mov", "extrato_import", "banco_api", "banco_saldo"):
            self.con.execute(f"DELETE FROM {t} WHERE conta_id=?", (self.cid,))
        self.con.execute("DELETE FROM contas_fin WHERE id=?", (self.cid,))
        self.con.commit()

    def banco(self, metodo, url, corpo, cab):
        self.chamadas.append((metodo, url.split(".co")[-1], cab.get("Authorization")))
        if url.endswith("/oauth/v2/token"):
            self.assertIn("scope=extrato.read", corpo)                      # só leitura
            self.assertIn("grant_type=client_credentials", corpo)
            return 200, json.dumps({"access_token": "TK", "expires_in": 3600})
        if "/banking/v2/extrato" in url:
            return 200, json.dumps({"transacoes": [
                {"dataEntrada": "2026-11-16", "tipoOperacao": "D", "valor": "700.00", "titulo": "Pix enviado", "descricao": "Cp :1-Fulano"},
                {"dataEntrada": "2026-11-17", "tipoOperacao": "C", "valor": "1680.00", "titulo": "Boleto de cobranca recebido", "descricao": "112/9"},
                {"dataEntrada": "2026-11-17", "tipoOperacao": "D", "valor": "391.40", "titulo": "Compra no debito", "descricao": "No estabelecimento POSTO"}]})
        if "/banking/v2/saldo" in url:
            return 200, json.dumps({"disponivel": 1588.6 if "dataSaldo" not in url else 1200.0, "bloqueadoCheque": 0, "limite": 0})
        return 404, "{}"

    def test_busca_extrato_sem_duplicar_e_grava_saldo(self):
        r = banco_api.sincronizar(self.con, self.cid, hoje=dt.date(2026, 11, 18), executar=self.banco)
        self.assertEqual((r["lidas"], r["novas"], r["repetidas"], r["saldo"]), (3, 2, 1, 1588.6))
        descs = [x[0] for x in self.con.execute("SELECT descricao FROM extrato_mov WHERE conta_id=? ORDER BY id", (self.cid,))]
        self.assertIn('Boleto de cobranca recebido: "112/9"', descs)            # mesmo padrão do CSV do Inter
        self.assertEqual(self.con.execute("SELECT saldo FROM banco_saldo WHERE conta_id=? AND data='2026-11-18'", (self.cid,)).fetchone()[0], 1588.6)
        self.assertEqual(self.con.execute("SELECT saldo FROM banco_saldo WHERE conta_id=? AND data='2026-11-17'", (self.cid,)).fetchone()[0], 1200.0)
        self.assertTrue(all(a == "Bearer TK" for m, u, a in self.chamadas if "banking" in u))
        # 2ª busca: nada novo, token reaproveitado, nada de linha de importação vazia
        n_tokens = sum(1 for _, u, _ in self.chamadas if "token" in u)
        r2 = banco_api.sincronizar(self.con, self.cid, hoje=dt.date(2026, 11, 18), executar=self.banco)
        self.assertEqual(r2["novas"], 0)
        self.assertEqual(sum(1 for _, u, _ in self.chamadas if "token" in u), n_tokens)
        self.assertEqual(self.con.execute("SELECT count(*) FROM extrato_import WHERE conta_id=?", (self.cid,)).fetchone()[0], 1)

    def test_erro_do_banco_fica_registrado(self):
        with self.assertRaises(ValueError):
            banco_api.sincronizar(self.con, self.cid, executar=lambda m, u, c, h: (401, '{"title":"Unauthorized"}'))
        self.assertIn("recusou", self.con.execute("SELECT ultimo_erro FROM banco_api WHERE conta_id=?", (self.cid,)).fetchone()[0])

    def test_horarios_da_rotina(self):
        self.assertEqual(banco_api.horario_de_buscar(dt.datetime(2026, 11, 18, 7, 1)), "2026-11-18 07h")    # quarta 7h
        self.assertEqual(banco_api.horario_de_buscar(dt.datetime(2026, 11, 18, 18, 30)), "2026-11-18 18h")
        self.assertIsNone(banco_api.horario_de_buscar(dt.datetime(2026, 11, 18, 19, 0)))
        self.assertIsNone(banco_api.horario_de_buscar(dt.datetime(2026, 11, 21, 9, 0)))                     # sábado

    def test_so_neste_computador_e_so_inter(self):
        from lumeris import acesso
        self.assertFalse(acesso.master_pode("PUT", f"banco/contas/{self.cid}/api"))
        self.assertTrue(acesso.master_pode("POST", f"banco/contas/{self.cid}/api/buscar"))
        self.con.execute("INSERT INTO contas_fin (nome, tipo, banco, empresa, saldo_inicial, ativa) VALUES ('Sant','Conta corrente','Santander','LUMERIS',0,1)")
        sid = self.con.execute("SELECT max(id) FROM contas_fin").fetchone()[0]
        with self.assertRaises(ValueError):
            banco_api.salvar(self.con, sid, {"client_id": "x"})
        self.con.execute("DELETE FROM contas_fin WHERE id=?", (sid,)); self.con.commit()


if __name__ == "__main__":
    unittest.main()
