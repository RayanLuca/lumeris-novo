"""Nota recebida -> fila do estoque (18/11/2026): o financeiro envia, o almoxarifado confere pelo XML e dá entrada;
conta a pagar pela regra combinada (liga à já gerada; senão cria pelas parcelas; nunca as duas); divergência exige
motivo e aparece em Notas recebidas; Excel das recebidas."""
import datetime as dt
import io
import unittest

from test_core import novo_banco  # noqa: E402
from test_estoque_fin import XML  # noqa: E402
from lumeris import estoque, estoque_fin as fin, fiscal, server  # noqa: E402

HOJE = dt.date(2026, 11, 11)


class RecebidaParaEstoque(unittest.TestCase):
    def setUp(self):
        self.con = novo_banco()
        for t in ("estoque_nf", "estoque_nf_mapa", "fiscal_recebidas", "fiscal_eventos", "estoque_liberacoes"):
            self.con.execute(f"DELETE FROM {t}")
        self.con.commit()
        self.cabo = estoque.salvar_item(self.con, {"nome": "CABO 6MM PRETO", "categoria": "CABOS"})
        self.rid = fiscal.salvar_xml_recebido(self.con, XML, "xml", "ILUMINAR")["id"]

    def tearDown(self):
        self.con.close()

    def linhas(self, nota, recebida=None):
        out = []
        for i, l in enumerate(nota["itens"]):
            ln = {"descricao": l["descricao"], "codigo": l.get("codigo"), "qtd_nf": l["qtd"], "qtd": l["qtd"], "custo_total": l["custo_total"]}
            if i == 0:
                ln.update(acao="item", item_id=self.cabo, qtd_recebida=recebida if recebida is not None else l["qtd"])
                if recebida is not None:
                    ln["qtd"] = recebida
            else:
                ln.update(acao="fora", qtd_recebida=l["qtd"])
            out.append(ln)
        return out

    def lancar(self, nota, **extra):
        corpo = {"recebida_id": self.rid, "fornecedor": "Condex", "data": "2026-11-11", "empresa": "ILUMINAR",
                 "total_nota": nota["total_nota"], "emissao": nota["emissao"], "linhas": self.linhas(nota, extra.pop("recebida", None)),
                 "conta": {"modo": "nenhuma"}, **extra}
        return fin.registrar_nf(self.con, corpo, hoje=HOJE)

    def test_fila_cria_conta_pelas_parcelas_e_sai_da_fila(self):
        self.assertEqual(fiscal.fila_estoque(self.con), [])
        fiscal.enviar_estoque(self.con, self.rid)
        fila = fiscal.fila_estoque(self.con)
        self.assertEqual([(x["id"], x["numero"], x["itens"]) for x in fila], [(self.rid, "95139", 2)])
        nota = fin.ler_recebida(self.con, self.rid, hoje=HOJE)
        self.assertEqual((nota["origem"], nota["conta_auto"]["modo"], len(nota["conta_auto"]["parcelas"])), ("xml", "criar", 2))
        r = self.lancar(nota)                                     # conta "nenhuma" do cliente é ignorada: a regra decide
        self.assertEqual(len(r["conta_ids"]), 4)                  # 2 parcelas x (parte do estoque + parte fora do estoque)
        rec = [x for x in fiscal.recebidas(self.con) if x["id"] == self.rid][0]
        self.assertEqual((rec["estoque_status"], rec["no_estoque"], bool(rec["custo_ids"])), ("lancada", True, True))
        self.assertEqual(fiscal.fila_estoque(self.con), [])
        with self.assertRaises(ValueError):                       # Notas recebidas não gera a conta de novo
            fiscal.gerar_contas(self.con, self.rid)
        with self.assertRaises(ValueError):                       # e a mesma nota não entra 2 vezes
            self.lancar(nota)

    def test_conta_ja_gerada_em_recebidas_e_ligada(self):
        fiscal.gerar_contas(self.con, self.rid)
        ids = sorted(int(x) for x in self.con.execute("SELECT custo_ids FROM fiscal_recebidas WHERE id=?", (self.rid,)).fetchone()[0].split(","))
        fiscal.enviar_estoque(self.con, self.rid)
        nota = fin.ler_recebida(self.con, self.rid, hoje=HOJE)
        self.assertEqual((nota["conta_auto"]["modo"], sorted(nota["conta_auto"]["custo_ids"])), ("vincular", ids))
        antes = self.con.execute("SELECT COUNT(*) FROM custos").fetchone()[0]
        r = self.lancar(nota)
        self.assertEqual((sorted(r["conta_ids"]), self.con.execute("SELECT COUNT(*) FROM custos").fetchone()[0]), (ids, antes))

    def test_divergencia_exige_motivo_e_aparece_na_nota(self):
        fiscal.enviar_estoque(self.con, self.rid)
        nota = fin.ler_recebida(self.con, self.rid, hoje=HOJE)
        with self.assertRaises(ValueError) as e:
            self.lancar(nota, recebida=80)
        self.assertIn("motivo", str(e.exception))
        self.lancar(nota, recebida=80, motivo_divergencia="20 m chegaram cortados", conferido_por="Almoxarifado")
        rec = [x for x in fiscal.recebidas(self.con) if x["id"] == self.rid][0]
        dv = rec["estoque_divergencia"]
        self.assertEqual((dv["motivo"], dv["linhas"][0]["qtd_nf"], dv["linhas"][0]["qtd_recebida"]), ("20 m chegaram cortados", 100.0, 80.0))
        self.assertEqual(self.con.execute("SELECT SUM(qtd) FROM estoque_entradas").fetchone()[0], 80)

    def test_regras_do_envio(self):
        with self.assertRaises(ValueError):                       # fora da fila: não abre para conferência
            fin.ler_recebida(self.con, self.rid)
        fiscal.enviar_estoque(self.con, self.rid)
        fiscal.enviar_estoque(self.con, self.rid, enviar=False)  # tirar da fila
        self.assertEqual(fiscal.fila_estoque(self.con), [])
        self.con.execute("UPDATE fiscal_recebidas SET xml_path=NULL WHERE id=?", (self.rid,))
        with self.assertRaises(ValueError):                       # só o resumo da SEFAZ: sem XML não vai
            fiscal.enviar_estoque(self.con, self.rid)

    def test_operador_le_a_fila_sem_valores_da_conta(self):
        fiscal.enviar_estoque(self.con, self.rid)
        res = server._filtrar_operador(f"estoque/nf/fila/{self.rid}", fin.ler_recebida(self.con, self.rid, hoje=HOJE))
        self.assertEqual(set(res["conta_auto"]), {"modo", "texto"})
        self.assertEqual(res["contas"], [])

    def test_planilha_das_recebidas(self):
        from openpyxl import load_workbook
        wb = load_workbook(io.BytesIO(fiscal.planilha_recebidas(self.con, "2026-10")))
        self.assertEqual(wb.sheetnames, ["Iluminar", "Lumeris"])
        ws = wb["Iluminar"]
        self.assertEqual([c.value for c in ws[1]][:4], ["Nº NF", "DATA", "FORNECEDOR", "CNPJ"])
        self.assertEqual((ws.cell(2, 1).value, ws.cell(2, 2).value, ws.cell(2, 8).value), (95139, "14/10/2026", 638.0))
        # 25/11/2026: tipo da nota (NF-e = Produto) e link do PDF (para ver a nota) antes do link do XML — 11 colunas
        cab = [c.value for c in ws[1]]
        self.assertEqual(cab, ["Nº NF", "DATA", "FORNECEDOR", "CNPJ", "TIPO NF", "CIDADE", "ESTADO", "VALOR", "STATUS", "PDF", "XML"])
        self.assertEqual((ws.cell(2, 5).value, ws.cell(2, 9).value), ("Produto", "Válida"))
        total = [r for r in ws.iter_rows(values_only=True) if r[6] == "TOTAL"][0]
        self.assertEqual(total[7], 638.0)
        pdf, xml = ws.cell(2, len(cab) - 1), ws.cell(2, len(cab))
        self.assertTrue(pdf.value.endswith(".pdf") and xml.value.endswith(".xml"))
        from pathlib import Path
        from urllib.request import url2pathname
        caminho = Path(url2pathname(pdf.hyperlink.target.replace("file:", "", 1)))
        self.assertTrue(caminho.exists() and caminho.read_bytes()[:4] == b"%PDF")


if __name__ == "__main__":
    unittest.main()
