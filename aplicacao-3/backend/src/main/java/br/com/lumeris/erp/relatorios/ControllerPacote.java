package br.com.lumeris.erp.relatorios;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Params;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.fin.Projetos;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Pattern;

/** Análise Controller: pacote de evidências (controller_pacote.py). Só leitura. */
public final class ControllerPacote {
    private ControllerPacote() {}

    static final long VERSAO = 3;
    static final String[] NOMES_MES = Py.MESES;
    static final Map<String, String> SERIES = new LinkedHashMap<>();
    static final double LIMIAR_PCT_ESPERADO = 0.15, LIMIAR_PCT_RECEITA = 0.01, LIMIAR_MINIMO = 1000.0;
    static final int MESES_BASE = 3, MIN_MESES_ESTATISTICA = 6, MARGEM_SUSPEITA = 75;
    static final Set<String> DUPLICADOS_KPI = U.set("ponto_equilibrio", "margem_seguranca", "margem_contribuicao", "dso", "cobertura_estoque",
            "pdd_receita", "giro_estoque", "cac");
    static final Pattern FOLHA = Pattern.compile("folha|sal[aá]rio|pr[oó]-?\\s?labore|cooperad|f[eé]rias|rescis|13[ºo°]?|adiantamento|vale|benef|"
            + "inss|fgts|flash|comiss", Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
    static final Pattern PIX = Pattern.compile("pix (enviado|recebido)|cp\\s*:", Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);

    static {
        String[][] s = {{"rb", "Receita bruta"}, {"ded", "Deduções (impostos sobre a venda)"}, {"rl", "Receita líquida"}, {"cmv", "CMV (kit e materiais)"},
            {"inst", "Custos de instalação e serviços"}, {"lb", "Lucro bruto"}, {"com", "Despesas comerciais"}, {"adm", "Despesas administrativas"},
            {"outras", "Outras receitas e despesas operacionais (líquido; positivo soma ao EBITDA)"}, {"ebitda", "EBITDA"}, {"fin", "Resultado financeiro"},
            {"lair", "Lucro antes do IR/CSLL"}, {"ir", "IRPJ/CSLL"}, {"ll", "Lucro líquido"}, {"fixos", "Custos e despesas fixos"},
            {"variaveis", "Custos e despesas variáveis"}};
        for (String[] x : s) SERIES.put(x[0], x[1]);
    }

    static Double r2(Object v) {
        return U.r2(v);
    }

    static Double pct(Object a, Object b) {
        if (b == null || Py.num(b) == 0) return null;
        if (a == null) return null;
        try {
            return Py.round(Py.toFloat(a) / Py.toFloat(b) * 100, 2);
        } catch (RuntimeException e) {
            return null;
        }
    }

    static String chaveMes(int ano, int mes) {
        return ano + "-" + U.txt2(mes);
    }

    static double mean(List<Double> l) {
        if (l.isEmpty()) throw new IllegalArgumentException("mean requires at least one data point");
        double s = 0;
        for (double v : l) s += v;
        return s / l.size();
    }

    static boolean escalar(Object v) {
        return !(v instanceof List || v instanceof Map || (v != null && v.getClass().isArray()));
    }

    /** Cliente → "Cliente A", "Cliente B"… */
    static final class Mascara {
        final Map<String, String> m = new LinkedHashMap<>();

        String apply(Object nome) {
            String k = Py.s(nome).strip().toLowerCase().replaceAll("\\s+", " ");
            if (k.isEmpty()) return "Cliente não informado";
            if (!m.containsKey(k)) {
                int n = m.size();
                String rot = "";
                while (true) {
                    rot = (char) (65 + n % 26) + rot;
                    n = Math.floorDiv(n, 26) - 1;
                    if (n < 0) break;
                }
                m.put(k, "Cliente " + rot);
            }
            return m.get(k);
        }
    }

    static String favorecido(Object nome, Object categoria) {
        if (FOLHA.matcher(Py.s(categoria)).find() || FOLHA.matcher(Py.s(nome)).find()) return "Pessoa (folha)";
        if (PIX.matcher(Py.s(nome)).find()) return "Pix (descrição do banco)";
        String s = (nome == null || "".equals(nome) ? "não informado" : Py.str(nome)).strip();
        return s.substring(0, Math.min(60, s.length()));
    }

    // ------------------------------------------------------------------ DRE e cobertura
    static Map<String, Object> dreAno(Conexao con, String visao, int ano) {
        try {
            return Dre.compute(con, visao, (long) ano);
        } catch (RuntimeException e) {
            return null;
        }
    }

    static Map<String, Map<String, Object>> fluxoAno(Conexao con, String visao, int ano) {
        try {
            Map<String, Object> f = Ganchos.fluxoBanco.apply(con, Py.map("modo", "mensal", "ano", (long) ano, "previstos", "1",
                    "empresa", visao.equals("TOTAL") ? "" : visao));
            Map<String, Map<String, Object>> out = new LinkedHashMap<>();
            for (Map<String, Object> l : U.lm(Py.or(f.get("linhas"), U.lista()))) out.put(Py.str(l.get("periodo")), l);
            return out;
        } catch (RuntimeException e) {
            return new LinkedHashMap<>();
        }
    }

    static List<int[]> janela(int ano, int mes) {
        List<int[]> out = new ArrayList<>();
        int a = ano - 1, m = 1;
        while (a < ano || (a == ano && m <= mes)) {
            out.add(new int[] {a, m});
            if (m == 12) {
                a++;
                m = 1;
            } else m++;
        }
        return out;
    }

    record Series(Map<String, Map<String, Double>> S, Map<Integer, Map<String, Object>> contas, List<Map<String, Object>> cob, Map<String, Object> dreRef) {}

    @SuppressWarnings("unchecked")
    static Series series(Conexao con, String visao, int ano, int mes) {
        Map<Integer, Map<String, Object>> dres = new LinkedHashMap<>();
        Map<Integer, Map<String, Map<String, Object>>> flux = new LinkedHashMap<>();
        for (int a : new int[] {ano - 1, ano}) dres.put(a, dreAno(con, visao, a));
        for (int a : new int[] {ano - 1, ano}) flux.put(a, fluxoAno(con, visao, a));
        List<int[]> meses = janela(ano, mes);
        Map<String, Map<String, Double>> S = new LinkedHashMap<>();
        for (String k : SERIES.keySet()) S.put(k, new LinkedHashMap<>());
        Map<Integer, Map<String, Object>> contas = new LinkedHashMap<>();
        for (int[] am : meses) {
            Map<String, Object> d = dres.get(am[0]);
            String km = chaveMes(am[0], am[1]);
            for (String k : SERIES.keySet()) {
                if (d == null) S.get(k).put(km, 0.0);
                else {
                    double[] sr = Dre.series(d) != null ? Dre.series(d).get(k) : null;
                    S.get(k).put(km, r2(sr == null ? 0.0 : sr[am[1] - 1]));
                }
            }
            if (d == null) continue;
            for (Map<String, Object> l : U.lm(d.get("linhas"))) {
                if (!"conta".equals(l.get("tipo"))) continue;
                Map<String, Object> c = contas.computeIfAbsent((Integer) l.get("codigo"), k -> Py.map("codigo", (long) k, "nome", l.get("nome"),
                        "natureza", l.get("natureza"), "valores", new LinkedHashMap<String, Double>()));
                double[] vals = U.arr(l.get("valores"));
                ((Map<String, Double>) c.get("valores")).put(km, r2(vals[am[1] - 1]));
            }
        }
        List<Map<String, Object>> cob = new ArrayList<>();
        for (int[] am : meses) {
            String km = chaveMes(am[0], am[1]);
            Map<String, Object> f = flux.getOrDefault(am[0], Map.of()).getOrDefault(km, Map.of());
            Double rec = r2(Py.or(f.get("recebimentos"), 0L)), pag = r2(Py.or(f.get("pagamentos"), 0L));
            double rb = S.get("rb").get(km), fx = S.get("fixos").get(km);
            cob.add(Py.map("mes", km, "receita_bruta", rb, "custos_fixos", fx, "extrato_recebimentos", rec, "extrato_pagamentos", pag,
                    "transf_entrada", r2(Py.or(f.get("transf_entrada"), 0L)), "transf_saida", r2(Py.or(f.get("transf_saida"), 0L)),
                    "completo", rb != 0 && fx != 0 && rec != 0 && pag != 0));
        }
        while (!cob.isEmpty() && !(Py.num(cob.get(0).get("receita_bruta")) != 0 || Py.num(cob.get(0).get("custos_fixos")) != 0
                || Py.num(cob.get(0).get("extrato_pagamentos")) != 0)) cob.remove(0);
        Set<String> validos = new java.util.HashSet<>();
        for (Map<String, Object> c : cob) validos.add((String) c.get("mes"));
        for (String k : S.keySet()) S.get(k).keySet().retainAll(validos);
        for (Map<String, Object> c : contas.values()) ((Map<String, Double>) c.get("valores")).keySet().retainAll(validos);
        return new Series(S, contas, cob, dres.get(ano));
    }

    static List<String> base(List<Map<String, Object>> cob, String kmRef) {
        List<String> ant = new ArrayList<>();
        for (Map<String, Object> c : cob) if (((String) c.get("mes")).compareTo(kmRef) < 0 && Py.truthy(c.get("completo"))) ant.add((String) c.get("mes"));
        return new ArrayList<>(ant.subList(Math.max(0, ant.size() - MESES_BASE), ant.size()));
    }

    static double val(Map<String, Double> m, String k) {
        Double v = m.get(k);
        return v == null ? 0.0 : v;
    }

    static Map<String, Object> linha(Map<String, Double> valores, String kmRef, String kmAnt, List<String> base, double rlRef, int ano) {
        double v = val(valores, kmRef);
        Double a = kmAnt != null ? valores.get(kmAnt) : null;
        Double med = null;
        if (!base.isEmpty()) {
            List<Double> l = new ArrayList<>();
            for (String b : base) l.add(val(valores, b));
            med = r2(mean(l));
        }
        double s = 0;
        for (Map.Entry<String, Double> e : valores.entrySet()) if (e.getKey().startsWith(String.valueOf(ano)) && e.getKey().compareTo(kmRef) <= 0) s += e.getValue() == null ? 0 : e.getValue();
        return Py.map("mes_ref", r2(v), "mes_anterior", a, "media_base", med, "var_mes_anterior", a != null ? r2(v - a) : null,
                "var_mes_anterior_pct", a != null && a != 0 ? pct(v - a, Math.abs(a)) : null, "var_media", med != null ? r2(v - med) : null,
                "var_media_pct", med != null && med != 0 ? pct(v - med, Math.abs(med)) : null, "pct_receita_liquida", pct(v, rlRef), "acumulado_ano", r2(s));
    }

    // ------------------------------------------------------------------ blocos
    @SuppressWarnings("unchecked")
    static Map<String, Object> procedimentos(Map<Integer, Map<String, Object>> contas, Map<String, Map<String, Double>> S, List<String> base, String kmRef) {
        Double rbMed = null;
        if (!base.isEmpty()) {
            List<Double> l = new ArrayList<>();
            for (String b : base) l.add(val(S.get("rb"), b));
            rbMed = mean(l);
        }
        List<Map<String, Object>> itens = new ArrayList<>();
        for (Map<String, Object> c : contas.values()) {
            Map<String, Double> vs = (Map<String, Double>) c.get("valores");
            double real = val(vs, kmRef);
            Double esp = null;
            if (!base.isEmpty()) {
                List<Double> l = new ArrayList<>();
                for (String b : base) l.add(val(vs, b));
                esp = mean(l);
            }
            if (esp == null && real == 0) continue;
            if (esp != null && real == 0 && esp == 0) continue;
            double lim = Math.max(Math.max(LIMIAR_PCT_ESPERADO * Math.abs(esp == null ? 0.0 : esp), LIMIAR_PCT_RECEITA * (rbMed == null ? 0.0 : rbMed)), LIMIAR_MINIMO);
            Double dif = esp != null ? real - esp : null;
            itens.add(Py.map("codigo", c.get("codigo"), "conta", c.get("nome"), "natureza", c.get("natureza"), "real", r2(real), "esperado", r2(esp),
                    "diferenca", r2(dif), "diferenca_pct", esp != null && esp != 0 ? pct(dif, Math.abs(esp)) : null, "limiar", r2(lim),
                    "acima", dif != null && Math.abs(dif) > lim));
        }
        itens.sort(Comparator.comparing((Map<String, Object> i) -> Py.truthy(i.get("acima")) ? 0 : 1)
                .thenComparingDouble(i -> -Math.abs(i.get("diferenca") == null ? 0.0 : Py.num(i.get("diferenca")))));
        String regra = "esperado = média dos meses completos da base (" + (base.isEmpty() ? "nenhum" : String.join(", ", base)) + "); limiar = maior entre "
                + (int) (LIMIAR_PCT_ESPERADO * 100) + "% do esperado, " + (int) (LIMIAR_PCT_RECEITA * 100) + "% da receita bruta média da base e R$ 1.000";
        return Py.map("regra", regra, "receita_bruta_media_base", r2(rbMed), "itens", itens);
    }

    static Object conv(Object x, boolean pctU) {
        if (pctU) return x == null ? null : Py.round(Py.num(x) * 100, 2);
        return r2(x);
    }

    static Object[] indicadores(Conexao con, String visao, int ano, int mes) {
        Map<String, Object> k = Kpis.computeKpis(con, visao, (long) ano, null, null);
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> i : U.lm(Py.or(k.get("itens"), U.lista()))) {
            List<Object> vals = Py.asList(Py.or(i.get("valores"), U.lista()));
            boolean p = "%".equals(i.get("unidade"));
            Object v = vals.size() >= mes ? vals.get(mes - 1) : null;
            Object a = mes > 1 && vals.size() >= mes - 1 ? vals.get(mes - 2) : null;
            out.add(Py.map("chave", i.get("chave"), "nome", i.get("nome"), "unidade", i.get("unidade"), "grupo", i.get("grupo"), "mes_ref", conv(v, p),
                    "mes_anterior", conv(a, p), "acumulado_ano", conv(i.get("acum"), p), "meta", conv(i.get("meta"), p), "direcao", i.get("direcao")));
        }
        Map<String, Object> rec = Py.asMap(Py.or(U.m(Py.or(k.get("extras"), Map.of())).get("receber"), Map.of()));
        Map<String, Object> r = new LinkedHashMap<>();
        for (Map.Entry<String, Object> e : rec.entrySet()) r.put(e.getKey(), e.getValue() instanceof Number ? r2(e.getValue()) : e.getValue());
        return new Object[] {out, new ArrayList<>(Py.asList(Py.or(k.get("notas"), U.lista()))), r};
    }

    static Object[] resumo(Conexao con, String visao, int ano) {
        Map<String, Object> r = Kpis.resumo(con, visao, (long) ano);
        Map<String, Object> cards = new LinkedHashMap<>();
        for (Map.Entry<String, Object> e : Py.asMap(Py.or(r.get("cards"), Map.of())).entrySet()) {
            String kk = e.getKey();
            Object v = e.getValue();
            if (kk.equals("saldo_caixa")) continue;
            boolean p = kk.contains("margem") || kk.endsWith("_pct");
            cards.put(kk + (p ? "_pct" : ""), v != null && p ? (Object) Py.round(Py.num(v) * 100, 2) : r2(v));
        }
        Map<String, Object> acum = new LinkedHashMap<>();
        for (Map.Entry<String, Object> e : Py.asMap(Py.or(r.get("acum"), Map.of())).entrySet()) {
            boolean p = e.getKey().contains("margem");
            acum.put(e.getKey() + (p ? "_pct" : ""), p && e.getValue() != null ? (Object) Py.round(Py.num(e.getValue()) * 100, 2) : r2(e.getValue()));
        }
        Map<String, Object> rd = new LinkedHashMap<>();
        for (Map.Entry<String, Object> e : Py.asMap(Py.or(r.get("receber_detalhe"), Map.of())).entrySet()) rd.put(e.getKey(), r2(e.getValue()));
        Map<String, Object> out = Py.map("mes_fechamento", r.get("mes_fechamento"), "cards_mes_fechamento", cards, "acumulado_ano", acum,
                "vendas_contratadas_mes", r2(r.get("vendas_mes")), "obras_entregues_mes", r.get("obras_mes"), "obras_instalacao", r.get("obras_mes_instalacao"),
                "obras_manutencao", r.get("obras_mes_manutencao"), "entregues_sem_nf_qtd", r.get("sem_nf_qtd"), "entregues_sem_nf_valor", r2(r.get("sem_nf_valor")),
                "a_faturar_qtd", r.get("a_faturar_qtd"), "a_faturar_valor", r2(r.get("a_faturar_valor")), "receber_detalhe", rd, "caixa_origem", r.get("caixa_origem"));
        return new Object[] {out, Py.or(r.get("avisos"), new LinkedHashMap<>())};
    }

    static List<Map<String, Object>> ordem(Map<String, Double> d, Integer n) {
        List<Map.Entry<String, Double>> l = new ArrayList<>(d.entrySet());
        l.sort(Comparator.comparingDouble(e -> -e.getValue()));
        List<Map<String, Object>> out = new ArrayList<>();
        for (int i = 0; i < l.size() && (n == null || i < n); i++) out.add(Py.map("nome", l.get(i).getKey(), "valor", r2(l.get(i).getValue())));
        return out;
    }

    static Map<String, Object> realizadoMes(Conexao con, String visao, int ano, int mes, Mascara mascara) {
        String de = LocalDate.of(ano, mes, 1).toString(), ate = U.fimMes(ano, mes).toString();
        Map<String, Object> cx = Relatorio.caixaRealizado(con, de, ate, visao.equals("TOTAL") ? "" : visao);
        Map<String, Double> recCat = new LinkedHashMap<>(), pagCat = new LinkedHashMap<>(), fav = new LinkedHashMap<>(), cli = new LinkedHashMap<>();
        for (Map<String, Object> l : U.lm(cx.get("linhas"))) {
            double v = Py.truthy(l.get("valor")) ? Py.toFloat(l.get("valor")) : 0.0;
            String cat = Py.truthy(l.get("categoria")) ? Py.str(l.get("categoria")) : "sem categoria";
            if (v > 0) {
                recCat.merge(cat, v, Double::sum);
                cli.merge(mascara.apply(l.get("cliente")), v, Double::sum);
            } else {
                pagCat.merge(cat, Math.abs(v), Double::sum);
                fav.merge(favorecido(l.get("cliente"), cat), Math.abs(v), Double::sum);
            }
        }
        double totR = 0, totP = 0;
        for (double v : recCat.values()) totR += v;
        for (double v : pagCat.values()) totP += v;
        List<Object> fv = new ArrayList<>(), pg = new ArrayList<>();
        for (Map<String, Object> x : ordem(fav, 10)) {
            Map<String, Object> y = new LinkedHashMap<>(x);
            y.put("pct_pagamentos", pct(x.get("valor"), totP));
            fv.add(y);
        }
        for (Map<String, Object> x : ordem(cli, 5)) {
            Map<String, Object> y = new LinkedHashMap<>(x);
            y.put("pct_recebimentos", pct(x.get("valor"), totR));
            pg.add(y);
        }
        return Py.map("periodo", de + " a " + ate, "recebimentos", r2(totR), "pagamentos", r2(totP), "geracao_de_caixa", r2(totR - totP),
                "transferencias_entre_contas", cx.get("transferencias"), "aplicacoes_em_investimento", cx.get("aplicacoes"),
                "resgates_de_investimento", cx.get("resgates"),
                "nao_conciliado", Py.map("recebimentos", cx.get("nao_conciliado_recebimentos"), "pagamentos", cx.get("nao_conciliado_pagamentos")),
                "regra", "recebimentos e pagamentos sem transferências entre contas próprias e sem aplicação/resgate de "
                        + "investimento (esses aparecem à parte); a mesma conta do Relatório mensal e do Banco › Fluxo de caixa",
                "em_aberto_no_mes", Py.map("receitas", cx.get("em_aberto_receitas"), "despesas", cx.get("em_aberto_despesas")),
                "recebimentos_por_categoria", ordem(recCat, null), "pagamentos_por_categoria", ordem(pagCat, null), "maiores_favorecidos", fv, "maiores_pagadores", pg);
    }

    static List<Map<String, Object>> duplicidades(Conexao con, String visao, LocalDate ref) {
        Map<String, Object> ex = Ganchos.extratoBanco.apply(con, Py.map("de", ref.minusDays(90).toString(), "ate", ref.toString(),
                "empresa", visao.equals("TOTAL") ? "" : visao));
        Map<List<Object>, List<Map<String, Object>>> grupos = new LinkedHashMap<>();
        for (Map<String, Object> l : U.lm(Py.or(ex.get("linhas"), U.lista()))) {
            if (Py.truthy(l.get("arquivado")) || !"despesa".equals(l.get("tipo")) || !("banco".equals(l.get("fonte")) || "baixa".equals(l.get("fonte")))) continue;
            List<Object> k = U.lista(Py.s(Py.or(l.get("cliente"), l.get("banco_desc"))).toLowerCase().strip().replaceAll("\\s+", " "),
                    Py.round(Math.abs(Py.toFloat(l.get("valor"))), 2));
            grupos.computeIfAbsent(k, x -> new ArrayList<>()).add(l);
        }
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map.Entry<List<Object>, List<Map<String, Object>>> e : grupos.entrySet()) {
            List<Map<String, Object>> ls = e.getValue();
            double valor = (double) e.getKey().get(1);
            if (ls.size() < 2 || valor < 50) continue;
            ls.sort(Comparator.comparing(x -> Py.str(x.get("data"))));
            for (int i = 0; i + 1 < ls.size(); i++) {
                Map<String, Object> a = ls.get(i), b = ls.get(i + 1);
                if (ChronoUnit.DAYS.between(LocalDate.parse(Py.str(a.get("data"))), LocalDate.parse(Py.str(b.get("data")))) <= 3) {
                    boolean mesmo = Py.truthy(a.get("origem")) && java.util.Objects.equals(a.get("origem"), b.get("origem"))
                            && java.util.Objects.equals(a.get("ref"), b.get("ref"));
                    out.add(Py.map("favorecido", favorecido(Py.or(a.get("cliente"), a.get("banco_desc")), a.get("categoria")), "valor", valor,
                            "datas", U.lista(a.get("data"), b.get("data")), "categoria", a.get("categoria"), "mesmo_lancamento_de_origem", mesmo));
                }
            }
        }
        return new ArrayList<>(out.subList(0, Math.min(30, out.size())));
    }

    static List<Map<String, Object>> entregues(Conexao con, String visao, int a, int m) {
        List<List<Object>> vistos = new ArrayList<>();
        for (int cod : new int[] {1, 2}) {
            Map<String, Object> o;
            try {
                o = Dre.origem(con, visao, (long) a, (long) cod, (long) m);
            } catch (RuntimeException e) {
                continue;
            }
            for (Map<String, Object> it : U.lm(Py.or(o.get("itens"), U.lista()))) {
                List<Object> k = java.util.Arrays.asList(it.get("tab"), it.get("id"));
                if ("projeto".equals(it.get("tipo")) && !vistos.contains(k)) vistos.add(k);
            }
        }
        List<Map<String, Object>> out = new ArrayList<>();
        for (List<Object> v : vistos) {
            String tab = Py.str(v.get(0));
            Map<String, Object> d;
            try {
                d = DreProjeto.dreProjeto(con, tab, v.get(1));
            } catch (RuntimeException e) {
                continue;
            }
            Map<String, Object> inf = U.m(Py.or(d.get("info"), Map.of())), pl = U.m(Py.or(d.get("planilha"), Map.of()));
            Object venda = Py.or(inf.get("venda"), 0.0);
            Map<Object, Object> linhas = new LinkedHashMap<>();
            for (Map<String, Object> l : U.lm(Py.or(d.get("linhas"), U.lista()))) if ("total".equals(l.get("tipo")) || "subtotal".equals(l.get("tipo"))) linhas.put(l.get("nome"), l.get("valor"));
            out.add(Py.map("projeto", inf.get("id_projeto"), "tipo", tab.equals("instalacao") ? "instalação" : "manutenção", "empresa", inf.get("empresa"),
                    "equipe", inf.get("equipe"), "status_nf", inf.get("status_nf"), "venda", r2(venda), "recebido", r2(inf.get("total_recebido")),
                    "a_receber", r2(inf.get("a_receber")), "lucro_bruto_dre", r2(linhas.get("(=) LUCRO BRUTO")), "resultado_dre", r2(d.get("resultado_dre")),
                    "margem_dre_pct", d.get("margem") != null ? (Object) Py.round(Py.num(d.get("margem")) * 100, 2) : null,
                    "custo_planilha", r2(pl.get("custo_total")), "lucro_planilha", r2(pl.get("lucro")),
                    "margem_planilha_pct", pl.get("margem") != null ? (Object) Py.round(Py.num(pl.get("margem")) * 100, 2) : null));
        }
        return out;
    }

    static String suspeita(Map<String, Object> p) {
        Object mdre = p.get("margem_dre_pct"), mpl = p.get("margem_planilha_pct");
        if (mdre != null && Py.num(mdre) >= MARGEM_SUSPEITA) return "margem de " + Py.str(mdre) + "% na DRE: custo (kit, material ou instalação) provavelmente faltando";
        if (Py.num(p.get("venda")) > 0 && (mpl == null || Py.num(p.get("lucro_planilha")) <= 0) && Py.num(p.get("resultado_dre")) > 0) {
            return "cadastro sem margem ou com lucro zero/negativo e DRE com lucro: venda ou custo faltando no cadastro";
        }
        return null;
    }

    static Map<String, Object> tot(List<Map<String, Object>> ps) {
        double v = 0, r = 0, vt = 0, rt = 0;
        long ok = 0;
        for (Map<String, Object> p : ps) {
            vt += Py.num(p.get("venda"));
            rt += Py.num(p.get("resultado_dre"));
            if (p.get("suspeita") == null) {
                ok++;
                v += Py.num(p.get("venda"));
                r += Py.num(p.get("resultado_dre"));
            }
        }
        return Py.map("projetos", ok, "venda", r2(v), "resultado_dre", r2(r), "margem_dre_pct", pct(r, v), "fora_por_suspeita", ps.size() - ok,
                "com_suspeitos", Py.map("projetos", (long) ps.size(), "venda", r2(vt), "resultado_dre", r2(rt), "margem_dre_pct", pct(rt, vt)));
    }

    static Map<String, Object> projetos(Conexao con, String visao, int ano, int mes, List<String> base) {
        List<Map<String, Object>> ref = entregues(con, visao, ano, mes);
        List<Map<String, Object>> ant = new ArrayList<>();
        for (String km : base) {
            for (Map<String, Object> p : entregues(con, visao, Integer.parseInt(km.substring(0, 4)), Integer.parseInt(km.substring(5)))) {
                Map<String, Object> x = new LinkedHashMap<>(p);
                x.put("mes", km);
                ant.add(x);
            }
        }
        List<Map<String, Object>> todos = new ArrayList<>(ref);
        todos.addAll(ant);
        for (Map<String, Object> p : todos) p.put("suspeita", suspeita(p));
        List<Object> susp = new ArrayList<>(), baixa = new ArrayList<>();
        for (Map<String, Object> p : todos) {
            if (p.get("suspeita") != null) susp.add(Py.map("projeto", p.get("projeto"), "mes", p.containsKey("mes") ? p.get("mes") : chaveMes(ano, mes),
                    "venda", p.get("venda"), "margem_dre_pct", p.get("margem_dre_pct"), "motivo", p.get("suspeita")));
        }
        for (Map<String, Object> p : todos) if (p.get("margem_dre_pct") != null && Py.num(p.get("margem_dre_pct")) < 10) baixa.add(p);
        return Py.map("regra", "Projeto entra no mês da entrega técnica (data de conclusão), como na DRE (CPC 47). "
                + "margem_dre = resultado do projeto na DRE ÷ venda; margem_planilha = cadastro do projeto. "
                + "Totais SEM os projetos suspeitos (margem na DRE ≥ " + MARGEM_SUSPEITA + "% ou cadastro sem margem); com_suspeitos traz a conta com eles.",
                "entregues_mes_ref", ref, "total_mes_ref", tot(ref), "entregues_meses_base", ant, "total_meses_base", tot(ant), "suspeitos", susp,
                "margem_baixa_ou_negativa", baixa);
    }

    static Map<String, Object> ponteReceita(Conexao con, String visao, int ano, int mes, Map<String, Map<String, Double>> S, String km) {
        Dre.Carga c = Dre.loadAll(con);
        Map<String, Object> p = c.p(), data = c.data();
        double pe = 0, cv = 0, cnf = 0, fora = 0, sem = 0;
        long semQ = 0;
        for (String tab : U.lista("instalacao", "manutencao")) {
            for (Map<String, Object> r : U.lm(data.get(tab))) {
                LocalDate d = Py.parseDate(r.get("data_conclusao"));
                if (d == null || d.getYear() != ano || d.getMonthValue() != mes) continue;
                if (!visao.equals("TOTAL") && !Dre.empresaDo(r, p).equals(visao)) continue;
                double venda = Py.num(r.get("venda_valor"));
                pe += venda;
                if (Py.s(r.get("status_nf")).strip().toUpperCase().equals("NÃO EMITIDA")) {
                    sem += venda;
                    semQ++;
                } else {
                    double vnf = Py.num(r.get("valor_nf"));
                    if (vnf == 0) vnf = venda;
                    cv += venda;
                    cnf += vnf;
                    fora += Math.max(0.0, venda - vnf);
                }
            }
        }
        Double rbd = r2(S.get("rb").get(km));
        Map<String, Object> out = Py.map("receita_bruta_dre", rbd, "projetos_entregues", r2(pe), "com_nota_emitida_venda", r2(cv),
                "com_nota_emitida_valor_nf", r2(cnf), "fora_da_nota_kit_fornecedor", r2(fora), "sem_nota", r2(sem), "sem_nota_qtd", semQ);
        out.put("outras_receitas_dre", r2((rbd == null ? 0 : rbd) - r2(pe)));
        out.put("regra", "receita_bruta_dre = projetos_entregues + outras_receitas_dre (preventiva, monitoramento, seguros, NF-e "
                + "avulsa); projetos_entregues = com_nota_emitida_venda + sem_nota; dos com nota, a parte da venda acima "
                + "do valor da NF (fora_da_nota_kit_fornecedor) é o kit faturado direto pelo fornecedor. A receita das "
                + "notas da DRE contábil (bloco fiscal) é pela data de emissão e inclui notas de projetos de outros meses.");
        return out;
    }

    static Map<String, Object> adiantamentos(Conexao con, String visao, LocalDate hoje) {
        Dre.Carga c = Dre.loadAll(con);
        Map<String, Object> p = c.p(), data = c.data();
        double adi = 0, rec = 0;
        long nao = 0, com = 0, semData = 0;
        for (String tab : U.lista("instalacao", "manutencao")) {
            for (Map<String, Object> r : U.lm(data.get(tab))) {
                double venda = Py.num(r.get("venda_valor"));
                if (venda <= 0 || (!visao.equals("TOTAL") && !Dre.empresaDo(r, p).equals(visao))) continue;
                LocalDate d = Py.parseDate(r.get("data_conclusao"));
                if (d != null && !d.isAfter(hoje)) continue;
                String st = Py.s(Py.or(r.get("status_projeto"), r.get("status_fin"))).strip().toUpperCase();
                if (d == null && (st.equals("EXECUTADO") || st.equals("FINALIZADO"))) semData++;
                Object[] bx = Dre.baixa(data, tab, r.get("id"));
                double recebido = Math.min(venda, Projetos.recebidoBase(tab, r) + (bx != null ? (double) bx[0] : 0.0));
                nao++;
                if (recebido > 0.005) com++;
                adi += recebido;
                rec += Math.max(0.0, venda - recebido);
            }
        }
        return Py.map("adiantamentos_clientes", r2(adi), "receber_obras_nao_entregues", r2(rec), "projetos_nao_entregues", nao,
                "projetos_com_adiantamento", com, "executados_sem_data_conclusao", semData);
    }

    static Map<String, Object> comercial(Conexao con, int ano, int mes) {
        Map<String, Object> c;
        try {
            c = ComercialMetas.calcular(con, ano, null);
        } catch (RuntimeException e) {
            return Py.map("erro", "Relatórios › Comercial indisponível: " + e.getMessage());
        }
        Map<String, Object> cac = U.m(Py.or(c.get("cac"), Map.of()));
        List<Map<String, Object>> meses = U.lm(Py.or(cac.get("meses"), U.lista()));
        List<String> campos = U.lista("gasto", "comissao", "bonus", "marketing", "equipe", "viagens", "novos", "vendas", "valor_novos", "cac", "ticket_novos", "cac_ticket");
        java.util.function.Function<Map<String, Object>, Map<String, Object>> pega = x -> {
            if (x == null || x.isEmpty()) return null;
            Map<String, Object> o = new LinkedHashMap<>();
            for (String k : campos) o.put(k, x.get(k));
            return o;
        };
        List<Map<String, Object>> tres = new ArrayList<>();
        for (int m = Math.max(1, mes - 2); m <= mes; m++) if (m - 1 < meses.size()) tres.add(meses.get(m - 1));
        double gasto = 0, vn = 0;
        long novos = 0;
        for (Map<String, Object> x : tres) {
            gasto += Py.num(x.get("gasto"));
            novos += Py.toInt(Py.or(x.get("novos"), 0L));
            vn += Py.num(x.get("valor_novos"));
        }
        Map<String, Object> soma = Py.map("gasto", Py.round(gasto, 2), "novos", novos, "valor_novos", Py.round(vn, 2));
        soma.put("cac", novos != 0 ? (Object) Py.round(Py.round(gasto, 2) / novos, 2) : null);
        List<Object> mt = new ArrayList<>();
        for (Map<String, Object> x : tres) mt.add(x.get("mes"));
        soma.put("meses", mt);
        List<Object> vend = new ArrayList<>();
        for (Map<String, Object> pe : U.lm(Py.or(c.get("pessoas"), U.lista()))) {
            Map<String, Object> m = null;
            for (Map<String, Object> x : U.lm(Py.or(pe.get("meses"), U.lista()))) if (x.get("mes") != null && Py.toInt(x.get("mes")) == mes) {
                m = x;
                break;
            }
            if (m == null || (!Py.truthy(m.get("real")) && !Py.truthy(m.get("meta")))) continue;
            List<Object> cpm = Py.asList(Py.or(pe.get("comissao_por_mes"), java.util.Collections.nCopies(12, 0L)));
            vend.add(Py.map("vendedor", pe.get("nome"), "venda_mes", r2(m.get("real")), "meta_mes", r2(m.get("meta")), "comissao_mes", r2(cpm.get(mes - 1))));
        }
        return Py.map("visao", "grupo (as duas empresas)", "cac_mes_ref", pega.apply(mes - 1 < meses.size() ? meses.get(mes - 1) : null),
                "cac_mes_anterior", pega.apply(mes > 1 && mes - 2 < meses.size() ? meses.get(mes - 2) : null), "cac_ultimos_3_meses", soma,
                "cac_ano", pega.apply(U.m(cac.get("ano"))), "vendedores_mes_ref", vend,
                "regra", "CAC = (comissão das vendas + bônus + marketing (29) + salários comerciais (30) + viagens (32)) ÷ "
                        + "clientes novos (primeira venda do cliente). Mês sem cliente novo: CAC vazio; use os 3 meses.");
    }

    static Map<String, Object> semNotaPorMes(Conexao con, String visao, int ano, int mes) {
        Dre.Carga c = Dre.loadAll(con);
        Map<String, Object> p = c.p(), data = c.data();
        LocalDate fim = U.fimMes(ano, mes);
        Map<String, Map<String, Object>> meses = new java.util.TreeMap<>();
        for (String tab : U.lista("instalacao", "manutencao")) {
            for (Map<String, Object> r : U.lm(data.get(tab))) {
                LocalDate d = Py.parseDate(r.get("data_conclusao"));
                if (d == null || d.isAfter(fim) || !Py.s(r.get("status_nf")).strip().toUpperCase().equals("NÃO EMITIDA")) continue;
                if (!visao.equals("TOTAL") && !Dre.empresaDo(r, p).equals(visao)) continue;
                String k = chaveMes(d.getYear(), d.getMonthValue());
                Map<String, Object> x = meses.computeIfAbsent(k, kk -> Py.map("mes", kk, "qtd", 0L, "valor", 0.0));
                x.put("qtd", (long) x.get("qtd") + 1);
                x.put("valor", r2(Py.num(x.get("valor")) + Py.num(r.get("venda_valor"))));
            }
        }
        List<Map<String, Object>> lista = new ArrayList<>(meses.values());
        long q = 0;
        double v = 0;
        for (Map<String, Object> x : lista) {
            q += (long) x.get("qtd");
            v += Py.num(x.get("valor"));
        }
        return Py.map("por_mes_da_entrega", lista, "total_qtd", q, "total_valor", r2(v));
    }

    static Map<String, Double> prever(List<Double> y, int h) {
        double last = y.get(y.size() - 1);
        double med = mean(y.subList(Math.max(0, y.size() - 3), y.size()));
        int n = y.size();
        double xm = (n - 1) / 2.0;
        double ym = mean(y);
        double den = 0;
        for (int i = 0; i < n; i++) den += (i - xm) * (i - xm);
        if (den == 0) den = 1;
        double num = 0;
        for (int i = 0; i < n; i++) num += (i - xm) * (y.get(i) - ym);
        double b = num / den;
        double tend = ym + b * (n - 1 + h - xm);
        Map<String, Double> o = new LinkedHashMap<>();
        o.put("ultimo_valor", last);
        o.put("media_3", med);
        o.put("tendencia", tend);
        o.put("combinacao", (last + med + tend) / 3);
        return o;
    }

    static Map<String, Object> estatistica(Map<String, Map<String, Double>> S, List<Map<String, Object>> cob) {
        List<String> meses = new ArrayList<>();
        for (Map<String, Object> c : cob) if (Py.truthy(c.get("completo"))) meses.add((String) c.get("mes"));
        Map<String, Object> out = Py.map("meses_usados", meses, "n", (long) meses.size(), "minimo_necessario", (long) MIN_MESES_ESTATISTICA,
                "suficiente", meses.size() >= MIN_MESES_ESTATISTICA);
        if (meses.size() < MIN_MESES_ESTATISTICA) {
            out.put("motivo", "Só " + meses.size() + " mês(es) completo(s) (receita, custos fixos e extrato). Com menos de "
                    + MIN_MESES_ESTATISTICA + " a previsão estatística não é confiável; use o Fluxo de Planejamento.");
            return out;
        }
        for (String serie : U.lista("rb", "ll")) {
            List<Double> y = new ArrayList<>();
            for (String m : meses) y.add(val(S.get(serie), m));
            List<Double> erros = new ArrayList<>();
            for (int t = 3; t < y.size(); t++) erros.add(y.get(t) - prever(y.subList(0, t), 1).get("combinacao"));
            List<Double> q = new ArrayList<>(erros);
            java.util.Collections.sort(q);
            double lo = q.isEmpty() ? 0.0 : q.get((int) (0.1 * (q.size() - 1)));
            double hi = q.isEmpty() ? 0.0 : q.get((int) Math.rint(0.9 * (q.size() - 1)));
            Double mape = null;
            if (!erros.isEmpty()) {
                List<Double> ps = new ArrayList<>();
                for (int i = 0; i < erros.size(); i++) {
                    double v = y.get(3 + i);
                    if (v != 0) ps.add(Math.abs(erros.get(i)) / Math.abs(v));
                }
                mape = ps.isEmpty() ? null : mean(ps) * 100;
            }
            List<Object> prox = new ArrayList<>();
            for (int h = 1; h <= 3; h++) {
                Map<String, Double> p = prever(y, h);
                Map<String, Object> x = Py.map("passo", (long) h);
                for (Map.Entry<String, Double> e : p.entrySet()) x.put(e.getKey(), r2(e.getValue()));
                x.put("intervalo_80_min", r2(p.get("combinacao") + lo * Math.sqrt(h)));
                x.put("intervalo_80_max", r2(p.get("combinacao") + hi * Math.sqrt(h)));
                prox.add(x);
            }
            Map<String, Object> hist = new LinkedHashMap<>();
            for (int i = 0; i < meses.size(); i++) hist.put(meses.get(i), r2(y.get(i)));
            out.put(serie, Py.map("nome", SERIES.get(serie), "historico", hist, "erro_medio_percentual_backtest", r2(mape), "pontos_backtest", (long) erros.size(),
                    "previsao", prox));
        }
        return out;
    }

    static Object rf(Object v) {
        return v instanceof Double ? r2(v) : v;
    }

    @SuppressWarnings("unchecked")
    static Object[] planejamento(Conexao con, String visao, Mascara mascara) {
        Map<String, Object> p = Planejamento.calcular(con, visao, 3, null, null, null);
        Map<String, Object> esc = new LinkedHashMap<>();
        for (Map.Entry<String, Object> e : p.entrySet()) {
            Object v = e.getValue();
            if (v == null || v instanceof Number || v instanceof String || v instanceof Boolean) esc.put(e.getKey(), rf(v));
        }
        for (String k : U.lista("margem", "parte_recebida", "taxa_caixa")) {
            if (p.get(k) instanceof Number n) esc.put(k + "_pct", Py.round(n.doubleValue() * 100, 2));
        }
        Map<String, Double> conc = new LinkedHashMap<>();
        List<Object> meses = new ArrayList<>();
        double saldo = Py.num(p.get("saldo_inicio"));
        for (Map<String, Object> m0 : U.lm(Py.or(p.get("meses"), U.lista()))) {
            double ini = saldo;
            saldo = saldo + Py.num(m0.get("entradas_contratadas")) - Py.num(m0.get("saidas"));
            Map<String, Object> m = new LinkedHashMap<>(m0);
            m.put("saldo_inicial_projetado", Py.round(ini, 2));
            m.put("saldo_final_projetado", Py.round(saldo, 2));
            List<Map<String, Object>> itens = U.lm(Py.or(m.get("itens_receber"), U.lista()));
            for (Map<String, Object> it : itens) conc.merge(mascara.apply(it.get("cliente")), Py.num(it.get("valor")), Double::sum);
            Map<String, Object> x = new LinkedHashMap<>();
            for (Map.Entry<String, Object> e : m.entrySet()) if (escalar(e.getValue())) x.put(e.getKey(), rf(e.getValue()));
            x.put("itens_receber_qtd", (long) itens.size());
            meses.add(x);
        }
        double tot = 0;
        for (double v : conc.values()) tot += v;
        Map<String, Object> vg0 = U.m(Py.or(p.get("vendas_por_grupo"), Map.of()));
        Map<String, Object> vpg = new LinkedHashMap<>();
        for (Map.Entry<String, Object> e : vg0.entrySet()) if (escalar(e.getValue())) vpg.put(e.getKey(), rf(e.getValue()));
        if (vg0.get("grupos") instanceof List<?> gl) {
            List<Object> gs = new ArrayList<>();
            for (Object g : gl) {
                if (!(g instanceof Map)) continue;
                Map<String, Object> x = new LinkedHashMap<>();
                for (Map.Entry<String, Object> e : ((Map<String, Object>) g).entrySet()) if (escalar(e.getValue())) x.put(e.getKey(), rf(e.getValue()));
                gs.add(x);
            }
            vpg.put("grupos", gs);
        }
        Map<String, Object> proj = U.m(Py.or(U.m(Py.or(p.get("projetos"), Map.of())).get("medidas"), Map.of()));
        Map<String, Object> medidas = new LinkedHashMap<>();
        for (Map.Entry<String, Object> e : proj.entrySet()) {
            Map<String, Object> x = new LinkedHashMap<>();
            for (Map.Entry<String, Object> kv : U.m(e.getValue()).entrySet()) {
                Object vv = kv.getValue();
                x.put(kv.getKey(), kv.getKey().startsWith("pct_") && vv instanceof Double d ? (Object) Py.round(d * 100, 2) : rf(vv));
            }
            medidas.put(e.getKey(), x);
        }
        Map<String, Object> hist = U.m(Py.or(p.get("historico"), Map.of()));
        Map<String, Object> hu = new LinkedHashMap<>();
        for (Map.Entry<String, Object> e : hist.entrySet()) if (escalar(e.getValue())) hu.put(e.getKey(), e.getValue());
        Map<String, Object> ai = new LinkedHashMap<>();
        for (Map.Entry<String, Object> e : U.m(Py.or(p.get("ate_inicio"), Map.of())).entrySet()) if (e.getValue() instanceof Number) ai.put(e.getKey(), r2(e.getValue()));
        Map<String, Object> cv = new LinkedHashMap<>();
        for (Map.Entry<String, Object> e : U.m(Py.or(p.get("conversao"), Map.of())).entrySet()) if (escalar(e.getValue())) cv.put(e.getKey(), rf(e.getValue()));
        List<Map<String, Object>> cl = ordem(conc, 5);
        List<Object> concOut = new ArrayList<>();
        for (Map<String, Object> x : cl) concOut.add(Py.map("cliente", x.get("nome"), "valor", x.get("valor"), "pct_total", pct(conc.get(x.get("nome")), tot)));
        Map<String, Object> out = Py.map("como_o_erp_calcula", "Fluxo de Planejamento (Relatórios › Fluxo de Planejamento), horizonte de 3 meses. "
                + "saldo_final_projetado de cada mês = saldo inicial + entradas contratadas − saídas (sem vendas novas e sem a reserva).",
                "resumo", esc, "ate_inicio", ai, "meses", meses, "vendas_por_grupo", vpg, "medidas_projetos_executados", medidas, "conversao", cv,
                "historico_usado", hu, "concentracao_recebimentos_previstos", concOut, "recebimentos_previstos_total", r2(tot));
        return new Object[] {out, p};
    }

    static Map<String, Object> fiscal(Conexao con, int ano, int mes, String visao) {
        Map<String, Object> c;
        try {
            c = DreContabil.calcular(con, ano, visao);
        } catch (RuntimeException e) {
            return Py.map("erro", "DRE contábil não calculada: " + e.getMessage());
        }
        List<Object> out = new ArrayList<>();
        int tri = (mes - 1) / 3 + 1;
        for (Map<String, Object> e : U.lm(Py.or(c.get("empresas"), U.lista()))) {
            List<Map<String, Object>> ms = U.lm(Py.or(e.get("meses"), U.lista()));
            Map<String, Object> lin = new LinkedHashMap<>();
            for (Map<String, Object> x : ms) if (x.get("mes") != null && Py.toInt(x.get("mes")) == mes) {
                lin = x;
                break;
            }
            Map<String, Object> mesRef = new LinkedHashMap<>();
            for (Map.Entry<String, Object> kv : lin.entrySet()) {
                Object v = kv.getValue();
                if (!escalar(v)) continue;
                mesRef.put(kv.getKey(), v instanceof Number ? r2(v) : v);
            }
            Map<String, Object> ded = new LinkedHashMap<>();
            for (Map.Entry<String, Object> kv : U.m(Py.or(lin.get("deducoes"), Map.of())).entrySet()) ded.put(kv.getKey(), r2(kv.getValue()));
            mesRef.put("deducoes", ded);
            mesRef.put("notas_qtd", (long) Py.asList(Py.or(lin.get("notas"), U.lista())).size());
            double rec = 0, dd = 0;
            for (Map<String, Object> x : ms) if (Py.toInt(Py.or(x.get("mes"), 0L)) <= mes) {
                rec += Py.num(x.get("receita"));
                dd += Py.num(x.get("total_deducoes"));
            }
            Object triOut = null;
            for (Map<String, Object> t : U.lm(Py.or(e.get("trimestres"), U.lista()))) {
                if (t.get("trimestre") != null && Py.toInt(t.get("trimestre")) == tri) {
                    Map<String, Object> x = new LinkedHashMap<>();
                    for (Map.Entry<String, Object> kv : t.entrySet()) x.put(kv.getKey(), rf(kv.getValue()));
                    triOut = x;
                    break;
                }
            }
            out.add(Py.map("empresa", e.get("empresa"), "regime", e.get("regime"), "aliquota_das", e.get("aliquota_das"), "mes_ref", mesRef,
                    "acumulado_ano", Py.map("receita_notas", r2(rec), "deducoes", r2(dd)), "trimestre_do_mes", triOut));
        }
        return Py.map("regra", "DRE Contábil: receita pela competência das notas fiscais; impostos pelo regime de cada empresa. "
                + "IRPJ/CSLL da Iluminar (Lucro Real) só no último mês do trimestre.", "aliquotas_usadas", c.get("regras"), "empresas", out,
                "canceladas_qtd", (long) Py.asList(Py.or(c.get("canceladas"), U.lista())).size());
    }

    static Map<String, Object> composicao(Conexao con, String visao, int ano, int mes) {
        Map<String, Object> out = new LinkedHashMap<>();
        for (int cod : new int[] {49, 68, 50}) {
            Map<String, Object> o;
            try {
                o = Dre.origem(con, visao, (long) ano, (long) cod, (long) mes);
            } catch (RuntimeException e) {
                continue;
            }
            List<Object> itens = new ArrayList<>();
            for (Map<String, Object> it : U.lm(Py.or(o.get("itens"), U.lista()))) {
                String rot = Py.s(it.get("rotulo"));
                if ("projeto".equals(it.get("tipo"))) {
                    String p0 = rot.split(" · ", -1)[0].strip();
                    rot = cod == 68 ? "projeto " + p0 + " (repasse do kit)" : "projeto " + p0;
                }
                itens.add(Py.map("origem", it.get("tipo"), "item", rot.substring(0, Math.min(70, rot.length())), "valor", r2(it.get("valor"))));
            }
            out.put(String.valueOf(cod), Py.map("linha", o.get("nome"), "valor", r2(o.get("valor")), "itens", new ArrayList<>(itens.subList(0, Math.min(15, itens.size())))));
        }
        return out;
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> avisos(Map<String, Object> av) {
        Map<String, Object> out = new LinkedHashMap<>();
        for (Map.Entry<String, Object> e : (av == null ? Map.<String, Object>of() : av).entrySet()) {
            Object v = e.getValue();
            if (v instanceof List<?> l) out.put(e.getKey(), Py.map("qtd", (long) l.size()));
            else if (v instanceof Map<?, ?> m) {
                Map<String, Object> x = new LinkedHashMap<>();
                for (Map.Entry<?, ?> kv : m.entrySet()) if (escalar(kv.getValue())) x.put(String.valueOf(kv.getKey()), rf(kv.getValue()));
                out.put(e.getKey(), x);
            } else out.put(e.getKey(), rf(v));
        }
        return out;
    }

    // ------------------------------------------------------------------ montagem
    @SuppressWarnings("unchecked")
    public static Map<String, Object> montar(Conexao con, String visao0, Object ano0, Object mes0, LocalDate hoje) {
        String visao = (visao0 == null || visao0.isEmpty() ? "TOTAL" : visao0).toUpperCase();
        if (!U.lista("TOTAL", "ILUMINAR", "LUMERIS").contains(visao)) throw new IllegalArgumentException("Empresa inválida.");
        if (hoje == null) hoje = LocalDate.now();
        Map<String, Object> p = Params.get(con);
        int ano = (int) Py.toInt(Py.or(Py.or(ano0, p.get("ano")), (long) hoje.getYear()));
        int mes;
        if (!Py.truthy(mes0)) {
            Map<String, Object> r = Kpis.resumo(con, visao, (long) ano);
            mes = Py.truthy(r.get("mes_fechamento")) ? (int) Py.toInt(r.get("mes_fechamento")) : hoje.getMonthValue();
        } else mes = (int) Py.toInt(mes0);
        if (!(1 <= mes && mes <= 12)) throw new IllegalArgumentException("Mês inválido.");
        String km = chaveMes(ano, mes);
        String kmAnt = mes == 1 ? chaveMes(ano - 1, 12) : chaveMes(ano, mes - 1);
        Mascara mascara = new Mascara();
        Series sr = series(con, visao, ano, mes);
        Map<String, Map<String, Double>> S = sr.S();
        Map<Integer, Map<String, Object>> contas = sr.contas();
        List<Map<String, Object>> cob = sr.cob();
        List<String> base = base(cob, km);
        double rbRef = val(S.get("rl"), km);
        Map<String, Object> linhas = new LinkedHashMap<>();
        for (String k : SERIES.keySet()) {
            Map<String, Object> x = Py.map("nome", SERIES.get(k));
            x.putAll(linha(S.get(k), km, S.get(k).containsKey(kmAnt) ? kmAnt : null, base, rbRef, ano));
            linhas.put(k, x);
        }
        for (String k : U.lista("lb", "ebitda", "ll")) {
            Map<String, Object> x = U.m(linhas.get(k));
            x.put("margem_sobre_rl_pct", pct(S.get(k).get(km), S.get("rl").get(km)));
            x.put("margem_sobre_rl_mes_anterior_pct", pct(S.get(k).get(kmAnt), S.get("rl").get(kmAnt)));
            double a = 0, b = 0;
            for (String bb : base) {
                a += val(S.get(k), bb);
                b += val(S.get("rl"), bb);
            }
            x.put("margem_sobre_rl_media_base_pct", pct(a, b));
        }
        List<Object> contasOut = new ArrayList<>();
        for (Integer cd : new TreeSet<>(contas.keySet())) {
            Map<String, Object> c = contas.get(cd);
            Map<String, Double> vs = (Map<String, Double>) c.get("valores");
            boolean algum = false;
            for (Double v : vs.values()) if (v != null && v != 0) algum = true;
            if (!algum) continue;
            Map<String, Object> x = Py.map("codigo", c.get("codigo"), "conta", c.get("nome"), "natureza", c.get("natureza"));
            x.putAll(linha(vs, km, vs.containsKey(kmAnt) ? kmAnt : null, base, rbRef, ano));
            contasOut.add(x);
        }
        Object[] ind = indicadores(con, visao, ano, mes);
        List<Map<String, Object>> indicadores = (List<Map<String, Object>>) ind[0];
        Map<String, Object> receber = (Map<String, Object>) ind[2];
        Object[] rs = resumo(con, visao, ano);
        Map<String, Object> resumo = (Map<String, Object>) rs[0];
        Map<String, Object> avisosR = Py.asMap(rs[1]);
        Object[] pl = planejamento(con, visao, mascara);
        Map<String, Object> plan = (Map<String, Object>) pl[0], planBruto = (Map<String, Object>) pl[1];
        List<Object> contasCorrentes = new ArrayList<>();
        for (Map<String, Object> s : U.lm(Py.or(U.m(Py.or(planBruto.get("origem"), Map.of())).get("saldo"), U.lista()))) {
            contasCorrentes.add(Py.map("conta", s.get("descricao"), "empresa", s.get("empresa"), "saldo", r2(s.get("valor")), "fonte", s.get("fonte"),
                    "data_saldo_banco", s.get("data_banco")));
        }
        Double saldoContas = r2(planBruto.get("saldo_hoje"));
        Double saldoExt = saldoContas;
        LocalDate fimRef = U.fimMes(ano, mes);
        boolean emAndamento = !hoje.isAfter(fimRef);
        int diasMes = fimRef.getDayOfMonth();
        int diasPassados = emAndamento ? (int) Math.max(0, Math.min(diasMes, ChronoUnit.DAYS.between(LocalDate.of(ano, mes, 1), hoje) + 1)) : diasMes;
        Map<String, Object> realizado = realizadoMes(con, visao, ano, mes, mascara);
        Map<String, Map<String, Object>> indM = new LinkedHashMap<>();
        for (Map<String, Object> i : indicadores) indM.put((String) i.get("chave"), i);
        java.util.function.Function<String, Object> v = ch -> indM.getOrDefault(ch, Map.of()).get("mes_ref");
        Object estoqueO = v.apply("saldo_estoque");
        String fonteEstoque = "KPIs (saldo informado no mês)";
        Double estoque = estoqueO == null ? null : Py.num(estoqueO);
        if (estoque == null) {
            try {
                double s = 0;
                for (Map<String, Object> i : Ganchos.estoqueItens.apply(con)) if ("MATERIAL".equals(i.get("tipo"))) s += Py.num(i.get("valor"));
                estoque = r2(s);
                fonteEstoque = "módulo Estoque (material de obra, valor de hoje)";
            } catch (RuntimeException e) {
                estoque = null;
            }
        }
        Object pagarO = v.apply("contas_pagar"), recebO = receber.get("total");
        Double pagar = pagarO == null ? null : Py.num(pagarO), receb = recebO == null ? null : Py.num(recebO);
        Double ncg = receb != null ? r2(receb + (estoque == null ? 0 : estoque) - (pagar == null ? 0 : pagar)) : null;
        List<String> tres = new ArrayList<>();
        for (String k : new TreeSet<>(S.get("rb").keySet())) if (k.compareTo(km) <= 0) tres.add(k);
        tres = new ArrayList<>(tres.subList(Math.max(0, tres.size() - 3), tres.size()));
        double rbMed = 0, cmvMed = 0;
        if (!tres.isEmpty()) {
            List<Double> a = new ArrayList<>(), b = new ArrayList<>();
            for (String k : tres) {
                a.add(val(S.get("rb"), k));
                b.add(val(S.get("cmv"), k));
            }
            rbMed = mean(a);
            cmvMed = mean(b);
        }
        List<Double> pags = new ArrayList<>();
        for (String k : tres) {
            try {
                pags.add(k.equals(km) ? Py.num(realizado.get("pagamentos"))
                        : Py.num(realizadoMes(con, visao, Integer.parseInt(k.substring(0, 4)), Integer.parseInt(k.substring(5)), new Mascara()).get("pagamentos")));
            } catch (RuntimeException e) {
                // como no Python: o mês que falhar fica de fora
            }
        }
        double pagMed = pags.isEmpty() ? 0.0 : mean(pags);
        Double pmr = rbMed != 0 && receb != null ? r2(receb / rbMed * 30) : null;
        Double pmp = pagMed != 0 ? r2((pagar == null ? 0 : pagar) / pagMed * 30) : null;
        Map<List<Integer>, Double> req;
        try {
            req = Params.requisicaoPorMes.apply(con);
        } catch (RuntimeException e) {
            req = Map.of();
        }
        if (req == null) req = Map.of();
        List<Double> saidasEst = new ArrayList<>();
        for (String k : tres) {
            List<Integer> kk = U.lista(Integer.parseInt(k.substring(0, 4)), Integer.parseInt(k.substring(5)));
            if (req.containsKey(kk)) saidasEst.add(req.get(kk));
        }
        String fontePme = "saídas do módulo Estoque (requisições − devoluções)";
        if (saidasEst.isEmpty()) {
            Map<String, Double> v15 = contas.containsKey(15) ? (Map<String, Double>) contas.get(15).get("valores") : Map.of();
            for (String k : tres) saidasEst.add(val(v15, k));
            fontePme = "linha 15 da DRE (CMV – Estoque)";
        }
        double saidaEstMed = saidasEst.isEmpty() ? 0.0 : mean(saidasEst);
        boolean temEst = estoque != null && estoque != 0;
        Double pme = temEst && saidaEstMed != 0 ? r2(estoque / saidaEstMed * 30) : null;
        Double giroEst = temEst && saidaEstMed != 0 ? r2(saidaEstMed / estoque) : null;
        Double ciclo = pmr != null && pmp != null ? r2(pmr + (pme == null ? 0 : pme) - pmp) : null;
        LocalDate dataBase = hoje.isBefore(fimRef) ? hoje : fimRef;
        Map<String, Object> adi = adiantamentos(con, visao, dataBase);
        double adiC = Py.num(adi.get("adiantamentos_clientes")), recNE = Py.num(adi.get("receber_obras_nao_entregues"));
        Double ncgAj = ncg != null ? r2(ncg - adiC - recNE) : null;
        Double recebEntregues = receb != null ? r2(Math.max(0.0, receb - recNE)) : null;
        Double pmrAj = rbMed != 0 && recebEntregues != null ? r2(recebEntregues / rbMed * 30) : null;
        Double cicloAj = pmrAj != null && pmp != null ? r2(pmrAj + (pme == null ? 0 : pme) - pmp) : null;

        Map<String, Object> pr = planBruto, vg = U.m(Py.or(planBruto.get("vendas_por_grupo"), Map.of()));
        Object mg = pr.get("margem");
        Double peEco = r2(pr.get("ponto_equilibrio")), peFin = r2(vg.get("venda_minima_mes")), fecha = r2(pr.get("venda_necessaria_mes"));
        double alvo = 0.0;
        for (Double x : new Double[] {peFin, fecha, 0.0}) if (x != null && x > alvo) alvo = x;
        if (peFin != null) alvo = Math.max(alvo, peFin);
        double mm = Py.num(p.get("margem_minima"));
        Object vcm = resumo.get("vendas_contratadas_mes");
        Map<String, Object> equilibrio = Py.map("margem_real_projetos_pct", mg != null ? (Object) Py.round(Py.num(mg) * 100, 2) : null,
                "economico", Py.map("valor_mes", peEco, "formula", "(fixos médios + recorrentes) " + Py.str(r2(pr.get("base_reserva"))) + " ÷ margem real dos projetos",
                        "uso", "venda mensal que não dá prejuízo na DRE"),
                "financeiro", Py.map("valor_mes", peFin, "formula", "(fixos + recorrentes + parcelamentos) " + Py.str(r2(vg.get("estrutura_mes"))) + " ÷ margem real dos projetos",
                        "uso", "venda mensal que paga a estrutura e as parcelas (inclui a compra da participação, fora da DRE)"),
                "venda_para_fechar_horizonte_mes", fecha, "venda_alvo_mes", r2(alvo),
                "venda_alvo_regra", "o maior entre o ponto de equilíbrio financeiro e a venda que fecha o horizonte com a reserva",
                "vendas_contratadas_mes_ref", vcm, "falta_para_venda_alvo", r2(Math.max(0.0, alvo - (vcm == null ? 0.0 : Py.num(vcm)))),
                "meta_vendas_mes", r2(pr.get("meta_vendas")), "meta_periodo", "por mês (Parâmetros › meta de vendas do mês)",
                "referencia_contratual_kpi", Py.map("valor_mes", v.apply("ponto_equilibrio"), "margem_seguranca_pct", v.apply("margem_seguranca"),
                        "formula", "fixos do mês ÷ margem mínima de contrato (" + Py.str(Py.round(mm * 100, 2)) + "%)",
                        "uso", "regra da diretoria para a tela de KPIs; NÃO é o ponto de equilíbrio da análise"));
        Row ult = con.execute("SELECT valor FROM params WHERE chave='modelo_ultimo_mes'").fetchone();
        String mesHoje = hoje.getYear() + "-" + U.txt2(hoje.getMonthValue());
        boolean aberto = false;
        if (ult != null && ult.get(0) != null) {
            String s = Py.str(ult.get(0));
            aberto = s.substring(0, Math.min(7, s.length())).compareTo(mesHoje) >= 0;
        }
        Map<String, Object> modeloAberto = Py.map("mes_atual", mesHoje, "ultimo_mes_aberto", ult != null ? ult.get(0) : null, "aberto", aberto,
                "regra", "o modelo do mês cria sozinho os custos fixos, recorrentes e parcelas do mês na primeira "
                        + "gravação do mês; aberto = os fixos do mês atual já estão nas contas a pagar e na projeção");
        List<Map<String, Object>> aplicacoes = new ArrayList<>();
        try {
            for (Map<String, Object> c : Ganchos.listarContas.apply(con)) {
                if (Boolean.FALSE.equals(c.get("exposto")) && (visao.equals("TOTAL") || Py.s(c.get("empresa")).toUpperCase().equals(visao))) {
                    aplicacoes.add(Py.map("conta", c.get("nome"), "tipo", c.get("tipo"), "empresa", c.get("empresa"), "saldo", r2(c.get("saldo")),
                            "saldo_confiavel", Py.num(c.get("saldo")) >= 0));
                }
            }
        } catch (RuntimeException e) {
            // como no Python: sem o Banco, sem aplicações
        }
        List<String> limitacoes = new ArrayList<>(U.lista(
                "Sem balanço patrimonial no sistema: liquidez corrente/seca/imediata, endividamento e CDG (Fleuriet) não são calculáveis.",
                "Sem orçamento cadastrado: não há comparação realizado × orçado.",
                "Clientes mascarados (Cliente A, B…) e pagamentos de folha como 'Pessoa (folha)'."));
        List<String> incompletos = new ArrayList<>();
        for (Map<String, Object> c : cob) if (!Py.truthy(c.get("completo"))) incompletos.add((String) c.get("mes"));
        if (!incompletos.isEmpty()) limitacoes.add("Meses incompletos (sem receita, sem custos fixos ou sem recebimentos/pagamentos no extrato): "
                + String.join(", ", incompletos) + ". Não servem de base para média ou tendência.");
        if (estoque == null) limitacoes.add("Saldo de estoque não disponível (nem nos KPIs nem no módulo Estoque): NCG calculada sem estoque.");
        if (base.isEmpty()) limitacoes.add("Nenhum mês completo antes do mês de referência: sem expectativa para os procedimentos analíticos.");
        if (emAndamento) limitacoes.add(0, "MÊS EM ANDAMENTO: " + NOMES_MES[mes - 1] + "/" + ano + " ainda não terminou (dia " + diasPassados + " de " + diasMes + "). "
                + "Receita, custos e extrato estão incompletos; não compare o mês com meses fechados nem trate "
                + "diferença para a média como achado. Vale olhar caixa, contas a receber/pagar e projeção.");
        boolean mesRefFuturo = LocalDate.of(ano, mes, 1).isAfter(hoje);
        if (mesRefFuturo) limitacoes.add(0, "O mês de referência ainda não começou: só a projeção tem sentido.");
        List<Object> empresas = new ArrayList<>();
        for (Row r : con.execute("SELECT nome, regime FROM empresas")) empresas.add(Py.map("empresa", r.get("nome"), "regime", r.get("regime")));
        List<Object> completos = new ArrayList<>();
        for (Map<String, Object> c : cob) if (Py.truthy(c.get("completo"))) completos.add(c.get("mes"));
        Map<String, Object> hist = new LinkedHashMap<>();
        for (String k : U.lista("rb", "rl", "lb", "ebitda", "ll", "fixos", "variaveis")) hist.put(k, S.get(k));
        Map<String, Object> proc = procedimentos(contas, S, base, km);
        proc.put("mes_parcial", emAndamento);
        if (emAndamento) proc.put("aviso", "Mês em andamento: o real está incompleto; 'acima' aqui não é achado.");
        List<Object> indFiltrados = new ArrayList<>();
        for (Map<String, Object> i : indicadores) if (!DUPLICADOS_KPI.contains(i.get("chave"))) indFiltrados.add(i);
        double apl = 0;
        for (Map<String, Object> a : aplicacoes) if (Py.truthy(a.get("saldo_confiavel"))) apl += Py.num(a.get("saldo"));
        Map<String, Object> ajuste = new LinkedHashMap<>(adi);
        ajuste.putAll(Py.map("receber_obras_entregues", recebEntregues, "ncg_ajustada", ncgAj,
                "saldo_tesouraria_ajustado", ncgAj != null ? r2((saldoExt == null ? 0 : saldoExt) - ncgAj) : null, "pmr_ajustado_dias", pmrAj,
                "ciclo_financeiro_ajustado_dias", cicloAj,
                "regra", "cliente paga parte na assinatura e o resto pelo contrato; receita só na entrega "
                        + "técnica. Recebido de obra não entregue = adiantamento de cliente (deve a obra); "
                        + "a receber de obra não entregue ainda não é receita. NCG ajustada = NCG − "
                        + "adiantamentos − a receber de obras não entregues. É a NCG que vale na análise."));
        Map<String, Object> dreRefAv = sr.dreRef() == null ? null : U.m(sr.dreRef().get("avisos"));
        return Py.map("versao_pacote", VERSAO,
                "meta", Py.map("gerado_em", LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss")), "data_base", hoje.toString(),
                        "visao", visao, "ano", (long) ano, "mes", (long) mes, "mes_ref", km, "mes_nome", NOMES_MES[mes - 1] + "/" + ano, "mes_anterior", kmAnt,
                        "meses_base", base, "mes_em_andamento", emAndamento, "dias_decorridos_no_mes", (long) diasPassados, "dias_no_mes", (long) diasMes,
                        "mes_ainda_nao_comecou", mesRefFuturo, "empresas", empresas,
                        "regime_dre", "competência; projeto reconhecido na entrega técnica (CPC 47)",
                        "unidades", "valores em R$; campos *_pct em porcentagem (12.5 = 12,5%)"),
                "cobertura_dados", Py.map("meses", cob, "meses_completos", completos,
                        "regra", "completo = tem receita bruta, custos fixos lançados, recebimentos E pagamentos no extrato"),
                "dre", Py.map("linhas", linhas, "contas", contasOut,
                        "base_das_porcentagens", "receita líquida (pct_receita_liquida e margem_sobre_rl_pct), como nos KPIs",
                        "regras_competencia", "projeto na entrega técnica; folha (salários, pró-labore, cooperados, FGTS, INSS) e "
                                + "DAS no mês de competência, não no do pagamento; repasse do kit na linha Promoção de "
                                + "vendas (68), dentro do CMV, abatendo o kit (desde 3/12/2026; antes era outras "
                                + "operacionais); dívidas (71), investimentos (72) e compra de participação societária "
                                + "(69) num bloco abaixo do lucro líquido, fora do resultado (só caixa)",
                        "ponte_receita_mes_ref", ponteReceita(con, visao, ano, mes, S, km), "composicao_outras_mes_ref", composicao(con, visao, ano, mes),
                        "historico", hist),
                "procedimentos_analiticos", proc, "indicadores", indFiltrados, "notas_indicadores", ind[1], "resumo_executivo", resumo,
                "notas_pendentes", semNotaPorMes(con, visao, ano, mes), "equilibrio_e_venda_alvo", equilibrio, "modelo_do_mes", modeloAberto,
                "caixa", Py.map("saldo_contas_correntes", saldoContas, "contas_correntes", contasCorrentes,
                        "regra_saldo", "Saldo de hoje = soma das contas correntes (Banco › Conciliação: saldo inicial + extratos "
                                + "importados + baixas sem extrato; ou o saldo da API do banco quando houver).",
                        "aplicacoes_financeiras", aplicacoes,
                        "regra_aplicacoes", "contas de aplicação mostradas à parte; saldo_confiavel = falso quando o saldo inicial "
                                + "ainda não foi informado (saldo negativo): nesse caso não somar a nada",
                        "realizado_mes_ref", realizado, "contas_receber", receber),
                "capital_de_giro", Py.map("contas_receber", receb, "estoque", estoque, "fonte_estoque", fonteEstoque, "contas_pagar", pagar,
                        "ncg_aproximada", ncg, "saldo_tesouraria_aproximado", ncg != null ? r2((saldoExt == null ? 0 : saldoExt) - ncg) : null,
                        "aplicacoes_confiaveis", r2(apl), "pmr_dias", pmr, "pme_dias", pme, "pmp_dias", pmp, "ciclo_financeiro_dias", ciclo,
                        "meses_dos_prazos", tres, "receita_bruta_media_3m", r2(rbMed), "cmv_medio_3m", r2(cmvMed), "saidas_estoque_media_3m", r2(saidaEstMed),
                        "fonte_saidas_estoque", fontePme, "giro_estoque_mensal", giroEst, "pagamentos_medios_3m", r2(pagMed), "ajuste_adiantamentos", ajuste,
                        "formulas", Py.map("ncg", "contas a receber + estoque − contas a pagar",
                                "saldo_tesouraria", "saldo das contas correntes − NCG (aplicações à parte em aplicacoes_confiaveis)",
                                "pmr", "contas a receber ÷ receita bruta média de 3 meses × 30",
                                "pme", "estoque ÷ saídas do estoque médias de 3 meses × 30 (sem o kit, que não passa pelo estoque)",
                                "giro_estoque_mensal", "saídas do estoque médias de 3 meses ÷ estoque (fração do estoque usada por mês)",
                                "pmp", "contas a pagar ÷ pagamentos realizados médios de 3 meses × 30", "ciclo", "PMR + PME − PMP")),
                "comercial", comercial(con, ano, mes), "projetos", projetos(con, visao, ano, mes, base),
                "projecao", Py.map("planejamento", plan, "estatistica", estatistica(S, cob)), "fiscal", fiscal(con, ano, mes, visao),
                "qualidade", Py.map("avisos_dre", avisos(dreRefAv != null && !dreRefAv.isEmpty() ? dreRefAv : avisosR),
                        "possiveis_duplicidades", duplicidades(con, visao, dataBase)),
                "limitacoes", limitacoes);
    }
}
