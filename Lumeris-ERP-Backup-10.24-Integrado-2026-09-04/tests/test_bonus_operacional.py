"""Bonificação operacional (4/12/2026): obras com entrega técnica no mês, por módulo; coordenador em todas + homologação;
ajudante só onde está na presença; terceiro = campo Instalação; descontos e saldo negativo; DRE linha 73 e custo da obra."""
import unittest

from test_core import novo_banco  # noqa: E402
from lumeris import bonus_operacional as bo, dre, tables  # noqa: E402


class Bonus(unittest.TestCase):
    def setUp(self):
        self.con = c = novo_banco()
        c.execute("INSERT INTO funcionarios (id, nome, tipo, salario, ativo, admissao) VALUES (1,'Clayton','CLT',3000,1,'2025-01-01')")
        c.execute("INSERT INTO funcionarios (id, nome, tipo, salario, ativo, admissao) VALUES (7,'Renan','COOPERADO',2500,1,'2025-01-01')")
        c.execute("INSERT INTO instalacao (id, id_projeto, cliente, data_conclusao, modulos, equipe, empresa, venda_valor) "
                  "VALUES (1,'IE 1','Ana','2026-11-10',10,'Própria','ILUMINAR',20000)")
        c.execute("INSERT INTO instalacao (id, id_projeto, cliente, data_conclusao, modulos, equipe, empresa, venda_valor) "
                  "VALUES (2,'LE 2','Bia','2026-11-20',8,'Terceirizada','LUMERIS',15000)")
        c.execute("INSERT INTO instalacao (id, id_projeto, cliente, data_conclusao, modulos, equipe, empresa) "
                  "VALUES (3,'IE 0','Antiga','2026-10-10',50,'Própria','ILUMINAR')")
        c.execute("INSERT INTO presenca_locais (func_id, data, destino) VALUES (7,'2026-11-05','instalacao:1')")
        c.commit()
        self.clay = bo.salvar_participante(c, {"nome": "Clayton", "papel": "coordenador", "func_id": 1, "inicio": "2026-11-01",
                                               "valor_modulo": 2, "valor_homologacao": 35})
        self.renan = bo.salvar_participante(c, {"nome": "Renan", "papel": "ajudante", "func_id": 7, "inicio": "2026-11-01", "valor_modulo": 2})
        self.gus = bo.salvar_participante(c, {"nome": "Gustavo", "papel": "terceiro", "inicio": "2026-11-01", "valor_modulo": 110})

    def tearDown(self):
        self.con.close()

    def pessoa(self, r, pid):
        return next(x for x in r["pessoas"] if x["id"] == pid)

    def test_regras_do_mes(self):
        r = bo.calcular(self.con, 2026, 11)
        self.assertEqual([o["id"] for o in r["obras"]], [1, 2])          # outubro é antes do início (novembro)
        self.assertEqual(self.pessoa(r, self.clay)["valor_obras"], 36.0)  # 18 módulos × 2
        self.assertEqual(self.pessoa(r, self.renan)["valor_obras"], 20.0)  # só a obra da presença
        self.assertEqual(self.pessoa(r, self.gus)["total"], 0.0)          # terceiro só quando marcado

    def test_terceiro_grava_instalacao_e_homologacao(self):
        bo.marcar_obra(self.con, {"ref": 2, "part_id": self.gus, "incluido": 1})
        self.assertEqual(self.con.execute("SELECT instalacao FROM instalacao WHERE id=2").fetchone()[0], 880.0)
        bo.salvar_projeto(self.con, {"ref": 1, "homologado": "Sim", "data_homologacao": "2026-11-25"})
        r = bo.calcular(self.con, 2026, 11)
        self.assertEqual(self.pessoa(r, self.gus)["total"], 880.0)
        c = self.pessoa(r, self.clay)
        self.assertEqual((c["homologacoes"], c["total"]), (1, 71.0))
        self.assertEqual(r["totais"], {"geral": 971.0, "equipe": 91.0, "terceiros": 880.0})

    def test_desconto_negativo_passa_para_o_mes_seguinte(self):
        bo.salvar_desconto(self.con, {"ano": 2026, "mes": 11, "part_id": self.renan, "valor": 50, "obs": "KM"})
        self.assertEqual(self.pessoa(bo.calcular(self.con, 2026, 11), self.renan)["total"], -30.0)
        self.assertEqual(self.pessoa(bo.calcular(self.con, 2026, 12), self.renan)["saldo_anterior"], -30.0)

    def test_tirar_da_obra_e_vigencia(self):
        bo.marcar_obra(self.con, {"ref": 1, "part_id": self.renan, "incluido": 0})
        bo.salvar_valor(self.con, {"part_id": self.clay, "inicio": "2026-11-15", "valor_modulo": 3, "valor_homologacao": 35})
        r = bo.calcular(self.con, 2026, 11)
        self.assertEqual(self.pessoa(r, self.renan)["valor_obras"], 0.0)
        self.assertEqual(self.pessoa(r, self.clay)["valor_obras"], 10 * 2 + 8 * 3)

    def test_desligado_sai_do_bonus(self):
        self.con.execute("UPDATE funcionarios SET desligamento='2026-11-13' WHERE id=7")
        self.con.commit()
        r = bo.calcular(self.con, 2026, 11)
        self.assertNotIn(self.renan, [x["id"] for x in r["pessoas"]])
        self.assertNotIn(self.renan, r["obras"][0]["celulas"])
        self.assertEqual(bo.por_obra(self.con).get(1), 20.0)           # só o Clayton na obra 1
        self.assertIn(self.renan, [x["id"] for x in bo.calcular(self.con, 2026, 10)["pessoas"]])   # antes da saída, sim

    def test_dre_linha_73_e_custo_da_obra(self):
        bo.salvar_projeto(self.con, {"ref": 1, "homologado": "Sim", "data_homologacao": "2026-11-25"})
        bo.marcar_obra(self.con, {"ref": 2, "part_id": self.gus, "incluido": 1})
        p, data = dre.load_all(self.con)
        L, _ = dre.collect(p, data, 2026)
        self.assertAlmostEqual(L["ILUMINAR"][73][10], 20 + 20 + 35)       # obra 1: Clayton + Renan + homologação
        self.assertAlmostEqual(L["LUMERIS"][73][10], 16)                   # obra 2: só Clayton (terceiro já está na 20)
        self.assertAlmostEqual(L["LUMERIS"][20][10], 880)
        obra = next(r for r in tables.list_rows(self.con, "instalacao") if r["id"] == 1)
        self.assertEqual(obra["bonificacao"], 75.0)
        nomes = [l.get("nome") for l in dre.compute(self.con, "TOTAL", 2026).get("linhas", []) if isinstance(l, dict)]
        if nomes:
            self.assertIn("Bonificação da equipe de instalação", nomes)
        from lumeris import dre_projeto
        dp = dre_projeto.dre_projeto(self.con, "instalacao", 1)
        self.assertIn(73, [l.get("codigo") for l in dp["linhas"]])


if __name__ == "__main__":
    unittest.main()
