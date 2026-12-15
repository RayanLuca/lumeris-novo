package br.com.lumeris.erp.doc;

import java.io.ByteArrayOutputStream;
import java.nio.charset.Charset;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Escritor de PDF mínimo, sem biblioteca externa (danfe.py, parte de desenho): PDF 1.4, fontes Helvetica padrão com
 * WinAnsi, texto, linhas, retângulos e Code 128-C. Coordenadas de cima para baixo, como no Python.
 * Usado pelo DANFE/DANFSe, boleto, entrega técnica, pedido de compra e retirada.
 */
public final class Pdf {
    private Pdf() {}

    public static final double[] A4 = {595.28, 841.89};
    public static final double MARGEM = 18;
    static final Charset CP1252 = Charset.forName("windows-1252");

    private static final Map<Character, Integer> W = new HashMap<>();
    private static final String SEM_ACENTO_DE = "ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑáàâãäéèêëíìîïóòôõöúùûüçñºª°";
    private static final String SEM_ACENTO_PARA = "AAAAAEEEEIIIIOOOOOUUUUCNaaaaaeeeeiiiiooooouuuucnoao";

    static {
        String chars = " !\"#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~";
        int[] base = {278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278};
        int[] resto = {278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
                667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556,
                278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334,
                260, 334, 584};
        List<Integer> w = new ArrayList<>();
        for (int x : base) w.add(x);
        for (int i = 0; i < 10; i++) w.add(556);
        for (int x : resto) w.add(x);
        for (int i = 0; i < chars.length(); i++) W.put(chars.charAt(i), w.get(i));
    }

    static String f(double v, int casas) {
        return String.format(Locale.ROOT, "%." + casas + "f", v);
    }

    /** Número como o str() do Python para float (595.28, 0.766, 110). */
    static String py(double v) {
        return v == Math.rint(v) && Math.abs(v) < 1e15 ? String.valueOf((long) v) : Double.toString(v);
    }

    public static double largura(Object txt, double tam, boolean negrito) {
        String s = txt == null ? "None" : String.valueOf(txt);
        double w = 0;
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            Integer x = W.get(c);
            if (x == null) {
                int k = SEM_ACENTO_DE.indexOf(c);
                x = k >= 0 ? W.getOrDefault(SEM_ACENTO_PARA.charAt(k), 556) : 556;
            }
            w += x;
        }
        return w * tam / 1000 * (negrito ? 1.04 : 1.0);
    }

    public static String cortar(Object txt0, double tam, double maxw, boolean negrito) {
        String txt = txt0 == null ? "" : String.valueOf(txt0);
        if (largura(txt, tam, negrito) <= maxw) return txt;
        while (!txt.isEmpty() && largura(txt + "…", tam, negrito) > maxw) txt = txt.substring(0, txt.length() - 1);
        return txt + "…";
    }

    /** Linhas que cabem em maxw (quebra nas palavras; palavra maior que a linha é cortada em pedaços). */
    public static List<String> quebrar(Object txt0, double tam, double maxw, boolean negrito) {
        String txt = txt0 == null ? "" : String.valueOf(txt0);
        List<String> out = new ArrayList<>();
        for (String par : txt.replace("\r", "").split("\n", -1)) {
            String linha = "";
            for (String p : par.split(" ", -1)) {
                String t = !linha.isEmpty() ? linha + " " + p : p;
                if (largura(t, tam, negrito) <= maxw) {
                    linha = t;
                    continue;
                }
                if (!linha.isEmpty()) out.add(linha);
                while (largura(p, tam, negrito) > maxw) {
                    int k = p.length();
                    while (k > 1 && largura(p.substring(0, k), tam, negrito) > maxw) k--;
                    out.add(p.substring(0, k));
                    p = p.substring(k);
                }
                linha = p;
            }
            out.add(linha);
        }
        return out;
    }

    // ------------------------------------------------------------------ Code 128 (conjunto C)
    private static final String[] C128 = ("212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 "
            + "123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 "
            + "232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 "
            + "313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 "
            + "111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 "
            + "111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 "
            + "114311 411113 411311 113141 114131 311141 411131 211412 211214 211232").split(" ");
    private static final String STOP = "2331112";

    public static String code128c(String digitos) {
        String d = (digitos == null ? "" : digitos).replaceAll("\\D", "");
        if (d.length() % 2 == 1) d = "0" + d;
        List<Integer> vals = new ArrayList<>();
        vals.add(105);
        for (int i = 0; i < d.length(); i += 2) vals.add(Integer.parseInt(d.substring(i, i + 2)));
        int soma = vals.get(0);
        for (int i = 1; i < vals.size(); i++) soma += vals.get(i) * i;
        vals.add(soma % 103);
        StringBuilder sb = new StringBuilder();
        for (int v : vals) sb.append(C128[v]);
        return sb.append(STOP).toString();
    }

    // ------------------------------------------------------------------ texto do PDF
    public static byte[] pdfTxt(Object s) {
        byte[] b = String.valueOf(s).getBytes(CP1252);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        for (byte x : b) {
            if (x == '\\' || x == '(' || x == ')') out.write('\\');
            out.write(x);
        }
        return out.toByteArray();
    }

    static byte[] concat(Object... partes) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        for (Object p : partes) {
            byte[] b = p instanceof byte[] x ? x : String.valueOf(p).getBytes(java.nio.charset.StandardCharsets.ISO_8859_1);
            out.write(b, 0, b.length);
        }
        return out.toByteArray();
    }

    /** Página A4 retrato (danfe.Pagina). */
    public static class Pagina {
        public final List<byte[]> ops = new ArrayList<>();

        protected double y(double y) {
            return A4[1] - y;
        }

        protected void op(String s) {
            ops.add(s.getBytes(java.nio.charset.StandardCharsets.ISO_8859_1));
        }

        public void ret(double x, double y, double w, double h, Double cinza, double linha) {
            if (cinza != null) op(f(cinza, 3) + " g " + f(x, 2) + " " + f(y(y + h), 2) + " " + f(w, 2) + " " + f(h, 2) + " re f 0 g");
            if (linha != 0) op(f(linha, 2) + " w " + f(x, 2) + " " + f(y(y + h), 2) + " " + f(w, 2) + " " + f(h, 2) + " re S");
        }

        public void ret(double x, double y, double w, double h) {
            ret(x, y, w, h, null, 0.6);
        }

        public void linha(double x1, double y1, double x2, double y2, double larg) {
            op(f(larg, 2) + " w " + f(x1, 2) + " " + f(y(y1), 2) + " m " + f(x2, 2) + " " + f(y(y2), 2) + " l S");
        }

        public void linha(double x1, double y1, double x2, double y2) {
            linha(x1, y1, x2, y2, 0.6);
        }

        /** alinhar: "e" esquerda, "d" direita, "c" centro; maxw <= 0 = sem corte. */
        public void texto(double x, double y, Object txt0, double tam, boolean negrito, String alinhar, double maxw) {
            String txt = txt0 == null ? "" : String.valueOf(txt0);
            if (maxw > 0) txt = cortar(txt, tam, maxw, negrito);
            double w = largura(txt, tam, negrito);
            if ("d".equals(alinhar)) x -= w;
            else if ("c".equals(alinhar)) x -= w / 2;
            ops.add(concat("BT /" + (negrito ? "F2" : "F1") + " " + f(tam, 2) + " Tf " + f(x, 2) + " " + f(y(y), 2) + " Td (", pdfTxt(txt), ") Tj ET"));
        }

        public void texto(double x, double y, Object txt, double tam) {
            texto(x, y, txt, tam, false, "e", 0);
        }

        public void barras(double x, double y, double h, String larguras, double modulo) {
            double cx = x;
            boolean barra = true;
            for (int i = 0; i < larguras.length(); i++) {
                double w = (larguras.charAt(i) - '0') * modulo;
                if (barra) op(f(cx, 3) + " " + f(y(y + h), 2) + " " + f(w, 3) + " " + f(h, 2) + " re f");
                cx += w;
                barra = !barra;
            }
        }

        /** Texto grande em diagonal, cinza claro (desenhado antes do resto para ficar por baixo). */
        public void marca(String txt, double tam) {
            double w = largura(txt, tam, true);
            double cx = A4[0] / 2, cy = A4[1] / 2, c = 0.766, s = 0.643;
            double x0 = cx - (w / 2) * c + (tam / 3) * s, y0 = cy - (w / 2) * s - (tam / 3) * c;
            ops.add(0, concat("0.85 g BT /F2 " + py(tam) + " Tf " + c + " " + s + " " + (-s) + " " + c + " " + f(x0, 2) + " " + f(y0, 2) + " Tm (",
                    pdfTxt(txt), ") Tj ET 0 g"));
        }

        public byte[] conteudo() {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            for (int i = 0; i < ops.size(); i++) {
                if (i > 0) out.write('\n');
                out.write(ops.get(i), 0, ops.get(i).length);
            }
            return out.toByteArray();
        }
    }

    /** Montagem do arquivo (montar_pdf): só páginas A4 simples. */
    public static byte[] montarPdf(List<? extends Pagina> paginas, String titulo) {
        Objetos o = new Objetos();
        int f1 = o.add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
        int f2 = o.add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
        int pai = o.n() + 1 + 2 * paginas.size();
        List<Integer> kids = new ArrayList<>();
        for (Pagina p : paginas) {
            byte[] c = p.conteudo();
            int cid = o.add(concat("<< /Length " + c.length + " >>\nstream\n", c, "\nendstream"));
            kids.add(o.add("<< /Type /Page /Parent " + pai + " 0 R /MediaBox [0 0 " + py(A4[0]) + " " + py(A4[1]) + "] /Contents " + cid + " 0 R "
                    + "/Resources << /Font << /F1 " + f1 + " 0 R /F2 " + f2 + " 0 R >> >> >>"));
        }
        return o.fechar(kids, pai, titulo);
    }

    /** Lista de objetos do PDF e o fechamento (xref + trailer), igual nos dois montadores. */
    static final class Objetos {
        final List<byte[]> objs = new ArrayList<>();

        int add(Object b) {
            objs.add(b instanceof byte[] x ? x : String.valueOf(b).getBytes(java.nio.charset.StandardCharsets.ISO_8859_1));
            return objs.size();
        }

        int n() {
            return objs.size();
        }

        byte[] fechar(List<Integer> kids, int pai, String titulo) {
            StringBuilder k = new StringBuilder();
            for (int i = 0; i < kids.size(); i++) k.append(i > 0 ? " " : "").append(kids.get(i)).append(" 0 R");
            int p = add("<< /Type /Pages /Kids [" + k + "] /Count " + kids.size() + " >>");
            if (p != pai) throw new IllegalStateException("PDF: número do objeto /Pages não confere.");
            int cat = add("<< /Type /Catalog /Pages " + pai + " 0 R >>");
            int info = add(concat("<< /Title (", pdfTxt(titulo), ") /Producer (Lumeris Financeiro) >>"));
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] cab = {'%', 'P', 'D', 'F', '-', '1', '.', '4', '\n', '%', (byte) 0xe2, (byte) 0xe3, (byte) 0xcf, (byte) 0xd3, '\n'};
            out.write(cab, 0, cab.length);
            List<Integer> ofs = new ArrayList<>();
            for (int i = 0; i < objs.size(); i++) {
                ofs.add(out.size());
                byte[] b = concat((i + 1) + " 0 obj\n", objs.get(i), "\nendobj\n");
                out.write(b, 0, b.length);
            }
            int xref = out.size();
            StringBuilder sb = new StringBuilder("xref\n0 " + (objs.size() + 1) + "\n0000000000 65535 f \n");
            for (int of : ofs) sb.append(String.format(Locale.ROOT, "%010d 00000 n \n", of));
            sb.append("trailer\n<< /Size ").append(objs.size() + 1).append(" /Root ").append(cat).append(" 0 R /Info ").append(info)
                    .append(" 0 R >>\nstartxref\n").append(xref).append("\n%%EOF\n");
            byte[] fim = sb.toString().getBytes(java.nio.charset.StandardCharsets.ISO_8859_1);
            out.write(fim, 0, fim.length);
            return out.toByteArray();
        }
    }
}
