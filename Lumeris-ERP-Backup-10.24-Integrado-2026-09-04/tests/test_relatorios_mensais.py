"""Relatórios de entrega mensal (26/11/2026): DRE clicável (origem), DRE Contábil, Fluxo de planejamento e Comercial."""
import datetime as dt
import json
import unittest

import test_core  # noqa: F401  (põe o backend no caminho)
import pessoas_casos as bc


class Base(unittest.TestCase):
    def setUp(self):
        from lumeris import db
        self.antes = bc.ambiente_isolado()
        self.con = db.connect()
        db.init_db(self.con)
        db.set_params(self.con, {"ano": "2026", "auto_iss": "1"})

    def tearDown(self):
        self.con.close()
        bc.restaurar(self.antes)

    def proj(self, tab="instalacao", **kw):
        cols = {"id_projeto": "P1", "cliente": "Cliente", "empresa": "ILUMINAR", "venda_valor": 10000, "equipe": "Própria", **kw}
        self.con.execute(f"INSERT INTO {tab} ({','.join(cols)}) VALUES ({','.join('?' * len(cols))})", list(cols.values()))
        self.con.commit()
        return self.con.execute(f"SELECT MAX(id) FROM {tab}").fetchone()[0]

    def custo(self, mes, codigo, valor, empresa="ILUMINAR", desc="Aluguel", **kw):
        cols = {"ano": 2026, "mes": mes, "codigo": codigo, "descricao": desc, "empresa": empresa, "valor": valor, "status": "OK", **kw}
        self.con.execute(f"INSERT INTO custos ({','.join(cols)}) VALUES ({','.join('?' * len(cols))})", list(cols.values()))
        self.con.commit()

    def nota(self, empresa, comp, total, iss=0.0, status="emitida_fora", tipo="NFSE", **kw):
        self.con.execute("INSERT INTO fiscal_notas (empresa, tipo, status, numero, data_emissao, competencia, tomador, valores, vinc_tab, vinc_ref) "
                         "VALUES (?,?,?,?,?,?,?,?,?,?)",
                         (empresa, tipo, status, kw.get("numero", "1"), comp, comp, json.dumps({"nome": "Cliente"}),
                          json.dumps({"total": total, "iss": iss}), kw.get("vinc_tab"), kw.get("vinc_ref")))
        self.con.commit()


class OrigemDre(Base):
    def test_toda_linha_e_mes_fecha_com_a_dre(self):
        from lumeris import dre
        p1 = self.proj(data_conclusao="2026-10-10", status_nf="EMITIDA", valor_nf=10000, material=500, art=100)
        self.proj(id_projeto="P2", cliente="Outro", data_conclusao="2026-10-20", empresa="LUMERIS", venda_valor=4000, material=300)
        self.custo(10, 37, 2500)
        self.custo(10, 15, 900, desc="Material lançado à mão")             # substitui o automático (500) da Iluminar
        self.nota("ILUMINAR", "2026-10-10", 10000, iss=500, status="autorizada", vinc_tab="instalacao", vinc_ref=p1, numero="77")
        ld = dre.load_all(self.con)
        for visao in ("TOTAL", "ILUMINAR", "LUMERIS"):
            for cod in [c["codigo"] for c in ld[1]["plano"]]:
                for mes in (0, 10):
                    r = dre.origem(self.con, visao, 2026, cod, mes, loaded=ld)
                    self.assertAlmostEqual(r["valor"], r["soma"], places=2, msg=f"{visao} {cod} {mes}")
        iss = dre.origem(self.con, "ILUMINAR", 2026, 9, 10)
        self.assertEqual(iss["valor"], 500.0)
        self.assertEqual(iss["itens"][0]["notas"][0]["numero"], "77")
        mat = dre.origem(self.con, "ILUMINAR", 2026, 15, 10)
        self.assertEqual([x["rotulo"] for x in mat["itens"]], ["Material lançado à mão"])
        self.assertEqual(mat["valor"], 900.0)

    def test_rota_origem(self):
        from lumeris import server
        self.custo(10, 37, 1234.5)
        r = server.route("GET", "/dre/origem", {"visao": "TOTAL", "ano": "2026", "codigo": "37", "mes": "10"}, {}, self.con)
        self.assertEqual((r["valor"], len(r["itens"]), r["itens"][0]["tipo"]), (1234.5, 1, "custo"))


class DreContabil(Base):
    def test_lucro_real_trimestral_e_pis_cofins(self):
        from lumeris import db, dre_contabil as dc
        db.set_params(self.con, {"lr_depreciacao_mensal": "1000", "lr_prejuizo_saldo": ""})
        self.nota("ILUMINAR", "2026-07-05", 100000, iss=5000)
        self.nota("ILUMINAR", "2026-08-05", 100000, iss=0)           # importada sem ISS: estima 5%
        self.nota("ILUMINAR", "2026-08-06", 50000, status="cancelada")
        r = dc.calcular(self.con, 2026, "ILUMINAR")
        e = r["empresas"][0]
        jul, ago, set_ = e["meses"][6], e["meses"][7], e["meses"][8]
        self.assertEqual(e["regime"], "Lucro Real")
        self.assertEqual(jul["receita"], 100000.0)
        self.assertEqual(ago["receita"], 100000.0)                      # cancelada fora
        self.assertEqual(ago["deducoes"]["iss"], 5000.0)
        self.assertEqual(ago["iss_estimado"], 5000.0)
        self.assertEqual(jul["deducoes"]["pis"], 1650.0)
        self.assertEqual(jul["deducoes"]["cofins"], 7600.0)
        lair_tri = jul["lair"] + ago["lair"] + set_["lair"]
        self.assertAlmostEqual(lair_tri, 2 * (100000 - 5000 - 9250) - 3000, places=2)      # 3 meses de depreciação
        base = lair_tri * 0.7                                                                  # compensação de 30%
        irpj = sum(m["irpj"] + m["adicional"] for m in (jul, ago, set_))
        csll = sum(m["csll"] for m in (jul, ago, set_))
        self.assertAlmostEqual(irpj, base * 0.15 + (base - 60000) * 0.10, places=2)
        self.assertAlmostEqual(csll, base * 0.09, places=2)
        tri3 = next(t for t in e["trimestres"] if t["trimestre"] == 3)
        self.assertAlmostEqual(tri3["base"], round(base, 2), places=1)
        self.assertEqual(len(r["canceladas"]), 1)

    def test_planilha_do_contador_coluna_g(self):
        """Mesma conta da DRE Estimada do contador (coluna G): resultado 180.596,60, compensação 30%, IRPJ 15% e CSLL 9%;
        o sistema soma o adicional de 10% acima de R$ 60.000, que a planilha não traz."""
        from lumeris import dre_contabil as dc
        r = dc.imposto_trimestre(180596.595775, 0.0, None)
        self.assertAlmostEqual(r["compensacao"], 54178.98, places=2)
        self.assertAlmostEqual(r["base"], 126417.62, places=2)
        self.assertAlmostEqual(r["irpj"], 18962.64, places=2)
        self.assertAlmostEqual(r["csll"], 11377.59, places=2)
        self.assertAlmostEqual(r["adicional"], 6641.76, places=2)
        r = dc.imposto_trimestre(-11841.10, 208.24, None)          # coluna F: prejuízo no trimestre, imposto zero
        self.assertEqual((r["base"], r["irpj"], r["csll"]), (0.0, 0.0, 0.0))
        r = dc.imposto_trimestre(100000, 0, 10000)                 # saldo de prejuízo informado limita a compensação
        self.assertEqual(r["compensacao"], 10000)

    def test_cmv_so_das_nfe_e_kit_fora(self):
        """1º/12/2026: CMV = material do projeto com NF-e nossa, no mês da NF-e; projeto com NFS-e: material vira custo do
        serviço no mês da NFS-e; sem nota ligada, no mês da entrega técnica; kit sem NF-e nossa sai da DRE Contábil."""
        from lumeris import db, dre_contabil as dc
        db.set_params(self.con, {"auto_kit": "1", "lr_depreciacao_mensal": "0"})
        a = self.proj(id_projeto="A", data_conclusao="2026-10-10", compra_kit=5000, material=800)    # NFS-e em novembro
        self.nota("ILUMINAR", "2026-11-03", 3000, numero="10", vinc_tab="instalacao", vinc_ref=a)
        self.proj(id_projeto="B", data_conclusao="2026-10-20", compra_kit=7000, material=300)        # sem nota ligada
        c = self.proj(id_projeto="C", data_conclusao="2026-10-25", compra_kit=4000, material=200)    # NF-e nossa em dezembro
        self.nota("ILUMINAR", "2026-12-02", 9000, tipo="NFE", status="autorizada", numero="5", vinc_tab="instalacao", vinc_ref=c)
        e = dc.calcular(self.con, 2026, "ILUMINAR")["empresas"][0]
        out, nov, dez = e["meses"][9], e["meses"][10], e["meses"][11]
        self.assertEqual((out["cmv"], out["materiais_servicos"]), (0.0, 300.0))      # B: só o material, kit fora
        self.assertEqual((nov["cmv"], nov["materiais_servicos"]), (0.0, 800.0))      # A: material no mês da NFS-e, kit fora
        self.assertEqual((dez["cmv"], dez["materiais_servicos"]), (4200.0, 0.0))     # C: kit + material no mês da NF-e
        fora = [x for x in e["materiais"]["detalhe"] if x["linha"] == "fora"]
        self.assertEqual(sorted(x["valor"] for x in fora), [5000.0, 7000.0])

    def test_pis_cofins_sobre_receita_financeira(self):
        from lumeris import db, dre_contabil as dc
        db.set_params(self.con, {"lr_depreciacao_mensal": "0"})
        self.custo(2, 53, 1000, desc="Rendimento CDB")
        m = dc.calcular(self.con, 2026, "ILUMINAR")["empresas"][0]["meses"][1]
        self.assertEqual(m["pis_cofins_financeiro"], 46.5)
        self.assertEqual(m["lair"], 1000 - 46.5)

    def test_saldo_de_prejuizo_vale_do_trimestre_informado(self):
        from lumeris import db, dre_contabil as dc
        db.set_params(self.con, {"lr_depreciacao_mensal": "0", "lr_prejuizo_saldo": "32356.38", "lr_prejuizo_desde": "2026-11"})
        self.nota("ILUMINAR", "2026-07-05", 200000, iss=10000)
        self.nota("ILUMINAR", "2026-10-05", 200000, iss=10000)
        tri = {t["trimestre"]: t for t in dc.calcular(self.con, 2026, "ILUMINAR")["empresas"][0]["trimestres"]}
        self.assertAlmostEqual(tri[3]["compensacao"], tri[3]["base_antes"] * 0.3, places=2)   # antes: 30% como o contador
        self.assertEqual(tri[4]["compensacao"], 32356.38)                                        # 4º tri: limitado ao saldo

    def test_multa_e_adicao(self):
        from lumeris import db, dre_contabil as dc
        db.set_params(self.con, {"lr_depreciacao_mensal": "0"})
        self.nota("ILUMINAR", "2026-01-05", 10000, iss=500)
        self.custo(1, 37, 300, desc="Multa de trânsito placa ABC")
        self.custo(1, 37, 200, desc="Auto de infração - multa prefeitura")
        self.custo(1, 37, 50, desc="Multa por atraso boleto")              # mora: dedutível, não entra
        self.custo(1, 37, 40, desc="Multa de mora DARF")
        e = dc.calcular(self.con, 2026, "ILUMINAR")["empresas"][0]
        self.assertEqual(e["meses"][0]["adicoes"], 500.0)
        self.assertEqual(e["trimestres"][0]["adicoes"], 500.0)

    def test_prejuizo_no_trimestre_zera_o_imposto(self):
        from lumeris import db, dre_contabil as dc
        db.set_params(self.con, {"lr_depreciacao_mensal": "0"})
        self.nota("ILUMINAR", "2026-04-05", 50000, iss=2500)
        self.custo(5, 37, 80000)                                        # maio: prejuízo maior que o lucro de abril
        e = dc.calcular(self.con, 2026, "ILUMINAR")["empresas"][0]
        tri = e["meses"][3:6]
        self.assertEqual(tri[0]["irpj"], 0.0)                         # imposto só no último mês do trimestre
        self.assertAlmostEqual(sum(m["irpj"] + m["adicional"] + m["csll"] for m in tri), 0.0, places=2)
        so_lucro = dc.calcular(self.con, 2026, "ILUMINAR")["empresas"][0]["meses"]
        self.assertEqual((so_lucro[0]["irpj"], so_lucro[1]["irpj"]), (0.0, 0.0))

    def test_simples_das_pela_aliquota_e_compara_pago(self):
        from lumeris import dre_contabil as dc
        self.con.execute("UPDATE empresas SET regime='Simples Nacional', aliq_simples=0.08 WHERE nome='LUMERIS'")
        self.con.commit()
        self.nota("LUMERIS", "2026-10-03", 30000, iss=603)
        self.custo(10, 10, 2300, empresa="LUMERIS", desc="DAS")
        e = dc.calcular(self.con, 2026, "LUMERIS")["empresas"][0]
        out = e["meses"][9]
        self.assertTrue(e["simples"])
        self.assertEqual(out["deducoes"], {"das": 2400.0})              # sem ISS à parte, mesmo a nota trazendo
        self.assertEqual(out["das_pago"], 2300.0)
        self.assertEqual((out["irpj"], out["csll"]), (0.0, 0.0))


class SimuladorTrimestre(Base):
    def _sim(self, **kw):
        from lumeris import dre_contabil as dc, planejamento as pl
        orig = pl.historico_dre
        pl.historico_dre = lambda *a, **k: {"fixos_medio": 0.0, "margem": 0.5, "meses": 3, "meses_fixos": 3, "detalhe": []}
        try:
            return dc.simular_trimestre(self.con, 2026, dt.date(2026, 11, 15), **kw)
        finally:
            pl.historico_dre = orig

    def test_faixas_de_faturamento(self):
        from lumeris import db
        db.set_params(self.con, {"lr_depreciacao_mensal": "0", "lr_prejuizo_saldo": ""})
        self.custo(10, 37, 50000)                                 # trimestre começa com prejuízo de 50 mil
        r = self._sim()
        self.assertEqual(r["trimestre"], 4)
        self.assertEqual(r["resultado_previsto"], -50000.0)
        self.assertAlmostEqual(r["faturar_sem_imposto"], 100000.0, delta=1)      # 100 mil × 50% zera o prejuízo
        # base 60 mil = 70% do resultado -> resultado 85.714,29 -> nota = (50.000 + 85.714,29) / 0,5
        self.assertAlmostEqual(r["faturar_sem_adicional"], 271428.57, delta=1)
        self.assertEqual(r["cenarios"][0]["imposto"], 0.0)

    def test_gasto_planejado_por_tipo(self):
        from lumeris import db
        db.set_params(self.con, {"lr_depreciacao_mensal": "0"})
        self.nota("ILUMINAR", "2026-10-05", 200000, iss=10000)
        base = self._sim()["resultado_previsto"]
        self.assertEqual(self._sim(gasto=30000, tipo_gasto="despesa")["resultado_previsto"], round(base - 30000, 2))
        self.assertEqual(self._sim(gasto=30000, tipo_gasto="estoque")["resultado_previsto"], base)
        bem = self._sim(gasto=60000, tipo_gasto="bem", vida_anos=5)                 # 1.000/mês × 2 meses (nov e dez)
        self.assertEqual(bem["gasto"]["efeito"], 2000.0)
        com = self._sim(faturar=10000)
        self.assertGreater(com["a_cada_10_mil"], 0)


class Planejamento(Base):
    def test_conta_da_venda_necessaria(self):
        from lumeris import planejamento as pl
        hoje = dt.date(2026, 11, 26)
        pl_hist = {"fixos_medio": 30000.0, "margem": 0.4, "meses": 3, "meses_fixos": 3, "detalhe": []}
        conv = {"mes0": 0.5, "ate_mes1": 0.8, "ate_mes2": 0.9, "projetos": [5, 5, 5], "estimado": [False] * 3}
        orig_h, orig_c = pl.historico_dre, pl.conversao
        pl.historico_dre, pl.conversao = (lambda *a, **k: pl_hist), (lambda *a, **k: conv)
        try:
            r = pl.calcular(self.con, "TOTAL", 1, 3, hoje)
        finally:
            pl.historico_dre, pl.conversao = orig_h, orig_c
        self.assertEqual(r["periodo"], ["2026-12"])
        self.assertEqual(r["saldo_inicio"], 0.0)
        self.assertEqual(r["saidas"], 30000.0)
        self.assertEqual(r["reserva"], 90000.0)
        self.assertEqual(r["caixa_necessario"], 120000.0)
        self.assertEqual(r["taxa_caixa"], 0.2)                          # 50% recebido × 40% de margem
        self.assertEqual(r["venda_necessaria_mes"], 600000.0)
        self.assertEqual(r["ponto_equilibrio"], 75000.0)
        vg = r["vendas_por_grupo"]                                          # 30/11: venda por grupo, sem e com reserva
        self.assertEqual([(g["grupo"], g["venda"]) for g in vg["grupos"]], [("fixos", 150000.0)])
        self.assertEqual((vg["venda_sem_reserva"], vg["venda_reserva"]), (150000.0, 450000.0))
        self.assertEqual(vg["venda_sem_reserva"] + vg["venda_reserva"], r["venda_necessaria_total"])
        # alvo do mês nunca é zero: venda mínima = estrutura ÷ margem; reserva formada em 12 meses
        self.assertEqual((vg["venda_minima_mes"], vg["venda_reserva_mes"]), (75000.0, 18750.0))
        self.assertEqual((vg["alvo_sem_reserva_mes"], vg["alvo_com_reserva_mes"]), (150000.0, 600000.0))

    def test_alvo_com_caixa_sobrando(self):
        """Caixa cobre tudo: os cartões mostram a venda mínima (e ela + a reserva em 12 meses), nunca zero."""
        from lumeris import planejamento as pl
        hoje = dt.date(2026, 11, 26)
        self.con.execute("INSERT INTO contas_fin (nome, tipo, empresa, saldo_inicial, ativa) VALUES ('C', 'Conta corrente', 'ILUMINAR', 1000000, 1)")
        self.con.commit()
        pl_hist = {"fixos_medio": 30000.0, "margem": 0.4, "meses": 3, "meses_fixos": 3, "detalhe": []}
        conv = {"mes0": 0.5, "ate_mes1": 0.8, "ate_mes2": 0.9, "projetos": [5, 5, 5], "estimado": [False] * 3}
        orig_h, orig_c = pl.historico_dre, pl.conversao
        pl.historico_dre, pl.conversao = (lambda *a, **k: pl_hist), (lambda *a, **k: conv)
        try:
            r = pl.calcular(self.con, "TOTAL", 1, 3, hoje)
        finally:
            pl.historico_dre, pl.conversao = orig_h, orig_c
        vg = r["vendas_por_grupo"]
        self.assertEqual(r["venda_necessaria_mes"], 0.0)
        self.assertEqual(vg["alvo_sem_reserva_mes"], 75000.0)
        self.assertEqual(vg["alvo_com_reserva_mes"], 75000.0 + 90000 / 12 / 0.4)

    def test_tres_meses_e_recebimentos_contratados(self):
        from lumeris import planejamento as pl
        hoje = dt.date(2026, 11, 26)
        pid = self.proj(inicio="2026-11-01")
        self.con.execute("INSERT INTO contas_parcelas (origem, ref, n, data_prevista, valor) VALUES ('instalacao', ?, 1, '2026-12-10', 20000)", (str(pid),))
        self.con.commit()
        pl_hist = {"fixos_medio": 10000.0, "margem": 0.5, "meses": 3, "meses_fixos": 3, "detalhe": []}
        conv = {"mes0": 0.4, "ate_mes1": 0.7, "ate_mes2": 1.0, "projetos": [5, 5, 5], "estimado": [False] * 3}
        orig_h, orig_c = pl.historico_dre, pl.conversao
        pl.historico_dre, pl.conversao = (lambda *a, **k: pl_hist), (lambda *a, **k: conv)
        try:
            r = pl.calcular(self.con, "TOTAL", 3, 1, hoje)
        finally:
            pl.historico_dre, pl.conversao = orig_h, orig_c
        self.assertEqual(r["periodo"], ["2026-12", "2027-01", "2027-02"])
        self.assertEqual(r["entradas_contratadas"], 20000.0)
        self.assertEqual(r["caixa_necessario"], 30000 - 20000 + 10000)
        self.assertAlmostEqual(r["parte_recebida"], 0.7, places=4)
        self.assertAlmostEqual(r["venda_necessaria_total"], 20000 / 0.35, places=0)
        vg = r["vendas_por_grupo"]                     # recebimentos (20 mil) pagam 2/3 de cada grupo; o resto vira venda
        self.assertAlmostEqual(vg["fator_coberto"], 20000 / 30000, places=4)
        self.assertAlmostEqual(sum(g["venda"] for g in vg["grupos"]), vg["venda_sem_reserva"], places=0)
        self.assertAlmostEqual(vg["venda_sem_reserva"] + vg["venda_reserva"], r["venda_necessaria_total"], places=0)

    def test_origem_de_cada_linha_fecha_com_o_valor(self):
        from lumeris import planejamento as pl
        hoje = dt.date(2026, 11, 26)
        pid = self.proj(inicio="2026-11-01")
        for n, data, v in ((1, "2026-11-28", 3000), (2, "2026-11-10", 1500), (3, "2026-12-05", 7000)):
            self.con.execute("INSERT INTO contas_parcelas (origem, ref, n, data_prevista, valor) VALUES ('instalacao', ?, ?, ?, ?)", (str(pid), n, data, v))
        self.custo(11, 37, 800, vencimento="2026-11-29", fornecedor="Imobiliária")
        self.custo(11, 37, 200, vencimento="2026-11-05", fornecedor="Atrasada")
        self.con.execute("INSERT INTO contas_fin (nome, tipo, empresa, saldo_inicial, ativa) VALUES ('Banco X', 'Conta corrente', 'ILUMINAR', 5000, 1)")
        self.con.execute("INSERT INTO contas_fin (nome, tipo, empresa, saldo_inicial, ativa) VALUES ('Fundo', 'Aplicação', 'ILUMINAR', 90000, 1)")
        self.con.commit()
        r = pl.calcular(self.con, "TOTAL", 1, 1, hoje)
        o = r["origem"]
        self.assertEqual(r["saldo_hoje"], 5000.0)                          # 30/11: aplicação fica fora da conta
        self.assertEqual([x["descricao"] for x in o["saldo_fora"]], ["Fundo"])
        self.assertEqual(o["saldo"][0]["fonte"], "conciliação")
        # com saldo da API do banco: vale ele, mais o que entrou depois da data dele
        cid = self.con.execute("SELECT id FROM contas_fin WHERE nome='Banco X'").fetchone()[0]
        self.con.execute("INSERT INTO banco_saldo (conta_id, data, saldo, consultado_em) VALUES (?, '2026-11-24', 8000, '2026-11-25 08:00')", (cid,))
        self.con.execute("INSERT INTO extrato_mov (conta_id, data, descricao, valor, arquivado, manual) VALUES (?, '2026-11-20', 'antes', 300, 0, 1)", (cid,))
        self.con.execute("INSERT INTO extrato_mov (conta_id, data, descricao, valor, arquivado, manual) VALUES (?, '2026-11-25', 'depois', -500, 0, 1)", (cid,))
        self.con.commit()
        r = pl.calcular(self.con, "TOTAL", 1, 1, hoje)
        o = r["origem"]
        self.assertEqual(r["saldo_hoje"], 7500.0)
        self.assertEqual((o["saldo"][0]["fonte"], o["saldo"][0]["data_banco"]), ("banco", "2026-11-24"))
        self.assertAlmostEqual(sum(x["valor"] for x in o["saldo"]), r["saldo_hoje"], places=2)
        self.assertAlmostEqual(sum(x["valor"] for x in o["receber_mes"]), r["ate_inicio"]["receber"], places=2)
        self.assertAlmostEqual(sum(x["valor"] for x in o["pagar_mes"]), r["ate_inicio"]["pagar"] + r["ate_inicio"]["pagar_vencido"], places=2)
        self.assertAlmostEqual(sum(x["valor"] for x in o["receber_vencido"]), r["receber_vencido_fora"], places=2)
        self.assertEqual(r["entradas_contratadas"], 7000.0)

    def test_conversao_pelo_historico(self):
        from lumeris import planejamento as pl
        for k in range(3):
            pid = self.proj(id_projeto=f"P{k}", inicio="2026-08-05", venda_valor=1000)
            self.con.execute("INSERT INTO contas_parcelas (origem, ref, n, data_prevista, valor, baixa_data, baixa_valor) "
                             "VALUES ('instalacao', ?, 1, '2026-08-20', 500, '2026-08-20', 500)", (str(pid),))
            self.con.execute("INSERT INTO contas_parcelas (origem, ref, n, data_prevista, valor, baixa_data, baixa_valor) "
                             "VALUES ('instalacao', ?, 2, '2026-09-20', 500, '2026-09-20', 500)", (str(pid),))
        self.con.commit()
        c = pl.conversao(self.con, dt.date(2026, 11, 26))
        self.assertEqual((c["mes0"], c["ate_mes1"], c["ate_mes2"]), (0.5, 1.0, 1.0))

    def test_custos_variaveis_recorrentes_e_parcelas(self):
        """30/11/2026: combustível/veículos entram pela média dos últimos 3 meses fechados; parcela do modelo até a última."""
        from lumeris import planejamento as pl
        for mes, v in ((8, 900), (9, 3000), (10, 6000), (11, 9000)):        # agosto fica fora (só os 3 últimos)
            self.custo(mes, 23, v, desc="Combustível")
        for mes in (9, 10, 11):
            self.custo(mes, 50, 12000, desc=f"Pagamento 0{mes - 7} x 16 Fulano")
        self.custo(11, 62, 3000, desc="EPI de uma vez")                     # diluído na média da linha
        self.con.execute("INSERT INTO custos_modelo (ordem, codigo, descricao, empresa, dia, parcela, parcela_ref, ativo) "
                         "VALUES (1, 50, 'Pagamento 04 x 16 Fulano', 'ILUMINAR', '05', '13/16', '2026-11', 1)")
        self.con.commit()
        r = pl.calcular(self.con, "TOTAL", 3, 1, dt.date(2026, 12, 2))           # período: jan a mar/2027
        self.assertEqual(r["recorrentes"]["meses"], ["2026-09", "2026-10", "2026-11"])
        self.assertEqual(r["recorrentes_medio"], round((3000 + 6000 + 9000 + 3000) / 3, 2))
        self.assertEqual([m["parcelas"] for m in r["meses"]], [12000.0, 12000.0, 0.0])  # 15/16 em jan, 16/16 em fev
        self.assertEqual(r["meses"][0]["recorrentes_usados"], 7000.0)

    def test_parcela_ate_a_ultima(self):
        from lumeris import planejamento as pl
        self.custo(11, 50, 1000, desc="Compra ponto 8x16")
        self.con.execute("INSERT INTO custos_modelo (ordem, codigo, descricao, empresa, dia, parcela, parcela_ref, ativo) "
                         "VALUES (1, 50, 'Compra ponto 8x16', 'ILUMINAR', '10', '14/16', '2026-11', 1)")
        self.con.commit()
        r = pl.calcular(self.con, "TOTAL", 3, 1, dt.date(2026, 11, 30))
        self.assertEqual([m["parcelas"] for m in r["meses"]], [1000.0, 1000.0, 0.0])  # 15/16 em dez, 16/16 em jan
        self.assertEqual(r["recorrentes_medio"], 0.0)                                   # parcela fora da média

    def test_vendas_fechadas_e_impostos_das_notas(self):
        from lumeris import planejamento as pl
        for k in range(3):                       # executados: custo 6.000 de 10.000 (kit 5.000 + material 500 + comissão 500)
            self.proj(id_projeto=f"E{k}", inicio="2026-09-01", status_projeto="FINALIZADO", status_nf="EMITIDA",
                      compra_kit=5000, material=500, comissao=500, empresa="LUMERIS")
        self.proj(id_projeto="NOVO", inicio="2026-11-20", status_projeto="A INICIAR", status_nf="NÃO EMITIDA",
                  venda_valor=20000, compra_kit=8000, empresa="LUMERIS")
        r = pl.calcular(self.con, "TOTAL", 3, 1, dt.date(2026, 11, 30))
        med = r["projetos"]["medidas"]["instalacao"]
        self.assertEqual((med["projetos"], med["pct_custo"], med["estimado"]), (3, 0.6, False))
        pend = r["projetos"]["pendentes"]
        self.assertEqual(len(pend), 1)
        self.assertEqual((pend[0]["custo_estimado"], pend[0]["custo_falta"]), (12000.0, 4000.0))
        self.assertEqual(pend[0]["mes_custo"], "2027-01")                       # execução 04/01/2027
        self.assertEqual(pend[0]["mes_imposto"], "2027-02")
        self.assertEqual(pend[0]["base_nota"], 12000.0)                         # nota = venda − kit
        self.assertEqual([m["vendas_usadas"] for m in r["meses"]], [0.0, 4000.0, 0.0])
        self.assertAlmostEqual(r["meses"][2]["impostos_estimados"], pend[0]["imposto"], places=2)
        self.assertEqual(r["fonte_margem"], "projetos")
        self.assertAlmostEqual(r["margem"], round(1 - 0.6 - med["pct_imposto"], 4), places=4)

    def test_rota(self):
        from lumeris import server
        r = server.route("GET", "/planejamento", {"visao": "TOTAL", "horizonte": "3", "reserva": "6"}, {}, self.con)
        self.assertEqual((r["horizonte"], r["reserva_meses"]), (3, 6))


class VendedoresDoRH(Base):
    def func(self, nome, area, adm=None, desl=None, funcao="Vendas"):
        self.con.execute("INSERT INTO funcionarios (nome, funcao, area, admissao, desligamento, ativo) VALUES (?,?,?,?,?,1)",
                         (nome, funcao, area, adm, desl))
        self.con.commit()

    def test_area_comercial_entra_e_rh_nao_muda(self):
        from lumeris import comercial, db
        self.func("GILBERTO ALVES", "COMERCIAL", "2026-12-01")
        self.func("Ana Obra", "OBRA", funcao="Vendedor de campo")          # cargo não conta: só a área
        self.func("Bruno Antigo", "COMERCIAL", "2025-01-01", "2026-06-30")
        db.set_params(self.con, {"vendedores": "Pedro Rosso\nEduardo\nGilberto Alves"})
        antes = self.con.execute("SELECT * FROM funcionarios ORDER BY id").fetchall()
        l = {v["nome"]: v for v in comercial.lista_vendedores(self.con, hoje=dt.date(2026, 11, 27))}
        self.assertEqual(set(l), {"GILBERTO ALVES", "Bruno Antigo", "Pedro Rosso", "Eduardo"})   # nome como no cadastro
        self.assertEqual((l["GILBERTO ALVES"]["origem"], l["GILBERTO ALVES"]["admissao"]), ("rh", "2026-12-01"))
        self.assertTrue(l["Bruno Antigo"]["desligado"])
        self.assertEqual(l["Eduardo"]["origem"], "parametros")
        self.assertEqual([tuple(r) for r in antes], [tuple(r) for r in self.con.execute("SELECT * FROM funcionarios ORDER BY id")])

    def test_legado_e_nome_igual_sem_acento(self):
        from lumeris import comercial
        self.func("Bruno Antigo", "COMERCIAL", "2025-01-01", "2026-06-30")
        self.proj(inicio="2026-03-10", vendedor="bruno antigo")
        r = comercial.relatorio(self.con, 2026, 3, "TOTAL")
        self.assertEqual(r["vendas"][0]["vendedor"], "Bruno Antigo")      # desligado continua com a venda dele
        self.assertIn("Bruno Antigo", r["vendedores"])

    def test_migracao_tira_da_lista_de_parametros_quem_vem_do_rh(self):
        from lumeris import db
        self.func("Victor Hugo", "COMERCIAL", "2025-11-17")
        db.set_params(self.con, {"vendedores": "Victor Hugo\nPedro Rosso\nEduardo"})
        self.con.execute("DELETE FROM params WHERE chave='vendedores_rh_v1'")
        self.con.commit()
        db.init_db(self.con)
        self.assertEqual(db.get_params(self.con)["vendedores"], "Pedro Rosso\nEduardo")
        self.assertEqual(self.con.execute("SELECT COUNT(*) FROM funcionarios").fetchone()[0], 1)


class Comercial(Base):
    def test_venda_pela_data_de_inicio_e_vendedor(self):
        from lumeris import comercial, server
        self.proj(inicio="2026-10-03", data_conclusao="2026-11-20", vendedor="Pedro Rosso", modulos=10)
        self.proj("manutencao", id_projeto="MN 1", data="2026-10-15", venda_valor=800)
        self.proj(id_projeto="P9", inicio="2025-12-01")
        self.con.execute("INSERT INTO seguros (numero, cliente, data, valor, empresa) VALUES ('IMS 1', 'C', '2026-10-02', 300, 'LUMERIS')")
        self.con.commit()
        r = comercial.relatorio(self.con, 2026, 10, "TOTAL")
        self.assertEqual(len(r["vendas"]), 3)
        self.assertEqual(r["por_mes"][9]["qtd"], 3)
        por = {v["codigo"]: v for v in r["vendas"]}
        self.assertEqual(por["P1"]["vendedor"], "Pedro Rosso")
        self.assertEqual(por["MN 1"]["vendedor"], comercial.LEGADO)
        self.assertEqual(por["IMS 1"]["tipo"], "monitoramento")
        self.assertEqual(por["P1"]["mes"], 10)                         # início, não a entrega técnica
        self.assertIn("Gilberto Alves", r["vendedores"])
        so_lum = server.route("GET", "/comercial", {"ano": "2026", "visao": "LUMERIS"}, {}, self.con)
        self.assertEqual([v["codigo"] for v in so_lum["vendas"]], ["IMS 1"])


if __name__ == "__main__":
    unittest.main()


class PlanejamentoNaData(Base):
    """1º/12/2026: o Fluxo de Planejamento numa data escolhida (30/11 mostra dezembro) e o "Mês atual" com o previsto."""
    def test_data_de_referencia_e_mes_atual(self):
        from lumeris import planejamento as pl
        hoje = dt.date(2026, 12, 1)
        r = pl.relatorio(self.con, "TOTAL", 1, 1, data="2026-11-30", hoje=hoje)
        self.assertEqual((r["periodo"], r["data_referencia"]), (["2026-12"], "2026-11-30"))
        self.assertEqual(pl.relatorio(self.con, "TOTAL", 1, 1, hoje=hoje)["periodo"], ["2027-01"])
        self.assertEqual(pl.relatorio(self.con, "TOTAL", 1, 1, data="2027-05-01", hoje=hoje)["data_referencia"], "2026-12-01")
        a = pl.relatorio(self.con, "TOTAL", 0, 1, data="2026-12-01", hoje=hoje)
        self.assertEqual((a["horizonte"], a["periodo"], a["previsto"]["data"]), (0, ["2026-12"], "2026-11-30"))

    def test_conta_paga_depois_da_data_conta_como_aberta(self):
        from lumeris import planejamento as pl
        self.custo(12, 37, 1000, desc="Fornecedor X", vencimento="2026-12-10", data_pagamento="2026-12-05")
        antes = pl.relatorio(self.con, "TOTAL", 1, 1, data="2026-11-30", hoje=dt.date(2026, 12, 6))
        depois = pl.relatorio(self.con, "TOTAL", 1, 1, data="2026-12-06", hoje=dt.date(2026, 12, 6))
        pagar = lambda r: sum(i["valor"] for m in r["meses"] for i in m["itens_pagar"] if i["descricao"] == "Fornecedor X")
        self.assertEqual(pagar(antes), 1000.0)          # em 30/11 a conta ainda estava em aberto, para dezembro
        self.assertEqual(pagar(depois), 0.0)


class OrcadoRealizado(Base):
    """Comercial › Orçado × Realizado (1º/12/2026) com as regras com vigência de Comercial › Configurações (2/12/2026):
    regras de 2026 a partir de 1º/12/2026 e de 2027 a partir de 1º/01/2027, criadas pela migração."""
    def test_bonus_decendio_mes_e_faixa_de_80_por_cento(self):
        from lumeris import comercial_metas as cm
        self.proj(id_projeto="O", cliente="C0", inicio="2026-10-03", venda_valor=300000, vendedor="Victor Hugo")   # antes da regra
        self.proj(id_projeto="A", cliente="C1", inicio="2026-12-03", venda_valor=2500, vendedor="Victor Hugo")
        self.proj(id_projeto="B", cliente="C2", inicio="2026-12-15", venda_valor=67000, vendedor="Victor Hugo")
        self.proj(id_projeto="C", cliente="C3", inicio="2026-12-31", venda_valor=100000, vendedor="Victor Hugo")
        r = cm.calcular(self.con, 2026, hoje=dt.date(2026, 12, 1))
        v = next(p for p in r["pessoas"] if p["nome"] == "Victor Hugo")
        self.assertEqual((v["meses"][9]["meta"], v["meses"][9]["bonus"]), (None, 0.0))   # outubro: sem regra, sem meta nem bônus
        dez = v["meses"][11]
        self.assertEqual(dez["meta"], 200000)
        self.assertEqual([d["real"] for d in dez["decendios"]], [2500, 67000, 100000])   # dia 31 cai no 3º decêndio
        self.assertEqual([d["bonus"] for d in dez["decendios"]], [0, 400, 400])          # R$ 67 mil ou mais no decêndio
        self.assertEqual(dez["bonus"], 423.75)            # 169.500 = 84,75% da meta: faixa de 0,25%
        self.assertEqual(v["trimestres"][3]["meta"], 600000)          # a regra de dezembro vale para o trimestre inteiro
        self.assertEqual(v["trimestres"][3]["bonus"], 0.0)            # 469.500 < 600 mil: sem bônus (sem faixa fora do mês)
        self.assertEqual(v["bonus_por_mes"][11], 1223.75)
        self.assertEqual(r["equipe"]["meses"][11]["meta"], None)       # 2026: sem meta de equipe
        self.assertEqual(r["equipe"]["meses"][9]["meta"], 500000)      # antes das regras: a meta de Parâmetros

    def test_cartao_traz_comissao_e_vendas_do_vendedor(self):
        from lumeris import comercial_metas as cm
        self.proj(id_projeto="A", cliente="C1", inicio="2026-12-03", venda_valor=70000, vendedor="Victor Hugo")
        self.proj("manutencao", id_projeto="M", cliente="C2", data="2026-12-04", venda_valor=5000, vendedor="Victor Hugo")
        self.proj(id_projeto="B", cliente="C3", inicio="2026-12-05", venda_valor=10000, vendedor="Pedro Rosso")
        r = cm.calcular(self.con, 2026, hoje=dt.date(2026, 12, 15))
        p = {x["nome"]: x for x in r["pessoas"]}
        v = p["Victor Hugo"]
        self.assertEqual(v["comissao_por_mes"][11], 3000.0)                 # 4% de 75 mil, todos os tipos
        self.assertEqual([x["codigo"] for x in v["vendas"]], ["A", "M"])
        self.assertEqual(v["bonus_por_mes"][11], 400.0)                     # decêndio 1 (75 mil >= 67 mil)
        self.assertEqual(p["Pedro Rosso"]["comissao_por_mes"][11], 0.0)     # Pedro 0%
        self.assertNotIn("_per", v)

    def test_pedro_pela_equipe_em_2027_e_eduardo_sem_bonus(self):
        from lumeris import comercial_metas as cm
        cm.salvar(self.con, 2027, {"*": {"M01": 100000}})               # ajuste da meta da equipe em janeiro
        self.proj(id_projeto="A", cliente="C1", inicio="2027-01-05", venda_valor=60000, vendedor="Pedro Rosso")
        self.proj(id_projeto="B", cliente="C2", inicio="2027-01-06", venda_valor=50000, vendedor="Eduardo")
        r = cm.calcular(self.con, 2027, hoje=dt.date(2027, 2, 1))
        p = {x["nome"]: x for x in r["pessoas"]}
        self.assertEqual(r["equipe"]["meses"][0]["meta"], 100000)
        self.assertEqual(r["equipe"]["meses"][1]["meta"], 600000)
        self.assertEqual(r["equipe"]["trimestres"][0]["meta"], 1300000)
        self.assertEqual(p["Pedro Rosso"]["meses"][0]["tipo"], "equipe")
        self.assertEqual(p["Pedro Rosso"]["bonus_por_mes"][0], 550.0)            # 0,5% de 110 mil da equipe
        self.assertEqual([d["bonus"] for d in p["Pedro Rosso"]["meses"][0]["decendios"]], [0, 0, 0])
        self.assertTrue(p["Eduardo"]["sem_bonus"])
        self.assertIsNone(p["Eduardo"]["meses"][0]["meta"])
        cac = r["cac"]["meses"][0]
        self.assertEqual(cac["comissao"], 2000.0)       # Pedro 0%, Eduardo 4%
        self.assertEqual(cac["bonus"], 550.0)

    def test_dre_comissao_em_todos_os_tipos_e_bonus_na_linha_70(self):
        from lumeris import dre
        self.proj(id_projeto="A", cliente="C1", inicio="2026-12-05", venda_valor=70000, data_conclusao="2026-12-20", vendedor="Gilberto Alves")
        self.proj(id_projeto="B", cliente="C2", inicio="2026-11-20", venda_valor=10000, data_conclusao="2026-12-21", vendedor="Victor Hugo")
        self.proj(id_projeto="C", cliente="C3", inicio="2026-12-06", venda_valor=20000, data_conclusao="2026-12-22", vendedor="Pedro Rosso",
                  empresa="LUMERIS")
        self.proj("manutencao", id_projeto="M", cliente="C4", data="2026-12-02", venda_valor=5000, data_conclusao="2026-12-10", vendedor="Eduardo")
        self.proj(id_projeto="D", cliente="C5", inicio="2026-12-07", venda_valor=1000, data_conclusao="2026-12-22", comissao=123)
        D = dre.compute(self.con, "TOTAL", 2026)
        L = {x["codigo"]: x["valores"] for x in D["linhas"] if x.get("tipo") == "conta"}
        # 4% Gilberto + 5% (vendido antes da regra) + Pedro 0% + manutenção 4% + digitada
        self.assertAlmostEqual(L[28][11], 2800 + 500 + 0 + 200 + 123, places=2)
        self.assertEqual(L[70][11], 400.0)                                       # decêndio 1 do Gilberto (70 mil >= 67 mil)
        o = dre.origem(self.con, "TOTAL", 2026, 70, 12)
        self.assertEqual(o["diferenca"], 0)
        self.assertIn("GILBERTO", o["itens"][0]["rotulo"].upper())
        self.assertIn(70, [x["codigo"] for x in D["linhas"] if x.get("tipo") == "conta"])

    def test_regra_nova_vai_para_a_agenda(self):
        from lumeris import db, server
        db.set_params(self.con, {"vendedores": "Victor Hugo\nPedro Rosso\nEduardo\nGilberto Alves\nMarcio Alexandre Pires Passos"})
        base = server.route("GET", "/comercial/regras", {}, {}, self.con)
        self.assertEqual([r["inicio"] for r in base["regras"]], ["2026-12-01", "2027-01-01"])
        self.assertEqual(base["regras"][0]["fim"], "2026-12-31")
        nova = {**base["regras"][-1], "nome": "Regras comerciais 2028", "inicio": "2028-01-01", "meta_equipe": 700000}
        with self.assertRaises(server.ApiError) as e:
            server.route("POST", "/comercial/regras", {}, nova, self.con, papel="operador")
        self.assertEqual(e.exception.status, 403)
        rid = server.route("POST", "/comercial/regras", {}, nova, self.con, papel="master")["id"]
        ag = self.con.execute("SELECT a.data, a.tela, a.titulo FROM comercial_regras r JOIN agenda_itens a ON a.id=r.agenda_id WHERE r.id=?", (rid,)).fetchone()
        self.assertEqual((ag["data"], ag["tela"]), ("2028-01-01", "comercial"))
        self.assertIn("Regras comerciais 2028", ag["titulo"])
        regras = server.route("GET", "/comercial/regras", {}, {}, self.con)["regras"]
        self.assertEqual(regras[1]["fim"], "2027-12-31")
        for ruim in ({"nome": ""}, {"inicio": "2027-01-01"}, {"mensal_pct": 5}, {"pessoas": [{"nome": "Fulano", "comissao": 0.04}]},
                     {"pessoas": [{"nome": "Eduardo", "comissao": 0.04, "bonus": "talvez"}]}, {"decendio_valor": "inf"}):
            with self.assertRaises(server.ApiError, msg=str(ruim)):
                server.route("PUT", f"/comercial/regras/{rid}", {}, {**nova, **ruim}, self.con, papel="admin")
        server.route("POST", f"/comercial/regras/{rid}/excluir", {}, {}, self.con, papel="master")
        self.assertIsNone(self.con.execute("SELECT 1 FROM agenda_itens WHERE titulo LIKE '%2028%'").fetchone())
        acoes = [x["acao"] for x in self.con.execute("SELECT acao FROM trilha")]
        self.assertIn("regra comercial", acoes)
        self.assertIn("regra comercial excluída", acoes)

    def test_cac_conta_so_cliente_novo(self):
        from lumeris import comercial_metas as cm
        self.proj(id_projeto="OLD", cliente="Maria Silva", inicio="2025-05-10", venda_valor=20000)
        self.proj("manutencao", id_projeto="MN", cliente="MARIA SILVA", data="2026-11-03", venda_valor=900)
        self.proj(id_projeto="NOVO", cliente="João", inicio="2026-11-04", venda_valor=30000, comissao=0)
        self.custo(11, 29, 3000, desc="Anúncios")
        self.custo(11, 30, 6000, desc="Salário vendedor")
        self.custo(11, 31, 999, desc="Financiadora")                            # fora do CAC
        r = cm.calcular(self.con, 2026, hoje=dt.date(2026, 12, 1))
        nov = r["cac"]["meses"][10]
        self.assertEqual((nov["novos"], nov["vendas"]), (1, 2))                 # Maria já era cliente
        self.assertEqual(nov["gasto"], 9000.0)
        self.assertEqual(nov["cac"], 9000.0)
        self.assertEqual(nov["cac_ticket"], 0.3)

    def test_so_master_grava_e_fica_na_trilha(self):
        from lumeris import server
        corpo = {"ano": 2026, "metas": {"Victor Hugo": {"M01": 1000}}}
        with self.assertRaises(server.ApiError) as e:
            server.route("PUT", "/comercial/metas", {}, corpo, self.con, papel="operador")
        self.assertEqual(e.exception.status, 403)
        server.route("PUT", "/comercial/metas", {}, corpo, self.con, papel="master")
        r = server.route("GET", "/comercial/orcado", {"ano": "2026"}, {}, self.con)
        self.assertEqual(r["metas"]["Victor Hugo"]["M01"], 1000)
        self.assertEqual(r["regras"][0]["mensal_pct"], 0.005)      # frações pequenas não podem virar zero
        self.assertEqual(r["regras"][0]["mensal_faixa_pct"], 0.0025)
        acoes = [x["acao"] for x in self.con.execute("SELECT acao FROM trilha")]
        self.assertIn("meta de vendas", acoes)
        for ruim in ({"metas": {"Fulano": {"M01": 1}}}, {"metas": {"Victor Hugo": {"M13": 1}}}, {"metas": {"Victor Hugo": {"M01": "inf"}}}):
            with self.assertRaises(server.ApiError):
                server.route("PUT", "/comercial/metas", {}, {"ano": 2026, **ruim}, self.con, papel="admin")

    def test_operacional_sem_dre_nao_ve_o_cac(self):
        from lumeris import acesso_usuarios as au
        u = {"tipo": "operacional", "abas": ["comercial"]}
        self.assertTrue(au.pode_operacional(u["abas"], "GET", "comercial/orcado"))
        self.assertFalse(au.pode_operacional(u["abas"], "PUT", "comercial/metas", {}))
        self.assertTrue(au.pode_operacional(u["abas"], "GET", "comercial/regras"))
        self.assertFalse(au.pode_operacional(u["abas"], "POST", "comercial/regras", {}))
        self.assertIsNone(au.filtrar_resposta(u, "comercial/orcado", {"cac": {"x": 1}, "pessoas": []})["cac"])
        self.assertIsNotNone(au.filtrar_resposta({"tipo": "operacional", "abas": ["comercial", "financeiro"]}, "comercial/orcado", {"cac": {"x": 1}})["cac"])
