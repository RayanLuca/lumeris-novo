package br.com.lumeris.erp.banco;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import javax.xml.parsers.DocumentBuilder;
import javax.xml.parsers.DocumentBuilderFactory;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.Node;
import org.w3c.dom.NodeList;

/**
 * Leitura da 1ª planilha de um .xlsx sem biblioteca (o openpyxl.load_workbook(read_only, data_only) do Python):
 * texto, número (inteiro quando o valor não tem casas), verdadeiro/falso e data (célula com formato de data).
 * Fórmulas valem pelo último valor gravado no arquivo. Linhas vazias no meio vêm como linha de None.
 */
public final class XlsxLeitor {
    private XlsxLeitor() {}

    static final long LIMITE = 60L * 1024 * 1024;

    public static List<List<Object>> primeiraPlanilha(byte[] conteudo) {
        Map<String, byte[]> arq = new HashMap<>();
        try (ZipInputStream z = new ZipInputStream(new ByteArrayInputStream(conteudo))) {
            ZipEntry e;
            long total = 0;
            while ((e = z.getNextEntry()) != null) {
                String n = e.getName();
                if (!(n.equals("xl/workbook.xml") || n.equals("xl/_rels/workbook.xml.rels") || n.equals("xl/sharedStrings.xml")
                        || n.equals("xl/styles.xml") || n.startsWith("xl/worksheets/"))) continue;
                ByteArrayOutputStream b = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int k;
                while ((k = z.read(buf)) > 0) {
                    total += k;
                    if (total > LIMITE) throw new IllegalArgumentException("Planilha grande demais.");
                    b.write(buf, 0, k);
                }
                arq.put(n, b.toByteArray());
            }
        } catch (IOException ex) {
            throw new IllegalArgumentException("Arquivo .xlsx inválido.");
        }
        if (!arq.containsKey("xl/workbook.xml")) throw new IllegalArgumentException("Arquivo .xlsx inválido.");
        try {
            String alvo = folha(arq);
            byte[] sheet = arq.get(alvo);
            if (sheet == null) throw new IllegalArgumentException("Arquivo .xlsx inválido.");
            return ler(xml(sheet), compartilhadas(arq.get("xl/sharedStrings.xml")), estilosData(arq.get("xl/styles.xml")));
        } catch (IllegalArgumentException ex) {
            throw ex;
        } catch (Exception ex) {
            throw new IllegalArgumentException("Arquivo .xlsx inválido.");
        }
    }

    static Document xml(byte[] b) throws Exception {
        DocumentBuilderFactory f = DocumentBuilderFactory.newInstance();
        f.setNamespaceAware(true);
        f.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
        f.setExpandEntityReferences(false);
        DocumentBuilder db = f.newDocumentBuilder();
        return db.parse(new ByteArrayInputStream(b));
    }

    static List<Element> filhos(Node pai, String local) {
        List<Element> out = new ArrayList<>();
        NodeList l = pai.getChildNodes();
        for (int i = 0; i < l.getLength(); i++) if (l.item(i) instanceof Element e && local.equals(e.getLocalName())) out.add(e);
        return out;
    }

    static List<Element> todos(Node raiz, String local) {
        List<Element> out = new ArrayList<>();
        NodeList l = ((raiz instanceof Document d) ? d.getDocumentElement() : (Element) raiz).getElementsByTagNameNS("*", local);
        for (int i = 0; i < l.getLength(); i++) out.add((Element) l.item(i));
        return out;
    }

    static String folha(Map<String, byte[]> arq) throws Exception {
        Document wb = xml(arq.get("xl/workbook.xml"));
        List<Element> sheets = todos(wb, "sheet");
        if (sheets.isEmpty()) return "xl/worksheets/sheet1.xml";
        String rid = sheets.get(0).getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
        byte[] rels = arq.get("xl/_rels/workbook.xml.rels");
        if (rels != null && !rid.isEmpty()) {
            for (Element r : todos(xml(rels), "Relationship")) {
                if (rid.equals(r.getAttribute("Id"))) {
                    String t = r.getAttribute("Target");
                    if (t.startsWith("/")) return t.substring(1);
                    return "xl/" + t;
                }
            }
        }
        return "xl/worksheets/sheet1.xml";
    }

    static List<String> compartilhadas(byte[] b) throws Exception {
        List<String> out = new ArrayList<>();
        if (b == null) return out;
        for (Element si : todos(xml(b), "si")) out.add(textoRico(si));
        return out;
    }

    static String textoRico(Element si) {
        StringBuilder s = new StringBuilder();
        for (Element t : todos(si, "t")) {
            Node p = t.getParentNode();
            if (p instanceof Element pe && "rPh".equals(pe.getLocalName())) continue;   // fonética (japonês) não entra
            s.append(t.getTextContent());
        }
        return s.toString();
    }

    /** estilo (índice de cellXfs) -> é data? */
    static Map<Integer, Boolean> estilosData(byte[] b) throws Exception {
        Map<Integer, Boolean> out = new HashMap<>();
        if (b == null) return out;
        Document st = xml(b);
        Map<Integer, String> fmts = new HashMap<>();
        for (Element nf : todos(st, "numFmt")) fmts.put(Integer.parseInt(nf.getAttribute("numFmtId")), nf.getAttribute("formatCode"));
        List<Element> xfsPai = todos(st, "cellXfs");
        if (xfsPai.isEmpty()) return out;
        List<Element> xfs = filhos(xfsPai.get(0), "xf");
        for (int i = 0; i < xfs.size(); i++) {
            String a = xfs.get(i).getAttribute("numFmtId");
            int id = a.isEmpty() ? 0 : Integer.parseInt(a);
            out.put(i, ehData(id, fmts.get(id)));
        }
        return out;
    }

    static boolean ehData(int id, String codigo) {
        if ((id >= 14 && id <= 22) || (id >= 45 && id <= 47)) return true;
        if (codigo == null) return false;
        String c = codigo.replaceAll("\"[^\"]*\"", "").replaceAll("\\[[^\\]]*\\]", "").replaceAll("\\\\.", "");
        return c.matches("(?i).*[dmyhs].*");
    }

    static int coluna(String ref) {
        int c = 0;
        for (char ch : ref.toCharArray()) {
            if (!Character.isLetter(ch)) break;
            c = c * 26 + (Character.toUpperCase(ch) - 'A' + 1);
        }
        return c;
    }

    static int linhaDe(String ref) {
        String d = ref.replaceAll("[^0-9]", "");
        return d.isEmpty() ? 0 : Integer.parseInt(d);
    }

    static Object numero(String v) {
        if (v.matches("-?\\d+")) {
            try {
                return Long.parseLong(v);
            } catch (NumberFormatException e) {
                return Double.parseDouble(v);
            }
        }
        return Double.parseDouble(v);
    }

    static Object data(double serial) {
        LocalDate base = serial < 60 ? LocalDate.of(1899, 12, 31) : LocalDate.of(1899, 12, 30);
        long dias = (long) Math.floor(serial);
        double frac = serial - dias;
        LocalDateTime t = base.plusDays(dias).atStartOfDay().plusNanos(Math.round(frac * 86400.0) * 1_000_000_000L);
        return t;
    }

    static List<List<Object>> ler(Document sh, List<String> ss, Map<Integer, Boolean> datas) {
        TreeMap<Integer, TreeMap<Integer, Object>> linhas = new TreeMap<>();
        int maxCol = 0;
        int linhaAuto = 0;
        for (Element row : todos(sh, "row")) {
            String r = row.getAttribute("r");
            int li = r.isEmpty() ? linhaAuto + 1 : Integer.parseInt(r);
            linhaAuto = li;
            TreeMap<Integer, Object> cels = linhas.computeIfAbsent(li, k -> new TreeMap<>());
            int colAuto = 0;
            for (Element c : filhos(row, "c")) {
                String ref = c.getAttribute("r");
                int col = ref.isEmpty() ? colAuto + 1 : coluna(ref);
                colAuto = col;
                String t = c.getAttribute("t");
                List<Element> vs = filhos(c, "v");
                String v = vs.isEmpty() ? null : vs.get(0).getTextContent();
                Object val = null;
                if (t.equals("inlineStr")) {
                    List<Element> is = filhos(c, "is");
                    val = is.isEmpty() ? null : textoRico(is.get(0));
                } else if (v != null) {
                    switch (t) {
                        case "s" -> val = ss.get(Integer.parseInt(v.strip()));
                        case "str", "e" -> val = v;
                        case "b" -> val = !v.strip().equals("0");
                        default -> {
                            String sAttr = c.getAttribute("s");
                            int st = sAttr.isEmpty() ? 0 : Integer.parseInt(sAttr);
                            Object n = numero(v.strip());
                            val = datas.getOrDefault(st, false) ? data(((Number) n).doubleValue()) : n;
                        }
                    }
                }
                if (val != null) {
                    cels.put(col, val);
                    maxCol = Math.max(maxCol, col);
                }
            }
        }
        List<List<Object>> out = new ArrayList<>();
        if (linhas.isEmpty()) return out;
        int ultima = linhas.lastKey();
        for (int i = 1; i <= ultima; i++) {
            TreeMap<Integer, Object> cels = linhas.getOrDefault(i, new TreeMap<>());
            List<Object> l = new ArrayList<>();
            for (int c = 1; c <= maxCol; c++) l.add(cels.get(c));
            out.add(l);
        }
        return out;
    }
}
