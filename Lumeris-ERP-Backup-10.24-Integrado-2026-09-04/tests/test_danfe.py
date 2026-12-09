"""PDF da nota (DANFE) gerado do XML – versão 3.64.0."""
import re
import unittest
import zlib  # noqa: F401  (o PDF é sem compressão; mantido para quem for inspecionar)

import test_core  # noqa: F401  (põe o backend no caminho)
import pessoas_casos as bc
from fiscal_casos import XML


class Danfe(unittest.TestCase):
    def test_pdf_valido_com_os_dados_da_nota(self):
        from lumeris import danfe
        n = danfe.ler_xml(XML)
        self.assertEqual(len(n["chave"]), 44)
        pdf = danfe.gerar(XML)
        self.assertTrue(pdf.startswith(b"%PDF-1.4") and pdf.rstrip().endswith(b"%%EOF"))
        self.assertIn(b"DANFE", pdf)
        self.assertIn(n["emit"]["nome"].encode("cp1252"), pdf)
        self.assertIn(danfe._chave_fmt(n["chave"]).encode(), pdf)
        # tabela xref aponta para o início de cada objeto
        xref = int(re.search(rb"startxref\n(\d+)", pdf).group(1))
        ofs = [int(x) for x in re.findall(rb"(\d{10}) 00000 n", pdf[xref:])]
        for i, o in enumerate(ofs, 1):
            self.assertTrue(pdf[o:].startswith(f"{i} 0 obj".encode()), i)
        self.assertNotIn(b"CANCELADA", pdf)
        self.assertIn(b"CANCELADA", danfe.gerar(XML, cancelada=True))

    def test_code128c(self):
        from lumeris import danfe
        b = danfe.code128c("1234")                 # start C + 12 + 34 + verificador + stop
        self.assertEqual(b[:6], "211232")
        self.assertEqual(b[-7:], "2331112")
        self.assertEqual(sum(map(int, b)), 11 * 4 + 13)
        self.assertEqual(b[6:12], danfe._C128[12])
        self.assertEqual(b[18:24], danfe._C128[(105 + 12 * 1 + 34 * 2) % 103])

    def test_muitos_itens_quebra_pagina(self):
        from lumeris import danfe
        det = re.search(r"<det .*?</det>", XML, re.S).group(0)
        xml = XML.replace(det, "".join(det.replace('nItem="1"', f'nItem="{k}"') for k in range(1, 61)))
        pdf = danfe.gerar(xml)
        self.assertGreaterEqual(int(re.search(rb"/Count (\d+)", pdf).group(1)), 2)
        self.assertIn(b"FOLHA 2/", pdf)

    def test_rota_pdf_da_recebida(self):
        from lumeris import db, fiscal, server
        antes = bc.ambiente_isolado()
        try:
            con = db.connect()
            db.init_db(con)
            import base64
            r = fiscal.importar_xml(con, "nota.xml", base64.b64encode(XML.encode()).decode())
            pdf, ctype, nome = server.route("GET", f"fiscal/recebidas/{r['id']}/pdf", {}, {}, con)
            self.assertEqual(ctype, "application/pdf")
            self.assertTrue(pdf.startswith(b"%PDF"))
            self.assertRegex(nome, r"^\d{4}-\d{2}-\d{2}_NF \d+_.+\.pdf$")
            con.close()
        finally:
            bc.restaurar(antes)


if __name__ == "__main__":
    unittest.main()
