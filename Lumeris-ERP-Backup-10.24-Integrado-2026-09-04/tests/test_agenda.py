"""Testes da rotina do financeiro: agenda (calendário) e cronograma semanal."""
import datetime as dt
import unittest

from test_core import novo_banco  # noqa: E402
from lumeris import agenda  # noqa: E402

D = dt.date


class Base(unittest.TestCase):
    def setUp(self):
        self.con = novo_banco()
        self.feriados = [tuple(r) for r in self.con.execute("SELECT data, nome FROM feriados")]      # devolvidos no fim (outros testes usam)
        for t in ("agenda_itens", "agenda_rotinas", "agenda_feitos", "feriados"):
            self.con.execute(f"DELETE FROM {t}")
        self.con.execute("INSERT INTO feriados (data, nome) VALUES ('2026-11-02', 'Finados'), ('2026-11-20', 'Consciência Negra')")
        self.con.commit()

    def tearDown(self):
        self.con.execute("DELETE FROM feriados")
        self.con.executemany("INSERT INTO feriados (data, nome) VALUES (?,?)", self.feriados)
        self.con.commit()

    def datas(self, d, de, ate):
        iid = agenda.salvar_item(self.con, {"titulo": "x", "inicio": "2026-01-01", **d})
        p = agenda.periodo(self.con, de, ate, hoje=D(2026, 1, 1))
        return [o["data"] for o in p["ocorrencias"] if o["tipo"] == "cal" and o["ref"] == iid]


class Calendario(Base):
    def test_dia_fixo_antecipa_adia_ou_mantem(self):
        # 01/11/2026 é domingo e 02/11 é feriado
        self.assertEqual(self.datas({"rec": "mensal", "modo": "dia", "dia": 1, "ajuste": "adiar"}, "2026-11-01", "2026-11-30"), ["2026-11-03"])
        self.assertEqual(self.datas({"rec": "mensal", "modo": "dia", "dia": 1, "ajuste": "manter"}, "2026-11-01", "2026-11-30"), ["2026-11-01"])
        # antecipar joga o dia 1 de novembro para 30/10 (sexta) e o de dezembro fica em 01/12
        self.assertEqual(self.datas({"rec": "mensal", "modo": "dia", "dia": 1, "ajuste": "antecipar"}, "2026-10-26", "2026-12-05"), ["2026-10-30", "2026-12-01"])

    def test_dia_util_e_ultimo_util(self):
        self.assertEqual(self.datas({"rec": "mensal", "modo": "dia_util", "dia": 1}, "2026-11-01", "2026-11-30"), ["2026-11-03"])
        self.assertEqual(self.datas({"rec": "mensal", "modo": "dia_util", "dia": 5}, "2026-11-01", "2026-11-30"), ["2026-11-09"])
        self.assertEqual(self.datas({"rec": "mensal", "modo": "ultimo_util"}, "2026-10-01", "2026-12-31"), ["2026-10-30", "2026-11-30", "2026-12-31"])
        # dia 31 em mês de 30 dias cai no último dia do mês
        self.assertEqual(self.datas({"rec": "mensal", "modo": "dia", "dia": 31, "ajuste": "manter"}, "2026-11-01", "2026-11-30"), ["2026-11-30"])

    def test_unica_anual_e_vigencia(self):
        self.assertEqual(self.datas({"rec": "unica", "data": "2026-11-18"}, "2026-11-01", "2026-11-30"), ["2026-11-18"])
        self.assertEqual(self.datas({"rec": "anual", "data": "2025-03-10"}, "2026-01-01", "2027-12-31"), ["2026-03-10", "2027-03-10"])
        self.assertEqual(self.datas({"rec": "mensal", "modo": "dia", "dia": 10, "ajuste": "manter", "inicio": "2026-10-15", "fim": "2026-12-05"},
                                    "2026-09-01", "2027-01-31"), ["2026-11-10"])

    def test_feito_atrasada_e_validacoes(self):
        iid = agenda.salvar_item(self.con, {"titulo": "Pedir documentos", "rec": "mensal", "modo": "dia", "dia": 10, "ajuste": "manter", "inicio": "2026-09-01"})
        p = agenda.periodo(self.con, "2026-11-01", "2026-11-30", hoje=D(2026, 11, 15))
        self.assertEqual([o["data"] for o in p["atrasadas"]], ["2026-10-10", "2026-11-10"])       # set/10 já passou dos 45 dias
        agenda.marcar(self.con, {"tipo": "cal", "ref": iid, "data": "2026-11-10", "por": "Ana"})
        p = agenda.periodo(self.con, "2026-11-01", "2026-11-30", hoje=D(2026, 11, 15))
        o = next(x for x in p["ocorrencias"] if x["tipo"] == "cal")
        self.assertEqual((o["feito"], o["por"], o["atrasada"], [x["data"] for x in p["atrasadas"]]), (True, "Ana", False, ["2026-10-10"]))
        agenda.marcar(self.con, {"tipo": "cal", "ref": iid, "data": "2026-11-10", "feito": False})
        self.assertFalse(next(x for x in agenda.periodo(self.con, "2026-11-01", "2026-11-30", hoje=D(2026, 11, 15))["ocorrencias"] if x["tipo"] == "cal")["feito"])
        for ruim in ({"titulo": ""}, {"titulo": "a", "rec": "unica"}, {"titulo": "a", "rec": "mensal", "modo": "dia", "dia": 40}, {"titulo": "a", "rec": "mensal", "modo": "dia"},
                     {"titulo": "a", "rec": "unica", "data": "2026-01-01", "inicio": "2026-02-01", "fim": "2026-01-01"}):
            with self.assertRaises(ValueError):
                agenda.salvar_item(self.con, ruim)
        agenda.excluir_item(self.con, iid)
        self.assertEqual(agenda.itens(self.con), [])


class Cronograma(Base):
    def test_rotinas_por_dia_feriado_e_feito(self):
        ids = agenda.criar_rotinas(self.con, {"titulo": "Conciliação bancária", "dias": [0, 1, 2, 3, 4], "hora_ini": "8:00", "hora_fim": "09:00", "tela": "conciliacao"})
        self.assertEqual(len(ids), 5)
        p = agenda.periodo(self.con, "2026-11-16", "2026-11-22", hoje=D(2026, 11, 16))               # semana com feriado na sexta (20/11)
        rot = [o for o in p["ocorrencias"] if o["tipo"] == "rot"]
        self.assertEqual([o["data"] for o in rot], ["2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19"])
        self.assertEqual((rot[0]["hora_ini"], rot[0]["hora_fim"], rot[0]["tela"]), ("08:00", "09:00", "conciliacao"))
        agenda.marcar(self.con, {"tipo": "rot", "ref": rot[0]["ref"], "data": "2026-11-16", "por": "Ana", "obs": "ok"})
        o = agenda.periodo(self.con, "2026-11-16", "2026-11-16", hoje=D(2026, 11, 16))["ocorrencias"][0]
        self.assertEqual((o["feito"], o["por"], o["obs"]), (True, "Ana", "ok"))
        for ruim in ({"titulo": "a", "dias": [], "hora_ini": "08:00", "hora_fim": "09:00"}, {"titulo": "a", "dias": [0], "hora_ini": "09:00", "hora_fim": "08:00"},
                     {"titulo": "a", "dias": [7], "hora_ini": "08:00", "hora_fim": "09:00"}, {"titulo": "a", "dias": [0], "hora_ini": "25:00", "hora_fim": "26:00"}):
            with self.assertRaises(ValueError):
                agenda.criar_rotinas(self.con, ruim)

    def test_mover_a_partir_de_uma_data_preserva_o_passado(self):
        rid = agenda.criar_rotinas(self.con, {"titulo": "Estoque", "dias": [0], "hora_ini": "14:00", "hora_fim": "15:00"})[0]
        agenda.marcar(self.con, {"tipo": "rot", "ref": rid, "data": "2026-11-09", "por": "Ana"})
        novo = agenda.salvar_rotina(self.con, rid, {"dia_semana": 2, "hora_ini": "10:00", "hora_fim": "11:30", "a_partir": "2026-11-16"})
        self.assertNotEqual(novo, rid)
        p = agenda.periodo(self.con, "2026-11-09", "2026-11-22", hoje=D(2026, 11, 9))
        rot = [(o["data"], o["hora_ini"], o["feito"]) for o in p["ocorrencias"] if o["tipo"] == "rot"]
        self.assertEqual(rot, [("2026-11-09", "14:00", True), ("2026-11-18", "10:00", False)])
        # sem data: muda em tudo (inclusive nas semanas passadas)
        agenda.salvar_rotina(self.con, novo, {"hora_ini": "09:00", "hora_fim": "10:00"})
        self.assertEqual(next(r for r in agenda.rotinas(self.con) if r["id"] == novo)["hora_ini"], "09:00")
        # encerrar a partir de uma data mantém o histórico; excluir sem data apaga
        agenda.excluir_rotina(self.con, novo, "2026-11-23")
        self.assertEqual(next(r for r in agenda.rotinas(self.con) if r["id"] == novo)["ate"], "2026-11-22")
        agenda.excluir_rotina(self.con, rid)
        self.assertEqual([r["id"] for r in agenda.rotinas(self.con)], [novo])
        self.assertEqual(self.con.execute("SELECT COUNT(*) FROM agenda_feitos").fetchone()[0], 0)

    def test_modelo_so_preenche_o_que_esta_vazio(self):
        r = agenda.carregar_modelo(self.con)
        self.assertEqual((r["agenda"], r["rotinas"]), (len(agenda.MODELO_AGENDA), sum(len(x[2]) for x in agenda.MODELO_ROTINAS)))
        self.assertEqual(agenda.carregar_modelo(self.con), {"agenda": 0, "rotinas": 0})
        # a rotina do modelo começa no dia em que foi criada: o período olha os próximos dois meses a partir de hoje
        # (1º/12/2026: com datas fixas de novembro, o teste quebrou na virada do mês)
        hoje = D.today()
        p = agenda.periodo(self.con, hoje.isoformat(), (hoje + dt.timedelta(days=62)).isoformat(), hoje=hoje)
        flash = [o["data"] for o in p["ocorrencias"] if o["titulo"].startswith("Enviar o pagamento do cartão Flash")]
        self.assertTrue(flash)
        self.assertTrue(all(D.fromisoformat(x).weekday() < 5 for x in flash))      # último dia útil do mês


if __name__ == "__main__":
    unittest.main()
