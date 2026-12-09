"""Prova da troca para o PostgreSQL contra um banco de verdade (o Neon de TESTE, nunca o de produção).

Só roda com a variável LUMERIS_PG_URL_TESTE definida (endereço de um banco/branch de teste do Neon). Sem ela, todos
os testes aparecem como "pulados". Cada parte roda num schema próprio, criado e apagado aqui: nada fica no banco e
nenhum dado real é enviado (os dados são os das sequências de teste).

  1) fiscal, banco, estoque e contas: a mesma sequência de operações no SQLite e no PostgreSQL tem de dar resultado
     IDÊNTICO (as mesmas 240 operações das comparações da refatoração);
  2) migração: um banco SQLite com dados de teste copiado para o PostgreSQL tem de bater linha por linha;
  3) backup: o PostgreSQL exportado para um arquivo .db tem de bater com o original.

Como rodar (PowerShell, na pasta tests):
    $env:LUMERIS_PG_URL_TESTE = "postgresql://usuario:senha@ep-xxxx.sa-east-1.aws.neon.tech/neondb?sslmode=require"
    python -m unittest test_postgres_real -v
"""
import json
import os
import secrets
import tempfile
import unittest
from pathlib import Path

import test_core  # noqa: F401,E402  (põe o backend e o vendor no caminho)

URL = os.environ.get("LUMERIS_PG_URL_TESTE", "").strip()


@unittest.skipUnless(URL, "defina LUMERIS_PG_URL_TESTE (banco de TESTE do Neon) para rodar")
class PostgresReal(unittest.TestCase):
    def setUp(self):
        from lumeris import pg
        self.pg = pg
        self.schema = "lumeris_teste_" + secrets.token_hex(4)
        adm = pg.conectar(URL)
        adm.execute(f"CREATE SCHEMA {self.schema}")
        adm.close()

    def tearDown(self):
        adm = self.pg.conectar(URL)
        adm.execute(f"DROP SCHEMA IF EXISTS {self.schema} CASCADE")
        adm.close()

    def conectar(self):
        con = self.pg.conectar(URL)
        con.execute(f"SET search_path TO {self.schema}")
        return con

    def _mesmo_resultado(self, modulo):
        import importlib
        casos = importlib.import_module(modulo)
        no_sqlite = casos.rodar()
        no_pg = casos.rodar(self.conectar)
        self.assertEqual(len(no_sqlite), len(no_pg))
        for (nome, a), (_, b) in zip(no_sqlite, no_pg):
            with self.subTest(caso=nome):
                self.assertEqual(json.dumps(b, ensure_ascii=False, sort_keys=True), json.dumps(a, ensure_ascii=False, sort_keys=True))

    def test_fiscal(self):
        self._mesmo_resultado("fiscal_casos")

    def test_banco(self):
        self._mesmo_resultado("banco_casos")

    def test_estoque(self):
        self._mesmo_resultado("estoque_casos")

    def test_contas(self):
        self._mesmo_resultado("contas_casos")

    def test_estoque_fin(self):
        self._mesmo_resultado("estoque_fin_casos")

    def test_pessoas(self):
        self._mesmo_resultado("pessoas_casos")

    def test_migracao_e_backup(self):
        from lumeris import db, pg_copia, server
        import fiscal_casos, contas_casos
        antes = fiscal_casos.ambiente_isolado()
        try:
            arq = Path(os.environ["LUMERIS_DB"])
            sq = db.connect(arq)
            db.init_db(sq)
            for m in (fiscal_casos, contas_casos):           # banco SQLite com dados de teste variados
                m.executar(__import__("lumeris.fiscal" if m is fiscal_casos else "lumeris.contas", fromlist=["x"]), server, sq)
            sq.commit()
            sq.close()
            con = self.conectar()
            rel = pg_copia.copiar_sqlite_para_pg(arq, con, log=lambda *_: None)
            self.assertEqual(rel["diferencas"], [])
            self.assertGreater(rel["linhas"], 100)
            volta = Path(tempfile.mkdtemp()) / "backup_do_pg.db"
            pg_copia.exportar_para_sqlite(con, volta)
            import sqlite3
            o, v = sqlite3.connect(str(arq)), sqlite3.connect(str(volta))
            for t in ("custos", "fiscal_notas", "contas_parcelas", "fiscal_recebidas"):
                self.assertEqual(o.execute(f"SELECT COUNT(*) FROM {t}").fetchone(), v.execute(f"SELECT COUNT(*) FROM {t}").fetchone(), t)
            o.close(); v.close()
            con.close()
        finally:
            fiscal_casos.restaurar(antes)


if __name__ == "__main__":
    unittest.main()
