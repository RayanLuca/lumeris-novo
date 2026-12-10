"""Travas contra erro na emissão (versão 3.63.0): nota parecida (mesma empresa, cliente e valor em 60 dias), projeto já
com nota e projeto de outra empresa. As duas primeiras pedem "Sei que é outra nota" (confirmado=True); a última bloqueia."""
import unittest

import test_core  # noqa: F401  (põe o backend no caminho)
import pessoas_casos as bc

TOM = {"nome": "Cliente X", "cpf_cnpj": "11.444.777/0001-61", "logradouro": "Rua A", "numero": "1", "bairro": "B",
       "cep": "18000000", "cod_municipio": "3552205", "uf": "SP", "municipio": "Sorocaba"}


class TravasFiscal(unittest.TestCase):
    def setUp(self):
        from lumeris import db, fiscal, server, tables
        self.antes = bc.ambiente_isolado()
        self.con = db.connect()
        db.init_db(self.con)
        self.f, self.s, self.t = fiscal, server, tables
        m = next(x for x in fiscal.modelos(self.con) if x["tipo"] == "NFSE" and x["empresa"] == "ILUMINAR")
        self.nota = {"empresa": "ILUMINAR", "tipo": "NFSE", "tomador": dict(TOM),
                     "servico": {"descricao": "Serviço", "valor": 1000, "fiscal": m["dados"], "modelo_id": m["id"]}}

    def tearDown(self):
        self.con.close()
        bc.restaurar(self.antes)

    def com(self, **kw):
        return {**self.nota, **kw}

    def valor(self, v):
        return {**self.nota["servico"], "valor": v}

    def test_duplicidade_pede_confirmacao(self):
        self.assertEqual(self.f.validar(self.con, self.nota)["confirmar"], [])
        a = self.f.salvar_nota(self.con, self.nota)
        self.assertEqual(self.f.validar(self.con, self.nota)["confirmar"], [])        # rascunho não conta
        self.f.emitir(self.con, a)                                                    # vira "pronta"
        b = self.f.salvar_nota(self.con, self.nota)
        v = self.f.validar(self.con, self.f.nota(self.con, b))
        self.assertTrue(v["pode_emitir"])
        self.assertEqual(len(v["confirmar"]), 1)
        self.assertIn("Possível duplicidade", v["confirmar"][0])
        self.assertIn("R$ 1.000,00).", v["confirmar"][0])
        self.assertIn(v["confirmar"][0], v["avisos"])
        with self.assertRaisesRegex(ValueError, "Confira antes de emitir"):
            self.f.emitir(self.con, b)
        self.assertEqual(self.f.nota(self.con, b)["status"], "rascunho")               # não saiu
        self.assertEqual(self.f.emitir(self.con, b, True)["status"], "pronta")       # confirmado: sai
        # a própria nota, outro valor, outro cliente, outra empresa ou nota cancelada não contam
        self.assertEqual(self.f.validar(self.con, self.com(id=a))["confirmar"][0].count("duplicidade"), 1)   # só a b
        self.assertEqual(self.f.validar(self.con, self.com(servico=self.valor(999)))["confirmar"], [])
        self.assertEqual(self.f.validar(self.con, self.com(tomador={**TOM, "cpf_cnpj": "529.982.247-25"}))["confirmar"], [])
        self.con.execute("UPDATE fiscal_notas SET status='cancelada'")
        self.con.commit()
        self.assertEqual(self.f.validar(self.con, self.nota)["confirmar"], [])

    def test_projeto_de_outra_empresa_bloqueia(self):
        pid = self.t.insert(self.con, "instalacao", {"id_projeto": "P1", "cliente": "C", "empresa": "LUMERIS"})
        v = self.f.validar(self.con, self.com(vinc_tab="instalacao", vinc_ref=pid))
        self.assertFalse(v["pode_emitir"])
        self.assertTrue(any("é da Lumeris, mas a nota está saindo pela Iluminar" in e for e in v["erros"]))

    def test_projeto_ja_com_nota_pede_confirmacao(self):
        pid = self.t.insert(self.con, "instalacao", {"id_projeto": "P2", "cliente": "C", "empresa": "ILUMINAR"})
        a = self.f.salvar_nota(self.con, self.com(vinc_tab="instalacao", vinc_ref=pid))
        self.f.emitir(self.con, a)
        v = self.f.validar(self.con, self.com(vinc_tab="instalacao", vinc_ref=pid, servico=self.valor(500)))
        self.assertTrue(v["pode_emitir"])
        self.assertEqual(len(v["confirmar"]), 1)
        self.assertIn("Este projeto já tem nota", v["confirmar"][0])

    def test_rota_emitir_recebe_confirmado(self):
        a = self.f.salvar_nota(self.con, self.nota)
        self.f.emitir(self.con, a)
        b = self.f.salvar_nota(self.con, self.nota)
        with self.assertRaises(self.s.ApiError) as e:
            self.s.route("POST", f"fiscal/notas/{b}/emitir", {}, {}, self.con)
        self.assertIn("Confira antes de emitir", str(e.exception))
        r = self.s.route("POST", f"fiscal/notas/{b}/emitir", {}, {"confirmado": True}, self.con)
        self.assertEqual(r["status"], "pronta")


if __name__ == "__main__":
    unittest.main()
