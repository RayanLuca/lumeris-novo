package br.com.lumeris.erp.pessoas;

import static br.com.lumeris.erp.pessoas.PessoasBase.m;
import static br.com.lumeris.erp.pessoas.PessoasBase.mm;
import static br.com.lumeris.erp.pessoas.PessoasBase.n;
import static br.com.lumeris.erp.pessoas.PessoasBase.r2;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Params;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;

/**
 * pessoas_folha.py: contagem do mês de cada pessoa, calculadora (CLT, cooperado, estagiário), folha do mês com os ajustes,
 * rateio do custo de mão de obra nos projetos. Porte cálculo por cálculo, sem mudar nenhuma regra (salário ÷ 220 para
 * todos, extra +50% em dia útil/sábado e +100% em domingo/feriado, falta = salário ÷ 30, DSR, INSS/IRRF 2026…).
 */
public final class PessoasFolha {
    private PessoasFolha() {}

    /** (horas normais, extras 50%, extras 100%, horas de atraso descontadas) de um dia. */
    static double[] horasDia(String sit, String tipoDia, double extra, PessoasBase.Regras rg, double atraso) {
        if (!PessoasBase.TRABALHO.contains(sit)) return new double[]{0.0, 0.0, 0.0, 0.0};
        double h = sit.equals("P") ? rg.jornada : rg.meio;
        if (tipoDia.equals("sabado")) return new double[]{0.0, Math.max(h - atraso, 0.0) + extra, 0.0, 0.0};
        if (tipoDia.equals("domingo")) return new double[]{0.0, 0.0, Math.max(h - atraso, 0.0) + extra, 0.0};
        double at = Math.min(atraso, h);
        return new double[]{h - at, extra, 0.0, at};
    }

    /** 'domingo' (domingo ou feriado), 'sabado' ou 'util'. */
    static String tipoDia(String d, Set<String> fer) {
        int w = PessoasBase.wd(LocalDate.parse(d));
        return w == 6 || fer.contains(d) ? "domingo" : w == 5 ? "sabado" : "util";
    }

    static Set<String> feriadosSet(Conexao con) {
        Set<String> fer = new HashSet<>();
        for (Row r : con.execute("SELECT data FROM feriados")) fer.add(Py.str(r.get("data")));
        return fer;
    }

    /** _contagem: dias, faltas, horas normais e extras de uma pessoa no mês. "por_dia" = {data: [hn, h50, h100]}. */
    public static Map<String, Object> contagem(Conexao con, Map<String, Object> f, int ano, int mes, Set<String> fer, PessoasBase.Regras rg) {
        String ini = ano + "-" + mm(mes) + "-01", fim = ano + "-" + mm(mes) + "-31";
        Map<String, Object[]> marc = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT data, situacao, horas_extra, atraso_min FROM presenca WHERE func_id=? AND data BETWEEN ? AND ?", f.get("id"), ini, fim)) {
            marc.put(Py.str(r.get("data")), new Object[]{r.get("situacao"), Py.num(r.get("horas_extra")), PessoasBase.atrasoHoras(r.get("atraso_min"), rg)});
        }
        List<LocalDate> dias = new ArrayList<>();
        for (LocalDate d : PessoasBase.dias(ano, mes)) if (PessoasBase.vinculado(f, d)) dias.add(d);
        List<LocalDate> uteis = new ArrayList<>();
        for (LocalDate d : dias) if (PessoasBase.wd(d) < 5 && !fer.contains(d.toString())) uteis.add(d);
        Map<String, Long> c = new HashMap<>();
        for (String k : PessoasBase.SITUACOES.keySet()) {
            long q = 0;
            for (Object[] v : marc.values()) if (k.equals(v[0])) q++;
            c.put(k, q);
        }
        Map<String, double[]> porDia = new LinkedHashMap<>();
        double atrasoTotal = 0.0, atrasoMin = 0.0;
        long diasAtraso = 0, sabados = 0, domingos = 0;
        for (Map.Entry<String, Object[]> e : marc.entrySet()) {
            String d = e.getKey(), s = Py.str(e.getValue()[0]);
            double he = (double) e.getValue()[1], at = (double) e.getValue()[2];
            String td = tipoDia(d, fer);
            double[] h = horasDia(s, td, he, rg, at);
            atrasoTotal += h[3];
            if (at != 0) {
                atrasoMin += at * 60;
                diasAtraso++;
            }
            boolean trab = PessoasBase.TRABALHO.contains(s);
            if (trab && td.equals("sabado")) sabados++;
            else if (trab && td.equals("domingo")) domingos++;
            if (h[0] != 0 || h[1] != 0 || h[2] != 0) porDia.put(d, new double[]{h[0], h[1], h[2]});
        }
        // DSR perdido: falta num dia útil tira o descanso remunerado do domingo da mesma semana (um por semana)
        Set<LocalDate> domPerdidos = new HashSet<>();
        for (Map.Entry<String, Object[]> e : marc.entrySet()) {
            LocalDate x = LocalDate.parse(e.getKey());
            if ("F".equals(e.getValue()[0]) && PessoasBase.wd(x) < 6) {
                LocalDate dom = x.plusDays(6 - PessoasBase.wd(x));
                if (dom.getMonthValue() == mes && PessoasBase.vinculado(f, dom)) domPerdidos.add(dom);
            }
        }
        int[] pr = PessoasBase.prox(ano, mes);
        List<LocalDate> uteisProx = new ArrayList<>();
        for (LocalDate d : PessoasBase.dias(pr[0], pr[1])) {
            if (PessoasBase.wd(d) < 5 && !fer.contains(d.toString()) && PessoasBase.vinculado(f, d)) uteisProx.add(d);
        }
        Set<String> feProx = feriasMarcadas(con, f.get("id"), pr[0], pr[1]), feMes = feriasMarcadas(con, f.get("id"), ano, mes);
        long dsrDias = 0;
        for (LocalDate d : PessoasBase.dias(ano, mes)) if (PessoasBase.wd(d) == 6 || fer.contains(d.toString())) dsrDias++;
        long vtProx = 0, vtMes = 0, ferPagos = 0, naoMarc = 0;
        for (LocalDate d : uteisProx) if (!feProx.contains(d.toString())) vtProx++;
        for (LocalDate d : uteis) if (!feMes.contains(d.toString())) vtMes++;
        for (LocalDate d : dias) if (PessoasBase.wd(d) < 5 && fer.contains(d.toString())) ferPagos++;
        for (LocalDate d : uteis) if (!marc.containsKey(d.toString())) naoMarc++;
        double sHn = 0, s50 = 0, s100 = 0, sx = 0;
        for (double[] x : porDia.values()) sHn += x[0];
        for (double[] x : porDia.values()) s50 += x[1];
        for (double[] x : porDia.values()) s100 += x[2];
        for (double[] x : porDia.values()) sx += x[1] + x[2];
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("dias_uteis_vt_prox", vtProx);
        out.put("dias_uteis_vt_mes", vtMes);
        out.put("dsr_dias", dsrDias);
        out.put("dsr_uteis", PessoasBase.diasNoMes(ano, mes) - dsrDias);
        out.put("dias_vinculo", (long) dias.size());
        out.put("dias_uteis", (long) uteis.size());
        out.put("dias_uteis_prox", (long) uteisProx.size());
        out.put("feriados_pagos", ferPagos);
        out.put("presentes", c.get("P") + c.get("M"));
        out.put("meio_periodo", c.get("M"));
        out.put("faltas", c.get("F"));
        out.put("atestados", c.get("A"));
        out.put("ferias", c.get("FE"));
        out.put("folgas", c.get("FO"));
        out.put("extras", sabados + domingos);
        out.put("sabados", sabados);
        out.put("domingos", domingos);
        out.put("dsr_perdidos", (long) domPerdidos.size());
        out.put("horas_normais", Py.round(sHn, 2));
        out.put("horas_extras_50", Py.round(s50, 2));
        out.put("horas_extras_100", Py.round(s100, 2));
        out.put("horas_extras", Py.round(sx, 2));
        out.put("atraso_min", Py.round(atrasoMin));
        out.put("dias_atraso", diasAtraso);
        out.put("horas_atraso", Py.round(atrasoTotal, 4));
        out.put("por_dia", porDia);
        out.put("nao_marcados", naoMarc);
        return out;
    }

    private static Set<String> feriasMarcadas(Conexao con, Object fid, int a, int m) {
        Set<String> s = new HashSet<>();
        for (Row r : con.execute("SELECT data FROM presenca WHERE func_id=? AND situacao='FE' AND data BETWEEN ? AND ?", fid,
                a + "-" + mm(m) + "-01", a + "-" + mm(m) + "-31")) s.add(Py.str(r.get(0)));
        return s;
    }

    /** _arred: centavos arredondados para cima a partir de 0,5 (como a contabilidade). */
    static double arred(double x) {
        return BigDecimal.valueOf(Py.round(x, 6)).setScale(2, RoundingMode.HALF_UP).doubleValue();
    }

    @SuppressWarnings("unchecked")
    static Map<String, double[]> porDia(Map<String, Object> cont) {
        return (Map<String, double[]>) cont.get("por_dia");
    }

    /** Ajustes da tela: valor ou null. */
    static Double aj(Map<String, Object> ajustes, String k) {
        Object v = ajustes.get(k);
        return v == null ? null : Py.num(v);
    }

    static double adiantPct(Map<String, Object> f) {
        return Py.num(f.get("adiantamento_pct") != null ? f.get("adiantamento_pct") : (Object) 40L);
    }

    /** Resultado do _clt: verbas, pagar, custo, extras, valor da hora, fonte. */
    record Clt(Map<String, Double> v, double pagar, double custo, double extras, double vh, String fonte) {}

    static Clt clt(Map<String, Object> f, Map<String, Object> cont, Map<String, Object> p, Map<String, Object> ajustes, PessoasBase.Regras rg,
                   Map<String, Object> real) {
        double s = Py.num(f.get("salario"));
        int diasMes = PessoasBase.diasNoMes((int) PessoasBase.i(cont, "_ano"), (int) PessoasBase.i(cont, "_mes"));
        long dv = PessoasBase.i(cont, "dias_vinculo");
        double fator = dv < diasMes ? Math.min(dv, 30) / 30.0 : 1.0;
        String emp = Py.normEmpresa(f.get("empresa"), "ILUMINAR");
        double inssPct = Py.num(p.get("folha_inss_" + emp.toLowerCase() + "_pct")) / 100;
        double fgtsPct = Py.num(Py.or(p.get("folha_fgts_pct"), 8L)) / 100;
        boolean prov = Py.str(p.containsKey("folha_provisoes") ? p.get("folha_provisoes") : "1").equals("1");
        double vh = s / rg.horasMes;
        double vtDia = Py.num(f.get("vt_dia"));
        Map<String, Double> v = new LinkedHashMap<>();
        v.put("vt_a_pagar", aj(ajustes, "vt") != null ? aj(ajustes, "vt") : vtDia * n(cont, "dias_uteis_vt_prox"));
        double vtUso = vtDia * n(cont, "dias_uteis_vt_mes");
        double descVtUso = Math.min(rg.vtDesconto * s, vtUso);
        Map<String, Object> mensal = real == null ? null : (Map<String, Object>) Py.asMap(real.get("mensal"));
        Map<String, Object> adiant = real == null ? null : (Map<String, Object>) Py.asMap(real.get("adiantamento"));
        if (real == null || real.get("mensal") == null) mensal = null;
        if (real == null || real.get("adiantamento") == null) adiant = null;
        double bruto, extras, baseProv;
        String fonte;
        if (mensal != null && !mensal.isEmpty()) {
            Map<String, Double> r = FolhaContabil.resumoPessoa(mensal);
            Map<String, Double> ra = adiant != null && !adiant.isEmpty() ? FolhaContabil.resumoPessoa(adiant) : new HashMap<>();
            boolean temAd = adiant != null && !adiant.isEmpty();
            extras = 0.0;
            for (Object o : Py.asList(mensal.get("rubricas"))) {
                Map<String, Object> x = Py.asMap(o);
                if ("P".equals(x.get("tipo")) && Py.str(x.get("descricao")).toUpperCase().contains("EXTRA")) extras += Py.num(x.get("valor"));
            }
            bruto = r.getOrDefault("salario", 0.0);
            double salMensal = Py.num(mensal.get("salario"));
            v.put("salario_base", salMensal != 0 ? salMensal : s);
            v.put("horas_extras", extras);
            v.put("salario_bruto", bruto);
            v.put("ferias_pagas", r.getOrDefault("ferias", 0.0));
            v.put("vale_alimentacao", r.getOrDefault("va", 0.0));
            v.put("inss_empregado", r.getOrDefault("inss", 0.0));
            v.put("irrf", Py.round(r.getOrDefault("irrf", 0.0) + ra.getOrDefault("irrf", 0.0), 2));
            v.put("contribuicao", r.getOrDefault("sindicato", 0.0));
            v.put("consignado", Py.round(r.getOrDefault("consignado", 0.0) + ra.getOrDefault("consignado", 0.0) - r.getOrDefault("consignado_estorno", 0.0), 2));
            v.put("seguro", r.getOrDefault("seguro", 0.0) + ra.getOrDefault("seguro", 0.0));
            v.put("vt_desconto", r.getOrDefault("vt", 0.0));
            Double adv;
            if (temAd) adv = ra.get("adiantamento");                     // ra.get("adiantamento"): pode faltar (None)
            else adv = Py.num(Py.or(mensal.get("salario"), s)) * adiantPct(f) / 100;
            v.put("adiantamento", adv);
            v.put("fgts", Py.num(mensal.get("valor_fgts")));
            v.put("adiantamento_liquido", temAd ? Py.num(adiant.get("liquido")) : v.get("adiantamento"));
            v.put("saldo_salario", aj(ajustes, "saldo") != null ? aj(ajustes, "saldo") : Py.num(mensal.get("liquido")));
            baseProv = bruto;
            fonte = "contabilidade";
        } else {
            boolean temAd = adiant != null && !adiant.isEmpty();
            double base = s * fator;
            long fe = cont.containsKey("ferias_dias") ? PessoasBase.i(cont, "ferias_dias") : 0;
            if (fe != 0) {
                long vinc = dv < diasMes ? Math.min(dv, 30) : 30;
                long diasSal = fe >= Math.min(dv, diasMes) ? 0 : Math.max(vinc - fe, 0);
                base = s * diasSal / 30;
                v.put("ferias_dias", (double) fe);
                v.put("dias_salario", (double) diasSal);
            }
            double desc = s / 30 * n(cont, "faltas");
            double descDsr = s / 30 * PessoasBase.nd(cont, "dsr_perdidos", 0);
            double descAtraso = PessoasBase.nd(cont, "horas_atraso", 0.0) * vh;
            double ex50 = PessoasBase.nd(cont, "horas_extras_50", 0.0) * vh * (1 + rg.adicionalClt);
            double ex100 = PessoasBase.nd(cont, "horas_extras_100", 0.0) * vh * (1 + rg.adicional100);
            extras = ex50 + ex100;
            double dsrU = n(cont, "dsr_uteis");
            double dsr = dsrU != 0 ? extras * n(cont, "dsr_dias") / dsrU : 0.0;
            bruto = Math.max(base - desc - descDsr - descAtraso, 0) + extras + dsr;
            if (descAtraso != 0) v.put("desconto_atraso", -descAtraso);
            if (descDsr != 0) v.put("desconto_dsr", -descDsr);
            double adiantamento = s * adiantPct(f) / 100 * fator;
            if (fe != 0 && Py.truthy(cont.get("ferias_no_adiant"))) adiantamento = s * adiantPct(f) / 100 * v.get("dias_salario") / 30;
            if (aj(ajustes, "adiantamento") != null) adiantamento = aj(ajustes, "adiantamento");
            double inssE = PessoasBase.inssEmpregado(bruto, rg.inssFaixas);
            v.put("salario_base", base);
            v.put("desconto_faltas", -desc);
            v.put("horas_extras_50", ex50);
            v.put("horas_extras_100", ex100);
            v.put("reflexo_dsr", dsr);
            v.put("salario_bruto", bruto);
            v.put("vale_alimentacao", Py.num(f.get("va_mensal")) * fator);
            v.put("inss_empregado", inssE);
            v.put("irrf", aj(ajustes, "irrf") != null ? aj(ajustes, "irrf") : PessoasBase.irrfMensal(bruto, inssE));
            v.put("contribuicao", arred(s * rg.contribuicao * fator));
            v.put("consignado", 0.0);
            v.put("seguro", 0.0);
            v.put("vt_desconto", arred(Math.min(rg.vtDesconto * s * fator, v.get("vt_a_pagar"))));
            v.put("adiantamento", adiantamento);
            v.put("fgts", bruto * fgtsPct);
            v.put("adiantamento_liquido", adiantamento);
            Map<String, Double> ra = new HashMap<>();
            if (temAd) {
                ra = FolhaContabil.resumoPessoa(adiant);
                adiantamento = ra.getOrDefault("adiantamento", adiantamento);
                v.put("adiantamento", adiantamento);
                v.put("adiantamento_liquido", Py.num(adiant.get("liquido")));
            }
            double irrfMes = v.get("irrf");
            if (temAd) {
                double irAd = ra.getOrDefault("irrf", 0.0);
                irrfMes = aj(ajustes, "irrf") == null ? Math.max(v.get("irrf") - irAd, 0.0) : v.get("irrf");
                v.put("irrf", Py.round(irrfMes + irAd, 2));
                v.put("consignado", ra.getOrDefault("consignado", 0.0));
            }
            v.put("irrf_saldo", irrfMes);
            double liquido = bruto + v.get("vale_alimentacao") - v.get("inss_empregado") - irrfMes - v.get("contribuicao") - v.get("vt_desconto")
                    - adiantamento;
            v.put("saldo_salario", aj(ajustes, "saldo") != null ? aj(ajustes, "saldo") : Math.max(liquido, 0));
            baseProv = bruto;
            fonte = temAd ? "adiantamento" : "estimado";
        }
        if (aj(ajustes, "fgts") != null) v.put("fgts", aj(ajustes, "fgts"));
        v.put("inss_patronal", aj(ajustes, "inss") != null ? aj(ajustes, "inss") : bruto * inssPct);
        v.put("vt", Math.max(vtUso - descVtUso, 0.0));
        v.put("provisao_ferias", prov ? baseProv / 12 * 4 / 3 : 0.0);
        v.put("provisao_13", prov ? baseProv / 12 : 0.0);
        v.put("encargos_provisoes", (v.get("provisao_ferias") + v.get("provisao_13")) * (fgtsPct + inssPct));
        v.put("outros_beneficios", Py.num(f.get("outros_beneficios")));
        double retencoes = v.get("inss_empregado") + v.get("irrf") + v.get("contribuicao") + v.get("consignado") + v.get("seguro");
        double pagar = v.get("adiantamento_liquido") + v.get("saldo_salario") + v.get("vt_a_pagar") + v.get("fgts") + v.get("inss_patronal") + retencoes
                + v.get("outros_beneficios");
        double custo = bruto + v.get("vale_alimentacao") + v.get("vt") + v.get("fgts") + v.get("inss_patronal") + v.get("provisao_ferias")
                + v.get("provisao_13") + v.get("encargos_provisoes") + v.get("outros_beneficios");
        return new Clt(v, pagar, custo, extras, vh, fonte);
    }

    private static Map<String, Object> verbasR2(Map<String, Double> v) {
        Map<String, Object> out = new LinkedHashMap<>();
        for (Map.Entry<String, Double> e : v.entrySet()) out.put(e.getKey(), e.getValue() == null ? null : (Object) r2(e.getValue()));
        return out;
    }

    private static List<String> ajustado(Map<String, Object> ajustes) {
        TreeSet<String> s = new TreeSet<>();
        for (Map.Entry<String, Object> e : ajustes.entrySet()) if (e.getValue() != null) s.add(e.getKey());
        return new ArrayList<>(s);
    }

    /** Calculadora de um funcionário no mês: verbas, total a pagar e custo total da empresa. */
    public static Map<String, Object> calcularFuncionario(Map<String, Object> f, Map<String, Object> cont, Map<String, Object> p,
                                                          Map<String, Object> ajustes, int ano, int mes, Map<String, Object> real) {
        PessoasBase.Regras rg = PessoasBase.regras(p);
        String tipo = Py.str(Py.or(f.get("tipo"), "CLT")).toUpperCase();
        double s = Py.num(f.get("salario"));
        int diasMes = PessoasBase.diasNoMes(ano, mes);
        long dv = PessoasBase.i(cont, "dias_vinculo");
        double fator = dv < diasMes ? Math.min(dv, 30) / 30.0 : 1.0;
        double P = n(cont, "presentes"), F = n(cont, "faltas");
        double hn = n(cont, "horas_normais");
        double h50 = cont.containsKey("horas_extras_50") ? n(cont, "horas_extras_50") : n(cont, "horas_extras");
        double h100 = PessoasBase.nd(cont, "horas_extras_100", 0.0);
        if (tipo.equals("TERCEIRIZADO")) {
            return Py.map("tipo", tipo, "verbas", new LinkedHashMap<>(), "pagar", 0.0, "custo", 0.0, "valor_extras", 0.0, "valor_hora", null,
                    "observacao", "Terceirizado: custo vem do cadastro do projeto.");
        }
        boolean diarista = !tipo.equals("CLT") && Py.str(Py.or(f.get("remuneracao_base"), "mensal")).equals("dia");
        double vh = diarista ? s / rg.jornada : s / rg.horasMes;
        double ex50 = h50 * vh * (1 + rg.adicional), ex100 = h100 * vh * (1 + rg.adicional100);
        double extras = ex50 + ex100;
        double vhx = Py.round(vh * (1 + rg.adicional), 2), vhx100 = Py.round(vh * (1 + rg.adicional100), 2);
        if (tipo.equals("CLT")) {
            Map<String, Object> c2 = new LinkedHashMap<>(cont);
            c2.put("_ano", (long) ano);
            c2.put("_mes", (long) mes);
            Clt c = clt(f, c2, p, ajustes, rg, real);
            return Py.map("tipo", tipo, "verbas", verbasR2(c.v()), "pagar", r2(c.pagar()), "custo", r2(c.custo()),
                    "valor_extras", r2(c.extras()), "valor_hora", Py.round(c.vh(), 2), "valor_hora_extra", Py.round(c.vh() * (1 + rg.adicionalClt), 2),
                    "valor_hora_extra_100", vhx100, "diarista", false, "fonte", c.fonte(), "ajustado", ajustado(ajustes));
        }
        Map<String, Double> v = new LinkedHashMap<>();
        double at = PessoasBase.nd(cont, "horas_atraso", 0.0);
        double valor;
        if (diarista) {
            v.put("horas_normais_valor", Py.round(hn + at, 2) * vh);
            valor = v.get("horas_normais_valor") - at * vh + extras;
        } else {
            v.put("salario_base", s * fator);
            v.put("desconto_faltas", -s / 30 * F);
            valor = Math.max(s * fator - s / 30 * F - at * vh, 0) + extras;
        }
        if (at != 0) v.put("desconto_atraso", -at * vh);
        v.put("horas_extras_50", ex50);
        v.put("horas_extras_100", ex100);
        if (aj(ajustes, "remuneracao") != null) valor = aj(ajustes, "remuneracao");
        v.put("remuneracao", valor);
        double benCusto, benPagar;
        if (tipo.equals("COOPERADO")) {
            double fb = Py.num(f.get("flash_valor"));
            boolean porDia = Py.str(Py.or(f.get("flash_base"), "mensal")).equals("dia");
            v.put("flash", porDia ? fb * P : fb * fator);
            v.put("flash_a_pagar", aj(ajustes, "vt") != null ? aj(ajustes, "vt") : (porDia ? fb * n(cont, "dias_uteis_prox") : fb));
            v.put("taxa_cooperativa", valor * Py.num(f.get("taxa_coop_pct")) / 100);
            benCusto = v.get("flash");
            benPagar = v.get("flash_a_pagar");
        } else {
            v.put("vt", Py.num(f.get("vt_dia")) * P);
            v.put("vt_a_pagar", aj(ajustes, "vt") != null ? aj(ajustes, "vt") : Py.num(f.get("vt_dia")) * n(cont, "dias_uteis_prox"));
            benCusto = v.get("vt");
            benPagar = v.get("vt_a_pagar");
        }
        v.put("outros_beneficios", Py.num(f.get("outros_beneficios")));
        double baseV = valor + v.getOrDefault("taxa_cooperativa", 0.0) + v.get("outros_beneficios");
        double pagar = baseV + benPagar, custo = baseV + benCusto;
        return Py.map("tipo", tipo, "verbas", verbasR2(v), "pagar", r2(pagar), "custo", r2(custo), "valor_extras", r2(extras),
                "valor_hora", Py.round(vh, 2), "valor_hora_extra", vhx, "valor_hora_extra_100", vhx100, "diarista", diarista,
                "ajustado", ajustado(ajustes));
    }

    /**
     * Folha do mês (todas as linhas, com os campos internos "_por_dia", "_ch_base", "_ch_extra", "_desligado").
     * quadro=true (tela) tira os desligados. Usada por Relatórios (custo de pessoal) e pelo rateio nos projetos.
     */
    public static Map<String, Object> folha(Conexao con, Object anoObj, Object mesObj, boolean quadro) {
        int ano = (int) Py.toInt(anoObj), mes = (int) Py.toInt(mesObj);
        String am = ano + "-" + mm(mes);
        LocalDate fimMes = LocalDate.of(ano, mes, PessoasBase.diasNoMes(ano, mes));
        Set<Object> pelaFolha = new HashSet<>();
        for (Row r : con.execute("SELECT func_id FROM rescisoes WHERE status='confirmada' AND COALESCE(salario_na_folha,0)=1 AND data_saida BETWEEN ? AND ?",
                am + "-01", am + "-31")) pelaFolha.add(r.get(0));
        Map<String, Object> p = Params.get(con);
        PessoasBase.Regras rg = PessoasBase.regras(p);
        Set<String> fer = feriadosSet(con);
        Map<Object, Map<String, Object>> ajustes = new HashMap<>();
        for (Row r : con.execute("SELECT * FROM folha_ajustes WHERE ano=? AND mes=?", ano, mes)) {
            ajustes.computeIfAbsent(r.get("func_id"), k -> new LinkedHashMap<>()).put(Py.str(r.get("campo")), r.get("valor"));
        }
        Map<Object, Map<String, Object>> saidas = new HashMap<>();
        for (Row r : con.execute("SELECT id, func_id, data_saida FROM rescisoes WHERE status='confirmada' AND COALESCE(salario_na_folha,0)=0 "
                + "AND data_saida BETWEEN ? AND ?", am + "-01", am + "-31")) {
            saidas.put(r.get("func_id"), Py.map("id", r.get("id"), "data_saida", r.get("data_saida")));
        }
        Map<Object, Map<String, Object>> reais = FolhaContabil.registros(con, ano, mes);
        List<Map<String, Object>> linhas = new ArrayList<>();
        int diaAd = (int) Math.min(Math.max((long) Py.num(Py.or(p.get("folha_dia_adiantamento"), 15L)), 1), PessoasBase.diasNoMes(ano, mes));
        for (Map<String, Object> f : PessoasCadastro.funcionarios(con)) {
            if (!PessoasBase.noMes(f, ano, mes)) continue;
            Map<String, Object> cont = contagem(con, f, ano, mes, fer, rg);
            if (!Py.truthy(f.get("ativo")) && PessoasBase.i(cont, "presentes") == 0) continue;
            if (Py.s(f.get("tipo")).toUpperCase().equals("CLT")) {
                long fd = PessoasFerias.diasNoMes(con, f.get("id"), ano, mes);
                cont.put("ferias_dias", fd);
                cont.put("ferias_no_adiant", fd != 0 && PessoasFerias.emFerias(con, f.get("id"), LocalDate.of(ano, mes, diaAd)));
            }
            Map<String, Object> aj = ajustes.getOrDefault(f.get("id"), new LinkedHashMap<>());
            Map<String, Object> calc = calcularFuncionario(f, cont, p, aj, ano, mes, reais.get(f.get("id")));
            double hn = n(cont, "horas_normais"), hx = n(cont, "horas_extras");
            double base = n(calc, "custo") - n(calc, "valor_extras");
            double chBase = hn != 0 ? base / hn : (hx != 0 ? base / hx : 0.0);
            double chExtra = (hx != 0 ? n(calc, "valor_extras") / hx : 0.0) + (hn != 0 ? 0.0 : chBase);
            double horas = hn + hx;
            Map<String, Object> l = new LinkedHashMap<>();
            l.put("funcionario", f);
            Map<String, Object> c2 = new LinkedHashMap<>(cont);
            c2.remove("por_dia");
            l.put("contagem", c2);
            l.putAll(calc);
            l.put("ajustes", aj);
            l.put("_por_dia", cont.get("por_dia"));
            l.put("custo_hora", horas != 0 ? (Object) r2(n(calc, "custo") / horas) : null);
            l.put("_ch_base", chBase);
            l.put("_ch_extra", chExtra);
            double pres = n(cont, "presentes");
            l.put("custo_dia", pres != 0 ? (Object) r2(n(calc, "custo") / (pres + n(cont, "nao_marcados"))) : null);
            linhas.add(l);
            Map<String, Object> saida = saidas.get(f.get("id"));
            if (saida == null && !pelaFolha.contains(f.get("id")) && PessoasBase.desligado(f, fimMes)) {
                String ds = Py.s(f.get("desligamento"));
                saida = Py.map("id", null, "data_saida", ds.length() > 10 ? ds.substring(0, 10) : ds);
            }
            if (saida != null) {
                boolean fica = "CLT".equals(calc.get("tipo")) && (am + "-" + mm(diaAd)).compareTo(Py.str(saida.get("data_saida"))) <= 0;
                l.put("rescisao", saida);
                Object ad = m(calc.get("verbas")).get("adiantamento");
                l.put("pagar", fica ? (ad != null ? ad : (Object) 0.0) : (Object) 0.0);
                l.put("_desligado", true);
            }
        }
        if (quadro) linhas.removeIf(l -> Py.truthy(l.get("_desligado")));
        Map<Object, Map<String, Object>> ger = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT id, folha_ref, valor, status, data_pagamento FROM custos WHERE folha_ref LIKE ?", am + ":%")) {
            ger.put(r.get("folha_ref"), r.dict());
        }
        double tp = 0, tc = 0;
        for (Map<String, Object> l : linhas) tp += n(l, "pagar");
        for (Map<String, Object> l : linhas) tc += n(l, "custo");
        long pagas = 0;
        for (Map<String, Object> g : ger.values()) if (Py.truthy(g.get("data_pagamento")) || Py.s(g.get("status")).toUpperCase().equals("OK")) pagas++;
        return Py.map("ano", (long) ano, "mes", (long) mes, "linhas", linhas, "total_pagar", r2(tp), "total_custo", r2(tc),
                "contas_geradas", (long) ger.size(), "regras", rg.mapa(), "contas_pagas", pagas);
    }

    /** Folha para a tela (sem os campos internos do rateio) + aba Férias. */
    public static Map<String, Object> folhaPublica(Conexao con, Object ano, Object mes) {
        Map<String, Object> r = folha(con, ano, mes, true);
        for (Object o : Py.asList(r.get("linhas"))) {
            Map<String, Object> l = Py.asMap(o);
            for (String k : List.of("_por_dia", "_ch_base", "_ch_extra", "_desligado")) l.remove(k);
        }
        r.put("ferias", PessoasFerias.feriasMes(con, (int) Py.toInt(ano), (int) Py.toInt(mes)));
        return r;
    }

    public static final List<String> CAMPOS_AJUSTE = java.util.Arrays.asList("saldo", "fgts", "inss", "vt", "adiantamento", "remuneracao", "irrf");

    public static void salvarAjuste(Conexao con, Object ano, Object mes, Object fid, Object campo, Object valor) {
        if (!(campo instanceof String c) || !CAMPOS_AJUSTE.contains(c)) throw new IllegalArgumentException("Campo inválido.");
        long a = Py.toInt(ano), ms = Py.toInt(mes), fi = Py.toInt(fid);
        Db.comTrava(() -> {
            if (valor == null || "".equals(valor)) {
                con.execute("DELETE FROM folha_ajustes WHERE ano=? AND mes=? AND func_id=? AND campo=?", a, ms, fi, c);
            } else {
                con.execute("INSERT INTO folha_ajustes (ano, mes, func_id, campo, valor) VALUES (?,?,?,?,?) ON CONFLICT(ano, mes, func_id, campo) DO UPDATE SET valor=excluded.valor",
                        a, ms, fi, c, Py.num(valor));
            }
            con.commit();
        });
    }

    // ------------------------------------------------------------------ custo de mão de obra nos projetos
    static List<int[]> mesesComPresenca(Conexao con) {
        TreeSet<String> s = new TreeSet<>();
        for (Row r : con.execute("SELECT DISTINCT substr(data,1,7) FROM presenca")) if (Py.truthy(r.get(0))) s.add(Py.str(r.get(0)));
        List<int[]> out = new ArrayList<>();
        TreeMap<Integer, int[]> ord = new TreeMap<>();
        for (String x : s) {
            int a = Integer.parseInt(x.substring(0, 4)), m = Integer.parseInt(x.substring(5, 7));
            ord.put(a * 100 + m, new int[]{a, m});
        }
        out.addAll(ord.values());
        return out;
    }

    /** (custo da hora normal, hora extra 50%, hora extra 100%, base) para as OBRAS. */
    static Object[] custoHoras(Map<String, Object> l, PessoasBase.Regras rg) {
        Map<String, Object> f = m(l.get("funcionario"));
        double vh;
        String base;
        if (Py.truthy(l.get("diarista"))) {
            vh = Py.num(f.get("salario")) / rg.jornada;
            base = "diária";
        } else {
            vh = Py.num(f.get("salario")) / rg.horasMes;
            base = "salário ÷ " + PessoasBase.fmtG(rg.horasMes) + " h";
        }
        double ad = "CLT".equals(l.get("tipo")) ? rg.adicionalClt : rg.adicional;
        return new Object[]{vh, vh * (1 + ad), vh * (1 + rg.adicional100), base};
    }

    /**
     * Rateio: custo de cada dia trabalhado distribuído pelos locais do dia. ano/mes vazios = todos os meses com presença.
     * Linhas {destino, ano, mes, func_id, nome, dias, horas, horas_extras, valor, base, valor_hora}. Usado por Relatórios.
     */
    public static List<Map<String, Object>> rateio(Conexao con, Object ano, Object mes) {
        List<int[]> meses = Py.truthy(ano) && Py.truthy(mes) ? List.of(new int[]{(int) Py.toInt(ano), (int) Py.toInt(mes)}) : mesesComPresenca(con);
        List<Map<String, Object>> out = new ArrayList<>();
        for (int[] am : meses) {
            int a = am[0], m = am[1];
            Map<Object, Map<String, Object>> fl = new LinkedHashMap<>();
            for (Object o : Py.asList(folha(con, a, m, false).get("linhas"))) {
                Map<String, Object> l = Py.asMap(o);
                fl.put(m(l.get("funcionario")).get("id"), l);
            }
            String ini = a + "-" + mm(m) + "-01", fim = a + "-" + mm(m) + "-31";
            Map<String, List<Object>> locais = new HashMap<>();
            for (Row r : con.execute("SELECT func_id, data, destino FROM presenca_locais WHERE data BETWEEN ? AND ?", ini, fim)) {
                locais.computeIfAbsent(r.get("func_id") + "|" + r.get("data"), k -> new ArrayList<>()).add(r.get("destino"));
            }
            Map<String, Map<String, Object>> acc = new LinkedHashMap<>();
            PessoasBase.Regras rg = PessoasBase.regras(Params.get(con));
            for (Map.Entry<Object, Map<String, Object>> e : fl.entrySet()) {
                Object fid = e.getKey();
                Map<String, Object> l = e.getValue();
                Object[] ch = custoHoras(l, rg);
                double chn = (double) ch[0], cx = (double) ch[1], cx100 = (double) ch[2];
                @SuppressWarnings("unchecked")
                Map<String, double[]> pd = (Map<String, double[]>) l.get("_por_dia");
                for (Map.Entry<String, double[]> d : pd.entrySet()) {
                    double hn = d.getValue()[0], h50 = d.getValue()[1], h100 = d.getValue()[2];
                    double hx = h50 + h100;
                    double valor = hn * chn + h50 * cx + h100 * cx100;
                    if (valor <= 0) continue;
                    List<Object> ls = locais.get(fid + "|" + d.getKey());
                    if (ls == null || ls.isEmpty()) ls = List.of("(sem local)");
                    for (Object dest : ls) {
                        Map<String, Object> x = acc.computeIfAbsent(dest + "\u0000" + fid, k -> Py.map("destino", dest, "ano", (long) a, "mes", (long) m,
                                "func_id", fid, "nome", m(l.get("funcionario")).get("nome"), "dias", 0.0, "horas", 0.0, "horas_extras", 0.0,
                                "valor", 0.0, "base", ch[3], "valor_hora", Py.round(chn, 2)));
                        int q = ls.size();
                        x.put("dias", n(x, "dias") + 1.0 / q);
                        x.put("horas", n(x, "horas") + (hn + hx) / q);
                        x.put("horas_extras", n(x, "horas_extras") + hx / q);
                        x.put("valor", n(x, "valor") + valor / q);
                    }
                }
            }
            for (Map<String, Object> x : acc.values()) {
                x.put("dias", Py.round(n(x, "dias"), 2));
                x.put("horas", Py.round(n(x, "horas"), 1));
                x.put("horas_extras", Py.round(n(x, "horas_extras"), 1));
                x.put("valor", r2(n(x, "valor")));
                out.add(x);
            }
        }
        return out;
    }

    /** linha da DRE da mão de obra da presença, pelo vínculo */
    public static final Map<String, Integer> LINHA_EQUIPE = new java.util.HashMap<>(Map.of("CLT", 26, "COOPERADO", 25, "TERCEIRIZADO", 20));

    /**
     * {"tab:id": {código da DRE: custo}}: mão de obra própria por projeto separada pelo vínculo (CLT 26, cooperado 25,
     * terceirizado 20, outros 26). Para a DRE do projeto (Relatórios).
     */
    public static Map<String, Map<Long, Double>> maoObraProjetosLinhas(Conexao con) {
        Map<Object, String> tipos = new HashMap<>();
        for (Row r : con.execute("SELECT id, tipo FROM funcionarios")) tipos.put(r.get("id"), Py.str(Py.or(r.get("tipo"), "CLT")).toUpperCase());
        Map<String, Map<Long, Double>> out = new LinkedHashMap<>();
        for (Map<String, Object> x : rateio(con, null, null)) {
            String dest = Py.str(x.get("destino"));
            int k = dest.indexOf(':');
            String t = k < 0 ? dest : dest.substring(0, k), r = k < 0 ? "" : dest.substring(k + 1);
            if (PessoasBase.digitos(r)) {
                long cod = LINHA_EQUIPE.getOrDefault(tipos.getOrDefault(x.get("func_id"), "CLT"), 26);
                Map<Long, Double> d = out.computeIfAbsent(t + ":" + Long.parseLong(r), z -> new LinkedHashMap<>());
                d.put(cod, r2(d.getOrDefault(cod, 0.0) + n(x, "valor")));
            }
        }
        return out;
    }

    /** {"tab:id": custo de mão de obra própria} para somar no custo dos projetos (gancho Tabelas.maoObra). */
    public static Map<String, Double> maoObraProjetos(Conexao con) {
        Map<String, Double> out = new LinkedHashMap<>();
        for (Map<String, Object> x : rateio(con, null, null)) {
            String dest = Py.str(x.get("destino"));
            int k = dest.indexOf(':');
            String t = k < 0 ? dest : dest.substring(0, k), r = k < 0 ? "" : dest.substring(k + 1);
            if (PessoasBase.digitos(r)) {
                String ch = t + ":" + Long.parseLong(r);
                out.put(ch, r2(out.getOrDefault(ch, 0.0) + n(x, "valor")));
            }
        }
        return out;
    }
}
