package br.com.lumeris.erp.fiscal;

import br.com.lumeris.erp.base.Json;
import br.com.lumeris.erp.base.Py;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static br.com.lumeris.erp.base.Py.map;
import static br.com.lumeris.erp.base.Py.num;
import static br.com.lumeris.erp.base.Py.round;

/**
 * fiscal_regras.py: situações, catálogo de provedores, operações da NF-e, modelos iniciais, validação de CNPJ/CPF,
 * pendências do cadastro e o cálculo dos valores (ISS, retenções, ICMS, CBS/IBS). Sem banco e sem arquivo.
 */
public final class FiscalRegras {
    private FiscalRegras() {}

    public static final List<String> EMPRESAS = F.lista("ILUMINAR", "LUMERIS");
    public static final List<String> SERVICOS = F.lista("nfse", "nfe", "recebimento");
    public static final Map<String, Object> STATUS = map("rascunho", "Rascunho", "pronta", "Pronta para emitir",
            "enviada", "Enviada (aguardando)", "autorizada", "Autorizada", "emitida_fora", "Emitida no site",
            "rejeitada", "Rejeitada", "cancelada", "Cancelada");
    public static final List<String> EMITIDAS = F.lista("autorizada", "emitida_fora");
    public static final List<String> ABERTAS = F.lista("rascunho", "pronta", "rejeitada");
    public static final Map<String, Object> MANIFESTACOES = map("pendente", "Sem manifestação", "ciencia", "Ciência da operação",
            "confirmada", "Confirmada", "desconhecida", "Desconhecida", "nao_realizada", "Operação não realizada");

    public static final Map<String, Object> PROVEDORES = map(
            "manual", map("nome", "Sem integração (emitir no site e registrar aqui)", "servicos", F.lista("nfse", "nfe"), "precisa", F.lista()),
            "sorocaba", map("nome", "Prefeitura de Sorocaba – web service da NFS-e", "servicos", F.lista("nfse"), "precisa", F.lista("certificado"), "padrao", "municipal"),
            "nacional", map("nome", "NFS-e Padrão Nacional (Sefin / ADN)", "servicos", F.lista("nfse", "recebimento"), "precisa", F.lista("certificado"), "padrao", "nacional"),
            "sefaz", map("nome", "SEFAZ direto (NF-e e Distribuição DF-e)", "servicos", F.lista("nfe", "recebimento"), "precisa", F.lista("certificado")),
            "focus", map("nome", "Focus NFe", "servicos", F.lista("nfse", "nfe", "recebimento"), "precisa", F.lista("token"), "webhook", true),
            "nfeio", map("nome", "NFE.io", "servicos", F.lista("nfse", "nfe", "recebimento"), "precisa", F.lista("token"), "webhook", true),
            "plugnotas", map("nome", "PlugNotas (TecnoSpeed)", "servicos", F.lista("nfse", "nfe"), "precisa", F.lista("token"), "webhook", true),
            "qive", map("nome", "Qive (antigo Arquivei)", "servicos", F.lista("recebimento"), "precisa", F.lista("token"), "webhook", true),
            "sieg", map("nome", "SIEG", "servicos", F.lista("recebimento"), "precisa", F.lista("token"), "webhook", true),
            "xml", map("nome", "Importar XML (manual / e-mail)", "servicos", F.lista("recebimento"), "precisa", F.lista()));

    public static final Map<String, Object> PADRAO_EMPRESA = map(
            "ILUMINAR", map("regime", "Lucro Real", "crt", "3", "nfse_padrao", "municipal", "nfse_aliq_iss", 5.0, "retencoes", map()),
            "LUMERIS", map("regime", "Simples Nacional", "crt", "1", "nfse_padrao", "nacional", "nfse_aliq_iss", 0.0, "retencoes", map()));

    public static final List<String> CAMPOS_EMPRESA = F.lista("razao", "fantasia", "cnpj", "ie", "im", "regime", "crt", "cnae", "cep",
            "logradouro", "numero", "complemento", "bairro", "municipio", "cod_municipio", "uf", "telefone", "email", "ambiente",
            "nfse_padrao", "nfse_serie", "nfse_proximo", "nfse_cod_servico", "nfse_cod_trib_nacional", "nfse_aliq_iss",
            "nfse_descricao", "cadastro_rev", "nfe_operacoes", "nfe_serie", "nfe_proximo", "nfe_natureza", "nfe_cfop_dentro", "nfe_cfop_fora", "nfe_cst",
            "nfe_aliq_icms", "nfe_p_cred_sn", "nfse_p_tot_trib_sn", "retencoes", "cbs_pct", "ibs_pct", "ciencia_auto",
            "ibs_cbs_por_fora", "cbs_pct_2027", "sn_p_cbs", "sn_p_ibs", "sn_cativ", "nfe_contingencia", "difal_uf", "pis_cofins_saldo");

    // ------------------------------------------------------------------ DIFAL
    public static final Map<String, Object[]> DIFAL_SUGERIDO = new LinkedHashMap<>();

    static {
        Object[][] t = {{"AC", 19L, 0L}, {"AL", 19L, 1L}, {"AM", 20L, 0L}, {"AP", 18L, 0L}, {"BA", 20.5, 0L}, {"CE", 20L, 0L}, {"DF", 20L, 0L},
                {"ES", 17L, 0L}, {"GO", 19L, 0L}, {"MA", 23L, 0L}, {"MG", 18L, 0L}, {"MS", 17L, 0L}, {"MT", 17L, 0L}, {"PA", 19L, 0L},
                {"PB", 20L, 0L}, {"PE", 20.5, 0L}, {"PI", 22.5, 0L}, {"PR", 19.5, 0L}, {"RJ", 20L, 2L}, {"RN", 20L, 0L}, {"RO", 19.5, 0L},
                {"RR", 20L, 0L}, {"RS", 17L, 0L}, {"SC", 17L, 0L}, {"SE", 19L, 1L}, {"TO", 20L, 0L}};
        for (Object[] r : t) DIFAL_SUGERIDO.put((String) r[0], new Object[]{r[1], r[2]});
    }

    public static Map<String, Object> difalUf(Map<String, Object> cfg, Object ufo) {
        String uf = F.up(Py.s(ufo));
        Object[] sug = DIFAL_SUGERIDO.getOrDefault(uf, new Object[]{0L, 0L});
        Map<String, Object> g = F.m(F.m(cfg, "difal_uf"), uf);
        return map("uf", uf, "interna", !F.vazio(g.get("interna")) ? (Object) num(g.get("interna")) : sug[0],
                "fcp", !F.vazio(g.get("fcp")) ? (Object) num(g.get("fcp")) : sug[1],
                "base_dupla", Py.truthy(g.get("base_dupla")), "confirmada", Py.truthy(g.get("confirmada")));
    }

    public static Map<String, Object> difalItem(double base, Object aliqInter, Map<String, Object> d) {
        double inter = num(aliqInter), interna = num(d.get("interna")), fcp = num(d.get("fcp"));
        double bDest;
        if (Py.truthy(d.get("base_dupla"))) bDest = round((base - base * inter / 100) / (1 - (interna + fcp) / 100), 2);
        else bDest = round(base, 2);
        double vDest = round(Math.max(bDest * interna / 100 - base * inter / 100, 0), 2);
        return map("vBCUFDest", bDest, "pFCPUFDest", fcp, "pICMSUFDest", interna, "pICMSInter", inter,
                "vFCPUFDest", round(bDest * fcp / 100, 2), "vICMSUFDest", vDest);
    }

    // ------------------------------------------------------------------ IBS / CBS por ano
    public static final int ANO_COBRANCA = 2027;
    public static final double CBS_PROVISORIA = 11.2;

    public static Map<String, Object> aliquotasIbsCbs(Map<String, Object> cfg, LocalDate data) {
        int ano = (data == null ? LocalDate.now() : data).getYear();
        boolean simples = Py.s(cfg.get("crt")).equals("1");
        boolean porFora = Py.truthy(cfg.get("ibs_cbs_por_fora"));
        Map<String, Object> out = map("ano", (long) ano, "teste", ano < ANO_COBRANCA, "provisoria", false, "simples_das", false,
                "cobrado", false, "pis_cofins", ano < ANO_COBRANCA);
        if (ano < ANO_COBRANCA) {
            double cbs = !F.vazio(cfg.get("cbs_pct")) ? num(cfg.get("cbs_pct")) : 0.9;
            double uf = !F.vazio(cfg.get("ibs_pct")) ? num(cfg.get("ibs_pct")) : 0.1;
            out.put("cbs", cbs);
            out.put("ibs_uf", uf);
            out.put("ibs_mun", 0.0);
        } else {
            double informada = !F.vazio(cfg.get("cbs_pct_2027")) ? num(cfg.get("cbs_pct_2027")) : 0.0;
            out.put("cbs", informada != 0 ? informada : CBS_PROVISORIA);
            out.put("ibs_uf", 0.05);
            out.put("ibs_mun", 0.05);
            out.put("provisoria", informada == 0);
            out.put("futuro", ano > 2028);
            if (simples && !porFora) {
                out.put("simples_das", true);
                out.put("sn_cbs", num(cfg.get("sn_p_cbs")));
                out.put("sn_ibs", num(cfg.get("sn_p_ibs")));
            } else {
                out.put("cobrado", true);
            }
        }
        out.put("ibs", round(num(out.get("ibs_uf")) + num(out.get("ibs_mun")), 4));
        return out;
    }

    public static boolean b(Map<String, Object> a, String k) {
        return Py.truthy(a.get(k));
    }

    public static final String CST_PIS_COFINS_EXTINTO = "08";

    /** (cst, alíquota) do PIS e da COFINS: {pis_cst, pis_aliq, cofins_cst, cofins_aliq}. */
    public static Object[] pisCofinsItem(Map<String, Object> item, Map<String, Object> pad, Map<String, Object> a, boolean simples) {
        if (!b(a, "pis_cofins") && !simples) return new Object[]{CST_PIS_COFINS_EXTINTO, 0.0, CST_PIS_COFINS_EXTINTO, 0.0};
        java.util.function.Function<String, Object> doi = k -> !F.vazio(item.get(k)) ? item.get(k) : pad.get(k);
        String pc = soDigitos(doi.apply("pis_cst"));
        String cc = soDigitos(doi.apply("cofins_cst"));
        return new Object[]{pc.isEmpty() ? "49" : pc, num(doi.apply("pis_aliq")), cc.isEmpty() ? "49" : cc, num(doi.apply("cofins_aliq"))};
    }

    static double valorPc(double base, String cst, double aliq) {
        return F.lista("04", "05", "06", "07", "08", "09").contains(cst) ? 0.0 : round(base * aliq / 100, 2);
    }

    public static Map<String, Object> destinoNfe(Map<String, Object> nota, Map<String, Object> cfg) {
        Map<String, Object> t = F.m(nota, "tomador");
        Map<String, Object> op = nota.get("servico") != null ? operacaoDaNota(nota, cfg) : map("tp", 1L, "fin", 1L);
        return map("uf", Py.or(Py.or(t.get("uf"), cfg.get("uf")), "SP"), "ind_ie", Py.truthy(t.get("ind_ie")) ? Py.str(t.get("ind_ie")) : "9",
                "saida", igual(op.get("tp"), 1) && igual(op.get("fin"), 1));
    }

    static boolean igual(Object x, long v) {
        return x instanceof Number n && n.doubleValue() == v && !(x instanceof Boolean);
    }

    public static boolean temDifal(Map<String, Object> cfg, Map<String, Object> destino) {
        if (destino == null || destino.isEmpty() || Py.s(cfg.get("crt")).equals("1") || !Py.truthy(destino.get("saida"))) return false;
        return !F.up(Py.s(Py.or(destino.get("uf"), "SP"))).equals(F.up(Py.s(Py.or(cfg.get("uf"), "SP"))))
                && Py.s(Py.or(destino.get("ind_ie"), "9")).equals("9");
    }

    public record ItensNfe(Map<String, Object> a, List<Map<String, Object>> xs) {}

    public static ItensNfe itensNfe(List<Map<String, Object>> itens, Object frete0, Object desc0, Map<String, Object> cfg, LocalDate data,
                                    Map<String, Object> pad, Map<String, Object> destino) {
        Map<String, Object> a = aliquotasIbsCbs(cfg, data);
        boolean simples = Py.s(cfg.get("crt")).equals("1");
        if (pad == null) {
            pad = map("pis_cst", simples ? "49" : "01", "pis_aliq", simples ? 0.0 : 1.65,
                    "cofins_cst", simples ? "49" : "01", "cofins_aliq", simples ? 0.0 : 7.6);
        }
        double frete = num(frete0), desc = num(desc0);
        boolean difal = temDifal(cfg, destino);
        Map<String, Object> destUf = difal ? difalUf(cfg, destino.get("uf")) : null;
        double totalProd = 0;
        for (Map<String, Object> i : itens) totalProd += round(num(i.get("qtd")) * num(i.get("v_unit")), 2);
        if (totalProd == 0) totalProd = 1;
        double restoF = frete, restoD = desc;
        List<Map<String, Object>> out = new ArrayList<>();
        int k = 0;
        for (Map<String, Object> i : itens) {
            k++;
            double vprod = round(num(i.get("qtd")) * num(i.get("v_unit")), 2);
            double vf = k < itens.size() ? round(frete * vprod / totalProd, 2) : round(restoF, 2);
            double vd = k < itens.size() ? round(desc * vprod / totalProd, 2) : round(restoD, 2);
            restoF = restoF - vf;
            restoD = restoD - vd;
            String cst = soDigitos(i.get("cst"));
            double bcIcms = round(vprod + vf - vd, 2);
            double vicms = (!simples && cst.equals("00")) ? round(bcIcms * num(i.get("aliq_icms")) / 100, 2) : 0.0;
            Object[] pc = pisCofinsItem(i, pad, a, simples);
            double vpis = valorPc(vprod - vd, (String) pc[0], (double) pc[1]);
            double vcof = valorPc(vprod - vd, (String) pc[2], (double) pc[3]);
            Map<String, Object> dif = null;
            if (difal && cst.equals("00") && num(i.get("aliq_icms")) > 0) dif = difalItem(bcIcms, i.get("aliq_icms"), destUf);
            double vDif = dif != null ? num(dif.get("vICMSUFDest")) + num(dif.get("vFCPUFDest")) : 0.0;
            double base = round(vprod + vf - vd - (b(a, "teste") ? 0 : vicms + vpis + vcof + vDif), 2);
            Map<String, Object> x = map("vprod", vprod, "vf", vf, "vd", vd, "bc_icms", bcIcms, "icms", vicms, "pis", vpis, "cofins", vcof,
                    "pis_cst", pc[0], "pis_aliq", pc[1], "cofins_cst", pc[2], "cofins_aliq", pc[3], "base_ibs_cbs", base,
                    "ibs_uf", 0.0, "ibs_mun", 0.0, "cbs", 0.0, "sn_ibs", 0.0, "sn_cbs", 0.0, "difal", dif);
            if (b(a, "simples_das")) {
                double receita = round(vprod + vf - vd, 2);
                x.put("base_ibs_cbs", receita);
                x.put("sn_ibs", round(receita * num(a.get("sn_ibs")) / 100, 2));
                x.put("sn_cbs", round(receita * num(a.get("sn_cbs")) / 100, 2));
            } else {
                x.put("ibs_uf", round(base * num(a.get("ibs_uf")) / 100, 2));
                x.put("ibs_mun", round(base * num(a.get("ibs_mun")) / 100, 2));
                x.put("cbs", round(base * num(a.get("cbs")) / 100, 2));
            }
            out.add(x);
        }
        return new ItensNfe(a, out);
    }

    // ------------------------------------------------------------------ modelos e operações
    public static final String TEXTO_ISENCAO_SP = "PRODUTO ISENTO DE ICMS CONFORME ARTIGO 29 DO ANEXO I DO RICMS/SP (DECRETO 45.490/2000) E CONVENIO ICMS 101/1997";
    public static final Map<String, Object> TEXTOS_BENEFICIO = map(
            "SP010300", "PRODUTO ISENTO DE ICMS CONFORME ARTIGO 30 DO ANEXO I DO RICMS/SP (DECRETO 45.490/2000) E CONVENIO ICMS 101/1997");
    public static final List<String> NCM_CONV_101 = F.lista("854142", "854143", "85013220");
    public static final String TEXTO_ISENCAO_PR = "PRODUTO ISENTO DE ICMS CONFORME ITEM 65, ANEXO V, RICMS-PR/2017 E CONVENIO ICMS 101/1997";

    static Map<String, Object> v(String rotulo, String dentro, String fora, Object... k) {
        Map<String, Object> m = map("rotulo", rotulo, "dentro", dentro, "fora", fora);
        m.putAll(map(k));
        return m;
    }

    static Map<String, Object> op(String nome, String natureza, long tp, long fin, boolean ref, Boolean receita, List<Map<String, Object>> variantes) {
        Map<String, Object> m = map("nome", nome, "natureza", natureza, "tp", tp, "fin", fin, "ref", ref);
        if (receita != null) m.put("receita", receita);
        m.put("variantes", variantes);
        return m;
    }

    public static final Map<String, Object> OPERACOES_NFE = map(
            "venda", op("Venda", "Venda de Mercadorias / Produtos", 1, 1, false, true,
                    F.lista(v("Mercadoria de terceiros", "5102", "6102"), v("Consumidor final não contribuinte", "5102", "6108"))),
            "compra", op("Compra", "Compra de mercadorias", 0, 1, false, null,
                    F.lista(v("Para comercialização", "1102", "2102"), v("Uso e consumo", "1556", "2556"), v("Ativo imobilizado", "1551", "2551"))),
            "remessa", op("Remessa", "Remessa de mercadorias", 1, 1, false, null,
                    F.lista(v("Doação / brinde", "5910", "6910"), v("Conserto", "5915", "6915"), v("Industrialização", "5901", "6901"),
                            v("Demonstração", "5912", "6912"))),
            "retorno", op("Retorno", "Retorno de mercadorias", 1, 1, true, null,
                    F.lista(v("Conserto", "5916", "6916"), v("Consignação", "5918", "6918"), v("Industrialização", "5902", "6902"),
                            v("Feira (entrada)", "1914", "2914", "tp", 0L))),
            "complementar", op("Complementar", "Nota complementar", 1, 2, true, null,
                    F.lista(v("ICMS / ICMS-ST / IPI / frete / valor (CFOP da nota original)", "", ""))),
            "debito_ibscbs", op("Nota de débito de IBS/CBS", "Nota de débito de IBS/CBS", 1, 6, true, null,
                    F.lista(v("Conforme a nota original", "", ""))),
            "credito_ibscbs", op("Nota de crédito de IBS/CBS", "Nota de crédito de IBS/CBS", 1, 5, true, null,
                    F.lista(v("Conforme a nota original", "", ""))),
            "devolucao_venda", op("Devolução de venda", "Devolução de venda", 0, 4, true, null,
                    F.lista(v("Devolução de venda", "1202", "2202"))),
            "devolucao_compra", op("Devolução de compra", "Devolução de compra", 1, 4, true, null,
                    F.lista(v("Devolução de compra", "5202", "6202"))),
            "venda_consignada", op("Venda consignada", "Venda consignada", 1, 1, false, null,
                    F.lista(v("Remessa em consignação", "5917", "6917"), v("Venda da mercadoria consignada", "5115", "6115", "ref", true, "receita", true))),
            "venda_industrializacao", op("Venda de industrialização", "Venda de produção do estabelecimento", 1, 1, false, true,
                    F.lista(v("Produção do estabelecimento", "5101", "6101"))),
            "entrega_futura", op("Venda para entrega futura", "Venda para entrega futura", 1, 1, false, null,
                    F.lista(v("Faturamento (simples faturamento)", "5922", "6922", "receita", true), v("Remessa da mercadoria", "5117", "6117", "ref", true))),
            "suframa", op("Venda Suframa", "Venda para Zona Franca de Manaus / ALC", 1, 1, false, true,
                    F.lista(v("Zona Franca / Área de Livre Comércio", "", "6110"))),
            "venda_ordem", op("Venda à ordem", "Venda à ordem", 1, 1, false, null,
                    F.lista(v("Remessa por conta e ordem", "5923", "6923", "ref", true), v("Venda ao adquirente originário", "5119", "6119", "receita", true))));

    public static final Map<String, Object> FINALIDADES = map("1", "Normal", "2", "Complementar", "4", "Devolução", "5", "Crédito IBS/CBS", "6", "Débito IBS/CBS");
    public static final List<String> CATEGORIAS_VENDA = F.lista("ELETRICA", "MODULOS", "ESTRUTURA");
    public static final String CENTRO_VENDA = "Venda de mercadorias (NF-e)";

    @SuppressWarnings("unchecked")
    public static Map<String, Object> operacoesNfe(Map<String, Object> cfg) {
        Map<String, Object> ops = F.copia(OPERACOES_NFE);
        for (Map.Entry<String, Object> e : F.m(cfg, "nfe_operacoes").entrySet()) {
            if (!ops.containsKey(e.getKey())) continue;
            Map<String, Object> o = Py.asMap(e.getValue());
            Map<String, Object> alvo = (Map<String, Object>) ops.get(e.getKey());
            if (Py.truthy(o.get("natureza"))) alvo.put("natureza", o.get("natureza"));
            List<Object> vs = Py.asList(alvo.get("variantes"));
            List<Object> novas = F.l(o, "variantes");
            for (int i = 0; i < novas.size(); i++) {
                if (i < vs.size()) {
                    Map<String, Object> vv = Py.asMap(novas.get(i));
                    Map<String, Object> dest = (Map<String, Object>) vs.get(i);
                    for (String c : F.lista("dentro", "fora")) if (vv.containsKey(c)) dest.put(c, F.corta(soDigitos(vv.get(c)), 4));
                }
            }
        }
        return ops;
    }

    public static Map<String, Object> operacaoDaNota(Map<String, Object> nota, Map<String, Object> cfg) {
        Map<String, Object> s = F.m(nota, "servico");
        Map<String, Object> ops = operacoesNfe(cfg);
        Map<String, Object> op = Py.asMap(ops.get(Py.s(Py.or(s.get("operacao"), "venda"))));
        if (op.isEmpty()) op = Py.asMap(ops.get("venda"));
        List<Object> vs = Py.asList(op.get("variantes"));
        int vi = (int) num(s.get("variante"));
        Map<String, Object> v = Py.asMap(0 <= vi && vi < vs.size() ? vs.get(vi) : vs.get(0));
        Map<String, Object> out = F.junta(op, v);
        out.put("tp", v.containsKey("tp") ? v.get("tp") : op.get("tp"));
        out.put("ref", v.containsKey("ref") ? v.get("ref") : op.get("ref"));
        out.put("chave", Py.or(s.get("operacao"), "venda"));
        return out;
    }

    public static final String TEXTO_SIMPLES = "DOCUMENTO EMITIDO POR ME OU EPP OPTANTE PELO SIMPLES NACIONAL. NAO GERA DIREITO A CREDITO FISCAL DE IPI.";

    public static final Map<String, Object> MODELO_NFE_LUMERIS = map("empresa", "LUMERIS", "tipo", "NFE",
            "nome", "Venda de kit gerador fotovoltaico (Simples Nacional)", "dados", map(
                    "natureza", "Venda de Mercadorias / Produtos", "serie", "1", "cod_produto", "KITGE7", "descricao", "KIT GERADOR FOTOVOLTAICO",
                    "ncm", "85013220", "cfop_dentro", "5102", "cfop_fora", "6102", "origem", "2", "cst", "400", "un", "QT", "aliq_icms", 0L,
                    "frete_mod", "9", "info_legal", TEXTO_SIMPLES, "operacao", "venda", "variante", 0L));

    public static final List<Map<String, Object>> MODELOS_INICIAIS = F.lista(
            map("empresa", "ILUMINAR", "tipo", "NFE", "nome", "Venda de kit gerador fotovoltaico", "dados", map(
                    "natureza", "Venda de Mercadorias / Produtos", "serie", "1", "cod_produto", "KITGE7", "descricao", "KIT GERADOR FOTOVOLTAICO",
                    "ncm", "85013220", "cfop_dentro", "5102", "cfop_fora", "6102", "origem", "2", "cst", "40", "un", "QT", "aliq_icms", 0L,
                    "frete_mod", "9", "info_legal", "", "operacao", "venda", "variante", 0L)),
            map("empresa", "ILUMINAR", "tipo", "NFSE", "nome", "Instalação e manutenção elétrica (Prefeitura de Sorocaba)", "dados", map(
                    "servico_nome", "INSTALACAO E MANUTENCAO ELETRICA", "cod_trib", "14.01.01.044", "nbs", "1.2002.90.00", "serie", "00001",
                    "descricao", "SERVIÇO DE INSTALAÇÃO E MANUTENÇÃO DE SISTEMA FOTOVOLTAICO", "desc_cliente", false,
                    "local_prestacao", "tomador", "incidencia_municipio", "Sorocaba", "incidencia_cod", "3552205",
                    "trib_iss", "Operação tributável", "aliq_iss", 5.0, "iss_retido", false, "pis_pct", 1.65, "cofins_pct", 7.6,
                    "retencao_desc", "PIS/COFINS/CSLL não retidos", "ibs_cst", "000", "cclasstrib", "000001", "ind_operacao", "050102",
                    "ibs_pct", 0.1, "cbs_pct", 0.9, "base_ibs_cbs", "liquida")),
            map("empresa", "LUMERIS", "tipo", "NFSE", "nome", "Instalação e manutenção elétrica (Portal Nacional)", "dados", map(
                    "servico_nome", "INSTALACAO E MANUTENCAO ELETRICA", "cod_trib", "14.01.01.044", "nbs", "1.2002.90.00", "serie", "70000",
                    "descricao", "Serviço de Instalação e Manutenção de Sistemas Fotovoltaicos", "desc_cliente", true,
                    "local_prestacao", "tomador", "incidencia_municipio", "Sorocaba", "incidencia_cod", "3552205",
                    "trib_iss", "Operação tributável", "aliq_iss", 0.0, "iss_retido", false, "pis_pct", 0.0, "cofins_pct", 0.0,
                    "retencao_desc", "PIS/COFINS/CSLL não retidos", "ibs_cst", "000", "cclasstrib", "000001", "ind_operacao", "050102",
                    "ibs_pct", 0.1, "cbs_pct", 0.9, "base_ibs_cbs", "cheia")),
            MODELO_NFE_LUMERIS);

    public static final long CADASTRO_REV = 3;

    public static final Map<String, Object> CADASTRO_NOTAS = map(
            "ILUMINAR", map("razao", "ILUMINAR ENGENHARIA SOROCABA LTDA", "fantasia", "ILUMINAR ENGENHARIA", "cnae", "3321000",
                    "cnpj", "45563388000177", "ie", "798647982119", "im", "401888",
                    "cep", "18075000", "logradouro", "Rua Atanazio Soares", "numero", "1684", "bairro", "Vila Olímpia",
                    "telefone", "(15) 3327-3598", "email", "iluminar.sorocaba@gmail.com", "nfse_cod_servico", "14.01.01.044",
                    "nfse_cod_trib_nacional", "14.01.01.044", "nfse_descricao", "SERVIÇO DE INSTALAÇÃO E MANUTENÇÃO DE SISTEMA FOTOVOLTAICO"),
            "LUMERIS", map("razao", "LUMERIS ENGENHARIA LTDA", "cnae", "3321000", "cnpj", "59320089000116", "ie", "160536690113", "cep", "18075000",
                    "logradouro", "Rua Atanazio Soares", "numero", "1693", "complemento", "CASA 1695", "bairro", "Vila Olímpia",
                    "email", "bhmassessoria@gmail.com", "telefone", "(15) 3224-3552", "nfse_cod_trib_nacional", "14.01.01.044",
                    "nfse_descricao", "Serviço de Instalação e Manutenção de Sistemas Fotovoltaicos"));

    public static String soDigitos(Object v) {
        return F.dig(v);
    }

    // ------------------------------------------------------------------ documentos
    static String dv(String base, int[] pesos) {
        int s = 0;
        for (int i = 0; i < Math.min(base.length(), pesos.length); i++) s += (base.charAt(i) - '0') * pesos[i];
        s %= 11;
        return s < 2 ? "0" : String.valueOf(11 - s);
    }

    static boolean umSo(String d) {
        return new HashSet<>(java.util.Arrays.asList(d.split(""))).size() == 1;
    }

    public static boolean cnpjOk(Object v) {
        String d = soDigitos(v);
        if (d.length() != 14 || umSo(d)) return false;
        int[] p1 = {5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2};
        int[] p2 = {6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2};
        return String.valueOf(d.charAt(12)).equals(dv(d.substring(0, 12), p1)) && String.valueOf(d.charAt(13)).equals(dv(d.substring(0, 13), p2));
    }

    public static boolean cpfOk(Object v) {
        String d = soDigitos(v);
        if (d.length() != 11 || umSo(d)) return false;
        for (int n : new int[]{9, 10}) {
            int s = 0;
            for (int i = 0; i < n; i++) s += (d.charAt(i) - '0') * (n + 1 - i);
            s %= 11;
            if (!String.valueOf(d.charAt(n)).equals(String.valueOf(s < 2 ? 0 : 11 - s))) return false;
        }
        return true;
    }

    public static boolean docOk(Object v) {
        String d = soDigitos(v);
        return d.length() == 14 ? cnpjOk(d) : d.length() == 11 && cpfOk(d);
    }

    public static List<String> pendenciasEmpresa(Map<String, Object> cfg, String servico) {
        List<String> faltam = new ArrayList<>();
        Map<String, Object> obrig = map("razao", "Razão social", "cnpj", "CNPJ", "logradouro", "Endereço", "numero", "Número", "bairro", "Bairro",
                "cep", "CEP", "cod_municipio", "Código IBGE do município", "uf", "UF");
        if ("nfse".equals(servico)) {
            if ("municipal".equals(cfg.get("nfse_padrao"))) obrig.putAll(map("im", "Inscrição municipal", "nfse_cod_servico", "Código do serviço (item da LC 116)"));
            else obrig.put("nfse_cod_trib_nacional", "Código de tributação nacional");
        }
        if ("nfe".equals(servico)) obrig.putAll(map("ie", "Inscrição estadual", "cnae", "CNAE", "nfe_natureza", "Natureza da operação"));
        for (Map.Entry<String, Object> e : obrig.entrySet()) if (Py.s(cfg.get(e.getKey())).strip().isEmpty()) faltam.add((String) e.getValue());
        return faltam;
    }

    /** _cat: NFKD em ASCII, sem espaços nas pontas, maiúsculas. */
    public static String cat(Object s) {
        return F.up(F.ascii(Py.s(s)).strip());
    }

    public static Map<String, Object> fiscalProduto(Map<String, Object> d) {
        if (d == null || d.isEmpty()) return null;
        Map<String, Object> emp = new LinkedHashMap<>(F.m(d, "empresas"));
        if (Py.truthy(d.get("cst"))) emp.putIfAbsent("ILUMINAR", map("cst", d.get("cst"), "aliq_icms", d.get("aliq_icms")));
        return map("ncm", d.get("ncm"), "un", d.get("un"), "origem", d.get("origem"), "empresas", emp,
                "cst", d.get("cst"), "aliq_icms", d.get("aliq_icms"));
    }

    // ------------------------------------------------------------------ cálculo
    static double r2(double v) {
        return round(v + 0.0, 2);
    }

    static Map<String, Object> reforma(Map<String, Object> a, double cbs, double ibs, double snCbs, double snIbs) {
        Map<String, Object> m = map("cbs_pct", a.get("cbs"), "ibs_pct", a.get("ibs"), "ibs_cbs_ano", a.get("ano"), "ibs_cbs_teste", a.get("teste"),
                "ibs_cbs_cobrado", a.get("cobrado"), "cbs_provisoria", b(a, "provisoria") && (b(a, "cobrado") || b(a, "simples_das")),
                "ibs_cbs_por_fora", b(a, "cobrado") ? round(cbs + ibs, 2) : 0.0);
        if (b(a, "simples_das")) {
            m.put("sn_cbs", round(snCbs, 2));
            m.put("sn_ibs", round(snIbs, 2));
        }
        return m;
    }

    static Object pega(Map<String, Object> nota, Map<String, Object> s, String k, String k2) {
        return !F.vazio(nota.get(k)) ? nota.get(k) : s.get(k2 == null ? k : k2);
    }

    public static Map<String, Object> calcular(Map<String, Object> nota, Map<String, Object> cfg, LocalDate data) {
        Map<String, Object> a = aliquotasIbsCbs(cfg, data);
        if ("NFE".equals(nota.get("tipo"))) {
            List<Map<String, Object>> itens = F.lm(nota.get("itens"));
            double prod = 0;
            for (Map<String, Object> i : itens) prod += num(i.get("qtd")) * num(i.get("v_unit"));
            double icms = 0.0;
            for (Map<String, Object> i : itens) {
                double base = num(i.get("qtd")) * num(i.get("v_unit"));
                if (F.lista("00", "20", "90", "101", "201", "900").contains(Py.s(i.get("cst")))) icms += base * num(i.get("aliq_icms")) / 100;
            }
            Map<String, Object> s = F.m(nota, "servico");
            double frete = num(pega(nota, s, "frete", null)), desc = num(pega(nota, s, "desconto", "desconto_nfe")), outras = num(pega(nota, s, "outras", null));
            Map<String, Object> pad = null;
            if (!itens.isEmpty()) pad = FiscalProdutos.padraoPisCofins(cfg);
            List<Map<String, Object>> xs = itensNfe(itens, frete, desc, cfg, data, pad, destinoNfe(nota, cfg)).xs();
            if (!Py.s(cfg.get("crt")).equals("1")) {
                icms = 0;
                for (Map<String, Object> x : xs) icms += num(x.get("icms"));
            }
            double cbs = 0, ibs = 0, snc = 0, sni = 0, bib = 0;
            for (Map<String, Object> x : xs) {
                cbs += num(x.get("cbs"));
                ibs += num(x.get("ibs_uf")) + num(x.get("ibs_mun"));
                snc += num(x.get("sn_cbs"));
                sni += num(x.get("sn_ibs"));
                bib += num(x.get("base_ibs_cbs"));
            }
            Map<String, Object> rf = reforma(a, cbs, ibs, snc, sni);
            double vnf = r2(prod + frete + outras - desc);
            List<Map<String, Object>> dif = new ArrayList<>();
            for (Map<String, Object> x : xs) if (x.get("difal") != null) dif.add(Py.asMap(x.get("difal")));
            if (!dif.isEmpty()) {
                double d1 = 0, d2 = 0;
                for (Map<String, Object> d : dif) {
                    d1 += num(d.get("vICMSUFDest"));
                    d2 += num(d.get("vFCPUFDest"));
                }
                rf.put("difal", r2(d1));
                rf.put("difal_fcp", r2(d2));
            }
            double parc = 0;
            for (Map<String, Object> p : F.lm(s.get("parcelas"))) parc += num(p.get("valor"));
            Map<String, Object> out = map("total_produtos", r2(prod), "frete", r2(frete), "desconto", r2(desc), "outras", r2(outras), "icms", r2(icms),
                    "base_ibs_cbs", r2(bib), "cbs", r2(cbs), "ibs", r2(ibs));
            out.putAll(rf);
            out.put("vnf", vnf);
            out.put("total", r2(vnf + num(rf.get("ibs_cbs_por_fora"))));
            out.put("parcelas", r2(parc));
            return out;
        }
        Map<String, Object> s = F.m(nota, "servico");
        Map<String, Object> fz = F.m(s, "fiscal");
        double valor = num(s.get("valor")), ded = num(s.get("deducoes")), desc = num(s.get("desconto"));
        double base = Math.max(valor - ded - desc, 0);
        double aliq = !F.vazio(s.get("aliq_iss")) ? num(s.get("aliq_iss"))
                : !F.vazio(fz.get("aliq_iss")) ? num(fz.get("aliq_iss")) : num(cfg.get("nfse_aliq_iss"));
        double iss = r2(base * aliq / 100);
        Map<String, Object> ret = new LinkedHashMap<>();
        for (Map.Entry<String, Object> e : F.m(s, "retencoes").entrySet()) {
            if (!F.nuloOuZero(e.getValue()) && (b(a, "pis_cofins") || !F.lista("pis", "cofins").contains(e.getKey())))
                ret.put(e.getKey(), r2(valor * num(e.getValue()) / 100));
        }
        double somaRet = 0;
        for (Object x : ret.values()) somaRet += num(x);
        if (!fz.isEmpty()) {
            double pis = b(a, "pis_cofins") ? r2(base * num(fz.get("pis_pct")) / 100) : 0.0;
            double cofins = b(a, "pis_cofins") ? r2(base * num(fz.get("cofins_pct")) / 100) : 0.0;
            double excl = "liquida".equals(fz.get("base_ibs_cbs")) ? r2(iss + pis + cofins) : 0.0;
            double baseIbs = r2(base - excl);
            double pctCbs, pctIbs;
            if (b(a, "teste")) {
                pctCbs = !F.vazio(fz.get("cbs_pct")) ? num(fz.get("cbs_pct")) : num(cfg.get("cbs_pct"));
                pctIbs = !F.vazio(fz.get("ibs_pct")) ? num(fz.get("ibs_pct")) : num(cfg.get("ibs_pct"));
            } else if (b(a, "simples_das")) {
                pctCbs = 0.0;
                pctIbs = 0.0;
            } else {
                pctCbs = num(a.get("cbs"));
                pctIbs = num(a.get("ibs"));
            }
            double cbs = r2(baseIbs * pctCbs / 100), ibs = r2(baseIbs * pctIbs / 100);
            Map<String, Object> rf = reforma(a, cbs, ibs, baseIbs * num(Py.or(a.get("sn_cbs"), 0L)) / 100, baseIbs * num(Py.or(a.get("sn_ibs"), 0L)) / 100);
            Object retido = s.get("iss_retido") == null ? fz.get("iss_retido") : s.get("iss_retido");
            double issRet = Py.truthy(retido) ? iss : 0.0;
            Map<String, Object> out = map("valor_servicos", r2(valor), "deducoes", r2(ded), "desconto", r2(desc), "base_iss", r2(base), "aliq_iss", aliq,
                    "iss", iss, "iss_retido", r2(issRet), "retencoes", ret, "total_retencoes", r2(somaRet + issRet),
                    "pis_proprio", pis, "cofins_proprio", cofins, "exclusoes_ibs_cbs", excl, "base_ibs_cbs", baseIbs,
                    "cbs", cbs, "ibs", ibs);
            out.putAll(rf);
            out.put("cbs_pct", pctCbs);
            out.put("ibs_pct", pctIbs);
            out.put("liquido", r2(valor - desc - somaRet - issRet + num(rf.get("ibs_cbs_por_fora"))));
            out.put("total", r2(valor + num(rf.get("ibs_cbs_por_fora"))));
            return out;
        }
        double issRet = Py.truthy(s.get("iss_retido")) ? iss : 0.0;
        double cbs, ibs;
        if (b(a, "teste")) {
            cbs = base * num(cfg.get("cbs_pct")) / 100;
            ibs = base * num(cfg.get("ibs_pct")) / 100;
        } else if (b(a, "simples_das")) {
            cbs = 0.0;
            ibs = 0.0;
        } else {
            cbs = base * num(a.get("cbs")) / 100;
            ibs = base * num(a.get("ibs")) / 100;
        }
        Map<String, Object> rf = reforma(a, r2(cbs), r2(ibs), base * num(Py.or(a.get("sn_cbs"), 0L)) / 100, base * num(Py.or(a.get("sn_ibs"), 0L)) / 100);
        Map<String, Object> out = map("valor_servicos", r2(valor), "deducoes", r2(ded), "desconto", r2(desc), "base_iss", r2(base), "aliq_iss", aliq,
                "iss", r2(iss), "iss_retido", r2(issRet), "retencoes", ret, "total_retencoes", r2(somaRet + issRet),
                "cbs", r2(cbs), "ibs", r2(ibs));
        out.putAll(rf);
        out.put("liquido", r2(valor - desc - somaRet - issRet + num(rf.get("ibs_cbs_por_fora"))));
        out.put("total", r2(valor + num(rf.get("ibs_cbs_por_fora"))));
        return out;
    }

    /** Cópia de um mapa estático para ser devolvido/alterado. */
    public static Map<String, Object> copia(Map<String, Object> m) {
        return Py.asMap(Json.copia(m));
    }
}
