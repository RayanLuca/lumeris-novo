"""Testes de: requisição rápida, compra por nota, reposição automática, contagem de estoque e escala/presença prevista."""
import datetime as dt
import unittest

from test_core import novo_banco  # noqa: E402  (prepara o banco temporário)
from lumeris import contas, dre, estoque, pessoas, tables  # noqa: E402

HOJE = dt.date.today()
D = lambda k: (HOJE + dt.timedelta(days=k)).isoformat()  # noqa: E731


class Base(unittest.TestCase):
    def setUp(self):
        self.con = novo_banco()
        self.con.execute("DELETE FROM escala")
        self.con.execute("DELETE FROM estoque_centros WHERE nome=?", (estoque.AJUSTE,))
        self.con.commit()
        self.cabo = estoque.salvar_item(self.con, {"nome": "Cabo 6mm", "minimo": 0, "maximo": 0, "saldo_inicial": 100, "custo_inicial": 5})
        self.mc4 = estoque.salvar_item(self.con, {"nome": "Conector MC4", "minimo": 20, "maximo": 80, "saldo_inicial": 10, "custo_inicial": 3})
        self.proj = tables.insert(self.con, "instalacao", {"id_projeto": "IE 0001-01-26", "cliente": "Cliente Teste", "venda_valor": 10000,
                                                           "empresa": "LUMERIS", "equipe": "Própria", "status_projeto": "EM ANDAMENTO"})

    def saldo(self, iid):
        return next(i for i in estoque.itens(self.con) if i["id"] == iid)["saldo"]


class Lotes(Base):
    def test_requisicao_rapida_soma_no_projeto(self):
        r = estoque.lote_saidas(self.con, {"data": D(0), "quem": "Gustavo", "destino": f"instalacao:{self.proj}",
                                           "itens": [{"item_id": self.cabo, "qtd": 10}, {"item_id": self.mc4, "qtd": 4}]})
        self.assertEqual((r["lancadas"], r["total"]), (2, 62.0))
        p = self.con.execute("SELECT material, estoque_auto FROM instalacao WHERE id=?", (self.proj,)).fetchone()
        self.assertEqual((p["material"], p["estoque_auto"]), (62.0, 1))
        self.assertEqual(self.saldo(self.cabo), 90)

    def test_lote_invalido_nao_grava_nada(self):
        with self.assertRaises(ValueError):
            estoque.lote_saidas(self.con, {"data": D(0), "destino": f"instalacao:{self.proj}",
                                           "itens": [{"item_id": self.cabo, "qtd": 10}, {"item_id": self.mc4, "qtd": 0}]})
        with self.assertRaises(ValueError):
            estoque.lote_saidas(self.con, {"data": D(0), "destino": "instalacao:99999", "itens": [{"item_id": self.cabo, "qtd": 1}]})
        self.assertEqual(self.con.execute("SELECT COUNT(*) FROM estoque_saidas").fetchone()[0], 0)

    def test_compra_por_nota_com_conta_a_pagar_fora_da_dre(self):
        r = estoque.lote_entradas(self.con, {"data": D(0), "fornecedor": "Ferrari", "nf": "123", "conta_pagar": True, "vencimento": D(10), "empresa": "ILUMINAR",
                                             "itens": [{"item_id": self.cabo, "qtd": 100, "preco_unit": 7}, {"item_id": self.mc4, "qtd": 50, "preco_unit": 4}]})
        self.assertEqual((r["lancadas"], r["total"]), (2, 900.0))
        c = self.con.execute("SELECT * FROM custos WHERE id=?", (r["conta_id"],)).fetchone()
        self.assertEqual((c["valor"], c["codigo"], c["so_pagamento"], c["fornecedor"], c["vencimento"]), (900.0, 15, 1, "Ferrari", D(10)))
        self.assertEqual(self.saldo(self.cabo), 200)
        self.assertAlmostEqual(next(i for i in estoque.itens(self.con) if i["id"] == self.cabo)["custo_medio"], 6.0)
        tit = [t for t in contas.itens(self.con)["itens"] if t["origem"] == "custo" and t["ref"] == r["conta_id"]]
        self.assertEqual((len(tit), tit[0]["tipo"], tit[0]["valor"]), (1, "pagar", 900.0))
        # paga: continua fora da DRE (o material entra pela requisição)
        contas.baixar(self.con, "custo", r["conta_id"], 0, D(10))
        d = dre.build(self.con, D(10)[:4], "TOTAL") if hasattr(dre, "build") else None
        if d:
            linha15 = next(l for l in d["linhas"] if l.get("codigo") == 15)
            self.assertEqual(sum(v or 0 for v in linha15["valores"]), 0)

    def test_compra_sem_preco_recusa(self):
        with self.assertRaises(ValueError):
            estoque.lote_entradas(self.con, {"data": D(0), "fornecedor": "X", "itens": [{"item_id": self.cabo, "qtd": 1}]})
        self.assertEqual(self.con.execute("SELECT COUNT(*) FROM estoque_entradas").fetchone()[0], 0)


class Reposicao(Base):
    def test_lista_de_compras_e_sugestoes(self):
        estoque.salvar_entrada(self.con, {"data": D(-40), "fornecedor": "Ferrari", "item_id": self.cabo, "qtd": 0.0001, "preco_unit": 8})
        estoque.lote_saidas(self.con, {"data": D(-10), "destino": f"instalacao:{self.proj}", "itens": [{"item_id": self.cabo, "qtd": 90}]})
        r = estoque.reposicao(self.con)
        por = {x["nome"]: x for x in r["comprar"]}
        self.assertEqual(por["Conector MC4"]["comprar"], 70)                 # abaixo do mínimo: repõe até o máximo (80 − 10)
        self.assertEqual(por["Conector MC4"]["motivo"], "abaixo do mínimo")
        cabo = por["Cabo 6mm"]                                               # consumo 30/mês, saldo ~10 = 10 dias
        self.assertEqual((cabo["consumo_mes"], cabo["cobertura_dias"], cabo["fornecedor"], cabo["preco"]), (30.0, 10, "Ferrari", 8.0))
        self.assertEqual(cabo["comprar"], 50)                                # sem máximo: 60 dias de consumo (60) − saldo (10)
        sug = next(x for x in r["sugestoes"] if x["nome"] == "Cabo 6mm")
        self.assertEqual((sug["min_sugerido"], sug["max_sugerido"]), (15, 60))
        self.assertEqual(estoque.aplicar_minmax(self.con, [{"id": self.cabo, "minimo": 15, "maximo": 60}])["alterados"], 1)
        self.assertEqual(next(i for i in estoque.itens(self.con) if i["id"] == self.cabo)["minimo"], 15)

    def test_item_parado(self):
        r = estoque.reposicao(self.con)
        self.assertEqual({x["nome"] for x in r["parados"]}, {"Cabo 6mm", "Conector MC4"})
        self.assertEqual(r["parados_valor"], 530.0)


class Contagem(Base):
    def test_ajusta_sobra_e_falta_sem_mexer_na_dre(self):
        estoque.lote_saidas(self.con, {"data": D(-5), "destino": f"instalacao:{self.proj}", "itens": [{"item_id": self.mc4, "qtd": 25}]})   # saldo −15
        r = estoque.contagem(self.con, {"data": D(0), "quem": "Marcos", "itens": [{"item_id": self.mc4, "contado": 6}, {"item_id": self.cabo, "contado": 97},
                                                                                 {"item_id": self.cabo, "contado": ""}]})
        self.assertEqual((r["ajustados"], r["sobras"], r["faltas"]), (2, 1, 1))
        self.assertEqual((self.saldo(self.mc4), self.saldo(self.cabo)), (6, 97))
        self.assertAlmostEqual(next(i for i in estoque.itens(self.con) if i["id"] == self.mc4)["custo_medio"], 3.0)
        self.assertEqual(estoque.saidas_internas(self.con), [])              # centro de ajuste fica fora da DRE
        self.assertEqual(self.con.execute("SELECT material FROM instalacao WHERE id=?", (self.proj,)).fetchone()[0], 75.0)   # projeto não muda
        self.assertEqual(estoque.painel(self.con)["sem_vinculo"]["destinos"], 0)
        cons = next(x for x in estoque.reposicao(self.con)["comprar"] if x["nome"] == "Conector MC4")
        self.assertAlmostEqual(cons["consumo_mes"], round(25 / 3, 2))        # o ajuste não conta como consumo
        self.assertEqual(estoque.contagem(self.con, {"itens": [{"item_id": self.cabo, "contado": 97}]})["ajustados"], 0)


class Escala(Base):
    def setUp(self):
        super().setUp()
        self.obra = pessoas.salvar_funcionario(self.con, {"nome": "Renam", "tipo": "COOPERADO", "area": "OBRA", "salario": 160, "remuneracao_base": "dia", "ativo": 1})
        self.adm = pessoas.salvar_funcionario(self.con, {"nome": "Clayton", "tipo": "CLT", "area": "ADM", "salario": 3000, "ativo": 1})
        self.seg = HOJE - dt.timedelta(days=HOJE.weekday())                  # segunda-feira desta semana

    def test_previstos_e_confirmacao(self):
        dest = f"instalacao:{self.proj}"
        pessoas.salvar_escala(self.con, {"funcionarios": [self.obra], "destino": dest, "de": self.seg.isoformat(), "ate": (self.seg + dt.timedelta(days=6)).isoformat()})
        g = pessoas.grade(self.con, self.seg.year, self.seg.month)
        k_obra, k_adm = f"{self.obra}:{self.seg.isoformat()}", f"{self.adm}:{self.seg.isoformat()}"
        self.assertEqual(g["previstos"][k_obra], [dest])
        self.assertEqual(g["previstos"][k_adm], ["escritorio"])
        sab = self.seg + dt.timedelta(days=5)
        if sab.month == self.seg.month:
            self.assertNotIn(f"{self.obra}:{sab.isoformat()}", g["previstos"])
        pessoas.marcar(self.con, [{"func_id": self.obra, "data": self.seg.isoformat(), "situacao": "F"}])      # exceção digitada
        r = pessoas.confirmar_previstos(self.con, self.seg.isoformat(), (self.seg + dt.timedelta(days=6)).isoformat())
        uteis_ate_hoje = sum(1 for k in range(7) if (self.seg + dt.timedelta(days=k)) <= HOJE and (self.seg + dt.timedelta(days=k)).weekday() < 5)
        self.assertEqual(r["confirmados"], uteis_ate_hoje * 2 - 1)
        sit = self.con.execute("SELECT situacao FROM presenca WHERE func_id=? AND data=?", (self.obra, self.seg.isoformat())).fetchone()[0]
        self.assertEqual(sit, "F")                                           # a falta digitada não é sobrescrita
        loc = self.con.execute("SELECT destino FROM presenca_locais WHERE func_id=? AND data=?", (self.adm, self.seg.isoformat())).fetchone()[0]
        self.assertEqual(loc, "escritorio")
        self.assertEqual(pessoas.confirmar_previstos(self.con, self.seg.isoformat(), (self.seg + dt.timedelta(days=6)).isoformat())["confirmados"], 0)

    def test_escala_valida_e_exclui(self):
        with self.assertRaises(ValueError):
            pessoas.salvar_escala(self.con, {"funcionarios": [self.obra], "destino": "instalacao:9999", "de": D(0), "ate": D(3)})
        with self.assertRaises(ValueError):
            pessoas.salvar_escala(self.con, {"funcionarios": [], "destino": "escritorio", "de": D(0), "ate": D(3)})
        pessoas.salvar_escala(self.con, {"funcionarios": [self.obra, self.adm], "destino": "escritorio", "de": D(0), "ate": D(3)})
        lista = pessoas.escala_lista(self.con)
        self.assertEqual((len(lista), lista[0]["rotulo"]), (2, "Escritório"))
        pessoas.excluir_escala(self.con, lista[0]["id"])
        self.assertEqual(len(pessoas.escala_lista(self.con)), 1)


if __name__ == "__main__":
    unittest.main()
