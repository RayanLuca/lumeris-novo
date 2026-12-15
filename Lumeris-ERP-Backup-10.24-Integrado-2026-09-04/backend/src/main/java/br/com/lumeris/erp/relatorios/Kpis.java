package br.com.lumeris.erp.relatorios;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Params;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.fin.ContasBase;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;

/** Indicadores (KPIs), resumo executivo e fluxo de caixa (kpis.py). */
public final class Kpis {
    private Kpis() {}

    static final String[][] KPI_DEF = {
        {"receita_bruta", "Receita bruta", "R$", "RESULTADO E RENTABILIDADE"},
        {"receita_liquida", "Receita líquida", "R$", "RESULTADO E RENTABILIDADE"},
        {"crescimento_rl", "Crescimento da receita líquida (mês a mês)", "%", "RESULTADO E RENTABILIDADE"},
        {"margem_bruta", "Margem bruta", "%", "RESULTADO E RENTABILIDADE"},
        {"ebitda", "EBITDA", "R$", "RESULTADO E RENTABILIDADE"},
        {"margem_ebitda", "Margem EBITDA", "%", "RESULTADO E RENTABILIDADE"},
        {"lucro_liquido", "Lucro líquido", "R$", "RESULTADO E RENTABILIDADE"},
        {"margem_liquida", "Margem líquida", "%", "RESULTADO E RENTABILIDADE"},
        {"cmv_rl", "CMV (equipamentos) / receita líquida", "%", "ESTRUTURA DE CUSTOS E PONTO DE EQUILÍBRIO"},
        {"comercial_rl", "Despesas comerciais / receita líquida", "%", "ESTRUTURA DE CUSTOS E PONTO DE EQUILÍBRIO"},
        {"adm_rl", "Despesas administrativas / receita líquida", "%", "ESTRUTURA DE CUSTOS E PONTO DE EQUILÍBRIO"},
        {"margem_contribuicao", "Margem de contribuição (% da receita bruta)", "%", "ESTRUTURA DE CUSTOS E PONTO DE EQUILÍBRIO"},
        {"custos_fixos", "Custos e despesas fixos", "R$", "ESTRUTURA DE CUSTOS E PONTO DE EQUILÍBRIO"},
        {"ponto_equilibrio", "Ponto de equilíbrio (receita bruta mensal)", "R$", "ESTRUTURA DE CUSTOS E PONTO DE EQUILÍBRIO"},
        {"margem_seguranca", "Margem de segurança sobre o ponto de equilíbrio", "%", "ESTRUTURA DE CUSTOS E PONTO DE EQUILÍBRIO"},
        {"ticket_medio", "Ticket médio por projeto entregue", "R$", "EFICIÊNCIA DO NEGÓCIO SOLAR"},
        {"receita_colaborador", "Receita bruta por colaborador", "R$", "EFICIÊNCIA DO NEGÓCIO SOLAR"},
        {"bookings", "Receita contratada (bookings)", "R$", "COMERCIAL"},
        {"ticket_venda", "Ticket médio de venda (receita contratada ÷ contratos)", "R$", "COMERCIAL"},
        {"backlog", "Carteira a instalar (backlog)", "R$", "COMERCIAL"},
        {"leads", "Leads", "Qntd", "COMERCIAL"},
        {"propostas", "Propostas", "Qntd", "COMERCIAL"},
        {"conv_proposta", "Conversão de leads em propostas", "%", "COMERCIAL"},
        {"conv_contrato", "Conversão de propostas em contratos", "%", "COMERCIAL"},
        {"cac", "CAC (comissões + marketing + equipe comercial) por contrato", "R$", "COMERCIAL"},
        {"financiadas_pct", "Vendas financiadas / receita contratada", "%", "COMERCIAL"},
        {"saldo_estoque", "Saldo de estoque", "R$", "CAIXA, CRÉDITO E LIQUIDEZ"},
        {"giro_estoque", "Giro do estoque (saídas do mês ÷ saldo final)", "x", "CAIXA, CRÉDITO E LIQUIDEZ"},
        {"cobertura_estoque", "Cobertura do estoque (saldo ÷ requisição do mês)", "dias", "CAIXA, CRÉDITO E LIQUIDEZ"},
        {"compras_estoque", "Entradas de estoque no mês (compras)", "R$", "CAIXA, CRÉDITO E LIQUIDEZ"},
        {"contas_receber", "Contas a receber (total em aberto)", "R$", "CAIXA, CRÉDITO E LIQUIDEZ"},
        {"contas_pagar", "Contas a pagar (total em aberto)", "R$", "CAIXA, CRÉDITO E LIQUIDEZ"},
        {"dso", "Prazo médio de recebimento (DSO)", "dias", "CAIXA, CRÉDITO E LIQUIDEZ"},
        {"inadimplencia", "Inadimplência (vencido há mais de 30 dias) / contas a receber", "%", "CAIXA, CRÉDITO E LIQUIDEZ"},
        {"pdd_pct", "PDD (vencido há mais de 90 dias) / receita bruta", "%", "CAIXA, CRÉDITO E LIQUIDEZ"},
        {"resultado_fin_rl", "Resultado financeiro líquido / receita líquida", "%", "CAIXA, CRÉDITO E LIQUIDEZ"},
    };

    static final List<String> NOTAS = U.lista(
            "Margem de contribuição = margem mínima do contrato (Parâmetros).",
            "Ponto de equilíbrio = custos operacionais (custos e despesas de natureza \"Fixo\") ÷ margem mínima do contrato. A natureza de cada conta está em Parâmetros e pode ser ajustada.",
            "Receita e custos de projetos entram na DRE no mês da CONCLUSÃO (entrega técnica).",
            "DSO = contas a receber ÷ receita bruta do mês × 30. CAC = comissões + marketing + salários comerciais ÷ contratos fechados no mês.",
            "Contas a receber, inadimplência e PDD vêm do módulo Contas a receber / pagar (foto de hoje, no mês de fechamento): vale a data prevista do recebimento; "
                    + "o que não foi baixado e está vencido há mais de 30 dias é inadimplência, e há mais de 90 dias, PDD (prazos em Parâmetros).",
            "Estoque: saldo, entradas e requisição são do grupo (não separam por empresa).",
            "As metas estão em branco de propósito: defina-as com a diretoria. A coluna Acum. ano soma ou consolida os 12 meses do ano de referência.");

    static boolean inVisao(Map<String, Object> r, String visao, Map<String, Object> p, String tabela) {
        return visao.equals("TOTAL") || Dre.empresaDo(r, p, tabela).equals(visao);
    }

    /** dm_series: série mensal dos dados mensais (None no mês sem valor). */
    static List<Object> dmSeries(Map<String, Object> data, int ano, String indicador, String visao) {
        boolean geral = Params.INDICADORES_GERAIS.contains(indicador);
        Double[] vals = new Double[12];
        for (Map<String, Object> r : U.lm(data.get("dados_mensais"))) {
            if (!indicador.equals(r.get("indicador")) || Py.toInt(r.get("ano")) != ano || r.get("valor") == null) continue;
            if (geral != "GERAL".equals(r.get("empresa"))) continue;
            if (!geral && !visao.equals("TOTAL") && !visao.equals(r.get("empresa"))) continue;
            int m = (int) Py.toInt(r.get("mes")) - 1;
            if (0 <= m && m < 12) vals[m] = (vals[m] == null || vals[m] == 0 ? 0.0 : vals[m]) + Py.toFloat(r.get("valor"));
        }
        List<Object> out = new ArrayList<>();
        for (Double v : vals) out.add(v != null && v != 0 ? v : null);
        return out;
    }

    static Double sd(Object a, Object b) {
        return Py.safeDiv(a == null ? null : Py.num(a), b == null ? null : Py.num(b));
    }

    static List<Object> ratio(double[] a, double[] b) {
        List<Object> out = new ArrayList<>();
        for (int i = 0; i < 12; i++) out.add(Py.safeDiv(a[i], b[i]));
        return out;
    }

    static Integer mesDe(LocalDate d, int ano) {
        return d != null && d.getYear() == ano ? d.getMonthValue() - 1 : null;
    }

    static Object[] contasReceberFechamento(Map<String, Object> p, Map<String, Object> data, String visao, int ano, int mes) {
        LocalDate ref = U.fimMes(ano, mes);
        double total = 0;
        for (String t : U.lista("instalacao", "manutencao")) {
            for (Map<String, Object> r : U.lm(data.get(t))) {
                if (!inVisao(r, visao, p, null) || Py.num(r.get("venda_valor")) < 0) continue;
                Object[] bx = Dre.baixa(data, t, r.get("id"));
                total += Py.num(r.get("venda_valor")) - Py.num(r.get("entrada")) - Py.num(r.get("final")) - (bx != null ? (double) bx[0] : 0.0);
            }
        }
        double late = 0;
        for (Map<String, Object> r : U.lm(data.get("continua"))) {
            if (!inVisao(r, visao, p, "continua")) continue;
            if (Py.s(r.get("status")).strip().toUpperCase().equals("PAGO")) continue;
            LocalDate venc = Py.parseDate(r.get("vencimento"));
            if (venc == null || venc.isAfter(ref)) continue;
            double v = Py.num(r.get("venda_valor"));
            total += v;
            if (ChronoUnit.DAYS.between(venc, ref) > 30) late += v;
        }
        return new Object[] {total, late};
    }

    /** contas_titulos.resumo_receber (função pura do Financeiro, copiada aqui). */
    static Map<String, Object> resumoReceber(List<Map<String, Object>> itens, String visao, LocalDate hoje, int diasInad, int diasPdd) {
        if (hoje == null) hoje = LocalDate.now();
        double total = 0, vencido = 0, inad = 0, pdd = 0, semData = 0;
        for (Map<String, Object> i : itens) {
            if (!"receber".equals(i.get("tipo")) || "Baixado".equals(i.get("status"))) continue;
            if (!visao.equals("TOTAL") && !visao.equals(i.get("empresa"))) continue;
            double v = Py.num(i.get("valor"));
            total += v;
            LocalDate d = Py.parseDate(i.get("data_efetiva"));
            if (d == null) {
                semData += v;
                continue;
            }
            long atraso = ChronoUnit.DAYS.between(d, hoje);
            if (atraso > 0) vencido += v;
            if (atraso > diasInad) inad += v;
            if (atraso > diasPdd) pdd += v;
        }
        return Py.map("total", Py.round(total, 2), "vencido", Py.round(vencido, 2), "inadimplencia", Py.round(inad, 2), "pdd", Py.round(pdd, 2),
                "sem_data", Py.round(semData, 2), "dias_inad", (long) diasInad, "dias_pdd", (long) diasPdd);
    }

    static List<Map<String, Object>> itensContas(Conexao con, LocalDate hoje) {
        return U.lm(Ganchos.contasItens.apply(con, hoje).get("itens"));
    }

    public static Map<String, Object> computeKpis(Conexao con, String visao0, Object ano0, Dre.Carga loaded, Map<String, Object> dreResult) {
        Dre.Carga c = loaded != null ? loaded : Dre.loadAll(con);
        Map<String, Object> p = c.p(), data = c.data();
        String visao = (visao0 == null || visao0.isEmpty() ? "TOTAL" : visao0).toUpperCase();
        int ano = (int) Py.toInt(Py.or(ano0, p.get("ano")));
        Map<String, Object> D = dreResult != null ? dreResult : Dre.compute(null, visao, (long) ano, c);
        Map<String, double[]> S = Dre.series(D);
        Map<Integer, double[]> lines = Dre.contas(D);

        long[] entregues = new long[12], contratos = new long[12], entreguesMan = new long[12];
        double[] bookings = new double[12], financ = new double[12], backlog = new double[12];
        for (Map<String, Object> r : U.lm(data.get("instalacao"))) {
            if (!inVisao(r, visao, p, null)) continue;
            LocalDate d = Py.parseDate(r.get("data_conclusao"));
            Integer m = mesDe(d, ano);
            if (m != null) entregues[m]++;
            LocalDate i = Py.parseDate(r.get("inicio"));
            m = mesDe(i, ano);
            if (m != null) {
                double v = Py.num(r.get("venda_valor"));
                bookings[m] += v;
                contratos[m]++;
                if (Py.s(r.get("mod_pagto")).strip().toUpperCase().startsWith("FIN")) financ[m] += v;
            }
            for (int mm = 0; mm < 12; mm++) {
                LocalDate ref = U.fimMes(ano, mm + 1);
                if (i != null && !i.isAfter(ref) && (d == null || d.isAfter(ref))) backlog[mm] += Py.num(r.get("venda_valor"));
            }
        }
        for (Map<String, Object> r : U.lm(data.get("manutencao"))) {
            if (!inVisao(r, visao, p, null)) continue;
            Integer m = mesDe(Py.parseDate(r.get("data_conclusao")), ano);
            if (m != null) entreguesMan[m]++;
            m = mesDe(Py.parseDate(r.get("data")), ano);
            if (m != null) {
                bookings[m] += Py.num(r.get("venda_valor"));
                contratos[m]++;
            }
        }
        List<Object> leads = U.nulos12(), props = U.nulos12(), ent = U.nulos12(), saiOp = U.nulos12();
        for (Map<String, Object> r : U.lm(data.get("operacional"))) {
            if (U.i0(r.get("ano")) != ano) continue;
            int m = U.i0(r.get("mes")) - 1;
            if (0 <= m && m < 12) {
                leads.set(m, r.get("leads"));
                props.set(m, r.get("propostas"));
                ent.set(m, r.get("estoque_entradas"));
                saiOp.set(m, r.get("estoque_saidas"));
            }
        }
        List<Object> saldo = dmSeries(data, ano, "estoque_saldo", visao);
        List<Object> sai = dmSeries(data, ano, "estoque_saidas", visao);
        boolean temOp = false;
        for (int m = 0; m < 12; m++) if (ent.get(m) != null || saiOp.get(m) != null) temOp = true;
        if (saldo.stream().allMatch(v -> v == null) && temOp) {
            double run = Py.num(p.get("estoque_inicial"));
            for (int m = 0; m < 12; m++) {
                if (ent.get(m) == null && saiOp.get(m) == null) continue;
                run += Py.num(ent.get(m)) - Py.num(saiOp.get(m));
                saldo.set(m, run);
            }
            sai = new ArrayList<>();
            for (int m = 0; m < 12; m++) sai.add(Py.truthy(saiOp.get(m)) ? saiOp.get(m) : null);
        }
        List<Object> compras = dmSeries(data, ano, "estoque_entradas", visao);
        if (compras.stream().allMatch(v -> v == null) && ent.stream().anyMatch(v -> v != null)) {
            compras = new ArrayList<>();
            for (int m = 0; m < 12; m++) compras.add(Py.truthy(ent.get(m)) ? ent.get(m) : null);
        }
        List<Object> headcount = dmSeries(data, ano, "headcount", visao);
        double colabPadrao = Py.num(p.get("colaboradores"));
        if (headcount.stream().allMatch(v -> v == null) && colabPadrao != 0 && visao.equals("TOTAL")) {
            headcount = new ArrayList<>();
            for (int m = 0; m < 12; m++) headcount.add(colabPadrao);
        }
        int mesF0 = (int) Py.toInt(p.get("mes_fechamento"));
        List<Object> cr = U.nulos12(), venc30 = U.nulos12(), pddV = U.nulos12(), cp = U.nulos12();
        Map<String, Object> rec = null;
        if (1 <= mesF0 && mesF0 <= 12) {
            if (con != null) {
                List<Map<String, Object>> its = itensContas(con, null);
                rec = resumoReceber(its, visao, null, Py.truthy(p.get("inadimplencia_dias")) ? (int) Py.toInt(p.get("inadimplencia_dias")) : 30,
                        Py.truthy(p.get("pdd_dias")) ? (int) Py.toInt(p.get("pdd_dias")) : 90);
                cr.set(mesF0 - 1, rec.get("total"));
                venc30.set(mesF0 - 1, rec.get("inadimplencia"));
                pddV.set(mesF0 - 1, rec.get("pdd"));
                double s = 0;
                for (Map<String, Object> i : its) {
                    if ("pagar".equals(i.get("tipo")) && !"Baixado".equals(i.get("status")) && (visao.equals("TOTAL") || visao.equals(i.get("empresa")))) s += Py.num(i.get("valor"));
                }
                cp.set(mesF0 - 1, Py.round(s, 2));
            } else {
                Object[] x = contasReceberFechamento(p, data, visao, ano, mesF0);
                cr.set(mesF0 - 1, x[0]);
                venc30.set(mesF0 - 1, x[1]);
            }
        }
        double[] rb = S.get("rb"), rl = S.get("rl");
        double mm = Py.num(p.get("margem_minima"));
        List<Object> mc = new ArrayList<>(), pe = new ArrayList<>();
        for (int m = 0; m < 12; m++) {
            mc.add(mm > 0 ? (Object) mm : null);
            double f = S.get("fixos")[m];
            pe.add(mm > 0 && f != 0 ? Py.safeDiv(f, mm) : null);
        }
        double[] cacNum = new double[12];
        for (int m = 0; m < 12; m++) cacNum[m] = lines.get(28)[m] + lines.get(29)[m] + lines.get(30)[m];
        List<Object> growth = new ArrayList<>();
        growth.add(null);
        for (int m = 1; m < 12; m++) growth.add(rl[m - 1] != 0 ? Py.safeDiv(rl[m] - rl[m - 1], rl[m - 1]) : null);

        Map<String, List<Object>> K = new LinkedHashMap<>();
        K.put("receita_bruta", new ArrayList<>(U.l(rb)));
        K.put("receita_liquida", new ArrayList<>(U.l(rl)));
        K.put("crescimento_rl", growth);
        K.put("margem_bruta", ratio(S.get("lb"), rl));
        K.put("ebitda", new ArrayList<>(U.l(S.get("ebitda"))));
        K.put("margem_ebitda", ratio(S.get("ebitda"), rl));
        K.put("lucro_liquido", new ArrayList<>(U.l(S.get("ll"))));
        K.put("margem_liquida", ratio(S.get("ll"), rl));
        K.put("cmv_rl", ratio(S.get("cmv"), rl));
        K.put("comercial_rl", ratio(S.get("com"), rl));
        K.put("adm_rl", ratio(S.get("adm"), rl));
        K.put("margem_contribuicao", mc);
        K.put("custos_fixos", new ArrayList<>(U.l(S.get("fixos"))));
        K.put("ponto_equilibrio", pe);
        List<Object> ms = new ArrayList<>(), tm = new ArrayList<>(), rc = new ArrayList<>(), tv = new ArrayList<>(), cvp = new ArrayList<>(), cvc = new ArrayList<>(),
                cac = new ArrayList<>(), fp = new ArrayList<>(), giro = new ArrayList<>(), cob = new ArrayList<>(), dso = new ArrayList<>(), inad = new ArrayList<>();
        for (int m = 0; m < 12; m++) {
            ms.add(pe.get(m) != null ? Py.safeDiv(rb[m] - (double) pe.get(m), rb[m]) : null);
            tm.add(Py.safeDiv(lines.get(1)[m], (double) entregues[m]));
            rc.add(sd(rb[m], headcount.get(m)));
            tv.add(Py.safeDiv(bookings[m], (double) contratos[m]));
            cvp.add(Py.truthy(leads.get(m)) && props.get(m) != null ? sd(props.get(m), leads.get(m)) : null);
            cvc.add(Py.truthy(props.get(m)) && contratos[m] != 0 ? sd(contratos[m], props.get(m)) : null);
            cac.add(Py.safeDiv(cacNum[m], (double) contratos[m]));
            fp.add(Py.safeDiv(financ[m], bookings[m]));
            boolean ss = Py.truthy(saldo.get(m)) && Py.truthy(sai.get(m));
            giro.add(ss ? sd(sai.get(m), saldo.get(m)) : null);
            cob.add(ss ? sd(saldo.get(m), sai.get(m)) * 30 : null);
            dso.add(cr.get(m) != null && rb[m] != 0 ? sd(cr.get(m), rb[m]) * 30 : null);
            inad.add(Py.truthy(cr.get(m)) ? sd(venc30.get(m), cr.get(m)) : null);
        }
        K.put("margem_seguranca", ms);
        K.put("ticket_medio", tm);
        K.put("receita_colaborador", rc);
        K.put("bookings", new ArrayList<>(U.l(bookings)));
        K.put("backlog", new ArrayList<>(U.l(backlog)));
        K.put("leads", leads);
        K.put("propostas", props);
        K.put("ticket_venda", tv);
        K.put("conv_proposta", cvp);
        K.put("conv_contrato", cvc);
        K.put("compras_estoque", compras);
        K.put("contas_pagar", cp);
        K.put("cac", cac);
        K.put("financiadas_pct", fp);
        K.put("saldo_estoque", saldo);
        K.put("giro_estoque", giro);
        K.put("cobertura_estoque", cob);
        K.put("contas_receber", cr);
        K.put("dso", dso);
        K.put("inadimplencia", inad);
        K.put("pdd_pct", ratio(lines.get(33), rb));
        K.put("resultado_fin_rl", ratio(S.get("fin"), rl));
        if (rec != null && 1 <= mesF0 && mesF0 <= 12) K.get("pdd_pct").set(mesF0 - 1, sd(pddV.get(mesF0 - 1), rb[mesF0 - 1]));

        int mesF = (int) Py.toInt(p.get("mes_fechamento"));
        java.util.function.Function<List<Object>, Object> last = a -> {
            for (int m = Math.min(mesF, 12) - 1; m >= 0; m--) if (a.get(m) != null) return a.get(m);
            return null;
        };
        double tRl = U.soma(rl);
        Map<String, Object> acum = new LinkedHashMap<>();
        acum.put("receita_bruta", U.soma(rb));
        acum.put("receita_liquida", tRl);
        acum.put("crescimento_rl", null);
        acum.put("margem_bruta", Py.safeDiv(U.soma(S.get("lb")), tRl));
        acum.put("ebitda", U.soma(S.get("ebitda")));
        acum.put("margem_ebitda", Py.safeDiv(U.soma(S.get("ebitda")), tRl));
        acum.put("lucro_liquido", U.soma(S.get("ll")));
        acum.put("margem_liquida", Py.safeDiv(U.soma(S.get("ll")), tRl));
        acum.put("cmv_rl", Py.safeDiv(U.soma(S.get("cmv")), tRl));
        acum.put("comercial_rl", Py.safeDiv(U.soma(S.get("com")), tRl));
        acum.put("adm_rl", Py.safeDiv(U.soma(S.get("adm")), tRl));
        acum.put("margem_contribuicao", mm > 0 ? (Object) mm : null);
        acum.put("custos_fixos", U.soma(S.get("fixos")));
        acum.put("ponto_equilibrio", null);
        acum.put("margem_seguranca", null);
        long tEnt = 0, tCont = 0;
        for (int m = 0; m < 12; m++) {
            tEnt += entregues[m];
            tCont += contratos[m];
        }
        acum.put("ticket_medio", Py.safeDiv(U.soma(lines.get(1)), (double) tEnt));
        acum.put("receita_colaborador", null);
        acum.put("bookings", U.soma(bookings));
        acum.put("backlog", last.apply(K.get("backlog")));
        Number tLeads = U.tsoma(leads), tProps = U.tsoma(props);
        acum.put("leads", tLeads);
        acum.put("propostas", tProps);
        acum.put("cac", Py.safeDiv(U.soma(cacNum), (double) tCont));
        acum.put("financiadas_pct", Py.safeDiv(U.soma(financ), U.soma(bookings)));
        acum.put("ticket_venda", Py.safeDiv(U.soma(bookings), (double) tCont));
        acum.put("conv_proposta", tLeads.doubleValue() != 0 ? Py.safeDiv(tProps.doubleValue(), tLeads.doubleValue()) : null);
        acum.put("conv_contrato", tProps.doubleValue() != 0 ? Py.safeDiv((double) tCont, tProps.doubleValue()) : null);
        Number tCompras = U.tsoma(compras);
        acum.put("compras_estoque", tCompras.doubleValue() != 0 ? tCompras : null);
        acum.put("contas_pagar", last.apply(cp));
        acum.put("saldo_estoque", last.apply(saldo));
        acum.put("giro_estoque", null);
        acum.put("cobertura_estoque", null);
        acum.put("contas_receber", last.apply(cr));
        acum.put("dso", null);
        acum.put("inadimplencia", null);
        acum.put("pdd_pct", Py.safeDiv(U.soma(lines.get(33)), U.soma(rb)));
        acum.put("resultado_fin_rl", Py.safeDiv(U.soma(S.get("fin")), tRl));
        if (mm > 0 && U.soma(S.get("fixos")) != 0) acum.put("ponto_equilibrio", U.soma(S.get("fixos")) / mm);
        Map<String, Map<String, Object>> metas = new LinkedHashMap<>();
        if (con != null) for (Row r : con.execute("SELECT * FROM kpi_metas")) metas.put(Py.str(r.get("chave")), r.dict());
        List<Object> itens = new ArrayList<>();
        for (String[] k : KPI_DEF) {
            Map<String, Object> mr = metas.getOrDefault(k[0], Map.of());
            Object meta = mr.get("meta");
            Object direcao = Py.or(mr.get("direcao"), "maior");
            Object val = 1 <= mesF && mesF <= 12 ? K.get(k[0]).get(mesF - 1) : null;
            String status = "";
            if (meta != null && val != null) {
                double v = Py.num(val), mt = Py.num(meta);
                boolean ok = "maior".equals(direcao) ? v >= mt : v <= mt;
                if (ok) status = "OK";
                else {
                    double gap = mt != 0 ? Math.abs(v - mt) / Math.abs(mt) : 1;
                    status = gap <= 0.10 ? "Atenção" : "Fora da meta";
                }
            }
            itens.add(Py.map("chave", k[0], "nome", k[1], "unidade", k[2], "grupo", k[3], "valores", K.get(k[0]), "acum", acum.get(k[0]),
                    "fechamento", val, "meta", meta, "direcao", direcao, "status", status));
        }
        return Py.map("visao", visao, "ano", (long) ano, "itens", itens, "notas", NOTAS, "mes_fechamento", (long) mesF,
                "extras", Py.map("entregues", lst(entregues), "entregues_manutencao", lst(entreguesMan), "contratos", lst(contratos), "receber", rec));
    }

    static List<Long> lst(long[] a) {
        List<Long> o = new ArrayList<>();
        for (long x : a) o.add(x);
        return o;
    }

    static Object[] semNfAte(Map<String, Object> p, Map<String, Object> data, String visao, LocalDate ref) {
        long qtd = 0;
        double valor = 0;
        for (String t : U.lista("instalacao", "manutencao")) {
            for (Map<String, Object> r : U.lm(data.get(t))) {
                if (!inVisao(r, visao, p, null)) continue;
                LocalDate d = Py.parseDate(r.get("data_conclusao"));
                if (d == null || d.isAfter(ref)) continue;
                if (!Py.s(r.get("status_nf")).strip().toUpperCase().equals("NÃO EMITIDA")) continue;
                qtd++;
                valor += Py.num(r.get("venda_valor"));
            }
        }
        return new Object[] {qtd, valor};
    }

    static Object[] aFaturar(Map<String, Object> p, Map<String, Object> data, String visao) {
        long qtd = 0;
        double valor = 0;
        for (String t : U.lista("instalacao", "manutencao")) {
            for (Map<String, Object> r : U.lm(data.get(t))) {
                if (!inVisao(r, visao, p, null) || Py.parseDate(r.get("data_conclusao")) != null) continue;
                double v = Py.num(r.get("venda_valor"));
                if (v > 0) {
                    qtd++;
                    valor += v;
                }
            }
        }
        return new Object[] {qtd, Py.round(valor, 2)};
    }

    @SuppressWarnings("unchecked")
    public static Map<String, Object> resumo(Conexao con, String visao0, Object ano0) {
        Dre.Carga loaded = Dre.loadAll(con);
        Map<String, Object> p = loaded.p(), data = loaded.data();
        String visao = (visao0 == null || visao0.isEmpty() ? "TOTAL" : visao0).toUpperCase();
        int ano = (int) Py.toInt(Py.or(ano0, p.get("ano")));
        Map<String, Object> D = Dre.compute(null, visao, (long) ano, loaded);
        Map<String, Object> K = computeKpis(con, visao, (long) ano, loaded, D);
        Map<String, double[]> S = Dre.series(D);
        int m0 = (int) Py.toInt(p.get("mes_fechamento")) - 1;
        int m = U.idx(m0, 12);
        Map<String, Map<String, Object>> kp = new LinkedHashMap<>();
        for (Map<String, Object> i : U.lm(K.get("itens"))) kp.put((String) i.get("chave"), i);
        Object caixaInf = 0 <= m0 && m0 < 12 ? dmSeries(data, ano, "caixa_saldo", visao).get(m0) : null;
        double caixaExtrato = saldoCaixa(con, visao);
        Object[] snf = semNfAte(p, data, visao, U.fimMes(ano, m0 + 1));
        Object[] fat = aFaturar(p, data, visao);
        List<Map<String, Object>> itsR = new ArrayList<>();
        for (Map<String, Object> i : itensContas(con, null)) if ("receber".equals(i.get("tipo")) && (visao.equals("TOTAL") || visao.equals(i.get("empresa")))) itsR.add(i);
        java.util.function.Function<String, Double> somaSt = st -> {
            double s = 0;
            for (Map<String, Object> i : itsR) if (st.equals(i.get("status"))) s += Py.num(i.get("valor"));
            return Py.round(s, 2);
        };
        Map<String, Object> recAv = Py.map("a_vencer", somaSt.apply("Em aberto"), "vencido", somaSt.apply("Vencido"), "sem_previsao", somaSt.apply("Sem previsão"));
        Map<String, Object> cards = Py.map("receita_bruta", S.get("rb")[m], "receita_liquida", S.get("rl")[m], "lucro_bruto", S.get("lb")[m],
                "ebitda", S.get("ebitda")[m], "lucro_liquido", S.get("ll")[m], "margem_bruta", Py.asList(kp.get("margem_bruta").get("valores")).get(m),
                "ponto_equilibrio", Py.asList(kp.get("ponto_equilibrio").get("valores")).get(m), "custos_operacionais", S.get("fixos")[m],
                "contas_receber", recAv.get("a_vencer"), "saldo_caixa", caixaInf != null ? caixaInf : (Object) caixaExtrato);
        Map<String, Object> ex = U.m(K.get("extras"));
        long obrasInst = (long) ((List<Object>) ex.get("entregues")).get(m), obrasMan = (long) ((List<Object>) ex.get("entregues_manutencao")).get(m);
        long obras = obrasInst + obrasMan;
        double cmvMes = S.get("cmv")[m];
        Map<Integer, double[]> lin = Dre.contas(D);
        double recProj = lin.get(1)[m] + lin.get(2)[m];
        cards.put("cmv_medio", Py.safeDiv(cmvMes, (double) obras));
        cards.put("cmv_medio_pct", Py.safeDiv(cmvMes, recProj));
        Map<String, Object> acum = Py.map("receita_bruta", U.soma(S.get("rb")), "receita_liquida", U.soma(S.get("rl")), "lucro_bruto", U.soma(S.get("lb")),
                "ebitda", U.soma(S.get("ebitda")), "lucro_liquido", U.soma(S.get("ll")), "margem_bruta", kp.get("margem_bruta").get("acum"),
                "custos_operacionais", U.soma(S.get("fixos")));
        List<Object> mensal = new ArrayList<>();
        for (int i = 0; i < 12; i++) {
            mensal.add(Py.map("mes", Py.MESES[i], "receita_liquida", S.get("rl")[i], "ebitda", S.get("ebitda")[i], "lucro_liquido", S.get("ll")[i],
                    "margem_bruta", Py.safeDiv(S.get("lb")[i], S.get("rl")[i]), "margem_ebitda", Py.safeDiv(S.get("ebitda")[i], S.get("rl")[i]),
                    "vendas_contratadas", Py.asList(kp.get("bookings").get("valores")).get(i),
                    "obras_concluidas", (long) ((List<Object>) ex.get("entregues")).get(i) + (long) ((List<Object>) ex.get("entregues_manutencao")).get(i)));
        }
        return Py.map("visao", visao, "ano", (long) ano, "mes_fechamento", (long) (m0 + 1), "mes_nome", Py.MESES_LONGOS[m], "cards", cards, "acum", acum,
                "mensal", mensal, "caixa_origem", caixaInf != null ? "informado" : "extratos", "vendas_mes", Py.asList(kp.get("bookings").get("valores")).get(m),
                "obras_mes", obras, "obras_mes_instalacao", obrasInst, "obras_mes_manutencao", obrasMan, "sem_nf_qtd", snf[0], "sem_nf_valor", snf[1],
                "a_faturar_qtd", fat[0], "a_faturar_valor", fat[1], "receber_detalhe", recAv, "avisos", D.get("avisos"));
    }

    // ------------------------------------------------------------------ caixa
    /** banco_base.saldo_exposto: só conta corrente entra nos totais (função pura copiada do Banco). */
    static boolean saldoExposto(Object tipo) {
        return Py.s(tipo).strip().toLowerCase().startsWith("conta corrente");
    }

    /** banco_base.ids_expostas (copiada do Banco). */
    static Set<Object> idsExpostas(Conexao con) {
        Set<Object> out = new java.util.HashSet<>();
        for (Row r : con.execute("SELECT id, tipo FROM contas_fin")) if (saldoExposto(r.get("tipo"))) out.add(r.get("id"));
        if (out.isEmpty()) out.add(-1L);
        return out;
    }

    static double saldoInicial(Map<String, Object> p, String visao, Conexao con) {
        if (con != null) {
            Map<String, Double> tot = new LinkedHashMap<>();
            tot.put("ILUMINAR", 0.0);
            tot.put("LUMERIS", 0.0);
            for (Row r : con.execute("SELECT empresa, tipo, saldo_inicial FROM contas_fin WHERE ativa=1")) {
                String e = Py.s(r.get("empresa"));
                if (tot.containsKey(e) && saldoExposto(r.get("tipo"))) tot.put(e, tot.get(e) + Py.num(r.get("saldo_inicial")));
            }
            if (tot.get("ILUMINAR") != 0 || tot.get("LUMERIS") != 0) {
                return visao.equals("TOTAL") ? tot.get("ILUMINAR") + tot.get("LUMERIS") : tot.getOrDefault(visao, 0.0);
            }
        }
        double ilu = Py.num(p.get("saldo_inicial_iluminar")), lum = Py.num(p.get("saldo_inicial_lumeris"));
        if (ilu == 0 && lum == 0) return visao.equals("TOTAL") ? Py.num(p.get("saldo_inicial_caixa")) : 0.0;
        return visao.equals("TOTAL") ? ilu + lum : (visao.equals("ILUMINAR") ? ilu : lum);
    }

    public static double saldoCaixa(Conexao con, String visao) {
        Map<String, Object> p = Params.get(con);
        Set<Object> correntes = idsExpostas(con);
        double mov = 0;
        for (Map<String, Object> e : Ganchos.extratoUnificado.apply(con, true)) {
            if (!correntes.contains(e.get("conta_id"))) continue;
            if (e.get("valor") instanceof Number n && !(e.get("valor") instanceof Boolean) && (visao.equals("TOTAL") || visao.equals(e.get("banco")))) mov += n.doubleValue();
        }
        double extra = 0;
        for (Map<String, Object> b : Ganchos.baixasSemExtrato.apply(con)) {
            if (correntes.contains(b.get("conta_id")) && (visao.equals("TOTAL") || visao.equals(b.get("empresa")))) extra += Py.num(b.get("valor"));
        }
        return saldoInicial(p, visao, con) + mov + extra;
    }

    public static Map<String, Object> fluxoCaixa(Conexao con, int horizonte, String visao0) {
        String visao = (visao0 == null || visao0.isEmpty() ? "TOTAL" : visao0).toUpperCase();
        Map<String, Object> p = Params.get(con);
        LocalDate hoje = LocalDate.now();
        Set<Object> correntes = idsExpostas(con);
        List<Map<String, Object>> ext = new ArrayList<>();
        for (Map<String, Object> e : Ganchos.extratoUnificado.apply(con, true)) {
            if (correntes.contains(e.get("conta_id")) && (visao.equals("TOTAL") || visao.equals(e.get("banco")))) ext.add(e);
        }
        TreeMap<String, Map<String, Object>> realizado = new TreeMap<>();
        for (Map<String, Object> e : ext) {
            LocalDate d = Py.parseDate(e.get("data"));
            if (d == null || !(e.get("valor") instanceof Number) || e.get("valor") instanceof Boolean) continue;
            String k = d.toString().substring(0, 7);
            Map<String, Object> r = realizado.computeIfAbsent(k, x -> Py.map("mes", x, "entradas", 0.0, "saidas", 0.0));
            double v = Py.num(e.get("valor"));
            if (v >= 0) r.put("entradas", (double) r.get("entradas") + v);
            else r.put("saidas", (double) r.get("saidas") - v);
        }
        double saldo = saldoInicial(p, visao, con);
        for (Map<String, Object> b : Ganchos.baixasSemExtrato.apply(con)) {
            if (correntes.contains(b.get("conta_id")) && (visao.equals("TOTAL") || visao.equals(b.get("empresa")))) saldo += Py.num(b.get("valor"));
        }
        List<Map<String, Object>> meses = new ArrayList<>();
        for (Map<String, Object> r : realizado.values()) {
            saldo += (double) r.get("entradas") - (double) r.get("saidas");
            r.put("saldo_final", saldo);
            meses.add(r);
        }
        double saldoAtual = saldo;
        LocalDate fim = hoje.plusDays(horizonte);
        List<Map<String, Object>> itens = new ArrayList<>();
        for (Map<String, Object> i : itensContas(con, hoje)) if (visao.equals("TOTAL") || visao.equals(i.get("empresa"))) itens.add(i);
        List<Map<String, Object>> comData = new ArrayList<>(), semData = new ArrayList<>();
        for (Map<String, Object> i : itens) {
            if ("Baixado".equals(i.get("status")) || Py.truthy(i.get("conciliado"))) continue;
            LocalDate d = Py.parseDate(i.get("data_efetiva"));
            Map<String, Object> x = new LinkedHashMap<>(i);
            x.put("_d", d);
            x.put("valor_sinal", "receber".equals(i.get("tipo")) ? Py.num(i.get("valor")) : -Py.num(i.get("valor")));
            (d != null ? comData : semData).add(x);
        }
        List<Map<String, Object>> atrasados = new ArrayList<>(), foraPeriodo = new ArrayList<>(), futuros = new ArrayList<>();
        for (Map<String, Object> i : comData) {
            LocalDate d = (LocalDate) i.get("_d");
            if (!d.isBefore(hoje)) {
                if (!d.isAfter(fim)) futuros.add(i);
            } else if (U.em(i.get("origem"), ContasBase.ORIGENS_PROJETO)) atrasados.add(i);
            else if ("Atrasado / não localizado".equals(i.get("status_conciliacao"))) atrasados.add(i);
            else foraPeriodo.add(i);
        }
        java.util.function.ToDoubleFunction<Map<String, Object>> sinal = l -> Py.num(l.get("valor_sinal"));
        double atrasTotal = 0;
        for (Map<String, Object> l : atrasados) atrasTotal += sinal.applyAsDouble(l);
        List<Map<String, Object>> semanas = new ArrayList<>();
        double acc = saldoAtual;
        for (int w = 0; w < (horizonte + 6) / 7; w++) {
            LocalDate ini = hoje.plusDays(7L * w), fimw = ini.plusDays(6);
            double en = 0, sa = 0;
            for (Map<String, Object> l : futuros) {
                LocalDate d = (LocalDate) l.get("_d");
                if (d.isBefore(ini) || d.isAfter(fimw)) continue;
                double s = sinal.applyAsDouble(l);
                if (s > 0) en += s;
                if (s < 0) sa -= s;
            }
            if (w == 0) {
                for (Map<String, Object> l : atrasados) {
                    double s = sinal.applyAsDouble(l);
                    if (s > 0) en += s;
                    if (s < 0) sa -= s;
                }
            }
            acc += en - sa;
            semanas.add(Py.map("inicio", ini.toString(), "fim", fimw.toString(), "entradas", en, "saidas", sa, "saldo", acc));
        }
        Map<String, Object> menor = null;
        for (Map<String, Object> s : semanas) if (menor == null || Py.num(s.get("saldo")) < Py.num(menor.get("saldo"))) menor = s;
        List<Map<String, Object>> ult3 = meses.subList(Math.max(0, meses.size() - 3), meses.size());
        Double saidaMedia = null, entMedia = null, burn = null, runway = null;
        if (!ult3.isEmpty()) {
            double s = 0, e = 0;
            for (Map<String, Object> m : ult3) {
                s += (double) m.get("saidas");
                e += (double) m.get("entradas");
            }
            saidaMedia = s / ult3.size();
            entMedia = e / ult3.size();
            burn = saidaMedia - entMedia;
        }
        if (burn != null && burn > 0 && saldoAtual > 0) runway = saldoAtual / burn;
        double recDat = 0, cliSem = 0, pagSem = 0, foraTot = 0, prevE = 0, prevS = 0;
        for (Map<String, Object> i : comData) {
            if ("receber".equals(i.get("tipo")) && U.em(i.get("origem"), ContasBase.ORIGENS_PROJETO) && !((LocalDate) i.get("_d")).isAfter(fim)) recDat += Py.num(i.get("valor"));
        }
        for (Map<String, Object> i : semData) {
            if ("receber".equals(i.get("tipo")) && U.em(i.get("origem"), ContasBase.ORIGENS_PROJETO)) cliSem += Py.num(i.get("valor"));
            if ("pagar".equals(i.get("tipo"))) pagSem += Py.num(i.get("valor"));
        }
        for (Map<String, Object> l : foraPeriodo) foraTot += sinal.applyAsDouble(l);
        for (Map<String, Object> l : futuros) {
            double s = sinal.applyAsDouble(l);
            if (s > 0) prevE += s;
            if (s < 0) prevS += s;
        }
        long dup = 0;
        for (Map<String, Object> i : itens) if (Py.truthy(i.get("possivel_duplicado"))) dup++;
        return Py.map("hoje", hoje.toString(), "visao", visao, "saldo_atual", saldoAtual, "meses", meses, "semanas", semanas,
                "menor_saldo", menor, "atrasados_total", atrasTotal, "atrasados_qtd", (long) atrasados.size(),
                "saida_media_3m", saidaMedia, "entrada_media_3m", entMedia, "burn_liquido", burn, "runway_meses", runway, "horizonte_dias", (long) horizonte,
                "tem_extrato", !ext.isEmpty(), "clientes_incluidos", Py.round(recDat, 2), "clientes_sem_previsao", Py.round(cliSem, 2),
                "pagar_sem_previsao", Py.round(pagSem, 2), "fora_periodo_qtd", (long) foraPeriodo.size(), "fora_periodo_total", Py.round(foraTot, 2),
                "possiveis_duplicados", dup, "previsto_entradas", Py.round(prevE, 2), "previsto_saidas", Py.round(-prevS, 2));
    }
}
