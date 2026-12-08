"""Testes do controle financeiro do estoque: leitor de NF (PDF/OCR/XML), sugestão de item, nota ligada à conta a pagar,
teto com pedido de liberação, perdas, pendências e painel."""
import datetime as dt
import json
import unittest
from pathlib import Path

from test_core import novo_banco  # noqa: E402
from lumeris import acesso, dre, estoque, estoque_fin as fin, nfe, tables  # noqa: E402

FIX = Path(__file__).parent / "nf_fixtures"
HOJE = dt.date(2026, 11, 11)


def fx(nome):
    return json.loads((FIX / f"{nome}.json").read_text(encoding="utf-8"))


XML = """<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe35261004117852000114550010000951391037740596">
<ide><nNF>95139</nNF><serie>1</serie><dhEmi>2026-10-14T09:41:00-03:00</dhEmi></ide>
<emit><CNPJ>04117852000114</CNPJ><xNome>CONDEX IND E COM DE COND ELETRICOS LTDA</xNome></emit>
<dest><CNPJ>45563388000177</CNPJ><xNome>ILUMINAR ENGENHARIA SOROCABA LTDA</xNome></dest>
<det nItem="1"><prod><cProd>A1</cProd><xProd>CABO FLEX 6,00 mm PT</xProd><NCM>85444900</NCM><CFOP>5101</CFOP><uCom>MT</uCom><qCom>100.0000</qCom>
<vUnCom>5.00</vUnCom><vProd>500.00</vProd><vDesc>20.00</vDesc></prod><imposto><IPI><IPITrib><vIPI>48.00</vIPI></IPITrib></IPI></imposto></det>
<det nItem="2"><prod><cProd>B2</cProd><xProd>FRETE ESPECIAL</xProd><NCM>00000000</NCM><CFOP>5101</CFOP><uCom>UN</uCom><qCom>1</qCom>
<vUnCom>100.00</vUnCom><vProd>100.00</vProd><vFrete>10.00</vFrete></prod></det>
<total><ICMSTot><vProd>600.00</vProd><vDesc>20.00</vDesc><vFrete>10.00</vFrete><vIPI>48.00</vIPI><vNF>638.00</vNF></ICMSTot></total>
<cobr><dup><nDup>001</nDup><dVenc>2026-11-13</dVenc><vDup>319.00</vDup></dup><dup><nDup>002</nDup><dVenc>2026-12-13</dVenc><vDup>319.00</vDup></dup></cobr>
</infNFe></NFe></nfeProc>"""


class Leitor(unittest.TestCase):
    def test_sete_notas_reais(self):
        esperado = {  # arquivo: (numero, cnpj, emissão, total, nº de itens, empresa)
            "andra": ("268236", "47.674.429/0010-19", "2026-10-14", 143.08, 1, "ILUMINAR"),
            "condex": ("95139", "04.117.852/0001-14", "2026-10-14", 5024.15, 10, "ILUMINAR"),
            "ferrari": ("562575", "61.285.870/0001-49", "2026-10-30", 107.33, 7, "ILUMINAR"),
            "reicon": ("9470", "26.690.833/0001-15", "2026-10-22", 11580.00, 2, "ILUMINAR"),
            "clamper": ("89672", "66.429.895/0001-92", "2026-10-31", 3603.44, 4, "ILUMINAR"),
            "center": ("371362", "56.908.650/0003-56", "2026-10-19", 124.70, 1, "ILUMINAR"),
            "belenus": ("155211", "05.151.518/0017-07", "2026-09-02", 22500.81, 1, None)}
        for nome, (numero, cnpj, emissao, total, n, emp) in esperado.items():
            with self.subTest(nome):
                nota = nfe.ler_texto(fx(nome))
                self.assertEqual((nota["numero"], nota["cnpj"], nota["emissao"], nota["total_nota"], len(nota["itens"]), nota["empresa"]),
                                 (numero, cnpj, emissao, total, n, emp))
                self.assertTrue(nfe._dv_chave(nota["chave"]))
                self.assertAlmostEqual(sum(i["custo_total"] for i in nota["itens"]), total, places=2)      # rateio fecha com a nota
                self.assertTrue(all(i["qtd"] and i["custo_unit"] for i in nota["itens"]))

    def test_detalhes_das_notas(self):
        f = nfe.ler_texto(fx("ferrari"))                    # ponto decimal, desconto rateado e quantidade de 1 dígito perdida no OCR
        self.assertEqual((f["desconto"], f["total_produtos"], f["rateio"]), (8.08, 115.41, True))
        self.assertEqual([i["qtd"] for i in f["itens"]], [6, 10, 5, 1, 1, 5, 15])
        c = nfe.ler_texto(fx("clamper"))                    # IPI entra no custo
        self.assertEqual((c["ipi"], c["itens"][0]["custo_total"], c["fornecedor"]), (320.10, 1173.44, "CLAMPER INDUSTRIA E COMERCIO S.A"))
        x = nfe.ler_texto(fx("condex"))                     # vírgula decimal, descrição em duas linhas e duplicata
        self.assertEqual(x["duplicatas"], [{"vencimento": "2026-10-15", "valor": 5024.15}])
        self.assertIn("PT (C4)", x["itens"][0]["descricao"])
        r = nfe.ler_texto(fx("reicon"))                     # descrição acima e abaixo da linha dos números
        self.assertIn("REISOLAR", r["itens"][0]["descricao"])
        self.assertIn("VERMELHO", r["itens"][1]["descricao"])
        b = nfe.ler_texto(fx("belenus"))                    # nota deitada, em nome do cliente
        self.assertTrue(any("em nome de" in a for a in b["avisos"]) or b["dest_nome"] is None)
        with self.assertRaises(ValueError):
            nfe.ler_texto([[[[10, "um texto qualquer", 50, 1]]]])

    def test_xml(self):
        n = nfe.ler_xml(XML)
        self.assertEqual((n["numero"], n["cnpj"], n["emissao"], n["total_nota"], n["empresa"]), ("95139", "04.117.852/0001-14", "2026-10-14", 638.0, "ILUMINAR"))
        self.assertEqual([i["custo_total"] for i in n["itens"]], [528.0, 110.0])          # 500 - 20 + 48 IPI; 100 + 10 frete
        self.assertEqual(n["itens"][0]["custo_unit"], 5.28)
        self.assertEqual(len(n["duplicatas"]), 2)
        with self.assertRaises(ValueError):
            nfe.ler_xml("<a><b/></a>")

    def test_palavras(self):
        self.assertEqual(nfe.tokens("cabo 6mm (preto) metros"), {"CABO", "6", "PRETO"})
        self.assertTrue({"CABO", "6", "PRETO"} <= nfe.tokens("CABO FLEX ANTI-CHAMA (1x6,00 mm²) 450/750V PT"))
        self.assertNotIn("1", nfe.tokens("CABO FLEX (1x6,00 mm²)"))
        self.assertEqual(nfe.tokens("CABO 2,5mm (VERMELHO) - PCT 100"), {"CABO", "2.5", "VERMELHO"})
        self.assertIn("SOLAR", nfe.tokens("REISOLAR 1x6,00"))
        self.assertEqual(nfe.tokens("CLAMPER SOLAR SB 32A 4E/4S") & {"STRING", "BOX", "4E", "4S", "32A"}, {"STRING", "BOX", "4E", "4S", "32A"})


class Base(unittest.TestCase):
    def setUp(self):
        self.con = novo_banco()
        self.con.execute("DELETE FROM estoque_centros WHERE nome IN (?,?)", (estoque.AJUSTE, estoque.PERDAS))
        self.con.commit()
        novo = lambda nome, custo=0, saldo=0: estoque.salvar_item(self.con, {"nome": nome, "categoria": "ELETRICA", "saldo_inicial": saldo, "custo_inicial": custo})  # noqa: E731
        self.i = {k: novo(*v) for k, v in {
            "solar_pt": ("CABO SOLAR 6mm (PRETO) METROS", 5.5, 100), "solar_vm": ("CABO SOLAR 6mm (VERMELHO) METROS", 5.5, 100),
            "c6_pt": ("CABO 6mm (PRETO) METROS", 5, 50), "c1_pt": ("CABO 1mm (PRETO) METROS", 1, 10), "c25_vd": ("CABO 2,5mm (VERDE) METROS", 2, 10),
            "c25_vm": ("CABO 2,5mm (VERMELHO) METROS", 2, 10), "c4_pt": ("CABO 4mm (PRETO) METROS", 3, 10), "c16_pt": ("CABO 16mm (PRETO) METROS", 13, 10),
            "sb44": ("STRING BOX 4E/4S-32A-1040V CLAMPER", 1100, 1), "sb33": ("STRING BOX 3E/3S-32A-1040V CLAMPER", 800, 1),
            "dps_front": ("DPS Front Plugue (AC) ll 275V 45KA", 26, 5), "disj": ("DISJUNTOR BI C32 - SCHNEIDER", 40, 5)}.items()}

    def nota(self, nome, **extra):
        d = {"paginas": fx(nome), "arquivo": f"{nome}.pdf", **extra}
        return fin.ler_nota(self.con, d, HOJE)

    def linhas(self, nota, **forcar):
        out = []
        for ln in nota["itens"]:
            acao = forcar.get(str(ln["n"]), ln["acao"] if ln["acao"] != "indefinido" else "fora")
            out.append({"codigo": ln["codigo"], "descricao": ln["descricao"], "qtd_nf": ln["qtd"], "qtd": ln["qtd"], "custo_total": ln["custo_total"],
                        "acao": acao, "item_id": ln.get("item_id"), "novo": {"nome": ln["descricao"][:60], "categoria": "ELETRICA"}})
        return out

    def lancar(self, nota, linhas=None, **extra):
        return fin.registrar_nf(self.con, {**{k: nota.get(k) for k in ("fornecedor", "cnpj", "numero", "serie", "chave", "emissao", "total_nota", "total_produtos", "empresa", "origem", "arquivo")},
                                            "data": HOJE.isoformat(), "linhas": self.linhas(nota) if linhas is None else linhas, **extra}, HOJE)


class Sugestao(Base):
    def test_item_sugerido(self):
        r = self.nota("reicon")
        self.assertEqual([(l["item_id"], l["confianca"]) for l in r["itens"]], [(self.i["solar_pt"], "alta"), (self.i["solar_vm"], "alta")])
        c = self.nota("condex")["itens"]
        self.assertEqual((c[0]["item_id"], c[0]["acao"]), (self.i["c6_pt"], "item"))          # 6 mm preto (e não o solar, nem o de 1 mm)
        self.assertEqual(c[3]["item_id"], self.i["c25_vd"])                                   # 2,5 verde
        self.assertEqual(c[8]["item_id"], self.i["c16_pt"])                                   # 16 preto
        self.assertEqual(c[1]["acao"], "indefinido")                                          # 4 mm vermelho não existe: não chuta o 4 preto
        self.assertEqual(c[6]["acao"], "indefinido")                                          # 1,5 branco não existe
        k = self.nota("clamper")["itens"]
        self.assertEqual((k[0]["item_id"], k[3]["item_id"], k[1]["item_id"]), (self.i["sb44"], self.i["sb33"], self.i["dps_front"]))
        self.assertTrue(all(l["acao"] == "indefinido" for l in self.nota("ferrari")["itens"]))  # nada parecido no estoque

    def test_aprende_a_escolha_e_o_fornecedor(self):
        n = self.nota("ferrari")
        self.assertEqual(n["fornecedor"], "Ferrari Materiais Eletricos Sorocaba Ltda")
        ls = self.linhas(n)
        ls[0].update(acao="item", item_id=self.i["disj"], qtd=12)                              # 6 na nota = 12 no estoque (fator 2)
        ls[1].update(acao="novo", novo={"nome": "Adaptador de saída PVC 1", "categoria": "ELETRICA"})
        r = self.lancar({**n, "fornecedor": "Ferrari"}, ls)
        self.assertEqual((r["lancadas"], r["fora"], r["novos"]), (2, 5, 1))
        outra = self.nota("ferrari")
        self.assertEqual(outra["fornecedor"], "Ferrari")                                        # nome já usado no sistema
        self.assertIsNotNone(outra["ja_lancada"])
        a, b, c = outra["itens"][:3]
        self.assertEqual((a["confianca"], a["item_id"], a["fator"]), ("aprendido", self.i["disj"], 2.0))
        self.assertEqual((b["confianca"], b["acao"]), ("aprendido", "item"))
        self.assertEqual((c["confianca"], c["acao"]), ("aprendido", "fora"))
        with self.assertRaises(ValueError):                                                     # mesma chave: não lança duas vezes
            self.lancar({**n, "fornecedor": "Ferrari"}, ls)


class Nota(Base):
    def test_lanca_cria_conta_e_rateia(self):
        n = self.nota("clamper")
        self.assertEqual(n["itens"][2]["confianca"], "media")                                   # "Front V" parece o Front Plugue: sugere, mas pede conferência
        r = self.lancar(n, self.linhas(n, **{"3": "fora"}),
                        conta={"modo": "criar", "parcelas": [{"vencimento": "2026-11-30", "valor": 1801.72}, {"vencimento": "2026-12-30", "valor": 1801.72}]})
        self.assertEqual((r["lancadas"], r["fora"], r["total"]), (3, 1, 2586.22))               # o DPS "Front V" fica fora do estoque
        ent = self.con.execute("SELECT item_id, qtd, preco_unit, nf, nf_id FROM estoque_entradas ORDER BY id").fetchall()
        self.assertEqual((ent[0]["item_id"], ent[0]["qtd"], ent[0]["preco_unit"], ent[0]["nf"], ent[0]["nf_id"]), (self.i["sb44"], 1, 1173.44, "89672", r["nf_id"]))
        cs = self.con.execute(f"SELECT valor, so_pagamento, codigo, vencimento FROM custos WHERE id IN ({','.join(map(str, r['conta_ids']))}) ORDER BY id").fetchall()
        self.assertEqual(len(cs), 4)                                                            # 2 parcelas × (estoque + fora do estoque)
        self.assertAlmostEqual(sum(c["valor"] for c in cs), 3603.44, places=2)
        self.assertAlmostEqual(sum(c["valor"] for c in cs if c["so_pagamento"] == 1), 2586.22, delta=0.02)
        self.assertEqual({c["codigo"] for c in cs}, {15})
        self.assertEqual(fin.pendencias(self.con, HOJE)["lista"], [])

    def test_vincula_conta_existente_e_acusa_diferenca(self):
        cid = tables.insert(self.con, "custos", {"ano": 2026, "mes": 11, "codigo": 15, "descricao": "Cabos solar NF 9470", "empresa": "ILUMINAR", "valor": 11500.0,
                                                 "status": "AGENDADO", "vencimento": "2026-11-20", "fornecedor": "Reicon Condutores"})
        outro = tables.insert(self.con, "custos", {"ano": 2026, "mes": 11, "codigo": 15, "descricao": "Blocos obra", "empresa": "ILUMINAR", "valor": 300.0,
                                                   "status": "OK", "vencimento": "2026-11-05", "fornecedor": "Blocos Santos"})
        n = self.nota("reicon")
        self.assertEqual([(c["id"], c["forte"]) for c in n["contas"]], [(cid, True)])
        self.lancar(n, conta={"modo": "vincular", "custo_ids": [cid]})
        p = fin.pendencias(self.con, HOJE)
        self.assertEqual([(x["tipo"], x.get("diferenca"), x.get("custo_id")) for x in p["lista"]], [("valor", -80.0, None), ("custo_sem_nota", None, outro)])
        fin.resolver(self.con, {"acao": "aceitar_valor", "chave": p["lista"][0]["chave"]})
        fin.resolver(self.con, {"acao": "dispensar_custo", "custo_id": outro})
        self.assertEqual(fin.pendencias(self.con, HOJE)["total"], 0)
        self.assertEqual(self.nota("reicon")["contas"], [])                                     # conta já usada não é sugerida de novo

    def test_entrada_antiga_sem_conta_vira_pendencia(self):
        estoque.salvar_entrada(self.con, {"data": "2026-11-03", "fornecedor": "Condex", "nf": "777", "item_id": self.i["c6_pt"], "qtd": 100, "preco_unit": 5})
        estoque.salvar_entrada(self.con, {"data": "2026-11-03", "fornecedor": "Condex", "nf": "777", "item_id": self.i["c4_pt"], "qtd": 100, "preco_unit": 3})
        estoque.salvar_entrada(self.con, {"data": "2026-10-20", "fornecedor": "Condex", "nf": "700", "item_id": self.i["c4_pt"], "qtd": 10, "preco_unit": 3})   # antes do início
        estoque.salvar_entrada(self.con, {"data": "2026-11-04", "fornecedor": "Retorno obra", "item_id": self.i["c4_pt"], "qtd": 5, "preco_unit": 3})
        p = fin.pendencias(self.con, HOJE)
        self.assertEqual((p["desde"], [(x["tipo"], x["valor"], x["itens"]) for x in p["lista"]]), ("2026-11-01", [("sem_conta", 800.0, 2)]))
        r = fin.resolver(self.con, {"acao": "criar", "chave": p["lista"][0]["chave"], "vencimento": "2026-12-01"})
        c = self.con.execute("SELECT valor, so_pagamento, vencimento FROM custos WHERE id=?", (r["conta_id"],)).fetchone()
        self.assertEqual((c["valor"], c["so_pagamento"], c["vencimento"]), (800.0, 1, "2026-12-01"))
        self.assertEqual(fin.pendencias(self.con, HOJE)["lista"], [])
        fin.salvar_config(self.con, {"desde": "2026-10-01"})
        p = fin.pendencias(self.con, HOJE)
        self.assertEqual(len(p["lista"]), 1)
        fin.resolver(self.con, {"acao": "sem_conta", "chave": p["lista"][0]["chave"], "obs": "pago no cartão"})
        self.assertEqual(fin.pendencias(self.con, HOJE)["lista"], [])

    def test_validacoes(self):
        n = self.nota("reicon")
        ls = self.linhas(n)
        for ruim in ([{**ls[0], "acao": "indefinido"}], [{**ls[0], "qtd": 0}], [{**ls[0], "item_id": 99999}], [{**ls[0], "acao": "fora"}], []):
            with self.assertRaises(ValueError):
                self.lancar(n, ruim)
        with self.assertRaises(ValueError):
            self.lancar(n, conta={"modo": "vincular", "custo_ids": [99999]})
        self.assertEqual(self.con.execute("SELECT COUNT(*) FROM estoque_entradas").fetchone()[0], 0)
        self.assertEqual(self.con.execute("SELECT COUNT(*) FROM estoque_nf").fetchone()[0], 0)


class TetoPerdas(Base):
    def test_teto_e_liberacao(self):
        fin.salvar_config(self.con, {"teto": 10000})
        n = self.nota("reicon")                                                                 # 11.580 > teto de 10.000
        self.assertEqual(fin.teto(self.con, "2026-11", extra=11580, hoje=HOJE)["precisa"], 1580.0)
        with self.assertRaises(ValueError):
            self.lancar(n)
        self.assertEqual(self.con.execute("SELECT COUNT(*) FROM estoque_entradas").fetchone()[0], 0)
        r = self.lancar(n, liberacao={"motivo": "Obra da usina antecipada", "por": "Ana"})
        self.assertIsNotNone(r["liberacao_id"])
        p = fin.pendencias(self.con, HOJE)
        self.assertEqual([(l["valor"], l["status"], l["pedido_por"], l["nf"]) for l in p["liberacoes"]], [(1580.0, "pendente", "Ana", "9470")])
        t = fin.teto(self.con, "2026-11", hoje=HOJE)
        self.assertEqual((t["compras"], t["limite"], t["excedente"], t["precisa"]), (11580.0, 10000.0, 1580.0, 0.0))
        fin.decidir_liberacao(self.con, r["liberacao_id"], {"status": "liberada", "por": "Master"})
        t = fin.teto(self.con, "2026-11", hoje=HOJE)
        self.assertEqual((t["limite"], t["excedente"], t["disponivel"]), (11580.0, 0.0, 0.0))
        # compra digitada (sem PDF) também respeita o teto
        with self.assertRaises(ValueError):
            estoque.lote_entradas(self.con, {"data": HOJE.isoformat(), "fornecedor": "Ferrari", "nf": "1", "itens": [{"item_id": self.i["disj"], "qtd": 1, "preco_unit": 40}]})
        r2 = estoque.lote_entradas(self.con, {"data": HOJE.isoformat(), "fornecedor": "Ferrari", "nf": "1", "liberacao": {"motivo": "urgente"},
                                              "itens": [{"item_id": self.i["disj"], "qtd": 1, "preco_unit": 40}]})
        self.assertEqual((r2["total"], bool(r2["liberacao_id"])), (40.0, True))
        # liberação prévia (antes de comprar) aumenta o limite depois de aprovada
        lid = fin.pedir_liberacao(self.con, {"valor": 500, "motivo": "lista de reposição", "mes": "2026-12"}, HOJE)
        fin.decidir_liberacao(self.con, lid, {"status": "liberada"})
        self.assertEqual(fin.teto(self.con, "2026-12", hoje=HOJE)["limite"], 10500.0)
        with self.assertRaises(ValueError):
            fin.pedir_liberacao(self.con, {"valor": 100, "motivo": ""})

    def test_perda_entra_na_dre_e_contagem_nao(self):
        sid = fin.registrar_perda(self.con, {"item_id": self.i["disj"], "qtd": 2, "motivo": "Avaria / dano", "data": "2026-11-05", "quem": "Gustavo"})
        s = self.con.execute("SELECT s.valor, s.motivo, c.nome, c.codigo_dre FROM estoque_saidas s JOIN estoque_centros c ON c.id=s.centro_id WHERE s.id=?", (sid,)).fetchone()
        self.assertEqual((s["valor"], s["motivo"], s["nome"], s["codigo_dre"]), (80.0, "Avaria / dano", estoque.PERDAS, 50))
        estoque.contagem(self.con, {"data": "2026-11-06", "itens": [{"item_id": self.i["c6_pt"], "contado": 40}]})       # falta de 10 × R$ 5
        internas = estoque.saidas_internas(self.con)
        self.assertEqual([(x["codigo"], x["valor"]) for x in internas], [(50, 80.0)])           # só a perda vai para a DRE
        with self.assertRaises(ValueError):
            fin.registrar_perda(self.con, {"item_id": self.i["disj"], "qtd": 1, "motivo": "qualquer"})
        p = fin.painel(self.con, "2026-11", HOJE)["perdas"]["mes"]
        self.assertEqual((p["perdas"], p["faltas"], p["motivos"]), (80.0, 50.0, {"Avaria / dano": 80.0}))
        rep = estoque.reposicao(self.con, HOJE)                                                 # perda e ajuste não contam como consumo
        self.assertFalse([x for x in rep["sugestoes"] if x["id"] in (self.i["disj"], self.i["c6_pt"])])

    def test_painel(self):
        proj = tables.insert(self.con, "instalacao", {"id_projeto": "IE 0001-01-26", "cliente": "Cliente", "venda_valor": 10000, "empresa": "LUMERIS",
                                                      "equipe": "Própria", "status_projeto": "EM ANDAMENTO"})
        estoque.salvar_entrada(self.con, {"data": "2026-10-10", "fornecedor": "Condex", "nf": "1", "item_id": self.i["c6_pt"], "qtd": 100, "preco_unit": 5})
        estoque.salvar_entrada(self.con, {"data": "2026-11-03", "fornecedor": "Condex", "nf": "2", "item_id": self.i["c6_pt"], "qtd": 50, "preco_unit": 5})
        estoque.lote_saidas(self.con, {"data": "2026-11-04", "destino": f"instalacao:{proj}", "itens": [{"item_id": self.i["c6_pt"], "qtd": 90}]})
        estoque.salvar_saida(self.con, {"data": "2026-11-05", "destino_texto": "Obra sem cadastro", "item_id": self.i["c4_pt"], "qtd": 2})
        fin.salvar_config(self.con, {"teto": 1000})
        p = fin.painel(self.con, "2026-11", HOJE)
        total = round(sum(i["valor"] for i in estoque.itens(self.con)), 2)
        self.assertEqual(p["valor"]["total"], total)
        self.assertEqual([e["mes"] for e in p["valor"]["evolucao"]], ["2026-10", "2026-11"])
        self.assertEqual(p["valor"]["evolucao"][-1]["valor"], total)
        self.assertAlmostEqual(p["valor"]["evolucao"][0]["valor"], total + 90 * 5 + 2 * 3 - 50 * 5, places=2)
        self.assertEqual((p["compras"]["total"], p["compras"]["teto"]["usado_pct"], p["compras"]["fornecedores"][0]["nome"]), (250.0, 25.0, "Condex"))
        self.assertEqual(p["giro"]["consumo_90d"], 456.0)
        self.assertEqual(p["giro"]["cobertura_dias"], round(total / (456 / 90)))
        self.assertEqual(p["pendencias"]["sem_vinculo"], {"destinos": 1, "valor": 6.0, "saidas": 1})
        self.assertEqual(p["parado"]["faixas"]["90"]["itens"], 10)                              # itens só com saldo inicial, sem movimento
        self.assertEqual(round(sum(c["valor"] for c in p["valor"]["categorias"]), 2), total)
        self.assertEqual(round(sum(c["valor"] for c in p["valor"]["fornecedores"]), 2), total)


class Acesso(unittest.TestCase):
    def test_operador_nao_ve_o_controle(self):
        ok = acesso.operador_pode
        self.assertTrue(ok("POST", "estoque/nf/ler") and ok("POST", "estoque/nf/lancar") and ok("POST", "estoque/perdas") and ok("POST", "estoque/liberacoes"))
        self.assertFalse(ok("GET", "estoque/controle") or ok("PUT", "estoque/controle/config") or ok("GET", "estoque/pendencias")
                         or ok("POST", "estoque/pendencias/resolver") or ok("PUT", "estoque/liberacoes/3"))
        self.assertTrue(acesso.master_pode("PUT", "estoque/liberacoes/3") and acesso.master_pode("GET", "estoque/controle"))


if __name__ == "__main__":
    unittest.main()
