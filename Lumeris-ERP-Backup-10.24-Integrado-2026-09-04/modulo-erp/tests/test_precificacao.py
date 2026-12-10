"""Precificação de instalação (precificacao.py, v3.98.0). Contas conferidas à mão:
kit 9.000 + instalação 10 × 120 + material 400 + ART 150 + deslocamento 80 = D 10.830; comissão 5%; t = imposto sobre a nota.
Preço para uma margem m do projeto: P = (D − t × kit) ÷ (1 − 0,05 − t − m) (markup divisor; a nota é venda − kit).
Lucro líquido = margem do projeto − custo fixo %. Piso: lucro líquido 12%, nunca abaixo da margem mínima (20%)."""
import datetime as dt
import unittest

import test_core  # noqa: F401  (põe o backend no caminho)
import pessoas_casos as bc

E = {"empresa": "LUMERIS", "cliente": "Cliente teste", "modulos": 10, "wp": 620, "kit": 9000, "material": 400, "art": 150,
     "comissao_pct": 0.05, "lucro_pct": 0.05,
     "adicionais": {"monitoramento": {"venda": 300, "custo": 100}, "seguro": {"venda": 400, "custo": 300}, "preventiva": {"venda": 0, "custo": 0}}}


class Precificacao(unittest.TestCase):
    def setUp(self):
        from lumeris import db, server
        self.antes = bc.ambiente_isolado()
        self.con = db.connect()
        db.init_db(self.con)
        self.con.execute("UPDATE params SET valor='120' WHERE chave='valor_modulo_terceirizado'")
        self.con.execute("UPDATE params SET valor='0.2' WHERE chave='margem_minima'")
        self.con.commit()
        self.r = server.route

    def tearDown(self):
        self.con.close()
        bc.restaurar(self.antes)

    def calc(self, **d):
        return self.r("POST", "precificacao/calcular", {}, {**E, **d}, self.con)

    def test_piso_e_alvo_pelo_markup_divisor(self):
        c = self.calc()
        t, fx = c["taxas"]["total"], c["fixo_pct"]
        D, K = 10830, 9000
        self.assertEqual(c["custo_direto"], D)
        self.assertEqual(c["custos"]["deslocamento"], 80)
        m_piso = max(0.20, fx + 0.12)
        self.assertAlmostEqual(c["piso"]["preco"], round((D - t * K) / (1 - 0.05 - t - m_piso), 2), places=2)
        self.assertAlmostEqual(c["piso"]["margem"], m_piso, places=6)
        self.assertAlmostEqual(c["alvo"]["lucro_liquido"], 0.05, places=6)
        self.assertEqual(c["alvo"]["trava"], "BLOQUEADO")
        self.assertEqual(c["sugerido"]["preco"], c["piso"]["preco"])          # alvo abaixo do piso: vale o piso
        self.assertEqual(c["desconto"]["maximo"], 0)

    def test_material_pela_faixa_do_inversor_e_km(self):
        sem = {k: v for k, v in E.items() if k != "material"}
        for kw, valor, faixa in ((5, 550, "P"), (10, 1455, "M"), (30, 6100, "G")):
            c = self.r("POST", "precificacao/calcular", {}, {**sem, "inversor_kw": kw, "km": 100}, self.con)
            self.assertEqual((c["custos"]["material"], c["material_faixa"]), (valor, faixa))
            self.assertEqual(c["custos"]["deslocamento"], 175)                 # 80 + 0,95 × 100

    def test_tres_opcoes_e_cartao(self):
        c = self.calc(lucro_pct=0.30)
        s = c["sugerido"]["preco"]
        self.assertEqual(c["opcoes"]["essencial"]["preco"], round(s, 2))
        self.assertEqual(c["opcoes"]["completa"]["preco"], round(s + 300, 2))
        self.assertEqual(c["opcoes"]["premium"]["preco"], round(s + 700, 2))
        self.assertGreater(c["desconto"]["maximo"], 0)
        self.assertEqual(c["sugerido"]["preco_cliente"], round(s, 2))           # à vista: igual
        k = self.calc(lucro_pct=0.30, forma="cartao", taxa_cartao=0.04)
        t = k["taxas"]["total"]
        pc = k["sugerido"]["preco_cliente"]
        self.assertAlmostEqual(pc * (1 - 0.04 - t), s * (1 - t), places=1)     # a empresa fica com o mesmo resultado
        self.assertEqual(k["sugerido"]["preco"], round(s, 2))

    def test_salvar_trava_e_historico(self):
        from lumeris.server import ApiError
        bloq = {"entrada": {**E, "comissao_pct": 0.05}, "opcao": "essencial"}
        c = self.calc()
        if c["opcoes"]["essencial"]["trava"] == "BLOQUEADO":                 # só acontece se o piso fosse abaixo de 12%
            with self.assertRaises(ApiError):
                self.r("POST", "precificacao/orcamentos", {}, bloq, self.con)
        oid = self.r("POST", "precificacao/orcamentos", {}, {"entrada": E, "opcao": "premium", "status": "FECHADO"}, self.con)["id"]
        o = self.r("GET", f"precificacao/orcamentos/{oid}", {}, {}, self.con)
        self.assertEqual(o["preco"], o["resultado"]["opcoes"]["premium"]["preco"])        # o preço gravado é o do servidor
        self.assertEqual(self.calc()["mercado"]["n"], 1)
        b = self.r("GET", "precificacao", {}, {}, self.con)
        self.assertEqual(b["padrao"]["adicionais"]["seguro"], {"venda": 400, "custo": 300})   # último orçamento vira padrão
        self.r("DELETE", f"precificacao/orcamentos/{oid}", {}, {}, self.con)
        self.assertEqual(self.r("GET", "precificacao", {}, {}, self.con)["orcamentos"], [])

    def test_bloqueado_exige_motivo(self):
        from lumeris import precificacao as pr
        from lumeris.server import ApiError
        orig = pr.calcular
        pr.calcular = lambda con, e, ctx=None, hoje=None: {**orig(con, e), "opcoes": {
            o: {**v, "trava": "BLOQUEADO"} for o, v in orig(con, e)["opcoes"].items()}}
        try:
            with self.assertRaises(ApiError):
                self.r("POST", "precificacao/orcamentos", {}, {"entrada": E, "opcao": "completa"}, self.con)
            oid = self.r("POST", "precificacao/orcamentos", {}, {"entrada": E, "opcao": "completa",
                                                                  "obs": "Cliente indicação da diretoria"}, self.con)["id"]
            self.assertTrue(oid)
        finally:
            pr.calcular = orig

    def test_fixo_trimestral(self):
        from lumeris import precificacao as pr
        cal = {(2026, 9): (30000, 200000), (2026, 10): (35000, 300000), (2026, 11): (40000, 500000), (2026, 12): (40000, 400000),
               (2026, 7): (66, 90000), (2026, 8): (200, 130000)}
        orig = pr._serie_meses
        pr._serie_meses = lambda p, data, ate, n: [(a, m, *cal[(a, m)]) for (a, m) in sorted(cal) if (a, m) <= ate]
        try:
            f = pr.fixo_trimestral({}, {}, dt.date(2026, 11, 24))             # sem trimestre com 3 meses: parcial (set+out)
            self.assertEqual((f["regra"], f["de"], f["ate"], f["proxima_revisao"]), ("parcial", "09/2026", "10/2026", "2027-01-01"))
            self.assertAlmostEqual(f["pct"], 65000 / 500000)
            f = pr.fixo_trimestral({}, {}, dt.date(2027, 1, 10))              # 4º tri fechado: set–dez, julho/agosto fora
            self.assertEqual((f["regra"], f["de"], f["ate"]), ("trimestre", "09/2026", "12/2026"))
            self.assertAlmostEqual(f["pct"], 145000 / 1400000)
            f2 = pr.fixo_trimestral({}, {}, dt.date(2027, 3, 31))             # mesmo trimestre: não muda
            self.assertEqual(f2["pct"], f["pct"])
        finally:
            pr._serie_meses = orig

    def test_erros(self):
        from lumeris.server import ApiError
        for d in ({"modulos": 0}, {"kit": 0}, {"lucro_pct": 0.9}, {"empresa": "OUTRA"}, {"comissao_pct": -0.1}, {"km": -5},
                  {"forma": "cartao", "taxa_cartao": 0.7}):
            with self.assertRaises(ApiError):
                self.calc(**d)
        with self.assertRaises(ApiError):
            self.r("POST", "precificacao/orcamentos", {}, {"entrada": {**E, "cliente": " "}}, self.con)
        with self.assertRaises(ApiError):
            self.r("GET", "precificacao/orcamentos/abc", {}, {}, self.con)

    def test_impressao_do_cliente_sem_custos(self):
        import json
        from lumeris.server import ApiError
        oid = self.r("POST", "precificacao/orcamentos", {}, {"entrada": {**E, "lucro_pct": 0.30, "validade_dias": 5, "forma": "cartao",
                                                                          "taxa_cartao": 0.04},
                                                             "opcao": "completa", "obs": "MOTIVO INTERNO"}, self.con)["id"]
        p = self.r("GET", f"precificacao/orcamentos/{oid}/impressao", {}, {}, self.con)
        txt = json.dumps(p, ensure_ascii=False)
        for proibido in ("custo", "margem", "comissao", "imposto", "lucro", "trava", "MOTIVO INTERNO", "kit", "resultado"):
            self.assertNotIn(proibido, txt)
        self.assertEqual([o["chave"] for o in p["opcoes"]], ["essencial", "completa", "premium"])
        self.assertEqual(p["validade_dias"], 5)
        self.assertTrue(p["cartao"])
        self.assertEqual(p["forma"], "cartão de crédito")                      # sem "taxa repassada" no papel
        self.assertGreater(p["opcoes"][1]["preco_cartao"], p["opcoes"][1]["preco"])
        o = self.r("GET", f"precificacao/orcamentos/{oid}", {}, {}, self.con)
        self.assertEqual(p["opcoes"][1]["preco"], o["preco"])                  # igual ao que está gravado
        with self.assertRaises(ApiError):
            self.r("POST", "precificacao/orcamentos", {}, {"entrada": {**E, "validade_dias": 400}}, self.con)
        with self.assertRaises(ApiError):
            self.r("GET", "precificacao/orcamentos/999/impressao", {}, {}, self.con)

    def test_operador_nao_acessa(self):
        from lumeris import acesso
        self.assertFalse(acesso.operador_pode("GET", "precificacao"))
        self.assertFalse(acesso.operador_pode("POST", "precificacao/calcular"))


if __name__ == "__main__":
    unittest.main()
