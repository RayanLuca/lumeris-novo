"""Folha da contabilidade (18/11/2026): leitura do Extrato Mensal (folha e adiantamento), importação, valores reais na
folha e nas contas a pagar, e a estimativa do sistema (INSS progressivo 2026, HE 60% + DSR, VT 6%) conferida com os
recibos reais (nomes e CPFs trocados na fixture)."""
import json
import unittest
from pathlib import Path

from test_core import novo_banco  # noqa: E402
from lumeris import db, folha_contabil as fc, pessoas  # noqa: E402
from lumeris.pessoas_base import inss_empregado  # noqa: E402

FIX = Path(__file__).parent / "folha_fixtures"
MENSAL = json.loads((FIX / "extrato_mensal_10_2026.json").read_text(encoding="utf-8"))["paginas"]
ADIANT = json.loads((FIX / "extrato_adiantamento_11_2026.json").read_text(encoding="utf-8"))["paginas"]


class Leitura(unittest.TestCase):
    def test_extrato_mensal(self):
        e = fc.ler_extrato(MENSAL)
        self.assertEqual((e["competencia"], e["calculo"], e["cnpj"]), ("2026-10", "mensal", "59320089000116"))
        self.assertEqual([(p["nome"], p["contribuinte"], p["confere"]) for p in e["pessoas"]],
                         [("ANA PAULA TESTE", False, True), ("BRUNO CESAR TESTE", False, True), ("CARLOS EDUARDO TESTE", False, True),
                          ("DIRETOR SOCIO TESTE", True, True)])
        a = e["pessoas"][0]
        self.assertEqual((a["salario"], a["liquido"], a["valor_fgts"], a["base_inss"], a["admissao"], a["cbo"]),
                         (3194.43, 1931.10, 255.55, 3194.43, "2022-05-02", "411010"))
        self.assertEqual(fc.resumo_pessoa(a), {"salario": 3194.43, "seguro": 0.01, "va": 509.98, "adiant_desconto": 2278.29,
                                               "ferias": 1000.52, "inss": 271.92, "sindicato": 31.94, "vt": 191.67})
        self.assertEqual((e["resumo"]["inss_segurados"], e["resumo"]["fgts"], e["resumo"]["inss_empresa"]), (1315.21, 942.94, 0.0))

    def test_adiantamento(self):
        e = fc.ler_extrato(ADIANT)
        self.assertEqual((e["competencia"], e["calculo"]), ("2026-11", "adiantamento"))
        b = e["pessoas"][1]
        self.assertEqual((b["liquido"], fc.resumo_pessoa(b)), (1959.90, {"adiantamento": 2452.10, "irrf": 492.20}))

    def test_arquivo_errado(self):
        with self.assertRaises(ValueError):
            fc.ler_extrato([[[[0, "DANFE", 1, 1]], [[0, "NOTA FISCAL", 1, 1]]]])


class Estimativa(unittest.TestCase):
    def test_inss_progressivo_confere_com_os_recibos(self):
        for base, inss in ((3194.43, 271.92), (6289.72, 682.06), (2302.75, 182.92)):
            self.assertAlmostEqual(inss_empregado(base), inss, delta=0.011)


class Importacao(unittest.TestCase):
    def setUp(self):
        self.con = novo_banco()
        for t in ("folha_contabil", "folha_contabil_resumo", "folha_ajustes"):
            self.con.execute(f"DELETE FROM {t}")
        self.con.execute("DELETE FROM custos WHERE folha_ref IS NOT NULL")
        self.con.commit()
        from lumeris import fiscal
        fiscal.salvar_empresa(self.con, "LUMERIS", {"cnpj": "59.320.089/0001-16"})
        db.set_params(self.con, {"folha_inss_lumeris_pct": "0"})
        mk = lambda n, s, vt=None: pessoas.salvar_funcionario(self.con, {"nome": n, "tipo": "CLT", "area": "ADM", "empresa": "LUMERIS",  # noqa: E731
                                                                         "salario": s, "vt_dia": vt, "admissao": "2022-05-02"})
        self.ana, self.bruno, self.carlos = mk("Ana Teste", 4704.93, 10.6), mk("Bruno Teste", 6130.25), mk("Carlos Eduardo", 2302.75, 10.6)

    def tearDown(self):
        self.con.close()

    def test_importa_casa_pelo_nome_e_corrige_o_cadastro(self):
        r = fc.importar(self.con, MENSAL, "extrato.pdf")
        self.assertEqual((r["empresa"], r["competencia"], r["ignorados"], r["sem_cadastro"]), ("LUMERIS", "2026-10", ["DIRETOR SOCIO TESTE"], []))
        self.assertEqual(r["salarios"], [{"nome": "Ana Teste", "de": 4704.93, "para": 3194.43}])
        f = dict(self.con.execute("SELECT * FROM funcionarios WHERE id=?", (self.ana,)).fetchone())
        self.assertEqual((f["salario"], f["cpf"]), (3194.43, "001.000.000-01"))
        self.assertEqual(len(fc.importados(self.con)), 1)
        fc.importar(self.con, MENSAL, "extrato.pdf")                      # importar de novo substitui
        self.assertEqual(self.con.execute("SELECT COUNT(*) FROM folha_contabil").fetchone()[0], 3)

    def test_folha_e_contas_com_os_valores_reais(self):
        fc.importar(self.con, MENSAL, "extrato.pdf")
        l = {x["funcionario"]["id"]: x for x in pessoas.folha(self.con, 2026, 10)["linhas"]}
        a, c = l[self.ana], l[self.carlos]
        self.assertEqual((a["fonte"], a["verbas"]["saldo_salario"], a["verbas"]["fgts"], a["verbas"]["inss_empregado"], a["verbas"]["vale_alimentacao"]),
                         ("contabilidade", 1931.10, 255.55, 271.92, 509.98))
        self.assertEqual((c["verbas"]["consignado"], c["verbas"]["vt_desconto"]), (round(741.94 - 322.38, 2), 138.17))   # sem o adiantamento importado
        fc.importar(self.con, ADIANT, "adiant.pdf")                         # adiantamento de 11/2026 entra na folha de 11
        n = {x["funcionario"]["id"]: x for x in pessoas.folha(self.con, 2026, 11)["linhas"]}
        bv = n[self.bruno]["verbas"]                                          # folha de 11 ainda não chegou: só o adiantamento é real
        self.assertEqual((n[self.bruno]["fonte"], bv["adiantamento_liquido"], bv["irrf"]), ("adiantamento", 1959.90, 492.20))
        contas = {c["ref"]: c for c in pessoas.gerar_contas(self.con, 2026, 10, simular=True)["contas"]}
        self.assertEqual(contas[f"2026-10:{self.ana}:saldo"]["valor"], 1931.10)
        self.assertEqual(contas["2026-10:LUMERIS:fgts"]["valor"], 942.94)
        self.assertAlmostEqual(contas["2026-10:LUMERIS:30:inss"]["valor"] if "2026-10:LUMERIS:30:inss" in contas else
                               sum(v["valor"] for k, v in contas.items() if k.endswith(":inss") and ":LUMERIS:" in k and k.count(":") == 3), 1136.90, 2)

    def test_recibo_fiel_e_previa(self):
        prev = fc.holerite(self.con, self.ana, 2026, 10)
        self.assertEqual(prev["fonte"], "previa")
        self.assertEqual({r["codigo"] for r in prev["rubricas"]} >= {"8781", "998", "206", "981", "48"}, True)
        self.assertAlmostEqual(prev["liquido"], prev["proventos"] - prev["descontos"], 2)
        fc.importar(self.con, MENSAL, "extrato.pdf")
        h = fc.holerite(self.con, self.ana, 2026, 10)
        self.assertEqual((h["fonte"], h["liquido"], h["proventos"], h["descontos"], len(h["rubricas"]), h["bases"]["fgts_mes"]),
                         ("contabilidade", 1931.10, 4704.93, 2773.83, 11, 255.55))
        self.assertEqual((h["funcionario"]["nome"], h["funcionario"]["cbo"], h["empresa"]["nome"], h["empresa"]["cnpj"]),
                         ("ANA PAULA TESTE", "411010", "LUMERIS ENGENHARIA LTDA", "59.320.089/0001-16"))

    def test_estimativa_he_60_dsr_e_vt(self):
        from lumeris import db
        db.set_params(self.con, {"folha_adicional_extra_clt_pct": "60"})    # convenção da contabilidade (4/12/2026: parâmetro)
        pessoas.marcar(self.con, [{"func_id": self.bruno, "data": "2026-10-05", "situacao": "P", "horas_extra": 3, "locais": ["escritorio"]}])
        b = {x["funcionario"]["id"]: x for x in pessoas.folha(self.con, 2026, 10)["linhas"]}[self.bruno]["verbas"]
        self.assertEqual((b["horas_extras_50"], b["reflexo_dsr"]), (133.75, 25.72))          # igual ao recibo de 10/2026
        self.assertAlmostEqual(b["inss_empregado"], 682.06, delta=0.011)
        a = {x["funcionario"]["id"]: x for x in pessoas.folha(self.con, 2026, 10)["linhas"]}[self.carlos]["verbas"]
        self.assertEqual(a["vt_desconto"], 138.17)                                        # 6% de 2.302,75 (menor que os vales)


if __name__ == "__main__":
    unittest.main()
