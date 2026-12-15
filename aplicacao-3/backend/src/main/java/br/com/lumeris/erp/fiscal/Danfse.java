package br.com.lumeris.erp.fiscal;

import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.doc.Pdf;
import br.com.lumeris.erp.doc.PdfRico;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static br.com.lumeris.erp.base.Py.map;
import static br.com.lumeris.erp.fiscal.Danfe.campo;
import static br.com.lumeris.erp.fiscal.Danfe.cep;
import static br.com.lumeris.erp.fiscal.Danfe.chaveFmt;
import static br.com.lumeris.erp.fiscal.Danfe.data;
import static br.com.lumeris.erp.fiscal.Danfe.doc;
import static br.com.lumeris.erp.fiscal.Danfe.hora;
import static br.com.lumeris.erp.fiscal.Danfe.num;
import static br.com.lumeris.erp.fiscal.Danfe.secao;

/** danfse.py: PDF da NFS-e Nacional (DANFSe) gerado do XML autorizado. */
public final class Danfse {
    private Danfse() {}

    static final double[] A4 = Pdf.A4;
    static final double MARGEM = Pdf.MARGEM;
    public static final Map<String, String> TRIB_ISS = Map.of("1", "Operação tributável", "2", "Imunidade", "3", "Exportação de serviço", "4", "Não incidência");
    public static final Map<String, String> RET_ISS = Map.of("1", "Não retido", "2", "Retido pelo tomador", "3", "Retido pelo intermediário");

    static Xml.El semNs(String xml) {
        xml = xml.replaceAll("\\sxmlns(:\\w+)?=\"[^\"]*\"", "");
        xml = xml.replaceAll("<(/?)\\w+:", "<$1");
        String s = F.lstrip(xml, "﻿").replaceFirst("^\\s*<\\?xml[^>]*\\?>", "");
        return Nfe.xmlSeguro(s);
    }

    static String t(Xml.El el, String c) {
        return Danfe.t(el, c, "");
    }

    static String ou(String a, String b) {
        return a.isEmpty() ? b : a;
    }

    static String juntaNaoVazio(String sep, String... xs) {
        List<String> l = new ArrayList<>();
        for (String x : xs) if (!x.isEmpty()) l.add(x);
        return String.join(sep, l);
    }

    public static Map<String, Object> lerXml(Object xml0) {
        String xml = xml0 instanceof byte[] b ? new String(b, java.nio.charset.StandardCharsets.UTF_8) : Py.s(xml0);
        Xml.El r = semNs(xml);
        Xml.El inf = r.find(".//infNFSe");
        Xml.El dps = r.find(".//infDPS");
        if (inf == null) throw new IllegalArgumentException("XML de NFS-e inválido: falta o grupo infNFSe.");   // corrigido: no Python era AttributeError (500)
        Xml.El emit = inf.find("emit"), toma = dps != null ? dps.find("toma") : null;
        Xml.El endE = emit != null ? emit.find("enderNac") : null, endT = toma != null ? toma.find("end") : null;
        String chave = Py.s(inf.get("Id"));
        if (chave.startsWith("NFS")) chave = chave.substring(3);
        return map("chave", chave, "numero", t(inf, "nNFSe"), "dh_proc", t(inf, "dhProc"), "amb", t(dps, "tpAmb"),
                "gerador", "1".equals(t(inf, "ambGer")) ? "Prefeitura" : "Sistema Nacional",
                "v_pis", t(dps, "valores/trib/tribFed/piscofins/vPis"), "v_cofins", t(dps, "valores/trib/tribFed/piscofins/vCofins"),
                "p_pis", t(dps, "valores/trib/tribFed/piscofins/pAliqPis"), "p_cofins", t(dps, "valores/trib/tribFed/piscofins/pAliqCofins"),
                "loc_emi", t(inf, "xLocEmi"), "loc_prest", t(inf, "xLocPrestacao"), "loc_incid", t(inf, "xLocIncid"),
                "x_trib_nac", t(inf, "xTribNac"), "x_trib_mun", t(inf, "xTribMun"), "x_nbs", t(inf, "xNBS"),
                "v_liq", t(inf, "valores/vLiq"), "v_iss", t(inf, "valores/vISSQN"), "v_ret", t(inf, "valores/vTotalRet"),
                "dps_serie", t(dps, "serie"), "dps_num", t(dps, "nDPS"), "dh_emi", t(dps, "dhEmi"), "compet", t(dps, "dCompet"),
                "emit", map("doc", ou(t(emit, "CNPJ"), t(emit, "CPF")), "nome", t(emit, "xNome"), "im", t(emit, "IM"),
                        "end", juntaNaoVazio(", ", t(endE, "xLgr"), t(endE, "nro"), t(endE, "xBairro")),
                        "mun", t(endE, "UF"), "cep", t(endE, "CEP"), "fone", t(emit, "fone"), "email", t(emit, "email")),
                "toma", map("doc", ou(t(toma, "CNPJ"), t(toma, "CPF")), "nome", t(toma, "xNome"), "im", t(toma, "IM"),
                        "end", juntaNaoVazio(", ", t(endT, "xLgr"), t(endT, "nro"), t(endT, "xCpl"), t(endT, "xBairro")),
                        "cep", t(endT, "endNac/CEP"), "email", t(toma, "email"), "fone", t(toma, "fone")),
                "c_trib_nac", t(dps, "serv/cServ/cTribNac"), "c_trib_mun", t(dps, "serv/cServ/cTribMun"), "c_nbs", t(dps, "serv/cServ/cNBS"),
                "descricao", t(dps, "serv/cServ/xDescServ"), "info", t(dps, "serv/infoCompl/xInfComp"),
                "v_serv", t(dps, "valores/vServPrest/vServ"), "v_desc", t(dps, "valores/vDescCondIncond/vDescIncond"),
                "trib_iss", t(dps, "valores/trib/tribMun/tribISSQN"), "ret_iss", t(dps, "valores/trib/tribMun/tpRetISSQN"),
                "p_iss", t(dps, "valores/trib/tribMun/pAliq"), "p_sn", t(dps, "valores/trib/totTrib/pTotTribSN"),
                "simples", F.lista("2", "3").contains(t(dps, "prest/regTrib/opSimpNac")),
                "ibs", t(inf, "IBSCBS/totCIBS/gIBS/vIBSTot"), "cbs", t(inf, "IBSCBS/totCIBS/gCBS/vCBS"),
                "p_ibs", t(inf, "IBSCBS/valores/uf/pIBSUF"), "p_cbs", t(inf, "IBSCBS/valores/fed/pCBS"));
    }

    static String fmtTrib(String c) {
        String d = F.dig(c);
        return d.length() == 6 ? d.substring(0, 2) + "." + d.substring(2, 4) + "." + d.substring(4, 6) : c;
    }

    static String s(Map<String, Object> m, String k) {
        return Py.s(m.get(k));
    }

    static Object zero(Map<String, Object> n, String k) {
        return s(n, k).isEmpty() ? 0L : n.get(k);
    }

    public static byte[] gerar(Object xml, boolean cancelada) {
        return gerar(xml, cancelada, null);
    }

    public static byte[] gerar(Object xml, boolean cancelada, Object marca) {
        Map<String, Object> n = lerXml(xml);
        String titulo = "NFS-e " + s(n, "numero") + " - " + s(Danfe.mm(n, "emit"), "nome");
        List<Pdf.Pagina> pgs = paginas(xml, cancelada, marca);
        if (pgs.get(0) instanceof NotaMarca.PaginaMarca) return PdfRico.montar(pgs, titulo);
        return Pdf.montarPdf(pgs, titulo);
    }

    static double cabecalhoMarca(NotaMarca.PaginaMarca p, Map<String, Object> n) {
        double x0 = MARGEM, W = A4[0] - 2 * MARGEM, y = MARGEM;
        p.faixaTopo(x0, W);
        double h = 66;
        p.ret(x0, y, W, h);
        p.logo(x0 + 10, y + 9, 165, 48);
        double xc = x0 + 190;
        p.texto(xc, y + 24, "DANFSe", 16, true, "e", 0);
        p.escrever(xc, y + 36, "Documento Auxiliar da NFS-e", 6.8, false, NotaMarca.CINZA, "e", 0);
        p.escrever(xc, y + 46, "Nota Fiscal de Serviço eletrônica – " + ("Prefeitura".equals(n.get("gerador")) ? "Prefeitura" : "padrão nacional"),
                6.8, false, NotaMarca.CINZA, "e", 0);
        double xr = x0 + W - 10;
        p.texto(xr, y + 24, "NFS-e nº " + s(n, "numero"), 14, true, "d", 0);
        String quando = ou(s(n, "dh_proc"), s(n, "dh_emi"));
        List<String> ls = F.lista("Emitida em " + data(quando) + " " + hora(quando), "Competência " + data(n.get("compet")),
                "DPS série " + s(n, "dps_serie") + " nº " + s(n, "dps_num"));
        for (int k = 0; k < ls.size(); k++) p.escrever(xr, y + 36 + k * 9.5, ls.get(k), 6.8, false, NotaMarca.CINZA, "d", 0);
        y += h + 4;
        double lado = 62, hq = 70, wq = lado + 12;
        p.ret(x0, y, W - wq, hq);
        p.escrever(x0 + 3, y + 8, "CHAVE DE ACESSO DA NFS-E", 5, false, NotaMarca.CINZA, "e", 0);
        p.texto(x0 + (W - wq) / 2, y + 26, chaveFmt(s(n, "chave")), 9.6, true, "c", W - wq - 10);
        List<String> q = Pdf.quebrar("A autenticidade desta NFS-e pode ser verificada pela leitura do QR Code ao lado ou pela consulta "
                + "da chave de acesso no portal nacional da NFS-e (www.nfse.gov.br/consultapublica).", 6.6, W - wq - 20, false);
        for (int k = 0; k < Math.min(3, q.size()); k++) p.texto(x0 + 8, y + 44 + k * 9, q.get(k), 6.6);
        p.ret(x0 + W - wq, y, wq, hq);
        if (!s(n, "chave").isEmpty()) p.qrUrl(x0 + W - wq + (wq - lado) / 2, y + (hq - lado) / 2, lado, NotaMarca.urlNfse(s(n, "chave")));
        return y + hq + 6;
    }

    public static List<Pdf.Pagina> paginas(Object xml, boolean cancelada, Object marca) {
        Map<String, Object> n = lerXml(xml);
        Map<String, Object> tema = marca != null && Py.truthy(marca) ? NotaMarca.tema(marca) : null;
        Pdf.Pagina p;
        double y;
        if (tema != null) {
            NotaMarca.PaginaMarca pm = new NotaMarca.PaginaMarca(tema);
            p = pm;
            y = cabecalhoMarca(pm, n);
        } else {
            p = new Pdf.Pagina();
            y = cabecalhoNeutro(p, n);
        }
        return corpo(p, n, y, cancelada, tema);
    }

    static double cabecalhoNeutro(Pdf.Pagina p, Map<String, Object> n) {
        double x0 = MARGEM, W = A4[0] - 2 * MARGEM, y = MARGEM;
        boolean pref = "Prefeitura".equals(n.get("gerador"));
        p.ret(x0, y, W, 58);
        p.texto(x0 + 8, y + 18, "DANFSe", 16, true, "e", 0);
        p.texto(x0 + 8, y + 30, "Documento Auxiliar da NFS-e", 7);
        p.texto(x0 + 8, y + 40, "Nota Fiscal de Serviço eletrônica – " + (pref ? "Prefeitura" : "padrão nacional"), 7);
        p.texto(x0 + W / 2, y + 18, Danfe.mm(n, "emit").get("nome"), 10, true, "c", W / 2 - 20);
        p.texto(x0 + W - 8, y + 18, "NFS-e nº " + s(n, "numero"), 13, true, "d", 0);
        String q = ou(s(n, "dh_proc"), s(n, "dh_emi"));
        p.texto(x0 + W - 8, y + 30, "Emitida em " + data(q) + " " + hora(q), 7, false, "d", 0);
        p.texto(x0 + W - 8, y + 40, "Competência " + data(n.get("compet")), 7, false, "d", 0);
        p.texto(x0 + W - 8, y + 50, "DPS série " + s(n, "dps_serie") + " nº " + s(n, "dps_num"), 7, false, "d", 0);
        y += 62;
        campo(p, x0, y, W, 24, "Chave de acesso – " + (pref ? "consulte no portal da nota da prefeitura" : "consulte em www.nfse.gov.br/consultapublica"),
                chaveFmt(s(n, "chave")), 9, true, "c");
        return y + 30;
    }

    static double f(Map<String, Object> n, String k) {
        String v = s(n, k);
        return v.isEmpty() ? 0 : Py.toFloat(v);
    }

    public static List<String> informacoes(Map<String, Object> n) {
        List<String> out = new ArrayList<>();
        if (Py.truthy(n.get("info"))) out.add(s(n, "info"));
        double v = f(n, "v_serv");
        if (Py.truthy(n.get("simples"))) {
            out.add("Documento emitido por ME ou EPP optante pelo Simples Nacional.");
            if (!s(n, "p_sn").isEmpty())
                out.add("Valor aproximado dos tributos: R$ " + num(v * Py.toFloat(s(n, "p_sn")) / 100) + " (" + num(n.get("p_sn")) + "% do valor do "
                        + "serviço) – Lei 12.741/2012.");
        } else {
            double trib = f(n, "v_iss") + f(n, "v_pis") + f(n, "v_cofins");
            if (trib != 0) out.add("Valor aproximado dos tributos: R$ " + num(trib) + " (ISS, PIS e COFINS desta nota) – Lei 12.741/2012.");
        }
        if (F.lista("2", "3").contains(s(n, "ret_iss")))
            out.add("O ISS desta nota é retido e recolhido pelo " + ("2".equals(s(n, "ret_iss")) ? "tomador." : "intermediário."));
        if (!s(n, "ibs").isEmpty() || !s(n, "cbs").isEmpty())
            out.add("IBS e CBS informados para fins de transição da Reforma Tributária (LC 214/2025); em 2026 não são cobrados.");
        out.add("Local da prestação: " + ou(s(n, "loc_prest"), "—") + " · local de incidência do ISS: " + ou(s(n, "loc_incid"), "—") + ".");
        return out;
    }

    static void parteInferior(NotaMarca.PaginaMarca p, Map<String, Object> n, double y) {
        double x0 = MARGEM, W = A4[0] - 2 * MARGEM, fim = A4[1] - MARGEM - 14, altRec = 56;
        y = secao(p, x0, y, "INFORMAÇÕES COMPLEMENTARES");
        double h = fim - altRec - 13 - y;
        if (h < 30) return;
        p.ret(x0, y, W, h);
        double ly = y + 12;
        for (String par : informacoes(n)) {
            for (String ln : Pdf.quebrar(par, 7.2, W - 12, false)) {
                if (ly > y + h - 4) break;
                p.texto(x0 + 6, ly, ln, 7.2);
                ly += 9.5;
            }
            ly += 3;
        }
        y = secao(p, x0, y + h + 4, "COMPROVANTE DE RECEBIMENTO");
        p.ret(x0, y, W, altRec);
        p.texto(x0 + 6, y + 12, "Recebi(emos) de " + s(Danfe.mm(n, "emit"), "nome") + " os serviços constantes desta NFS-e nº " + s(n, "numero") + ", "
                + "no valor líquido de R$ " + num(zero(n, "v_liq")) + ".", 7.2, false, "e", W - 12);
        p.ret(x0 + 6, y + 20, 120, 30);
        p.escrever(x0 + 9, y + 27, "DATA DO RECEBIMENTO", 5, false, NotaMarca.CINZA, "e", 0);
        p.ret(x0 + 132, y + 20, W - 138, 30);
        p.escrever(x0 + 135, y + 27, "IDENTIFICAÇÃO E ASSINATURA DO RECEBEDOR", 5, false, NotaMarca.CINZA, "e", 0);
    }

    static List<Pdf.Pagina> corpo(Pdf.Pagina p, Map<String, Object> n, double y, boolean cancelada, Map<String, Object> tema) {
        double x0 = MARGEM, W = A4[0] - 2 * MARGEM;
        Object[][] blocos = {{"PRESTADOR DO SERVIÇO", Danfe.mm(n, "emit")}, {"TOMADOR DO SERVIÇO", Danfe.mm(n, "toma")}};
        for (Object[] b : blocos) {
            @SuppressWarnings("unchecked") Map<String, Object> e = (Map<String, Object>) b[1];
            y = secao(p, x0, y, (String) b[0]);
            campo(p, x0, y, W * 0.62, 22, "Nome / razão social", e.get("nome"), 8, true, "e");
            campo(p, x0 + W * 0.62, y, W * 0.23, 22, "CNPJ / CPF", doc(e.get("doc")), 8, false, "c");
            campo(p, x0 + W * 0.85, y, W * 0.15, 22, "Inscrição municipal", ou(s(e, "im"), "—"), 8, false, "c");
            y += 22;
            campo(p, x0, y, W * 0.62, 22, "Endereço", e.get("end"), 7.5, false, "e");
            campo(p, x0 + W * 0.62, y, W * 0.14, 22, "CEP", cep(e.get("cep")), 7.5, false, "c");
            campo(p, x0 + W * 0.76, y, W * 0.24, 22, "E-mail / telefone", ou(juntaNaoVazio(" · ", s(e, "email"), s(e, "fone")), "—"), 7, false, "e");
            y += 28;
        }
        y = secao(p, x0, y, "SERVIÇO PRESTADO");
        campo(p, x0, y, W * 0.62, 22, "Código de tributação nacional", fmtTrib(s(n, "c_trib_nac")) + " – " + s(n, "x_trib_nac"), 7, false, "e");
        campo(p, x0 + W * 0.62, y, W * 0.38, 22, "Código municipal", F.strip(s(n, "c_trib_mun") + " – " + s(n, "x_trib_mun"), " –"), 7, false, "e");
        y += 22;
        campo(p, x0, y, W * 0.62, 22, "NBS", F.strip(s(n, "c_nbs") + " – " + s(n, "x_nbs"), " –"), 7, false, "e");
        campo(p, x0 + W * 0.62, y, W * 0.19, 22, "Local da prestação", n.get("loc_prest"), 7.5, false, "c");
        campo(p, x0 + W * 0.81, y, W * 0.19, 22, "Local de incidência", n.get("loc_incid"), 7.5, false, "c");
        y += 22;
        List<String> linhas = Pdf.quebrar(n.get("descricao"), 8, W - 10, false);
        if (linhas.size() > 18) linhas = linhas.subList(0, 18);
        double h = 14 + 10 * Math.max(tema != null ? 9 : 2, linhas.size());
        p.ret(x0, y, W, h);
        if (p instanceof NotaMarca.PaginaMarca pm) pm.escrever(x0 + 2.5, y + 6.5, "DESCRIÇÃO DO SERVIÇO", 5, false, "#76766D", "e", 0);
        else p.texto(x0 + 2, y + 6.5, "DESCRIÇÃO DO SERVIÇO", 5.2);
        for (int k = 0; k < linhas.size(); k++) p.texto(x0 + 4, y + 17 + 10 * k, linhas.get(k), 8);
        y += h + 6;
        y = secao(p, x0, y, "TRIBUTAÇÃO");
        String issTxt = TRIB_ISS.getOrDefault(s(n, "trib_iss"), s(n, "trib_iss")) + (!s(n, "p_iss").isEmpty() ? " · alíquota " + num(n.get("p_iss")) + "%" : "");
        campo(p, x0, y, W * 0.34, 22, "ISSQN", issTxt, 7.5, false, "e");
        campo(p, x0 + W * 0.34, y, W * 0.22, 22, "Retenção do ISSQN", RET_ISS.getOrDefault(s(n, "ret_iss"), s(n, "ret_iss")), 7.5, false, "e");
        campo(p, x0 + W * 0.56, y, W * 0.44, 22, "Regime", Py.truthy(n.get("simples"))
                ? "Simples Nacional – tributos no DAS" + (!s(n, "p_sn").isEmpty() ? " (" + num(n.get("p_sn")) + "% aprox.)" : "") : "Regime normal", 7.5, false, "e");
        y += 22;
        if (!s(n, "v_pis").isEmpty() || !s(n, "v_cofins").isEmpty()) {
            campo(p, x0, y, W / 2, 22, "PIS (" + num(n.get("p_pis")) + "%) – apuração própria", "R$ " + num(zero(n, "v_pis")), 8, false, "d");
            campo(p, x0 + W / 2, y, W / 2, 22, "COFINS (" + num(n.get("p_cofins")) + "%) – apuração própria", "R$ " + num(zero(n, "v_cofins")), 8, false, "d");
            y += 22;
        }
        if (!s(n, "ibs").isEmpty() || !s(n, "cbs").isEmpty()) {
            campo(p, x0, y, W / 2, 22, "IBS (" + num(n.get("p_ibs")) + "%) – reforma tributária, informativo", "R$ " + num(zero(n, "ibs")), 8, false, "d");
            campo(p, x0 + W / 2, y, W / 2, 22, "CBS (" + num(n.get("p_cbs")) + "%) – reforma tributária, informativo", "R$ " + num(zero(n, "cbs")), 8, false, "d");
            y += 22;
        }
        y += 6;
        y = secao(p, x0, y, "VALORES");
        Object[][] cols = {{"Valor do serviço", n.get("v_serv")}, {"Desconto incondicionado", zero(n, "v_desc")}, {"ISSQN", zero(n, "v_iss")},
                {"Retenções", zero(n, "v_ret")}, {"VALOR LÍQUIDO", n.get("v_liq")}};
        double w = W / cols.length;
        for (int k = 0; k < cols.length; k++) {
            Object v = F.vazio(cols[k][1]) ? 0L : cols[k][1];
            boolean ult = k == cols.length - 1;
            if (ult && p instanceof NotaMarca.PaginaMarca pm) {
                pm.destaque(x0 + k * w, y, w, 26, (String) cols[k][0], "R$ " + num(v), 11);
                continue;
            }
            campo(p, x0 + k * w, y, w, 26, (String) cols[k][0], "R$ " + num(v), ult ? 10 : 8.5, ult, "d");
        }
        y += 32;
        String onde = "Prefeitura".equals(n.get("gerador")) ? "no portal da nota da prefeitura" : "em www.nfse.gov.br/consultapublica";
        if (p instanceof NotaMarca.PaginaMarca pm) {
            parteInferior(pm, n, y);
            pm.rodape(x0, W, tema.get("nome") + " · documento gerado pelo Lumeris Financeiro a partir do XML autorizado (" + s(n, "gerador") + ")");
        } else {
            p.texto(x0, y + 8, "Documento gerado pelo Lumeris Financeiro a partir do XML autorizado (" + s(n, "gerador") + "). "
                    + "A validade se confere pela chave de acesso " + onde + ".", 6.5);
        }
        if (cancelada) p.marca("CANCELADA", 110);
        else if ("2".equals(n.get("amb"))) p.marca("SEM VALOR FISCAL", 64);
        List<Pdf.Pagina> l = new ArrayList<>();
        l.add(p);
        return l;
    }
}
