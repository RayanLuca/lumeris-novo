"""Caracterização do bloco Fiscal (antes da divisão do fiscal.py em arquivos, 16/11/2026): cada operação de
fiscal_casos.py responde com a mesma forma (tipo, chaves ou erro). Se um caso mudar de propósito, regenere com
LUMERIS_GRAVAR_FISCAL=1."""
import json
import os
import unittest
from pathlib import Path

import test_core  # noqa: F401,E402  (põe o backend no caminho)
import fiscal_casos as fc  # noqa: E402

ARQ = Path(__file__).with_name("fiscal_formas.json")


class CaracterizacaoFiscal(unittest.TestCase):
    def test_mesma_forma_em_todas_as_operacoes(self):
        atual = [[nome, fc.forma(r)] for nome, r in fc.rodar()]
        if os.environ.get("LUMERIS_GRAVAR_FISCAL") == "1" or not ARQ.exists():
            ARQ.write_text(json.dumps(atual, ensure_ascii=False, indent=1), encoding="utf-8")
            self.skipTest(f"referência gravada em {ARQ.name}")
        esperado = json.loads(ARQ.read_text(encoding="utf-8"))
        self.assertEqual([n for n, _ in atual], [n for n, _ in esperado], "a lista de casos mudou: regenere a referência")
        for (nome, f), (_, e) in zip(atual, esperado):
            with self.subTest(caso=nome):
                self.assertEqual(f, e)


class BugsFiscal(unittest.TestCase):
    """Itens 9–11 de BUGS_ENCONTRADOS_REFATORACAO.md."""

    def setUp(self):
        import base64
        from lumeris import db, fiscal, server
        self.antes = fc.ambiente_isolado()
        self.con = db.connect()
        db.init_db(self.con)
        self.f, self.s = fiscal, server
        fiscal.salvar_empresa(self.con, "LUMERIS", {"cnpj": "11444777000161"})
        self.bom = {"nome": "boa.xml", "base64": fc.B64_XML}
        self.ruim = {"nome": "ruim.xml", "base64": base64.b64encode(b"<x/>").decode()}

    def tearDown(self):
        self.con.close()
        fc.restaurar(self.antes)

    def importar(self, *arquivos):
        return self.s.route("POST", "fiscal/recebidas/importar", {}, {"arquivos": list(arquivos)}, self.con)

    def recebidas(self):
        return self.con.execute("SELECT COUNT(*) FROM fiscal_recebidas").fetchone()[0]

    def test_9_lote_com_arquivo_ruim_importa_os_validos_e_avisa(self):
        r = self.importar(self.ruim, self.bom)                    # o ruim vem antes: antes, nada era informado como importado
        self.assertEqual((r["importadas"], r["duplicadas"], self.recebidas()), (1, 0, 1))
        self.assertEqual([e["nome"] for e in r["erros"]], ["ruim.xml"])
        self.assertIn("infNFe", r["erros"][0]["erro"])
        with self.assertRaises(self.s.ApiError) as e:            # um arquivo só, ruim: o mesmo erro de antes
            self.importar(self.ruim)
        self.assertEqual((e.exception.status, str(e.exception)), (400, "Este XML não é de uma NF-e (não achei o bloco infNFe)."))
        with self.assertRaises(self.s.ApiError) as e:            # todos ruins: nada gravado, lista os motivos
            self.importar(self.ruim, {**self.ruim, "nome": "ruim2.xml"})
        self.assertIn("ruim2.xml", str(e.exception))
        self.assertEqual(self.recebidas(), 1)

    def test_10_xml_repetido_conta_so_como_duplicada(self):
        self.assertEqual(self.importar(self.bom)["importadas"], 1)
        r = self.importar(self.bom, self.bom)
        self.assertEqual((r["importadas"], r["duplicadas"], r["erros"]), (0, 2, []))

    def test_11_nota_inexistente_da_404(self):
        for metodo, caminho in (("GET", "fiscal/notas/999"), ("PUT", "fiscal/notas/999"), ("POST", "fiscal/notas/999/emitir"),
                                ("POST", "fiscal/notas/999/duplicar")):
            with self.subTest(caminho=caminho):
                with self.assertRaises(self.s.ApiError) as e:
                    self.s.route(metodo, caminho, {}, {}, self.con)
                self.assertEqual((e.exception.status, str(e.exception)), (404, "Nota não encontrada."))
        with self.assertRaises(ValueError):                      # quem chama direto e trata ValueError continua igual
            self.f.nota(self.con, 999)


if __name__ == "__main__":
    unittest.main()
