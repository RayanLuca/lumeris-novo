"""Testes de Produtos e Fornecedores do Estoque (4/12/2026): tipo do produto (fora do giro), curva ABC das saídas para
obras, cadastro de fornecedores a partir das notas recebidas, ligação de nomes e pedido de compra com PDF."""
import datetime as dt
import unittest

from test_core import novo_banco  # noqa: E402
from lumeris import estoque, estoque_fin, estoque_fornecedores as ef, estoque_pedidos as pe, estoque_produtos as ep, estoque_requisicao as er, estoque_patrimonio as pa  # noqa: E402

HOJE = dt.date(2026, 12, 4)


def base():
    con = novo_banco()
    con.execute("DELETE FROM fiscal_recebidas")
    con.execute("DELETE FROM fiscal_notas WHERE servico LIKE '%saidas_estoque%'")   # baixa de NF-e deixada por outro teste
    con.execute("INSERT INTO instalacao (id, id_projeto, cliente) VALUES (1, 'IE 1-01-26', 'Cliente A')")
    con.execute("INSERT INTO manutencao (id, id_projeto, cliente) VALUES (1, 'MN 2-01-26', 'Cliente B')")
    con.commit()
    ids = {}
    for nome, cat, q, c in (("CABO", "ELETRICA", 1000, 5), ("DISJUNTOR", "ELETRICA", 50, 40), ("PARAFUSO", "ESTRUTURA", 500, 1),
                            ("LUVA", "EPI", 20, 10), ("FURADEIRA", "DIVERSOS", 2, 300), ("PARADO", "ELETRICA", 10, 100)):
        ids[nome] = estoque.salvar_item(con, {"nome": nome, "categoria": cat, "saldo_inicial": q, "custo_inicial": c})
    return con, ids


class TipoProduto(unittest.TestCase):
    def test_tipo_pela_categoria_e_gravado(self):
        con, ids = base()
        t = {i["nome"]: i["tipo"] for i in estoque.itens(con)}
        self.assertEqual(t["CABO"], "MATERIAL")
        self.assertEqual(t["LUVA"], "USO_INTERNO")               # EPI = uso interno sem precisar marcar
        it = next(i for i in estoque.itens(con) if i["nome"] == "FURADEIRA")
        estoque.salvar_item(con, {**it, "tipo": "PATRIMONIO", "unidade": "pc"}, it["id"])
        it = next(i for i in estoque.itens(con) if i["nome"] == "FURADEIRA")
        self.assertEqual((it["tipo"], it["unidade"]), ("PATRIMONIO", "PC"))
        # quem não manda o tipo mantém o gravado
        estoque.salvar_item(con, {"nome": "FURADEIRA", "categoria": "DIVERSOS", "saldo_inicial": 2, "custo_inicial": 300}, it["id"])
        self.assertEqual(next(i for i in estoque.itens(con) if i["nome"] == "FURADEIRA")["tipo"], "PATRIMONIO")
        with self.assertRaises(ValueError):
            estoque.salvar_item(con, {**it, "tipo": "XYZ"}, it["id"])

    def test_ferramenta_fora_do_giro(self):
        con, ids = base()
        it = next(i for i in estoque.itens(con) if i["nome"] == "FURADEIRA")
        estoque.salvar_item(con, {**it, "tipo": "PATRIMONIO"}, it["id"])
        g = estoque_fin.painel(con, "2026-12", hoje=HOJE)["giro"]
        self.assertEqual(g["fora_giro"]["valor"], 600 + 200)       # furadeira 2×300 + luvas 20×10
        self.assertEqual(g["fora_giro"]["material"], 5000 + 2000 + 500 + 1000)


class CurvaAbc(unittest.TestCase):
    def test_classes_por_valor_e_quantidade(self):
        con, ids = base()
        s = lambda item, q, dest, data="2026-11-10": estoque.salvar_saida(con, {"data": data, "item_id": ids[item], "qtd": q, "destino": dest})
        s("CABO", 800, "instalacao:1")            # 4000
        s("DISJUNTOR", 20, "manutencao:1")        # 800
        s("PARAFUSO", 200, "instalacao:1")        # 200
        con.execute("INSERT INTO estoque_saidas (data, item_id, qtd, custo_unit, valor, vinc_tab, vinc_ref) "
                    "VALUES ('2026-11-10', ?, 10, 10, 100, 'instalacao', 1)", (ids["LUVA"],))   # retirada antiga de uso interno para obra: fora
        con.commit()
        s("PARAFUSO", 100, "", "2026-11-11")      # sem projeto: fora
        s("CABO", 10, "instalacao:1", "2025-01-10")   # fora do período
        sid = s("DISJUNTOR", 5, "manutencao:1")
        estoque.devolver(con, {"saida_id": sid, "qtd": 5, "data": "2026-11-12"})   # devolvido inteiro
        r = ep.curva_abc(con, hoje=HOJE)
        por = {l["nome"]: l for l in r["linhas"]}
        self.assertEqual(set(por), {"CABO", "DISJUNTOR", "PARAFUSO"})
        self.assertEqual(r["total_valor"], 5000)
        self.assertEqual(por["DISJUNTOR"]["qtd"], 20)
        self.assertEqual((por["CABO"]["classe_valor"], por["DISJUNTOR"]["classe_valor"], por["PARAFUSO"]["classe_valor"]), ("A", "B", "C"))
        self.assertEqual(por["DISJUNTOR"]["classe_qtd"], "C")
        self.assertEqual(por["DISJUNTOR"]["manutencao"], 800)
        self.assertIn("PARADO", [p["nome"] for p in r["parados"]])
        self.assertNotIn("LUVA", [p["nome"] for p in r["parados"]])
        self.assertEqual(r["fora_giro"][0]["tipo"], "USO_INTERNO")


class Fornecedores(unittest.TestCase):
    def test_cadastro_pelas_notas_soma_e_nomes(self):
        con, ids = base()
        for i, (cnpj, nome, tipo, valor, sit, em) in enumerate((("04117852000114", "CONDEX LTDA", "NFE", 1000, "completa", "2026-10-01"),
                                                                 ("04117852000114", "CONDEX LTDA", "NFE", 500, "cancelada", "2026-10-02"),
                                                                 ("04117852000114", "CONDEX IND", "NFSE", 200, "completa", "2026-11-01"),
                                                                 ("26690833000115", "REICON SP", "NFE", 300, "completa", "2025-05-01")), 1):
            con.execute("INSERT INTO fiscal_recebidas (empresa, tipo, chave, numero, emissao, emitente, emitente_cnpj, valor, situacao) "
                        "VALUES ('ILUMINAR',?,?,?,?,?,?,?,?)", (tipo, f"k{i}", str(i), em, nome, cnpj, valor, sit))
        con.commit()
        estoque.salvar_entrada(con, {"data": "2026-10-01", "fornecedor": "Condex", "item_id": ids["CABO"], "qtd": 10, "preco_unit": 5})
        estoque.salvar_entrada(con, {"data": "2026-10-01", "fornecedor": "Ajuste de estoque", "item_id": ids["CABO"], "qtd": 1, "preco_unit": 5})
        lst = {f["cnpj"]: f for f in ef.listar(con, "2026-01-01", "2026-12-31")}
        c = lst["04117852000114"]
        self.assertEqual(c["nome"], "CONDEX IND")                 # nome da nota mais recente
        self.assertEqual((c["mercadoria"], c["servico"], c["total"], c["notas"]), (1000, 200, 1200, 2))
        self.assertEqual(lst["26690833000115"]["total"], 0)        # fora do período
        nomes = ef.nomes(con)
        self.assertEqual([n["nome"] for n in nomes], ["CONDEX"])  # ajuste não é fornecedor
        self.assertEqual(nomes[0]["sugestao"]["id"], c["id"])
        ef.ligar(con, [{"nome": "Condex", "fornecedor_id": c["id"]}])
        c = next(f for f in ef.listar(con) if f["id"] == c["id"])
        self.assertEqual(c["entradas_estoque"], 50)
        self.assertEqual(ef.detalhe(con, c["id"])["itens"][0]["nome"], "CABO")
        with self.assertRaises(ValueError):
            ef.salvar(con, {"nome": "Outro", "cnpj": "04.117.852/0001-14"})   # CNPJ repetido
        with self.assertRaises(ValueError):
            ef.excluir(con, c["id"])                                 # tem notas
        fid = ef.salvar(con, {"nome": "Balcão", "cnpj": ""})
        ef.excluir(con, fid)


class Pedido(unittest.TestCase):
    def test_fluxo_pdf_e_entrada(self):
        con, ids = base()
        fid = ef.salvar(con, {"nome": "CONDEX LTDA", "cnpj": "04117852000114"})
        pid = pe.criar(con, {"fornecedor_id": fid, "itens": [{"item_id": ids["CABO"], "qtd": 100}, {"item_id": ids["DISJUNTOR"], "qtd": 2, "preco_unit": 39.9}]}, "Almox")
        p = pe.obter(con, pid)
        self.assertEqual((p["status"], p["total"]), ("AGUARDANDO", 100 * 5 + 2 * 39.9))   # preço = custo médio do estoque
        with self.assertRaises(PermissionError):
            pe.mudar(con, pid, "aprovar", "operador")
        with self.assertRaises(ValueError):
            pe.mudar(con, pid, "enviar")                            # precisa aprovar antes
        pe.alterar(con, pid, {"fornecedor_id": fid, "itens": [{"item_id": ids["CABO"], "qtd": 50}]})
        self.assertEqual(pe.mudar(con, pid, "aprovar", "financeiro", "Fin"), "APROVADO")
        with self.assertRaises(ValueError):
            pe.alterar(con, pid, {"itens": [{"item_id": ids["CABO"], "qtd": 1}]})   # aprovado não muda
        pdf, nome = pe.pdf(con, pid)
        self.assertTrue(pdf.startswith(b"%PDF") and nome.endswith(".pdf"))
        r = estoque.lote_entradas(con, {"data": "2026-12-04", "fornecedor": "Condex", "nf": "1", "pedido_id": pid,
                                        "itens": [{"item_id": ids["CABO"], "qtd": 50, "preco_unit": 5}]})
        p = pe.obter(con, pid)
        self.assertEqual((p["status"], p["nf_id"]), ("RECEBIDO", r["nf_id"]))
        self.assertEqual(ef.fornecedor_do_nome(con, "CONDEX"), fid)     # o nome digitado ficou ligado ao cadastro
        with self.assertRaises(ValueError):
            pe.excluir(con, pid)
        with self.assertRaises(ValueError):
            pe.criar(con, {"itens": []})


class Requisicoes(unittest.TestCase):
    """Rodada 2 (4/12/2026): pessoas sem desligados, devolução de vários produtos pelo projeto e PDF da retirada."""

    def test_pessoas_sem_desligados(self):
        con, _ = base()
        for t in ("funcionarios", "terceiros", "bonus_participantes"):
            con.execute(f"DELETE FROM {t}")
        con.executemany("INSERT INTO funcionarios (nome, ativo, desligamento) VALUES (?,?,?)",
                        (("JOAO DA SILVA", 1, None), ("JOAO PEREIRA", 1, None), ("ANA SOUZA", 1, "2026-11-30"),
                         ("BRUNO LIMA", 0, None), ("CARLA DIAS", 1, "2027-01-10")))
        con.execute("INSERT INTO terceiros (nome, ativo) VALUES ('DIEGO TERCEIRO', 1)")
        con.execute("INSERT INTO bonus_participantes (nome, papel, ativo) VALUES ('ELIAS BONUS', 'terceiro', 1)")
        con.execute("INSERT INTO bonus_participantes (nome, papel, ativo) VALUES ('FABIO VENDE', 'vendedor', 1)")
        con.commit()
        p = er.pessoas_ativas(con, HOJE)
        self.assertNotIn("Ana", p)                       # desligada
        self.assertNotIn("Bruno", p)                     # inativo
        self.assertNotIn("Fabio", p)                     # bonificação, mas não é terceiro
        self.assertIn("Carla", p)                        # desligamento ainda não chegou
        self.assertTrue({"Diego", "Elias", "Joao Da", "Joao Pereira"} <= set(p))   # mesmo primeiro nome: aparece o segundo

    def test_devolucao_pelo_projeto(self):
        con, ids = base()
        s = lambda q, data: estoque.salvar_saida(con, {"data": data, "item_id": ids["CABO"], "qtd": q, "destino": "instalacao:1", "quem": "Joao"})
        s1, s2 = s(30, "2026-11-01"), s(20, "2026-11-20")
        estoque.salvar_saida(con, {"data": "2026-11-20", "item_id": ids["DISJUNTOR"], "qtd": 4, "destino": "instalacao:1"})
        with self.assertRaises(ValueError):
            er.devolver_lote(con, {"destino": "instalacao:1", "data": "2026-12-01", "itens": [{"item_id": ids["CABO"], "qtd": 51}]})
        with self.assertRaises(ValueError):
            er.devolver_lote(con, {"destino": "instalacao:1", "data": "2026-12-01", "itens": [{"item_id": ids["CABO"], "qtd": 0}]})
        r = er.devolver_lote(con, {"destino": "instalacao:1", "data": "2026-12-01", "quem": "Joao",
                                   "itens": [{"item_id": ids["CABO"], "qtd": 25}, {"item_id": ids["DISJUNTOR"], "qtd": 4}]})
        self.assertEqual((r["devolucoes"], r["valor"]), (3, 25 * 5 + 4 * 40))
        dev = {x["id"]: x["devolvido"] for x in estoque.saidas(con)}
        self.assertEqual((dev[s2], dev[s1]), (20, 5))    # a mais recente volta primeiro
        saldo = {i["nome"]: i["saldo"] for i in estoque.itens(con)}
        self.assertEqual((saldo["CABO"], saldo["DISJUNTOR"]), (1000 - 50 + 25, 50))

    def test_pdf_da_retirada(self):
        con, ids = base()
        r = estoque.lote_saidas(con, {"data": "2026-12-04", "destino": "instalacao:1", "quem": "Joao",
                                      "itens": [{"item_id": ids["CABO"], "qtd": 10}, {"item_id": ids["PARAFUSO"], "qtd": 2.5}]})
        pdf, nome = er.retirada_pdf(con, r["ids"])
        self.assertTrue(pdf.startswith(b"%PDF") and nome.endswith(".pdf"))
        with self.assertRaises(ValueError):
            er.retirada_pdf(con, [999999])

    def test_fornecedor_novo_da_nota_entra_sozinho(self):
        con, _ = base()
        con.execute("DELETE FROM estoque_fornecedores")
        con.execute("INSERT INTO fiscal_recebidas (empresa, tipo, chave, numero, emissao, emitente, emitente_cnpj, valor, situacao) "
                    "VALUES ('ILUMINAR','NFE','kx','9','2026-12-04','NOVO FORNECEDOR LTDA','11222333000181',100,'completa')")
        ef.sincronizar(con)
        ef.sincronizar(con)                              # rodar de novo não duplica
        self.assertEqual([f["nome"] for f in ef.listar(con)], ["NOVO FORNECEDOR LTDA"])


class ContasSeparadas(unittest.TestCase):
    """4/12/2026: estoque de obra, uso interno e patrimônio em contas separadas."""

    def test_valor_do_estoque_so_obra_e_regras_da_retirada(self):
        con, ids = base()
        estoque.salvar_item(con, {**next(i for i in estoque.itens(con) if i["nome"] == "FURADEIRA"), "tipo": "FERRAMENTA"}, ids["FURADEIRA"])
        p = estoque.painel(con)
        self.assertEqual((p["valor_patrimonio"], p["valor_uso_interno"]), (600, 200))    # FERRAMENTA vira PATRIMONIO
        self.assertEqual(p["valor_total"], 5000 + 2000 + 500 + 1000)                        # só material de obra
        with self.assertRaises(ValueError):                                                 # patrimônio não sai
            estoque.salvar_saida(con, {"data": "2026-12-01", "item_id": ids["FURADEIRA"], "qtd": 1, "destino": "instalacao:1"})
        with self.assertRaises(ValueError):                                                 # uso interno não vai para obra
            estoque.salvar_saida(con, {"data": "2026-12-01", "item_id": ids["LUVA"], "qtd": 1, "destino": "instalacao:1"})
        with self.assertRaises(ValueError):                                                 # nem sem centro e linha
            estoque.salvar_saida(con, {"data": "2026-12-01", "item_id": ids["LUVA"], "qtd": 1})
        with self.assertRaises(ValueError):                                                 # lote com um item proibido não grava nada
            estoque.lote_saidas(con, {"data": "2026-12-01", "destino": "instalacao:1", "itens": [{"item_id": ids["CABO"], "qtd": 1}, {"item_id": ids["LUVA"], "qtd": 1}]})
        self.assertEqual(con.execute("SELECT COUNT(*) FROM estoque_saidas").fetchone()[0], 0)
        cod = con.execute("SELECT codigo FROM plano_contas ORDER BY codigo LIMIT 1").fetchone()[0]
        r = estoque.lote_saidas(con, {"data": "2026-12-01", "quem": "Ana", "codigo_dre": cod, "centro_custos": "Administrativo", "empresa": "LUMERIS",
                                      "itens": [{"item_id": ids["LUVA"], "qtd": 2}]})
        dre = [x for x in estoque.saidas_internas(con) if x["id"] in r["ids"]]
        self.assertEqual([(x["codigo"], x["empresa"], x["centro"], x["valor"]) for x in dre], [(cod, "LUMERIS", "Administrativo", 20)])
        s = next(x for x in estoque.saidas(con) if x["id"] == r["ids"][0])
        self.assertTrue(s["interno"])
        self.assertNotIn("ADMINISTRATIVO", [x["chave"] for x in estoque.destinos(con)])   # não vira "destino sem projeto"

    def test_patrimonio_deprecia_e_entrada_marca_o_tipo(self):
        con, ids = base()
        estoque.salvar_entrada(con, {"data": "2026-01-10", "fornecedor": "X", "item_id": ids["FURADEIRA"], "qtd": 1, "preco_unit": 300})
        self.assertIn("FURADEIRA", [s["nome"] for s in pa.sugestoes(con)])
        pa.mover(con, [ids["FURADEIRA"]], "PATRIMONIO")
        it = next(i for i in estoque.itens(con) if i["nome"] == "FURADEIRA")
        estoque.salvar_item(con, {**it, "vida_util_meses": 30, "aquisicao": "2026-01-10"}, it["id"])
        l = pa.listar(con, HOJE)["linhas"][0]
        self.assertEqual((l["valor"], l["vida_util_meses"], l["meses"], l["depreciacao_mensal"], l["depreciacao_acumulada"]), (900, 30, 10, 30, 300))
        self.assertEqual(l["valor_liquido"], 600)
        estoque.lote_entradas(con, {"data": "2026-12-04", "fornecedor": "Y", "nf": "9", "itens": [{"item_id": ids["PARAFUSO"], "qtd": 1, "preco_unit": 1, "tipo": "USO_INTERNO"}]})
        self.assertEqual(next(i for i in estoque.itens(con) if i["nome"] == "PARAFUSO")["tipo"], "USO_INTERNO")


if __name__ == "__main__":
    unittest.main()
