"""Vídeos do app de campo: nome na hora local e mudança para a pasta do Drive quando ela é escolhida (2/12/2026)."""
import datetime as dt
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from lumeris import campo_app, entrega_tecnica as et  # noqa: E402


class HoraLocal(unittest.TestCase):
    def test_utc_vira_hora_local(self):
        utc = dt.datetime(2026, 12, 2, 15, 31, tzinfo=dt.timezone.utc)
        esperado = utc.astimezone().strftime("%Y-%m-%d %Hh%M")
        self.assertEqual(campo_app._hora_local("2026-12-02T15:31:07.123Z"), esperado)

    def test_sem_fuso_fica_igual(self):
        self.assertEqual(campo_app._hora_local("2026-12-02T12:31:00"), "2026-12-02 12h31")
        self.assertEqual(campo_app._hora_local(""), "")


class MoverVideos(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        base = Path(self.tmp.name)
        self.sistema, self.drive = base / "sistema", base / "drive"
        (self.sistema / "videos").mkdir(parents=True)
        self.drive.mkdir()
        (self.sistema / "videos" / "v1.mp4").write_bytes(b"x" * 10)
        self.con = sqlite3.connect(":memory:")
        self.con.row_factory = sqlite3.Row
        self.con.execute("CREATE TABLE campo_recebidos (app_id TEXT PRIMARY KEY, tab TEXT, ref INTEGER, secao TEXT, tipo TEXT, "
                         "arquivo TEXT, destino TEXT, pessoa TEXT, tirado_em TEXT, lat REAL, lon REAL, recebido_em TEXT)")
        self.con.execute("INSERT INTO campo_recebidos (app_id, tab, ref, tipo, arquivo, destino) VALUES ('a1','instalacao',36,'video','v1.mp4','local')")

    def tearDown(self):
        self.con.close()
        self.tmp.cleanup()

    def _rodar(self, pasta):
        with mock.patch.object(et, "_dados", return_value={"pasta": "x"}), \
             mock.patch.object(et, "pasta_projeto", return_value=pasta), \
             mock.patch.object(et, "_dir", return_value=self.sistema):
            return campo_app.mover_videos(self.con, "instalacao", 36)

    def test_sem_pasta_nao_mexe(self):
        self.assertEqual(self._rodar(None), 0)
        self.assertTrue((self.sistema / "videos" / "v1.mp4").is_file())

    def test_com_pasta_move_e_marca(self):
        self.assertEqual(self._rodar(self.drive), 1)
        self.assertTrue((self.drive / "Vídeos da entrega técnica" / "v1.mp4").is_file())
        self.assertFalse((self.sistema / "videos" / "v1.mp4").exists())
        self.assertEqual(self.con.execute("SELECT destino FROM campo_recebidos").fetchone()[0], "drive")
        self.assertEqual(self._rodar(self.drive), 0)          # de novo: nada a mover


class LinkEquipe(unittest.TestCase):
    def test_link(self):
        from lumeris import campo_app
        self.assertEqual(campo_app._link_ok(" https://lumeris-campo.tail80bf9a.ts.net/ "), "https://lumeris-campo.tail80bf9a.ts.net")
        self.assertIsNone(campo_app._link_ok(""))
        for ruim in ("http://lumeris-campo.ts.net", "https://x.ts.net/caminho", "https://u:s@x.ts.net", "javascript:alert(1)"):
            with self.assertRaises(ValueError):
                campo_app._link_ok(ruim)


if __name__ == "__main__":
    unittest.main()
