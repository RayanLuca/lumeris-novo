package br.com.lumeris.erp.relatorios;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Py;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;

/** Composição de um mês da DRE (composicao.py): projetos + lançamentos gerais que formam cada total. */
public final class Composicao {
    private Composicao() {}

    static final Map<String, String> TIPOS = new LinkedHashMap<>();
    static final List<String> TABELAS = U.lista("instalacao", "manutencao", "continua", "seguros", "custos", "operacional");

    static {
        TIPOS.put("instalacao", "Instalação");
        TIPOS.put("manutencao", "Manutenção");
        TIPOS.put("continua", "Manutenção preventiva");
        TIPOS.put("seguros", "Seguro / monitoramento");
    }

    static Object[] grupo(int c) {
        if (Dre.RB_COD.contains(c)) return new Object[] {"rb", 1L};
        if (c <= 13) return new Object[] {"ded", -1L};
        if (c <= 19) return new Object[] {"cmv", -1L};
        if (c == Dre.COD_REPASSE) return new Object[] {"cmv", 1L};
        if (Dre.FORA_DRE.contains(c)) return new Object[] {"fora", 0L};
        if (Dre.INST_COD.contains(c)) return new Object[] {"inst", -1L};
        if (Dre.COM_COD.contains(c)) return new Object[] {"com", -1L};
        if (Dre.ADM_COD.contains(c)) return new Object[] {"adm", -1L};
        if (Dre.OUTRAS_REC.contains(c)) return new Object[] {"outras", 1L};
        if (Dre.OUTRAS_DESP.contains(c)) return new Object[] {"outras", -1L};
        if (53 <= c && c <= 59) return new Object[] {"fin", c <= 55 ? 1L : -1L};
        return new Object[] {"ir", -1L};
    }

    static LocalDate data(String tab, Map<String, Object> r) {
        if (tab.equals("continua")) return Py.s(r.get("status")).strip().toUpperCase().equals("PAGO") ? Py.parseDate(r.get("vencimento")) : null;
        if (tab.equals("seguros")) {
            LocalDate d = Py.parseDate(r.get("data"));
            return d != null ? d : Py.parseDate(r.get("data_recebimento"));
        }
        return Py.parseDate(r.get("data_conclusao"));
    }

    public static Map<String, Object> composicao(Conexao con, String visao0, int ano, int mes) {
        String visao = (visao0 == null || visao0.isEmpty() ? "TOTAL" : visao0).toUpperCase();
        if (!(1 <= mes && mes <= 12)) throw new IllegalArgumentException("Mês inválido.");
        int m = mes - 1;
        Dre.Carga c = Dre.loadAll(con);
        Map<String, Object> p = c.p(), data = c.data();
        Dre.Coleta col = Dre.collect(p, data, ano);
        Map<Integer, double[]> lines = Dre.consolidar(col.L(), visao).lines();
        List<Map<String, Object>> plano = U.lm(data.get("plano"));
        Map<String, double[]> S = Dre.seriesFromLines(lines, plano);
        Map<Integer, Object> nome = new LinkedHashMap<>();
        for (Map<String, Object> x : plano) nome.put(U.cod(x.get("codigo")), x.get("nome"));
        Map<String, Object> vazio = new LinkedHashMap<>(data);
        for (String t : TABELAS) vazio.put(t, new ArrayList<>());
        vazio.put("estoque_internas", new ArrayList<>());
        vazio.put("nfe_vendas", new ArrayList<>());
        vazio.put("bonus_comercial", new ArrayList<>());
        // corrigido: no Python estes dois não eram zerados e cada projeto somava de novo ("nos projetos" em dobro)
        vazio.put("bonus_operacional", new ArrayList<>());
        vazio.put("creditos_ibs_cbs", new ArrayList<>());
        List<Map<String, Object>> projetos = new ArrayList<>();
        Map<Integer, Double> soma = new LinkedHashMap<>();
        for (Integer k : lines.keySet()) soma.put(k, 0.0);
        for (String tab : U.lista("instalacao", "manutencao", "continua", "seguros")) {
            for (Map<String, Object> r : U.lm(data.get(tab))) {
                LocalDate d = data(tab, r);
                if (d == null || d.getYear() != ano || d.getMonthValue() != mes) continue;
                String emp = Dre.empresaDo(r, p, tab.equals("continua") || tab.equals("seguros") ? tab : null);
                if (!visao.equals("TOTAL") && !emp.equals(visao)) continue;
                Map<String, Object> di = new LinkedHashMap<>(vazio);
                di.put(tab, new ArrayList<>(U.lista(r)));
                Map<Integer, double[]> li = Dre.collect(p, di, ano).L().get(emp);
                Map<String, double[]> Si = Dre.seriesFromLines(li, plano);
                boolean algum = false;
                for (double[] v : li.values()) if (Math.abs(v[m]) > 0.004) algum = true;
                if (!algum) continue;
                for (Map.Entry<Integer, double[]> e : li.entrySet()) soma.put(e.getKey(), soma.get(e.getKey()) + e.getValue()[m]);
                boolean propria = (tab.equals("instalacao") || tab.equals("manutencao")) && !Dre.temTerceiro(r.get("equipe"));
                Map<String, Object> x = Py.map("tab", tab, "id", r.get("id"), "tipo", TIPOS.get(tab),
                        "id_projeto", Py.or(Py.or(r.get("id_projeto"), r.get("id_contrato")), r.get("numero")), "cliente", r.get("cliente"),
                        "empresa", emp, "equipe_propria", propria);
                for (String k : U.lista("rb", "ded", "rl", "cmv", "inst", "lb", "com", "outras")) x.put(k, Py.round(Si.get(k)[m], 2));
                x.put("resultado", Py.round(Si.get("ebitda")[m], 2));
                projetos.add(x);
            }
        }
        projetos.sort((a, b) -> Double.compare(-Py.num(a.get("rb")), -Py.num(b.get("rb"))));
        List<Map<String, Object>> gerais = new ArrayList<>();
        for (Integer cd : new TreeSet<>(lines.keySet())) {
            double resto = lines.get(cd)[m] - soma.get(cd);
            if (Math.abs(resto) > 0.004) {
                Object[] g = grupo(cd);
                gerais.add(Py.map("codigo", (long) cd, "nome", nome.getOrDefault(cd, ""), "grupo", g[0], "sinal", g[1], "valor", Py.round(resto, 2),
                        "substitui", (cd == 15 || cd == 16 || cd == 21) && Math.abs(soma.get(cd)) > 0.004,
                        "na_dre", Py.round(lines.get(cd)[m], 2), "nos_projetos", Py.round(soma.get(cd), 2)));
            }
        }
        Map<String, Object> tot = new LinkedHashMap<>();
        for (String k : U.lista("rb", "ded", "rl", "cmv", "inst", "lb", "com", "adm", "outras", "ebitda", "fin", "ir", "ll")) tot.put(k, Py.round(S.get(k)[m], 2));
        return Py.map("visao", visao, "ano", (long) ano, "mes", (long) mes, "totais", tot, "projetos", projetos, "gerais", gerais);
    }
}
