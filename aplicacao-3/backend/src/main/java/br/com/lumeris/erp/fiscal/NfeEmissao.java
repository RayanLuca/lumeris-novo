package br.com.lumeris.erp.fiscal;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;

import java.nio.file.Path;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ThreadLocalRandom;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static br.com.lumeris.erp.base.Py.map;
import static br.com.lumeris.erp.base.Py.num;

/** nfe_emissao.py: emissão de NF-e (modelo 55, 4.00) na SEFAZ-SP. O XML é montado por texto, como no Python. */
public final class NfeEmissao {
    private NfeEmissao() {}

    public static final String NS = Sefaz.NS;
    public static final String VERSAO_APP = "Lumeris-ERP";
    public static final String NOME_HOMOLOGACAO = "NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL";
    public static final Set<String> CST_NORMAL = F.conj("00", "40", "41", "50", "60");
    public static final Set<String> CSOSN = F.conj("101", "102", "103", "300", "400", "500");
    static final DateTimeFormatter ISO = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ssXXX");

    // ------------------------------------------------------------------ utilidades
    public static String esc(Object t) {
        return (t == null ? "" : Py.str(t)).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;")
                .replace("\n", " ").strip();
    }

    static String dig(Object v) {
        return F.dig(v);
    }

    public static String v2(Object v) {
        return Py.fmt(num(v), 2);
    }

    public static String v4(Object v) {
        return Py.fmt(num(v), 4);
    }

    public static String tag(String nome, Object valor, boolean obrig, Integer tam) {
        if (F.vazio(valor) && !obrig) return "";
        String t = esc(valor);
        if (tam != null) t = F.corta(t, tam);
        return "<" + nome + ">" + t + "</" + nome + ">";
    }

    static String tag(String nome, Object valor) {
        return tag(nome, valor, true, null);
    }

    static String tag(String nome, Object valor, int tam) {
        return tag(nome, valor, true, tam);
    }

    public static String dvChave(String chave43) {
        int soma = 0, peso = 2;
        for (int i = chave43.length() - 1; i >= 0; i--) {
            soma += (chave43.charAt(i) - '0') * peso;
            peso = peso == 9 ? 2 : peso + 1;
        }
        int r = soma % 11;
        return r < 2 ? "0" : String.valueOf(11 - r);
    }

    public static String montarChave(String cuf, LocalDate data, Object cnpj, String modelo, Object serie, Object numero, String tpEmis, Object cnf) {
        String base = cuf + data.format(DateTimeFormatter.ofPattern("yyMM")) + F.zeros(dig(cnpj), 14) + modelo
                + String.format("%03d", Py.toInt(serie)) + String.format("%09d", Py.toInt(numero)) + tpEmis + String.format("%08d", Py.toInt(cnf));
        return base + dvChave(base);
    }

    static String agoraIso() {
        return OffsetDateTime.now().withNano(0).format(ISO);
    }

    // ------------------------------------------------------------------ numeração
    public static Object[] reservarNumero(Conexao con, Map<String, Object> n, String cfgChave, String serieChave) {
        Map<String, Object> s = F.m(n, "servico");
        if (Py.truthy(s.get("numero_reservado"))) return new Object[]{Py.toInt(s.get("numero_reservado")), Py.s(Py.or(s.get("serie_reservada"), "1"))};
        Object[] res = Db.transacaoImediata(con, () -> {
            Row r = con.execute("SELECT dados FROM fiscal_empresas WHERE empresa=?", n.get("empresa")).fetchone();
            Map<String, Object> dados = r != null ? F.jm(r.get("dados")) : new LinkedHashMap<>();
            Map<String, Object> cfg = F.junta(FiscalCadastros.empresaCfg(con, n.get("empresa")), dados);
            long prox = (long) num(cfg.get(cfgChave));
            if (prox <= 0) throw new IllegalArgumentException("Informe o próximo número em Configuração fiscal › " + (cfgChave.startsWith("nfe") ? "NF-e" : "NFS-e")
                    + " (o número seguinte ao da última nota emitida no site).");
            String serie = Py.s(Py.or(cfg.get(serieChave), "1"));
            dados.put(cfgChave, String.valueOf(prox + 1));
            con.execute("INSERT INTO fiscal_empresas (empresa, dados, atualizado_em) VALUES (?,?,?) ON CONFLICT(empresa) DO UPDATE SET dados=excluded.dados, atualizado_em=excluded.atualizado_em",
                    n.get("empresa"), F.js(F.junta(cfg, dados)), F.agora());
            Map<String, Object> srv = F.junta(s, map("numero_reservado", prox, "serie_reservada", serie));
            con.execute("UPDATE fiscal_notas SET servico=? WHERE id=?", F.js(srv), n.get("id"));
            return new Object[]{prox, serie, srv};
        });
        n.put("servico", res[2]);
        return new Object[]{res[0], res[1]};
    }

    // ------------------------------------------------------------------ XML
    public static double pCredSn(Map<String, Object> item, Map<String, Object> cfg) {
        double p = num(item.get("p_cred_sn"));
        return p != 0 ? p : num((cfg == null ? Map.<String, Object>of() : cfg).get("nfe_p_cred_sn"));
    }

    public static List<String> textosIsencao(List<Map<String, Object>> itens) {
        List<String> out = new ArrayList<>();
        for (Map<String, Object> i : itens) {
            if (!F.lista("40", "400").contains(dig(i.get("cst")))) continue;
            String cb = Py.s(i.get("cbenef")).strip().toUpperCase();
            if (cb.isEmpty()) {
                boolean conv = false;
                for (String p : FiscalRegras.NCM_CONV_101) if (dig(i.get("ncm")).startsWith(p)) conv = true;
                cb = conv ? "SP010300" : "";
            }
            Object t = FiscalRegras.TEXTOS_BENEFICIO.get(cb);
            if (Py.truthy(t) && !out.contains(Py.str(t))) out.add(Py.str(t));
        }
        return out;
    }

    public static String textoCreditoSn(double valor, double pct) {
        return ("PERMITE O APROVEITAMENTO DO CREDITO DE ICMS NO VALOR DE R$ " + Py.fmtMilhar(valor, 2)).replace(",", "X").replace(".", ",").replace("X", ".")
                + ("; CORRESPONDENTE A ALIQUOTA DE " + Py.fmt(pct, 2)).replace(".", ",") + "%, NOS TERMOS DO ART. 23 DA LEI COMPLEMENTAR 123/2006.";
    }

    static String stRetido(Map<String, Object> item, boolean contribuinte) {
        if (!contribuinte) return "";
        return "<vBCSTRet>" + v2(item.get("v_bc_st_ret")) + "</vBCSTRet><pST>" + v4(item.get("p_st")) + "</pST>"
                + "<vICMSSubstituto>" + v2(item.get("v_icms_substituto")) + "</vICMSSubstituto><vICMSSTRet>" + v2(item.get("v_icms_st_ret")) + "</vICMSSTRet>";
    }

    /** {xml, base, valor} */
    static Object[] icms(Map<String, Object> item, boolean simples, Map<String, Object> cfg, boolean contribuinte, Double base) {
        String cst = dig(item.get("cst")), orig = dig(item.get("origem"));
        if (orig.isEmpty()) orig = "0";
        double b = base == null ? num(item.get("qtd")) * num(item.get("v_unit")) : base;
        if (simples) {
            if (!CSOSN.contains(cst))
                throw new IllegalArgumentException("CSOSN " + cst + " não é emitido automaticamente (use 101, 102, 103, 300 ou 400) — emita esta nota no site.");
            if (cst.equals("101")) {
                double p = pCredSn(item, cfg);
                if (p <= 0) throw new IllegalArgumentException("CSOSN 101: falta o % de crédito do Simples (Configuração fiscal > NF-e da Lumeris).");
                return new Object[]{"<ICMSSN101><orig>" + orig + "</orig><CSOSN>101</CSOSN><pCredSN>" + v4(p) + "</pCredSN>"
                        + "<vCredICMSSN>" + v2(b * p / 100) + "</vCredICMSSN></ICMSSN101>", 0.0, 0.0};
            }
            if (cst.equals("500"))
                return new Object[]{"<ICMSSN500><orig>" + orig + "</orig><CSOSN>500</CSOSN>" + stRetido(item, contribuinte) + "</ICMSSN500>", 0.0, 0.0};
            return new Object[]{"<ICMSSN102><orig>" + orig + "</orig><CSOSN>" + cst + "</CSOSN></ICMSSN102>", 0.0, 0.0};
        }
        if (!CST_NORMAL.contains(cst))
            throw new IllegalArgumentException("CST " + cst + " não é emitido automaticamente (use 00, 40, 41, 50 ou 60) — emita esta nota no site.");
        if (cst.equals("60")) return new Object[]{"<ICMS60><orig>" + orig + "</orig><CST>60</CST>" + stRetido(item, contribuinte) + "</ICMS60>", 0.0, 0.0};
        if (cst.equals("00")) {
            double p = num(item.get("aliq_icms"));
            double v = Py.round(b * p / 100, 2);
            return new Object[]{"<ICMS00><orig>" + orig + "</orig><CST>00</CST><modBC>3</modBC><vBC>" + v2(b) + "</vBC><pICMS>" + v4(p) + "</pICMS>"
                    + "<vICMS>" + v2(v) + "</vICMS></ICMS00>", b, v};
        }
        return new Object[]{"<ICMS40><orig>" + orig + "</orig><CST>" + cst + "</CST></ICMS40>", 0.0, 0.0};
    }

    static Object[] pisCofins(String nome, double base, Object cst0, double aliq) {
        String cst = dig(cst0);
        if (cst.isEmpty()) cst = "49";
        if (F.lista("01", "02").contains(cst)) {
            double v = Py.round(base * aliq / 100, 2);
            return new Object[]{"<" + nome + "><" + nome + "Aliq><CST>" + cst + "</CST><vBC>" + v2(base) + "</vBC><p" + nome + ">" + v4(aliq) + "</p" + nome + "><v"
                    + nome + ">" + v2(v) + "</v" + nome + "></" + nome + "Aliq></" + nome + ">", v};
        }
        if (F.lista("04", "05", "06", "07", "08", "09").contains(cst))
            return new Object[]{"<" + nome + "><" + nome + "NT><CST>" + cst + "</CST></" + nome + "NT></" + nome + ">", 0.0};
        double v = Py.round(base * aliq / 100, 2);
        return new Object[]{"<" + nome + "><" + nome + "Outr><CST>" + cst + "</CST><vBC>" + v2(aliq != 0 ? base : 0) + "</vBC><p" + nome + ">" + v4(aliq) + "</p" + nome + ">"
                + "<v" + nome + ">" + v2(v) + "</v" + nome + "></" + nome + "Outr></" + nome + ">", v};
    }

    static String ibscbs(Map<String, Object> item, Map<String, Object> a, Map<String, Object> x) {
        String cst = dig(item.get("ibs_cst"));
        if (cst.isEmpty()) cst = "000";
        String ctrib = dig(item.get("cclasstrib"));
        if (ctrib.isEmpty()) ctrib = "000001";
        if (FiscalRegras.b(a, "simples_das")) {
            String sn = (num(a.get("sn_ibs")) != 0 ? "<gIBSSN><pIBSSN>" + v4(a.get("sn_ibs")) + "</pIBSSN><vIBSSN>" + v2(x.get("sn_ibs")) + "</vIBSSN></gIBSSN>" : "")
                    + "<gCBSSN><pCBSSN>" + v4(a.get("sn_cbs")) + "</pCBSSN><vCBSSN>" + v2(x.get("sn_cbs")) + "</vCBSSN></gCBSSN>";
            return "<IBSCBS><CST>" + cst + "</CST><cClassTrib>" + ctrib + "</cClassTrib><gTribSN>" + sn + "</gTribSN></IBSCBS>";
        }
        return "<IBSCBS><CST>" + cst + "</CST><cClassTrib>" + ctrib + "</cClassTrib><gIBSCBS><vBC>" + v2(x.get("base_ibs_cbs")) + "</vBC>"
                + "<gIBSUF><pIBSUF>" + v4(a.get("ibs_uf")) + "</pIBSUF><vIBSUF>" + v2(x.get("ibs_uf")) + "</vIBSUF></gIBSUF>"
                + "<gIBSMun><pIBSMun>" + v4(a.get("ibs_mun")) + "</pIBSMun><vIBSMun>" + v2(x.get("ibs_mun")) + "</vIBSMun></gIBSMun>"
                + "<vIBS>" + v2(num(x.get("ibs_uf")) + num(x.get("ibs_mun"))) + "</vIBS>"
                + "<gCBS><pCBS>" + v4(a.get("cbs")) + "</pCBS><vCBS>" + v2(x.get("cbs")) + "</vCBS></gCBS></gIBSCBS></IBSCBS>";
    }

    static String ibscbsTot(Map<String, Double> tot, Map<String, Object> a) {
        String z = "0.00";
        if (FiscalRegras.b(a, "simples_das"))
            return "<IBSCBSTot><vBCIBSCBS>" + v2(tot.getOrDefault("bc_ibscbs", 0.0)) + "</vBCIBSCBS>"
                    + "<gTribSN><vIBSSN>" + v2(tot.getOrDefault("sn_ibs", 0.0)) + "</vIBSSN><vCBSSN>" + v2(tot.getOrDefault("sn_cbs", 0.0)) + "</vCBSSN></gTribSN></IBSCBSTot>";
        double ibs = tot.getOrDefault("ibsuf", 0.0) + tot.getOrDefault("ibsmun", 0.0);
        return "<IBSCBSTot><vBCIBSCBS>" + v2(tot.getOrDefault("bc_ibscbs", 0.0)) + "</vBCIBSCBS>"
                + "<gIBS><gIBSUF><vDif>" + z + "</vDif><vDevTrib>" + z + "</vDevTrib><vIBSUF>" + v2(tot.getOrDefault("ibsuf", 0.0)) + "</vIBSUF></gIBSUF>"
                + "<gIBSMun><vDif>" + z + "</vDif><vDevTrib>" + z + "</vDevTrib><vIBSMun>" + v2(tot.getOrDefault("ibsmun", 0.0)) + "</vIBSMun></gIBSMun>"
                + "<vIBS>" + v2(ibs) + "</vIBS><vCredPres>" + z + "</vCredPres><vCredPresCondSus>" + z + "</vCredPresCondSus></gIBS>"
                + "<gCBS><vDif>" + z + "</vDif><vDevTrib>" + z + "</vDevTrib><vCBS>" + v2(tot.getOrDefault("cbs", 0.0)) + "</vCBS><vCredPres>" + z + "</vCredPres>"
                + "<vCredPresCondSus>" + z + "</vCredPresCondSus></gCBS></IBSCBSTot>";
    }

    static String endereco(String prefixo, Map<String, Object> d, String codMunPadrao) {
        String cm = dig(d.get("cod_municipio"));
        return "<" + prefixo + ">" + tag("xLgr", d.get("logradouro"), 60) + tag("nro", Py.or(d.get("numero"), "SN"), 60)
                + tag("xCpl", d.get("complemento"), false, 60) + tag("xBairro", d.get("bairro"), 60)
                + tag("cMun", cm.isEmpty() ? codMunPadrao : cm) + tag("xMun", d.get("municipio"), 60)
                + tag("UF", Py.s(Py.or(d.get("uf"), "SP")).toUpperCase()) + tag("CEP", dig(d.get("cep")), false, null)
                + "<cPais>1058</cPais><xPais>BRASIL</xPais>" + tag("fone", dig(d.get("telefone")), false, null)
                + "</" + prefixo + ">";
    }

    public static Map<String, Object> contingencia(Map<String, Object> cfg) {
        Map<String, Object> c = F.m(cfg, "nfe_contingencia");
        return Py.truthy(c.get("ativa")) && Py.s(c.get("motivo")).strip().length() >= 15 && Py.truthy(c.get("desde")) ? c : null;
    }

    static String semAcento(Object s) {
        return F.ascii(Py.s(s));
    }

    /** {chave, XML <NFe> sem assinatura}. */
    public static String[] montar(Conexao con, Map<String, Object> n, Map<String, Object> cfg, Object numero, Object serie, String ambiente,
                                  OffsetDateTime agora, String cnf, Map<String, Object> cont) {
        if (agora == null) agora = OffsetDateTime.now().withNano(0);
        Map<String, Object> op = FiscalRegras.operacaoDaNota(n, cfg);
        long fin = Py.toInt(op.get("fin")), tp = Py.toInt(op.get("tp"));
        if (fin != 1 && fin != 4)
            throw new IllegalArgumentException("\"" + op.get("nome") + "\" ainda não é emitida automaticamente (nota complementar ou de débito/crédito de "
                    + "IBS/CBS): emita no site da SEFAZ e use “Registrar emitida”.");
        Map<String, Object> s = F.m(n, "servico"), t = F.m(n, "tomador");
        boolean simples = "1".equals(cfg.get("crt"));
        String tpAmb = Sefaz.tpAmb(ambiente);
        if (cnf == null || cnf.isEmpty()) cnf = String.format("%08d", ThreadLocalRandom.current().nextInt(1, 100000000));
        String tpEmis = cont != null ? "6" : "1";
        String chave = montarChave(Sefaz.UF_SP, agora.toLocalDate(), cfg.get("cnpj"), "55", serie, numero, tpEmis, cnf);
        String contXml = "";
        if (cont != null) {
            OffsetDateTime desde = desde(Py.str(cont.get("desde")));
            contXml = "<dhCont>" + desde.format(ISO) + "</dhCont>" + tag("xJust", semAcento(cont.get("motivo")).strip(), 256);
        }
        String docDest = dig(t.get("cpf_cnpj"));
        boolean mesmaUf = Py.s(Py.or(t.get("uf"), "SP")).toUpperCase().equals(Py.s(Py.or(cfg.get("uf"), "SP")).toUpperCase());
        String indIe = Py.str(Py.or(t.get("ind_ie"), "9"));
        String indFinal = indIe.equals("9") ? "1" : "0";
        String ref = dig(s.get("ref_chave"));
        Map<String, Object> fz0 = F.m(s, "fiscal");
        String cmFg = dig(cfg.get("cod_municipio"));
        String indPres = dig(fz0.get("ind_pres"));
        String ide = "<ide><cUF>" + Sefaz.UF_SP + "</cUF><cNF>" + cnf + "</cNF>" + tag("natOp", Py.or(Py.or(s.get("natureza"), fz0.get("natureza")), op.get("natureza")), 60)
                + "<mod>55</mod><serie>" + Py.toInt(serie) + "</serie><nNF>" + Py.toInt(numero) + "</nNF><dhEmi>" + agora.format(ISO) + "</dhEmi>"
                + "<tpNF>" + tp + "</tpNF><idDest>" + (mesmaUf ? "1" : "2") + "</idDest><cMunFG>" + (cmFg.isEmpty() ? "3552205" : cmFg) + "</cMunFG>"
                + "<tpImp>1</tpImp><tpEmis>" + tpEmis + "</tpEmis><cDV>" + chave.charAt(chave.length() - 1) + "</cDV><tpAmb>" + tpAmb + "</tpAmb><finNFe>" + fin + "</finNFe>"
                + "<indFinal>" + indFinal + "</indFinal><indPres>" + (indPres.isEmpty() ? "9" : indPres) + "</indPres>"
                + "<indIntermed>0</indIntermed><procEmi>0</procEmi><verProc>" + VERSAO_APP + "</verProc>" + contXml
                + (ref.isEmpty() ? "" : "<NFref><refNFe>" + ref + "</refNFe></NFref>") + "</ide>";
        String emit = "<emit>" + tag("CNPJ", dig(cfg.get("cnpj"))) + tag("xNome", cfg.get("razao"), 60)
                + tag("xFant", cfg.get("fantasia"), false, 60) + endereco("enderEmit", cfg, "3552205")
                + tag("IE", dig(cfg.get("ie"))) + "<CRT>" + Py.s(Py.or(cfg.get("crt"), "3")) + "</CRT>"
                + (simples && Py.truthy(cfg.get("ibs_cbs_por_fora")) && agora.getYear() >= 2027 ? "<tpRegimeIBSCBS>1</tpRegimeIBSCBS>" : "")
                + "</emit>";
        Object nomeDest = tpAmb.equals("2") ? NOME_HOMOLOGACAO : t.get("nome");
        String dest = "<dest>" + (docDest.length() == 14 ? tag("CNPJ", docDest) : tag("CPF", docDest)) + tag("xNome", nomeDest, 60)
                + endereco("enderDest", t, null) + "<indIEDest>" + indIe + "</indIEDest>"
                + (indIe.equals("1") ? tag("IE", dig(t.get("ie"))) : "") + tag("email", t.get("email"), false, 60) + "</dest>";

        List<Map<String, Object>> itens = F.lm(n.get("itens"));
        double frete = num(s.get("frete")), desc = num(s.get("desconto_nfe"));
        Map<String, Object> pad = FiscalProdutos.padraoPisCofins(cfg);
        LocalDate dataRef = agora.toLocalDate();
        List<Map<String, Object>> origItens = new ArrayList<>();
        if (fin == 4 && !ref.isEmpty()) {
            Row o = con.execute("SELECT data_emissao, itens, servico FROM fiscal_notas WHERE chave=?", ref).fetchone();
            if (o != null && Py.truthy(o.get("data_emissao"))) {
                dataRef = LocalDate.parse(F.corta(Py.str(o.get("data_emissao")), 10));
                origItens = F.lm(F.jl(o.get("itens"), new ArrayList<>()));
                Map<String, Object> ofz = F.m(F.jm(o.get("servico")), "fiscal");
                s = F.junta(s, map("fiscal", F.junta(ofz, F.m(s, "fiscal"))));
            }
        }
        if (!origItens.isEmpty()) {
            Map<String, Map<String, Object>> porCod = new HashMap<>();
            for (Map<String, Object> x : origItens) porCod.put(Py.str(Py.or(Py.or(x.get("codigo"), x.get("item_id")), x.get("descricao"))), x);
            List<Map<String, Object>> novos = new ArrayList<>();
            for (Map<String, Object> i : itens) {
                Map<String, Object> o = porCod.getOrDefault(Py.str(Py.or(Py.or(i.get("codigo"), i.get("item_id")), i.get("descricao"))), Map.of());
                Map<String, Object> ni = F.copia(i);
                for (String c : F.lista("ibs_cst", "cclasstrib", "cativ_sn")) if (Py.truthy(o.get(c)) && !Py.truthy(i.get(c))) ni.put(c, o.get(c));
                novos.add(ni);
            }
            itens = novos;
        }
        Map<String, Object> destino = map("uf", Py.or(t.get("uf"), "SP"), "ind_ie", indIe, "saida", tp == 1 && fin == 1);
        if (FiscalRegras.temDifal(cfg, destino) && !Py.truthy(FiscalRegras.difalUf(cfg, destino.get("uf")).get("confirmada"))) {
            String uf = Py.str(destino.get("uf")).toUpperCase();
            throw new IllegalArgumentException("Venda a consumidor de " + uf + ": confirme a alíquota interna/FCP de " + uf + " em "
                    + "Configuração fiscal › NF-e › DIFAL antes de emitir (o DIFAL vai na nota e se paga por GNRE).");
        }
        FiscalRegras.ItensNfe in = FiscalRegras.itensNfe(itens, frete, desc, cfg, dataRef, pad, destino);
        Map<String, Object> a = in.a();
        List<Map<String, Object>> calc = in.xs();
        boolean comIbscbs = !simples || !FiscalRegras.b(a, "teste");
        if (simples && FiscalRegras.b(a, "simples_das") && num(a.get("sn_cbs")) <= 0)
            throw new IllegalArgumentException("Simples Nacional em 2027: preencha as alíquotas efetivas de CBS e IBS do DAS (contabilidade) em "
                    + "Configuração fiscal › NF-e — a NF-e leva a composição do DAS (NT 2026.005).");
        boolean cobrado = FiscalRegras.b(a, "cobrado");
        StringBuilder dets = new StringBuilder();
        Map<String, Double> tot = new LinkedHashMap<>();
        for (String c : F.lista("bc", "icms", "prod", "pis", "cofins", "frete", "desc")) tot.put(c, 0.0);
        Map<String, Object> fz = F.m(s, "fiscal");
        for (int k = 1; k <= itens.size(); k++) {
            Map<String, Object> x = calc.get(k - 1);
            Map<String, Object> i = F.copia(itens.get(k - 1));
            for (String c : F.lista("ibs_cst", "cclasstrib", "cativ_sn")) if (!Py.truthy(i.get(c)) && Py.truthy(fz.get(c))) i.put(c, fz.get(c));
            double vprod = num(x.get("vprod")), vf = num(x.get("vf")), vd = num(x.get("vd"));
            if (simples && dig(i.get("cst")).equals("101") && indIe.equals("9")) i.put("cst", "102");
            if (indFinal.equals("0") && F.lista("60", "500").contains(dig(i.get("cst")))) i = Py.asMap(FiscalProdutos.comStRetido(con, i)[0]);
            Object[] ic = icms(i, simples, cfg, indFinal.equals("0"), num(x.get("bc_icms")));
            if (simples && dig(i.get("cst")).equals("101")) {
                double pct = pCredSn(i, cfg);
                tot.put("cred_sn", tot.getOrDefault("cred_sn", 0.0) + Py.round(num(i.get("qtd")) * num(i.get("v_unit")) * pct / 100, 2));
                tot.put("pct_sn", pct);
            }
            double basePc = vprod - vd;
            Object[] pis = pisCofins("PIS", basePc, x.get("pis_cst"), num(x.get("pis_aliq")));
            Object[] cof = pisCofins("COFINS", basePc, x.get("cofins_cst"), num(x.get("cofins_aliq")));
            String un = F.corta(Py.s(Py.or(i.get("un"), "UN")), 6);
            String g = dig(i.get("gtin"));
            String gtin = F.lista(8, 12, 13, 14).contains(g.length()) ? g : "SEM GTIN";
            String cest = dig(i.get("cest"));
            String cben = Py.s(i.get("cbenef")).strip();
            String cativ = dig(Py.or(i.get("cativ_sn"), cfg.get("sn_cativ")));
            String vun = Py.fmt(num(i.get("v_unit")), 10);
            String prod = "<prod>" + tag("cProd", Py.or(Py.or(i.get("codigo"), i.get("item_id")), (long) k), 60) + "<cEAN>" + gtin + "</cEAN>"
                    + tag("xProd", i.get("descricao"), 120) + tag("NCM", dig(i.get("ncm")))
                    + (cest.length() == 7 ? "<CEST>" + cest + "</CEST>" : "")
                    + (!cben.isEmpty() ? tag("cBenef", Py.str(i.get("cbenef")).strip().toUpperCase()) : "")
                    + tag("CFOP", dig(i.get("cfop")))
                    + tag("uCom", un) + "<qCom>" + v4(i.get("qtd")) + "</qCom><vUnCom>" + vun + "</vUnCom><vProd>" + v2(vprod) + "</vProd>"
                    + "<cEANTrib>" + gtin + "</cEANTrib>" + tag("uTrib", un) + "<qTrib>" + v4(i.get("qtd")) + "</qTrib><vUnTrib>" + vun + "</vUnTrib>"
                    + (vf != 0 ? "<vFrete>" + v2(vf) + "</vFrete>" : "") + (vd != 0 ? "<vDesc>" + v2(vd) + "</vDesc>" : "") + "<indTot>1</indTot>"
                    + (simples && comIbscbs ? "<cAtivSN>" + (cativ.isEmpty() ? "01" : cativ) + "</cAtivSN>" : "")
                    + "</prod>";
            String ib = comIbscbs ? ibscbs(i, a, x) : "";
            double vItem = Py.round(vprod + vf - vd + (cobrado ? num(x.get("ibs_uf")) + num(x.get("ibs_mun")) + num(x.get("cbs")) : 0), 2);
            Map<String, Object> dif = Py.asMap(x.get("difal"));
            String difXml = "";
            if (x.get("difal") != null && !dif.isEmpty()) {
                difXml = "<ICMSUFDest><vBCUFDest>" + v2(dif.get("vBCUFDest")) + "</vBCUFDest><vBCFCPUFDest>" + v2(dif.get("vBCUFDest")) + "</vBCFCPUFDest>"
                        + "<pFCPUFDest>" + v4(dif.get("pFCPUFDest")) + "</pFCPUFDest><pICMSUFDest>" + v4(dif.get("pICMSUFDest")) + "</pICMSUFDest>"
                        + "<pICMSInter>" + Py.fmt(num(dif.get("pICMSInter")), 2) + "</pICMSInter><pICMSInterPart>100.0000</pICMSInterPart>"
                        + "<vFCPUFDest>" + v2(dif.get("vFCPUFDest")) + "</vFCPUFDest><vICMSUFDest>" + v2(dif.get("vICMSUFDest")) + "</vICMSUFDest>"
                        + "<vICMSUFRemet>0.00</vICMSUFRemet></ICMSUFDest>";
                tot.put("difal", tot.getOrDefault("difal", 0.0) + num(dif.get("vICMSUFDest")));
                tot.put("difal_fcp", tot.getOrDefault("difal_fcp", 0.0) + num(dif.get("vFCPUFDest")));
            }
            dets.append("<det nItem=\"").append(k).append("\">").append(prod).append("<imposto><ICMS>").append(ic[0]).append("</ICMS>")
                    .append(pis[0]).append(cof[0]).append(difXml).append(ib).append("</imposto>")
                    .append(cobrado ? "<vItem>" + v2(vItem) + "</vItem>" : "").append("</det>");
            Object[][] soma = {{"bc", ic[1]}, {"icms", ic[2]}, {"prod", vprod}, {"pis", pis[1]}, {"cofins", cof[1]}, {"frete", vf}, {"desc", vd},
                    {"bc_ibscbs", x.get("base_ibs_cbs")}, {"ibsuf", x.get("ibs_uf")}, {"ibsmun", x.get("ibs_mun")}, {"cbs", x.get("cbs")},
                    {"sn_ibs", x.get("sn_ibs")}, {"sn_cbs", x.get("sn_cbs")}, {"vitem", vItem}};
            for (Object[] cv : soma) tot.put((String) cv[0], tot.getOrDefault((String) cv[0], 0.0) + num(cv[1]));
        }
        double vnf = Py.round(tot.get("prod") + tot.get("frete") - tot.get("desc"), 2);
        double vCobrar = cobrado ? Py.round(tot.getOrDefault("vitem", 0.0), 2) : vnf;
        String totDif = tot.containsKey("difal") ? "<vFCPUFDest>" + v2(tot.get("difal_fcp")) + "</vFCPUFDest><vICMSUFDest>" + v2(tot.get("difal")) + "</vICMSUFDest>"
                + "<vICMSUFRemet>0.00</vICMSUFRemet>" : "";
        String total = "<total><ICMSTot><vBC>" + v2(tot.get("bc")) + "</vBC><vICMS>" + v2(tot.get("icms")) + "</vICMS><vICMSDeson>0.00</vICMSDeson>" + totDif + "<vFCP>0.00</vFCP>"
                + "<vBCST>0.00</vBCST><vST>0.00</vST><vFCPST>0.00</vFCPST><vFCPSTRet>0.00</vFCPSTRet><vProd>" + v2(tot.get("prod")) + "</vProd>"
                + "<vFrete>" + v2(tot.get("frete")) + "</vFrete><vSeg>0.00</vSeg><vDesc>" + v2(tot.get("desc")) + "</vDesc><vII>0.00</vII><vIPI>0.00</vIPI>"
                + "<vIPIDevol>0.00</vIPIDevol><vPIS>" + v2(tot.get("pis")) + "</vPIS><vCOFINS>" + v2(tot.get("cofins")) + "</vCOFINS><vOutro>0.00</vOutro>"
                + "<vNF>" + v2(vnf) + "</vNF></ICMSTot>" + (comIbscbs ? ibscbsTot(tot, a) : "")
                + (cobrado ? "<vNFTot>" + v2(vCobrar) + "</vNFTot>" : "") + "</total>";
        String fm = dig(F.m(s, "fiscal").get("frete_mod"));
        String transp = "<transp><modFrete>" + (fm.isEmpty() ? "9" : fm) + "</modFrete></transp>";
        List<Map<String, Object>> parcelas = F.lm(s.get("parcelas"));
        String cobr = "";
        if (!parcelas.isEmpty() && fin == 1) {
            StringBuilder dups = new StringBuilder();
            int k = 0;
            for (Map<String, Object> p : parcelas) {
                k++;
                dups.append("<dup><nDup>").append(String.format("%03d", k)).append("</nDup><dVenc>").append(Py.str(p.get("vencimento")))
                        .append("</dVenc><vDup>").append(v2(p.get("valor"))).append("</vDup></dup>");
            }
            cobr = "<cobr><fat><nFat>" + Py.toInt(numero) + "</nFat><vOrig>" + v2(vCobrar) + "</vOrig><vDesc>0.00</vDesc><vLiq>" + v2(vCobrar) + "</vLiq></fat>" + dups + "</cobr>";
        }
        String pag;
        if (fin == 4 || F.lista("remessa", "retorno").contains(op.get("chave"))) pag = "<pag><detPag><tPag>90</tPag><vPag>0.00</vPag></detPag></pag>";
        else pag = "<pag><detPag><indPag>" + (parcelas.isEmpty() ? "0" : "1") + "</indPag><tPag>99</tPag><xPag>Conforme fatura</xPag>"
                + "<vPag>" + v2(vCobrar) + "</vPag></detPag></pag>";
        String inf = esc(Py.or(n.get("info_adicional"), ""));
        for (String txt : textosIsencao(itens))
            if (!inf.contains(txt)) inf = (inf + (inf.isEmpty() || inf.endsWith(".") ? "" : ".") + " " + txt).strip();
        if (tot.getOrDefault("cred_sn", 0.0) != 0 && !inf.toUpperCase().replace("É", "E").contains("APROVEITAMENTO DO CREDITO"))
            inf = (inf + (inf.isEmpty() || inf.endsWith(".") ? "" : ".") + " " + textoCreditoSn(tot.get("cred_sn"), tot.get("pct_sn"))).strip();
        inf = F.corta(inf, 5000);
        String adic = inf.isEmpty() ? "" : "<infAdic><infCpl>" + inf + "</infCpl></infAdic>";
        String xml = "<NFe xmlns=\"" + NS + "\"><infNFe versao=\"4.00\" Id=\"NFe" + chave + "\">" + ide + emit + dest + dets + total + transp
                + cobr + pag + adic + "</infNFe></NFe>";
        return new String[]{chave, xml};
    }

    static OffsetDateTime desde(String s) {
        try {
            return OffsetDateTime.parse(s).withNano(0);
        } catch (Exception e) {
            return java.time.LocalDateTime.parse(s).atZone(ZoneId.systemDefault()).toOffsetDateTime().withNano(0);
        }
    }

    // ------------------------------------------------------------------ envio, consulta e cancelamento
    static String ambiente(Conexao con, Object emp) {
        Map<String, Object> i = FiscalCadastros.integracao(con, Py.str(emp), "nfe");
        return Py.s(Py.or(i == null ? null : i.get("ambiente"), "homologacao"));
    }

    static Path pasta(Object emp) {
        return FiscalCadastros.dir("emitidas", Py.str(emp).toLowerCase());
    }

    static Map<String, Object> lerProt(Xml.El raiz) {
        Xml.El inf = raiz.iterPrimeiro("infProt");
        if (inf == null) return null;
        return map("cStat", inf.findtext("cStat"), "xMotivo", inf.findtext("xMotivo"), "nProt", inf.findtext("nProt"),
                "chNFe", inf.findtext("chNFe"), "dhRecbto", inf.findtext("dhRecbto"));
    }

    public static final Map<String, String> O_QUE_FAZER = new LinkedHashMap<>();

    static {
        String[][] t = {
                {"204", "Esta nota já foi autorizada antes. Use “Consultar situação” na nota em vez de enviar de novo."},
                {"209", "IE do destinatário inválida: confira a inscrição estadual do cliente (ou marque “não contribuinte”)."},
                {"218", "Esta nota já está cancelada na SEFAZ: só registre o cancelamento no sistema."},
                {"219", "A mercadoria já circulou (passou por posto fiscal): não dá mais para cancelar — faça nota de devolução/entrada."},
                {"220", "Passou o prazo de cancelamento: peça o cancelamento extemporâneo no SIPET da SEFAZ-SP (só se a mercadoria não circulou)."},
                {"221", "O cliente já CONFIRMOU o recebimento na SEFAZ, então só ele libera o cancelamento: peça para registrar "
                        + "“Operação não realizada” (ou “Desconhecimento da operação”) na nota e depois clique em cancelar de novo."},
                {"225", "O arquivo saiu fora do padrão da SEFAZ. Veja qual campo o motivo cita e corrija; se persistir, me chame."},
                {"233", "IE do destinatário não cadastrada na SEFAZ: confira a IE ou marque o cliente como não contribuinte."},
                {"234", "IE do destinatário não vinculada ao CNPJ: confira a IE do cliente."},
                {"301", "DENEGADA: o emitente está irregular na SEFAZ. Fale com o contador antes de emitir outra nota."},
                {"302", "DENEGADA: o cliente está irregular na SEFAZ. Não venda com nota para este CNPJ antes de falar com o contador."},
                {"539", "Este número já tinha sido usado em outra nota."},
                {"600", "CSOSN 101 não vale para cliente não contribuinte: use 102 (o sistema já faz isso sozinho)."},
                {"694", "Venda a consumidor final de outro estado precisa do DIFAL: emita no site da SEFAZ."},
                {"778", "NCM inexistente: corrija o NCM do produto em Configuração fiscal › Produtos."},
                {"806", "Operação com CFOP de outro estado e destinatário em SP (ou o contrário): confira a UF do cliente."},
                {"930", "CST 40 (isento) precisa do código de benefício (cBenef, ex.: SP010300 para módulo fotovoltaico) na regra do produto."},
                {"938", "Produto com ST para cliente contribuinte precisa dos valores do ST retido (o sistema tira da nota de compra)."},
                {"998", "Serviço desativado pela SEFAZ (em SP a inutilização acabou em 11/11/2026 — número pulado não precisa ser inutilizado)."},
                {"1115", "Falta o grupo IBS/CBS da reforma tributária (o sistema já envia para a Iluminar; se aparecer, me chame)."}};
        for (String[] r : t) O_QUE_FAZER.put(r[0], r[1]);
    }

    public static String explicar(String motivo) {
        Matcher m = Pattern.compile("^\\D*(\\d+)").matcher(Py.s(motivo));
        String cod = m.find() ? m.group(1) : "";
        String dica = O_QUE_FAZER.get(cod);
        return dica != null ? motivo + " → O que fazer: " + dica : motivo;
    }

    static void liberarNumero(Conexao con, Map<String, Object> n) {
        Map<String, Object> srv = F.copia(F.m(n, "servico"));
        srv.remove("numero_reservado");
        srv.remove("serie_reservada");
        Db.comTrava(() -> {
            con.execute("UPDATE fiscal_notas SET servico=? WHERE id=?", F.js(srv), n.get("id"));
            con.commit();
        });
        n.put("servico", srv);
    }

    public static Map<String, Object> emitir(Conexao con, Map<String, Object> n, Sefaz.Executar executar) {
        return emitir(con, n, executar, 2.0, 10);
    }

    public static Map<String, Object> emitir(Conexao con, Map<String, Object> n, Sefaz.Executar executar, double espera, int tentativas) {
        List<String> pulados = new ArrayList<>();
        Map<String, Object> r = null;
        for (int k = 0; k < tentativas; k++) {
            r = emitirUma(con, n, executar, espera);
            if ("rejeitada".equals(r.get("status")) && Py.s(r.get("retorno")).startsWith("539")) {
                pulados.add(Py.str(r.get("numero")));
                liberarNumero(con, n);
                continue;
            }
            break;
        }
        if (!pulados.isEmpty()) {
            String aviso = "Número(s) " + String.join(", ", pulados) + " já existia(m) na SEFAZ: o sistema pulou para o nº " + r.get("numero") + ".";
            r.put("retorno", r.get("retorno") + " (" + aviso + ")");
        }
        if (Py.s(r.get("retorno")).startsWith("DENEGADA")) liberarNumero(con, n);
        if ("rejeitada".equals(r.get("status"))) {
            String ret = Py.s(r.get("retorno"));
            boolean den = ret.startsWith("DENEGADA: ");
            r.put("retorno", (den ? "DENEGADA: " : "") + explicar(den ? ret.substring(10) : ret));
        }
        return r;
    }

    public static void guardarTentativa(Conexao con, Map<String, Object> n, Map<String, Object> tentativa) {
        Map<String, Object> srv = F.copia(F.m(n, "servico"));
        srv.remove("tentativa");
        if (tentativa != null && !tentativa.isEmpty()) srv.put("tentativa", tentativa);
        Db.comTrava(() -> {
            con.execute("UPDATE fiscal_notas SET servico=? WHERE id=?", F.js(srv), n.get("id"));
            con.commit();
        });
        n.put("servico", srv);
    }

    static String servicoConsulta(Object chave) {
        String d = dig(chave);
        return d.length() == 44 && d.charAt(34) == '6' ? "consulta_svc" : "consulta";
    }

    /** {cStat, motivo, prot, texto} */
    static Object[] consultaChave(Conexao con, Map<String, Object> n, Object chave, Sefaz.Executar executar) {
        Object[] c = Sefaz.credenciais(con, Py.str(n.get("empresa")));
        String amb = ambiente(con, n.get("empresa"));
        String doc = "<consSitNFe xmlns=\"" + NS + "\" versao=\"4.00\"><tpAmb>" + Sefaz.tpAmb(amb) + "</tpAmb><xServ>CONSULTAR</xServ>"
                + "<chNFe>" + dig(chave) + "</chNFe></consSitNFe>";
        String texto = Sefaz.chamar((String) c[2], (String) c[3], servicoConsulta(chave), amb, doc, null, executar);
        Xml.El raiz = Sefaz.semNs(texto);
        Xml.El ret = raiz.iterPrimeiro("retConsSitNFe");
        return new Object[]{ret != null ? ret.findtext("cStat") : null, ret != null ? ret.findtext("xMotivo") : "", lerProt(raiz), texto};
    }

    static String grupo(String rx, String txt, boolean guloso) {
        Matcher m = Pattern.compile(rx, Pattern.DOTALL).matcher(txt);
        return m.find() ? m.group(0) : null;
    }

    static String proc(String assinado, String nfe, String textoProt) {
        String xa = grupo("<NFe[\\s>].*</NFe>", assinado, true);
        String px = grupo("<protNFe[\\s>].*?</protNFe>", textoProt, false);
        return "<?xml version=\"1.0\" encoding=\"UTF-8\"?><nfeProc xmlns=\"" + NS + "\" versao=\"4.00\">"
                + (xa != null ? xa : nfe) + (px != null ? px : "") + "</nfeProc>";
    }

    public static Map<String, Object> recuperar(Conexao con, Map<String, Object> n, Sefaz.Executar executar) {
        Map<String, Object> t = F.m(F.m(n, "servico"), "tentativa");
        if (t.isEmpty()) return null;
        Object[] cc = consultaChave(con, n, t.get("chave"), executar);
        String cstat = (String) cc[0], mot = (String) cc[1];
        @SuppressWarnings("unchecked") Map<String, Object> prot = (Map<String, Object>) cc[2];
        if (F.lista("217", "562").contains(cstat)) {
            guardarTentativa(con, n, null);
            return null;
        }
        if (prot != null && F.lista("100", "150").contains(prot.get("cStat"))) {
            Object[] c = Sefaz.credenciais(con, Py.str(n.get("empresa")));
            Map<String, Object> cfg = FiscalCadastros.empresaCfg(con, n.get("empresa"));
            String[] m = montar(con, n, cfg, t.get("numero"), t.get("serie"), ambiente(con, n.get("empresa")), desde(Py.str(t.get("agora"))),
                    Py.str(t.get("cnf")), t.get("cont") == null ? null : Py.asMap(t.get("cont")));
            if (!m[0].equals(Py.str(t.get("chave"))))
                throw new IllegalArgumentException("A SEFAZ autorizou esta nota no envio anterior, mas ela foi editada depois: baixe o XML no "
                        + "portal da SEFAZ (chave " + t.get("chave") + ") e use “Registrar emitida”.");
            String assinado = executar != null || Sefaz.simulador != null ? m[1] : Sefaz.assinarDocumento((String) c[2], (String) c[3], m[1], "infNFe", null);
            String ag = Py.str(t.get("agora"));
            Path caminho = pasta(n.get("empresa")).resolve(F.corta(ag, 7) + "_nfe_" + Py.str(t.get("numero")) + "_" + m[0] + ".xml");
            F.gravarTexto(caminho, proc(assinado, m[1], (String) cc[3]));
            guardarTentativa(con, n, null);
            return map("numero", Py.str(t.get("numero")), "chave", m[0], "data_emissao", F.corta(ag, 10), "status", "autorizada",
                    "protocolo", prot.get("nProt"), "xml_path", caminho.toString(),
                    "retorno", prot.get("cStat") + " – " + prot.get("xMotivo") + " (recuperada: a SEFAZ já tinha autorizado no envio sem resposta)");
        }
        throw new IllegalArgumentException("A nota enviada antes (chave " + t.get("chave") + ") está assim na SEFAZ: " + Py.str(cstat) + " – " + Py.str(mot) + ". "
                + "Confira no portal da SEFAZ antes de emitir de novo.");
    }

    static Map<String, Object> emitirUma(Conexao con, Map<String, Object> n, Sefaz.Executar executar, double espera) {
        Map<String, Object> rec = recuperar(con, n, executar);
        if (rec != null) return rec;
        Object[] c = Sefaz.credenciais(con, Py.str(n.get("empresa")));
        String arq = (String) c[2], senha = (String) c[3];
        Map<String, Object> cfg = FiscalCadastros.empresaCfg(con, n.get("empresa"));
        String amb = ambiente(con, n.get("empresa"));
        Object[] ns = reservarNumero(con, n, "nfe_proximo", "nfe_serie");
        Object numero = ns[0], serie = ns[1];
        OffsetDateTime agora = OffsetDateTime.now().withNano(0);
        String cnf = String.format("%08d", ThreadLocalRandom.current().nextInt(1, 100000000));
        Map<String, Object> cont = contingencia(cfg);
        String sfx = cont != null ? "_svc" : "";
        String[] m = montar(con, n, cfg, numero, serie, amb, agora, cnf, cont);
        String chave = m[0], nfe = m[1];
        Map<String, Object> tent = map("chave", chave, "numero", numero, "serie", serie, "agora", agora.format(ISO), "cnf", cnf);
        if (cont != null) tent.put("cont", cont);
        guardarTentativa(con, n, tent);
        String lote = "<enviNFe xmlns=\"" + NS + "\" versao=\"4.00\"><idLote>" + (System.currentTimeMillis() % 1_000_000_000_000_000L) + "</idLote><indSinc>1</indSinc>" + nfe + "</enviNFe>";
        Object[] ra;
        try {
            ra = Sefaz.chamar(arq, senha, "autorizacao" + sfx, amb, lote, "infNFe", executar, null, true);
        } catch (IllegalArgumentException e) {
            if (cont == null) throw e;
            guardarTentativa(con, n, null);
            throw new IllegalArgumentException("A SVC-AN (contingência) não respondeu — ela só funciona quando a SEFAZ ativa a contingência de SP. "
                    + "Desligue a contingência e tente na SEFAZ-SP, ou emita mais tarde. (" + e.getMessage() + ")");
        }
        String resp = (String) ra[0], assinado = (String) ra[1];
        Xml.El raiz = Sefaz.semNs(resp);
        Xml.El ret = raiz.iterPrimeiro("retEnviNFe");
        if (ret == null) throw new IllegalArgumentException("Resposta inesperada da SEFAZ-SP na autorização. Use “Consultar situação” na nota antes de reenviar.");
        String cstat = ret.findtext("cStat"), mot = ret.findtext("xMotivo");
        Map<String, Object> prot = lerProt(raiz);
        String textoProt = resp;
        if ("103".equals(cstat)) {
            String nrec = ret.findtext(".//nRec");
            for (int k = 0; k < 6; k++) {
                if (espera > 0 && executar == null && Sefaz.simulador == null) {
                    try {
                        Thread.sleep((long) (espera * 1000));
                    } catch (InterruptedException ie) {
                        Thread.currentThread().interrupt();
                    }
                }
                String doc = "<consReciNFe xmlns=\"" + NS + "\" versao=\"4.00\"><tpAmb>" + Sefaz.tpAmb(amb) + "</tpAmb><nRec>" + Py.str(nrec) + "</nRec></consReciNFe>";
                textoProt = Sefaz.chamar(arq, senha, "ret_autorizacao" + sfx, amb, doc, null, executar);
                Xml.El r2 = Sefaz.semNs(textoProt);
                Xml.El c2 = r2.iterPrimeiro("retConsReciNFe");
                cstat = c2 != null ? c2.findtext("cStat") : null;
                prot = lerProt(r2);
                if (!"105".equals(cstat)) break;
            }
        }
        Map<String, Object> base = map("numero", String.valueOf(numero), "chave", chave, "data_emissao", LocalDate.now().toString());
        if (prot == null && F.lista("103", "105").contains(cstat))
            return F.junta(base, map("status", "rejeitada", "retorno", "105 – A SEFAZ ainda está processando a nota. Espere um "
                    + "minuto e clique em “Consultar situação” (não emita de novo)."));
        guardarTentativa(con, n, null);
        if (prot != null && F.lista("100", "150").contains(prot.get("cStat"))) {
            Path caminho = pasta(n.get("empresa")).resolve(F.corta(LocalDate.now().toString(), 7) + "_nfe_" + numero + "_" + chave + ".xml");
            F.gravarTexto(caminho, proc(assinado, nfe, textoProt));
            return F.junta(base, map("status", "autorizada", "protocolo", prot.get("nProt"), "xml_path", caminho.toString(),
                    "retorno", prot.get("cStat") + " – " + prot.get("xMotivo") + (cont != null ? " (autorizada em CONTINGÊNCIA SVC-AN)" : "")));
        }
        String motivo = prot != null ? prot.get("cStat") + " – " + prot.get("xMotivo") : Py.str(cstat) + " – " + Py.str(mot);
        if (prot != null && F.lista("110", "301", "302", "303").contains(prot.get("cStat")))
            return F.junta(base, map("status", "rejeitada", "retorno", "DENEGADA: " + motivo));
        return F.junta(base, map("status", "rejeitada", "retorno", motivo));
    }

    public static Map<String, Object> consultar(Conexao con, Map<String, Object> n, Sefaz.Executar executar) {
        Object[] c = Sefaz.credenciais(con, Py.str(n.get("empresa")));
        String amb = ambiente(con, n.get("empresa"));
        String doc = "<consSitNFe xmlns=\"" + NS + "\" versao=\"4.00\"><tpAmb>" + Sefaz.tpAmb(amb) + "</tpAmb><xServ>CONSULTAR</xServ>"
                + "<chNFe>" + dig(n.get("chave")) + "</chNFe></consSitNFe>";
        Xml.El raiz = Sefaz.semNs(Sefaz.chamar((String) c[2], (String) c[3], servicoConsulta(n.get("chave")), amb, doc, null, executar));
        Xml.El ret = raiz.iterPrimeiro("retConsSitNFe");
        Map<String, Object> prot = lerProt(raiz);
        return map("cStat", ret != null ? ret.findtext("cStat") : null, "motivo", ret != null ? ret.findtext("xMotivo") : null,
                "protocolo", prot == null ? null : prot.get("nProt"));
    }

    public static final String COND_USO_CCE = "A Carta de Correcao e disciplinada pelo paragrafo 1o-A do art. 7o do Convenio S/N, de 15 de dezembro de "
            + "1970 e pode ser utilizada para regularizacao de erro ocorrido na emissao de documento fiscal, desde que o erro "
            + "nao esteja relacionado com: I - as variaveis que determinam o valor do imposto tais como: base de calculo, "
            + "aliquota, diferenca de preco, quantidade, valor da operacao ou da prestacao; II - a correcao de dados "
            + "cadastrais que implique mudanca do remetente ou do destinatario; III - a data de emissao ou de saida.";

    public static Map<String, Object> cartaCorrecao(Conexao con, Map<String, Object> n, Object texto0, Object seq0, Sefaz.Executar executar) {
        String texto = String.join(" ", semAcento(texto0).trim().split("\\s+")).strip();
        if (texto.length() < 15 || texto.length() > 1000) throw new IllegalArgumentException("A correção precisa ter de 15 a 1.000 caracteres.");
        long seq = Py.toInt(seq0);
        if (seq < 1 || seq > 20) throw new IllegalArgumentException("A SEFAZ aceita no máximo 20 cartas de correção por nota.");
        Object[] c = Sefaz.credenciais(con, Py.str(n.get("empresa")));
        String amb = ambiente(con, n.get("empresa"));
        String ch = dig(n.get("chave"));
        if (ch.length() != 44) throw new IllegalArgumentException("Esta nota não tem chave de acesso: faça a carta de correção no site da SEFAZ.");
        String sq = String.format("%02d", seq);
        String doc = "<envEvento xmlns=\"" + NS + "\" versao=\"1.00\"><idLote>" + (System.currentTimeMillis() / 1000) + "</idLote><evento versao=\"1.00\">"
                + "<infEvento Id=\"ID110110" + ch + sq + "\"><cOrgao>" + Sefaz.UF_SP + "</cOrgao><tpAmb>" + Sefaz.tpAmb(amb) + "</tpAmb><CNPJ>" + c[1] + "</CNPJ>"
                + "<chNFe>" + ch + "</chNFe><dhEvento>" + agoraIso() + "</dhEvento><tpEvento>110110</tpEvento><nSeqEvento>" + seq + "</nSeqEvento>"
                + "<verEvento>1.00</verEvento><detEvento versao=\"1.00\"><descEvento>Carta de Correcao</descEvento>"
                + "<xCorrecao>" + esc(texto) + "</xCorrecao><xCondUso>" + COND_USO_CCE + "</xCondUso></detEvento></infEvento></evento></envEvento>";
        String resp = Sefaz.chamar((String) c[2], (String) c[3], "evento_sp", amb, doc, "infEvento", executar);
        Xml.El raiz = Sefaz.semNs(resp);
        Xml.El ret = raiz.iterPrimeiro("retEvento");
        String cstat = ret != null ? ret.findtext(".//cStat") : null;
        String mot = ret != null ? ret.findtext(".//xMotivo") : "";
        if (!F.lista("135", "136").contains(cstat))
            throw new IllegalArgumentException("A SEFAZ-SP não registrou a carta de correção: " + explicar(Py.str(cstat) + " – " + Py.str(mot)));
        Path caminho = pasta(n.get("empresa")).resolve("cce_" + ch + "_" + sq + ".xml");
        F.gravarTexto(caminho, resp);
        return map("cStat", cstat, "motivo", mot, "protocolo", ret.findtext(".//nProt"), "xml_path", caminho.toString(), "texto", texto);
    }

    public static Map<String, Object> inutilizar(Conexao con, String emp, Object serie0, Object inicio0, Object fim0, Object motivo0, Sefaz.Executar executar, Integer ano) {
        String motivo = String.join(" ", semAcento(motivo0).trim().split("\\s+")).strip();
        if (motivo.length() < 15 || motivo.length() > 255) throw new IllegalArgumentException("O motivo da inutilização precisa ter de 15 a 255 caracteres.");
        long inicio = Py.toInt(inicio0), fim = Py.toInt(fim0), serie = Py.toInt(serie0);
        if (!(1 <= inicio && inicio <= fim && fim <= 999999999) || fim - inicio > 9999)
            throw new IllegalArgumentException("Faixa de números inválida (início ≤ fim, até 10.000 números por vez).");
        Object[] c = Sefaz.credenciais(con, emp);
        String amb = ambiente(con, emp);
        String aa = String.format("%02d", (ano != null ? ano : LocalDate.now().getYear()) % 100);
        String ident = "ID" + Sefaz.UF_SP + aa + c[1] + "55" + String.format("%03d", serie) + String.format("%09d", inicio) + String.format("%09d", fim);
        String doc = "<inutNFe xmlns=\"" + NS + "\" versao=\"4.00\"><infInut Id=\"" + ident + "\"><tpAmb>" + Sefaz.tpAmb(amb) + "</tpAmb>"
                + "<xServ>INUTILIZAR</xServ><cUF>" + Sefaz.UF_SP + "</cUF><ano>" + aa + "</ano><CNPJ>" + c[1] + "</CNPJ><mod>55</mod>"
                + "<serie>" + serie + "</serie><nNFIni>" + inicio + "</nNFIni><nNFFin>" + fim + "</nNFFin><xJust>" + esc(motivo) + "</xJust></infInut></inutNFe>";
        String resp = Sefaz.chamar((String) c[2], (String) c[3], "inutilizacao", amb, doc, "infInut", executar);
        Xml.El raiz = Sefaz.semNs(resp);
        Xml.El inf = raiz.iterPrimeiro("infInut");
        String cstat = inf != null ? inf.findtext("cStat") : null;
        String mot = inf != null ? inf.findtext("xMotivo") : "";
        if (!"102".equals(cstat)) throw new IllegalArgumentException("A SEFAZ-SP não inutilizou: " + explicar(Py.str(cstat) + " – " + Py.str(mot)));
        Path caminho = pasta(emp).resolve("inut_" + serie + "_" + inicio + "_" + fim + ".xml");
        F.gravarTexto(caminho, resp);
        return map("cStat", cstat, "motivo", mot, "protocolo", inf.findtext("nProt"), "xml_path", caminho.toString());
    }

    public static Map<String, Object> cancelar(Conexao con, Map<String, Object> n, String motivo, Sefaz.Executar executar) {
        Object[] c = Sefaz.credenciais(con, Py.str(n.get("empresa")));
        String amb = ambiente(con, n.get("empresa"));
        String ch = dig(n.get("chave")), prot = dig(n.get("protocolo"));
        if (ch.length() != 44 || prot.isEmpty())
            throw new IllegalArgumentException("Esta nota não tem chave/protocolo de autorização: cancele no site da SEFAZ e registre o cancelamento.");
        String doc = "<envEvento xmlns=\"" + NS + "\" versao=\"1.00\"><idLote>" + (System.currentTimeMillis() / 1000) + "</idLote><evento versao=\"1.00\">"
                + "<infEvento Id=\"ID110111" + ch + "01\"><cOrgao>" + Sefaz.UF_SP + "</cOrgao><tpAmb>" + Sefaz.tpAmb(amb) + "</tpAmb><CNPJ>" + c[1] + "</CNPJ>"
                + "<chNFe>" + ch + "</chNFe><dhEvento>" + agoraIso() + "</dhEvento><tpEvento>110111</tpEvento><nSeqEvento>1</nSeqEvento>"
                + "<verEvento>1.00</verEvento><detEvento versao=\"1.00\"><descEvento>Cancelamento</descEvento><nProt>" + prot + "</nProt>"
                + "<xJust>" + F.corta(esc(motivo), 255) + "</xJust></detEvento></infEvento></evento></envEvento>";
        Xml.El raiz = Sefaz.semNs(Sefaz.chamar((String) c[2], (String) c[3], "evento_sp", amb, doc, "infEvento", executar));
        Xml.El ret = raiz.iterPrimeiro("retEvento");
        String cstat = ret != null ? ret.findtext(".//cStat") : null;
        String mot = ret != null ? ret.findtext(".//xMotivo") : "";
        if (!F.lista("135", "155").contains(cstat)) throw new IllegalArgumentException("A SEFAZ-SP não cancelou: " + explicar(Py.str(cstat) + " – " + Py.str(mot)));
        return map("cStat", cstat, "motivo", mot);
    }
}
