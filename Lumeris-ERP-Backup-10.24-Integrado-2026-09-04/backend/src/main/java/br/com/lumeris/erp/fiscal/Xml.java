package br.com.lumeris.erp.fiscal;

import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.Node;
import org.w3c.dom.NodeList;

import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilder;
import javax.xml.parsers.DocumentBuilderFactory;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;
import java.util.regex.Pattern;

/**
 * Leitura de XML com a API padrão do Java (DOM), sem DOCTYPE/ENTITY, e um "ElementTree" mínimo por cima: find, findall,
 * findtext e iter com caminhos simples ("a/b", ".//x"), sempre pelo nome local (sem namespace) — o mesmo que o Python
 * faz tirando o namespace das tags.
 */
public final class Xml {
    private Xml() {}

    /** xml.etree.ElementTree.ParseError (no Python não é ValueError). */
    /** corrigido: no Python o XML malformado escapava do "except ValueError" e virava erro 500; aqui é erro de dado (400). */
    public static class ParseError extends IllegalArgumentException {
        public ParseError(String m) {
            super(m);
        }
    }

    private static final Pattern DTD = Pattern.compile("<!\\s*(DOCTYPE|ENTITY)", Pattern.CASE_INSENSITIVE);

    static DocumentBuilder construtor(boolean ns) {
        try {
            DocumentBuilderFactory f = DocumentBuilderFactory.newInstance();
            f.setNamespaceAware(ns);
            f.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
            f.setFeature("http://xml.org/sax/features/external-general-entities", false);
            f.setFeature("http://xml.org/sax/features/external-parameter-entities", false);
            f.setXIncludeAware(false);
            f.setExpandEntityReferences(false);
            f.setAttribute(XMLConstants.ACCESS_EXTERNAL_DTD, "");
            f.setAttribute(XMLConstants.ACCESS_EXTERNAL_SCHEMA, "");
            DocumentBuilder b = f.newDocumentBuilder();
            b.setErrorHandler(null);
            return b;
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    /** DOM (com namespace) de bytes; uso interno (xlsx). */
    static Document doc(byte[] dados) {
        try {
            return construtor(true).parse(new ByteArrayInputStream(dados));
        } catch (Exception e) {
            throw new IllegalArgumentException("XML inválido");
        }
    }

    /** nfe.xml_seguro: recusa DOCTYPE/ENTITY e devolve a raiz. */
    public static El seguro(Object texto) {
        byte[] dados = texto instanceof byte[] b ? b : (texto == null ? new byte[0] : String.valueOf(texto).getBytes(StandardCharsets.UTF_8));
        String latin = new String(dados, StandardCharsets.ISO_8859_1);
        if (DTD.matcher(latin).find())
            throw new IllegalArgumentException("XML recusado: contém DOCTYPE/ENTITY, o que não existe numa NF-e verdadeira.");
        Document d;
        try {
            d = construtor(true).parse(new ByteArrayInputStream(dados));
        } catch (Exception e) {
            throw new ParseError("XML mal formado: " + e.getMessage());
        }
        return new El(d.getDocumentElement());
    }

    /** Elemento à moda do ElementTree (tag sem namespace). */
    public static final class El {
        public final Element no;
        public String tag;

        El(Element no) {
            this.no = no;
            String l = no.getLocalName();
            this.tag = l != null ? l : no.getTagName().replaceAll("^.*:", "");
        }

        /** .text: o texto antes do primeiro filho (None se não houver). */
        public String text() {
            StringBuilder b = null;
            for (Node n = no.getFirstChild(); n != null; n = n.getNextSibling()) {
                if (n.getNodeType() == Node.ELEMENT_NODE) break;
                if (n.getNodeType() == Node.TEXT_NODE || n.getNodeType() == Node.CDATA_SECTION_NODE) {
                    if (b == null) b = new StringBuilder();
                    b.append(n.getNodeValue());
                }
            }
            return b == null ? null : b.toString();
        }

        /** .tail: texto depois do elemento até o próximo irmão. */
        public String tail() {
            StringBuilder b = null;
            for (Node n = no.getNextSibling(); n != null; n = n.getNextSibling()) {
                if (n.getNodeType() == Node.ELEMENT_NODE) break;
                if (n.getNodeType() == Node.TEXT_NODE || n.getNodeType() == Node.CDATA_SECTION_NODE) {
                    if (b == null) b = new StringBuilder();
                    b.append(n.getNodeValue());
                }
            }
            return b == null ? null : b.toString();
        }

        /** .get(atributo) */
        public String get(String atributo) {
            if (no.hasAttribute(atributo)) return no.getAttribute(atributo);
            return null;
        }

        public Map<String, String> attrib() {
            Map<String, String> m = new LinkedHashMap<>();
            for (int i = 0; i < no.getAttributes().getLength(); i++) {
                Node a = no.getAttributes().item(i);
                String nome = a.getNodeName();
                if (nome.equals("xmlns") || nome.startsWith("xmlns:")) continue;
                m.put(a.getLocalName() != null ? a.getLocalName() : nome, a.getNodeValue());
            }
            return m;
        }

        public List<El> filhos() {
            List<El> out = new ArrayList<>();
            NodeList l = no.getChildNodes();
            for (int i = 0; i < l.getLength(); i++) if (l.item(i) instanceof Element e) out.add(new El(e));
            return out;
        }

        /** .iter(tag) — o próprio elemento e todos os descendentes (em ordem de documento); tag null = todos. */
        public List<El> iter(String nome) {
            List<El> out = new ArrayList<>();
            percorrer(this, e -> {
                if (nome == null || nome.equals(e.tag)) out.add(e);
            });
            return out;
        }

        public El iterPrimeiro(String nome) {
            List<El> l = iter(nome);
            return l.isEmpty() ? null : l.get(0);
        }

        private static void percorrer(El e, Consumer<El> f) {
            f.accept(e);
            for (El c : e.filhos()) percorrer(c, f);
        }

        /** .findall(caminho): "a/b", ".//x", "./a", "*". */
        public List<El> findall(String caminho) {
            List<El> atual = F.lista(this);
            String c = caminho;
            if (c.startsWith("./") && !c.startsWith(".//")) c = c.substring(2);
            boolean fundo = false;
            if (c.startsWith(".//")) {
                fundo = true;
                c = c.substring(3);
            }
            String[] partes = c.split("/");
            for (int i = 0; i < partes.length; i++) {
                String p = partes[i];
                List<El> prox = new ArrayList<>();
                for (El e : atual) {
                    if (i == 0 && fundo) {
                        for (El d : e.iter(null)) if (d != e && (p.equals("*") || p.equals(d.tag))) prox.add(d);
                    } else if (p.isEmpty()) {
                        // "a//b" não é usado no sistema
                    } else {
                        for (El f : e.filhos()) if (p.equals("*") || p.equals(f.tag)) prox.add(f);
                    }
                }
                atual = prox;
            }
            return atual;
        }

        public El find(String caminho) {
            List<El> l = findall(caminho);
            return l.isEmpty() ? null : l.get(0);
        }

        /** .findtext(caminho): None sem o elemento; "" com o elemento vazio. */
        public String findtext(String caminho) {
            El e = find(caminho);
            if (e == null) return null;
            String t = e.text();
            return t == null ? "" : t;
        }
    }

    /** (no.findtext(cam) or "").strip() se no existir, senão "" — o "g" do nfe.ler_xml. */
    public static String g(El no, String cam) {
        if (no == null) return "";
        String t = no.findtext(cam);
        return t == null ? "" : t.strip();
    }

    /** Escape de texto do XML (nfe_emissao.esc). */
    public static String esc(Object v) {
        String s = v == null ? "" : String.valueOf(v);
        return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;");
    }
}
