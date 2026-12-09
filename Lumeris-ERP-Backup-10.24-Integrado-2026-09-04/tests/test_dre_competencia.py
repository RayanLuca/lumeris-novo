"""DRE gerencial (1º/12/2026): folha e DAS por competência, Promoção de vendas (repasse do kit) e compra de
participação societária fora da DRE. Execute:  python -m unittest tests/test_dre_competencia.py"""
import unittest

from test_core import novo_banco  # noqa: E402
from lumeris import controller_claude as cc, dre, tables  # noqa: E402


def linhas(con, visao="TOTAL", ano=2026):
    return {r["codigo"]: r["valores"] for r in dre.compute(con, visao, ano)["linhas"] if r["tipo"] == "conta"}


class Competencia(unittest.TestCase):
    def test_regra_do_mes(self):
        c = dre.competencia_custo
        self.assertEqual(c({"codigo": 10}, 2026, 11), (2026, 10))                            # DAS: mês anterior
        self.assertEqual(c({"codigo": 10}, 2027, 1), (2026, 12))                             # virada do ano
        self.assertEqual(c({"codigo": 44}, 2026, 11), (2026, 10))                            # FGTS
        self.assertEqual(c({"codigo": 34, "vencimento": "2026-11-06"}, 2026, 11), (2026, 10))   # salário do 5º dia útil
        self.assertEqual(c({"codigo": 34, "vencimento": "2026-11-20"}, 2026, 11), (2026, 11))   # adiantamento do mês
        self.assertEqual(c({"codigo": 25, "dia": "05"}, 2026, 11), (2026, 10))
        self.assertEqual(c({"codigo": 26, "folha_ref": "2026-09:7:pagamento", "vencimento": "2026-11-06"}, 2026, 11), (2026, 9))
        self.assertEqual(c({"codigo": 43, "vencimento": "2026-11-05"}, 2026, 11), (2026, 11))   # benefício: mês de uso
        self.assertEqual(c({"codigo": 36, "vencimento": "2026-11-05"}, 2026, 11), (2026, 11))   # aluguel: mês do lançamento

    def test_folha_e_das_vao_para_o_mes_de_competencia_com_provisao(self):
        con = novo_banco()
        tables.insert(con, "custos", {"ano": 2026, "mes": 11, "codigo": 34, "descricao": "Salário out", "empresa": "ILUMINAR",
                                      "valor": 3000, "status": "OK", "vencimento": "2026-11-06"})
        tables.insert(con, "custos", {"ano": 2026, "mes": 12, "codigo": 34, "descricao": "Salário nov", "empresa": "ILUMINAR",
                                      "valor": 3100, "status": "AGENDADO", "vencimento": "2026-12-05"})
        tables.insert(con, "custos", {"ano": 2027, "mes": 1, "codigo": 10, "descricao": "DAS dez", "empresa": "LUMERIS",
                                      "valor": 900, "status": "AGENDADO", "vencimento": "2027-01-20"})
        tables.insert(con, "custos", {"ano": 2026, "mes": 12, "codigo": 36, "descricao": "Aluguel dez", "empresa": "ILUMINAR",
                                      "valor": 2000, "status": "AGENDADO", "vencimento": "2026-12-05"})
        L = linhas(con)
        self.assertEqual((L[34][9], L[34][10], L[34][11]), (3000, 3100, 0))    # out pago em nov; nov agendado em dez (provisão)
        self.assertEqual(L[10][11], 900)                                        # DAS de dez pago em jan/2027
        self.assertEqual(L[36][11], 0)                                          # o resto continua só com status OK
        av = dre.compute(con, "TOTAL", 2026)["avisos"]["provisao_competencia"]
        self.assertEqual(sorted(a["descricao"] for a in av), ["DAS dez", "Salário nov"])

    def test_promocao_de_vendas_e_participacao_fora(self):
        con = novo_banco()
        tables.insert(con, "instalacao", {"id_projeto": "IE 1", "cliente": "A", "venda_valor": 100000, "compra_kit": 60000,
                                          "repasse_valor": 7000, "equipe": "Própria", "data_conclusao": "2026-11-10", "empresa": "ILUMINAR"})
        tables.insert(con, "custos", {"ano": 2026, "mes": 11, "codigo": 69, "descricao": "Pagamento 03 x 16 Marcelo Saldania",
                                      "empresa": "ILUMINAR", "valor": 12574.07, "status": "OK"})
        tables.insert(con, "custos", {"ano": 2026, "mes": 11, "codigo": 50, "descricao": "Reembolso", "empresa": "ILUMINAR",
                                      "valor": 100, "status": "OK"})
        d = dre.compute(con, "TOTAL", 2026)
        L = {r["codigo"]: r["valores"][10] for r in d["linhas"] if r["tipo"] == "conta"}
        self.assertEqual((L[68], L[49], L[50]), (7000, 0, 100))
        # 3/12/2026: o repasse (68) abate o CMV; outras operacionais ficam sem ele
        self.assertEqual(d["series"]["cmv"][10], 60000 - 7000)
        self.assertEqual(d["series"]["outras"][10], -100)
        nomes = {r["codigo"]: r["nome"] for r in d["linhas"] if r["tipo"] == "conta"}
        self.assertEqual(nomes[68], "(−) Promoção de vendas (repasse do kit)")
        ordem = [r["codigo"] for r in d["linhas"] if r["tipo"] == "conta"]
        self.assertLess(ordem.index(68), ordem.index(20))                       # dentro do bloco CMV
        # a participação (69) aparece no bloco abaixo do lucro e não muda o lucro líquido
        self.assertEqual(L[69], 12574.07)
        self.assertGreater(ordem.index(69), ordem.index(61))
        S = d["series"]
        self.assertAlmostEqual(S["ll"][10], S["lair"][10] - S["ir"][10])
        self.assertAlmostEqual(S["ebitda"][10], 100000 - S["ded"][10] - 53000 - S["inst"][10] - S["com"][10] - S["adm"][10] - 100)

    def test_migracao_move_parcelas_da_participacao(self):
        from lumeris import db
        con = novo_banco()
        con.execute("DELETE FROM params WHERE chave='participacao_fora_dre_v1'")
        con.execute("INSERT INTO custos (ano, mes, codigo, descricao, empresa, valor, status) VALUES "
                    "(2026, 11, 50, 'Pagamento 03 x 16 Marcelo Saldania', 'ILUMINAR', 12574.07, 'OK'), "
                    "(2026, 11, 50, 'Compra ponto -Estoque novo(Robson) 8x16', 'ILUMINAR', 1289.36, 'OK')")
        con.commit()
        db.init_db(con)
        cods = dict(con.execute("SELECT descricao, codigo FROM custos WHERE ano=2026 AND mes=11"))
        self.assertEqual(cods["Pagamento 03 x 16 Marcelo Saldania"], 69)
        self.assertEqual(cods["Compra ponto -Estoque novo(Robson) 8x16"], 50)


class ConferenciaRotulo(unittest.TestCase):
    def test_numero_com_rotulo_errado(self):
        pacote = {"caixa": {"realizado_mes_ref": {"recebimentos": 387290.99, "pagamentos": 415602.24}}}
        ok = cc.conferir_numeros("Os recebimentos do mês foram R$ 387.290,99.", pacote)
        self.assertEqual((ok["conferidos"], ok["rotulo_a_conferir"]), (1, []))
        ruim = cc.conferir_numeros("O lucro líquido do mês foi R$ 415.602,24.", pacote)
        self.assertEqual(ruim["conferidos"], 1)                                   # o número existe…
        self.assertEqual(len(ruim["rotulo_a_conferir"]), 1)                       # …mas com outro nome


if __name__ == "__main__":
    unittest.main()
