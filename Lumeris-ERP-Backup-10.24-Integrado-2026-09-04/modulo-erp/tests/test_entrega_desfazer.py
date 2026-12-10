"""Desfazer a entrega técnica gerada (2/12/2026): volta a "não gerada" com dados e aceite, apaga PDF/PPT do sistema e da
pasta do projeto (só os que o sistema gerou), exige motivo e papel do financeiro, e fica na trilha."""
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import test_core  # noqa: F401  (põe o backend no caminho)
import pessoas_casos as bc


class DesfazerEntrega(unittest.TestCase):
    def setUp(self):
        from lumeris import db, entrega_tecnica as et
        self.et = et
        self.antes = bc.ambiente_isolado()
        self.con = db.connect()
        db.init_db(self.con)
        self.con.execute("INSERT INTO instalacao (id_projeto, cliente, empresa) VALUES ('IEV 0400-12-26', 'Cliente X', 'LUMERIS')")
        self.con.commit()
        et._gravar_campo(self.con, "instalacao", 1, "aceite", {"cliente_nome": "Cliente X", "assinatura_tecnico": "abcdefabcdef.jpg"})
        self.tmp = tempfile.TemporaryDirectory()
        self.drive = Path(self.tmp.name)

    def tearDown(self):
        self.con.close()
        self.tmp.cleanup()
        bc.restaurar(self.antes)

    def _gerada(self):
        et = self.et
        nome = et._nome_pdf(et.projeto(self.con, "instalacao", 1))
        for pasta in (et._dir("instalacao", 1), self.drive):
            (pasta / nome).write_bytes(b"%PDF-1.4")
            (pasta / (nome[:-4] + ".pptx")).write_bytes(b"PK")
        (self.drive / "Outro arquivo do projeto.pdf").write_bytes(b"%PDF")
        self.con.execute("UPDATE entregas_tecnicas SET gerado_em='2026-12-02T10:00:00', pdf_path='drive' WHERE vinc_tab='instalacao' AND vinc_ref=1")
        self.con.commit()
        return nome

    def test_desfaz_e_apaga_so_o_gerado(self):
        nome = self._gerada()
        with mock.patch.object(self.et, "pasta_projeto", return_value=self.drive):
            r = self.et.reabrir(self.con, "instalacao", 1, "Foto do inversor errada", "admin")
        self.assertIsNone(r["gerado_em"])
        self.assertEqual(r["dados"]["aceite"]["cliente_nome"], "Cliente X")          # aceite mantido
        self.assertFalse((self.drive / nome).exists())
        self.assertFalse((self.et._dir("instalacao", 1) / nome).exists())
        self.assertTrue((self.drive / "Outro arquivo do projeto.pdf").exists())     # o resto da pasta não é tocado
        t = self.con.execute("SELECT acao, depois FROM trilha WHERE acao='desfazer_entrega'").fetchone()
        self.assertIn("Foto do inversor errada", json.loads(t["depois"])["motivo"])

    def test_travas(self):
        self._gerada()
        with self.assertRaises(PermissionError):
            self.et.reabrir(self.con, "instalacao", 1, "motivo qualquer", "operador")
        with self.assertRaises(ValueError):
            self.et.reabrir(self.con, "instalacao", 1, "", "admin")                  # sem motivo
        with mock.patch.object(self.et, "pasta_projeto", return_value=None):
            self.et.reabrir(self.con, "instalacao", 1, "corrigir texto", "master")
        with self.assertRaises(ValueError):
            self.et.reabrir(self.con, "instalacao", 1, "corrigir texto", "master")   # já desfeita


if __name__ == "__main__":
    unittest.main()
