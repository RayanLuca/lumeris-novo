package br.com.lumeris.erp.base;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;

/**
 * Parâmetros do sistema (db.get_params / set_params / dados mensais). Os campos calculados que dependem de outros módulos
 * (_notas do fiscal, _regras_com do comercial, requisição do estoque) entram por ganchos que cada módulo liga ao subir.
 */
public final class Params {
    private Params() {}

    // Arrays.asList: contains(null) devolve false (List.of lançava NullPointerException)
    public static final List<String> CHAVES = java.util.Collections.unmodifiableList(java.util.Arrays.asList("empresa", "ano", "mes_fechamento", "regime", "margem_minima",
            "custo_interno_modulo", "estoque_inicial", "valor_modulo_terceirizado", "wp_modulo", "empresa_conta_azul", "iss_aliquota",
            "colaboradores", "saldo_inicial_caixa", "tolerancia_dias", "empresa_padrao_abas", "pis_cofins_modo", "auto_kit", "auto_comissao",
            "auto_iss", "comissao_aliquota", "inadimplencia_dias", "pdd_dias", "folha_fgts_pct", "folha_jornada_horas",
            "folha_meio_periodo_horas", "folha_horas_mes", "folha_tolerancia_atraso_min", "folha_adicional_extra_pct",
            "folha_adicional_domingo_pct", "folha_adicional_extra_clt_pct", "folha_inss_iluminar_pct", "folha_inss_lumeris_pct",
            "folha_provisoes", "folha_dia_adiantamento", "folha_dia_saldo", "folha_dia_util_salario", "folha_dia_fechamento_flash",
            "folha_dia_cooperados", "folha_dia_encargos", "saldo_inicial_iluminar", "saldo_inicial_lumeris", "auto_seguradora",
            "impostos_reais_desde", "vendedores", "fluxo_reserva_meses", "meta_vendas_mes", "bonus_decendio_valor", "bonus_mensal_pct",
            "bonus_trimestre_pct", "bonus_semestre_pct", "bonus_anual_pct", "bonus_parcial_minimo", "bonus_parcial_fator",
            "vendedores_sem_bonus", "lr_depreciacao_mensal", "lr_prejuizo_saldo", "lr_prejuizo_desde"));

    static final List<String> NUM = java.util.Collections.unmodifiableList(java.util.Arrays.asList("margem_minima", "custo_interno_modulo", "estoque_inicial", "valor_modulo_terceirizado",
            "wp_modulo", "iss_aliquota", "colaboradores", "saldo_inicial_caixa", "comissao_aliquota", "saldo_inicial_iluminar",
            "saldo_inicial_lumeris", "inadimplencia_dias", "pdd_dias"));

    /** Indicadores mensais: chave, nome, unidade. */
    public static final List<String[]> INDICADORES_MENSAIS = List.of(
            new String[]{"estoque_saldo", "Saldo de estoque (fim do mês)", "R$"},
            new String[]{"estoque_saidas", "Requisição do mês (material baixado para obras)", "R$"},
            new String[]{"estoque_entradas", "Entradas de estoque no mês (compras)", "R$"},
            new String[]{"caixa_saldo", "Saldo de caixa e aplicações (fim do mês)", "R$"},
            new String[]{"headcount", "Colaboradores (headcount)", "nº"});
    public static final List<String> INDICADORES_GERAIS = java.util.Collections.unmodifiableList(java.util.Arrays.asList("estoque_saldo", "estoque_saidas", "estoque_entradas"));

    /** Ganchos: impostos reais por projeto (fiscal), regras comerciais com vigência, requisição do estoque por (ano, mês). */
    public static volatile Function<Conexao, Object> notasPorProjeto = con -> new LinkedHashMap<>();
    public static volatile Function<Conexao, Object> regrasComerciais = con -> new LinkedHashMap<>();
    public static volatile Function<Conexao, Map<List<Integer>, Double>> requisicaoPorMes = con -> new LinkedHashMap<>();

    private static final ThreadLocal<Boolean> LENDO_NOTAS = ThreadLocal.withInitial(() -> false);

    public static Map<String, Object> get(Conexao con) {
        Map<String, Object> out = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT chave, valor FROM params")) out.put(r.str("chave"), r.get("valor"));
        Map<String, Object> raw = new LinkedHashMap<>(out);
        for (String k : NUM) {
            try {
                out.put(k, Py.toFloat(Py.or(raw.getOrDefault(k, 0L), 0L)));
            } catch (RuntimeException e) {
                out.put(k, 0.0);
            }
        }
        for (String k : List.of("ano", "mes_fechamento", "tolerancia_dias")) {
            try {
                out.put(k, (long) Py.toFloat(Py.or(raw.getOrDefault(k, 0L), 0L)));
            } catch (RuntimeException e) {
                out.put(k, 0L);
            }
        }
        boolean planilha = "planilha".equals(raw.getOrDefault("pis_cofins_modo", "planilha"));
        Map<String, Object> pis = new LinkedHashMap<>();
        List<Object> simples = new ArrayList<>();
        try {
            for (Row e : con.execute("SELECT * FROM empresas").fetchall()) {
                if (Db.ehSimples(e.get("regime"))) {
                    simples.add(e.get("nome"));
                    double efetiva;
                    try {
                        Row r = con.execute("SELECT dados FROM fiscal_empresas WHERE empresa=?", e.get("nome")).fetchone();
                        Map<String, Object> d = r == null ? Map.of() : Json.mapa(r.get("dados"), "{}");
                        efetiva = Py.toFloat(Py.or(d.get("nfse_p_tot_trib_sn"), 0L)) / 100;
                    } catch (RuntimeException ex) {
                        efetiva = 0.0;
                    }
                    pis.put(Py.str(e.get("nome")), efetiva != 0 ? efetiva : Py.toFloat(Py.or(e.get("aliq_simples"), 0L)));
                } else {
                    double a = Py.toFloat(Py.or(e.get("aliq_pis_cofins"), 0L));
                    pis.put(Py.str(e.get("nome")), (planilha || Py.truthy(e.get("estimar_pis_cofins"))) ? (a != 0 ? a : 0.0925) : 0.0);
                }
            }
        } catch (DbErro | IndexOutOfBoundsException ignored) {
            // tabela ainda não existe
        }
        out.put("_pis", pis);
        out.put("_simples", simples);
        if (!LENDO_NOTAS.get()) {
            LENDO_NOTAS.set(true);
            try {
                out.put("_notas", notasPorProjeto.apply(con));
            } catch (RuntimeException e) {
                out.put("_notas", new LinkedHashMap<>());
            } finally {
                LENDO_NOTAS.set(false);
            }
        }
        out.put("_regras_com", regrasComerciais.apply(con));
        return out;
    }

    public static void set(Conexao con, Map<String, Object> valores) {
        Db.comTrava(() -> {
            for (Map.Entry<String, Object> e : valores.entrySet()) {
                if (e.getKey().startsWith("_")) continue;
                con.execute("INSERT INTO params (chave, valor) VALUES (?,?) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor",
                        e.getKey(), Py.str(e.getValue()));
            }
            con.commit();
        });
    }

    /** Parâmetros para a tela: sem os impostos internos por projeto (_notas). */
    public static Map<String, Object> tela(Conexao con) {
        Map<String, Object> p = get(con);
        p.remove("_notas");
        return p;
    }

    public static Map<String, Object> dadosMensais(Conexao con, long ano) {
        Map<String, Object> out = new LinkedHashMap<>();
        for (String[] ind : INDICADORES_MENSAIS) {
            Map<String, Object> m = new LinkedHashMap<>();
            for (String emp : INDICADORES_GERAIS.contains(ind[0]) ? List.of("GERAL") : List.of("ILUMINAR", "LUMERIS")) {
                List<Object> v = new ArrayList<>();
                for (int i = 0; i < 12; i++) v.add(null);
                m.put(emp, v);
            }
            out.put(ind[0], m);
        }
        for (Row r : con.execute("SELECT mes, indicador, empresa, valor FROM dados_mensais WHERE ano=?", ano)) {
            Object ind = out.get(r.str("indicador"));
            long mes = r.lng("mes");
            if (ind instanceof Map<?, ?> m && m.containsKey(r.str("empresa")) && mes >= 1 && mes <= 12) {
                Py.asList(m.get(r.str("empresa"))).set((int) mes - 1, r.get("valor"));
            }
        }
        for (Map.Entry<List<Integer>, Double> e : requisicaoPorMes.apply(con).entrySet()) {
            if (e.getKey().get(0) == ano) Py.asList(Py.asMap(out.get("estoque_saidas")).get("GERAL")).set(e.getKey().get(1) - 1, e.getValue());
        }
        return out;
    }

    public static void setDadosMensais(Conexao con, long ano, Map<String, Object> dados) {
        Db.comTrava(() -> {
            for (Map.Entry<String, Object> e : (dados == null ? Map.<String, Object>of() : dados).entrySet()) {
                String ind = e.getKey();
                if (INDICADORES_MENSAIS.stream().noneMatch(i -> i[0].equals(ind))) continue;
                List<String> validas = INDICADORES_GERAIS.contains(ind) ? List.of("GERAL") : List.of("ILUMINAR", "LUMERIS");
                if (!(e.getValue() instanceof Map<?, ?> porEmp)) continue;
                for (Map.Entry<?, ?> pe : porEmp.entrySet()) {
                    String emp = Py.str(pe.getKey());
                    if (!validas.contains(emp)) continue;
                    List<Object> vals = pe.getValue() instanceof List<?> l ? Py.asList(l) : List.of();
                    for (int m = 1; m <= Math.min(12, vals.size()); m++) {
                        Object v0 = vals.get(m - 1);
                        Double v;
                        try {
                            v = v0 == null || "".equals(v0) ? null : Py.toFloat(v0);
                        } catch (RuntimeException ex) {
                            v = null;
                        }
                        if (v != null && (v.isNaN() || v.isInfinite())) v = null;
                        if (v == null) {
                            con.execute("DELETE FROM dados_mensais WHERE ano=? AND mes=? AND indicador=? AND empresa=?", ano, m, ind, emp);
                        } else {
                            con.execute("INSERT INTO dados_mensais (ano, mes, indicador, empresa, valor) VALUES (?,?,?,?,?) "
                                    + "ON CONFLICT(ano,mes,indicador,empresa) DO UPDATE SET valor=excluded.valor", ano, m, ind, emp, v);
                        }
                    }
                }
            }
            con.commit();
        });
    }
}
