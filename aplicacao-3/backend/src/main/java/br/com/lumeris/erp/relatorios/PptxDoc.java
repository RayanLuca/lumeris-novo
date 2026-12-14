package br.com.lumeris.erp.relatorios;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.zip.CRC32;
import java.util.zip.Deflater;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/**
 * PowerPoint (.pptx) sem biblioteca externa (pptxdoc.py): ZIP com o XML mínimo do OOXML. Usado pela entrega técnica
 * editável (bloco Estoque). Inclui as medidas de texto da Helvetica (danfe.largura/cortar/quebrar) e a leitura do
 * tamanho de JPEG/PNG (pdfdoc.Imagem), copiadas daqui para não depender de outro bloco.
 */
public final class PptxDoc {
    private PptxDoc() {}

    static final int EMU = 12700;
    static final String FONTE = "Arial";
    static final double[] PAISAGEM = {841.89, 595.28};
    static final String NS = "xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" "
            + "xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\" "
            + "xmlns:p=\"http://schemas.openxmlformats.org/presentationml/2006/main\"";
    static final String REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";

    // ------------------------------------------------------------------ medidas da Helvetica (danfe.py)
    static final Map<Character, Integer> W = new java.util.HashMap<>();
    static final String SEM_DE = "ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑáàâãäéèêëíìîïóòôõöúùûüçñºª°";
    static final String SEM_PARA = "AAAAAEEEEIIIIOOOOOUUUUCNaaaaaeeeeiiiiooooouuuucnoao";

    static {
        String ch = " !\"#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~";
        int[] a = {278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278};
        int[] b = {278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
            667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556,
            278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584};
        List<Integer> l = new ArrayList<>();
        for (int x : a) l.add(x);
        for (int i = 0; i < 10; i++) l.add(556);
        for (int x : b) l.add(x);
        for (int i = 0; i < ch.length() && i < l.size(); i++) W.put(ch.charAt(i), l.get(i));
    }

    public static double largura(Object txt, double tam, boolean negrito) {
        String s = txt == null ? "None" : String.valueOf(txt);
        double w = 0;
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            Integer v = W.get(c);
            if (v == null) {
                int k = SEM_DE.indexOf(c);
                v = k >= 0 ? W.getOrDefault(SEM_PARA.charAt(k), 556) : 556;
            }
            w += v;
        }
        return w * tam / 1000 * (negrito ? 1.04 : 1.0);
    }

    public static String cortar(Object txt0, double tam, double maxw, boolean negrito) {
        String txt = txt0 == null ? "" : String.valueOf(txt0);
        if (largura(txt, tam, negrito) <= maxw) return txt;
        while (!txt.isEmpty() && largura(txt + "…", tam, negrito) > maxw) txt = txt.substring(0, txt.length() - 1);
        return txt + "…";
    }

    public static List<String> quebrar(Object txt0, double tam, double maxw, boolean negrito) {
        List<String> out = new ArrayList<>();
        String txt = txt0 == null ? "" : String.valueOf(txt0);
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

    // ------------------------------------------------------------------ imagem (só o tamanho; o arquivo vai como veio)
    public static final class Imagem {
        public final byte[] original;
        public final int w, h;

        public Imagem(byte[] dados) {
            original = dados;
            if (dados.length > 2 && (dados[0] & 0xFF) == 0xFF && (dados[1] & 0xFF) == 0xD8) {
                int[] wh = infoJpeg(dados);
                w = wh[0];
                h = wh[1];
            } else if (dados.length > 24 && (dados[0] & 0xFF) == 0x89 && dados[1] == 'P') {
                w = u32(dados, 16);
                h = u32(dados, 20);
            } else throw new IllegalArgumentException("Imagem em formato não suportado (use JPEG ou PNG).");
        }

        static int u32(byte[] b, int i) {
            return ((b[i] & 0xFF) << 24) | ((b[i + 1] & 0xFF) << 16) | ((b[i + 2] & 0xFF) << 8) | (b[i + 3] & 0xFF);
        }

        static int[] infoJpeg(byte[] b) {
            int i = 2;
            while (i < b.length - 9) {
                if ((b[i] & 0xFF) != 0xFF) {
                    i++;
                    continue;
                }
                int m = b[i + 1] & 0xFF;
                if (m == 0xD8 || m == 0x01 || (0xD0 <= m && m <= 0xD7)) {
                    i += 2;
                    continue;
                }
                int ln = ((b[i + 2] & 0xFF) << 8) | (b[i + 3] & 0xFF);
                if (0xC0 <= m && m <= 0xCF && m != 0xC4 && m != 0xC8 && m != 0xCC) {
                    int h = ((b[i + 5] & 0xFF) << 8) | (b[i + 6] & 0xFF);
                    int w = ((b[i + 7] & 0xFF) << 8) | (b[i + 8] & 0xFF);
                    return new int[] {w, h};
                }
                i += 2 + ln;
            }
            throw new IllegalArgumentException("JPEG sem tamanho.");
        }
    }

    // ------------------------------------------------------------------ ajudantes de XML
    static long e(double v) {
        return Math.round(v * EMU);
    }

    static String cor(String hexa) {
        String s = hexa.replaceFirst("^#+", "").toUpperCase();
        return s.substring(0, Math.min(6, s.length()));
    }

    static String esc(String t) {
        return t.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;");
    }

    static String txt(Object t) {
        String s = String.valueOf(t);
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '\t' || c >= 32) b.append(c);
        }
        return esc(b.toString());
    }

    static String preenche(String c) {
        return c != null ? "<a:solidFill><a:srgbClr val=\"" + cor(c) + "\"/></a:solidFill>" : "<a:noFill/>";
    }

    static String linha(String c, double larg) {
        return c != null ? "<a:ln w=\"" + e(larg) + "\" cap=\"rnd\">" + preenche(c) + "</a:ln>" : "<a:ln><a:noFill/></a:ln>";
    }

    /** PNG cinza 8 bits do QR Code (preto no branco). */
    public static byte[] pngQr(boolean[][] matriz, int px) {
        int n = matriz.length, lado = n * px;
        ByteArrayOutputStream linhas = new ByteArrayOutputStream();
        for (boolean[] lin : matriz) {
            byte[] l = new byte[1 + lado];
            for (int j = 0; j < lin.length; j++) for (int k = 0; k < px; k++) l[1 + j * px + k] = (byte) (lin[j] ? 0x00 : 0xFF);
            for (int k = 0; k < px; k++) linhas.writeBytes(l);
        }
        Deflater d = new Deflater(9);
        d.setInput(linhas.toByteArray());
        d.finish();
        ByteArrayOutputStream z = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        while (!d.finished()) z.write(buf, 0, d.deflate(buf));
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        out.writeBytes(new byte[] {(byte) 0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'});
        bloco(out, "IHDR", new byte[] {(byte) (lado >>> 24), (byte) (lado >>> 16), (byte) (lado >>> 8), (byte) lado,
            (byte) (lado >>> 24), (byte) (lado >>> 16), (byte) (lado >>> 8), (byte) lado, 8, 0, 0, 0, 0});
        bloco(out, "IDAT", z.toByteArray());
        bloco(out, "IEND", new byte[0]);
        return out.toByteArray();
    }

    static void bloco(ByteArrayOutputStream out, String tipo, byte[] dados) {
        int n = dados.length;
        out.writeBytes(new byte[] {(byte) (n >>> 24), (byte) (n >>> 16), (byte) (n >>> 8), (byte) n});
        byte[] t = tipo.getBytes(StandardCharsets.US_ASCII);
        out.writeBytes(t);
        out.writeBytes(dados);
        CRC32 c = new CRC32();
        c.update(t);
        c.update(dados);
        long v = c.getValue();
        out.writeBytes(new byte[] {(byte) (v >>> 24), (byte) (v >>> 16), (byte) (v >>> 8), (byte) v});
    }

    static String f(double v) {
        return String.format(Locale.ROOT, "%s", v);
    }

    // ------------------------------------------------------------------ slide
    /** Um slide. Coordenadas em pontos, y de cima para baixo (como na PaginaRica do PDF). */
    public static final class PaginaPPT {
        public final double[] tamanho;
        /** {"xml", texto} | {"img", Imagem, xml com {RID}} | {"link", url, xml com {RID}}. */
        final List<Object[]> itens = new ArrayList<>();
        int id = 1;

        public PaginaPPT() {
            this(PAISAGEM);
        }

        public PaginaPPT(double[] tamanho) {
            this.tamanho = tamanho;
        }

        int novoId() {
            return ++id;
        }

        String xfrm(double x, double y, double w, double h, String extra) {
            return "<a:xfrm" + extra + "><a:off x=\"" + e(x) + "\" y=\"" + e(y) + "\"/><a:ext cx=\"" + Math.max(e(w), 0) + "\" cy=\"" + Math.max(e(h), 0) + "\"/></a:xfrm>";
        }

        String forma(String nome, double x, double y, double w, double h, String geom, String pre, String lin, String extra, String hlink) {
            int i = novoId();
            return "<p:sp><p:nvSpPr><p:cNvPr id=\"" + i + "\" name=\"" + nome + " " + i + "\">" + hlink + "</p:cNvPr><p:cNvSpPr/><p:nvPr/></p:nvSpPr>"
                    + "<p:spPr>" + xfrm(x, y, w, h, extra) + geom + pre + lin + "</p:spPr></p:sp>";
        }

        public void caixa(double x, double y, double w, double h, String cor, String borda, double larg) {
            itens.add(new Object[] {"xml", forma("Retângulo", x, y, w, h, "<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom>", preenche(cor), linha(borda, larg), "", "")});
        }

        public void caixa(double x, double y, double w, double h, String cor) {
            caixa(x, y, w, h, cor, null, 0.8);
        }

        public void traco(double x1, double y1, double x2, double y2, String cor, double larg) {
            String flip = (x2 - x1) * (y2 - y1) < 0 ? " flipV=\"1\"" : "";
            itens.add(new Object[] {"xml", forma("Linha", Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1),
                    "<a:prstGeom prst=\"line\"><a:avLst/></a:prstGeom>", "<a:noFill/>", linha(cor, larg), flip, "")});
        }

        public void curva(List<double[]> pontos, String cor, double larg) {
            double x0 = Double.MAX_VALUE, y0 = Double.MAX_VALUE, x1 = -Double.MAX_VALUE, y1 = -Double.MAX_VALUE;
            for (double[] p : pontos) {
                x0 = Math.min(x0, p[0]);
                y0 = Math.min(y0, p[1]);
                x1 = Math.max(x1, p[0]);
                y1 = Math.max(y1, p[1]);
            }
            double w = x1 - x0, h = y1 - y0;
            List<String> pt = new ArrayList<>();
            for (double[] p : pontos) pt.add("<a:pt x=\"" + e(p[0] - x0) + "\" y=\"" + e(p[1] - y0) + "\"/>");
            String geom = "<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l=\"0\" t=\"0\" r=\"r\" b=\"b\"/><a:pathLst>"
                    + "<a:path w=\"" + e(w) + "\" h=\"" + e(h) + "\" fill=\"none\"><a:moveTo>" + pt.get(0) + "</a:moveTo>"
                    + "<a:cubicBezTo>" + String.join("", pt.subList(1, pt.size())) + "</a:cubicBezTo></a:path></a:pathLst></a:custGeom>";
            itens.add(new Object[] {"xml", forma("Arco", x0, y0, w, h, geom, "<a:noFill/>", linha(cor, larg), "", "")});
        }

        public void circulo(double cx, double cy, double r, String cor, String borda, double larg) {
            itens.add(new Object[] {"xml", forma("Círculo", cx - r, cy - r, 2 * r, 2 * r, "<a:prstGeom prst=\"ellipse\"><a:avLst/></a:prstGeom>",
                    preenche(cor), linha(borda, larg), "", "")});
        }

        String caixaTexto(double x, double y, double w, double h, String paragrafos, String wrap) {
            int i = novoId();
            return "<p:sp><p:nvSpPr><p:cNvPr id=\"" + i + "\" name=\"Texto " + i + "\"/><p:cNvSpPr txBox=\"1\"/><p:nvPr/></p:nvSpPr>"
                    + "<p:spPr>" + xfrm(x, y, w, h, "") + "<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>"
                    + "<p:txBody><a:bodyPr wrap=\"" + wrap + "\" lIns=\"0\" tIns=\"0\" rIns=\"0\" bIns=\"0\" anchor=\"t\"><a:noAutofit/></a:bodyPr>"
                    + "<a:lstStyle/>" + paragrafos + "</p:txBody></p:sp>";
        }

        static String par(String t, double tam, boolean negrito, String cor, String algn, Double espaco) {
            String lin = espaco != null && espaco != 0 ? "<a:lnSpc><a:spcPts val=\"" + Math.round(espaco * 100) + "\"/></a:lnSpc>" : "";
            String run = t != null && !t.isEmpty()
                    ? "<a:r><a:rPr lang=\"pt-BR\" sz=\"" + Math.round(tam * 100) + "\" b=\"" + (negrito ? 1 : 0) + "\" dirty=\"0\">" + preenche(cor)
                            + "<a:latin typeface=\"" + FONTE + "\"/><a:cs typeface=\"" + FONTE + "\"/></a:rPr><a:t>" + txt(t) + "</a:t></a:r>"
                    : "<a:endParaRPr lang=\"pt-BR\" sz=\"" + Math.round(tam * 100) + "\"/>";
            return "<a:p><a:pPr algn=\"" + algn + "\">" + lin + "</a:pPr>" + run + "</a:p>";
        }

        /** Uma linha com a base em y (igual ao PDF); corta com "…" se passar de maxw. alinhar: "e", "d" ou "c". */
        public void escrever(double x, double y, Object t, double tam, boolean negrito, String cor, String alinhar, Double maxw) {
            String s = t == null ? "" : String.valueOf(t);
            if (maxw != null && maxw != 0) s = cortar(s, tam, maxw, negrito);
            if (s.isEmpty()) return;
            double w = largura(s, tam, negrito) + tam * 0.6;
            double bx = "d".equals(alinhar) ? x - w : "c".equals(alinhar) ? x - w / 2 : x;
            String algn = "d".equals(alinhar) ? "r" : "c".equals(alinhar) ? "ctr" : "l";
            itens.add(new Object[] {"xml", caixaTexto(bx, y - tam * 0.905, w, tam * 1.2, par(s, tam, negrito, cor, algn, null), "none")});
        }

        public void texto(double x, double y, Object t, double tam, boolean negrito, String alinhar, Double maxw) {
            escrever(x, y, t, tam, negrito, "#1E1E1E", alinhar, maxw);
        }

        public double paragrafo(double x, double y, Object t, double tam, double maxw, String cor, double entre, boolean negrito, Integer maxLinhas) {
            List<String> linhas = quebrar(t, tam, maxw, negrito);
            String corpo = (t == null ? "" : String.valueOf(t)).replace("\r", "");
            if (maxLinhas != null && maxLinhas != 0 && linhas.size() > maxLinhas) {
                linhas = new ArrayList<>(linhas.subList(0, maxLinhas));
                linhas.set(linhas.size() - 1, linhas.get(linhas.size() - 1).replaceAll("[ .,;]+$", "") + "…");
                corpo = String.join(" ", linhas);
            }
            if (!corpo.strip().isEmpty()) {
                StringBuilder pars = new StringBuilder();
                for (String s : corpo.split("\n", -1)) pars.append(par(s, tam, negrito, cor, "l", tam * entre));
                double topo = y + tam - tam * entre * 0.8;
                itens.add(new Object[] {"xml", caixaTexto(x, topo, maxw + 2, linhas.size() * tam * entre + tam * 0.4, pars.toString(), "square")});
            }
            return y + tam + linhas.size() * tam * entre;
        }

        public double[] imagem(Imagem img, double x, double y, double w, double h, boolean cobrir, String moldura) {
            double es = cobrir ? Math.max(w / img.w, h / img.h) : Math.min(w / img.w, h / img.h);
            double dw = img.w * es, dh = img.h * es, dx = x + (w - dw) / 2, dy = y + (h - dh) / 2;
            if (moldura != null) {
                if (cobrir) caixa(x - 3, y - 3, w + 6, h + 6, moldura);
                else caixa(dx - 3, dy - 3, dw + 6, dh + 6, moldura);
            }
            String recorte = "";
            double px, py, pw, ph;
            if (cobrir) {
                double cx = Math.max(0.0, (1 - w / dw) / 2) * 100000, cy = Math.max(0.0, (1 - h / dh) / 2) * 100000;
                recorte = "<a:srcRect l=\"" + (long) cx + "\" t=\"" + (long) cy + "\" r=\"" + (long) cx + "\" b=\"" + (long) cy + "\"/>";
                px = x;
                py = y;
                pw = w;
                ph = h;
            } else {
                px = dx;
                py = dy;
                pw = dw;
                ph = dh;
            }
            int i = novoId();
            String xml = "<p:pic><p:nvPicPr><p:cNvPr id=\"" + i + "\" name=\"Imagem " + i + "\"/><p:cNvPicPr><a:picLocks noChangeAspect=\"1\"/></p:cNvPicPr>"
                    + "<p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed=\"{RID}\"/>" + recorte + "<a:stretch><a:fillRect/></a:stretch></p:blipFill>"
                    + "<p:spPr>" + xfrm(px, py, pw, ph, "") + "<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></p:spPr></p:pic>";
            itens.add(new Object[] {"img", img, xml});
            return new double[] {dx, dy, dw, dh};
        }

        public void qr(double x, double y, double lado, boolean[][] matriz) {
            imagem(new Imagem(pngQr(matriz, 8)), x, y, lado, lado, false, null);
        }

        public void link(double x, double y, double w, double h, String url) {
            String xml = forma("Link", x, y, w, h, "<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom>", "<a:noFill/>", "<a:ln><a:noFill/></a:ln>", "",
                    "<a:hlinkClick r:id=\"{RID}\"/>");
            itens.add(new Object[] {"link", url, xml});
        }
    }

    // ------------------------------------------------------------------ pacote
    static final String GRUPO = "<p:nvGrpSpPr><p:cNvPr id=\"1\" name=\"\"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x=\"0\" y=\"0\"/>"
            + "<a:ext cx=\"0\" cy=\"0\"/><a:chOff x=\"0\" y=\"0\"/><a:chExt cx=\"0\" cy=\"0\"/></a:xfrm></p:grpSpPr>";
    static final String CAB = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>";

    static String rels(List<String[]> lista) {
        StringBuilder b = new StringBuilder();
        for (String[] r : lista) b.append("<Relationship Id=\"").append(r[0]).append("\" Type=\"").append(r[1]).append("\" Target=\"")
                .append(esc(r[2]).replace("\"", "&quot;")).append("\"").append(r[3]).append("/>");
        return CAB + "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">" + b + "</Relationships>";
    }

    static String tema() {
        String[][] cores = {{"dk1", "0D0C0A"}, {"lt1", "FFFFFF"}, {"dk2", "14130F"}, {"lt2", "F3F4F0"}, {"accent1", "FBBF07"}, {"accent2", "9A7000"},
            {"accent3", "76766D"}, {"accent4", "2F5D7C"}, {"accent5", "26774A"}, {"accent6", "E2E0D8"}, {"hlink", "2F5D7C"}, {"folHlink", "76766D"}};
        StringBuilder clr = new StringBuilder();
        for (String[] c : cores) clr.append("<a:").append(c[0]).append("><a:srgbClr val=\"").append(c[1]).append("\"/></a:").append(c[0]).append(">");
        String fonte = "<a:latin typeface=\"" + FONTE + "\"/><a:ea typeface=\"\"/><a:cs typeface=\"\"/>";
        String cheio = "<a:solidFill><a:schemeClr val=\"phClr\"/></a:solidFill>";
        String ln = "<a:ln w=\"6350\">" + cheio + "</a:ln>";
        String efeito = "<a:effectStyle><a:effectLst/></a:effectStyle>";
        return CAB + "<a:theme xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" name=\"Lumeris\"><a:themeElements>"
                + "<a:clrScheme name=\"Lumeris\">" + clr + "</a:clrScheme>"
                + "<a:fontScheme name=\"Lumeris\"><a:majorFont>" + fonte + "</a:majorFont><a:minorFont>" + fonte + "</a:minorFont></a:fontScheme>"
                + "<a:fmtScheme name=\"Lumeris\"><a:fillStyleLst>" + cheio.repeat(3) + "</a:fillStyleLst><a:lnStyleLst>" + ln.repeat(3) + "</a:lnStyleLst>"
                + "<a:effectStyleLst>" + efeito.repeat(3) + "</a:effectStyleLst><a:bgFillStyleLst>" + cheio.repeat(3) + "</a:bgFillStyleLst></a:fmtScheme>"
                + "</a:themeElements></a:theme>";
    }

    /** O .pptx (bytes) com um slide por página. Todas as páginas no tamanho da primeira. */
    public static byte[] montar(List<PaginaPPT> paginas, String titulo) {
        double[] tam = paginas.isEmpty() ? PAISAGEM : paginas.get(0).tamanho;
        Map<String, String> arqs = new LinkedHashMap<>();
        Map<String, byte[]> midias = new LinkedHashMap<>();
        Map<Imagem, String> nomesMidia = new IdentityHashMap<>();
        StringBuilder slidesCt = new StringBuilder();
        int n = 0;
        for (PaginaPPT pg : paginas) {
            n++;
            List<String[]> rl = new ArrayList<>();
            rl.add(new String[] {"rId1", REL + "slideLayout", "../slideLayouts/slideLayout1.xml", ""});
            StringBuilder corpo = new StringBuilder();
            Map<String, String> usadas = new LinkedHashMap<>();
            for (Object[] item : pg.itens) {
                if ("xml".equals(item[0])) {
                    corpo.append((String) item[1]);
                    continue;
                }
                if ("img".equals(item[0])) {
                    Imagem img = (Imagem) item[1];
                    if (!nomesMidia.containsKey(img)) {
                        String ext = (img.original.length >= 2 && (img.original[0] & 0xFF) == 0xFF && (img.original[1] & 0xFF) == 0xD8) ? "jpeg" : "png";
                        String nome = "image" + (nomesMidia.size() + 1) + "." + ext;
                        nomesMidia.put(img, nome);
                        midias.put(nome, img.original);
                    }
                    String nome = nomesMidia.get(img);
                    if (!usadas.containsKey(nome)) {
                        usadas.put(nome, "rId" + (rl.size() + 1));
                        rl.add(new String[] {usadas.get(nome), REL + "image", "../media/" + nome, ""});
                    }
                    corpo.append(((String) item[2]).replace("{RID}", usadas.get(nome)));
                } else {
                    String rid = "rId" + (rl.size() + 1);
                    rl.add(new String[] {rid, REL + "hyperlink", (String) item[1], " TargetMode=\"External\""});
                    corpo.append(((String) item[2]).replace("{RID}", rid));
                }
            }
            arqs.put("ppt/slides/slide" + n + ".xml", CAB + "<p:sld " + NS + "><p:cSld><p:spTree>" + GRUPO + corpo + "</p:spTree></p:cSld>"
                    + "<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>");
            arqs.put("ppt/slides/_rels/slide" + n + ".xml.rels", rels(rl));
            slidesCt.append("<Override PartName=\"/ppt/slides/slide").append(n).append(".xml\" ")
                    .append("ContentType=\"application/vnd.openxmlformats-officedocument.presentationml.slide+xml\"/>");
        }
        int nSl = paginas.size();
        List<String[]> pr = new ArrayList<>();
        pr.add(new String[] {"rId1", REL + "slideMaster", "slideMasters/slideMaster1.xml", ""});
        pr.add(new String[] {"rId2", REL + "theme", "theme/theme1.xml", ""});
        for (int k = 1; k <= nSl; k++) pr.add(new String[] {"rId" + (k + 2), REL + "slide", "slides/slide" + k + ".xml", ""});
        pr.add(new String[] {"rId" + (nSl + 3), REL + "presProps", "presProps.xml", ""});
        pr.add(new String[] {"rId" + (nSl + 4), REL + "viewProps", "viewProps.xml", ""});
        pr.add(new String[] {"rId" + (nSl + 5), REL + "tableStyles", "tableStyles.xml", ""});
        StringBuilder sld = new StringBuilder();
        for (int k = 1; k <= nSl; k++) sld.append("<p:sldId id=\"").append(255 + k).append("\" r:id=\"rId").append(k + 2).append("\"/>");
        arqs.put("ppt/presentation.xml", CAB + "<p:presentation " + NS + " saveSubsetFonts=\"1\">"
                + "<p:sldMasterIdLst><p:sldMasterId id=\"2147483648\" r:id=\"rId1\"/></p:sldMasterIdLst>"
                + "<p:sldIdLst>" + sld + "</p:sldIdLst><p:sldSz cx=\"" + e(tam[0]) + "\" cy=\"" + e(tam[1]) + "\"/>"
                + "<p:notesSz cx=\"6858000\" cy=\"9144000\"/></p:presentation>");
        arqs.put("ppt/_rels/presentation.xml.rels", rels(pr));
        arqs.put("ppt/slideMasters/slideMaster1.xml", CAB + "<p:sldMaster " + NS + "><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val=\"FFFFFF\"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>"
                + "<p:spTree>" + GRUPO + "</p:spTree></p:cSld>"
                + "<p:clrMap bg1=\"lt1\" tx1=\"dk1\" bg2=\"lt2\" tx2=\"dk2\" accent1=\"accent1\" accent2=\"accent2\" accent3=\"accent3\" "
                + "accent4=\"accent4\" accent5=\"accent5\" accent6=\"accent6\" hlink=\"hlink\" folHlink=\"folHlink\"/>"
                + "<p:sldLayoutIdLst><p:sldLayoutId id=\"2147483649\" r:id=\"rId1\"/></p:sldLayoutIdLst>"
                + "<p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz=\"3200\"/></a:lvl1pPr></p:titleStyle>"
                + "<p:bodyStyle><a:lvl1pPr><a:defRPr sz=\"1800\"/></a:lvl1pPr></p:bodyStyle>"
                + "<p:otherStyle><a:lvl1pPr><a:defRPr sz=\"1800\"/></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>");
        arqs.put("ppt/slideMasters/_rels/slideMaster1.xml.rels", rels(List.of(new String[] {"rId1", REL + "slideLayout", "../slideLayouts/slideLayout1.xml", ""},
                new String[] {"rId2", REL + "theme", "../theme/theme1.xml", ""})));
        arqs.put("ppt/slideLayouts/slideLayout1.xml", CAB + "<p:sldLayout " + NS + " preserve=\"1\"><p:cSld name=\"Em branco\"><p:spTree>" + GRUPO + "</p:spTree></p:cSld>"
                + "<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>");
        arqs.put("ppt/slideLayouts/_rels/slideLayout1.xml.rels", rels(List.<String[]>of(new String[] {"rId1", REL + "slideMaster", "../slideMasters/slideMaster1.xml", ""})));
        arqs.put("ppt/theme/theme1.xml", tema());
        arqs.put("ppt/presProps.xml", CAB + "<p:presentationPr " + NS + "/>");
        arqs.put("ppt/viewProps.xml", CAB + "<p:viewPr " + NS + "/>");
        arqs.put("ppt/tableStyles.xml", CAB + "<a:tblStyleLst xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" def=\"{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}\"/>");
        arqs.put("docProps/core.xml", CAB + "<cp:coreProperties xmlns:cp=\"http://schemas.openxmlformats.org/package/2006/metadata/core-properties\" "
                + "xmlns:dc=\"http://purl.org/dc/elements/1.1/\" xmlns:dcterms=\"http://purl.org/dc/terms/\" "
                + "xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\"><dc:title>" + txt(titulo == null ? "Documento" : titulo) + "</dc:title>"
                + "<dc:creator>Lumeris Financeiro</dc:creator></cp:coreProperties>");
        arqs.put("docProps/app.xml", CAB + "<Properties xmlns=\"http://schemas.openxmlformats.org/officeDocument/2006/extended-properties\">"
                + "<Application>Lumeris Financeiro</Application><Slides>" + nSl + "</Slides></Properties>");
        arqs.put("_rels/.rels", rels(List.of(new String[] {"rId1", REL + "officeDocument", "ppt/presentation.xml", ""},
                new String[] {"rId2", "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties", "docProps/core.xml", ""},
                new String[] {"rId3", REL + "extended-properties", "docProps/app.xml", ""})));
        String tipo = "application/vnd.openxmlformats-officedocument.";
        String ct = CAB + "<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">"
                + "<Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>"
                + "<Default Extension=\"xml\" ContentType=\"application/xml\"/>"
                + "<Default Extension=\"jpeg\" ContentType=\"image/jpeg\"/><Default Extension=\"png\" ContentType=\"image/png\"/>"
                + "<Override PartName=\"/ppt/presentation.xml\" ContentType=\"" + tipo + "presentationml.presentation.main+xml\"/>"
                + "<Override PartName=\"/ppt/slideMasters/slideMaster1.xml\" ContentType=\"" + tipo + "presentationml.slideMaster+xml\"/>"
                + "<Override PartName=\"/ppt/slideLayouts/slideLayout1.xml\" ContentType=\"" + tipo + "presentationml.slideLayout+xml\"/>"
                + "<Override PartName=\"/ppt/theme/theme1.xml\" ContentType=\"" + tipo + "theme+xml\"/>"
                + "<Override PartName=\"/ppt/presProps.xml\" ContentType=\"" + tipo + "presentationml.presProps+xml\"/>"
                + "<Override PartName=\"/ppt/viewProps.xml\" ContentType=\"" + tipo + "presentationml.viewProps+xml\"/>"
                + "<Override PartName=\"/ppt/tableStyles.xml\" ContentType=\"" + tipo + "presentationml.tableStyles+xml\"/>"
                + "<Override PartName=\"/docProps/core.xml\" ContentType=\"application/vnd.openxmlformats-package.core-properties+xml\"/>"
                + "<Override PartName=\"/docProps/app.xml\" ContentType=\"" + tipo + "extended-properties+xml\"/>" + slidesCt + "</Types>";
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        try (ZipOutputStream z = new ZipOutputStream(buf)) {
            z.putNextEntry(new ZipEntry("[Content_Types].xml"));
            z.write(ct.getBytes(StandardCharsets.UTF_8));
            z.closeEntry();
            for (Map.Entry<String, String> a : arqs.entrySet()) {
                z.putNextEntry(new ZipEntry(a.getKey()));
                z.write(a.getValue().getBytes(StandardCharsets.UTF_8));
                z.closeEntry();
            }
            for (Map.Entry<String, byte[]> m : midias.entrySet()) {
                ZipEntry ze = new ZipEntry("ppt/media/" + m.getKey());
                ze.setMethod(ZipEntry.STORED);
                ze.setSize(m.getValue().length);
                CRC32 c = new CRC32();
                c.update(m.getValue());
                ze.setCrc(c.getValue());
                z.putNextEntry(ze);
                z.write(m.getValue());
                z.closeEntry();
            }
        } catch (IOException ex) {
            throw new UncheckedIOException(ex);
        }
        return buf.toByteArray();
    }

    @SuppressWarnings("unused")
    private static String fmt(double v) {
        return f(v);
    }
}
