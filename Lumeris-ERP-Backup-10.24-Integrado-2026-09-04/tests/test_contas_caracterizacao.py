"""Caracterização do bloco Contas a pagar e a receber (antes da divisão do contas.py em arquivos, 16/11/2026): cada operação de
contas_casos.py responde com a mesma forma (tipo, chaves ou erro). Se um caso mudar de propósito, regenere com
LUMERIS_GRAVAR_CONTAS=1."""
import json
import os
import unittest
from pathlib import Path

import test_core  # noqa: F401,E402  (põe o backend no caminho)
import contas_casos as bc  # noqa: E402
from fiscal_casos import forma  # noqa: E402

ARQ = Path(__file__).with_name("contas_formas.json")


class CaracterizacaoContas(unittest.TestCase):
    def test_mesma_forma_em_todas_as_operacoes(self):
        atual = [[nome, forma(r)] for nome, r in bc.rodar()]
        if os.environ.get("LUMERIS_GRAVAR_CONTAS") == "1" or not ARQ.exists():
            ARQ.write_text(json.dumps(atual, ensure_ascii=False, indent=1), encoding="utf-8")
            self.skipTest(f"referência gravada em {ARQ.name}")
        esperado = json.loads(ARQ.read_text(encoding="utf-8"))
        self.assertEqual([n for n, _ in atual], [n for n, _ in esperado], "a lista de casos mudou: regenere a referência")
        for (nome, f), (_, e) in zip(atual, esperado):
            with self.subTest(caso=nome):
                self.assertEqual(f, e)




if __name__ == "__main__":
    unittest.main()


