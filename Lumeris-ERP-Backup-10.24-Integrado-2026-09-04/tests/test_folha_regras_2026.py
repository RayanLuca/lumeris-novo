"""Folha de pagamento (4/12/2026): regras combinadas com o usuário — hora = salário ÷ 220 para todos; extra +50% em dia
útil e sábado, +100% em domingo e feriado; falta = salário ÷ 30 e, no CLT, também o DSR da semana; IRRF 2026 com a
redução da Lei 15.270/2025; adiantamento dia 15, saldo e estágio dia 5 fixo; exceções digitadas; pagamento que depende
da presença só é gerado com o mês todo marcado."""
import unittest

from test_core import novo_banco  # noqa: E402
from lumeris import pessoas  # noqa: E402
from lumeris.pessoas_base import inss_empregado, irrf_mensal  # noqa: E402

UTEIS_NOV = [3, 4, 5, 6, 9, 10, 11, 12, 13, 16, 17, 18, 19, 23, 24, 25, 26, 27, 30]     # 2/11 Finados, 20/11 Consciência Negra


class Irrf2026(unittest.TestCase):
    def test_isento_ate_5000(self):
        for b in (1621.0, 3194.43, 4999.99, 5000.0):
            self.assertEqual(irrf_mensal(b, inss_empregado(b)), 0.0, b)

    def test_reducao_entre_5000_e_7350(self):
        b = 6130.25
        inss = inss_empregado(b)
        base = b - inss
        cheio = base * 0.275 - 908.73
        self.assertAlmostEqual(irrf_mensal(b, inss), round(cheio - (978.62 - 0.133145 * b), 2), 2)

    def test_sem_reducao_acima_de_7350(self):
        b = 9000.0
        inss = inss_empregado(b)
        self.assertAlmostEqual(irrf_mensal(b, inss), round((b - inss) * 0.275 - 908.73, 2), 2)

    def test_simplificado_quando_maior_que_o_inss(self):
        # INSS de 1.621 = 121,57 < 607,20: usa o desconto simplificado (e de todo jeito fica isento até 5.000)
        self.assertEqual(irrf_mensal(1621.0, 121.57), 0.0)


class Desligados(unittest.TestCase):
    """4/12/2026: desligado não aparece na folha nem nas contas (só em Desligados); o custo da obra continua."""
    def setUp(self):
        self.con = novo_banco()
        self.con.execute("INSERT INTO funcionarios (id, nome, tipo, salario, ativo, admissao, desligamento) "
                         "VALUES (8,'Felipe','COOPERADO',3000,1,'2026-10-05','2026-11-13')")
        self.con.execute("INSERT INTO presenca (func_id, data, situacao) VALUES (8,'2026-11-03','P')")
        self.con.execute("INSERT INTO presenca_locais (func_id, data, destino) VALUES (8,'2026-11-03','instalacao:1')")
        self.con.commit()

    def tearDown(self):
        self.con.close()

    def test_fora_da_folha_e_das_contas_mas_no_custo(self):
        ids = lambda r: [l["funcionario"]["id"] for l in r["linhas"]]
        self.assertNotIn(8, ids(pessoas.folha_publica(self.con, 2026, 11)))
        self.assertIn(8, ids(pessoas.folha_publica(self.con, 2026, 10)))         # antes do mês da saída, sim
        contas = pessoas.gerar_contas(self.con, 2026, 11, None, True)
        self.assertFalse([c for c in contas.get("contas", []) if str(c.get("ref", "")).endswith(":8")])
        self.assertTrue([x for x in pessoas.rateio(self.con, 2026, 11) if x["func_id"] == 8])


class Ferias(unittest.TestCase):
    """4/12/2026: recibo de férias (salário ÷ 30 × dias + 1/3, INSS, IRRF à parte), pago 2 dias antes (dia útil);
    no mês, o saldo paga só os dias fora das férias; vale proporcional se estiver de férias no dia 15."""
    def setUp(self):
        self.con = novo_banco()
        self.con.execute("INSERT INTO funcionarios (id, nome, tipo, empresa, area, salario, ativo, admissao) "
                         "VALUES (2,'Victor','CLT','LUMERIS','COMERCIAL',2302.75,1,'2025-11-17'), (3,'Marcos','CLT','LUMERIS','OBRA',6130.25,1,'2025-03-05')")
        self.con.execute("INSERT INTO rh_ferias (func_id, periodo_inicio, inicio, dias, abono_dias) VALUES "
                         "(2,'2025-11-17','2026-12-21',15,0), (3,'2025-03-05','2026-12-21',30,0)")
        self.con.commit()

    def tearDown(self):
        self.con.close()

    def test_recibo_e_pagamento(self):
        r = {x["func_id"]: x for x in pessoas.folha_publica(self.con, 2026, 12)["ferias"]["pagar"]}
        v = r[2]["valores"]
        self.assertEqual(r[2]["pagamento"], "2026-12-18")          # 19/12 é sábado: paga na sexta
        self.assertAlmostEqual(v["bruto"], 1535.17, 2)
        self.assertAlmostEqual(v["liquido"], 1535.17 - v["inss"], 2)
        self.assertAlmostEqual(v["inss"], inss_empregado(1535.17), 2)
        self.assertGreater(r[3]["valores"]["irrf"], 0)

    def test_saldo_e_adiantamento(self):
        L = {l["funcionario"]["id"]: l["verbas"] for l in pessoas.folha_publica(self.con, 2026, 12)["linhas"]}
        self.assertEqual(L[3]["dias_salario"], 19)                    # 30 − 11 dias de férias em dezembro
        self.assertAlmostEqual(L[3]["salario_base"], 6130.25 * 19 / 30, 2)
        self.assertAlmostEqual(L[3]["adiantamento"], 6130.25 * 0.4, 2)  # férias começam depois do vale: vale cheio
        J = {l["funcionario"]["id"]: l["verbas"] for l in pessoas.folha_publica(self.con, 2027, 1)["linhas"]}
        self.assertEqual(J[3]["dias_salario"], 11)
        self.assertAlmostEqual(J[3]["adiantamento"], 6130.25 * 0.4 * 11 / 30, 2)   # de férias no dia 15
        self.assertAlmostEqual(J[2]["adiantamento"], 2302.75 * 0.4, 2)

    def test_conta_e_ajuste(self):
        from lumeris.pessoas_ferias import salvar_ajuste
        gid = self.con.execute("SELECT id FROM rh_ferias WHERE func_id=3").fetchone()[0]
        salvar_ajuste(self.con, gid, "irrf", 1035.97)
        contas = pessoas.gerar_contas(self.con, 2026, 12, None, True)["contas"]
        c = [x for x in contas if ":ferias:" in x["ref"] and x["fornecedor"] == "Marcos"][0]
        self.assertEqual((c["vencimento"], c["codigo"]), ("2026-12-18", 26))
        self.assertAlmostEqual(c["valor"], 8173.67 - 945.81 - 1035.97, 2)
        self.assertTrue([x for x in contas if "IRRF" in x["descricao"] and abs(x["valor"] - 1035.97) < 0.01])


class Regras(unittest.TestCase):
    def setUp(self):
        self.con = novo_banco()

    def tearDown(self):
        self.con.close()

    def linha(self, fid, mes=11):
        return {l["funcionario"]["id"]: l for l in pessoas.folha(self.con, 2026, mes)["linhas"]}[fid]

    def marcar(self, fid, dias, sit="P", **kw):
        pessoas.marcar(self.con, [{"func_id": fid, "data": f"2026-11-{d:02d}", "situacao": sit, "locais": ["escritorio"], **kw} for d in dias])

    def test_cooperado_sabado_domingo_falta_e_taxa(self):
        fid = pessoas.salvar_funcionario(self.con, {"nome": "Coop", "tipo": "COOPERADO", "area": "OBRA", "empresa": "LUMERIS",
                                                    "salario": 2440, "taxa_coop_pct": 7, "admissao": "2025-01-01"})
        self.marcar(fid, [d for d in UTEIS_NOV if d != 24])
        self.marcar(fid, [24], "F")
        self.marcar(fid, [7])                                  # sábado: 8 h a 50%
        self.marcar(fid, [22])                                 # domingo: 8 h a 100%
        self.marcar(fid, [10], horas_extra=2)                  # dia útil: 2 h a 50%
        l = self.linha(fid)
        vh = 2440 / 220
        self.assertEqual((l["contagem"]["horas_extras_50"], l["contagem"]["horas_extras_100"]), (10, 8))
        self.assertEqual((l["contagem"]["sabados"], l["contagem"]["domingos"], l["contagem"]["nao_marcados"]), (1, 1, 0))
        rem = 2440 - 2440 / 30 + 10 * vh * 1.5 + 8 * vh * 2       # cooperado não perde DSR
        self.assertAlmostEqual(l["verbas"]["remuneracao"], rem, 2)
        self.assertAlmostEqual(l["verbas"]["taxa_cooperativa"], rem * 0.07, 2)

    def test_clt_perde_dsr_da_semana_e_datas(self):
        fid = pessoas.salvar_funcionario(self.con, {"nome": "Clt", "tipo": "CLT", "area": "ADM", "empresa": "LUMERIS",
                                                    "salario": 3000, "admissao": "2025-01-01"})
        self.marcar(fid, [d for d in UTEIS_NOV if d not in (24, 25)])
        self.marcar(fid, [24, 25], "F")                        # duas faltas na mesma semana: um DSR só (domingo 29)
        l = self.linha(fid)
        self.assertEqual(l["contagem"]["dsr_perdidos"], 1)
        self.assertEqual((l["verbas"]["desconto_faltas"], l["verbas"]["desconto_dsr"]), (-200, -100))
        self.assertEqual(l["verbas"]["salario_bruto"], 2700)
        contas = {c["ref"].split(":")[-1]: c for c in pessoas.gerar_contas(self.con, 2026, 11, simular=True)["contas"] if c["fornecedor"] == "Clt"}
        self.assertEqual((contas["adiantamento"]["vencimento"], contas["saldo"]["vencimento"]), ("2026-11-15", "2026-12-05"))

    def test_excecao_digitada_e_volta_ao_calculado(self):
        fid = pessoas.salvar_funcionario(self.con, {"nome": "Est", "tipo": "ESTAGIARIO", "area": "ADM", "empresa": "LUMERIS",
                                                    "salario": 1300, "admissao": "2025-01-01"})
        self.marcar(fid, UTEIS_NOV)
        self.assertEqual(self.linha(fid)["verbas"]["remuneracao"], 1300)
        pessoas.salvar_ajuste(self.con, 2026, 11, fid, "remuneracao", 1250)
        l = self.linha(fid)
        self.assertEqual((l["verbas"]["remuneracao"], l["ajustado"]), (1250, ["remuneracao"]))
        pessoas.salvar_ajuste(self.con, 2026, 11, fid, "remuneracao", None)
        self.assertEqual(self.linha(fid)["verbas"]["remuneracao"], 1300)
        with self.assertRaises(ValueError):
            pessoas.salvar_ajuste(self.con, 2026, 11, fid, "qualquer", 1)

    def test_presenca_incompleta_segura_o_pagamento(self):
        fid = pessoas.salvar_funcionario(self.con, {"nome": "Coop", "tipo": "COOPERADO", "area": "OBRA", "empresa": "LUMERIS",
                                                    "salario": 2440, "flash_valor": 840, "admissao": "2025-01-01"})
        self.marcar(fid, UTEIS_NOV[:5])
        prev = {c["ref"].split(":")[-1]: c for c in pessoas.gerar_contas(self.con, 2026, 11, simular=True)["contas"]}
        self.assertTrue(prev["pagamento"]["pendente"] and not prev["pagamento"]["sugerir"])
        self.assertFalse(prev["flash"]["pendente"])                         # o Flash não espera a presença
        with self.assertRaises(ValueError):
            pessoas.gerar_contas(self.con, 2026, 11, refs=[prev["pagamento"]["ref"]])
        self.marcar(fid, UTEIS_NOV[5:])
        pessoas.gerar_contas(self.con, 2026, 11, refs=[prev["pagamento"]["ref"]])
        self.assertTrue(self.con.execute("SELECT 1 FROM custos WHERE folha_ref=?", (prev["pagamento"]["ref"],)).fetchone())

    def test_obra_usa_a_hora_da_folha(self):
        fid = pessoas.salvar_funcionario(self.con, {"nome": "Coop", "tipo": "COOPERADO", "area": "OBRA", "empresa": "LUMERIS",
                                                    "salario": 2200, "diaria_obra": 160, "admissao": "2025-01-01"})
        from lumeris import tables
        pid = tables.insert(self.con, "instalacao", {"id_projeto": "IE 1", "cliente": "Obra", "venda_valor": 1000, "empresa": "LUMERIS"})
        pessoas.marcar(self.con, [{"func_id": fid, "data": "2026-11-03", "situacao": "P", "locais": [f"instalacao:{pid}"]}])
        r = [x for x in pessoas.rateio(self.con, 2026, 11) if x["func_id"] == fid][0]
        self.assertEqual((r["valor_hora"], r["valor"]), (10.0, 80.0))       # 2.200 ÷ 220 × 8 h (a diária de 160 não conta)


if __name__ == "__main__":
    unittest.main()
