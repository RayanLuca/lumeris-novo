package br.com.lumeris.erp.relatorios;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Params;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.base.Trilha;
import br.com.lumeris.erp.comercial.Comercial;
import br.com.lumeris.erp.comercial.ComercialRegras;
import br.com.lumeris.erp.web.Pedido;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;

/** Relatórios › Comercial › Orçado × Realizado e Comercial › Configurações (comercial_metas.py). */
public final class ComercialMetas {
    private ComercialMetas() {}

    static final String EQUIPE = "*";
    static final List<String> PROPRIOS = U.lista("T1", "T2", "T3", "T4", "S1", "S2", "A");
    static final List<String> PERIODOS = new ArrayList<>();
    static final List<Integer> CONTAS_CAC = U.lista(29, 30, 32);
    static final Map<String, String> ROTULO = new LinkedHashMap<>();

    static {
        for (int m = 1; m <= 12; m++) {
            PERIODOS.add("M" + U.txt2(m));
            ROTULO.put("M" + U.txt2(m), "mês " + U.txt2(m));
        }
        PERIODOS.addAll(PROPRIOS);
        ROTULO.put("T1", "1º trimestre");
        ROTULO.put("T2", "2º trimestre");
        ROTULO.put("T3", "3º trimestre");
        ROTULO.put("T4", "4º trimestre");
        ROTULO.put("S1", "1º semestre");
        ROTULO.put("S2", "2º semestre");
        ROTULO.put("A", "ano");
    }

    static int decendio(LocalDate d) {
        return d.getDayOfMonth() <= 10 ? 1 : d.getDayOfMonth() <= 20 ? 2 : 3;
    }

    static Map<String, Map<String, Object>> metasGravadas(Conexao con, int ano) {
        Map<String, Map<String, Object>> out = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT periodo, vendedor, valor FROM metas_vendas WHERE ano=?", (long) ano)) {
            if (r.get("valor") != null) out.computeIfAbsent(Py.str(r.get("vendedor")), k -> new LinkedHashMap<>()).put(Py.str(r.get("periodo")), r.get("valor"));
        }
        return out;
    }

    static Double valor(Object v) {
        if (v == null || "".equals(v)) return null;
        double x;
        if (v instanceof String s) {
            Double d = Py.pyFloat(s.replace(",", "."));
            if (d == null) throw new IllegalArgumentException("Valor inválido: '" + s + "'.");
            x = d;
        } else if (v instanceof Number n) x = n.doubleValue();
        else if (v instanceof Boolean b) x = b ? 1 : 0;
        else throw new IllegalArgumentException("Valor inválido: " + Py.str(v) + ".");
        if (Double.isNaN(x) || Double.isInfinite(x) || x < 0) throw new IllegalArgumentException("A meta precisa ser um número maior ou igual a zero.");
        return Py.round(x, 2);
    }

    public static Map<String, Object> salvar(Conexao con, Object ano0, Object metas) {
        int ano;
        try {
            ano = (int) Py.toInt(ano0);
        } catch (RuntimeException e) {
            throw new IllegalArgumentException("Ano inválido.");
        }
        if (ano < 2000 || ano > 2100) throw new IllegalArgumentException("Ano inválido.");
        Map<String, Object> p = Params.get(con);
        Map<String, String> nomes = new LinkedHashMap<>();
        for (Map<String, Object> v : Comercial.listaVendedores(con, p, null)) nomes.put(Comercial.chave(v.get("nome")), Py.str(v.get("nome")));
        Map<String, Map<String, Object>> atuais = metasGravadas(con, ano);
        final int a = ano;
        Db.comTrava(() -> {
            for (Map.Entry<String, Object> e : Py.asMap(Py.or(metas, Map.of())).entrySet()) {
                String vend = e.getKey();
                if (!vend.equals(EQUIPE)) {
                    if (!nomes.containsKey(Comercial.chave(vend))) {
                        con.rollback();
                        throw new IllegalArgumentException(vend + " não está na lista de vendedores (RH área Comercial ou Parâmetros).");
                    }
                    vend = nomes.get(Comercial.chave(vend));
                }
                if (!(e.getValue() instanceof Map<?, ?> perVal)) {
                    con.rollback();
                    throw new IllegalArgumentException("Formato inválido das metas.");
                }
                for (Map.Entry<?, ?> pv : perVal.entrySet()) {
                    String per = Py.str(pv.getKey());
                    if (!PERIODOS.contains(per)) {
                        con.rollback();
                        throw new IllegalArgumentException("Período inválido: " + per + ".");
                    }
                    Double v;
                    try {
                        v = valor(pv.getValue());
                    } catch (IllegalArgumentException ex) {
                        con.rollback();
                        throw ex;
                    }
                    Object antesO = atuais.getOrDefault(vend, Map.of()).get(per);
                    Double antes = antesO == null ? null : Py.num(antesO);
                    if (java.util.Objects.equals(v, antes)) continue;
                    if (v == null) con.execute("DELETE FROM metas_vendas WHERE ano=? AND periodo=? AND vendedor=?", (long) a, per, vend);
                    else con.execute("INSERT INTO metas_vendas (ano, periodo, vendedor, valor) VALUES (?,?,?,?) "
                            + "ON CONFLICT(ano, periodo, vendedor) DO UPDATE SET valor=excluded.valor", (long) a, per, vend, v);
                    Trilha.registrar(con, "meta de vendas", "metas_vendas", a + "/" + per + "/" + vend, Py.map("valor", antesO), Py.map("valor", v));
                }
            }
            con.commit();
        });
        return Py.map("ok", true);
    }

    static Double ating(double real, Double meta) {
        return meta != null && meta != 0 ? Py.round(real / meta, 4) : null;
    }

    static Map<String, Double> vazio() {
        Map<String, Double> m = new LinkedHashMap<>();
        for (String e : Dre.EMPRESAS) m.put(e, 0.0);
        return m;
    }

    /** _Ano: vendas do ano em decêndios por empresa. */
    static final class Ano {
        final List<List<Map<String, Double>>> rd = new ArrayList<>();

        Ano(List<Map<String, Object>> vendas) {
            for (int m = 0; m < 12; m++) {
                List<Map<String, Double>> l = new ArrayList<>();
                for (int k = 0; k < 3; k++) l.add(vazio());
                rd.add(l);
            }
            for (Map<String, Object> v : vendas) {
                String e = Dre.EMPRESAS.contains(v.get("empresa")) ? (String) v.get("empresa") : Dre.EMPRESAS.get(0);
                Map<String, Double> x = rd.get((int) Py.toInt(v.get("mes")) - 1).get(decendio(Py.parseDate(v.get("data"))) - 1);
                x.put(e, x.get(e) + Py.num(v.get("valor")));
            }
        }

        Map<String, Double> emp(List<Integer> meses, Integer dec) {
            Map<String, Double> out = vazio();
            for (int m : meses) {
                List<Integer> ks = dec != null ? U.lista(dec) : U.lista(0, 1, 2);
                for (int k : ks) for (Map.Entry<String, Double> e : rd.get(m - 1).get(k).entrySet()) out.put(e.getKey(), out.get(e.getKey()) + e.getValue());
            }
            return out;
        }

        double real(List<Integer> meses, Integer dec) {
            double s = 0;
            for (double v : emp(meses, dec).values()) s += v;
            return Py.round(s, 2);
        }
    }

    static List<Integer> mesesDe(String per) {
        List<Integer> out = new ArrayList<>();
        if (per.startsWith("M")) out.add(Integer.parseInt(per.substring(1)));
        else if (per.startsWith("T")) {
            int q = per.charAt(1) - '1';
            for (int m = q * 3 + 1; m < q * 3 + 4; m++) out.add(m);
        } else if (per.startsWith("S")) {
            int s = per.charAt(1) - '1';
            for (int m = s * 6 + 1; m < s * 6 + 7; m++) out.add(m);
        } else for (int m = 1; m <= 12; m++) out.add(m);
        return out;
    }

    static double pctPeriodo(Map<String, Object> R, String per) {
        return Py.num(R.get(per.startsWith("M") ? "mensal_pct" : per.startsWith("T") ? "trimestre_pct" : per.startsWith("S") ? "semestre_pct" : "anual_pct"));
    }

    static LocalDate fimMes(int ano, int m) {
        return Py.monthEnd(ano, m);
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> quadro(int ano, String nome, Map<String, Object> grav, Ano vendas, List<Map<String, Object>> regras, LocalDate hoje,
            Map<String, Object> p, Map<String, Object> equipeQ) {
        boolean ehEquipe = nome.equals(EQUIPE);
        java.util.function.BiFunction<Integer, Map<String, Object>, Double> metaMes = (m, R) -> {
            Object g = grav.get("M" + U.txt2(m));
            if (g != null) return Py.num(g);
            if (ehEquipe) {
                if (R != null) return R.get("meta_equipe") == null ? null : Py.num(R.get("meta_equipe"));
                double mv = Py.num(p.get("meta_vendas_mes"));
                return mv != 0 ? mv : null;
            }
            Map<String, Object> x = ComercialRegras.pessoa(R, nome);
            return x != null && Py.truthy(x.get("meta")) ? Py.num(R.get("meta_individual")) : null;
        };
        java.util.function.Function<Map<String, Object>, String> tipo = R -> {
            if (ehEquipe) return "equipe";
            Map<String, Object> x = ComercialRegras.pessoa(R, nome);
            return x != null ? Py.str(x.get("bonus")) : "nenhum";
        };
        Map<String, Map<String, Object>> per = new LinkedHashMap<>();
        for (String k : PERIODOS) {
            List<Integer> meses = mesesDe(k);
            LocalDate fim = fimMes(ano, meses.get(meses.size() - 1));
            Map<String, Object> R = ComercialRegras.em(regras, fim);
            Double meta;
            if (k.startsWith("M")) meta = metaMes.apply(meses.get(0), R);
            else {
                meta = grav.get(k) == null ? null : Py.num(grav.get(k));
                if (meta == null) {
                    double s = 0;
                    boolean falta = false;
                    for (int m : meses) {
                        Double v = metaMes.apply(m, R);
                        if (v == null) falta = true;
                        else s += v;
                    }
                    meta = falta ? null : Py.round(s, 2);
                }
            }
            double real = vendas.real(meses, null);
            String t = R != null ? tipo.apply(R) : "nenhum";
            double bonus = 0.0;
            Map<String, Double> baseEmp = null;
            boolean temMeta = meta != null && meta != 0;
            if (R != null && t.equals("individual") && temMeta) {
                if (real >= meta) {
                    bonus = real * pctPeriodo(R, k);
                    baseEmp = vendas.emp(meses, null);
                } else if (k.startsWith("M") && real >= meta * Py.num(R.get("mensal_faixa_min"))) {
                    bonus = real * Py.num(R.get("mensal_faixa_pct"));
                    baseEmp = vendas.emp(meses, null);
                }
            } else if (R != null && t.equals("equipe") && !ehEquipe && equipeQ != null) {
                Map<String, Object> eq = ((Map<String, Map<String, Object>>) equipeQ.get("_per")).get(k);
                bonus = Py.num(eq.get("_bonus_equipe"));
                baseEmp = (Map<String, Double>) eq.get("_emp");
            } else if (ehEquipe && R != null && temMeta && real >= meta) {
                bonus = real * pctPeriodo(R, k);
            }
            per.put(k, Py.map("periodo", k, "meta", meta, "meta_propria", !k.startsWith("M") && grav.get(k) != null, "real", real, "ating", ating(real, meta),
                    "bonus", !ehEquipe ? Py.round(bonus, 2) : 0.0, "tipo", t, "regra", R != null ? R.get("nome") : null, "fechado", fim.isBefore(hoje),
                    "_emp", vendas.emp(meses, null), "_base", baseEmp, "_bonus_equipe", ehEquipe ? Py.round(bonus, 2) : 0.0, "_fim", fim));
        }
        List<Map<String, Object>> meses = new ArrayList<>();
        for (int m = 1; m <= 12; m++) {
            Map<String, Object> x = per.get("M" + U.txt2(m));
            List<Map<String, Object>> decs = new ArrayList<>();
            for (int k = 0; k < 3; k++) {
                int ult = k == 0 ? 10 : k == 1 ? 20 : fimMes(ano, m).getDayOfMonth();
                LocalDate fim = LocalDate.of(ano, m, ult);
                Map<String, Object> R = ComercialRegras.em(regras, fim);
                double real = vendas.real(U.lista(m), k);
                String t = R != null ? tipo.apply(R) : "nenhum";
                Object md;
                double bon;
                if (R != null && t.equals("individual")) {
                    md = R.get("decendio_minimo");
                    bon = real >= Py.num(md) ? Py.num(R.get("decendio_valor")) : 0.0;
                } else {
                    Object mt = x.get("meta");
                    md = Py.truthy(mt) ? (Object) Py.round(Py.num(mt) / 3, 2) : null;
                    bon = 0.0;
                }
                decs.add(Py.map("decendio", (long) (k + 1), "meta", md, "real", real, "ating", ating(real, md == null ? null : Py.num(md)), "bonus", bon,
                        "fechado", fim.isBefore(hoje), "tipo", t, "_emp", vendas.emp(U.lista(m), k), "_fim", fim, "regra", R != null ? R.get("nome") : null));
            }
            Map<String, Object> mm = new LinkedHashMap<>(x);
            mm.put("mes", (long) m);
            mm.put("decendios", decs);
            meses.add(mm);
        }
        List<Map<String, Object>> tri = new ArrayList<>(), sem = new ArrayList<>();
        for (int q = 1; q <= 4; q++) tri.add(per.get("T" + q));
        for (int s = 1; s <= 2; s++) sem.add(per.get("S" + s));
        Map<String, Object> anual = per.get("A");
        double[] porMes = new double[12];
        for (int i = 0; i < 12; i++) {
            double s = 0;
            for (Map<String, Object> d : U.lm(meses.get(i).get("decendios"))) s += Py.num(d.get("bonus"));
            porMes[i] = Py.round(s + Py.num(meses.get(i).get("bonus")), 2);
        }
        for (int q = 0; q < 4; q++) porMes[q * 3 + 2] = Py.round(porMes[q * 3 + 2] + Py.num(tri.get(q).get("bonus")), 2);
        for (int s = 0; s < 2; s++) porMes[s * 6 + 5] = Py.round(porMes[s * 6 + 5] + Py.num(sem.get(s).get("bonus")), 2);
        porMes[11] = Py.round(porMes[11] + Py.num(anual.get("bonus")), 2);
        Set<String> tipos = new TreeSet<>();
        for (Map<String, Object> x : meses) for (Map<String, Object> d : U.lm(x.get("decendios"))) tipos.add(Py.str(d.get("tipo")));
        for (Map<String, Object> x : per.values()) tipos.add(Py.str(x.get("tipo")));
        tipos.remove("nenhum");
        return Py.map("meses", meses, "trimestres", tri, "semestres", sem, "ano", anual, "bonus_por_mes", U.l(porMes),
                "bonus_total", Py.round(U.soma(porMes), 2), "tipos_bonus", new ArrayList<>(tipos), "_per", per);
    }

    static Map<String, Object> lp(Map<String, Object> x) {
        Map<String, Object> o = new LinkedHashMap<>();
        for (Map.Entry<String, Object> e : x.entrySet()) if (!e.getKey().startsWith("_")) o.put(e.getKey(), e.getValue());
        return o;
    }

    static Map<String, Object> limpa(Map<String, Object> q) {
        Map<String, Object> o = lp(q);
        List<Object> meses = new ArrayList<>();
        for (Map<String, Object> x : U.lm(q.get("meses"))) {
            Map<String, Object> m = lp(x);
            List<Object> ds = new ArrayList<>();
            for (Map<String, Object> d : U.lm(x.get("decendios"))) ds.add(lp(d));
            m.put("decendios", ds);
            meses.add(m);
        }
        o.put("meses", meses);
        List<Object> t = new ArrayList<>(), s = new ArrayList<>();
        for (Map<String, Object> x : U.lm(q.get("trimestres"))) t.add(lp(x));
        for (Map<String, Object> x : U.lm(q.get("semestres"))) s.add(lp(x));
        o.put("trimestres", t);
        o.put("semestres", s);
        o.put("ano", lp(U.m(q.get("ano"))));
        return o;
    }

    record Quadros(List<Map<String, Object>> pessoas, Map<String, Object> equipe, Map<String, Map<String, Object>> gravadas,
            List<Map<String, Object>> lista, List<Map<String, Object>> regras) {}

    @SuppressWarnings("unchecked")
    static Quadros quadros(Conexao con, int ano, LocalDate hoje, Map<String, Object> p, List<Map<String, Object>> todas) {
        List<Map<String, Object>> regras = p.get("_regras_com") != null ? (List<Map<String, Object>>) p.get("_regras_com") : ComercialRegras.carregar(con);
        List<Map<String, Object>> lista = Comercial.listaVendedores(con, p, hoje);
        List<Map<String, Object>> doAno = new ArrayList<>();
        for (Map<String, Object> v : todas) if (Py.toInt(v.get("ano")) == ano) doAno.add(v);
        Map<String, Map<String, Object>> gravadas = metasGravadas(con, ano);
        List<String> nomes = new ArrayList<>();
        for (Map<String, Object> v : lista) nomes.add(Py.str(v.get("nome")));
        for (Map<String, Object> v : doAno) if (!nomes.contains(Py.str(v.get("vendedor")))) nomes.add(Py.str(v.get("vendedor")));
        Map<String, Map<String, Object>> info = new LinkedHashMap<>();
        for (Map<String, Object> v : lista) info.put(Py.str(v.get("nome")), v);
        Map<String, Object> equipe = quadro(ano, EQUIPE, gravadas.getOrDefault(EQUIPE, new LinkedHashMap<>()), new Ano(doAno), regras, hoje, p, null);
        List<Map<String, Object>> pessoas = new ArrayList<>();
        for (String n : nomes) {
            boolean legado = n.equals(Comercial.LEGADO);
            List<Map<String, Object>> dele = new ArrayList<>();
            for (Map<String, Object> v : doAno) if (n.equals(v.get("vendedor"))) dele.add(v);
            Map<String, Object> q = quadro(ano, n, legado ? new LinkedHashMap<>() : gravadas.getOrDefault(n, new LinkedHashMap<>()), new Ano(dele),
                    legado ? new ArrayList<>() : regras, hoje, p, equipe);
            if (legado) {
                boolean algum = false;
                for (Map<String, Object> x : U.lm(q.get("meses"))) if (Py.truthy(x.get("real"))) algum = true;
                if (!algum) continue;
            }
            Map<String, Object> pe = Py.map("nome", n, "sem_bonus", !Py.truthy(q.get("tipos_bonus")), "legado", legado,
                    "desligado", Py.truthy(info.getOrDefault(n, Map.of()).get("desligado")), "origem", info.getOrDefault(n, Map.of()).get("origem"));
            pe.putAll(q);
            pessoas.add(pe);
        }
        return new Quadros(pessoas, equipe, gravadas, lista, regras);
    }

    /** itens_dre: bônus para a DRE (linha 70). */
    @SuppressWarnings("unchecked")
    public static List<Map<String, Object>> itensDre(Conexao con, Map<String, Object> p, LocalDate hoje) {
        List<Map<String, Object>> regras = p.get("_regras_com") instanceof List<?> l ? (List<Map<String, Object>>) l : U.lista();
        if (regras.isEmpty()) return new ArrayList<>();
        if (hoje == null) hoje = LocalDate.now();
        List<Map<String, Object>> todas = Comercial.vendas(con, null, p);
        int a0 = Integer.parseInt(Py.str(regras.get(0).get("inicio")).substring(0, 4));
        int a1 = Math.max(hoje.getYear(), Integer.parseInt(Py.str(regras.get(regras.size() - 1).get("inicio")).substring(0, 4)));
        List<Map<String, Object>> out = new ArrayList<>();
        for (int ano = a0; ano <= a1; ano++) {
            for (Map<String, Object> pe : quadros(con, ano, hoje, p, todas).pessoas()) {
                Map<String, Map<String, Object>> per = (Map<String, Map<String, Object>>) pe.get("_per");
                List<Object[]> itens = new ArrayList<>();
                for (Map<String, Object> m : U.lm(pe.get("meses"))) {
                    for (Map<String, Object> d : U.lm(m.get("decendios"))) {
                        if (Py.truthy(d.get("bonus"))) itens.add(new Object[] {d, "decêndio " + d.get("decendio") + " de " + U.txt2((int) Py.toInt(m.get("mes"))) + "/" + ano});
                    }
                }
                for (Map.Entry<String, Map<String, Object>> e : per.entrySet()) {
                    String k = e.getKey();
                    if (Py.truthy(e.getValue().get("bonus"))) itens.add(new Object[] {e.getValue(), !k.startsWith("M") ? ROTULO.get(k) + " de " + ano : "mês " + k.substring(1) + "/" + ano});
                }
                for (Object[] it : itens) {
                    Map<String, Object> x = (Map<String, Object>) it[0];
                    Map<String, Double> base = (Map<String, Double>) (Py.truthy(x.get("_base")) ? x.get("_base") : x.get("_emp"));
                    double tot = 0;
                    for (double v : base.values()) tot += v;
                    if (tot <= 0) {
                        base = new LinkedHashMap<>();
                        base.put(Dre.EMPRESAS.get(0), 1.0);
                        tot = 1.0;
                    }
                    double bonus = Py.num(x.get("bonus"));
                    Map<String, Object> split = new LinkedHashMap<>();
                    for (Map.Entry<String, Double> e : base.entrySet()) if (e.getValue() != 0) split.put(e.getKey(), Py.round(bonus * e.getValue() / tot, 2));
                    double s = 0;
                    for (Object v : split.values()) s += Py.num(v);
                    double dif = Py.round(bonus - s, 2);
                    if (dif != 0) {
                        String k0 = null;
                        for (Map.Entry<String, Object> e : split.entrySet()) if (k0 == null || Py.num(e.getValue()) > Py.num(split.get(k0))) k0 = e.getKey();
                        split.put(k0, Py.round(Py.num(split.get(k0)) + dif, 2));
                    }
                    String pelo = "equipe".equals(x.get("tipo")) ? " (pela meta da equipe)" : "";
                    out.add(Py.map("data", ((LocalDate) x.get("_fim")).toString(), "valor", x.get("bonus"), "por_empresa", split, "vendedor", pe.get("nome"),
                            "rotulo", "Bônus " + it[1] + " · " + pe.get("nome") + pelo, "regra", x.get("regra")));
                }
            }
        }
        return out;
    }

    static Set<List<Object>> novosClientes(List<Map<String, Object>> todas) {
        List<Map<String, Object>> ord = new ArrayList<>(todas);
        ord.sort(Comparator.comparing((Map<String, Object> x) -> Py.s(x.get("data"))).thenComparing(x -> Py.s(x.get("tab"))).thenComparingLong(x -> Py.toInt(x.get("id"))));
        Map<List<Object>, List<Object>> primeiro = new LinkedHashMap<>();
        for (Map<String, Object> v : ord) {
            List<Object> chave = Py.truthy(v.get("cliente_id")) ? U.lista("id", v.get("cliente_id")) : java.util.Arrays.asList("nome", Comercial.chave(v.get("cliente")));
            Object c1 = chave.get(1);
            if (c1 == null || "".equals(c1) || primeiro.containsKey(chave)) continue;
            primeiro.put(chave, U.lista(v.get("tab"), v.get("id")));
        }
        return new java.util.HashSet<>(primeiro.values());
    }

    public static Map<String, Object> calcular(Conexao con, int ano, LocalDate hoje) {
        if (hoje == null) hoje = LocalDate.now();
        Map<String, Object> p = Params.get(con);
        List<Map<String, Object>> todas = Comercial.vendas(con, null, p);
        Quadros qd = quadros(con, ano, hoje, p, todas);
        List<Map<String, Object>> doAno = new ArrayList<>();
        for (Map<String, Object> v : todas) if (Py.toInt(v.get("ano")) == ano) doAno.add(v);
        List<String> campos = U.lista("data", "mes", "codigo", "cliente", "tipo_nome", "valor", "empresa", "comissao", "status");
        for (Map<String, Object> pe : qd.pessoas()) {
            List<Map<String, Object>> vs = new ArrayList<>();
            for (Map<String, Object> v : doAno) if (Py.str(pe.get("nome")).equals(v.get("vendedor"))) vs.add(v);
            List<Double> com = new ArrayList<>();
            for (int m = 1; m <= 12; m++) {
                double s = 0;
                for (Map<String, Object> v : vs) if (Py.toInt(v.get("mes")) == m) s += Py.num(v.get("comissao"));
                com.add(Py.round(s, 2));
            }
            pe.put("comissao_por_mes", com);
            List<Object> lv = new ArrayList<>();
            for (Map<String, Object> v : vs) {
                Map<String, Object> o = new LinkedHashMap<>();
                for (String k : campos) o.put(k, v.get(k));
                lv.add(o);
            }
            pe.put("vendas", lv);
        }
        Set<List<Object>> novos = novosClientes(todas);
        Map<String, Object> D = Dre.compute(con, "TOTAL", (long) ano);
        Map<Integer, double[]> linhas = Dre.contas(D);
        List<Map<String, Object>> cacMes = new ArrayList<>();
        for (int m = 0; m < 12; m++) {
            double bon = 0;
            for (Map<String, Object> x : qd.pessoas()) bon += Py.num(Py.asList(x.get("bonus_por_mes")).get(m));
            List<Map<String, Object>> vs = new ArrayList<>();
            for (Map<String, Object> v : doAno) if (Py.toInt(v.get("mes")) == m + 1) vs.add(v);
            double com = 0, valNovos = 0;
            long nNovos = 0;
            for (Map<String, Object> v : vs) {
                com += Py.num(v.get("comissao"));
                if (novos.contains(U.lista(v.get("tab"), v.get("id")))) {
                    nNovos++;
                    valNovos += Py.num(v.get("valor"));
                }
            }
            Map<Integer, Double> contas = new LinkedHashMap<>();
            for (int c : CONTAS_CAC) contas.put(c, Py.round(linhas.containsKey(c) ? linhas.get(c)[m] : 0.0, 2));
            cacMes.add(Py.map("mes", (long) (m + 1), "comissao", Py.round(com, 2), "bonus", Py.round(bon, 2), "marketing", contas.get(29),
                    "equipe", contas.get(30), "viagens", contas.get(32), "novos", nNovos, "vendas", (long) vs.size(), "valor_novos", Py.round(valNovos, 2)));
        }
        List<Object> mesesCac = new ArrayList<>();
        for (Map<String, Object> x : cacMes) mesesCac.add(fecha(x));
        List<Object> tris = new ArrayList<>();
        for (int q = 0; q < 4; q++) tris.add(junta(cacMes, q * 3 + 1, q * 3 + 3, "T" + (q + 1)));
        Map<Integer, Object> nomesC = new LinkedHashMap<>();
        for (int c : CONTAS_CAC) {
            Object nome = String.valueOf(c);
            for (Map<String, Object> r : U.lm(D.get("linhas"))) if (Integer.valueOf(c).equals(r.get("codigo"))) {
                nome = r.get("nome");
                break;
            }
            nomesC.put(c, nome);
        }
        Map<String, Object> cac = Py.map("meses", mesesCac, "trimestres", tris, "ano", junta(cacMes, 1, 12, "A"), "contas", nomesC);
        List<Object> doAnoRegras = new ArrayList<>();
        for (Map<String, Object> r : qd.regras()) {
            if (Py.str(r.get("inicio")).compareTo(ano + "-12-31") <= 0 && (!Py.truthy(r.get("fim")) || Py.str(r.get("fim")).compareTo(ano + "-01-01") >= 0)) doAnoRegras.add(r);
        }
        List<Object> pessoas = new ArrayList<>();
        for (Map<String, Object> x : qd.pessoas()) pessoas.add(limpa(x));
        List<Object> vend = new ArrayList<>();
        for (Map<String, Object> v : qd.lista()) if (!Py.truthy(v.get("desligado"))) vend.add(v.get("nome"));
        double mv = Py.num(p.get("meta_vendas_mes"));
        return Py.map("ano", (long) ano, "hoje", hoje.toString(), "pessoas", pessoas, "equipe", limpa(qd.equipe()), "metas", qd.gravadas(),
                "vendedores", vend, "regras", doAnoRegras, "meta_equipe_padrao", mv != 0 ? (Object) mv : null, "cac", cac);
    }

    static Map<String, Object> fecha(Map<String, Object> x) {
        double gasto = Py.round(Py.num(x.get("comissao")) + Py.num(x.get("bonus")) + Py.num(x.get("marketing")) + Py.num(x.get("equipe")) + Py.num(x.get("viagens")), 2);
        long novos = Py.toInt(x.get("novos"));
        Double cac = novos != 0 ? Py.round(gasto / novos, 2) : null;
        Double ticket = novos != 0 ? Py.round(Py.num(x.get("valor_novos")) / novos, 2) : null;
        Map<String, Object> o = new LinkedHashMap<>(x);
        o.put("gasto", gasto);
        o.put("cac", cac);
        o.put("ticket_novos", ticket);
        o.put("cac_ticket", cac != null && cac != 0 && ticket != null && ticket != 0 ? (Object) Py.round(cac / ticket, 4) : null);
        return o;
    }

    static Map<String, Object> junta(List<Map<String, Object>> cacMes, int de, int ate, String rotulo) {
        Map<String, Object> x = Py.map("periodo", rotulo);
        for (String k : U.lista("comissao", "bonus", "marketing", "equipe", "viagens", "novos", "vendas", "valor_novos")) {
            if (k.equals("novos") || k.equals("vendas")) {
                long s = 0;
                for (int m = de; m <= ate; m++) s += Py.toInt(cacMes.get(m - 1).get(k));
                x.put(k, s);
            } else {
                double s = 0;
                for (int m = de; m <= ate; m++) s += Py.num(cacMes.get(m - 1).get(k));
                x.put(k, Py.round(s, 2));
            }
        }
        return fecha(x);
    }

    static Map<String, Object> base() {
        return Py.map("comissao_padrao", 0.04, "meta_individual", 200000.0, "meta_equipe", null, "decendio_valor", 400.0,
                "decendio_minimo", 67000.0, "mensal_pct", 0.005, "mensal_faixa_min", 0.8, "mensal_faixa_pct", 0.0025,
                "trimestre_pct", 0.004, "semestre_pct", 0.003, "anual_pct", 0.002);
    }

    public static Map<String, Object> config(Conexao con) {
        Map<String, Object> p = Params.get(con);
        List<Object> vend = new ArrayList<>();
        for (Map<String, Object> v : Comercial.listaVendedores(con, p, null)) vend.add(Py.map("nome", v.get("nome"), "origem", v.get("origem"), "desligado", v.get("desligado")));
        return Py.map("regras", ComercialRegras.carregar(con), "vendedores", vend, "padrao", base(), "comissao_parametros", Py.num(p.get("comissao_aliquota")));
    }

    /** GET /comercial/orcado · PUT /comercial/metas · GET/POST /comercial/regras · PUT /comercial/regras/{id} · POST /comercial/regras/{id}/excluir. */
    public static Object rota(Pedido pd) {
        Conexao con = pd.con();
        String m = pd.method();
        String sub = pd.parte(1);
        Map<String, Object> body = pd.corpo();
        if (sub.equals("orcado") && m.equals("GET")) return calcular(con, (int) Py.toInt(Py.or(pd.q().get("ano"), Params.get(con).get("ano"))), null);
        if (sub.equals("regras") && m.equals("GET") && pd.n() == 2) return config(con);
        if (U.lista("PUT", "POST", "DELETE").contains(m) && !U.lista("admin", "master").contains(pd.papel())) {
            throw new SecurityException("Só o administrador ou um master pode mudar metas e regras comerciais.");
        }
        if (sub.equals("metas") && m.equals("PUT")) return salvar(con, body.get("ano"), body.get("metas"));
        if (sub.equals("regras")) {
            if (m.equals("POST") && pd.n() == 2) return Py.map("id", ComercialRegras.salvar(con, body, null));
            if (m.equals("PUT") && pd.n() == 3) return Py.map("id", ComercialRegras.salvar(con, body, Py.toInt(pd.parte(2))));
            if (m.equals("POST") && pd.n() == 4 && pd.parte(3).equals("excluir")) {
                ComercialRegras.excluir(con, Py.toInt(pd.parte(2)));
                return Py.map("ok", true);
            }
        }
        throw new IllegalArgumentException("Rota inexistente.");
    }

    @SuppressWarnings("unused")
    private static final Class<?> R0 = Row.class;
}
