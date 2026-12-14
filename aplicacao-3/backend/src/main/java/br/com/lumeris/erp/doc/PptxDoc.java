package br.com.lumeris.erp.doc;

import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.doc.PdfRico.Imagem;
import br.com.lumeris.erp.doc.PdfRico.PaginaRica;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.zip.CRC32;
import java.util.zip.Deflater;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/**
 * PowerPoint (.pptx) sem biblioteca externa (pptxdoc.py, 30/11/2026) — a entrega técnica editável.
 *
 * <p>{@link PaginaPPT} tem os mesmos métodos da {@link PaginaRica}: o mesmo código de desenho (EntregaPdf) monta o PDF e o
 * PPT, então os dois saem iguais. Textos viram caixas de texto editáveis (Arial, mesma medida da Helvetica do PDF), fotos
 * viram imagens (recorte "preencher" feito pelo próprio PowerPoint, dá para ajustar), formas viram formas. O arquivo é um
 * ZIP com o XML mínimo do formato (OOXML / ECMA-376).
 */
public final class PptxDoc {
    private PptxDoc() {}

    static final int EMU = 12700;                   // 1 ponto
    static final String FONTE = "Arial";
    static final String NS = "xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" "
            + "xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\" "
            + "xmlns:p=\"http://schemas.openxmlformats.org/presentationml/2006/main\"";
    static final String REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";

    /** int(round(v)) do Python: arredonda meio para o par. */
    static long rnd(double v) {
        return (long) Math.rint(v);
    }

    static long e(double v) {
        return rnd(v * EMU);
    }

    static String cor(String hexa) {
        String h = hexa.replaceFirst("^#+", "").toUpperCase();
        return h.length() > 6 ? h.substring(0, 6) : h;
    }

    /** xml.sax.saxutils.escape: só &amp;, &lt; e &gt;. */
    static String escape(String s) {
        return s.replace("&", "&amp;").replace(">", "&gt;").replace("<", "&lt;");
    }

    static String txt(Object t) {
        String s = Py.str(t);
        StringBuilder sb = new StringBuilder(s.length());
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '\t' || c >= 32) sb.append(c);
        }
        return escape(sb.toString());
    }

    static String preenche(String cor) {
        return cor != null && !cor.isEmpty() ? "<a:solidFill><a:srgbClr val=\"" + cor(cor) + "\"/></a:solidFill>" : "<a:noFill/>";
    }

    static String contorno(String cor, double larg) {
        return cor != null && !cor.isEmpty() ? "<a:ln w=\"" + e(larg) + "\" cap=\"rnd\">" + preenche(cor) + "</a:ln>" : "<a:ln><a:noFill/></a:ln>";
    }

    /** PNG cinza 8 bits do QR Code (preto no branco), para virar imagem no PPT. */
    public static byte[] pngQr(boolean[][] matriz, int px) {
        int n = matriz.length;
        ByteArrayOutputStream linhas = new ByteArrayOutputStream();
        for (boolean[] lin : matriz) {
            ByteArrayOutputStream l = new ByteArrayOutputStream();
            l.write(0);
            for (boolean v : lin) for (int k = 0; k < px; k++) l.write(v ? 0x00 : 0xFF);
            byte[] lb = l.toByteArray();
            for (int k = 0; k < px; k++) linhas.write(lb, 0, lb.length);
        }
        int lado = n * px;
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        out.writeBytes(new byte[]{(byte) 0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'});
        out.writeBytes(bloco("IHDR", ByteBuffer.allocate(13).putInt(lado).putInt(lado).put((byte) 8).put((byte) 0).put((byte) 0).put((byte) 0)
                .put((byte) 0).array()));
        Deflater def = new Deflater(9);
        def.setInput(linhas.toByteArray());
        def.finish();
        ByteArrayOutputStream z = new ByteArrayOutputStream();
        byte[] buf = new byte[65536];
        while (!def.finished()) z.write(buf, 0, def.deflate(buf));
        def.end();
        out.writeBytes(bloco("IDAT", z.toByteArray()));
        out.writeBytes(bloco("IEND", new byte[0]));
        return out.toByteArray();
    }

    public static byte[] pngQr(boolean[][] matriz) {
        return pngQr(matriz, 8);
    }

    private static byte[] bloco(String tipo, byte[] dados) {
        byte[] t = tipo.getBytes(StandardCharsets.ISO_8859_1);
        CRC32 crc = new CRC32();
        crc.update(t);
        crc.update(dados);
        return ByteBuffer.allocate(12 + dados.length).putInt(dados.length).put(t).put(dados).putInt((int) crc.getValue()).array();
    }

    /** Item do slide: "xml" (texto), "img" (Imagem, xml com {RID}) ou "link" (url, xml com {RID}). */
    record Item(String tipo, Object obj, String xml) {}

    /** Um slide. Coordenadas em pontos, y de cima para baixo (como na PaginaRica). */
    public static class PaginaPPT extends PaginaRica {
        final List<Item> itens = new ArrayList<>();
        private int id = 1;

        public PaginaPPT() {
            this(PdfRico.PAISAGEM);
        }

        public PaginaPPT(double[] tamanho) {
            super(tamanho);
        }

        private int novoId() {
            return ++id;
        }

        private String xfrm(double x, double y, double w, double h, String extra) {
            return "<a:xfrm" + extra + "><a:off x=\"" + e(x) + "\" y=\"" + e(y) + "\"/><a:ext cx=\"" + Math.max(e(w), 0) + "\" cy=\""
                    + Math.max(e(h), 0) + "\"/></a:xfrm>";
        }

        private String forma(String nome, double x, double y, double w, double h, String geom, String preenche, String linha, String extraXfrm,
                             String hlink) {
            int i = novoId();
            return "<p:sp><p:nvSpPr><p:cNvPr id=\"" + i + "\" name=\"" + nome + " " + i + "\">" + hlink + "</p:cNvPr><p:cNvSpPr/><p:nvPr/></p:nvSpPr>"
                    + "<p:spPr>" + xfrm(x, y, w, h, extraXfrm) + geom + preenche + linha + "</p:spPr></p:sp>";
        }

        // ------------------------------------------------------------------ formas
        @Override
        public void caixa(double x, double y, double w, double h, String corHex, String borda, double larg) {
            itens.add(new Item("xml", null, forma("Retângulo", x, y, w, h, "<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom>",
                    preenche(corHex), contorno(borda, larg), "", "")));
        }

        @Override
        public void traco(double x1, double y1, double x2, double y2, String corHex, double larg) {
            String flip = (x2 - x1) * (y2 - y1) < 0 ? " flipV=\"1\"" : "";
            itens.add(new Item("xml", null, forma("Linha", Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1),
                    "<a:prstGeom prst=\"line\"><a:avLst/></a:prstGeom>", "<a:noFill/>", contorno(corHex, larg), flip, "")));
        }

        /** Arco de Bézier: pontos = {x0,y0, c1x,c1y, c2x,c2y, x1,y1}. */
        @Override
        public void curva(double[] p, String corHex, double larg) {
            int np = p.length / 2;
            double x0 = Double.POSITIVE_INFINITY, y0 = Double.POSITIVE_INFINITY, xm = Double.NEGATIVE_INFINITY, ym = Double.NEGATIVE_INFINITY;
            for (int k = 0; k < np; k++) {
                x0 = Math.min(x0, p[2 * k]);
                y0 = Math.min(y0, p[2 * k + 1]);
                xm = Math.max(xm, p[2 * k]);
                ym = Math.max(ym, p[2 * k + 1]);
            }
            double w = xm - x0, h = ym - y0;
            List<String> pt = new ArrayList<>();
            for (int k = 0; k < np; k++) pt.add("<a:pt x=\"" + e(p[2 * k] - x0) + "\" y=\"" + e(p[2 * k + 1] - y0) + "\"/>");
            String geom = "<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l=\"0\" t=\"0\" r=\"r\" b=\"b\"/><a:pathLst>"
                    + "<a:path w=\"" + e(w) + "\" h=\"" + e(h) + "\" fill=\"none\"><a:moveTo>" + pt.get(0) + "</a:moveTo>"
                    + "<a:cubicBezTo>" + String.join("", pt.subList(1, pt.size())) + "</a:cubicBezTo></a:path></a:pathLst></a:custGeom>";
            itens.add(new Item("xml", null, forma("Arco", x0, y0, w, h, geom, "<a:noFill/>", contorno(corHex, larg), "", "")));
        }

        @Override
        public void circulo(double cx, double cy, double r, String corHex, String borda, double larg) {
            itens.add(new Item("xml", null, forma("Círculo", cx - r, cy - r, 2 * r, 2 * r, "<a:prstGeom prst=\"ellipse\"><a:avLst/></a:prstGeom>",
                    preenche(corHex), contorno(borda, larg), "", "")));
        }

        // ------------------------------------------------------------------ texto
        private String caixaTexto(double x, double y, double w, double h, String paragrafos, String wrap) {
            int i = novoId();
            return "<p:sp><p:nvSpPr><p:cNvPr id=\"" + i + "\" name=\"Texto " + i + "\"/><p:cNvSpPr txBox=\"1\"/><p:nvPr/></p:nvSpPr>"
                    + "<p:spPr>" + xfrm(x, y, w, h, "") + "<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>"
                    + "<p:txBody><a:bodyPr wrap=\"" + wrap + "\" lIns=\"0\" tIns=\"0\" rIns=\"0\" bIns=\"0\" anchor=\"t\"><a:noAutofit/></a:bodyPr>"
                    + "<a:lstStyle/>" + paragrafos + "</p:txBody></p:sp>";
        }

        /** espaco <= 0 = sem espaçamento exato (o None do Python). */
        static String par(String txt, double tam, boolean negrito, String cor, String algn, double espaco) {
            String lin = espaco != 0 ? "<a:lnSpc><a:spcPts val=\"" + rnd(espaco * 100) + "\"/></a:lnSpc>" : "";
            String run = !txt.isEmpty()
                    ? "<a:r><a:rPr lang=\"pt-BR\" sz=\"" + rnd(tam * 100) + "\" b=\"" + (negrito ? 1 : 0) + "\" dirty=\"0\">" + preenche(cor)
                    + "<a:latin typeface=\"" + FONTE + "\"/><a:cs typeface=\"" + FONTE + "\"/></a:rPr><a:t>" + txt(txt) + "</a:t></a:r>"
                    : "<a:endParaRPr lang=\"pt-BR\" sz=\"" + rnd(tam * 100) + "\"/>";
            return "<a:p><a:pPr algn=\"" + algn + "\">" + lin + "</a:pPr>" + run + "</a:p>";
        }

        /** Uma linha com a base em y (igual ao PDF): corta com "…" se passar de maxw (0 = sem corte), como no PDF. */
        @Override
        public void escrever(double x, double y, Object txt0, double tam, boolean negrito, String corHex, String alinhar, double maxw) {
            String txt = txt0 == null ? "" : Py.str(txt0);
            if (maxw != 0) txt = Pdf.cortar(txt, tam, maxw, negrito);
            if (txt.isEmpty()) return;
            double w = Pdf.largura(txt, tam, negrito) + tam * 0.6;
            double bx = "d".equals(alinhar) ? x - w : "c".equals(alinhar) ? x - w / 2 : x;
            String algn = "d".equals(alinhar) ? "r" : "c".equals(alinhar) ? "ctr" : "l";
            itens.add(new Item("xml", null, caixaTexto(bx, y - tam * 0.905, w, tam * 1.2, par(txt, tam, negrito, corHex, algn, 0), "none")));
        }

        @Override
        public void texto(double x, double y, Object txt, double tam, boolean negrito, String alinhar, double maxw) {
            escrever(x, y, txt, tam, negrito, "#1E1E1E", alinhar, maxw);
        }

        /** Uma caixa só por parágrafo (fica fácil de editar); devolve o mesmo y do PDF. maxLinhas <= 0 = sem limite. */
        @Override
        public double paragrafo(double x, double y, Object txt, double tam, double maxw, String corHex, double entre, boolean negrito, int maxLinhas) {
            List<String> linhas = new ArrayList<>(Pdf.quebrar(Py.s(txt), tam, maxw, negrito));
            String corpo = Py.s(txt).replace("\r", "");
            if (maxLinhas > 0 && linhas.size() > maxLinhas) {
                linhas = new ArrayList<>(linhas.subList(0, maxLinhas));
                linhas.set(maxLinhas - 1, linhas.get(maxLinhas - 1).replaceAll("[ .,;]+$", "") + "…");
                corpo = String.join(" ", linhas);
            }
            if (!corpo.strip().isEmpty()) {
                StringBuilder pars = new StringBuilder();
                for (String t : corpo.split("\n", -1)) pars.append(par(t, tam, negrito, corHex, "l", tam * entre));
                // com espaçamento exato, o PowerPoint põe a 1ª base em ~0,8 do espaço: acerta para cair em y + tam
                double topo = y + tam - tam * entre * 0.8;
                itens.add(new Item("xml", null, caixaTexto(x, topo, maxw + 2, linhas.size() * tam * entre + tam * 0.4, pars.toString(), "square")));
            }
            return y + tam + linhas.size() * tam * entre;
        }

        // ------------------------------------------------------------------ imagens e links
        @Override
        public double[] imagem(Imagem img, double x, double y, double w, double h, boolean cobrir, String moldura) {
            double esc = cobrir ? Math.max(w / img.w, h / img.h) : Math.min(w / img.w, h / img.h);
            double dw = img.w * esc, dh = img.h * esc, dx = x + (w - dw) / 2, dy = y + (h - dh) / 2;
            if (moldura != null && !moldura.isEmpty()) {
                if (cobrir) caixa(x - 3, y - 3, w + 6, h + 6, moldura);
                else caixa(dx - 3, dy - 3, dw + 6, dh + 6, moldura);
            }
            String recorte = "";
            double px, py, pw, ph;
            if (cobrir) {                               // recorte do próprio PowerPoint: dá para reposicionar a foto depois
                double cx = Math.max(0.0, (1 - w / dw) / 2) * 100000;
                double cy = Math.max(0.0, (1 - h / dh) / 2) * 100000;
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
            itens.add(new Item("img", img, xml));
            return new double[]{dx, dy, dw, dh};
        }

        @Override
        public void qr(double x, double y, double lado, boolean[][] matriz, String corHex) {
            imagem(new Imagem(pngQr(matriz)), x, y, lado, lado, false, null);
        }

        @Override
        public void link(double x, double y, double w, double h, String url) {
            String xml = forma("Link", x, y, w, h, "<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom>", "<a:noFill/>",
                    "<a:ln><a:noFill/></a:ln>", "", "<a:hlinkClick r:id=\"{RID}\"/>");
            itens.add(new Item("link", url, xml));
        }
    }

    // ------------------------------------------------------------------ pacote
    static final String GRUPO = "<p:nvGrpSpPr><p:cNvPr id=\"1\" name=\"\"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x=\"0\" y=\"0\"/>"
            + "<a:ext cx=\"0\" cy=\"0\"/><a:chOff x=\"0\" y=\"0\"/><a:chExt cx=\"0\" cy=\"0\"/></a:xfrm></p:grpSpPr>";
    static final String CAB = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>";

    /** Cada relação: {Id, Type, Target, modo}. */
    static String rels(List<String[]> lista) {
        StringBuilder itens = new StringBuilder();
        for (String[] r : lista) {
            itens.append("<Relationship Id=\"").append(r[0]).append("\" Type=\"").append(r[1]).append("\" Target=\"")
                    .append(escape(r[2]).replace("\"", "&quot;")).append('"').append(r[3]).append("/>");
        }
        return CAB + "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">" + itens + "</Relationships>";
    }

    static String[] rel(String id, String tipo, String alvo, String modo) {
        return new String[]{id, tipo, alvo, modo};
    }

    static String tema() {
        Map<String, String> cores = new LinkedHashMap<>();
        cores.put("dk1", "0D0C0A");
        cores.put("lt1", "FFFFFF");
        cores.put("dk2", "14130F");
        cores.put("lt2", "F3F4F0");
        cores.put("accent1", "FBBF07");
        cores.put("accent2", "9A7000");
        cores.put("accent3", "76766D");
        cores.put("accent4", "2F5D7C");
        cores.put("accent5", "26774A");
        cores.put("accent6", "E2E0D8");
        cores.put("hlink", "2F5D7C");
        cores.put("folHlink", "76766D");
        StringBuilder clr = new StringBuilder();
        for (Map.Entry<String, String> c : cores.entrySet()) {
            clr.append("<a:").append(c.getKey()).append("><a:srgbClr val=\"").append(c.getValue()).append("\"/></a:").append(c.getKey()).append('>');
        }
        String fonte = "<a:latin typeface=\"" + FONTE + "\"/><a:ea typeface=\"\"/><a:cs typeface=\"\"/>";
        String cheio = "<a:solidFill><a:schemeClr val=\"phClr\"/></a:solidFill>";
        String ln = "<a:ln w=\"6350\">" + cheio + "</a:ln>";
        String efeito = "<a:effectStyle><a:effectLst/></a:effectStyle>";
        return CAB + "<a:theme xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" name=\"Lumeris\"><a:themeElements>"
                + "<a:clrScheme name=\"Lumeris\">" + clr + "</a:clrScheme>"
                + "<a:fontScheme name=\"Lumeris\"><a:majorFont>" + fonte + "</a:majorFont><a:minorFont>" + fonte + "</a:minorFont></a:fontScheme>"
                + "<a:fmtScheme name=\"Lumeris\"><a:fillStyleLst>" + cheio.repeat(3) + "</a:fillStyleLst>"
                + "<a:lnStyleLst>" + ln.repeat(3) + "</a:lnStyleLst>"
                + "<a:effectStyleLst>" + efeito.repeat(3) + "</a:effectStyleLst>"
                + "<a:bgFillStyleLst>" + cheio.repeat(3) + "</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>";
    }

    /** O .pptx (bytes) com um slide por página. Todas as páginas no tamanho da primeira (paisagem). */
    public static byte[] montar(List<? extends Pdf.Pagina> paginas0, String titulo) {
        List<PaginaPPT> paginas = new ArrayList<>();
        for (Pdf.Pagina p : paginas0) paginas.add((PaginaPPT) p);
        double[] tam = paginas.isEmpty() ? PdfRico.PAISAGEM : paginas.get(0).tamanho;
        double largW = tam[0], altH = tam[1];
        Map<String, String> arqs = new LinkedHashMap<>();
        Map<String, byte[]> midias = new LinkedHashMap<>();
        Map<Imagem, String> nomesMidia = new IdentityHashMap<>();
        List<String> slidesCt = new ArrayList<>();
        for (int n = 1; n <= paginas.size(); n++) {
            PaginaPPT pg = paginas.get(n - 1);
            List<String[]> rels = new ArrayList<>();
            rels.add(rel("rId1", REL + "slideLayout", "../slideLayouts/slideLayout1.xml", ""));
            StringBuilder corpo = new StringBuilder();
            Map<String, String> usadas = new LinkedHashMap<>();
            for (Item item : pg.itens) {
                if (item.tipo().equals("xml")) {
                    corpo.append(item.xml());
                    continue;
                }
                if (item.tipo().equals("img")) {
                    Imagem img = (Imagem) item.obj();
                    if (!nomesMidia.containsKey(img)) {
                        boolean jpeg = img.original.length >= 2 && (img.original[0] & 255) == 0xFF && (img.original[1] & 255) == 0xD8;
                        String nome = "image" + (nomesMidia.size() + 1) + "." + (jpeg ? "jpeg" : "png");
                        nomesMidia.put(img, nome);
                        midias.put(nome, img.original);
                    }
                    String nome = nomesMidia.get(img);
                    if (!usadas.containsKey(nome)) {
                        usadas.put(nome, "rId" + (rels.size() + 1));
                        rels.add(rel(usadas.get(nome), REL + "image", "../media/" + nome, ""));
                    }
                    corpo.append(item.xml().replace("{RID}", usadas.get(nome)));
                } else {
                    String rid = "rId" + (rels.size() + 1);
                    rels.add(rel(rid, REL + "hyperlink", (String) item.obj(), " TargetMode=\"External\""));
                    corpo.append(item.xml().replace("{RID}", rid));
                }
            }
            arqs.put("ppt/slides/slide" + n + ".xml", CAB + "<p:sld " + NS + "><p:cSld><p:spTree>" + GRUPO + corpo + "</p:spTree></p:cSld>"
                    + "<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>");
            arqs.put("ppt/slides/_rels/slide" + n + ".xml.rels", rels(rels));
            slidesCt.add("<Override PartName=\"/ppt/slides/slide" + n + ".xml\" "
                    + "ContentType=\"application/vnd.openxmlformats-officedocument.presentationml.slide+xml\"/>");
        }
        int nSl = paginas.size();
        List<String[]> presRels = new ArrayList<>();
        presRels.add(rel("rId1", REL + "slideMaster", "slideMasters/slideMaster1.xml", ""));
        presRels.add(rel("rId2", REL + "theme", "theme/theme1.xml", ""));
        for (int k = 1; k <= nSl; k++) presRels.add(rel("rId" + (k + 2), REL + "slide", "slides/slide" + k + ".xml", ""));
        presRels.add(rel("rId" + (nSl + 3), REL + "presProps", "presProps.xml", ""));
        presRels.add(rel("rId" + (nSl + 4), REL + "viewProps", "viewProps.xml", ""));
        presRels.add(rel("rId" + (nSl + 5), REL + "tableStyles", "tableStyles.xml", ""));
        StringBuilder sldIds = new StringBuilder();
        for (int k = 1; k <= nSl; k++) sldIds.append("<p:sldId id=\"").append(255 + k).append("\" r:id=\"rId").append(k + 2).append("\"/>");
        arqs.put("ppt/presentation.xml", CAB + "<p:presentation " + NS + " saveSubsetFonts=\"1\">"
                + "<p:sldMasterIdLst><p:sldMasterId id=\"2147483648\" r:id=\"rId1\"/></p:sldMasterIdLst>"
                + "<p:sldIdLst>" + sldIds + "</p:sldIdLst><p:sldSz cx=\"" + e(largW) + "\" cy=\"" + e(altH) + "\"/>"
                + "<p:notesSz cx=\"6858000\" cy=\"9144000\"/></p:presentation>");
        arqs.put("ppt/_rels/presentation.xml.rels", rels(presRels));
        arqs.put("ppt/slideMasters/slideMaster1.xml", CAB + "<p:sldMaster " + NS + "><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val=\"FFFFFF\"/></a:solidFill>"
                + "<a:effectLst/></p:bgPr></p:bg>"
                + "<p:spTree>" + GRUPO + "</p:spTree></p:cSld>"
                + "<p:clrMap bg1=\"lt1\" tx1=\"dk1\" bg2=\"lt2\" tx2=\"dk2\" accent1=\"accent1\" accent2=\"accent2\" accent3=\"accent3\" "
                + "accent4=\"accent4\" accent5=\"accent5\" accent6=\"accent6\" hlink=\"hlink\" folHlink=\"folHlink\"/>"
                + "<p:sldLayoutIdLst><p:sldLayoutId id=\"2147483649\" r:id=\"rId1\"/></p:sldLayoutIdLst>"
                + "<p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz=\"3200\"/></a:lvl1pPr></p:titleStyle>"
                + "<p:bodyStyle><a:lvl1pPr><a:defRPr sz=\"1800\"/></a:lvl1pPr></p:bodyStyle>"
                + "<p:otherStyle><a:lvl1pPr><a:defRPr sz=\"1800\"/></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>");
        arqs.put("ppt/slideMasters/_rels/slideMaster1.xml.rels", rels(List.of(
                rel("rId1", REL + "slideLayout", "../slideLayouts/slideLayout1.xml", ""), rel("rId2", REL + "theme", "../theme/theme1.xml", ""))));
        arqs.put("ppt/slideLayouts/slideLayout1.xml", CAB + "<p:sldLayout " + NS + " preserve=\"1\"><p:cSld name=\"Em branco\"><p:spTree>" + GRUPO
                + "</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>");
        arqs.put("ppt/slideLayouts/_rels/slideLayout1.xml.rels", rels(List.<String[]>of(rel("rId1", REL + "slideMaster", "../slideMasters/slideMaster1.xml", ""))));
        arqs.put("ppt/theme/theme1.xml", tema());
        arqs.put("ppt/presProps.xml", CAB + "<p:presentationPr " + NS + "/>");
        arqs.put("ppt/viewProps.xml", CAB + "<p:viewPr " + NS + "/>");
        arqs.put("ppt/tableStyles.xml", CAB + "<a:tblStyleLst xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" "
                + "def=\"{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}\"/>");
        arqs.put("docProps/core.xml", CAB + "<cp:coreProperties xmlns:cp=\"http://schemas.openxmlformats.org/package/2006/metadata/core-properties\" "
                + "xmlns:dc=\"http://purl.org/dc/elements/1.1/\" xmlns:dcterms=\"http://purl.org/dc/terms/\" "
                + "xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\"><dc:title>" + txt(titulo) + "</dc:title>"
                + "<dc:creator>Lumeris Financeiro</dc:creator></cp:coreProperties>");
        arqs.put("docProps/app.xml", CAB + "<Properties xmlns=\"http://schemas.openxmlformats.org/officeDocument/2006/extended-properties\">"
                + "<Application>Lumeris Financeiro</Application><Slides>" + nSl + "</Slides></Properties>");
        arqs.put("_rels/.rels", rels(List.of(
                rel("rId1", REL + "officeDocument", "ppt/presentation.xml", ""),
                rel("rId2", "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties", "docProps/core.xml", ""),
                rel("rId3", REL + "extended-properties", "docProps/app.xml", ""))));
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
                + "<Override PartName=\"/docProps/app.xml\" ContentType=\"" + tipo + "extended-properties+xml\"/>"
                + String.join("", slidesCt) + "</Types>";
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        try (ZipOutputStream z = new ZipOutputStream(buf, StandardCharsets.UTF_8)) {
            z.setMethod(ZipOutputStream.DEFLATED);
            escreverZip(z, "[Content_Types].xml", ct.getBytes(StandardCharsets.UTF_8));
            for (Map.Entry<String, String> a : arqs.entrySet()) escreverZip(z, a.getKey(), a.getValue().getBytes(StandardCharsets.UTF_8));
            for (Map.Entry<String, byte[]> m : midias.entrySet()) {      // fotos já comprimidas: guardadas sem compressão (ZIP_STORED)
                byte[] d = m.getValue();
                ZipEntry ze = new ZipEntry("ppt/media/" + m.getKey());
                ze.setMethod(ZipEntry.STORED);
                ze.setSize(d.length);
                ze.setCompressedSize(d.length);
                CRC32 crc = new CRC32();
                crc.update(d);
                ze.setCrc(crc.getValue());
                z.putNextEntry(ze);
                z.write(d);
                z.closeEntry();
            }
        } catch (IOException ex) {
            throw new UncheckedIOException(ex);
        }
        return buf.toByteArray();
    }

    private static void escreverZip(ZipOutputStream z, String nome, byte[] dados) throws IOException {
        z.putNextEntry(new ZipEntry(nome));
        z.write(dados);
        z.closeEntry();
    }
}
