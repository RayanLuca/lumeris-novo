"""ERP único (7/12/2026): CRM -> venda -> Financeiro. O vendedor registra a venda e o servidor grava o projeto na tabela
certa, o cliente em fiscal_tomadores e as parcelas em Contas a receber; o comercial não consegue marcar nada como recebido
nem abrir as tabelas do Financeiro."""
import unittest

import test_core  # noqa: F401  (põe o backend no caminho)
import pessoas_casos as bc


class VendaNoFinanceiro(unittest.TestCase):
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

    def _oport(self, **kw):
        d = {"cliente_nome": "Cliente Teste", "cpf_cnpj": "123.456.789-09", "tipo": "instalacao", "empresa": "LUMERIS",
             "vendedor": "Vendedor Teste", "modulos": 12, "valor_estimado": 30000}
        d.update(kw)
        return self.r("POST", "crm/oportunidades", d)

    def test_venda_instalacao_vai_para_projeto_cliente_e_parcelas(self):
        o = self._oport()
        self.assertEqual(o["etapa"], "LEAD")
        v = self.r("POST", f"crm/oportunidades/{o['id']}/vender", {
            "valor": 30000, "data": "2026-12-07",
            "parcelas": [{"tipo": "entrada", "valor": 10000, "data_prevista": "2026-12-10", "forma": "PIX",
                          "baixa_data": "2026-12-10"},                       # tentativa de marcar recebido: ignorada
                         {"tipo": "parcela", "valor": 20000, "data_prevista": "2027-01-10", "forma": "Boleto"}]})
        self.assertEqual(v["destino_tab"], "instalacao")
        p = dict(self.con.execute("SELECT * FROM instalacao WHERE id=?", (v["destino_ref"],)).fetchone())
        self.assertEqual((p["cliente"], p["venda_valor"], p["vendedor"], p["modulos"], p["empresa"]),
                         ("Cliente Teste", 30000, "Vendedor Teste", 12, "LUMERIS"))
        self.assertEqual(p["status_projeto"], "A INICIAR")
        tom = self.con.execute("SELECT * FROM fiscal_tomadores WHERE id=?", (p["cliente_id"],)).fetchone()
        self.assertEqual(tom["cpf_cnpj"], "12345678909")
        parc = [dict(x) for x in self.con.execute("SELECT * FROM contas_parcelas WHERE origem='instalacao' AND ref=? ORDER BY n",
                                                  (str(p["id"]),))]
        self.assertEqual([x["valor"] for x in parc], [10000, 20000])
        self.assertTrue(all(x["baixa_data"] is None for x in parc), "venda nunca chega como recebida")
        o2 = self.r("GET", f"crm/oportunidades/{o['id']}")
        self.assertEqual((o2["etapa"], o2["venda_id"]), ("GANHO", v["id"]))
        trilha = self.con.execute("SELECT * FROM trilha WHERE tabela='vendas'").fetchall()
        self.assertEqual(len(trilha), 1)

    def test_venda_so_uma_vez(self):
        o = self._oport()
        self.r("POST", f"crm/oportunidades/{o['id']}/vender", {"valor": 1000})
        with self.assertRaises(self.ApiError):
            self.r("POST", f"crm/oportunidades/{o['id']}/vender", {"valor": 1000})
        self.assertEqual(self.con.execute("SELECT COUNT(*) FROM instalacao").fetchone()[0], 1)

    def test_parcelas_precisam_fechar_e_nada_fica_pela_metade(self):
        o = self._oport()
        with self.assertRaises(self.ApiError):
            self.r("POST", f"crm/oportunidades/{o['id']}/vender",
                   {"valor": 5000, "parcelas": [{"valor": 4000, "data_prevista": "2026-12-20"}]})
        self.assertEqual(self.con.execute("SELECT COUNT(*) FROM instalacao").fetchone()[0], 0)
        self.assertEqual(self.con.execute("SELECT COUNT(*) FROM vendas").fetchone()[0], 0)

    def test_tipos_vao_para_a_tabela_certa(self):
        for tipo, tab in (("manutencao", "manutencao"), ("seguro", "seguros"), ("monitoramento", "seguros"),
                          ("preventiva", "preventiva")):
            o = self._oport(tipo=tipo)
            v = self.r("POST", f"crm/oportunidades/{o['id']}/vender",
                       {"valor": 1200, "parcelas": [{"valor": 100, "data_prevista": "2027-01-05"}] * 12})
            self.assertEqual(v["destino_tab"], tab, tipo)
        nums = sorted(r[0][:3] for r in self.con.execute("SELECT numero FROM seguros"))
        self.assertEqual(nums, ["IMS", "ISS"])
        self.assertEqual(self.con.execute("SELECT COUNT(*) FROM continua").fetchone()[0], 12, "preventiva gera os boletos")

    def test_ganho_nao_se_muda_pela_tela(self):
        o = self._oport()
        with self.assertRaises(self.ApiError):
            self.r("PUT", f"crm/oportunidades/{o['id']}", {"etapa": "GANHO"})
        with self.assertRaises(self.ApiError):
            self.r("PUT", f"crm/oportunidades/{o['id']}", {"etapa": "PERDIDO"})     # sem motivo
        self.r("POST", f"crm/oportunidades/{o['id']}/vender", {"valor": 1000})
        with self.assertRaises(self.ApiError):
            self.r("PUT", f"crm/oportunidades/{o['id']}", {"valor_estimado": 1})
        with self.assertRaises(self.ApiError):
            self.r("DELETE", f"crm/oportunidades/{o['id']}")

    def test_obras_protocolos_avisos_e_ranking(self):
        o = self._oport()
        v = self.r("POST", f"crm/oportunidades/{o['id']}/vender", {"valor": 8000, "data": "2026-12-01"})
        painel = self.r("GET", "obras/painel", q={"setor": "kit"})
        self.assertEqual(painel[0]["coluna"], "AGUARDANDO COMPRA")
        self.r("PUT", "obras/status", {"vinc_tab": "instalacao", "vinc_ref": v["destino_ref"], "setor": "kit", "etapa": "COMPRADO"})
        self.assertEqual(self.r("GET", "obras/painel", q={"setor": "kit"})[0]["coluna"], "COMPRADO")
        pr = self.r("POST", "obras/protocolos", {"vinc_tab": "instalacao", "vinc_ref": v["destino_ref"],
                                                  "tipo": "Homologação concessionária", "prazo": "2026-01-01"})
        lst = self.r("GET", "obras/protocolos")
        self.assertTrue(lst[0]["atrasado"])
        self.r("PUT", f"obras/protocolos/{pr['id']}", {"status": "APROVADO"})        # status antigo vira o do oficial
        self.assertEqual(self.r("GET", "obras/protocolos")[0]["status"], "Projeto aprovado")
        self.r("POST", f"crm/oportunidades/{o['id']}/pedir-financeiro", {"texto": "Conferir condição"})
        av = self.r("GET", "avisos")
        self.assertEqual(av[0]["setor"], "FINANCEIRO")
        rk = self.r("GET", "crm/ranking", q={"ano": "2026"})
        self.assertEqual((rk[0]["vendedor"], rk[0]["valor"]), ("Vendedor Teste", 8000))


class NumeracaoClienteAnexos(VendaNoFinanceiro):
    """7/12/2026: OP 0001-MM-AA; na venda o ID do projeto (IE/MN/MP 0001-MM-AA, ISS/IMS-001-MM-AAAA) com o mês e o ano em
    que a OP foi aberta, continuando do maior número já usado no ano (inclusive os antigos LE/IEV/LEV) e zerando no ano novo."""

    def _op_em(self, criado, **kw):
        o = self._oport(**kw)
        self.con.execute("UPDATE crm_oportunidades SET criado_em=? WHERE id=?", (criado, o["id"]))
        self.con.commit()
        return o

    def test_numero_da_op_e_id_do_projeto(self):
        from lumeris import vendas_crm
        o = self._oport()
        self.assertRegex(o["numero"], r"^OP \d{4}-\d{2}-\d{2}$")
        self.assertEqual(o["numero"][3:7], "0001")
        self.assertEqual(self._oport()["numero"][3:7], "0002")
        # IDs antigos do ano: a sequência continua do maior (sigla antiga também conta), outro ano não interfere
        self.con.executemany("INSERT INTO instalacao (id_projeto, cliente) VALUES (?, 'x')",
                             [("LE 1351-11-26",), ("IEV 0166-11-26",), ("IE 9999-05-25",)])
        self.con.execute("INSERT INTO seguros (numero, cliente) VALUES ('ISS-067-11-2026 - IEV 0223-08-26', 'x')")
        self.con.commit()
        a = self._op_em("2026-04-15T10:00:00")
        v = self.r("POST", f"crm/oportunidades/{a['id']}/vender", {"valor": 1000, "data": "2026-12-07"})
        self.assertEqual(v["id_projeto"], "IE 1352-04-26", "mês/ano da OP, número seguinte ao maior do ano")
        p = self.con.execute("SELECT id_projeto FROM instalacao WHERE id=?", (v["destino_ref"],)).fetchone()
        self.assertEqual(p[0], "IE 1352-04-26")
        b = self._op_em("2027-01-03T09:00:00")
        v = self.r("POST", f"crm/oportunidades/{b['id']}/vender", {"valor": 1000})
        self.assertEqual(v["id_projeto"], "IE 0001-01-27", "zera no ano novo")
        esperado = {"manutencao": "MN 0001-12-26", "preventiva": "MP 0001-12-26", "seguro": "ISS-068-12-2026",
                    "monitoramento": "IMS-001-12-2026"}
        for tipo, cod in esperado.items():
            c = self._op_em("2026-12-01T08:00:00", tipo=tipo)
            v = self.r("POST", f"crm/oportunidades/{c['id']}/vender",
                       {"valor": 1200, "parcelas": [{"valor": 100, "data_prevista": "2027-01-05"}] * 12})
            self.assertEqual(v["id_projeto"], cod, tipo)
        self.assertEqual(vendas_crm.montar_id(self.con, "MP", "2026-12-20"), "MP 0002-12-26", "boletos da MP não repetem")

    def test_cliente_sempre_do_cadastro(self):
        o = self._oport(cpf_cnpj="")
        tom = self.con.execute("SELECT nome FROM fiscal_tomadores WHERE id=?", (o["cliente_id"],)).fetchone()
        self.assertEqual(tom["nome"], "Cliente Teste", "cliente novo entra no cadastro só com o nome")
        self.con.execute("UPDATE fiscal_tomadores SET nome='Nome Corrigido' WHERE id=?", (o["cliente_id"],))
        self.con.commit()
        o2 = self._oport(cliente_id=o["cliente_id"], cliente_nome="Qualquer")
        self.assertEqual((o2["cliente_id"], o2["cliente_nome"]), (o["cliente_id"], "Nome Corrigido"))
        o3 = self.r("PUT", f"crm/oportunidades/{o2['id']}", {"cliente_nome": "Trocado na mão"})
        self.assertEqual(o3["cliente_nome"], "Nome Corrigido", "o nome vem do cadastro")
        with self.assertRaises(self.ApiError):
            self._oport(cliente_id=99999)
        with self.assertRaises(self.ApiError):
            self.r("POST", "crm/oportunidades", {"tipo": "instalacao"})

    def test_anexos_ajuda_e_simulacao(self):
        import base64
        o = self._oport()
        self.assertEqual(o["checklist"], {"conta_energia": False, "simulacao": False, "proposta": False})
        pdf = "data:application/pdf;base64," + base64.b64encode(b"%PDF-1.4 conta").decode()
        a = self.r("POST", f"crm/oportunidades/{o['id']}/anexos", {"categoria": "conta_energia", "nome": "../../conta.pdf", "base64": pdf})
        with self.assertRaises(self.ApiError):         # extensão de PDF com conteúdo de outra coisa
            self.r("POST", f"crm/oportunidades/{o['id']}/anexos", {"categoria": "foto", "nome": "x.pdf",
                                                                    "base64": base64.b64encode(b"MZ...").decode()})
        with self.assertRaises(self.ApiError):
            self.r("POST", f"crm/oportunidades/{o['id']}/anexos", {"categoria": "foto", "nome": "x.exe", "base64": pdf})
        lst = self.r("GET", f"crm/oportunidades/{o['id']}/anexos")
        self.assertEqual((len(lst), lst[0]["nome"]), (1, "conta.pdf"))
        dados, ctype, nome = self.r("GET", f"crm/anexos/{a['id']}")
        self.assertEqual((dados[:4], ctype), (b"%PDF", "application/pdf"))
        self.r("POST", f"crm/oportunidades/{o['id']}/atividades", {"descricao": "Ligar", "data": "2020-01-01"})
        self.con.execute("INSERT INTO precificacoes (cliente, empresa, status, oportunidade_id) VALUES ('c','LUMERIS','FECHADO',?)", (o["id"],))
        self.con.commit()
        g = self.r("GET", f"crm/oportunidades/{o['id']}")
        self.assertEqual(g["checklist"], {"conta_energia": True, "simulacao": True, "proposta": False})
        self.assertTrue(g["atrasada"])
        self.assertEqual(g["proxima_acao"], "Ligar")
        v = self.r("POST", f"crm/oportunidades/{o['id']}/vender", {"valor": 1000})
        self.assertEqual(self.con.execute("SELECT projeto_id FROM precificacoes").fetchone()[0], v["destino_ref"],
                         "a simulação fechada passa a comparar com o projeto")
        self.r("DELETE", f"crm/anexos/{a['id']}")
        self.assertEqual(self.r("GET", f"crm/oportunidades/{o['id']}/anexos"), [])


class VendedorDono(VendaNoFinanceiro):
    def test_vendedor_com_login_so_lanca_no_proprio_nome(self):
        from lumeris import server, trilha
        tk = trilha.AUTOR.set("Vendedor Logado")
        try:
            o = server.route("POST", "crm/oportunidades", {}, {"cliente_nome": "X", "vendedor": "Outro"}, self.con, "operador")
            self.assertEqual(o["vendedor"], "Vendedor Logado")
            server.route("PUT", f"crm/oportunidades/{o['id']}", {}, {"vendedor": "Outro"}, self.con, "operador")
            v = server.route("POST", f"crm/oportunidades/{o['id']}/vender", {}, {"valor": 100, "vendedor": "Outro"}, self.con, "operador")
            self.assertEqual(v["vendedor"], "Vendedor Logado")
            o2 = server.route("POST", "crm/oportunidades", {}, {"cliente_nome": "Y", "vendedor": "Vendedor B"}, self.con, "master")
            self.assertEqual(o2["vendedor"], "Vendedor B", "gestão lança por qualquer vendedor")
        finally:
            trilha.AUTOR.reset(tk)


class AcessoDoComercial(unittest.TestCase):
    def test_aba_crm_nao_abre_o_financeiro(self):
        from lumeris.acesso_usuarios import pode_operacional
        ab = ["crm"]
        self.assertTrue(pode_operacional(ab, "POST", "crm/oportunidades/3/vender", {}))
        self.assertTrue(pode_operacional(ab, "GET", "crm/opcoes"))
        self.assertTrue(pode_operacional(ab, "POST", "crm/oportunidades/3/anexos", {}))
        self.assertTrue(pode_operacional(ab, "GET", "crm/anexos/3"))
        for m, p in (("GET", "instalacao"), ("PUT", "instalacao/1"), ("POST", "forma-pagamento/instalacao/1"),
                     ("GET", "contas"), ("POST", "contas/baixar"), ("GET", "banco/contas"), ("PUT", "obras/status"),
                     ("GET", "precificacao"), ("POST", "crm/anexos/3")):
            self.assertFalse(pode_operacional(ab, m, p, {}), f"{m} {p}")

    def test_vendas_so_le(self):
        from lumeris.acesso_usuarios import pode_operacional
        self.assertTrue(pode_operacional(["vendas"], "GET", "crm/vendas"))
        self.assertFalse(pode_operacional(["vendas"], "POST", "crm/oportunidades/1/vender", {}))


class _ComLogins(VendaNoFinanceiro):
    """Base: quatro logins (master, dois vendedores e o gestor Caio)."""

    def setUp(self):
        super().setUp()
        import json
        self.ids = {}
        for nome, tipo, abas in (("Chefe Master", "master", []), ("Ana Vendas", "operacional", ["crm", "vendas"]),
                                 ("Beto Vendas", "operacional", ["crm", "vendas"]), ("Caio Gerente", "operacional", ["crm", "vendas"])):
            self.ids[nome] = self.con.execute("INSERT INTO acesso_usuarios (usuario, nome, tipo, abas, senha_hash, trocar_senha) VALUES (?,?,?,?,?,0)",
                                              (nome.lower().replace(" ", "."), nome, tipo, json.dumps(abas), "x")).lastrowid
        # Caio é gestor de área (quadro de acessos): a equipe dele é Ana e Beto
        self.con.execute("UPDATE acesso_usuarios SET gestor=1, equipe_mais=? WHERE id=?",
                         (json.dumps([self.ids["Ana Vendas"], self.ids["Beto Vendas"]]), self.ids["Caio Gerente"]))
        self.con.commit()

    def como(self, nome):
        """Põe o login como o servidor põe a cada pedido (acesso_usuarios.contexto: nível, equipe, funções)."""
        from lumeris import acesso_usuarios, trilha
        u = acesso_usuarios._linha(self.con.execute("SELECT * FROM acesso_usuarios WHERE nome=?", (nome,)).fetchone())
        papel = "master" if u["tipo"] == "master" else "operador"
        tok = (trilha.USUARIO.set(acesso_usuarios.contexto(self.con, u)), trilha.AUTOR.set(u["nome"]))
        self.addCleanup(lambda: (trilha.USUARIO.reset(tok[0]), trilha.AUTOR.reset(tok[1])))
        return papel


class AgendaPorLoginERanking(_ComLogins):
    """8/12/2026: agenda de cada login, trava da agenda de todos, tarefa do CRM na agenda do responsável, sino,
    linha do tempo da OP e vendas/ranking em que o vendedor vê só o dele."""

    def test_agenda_de_cada_login_e_trava(self):
        import datetime as dt
        from lumeris import agenda, trilha
        dia = (dt.date.today() + dt.timedelta(days=10)).isoformat()
        tok = trilha.USUARIO.set({"id": self.ids["Ana Vendas"], "nome": "Ana Vendas", "tipo": "operacional", "abas": ["crm"]})
        try:
            iid = agenda.salvar_item(self.con, {"titulo": "Visitar cliente", "rec": "unica", "data": dia, "dono_id": self.ids["Beto Vendas"]})
            self.assertEqual(self.con.execute("SELECT dono_id FROM agenda_itens WHERE id=?", (iid,)).fetchone()[0], self.ids["Ana Vendas"],
                             "operacional cria só na própria agenda")
            with self.assertRaises(PermissionError):
                agenda.salvar_item(self.con, {"titulo": "Reunião", "rec": "unica", "data": dia, "bloqueio": 1})
        finally:
            trilha.USUARIO.reset(tok)
        tok = trilha.USUARIO.set({"id": self.ids["Beto Vendas"], "nome": "Beto Vendas", "tipo": "operacional", "abas": ["crm"]})
        try:
            p = agenda.periodo(self.con, dia, dia, ver="todos")              # pedir "todos" não vale para quem não é chefe
            self.assertEqual([o for o in p["ocorrencias"] if o["ref"] == iid], [])
            with self.assertRaises(PermissionError):
                agenda.excluir_item(self.con, iid)
        finally:
            trilha.USUARIO.reset(tok)
        tok = trilha.USUARIO.set({"id": self.ids["Chefe Master"], "nome": "Chefe Master", "tipo": "master", "abas": []})
        try:
            self.assertEqual(len([o for o in agenda.periodo(self.con, dia, dia, ver="todos")["ocorrencias"] if o["ref"] == iid]), 1)
            self.assertEqual(len([o for o in agenda.periodo(self.con, dia, dia, ver=str(self.ids["Ana Vendas"]))["ocorrencias"] if o["ref"] == iid]), 1)
            tid = agenda.salvar_item(self.con, {"titulo": "Reunião geral", "rec": "unica", "data": dia, "bloqueio": 1, "hora_ini": "14:00", "hora_fim": "16:00"})
        finally:
            trilha.USUARIO.reset(tok)
        tok = trilha.USUARIO.set({"id": self.ids["Beto Vendas"], "nome": "Beto Vendas", "tipo": "operacional", "abas": ["crm"]})
        try:
            p = agenda.periodo(self.con, dia, dia)
            self.assertTrue(any(o.get("bloqueio") and o["ref"] == tid for o in p["ocorrencias"]), "a trava aparece para todos")
            with self.assertRaises(ValueError):
                agenda.salvar_item(self.con, {"titulo": "Ligar", "rec": "unica", "data": dia, "hora_ini": "15:00", "hora_fim": "15:30"})
            agenda.salvar_item(self.con, {"titulo": "Ligar cedo", "rec": "unica", "data": dia, "hora_ini": "10:00", "hora_fim": "10:30"})
            with self.assertRaises(ValueError):
                agenda.marcar(self.con, {"tipo": "cal", "ref": tid, "data": dia})
        finally:
            trilha.USUARIO.reset(tok)

    def test_tarefa_do_crm_vai_para_a_agenda_do_responsavel(self):
        import datetime as dt
        from lumeris import agenda, server, trilha
        hoje = dt.date.today().isoformat()
        papel = self.como("Ana Vendas")
        o = server.route("POST", "crm/oportunidades", {}, {"cliente_nome": "Cliente Agenda", "tipo": "instalacao"}, self.con, papel)
        self.assertEqual(o["vendedor"], "Ana Vendas")
        server.route("POST", f"crm/oportunidades/{o['id']}/atividades", {}, {"tipo": "WhatsApp", "descricao": "Primeiro contato", "data": hoje}, self.con, papel)
        t = server.route("POST", f"crm/oportunidades/{o['id']}/atividades", {}, {"tipo": "Tarefa", "tarefa": True, "descricao": "Ligar para fechar",
                                                                               "data": hoje, "hora": "09:30", "responsavel_id": self.ids["Beto Vendas"]}, self.con, papel)
        self.assertEqual(t["responsavel_id"], self.ids["Ana Vendas"], "operacional não passa a tarefa para outro login")
        av = agenda.avisos(self.con)
        self.assertEqual([x["ref"] for x in av["tarefas"] if x["tipo"] == "crm"], [t["id"]])
        tok = trilha.USUARIO.set({"id": self.ids["Beto Vendas"], "nome": "Beto Vendas", "tipo": "operacional", "abas": ["crm"]})
        try:
            self.assertEqual([x for x in agenda.avisos(self.con)["tarefas"] if x["tipo"] == "crm"], [])
            with self.assertRaises(PermissionError):
                agenda.marcar(self.con, {"tipo": "crm", "ref": t["id"], "data": hoje})
        finally:
            trilha.USUARIO.reset(tok)
        agenda.marcar(self.con, {"tipo": "crm", "ref": t["id"], "data": hoje, "feito": True})      # concluir na agenda conclui na OP
        self.assertIsNotNone(self.con.execute("SELECT feito_em FROM crm_atividades WHERE id=?", (t["id"],)).fetchone()[0])
        server.route("PUT", f"crm/oportunidades/{o['id']}", {}, {"etapa": "PROPOSTA"}, self.con, papel)
        server.route("POST", f"crm/oportunidades/{o['id']}/pedir-financeiro", {}, {"texto": "Pode parcelar em 10x?"}, self.con, papel)
        linha = server.route("GET", f"crm/oportunidades/{o['id']}/linha", {}, None, self.con, papel)
        tipos = [e["tipo"] for e in linha["eventos"]]
        for esperado in ("WhatsApp", "Tarefa", "Etapa", "Pedido ao financeiro", "Abertura"):
            self.assertIn(esperado, tipos)
        self.assertEqual(linha["abertas"], [])

    def test_trava_impede_tarefa_do_crm_no_horario(self):
        import datetime as dt
        from lumeris import agenda, server, trilha
        dia = (dt.date.today() + dt.timedelta(days=3)).isoformat()
        tok = trilha.USUARIO.set({"id": self.ids["Chefe Master"], "nome": "Chefe Master", "tipo": "master", "abas": []})
        try:
            agenda.salvar_item(self.con, {"titulo": "Treinamento", "rec": "unica", "data": dia, "bloqueio": 1})      # dia inteiro
        finally:
            trilha.USUARIO.reset(tok)
        papel = self.como("Ana Vendas")
        o = server.route("POST", "crm/oportunidades", {}, {"cliente_nome": "Cliente Trava", "tipo": "seguro"}, self.con, papel)
        with self.assertRaises(server.ApiError):
            server.route("POST", f"crm/oportunidades/{o['id']}/atividades", {}, {"tipo": "Tarefa", "descricao": "Ligar", "data": dia}, self.con, papel)

    def test_vendedor_ve_so_o_dele_e_gerente_ve_todos(self):
        from lumeris import server, trilha
        for nome, valor in (("Ana Vendas", 30000), ("Beto Vendas", 50000)):
            tok = trilha.USUARIO.set({"id": self.ids[nome], "nome": nome, "tipo": "operacional", "abas": ["crm", "vendas"]})
            tok2 = trilha.AUTOR.set(nome)                                    # o servidor põe os dois a cada pedido
            try:
                o = server.route("POST", "crm/oportunidades", {}, {"cliente_nome": f"Cliente de {nome}", "tipo": "instalacao"}, self.con, "operador")
                server.route("POST", f"crm/oportunidades/{o['id']}/vender", {}, {"valor": valor, "data": "2026-12-05"}, self.con, "operador")
            finally:
                trilha.AUTOR.reset(tok2)
                trilha.USUARIO.reset(tok)
        papel = self.como("Ana Vendas")
        rk = server.route("GET", "crm/ranking", {"ano": "2026"}, None, self.con, papel)
        self.assertEqual([(r["vendedor"], r["posicao"], r["de"]) for r in rk], [("Ana Vendas", 2, 2)])
        vs = server.route("GET", "crm/vendas", {"ano": "2026"}, None, self.con, papel)
        self.assertEqual({v["vendedor"] for v in vs}, {"Ana Vendas"})
        self.assertTrue(vs[0]["op_numero"].startswith("OP "))
        self.assertTrue(vs[0]["codigo"].startswith("IE "))
        papel = self.como("Caio Gerente")                                   # gestor de área: vê a equipe
        rk = server.route("GET", "crm/ranking", {"ano": "2026"}, None, self.con, papel)
        self.assertEqual([r["vendedor"] for r in rk], ["Beto Vendas", "Ana Vendas"])
        self.assertEqual(rk[0]["ganhas"], 1)
        self.assertEqual(len(server.route("GET", "crm/oportunidades", {}, None, self.con, papel)), 2)

    def test_vendedor_da_lista_de_logins(self):
        from lumeris import server
        papel = self.como("Chefe Master")
        op = server.route("GET", "crm/opcoes", {}, None, self.con, papel)
        for n in ("Chefe Master", "Ana Vendas", "Beto Vendas"):
            self.assertIn(n, op["vendedores"])
        with self.assertRaises(server.ApiError):
            server.route("POST", "crm/oportunidades", {}, {"cliente_nome": "X", "tipo": "instalacao", "vendedor": "Fulano Inventado"}, self.con, papel)
        o = server.route("POST", "crm/oportunidades", {}, {"cliente_nome": "X", "tipo": "instalacao", "vendedor": "ana vendas"}, self.con, papel)
        self.assertEqual(o["vendedor"], "Ana Vendas")

    def test_funil_so_com_as_ops_do_vendedor(self):
        import datetime as dt
        from lumeris import server, trilha
        hoje = dt.date.today().isoformat()
        papel = self.como("Ana Vendas")
        oa = server.route("POST", "crm/oportunidades", {}, {"cliente_nome": "Cliente da Ana", "tipo": "instalacao"}, self.con, papel)
        papel = self.como("Beto Vendas")
        ob = server.route("POST", "crm/oportunidades", {}, {"cliente_nome": "Cliente do Beto", "tipo": "instalacao"}, self.con, papel)
        self.assertEqual([r["id"] for r in server.route("GET", "crm/oportunidades", {}, None, self.con, papel)], [ob["id"]])
        for metodo, rota in (("GET", f"crm/oportunidades/{oa['id']}"), ("GET", f"crm/oportunidades/{oa['id']}/linha"),
                             ("PUT", f"crm/oportunidades/{oa['id']}"), ("POST", f"crm/oportunidades/{oa['id']}/atividades")):
            with self.assertRaises(server.ApiError) as cm:
                server.route(metodo, rota, {}, {"etapa": "PROPOSTA", "tipo": "Nota", "descricao": "x"}, self.con, papel)
            self.assertEqual(cm.exception.status, 403, rota)
        papel = self.como("Chefe Master")                                    # o chefe vê todas e passa uma tarefa da OP da Ana ao Beto
        self.assertEqual(len(server.route("GET", "crm/oportunidades", {}, None, self.con, papel)), 2)
        t = server.route("POST", f"crm/oportunidades/{oa['id']}/atividades", {}, {"tipo": "Tarefa", "descricao": "Visita técnica", "data": hoje,
                                                                                "responsavel_id": self.ids["Beto Vendas"]}, self.con, papel)
        papel = self.como("Beto Vendas")                                     # com tarefa dele, a OP da Ana aparece para ele
        self.assertEqual({r["id"] for r in server.route("GET", "crm/oportunidades", {}, None, self.con, papel)}, {oa["id"], ob["id"]})
        server.route("PUT", f"crm/atividades/{t['id']}", {}, {"feito": True}, self.con, papel)


class QuadroDeAcessos(_ComLogins):
    """8/12/2026: níveis (acesso total, gestor de área, colaborador), equipe pela área do RH com acréscimos e retiradas,
    aba só para ver, funções especiais e modelos prontos."""

    def _func(self, nome, area):
        return self.con.execute("INSERT INTO funcionarios (nome, area, ativo) VALUES (?,?,1)", (nome, area)).lastrowid

    def test_gestor_pela_area_com_acrescimo_e_retirada(self):
        from lumeris import server
        f1, f2, f3, fg = self._func("Dora Comercial", "Comercial"), self._func("Edu Comercial", "COMERCIAL"), self._func("Fabi Obra", "OBRA"), \
            self._func("Gil Gerente", "Comercial")
        self.con.commit()
        ids = {}
        for nome, fid in (("Dora Comercial", f1), ("Edu Comercial", f2), ("Fabi Obra", f3), ("Gil Gerente", fg)):
            ids[nome] = server.route("POST", "acesso/usuarios", {}, {"func_id": fid, "nivel": "colaborador", "abas": ["crm"]}, self.con, "admin")["id"]
        server.route("PUT", f"acesso/usuarios/{ids['Gil Gerente']}", {}, {"nivel": "gestor", "areas": ["Comercial"],
                                                                         "equipe_menos": [ids["Edu Comercial"]], "equipe_mais": [ids["Fabi Obra"]]}, self.con, "admin")
        d = server.route("GET", "acesso/usuarios", {}, None, self.con, "admin")
        gil = next(u for u in d["usuarios"] if u["id"] == ids["Gil Gerente"])
        self.assertEqual(gil["nivel"], "gestor")
        self.assertEqual(set(gil["equipe"]), {"Dora Comercial", "Fabi Obra"})
        self.assertIn("Comercial", d["areas"])
        self.assertTrue(any(p["nome"] == "Vendedor" for p in d["perfis"]))
        self.assertNotIn("vendas_equipe", [a["chave"] for a in d["abas"]])
        self.assertIn("campo", [a["chave"] for a in d["abas"]])
        # o gestor só põe na equipe quem é colaborador ou gestor (não o master)
        with self.assertRaises(server.ApiError):
            server.route("PUT", f"acesso/usuarios/{ids['Gil Gerente']}", {}, {"equipe_mais": [self.ids["Chefe Master"]]}, self.con, "admin")
        # só o computador principal dá acesso total
        with self.assertRaises(server.ApiError):
            server.route("PUT", f"acesso/usuarios/{ids['Dora Comercial']}", {}, {"nivel": "total"}, self.con, "master")

    def test_gestor_mexe_na_agenda_da_equipe_e_nao_na_dos_outros(self):
        import datetime as dt
        from lumeris import agenda, server
        dia = (dt.date.today() + dt.timedelta(days=12)).isoformat()
        papel = self.como("Caio Gerente")
        iid = agenda.salvar_item(self.con, {"titulo": "Visita com a Ana", "rec": "unica", "data": dia, "dono_id": self.ids["Ana Vendas"]})
        self.assertEqual(self.con.execute("SELECT dono_id FROM agenda_itens WHERE id=?", (iid,)).fetchone()[0], self.ids["Ana Vendas"])
        with self.assertRaises(PermissionError):
            agenda.salvar_item(self.con, {"titulo": "Do chefe", "rec": "unica", "data": dia, "dono_id": self.ids["Chefe Master"]})
        with self.assertRaises(PermissionError):
            agenda.salvar_item(self.con, {"titulo": "Reunião", "rec": "unica", "data": dia, "bloqueio": 1})
        p = agenda.periodo(self.con, dia, dia, ver="todos")
        self.assertEqual([o["ref"] for o in p["ocorrencias"] if o["tipo"] == "cal"], [iid])
        self.assertEqual({x["nome"] for x in p["pessoas"]}, {"Ana Vendas", "Beto Vendas", "Caio Gerente"})
        self.assertFalse(p["pode_travar"])
        o = server.route("POST", "crm/oportunidades", {}, {"cliente_nome": "Cliente do Caio", "tipo": "instalacao", "vendedor": "Beto Vendas"}, self.con, papel)
        self.assertEqual(o["vendedor"], "Beto Vendas", "o gestor lança pela equipe")
        with self.assertRaises(server.ApiError):
            server.route("POST", "crm/oportunidades", {}, {"cliente_nome": "X", "tipo": "instalacao", "vendedor": "Chefe Master"}, self.con, papel)
        t = server.route("POST", f"crm/oportunidades/{o['id']}/atividades", {}, {"tipo": "Tarefa", "descricao": "Ligar", "data": dia,
                                                                                "responsavel_id": self.ids["Ana Vendas"]}, self.con, papel)
        self.assertEqual(t["responsavel_id"], self.ids["Ana Vendas"])
        # a função especial libera travar a agenda sem dar acesso total
        self.con.execute("UPDATE acesso_usuarios SET funcoes=? WHERE id=?", ('["travar_agenda"]', self.ids["Beto Vendas"]))
        self.con.commit()
        self.como("Beto Vendas")
        agenda.salvar_item(self.con, {"titulo": "Treinamento", "rec": "unica", "data": dia, "bloqueio": 1, "hora_ini": "08:00", "hora_fim": "09:00"})

    def test_aba_so_para_ver_e_funcao_de_salario(self):
        from lumeris import acesso_usuarios as au
        self.assertTrue(au.pode_operacional(["pagar"], "GET", "contas", None, None, ["pagar"]))
        self.assertFalse(au.pode_operacional(["crm"], "POST", "crm/oportunidades", {}, None, ["crm"]))
        self.assertTrue(au.pode_operacional(["crm"], "POST", "crm/oportunidades", {}, None, []))
        self.assertTrue(au.pode_operacional(["crm"], "PUT", "params", {"ano": 2026}, None, ["crm"]), "o ano do topo vale para quem só vê")
        self.assertEqual(au.papel_rotas({"tipo": "operacional", "abas": ["pagar"], "abas_ver": ["pagar"]}), "operador")
        u = {"tipo": "operacional", "abas": ["presenca"], "funcoes": []}
        res = {"funcionarios": [{"nome": "X", "salario": 3000}]}
        self.assertNotIn("salario", au.filtrar_resposta(u, "pessoas/presenca", {**res, "funcionarios": [dict(res["funcionarios"][0])]})["funcionarios"][0])
        u["funcoes"] = ["ver_salarios"]
        self.assertIn("salario", au.filtrar_resposta(u, "pessoas/presenca", {**res, "funcionarios": [dict(res["funcionarios"][0])]})["funcionarios"][0])

    def test_modelo_pronto(self):
        from lumeris import server
        r = server.route("POST", "acesso/perfis", {}, {"nome": "Comprador", "abas": ["estoque", "pagar"], "abas_ver": ["pagar"]}, self.con, "master")
        m = next(p for p in r["perfis"] if p["nome"] == "Comprador")
        self.assertEqual((m["abas"], m["abas_ver"]), (["pagar", "estoque"], ["pagar"]))
        with self.assertRaises(server.ApiError):
            server.route("POST", "acesso/perfis", {}, {"nome": "comprador", "abas": []}, self.con, "master")
        with self.assertRaises(server.ApiError):
            server.route("POST", "acesso/perfis", {}, {"nome": "Errado", "abas": ["nao_existe"]}, self.con, "master")
        with self.assertRaises(server.ApiError):
            server.route("GET", "acesso/perfis", {}, None, self.con, "operador")
        server.route("DELETE", f"acesso/perfis/{m['id']}", {}, None, self.con, "master")


if __name__ == "__main__":
    unittest.main()
