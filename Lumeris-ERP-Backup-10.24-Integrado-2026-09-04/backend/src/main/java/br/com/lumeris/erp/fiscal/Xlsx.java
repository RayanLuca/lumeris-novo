package br.com.lumeris.erp.fiscal;

import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.Node;
import org.w3c.dom.NodeList;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;

/**
 * Planilha .xlsx mínima, sem biblioteca (o pom não tem Apache POI): grava abas com texto/número, cabeçalho em negrito com
 * fundo, células com fundo amarelo, largura de colunas, painel congelado e auto-filtro; lê os valores das abas
 * (openpyxl data_only=True, values_only=True). Basta para as planilhas do bloco Fiscal.
 */
public final class Xlsx {

    /** Aba sendo montada (ws.append, cell.fill, column_dimensions, freeze_panes). */
    public static final class Aba {
        public final String nome;
        public final List<List<Object>> linhas = new ArrayList<>();
        public final Map<String, Integer> estilo = new HashMap<>();      // "linha:coluna" (base 1) -> estilo
        public final Map<Integer, Double> larguras = new LinkedHashMap<>(); // coluna (base 1) -> largura
        public String congelar;
        public boolean filtro;

        Aba(String nome) {
            this.nome = nome;
        }

        public Aba append(List<?> linha) {
            linhas.add(new ArrayList<>(linha));
            return this;
        }

        public int maxRow() {
            return linhas.size();
        }

        public void estilo(int linha, int coluna, int est) {
            estilo.put(linha + ":" + coluna, est);
        }

        /** Cabeçalho (linha 1): negrito + cinza + quebra de texto. */
        public void cabecalho(int est) {
            if (linhas.isEmpty()) return;
            for (int c = 1; c <= linhas.get(0).size(); c++) estilo(1, c, est);
        }

        public void largura(int coluna, double w) {
            larguras.put(coluna, w);
        }

        public int colunas() {
            int n = 0;
            for (List<Object> l : linhas) n = Math.max(n, l.size());
            return n;
        }
    }

    /** Estilos fixos: 0 normal, 1 negrito, 2 cabeçalho (negrito, fundo cinza E8E9E2, quebra), 3 fundo amarelo FFF2B3,
     *  4 negrito tamanho 13, 5 cabeçalho com fundo escuro e letra branca, 6 número 0,00. */
    public static final int NORMAL = 0, NEGRITO = 1, CABECALHO = 2, AMARELO = 3, TITULO = 4, CAB_ESCURO = 5, MOEDA = 6;

    private final List<Aba> abas = new ArrayList<>();

    public Aba aba(String nome) {
        Aba a = new Aba(nome);
        abas.add(a);
        return a;
    }

    public static String letra(int coluna) {
        StringBuilder b = new StringBuilder();
        int c = coluna;
        while (c > 0) {
            int r = (c - 1) % 26;
            b.insert(0, (char) ('A' + r));
            c = (c - 1) / 26;
        }
        return b.toString();
    }

    static String esc(String s) {
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < s.length(); i++) {
            char ch = s.charAt(i);
            switch (ch) {
                case '&' -> b.append("&amp;");
                case '<' -> b.append("&lt;");
                case '>' -> b.append("&gt;");
                case '"' -> b.append("&quot;");
                default -> {
                    if (ch < 0x20 && ch != '\t' && ch != '\n' && ch != '\r') continue;
                    b.append(ch);
                }
            }
        }
        return b.toString();
    }

    public byte[] salvar() {
        try {
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            try (ZipOutputStream z = new ZipOutputStream(bo)) {
                StringBuilder tipos = new StringBuilder("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>"
                        + "<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">"
                        + "<Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>"
                        + "<Default Extension=\"xml\" ContentType=\"application/xml\"/>"
                        + "<Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/>"
                        + "<Override PartName=\"/xl/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml\"/>");
                for (int i = 1; i <= abas.size(); i++)
                    tipos.append("<Override PartName=\"/xl/worksheets/sheet").append(i)
                            .append(".xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/>");
                tipos.append("</Types>");
                put(z, "[Content_Types].xml", tipos.toString());
                put(z, "_rels/.rels", "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>"
                        + "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">"
                        + "<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"xl/workbook.xml\"/>"
                        + "</Relationships>");
                StringBuilder wb = new StringBuilder("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>"
                        + "<workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" "
                        + "xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><sheets>");
                StringBuilder rels = new StringBuilder("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>"
                        + "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">");
                for (int i = 1; i <= abas.size(); i++) {
                    wb.append("<sheet name=\"").append(esc(abas.get(i - 1).nome)).append("\" sheetId=\"").append(i).append("\" r:id=\"rId").append(i).append("\"/>");
                    rels.append("<Relationship Id=\"rId").append(i).append("\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet")
                            .append(i).append(".xml\"/>");
                }
                wb.append("</sheets></workbook>");
                rels.append("<Relationship Id=\"rId").append(abas.size() + 1)
                        .append("\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/></Relationships>");
                put(z, "xl/workbook.xml", wb.toString());
                put(z, "xl/_rels/workbook.xml.rels", rels.toString());
                put(z, "xl/styles.xml", ESTILOS);
                for (int i = 1; i <= abas.size(); i++) put(z, "xl/worksheets/sheet" + i + ".xml", folha(abas.get(i - 1)));
            }
            return bo.toByteArray();
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    private static final String ESTILOS = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>"
            + "<styleSheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\">"
            + "<numFmts count=\"1\"><numFmt numFmtId=\"164\" formatCode=\"#,##0.00\"/></numFmts>"
            + "<fonts count=\"4\"><font><sz val=\"11\"/><name val=\"Calibri\"/></font><font><b/><sz val=\"11\"/><name val=\"Calibri\"/></font>"
            + "<font><b/><sz val=\"13\"/><name val=\"Calibri\"/></font><font><b/><sz val=\"11\"/><color rgb=\"FFFFFFFF\"/><name val=\"Calibri\"/></font></fonts>"
            + "<fills count=\"5\"><fill><patternFill patternType=\"none\"/></fill><fill><patternFill patternType=\"gray125\"/></fill>"
            + "<fill><patternFill patternType=\"solid\"><fgColor rgb=\"FFE8E9E2\"/></patternFill></fill>"
            + "<fill><patternFill patternType=\"solid\"><fgColor rgb=\"FFFFF2B3\"/></patternFill></fill>"
            + "<fill><patternFill patternType=\"solid\"><fgColor rgb=\"FF0D0C0A\"/></patternFill></fill></fills>"
            + "<borders count=\"1\"><border/></borders><cellStyleXfs count=\"1\"><xf/></cellStyleXfs>"
            + "<cellXfs count=\"7\"><xf/><xf fontId=\"1\" applyFont=\"1\"/>"
            + "<xf fontId=\"1\" fillId=\"2\" applyFont=\"1\" applyFill=\"1\" applyAlignment=\"1\"><alignment wrapText=\"1\" vertical=\"top\"/></xf>"
            + "<xf fillId=\"3\" applyFill=\"1\"/><xf fontId=\"2\" applyFont=\"1\"/>"
            + "<xf fontId=\"3\" fillId=\"4\" applyFont=\"1\" applyFill=\"1\" applyAlignment=\"1\"><alignment wrapText=\"1\" vertical=\"top\"/></xf>"
            + "<xf numFmtId=\"164\" applyNumberFormat=\"1\"/></cellXfs></styleSheet>";

    private static String folha(Aba a) {
        StringBuilder b = new StringBuilder("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>"
                + "<worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\">");
        if (a.congelar != null) {
            int col = 0, lin = 0;
            String c = a.congelar;
            int k = 0;
            while (k < c.length() && Character.isLetter(c.charAt(k))) col = col * 26 + (c.charAt(k++) - 'A' + 1);
            lin = Integer.parseInt(c.substring(k));
            b.append("<sheetViews><sheetView workbookViewId=\"0\"><pane");
            if (col > 1) b.append(" xSplit=\"").append(col - 1).append('"');
            if (lin > 1) b.append(" ySplit=\"").append(lin - 1).append('"');
            b.append(" topLeftCell=\"").append(c).append("\" state=\"frozen\"/></sheetView></sheetViews>");
        }
        if (!a.larguras.isEmpty()) {
            b.append("<cols>");
            for (Map.Entry<Integer, Double> e : new java.util.TreeMap<>(a.larguras).entrySet())
                b.append("<col min=\"").append(e.getKey()).append("\" max=\"").append(e.getKey()).append("\" width=\"").append(e.getValue())
                        .append("\" customWidth=\"1\"/>");
            b.append("</cols>");
        }
        b.append("<sheetData>");
        for (int r = 1; r <= a.linhas.size(); r++) {
            List<Object> l = a.linhas.get(r - 1);
            b.append("<row r=\"").append(r).append("\">");
            for (int c = 1; c <= l.size(); c++) {
                Object v = l.get(c - 1);
                Integer est = a.estilo.get(r + ":" + c);
                if (v == null && est == null) continue;
                String ref = letra(c) + r;
                String s = est != null ? " s=\"" + est + "\"" : "";
                if (v == null) b.append("<c r=\"").append(ref).append('"').append(s).append("/>");
                else if (v instanceof Boolean bo) b.append("<c r=\"").append(ref).append("\" t=\"b\"").append(s).append("><v>").append(bo ? 1 : 0).append("</v></c>");
                else if (v instanceof Number n) {
                    double d = n.doubleValue();
                    String txt = (n instanceof Long || n instanceof Integer) ? String.valueOf(n.longValue()) : br.com.lumeris.erp.base.Py.repr(d);
                    if (Double.isNaN(d) || Double.isInfinite(d)) txt = "0";
                    b.append("<c r=\"").append(ref).append('"').append(s).append("><v>").append(txt).append("</v></c>");
                } else {
                    b.append("<c r=\"").append(ref).append("\" t=\"inlineStr\"").append(s).append("><is><t xml:space=\"preserve\">")
                            .append(esc(String.valueOf(v))).append("</t></is></c>");
                }
            }
            b.append("</row>");
        }
        b.append("</sheetData>");
        if (a.filtro && !a.linhas.isEmpty())
            b.append("<autoFilter ref=\"A1:").append(letra(Math.max(1, a.colunas()))).append(a.linhas.size()).append("\"/>");
        b.append("</worksheet>");
        return b.toString();
    }

    private static void put(ZipOutputStream z, String nome, String conteudo) throws IOException {
        z.putNextEntry(new ZipEntry(nome));
        z.write(conteudo.getBytes(StandardCharsets.UTF_8));
        z.closeEntry();
    }

    // ------------------------------------------------------------------ leitura
    /** Abas do arquivo: nome -> linhas (valores: String, Double, Boolean ou null). Lança IllegalArgumentException se não for .xlsx. */
    public static Map<String, List<List<Object>>> ler(byte[] dados) {
        Map<String, byte[]> arq = new HashMap<>();
        try (ZipInputStream z = new ZipInputStream(new ByteArrayInputStream(dados))) {
            ZipEntry e;
            while ((e = z.getNextEntry()) != null) arq.put(e.getName(), z.readAllBytes());
        } catch (IOException e) {
            throw new IllegalArgumentException("não é xlsx");
        }
        if (!arq.containsKey("xl/workbook.xml")) throw new IllegalArgumentException("não é xlsx");
        List<String> compart = new ArrayList<>();
        if (arq.containsKey("xl/sharedStrings.xml")) {
            Document d = Xml.doc(arq.get("xl/sharedStrings.xml"));
            NodeList si = d.getElementsByTagNameNS("*", "si");
            for (int i = 0; i < si.getLength(); i++) {
                StringBuilder t = new StringBuilder();
                NodeList ts = ((Element) si.item(i)).getElementsByTagNameNS("*", "t");
                for (int j = 0; j < ts.getLength(); j++) t.append(ts.item(j).getTextContent());
                compart.add(t.toString());
            }
        }
        Map<String, String> alvos = new HashMap<>();
        if (arq.containsKey("xl/_rels/workbook.xml.rels")) {
            NodeList rs = Xml.doc(arq.get("xl/_rels/workbook.xml.rels")).getElementsByTagNameNS("*", "Relationship");
            for (int i = 0; i < rs.getLength(); i++) {
                Element r = (Element) rs.item(i);
                String t = r.getAttribute("Target");
                if (t.startsWith("/")) t = t.substring(1);
                else t = "xl/" + t;
                alvos.put(r.getAttribute("Id"), t);
            }
        }
        Map<String, List<List<Object>>> out = new LinkedHashMap<>();
        NodeList sheets = Xml.doc(arq.get("xl/workbook.xml")).getElementsByTagNameNS("*", "sheet");
        for (int i = 0; i < sheets.getLength(); i++) {
            Element s = (Element) sheets.item(i);
            String rid = s.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
            String caminho = alvos.getOrDefault(rid, "xl/worksheets/sheet" + (i + 1) + ".xml");
            byte[] b = arq.get(caminho);
            out.put(s.getAttribute("name"), b == null ? new ArrayList<>() : linhas(Xml.doc(b), compart));
        }
        return out;
    }

    private static int coluna(String ref) {
        int c = 0;
        for (int k = 0; k < ref.length() && Character.isLetter(ref.charAt(k)); k++) c = c * 26 + (Character.toUpperCase(ref.charAt(k)) - 'A' + 1);
        return c;
    }

    private static int linhaDe(String ref) {
        String d = ref.replaceAll("[A-Za-z]", "");
        return d.isEmpty() ? 0 : Integer.parseInt(d);
    }

    private static List<List<Object>> linhas(Document d, List<String> compart) {
        List<List<Object>> out = new ArrayList<>();
        NodeList rows = d.getElementsByTagNameNS("*", "row");
        for (int i = 0; i < rows.getLength(); i++) {
            Element row = (Element) rows.item(i);
            int rn = row.hasAttribute("r") ? Integer.parseInt(row.getAttribute("r")) : out.size() + 1;
            while (out.size() < rn - 1) out.add(new ArrayList<>());
            List<Object> l = new ArrayList<>();
            NodeList cs = row.getChildNodes();
            for (int j = 0; j < cs.getLength(); j++) {
                Node n = cs.item(j);
                if (!(n instanceof Element c) || !"c".equals(c.getLocalName())) continue;
                int col = c.hasAttribute("r") ? coluna(c.getAttribute("r")) : l.size() + 1;
                if (c.hasAttribute("r") && linhaDe(c.getAttribute("r")) != rn) continue;
                while (l.size() < col - 1) l.add(null);
                String t = c.getAttribute("t");
                String v = null;
                NodeList vs = c.getElementsByTagNameNS("*", "v");
                if (vs.getLength() > 0) v = vs.item(0).getTextContent();
                Object val;
                if ("inlineStr".equals(t)) {
                    StringBuilder sb = new StringBuilder();
                    NodeList ts = c.getElementsByTagNameNS("*", "t");
                    for (int k = 0; k < ts.getLength(); k++) sb.append(ts.item(k).getTextContent());
                    val = sb.toString();
                } else if (v == null) val = null;
                else if ("s".equals(t)) val = compart.get(Integer.parseInt(v.strip()));
                else if ("str".equals(t) || "e".equals(t)) val = v;
                else if ("b".equals(t)) val = "1".equals(v.strip());
                else {
                    Double x = br.com.lumeris.erp.base.Py.pyFloat(v);
                    if (x == null) val = v;
                    else if (x == Math.rint(x) && !v.contains(".") && !v.toLowerCase().contains("e") && Math.abs(x) < 1e15) val = (long) (double) x;
                    else val = x;
                }
                l.add(val);
            }
            out.add(l);
        }
        return out;
    }
}
