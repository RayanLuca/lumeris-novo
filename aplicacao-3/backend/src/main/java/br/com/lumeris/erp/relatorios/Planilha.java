package br.com.lumeris.erp.relatorios;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.TreeMap;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;
import javax.xml.parsers.DocumentBuilderFactory;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.Node;
import org.w3c.dom.NodeList;

/**
 * Planilha .xlsx sem biblioteca externa (o pom não tem Apache POI; os outros ramos fizeram igual): o pouco do openpyxl que
 * exporters.py e importers.py usam. Gravação: valores, fonte (negrito/itálico/tamanho/cor), fundo, alinhamento, borda de
 * cima, formato de número, largura de coluna, altura de linha, painel congelado, sem linhas de grade e auto-filtro.
 * Leitura (load_workbook com data_only=False): fórmula vem como "=texto", número inteiro como Long, decimal como Double,
 * data como LocalDateTime, texto como String; max_row/max_column pelas células gravadas.
 */
public final class Planilha {
    // ------------------------------------------------------------------ gravação
    public record Fonte(boolean negrito, boolean italico, Double tamanho, String cor) {}

    public record Alinhamento(String horizontal, String vertical, boolean quebra) {}

    public static final class Celula {
        Object valor;
        Fonte fonte;
        String fundo;
        Alinhamento alinhamento;
        boolean bordaTopo;
        String bordaCor;
        String formato;

        public Celula fonte(Fonte f) {
            fonte = f;
            return this;
        }

        public Celula negrito() {
            return fonte(new Fonte(true, false, null, null));
        }

        public Celula fundo(String cor) {
            fundo = cor;
            return this;
        }

        public Celula alinhar(Alinhamento a) {
            alinhamento = a;
            return this;
        }

        public Celula formato(String f) {
            formato = f;
            return this;
        }

        public Celula bordaTopo(String cor) {
            bordaTopo = true;
            bordaCor = cor;
            return this;
        }
    }

    public static final class Aba {
        public final String nome;
        final TreeMap<Integer, TreeMap<Integer, Celula>> celulas = new TreeMap<>();
        final Map<Integer, Double> larguras = new TreeMap<>();
        final Map<Integer, Double> alturas = new TreeMap<>();
        String congelar;
        boolean grade = true;
        String filtro;

        Aba(String nome) {
            this.nome = nome;
        }

        /** ws.cell(r, c): cria a célula se não existe. */
        public Celula cell(int r, int c) {
            return celulas.computeIfAbsent(r, k -> new TreeMap<>()).computeIfAbsent(c, k -> new Celula());
        }

        /** ws.cell(r, c, valor): como no openpyxl, valor None não apaga o que já estava. */
        public Celula cell(int r, int c, Object v) {
            Celula x = cell(r, c);
            if (v != null) x.valor = v;
            return x;
        }

        public void largura(int col, double w) {
            larguras.put(col, w);
        }

        public void largura(String letra, double w) {
            larguras.put(colunaNum(letra), w);
        }

        public void altura(int linha, double h) {
            alturas.put(linha, h);
        }

        public void congelar(String ref) {
            congelar = ref;
        }

        public void semGrade() {
            grade = false;
        }

        public void filtro(String ref) {
            filtro = ref;
        }
    }

    final List<Aba> abas = new ArrayList<>();

    public Aba criar(String nome) {
        Aba a = new Aba(nome);
        abas.add(a);
        return a;
    }

    public static String letra(int col) {
        StringBuilder b = new StringBuilder();
        while (col > 0) {
            int r = (col - 1) % 26;
            b.insert(0, (char) ('A' + r));
            col = (col - 1) / 26;
        }
        return b.toString();
    }

    public static int colunaNum(String letras) {
        int n = 0;
        for (char ch : letras.toUpperCase().toCharArray()) if (ch >= 'A' && ch <= 'Z') n = n * 26 + (ch - 'A' + 1);
        return n;
    }

    static String esc(String s) {
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c < 32 && c != '\t' && c != '\n' && c != '\r') continue;
            switch (c) {
                case '&' -> b.append("&amp;");
                case '<' -> b.append("&lt;");
                case '>' -> b.append("&gt;");
                case '"' -> b.append("&quot;");
                default -> b.append(c);
            }
        }
        return b.toString();
    }

    record Xf(int fonte, int fundo, int borda, int fmt, Alinhamento al) {}

    public byte[] salvar() {
        List<Fonte> fontes = new ArrayList<>(List.of(new Fonte(false, false, null, null)));
        List<String> fundos = new ArrayList<>();
        List<String> bordas = new ArrayList<>();
        bordas.add(null);
        Map<String, Integer> formatos = new LinkedHashMap<>();
        List<Xf> xfs = new ArrayList<>(List.of(new Xf(0, 0, 0, 0, null)));
        Map<Xf, Integer> xfIdx = new HashMap<>();
        xfIdx.put(xfs.get(0), 0);
        List<String> folhas = new ArrayList<>();
        for (Aba a : abas) {
            StringBuilder sd = new StringBuilder();
            int maxR = 1, maxC = 1;
            for (Map.Entry<Integer, TreeMap<Integer, Celula>> lin : a.celulas.entrySet()) {
                int r = lin.getKey();
                maxR = Math.max(maxR, r);
                sd.append("<row r=\"").append(r).append("\"");
                Double h = a.alturas.get(r);
                if (h != null) sd.append(" ht=\"").append(h).append("\" customHeight=\"1\"");
                sd.append(">");
                for (Map.Entry<Integer, Celula> ce : lin.getValue().entrySet()) {
                    int c = ce.getKey();
                    maxC = Math.max(maxC, c);
                    Celula x = ce.getValue();
                    Object v = x.valor;
                    String fmt = x.formato;
                    if ((v instanceof LocalDate || v instanceof LocalDateTime) && fmt == null) fmt = "yyyy-mm-dd h:mm:ss";
                    int fi = 0, fu = 0, bo = 0, nf = 0;
                    if (x.fonte != null) {
                        fi = fontes.indexOf(x.fonte);
                        if (fi < 0) {
                            fontes.add(x.fonte);
                            fi = fontes.size() - 1;
                        }
                    }
                    if (x.fundo != null) {
                        fu = fundos.indexOf(x.fundo);
                        if (fu < 0) {
                            fundos.add(x.fundo);
                            fu = fundos.size() - 1;
                        }
                        fu += 2;
                    }
                    if (x.bordaTopo) {
                        bo = bordas.indexOf(x.bordaCor);
                        if (bo < 1) {
                            bordas.add(x.bordaCor);
                            bo = bordas.size() - 1;
                        }
                    }
                    if (fmt != null) nf = formatos.computeIfAbsent(fmt, k -> 164 + formatos.size());
                    Xf xf = new Xf(fi, fu, bo, nf, x.alinhamento);
                    Integer s = xfIdx.get(xf);
                    if (s == null) {
                        xfs.add(xf);
                        s = xfs.size() - 1;
                        xfIdx.put(xf, s);
                    }
                    String ref = letra(c) + r;
                    sd.append("<c r=\"").append(ref).append("\"").append(s != 0 ? " s=\"" + s + "\"" : "");
                    if (v == null) sd.append("/>");
                    else if (v instanceof Boolean bo2) sd.append(" t=\"b\"><v>").append(bo2 ? 1 : 0).append("</v></c>");
                    else if (v instanceof Number n) {
                        double d = n.doubleValue();
                        if (Double.isNaN(d) || Double.isInfinite(d)) sd.append(" t=\"str\"><v>").append(Double.isNaN(d) ? "nan" : d > 0 ? "inf" : "-inf").append("</v></c>");
                        else sd.append("><v>").append(n instanceof Double || n instanceof Float ? Double.toString(d) : n.toString()).append("</v></c>");
                    } else if (v instanceof LocalDate || v instanceof LocalDateTime) {
                        LocalDateTime t = v instanceof LocalDate ld ? ld.atStartOfDay() : (LocalDateTime) v;
                        double serial = ChronoUnit.SECONDS.between(LocalDateTime.of(1899, 12, 30, 0, 0), t) / 86400.0;
                        sd.append("><v>").append(serial == Math.floor(serial) ? Long.toString((long) serial) : Double.toString(serial)).append("</v></c>");
                    } else {
                        String t = String.valueOf(v);
                        if (t.startsWith("=")) sd.append("><f>").append(esc(t.substring(1))).append("</f></c>");
                        else sd.append(" t=\"inlineStr\"><is><t xml:space=\"preserve\">").append(esc(t)).append("</t></is></c>");
                    }
                }
                sd.append("</row>");
            }
            StringBuilder ws = new StringBuilder("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>"
                    + "<worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" "
                    + "xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\">");
            ws.append("<dimension ref=\"A1:").append(letra(maxC)).append(maxR).append("\"/>");
            ws.append("<sheetViews><sheetView workbookViewId=\"0\"").append(a.grade ? "" : " showGridLines=\"0\"")
                    .append(abas.get(0) == a ? " tabSelected=\"1\"" : "").append(">");
            if (a.congelar != null) {
                String letras = a.congelar.replaceAll("[0-9]", "");
                int col = colunaNum(letras), row = Integer.parseInt(a.congelar.replaceAll("[A-Za-z]", ""));
                int xs = col - 1, ys = row - 1;
                String pane = xs > 0 && ys > 0 ? "bottomRight" : ys > 0 ? "bottomLeft" : "topRight";
                ws.append("<pane").append(xs > 0 ? " xSplit=\"" + xs + "\"" : "").append(ys > 0 ? " ySplit=\"" + ys + "\"" : "")
                        .append(" topLeftCell=\"").append(a.congelar).append("\" activePane=\"").append(pane).append("\" state=\"frozen\"/>")
                        .append("<selection pane=\"").append(pane).append("\" activeCell=\"").append(a.congelar).append("\" sqref=\"").append(a.congelar).append("\"/>");
            }
            ws.append("</sheetView></sheetViews><sheetFormatPr defaultRowHeight=\"15\"/>");
            if (!a.larguras.isEmpty()) {
                ws.append("<cols>");
                for (Map.Entry<Integer, Double> l : a.larguras.entrySet()) {
                    ws.append("<col min=\"").append(l.getKey()).append("\" max=\"").append(l.getKey()).append("\" width=\"").append(l.getValue())
                            .append("\" customWidth=\"1\"/>");
                }
                ws.append("</cols>");
            }
            ws.append("<sheetData>").append(sd).append("</sheetData>");
            if (a.filtro != null) ws.append("<autoFilter ref=\"").append(a.filtro).append("\"/>");
            ws.append("<pageMargins left=\"0.75\" right=\"0.75\" top=\"1\" bottom=\"1\" header=\"0.5\" footer=\"0.5\"/></worksheet>");
            folhas.add(ws.toString());
        }
        // estilos
        StringBuilder st = new StringBuilder("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>"
                + "<styleSheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\">");
        if (!formatos.isEmpty()) {
            st.append("<numFmts count=\"").append(formatos.size()).append("\">");
            for (Map.Entry<String, Integer> f : formatos.entrySet()) st.append("<numFmt numFmtId=\"").append(f.getValue()).append("\" formatCode=\"").append(esc(f.getKey())).append("\"/>");
            st.append("</numFmts>");
        }
        st.append("<fonts count=\"").append(fontes.size()).append("\">");
        for (Fonte f : fontes) {
            st.append("<font>").append(f.negrito() ? "<b/>" : "").append(f.italico() ? "<i/>" : "")
                    .append("<sz val=\"").append(f.tamanho() == null ? 11 : f.tamanho()).append("\"/>")
                    .append(f.cor() != null ? "<color rgb=\"FF" + f.cor() + "\"/>" : "<color theme=\"1\"/>").append("<name val=\"Calibri\"/><family val=\"2\"/></font>");
        }
        st.append("</fonts><fills count=\"").append(fundos.size() + 2).append("\"><fill><patternFill patternType=\"none\"/></fill><fill><patternFill patternType=\"gray125\"/></fill>");
        for (String f : fundos) st.append("<fill><patternFill patternType=\"solid\"><fgColor rgb=\"FF").append(f).append("\"/><bgColor indexed=\"64\"/></patternFill></fill>");
        st.append("</fills><borders count=\"").append(bordas.size()).append("\">");
        for (String b : bordas) {
            if (b == null && bordas.indexOf(b) == 0) st.append("<border><left/><right/><top/><bottom/><diagonal/></border>");
            else st.append("<border><left/><right/><top style=\"thin\">").append(b != null ? "<color rgb=\"FF" + b + "\"/>" : "").append("</top><bottom/><diagonal/></border>");
        }
        st.append("</borders><cellStyleXfs count=\"1\"><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\"/></cellStyleXfs>");
        st.append("<cellXfs count=\"").append(xfs.size()).append("\">");
        for (Xf x : xfs) {
            st.append("<xf numFmtId=\"").append(x.fmt()).append("\" fontId=\"").append(x.fonte()).append("\" fillId=\"").append(x.fundo())
                    .append("\" borderId=\"").append(x.borda()).append("\" xfId=\"0\"")
                    .append(x.fmt() != 0 ? " applyNumberFormat=\"1\"" : "").append(x.fonte() != 0 ? " applyFont=\"1\"" : "")
                    .append(x.fundo() != 0 ? " applyFill=\"1\"" : "").append(x.borda() != 0 ? " applyBorder=\"1\"" : "");
            if (x.al() != null) {
                st.append(" applyAlignment=\"1\"><alignment").append(x.al().horizontal() != null ? " horizontal=\"" + x.al().horizontal() + "\"" : "")
                        .append(x.al().vertical() != null ? " vertical=\"" + x.al().vertical() + "\"" : "").append(x.al().quebra() ? " wrapText=\"1\"" : "")
                        .append("/></xf>");
            } else st.append("/>");
        }
        st.append("</cellXfs><cellStyles count=\"1\"><cellStyle name=\"Normal\" xfId=\"0\" builtinId=\"0\"/></cellStyles></styleSheet>");

        Map<String, String> arqs = new LinkedHashMap<>();
        StringBuilder ct = new StringBuilder("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>"
                + "<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">"
                + "<Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>"
                + "<Default Extension=\"xml\" ContentType=\"application/xml\"/>"
                + "<Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/>"
                + "<Override PartName=\"/xl/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml\"/>");
        StringBuilder wb = new StringBuilder("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>"
                + "<workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" "
                + "xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><bookViews><workbookView activeTab=\"0\"/></bookViews><sheets>");
        StringBuilder rels = new StringBuilder("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>"
                + "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">");
        StringBuilder nomesDef = new StringBuilder();
        for (int i = 0; i < abas.size(); i++) {
            int n = i + 1;
            arqs.put("xl/worksheets/sheet" + n + ".xml", folhas.get(i));
            ct.append("<Override PartName=\"/xl/worksheets/sheet").append(n)
                    .append(".xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/>");
            wb.append("<sheet name=\"").append(esc(abas.get(i).nome)).append("\" sheetId=\"").append(n).append("\" r:id=\"rId").append(n).append("\"/>");
            rels.append("<Relationship Id=\"rId").append(n)
                    .append("\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet").append(n).append(".xml\"/>");
            if (abas.get(i).filtro != null) {
                String[] p = abas.get(i).filtro.split(":");
                nomesDef.append("<definedName name=\"_xlnm._FilterDatabase\" localSheetId=\"").append(i).append("\" hidden=\"1\">'")
                        .append(esc(abas.get(i).nome.replace("'", "''"))).append("'!$").append(p[0].replaceAll("[0-9]", "")).append("$")
                        .append(p[0].replaceAll("[A-Za-z]", "")).append(":$").append(p[1].replaceAll("[0-9]", "")).append("$").append(p[1].replaceAll("[A-Za-z]", ""))
                        .append("</definedName>");
            }
        }
        wb.append("</sheets>");
        if (nomesDef.length() > 0) wb.append("<definedNames>").append(nomesDef).append("</definedNames>");
        wb.append("</workbook>");
        rels.append("<Relationship Id=\"rId").append(abas.size() + 1)
                .append("\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/></Relationships>");
        ct.append("</Types>");
        arqs.put("xl/workbook.xml", wb.toString());
        arqs.put("xl/_rels/workbook.xml.rels", rels.toString());
        arqs.put("xl/styles.xml", st.toString());
        arqs.put("_rels/.rels", "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>"
                + "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">"
                + "<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"xl/workbook.xml\"/>"
                + "</Relationships>");
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        try (ZipOutputStream z = new ZipOutputStream(buf)) {
            z.putNextEntry(new ZipEntry("[Content_Types].xml"));
            z.write(ct.toString().getBytes(StandardCharsets.UTF_8));
            z.closeEntry();
            for (Map.Entry<String, String> e : arqs.entrySet()) {
                z.putNextEntry(new ZipEntry(e.getKey()));
                z.write(e.getValue().getBytes(StandardCharsets.UTF_8));
                z.closeEntry();
            }
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        return buf.toByteArray();
    }

    // ------------------------------------------------------------------ leitura
    /** Aba lida: valores por (linha, coluna), base 1. */
    public static final class Folha {
        public final String title;
        final Map<Long, Object> valores = new HashMap<>();
        public int maxRow = 1, maxColumn = 1;

        Folha(String title) {
            this.title = title;
        }

        public Object cell(int r, int c) {
            return valores.get(((long) r << 20) | c);
        }

        public Object cell(String ref) {
            String letras = ref.replaceAll("[0-9]", "");
            return cell(Integer.parseInt(ref.replaceAll("[A-Za-z]", "")), colunaNum(letras));
        }
    }

    static Document xml(byte[] b) {
        try {
            DocumentBuilderFactory f = DocumentBuilderFactory.newInstance();
            f.setNamespaceAware(false);
            f.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
            f.setExpandEntityReferences(false);
            return f.newDocumentBuilder().parse(new ByteArrayInputStream(b));
        } catch (Exception e) {
            throw new IllegalArgumentException("arquivo não é uma planilha .xlsx válida (" + e.getMessage() + ")");
        }
    }

    static List<Element> filhos(Node pai, String tag) {
        List<Element> out = new ArrayList<>();
        NodeList nl = pai.getChildNodes();
        for (int i = 0; i < nl.getLength(); i++) {
            if (nl.item(i) instanceof Element e && (e.getTagName().equals(tag) || e.getTagName().endsWith(":" + tag))) out.add(e);
        }
        return out;
    }

    static List<Element> todos(Node pai, String tag) {
        List<Element> out = new ArrayList<>();
        if (pai instanceof Document d) pai = d.getDocumentElement();
        NodeList nl = ((Element) pai).getElementsByTagName("*");
        for (int i = 0; i < nl.getLength(); i++) {
            Element e = (Element) nl.item(i);
            if (e.getTagName().equals(tag) || e.getTagName().endsWith(":" + tag)) out.add(e);
        }
        return out;
    }

    static String textoT(Element e) {
        StringBuilder b = new StringBuilder();
        for (Element t : todos(e, "t")) {
            Node p = t.getParentNode();
            if (p instanceof Element pe && (pe.getTagName().equals("rPh") || pe.getTagName().endsWith(":rPh"))) continue;
            b.append(t.getTextContent());
        }
        return b.toString();
    }

    static boolean formatoData(String code) {
        String s = code.replaceAll("\"[^\"]*\"", "").replaceAll("\\[[^\\]]*\\]", "").replaceAll("\\\\.", "").toLowerCase();
        if (s.equals("general")) return false;
        return s.matches(".*[dmyhs].*");
    }

    /** openpyxl.load_workbook(path, data_only=False).worksheets */
    public static List<Folha> ler(byte[] dados) {
        Map<String, byte[]> arq = new HashMap<>();
        try (ZipInputStream z = new ZipInputStream(new ByteArrayInputStream(dados))) {
            ZipEntry e;
            while ((e = z.getNextEntry()) != null) if (!e.isDirectory()) arq.put(e.getName().replace('\\', '/'), z.readAllBytes());
        } catch (IOException e) {
            throw new IllegalArgumentException("File is not a zip file");
        }
        if (!arq.containsKey("xl/workbook.xml")) throw new IllegalArgumentException("File is not a zip file");
        List<String> compart = new ArrayList<>();
        if (arq.containsKey("xl/sharedStrings.xml")) for (Element si : todos(xml(arq.get("xl/sharedStrings.xml")), "si")) compart.add(textoT(si));
        List<Boolean> xfData = new ArrayList<>();
        if (arq.containsKey("xl/styles.xml")) {
            Document st = xml(arq.get("xl/styles.xml"));
            Map<Integer, String> fmts = new HashMap<>();
            for (Element nf : todos(st, "numFmt")) fmts.put(Integer.parseInt(nf.getAttribute("numFmtId")), nf.getAttribute("formatCode"));
            for (Element cx : todos(st, "cellXfs")) {
                for (Element xf : filhos(cx, "xf")) {
                    int id = xf.getAttribute("numFmtId").isEmpty() ? 0 : Integer.parseInt(xf.getAttribute("numFmtId"));
                    boolean data = (14 <= id && id <= 22) || (45 <= id && id <= 47) || (27 <= id && id <= 36) || (50 <= id && id <= 58)
                            || (fmts.containsKey(id) && formatoData(fmts.get(id)));
                    xfData.add(data);
                }
            }
        }
        Document wb = xml(arq.get("xl/workbook.xml"));
        boolean data1904 = false;
        for (Element wp : todos(wb, "workbookPr")) data1904 = "1".equals(wp.getAttribute("date1904")) || "true".equals(wp.getAttribute("date1904"));
        Map<String, String> alvos = new HashMap<>();
        if (arq.containsKey("xl/_rels/workbook.xml.rels")) {
            for (Element r : todos(xml(arq.get("xl/_rels/workbook.xml.rels")), "Relationship")) {
                if (r.getAttribute("Type").endsWith("/worksheet")) {
                    String t = r.getAttribute("Target");
                    alvos.put(r.getAttribute("Id"), t.startsWith("/") ? t.substring(1) : "xl/" + t);
                }
            }
        }
        List<Folha> out = new ArrayList<>();
        for (Element sh : todos(wb, "sheet")) {
            String rid = sh.getAttribute("r:id");
            String alvo = alvos.get(rid);
            if (alvo == null || !arq.containsKey(alvo)) continue;
            Folha f = new Folha(sh.getAttribute("name"));
            Document ws = xml(arq.get(alvo));
            Map<String, String> compartF = new HashMap<>();
            boolean algum = false;
            int maxR = 0, maxC = 0;
            for (Element row : todos(ws, "row")) {
                int rn = row.getAttribute("r").isEmpty() ? maxR + 1 : Integer.parseInt(row.getAttribute("r"));
                int cn = 0;
                for (Element c : filhos(row, "c")) {
                    String ref = c.getAttribute("r");
                    if (!ref.isEmpty()) cn = colunaNum(ref.replaceAll("[0-9]", ""));
                    else cn++;
                    algum = true;
                    maxR = Math.max(maxR, rn);
                    maxC = Math.max(maxC, cn);
                    String t = c.getAttribute("t");
                    Object v = null;
                    List<Element> fe = filhos(c, "f");
                    List<Element> ve = filhos(c, "v");
                    if (!fe.isEmpty()) {
                        Element fx = fe.get(0);
                        String ft = fx.getTextContent();
                        if ("shared".equals(fx.getAttribute("t"))) {
                            String si = fx.getAttribute("si");
                            if (!ft.isEmpty()) compartF.put(si, ft);
                            else ft = compartF.getOrDefault(si, "");
                        }
                        v = "=" + ft;
                    } else if ("inlineStr".equals(t)) {
                        List<Element> is = filhos(c, "is");
                        v = is.isEmpty() ? null : textoT(is.get(0));
                    } else if (!ve.isEmpty()) {
                        String raw = ve.get(0).getTextContent();
                        if ("s".equals(t)) {
                            int i = Integer.parseInt(raw.strip());
                            v = i < compart.size() ? compart.get(i) : null;
                        } else if ("str".equals(t) || "e".equals(t)) v = raw;
                        else if ("b".equals(t)) v = raw.strip().equals("1");
                        else if (!raw.isBlank()) {
                            String s = c.getAttribute("s");
                            int si = s.isEmpty() ? 0 : Integer.parseInt(s);
                            boolean ehData = si < xfData.size() && xfData.get(si);
                            Object n = raw.contains(".") || raw.contains("E") || raw.contains("e") ? (Object) Double.parseDouble(raw) : (Object) Long.parseLong(raw.strip());
                            if (ehData) {
                                double d = ((Number) n).doubleValue();
                                LocalDateTime base = data1904 ? LocalDateTime.of(1904, 1, 1, 0, 0) : LocalDateTime.of(1899, 12, 30, 0, 0);
                                long seg = Math.round(d * 86400);
                                v = base.plusSeconds(seg);
                            } else v = n;
                        }
                    }
                    if (v != null) f.valores.put(((long) rn << 20) | cn, v);
                }
                if (filhos(row, "c").isEmpty()) maxR = Math.max(maxR, rn);
            }
            f.maxRow = algum || maxR > 0 ? Math.max(1, maxR) : 1;
            f.maxColumn = Math.max(1, maxC);
            out.add(f);
        }
        return out;
    }

    @SuppressWarnings("unused")
    private static boolean igual(Object a, Object b) {
        return Objects.equals(a, b);
    }
}
