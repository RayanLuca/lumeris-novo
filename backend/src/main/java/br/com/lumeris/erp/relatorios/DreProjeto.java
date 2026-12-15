package br.com.lumeris.erp.relatorios;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.fin.Projetos;
import br.com.lumeris.erp.fin.Tabelas;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** DRE de um projeto (dre_projeto.py): o motor da DRE com só aquele projeto. */
public final class DreProjeto {
    private DreProjeto() {}

    static final Map<String, String> TABELAS = new LinkedHashMap<>();

    static {
        TABELAS.put("instalacao", "Projeto de instalação");
        TABELAS.put("manutencao", "Projeto de manutenção");
        TABELAS.put("continua", "Manutenção contínua (parcela)");
    }

    static String pc(double x) {
        String s = Py.fmt(x * 100, 2);
        if (s.contains(".")) {
            s = s.replaceAll("0+$", "");
            s = s.replaceAll("\\.$", "");
        } else {
            s = s.replaceAll("0+$", "");
        }
        return s.replace(".", ",") + "%";
    }

    static String brl(double x) {
        return "R$ " + Py.brl(x);
    }

    public static Map<String, Object> dreProjeto(Conexao con, String tab, Object rid0) {
        if (!TABELAS.containsKey(tab)) throw new IllegalArgumentException("Tipo de projeto inválido.");
        Dre.Carga c = Dre.loadAll(con);
        Map<String, Object> p = c.p(), data = c.data();
        long rid = Py.toInt(rid0);
        Map<String, Object> row = null;
        for (Map<String, Object> r : U.lm(data.get(tab))) if (Py.toInt(r.get("id")) == rid) {
            row = r;
            break;
        }
        if (row == null) throw new IllegalArgumentException("Projeto não encontrado.");
        Map<String, Object> r2 = new LinkedHashMap<>(row);
        boolean simulado = false;
        Object[] bx = Dre.baixa(data, tab, row.get("id"));
        if (bx != null && !tab.equals("continua")) r2.put("recebido_contas", bx[0]);
        LocalDate d;
        if (tab.equals("continua")) {
            d = Py.parseDate(r2.get("vencimento"));
            if (d == null) d = LocalDate.now();
            if (!Py.s(r2.get("status")).strip().toUpperCase().equals("PAGO")) {
                r2.put("status", "PAGO");
                simulado = true;
            }
            r2.put("vencimento", d.toString());
        } else {
            d = Py.parseDate(r2.get("data_conclusao"));
            if (d == null) {
                d = LocalDate.now();
                simulado = true;
                r2.put("data_conclusao", d.toString());
            }
        }
        Map<Integer, Double> proprio = new LinkedHashMap<>();
        if (tab.equals("instalacao") || tab.equals("manutencao")) {
            Map<Integer, Double> x = Ganchos.maoObraLinhas.apply(con).get(tab + ":" + rid);
            if (x != null) proprio.putAll(x);
            double s = 0;
            for (double v : proprio.values()) s += v;
            r2.put("mao_obra", Py.round(s, 2));
        }
        if (tab.equals("instalacao")) {
            Double bon = Tabelas.bonusObra.apply(con).get(rid);
            double b = bon == null ? 0.0 : bon;
            r2.put("bonificacao", b);
            if (b != 0) proprio.put(73, b);
        }
        double inst = tab.equals("instalacao") ? Projetos.instalacaoEfetiva(r2, p) : Py.num(r2.get("instalacao"));
        if (Dre.temTerceiro(row.get("equipe"))) r2.put("instalacao", inst);
        else {
            r2.put("instalacao", 0.0);
            if (inst != 0) proprio.put(26, Py.round(proprio.getOrDefault(26, 0.0) + inst, 2));
        }
        r2.put("equipe", "Terceirizada");
        Map<String, Object> imp = Projetos.impostos(tab, r2, p, true);
        if (Py.truthy(imp.get("simulado"))) r2.put("status_nf", "EMITIDA");
        for (String t : U.lista("instalacao", "manutencao", "continua", "seguros", "custos", "operacional", "estoque_internas", "nfe_vendas",
                "creditos_ibs_cbs", "bonus_comercial", "bonus_operacional")) data.put(t, new ArrayList<>());
        data.put(tab, new ArrayList<>(U.lista(r2)));
        Dre.Coleta col = Dre.collect(p, data, d.getYear(), false, null);
        String emp = Dre.empresaDo(r2, p, tab.equals("continua") ? "continua" : null);
        Map<Integer, double[]> lines = col.L().get(emp);
        int m = d.getMonthValue() - 1;
        boolean ehSimples = Py.asList(Py.or(p.get("_simples"), U.lista())).contains(emp);
        double aliqVenda = Py.num(Py.asMap(Py.or(p.get("_pis"), Map.of())).get(emp));
        if (ehSimples) lines.get(10)[m] = Py.num(imp.get("venda"));
        for (Map.Entry<Integer, Double> e : proprio.entrySet()) {
            if (e.getValue() != 0 && lines.containsKey(e.getKey())) lines.get(e.getKey())[m] += e.getValue();
        }
        Map<String, double[]> S = Dre.seriesFromLines(lines, U.lm(data.get("plano")));
        Map<Integer, Object> nome = new LinkedHashMap<>();
        for (Map<String, Object> x : U.lm(data.get("plano"))) nome.put(U.cod(x.get("codigo")), x.get("nome"));
        double rb = S.get("rb")[m];
        List<Map<String, Object>> out = new ArrayList<>();
        double issAliq = Py.num(p.get("iss_aliquota"));
        Map<Integer, String> detalhe = new LinkedHashMap<>();
        if ("notas".equals(imp.get("fonte"))) {
            String sobre = "sobre as notas (" + brl(Py.num(imp.get("base"))) + ")";
            detalhe.put(8, pc(aliqVenda) + " " + sobre);
            detalhe.put(10, pc(aliqVenda) + " " + sobre);
            detalhe.put(9, "ISS das NFS-e (" + brl(Py.num(imp.get("nfse"))) + ")");
            detalhe.put(7, "ICMS das NF-e (" + brl(Py.num(imp.get("nfe"))) + ")");
            detalhe.put(66, "CBS destacada nas notas");
            detalhe.put(67, "IBS destacado nas notas");
        } else {
            String sobre = "sobre a NF de " + brl(Py.num(imp.get("base"))) + (Py.truthy(imp.get("simulado")) ? " (simulado)" : "");
            detalhe.put(8, pc(aliqVenda) + " " + sobre);
            detalhe.put(10, pc(aliqVenda) + " " + sobre);
            detalhe.put(9, pc(issAliq) + " " + sobre);
        }
        final int mm = m;
        java.util.function.IntConsumer conta = cd -> {
            double v = lines.get(cd)[mm];
            if (Math.abs(v) > 0.004) out.add(Py.map("tipo", "conta", "nome", nome.get(cd), "codigo", (long) cd, "valor", Py.round(v, 2),
                    "av", Py.safeDiv(v, rb), "detalhe", detalhe.get(cd)));
        };
        interface Tot {
            void t(String tipo, String n, double v);
        }
        Tot tot = (tipo, n, v) -> out.add(Py.map("tipo", tipo, "nome", n, "valor", Py.round(v, 2), "av", !tipo.equals("pct") ? Py.safeDiv(v, rb) : null));
        for (int cd : new int[] {1, 2, 3}) conta.accept(cd);
        tot.t("subtotal", "(=) Receita bruta", rb);
        for (int cd : new int[] {7, 8, 9, 10, 66, 67}) conta.accept(cd);
        tot.t("subtotal", "(−) Total de deduções", S.get("ded")[m]);
        tot.t("total", "(=) RECEITA LÍQUIDA", S.get("rl")[m]);
        for (int cd : new int[] {14, 15, 16}) conta.accept(cd);
        double v68 = lines.get(68)[m];
        if (Math.abs(v68) > 0.004) {
            out.add(Py.map("tipo", "conta", "nome", "(−) " + Py.str(nome.get(68)), "codigo", 68L, "valor", Py.round(v68, 2), "av", Py.safeDiv(v68, rb),
                    "detalhe", null, "reduz", true));
        }
        tot.t("subtotal", "(−) Total CMV (kit e materiais, menos o repasse)", S.get("cmv")[m]);
        for (int cd : new int[] {20, 25, 26, 73, 21}) conta.accept(cd);
        tot.t("subtotal", "(−) Total custos de instalação e serviços", S.get("inst")[m]);
        tot.t("total", "(=) LUCRO BRUTO", S.get("lb")[m]);
        conta.accept(28);
        tot.t("subtotal", "(−) Despesas comerciais (comissão)", S.get("com")[m]);
        tot.t("total", "(=) RESULTADO DO PROJETO NA DRE", S.get("ebitda")[m]);
        Double margem = Py.safeDiv(S.get("ebitda")[m], rb);
        Map<String, Object> rCalc = new LinkedHashMap<>(r2);
        rCalc.put("instalacao", row.get("instalacao"));
        rCalc.put("equipe", row.get("equipe"));
        Map<String, Object> calc = tab.equals("instalacao") ? Projetos.calcInstalacao(rCalc, p)
                : tab.equals("manutencao") ? Projetos.calcManutencao(rCalc, p) : Projetos.calcContinua(rCalc, p);
        double propria = 0.0;
        Map<String, Object> info = Py.map("tipo", TABELAS.get(tab), "id_projeto", Py.or(r2.get("id_projeto"), r2.get("id_contrato")), "cliente", r2.get("cliente"),
                "empresa", emp, "equipe", row.get("equipe"), "status", Py.or(Py.or(r2.get("status_projeto"), r2.get("status_fin")), r2.get("status")),
                "mod_pagto", r2.get("mod_pagto"), "status_nf", r2.get("status_nf"), "competencia", U.txt2(d.getMonthValue()) + "/" + d.getYear(),
                "data_conclusao", d.toString(), "simulado", simulado, "venda", Py.round(Py.num(r2.get("venda_valor")), 2),
                "total_recebido", calc.containsKey("total_recebido") ? calc.get("total_recebido") : calc.get("total"), "a_receber", calc.get("a_receber"));
        return Py.map("info", info, "linhas", out, "margem", margem, "resultado_dre", Py.round(S.get("ebitda")[m], 2),
                "equipe_propria_custo", Py.round(propria, 2), "margem_rl", Py.safeDiv(S.get("ebitda")[m], S.get("rl")[m]), "margem_cadastro", calc.get("margem"),
                "planilha", Py.map("custo_total", calc.get("custo_total"), "lucro", calc.get("lucro"), "margem", calc.get("margem_planilha")),
                "imposto_venda", Py.map("simples", ehSimples, "aliquota", aliqVenda, "base", Py.round(Py.num(imp.get("base")), 2),
                        "emitida", imp.get("emitida"), "simulado", imp.get("simulado")));
    }
}
