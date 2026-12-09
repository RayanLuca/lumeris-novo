"""Entrega técnica (17/11/2026; de volta no bloco Estoque em 19/11/2026): dados, foto, materiais sem preço, QR, o PDF
montado e as correções de segurança da auditoria de 18/11 (C2, C3, M2, M3, M4, B2)."""
import base64
import os
import re
import shutil
import tempfile
import unittest
from pathlib import Path

import test_core  # noqa: F401  (põe o backend no caminho e usa banco temporário)
from lumeris import acesso, config, db, entrega_tecnica as et, qrcode_mini, server

# JPEG mínimo válido (1x1, cinza) para simular a foto que o navegador envia
JPEG = base64.b64decode(
    "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/"
    "yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=")
B64 = base64.b64encode(JPEG).decode()


class Base(unittest.TestCase):
    def setUp(self):
        self.con = db.connect(); db.init_db(self.con)
        self.con.execute("DELETE FROM entregas_tecnicas")
        self.con.execute("INSERT INTO instalacao (id_projeto, cliente, empresa, data_conclusao, compra_kit, venda_valor) "
                         "VALUES ('LEV 7777-11-26','Cliente Teste','LUMERIS','2026-11-14', 9999.99, 20000)")
        self.pid = self.con.execute("SELECT max(id) FROM instalacao").fetchone()[0]
        self.con.commit()
        shutil.rmtree(config.db_path().parent / "entregas" / f"instalacao_{self.pid}", ignore_errors=True)
        # pasta de projetos falsa, com a do projeto, a de OUTRO cliente com número parecido e arquivos sensíveis
        self.base = Path(tempfile.mkdtemp())
        self.proj = self.base / "00- Concluidos" / "LEV 7777-11-26 Cliente Teste"
        (self.proj / "Fotos").mkdir(parents=True)
        (self.proj / "Fotos" / "quadro.jpg").write_bytes(JPEG)
        (self.proj / "Contrato assinado R$ 20.000.pdf").write_bytes(b"%PDF-1.4 contrato")
        (self.proj / "CUSTO MATERIAIS.xlsx").write_bytes(b"PK")
        (self.proj / "Solicitação de materiais.xlsx").write_bytes(b"PK")
        (self.base / "00- Concluidos" / "LEV 7777-11-25 Outro Cliente").mkdir()
        self.fora = self.base / "segredo.jpg"
        self.fora.write_bytes(JPEG)
        os.environ["LUMERIS_PASTA_PROJETOS"] = str(self.base)

    def tearDown(self):
        os.environ.pop("LUMERIS_PASTA_PROJETOS", None)
        shutil.rmtree(self.base, ignore_errors=True)
        self.con.execute("DELETE FROM instalacao WHERE id=?", (self.pid,))
        self.con.execute("DELETE FROM entregas_tecnicas")
        self.con.commit()


class EntregaTecnica(Base):
    def test_pdf_completo_sem_preco_e_copia_na_pasta_escolhida(self):
        t = et.obter(self.con, "instalacao", self.pid)
        d = t["dados"]
        self.assertEqual([s["chave"] for s in d["secoes"]][:3], ["padrao", "quadro", "inversor"])     # seções prontas
        self.assertIsNone(t["pasta"])                       # nada de adivinhar a pasta (M4)
        foto = et.guardar_foto(self.con, "instalacao", self.pid, B64)
        d["secoes"][0]["fotos"] = [{"arquivo": foto, "legenda": "DPS"}]
        d["resumo"].update({"placas": 10, "potencia_modulo": 600, "tarifa": 1})
        d["materiais_extra"] = [{"nome": "Cabo solar", "qtd": 25, "un": "m"}]
        et.salvar(self.con, "instalacao", self.pid, d)
        et.salvar_contato(self.con, "LUMERIS", {"whatsapp": "15 99999-0000", "email": "contato@exemplo.com"})
        self.assertEqual(et.resumo_calculado(d["resumo"])["kwp"], 6.0)
        rel = "00- Concluidos/LEV 7777-11-26 Cliente Teste"
        et.escolher_pasta(self.con, "instalacao", self.pid, rel)
        pdf, nome, drive = et.gerar(self.con, "instalacao", self.pid)
        self.assertTrue(pdf.startswith(b"%PDF-1.4") and pdf.rstrip().endswith(b"%%EOF"))
        self.assertTrue(drive and (self.proj / nome).is_file())             # cópia na pasta escolhida
        self.assertIn("LEV 7777-11-26", nome)
        self.assertIn(b"/Subtype /Image", pdf)              # a foto entrou
        self.assertIn(b"wa.me/5515999990000", pdf)          # link do QR do WhatsApp
        self.assertNotIn(b"9999,99", pdf)                   # custo do kit nunca aparece
        self.assertNotIn(b"9.999,99", pdf)
        self.assertGreaterEqual(len(re.findall(rb"/Type /Page\b", pdf)), 6)
        self.assertEqual(et.pdf_salvo(self.con, "instalacao", self.pid)[1], nome)
        # 30/11/2026: o mesmo relatório em PowerPoint, no sistema e na pasta do projeto
        ppt, nome_ppt = et.ppt_salvo(self.con, "instalacao", self.pid)
        self.assertEqual(nome_ppt, nome[:-4] + ".pptx")
        self.assertTrue((self.proj / nome_ppt).is_file())
        import io
        import zipfile
        z = zipfile.ZipFile(io.BytesIO(ppt))
        slides = [n for n in z.namelist() if re.fullmatch(r"ppt/slides/slide\d+\.xml", n)]
        self.assertGreaterEqual(len(slides), 6)
        texto = "".join(z.read(n).decode("utf-8") for n in slides)
        self.assertIn("ENTREGA", texto)                     # texto editável, não imagem
        self.assertIn("Cabo solar", texto)
        self.assertNotIn("9999,99", texto)                  # custo do kit nunca aparece
        self.assertNotIn("9.999,99", texto)
        self.assertTrue(any(n.startswith("ppt/media/") for n in z.namelist()))     # foto e logo
        rels = "".join(z.read(n).decode("utf-8") for n in z.namelist() if n.startswith("ppt/slides/_rels/"))
        self.assertIn("wa.me/5515999990000", rels)          # link do WhatsApp
        self.assertEqual(et.obter(self.con, "instalacao", self.pid)["tem_ppt"], True)

    def test_ppt_antigo_sem_arquivo_avisa(self):
        with self.assertRaises(ValueError):
            et.ppt_salvo(self.con, "instalacao", self.pid)

    def test_qr_versao_e_tamanho(self):
        m = qrcode_mini.gerar("https://wa.me/5515999990000")
        self.assertEqual(len(m), 29)                        # versão 3 = 29 x 29 módulos
        self.assertTrue(all(m[0][:7]) and all(m[6][:7]))    # quadrado de posição (canto superior esquerdo)


class Seguranca(Base):
    def test_c3_nada_de_caminho_nas_fotos_assinatura_e_paginas(self):
        foto = et.guardar_foto(self.con, "instalacao", self.pid, B64)
        malicioso = ["../../segredo.jpg", str(self.fora), "..\\..\\web\\logo-lateral.png", "abc.jpg"]
        d = et.obter(self.con, "instalacao", self.pid)["dados"]
        d["secoes"][0]["fotos"] = [{"arquivo": x} for x in malicioso] + [{"arquivo": foto}]
        d["assinatura"] = malicioso[0]
        d["nfs_anexas"] = [{"titulo": "x", "paginas": malicioso}]
        salvo = et.salvar(self.con, "instalacao", self.pid, d)["dados"]
        self.assertEqual([f["arquivo"] for f in salvo["secoes"][0]["fotos"]], [foto])
        self.assertEqual((salvo["assinatura"], salvo["nfs_anexas"][0]["paginas"]), ("", []))
        for x in malicioso:
            with self.assertRaises(ValueError):
                et.caminho_foto("instalacao", self.pid, x)
        pdf, _, _ = et.gerar(self.con, "instalacao", self.pid)
        self.assertEqual(pdf.count(b"/Subtype /Image") >= 1, True)

    def test_m4_pasta_escolhida_so_dentro_da_base(self):
        sug = [x["pasta"] for x in et.sugestoes_pastas(self.con, "instalacao", self.pid)]
        self.assertEqual(sug, ["00- Concluidos/LEV 7777-11-26 Cliente Teste"])      # 7777-11-25 (outro cliente) não
        for ruim in ("..", "../", str(self.base.parent), "00- Concluidos/../../", "nao-existe"):
            with self.assertRaises(ValueError):
                et.escolher_pasta(self.con, "instalacao", self.pid, ruim)
        with self.assertRaises(ValueError):                 # operador só escolhe entre as sugeridas
            et.escolher_pasta(self.con, "instalacao", self.pid, "00- Concluidos/LEV 7777-11-25 Outro Cliente", "operador")
        et.escolher_pasta(self.con, "instalacao", self.pid, "00- Concluidos/LEV 7777-11-25 Outro Cliente", "admin")   # financeiro decide
        d = et.obter(self.con, "instalacao", self.pid)["dados"]
        d["pasta"] = "../.."                                 # a tela não muda a pasta pelo salvar
        self.assertEqual(et.salvar(self.con, "instalacao", self.pid, d)["dados"]["pasta"], "00- Concluidos/LEV 7777-11-25 Outro Cliente")

    def test_c2_operador_ve_so_fotos_e_solicitacao(self):
        et.escolher_pasta(self.con, "instalacao", self.pid, "00- Concluidos/LEV 7777-11-26 Cliente Teste")
        op = et.obter(self.con, "instalacao", self.pid, "operador")["arquivos"]
        self.assertEqual(op, {"fotos": ["Fotos/quadro.jpg"], "pdfs": [], "planilhas": ["Solicitação de materiais.xlsx"]})
        fin = et.obter(self.con, "instalacao", self.pid, "admin")["arquivos"]
        self.assertEqual((len(fin["pdfs"]), len(fin["planilhas"])), (1, 2))
        for rel in ("Contrato assinado R$ 20.000.pdf", "CUSTO MATERIAIS.xlsx", "../../segredo.jpg", "/etc/passwd"):
            with self.assertRaises(ValueError):
                et.arquivo_da_pasta(self.con, "instalacao", self.pid, rel, "operador")
        self.assertEqual(et.arquivo_da_pasta(self.con, "instalacao", self.pid, "Fotos/quadro.jpg", "operador").name, "quadro.jpg")
        with self.assertRaises(ValueError):
            et.arquivo_da_pasta(self.con, "instalacao", self.pid, "../../segredo.jpg", "admin")

    def test_b2_sem_caminho_de_disco_e_sem_custo(self):
        et.escolher_pasta(self.con, "instalacao", self.pid, "00- Concluidos/LEV 7777-11-26 Cliente Teste")
        et.gerar(self.con, "instalacao", self.pid)
        txt = str(et.obter(self.con, "instalacao", self.pid, "operador"))
        self.assertNotIn(str(self.base), txt)
        self.assertNotIn(str(config.db_path().parent), txt)
        self.assertNotIn("9999.99", txt)
        p = next(x for x in et.lista_projetos(self.con) if x["id"] == self.pid and x["tab"] == "instalacao")
        self.assertEqual(set(p), {"tab", "id", "tipo", "codigo", "cliente", "empresa", "conclusao", "obra", "entrega", "gerado_em"})

    def test_m2_e_acesso_do_operador(self):
        with self.assertRaises(PermissionError):
            et.salvar_contato(self.con, "LUMERIS", {"whatsapp": "11 90000-0000"}, "operador")
        self.assertFalse(acesso.operador_pode("PUT", "entrega/contato/LUMERIS"))
        self.assertTrue(acesso.operador_pode("GET", "entrega/contato/LUMERIS"))
        for caminho, metodo in (("entrega/projetos", "GET"), (f"entrega/instalacao/{self.pid}", "PUT"),
                                (f"entrega/instalacao/{self.pid}/foto", "POST"), (f"entrega/instalacao/{self.pid}/pdf", "POST")):
            self.assertTrue(acesso.operador_pode(metodo, caminho), caminho)
        for caminho in ("instalacao", "tabelas/instalacao", "projeto-dre", "fiscal/notas", "resumo"):
            self.assertFalse(acesso.operador_pode("GET", caminho), caminho)

    def test_m3_gerar_so_por_post(self):
        with self.assertRaises(server.ApiError):            # GET só baixa o já gerado: não gera nem grava no Drive
            server.route("GET", f"entrega/instalacao/{self.pid}/pdf", {}, {}, self.con)
        self.assertEqual(server.route("POST", f"entrega/instalacao/{self.pid}/pdf", {}, {}, self.con)[1], "application/pdf")
        self.assertEqual(server.route("GET", f"entrega/instalacao/{self.pid}/pdf", {}, {}, self.con)[1], "application/pdf")


if __name__ == "__main__":
    unittest.main()
