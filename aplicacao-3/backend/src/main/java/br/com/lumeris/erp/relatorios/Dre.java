package br.com.lumeris.erp.relatorios;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Json;
import br.com.lumeris.erp.base.Params;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.fin.Projetos;
import br.com.lumeris.erp.comercial.ComercialRegras;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;

/** Motor da DRE gerencial (dre.py): regime de competência; projetos reconhecidos na entrega técnica. */
public final class Dre {
    private Dre() {}

    public static final List<String> EMPRESAS = U.lista(Py.EMPRESAS);
    public static final List<String> VISOES = U.lista("TOTAL", "ILUMINAR", "LUMERIS");
    static final List<Integer> INST_COD = U.lista(20, 21, 22, 23, 24, 25, 26, 27, 62, 73);
    static final List<Integer> ADM_COD = U.lista(34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 63, 65);
    static final List<Integer> RB_COD = U.lista(1, 2, 3, 4, 5, 6, 64);
    static final List<Integer> DED_COD = U.lista(7, 8, 9, 10, 11, 12, 13, 66, 67);
    static final List<Integer> COM_COD = U.lista(28, 29, 30, 31, 32, 33, 70);
    static final List<Integer> CMV_COD = U.lista(14, 15, 16, 17, 18, 19);
    static final int COD_REPASSE = 68;
    static final List<Integer> OUTRAS_REC = U.lista(49, 52);
    static final List<Integer> OUTRAS_DESP = U.lista(50, 51);
    static final Set<Integer> FORA_DRE = U.set(69, 71, 72);
    static final List<Integer> FORA_COD = U.lista(71, 72, 69);
    public static final int ANO_CBS = 2027;
    static final Set<Integer> COD_FOLHA = U.set(25, 26, 30, 34, 35, 42, 46);
    static final Set<Integer> COD_GUIA_MES_SEGUINTE = U.set(10, 44, 45);
    static final int DIA_LIMITE_FOLHA = 10;
    static final String[] TABS = {"instalacao", "manutencao", "continua", "seguros", "custos", "operacional"};

    /** Chave do rastro: (empresa, código, mês 0-11). */
    public record Chave(String emp, int code, int m) {}

    /** competencia_custo: (ano, mês) da DRE de um lançamento de Custos. */
    static int[] competenciaCusto(Map<String, Object> r, int ano, int mes) {
        Integer code = U.intOuNulo(r.get("codigo"));
        if (code == null) return new int[] {ano, mes};
        String ref = Py.s(r.get("folha_ref"));
        if (ref.length() >= 4 && digitos(ref.substring(0, 4)) && ref.length() >= 5 && ref.charAt(4) == '-'
                && digitos(ref.substring(5, Math.min(7, ref.length()))) && (COD_FOLHA.contains(code) || COD_GUIA_MES_SEGUINTE.contains(code))) {
            return new int[] {Integer.parseInt(ref.substring(0, 4)), Integer.parseInt(ref.substring(5, Math.min(7, ref.length())))};
        }
        int[] anterior = mes == 1 ? new int[] {ano - 1, 12} : new int[] {ano, mes - 1};
        if (COD_GUIA_MES_SEGUINTE.contains(code)) return anterior;
        if (COD_FOLHA.contains(code)) {
            LocalDate d = Py.parseDate(r.get("vencimento"));
            if (d == null) d = Py.parseDate(r.get("data_pagamento"));
            int dia;
            if (d != null) dia = d.getDayOfMonth();
            else {
                double nd = Py.num(r.get("dia"));
                dia = nd != 0 ? (int) nd : 0;
            }
            if (1 <= dia && dia <= DIA_LIMITE_FOLHA) return anterior;
        }
        return new int[] {ano, mes};
    }

    private static boolean digitos(String s) {
        return !s.isEmpty() && s.chars().allMatch(Character::isDigit);
    }

    // ------------------------------------------------------------------ leitura
    /** load_all: parâmetros e todas as tabelas de uma vez. Devolve {p, data}. */
    public static Carga loadAll(Conexao con) {
        Map<String, Object> p = Params.get(con);
        Map<String, Object> data = new LinkedHashMap<>();
        for (String t : TABS) data.put(t, Row.dicts(con.execute("SELECT * FROM " + t + " ORDER BY id").fetchall()));
        List<Map<String, Object>> dm = Row.dicts(con.execute("SELECT * FROM dados_mensais").fetchall());
        Map<String, Object[]> baixas = new LinkedHashMap<>();
        for (Row b : con.execute("SELECT origem, ref, SUM(COALESCE(baixa_valor, valor)) AS s, MAX(baixa_data) AS d "
                + "FROM contas_parcelas WHERE baixa_data IS NOT NULL GROUP BY origem, ref")) {
            baixas.put(chaveBaixa(b.get("origem"), b.get("ref")), new Object[] {Py.truthy(b.get("s")) ? Py.num(b.get("s")) : 0.0, b.get("d")});
        }
        data.put("contas_baixas", baixas);
        Map<String, List<Map<String, Object>>> parcelas = new LinkedHashMap<>();
        for (Row b : con.execute("SELECT * FROM contas_parcelas ORDER BY data_prevista, n")) {
            parcelas.computeIfAbsent(chaveBaixa(b.get("origem"), b.get("ref")), k -> new ArrayList<>()).add(b.dict());
        }
        data.put("parcelas", parcelas);
        data.put("estoque_internas", Ganchos.saidasInternas.apply(con));
        data.put("nfe_vendas", Ganchos.vendasParaDre.apply(con));
        data.put("creditos_ibs_cbs", Ganchos.creditosIbsCbs.apply(con));
        data.put("dados_mensais", aplicarRequisicao(dm, Params.requisicaoPorMes.apply(con)));
        data.put("plano", Row.dicts(con.execute("SELECT * FROM plano_contas ORDER BY codigo").fetchall()));
        Map<String, Map<String, Object>> emps = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT * FROM empresas")) emps.put(Py.str(r.get("nome")), r.dict());
        data.put("empresas", emps);
        Map<Object, Object> pv = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT id, vig_inicio, primeiro_vencimento FROM preventiva")) pv.put(r.get("id"), Py.or(r.get("vig_inicio"), r.get("primeiro_vencimento")));
        data.put("preventiva_venda", pv);
        data.put("bonus_comercial", ComercialMetas.itensDre(con, p, null));
        data.put("bonus_operacional", Ganchos.bonusCustosEquipe.apply(con));
        return new Carga(p, data);
    }

    /** O par (p, data) que o Python passa como "loaded". */
    public record Carga(Map<String, Object> p, Map<String, Object> data) {
        /** Cópia rasa (o {**data, ...} do Python). */
        public Carga copia() {
            return new Carga(p, new LinkedHashMap<>(data));
        }
    }

    static String chaveBaixa(Object origem, Object ref) {
        return Py.str(origem) + "\u0000" + Py.str(ref);
    }

    /** data["contas_baixas"].get((tab, str(id))): {soma, data} ou null. */
    @SuppressWarnings("unchecked")
    static Object[] baixa(Map<String, Object> data, String tab, Object id) {
        Object b = data.get("contas_baixas");
        if (!(b instanceof Map<?, ?> m)) return null;
        return ((Map<String, Object[]>) m).get(chaveBaixa(tab, id));
    }

    static List<Map<String, Object>> aplicarRequisicao(List<Map<String, Object>> linhas, Map<List<Integer>, Double> req) {
        if (req == null || req.isEmpty()) return linhas;
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> r : linhas) {
            boolean tira = "estoque_saidas".equals(r.get("indicador"))
                    && req.containsKey(U.lista((int) Py.toInt(r.get("ano")), (int) Py.toInt(r.get("mes"))));
            if (!tira) out.add(r);
        }
        for (Map.Entry<List<Integer>, Double> e : req.entrySet()) {
            out.add(Py.map("ano", (long) e.getKey().get(0), "mes", (long) e.getKey().get(1), "indicador", "estoque_saidas", "empresa", "GERAL",
                    "valor", e.getValue()));
        }
        return out;
    }

    public static boolean isTerceirizada(Object equipe) {
        return Py.s(equipe).strip().toLowerCase().startsWith("terc");
    }

    public static boolean isMista(Object equipe) {
        return Py.s(equipe).strip().toLowerCase().startsWith("mist");
    }

    public static boolean temTerceiro(Object equipe) {
        return isTerceirizada(equipe) || isMista(equipe);
    }

    public static String empresaDo(Map<String, Object> r, Map<String, Object> p, String tabela) {
        String chave = "continua".equals(tabela) || "seguros".equals(tabela) ? "empresa_padrao_abas" : "empresa_conta_azul";
        return Py.normEmpresa(r.get("empresa"), Py.normEmpresa(Py.or(p.get(chave), p.get("empresa_conta_azul"))));
    }

    public static String empresaDo(Map<String, Object> r, Map<String, Object> p) {
        return empresaDo(r, p, null);
    }

    static boolean flag(Map<String, Object> p, String chave) {
        Object v = p.containsKey(chave) ? p.get(chave) : "0";
        return U.lista("1", "true", "sim", "s", "on").contains(Py.str(v).strip().toLowerCase());
    }

    static Integer tipoSeguro(Map<String, Object> r) {
        String n = Py.s(r.get("numero")).strip().toUpperCase();
        if (n.startsWith("IMS")) return 5;
        if (n.startsWith("ISS")) return 6;
        return null;
    }

    static LocalDate corteReais(Map<String, Object> p) {
        LocalDate d = Py.parseDate(p.get("impostos_reais_desde"));
        return d != null ? d : LocalDate.of(2026, 12, 1);
    }

    static Object pisModo(Map<String, Object> p) {
        return p.containsKey("pis_cofins_modo") ? p.get("pis_cofins_modo") : "planilha";
    }

    // ------------------------------------------------------------------ collect
    /** Resultado do collect: L[empresa][código] = 12 meses, e os avisos. */
    public record Coleta(Map<String, Map<Integer, double[]>> L, Map<String, Object> aviso) {}

    public static Coleta collect(Map<String, Object> p, Map<String, Object> data, int ano) {
        return collect(p, data, ano, true, null);
    }

    public static Coleta collect(Map<String, Object> p, Map<String, Object> data, int ano, boolean soReais, Map<Chave, List<Map<String, Object>>> rastro) {
        return new Coletor(p, data, ano, soReais, rastro).rodar();
    }

    private static final class Coletor {
        final Map<String, Object> p, data;
        final int ano;
        final boolean soReais;
        final Map<Chave, List<Map<String, Object>>> rastro;
        final Map<String, Object> orig = new LinkedHashMap<>();
        final Map<List<Integer>, List<Map<String, Object>>> pisRastro = new LinkedHashMap<>();
        final Map<String, Map<Integer, double[]>> L = new LinkedHashMap<>();
        final Map<String, Object> aviso = new LinkedHashMap<>();
        final Map<String, double[]> autoAmt = new LinkedHashMap<>();
        final Map<String, double[]> pisAuto = new LinkedHashMap<>();
        final LocalDate corte;
        boolean autoKit, autoCom, autoSeg, autoIss;

        Coletor(Map<String, Object> p, Map<String, Object> data, int ano, boolean soReais, Map<Chave, List<Map<String, Object>>> rastro) {
            this.p = p;
            this.data = data;
            this.ano = ano;
            this.soReais = soReais;
            this.rastro = rastro;
            this.corte = corteReais(p);
        }

        void de(Object... kv) {
            if (rastro == null) return;
            orig.clear();
            for (int i = 0; i + 1 < kv.length; i += 2) {
                Object v = kv[i + 1];
                if (v != null && !"".equals(v)) orig.put(String.valueOf(kv[i]), v);
            }
        }

        void anota(String emp, int code, int m, double v, Map<String, Object> extra) {
            if (rastro != null && v != 0) {
                Map<String, Object> it = new LinkedHashMap<>(orig);
                if (extra != null) it.putAll(extra);
                it.put("valor", Py.round(v, 2));
                rastro.computeIfAbsent(new Chave(emp, code, m), k -> new ArrayList<>()).add(it);
            }
        }

        void add(String emp, int code, LocalDate d, double v, boolean auto) {
            if (d == null || d.getYear() != ano || v == 0 || !L.get(emp).containsKey(code)) return;
            L.get(emp).get(code)[d.getMonthValue() - 1] += v;
            anota(emp, code, d.getMonthValue() - 1, v, auto ? Py.map("auto", true) : null);
            if (auto) autoAmt.computeIfAbsent(emp + "|" + code, k -> new double[12])[d.getMonthValue() - 1] += v;
        }

        void add(String emp, int code, LocalDate d, double v) {
            add(emp, code, d, v, false);
        }

        @SuppressWarnings("unchecked")
        void ibsCbs(String emp, LocalDate d, double ibs, double cbs) {
            if (d == null || d.getYear() != ano) return;
            if (ano >= ANO_CBS) {
                add(emp, 66, d, cbs);
                add(emp, 67, d, ibs);
            } else {
                ((Map<String, double[]>) aviso.get("ibs_cbs_teste")).get(emp)[d.getMonthValue() - 1] += ibs + cbs;
            }
        }

        @SuppressWarnings("unchecked")
        void tributos(String tab, Map<String, Object> r, String emp, LocalDate d) {
            Map<String, Object> imp = Projetos.impostos(tab, r, p, false);
            if (soReais && d != null && !d.isBefore(corte) && !"notas".equals(imp.get("fonte"))) {
                if (d.getYear() == ano && (Py.truthy(imp.get("emitida")) || U.lista("1", "1.0", "True").contains(Py.s(r.get("simular_impostos"))))) {
                    ((List<Object>) aviso.get("projeto_sem_nota")).add(Py.map("projeto", Py.or(Py.or(r.get("id_projeto"), r.get("id_contrato")), r.get("numero")),
                            "cliente", r.get("cliente"), "conclusao", d.toString(), "tab", tab, "id", r.get("id")));
                }
                return;
            }
            if (rastro != null) {
                orig.put("fonte_imposto", "notas".equals(imp.get("fonte")) ? "notas emitidas no sistema" : "cadastro do projeto (status e valor da NF)");
                if (Py.truthy(imp.get("notas"))) orig.put("notas", imp.get("notas"));
                orig.put("base", Py.round(Py.truthy(imp.get("base")) ? Py.num(imp.get("base")) : 0.0, 2));
            }
            if (autoIss) add(emp, 9, d, Py.num(imp.get("iss")));
            add(emp, 7, d, Py.num(imp.get("icms")));
            ibsCbs(emp, d, Py.num(imp.get("ibs")), Py.num(imp.get("cbs")));
            if (!Py.truthy(imp.get("simples")) && d != null && d.getYear() == ano && ano < ANO_CBS) {
                double venda = Py.num(imp.get("venda"));
                pisAuto.get(emp)[d.getMonthValue() - 1] += venda;
                if (rastro != null && venda != 0) {
                    Map<String, Object> it = new LinkedHashMap<>(orig);
                    it.put("valor", Py.round(venda, 2));
                    pisRastro.computeIfAbsent(U.lista(EMPRESAS.indexOf(emp), d.getMonthValue() - 1), k -> new ArrayList<>()).add(it);
                }
            }
            for (String k : U.lista("fonte_imposto", "notas", "base")) orig.remove(k);
        }

        static String rot(Object a, Object b) {
            return Py.s(a) + " · " + Py.s(b);
        }

        @SuppressWarnings("unchecked")
        Coleta rodar() {
            List<Map<String, Object>> plano = U.lm(data.get("plano"));
            for (String e : EMPRESAS) {
                Map<Integer, double[]> x = new LinkedHashMap<>();
                for (Map<String, Object> c : plano) x.put(U.cod(c.get("codigo")), new double[12]);
                L.put(e, x);
                pisAuto.put(e, new double[12]);
            }
            Map<String, double[]> t1 = new LinkedHashMap<>(), t2 = new LinkedHashMap<>(), t3 = new LinkedHashMap<>();
            for (String e : EMPRESAS) {
                t1.put(e, new double[12]);
                t2.put(e, new double[12]);
                t3.put(e, new double[12]);
            }
            aviso.put("sem_codigo", new ArrayList<>());
            aviso.put("sem_equipe", new ArrayList<>());
            aviso.put("pis_cofins_estimado", new ArrayList<>());
            aviso.put("status_fora", new ArrayList<>());
            aviso.put("seguro_sem_prefixo", new ArrayList<>());
            aviso.put("pis_cofins_real_ignorado", 0L);
            aviso.put("pagamento_via_projeto", new ArrayList<>());
            aviso.put("ibs_cbs_teste", t1);
            aviso.put("custos_receita_64", new ArrayList<>());
            aviso.put("nfe_avulsa_cliente_projeto", new ArrayList<>());
            aviso.put("ibs_cbs_credito_teste", t2);
            aviso.put("ibs_cbs_credito", t3);
            aviso.put("credito_sem_direito", 0.0);
            aviso.put("projeto_sem_nota", new ArrayList<>());
            aviso.put("impostos_reais_desde", corte.toString());
            aviso.put("provisao_competencia", new ArrayList<>());
            Map<Integer, Map<String, Object>> viaProjeto = new java.util.TreeMap<>();
            autoKit = flag(p, "auto_kit");
            autoCom = flag(p, "auto_comissao");
            autoSeg = flag(p, "auto_seguradora");
            autoIss = flag(p, "auto_iss");

            for (Map<String, Object> r : U.lm(data.get("instalacao"))) {
                LocalDate d = Py.parseDate(r.get("data_conclusao"));
                if (d == null) continue;
                String emp = empresaDo(r, p);
                de("tipo", "projeto", "tab", "instalacao", "id", r.get("id"), "rotulo", rot(r.get("id_projeto"), r.get("cliente")),
                        "data", d.toString(), "regra", "entrega técnica (data de conclusão)");
                add(emp, 1, d, Py.num(r.get("venda_valor")));
                if (autoKit) {
                    add(emp, 14, d, Py.num(r.get("compra_kit")));
                    add(emp, 68, d, Py.num(r.get("repasse_valor")));
                }
                add(emp, 15, d, Py.num(r.get("material")), true);
                add(emp, 16, d, Py.num(r.get("material_externo")), true);
                if (temTerceiro(r.get("equipe"))) add(emp, 20, d, Projetos.instalacaoEfetiva(r, p));
                else if (Py.s(r.get("equipe")).strip().isEmpty() && d.getYear() == ano) ((List<Object>) aviso.get("sem_equipe")).add(r.get("id_projeto"));
                add(emp, 21, d, Py.num(r.get("art")), true);
                if (autoCom) add(emp, 28, d, Projetos.comissaoEfetiva(r, p));
                tributos("instalacao", r, emp, d);
            }

            for (Map<String, Object> r : U.lm(data.get("manutencao"))) {
                LocalDate d = Py.parseDate(r.get("data_conclusao"));
                if (d == null) continue;
                String emp = empresaDo(r, p);
                de("tipo", "projeto", "tab", "manutencao", "id", r.get("id"), "rotulo", rot(r.get("id_projeto"), r.get("cliente")),
                        "data", d.toString(), "regra", "entrega técnica (data de conclusão)");
                add(emp, 2, d, Py.num(r.get("venda_valor")));
                if (temTerceiro(r.get("equipe"))) add(emp, 20, d, Py.num(r.get("instalacao")));
                add(emp, 15, d, Py.num(r.get("material")), true);
                add(emp, 16, d, Py.num(r.get("material_externo")), true);
                add(emp, 21, d, Py.num(r.get("art")), true);
                if (autoCom) add(emp, 28, d, Projetos.comissaoEfetiva(r, p, "manutencao", null, null));
                tributos("manutencao", r, emp, d);
            }

            Map<Object, Object> pv = data.get("preventiva_venda") instanceof Map<?, ?> m ? (Map<Object, Object>) m : Map.of();
            for (Map<String, Object> r : U.lm(data.get("continua"))) {
                if (!Py.s(r.get("status")).strip().toUpperCase().equals("PAGO")) continue;
                LocalDate d = Py.parseDate(r.get("vencimento"));
                if (d == null) continue;
                String emp = empresaDo(r, p, "continua");
                de("tipo", "projeto", "tab", "continua", "id", r.get("id"), "rotulo", rot(r.get("id_contrato"), r.get("cliente")) + " (boleto pago)",
                        "data", d.toString(), "regra", "boleto PAGO, no mês do vencimento");
                add(emp, 3, d, Py.num(r.get("venda_valor")));
                if (temTerceiro(r.get("equipe"))) add(emp, 20, d, Py.num(r.get("instalacao")));
                add(emp, 15, d, Py.num(r.get("material")), true);
                add(emp, 16, d, Py.num(r.get("material_externo")), true);
                add(emp, 21, d, Py.num(r.get("art")), true);
                if (autoCom) {
                    Object vendaCt = Py.or(r.get("contrato_id") == null ? null : pv.get(r.get("contrato_id")), r.get("vencimento"));
                    add(emp, 28, d, Projetos.comissaoEfetiva(r, p, "continua", Py.truthy(vendaCt) ? vendaCt : null, null));
                }
                tributos("continua", r, emp, d);
            }

            for (Map<String, Object> r : U.lm(data.get("seguros"))) {
                LocalDate d = Py.parseDate(r.get("data"));
                if (d == null) d = Py.parseDate(r.get("data_recebimento"));
                if (d == null || d.getYear() != ano) continue;
                String emp = empresaDo(r, p, "seguros");
                de("tipo", "projeto", "tab", "seguros", "id", r.get("id"), "rotulo", rot(r.get("numero"), r.get("cliente")), "data", d.toString());
                Integer code = tipoSeguro(r);
                if (code == null) {
                    if (Py.num(r.get("valor")) != 0) ((List<Object>) aviso.get("seguro_sem_prefixo")).add(r.get("numero"));
                    continue;
                }
                add(emp, code, d, Py.num(r.get("valor")));
                tributos("seguros", r, emp, d);
                if (autoSeg) add(emp, 27, d, Py.num(r.get("seguradora")));
                if (autoCom) add(emp, 28, d, Projetos.comissaoEfetiva(r, p, "seguros", null, Py.num(r.get("valor"))));
            }

            for (Map<String, Object> b : U.lm(data.get("bonus_comercial"))) {
                LocalDate d = Py.parseDate(b.get("data"));
                if (d == null || d.getYear() != ano) continue;
                de("tipo", "bonus", "rotulo", b.get("rotulo"), "data", d.toString(), "regra", b.get("regra"));
                for (Map.Entry<String, Object> e : Py.asMap(Py.or(b.get("por_empresa"), Map.of())).entrySet()) {
                    if (L.containsKey(e.getKey())) add(e.getKey(), 70, d, Py.num(e.getValue()));
                }
            }

            for (Map<String, Object> b : U.lm(data.get("bonus_operacional"))) {
                LocalDate d = Py.parseDate(b.get("data"));
                if (d == null || d.getYear() != ano) continue;
                de("tipo", "projeto", "tab", "instalacao", "id", b.get("ref"), "rotulo", b.get("rotulo"), "data", d.toString(), "regra", "bonificação operacional");
                add(empresaDo(b, p), 73, d, Py.num(b.get("valor")));
            }

            Map<String, Object> pis = Py.asMap(Py.or(p.get("_pis"), Map.of()));
            Map<String, Map<String, Object>> empresas = (Map<String, Map<String, Object>>) data.get("empresas");
            for (Map<String, Object> v : U.lm(data.get("nfe_vendas"))) {
                LocalDate d = Py.parseDate(v.get("data"));
                String emp = Py.normEmpresa(v.get("empresa"), "ILUMINAR");
                String dtxt = Py.s(v.get("data"));
                de("tipo", "nota", "nota_id", v.get("id"), "notas", Py.list(v.get("id")), "rotulo", "NF-e " + Py.s(v.get("numero")) + " · " + Py.s(v.get("cliente")),
                        "data", dtxt.substring(0, Math.min(10, dtxt.length())), "regra", "NF-e de produto sem projeto, no mês da emissão");
                List<Object> linhas = Py.asList(v.get("linhas"));
                for (Object x : linhas) {
                    List<Object> cv = Py.asList(x);
                    add(emp, (int) Py.toInt(cv.get(0)), d, Py.num(cv.get(1)));
                }
                ibsCbs(emp, d, Py.num(v.get("ibs")), Py.num(v.get("cbs")));
                Map<String, Object> cfgE = empresas.get(emp);
                if (d != null && d.getYear() == ano && ano < ANO_CBS && !Db.ehSimples(cfgE == null ? null : cfgE.get("regime"))) {
                    pisAuto.get(emp)[d.getMonthValue() - 1] += Py.num(v.get("base_pis")) * Py.num(pis.get(emp));
                    if (rastro != null && Py.num(v.get("base_pis")) != 0) {
                        Map<String, Object> it = new LinkedHashMap<>(orig);
                        it.put("base", Py.round(Py.num(v.get("base_pis")), 2));
                        it.put("valor", Py.round(Py.num(v.get("base_pis")) * Py.num(pis.get(emp)), 2));
                        pisRastro.computeIfAbsent(U.lista(EMPRESAS.indexOf(emp), d.getMonthValue() - 1), k -> new ArrayList<>()).add(it);
                    }
                }
                if (!linhas.isEmpty() && Py.toInt(Py.asList(linhas.get(0)).get(0)) == 64 && d != null && d.getYear() == ano) {
                    String proj = projetoDoCliente(data, v.get("tomador"), v.get("cliente"));
                    if (proj != null) {
                        ((List<Object>) aviso.get("nfe_avulsa_cliente_projeto")).add(Py.map("nota", v.get("numero"), "empresa", emp, "data", v.get("data"),
                                "cliente", v.get("cliente"), "projeto", proj));
                    }
                }
            }

            for (Map<String, Object> c : U.lm(data.get("creditos_ibs_cbs"))) {
                LocalDate d = Py.parseDate(c.get("data"));
                if (d == null || d.getYear() != ano) continue;
                String emp = Py.normEmpresa(c.get("empresa"), "ILUMINAR");
                if (!Py.truthy(c.get("credito"))) {
                    aviso.put("credito_sem_direito", Py.num(aviso.get("credito_sem_direito")) + Py.num(c.get("cbs")) + Py.num(c.get("ibs")));
                    continue;
                }
                double cred = Py.num(c.get("cbs")) + Py.num(c.get("ibs"));
                t3.get(emp)[d.getMonthValue() - 1] += cred;
                if (ano >= ANO_CBS) {
                    L.get(emp).get(66)[d.getMonthValue() - 1] -= Py.num(c.get("cbs"));
                    L.get(emp).get(67)[d.getMonthValue() - 1] -= Py.num(c.get("ibs"));
                    String dtxt = Py.s(c.get("data"));
                    de("tipo", "nota_recebida", "recebida_id", c.get("id"), "rotulo", "Crédito da NF de compra " + Py.s(c.get("numero")) + " · " + Py.s(c.get("fornecedor")),
                            "data", dtxt.substring(0, Math.min(10, dtxt.length())));
                    anota(emp, 66, d.getMonthValue() - 1, -Py.num(c.get("cbs")), null);
                    anota(emp, 67, d.getMonthValue() - 1, -Py.num(c.get("ibs")), null);
                } else {
                    t2.get(emp)[d.getMonthValue() - 1] += cred;
                }
            }

            Set<List<Object>> manual = new LinkedHashSet<>();
            for (Map<String, Object> r : U.lm(data.get("custos"))) {
                double v = Py.num(r.get("valor"));
                if (v == 0) continue;
                int aL = U.i0(r.get("ano")), mesL = U.i0(r.get("mes"));
                if (!(1 <= mesL && mesL <= 12) || (aL != ano && aL != ano + 1)) continue;
                int[] comp = competenciaCusto(r, aL, mesL);
                int aC = comp[0], mes = comp[1];
                if (aC != ano || !(1 <= mes && mes <= 12)) continue;
                String st = Py.s(r.get("status")).strip().toUpperCase();
                boolean mesmo = aC == aL && mes == mesL;
                if (st.equals("AGENDADO") && !mesmo) {
                    ((List<Object>) aviso.get("provisao_competencia")).add(Py.map("descricao", r.get("descricao"), "mes", (long) mes, "valor", v));
                } else if (!st.equals("OK")) {
                    ((List<Object>) aviso.get("status_fora")).add(Py.map("descricao", r.get("descricao"), "mes", (long) mes, "status", Py.or(r.get("status"), "(vazio)")));
                    continue;
                }
                String emp = empresaDo(r, p);
                Object dataR = Py.or(Py.or(r.get("data_pagamento"), r.get("vencimento")), ano + "-" + U.txt2(mes) + "-01");
                de("tipo", "custo", "tab", "custos", "id", r.get("id"), "rotulo", Py.or(r.get("descricao"), "(sem descrição)"), "fornecedor", r.get("fornecedor"),
                        "data", dataR, "regra", mesmo ? "Custos fixos / variáveis (mês do lançamento)"
                                : "competência " + U.txt2(mes) + "/" + aC + " (lançado em " + U.txt2(mesL) + "/" + aL + ": folha e guias entram no mês a que se referem)");
                Object code = r.get("codigo");
                Object sp = r.get("so_pagamento");
                boolean temCod = code != null && !"".equals(code);
                boolean gerado = false;
                if (temCod) {
                    int c = (int) Py.toInt(code);
                    gerado = c == 14 ? autoKit : c == 28 ? autoCom : c == 9 ? autoIss : c == 20;
                }
                boolean sp1 = (sp instanceof Number n && n.doubleValue() == 1) || Boolean.TRUE.equals(sp);
                if (sp1 || ((sp == null || "".equals(sp)) && gerado)) {
                    if (temCod) {
                        int c = (int) Py.toInt(code);
                        Map<String, Object> x = viaProjeto.computeIfAbsent(c, k -> Py.map("codigo", (long) k, "qtd", 0L, "valor", 0.0));
                        x.put("qtd", (long) x.get("qtd") + 1);
                        x.put("valor", (double) x.get("valor") + v);
                    }
                    continue;
                }
                if (!temCod) {
                    ((List<Object>) aviso.get("sem_codigo")).add(Py.map("descricao", r.get("descricao"), "mes", (long) mes, "empresa", emp, "valor", v));
                    continue;
                }
                int c = (int) Py.toInt(code);
                if (c == 8 && "planilha".equals(pisModo(p))) {
                    aviso.put("pis_cofins_real_ignorado", (long) aviso.get("pis_cofins_real_ignorado") + 1);
                    continue;
                }
                if (c == 15 || c == 16 || c == 21) manual.add(U.lista(emp, c, mes - 1));
                if (c == 64) ((List<Object>) aviso.get("custos_receita_64")).add(Py.map("descricao", r.get("descricao"), "mes", (long) mes, "empresa", emp, "valor", v));
                add(emp, c, LocalDate.of(ano, mes, 1), v);
            }

            for (Map<String, Object> s : U.lm(data.get("estoque_internas"))) {
                String dtxt = Py.s(s.get("data"));
                de("tipo", "estoque", "id", s.get("id"), "rotulo", "Requisição do estoque · " + Py.or(s.get("centro"), "centro interno"),
                        "data", dtxt.substring(0, Math.min(10, dtxt.length())));
                add(Py.normEmpresa(s.get("empresa"), "ILUMINAR"), (int) Py.toInt(s.get("codigo")), Py.parseDate(s.get("data")), Py.num(s.get("valor")));
            }

            aviso.put("pagamento_via_projeto", new ArrayList<>(viaProjeto.values()));

            for (List<Object> k : manual) {
                String emp = (String) k.get(0);
                int code = (int) k.get(1), m = (int) k.get(2);
                double[] a = autoAmt.get(emp + "|" + code);
                L.get(emp).get(code)[m] -= a == null ? 0.0 : a[m];
                Chave ch = new Chave(emp, code, m);
                if (rastro != null && rastro.containsKey(ch)) {
                    List<Map<String, Object>> f = new ArrayList<>();
                    for (Map<String, Object> x : rastro.get(ch)) if (!Py.truthy(x.get("auto"))) f.add(x);
                    rastro.put(ch, f);
                }
            }

            Object modo = pisModo(p);
            for (String emp : EMPRESAS) {
                Map<String, Object> cfg = empresas.getOrDefault(emp, Map.of());
                if (Db.ehSimples(cfg.get("regime"))) continue;
                for (int m = 0; m < 12; m++) {
                    if ("planilha".equals(modo)) {
                        L.get(emp).get(8)[m] = pisAuto.get(emp)[m];
                        if (rastro != null) rastro.put(new Chave(emp, 8, m), pisRastro.getOrDefault(U.lista(EMPRESAS.indexOf(emp), m), new ArrayList<>()));
                    } else if (Py.truthy(cfg.get("estimar_pis_cofins")) && pisAuto.get(emp)[m] != 0 && L.get(emp).get(8)[m] == 0) {
                        L.get(emp).get(8)[m] = pisAuto.get(emp)[m];
                        if (rastro != null) rastro.put(new Chave(emp, 8, m), pisRastro.getOrDefault(U.lista(EMPRESAS.indexOf(emp), m), new ArrayList<>()));
                        ((List<Object>) aviso.get("pis_cofins_estimado")).add(Py.map("empresa", emp, "mes", (long) (m + 1)));
                    }
                }
            }
            // avisos com séries: listas no JSON
            for (String k : U.lista("ibs_cbs_teste", "ibs_cbs_credito_teste", "ibs_cbs_credito")) {
                Map<String, Object> out = new LinkedHashMap<>();
                for (Map.Entry<String, double[]> e : ((Map<String, double[]>) aviso.get(k)).entrySet()) out.put(e.getKey(), e.getValue());
                aviso.put(k, out);
            }
            return new Coleta(L, aviso);
        }
    }

    static String projetoDoCliente(Map<String, Object> data, Object doc, Object nome) {
        String d = Py.s(doc).replaceAll("\\D", "");
        String alvo = Py.s(nome).replaceAll("\\s+", " ").strip().toUpperCase();
        for (String tab : U.lista("instalacao", "manutencao")) {
            for (Map<String, Object> r : U.lm(data.get(tab))) {
                String cli = Py.s(r.get("cliente")).replaceAll("\\s+", " ").strip().toUpperCase();
                String docR = Py.s(Py.or(r.get("cpf_cnpj"), r.get("documento"))).replaceAll("\\D", "");
                if ((!d.isEmpty() && !docR.isEmpty() && d.equals(docR))
                        || (!alvo.isEmpty() && alvo.length() >= 6 && !cli.isEmpty() && (cli.contains(alvo) || alvo.contains(cli)))) {
                    return (Py.s(r.get("id_projeto")) + " " + Py.s(r.get("cliente"))).strip();
                }
            }
        }
        return null;
    }

    // ------------------------------------------------------------------ consolidação e séries
    /** consolidar: (linhas da visão, eliminado intragrupo). */
    public record Consolidado(Map<Integer, double[]> lines, Map<Integer, double[]> eliminado) {}

    public static Consolidado consolidar(Map<String, Map<Integer, double[]>> L, String visao) {
        visao = (visao == null || visao.isEmpty() ? "TOTAL" : visao).toUpperCase();
        Map<Integer, double[]> out = new LinkedHashMap<>();
        Map<Integer, double[]> elim = new LinkedHashMap<>();
        if (visao.equals("TOTAL")) {
            for (Integer c : L.get(EMPRESAS.get(0)).keySet()) {
                double[] v = new double[12];
                for (int m = 0; m < 12; m++) {
                    double s = 0;
                    for (String e : EMPRESAS) s += L.get(e).get(c)[m];
                    v[m] = s;
                }
                out.put(c, v);
            }
            elim.put(51, out.get(51).clone());
            elim.put(52, out.get(52).clone());
            out.put(51, new double[12]);
            out.put(52, new double[12]);
            return new Consolidado(out, elim);
        }
        for (Map.Entry<Integer, double[]> e : L.get(visao).entrySet()) out.put(e.getKey(), e.getValue().clone());
        elim.put(51, new double[12]);
        elim.put(52, new double[12]);
        return new Consolidado(out, elim);
    }

    static double[] sum(Map<Integer, double[]> lines, Collection<Integer> codes) {
        double[] out = new double[12];
        for (int m = 0; m < 12; m++) {
            double s = 0;
            for (Integer c : codes) s += lines.get(c)[m];
            out[m] = s;
        }
        return out;
    }

    static double[] sub(double[] a, double[] b) {
        double[] out = new double[Math.min(a.length, b.length)];
        for (int i = 0; i < out.length; i++) out[i] = a[i] - b[i];
        return out;
    }

    static double[] add(double[]... arrs) {
        if (arrs.length == 0) return new double[0];
        int n = Integer.MAX_VALUE;
        for (double[] a : arrs) n = Math.min(n, a.length);
        double[] out = new double[n];
        for (int i = 0; i < n; i++) {
            double s = 0;
            for (double[] a : arrs) s += a[i];
            out[i] = s;
        }
        return out;
    }

    /** series_from_lines: totais e subtotais da DRE. */
    public static Map<String, double[]> seriesFromLines(Map<Integer, double[]> lines, List<Map<String, Object>> plano) {
        Map<String, double[]> S = new LinkedHashMap<>();
        S.put("rb", sum(lines, RB_COD));
        S.put("ded", sum(lines, DED_COD));
        S.put("rl", sub(S.get("rb"), S.get("ded")));
        S.put("cmv_bruto", sum(lines, CMV_COD));
        S.put("cmv", lines.containsKey(COD_REPASSE) ? sub(S.get("cmv_bruto"), lines.get(COD_REPASSE)) : S.get("cmv_bruto"));
        S.put("inst", sum(lines, INST_COD));
        S.put("lb", sub(sub(S.get("rl"), S.get("cmv")), S.get("inst")));
        List<Integer> com = new ArrayList<>();
        for (Integer c : COM_COD) if (lines.containsKey(c)) com.add(c);
        S.put("com", sum(lines, com));
        S.put("adm", sum(lines, ADM_COD));
        List<double[]> rec = new ArrayList<>();
        for (Integer c : OUTRAS_REC) if (lines.containsKey(c)) rec.add(lines.get(c));
        List<double[]> desp = new ArrayList<>();
        for (Integer c : OUTRAS_DESP) desp.add(lines.get(c));
        S.put("outras", sub(add(rec.toArray(new double[0][])), add(desp.toArray(new double[0][]))));
        S.put("ebitda", sub(sub(add(S.get("lb"), S.get("outras")), S.get("com")), S.get("adm")));
        S.put("ebit", S.get("ebitda").clone());
        S.put("fin", sub(add(lines.get(53), lines.get(54), lines.get(55)), add(lines.get(56), lines.get(57), lines.get(58), lines.get(59))));
        S.put("lair", add(S.get("ebit"), S.get("fin")));
        S.put("ir", sum(lines, U.lista(60, 61)));
        S.put("ll", sub(S.get("lair"), S.get("ir")));
        Map<Integer, Object> nat = new LinkedHashMap<>();
        for (Map<String, Object> c : plano) nat.put(U.cod(c.get("codigo")), c.get("natureza"));
        List<Integer> fix = new ArrayList<>(), var = new ArrayList<>();
        for (Map.Entry<Integer, Object> e : nat.entrySet()) {
            if ("Fixo".equals(e.getValue())) fix.add(e.getKey());
            if ("Variável".equals(e.getValue())) var.add(e.getKey());
        }
        S.put("fixos", sum(lines, fix));
        S.put("variaveis", sum(lines, var));
        return S;
    }

    static List<Double> pct(double[] a, double[] b) {
        List<Double> out = new ArrayList<>();
        for (int i = 0; i < Math.min(a.length, b.length); i++) out.add(Py.safeDiv(a[i], b[i]));
        return out;
    }

    // ------------------------------------------------------------------ compute
    public static Map<String, Object> compute(Conexao con, String visao, Object ano) {
        return compute(con, visao, ano, null);
    }

    public static Map<String, Object> compute(Conexao con, String visao, Object ano0, Carga loaded) {
        Carga c = loaded != null ? loaded : loadAll(con);
        Map<String, Object> p = c.p(), data = c.data();
        int ano = (int) Py.toInt(Py.or(ano0, p.get("ano")));
        Coleta col = collect(p, data, ano);
        Consolidado cons = consolidar(col.L(), visao);
        Map<Integer, double[]> lines = cons.lines();
        List<Map<String, Object>> planoL = U.lm(data.get("plano"));
        Map<String, double[]> S = seriesFromLines(lines, planoL);
        double rlTotal = U.soma(S.get("rl"));
        List<Map<String, Object>> rows = new ArrayList<>();
        Map<Integer, Map<String, Object>> plano = new LinkedHashMap<>();
        for (Map<String, Object> x : planoL) plano.put(U.cod(x.get("codigo")), x);

        interface Linha {
            Map<String, Object> row(String tipo, Integer codigo, String nome, double[] vals);
        }
        Linha row = (tipo, codigo, nome, vals) -> {
            double tot = U.soma(vals);
            return Py.map("tipo", tipo, "codigo", codigo, "nome", nome, "valores", U.l(vals), "total", tot, "av", Py.safeDiv(tot, rlTotal));
        };
        interface Pct {
            Map<String, Object> row(String nome, double[] a, double[] b);
        }
        Pct pctRow = (nome, a, b) -> Py.map("tipo", "pct", "codigo", null, "nome", nome, "valores", pct(a, b),
                "total", Py.safeDiv(U.soma(a), U.soma(b)), "av", null);
        interface Secao {
            void sec(String titulo, Collection<Integer> codes);
        }
        Secao section = (titulo, codes) -> {
            rows.add(Py.map("tipo", "secao", "codigo", null, "nome", titulo, "valores", null));
            for (Integer cd : codes) {
                Map<String, Object> r = row.row("conta", cd, Py.str(plano.get(cd).get("nome")), lines.get(cd));
                r.put("natureza", plano.get(cd).get("natureza"));
                rows.add(r);
            }
        };
        List<Integer> ded = new ArrayList<>();
        for (Integer x : DED_COD) if (plano.containsKey(x)) ded.add(x);
        section.sec("RECEITA BRUTA", RB_COD);
        rows.add(row.row("subtotal", null, "(=) Receita bruta", S.get("rb")));
        section.sec("DEDUÇÕES DA RECEITA", ded);
        rows.add(row.row("subtotal", null, "(−) Total de deduções", S.get("ded")));
        rows.add(row.row("total", null, "(=) RECEITA LÍQUIDA", S.get("rl")));
        section.sec("CMV – EQUIPAMENTOS E MATERIAIS", CMV_COD);
        if (plano.containsKey(COD_REPASSE)) {
            Map<String, Object> r = row.row("conta", COD_REPASSE, "(−) " + Py.str(plano.get(COD_REPASSE).get("nome")), lines.get(COD_REPASSE));
            r.put("natureza", plano.get(COD_REPASSE).get("natureza"));
            r.put("reduz", true);
            rows.add(r);
        }
        rows.add(row.row("subtotal", null, "(−) Total CMV", S.get("cmv")));
        section.sec("CUSTOS DE INSTALAÇÃO E SERVIÇOS", INST_COD);
        rows.add(row.row("subtotal", null, "(−) Total custos de instalação e serviços", S.get("inst")));
        rows.add(row.row("total", null, "(=) LUCRO BRUTO", S.get("lb")));
        rows.add(pctRow.row("Margem bruta %", S.get("lb"), S.get("rl")));
        List<Integer> com = new ArrayList<>();
        for (Integer x : COM_COD) if (plano.containsKey(x)) com.add(x);
        section.sec("DESPESAS COMERCIAIS", com);
        rows.add(row.row("subtotal", null, "(−) Total despesas comerciais", S.get("com")));
        section.sec("DESPESAS ADMINISTRATIVAS", ADM_COD);
        rows.add(row.row("subtotal", null, "(−) Total despesas administrativas", S.get("adm")));
        List<Integer> out = new ArrayList<>();
        for (Integer x : U.lista(49, 50, 51, 52)) if (plano.containsKey(x)) out.add(x);
        section.sec("OUTRAS RECEITAS E DESPESAS OPERACIONAIS", out);
        rows.add(row.row("subtotal", null, "(+/−) Total outras operacionais", S.get("outras")));
        rows.add(row.row("total", null, "(=) EBITDA", S.get("ebitda")));
        rows.add(pctRow.row("Margem EBITDA %", S.get("ebitda"), S.get("rl")));
        rows.add(row.row("total", null, "(=) EBIT – RESULTADO OPERACIONAL", S.get("ebit")));
        rows.add(pctRow.row("Margem EBIT %", S.get("ebit"), S.get("rl")));
        section.sec("RESULTADO FINANCEIRO", U.lista(53, 54, 55, 56, 57, 58, 59));
        rows.add(row.row("subtotal", null, "(+/−) Resultado financeiro líquido", S.get("fin")));
        rows.add(row.row("total", null, "(=) LUCRO ANTES DO IR/CSLL", S.get("lair")));
        section.sec("IMPOSTOS SOBRE O LUCRO", U.lista(60, 61));
        rows.add(row.row("subtotal", null, "(−) Total IRPJ e CSLL", S.get("ir")));
        rows.add(row.row("total", null, "(=) LUCRO LÍQUIDO DO PERÍODO", S.get("ll")));
        rows.add(pctRow.row("Margem líquida %", S.get("ll"), S.get("rl")));
        List<Integer> fora = new ArrayList<>();
        for (Integer x : FORA_COD) if (plano.containsKey(x)) fora.add(x);
        if (!fora.isEmpty()) {
            section.sec("MOVIMENTOS DE CAIXA FORA DO RESULTADO", fora);
            rows.add(row.row("subtotal", null, "(−) Total fora do resultado (não muda o lucro)", sum(lines, fora)));
        }
        Map<Integer, Object> elim = new LinkedHashMap<>();
        for (Map.Entry<Integer, double[]> e : cons.eliminado().entrySet()) elim.put(e.getKey(), U.l(e.getValue()));
        return Py.map("visao", (visao == null || visao.isEmpty() ? "TOTAL" : visao).toUpperCase(), "ano", (long) ano, "linhas", rows, "series", S,
                "avisos", col.aviso(), "eliminado_intragrupo", elim, "mes_fechamento", p.get("mes_fechamento"));
    }

    /** Séries de D["series"] (double[] por chave). */
    @SuppressWarnings("unchecked")
    static Map<String, double[]> series(Map<String, Object> D) {
        return (Map<String, double[]>) D.get("series");
    }

    /** {código: valores} das linhas "conta" de D["linhas"]. */
    static Map<Integer, double[]> contas(Map<String, Object> D) {
        Map<Integer, double[]> out = new LinkedHashMap<>();
        for (Map<String, Object> r : U.lm(D.get("linhas"))) if ("conta".equals(r.get("tipo"))) out.put((Integer) r.get("codigo"), U.arr(r.get("valores")));
        return out;
    }

    // ------------------------------------------------------------------ origem (DRE clicável)
    public static Map<String, Object> origem(Conexao con, String visao, Object ano0, Object codigo0, Object mes0) {
        return origem(con, visao, ano0, codigo0, mes0, null);
    }

    public static Map<String, Object> origem(Conexao con, String visao, Object ano0, Object codigo0, Object mes0, Carga loaded) {
        Carga c = loaded != null ? loaded : loadAll(con);
        Map<String, Object> p = c.p(), data = c.data();
        int ano = (int) Py.toInt(Py.or(ano0, p.get("ano")));
        int codigo = (int) Py.toInt(codigo0);
        int mes = Py.truthy(mes0) ? (int) Py.toInt(mes0) : 0;
        visao = (visao == null || visao.isEmpty() ? "TOTAL" : visao).toUpperCase();
        Map<Chave, List<Map<String, Object>>> rastro = new LinkedHashMap<>();
        Coleta col = collect(p, data, ano, true, rastro);
        Map<Integer, double[]> lines = consolidar(col.L(), visao).lines();
        Map<Integer, Map<String, Object>> plano = new LinkedHashMap<>();
        for (Map<String, Object> x : U.lm(data.get("plano"))) plano.put(U.cod(x.get("codigo")), x);
        if (!plano.containsKey(codigo)) throw new IllegalArgumentException("Linha da DRE inexistente.");
        List<Integer> meses = new ArrayList<>();
        if (1 <= mes && mes <= 12) meses.add(mes - 1);
        else for (int m = 0; m < 12; m++) meses.add(m);
        List<String> emps = visao.equals("TOTAL") ? EMPRESAS : U.lista(visao);
        double soma0 = 0;
        for (int m : meses) soma0 += lines.get(codigo)[m];
        double valor = Py.round(soma0, 2);
        Map<List<Object>, Map<String, Object>> agrup = new LinkedHashMap<>();
        if (!(visao.equals("TOTAL") && (codigo == 51 || codigo == 52))) {
            for (String e : emps) {
                for (int m : meses) {
                    for (Map<String, Object> it : rastro.getOrDefault(new Chave(e, codigo, m), U.lista())) {
                        List<Object> chave = java.util.Arrays.asList(it.get("tipo"), it.get("tab"), it.get("id"), it.get("nota_id"), it.get("recebida_id"), it.get("rotulo"), e);
                        Map<String, Object> x = agrup.get(chave);
                        if (x == null) {
                            x = new LinkedHashMap<>();
                            for (Map.Entry<String, Object> kv : it.entrySet()) if (!kv.getKey().equals("valor") && !kv.getKey().equals("auto")) x.put(kv.getKey(), kv.getValue());
                            x.put("empresa", e);
                            x.put("valor", 0.0);
                            agrup.put(chave, x);
                        }
                        x.put("valor", Py.round(Py.num(x.get("valor")) + Py.num(it.get("valor")), 2));
                    }
                }
            }
        }
        List<Map<String, Object>> itens = new ArrayList<>();
        for (Map<String, Object> x : agrup.values()) if (Math.abs(Py.num(x.get("valor"))) >= 0.005) itens.add(x);
        itens.sort(Comparator.comparingDouble((Map<String, Object> x) -> -Math.abs(Py.num(x.get("valor")))).thenComparing(x -> Py.str(x.get("rotulo"))));
        TreeSet<Long> ids = new TreeSet<>();
        for (Map<String, Object> x : itens) for (Object n : Py.asList(Py.or(x.get("notas"), U.lista()))) if (Py.truthy(n)) ids.add(Py.toInt(n));
        if (!ids.isEmpty() && con != null) {
            Map<Long, Row> info = new LinkedHashMap<>();
            String q = String.join(",", java.util.Collections.nCopies(ids.size(), "?"));
            for (Row r : con.executeL("SELECT id, tipo, numero, data_emissao, competencia, status, valores FROM fiscal_notas WHERE id IN (" + q + ")", new ArrayList<>(ids))) {
                info.put(Py.toInt(r.get("id")), r);
            }
            for (Map<String, Object> x : itens) {
                List<Object> ns = new ArrayList<>();
                for (Object n : Py.asList(Py.or(x.get("notas"), U.lista()))) {
                    Row r = n == null ? null : info.get(Py.toInt(n));
                    if (r != null) {
                        Map<String, Object> v = Py.truthy(r.get("valores")) ? Json.mapa(r.get("valores"), "{}") : new LinkedHashMap<>();
                        String de = Py.s(r.get("data_emissao"));
                        ns.add(Py.map("id", n, "tipo", r.get("tipo"), "numero", r.get("numero"), "data", de.substring(0, Math.min(10, de.length())),
                                "status", r.get("status"), "total", Py.num(v.get("total")), "iss", Py.num(v.get("iss")), "icms", Py.num(v.get("icms"))));
                    }
                }
                x.put("notas", ns);
            }
        }
        double soma = 0;
        for (Map<String, Object> x : itens) soma += Py.num(x.get("valor"));
        soma = Py.round(soma, 2);
        return Py.map("codigo", (long) codigo, "nome", plano.get(codigo).get("nome"), "natureza", plano.get(codigo).get("natureza"), "visao", visao,
                "ano", (long) ano, "mes", mes != 0 ? (Object) (long) mes : null, "valor", valor, "itens", itens, "soma", soma,
                "diferenca", Py.round(valor - soma, 2), "regra", REGRA_LINHA.get(codigo));
    }

    static final Map<Integer, String> REGRA_LINHA = new LinkedHashMap<>();

    static {
        REGRA_LINHA.put(1, "Venda dos projetos de instalação, no mês da entrega técnica (data de conclusão).");
        REGRA_LINHA.put(2, "Venda dos projetos de manutenção, no mês da entrega técnica.");
        REGRA_LINHA.put(3, "Boletos da Manutenção Preventiva com status PAGO, no mês do vencimento.");
        REGRA_LINHA.put(7, "ICMS das NF-e (de projeto, no mês da entrega técnica; sem projeto, no mês da emissão). Devolução estorna.");
        REGRA_LINHA.put(8, "PIS/COFINS calculado: alíquota da empresa (Lucro Real) sobre o valor das notas do mês. Simples não tem.");
        REGRA_LINHA.put(9, "ISS das NFS-e dos projetos, no mês da entrega técnica. A partir do corte de impostos, só de nota emitida no sistema.");
        REGRA_LINHA.put(64, "NF-e de venda de mercadoria sem projeto, no mês da emissão.");
        REGRA_LINHA.put(68, "Nota de repasse do kit dos projetos de instalação, no mês da entrega técnica.");
        REGRA_LINHA.put(28, "Comissão dos projetos no mês da entrega técnica (Preventiva: boleto pago; seguro: data do registro). Taxa do vendedor "
                + "na regra comercial em vigor na data da venda (Comercial › Configurações); comissão digitada no projeto vale.");
        REGRA_LINHA.put(70, "Bônus dos vendedores calculado no Orçado × Realizado, no mês em que o período (decêndio, mês, trimestre, semestre ou ano) "
                + "fecha, dividido entre as empresas pela venda do período. Não gera conta a pagar.");
        REGRA_LINHA.put(73, "Bonificação operacional da equipe própria (Pessoas › Bonificação operacional): módulos × valor de cada pessoa no mês "
                + "da entrega técnica e homologação no mês da homologação, na empresa da obra. Não gera conta a pagar.");
        REGRA_LINHA.put(10, "DAS do Simples por competência: o pago num mês vai para o mês anterior.");
        REGRA_LINHA.put(66, "CBS das notas (cobrada a partir de 2027) menos o crédito das notas de compra.");
        REGRA_LINHA.put(67, "IBS das notas (cobrado a partir de 2027) menos o crédito das notas de compra.");
    }

    @SuppressWarnings("unused")
    private static final Set<String> NAO_USADO = new HashSet<>();
    @SuppressWarnings("unused")
    private static final Class<?> CR = ComercialRegras.class;
}
