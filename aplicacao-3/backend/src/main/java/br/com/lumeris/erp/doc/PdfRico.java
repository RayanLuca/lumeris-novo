package br.com.lumeris.erp.doc;

import com.google.zxing.BarcodeFormat;
import com.google.zxing.EncodeHintType;
import com.google.zxing.WriterException;
import com.google.zxing.qrcode.QRCodeWriter;
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel;
import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicLong;
import java.util.zip.DataFormatException;
import java.util.zip.Deflater;
import java.util.zip.Inflater;

/**
 * PDF com cores, fotos e links, sem biblioteca externa (pdfdoc.py): página de tamanho próprio (paisagem), cor RGB,
 * imagens (JPEG direto; PNG decodificado aqui com transparência via SMask), links e QR Code. Páginas simples
 * ({@link Pdf.Pagina}, retrato) podem entrar no mesmo arquivo. O QR Code sai da ZXing (nível M, sem margem), no lugar do
 * qrcode_mini.py.
 */
public final class PdfRico {
    private PdfRico() {}

    public static final double[] PAISAGEM = {Pdf.A4[1], Pdf.A4[0]};
    private static final AtomicLong SEQ = new AtomicLong();

    // ------------------------------------------------------------------ imagens
    /** {largura, altura, componentes} do JPEG, lendo o marcador SOF. */
    public static int[] infoJpeg(byte[] b) {
        if (b.length < 2 || (b[0] & 255) != 0xFF || (b[1] & 255) != 0xD8) throw new IllegalArgumentException("Não é um JPEG.");
        int i = 2;
        while (i < b.length - 9) {
            if ((b[i] & 255) != 0xFF) {
                i++;
                continue;
            }
            int m = b[i + 1] & 255;
            if (m == 0xD8 || m == 0x01 || (m >= 0xD0 && m <= 0xD7)) {
                i += 2;
                continue;
            }
            int ln = ((b[i + 2] & 255) << 8) | (b[i + 3] & 255);
            if (m >= 0xC0 && m <= 0xCF && m != 0xC4 && m != 0xC8 && m != 0xCC) {
                int h = ((b[i + 5] & 255) << 8) | (b[i + 6] & 255), w = ((b[i + 7] & 255) << 8) | (b[i + 8] & 255);
                return new int[]{w, h, b[i + 9] & 255};
            }
            i += 2 + ln;
        }
        throw new IllegalArgumentException("JPEG sem tamanho (SOF).");
    }

    /** PNG 8 bits sem entrelaçamento: largura, altura, RGB e alfa (null quando todo opaco). */
    public record Png(int w, int h, byte[] rgb, byte[] alfa) {}

    public static Png decodificarPng(byte[] b) {
        byte[] sig = {(byte) 0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'};
        if (b.length < 8 || !Arrays.equals(Arrays.copyOf(b, 8), sig)) throw new IllegalArgumentException("Não é um PNG.");
        int pos = 8;
        ByteArrayOutputStream idat = new ByteArrayOutputStream();
        byte[] plte = null, trns = null;
        Integer w = null, h = null, prof = null, tipo = null, entrel = null;
        while (pos < b.length) {
            int ln = ByteBuffer.wrap(b, pos, 4).getInt();
            String t = new String(b, pos + 4, 4, StandardCharsets.ISO_8859_1);
            byte[] corpo = Arrays.copyOfRange(b, pos + 8, Math.min(b.length, pos + 8 + ln));
            pos += 12 + ln;
            switch (t) {
                case "IHDR" -> {
                    ByteBuffer bb = ByteBuffer.wrap(corpo);
                    w = bb.getInt();
                    h = bb.getInt();
                    prof = corpo[8] & 255;
                    tipo = corpo[9] & 255;
                    entrel = corpo[12] & 255;
                }
                case "PLTE" -> plte = corpo;
                case "tRNS" -> trns = corpo;
                case "IDAT" -> idat.write(corpo, 0, corpo.length);
                default -> { }
            }
            if (t.equals("IEND")) break;
        }
        if (prof == null || prof != 8 || (entrel != null && entrel != 0)) throw new IllegalArgumentException("PNG não suportado (use 8 bits sem entrelaçamento).");
        int ch = switch (tipo) {
            case 0, 3 -> 1;
            case 2 -> 3;
            case 4 -> 2;
            case 6 -> 4;
            default -> throw new IllegalArgumentException("PNG não suportado (use 8 bits sem entrelaçamento).");
        };
        byte[] raw = inflar(idat.toByteArray());
        int stride = w * ch, i = 0;
        byte[] px = new byte[stride * h];
        int[] ant = new int[stride];
        for (int lin = 0; lin < h; lin++) {
            int f = raw[i] & 255;
            int[] l = new int[stride];
            for (int k = 0; k < stride; k++) l[k] = raw[i + 1 + k] & 255;
            i += 1 + stride;
            for (int k = 0; k < stride; k++) {
                int a = k >= ch ? l[k - ch] : 0, bb = ant[k], c = k >= ch ? ant[k - ch] : 0;
                switch (f) {
                    case 1 -> l[k] = (l[k] + a) & 255;
                    case 2 -> l[k] = (l[k] + bb) & 255;
                    case 3 -> l[k] = (l[k] + (a + bb) / 2) & 255;
                    case 4 -> {
                        int p = a + bb - c, pa = Math.abs(p - a), pb = Math.abs(p - bb), pc = Math.abs(p - c);
                        l[k] = (l[k] + (pa <= pb && pa <= pc ? a : pb <= pc ? bb : c)) & 255;
                    }
                    default -> { }
                }
            }
            for (int k = 0; k < stride; k++) px[lin * stride + k] = (byte) l[k];
            ant = l;
        }
        ByteArrayOutputStream rgb = new ByteArrayOutputStream();
        byte[] alfa = new byte[w * h];
        boolean temAlfa = false;
        for (int k = 0, n = 0; k < px.length; k += ch, n++) {
            int a = 255;
            if (tipo == 3) {
                int idx = px[k] & 255;
                rgb.write(plte, idx * 3, 3);
                a = trns != null && idx < trns.length ? trns[idx] & 255 : 255;
            } else if (tipo == 0 || tipo == 4) {
                rgb.write(px[k]);
                rgb.write(px[k]);
                rgb.write(px[k]);
                a = tipo == 4 ? px[k + 1] & 255 : 255;
            } else {
                rgb.write(px, k, 3);
                a = tipo == 6 ? px[k + 3] & 255 : 255;
            }
            alfa[n] = (byte) a;
            if (a != 255) temAlfa = true;
        }
        return new Png(w, h, rgb.toByteArray(), temAlfa ? alfa : null);
    }

    static byte[] inflar(byte[] d) {
        Inflater inf = new Inflater();
        inf.setInput(d);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[65536];
        try {
            while (!inf.finished()) {
                int n = inf.inflate(buf);
                if (n == 0 && (inf.needsInput() || inf.needsDictionary())) break;
                out.write(buf, 0, n);
            }
        } catch (DataFormatException e) {
            throw new IllegalArgumentException("PNG corrompido.");
        } finally {
            inf.end();
        }
        return out.toByteArray();
    }

    static byte[] comprimir(byte[] d) {
        Deflater def = new Deflater();
        def.setInput(d);
        def.finish();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[65536];
        while (!def.finished()) out.write(buf, 0, def.deflate(buf));
        def.end();
        return out.toByteArray();
    }

    /** Imagem pronta para o PDF (o mesmo objeto pode aparecer em várias páginas). */
    public static final class Imagem {
        public final byte[] original;
        public final int w, h;
        final String tipo, cores, nome;
        final byte[] dados, alfa;

        public Imagem(byte[] dados) {
            this.original = dados;
            if (dados.length >= 2 && (dados[0] & 255) == 0xFF && (dados[1] & 255) == 0xD8) {
                int[] i = infoJpeg(dados);
                w = i[0];
                h = i[1];
                tipo = "jpeg";
                this.dados = dados;
                cores = i[2] == 1 ? "/DeviceGray" : i[2] == 4 ? "/DeviceCMYK" : "/DeviceRGB";
                alfa = null;
            } else {
                Png p = decodificarPng(dados);
                w = p.w();
                h = p.h();
                tipo = "rgb";
                this.dados = comprimir(p.rgb());
                cores = "/DeviceRGB";
                alfa = p.alfa() != null ? comprimir(p.alfa()) : null;
            }
            nome = "Im" + SEQ.incrementAndGet();
        }

        public double proporcao() {
            return h != 0 ? (double) w / h : 1;
        }
    }

    public static double[] rgb(String hexa) {
        String h = hexa.startsWith("#") ? hexa.substring(1) : hexa;
        return new double[]{Integer.parseInt(h.substring(0, 2), 16) / 255.0, Integer.parseInt(h.substring(2, 4), 16) / 255.0,
                Integer.parseInt(h.substring(4, 6), 16) / 255.0};
    }

    static String cor(double[] c) {
        return Pdf.f(c[0], 3) + " " + Pdf.f(c[1], 3) + " " + Pdf.f(c[2], 3);
    }

    /** Matriz do QR Code (true = módulo escuro), sem a margem branca; nível de correção M. */
    public static boolean[][] qr(String texto) {
        try {
            var hints = new java.util.EnumMap<EncodeHintType, Object>(EncodeHintType.class);
            hints.put(EncodeHintType.ERROR_CORRECTION, ErrorCorrectionLevel.M);
            hints.put(EncodeHintType.CHARACTER_SET, "UTF-8");
            hints.put(EncodeHintType.MARGIN, 0);
            var m = new QRCodeWriter().encode(texto, BarcodeFormat.QR_CODE, 1, 1, hints);
            int n = m.getWidth();
            boolean[][] out = new boolean[n][n];
            for (int y = 0; y < n; y++) for (int x = 0; x < n; x++) out[y][x] = m.get(x, y);
            return out;
        } catch (WriterException e) {
            throw new IllegalArgumentException("Texto grande demais para o QR Code.");
        }
    }

    // ------------------------------------------------------------------ página
    public static class PaginaRica extends Pdf.Pagina {
        public final double[] tamanho;
        public final Map<String, Imagem> imagens = new LinkedHashMap<>();
        public final List<Object[]> links = new ArrayList<>();

        public PaginaRica() {
            this(PAISAGEM);
        }

        public PaginaRica(double[] tamanho) {
            this.tamanho = tamanho;
        }

        @Override
        protected double y(double y) {
            return tamanho[1] - y;
        }

        public void caixa(double x, double y, double w, double h, String corHex, String borda, double larg) {
            op(cor(rgb(corHex)) + " rg " + Pdf.f(x, 2) + " " + Pdf.f(y(y + h), 2) + " " + Pdf.f(w, 2) + " " + Pdf.f(h, 2) + " re f 0 g");
            if (borda != null) {
                op(cor(rgb(borda)) + " RG " + Pdf.f(larg, 2) + " w " + Pdf.f(x, 2) + " " + Pdf.f(y(y + h), 2) + " " + Pdf.f(w, 2) + " "
                        + Pdf.f(h, 2) + " re S 0 G");
            }
        }

        public void caixa(double x, double y, double w, double h, String corHex) {
            caixa(x, y, w, h, corHex, null, 0.8);
        }

        public void traco(double x1, double y1, double x2, double y2, String corHex, double larg) {
            op(cor(rgb(corHex)) + " RG " + Pdf.f(larg, 2) + " w " + Pdf.f(x1, 2) + " " + Pdf.f(y(y1), 2) + " m " + Pdf.f(x2, 2) + " "
                    + Pdf.f(y(y2), 2) + " l S 0 G");
        }

        /** Arco de Bézier: pontos = {x0,y0, c1x,c1y, c2x,c2y, x1,y1}. */
        public void curva(double[] p, String corHex, double larg) {
            op(cor(rgb(corHex)) + " RG " + Pdf.f(larg, 2) + " w 1 J " + Pdf.f(p[0], 2) + " " + Pdf.f(y(p[1]), 2) + " m "
                    + Pdf.f(p[2], 2) + " " + Pdf.f(y(p[3]), 2) + " " + Pdf.f(p[4], 2) + " " + Pdf.f(y(p[5]), 2) + " " + Pdf.f(p[6], 2) + " "
                    + Pdf.f(y(p[7]), 2) + " c S 0 G 0 J");
        }

        public void escrever(double x, double y, Object txt, double tam, boolean negrito, String corHex, String alinhar, double maxw) {
            op(cor(rgb(corHex)) + " rg");
            texto(x, y, txt, tam, negrito, alinhar, maxw);
            op("0 g");
        }

        public void escrever(double x, double y, Object txt, double tam) {
            escrever(x, y, txt, tam, false, "#1E1E1E", "e", 0);
        }

        /** Texto com quebra de linha; devolve o y logo abaixo do último. maxLinhas <= 0 = sem limite. */
        public double paragrafo(double x, double y, Object txt, double tam, double maxw, String corHex, double entre, boolean negrito, int maxLinhas) {
            List<String> linhas = new ArrayList<>(Pdf.quebrar(txt, tam, maxw, negrito));
            if (maxLinhas > 0 && linhas.size() > maxLinhas) {
                linhas = new ArrayList<>(linhas.subList(0, maxLinhas));
                linhas.set(maxLinhas - 1, linhas.get(maxLinhas - 1).replaceAll("[ .,;]+$", "") + "…");
            }
            for (int k = 0; k < linhas.size(); k++) escrever(x, y + tam + k * tam * entre, linhas.get(k), tam, negrito, corHex, "e", 0);
            return y + tam + linhas.size() * tam * entre;
        }

        public double paragrafo(double x, double y, Object txt, double tam, double maxw) {
            return paragrafo(x, y, txt, tam, maxw, "#333333", 1.45, false, 0);
        }

        /** Desenha a imagem: cobrir corta para preencher a caixa; senão cabe inteira, centralizada. Devolve {dx,dy,dw,dh}. */
        public double[] imagem(Imagem img, double x, double y, double w, double h, boolean cobrir, String moldura) {
            imagens.put(img.nome, img);
            double esc = cobrir ? Math.max(w / img.w, h / img.h) : Math.min(w / img.w, h / img.h);
            double dw = img.w * esc, dh = img.h * esc, dx = x + (w - dw) / 2, dy = y + (h - dh) / 2;
            if (moldura != null) {
                if (cobrir) caixa(x - 3, y - 3, w + 6, h + 6, moldura);
                else caixa(dx - 3, dy - 3, dw + 6, dh + 6, moldura);
            }
            String recorte = cobrir ? "q " + Pdf.f(x, 2) + " " + Pdf.f(y(y + h), 2) + " " + Pdf.f(w, 2) + " " + Pdf.f(h, 2) + " re W n " : "q ";
            op(recorte + Pdf.f(dw, 2) + " 0 0 " + Pdf.f(dh, 2) + " " + Pdf.f(dx, 2) + " " + Pdf.f(y(dy + dh), 2) + " cm /" + img.nome + " Do Q");
            return new double[]{dx, dy, dw, dh};
        }

        public void circulo(double cx, double cy, double r, String corHex, String borda, double larg) {
            double k = 0.5523 * r, y = y(cy);
            String caminho = Pdf.f(cx + r, 2) + " " + Pdf.f(y, 2) + " m " + Pdf.f(cx + r, 2) + " " + Pdf.f(y + k, 2) + " " + Pdf.f(cx + k, 2) + " "
                    + Pdf.f(y + r, 2) + " " + Pdf.f(cx, 2) + " " + Pdf.f(y + r, 2) + " c "
                    + Pdf.f(cx - k, 2) + " " + Pdf.f(y + r, 2) + " " + Pdf.f(cx - r, 2) + " " + Pdf.f(y + k, 2) + " " + Pdf.f(cx - r, 2) + " "
                    + Pdf.f(y, 2) + " c "
                    + Pdf.f(cx - r, 2) + " " + Pdf.f(y - k, 2) + " " + Pdf.f(cx - k, 2) + " " + Pdf.f(y - r, 2) + " " + Pdf.f(cx, 2) + " "
                    + Pdf.f(y - r, 2) + " c "
                    + Pdf.f(cx + k, 2) + " " + Pdf.f(y - r, 2) + " " + Pdf.f(cx + r, 2) + " " + Pdf.f(y - k, 2) + " " + Pdf.f(cx + r, 2) + " "
                    + Pdf.f(y, 2) + " c";
            if (borda != null) op(cor(rgb(corHex)) + " rg " + cor(rgb(borda)) + " RG " + Pdf.f(larg, 2) + " w " + caminho + " B 0 g 0 G");
            else op(cor(rgb(corHex)) + " rg " + caminho + " f 0 g");
        }

        public void link(double x, double y, double w, double h, String url) {
            links.add(new Object[]{x, y(y + h), x + w, y(y), url});
        }

        public void qr(double x, double y, double lado, boolean[][] matriz, String corHex) {
            int n = matriz.length;
            double m = lado / n;
            StringBuilder sb = new StringBuilder(cor(rgb(corHex)) + " rg");
            for (int i = 0; i < n; i++) {
                for (int j = 0; j < n; j++) {
                    if (matriz[i][j]) {
                        sb.append(' ').append(Pdf.f(x + j * m, 2)).append(' ').append(Pdf.f(y(y + (i + 1) * m), 2)).append(' ')
                                .append(Pdf.f(m + 0.05, 2)).append(' ').append(Pdf.f(m + 0.05, 2)).append(" re");
                    }
                }
            }
            sb.append(" f 0 g");
            op(sb.toString());
        }
    }

    /** PDF com páginas ricas (paisagem, imagens, links) e páginas simples do DANFE/DANFSe (retrato). */
    public static byte[] montar(List<? extends Pdf.Pagina> paginas, String titulo) {
        Pdf.Objetos o = new Pdf.Objetos();
        int f1 = o.add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
        int f2 = o.add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
        Map<String, Integer> xobj = new LinkedHashMap<>();
        for (Pdf.Pagina p : paginas) {
            if (!(p instanceof PaginaRica pr)) continue;
            for (Map.Entry<String, Imagem> e : pr.imagens.entrySet()) {
                if (xobj.containsKey(e.getKey())) continue;
                Imagem img = e.getValue();
                String smask = "";
                if (img.alfa != null) {
                    int sid = o.add(Pdf.concat("<< /Type /XObject /Subtype /Image /Width " + img.w + " /Height " + img.h
                            + " /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length " + img.alfa.length + " >>\nstream\n",
                            img.alfa, "\nendstream"));
                    smask = " /SMask " + sid + " 0 R";
                }
                String filtro = img.tipo.equals("jpeg") ? "/DCTDecode" : "/FlateDecode";
                xobj.put(e.getKey(), o.add(Pdf.concat("<< /Type /XObject /Subtype /Image /Width " + img.w + " /Height " + img.h + " /ColorSpace "
                        + img.cores + " /BitsPerComponent 8 /Filter " + filtro + smask + " /Length " + img.dados.length + " >>\nstream\n",
                        img.dados, "\nendstream")));
            }
        }
        int pai = o.n() + 1;
        for (Pdf.Pagina p : paginas) pai += 2 + (p instanceof PaginaRica pr ? pr.links.size() : 0);
        List<Integer> kids = new ArrayList<>();
        for (Pdf.Pagina p : paginas) {
            byte[] c = p.conteudo();
            int cid = o.add(Pdf.concat("<< /Length " + c.length + " >>\nstream\n", c, "\nendstream"));
            double[] tam = p instanceof PaginaRica pr ? pr.tamanho : Pdf.A4;
            List<Integer> anots = new ArrayList<>();
            if (p instanceof PaginaRica pr) {
                for (Object[] l : pr.links) {
                    anots.add(o.add(Pdf.concat("<< /Type /Annot /Subtype /Link /Border [0 0 0] /Rect [" + Pdf.f((double) l[0], 2) + " "
                            + Pdf.f((double) l[1], 2) + " " + Pdf.f((double) l[2], 2) + " " + Pdf.f((double) l[3], 2) + "] /A << /S /URI /URI (",
                            Pdf.pdfTxt(l[4]), ") >> >>")));
                }
            }
            StringBuilder rec = new StringBuilder("/Font << /F1 " + f1 + " 0 R /F2 " + f2 + " 0 R >>");
            if (p instanceof PaginaRica pr && !pr.imagens.isEmpty()) {
                rec.append(" /XObject << ");
                int i = 0;
                for (String n : pr.imagens.keySet()) rec.append(i++ > 0 ? " " : "").append('/').append(n).append(' ').append(xobj.get(n)).append(" 0 R");
                rec.append(" >>");
            }
            StringBuilder an = new StringBuilder();
            if (!anots.isEmpty()) {
                an.append(" /Annots [");
                for (int i = 0; i < anots.size(); i++) an.append(i > 0 ? " " : "").append(anots.get(i)).append(" 0 R");
                an.append(']');
            }
            kids.add(o.add("<< /Type /Page /Parent " + pai + " 0 R /MediaBox [0 0 " + Pdf.f(tam[0], 2) + " " + Pdf.f(tam[1], 2) + "] /Contents " + cid
                    + " 0 R /Resources << " + rec + " >>" + an + " >>"));
        }
        return o.fechar(kids, pai, titulo);
    }
}
