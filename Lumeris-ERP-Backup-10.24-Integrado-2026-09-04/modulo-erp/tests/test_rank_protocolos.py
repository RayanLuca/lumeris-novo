"""8/12/2026: Rank de vendas (meta por dezena, dados manuais da TV, painel da TV) e Central de Protocolos no padrão do
ERP oficial."""
import datetime as dt
import unittest

import test_core  # noqa: F401  (põe o backend no caminho)
import pessoas_casos as bc


class RankEProtocolos(unittest.TestCase):
    def setUp(self):
        from lumeris import db, server
        self.antes = bc.ambiente_isolado()
        self.con = db.connect()
        db.init_db(self.con)
        self.r = lambda m, p, b=None, q=None: server.route(m, p, q or {}, b, self.con)
        self.ApiError = server.ApiError

    def tearDown(self):
        self.con.close()
        bc.restaurar(self.antes)

    def _venda(self, data, valor, vendedor="Ana"):
        o = self.r("POST", "crm/oportunidades", {"cliente_nome": "Cliente " + data, "cpf_cnpj": "123.456.789-09",
                                                  "tipo": "instalacao", "empresa": "LUMERIS", "vendedor": vendedor})
        return self.r("POST", f"crm/oportunidades/{o['id']}/vender", {"valor": valor, "data": data})

    def test_meta_por_dezena_com_sobra_para_a_seguinte(self):
        self._venda("2026-11-05", 150000)
        self._venda("2026-11-15", 20000, "Bia")
        self.r("PUT", "crm/rank/meta", {"periodo": "2026-11", "meta": 300000})
        p = self.r("GET", "crm/rank/painel", q={"periodo": "2026-11"})
        self.assertEqual((p["meta"], p["vendido"]), (300000, 170000))
        d1, d2, d3 = p["dezenas"]
        self.assertEqual((d1["meta"], d1["vendido"], d1["situacao"]), (100000, 150000, "atingida"))
        self.assertEqual((d2["veio_da_anterior"], d2["efetivo"], d2["situacao"]), (50000, 70000, "perdida"))
        self.assertEqual(d3["fim"], 30)
        self.assertEqual([r["vendedor"] for r in p["ranking"]], ["Ana", "Bia"])

    def test_dados_manuais_da_tv_substituem_e_nao_somam_em_dobro(self):
        self._venda("2026-11-05", 50000)
        base = {"modo": "mes", "periodo": "2026-11", "faixa": "1-10", "vendedor": "Ana", "propostas": 10, "vendas": 4}
        self.r("POST", "crm/rank/tv-dados", base)
        self.r("POST", "crm/rank/tv-dados", {**base, "propostas": 8})          # mesma faixa e vendedor: substitui
        lst = self.r("GET", "crm/rank/tv-dados", q={"modo": "mes", "periodo": "2026-11"})
        self.assertEqual(len(lst), 1)
        tv = self.r("GET", "crm/rank/tv", q={"modo": "mes", "periodo": "2026-11"})
        ana = tv["dezenas"][0]["vendedores"][0]
        self.assertEqual((ana["propostas"], ana["vendas"], ana["valor"], ana["conversao"]), (8, 4, 50000, 50.0))
        self.assertEqual(tv["kpis"]["faturamento"], 50000)
        self.r("POST", "crm/rank/tv-dados", {"modo": "ano", "periodo": "2026", "vendedor": "Ana", "propostas": 90,
                                             "vendas": 30, "faturamento": 900000})
        ano = self.r("GET", "crm/rank/tv", q={"modo": "ano", "periodo": "2026"})
        self.assertEqual((ano["ranking"][0]["valor"], ano["ranking"][0]["propostas"]), (900000, 90))
        with self.assertRaises(self.ApiError):
            self.r("POST", "crm/rank/tv-dados", {**base, "faixa": "5-9"})

    def test_colaborador_nao_muda_meta(self):
        from lumeris import trilha
        tok = trilha.USUARIO.set({"id": 7, "nome": "Ana", "tipo": "operacional", "abas": ["vendas"], "equipe": [7]})
        try:
            with self.assertRaises(self.ApiError) as e:
                self.r("PUT", "crm/rank/meta", {"periodo": "2026-11", "meta": 1})
            self.assertEqual(e.exception.status if hasattr(e.exception, "status") else 403, 403)
        finally:
            trilha.USUARIO.reset(tok)

    def test_protocolo_no_padrao_do_oficial(self):
        v = self._venda("2026-11-05", 10000)
        op = self.r("GET", "obras/protocolos-opcoes")
        self.assertIn("Homologação", [t["nome"] for t in op["listas"]["tipo"]])
        self.assertEqual(op["proximo"], "PRT-0001")
        ontem = (dt.date.today() - dt.timedelta(days=1)).isoformat()
        p = self.r("POST", "obras/protocolos", {"tipo": "Homologação", "concessionaria": "CPFL Piratininga",
                                                "numero": "1234567890123456789", "cliente_nome": "Cliente X", "uc": "998877",
                                                "vinc_tab": "instalacao", "vinc_ref": v["destino_ref"], "prazo": ontem,
                                                "prioridade": "alta", "numero_interno": "PRT-9999"})
        self.assertEqual((p["numero_interno"], p["numero"], p["status"]), ("PRT-0001", "123456789012345", "Novo"))
        self.assertEqual(p["condicao_atual"], "atrasado")
        p = self.r("PUT", f"obras/protocolos/{p['id']}", {"status": "Concluído"})
        self.assertEqual(p["condicao_atual"], "fechado")
        self.assertTrue(self.r("GET", f"obras/protocolos/{p['id']}/historico"))
        with self.assertRaises(self.ApiError):
            self.r("PUT", f"obras/protocolos/{p['id']}", {"status": "Inventado"})
        lst = self.r("POST", "obras/protocolos-listas", {"lista": "concessionaria", "nome": "Nova Energia"})
        self.assertIn("Nova Energia", [c["nome"] for c in lst["concessionaria"]])

    def test_status_vendas(self):
        v = self._venda("2026-11-05", 10000)
        self.assertEqual(self.r("GET", "obras/painel", q={"setor": "vendas"})[0]["coluna"], "PENDENTE ENVIO DE DOCUMENTOS")
        self.r("PUT", "obras/status", {"vinc_tab": "instalacao", "vinc_ref": v["destino_ref"], "setor": "vendas",
                                       "etapa": "DOCUMENTOS ENVIADOS"})

    def test_meta_individual_do_vendedor(self):
        self._venda("2026-11-05", 60000)
        self.r("PUT", "crm/rank/meta-vendedor", {"periodo": "2026-11", "vendedor": "Ana", "meta": 120000})
        p = self.r("GET", "crm/rank/painel", q={"periodo": "2026-11"})
        self.assertEqual((p["ranking"][0]["meta"], p["ranking"][0]["pct_meta"]), (120000, 50.0))
        tv = self.r("GET", "crm/rank/tv", q={"modo": "mes", "periodo": "2026-11"})
        self.assertEqual(tv["dezenas"][0]["vendedores"][0]["pct_meta"], 150.0)        # 60 mil de 40 mil (1/3 da meta)

    def test_status_do_projeto_kit_e_homologacao_no_financeiro(self):
        v = self._venda("2026-11-05", 10000)
        ref = v["destino_ref"]
        lst = self.r("GET", "obras/projetos")
        self.assertEqual(lst["projetos"][0]["coluna"], "AGUARDANDO COMPRA DO KIT")
        self.con.execute("INSERT INTO estoque_fornecedores (nome) VALUES ('Distribuidora Solar')")
        fid = self.con.execute("SELECT id FROM estoque_fornecedores").fetchone()[0]
        f = self.r("PUT", f"obras/projetos/{ref}", {"kit_fornecedor_id": fid, "compra_kit": 18500, "etapa": "KIT COMPRADO"})
        self.assertEqual((f["detalhes"]["kit_fornecedor"], f["projeto"]["compra_kit"], f["etapa"]), ("Distribuidora Solar", 18500, "KIT COMPRADO"))
        f = self.r("PUT", f"obras/projetos/{ref}", {"etapa": "EM INSTALAÇÃO"})
        self.assertEqual(f["projeto"]["status_projeto"], "EM ANDAMENTO")
        f = self.r("PUT", f"obras/projetos/{ref}", {"etapa": "HOMOLOGADO", "data_homologacao": "2026-11-20"})
        self.assertEqual((f["projeto"]["homologado"], f["projeto"]["data_homologacao"], f["projeto"]["status_projeto"]),
                         ("Sim", "2026-11-20", "EXECUTADO"))
        f = self.r("PUT", f"obras/projetos/{ref}", {"etapa": "EM HOMOLOGAÇÃO"})               # voltou: deixa de contar no bônus
        self.assertEqual((f["projeto"]["homologado"], f["projeto"]["data_homologacao"]), ("Não", None))

    def test_protocolo_de_homologacao_concluido_marca_o_projeto(self):
        v = self._venda("2026-11-05", 10000)
        p = self.r("POST", "obras/protocolos", {"tipo": "Homologação", "vinc_tab": "instalacao", "vinc_ref": v["destino_ref"]})
        self.assertEqual(len(p["checklist"]), 7)
        self.assertEqual(p["docs_pendentes"], 7)
        ck = p["checklist"]
        ck[0]["situacao"] = "aprovado"
        p = self.r("PUT", f"obras/protocolos/{p['id']}", {"checklist": ck, "status": "Concluído", "conclusao": "2026-11-25"})
        self.assertEqual(p["docs_pendentes"], 6)
        proj = self.con.execute("SELECT homologado, data_homologacao FROM instalacao WHERE id=?", (v["destino_ref"],)).fetchone()
        self.assertEqual(tuple(proj), ("Sim", "2026-11-25"))
        self.assertEqual(self.r("GET", f"obras/projetos/{v['destino_ref']}")["etapa"], "HOMOLOGADO")

    def test_instalacoes_prazos_e_status_do_projeto(self):
        v = self._venda("2026-11-05", 10000)
        s = self.r("POST", "obras/servicos", {"tipo": "instalacao_projeto", "vinc_tab": "instalacao", "vinc_ref": v["destino_ref"],
                                             "data_entrada": "2026-12-01"})
        self.assertEqual((s["prazo_limite"], s["status"], s["projeto"]), ("2026-12-22", "sem_programacao", v["id_projeto"]))
        self.assertEqual(self.r("GET", "obras/servicos")["projetos_sem_servico"], [])
        s = self.r("PUT", f"obras/servicos/{s['id']}", {"status": "concluida", "data_conclusao": "2026-12-04"})
        self.assertEqual((s["posvenda_prazo"], s["posvenda_pendente"]), ("2026-12-08", True))
        self.assertEqual(self.r("GET", f"obras/projetos/{v['destino_ref']}")["etapa"], "INSTALAÇÃO CONCLUÍDA")
        with self.assertRaises(self.ApiError):
            self.r("POST", "obras/servicos", {"tipo": "inventado"})


if __name__ == "__main__":
    unittest.main()
