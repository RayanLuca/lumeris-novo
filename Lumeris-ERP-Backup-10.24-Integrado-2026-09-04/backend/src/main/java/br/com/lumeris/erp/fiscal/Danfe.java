package br.com.lumeris.erp.fiscal;

import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.doc.Pdf;
import br.com.lumeris.erp.doc.PdfRico;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Supplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static br.com.lumeris.erp.base.Py.map;

/** danfe.py (layout, da linha 171 em diante): DANFE em PDF a partir do XML da NF-e. O escritor de PDF é o doc/Pdf. */
public final class Danfe {
    private Danfe() {}

    static final double[] A4 = Pdf.A4;
    static final double MARGEM = Pdf.MARGEM;

    // ------------------------------------------------------------------ leitura do XML
    static String t(Xml.El el, String caminho, String padrao) {
        if (el == null) return padrao;
        Xml.El x = el.find(caminho);
        return x != null && x.text() != null && !x.text().isEmpty() ? x.text().strip() : padrao;
    }

    static String t(Xml.El el, String caminho) {
        return t(el, caminho, "");
    }

    static String ou(String a, String b) {
        return a.isEmpty() ? b : a;
    }

    static Map<String, Object> end(Xml.El e, String k) {
        Map<String, Object> m = new LinkedHashMap<>();
        for (String c : F.lista("xLgr", "nro", "xCpl", "xBairro", "xMun", "UF", "CEP", "fone")) m.put(c, t(e, k + "/" + c));
        return m;
    }

    public static Map<String, Object> lerXml(Object xml) {
        Xml.El raiz = Nfe.xmlSeguro(xml);
        Xml.El inf = raiz.iterPrimeiro("infNFe");
        if (inf == null) throw new IllegalArgumentException("O XML não é de uma NF-e (falta infNFe).");
        Xml.El ide = inf.find("ide"), emit = inf.find("emit"), dest = inf.find("dest"), tot = inf.find("total");
        Xml.El icms = tot != null ? tot.find("ICMSTot") : null;
        List<Map<String, Object>> itens = new ArrayList<>();
        for (Xml.El det : inf.findall("det")) {
            Xml.El p = det.find("prod"), imp = det.find("imposto");
            Xml.El ic = imp != null ? imp.find("ICMS") : null;
            ic = ic != null && !ic.filhos().isEmpty() ? ic.filhos().get(0) : null;
            Xml.El ipi = imp != null ? imp.find("IPI/IPITrib") : null;
            itens.add(map("codigo", t(p, "cProd"), "descricao", t(p, "xProd"), "ncm", t(p, "NCM"), "cfop", t(p, "CFOP"),
                    "un", t(p, "uCom"), "qtd", t(p, "qCom"), "v_unit", t(p, "vUnCom"), "v_total", t(p, "vProd"),
                    "cst", t(ic, "orig") + ou(t(ic, "CST"), t(ic, "CSOSN")), "bc_icms", t(ic, "vBC"),
                    "v_icms", t(ic, "vICMS"), "p_icms", t(ic, "pICMS"), "v_ipi", t(ipi, "vIPI"), "p_ipi", t(ipi, "pIPI"),
                    "info", t(det, "infAdProd")));
        }
        Xml.El transp = inf.find("transp");
        Xml.El vol = transp != null ? transp.find("vol") : null;
        Xml.El prot = raiz.find(".//protNFe/infProt");
        Map<String, Object> e = map("nome", t(emit, "xNome"), "fantasia", t(emit, "xFant"), "doc", ou(t(emit, "CNPJ"), t(emit, "CPF")),
                "ie", t(emit, "IE"), "iest", t(emit, "IEST"));
        e.putAll(end(emit, "enderEmit"));
        Map<String, Object> d = map("nome", t(dest, "xNome"), "doc", ou(ou(t(dest, "CNPJ"), t(dest, "CPF")), t(dest, "idEstrangeiro")), "ie", t(dest, "IE"));
        d.putAll(end(dest, "enderDest"));
        Map<String, Object> total = new LinkedHashMap<>();
        for (String k : F.lista("vBC", "vICMS", "vBCST", "vST", "vProd", "vFrete", "vSeg", "vDesc", "vOutro", "vIPI", "vNF", "vTotTrib", "vFCP", "vFCPST"))
            total.put(k, t(icms, k));
        Map<String, Object> fat = new LinkedHashMap<>();
        for (String k : F.lista("nFat", "vOrig", "vDesc", "vLiq")) fat.put(k, t(inf, "cobr/fat/" + k));
        List<Map<String, Object>> dups = new ArrayList<>();
        for (Xml.El x : inf.findall("cobr/dup")) dups.add(map("n", t(x, "nDup"), "venc", t(x, "dVenc"), "valor", t(x, "vDup")));
        List<Map<String, Object>> pags = new ArrayList<>();
        for (Xml.El x : inf.findall("pag/detPag")) pags.add(map("forma", t(x, "tPag"), "valor", t(x, "vPag")));
        Map<String, Object> tr = map("mod", t(transp, "modFrete"), "nome", t(transp, "transporta/xNome"),
                "doc", ou(t(transp, "transporta/CNPJ"), t(transp, "transporta/CPF")), "ie", t(transp, "transporta/IE"),
                "ender", t(transp, "transporta/xEnder"), "mun", t(transp, "transporta/xMun"), "uf", t(transp, "transporta/UF"),
                "placa", t(transp, "veicTransp/placa"), "qvol", t(vol, "qVol"), "esp", t(vol, "esp"), "marca", t(vol, "marca"), "nvol", t(vol, "nVol"),
                "pesol", t(vol, "pesoL"), "pesob", t(vol, "pesoB"));
        return map("chave", Py.s(inf.get("Id")).replace("NFe", ""), "numero", t(ide, "nNF"), "serie", t(ide, "serie"),
                "emissao", ou(t(ide, "dhEmi"), t(ide, "dEmi")), "saida", t(ide, "dhSaiEnt"), "tipo", t(ide, "tpNF", "1"), "natureza", t(ide, "natOp"),
                "amb", t(ide, "tpAmb", "1"), "emit", e, "dest", d, "total", total, "fatura", fat, "duplicatas", dups, "pagamentos", pags,
                "transp", tr, "info", t(inf, "infAdic/infCpl"), "fisco", t(inf, "infAdic/infAdFisco"),
                "protocolo", t(prot, "nProt"), "dh_protocolo", t(prot, "dhRecbto"), "itens", itens);
    }

    // ------------------------------------------------------------------ formatação
    public static String num(Object v, int casas) {
        Double x;
        if (v instanceof Number nn) x = nn.doubleValue();
        else x = v == null ? null : Py.pyFloat(Py.str(v).strip());
        if (x == null) return "";
        return Py.fmtMilhar(x, casas).replace(",", "X").replace(".", ",").replace("X", ".");
    }

    public static String num(Object v) {
        return num(v, 2);
    }

    static String qtd(Object v) {
        Double x = v == null ? null : (v instanceof Number nn ? nn.doubleValue() : Py.pyFloat(Py.str(v).strip()));
        if (x == null) return Py.s(v);
        return x != Math.floor(x) ? F.rstrip(F.rstrip(num(x, 4), "0"), ",") : num(x, 0);
    }

    public static String doc(Object v) {
        String d = F.dig(v);
        if (d.length() == 14) return d.substring(0, 2) + "." + d.substring(2, 5) + "." + d.substring(5, 8) + "/" + d.substring(8, 12) + "-" + d.substring(12);
        if (d.length() == 11) return d.substring(0, 3) + "." + d.substring(3, 6) + "." + d.substring(6, 9) + "-" + d.substring(9);
        return Py.s(v);
    }

    public static String data(Object v) {
        Matcher m = Pattern.compile("^(\\d{4})-(\\d{2})-(\\d{2})").matcher(Py.s(v));
        return m.find() ? m.group(3) + "/" + m.group(2) + "/" + m.group(1) : "";
    }

    static String hora(Object v) {
        Matcher m = Pattern.compile("T(\\d{2}:\\d{2}:\\d{2})").matcher(Py.s(v));
        return m.find() ? m.group(1) : "";
    }

    static String cep(Object v) {
        String d = F.dig(v);
        return d.length() == 8 ? d.substring(0, 5) + "-" + d.substring(5) : Py.s(v);
    }

    public static String chaveFmt(String c) {
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < c.length(); i += 4) {
            if (i > 0) b.append(' ');
            b.append(c, i, Math.min(c.length(), i + 4));
        }
        return b.toString();
    }

    static final Map<String, String> MOD_FRETE = Map.of("0", "0 - Por conta do Remetente", "1", "1 - Por conta do Destinatário",
            "2", "2 - Por conta de Terceiros", "3", "3 - Próprio por conta do Remetente", "4", "4 - Próprio por conta do Destinatário", "9", "9 - Sem Frete");

    // ------------------------------------------------------------------ desenho
    static boolean temTema(Pdf.Pagina p) {
        return p instanceof NotaMarca.PaginaMarca;
    }

    static void campo(Pdf.Pagina p, double x, double y, double w, double h, String rotulo, Object valor, double tam, boolean negrito, String alinhar) {
        p.ret(x, y, w, h);
        if (p instanceof NotaMarca.PaginaMarca pm) pm.escrever(x + 2.5, y + 6.5, rotulo.toUpperCase(), 5, false, "#76766D", "e", w - 4);
        else p.texto(x + 2, y + 6.5, rotulo.toUpperCase(), 5.2, false, "e", w - 4);
        if ("d".equals(alinhar)) p.texto(x + w - 3, y + h - 4, valor, tam, negrito, "d", w - 5);
        else if ("c".equals(alinhar)) p.texto(x + w / 2, y + h - 4, valor, tam, negrito, "c", w - 5);
        else p.texto(x + 3, y + h - 4, valor, tam, negrito, "e", w - 5);
    }

    static void campo(Pdf.Pagina p, double x, double y, double w, double h, String rotulo, Object valor) {
        campo(p, x, y, w, h, rotulo, valor, 8, false, "e");
    }

    static void campo(Pdf.Pagina p, double x, double y, double w, double h, String rotulo, Object valor, String alinhar) {
        campo(p, x, y, w, h, rotulo, valor, 8, false, alinhar);
    }

    static double secao(Pdf.Pagina p, double x, double y, String titulo) {
        if (p instanceof NotaMarca.PaginaMarca pm) {
            pm.caixa(x, y + 0.5, 3, 7, "#FBBF07");
            p.texto(x + 6, y + 6.5, titulo, 6.8, true, "e", 0);
            return y + 9;
        }
        p.texto(x, y + 6, titulo, 6.5, true, "e", 0);
        return y + 8;
    }

    record Col(String rot, double w, String k, String al) {}

    static final List<Col> COLUNAS = List.of(new Col("CÓDIGO", 46, "codigo", "e"), new Col("DESCRIÇÃO DO PRODUTO / SERVIÇO", 169.03, "descricao", "e"),
            new Col("NCM/SH", 34, "ncm", "c"), new Col("CST", 20, "cst", "c"), new Col("CFOP", 21, "cfop", "c"), new Col("UN", 24, "un", "c"),
            new Col("QTD", 32, "qtd", "d"), new Col("V. UNIT.", 38, "v_unit", "d"), new Col("V. TOTAL", 40, "v_total", "d"),
            new Col("BC ICMS", 37, "bc_icms", "d"), new Col("V. ICMS", 32, "v_icms", "d"), new Col("V. IPI", 26, "v_ipi", "d"),
            new Col("%ICMS", 21.28, "p_icms", "d"), new Col("%IPI", 18.97, "p_ipi", "d"));

    static String valorItem(Map<String, Object> i, String k) {
        String v = Py.s(i.get(k));
        if (k.equals("qtd")) return qtd(v);
        if (k.equals("v_unit")) {
            String[] pt = v.split("\\.", -1);
            boolean q = !v.isEmpty() && pt[pt.length - 1].length() > 2 && Py.toFloat(v) != Py.round(Py.toFloat(v), 2);
            return num(v, q ? 4 : 2);
        }
        if (F.lista("v_total", "bc_icms", "v_icms", "v_ipi", "p_icms", "p_ipi").contains(k)) return v.isEmpty() ? "" : num(v);
        return v;
    }

    static final double ALT_CAB_MARCA = 114;

    @SuppressWarnings("unchecked")
    static Map<String, Object> mm(Map<String, Object> n, String k) {
        return (Map<String, Object>) n.get(k);
    }

    static String s(Map<String, Object> m, String k) {
        return Py.s(m.get(k));
    }

    static String numeroNota(Map<String, Object> n) {
        long v = F.vazio(n.get("numero")) ? 0 : Long.parseLong(s(n, "numero"));
        return "Nº " + Py.fmtMilhar(v, 0).replace(",", ".");
    }

    static String junta(Map<String, Object> e) {
        List<String> l = new ArrayList<>();
        for (String k : F.lista("xLgr", "nro", "xCpl")) if (!s(e, k).isEmpty()) l.add(s(e, k));
        return String.join(", ", l);
    }

    static double cabecalhoMarca(NotaMarca.PaginaMarca p, Map<String, Object> n, int folha, int folhas) {
        double x0 = MARGEM, y = MARGEM, W = A4[0] - 2 * MARGEM;
        Map<String, Object> e = mm(n, "emit");
        double w1 = 232, w2 = 92, w3 = W - w1 - w2, h = ALT_CAB_MARCA;
        p.faixaTopo(x0, W);
        p.ret(x0, y, w1, h);
        p.escrever(x0 + 3, y + 7, "IDENTIFICAÇÃO DO EMITENTE", 5, false, NotaMarca.CINZA, "e", 0);
        p.logo(x0 + 30, y + 11, w1 - 60, 44);
        double ly = y + 64;
        p.texto(x0 + w1 / 2, ly, e.get("nome"), 8.2, true, "c", w1 - 10);
        List<String> ls = F.lista(junta(e), F.strip(s(e, "xBairro") + " - CEP " + cep(e.get("CEP")) + " - " + s(e, "xMun") + "/" + s(e, "UF"), " -"),
                s(e, "fone").isEmpty() ? "" : "Fone: " + s(e, "fone"));
        for (int k = 0; k < ls.size(); k++) if (!ls.get(k).isEmpty()) p.texto(x0 + w1 / 2, ly + 11 + k * 9, ls.get(k), 6.8, false, "c", w1 - 8);
        double xd = x0 + w1;
        p.ret(xd, y, w2, h);
        p.texto(xd + w2 / 2, y + 18, "DANFE", 14, true, "c", 0);
        p.escrever(xd + w2 / 2, y + 27, "Documento Auxiliar da", 5.8, false, NotaMarca.CINZA, "c", 0);
        p.escrever(xd + w2 / 2, y + 34, "Nota Fiscal Eletrônica", 5.8, false, NotaMarca.CINZA, "c", 0);
        p.texto(xd + 8, y + 48, "0 - ENTRADA", 6.3);
        p.texto(xd + 8, y + 56, "1 - SAÍDA", 6.3);
        p.caixa(xd + w2 - 25, y + 42, 16, 17, NotaMarca.AMARELO);
        p.texto(xd + w2 - 17, y + 55, n.get("tipo"), 11, true, "c", 0);
        p.texto(xd + w2 / 2, y + 76, numeroNota(n), 10, true, "c", 0);
        p.texto(xd + w2 / 2, y + 88, "SÉRIE " + s(n, "serie"), 8, true, "c", 0);
        p.escrever(xd + w2 / 2, y + 100, "FOLHA " + folha + "/" + folhas, 6.8, false, NotaMarca.CINZA, "c", 0);
        double xc = xd + w2;
        p.ret(xc, y, w3, 38);
        String ch = s(n, "chave");
        if (ch.length() == 44) barras(p, ch, xc, y, w3, 28);
        campo(p, xc, y + 38, w3, 22, "Chave de acesso", chaveFmt(ch), 7.6, true, "c");
        p.ret(xc, y + 60, w3, h - 60);
        double lado = h - 60 - 6;
        if (ch.length() == 44) p.qrUrl(xc + w3 - lado - 3, y + 63, lado, NotaMarca.urlNfe(ch));
        double tw = w3 - lado - 14;
        List<String> q = Pdf.quebrar("Consulta de autenticidade: aponte a câmera para o QR Code ou informe a chave de acesso "
                + "em www.nfe.fazenda.gov.br/portal ou no site da Sefaz Autorizadora.", 6.4, tw, false);
        for (int k = 0; k < Math.min(5, q.size()); k++) p.texto(xc + 6, y + 72 + k * 8.6, q.get(k), 6.4);
        y += h;
        return rodapeCab(p, n, e, x0, y, w1, w2, w3, W);
    }

    static void barras(Pdf.Pagina p, String ch, double xc, double y, double w3, double alt) {
        String bar = Pdf.code128c(ch);
        int soma = 0;
        for (char c : bar.toCharArray()) soma += c - '0';
        p.barras(xc + 8, y + 5, alt, bar, (w3 - 16) / soma);
    }

    static double rodapeCab(Pdf.Pagina p, Map<String, Object> n, Map<String, Object> e, double x0, double y, double w1, double w2, double w3, double W) {
        String prot = !s(n, "protocolo").isEmpty()
                ? F.strip(s(n, "protocolo") + " - " + data(n.get("dh_protocolo")) + " " + hora(n.get("dh_protocolo")), " -") : "";
        campo(p, x0, y, w1 + w2, 22, "Natureza da operação", n.get("natureza"));
        campo(p, x0 + w1 + w2, y, w3, 22, "Protocolo de autorização de uso", prot, "c");
        y += 22;
        double w = W / 3;
        campo(p, x0, y, w, 22, "Inscrição estadual", e.get("ie"));
        campo(p, x0 + w, y, w, 22, "Insc. estadual do subst. tributário", e.get("iest"));
        campo(p, x0 + 2 * w, y, w, 22, "CNPJ / CPF", doc(e.get("doc")));
        return y + 22;
    }

    static double cabecalho(Pdf.Pagina p, Map<String, Object> n, int folha, int folhas) {
        if (p instanceof NotaMarca.PaginaMarca pm) return cabecalhoMarca(pm, n, folha, folhas);
        double x0 = MARGEM, y = MARGEM, W = A4[0] - 2 * MARGEM;
        Map<String, Object> e = mm(n, "emit");
        double w1 = 232, w2 = 92, w3 = W - w1 - w2, h = 96;
        p.ret(x0, y, w1, h);
        p.texto(x0 + 3, y + 7, "IDENTIFICAÇÃO DO EMITENTE", 5.2);
        double ly = y + 22;
        List<String> nome = Pdf.quebrar(e.get("nome"), 10, w1 - 10, true);
        for (int k = 0; k < Math.min(2, nome.size()); k++) p.texto(x0 + w1 / 2, ly + k * 12, nome.get(k), 10, true, "c", 0);
        ly += 12 * Math.min(2, nome.size()) + 6;
        List<String> ls = F.lista(junta(e), F.strip(s(e, "xBairro") + " - CEP " + cep(e.get("CEP")), " -"), s(e, "xMun") + " - " + s(e, "UF"),
                s(e, "fone").isEmpty() ? "" : "Fone: " + s(e, "fone"));
        for (int k = 0; k < ls.size(); k++) if (!ls.get(k).isEmpty()) p.texto(x0 + w1 / 2, ly + k * 9.5, ls.get(k), 7.2, false, "c", w1 - 8);
        double xd = x0 + w1;
        p.ret(xd, y, w2, h);
        p.texto(xd + w2 / 2, y + 16, "DANFE", 13, true, "c", 0);
        p.texto(xd + w2 / 2, y + 25, "Documento Auxiliar da", 6, false, "c", 0);
        p.texto(xd + w2 / 2, y + 32, "Nota Fiscal Eletrônica", 6, false, "c", 0);
        p.texto(xd + 8, y + 45, "0 - ENTRADA", 6.5);
        p.texto(xd + 8, y + 53, "1 - SAÍDA", 6.5);
        p.ret(xd + w2 - 24, y + 39, 15, 16);
        p.texto(xd + w2 - 16.5, y + 51, n.get("tipo"), 11, true, "c", 0);
        p.texto(xd + w2 / 2, y + 68, numeroNota(n), 9.5, true, "c", 0);
        p.texto(xd + w2 / 2, y + 79, "SÉRIE " + s(n, "serie"), 8, true, "c", 0);
        p.texto(xd + w2 / 2, y + 90, "FOLHA " + folha + "/" + folhas, 7, false, "c", 0);
        double xc = xd + w2;
        p.ret(xc, y, w3, 42);
        String ch = s(n, "chave");
        if (ch.length() == 44) barras(p, ch, xc, y, w3, 32);
        campo(p, xc, y + 42, w3, 24, "Chave de acesso", chaveFmt(ch), 7.6, true, "c");
        p.ret(xc, y + 66, w3, 30);
        p.texto(xc + w3 / 2, y + 77, "Consulta de autenticidade no portal nacional da NF-e", 6.6, false, "c", 0);
        p.texto(xc + w3 / 2, y + 86, "www.nfe.fazenda.gov.br/portal ou no site da Sefaz Autorizadora", 6.6, false, "c", 0);
        y += h;
        return rodapeCab(p, n, e, x0, y, w1, w2, w3, W);
    }

    static double corpoPagina1(Pdf.Pagina p, Map<String, Object> n, double y) {
        double x0 = MARGEM, W = A4[0] - 2 * MARGEM;
        Map<String, Object> d = mm(n, "dest"), t = mm(n, "total"), tr = mm(n, "transp"), fat = mm(n, "fatura");
        y = secao(p, x0, y + 3, "DESTINATÁRIO / REMETENTE");
        campo(p, x0, y, 320, 21, "Nome / razão social", d.get("nome"));
        campo(p, x0 + 320, y, 140, 21, "CNPJ / CPF", doc(d.get("doc")), "c");
        campo(p, x0 + 460, y, W - 460, 21, "Data da emissão", data(n.get("emissao")), "c");
        y += 21;
        campo(p, x0, y, 260, 21, "Endereço", junta(d));
        campo(p, x0 + 260, y, 130, 21, "Bairro / distrito", d.get("xBairro"));
        campo(p, x0 + 390, y, 70, 21, "CEP", cep(d.get("CEP")), "c");
        campo(p, x0 + 460, y, W - 460, 21, "Data da saída / entrada", data(n.get("saida")), "c");
        y += 21;
        campo(p, x0, y, 210, 21, "Município", d.get("xMun"));
        campo(p, x0 + 210, y, 110, 21, "Fone / fax", d.get("fone"));
        campo(p, x0 + 320, y, 30, 21, "UF", d.get("UF"), "c");
        campo(p, x0 + 350, y, 110, 21, "Inscrição estadual", d.get("ie"));
        campo(p, x0 + 460, y, W - 460, 21, "Hora da saída / entrada", hora(n.get("saida")), "c");
        y += 21;
        List<Map<String, Object>> dups = F.lm(n.get("duplicatas"));
        boolean temFat = !s(fat, "nFat").isEmpty();
        if (!dups.isEmpty() || temFat) {
            y = secao(p, x0, y + 3, "FATURA / DUPLICATAS");
            int porLinha = 6;
            double cw = W / 6;
            int linhas = (dups.size() + porLinha - 1) / porLinha;
            p.ret(x0, y, W, 18 * linhas + (temFat ? 12 : 0));
            double yy = y;
            if (temFat) {
                p.texto(x0 + 3, y + 9, "Fatura " + s(fat, "nFat") + " · valor original R$ " + num(fat.get("vOrig")) + " · desconto R$ "
                        + num(Py.or(fat.get("vDesc"), 0L)) + " · líquido R$ " + num(fat.get("vLiq")), 6.5);
                yy += 12;
            }
            for (int k = 0; k < dups.size(); k++) {
                Map<String, Object> dp = dups.get(k);
                double cx = x0 + (k % porLinha) * cw, cy = yy + (k / porLinha) * 18;
                p.texto(cx + 3, cy + 7, "Nº " + s(dp, "n"), 6.2);
                p.texto(cx + 3, cy + 15, data(dp.get("venc")) + "  R$ " + num(dp.get("valor")), 6.6, true, "e", cw - 5);
            }
            y += 18 * linhas + (temFat ? 12 : 0);
        }
        y = secao(p, x0, y + 3, "CÁLCULO DO IMPOSTO");
        double cw = W / 6;
        String[][] l1 = {{"Base de cálc. do ICMS", "vBC"}, {"Valor do ICMS", "vICMS"}, {"Base cálc. ICMS ST", "vBCST"},
                {"Valor do ICMS subst.", "vST"}, {"V. aprox. tributos", "vTotTrib"}, {"Valor total dos produtos", "vProd"}};
        for (int k = 0; k < 6; k++) campo(p, x0 + k * cw, y, cw, 21, l1[k][0], num(Py.or(t.get(l1[k][1]), 0L)), "d");
        y += 21;
        String[][] l2 = {{"Valor do frete", "vFrete"}, {"Valor do seguro", "vSeg"}, {"Desconto", "vDesc"},
                {"Outras despesas", "vOutro"}, {"Valor total do IPI", "vIPI"}, {"Valor total da nota", "vNF"}};
        for (int k = 0; k < 6; k++) {
            String c = l2[k][1];
            if (c.equals("vNF") && p instanceof NotaMarca.PaginaMarca pm) {
                pm.destaque(x0 + k * cw, y, cw, 21, l2[k][0], "R$ " + num(Py.or(t.get(c), 0L)), 9.5);
                continue;
            }
            campo(p, x0 + k * cw, y, cw, 21, l2[k][0], num(Py.or(t.get(c), 0L)), 8, c.equals("vNF"), "d");
        }
        y += 21;
        y = secao(p, x0, y + 3, "TRANSPORTADOR / VOLUMES TRANSPORTADOS");
        campo(p, x0, y, 190, 21, "Nome / razão social", tr.get("nome"));
        campo(p, x0 + 190, y, 120, 21, "Frete por conta", MOD_FRETE.getOrDefault(s(tr, "mod"), s(tr, "mod")), 6.6, false, "e");
        campo(p, x0 + 310, y, 60, 21, "Placa do veículo", tr.get("placa"), "c");
        campo(p, x0 + 370, y, 90, 21, "CNPJ / CPF", doc(tr.get("doc")), "c");
        campo(p, x0 + 460, y, W - 460, 21, "Inscrição estadual", tr.get("ie"));
        y += 21;
        campo(p, x0, y, 250, 21, "Endereço", tr.get("ender"));
        campo(p, x0 + 250, y, 180, 21, "Município", tr.get("mun"));
        campo(p, x0 + 430, y, 30, 21, "UF", tr.get("uf"), "c");
        campo(p, x0 + 460, y, W - 460, 21, "Quantidade", tr.get("qvol"), "d");
        y += 21;
        cw = W / 5;
        Object[][] l3 = {{"Espécie", tr.get("esp")}, {"Marca", tr.get("marca")}, {"Numeração", tr.get("nvol")},
                {"Peso bruto", !s(tr, "pesob").isEmpty() ? num(tr.get("pesob"), 3) : ""}, {"Peso líquido", !s(tr, "pesol").isEmpty() ? num(tr.get("pesol"), 3) : ""}};
        for (int k = 0; k < 5; k++) campo(p, x0 + k * cw, y, cw, 21, (String) l3[k][0], l3[k][1], k >= 3 ? "d" : "e");
        return y + 21;
    }

    static double cabProdutos(Pdf.Pagina p, double y) {
        double x = MARGEM, W = A4[0] - 2 * MARGEM;
        y = secao(p, x, y + 3, "DADOS DOS PRODUTOS / SERVIÇOS");
        p.ret(x, y, W, 14, 0.92, 0.6);
        for (Col c : COLUNAS) {
            p.ret(x, y, c.w(), 14, null, 0.4);
            p.texto(x + c.w() / 2, y + 9.2, c.rot(), 5, true, "c", c.w() - 2);
            x += c.w();
        }
        return y + 14;
    }

    static Object[] alturaItem(Map<String, Object> i) {
        List<String> linhas = Pdf.quebrar(s(i, "descricao") + (Py.truthy(i.get("info")) ? " — " + s(i, "info") : ""), 6.2, COLUNAS.get(1).w() - 4, false);
        return new Object[]{Math.max(1, linhas.size()) * 7.4 + 4, linhas};
    }

    static void item(Pdf.Pagina p, double y, Map<String, Object> i, List<String> linhas, double h) {
        double x = MARGEM;
        for (Col c : COLUNAS) {
            double w = c.w();
            p.ret(x, y, w, h, null, 0.3);
            if (c.k().equals("descricao")) {
                for (int j = 0; j < linhas.size(); j++) p.texto(x + 2, y + 8 + j * 7.4, linhas.get(j), 6.2);
            } else {
                String v = valorItem(i, c.k());
                if (c.al().equals("d")) p.texto(x + w - 2, y + 8, v, 6.2, false, "d", w - 3);
                else if (c.al().equals("c")) p.texto(x + w / 2, y + 8, v, 6.2, false, "c", w - 3);
                else p.texto(x + 2, y + 8, v, 6.2, false, "e", w - 3);
            }
            x += w;
        }
    }

    static void adicionais(Pdf.Pagina p, Map<String, Object> n, double y, double h) {
        double x0 = MARGEM, W = A4[0] - 2 * MARGEM;
        y = secao(p, x0, y + 3, "DADOS ADICIONAIS");
        p.ret(x0, y, W * 0.66, h);
        p.ret(x0 + W * 0.66, y, W * 0.34, h);
        p.texto(x0 + 2, y + 6.5, "INFORMAÇÕES COMPLEMENTARES", 5.2);
        p.texto(x0 + W * 0.66 + 2, y + 6.5, "RESERVADO AO FISCO", 5.2);
        String texto = s(n, "info") + (!s(n, "fisco").isEmpty() ? "\n" + s(n, "fisco") : "");
        List<String> ls = Pdf.quebrar(texto, 6.3, W * 0.66 - 6, false);
        int max = (int) ((h - 10) / 7.6);
        for (int k = 0; k < Math.min(max, ls.size()); k++) p.texto(x0 + 3, y + 15 + k * 7.6, ls.get(k), 6.3);
    }

    public static byte[] gerar(Object xml, boolean cancelada) {
        return gerar(xml, cancelada, null);
    }

    public static byte[] gerar(Object xml, boolean cancelada, Object marca) {
        Map<String, Object> n = lerXml(xml);
        String titulo = "DANFE NF-e " + s(n, "numero") + " - " + s(mm(n, "emit"), "nome");
        List<Pdf.Pagina> pgs = paginas(xml, cancelada, marca);
        if (pgs.get(0) instanceof NotaMarca.PaginaMarca) return PdfRico.montar(pgs, titulo);
        return Pdf.montarPdf(pgs, titulo);
    }

    @SuppressWarnings("unchecked")
    public static List<Pdf.Pagina> paginas(Object xml, boolean cancelada, Object marca) {
        Map<String, Object> n = lerXml(xml);
        Map<String, Object> tema = marca != null && Py.truthy(marca) ? NotaMarca.tema(marca) : null;
        Supplier<Pdf.Pagina> nova = tema != null ? () -> new NotaMarca.PaginaMarca(tema) : Pdf.Pagina::new;
        double altAdic = 92;
        double fimPagina = A4[1] - MARGEM - (tema != null ? 8 : 0);
        List<Map<String, Object>> itens = F.lm(n.get("itens"));
        List<Object[]> medidas = new ArrayList<>();
        for (Map<String, Object> i : itens) medidas.add(alturaItem(i));
        List<List<Integer>> paginasItens = new ArrayList<>();
        List<Integer> atual = new ArrayList<>();
        Pdf.Pagina teste = nova.get();
        double topo1 = corpoPagina1(teste, n, cabecalho(teste, n, 1, 1)) + 25;
        double livre = fimPagina - altAdic - 14 - topo1;
        double cab = 140 + (tema != null ? ALT_CAB_MARCA - 96 : 0);
        for (int k = 0; k < medidas.size(); k++) {
            double h = (double) medidas.get(k)[0];
            if (h > livre && !atual.isEmpty()) {
                paginasItens.add(atual);
                atual = new ArrayList<>();
                livre = fimPagina - (MARGEM + cab) - 25;
            }
            atual.add(k);
            livre -= h;
        }
        paginasItens.add(atual);
        int total = paginasItens.size();
        List<Pdf.Pagina> out = new ArrayList<>();
        for (int pi = 1; pi <= total; pi++) {
            Pdf.Pagina p = nova.get();
            if (p instanceof NotaMarca.PaginaMarca pm)
                pm.rodape(MARGEM, A4[0] - 2 * MARGEM, tema.get("nome") + " · documento gerado pelo Lumeris Financeiro a partir do XML "
                        + "autorizado pela SEFAZ");
            double y = cabecalho(p, n, pi, total);
            if (pi == 1) y = corpoPagina1(p, n, y);
            y = cabProdutos(p, y);
            for (int k : paginasItens.get(pi - 1)) {
                double h = (double) medidas.get(k)[0];
                item(p, y, itens.get(k), (List<String>) medidas.get(k)[1], h);
                y += h;
            }
            double fundo = pi == 1 ? fimPagina - altAdic - 8 - 3 : fimPagina;
            if (tema != null && fundo - y > 4) {
                double x = MARGEM;
                for (Col c : COLUNAS) {
                    p.ret(x, y, c.w(), fundo - y, null, 0.3);
                    x += c.w();
                }
            }
            if (pi == 1) adicionais(p, n, fimPagina - altAdic - 8, altAdic);
            if (cancelada) p.marca("CANCELADA", 110);
            else if ("2".equals(n.get("amb"))) p.marca("SEM VALOR FISCAL", 64);
            out.add(p);
        }
        return out;
    }

    public static byte[] gerarResumo(Map<String, Object> dados, boolean cancelada) {
        Pdf.Pagina p = new Pdf.Pagina();
        double x = MARGEM + 10, y = MARGEM + 30;
        p.texto(x, y, "NF-e – RESUMO (XML completo não disponível)", 14, true, "e", 0);
        Object[][] linhas = {{"Emitente", dados.get("emitente")}, {"CNPJ do emitente", doc(dados.get("emitente_cnpj"))}, {"Número", dados.get("numero")},
                {"Emissão", data(dados.get("emissao"))}, {"Valor", "R$ " + num(Py.or(dados.get("valor"), 0L))},
                {"Chave de acesso", chaveFmt(Py.s(dados.get("chave")))}, {"Situação", cancelada ? "Cancelada pelo emitente" : "Autorizada"}};
        for (int k = 0; k < linhas.length; k++) {
            p.texto(x, y + 34 + k * 30, ((String) linhas[k][0]).toUpperCase(), 7);
            p.texto(x, y + 47 + k * 30, Py.truthy(linhas[k][1]) ? linhas[k][1] : "—", 11, true, "e", 0);
        }
        p.texto(x, y + 47 + linhas.length * 30 + 10, "A SEFAZ entrega o XML completo depois da ciência da operação. Consulte a nota pela chave em www.nfe.fazenda.gov.br.", 8);
        if (cancelada) p.marca("CANCELADA", 110);
        return Pdf.montarPdf(List.of(p), "NF-e " + Py.str(dados.get("numero")) + " - " + Py.str(dados.get("emitente")));
    }
}
