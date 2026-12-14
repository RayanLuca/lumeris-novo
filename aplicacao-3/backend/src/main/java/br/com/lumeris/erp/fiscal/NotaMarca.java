package br.com.lumeris.erp.fiscal;

import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.doc.Pdf;
import br.com.lumeris.erp.doc.PdfRico;

import java.io.InputStream;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

import static br.com.lumeris.erp.base.Py.map;

/** nota_marca.py: visual da marca nas notas emitidas (DANFE e DANFSe). Logos em resources/marca. */
public final class NotaMarca {
    private NotaMarca() {}

    public static final String PRETO = "#0D0C0A", AMARELO = "#FBBF07", CINZA = "#76766D", BORDA = "#A3A197", PAPEL = "#F3F4F0";
    public static final Map<String, Map<String, Object>> MARCAS = Map.of(
            "LUMERIS", map("logo", "lumeris-logo.jpg", "nome", "Lumeris Engenharia"),
            "ILUMINAR", map("logo", "iluminar-logo.jpg", "nome", "Iluminar Engenharia"));
    static final Map<String, Object> CACHE = new ConcurrentHashMap<>();
    static final Object NADA = new Object();

    public static Map<String, Object> tema(Object empresa) {
        Map<String, Object> m = MARCAS.get(Py.s(empresa).toUpperCase());
        if (m == null) return null;
        String logo = (String) m.get("logo");
        Object img = CACHE.computeIfAbsent(logo, k -> {
            try (InputStream in = NotaMarca.class.getResourceAsStream("/marca/" + k)) {
                return in == null ? NADA : new PdfRico.Imagem(in.readAllBytes());
            } catch (Exception e) {
                return NADA;
            }
        });
        Map<String, Object> t = F.copia(m);
        t.put("imagem", img == NADA ? null : img);
        return t;
    }

    /** Página A4 retrato com a marca. */
    public static class PaginaMarca extends PdfRico.PaginaRica {
        public final Map<String, Object> tema;

        public PaginaMarca(Map<String, Object> marca) {
            super(Pdf.A4);
            this.tema = marca;
        }

        @Override
        public void ret(double x, double y, double w, double h, Double cinza, double linha) {
            if (cinza != null) caixa(x, y, w, h, PAPEL);
            if (linha != 0) {
                double[] c = PdfRico.rgb(BORDA);
                op(Py.fmt(c[0], 3) + " " + Py.fmt(c[1], 3) + " " + Py.fmt(c[2], 3) + " RG " + Py.fmt(Math.min(linha, 0.5), 2) + " w " + Py.fmt(x, 2) + " "
                        + Py.fmt(y(y + h), 2) + " " + Py.fmt(w, 2) + " " + Py.fmt(h, 2) + " re S 0 G");
            }
        }

        public void faixaTopo(double x, double w) {
            caixa(x, 8, w, 4, AMARELO);
        }

        public void logo(double x, double y, double w, double h) {
            Object img = tema.get("imagem");
            if (img instanceof PdfRico.Imagem i) imagem(i, x, y, w, h, false, null);
            else escrever(x + w / 2, y + h / 2 + 5, tema.get("nome"), 13, true, PRETO, "c", 0);
        }

        public void qrUrl(double x, double y, double lado, String url) {
            qr(x, y, lado, PdfRico.qr(url), PRETO);
            link(x, y, lado, lado, url);
        }

        public void destaque(double x, double y, double w, double h, String rotulo, String valor, double tam) {
            caixa(x, y, w, h, PRETO);
            escrever(x + 3, y + 7, rotulo.toUpperCase(), 5.2, false, "#FFFFFF", "e", w - 5);
            escrever(x + w - 4, y + h - 5, valor, tam, true, AMARELO, "d", w - 6);
        }

        public void rodape(double x, double w, String texto) {
            double y = Pdf.A4[1] - 11;
            caixa(x, y - 7, 18, 2, AMARELO);
            escrever(x + 22, y - 4.5, texto, 5.6, false, CINZA, "e", w - 24);
        }
    }

    public static String urlNfe(String chave) {
        return "https://www.nfe.fazenda.gov.br/portal/consultaRecaptcha.aspx?tipoConsulta=resumo&tipoConteudo=7PhJ+gAVw2g=&nfe=" + chave;
    }

    public static String urlNfse(String chave) {
        return "https://www.nfse.gov.br/ConsultaPublica/?tpc=1&chave=" + chave;
    }
}
