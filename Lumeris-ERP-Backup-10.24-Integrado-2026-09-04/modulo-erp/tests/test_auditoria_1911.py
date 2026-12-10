"""Auditoria de segurança de 19/11/2026: um teste por achado corrigido (falhava antes da correção, passa depois)."""
import json
import unittest

from test_core import novo_banco  # noqa: E402  (prepara o banco temporário)
from lumeris import banco, contas, db, estoque, server, trilha, util  # noqa: E402


def R(con, m, p, b=None, papel="admin"):
    return server.route(m, p, {}, b or {}, con, papel)


class M1NumerosInfinitos(unittest.TestCase):
    """M1: "inf"/"nan" não são números (custo médio infinito quebrava estoque e DRE do projeto)."""

    def setUp(self):
        self.con = novo_banco()

    def tearDown(self):
        self.con.close()

    def test_num_recusa_inf_e_nan(self):
        for v in ("inf", "-inf", "nan", "Infinity", "1e999", float("inf"), float("nan")):
            self.assertEqual(util.num(v), 0.0, v)
            self.assertIsNone(util.num_or_none(v), v)
        self.assertEqual(util.num("12,5"), 12.5)

    def test_operador_nao_envenena_custo_medio(self):
        iid = R(self.con, "POST", "estoque/itens", {"nome": "Cabo M1", "unidade": "m"}, "operador")["id"]
        R(self.con, "POST", "estoque/entradas", {"item_id": iid, "qtd": 10, "preco_unit": 5, "data": "2026-11-10"}, "operador")
        R(self.con, "POST", "estoque/entradas", {"item_id": iid, "qtd": 1, "preco_unit": "inf", "data": "2026-11-10"}, "operador")
        with self.assertRaises(Exception):
            R(self.con, "POST", "estoque/entradas", {"item_id": iid, "qtd": "inf", "preco_unit": 5, "data": "2026-11-10"}, "operador")
        it = [i for i in estoque.itens(self.con) if i["id"] == iid][0]
        self.assertTrue(it["custo_medio"] < 10, it["custo_medio"])

    def test_json_com_infinity_recusado(self):
        with self.assertRaises(json.JSONDecodeError):
            json.loads('{"valor": Infinity}', parse_constant=server._sem_infinito)


class A1Trilha(unittest.TestCase):
    """A1: conta paga/conciliada com valor travado e trilha de alterações que só acrescenta."""

    def setUp(self):
        self.con = novo_banco()
        self.cid = R(self.con, "POST", "custos", {"descricao": "Pago", "valor": 100, "vencimento": "2026-10-05", "empresa": "LUMERIS",
                                                  "ano": 2026, "mes": 10})["id"]
        contas.baixar(self.con, "custo", self.cid, None, "2026-10-05")

    def tearDown(self):
        self.con.close()

    def test_valor_de_conta_paga_travado_nas_duas_rotas(self):
        with self.assertRaises(server.ApiError):
            R(self.con, "POST", "contas/editar", {"origem": "custo", "ref": self.cid, "valor": 1})
        with self.assertRaises(server.ApiError):
            R(self.con, "PUT", f"custos/{self.cid}", {"valor": 1})
        self.assertEqual(self.con.execute("SELECT valor FROM custos WHERE id=?", (self.cid,)).fetchone()[0], 100.0)
        R(self.con, "PUT", f"custos/{self.cid}", {"observacao": "pode"})   # o resto continua editável

    def test_trilha_registra_quem_e_antes_depois(self):
        tok = trilha.QUEM.set(("master", "192.168.0.9"))
        try:
            contas.baixar(self.con, "custo", self.cid, None, "")
            R(self.con, "POST", "contas/editar", {"origem": "custo", "ref": self.cid, "valor": 90})
            R(self.con, "DELETE", f"custos/{self.cid}")
        finally:
            trilha.QUEM.reset(tok)
        t = trilha.listar(self.con)
        acoes = [(x["acao"], x["papel"], x["ip"]) for x in t[:3]]
        self.assertEqual(acoes, [("excluir", "master", "192.168.0.9"), ("alterar", "master", "192.168.0.9"),
                                 ("desfazer baixa", "master", "192.168.0.9")])
        self.assertEqual((t[1]["antes"]["valor"], t[1]["depois"]["valor"]), (100.0, 90.0))
        self.assertEqual(t[0]["antes"]["descricao"], "Pago")

    def test_trilha_nao_se_altera_nem_se_apaga(self):
        if db.eh_postgres(self.con):
            self.skipTest("trava por gatilho só no SQLite")
        with self.assertRaises(db.Error):
            self.con.execute("UPDATE trilha SET papel='x'")
        self.con.rollback()
        with self.assertRaises(db.Error):
            self.con.execute("DELETE FROM trilha")
        self.con.rollback()

    def test_ajuste_de_saldo_fica_na_trilha(self):
        conta = banco.listar_contas(self.con)[0]
        banco.ajustar_saldo(self.con, conta["id"], 1234.5)
        t = trilha.listar(self.con, tabela="contas_fin")
        self.assertEqual(t[0]["depois"], {"saldo": 1234.5})

    def test_operador_nao_ve_trilha(self):
        from lumeris import acesso
        self.assertFalse(acesso.pode("operador", "GET", "trilha"))
        self.assertTrue(acesso.pode("master", "GET", "trilha"))


class M2PrecoDaFilaPeloXml(unittest.TestCase):
    """M2: nota da fila entra no estoque pelo valor do XML, não pelo preço que a tela mandar."""

    def setUp(self):
        import datetime as dt
        from test_estoque_fin import XML
        from lumeris import estoque_fin as fin, fiscal
        self.fin, self.hoje = fin, dt.date(2026, 11, 11)
        self.con = novo_banco()
        for t in ("estoque_nf", "estoque_nf_mapa", "fiscal_recebidas", "fiscal_eventos", "estoque_liberacoes"):
            self.con.execute(f"DELETE FROM {t}")
        self.con.commit()
        self.cabo = estoque.salvar_item(self.con, {"nome": "CABO 6MM PRETO", "categoria": "CABOS"})
        self.rid = fiscal.salvar_xml_recebido(self.con, XML, "xml", "ILUMINAR")["id"]
        fiscal.enviar_estoque(self.con, self.rid)
        self.nota = fin.ler_recebida(self.con, self.rid, hoje=self.hoje)

    def tearDown(self):
        self.con.close()

    def linhas(self, forjar=False):
        out = []
        for i, l in enumerate(self.nota["itens"]):
            ln = {"descricao": l["descricao"], "qtd_nf": l["qtd"], "qtd": l["qtd"], "qtd_recebida": l["qtd"],
                  "custo_total": l["custo_total"] * (100 if forjar else 1), "acao": "item" if i == 0 else "fora"}
            if i == 0:
                ln["item_id"] = self.cabo
                if forjar:
                    ln["preco_unit"] = 99999
            out.append(ln)
        return out

    def test_preco_forjado_e_ignorado(self):
        corpo = {"recebida_id": self.rid, "fornecedor": "Condex", "data": "2026-11-11", "empresa": "ILUMINAR",
                 "total_nota": 1, "linhas": self.linhas(forjar=True), "conta": {"modo": "nenhuma"}}
        self.fin.registrar_nf(self.con, corpo, hoje=self.hoje)
        ct = self.con.execute("SELECT SUM(qtd*preco_unit) FROM estoque_entradas WHERE item_id=?", (self.cabo,)).fetchone()[0]
        self.assertAlmostEqual(ct, self.nota["itens"][0]["custo_total"], places=1)

    def test_linhas_que_nao_batem_com_o_xml(self):
        corpo = {"recebida_id": self.rid, "fornecedor": "Condex", "data": "2026-11-11", "empresa": "ILUMINAR",
                 "linhas": self.linhas()[:1], "conta": {"modo": "nenhuma"}}
        with self.assertRaises(ValueError):
            self.fin.registrar_nf(self.con, corpo, hoje=self.hoje)


class B1Webhook(unittest.TestCase):
    """B1: segredo cifrado no banco, repetição pelo id do evento e histórico sem dados pessoais."""

    def setUp(self):
        from lumeris import fiscal, segredo
        if not segredo.disponivel():
            self.skipTest("cifra do Windows")
        self.f = fiscal
        self.con = novo_banco()
        for t in ("fiscal_integracoes", "fiscal_webhook_recebidos", "fiscal_eventos"):
            self.con.execute(f"DELETE FROM {t}")
        self.con.execute("INSERT INTO fiscal_integracoes (empresa, servico, provedor, webhook_segredo, ativo) "
                         "VALUES ('ILUMINAR','nfse','focus','segredo-antigo-texto',0)")
        self.con.commit()

    def tearDown(self):
        self.con.close()

    def test_segredo_antigo_e_cifrado_e_continua_valendo(self):
        from lumeris.fiscal_cadastros import cifrar_segredos_webhook
        self.assertEqual(cifrar_segredos_webhook(self.con), 1)
        guardado = self.con.execute("SELECT webhook_segredo FROM fiscal_integracoes").fetchone()[0]
        self.assertTrue(guardado.startswith("dpapi:") and "segredo-antigo" not in guardado)
        self.assertEqual(self.f.registrar_webhook(self.con, "nfse", "segredo-antigo-texto", b'{"status": "ok"}'), {"ok": True})
        with self.assertRaises(ValueError):
            self.f.registrar_webhook(self.con, "nfse", "segredo-ãção", b"{}")      # não-ASCII: recusado, sem erro interno

    def test_mesmo_evento_com_horario_diferente_vale_uma_vez(self):
        a = self.f.registrar_webhook(self.con, "nfse", "segredo-antigo-texto", b'{"event_id": "E1", "status": "autorizado", "enviado": "10:00"}')
        b = self.f.registrar_webhook(self.con, "nfse", "segredo-antigo-texto", b'{"event_id": "E1", "status": "autorizado", "enviado": "10:05"}')
        self.assertEqual((a, b), ({"ok": True}, {"ok": True, "repetido": True}))

    def test_historico_sem_cpf(self):
        self.f.registrar_webhook(self.con, "nfse", "segredo-antigo-texto",
                                 json.dumps({"status": "autorizado", "tomador": {"cpf": "12345678909"}, "cpf": "12345678909"}).encode())
        desc = self.con.execute("SELECT descricao FROM fiscal_eventos WHERE tipo='webhook'").fetchone()[0]
        self.assertIn("autorizado", desc)
        self.assertNotIn("12345678909", desc)


class SaldoTransferencia(unittest.TestCase):
    """25/11/2026: transferência conciliada antes de o extrato da outra conta chegar move o saldo das DUAS contas; quando o
    extrato chega, a linha do banco ocupa o lugar do espelho (sem duplicar)."""

    def setUp(self):
        from lumeris import banco_importacao as bi
        self.bi = bi
        self.con = novo_banco()
        self.con.execute("UPDATE contas_fin SET saldo_inicial=0"); self.con.commit()
        cs = {c["nome"]: c["id"] for c in banco.listar_contas(self.con)}
        corr = [c for c in banco.listar_contas(self.con) if c["tipo"] == "Conta corrente"]
        self.a, self.b = corr[0]["id"], corr[1]["id"]

    def tearDown(self):
        self.con.close()

    def saldo(self, cid):
        return next(c["saldo"] for c in banco.listar_contas(self.con) if c["id"] == cid)

    def test_saldo_das_duas_contas_anda_e_extrato_nao_duplica(self):
        self.bi.gravar_linhas(self.con, self.a, "x", [{"data": "2026-11-24", "descricao": "PIX RECEBIDO", "valor": 40000.0}])
        mid = self.con.execute("SELECT id FROM extrato_mov WHERE conta_id=?", (self.a,)).fetchone()[0]
        r = banco.transferencia(self.con, mid, self.b)
        self.assertTrue(r["espelho"])
        self.assertEqual((self.saldo(self.a), self.saldo(self.b)), (40000.0, -40000.0))
        self.bi.gravar_linhas(self.con, self.b, "x", [{"data": "2026-11-25", "descricao": "PIX ENVIADO", "valor": -40000.0}])
        self.assertEqual(self.saldo(self.b), -40000.0)                       # não duplicou
        linhas = self.con.execute("SELECT descricao, manual FROM extrato_mov WHERE conta_id=?", (self.b,)).fetchall()
        self.assertEqual([tuple(x) for x in linhas], [("PIX ENVIADO", 0)])
        self.assertEqual(self.con.execute("SELECT COUNT(*) FROM conc_link WHERE origem='transferencia' AND ref LIKE 'conta:%'").fetchone()[0], 0)

    def test_orfas_antigas_viram_par_ou_espelho(self):
        self.bi.gravar_linhas(self.con, self.a, "x", [{"data": "2026-11-24", "descricao": "PIX ENVIADO", "valor": -500.0}])
        self.bi.gravar_linhas(self.con, self.b, "x", [{"data": "2026-11-24", "descricao": "PIX RECEBIDO", "valor": 500.0}])
        ma = self.con.execute("SELECT id FROM extrato_mov WHERE conta_id=?", (self.a,)).fetchone()[0]
        mb = self.con.execute("SELECT id FROM extrato_mov WHERE conta_id=?", (self.b,)).fetchone()[0]
        for m, outra in ((ma, self.b), (mb, self.a)):                         # como as versões antigas gravavam
            self.con.execute("INSERT INTO conc_link (mov_id, origem, ref, n, valor, baixa_previa, criado_em) VALUES (?,?,?,0,500,0,'x')",
                             (m, "transferencia", f"conta:{outra}"))
        self.con.commit()
        r = banco.ligar_transferencias_orfas(self.con)
        self.assertEqual((r["pares"], r["espelhos"]), (1, 0))
        refs = dict(self.con.execute("SELECT mov_id, ref FROM conc_link WHERE origem='transferencia'").fetchall())
        self.assertEqual(refs, {ma: str(mb), mb: str(ma)})


if __name__ == "__main__":
    unittest.main()
