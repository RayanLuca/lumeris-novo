package br.com.lumeris.erp.estoque;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import javax.xml.parsers.DocumentBuilderFactory;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.Node;
import org.w3c.dom.NodeList;

/**
 * Leitor mínimo de .xlsx/.xlsm (o que o openpyxl fazia com data_only=True, read_only=True): abas na ordem do arquivo,
 * valores já calculados, texto compartilhado, número inteiro como Long, número com casas como Double e célula com
 * formato de data como LocalDateTime. Sem biblioteca externa (o pom é só do agente do Financeiro).
 */
public final class LeitorXlsx {
    /** nome da aba -> linhas (cada linha: lista de valores, índice = coluna; null = vazia; linhas vazias incluídas). */
    public final Map<String, List<List<Object>>> abas = new LinkedHashMap<>();

    public static LeitorXlsx ler(Path p) {
        try {
            return ler(Files.readAllBytes(p));
        } catch (IOException e) {
            throw new IllegalArgumentException("Arquivo não pôde ser lido: " + e.getMessage());
        }
    }

    public static LeitorXlsx ler(byte[] bytes) {
        Map<String, byte[]> arq = new HashMap<>();
        try (ZipInputStream z = new ZipInputStream(new ByteArrayInputStream(bytes))) {
            ZipEntry e;
            while ((e = z.getNextEntry()) != null) {
                if (e.getName().endsWith(".xml") || e.getName().endsWith(".rels")) arq.put(e.getName().replace('\\', '/'), z.readAllBytes());
            }
        } catch (IOException ex) {
            throw new IllegalArgumentException("File is not a zip file");
        }
        if (!arq.containsKey("xl/workbook.xml")) throw new IllegalArgumentException("File is not a zip file");
        LeitorXlsx out = new LeitorXlsx();
        List<String> textos = new ArrayList<>();
        if (arq.containsKey("xl/sharedStrings.xml")) {
            NodeList si = xml(arq.get("xl/sharedStrings.xml")).getElementsByTagNameNS("*", "si");
            for (int i = 0; i < si.getLength(); i++) textos.add(textoT((Element) si.item(i)));
        }
        List<Boolean> estiloData = new ArrayList<>();
        if (arq.containsKey("xl/styles.xml")) {
            Document st = xml(arq.get("xl/styles.xml"));
            Map<Integer, String> fmts = new HashMap<>();
            NodeList nf = st.getElementsByTagNameNS("*", "numFmt");
            for (int i = 0; i < nf.getLength(); i++) {
                Element n = (Element) nf.item(i);
                fmts.put(Integer.parseInt(n.getAttribute("numFmtId")), n.getAttribute("formatCode"));
            }
            NodeList xfs = st.getElementsByTagNameNS("*", "cellXfs");
            if (xfs.getLength() > 0) {
                for (Node c = xfs.item(0).getFirstChild(); c != null; c = c.getNextSibling()) {
                    if (c instanceof Element x && x.getLocalName().equals("xf")) {
                        int id = x.hasAttribute("numFmtId") ? Integer.parseInt(x.getAttribute("numFmtId")) : 0;
                        estiloData.add(ehData(id, fmts.get(id)));
                    }
                }
            }
        }
        Map<String, String> rels = new HashMap<>();
        if (arq.containsKey("xl/_rels/workbook.xml.rels")) {
            NodeList rl = xml(arq.get("xl/_rels/workbook.xml.rels")).getElementsByTagNameNS("*", "Relationship");
            for (int i = 0; i < rl.getLength(); i++) {
                Element r = (Element) rl.item(i);
                String alvo = r.getAttribute("Target");
                alvo = alvo.startsWith("/") ? alvo.substring(1) : "xl/" + alvo;
                rels.put(r.getAttribute("Id"), alvo);
            }
        }
        NodeList sheets = xml(arq.get("xl/workbook.xml")).getElementsByTagNameNS("*", "sheet");
        for (int i = 0; i < sheets.getLength(); i++) {
            Element s = (Element) sheets.item(i);
            String rid = s.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
            String caminho = rels.getOrDefault(rid, "xl/worksheets/sheet" + (i + 1) + ".xml");
            byte[] b = arq.get(caminho);
            out.abas.put(s.getAttribute("name"), b == null ? new ArrayList<>() : linhas(xml(b), textos, estiloData));
        }
        return out;
    }

    static final Set<Integer> DATAS_EMBUTIDAS = Set.of(14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57);

    static boolean ehData(int id, String fmt) {
        if (fmt == null) return DATAS_EMBUTIDAS.contains(id);
        String f = fmt.replaceAll("\"[^\"]*\"", "").replaceAll("\\[[^\\]]*\\]", "").replaceAll("\\\\.", "").toLowerCase();
        return f.matches(".*[dmyhs].*") && !f.contains("general");
    }

    static String textoT(Element e) {
        StringBuilder b = new StringBuilder();
        NodeList ts = e.getElementsByTagNameNS("*", "t");
        for (int j = 0; j < ts.getLength(); j++) {
            Node pai = ts.item(j).getParentNode();
            if (pai != null && "rPh".equals(pai.getLocalName())) continue;
            b.append(ts.item(j).getTextContent());
        }
        return b.toString();
    }

    static int coluna(String ref) {
        int c = 0;
        for (char ch : ref.toCharArray()) {
            if (!Character.isLetter(ch)) break;
            c = c * 26 + (Character.toUpperCase(ch) - 'A' + 1);
        }
        return c - 1;
    }

    static List<List<Object>> linhas(Document d, List<String> textos, List<Boolean> estiloData) {
        Map<Integer, List<Object>> porLinha = new HashMap<>();
        int maxLinha = 0;
        NodeList rows = d.getElementsByTagNameNS("*", "row");
        for (int i = 0; i < rows.getLength(); i++) {
            Element r = (Element) rows.item(i);
            int n = r.hasAttribute("r") ? Integer.parseInt(r.getAttribute("r")) : maxLinha + 1;
            maxLinha = Math.max(maxLinha, n);
            List<Object> vals = new ArrayList<>();
            int prox = 0;
            for (Node c = r.getFirstChild(); c != null; c = c.getNextSibling()) {
                if (!(c instanceof Element ce) || !ce.getLocalName().equals("c")) continue;
                int col = ce.hasAttribute("r") ? coluna(ce.getAttribute("r")) : prox;
                prox = col + 1;
                while (vals.size() <= col) vals.add(null);
                vals.set(col, valor(ce, textos, estiloData));
            }
            while (!vals.isEmpty() && vals.get(vals.size() - 1) == null) vals.remove(vals.size() - 1);
            porLinha.put(n, vals);
        }
        List<List<Object>> out = new ArrayList<>();
        for (int n = 1; n <= maxLinha; n++) out.add(porLinha.getOrDefault(n, new ArrayList<>()));
        return out;
    }

    static Object valor(Element c, List<String> textos, List<Boolean> estiloData) {
        String t = c.getAttribute("t");
        if (t.equals("inlineStr")) {
            NodeList is = c.getElementsByTagNameNS("*", "is");
            return is.getLength() > 0 ? textoT((Element) is.item(0)) : null;
        }
        NodeList vs = c.getElementsByTagNameNS("*", "v");
        if (vs.getLength() == 0) return null;
        String v = vs.item(0).getTextContent();
        switch (t) {
            case "s":
                return textos.get(Integer.parseInt(v.strip()));
            case "str":
            case "e":
                return v;
            case "b":
                return "1".equals(v.strip());
            default:
                break;
        }
        if (v.isEmpty()) return null;
        int s = c.hasAttribute("s") ? Integer.parseInt(c.getAttribute("s")) : 0;
        double num = Double.parseDouble(v);
        if (s < estiloData.size() && estiloData.get(s)) {
            long ms = Math.round((num - 25569) * 86400000.0);
            return LocalDateTime.of(1970, 1, 1, 0, 0).plusNanos(ms * 1_000_000L);
        }
        if (v.matches("-?\\d+")) return Long.parseLong(v);
        return num;
    }

    static Document xml(byte[] b) {
        try {
            DocumentBuilderFactory f = DocumentBuilderFactory.newInstance();
            f.setNamespaceAware(true);
            f.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
            f.setExpandEntityReferences(false);
            return f.newDocumentBuilder().parse(new ByteArrayInputStream(b));
        } catch (Exception e) {
            throw new IllegalArgumentException("Planilha inválida: " + e.getMessage());
        }
    }
}
