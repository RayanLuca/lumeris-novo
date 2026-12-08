"""Rescisão (CLT) e acerto de saída (cooperado) – pessoas_rescisao.py, versão 3.62.0.
Valores conferidos à mão: salário 3.000, admissão 10/03/2024, saída 16/11/2026 (2 anos completos → aviso de 36 dias,
projeção até 22/12/2026), sem presença lançada (sem faltas nem extras)."""
import unittest

import test_core  # noqa: F401  (põe o backend no caminho)
import pessoas_casos as bc

BASE = {"data_saida": "2026-11-16"}


class Rescisao(unittest.TestCase):
    def setUp(self):
        from lumeris import db, pessoas, server
        self.antes = bc.ambiente_isolado()
        self.con = db.connect()
        db.init_db(self.con)
        self.p, self.s = pessoas, server
        # estes casos foram montados com o adiantamento no dia 20; desde 4/12/2026 o padrão é 15 (parâmetro)
        db.set_params(self.con, {"folha_dia_adiantamento": "20"})
        self.fid = pessoas.salvar_funcionario(self.con, {"nome": "Ana CLT", "tipo": "CLT", "area": "OBRA", "admissao": "2024-03-10", "salario": 3000})

    def tearDown(self):
        self.con.close()
        bc.restaurar(self.antes)

    def calc(self, **d):
        c = self.p.calcular_rescisao(self.con, {"func_id": self.fid, **BASE, **d})
        return c, {v["chave"]: v["valor"] for v in c["verbas"]}

    def custos(self):
        return {r["folha_ref"]: (r["codigo"], r["valor"], r["vencimento"]) for r in self.con.execute("SELECT * FROM custos")}

    # ---------------------------------------------------------------- cálculo por motivo
    def test_sem_justa_causa_aviso_indenizado(self):
        c, v = self.calc(motivo="SEM_JUSTA_CAUSA")
        self.assertEqual(c["info"]["dias_aviso"], 36)
        self.assertEqual(c["info"]["data_projetada"], "2026-12-22")
        esperado = {"saldo_salario": 1600, "aviso_indenizado": 3600, "ferias_vencidas": 0, "ferias_proporcionais": 2250,
                    "terco_ferias": 750, "decimo_terceiro": 3000, "adiantamento": 0, "fgts_rescisao": 656,
                    "saldo_fgts": 8320, "multa_fgts": 3590.4}
        for k, x in esperado.items():
            self.assertAlmostEqual(v[k], x, places=2, msg=k)
        self.assertEqual((c["proventos"], c["liquido"]), (11200, 11200))

    def test_pedido_de_demissao_sem_cumprir_aviso(self):
        c, v = self.calc(motivo="PEDIDO", aviso="nao_cumprido")
        self.assertEqual((v["aviso_indenizado"], v["aviso_nao_cumprido"], v["multa_fgts"]), (0, 3000, 0))
        self.assertEqual((v["ferias_proporcionais"], v["decimo_terceiro"]), (2000, 2750))   # sem projeção: 8 e 11 avos
        self.assertAlmostEqual(c["liquido"], 1600 + 2000 + 666.67 + 2750 - 3000, places=2)

    def test_justa_causa(self):
        c, v = self.calc(motivo="JUSTA_CAUSA", ferias_vencidas=1)
        self.assertEqual((v["ferias_proporcionais"], v["decimo_terceiro"], v["aviso_indenizado"], v["multa_fgts"]), (0, 0, 0, 0))
        self.assertEqual((v["ferias_vencidas"], v["terco_ferias"]), (3000, 1000))
        self.assertEqual(c["liquido"], 1600 + 3000 + 1000)

    def test_acordo_meio_aviso_e_multa_20(self):
        _, v = self.calc(motivo="ACORDO")
        self.assertEqual(v["aviso_indenizado"], 1800)
        self.assertAlmostEqual(v["multa_fgts"], (8320 + 512) * 0.2, places=2)

    def test_fim_de_experiencia(self):
        _, v = self.calc(motivo="FIM_EXPERIENCIA")
        self.assertEqual((v["aviso_indenizado"], v["multa_fgts"], v["decimo_terceiro"]), (0, 0, 2750))

    def test_ajuste_manual_vale_e_recalcula_o_que_depende(self):
        c, v = self.calc(motivo="SEM_JUSTA_CAUSA", ajustes={"saldo_fgts": 10000, "descontos_funcionario": 500})
        self.assertAlmostEqual(v["multa_fgts"], (10000 + 656) * 0.4, places=2)
        self.assertEqual(c["liquido"], 11200 - 500)
        self.assertTrue(next(x for x in c["verbas"] if x["chave"] == "saldo_fgts")["ajustado"])

    def test_salario_do_mes_na_folha_nao_repete_o_saldo(self):
        _, v = self.calc(motivo="SEM_JUSTA_CAUSA", salario_na_folha=1)
        self.assertEqual((v["saldo_salario"], v["adiantamento"]), (0, 0))

    def test_adiantamento_ja_vencido_e_descontado(self):
        _, v = self.calc(motivo="SEM_JUSTA_CAUSA", data_saida="2026-11-25")    # dia 20 já passou: 40% × 3000 × 25/30
        self.assertEqual(v["adiantamento"], 1000)

    def test_adiantamento_gerado_que_vence_depois_da_saida(self):
        # presença do mês completa (4/12/2026: sem ela o saldo não é gerado e não haveria o que avisar)
        uteis = [3, 4, 5, 6, 9, 10, 11, 12, 13, 16, 17, 18, 19, 23, 24, 25, 26, 27, 30]
        self.p.marcar(self.con, [{"func_id": self.fid, "data": f"2026-11-{d:02d}", "situacao": "P"} for d in uteis])
        self.p.gerar_contas(self.con, 2026, 11)                                 # folha já gerou o adiantamento do dia 20
        ref = f"2026-11:{self.fid}:adiantamento"
        self.assertTrue(self.con.execute("SELECT 1 FROM custos WHERE folha_ref=?", (ref,)).fetchone())
        _, v = self.calc(motivo="SEM_JUSTA_CAUSA")                              # saída dia 16: não pago, não desconta
        self.assertEqual(v["adiantamento"], 0)
        self.con.execute("UPDATE custos SET data_pagamento='2026-11-14' WHERE folha_ref=?", (ref,))
        self.con.commit()
        _, v = self.calc(motivo="SEM_JUSTA_CAUSA")                              # pago antes: desconta o valor pago
        self.assertEqual(v["adiantamento"], 1200)
        # a confirmação avisa que a folha do mês tem contas a gerar de novo
        rid = self.p.salvar_rescisao(self.con, {"func_id": self.fid, **BASE, "motivo": "SEM_JUSTA_CAUSA"})["id"]
        self.assertIn("gere as contas de novo", self.p.confirmar_rescisao(self.con, rid)["aviso_folha"])

    # ---------------------------------------------------------------- validações
    def test_validacoes(self):
        for d, msg in (({"data_saida": "x"}, "data de saída"), ({"motivo": "SAIDA"}, "escolha o motivo"),
                       ({"aviso": "nao_cumprido"}, "Aviso prévio inválido"), ({"ajustes": {"xyz": 1}}, "desconhecido"),
                       ({"data_saida": "2020-01-01"}, "anterior à admissão"), ({"ajustes": {"multa_fgts": -1}}, "negativos")):
            with self.subTest(d=d):
                with self.assertRaisesRegex(ValueError, msg):
                    self.calc(**d)

    # ---------------------------------------------------------------- gravar, confirmar, desfazer
    def test_confirmar_gera_contas_na_linha_65_e_desliga(self):
        rid = self.p.salvar_rescisao(self.con, {"func_id": self.fid, **BASE, "motivo": "SEM_JUSTA_CAUSA"})["id"]
        self.assertEqual(self.custos(), {})                                      # rascunho não gera nada
        self.p.confirmar_rescisao(self.con, rid)
        self.assertEqual(self.custos(), {f"resc:{rid}:liquido": (65, 11200, "2026-11-26"),
                                         f"resc:{rid}:fgts": (65, 4246.4, "2026-11-26")})
        f = self.con.execute("SELECT ativo, desligamento FROM funcionarios WHERE id=?", (self.fid,)).fetchone()
        self.assertEqual(tuple(f), (0, "2026-11-16"))
        with self.assertRaisesRegex(ValueError, "já está confirmada"):
            self.p.confirmar_rescisao(self.con, rid)
        with self.assertRaisesRegex(ValueError, "não pode ser excluída"):
            self.p.excluir_rescisao(self.con, rid)
        # alterar a confirmada recria as contas não pagas
        self.p.salvar_rescisao(self.con, {"ajustes": {"saldo_fgts": 0}}, rid)
        self.assertEqual(self.custos()[f"resc:{rid}:fgts"][1], 656 * 1.4)
        # conta paga não é recriada nem deixa desfazer
        self.con.execute("UPDATE custos SET data_pagamento='2026-11-20' WHERE folha_ref=?", (f"resc:{rid}:liquido",))
        self.con.commit()
        self.p.salvar_rescisao(self.con, {"ajustes": {"saldo_fgts": 0, "descontos_funcionario": 100}}, rid)
        self.assertEqual(self.custos()[f"resc:{rid}:liquido"][1], 11200)
        with self.assertRaisesRegex(ValueError, "já pagas"):
            self.p.desfazer_rescisao(self.con, rid)
        self.con.execute("UPDATE custos SET data_pagamento=NULL")
        self.con.commit()
        self.assertEqual(self.p.desfazer_rescisao(self.con, rid)["apagadas"], 2)
        self.assertEqual(self.custos(), {})
        self.p.excluir_rescisao(self.con, rid)
        self.assertEqual(self.p.rescisoes(self.con), [])

    def test_um_rascunho_por_funcionario(self):
        self.p.salvar_rescisao(self.con, {"func_id": self.fid, **BASE, "motivo": "PEDIDO"})
        with self.assertRaisesRegex(ValueError, "rascunho"):
            self.p.salvar_rescisao(self.con, {"func_id": self.fid, "data_saida": "2026-11-20", "motivo": "PEDIDO"})

    def test_folha_do_mes_nao_paga_de_novo(self):
        self.p.marcar(self.con, [{"func_id": self.fid, "data": f"2026-11-{d:02d}", "situacao": "P"} for d in (3, 4, 5)])
        antes = {c["ref"] for c in self.p._planejar(self.con, 2026, 11)}
        self.assertIn(f"2026-11:{self.fid}:saldo", antes)
        rid = self.p.salvar_rescisao(self.con, {"func_id": self.fid, "data_saida": "2026-11-25", "motivo": "SEM_JUSTA_CAUSA"})["id"]
        self.p.confirmar_rescisao(self.con, rid)
        linha = next(l for l in self.p.folha(self.con, 2026, 11)["linhas"] if l["funcionario"]["id"] == self.fid)
        self.assertEqual(linha["rescisao"]["id"], rid)                         # a linha continua (custo e rateio do mês)
        self.assertEqual(linha["pagar"], linha["verbas"]["adiantamento"])     # a pagar pela folha: só o adiantamento
        self.assertGreater(linha["custo"], 0)
        depois = {c["ref"] for c in self.p._planejar(self.con, 2026, 11)}
        self.assertEqual({r for r in depois if f":{self.fid}:" in r}, {f"2026-11:{self.fid}:adiantamento"})
        # com o salário na folha normal, a folha volta a gerar tudo
        self.p.salvar_rescisao(self.con, {"salario_na_folha": 1}, rid)
        self.assertIn(f"2026-11:{self.fid}:saldo", {c["ref"] for c in self.p._planejar(self.con, 2026, 11)})

    def test_acerto_do_cooperado(self):
        cid = self.p.salvar_funcionario(self.con, {"nome": "Bia Coop", "tipo": "COOPERADO", "area": "ADM", "salario": 200,
                                                   "remuneracao_base": "dia", "taxa_coop_pct": 10})
        self.p.marcar(self.con, [{"func_id": cid, "data": f"2026-11-{d:02d}", "situacao": "P"} for d in (3, 4, 5, 6)])
        c = self.p.calcular_rescisao(self.con, {"func_id": cid, "data_saida": "2026-11-06", "motivo": "PEDIDO",
                                                "ajustes": {"valor_adicional": 100, "deducao": 50}})
        self.assertEqual(c["motivo"], "SAIDA")                                  # cooperado: sempre acerto
        v = {x["chave"]: x["valor"] for x in c["verbas"]}
        self.assertEqual(v, {"remuneracao_mes": 800, "valor_adicional": 100, "deducao": 50, "taxa_cooperativa": 85})
        self.assertEqual((c["liquido"], c["custo_total"]), (850, 935))
        self.assertEqual([(x["conta"], x["codigo"], x["vencimento"]) for x in c["contas"]],
                         [("acerto", 42, "2026-12-05"), ("taxa", 42, "2026-12-05")])

    # ---------------------------------------------------------------- rotas
    def test_rotas(self):
        r = self.s.route
        prev = r("POST", "pessoas/rescisoes/calcular", {}, {"func_id": self.fid, **BASE, "motivo": "SEM_JUSTA_CAUSA"}, self.con)
        self.assertEqual(prev["liquido"], 11200)
        rid = r("POST", "pessoas/rescisoes", {}, {"func_id": self.fid, **BASE, "motivo": "SEM_JUSTA_CAUSA"}, self.con)["id"]
        self.assertEqual(r("GET", f"pessoas/rescisoes/{rid}", {}, {}, self.con)["status"], "rascunho")
        self.assertEqual(r("POST", f"pessoas/rescisoes/{rid}/confirmar", {}, {}, self.con)["criadas"], 2)
        self.assertEqual(r("GET", "pessoas/rescisoes", {}, {}, self.con)[0]["status"], "confirmada")
        self.assertEqual(r("POST", f"pessoas/rescisoes/{rid}/desfazer", {}, {}, self.con)["apagadas"], 2)
        self.assertEqual(r("DELETE", f"pessoas/rescisoes/{rid}", {}, {}, self.con), {"ok": True})
        for metodo, rota in (("GET", "pessoas/rescisoes/999"), ("GET", "pessoas/rescisoes/abc"), ("POST", "pessoas/rescisoes/1/xyz"),
                             ("POST", "pessoas/rescisoes/calcular/1")):
            with self.subTest(rota=rota):
                with self.assertRaises(self.s.ApiError) as e:
                    r(metodo, rota, {}, {}, self.con)
                self.assertEqual(e.exception.status, 404)
        with self.assertRaises(self.s.ApiError) as e:
            r("POST", "pessoas/rescisoes/calcular", {}, {"func_id": 999, **BASE}, self.con)
        self.assertEqual(e.exception.status, 404)

    def test_linha_65_na_dre_administrativa(self):
        from lumeris import dre
        self.assertIn(65, dre.ADM_COD)
        self.assertEqual(self.con.execute("SELECT nome FROM plano_contas WHERE codigo=65").fetchone()[0], "Rescisões trabalhistas")


if __name__ == "__main__":
    unittest.main()
