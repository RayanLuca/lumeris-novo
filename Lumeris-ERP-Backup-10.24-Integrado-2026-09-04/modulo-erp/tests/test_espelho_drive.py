"""Cópia do sistema no Drive (espelho_drive, 18/11/2026): leva o programa e o banco, nunca certificados nem senhas,
espelha o que saiu, guarda as notas e não roda em teste."""
import json
import os
import tempfile
import unittest
from pathlib import Path

import test_core  # noqa: F401  (põe o backend no caminho)


class EspelhoDrive(unittest.TestCase):
    def setUp(self):
        from lumeris import config
        self.config = config
        self.orig = (config.APP_DIR, config.CONFIG_FILE, os.environ.pop("LUMERIS_BACKUP", None), os.environ.pop("LUMERIS_DB", None))
        self.app = Path(tempfile.mkdtemp()) / "lumeris-financeiro"
        self.drive = Path(tempfile.mkdtemp()) / "00 - sistema financeiro"
        self.drive.mkdir()
        arquivos = {"INICIAR.bat": "x", "backend/main.py": "print()", "backend/lumeris/__pycache__/a.pyc": "x",
                    "web/index.html": "<html>", "frontend/src/App.jsx": "app", "frontend/node_modules/vite/x.js": "nm",
                    "frontend/prototipo-velho/a.html": "p", "dados/lumeris.db": "banco", "dados/acesso_senhas.json": "{}",
                    "dados/rede/chave.pem": "k", "dados/fiscal/certificados/iluminar.pfx": "cert",
                    "dados/fiscal/emitidas/lumeris/1.xml": "<nfe/>", "dados/fiscal/xsd/nfse/DPS.xsd": "<xs/>",
                    "tests/chave_teste.pem": "k", "GUIA.md": "doc"}
        for rel, txt in arquivos.items():
            (self.app / rel).parent.mkdir(parents=True, exist_ok=True)
            (self.app / rel).write_text(txt, encoding="utf-8")
        config.APP_DIR = self.app
        config.CONFIG_FILE = self.app / "configuracao.json"
        config.CONFIG_FILE.write_text(json.dumps({"pasta_sistema_drive": str(self.drive), "backups_a_manter": 2}), encoding="utf-8")
        from lumeris import espelho_drive
        self.e = espelho_drive

    def tearDown(self):
        c = self.config
        c.APP_DIR, c.CONFIG_FILE = self.orig[0], self.orig[1]
        for k, v in (("LUMERIS_BACKUP", self.orig[2]), ("LUMERIS_DB", self.orig[3])):
            if v is not None:
                os.environ[k] = v

    def lista(self):
        base = self.drive / "lumeris-financeiro"
        return sorted(str(f.relative_to(base)).replace("\\", "/") for f in base.rglob("*") if f.is_file())

    def test_leva_o_programa_e_nunca_segredos(self):
        r = self.e.espelhar_programa()
        self.assertEqual(self.lista(), ["INICIAR.bat", "backend/main.py", "configuracao.json", "dados/fiscal/emitidas/lumeris/1.xml",
                                        "dados/fiscal/xsd/nfse/DPS.xsd", "frontend/src/App.jsx", "web/index.html"])
        self.assertEqual(r["apagados"], 0)
        self.assertEqual(self.e.espelhar_programa()["copiados"], 0)              # sem mudança, não copia de novo

    def test_espelha_o_que_saiu_mas_nunca_apaga_nota(self):
        self.e.espelhar_programa()
        (self.app / "web/index.html").unlink()
        (self.app / "dados/fiscal/emitidas/lumeris/1.xml").unlink()
        r = self.e.espelhar_programa()
        self.assertEqual(r["apagados"], 1)
        self.assertNotIn("web/index.html", self.lista())
        self.assertIn("dados/fiscal/emitidas/lumeris/1.xml", self.lista())     # nota fiscal se guarda 5 anos

    def test_backup_vira_o_banco_do_drive_e_guarda_os_ultimos(self):
        pasta = self.app / "backups"
        pasta.mkdir()
        for i in range(3):
            f = pasta / f"lumeris_2026111{i}_auto.db"
            f.write_text(f"versao {i}", encoding="utf-8")
            self.assertTrue(self.e.copiar_backup(f))
        base = self.drive / "lumeris-financeiro"
        self.assertEqual((base / "dados/lumeris.db").read_text(encoding="utf-8"), "versao 2")
        self.assertEqual(sorted(f.name for f in (base / "backups").iterdir()), ["lumeris_20261111_auto.db", "lumeris_20261112_auto.db"])

    def test_desligado_em_teste_ou_sem_pasta(self):
        os.environ["LUMERIS_BACKUP"] = str(self.app / "b")
        try:
            self.assertEqual(self.e.espelhar_programa(), {"desligado": True})
        finally:
            del os.environ["LUMERIS_BACKUP"]
        self.config.CONFIG_FILE.write_text(json.dumps({"pasta_sistema_drive": str(self.drive / "nao-existe")}), encoding="utf-8")
        self.assertEqual(self.e.espelhar_programa(), {"desligado": True})

    def test_pasta_do_drive_conta_como_sincronizada(self):
        self.assertTrue(self.config.in_synced_folder(Path(r"G:\.shortcut-targets-by-id\abc\00 - sistema financeiro\lumeris-financeiro")))
        self.assertTrue(self.config.in_synced_folder(Path(r"G:\Meu Drive\lumeris-financeiro")))
        self.assertFalse(self.config.in_synced_folder(Path(r"C:\Users\Notebook\Desktop\lumeris-financeiro-3.2.0-pronto\lumeris-financeiro")))


if __name__ == "__main__":
    unittest.main()
