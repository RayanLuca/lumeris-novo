"""Contratos com vigência (23/11/2026): colunas do Seguro/Monitoramento/Preventiva, contrato da Preventiva com parcelas
(boletos com nº da NF) e renovação."""
import datetime as dt
import unittest

from test_core import novo_banco  # noqa: E402  (prepara o banco temporário)
from lumeris import dre, tables, vigencia  # noqa: E402

HOJE = dt.date.today()
D = lambda k: (HOJE + dt.timedelta(days=k)).isoformat()  # noqa: E731


class Etapas(unittest.TestCase):
    def e(self, **r):
        return vigencia.etapa(r, HOJE)

    def test_colunas_pelas_datas(self):
        self.assertEqual(self.e(), "PROPOSTA")
        self.assertEqual(self.e(status_fin="PROPOSTA", vig_inicio=D(-5), vig_fim=D(100)), "PROPOSTA")
        self.assertEqual(self.e(status_fin="VIGENTE", vig_inicio=D(-5), vig_fim=D(31)), "VIGENTE")
        self.assertEqual(self.e(status_fin="VIGENTE", vig_inicio=D(-5), vig_fim=D(30)), "RENOVACAO")
        self.assertEqual(self.e(status_fin="VIGENTE", vig_inicio=D(-400), vig_fim=D(-1)), "FINALIZADO")
        self.assertEqual(self.e(status_fin="FINALIZADO", vig_fim=D(200)), "FINALIZADO")

    def test_renovado_volta_para_vigente_e_depois_sai_do_quadro(self):
        self.assertEqual(self.e(status_fin="VIGENTE", vig_fim=D(10), renovado_para=9), "VIGENTE")
        self.assertEqual(self.e(status_fin="VIGENTE", vig_fim=D(-1), renovado_para=9), "RENOVADO")
        self.assertEqual(self.e(status_fin="VIGENTE", vig_inicio=D(11), vig_fim=D(375), renovado_de=1), "PROXIMO")

    def test_fim_padrao_doze_meses(self):
        self.assertEqual(vigencia.fim_padrao("2026-06-18"), "2027-06-17")
        self.assertEqual(vigencia.fim_padrao("2028-02-29"), "2029-02-27")


class Contratos(unittest.TestCase):
    def setUp(self):
        self.con = novo_banco()

    def boletos(self, cid):
        return [dict(r) for r in self.con.execute("SELECT * FROM continua WHERE contrato_id=? ORDER BY vencimento", (cid,))]

    def test_contrato_gera_parcelas_e_divide_custos(self):
        cid = tables.insert(self.con, "preventiva", {"id_contrato": "MN 1", "cliente": "Hospital", "venda_valor": 1000, "parcelas": 3,
                                                     "primeiro_vencimento": "2026-01-31", "empresa": "ILUMINAR", "art": 90, "status_fin": "VIGENTE"})
        bs = self.boletos(cid)
        self.assertEqual([b["venda_valor"] for b in bs], [333.33, 333.33, 333.34])
        self.assertEqual([b["vencimento"] for b in bs], ["2026-01-31", "2026-02-28", "2026-03-31"])
        self.assertEqual([b["art"] for b in bs], [30, 30, 30])
        tables.update(self.con, "preventiva", cid, {"art": 120, "cliente": "Hospital X"})
        bs = self.boletos(cid)
        self.assertEqual([b["art"] for b in bs], [40, 40, 40])
        self.assertEqual({b["cliente"] for b in bs}, {"Hospital X"})
        tables.delete(self.con, "continua", bs[2]["id"])          # tirou uma parcela: custos de novo em partes iguais
        self.assertEqual([b["art"] for b in self.boletos(cid)], [60, 60])

    def test_nf_na_parcela_vale_emitida_e_dre_por_boleto_pago(self):
        cid = tables.insert(self.con, "preventiva", {"id_contrato": "MN 2", "cliente": "Escola", "venda_valor": 600, "parcelas": 2,
                                                     "primeiro_vencimento": "2026-05-10", "empresa": "ILUMINAR", "status_fin": "VIGENTE"})
        b = self.boletos(cid)[0]
        tables.update(self.con, "continua", b["id"], {"nf": "123", "status": "PAGO", "data_recebimento": "2026-05-10"})
        self.assertEqual(self.con.execute("SELECT status_nf FROM continua WHERE id=?", (b["id"],)).fetchone()[0], "EMITIDA")
        r = dre.compute(self.con, visao="TOTAL", ano=2026)
        linha = next(x for x in r["linhas"] if x.get("codigo") == 3)
        self.assertEqual(linha["valores"][4], 300)                # maio: só a parcela recebida
        self.assertEqual(sum(linha["valores"]), 300)
        c = next(x for x in tables.list_rows(self.con, "preventiva") if x["id"] == cid)
        self.assertEqual((c["parcelas_txt"], c["total_recebido"], c["a_receber"]), ("1/2 pagas", 300, 300))

    def test_nao_exclui_contrato_com_boleto_recebido(self):
        cid = tables.insert(self.con, "preventiva", {"cliente": "Loja", "venda_valor": 100, "parcelas": 1, "primeiro_vencimento": "2026-03-01"})
        tables.update(self.con, "continua", self.boletos(cid)[0]["id"], {"status": "PAGO"})
        with self.assertRaises(ValueError):
            tables.delete(self.con, "preventiva", cid)

    def test_renovar_seguro_cria_novo_periodo(self):
        sid = tables.insert(self.con, "seguros", {"numero": "ISS-001", "cliente": "Ana", "valor": 500, "data": D(-340),
                                                  "vig_inicio": D(-340), "vig_fim": "", "status_fin": "VIGENTE"})
        s = next(x for x in tables.list_rows(self.con, "seguros") if x["id"] == sid)
        self.assertEqual(s["etapa"], "RENOVACAO")                 # fim automático: início + 12 meses − 1 dia
        nid = vigencia.renovar(self.con, "seguros", sid, {"numero": "070-2027", "valor": 550})["id"]
        rows = {x["id"]: x for x in tables.list_rows(self.con, "seguros")}
        self.assertEqual(rows[sid]["etapa"], "VIGENTE")
        self.assertEqual(rows[nid]["etapa"], "PROXIMO")
        self.assertEqual(rows[nid]["numero"], "ISS 070-2027")
        self.assertEqual(rows[nid]["vig_inicio"], (dt.date.fromisoformat(rows[sid]["vig_fim"]) + dt.timedelta(days=1)).isoformat())
        with self.assertRaises(ValueError):
            vigencia.renovar(self.con, "seguros", sid, {"numero": "x", "valor": 1})

    def test_renovar_preventiva_gera_parcelas(self):
        cid = tables.insert(self.con, "preventiva", {"id_contrato": "MN 3", "cliente": "Clube", "venda_valor": 1200, "parcelas": 12,
                                                     "primeiro_vencimento": D(-330), "vig_inicio": D(-330), "vig_fim": D(20), "status_fin": "VIGENTE"})
        nid = vigencia.renovar(self.con, "preventiva", cid, {"valor": 2400, "parcelas": 12, "primeiro_vencimento": D(21)})["id"]
        self.assertEqual(len(self.boletos(nid)), 12)
        self.assertEqual(round(sum(b["venda_valor"] for b in self.boletos(nid)), 2), 2400)


if __name__ == "__main__":
    unittest.main()
