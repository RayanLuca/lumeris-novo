package br.com.lumeris.erp.fin;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Py;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;

/**
 * Composição de um mês da DRE (composicao.py): quais projetos e quais lançamentos gerais formam cada total. Cada projeto
 * passa sozinho pelo motor da DRE (MotorDre.coletar), então projetos + gerais fecham com a DRE do mês.
 * Quem atende a rota /api/painel/composicao é o bloco Relatórios (indicadores): ele chama Composicao.composicao.
 */
public final class Composicao {
    private Composicao() {}

    static final Map<String, String> TIPOS = Map.of("instalacao", "Instalação", "manutencao", "Manutenção", "continua", "Manutenção preventiva",
            "seguros", "Seguro / monitoramento");
    static final List<String> TABELAS = List.of("instalacao", "manutencao", "continua", "seguros", "custos", "operacional");

    static Object[] grupo(int c) {
        if (MotorDre.RB_COD.contains(c)) return new Object[]{"rb", 1L};
        if (c <= 13) return new Object[]{"ded", -1L};
        if (c <= 19) return new Object[]{"cmv", -1L};
        if (c == MotorDre.COD_REPASSE) return new Object[]{"cmv", 1L};
        if (MotorDre.FORA_DRE.contains(c)) return new Object[]{"fora", 0L};
        if (MotorDre.INST_COD.contains(c)) return new Object[]{"inst", -1L};
        if (MotorDre.COM_COD.contains(c)) return new Object[]{"com", -1L};
        if (MotorDre.ADM_COD.contains(c)) return new Object[]{"adm", -1L};
        if (MotorDre.OUTRAS_REC.contains(c)) return new Object[]{"outras", 1L};
        if (MotorDre.OUTRAS_DESP.contains(c)) return new Object[]{"outras", -1L};
        if (53 <= c && c <= 59) return new Object[]{"fin", c <= 55 ? 1L : -1L};
        return new Object[]{"ir", -1L};
    }

    static LocalDate data(String tab, Map<String, Object> r) {
        if (tab.equals("continua")) return Py.s(r.get("status")).strip().toUpperCase().equals("PAGO") ? Py.parseDate(r.get("vencimento")) : null;
        if (tab.equals("seguros")) {
            LocalDate d = Py.parseDate(r.get("data"));
            return d != null ? d : Py.parseDate(r.get("data_recebimento"));
        }
        return Py.parseDate(r.get("data_conclusao"));
    }

    @SuppressWarnings("unchecked")
    public static Map<String, Object> composicao(Conexao con, String visao0, int ano, int mes) {
        String visao = Py.s(visao0).isEmpty() ? "TOTAL" : visao0.toUpperCase();
        if (!(1 <= mes && mes <= 12)) throw new IllegalArgumentException("Mês inválido.");
        int m = mes - 1;
        Map<String, Object> pd = MotorDre.carregar.apply(con);
        Map<String, Object> p = (Map<String, Object>) pd.get("p"), data = (Map<String, Object>) pd.get("data");
        List<Map<String, Object>> plano = (List<Map<String, Object>>) data.getOrDefault("plano", List.of());
        Map<String, Map<Integer, double[]>> L = MotorDre.coletar.coletar(p, data, ano);
        Map<Integer, double[]> lines = MotorDre.consolidar.consolidar(L, visao);
        Map<String, double[]> S = MotorDre.series.series(lines, plano);
        Map<Integer, Object> nome = new HashMap<>();
        for (Map<String, Object> c : plano) nome.put((int) Py.toInt(c.get("codigo")), c.get("nome"));
        Map<String, Object> vazio = new LinkedHashMap<>(data);
        for (String t : TABELAS) vazio.put(t, new ArrayList<>());
        for (String t : List.of("estoque_internas", "nfe_vendas", "bonus_comercial", "bonus_operacional", "creditos_ibs_cbs")) vazio.put(t, new ArrayList<>());

        List<Map<String, Object>> projetos = new ArrayList<>();
        Map<Integer, Double> soma = new HashMap<>();
        for (Integer c : lines.keySet()) soma.put(c, 0.0);
        for (String tab : List.of("instalacao", "manutencao", "continua", "seguros")) {
            for (Map<String, Object> r : (List<Map<String, Object>>) data.getOrDefault(tab, List.of())) {
                LocalDate d = data(tab, r);
                if (d == null || d.getYear() != ano || d.getMonthValue() != mes) continue;
                String emp = Projetos.empresaDe(r, p, tab.equals("continua") || tab.equals("seguros") ? tab : null);
                if (!visao.equals("TOTAL") && !emp.equals(visao)) continue;
                Map<String, Object> so = new LinkedHashMap<>(vazio);
                so.put(tab, new ArrayList<>(List.of(r)));
                Map<Integer, double[]> li = MotorDre.coletar.coletar(p, so, ano).getOrDefault(emp, Map.of());
                Map<String, double[]> Si = MotorDre.series.series(li, plano);
                boolean algum = false;
                for (double[] v : li.values()) if (Math.abs(v[m]) > 0.004) algum = true;
                if (!algum) continue;
                for (Map.Entry<Integer, double[]> en : li.entrySet()) soma.merge(en.getKey(), en.getValue()[m], Double::sum);
                boolean propria = (tab.equals("instalacao") || tab.equals("manutencao")) && !MotorDre.temTerceiro(r.get("equipe"));
                Map<String, Object> x = new LinkedHashMap<>();
                x.put("tab", tab);
                x.put("id", r.get("id"));
                x.put("tipo", TIPOS.get(tab));
                x.put("id_projeto", Py.or(r.get("id_projeto"), Py.or(r.get("id_contrato"), r.get("numero"))));
                x.put("cliente", r.get("cliente"));
                x.put("empresa", emp);
                x.put("equipe_propria", propria);
                for (String k : List.of("rb", "ded", "rl", "cmv", "inst", "lb", "com", "outras")) x.put(k, Py.round(Si.get(k)[m], 2));
                x.put("resultado", Py.round(Si.get("ebitda")[m], 2));
                projetos.add(x);
            }
        }
        projetos.sort((a, b) -> Double.compare(-(double) a.get("rb"), -(double) b.get("rb")));
        List<Map<String, Object>> gerais = new ArrayList<>();
        for (int c : new TreeSet<>(lines.keySet())) {
            double s = soma.getOrDefault(c, 0.0);
            double resto = lines.get(c)[m] - s;
            if (Math.abs(resto) > 0.004) {
                Object[] g = grupo(c);
                gerais.add(Py.map("codigo", (long) c, "nome", nome.getOrDefault(c, ""), "grupo", g[0], "sinal", g[1], "valor", Py.round(resto, 2),
                        "substitui", (c == 15 || c == 16 || c == 21) && Math.abs(s) > 0.004, "na_dre", Py.round(lines.get(c)[m], 2),
                        "nos_projetos", Py.round(s, 2)));
            }
        }
        Map<String, Object> tot = new LinkedHashMap<>();
        for (String k : List.of("rb", "ded", "rl", "cmv", "inst", "lb", "com", "adm", "outras", "ebitda", "fin", "ir", "ll")) tot.put(k, Py.round(S.get(k)[m], 2));
        return Py.map("visao", visao, "ano", (long) ano, "mes", (long) mes, "totais", tot, "projetos", projetos, "gerais", gerais);
    }
}
