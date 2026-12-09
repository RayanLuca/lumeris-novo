"""Auditoria 02/12/2026 (o que a tela recebe): M1 configuração fiscal só para o master, B1 sem caminho do disco."""
import unittest

import test_core  # noqa: F401  (põe o backend no caminho)


class SemCaminhos(unittest.TestCase):
    def test_caminhos_viram_sim_nao(self):
        from lumeris import server
        res = {"notas": [{"id": 1, "xml_path": r"C:\Users\Fulano\Drive\nota.xml", "pdf_path": None, "numero": "10"}],
               "certificado": {"arquivo": r"C:\Users\Fulano\dados\fiscal\certificados\iluminar.pfx", "titular": "X"},
               "erros": [{"arquivo": "nota 12.xml", "erro": "inválida"}], "banco_api": {"pfx_path": "/home/x/c.pfx"}}
        r = server._sem_caminhos(res)
        self.assertEqual((r["notas"][0]["xml_path"], r["notas"][0]["pdf_path"], r["notas"][0]["numero"]), (True, False, "10"))
        self.assertEqual(r["certificado"]["arquivo"], "iluminar.pfx")
        self.assertEqual(r["erros"][0]["arquivo"], "nota 12.xml")               # nome de arquivo comum continua
        self.assertIs(r["banco_api"]["pfx_path"], True)
        self.assertNotIn("Fulano", str(r))


class FiscalSoMaster(unittest.TestCase):
    def setUp(self):
        from lumeris import acesso_usuarios as au
        self.au = au
        self.u = {"id": 9, "tipo": "operacional", "abas": ["fiscal", "fiscal_emitidas"], "usuario": "t", "nome": "T"}

    def test_painel_sem_configuracao(self):
        res = {"empresas": [{"empresa": "ILUMINAR", "regime": "real",
                             "certificado": {"arquivo": "iluminar.pfx", "titular": "ILUMINAR", "cnpj": "1", "valido_ate": "2027-01-01",
                                             "dias_para_vencer": 30, "situacao": "ok", "emissor": "AC"},
                             "integracoes": {"nfse": {"servico": "nfse", "provedor": "dsf", "ambiente": "producao", "ativo": 1,
                                                      "webhook_segredo": "••••abcd", "token_cifrado": "x", "config": {"a": 1}}}}]}
        r = self.au.filtrar_resposta(self.u, "fiscal/painel", res)
        e = r["empresas"][0]
        self.assertEqual(set(e["certificado"]), {"titular", "valido_ate", "dias_para_vencer", "situacao"})
        self.assertEqual(set(e["integracoes"]["nfse"]), {"servico", "provedor", "ambiente", "ativo"})
        master = dict(self.u, tipo="master")
        self.assertIn("arquivo", self.au.filtrar_resposta(master, "fiscal/painel", res)["empresas"][0]["certificado"])

    def test_modelos_sem_configuracao(self):
        res = {"modelos": [{"id": 1}], "certificados": {"ILUMINAR": {}}, "integracoes": [], "empresas": {}}
        self.assertEqual(self.au.filtrar_resposta(self.u, "fiscal/config/modelo", res), {"modelos": [{"id": 1}]})
        self.assertEqual(self.au.filtrar_resposta(self.u, "fiscal/config/modelo/3", res), {"modelos": [{"id": 1}]})


class DreDoProjetoPorAba(unittest.TestCase):
    def test_cada_aba_so_os_seus_projetos(self):
        from lumeris import acesso_usuarios as au
        ok = au.projeto_dre_ok
        self.assertFalse(ok(["seguro"], "projeto-dre", {"tab": "instalacao", "id": "3"}))          # R1: Seguro não lê instalação
        self.assertFalse(ok(["seguro"], "export/projeto-dre.xlsx", {"tab": "manutencao"}))
        self.assertFalse(ok(["instalacao"], "projeto-dre", {"tab": "manutencao"}))
        self.assertFalse(ok(["instalacao"], "projeto-dre", {}))
        self.assertTrue(ok(["instalacao"], "projeto-dre", {"tab": "instalacao"}))
        self.assertTrue(ok(["projeto360"], "projeto-dre", {"tab": "manutencao"}))
        self.assertTrue(ok(["financeiro"], "export/projeto-dre.xlsx", {"tab": "continua"}))
        self.assertTrue(ok(["seguro"], "instalacao", {"tab": "x"}))                                 # outras rotas: sem efeito


if __name__ == "__main__":
    unittest.main()
