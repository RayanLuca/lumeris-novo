"""Itaú pela API (7/12/2026): certificado dinâmico, extrato/saldo e boleto com Pix — com o banco simulado."""
import datetime as dt
import json
import unittest
from pathlib import Path

import test_core  # noqa: F401  (backend no caminho, banco temporário)
from lumeris import acesso_usuarios, banco_api, banco_boleto_pdf, banco_itau, db, segredo

HOJE = dt.date(2026, 12, 7)
CB = "34191" + "0000" + "0000150000" + "1090000000126870994216000"        # 44 dígitos (banco, moeda, DV, fator, valor, livre)
assert len(CB) == 44


class ApiItau(unittest.TestCase):
    def setUp(self):
        self.con = db.connect(); db.init_db(self.con)
        self.con.execute("INSERT INTO contas_fin (nome, tipo, banco, empresa, saldo_inicial, ativa) VALUES ('Itau Teste','Conta corrente','BANCO ITAÚ','LUMERIS',0,1)")
        self.cid = self.con.execute("SELECT max(id) FROM contas_fin").fetchone()[0]
        self.con.execute("INSERT INTO fiscal_tomadores (nome, cpf_cnpj, dados, atualizado_em) VALUES (?,?,?,?)",
                         ("Cliente Boleto Teste", "12345678000199", json.dumps({"cep": "18010000", "logradouro": "Rua A", "numero": "10",
                                                                                "bairro": "Centro", "municipio": "Sorocaba", "uf": "SP"}), "2026-12-07"))
        self.con.execute("INSERT INTO lancamentos (tipo, vencimento, valor, fornecedor_cliente, categoria, observacao, empresa) VALUES "
                         "('Receber','2026-12-20',1500,'Cliente Boleto Teste','Serviços','Serviço avulso teste','LUMERIS')")
        self.lid = self.con.execute("SELECT max(id) FROM lancamentos").fetchone()[0]
        self.con.commit()
        banco_itau._TOKENS.clear()
        self.chamadas = []
        self.situacao = "Em Aberto"

    def tearDown(self):
        for t in ("banco_cred", "banco_cobranca", "banco_boletos", "banco_api", "banco_saldo", "extrato_mov", "extrato_import"):
            self.con.execute(f"DELETE FROM {t} WHERE conta_id=?", (self.cid,))
        self.con.execute("DELETE FROM contas_fin WHERE id=?", (self.cid,))
        self.con.execute("DELETE FROM lancamentos WHERE id=?", (self.lid,))
        self.con.execute("DELETE FROM fiscal_tomadores WHERE nome='Cliente Boleto Teste'")
        self.con.commit()

    # ------------------------------------------------------------ banco simulado
    def banco(self, metodo, url, corpo, cab):
        self.chamadas.append((metodo, url, corpo, cab))
        if url == banco_itau.URLS["token"]:
            self.assertIn("grant_type=client_credentials", corpo)
            return 200, json.dumps({"access_token": "TK", "expires_in": 300})
        self.assertEqual(cab["Authorization"], "Bearer TK")
        self.assertTrue(cab["x-itau-apikey"])
        if "/statements/" in url:
            return 200, json.dumps({"data": [{"events": [
                {"date": "2026-12-04", "amount": 1500.0, "credit_debit_type": "CREDITO", "description": "BOLETO RECEBIDO"},
                {"date": "2026-12-05", "amount": {"value": 89.9, "currency": "BRL"}, "credit_debit_type": "DEBITO", "description": "TARIFA"}]}],
                "pagination": {"total_pages": 1}})
        if url.endswith("/balances"):
            return 200, json.dumps({"data": [{"available_amount": 12345.67}]})
        if url == banco_itau.URLS["boleto_emitir"] and metodo == "POST":
            self.corpo_boleto = json.loads(corpo)
            return 200, json.dumps({"data": {"dado_boleto": {"dados_individuais_boleto": [{
                "numero_nosso_numero": "00000001", "codigo_barras": CB, "numero_linha_digitavel": "3419" + "1" * 43}]},
                "dados_qrcode": {"emv": "00020101021226870014br.gov.bcb.pix2565qrpix.itau.com.br/x5204000053039865802BR6304ABCD", "txid": "TX1"}}})
        if url.startswith(banco_itau.URLS["boleto_consultar"]):
            ind = {"situacao_geral_boleto": self.situacao}
            pg = [{"data_inclusao_pagamento": "2026-12-15", "valor_pago_total_cobranca": "1500.00"}] if self.situacao == "Paga" else []
            return 200, json.dumps({"data": [{"dado_boleto": {"dados_individuais_boleto": [ind], "pagamentos_cobranca": pg}}]})
        if url.endswith("/baixa") and metodo == "PATCH":
            return 204, ""
        return 404, "{}"

    def preparar(self):
        banco_itau.salvar_cobranca(self.con, self.cid, {"agencia": "2687", "conta": "99421-6", "chave_pix": "59320089000116",
                                                        "multa_pct": "2", "juros_mes_pct": "1"})
        for s in ("extrato", "cobranca"):
            self.con.execute("INSERT INTO banco_cred (conta_id, servico, client_id, segredo_cifrado, pfx_path, pfx_senha_cifrada) VALUES (?,?,?,?,?,?)",
                             (self.cid, s, "cli-" + s, segredo.proteger("seg"), "x.pfx", segredo.proteger("s")))
        self.con.commit()

    # ------------------------------------------------------------ testes
    def test_ativar_certificado_dinamico(self):
        def gerar_csr(assunto, chave):
            self.assertTrue(assunto.startswith("CN=cli-123, OU="))
            Path(chave).write_text("-----BEGIN PRIVATE KEY-----\nAAA\n-----END PRIVATE KEY-----\n")
            return "-----BEGIN CERTIFICATE REQUEST-----\nBBB\n-----END CERTIFICATE REQUEST-----\n"

        class Resp:
            def __init__(s, t): s.t = t
            def __enter__(s): return s
            def __exit__(s, *a): return False
            def read(s): return s.t.encode()

        def abrir(req):
            self.assertEqual(req.get_header("Authorization"), "Bearer TOKEN7D")
            self.assertIn(b"CERTIFICATE REQUEST", req.data)
            return Resp("Secret: s3cr3t-XYZ\n\n-----BEGIN CERTIFICATE-----\nCCC\n-----END CERTIFICATE-----\n")
        got = {}

        def para_pfx(crt, key, destino, senha):
            got.update(crt=crt, key=key)
            return {"titular": "cli-123", "valido_ate": "2027-12-07"}
        r = banco_itau.ativar(self.con, self.cid, "cobranca", " cli-123 ", "TOKEN7D", abrir=abrir, gerar_csr=gerar_csr, para_pfx=para_pfx)
        self.assertTrue(r["cobranca"]["ativa"])
        self.assertEqual(r["cobranca"]["valido_ate"], "2027-12-07")
        self.assertIn(b"BEGIN PRIVATE KEY", got["key"])
        cif = self.con.execute("SELECT segredo_cifrado FROM banco_cred WHERE conta_id=? AND servico='cobranca'", (self.cid,)).fetchone()[0]
        self.assertEqual(segredo.abrir(cif), "s3cr3t-XYZ")
        self.assertNotIn("s3cr3t", json.dumps(banco_api.integracao(self.con, self.cid)))      # a tela nunca recebe o segredo

    def test_extrato_e_saldo(self):
        self.preparar()
        self.con.execute("INSERT INTO banco_api (conta_id, banco, ambiente, ativo) VALUES (?,?,?,1)", (self.cid, "itau", "producao"))
        r = banco_api.sincronizar(self.con, self.cid, hoje=HOJE, executar=self.banco)
        self.assertEqual((r["lidas"], r["novas"], r["saldo"]), (2, 2, 12345.67))
        vals = sorted(x[0] for x in self.con.execute("SELECT valor FROM extrato_mov WHERE conta_id=?", (self.cid,)))
        self.assertEqual(vals, [-89.9, 1500.0])
        url = [u for m, u, c, h in self.chamadas if "/statements/" in u][0]
        self.assertIn("/statements/268700994216?", url)                     # agência + conta (7) + dígito
        self.assertEqual(banco_api.sincronizar(self.con, self.cid, hoje=HOJE, executar=self.banco)["novas"], 0)

    def test_boleto_emitir_pagar_e_pdf(self):
        self.preparar()
        b = banco_itau.emitir(self.con, "lancamento", self.lid, 0, hoje=HOJE, executar=self.banco)
        self.assertEqual((b["situacao"], b["nosso_numero"], b["txid"]), ("emitido", "00000001", "TX1"))
        c = self.corpo_boleto
        self.assertEqual(c["beneficiario"]["id_beneficiario"], "268700994216")
        self.assertEqual(c["dado_boleto"]["descricao_instrumento_cobranca"], "boleto_pix")
        self.assertEqual(c["dado_boleto"]["valor_total_titulo"], "00000000000150000")
        self.assertEqual(c["dado_boleto"]["dados_individuais_boleto"][0]["data_vencimento"], "2026-12-20")
        self.assertEqual(c["dado_boleto"]["pagador"]["pessoa"]["tipo_pessoa"]["numero_cadastro_nacional_pessoa_juridica"], "12345678000199")
        self.assertEqual(c["dado_boleto"]["multa"]["percentual_multa"], "000000200000")
        # o mesmo título não ganha um segundo boleto enquanto o primeiro estiver ativo
        with self.assertRaises(ValueError):
            banco_itau.emitir(self.con, "lancamento", self.lid, 0, hoje=HOJE, executar=self.banco)
        pdf = banco_boleto_pdf.gerar(self.con, b["id"])
        self.assertTrue(pdf.startswith(b"%PDF"))
        # ainda em aberto: nada muda; pago: baixa a conta a receber com a data do banco
        self.assertEqual(banco_itau.consultar(self.con, b["id"], executar=self.banco)["situacao"], "emitido")
        self.situacao = "Paga"
        self.assertEqual(banco_itau.atualizar_boletos(self.con, executar=self.banco)["pagos"], 1)
        self.assertEqual(self.con.execute("SELECT baixa_data FROM lancamentos WHERE id=?", (self.lid,)).fetchone()[0], "2026-12-15")
        self.assertEqual(banco_itau.boleto(self.con, b["id"])["valor_pago"], 1500.0)
        with self.assertRaises(ValueError):
            banco_itau.cancelar(self.con, b["id"], executar=self.banco)                   # pago não cancela

    def test_cancelar_libera_novo_boleto_e_erro_nao_trava(self):
        self.preparar()
        b = banco_itau.emitir(self.con, "lancamento", self.lid, 0, hoje=HOJE, executar=self.banco)
        self.assertEqual(banco_itau.cancelar(self.con, b["id"], executar=self.banco)["situacao"], "baixado")
        with self.assertRaises(ValueError):                                              # o banco recusa: fica "erro" e libera o título
            banco_itau.emitir(self.con, "lancamento", self.lid, 0, hoje=HOJE,
                              executar=lambda m, u, c, h: (200, '{"access_token":"TK"}') if "token" in u else (422, '{"mensagem":"pagador invalido"}'))
        b2 = banco_itau.emitir(self.con, "lancamento", self.lid, 0, hoje=HOJE, executar=self.banco)
        self.assertEqual(b2["nosso_numero"], "00000003")

    def test_cadastro_incompleto_e_vencimento_passado(self):
        self.preparar()
        with self.assertRaises(ValueError) as e:
            banco_itau.emitir(self.con, "lancamento", self.lid, 0, vencimento="2026-12-01", hoje=HOJE, executar=self.banco)
        self.assertIn("vencimento", str(e.exception).lower())
        self.con.execute("UPDATE fiscal_tomadores SET dados='{}' WHERE nome='Cliente Boleto Teste'")
        self.con.commit()
        with self.assertRaises(ValueError) as e:
            banco_itau.emitir(self.con, "lancamento", self.lid, 0, hoje=HOJE, executar=self.banco)
        self.assertIn("CEP", str(e.exception))

    def test_codigo_de_barras_e_acesso(self):
        self.assertEqual(len(banco_boleto_pdf.larguras_i25(CB)), 4 + 22 * 10 + 3)
        self.assertTrue(acesso_usuarios.pode_operacional(["receber"], "GET", "contas/boleto/3.pdf"))
        self.assertFalse(acesso_usuarios.pode_operacional(["pagar"], "GET", "contas/boleto/3.pdf"))
        self.assertFalse(acesso_usuarios.pode_operacional(["conciliacao"], "PUT", f"banco/contas/{self.cid}/api"))


if __name__ == "__main__":
    unittest.main()
