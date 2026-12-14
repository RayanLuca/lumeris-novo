package br.com.lumeris.erp.relatorios;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Params;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.fin.Projetos;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Fluxo de caixa de planejamento (planejamento.py). Mês (ano, mês) guardado como um inteiro: ano × 12 + (mês − 1),
 * o que deixa somar meses e comparar como no Python com tuplas.
 */
public final class Planejamento {
    private Planejamento() {}

    static final double[] PADRAO_CONVERSAO = {0.30, 0.60, 0.80};
    static final int JANELA = 3;
    static final int EXECUCAO_DIAS = 45;
    static final int RESERVA_EM_MESES = 12;
    static final double META_PADRAO = 500000.0;
    static final Map<Integer, String> RECORRENTES = new LinkedHashMap<>();
    static final Set<Integer> IMPOSTOS = U.set(7, 8, 9, 10, 13, 66, 67);
    static final Set<Integer> VENDA = U.set(14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 31);
    static final List<String> PENDENTE = U.lista("A INICIAR", "EM ANDAMENTO", "ATRASADO");
    static final List<String> EXECUTADO = U.lista("EXECUTADO", "FINALIZADO");
    static final Map<String, Double> PADRAO_CUSTO = Map.of("instalacao", 0.65, "manutencao", 0.35);
    static final double PADRAO_IMPOSTO = 0.10;

    static {
        RECORRENTES.put(23, "Veículos, combustível e ferramentas de obra");
        RECORRENTES.put(24, "Garantia e pós-venda");
        RECORRENTES.put(50, "Outras despesas operacionais");
        RECORRENTES.put(56, "Juros sobre empréstimos e financiamentos");
        RECORRENTES.put(57, "Tarifas bancárias e IOF");
        RECORRENTES.put(59, "Custo de antecipação de recebíveis");
        RECORRENTES.put(62, "EPI e segurança do trabalho");
        RECORRENTES.put(65, "Rescisões trabalhistas");
    }

    static int ym(LocalDate d) {
        return d.getYear() * 12 + d.getMonthValue() - 1;
    }

    static int ym(int a, int m) {
        return a * 12 + m - 1;
    }

    static String txt(int ym) {
        return Math.floorDiv(ym, 12) + "-" + U.txt2(Math.floorMod(ym, 12) + 1);
    }

    static boolean comeca(String s, List<String> pre) {
        for (String x : pre) if (s.startsWith(x)) return true;
        return false;
    }

    static String chaveParcela(Object desc) {
        String s = Py.s(desc).toLowerCase().replaceAll("[\\d/]+", " ");
        s = s.replaceAll("\\bx\\b", " ");
        return U.espacos(s);
    }

    // ------------------------------------------------------------------ conversão
    public static Map<String, Object> conversao(Conexao con, LocalDate hoje, String visao) {
        Map<String, Object> p = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT chave, valor FROM params")) p.put(Py.str(r.get("chave")), r.get("valor"));
        String padrao = Py.normEmpresa(p.get("empresa_conta_azul"), "ILUMINAR");
        Map<String, List<Object[]>> receb = new LinkedHashMap<>();
        for (Row b : con.execute("SELECT origem, ref, baixa_data, COALESCE(baixa_valor, valor) v FROM contas_parcelas WHERE baixa_data IS NOT NULL")) {
            LocalDate d = Py.parseDate(b.get("baixa_data"));
            if (d != null) receb.computeIfAbsent(Dre.chaveBaixa(b.get("origem"), b.get("ref")), k -> new ArrayList<>()).add(new Object[] {ym(d), Py.num(b.get("v"))});
        }
        double[] venda = new double[3], recebido = new double[3];
        long[] n = new long[3];
        int atual = ym(hoje);
        for (String[] tc : new String[][] {{"instalacao", "inicio"}, {"manutencao", "data"}}) {
            String tab = tc[0];
            for (Row r : con.execute("SELECT id, " + tc[1] + " d, venda_valor, empresa FROM " + tab)) {
                LocalDate d = Py.parseDate(r.get("d"));
                double v = Py.num(r.get("venda_valor"));
                if (d == null || v <= 0) continue;
                if (!visao.equals("TOTAL") && !Py.normEmpresa(r.get("empresa"), padrao).equals(visao)) continue;
                int ini = ym(d);
                for (int k = 0; k < 3; k++) {
                    if (atual - ini <= k) continue;
                    venda[k] += v;
                    n[k]++;
                    double s = 0;
                    for (Object[] x : receb.getOrDefault(Dre.chaveBaixa(tab, r.get("id")), U.lista())) {
                        int dm = (int) x[0] - ini;
                        if (0 <= dm && dm <= k) s += (double) x[1];
                    }
                    recebido[k] += s;
                }
            }
        }
        Double[] fr = new Double[3];
        for (int k = 0; k < 3; k++) fr[k] = venda[k] > 0 && n[k] >= 3 ? Math.min(1.0, recebido[k] / venda[k]) : null;
        List<Boolean> estimado = new ArrayList<>();
        double[] f = new double[3];
        for (int k = 0; k < 3; k++) {
            estimado.add(fr[k] == null);
            f[k] = fr[k] != null ? fr[k] : PADRAO_CONVERSAO[k];
        }
        for (int k = 1; k <= 2; k++) f[k] = Math.max(f[k], f[k - 1]);
        return Py.map("mes0", Py.round(f[0], 4), "ate_mes1", Py.round(f[1], 4), "ate_mes2", Py.round(f[2], 4), "projetos", U.lista(n[0], n[1], n[2]),
                "estimado", estimado, "vendido", U.lista(Py.round(venda[0], 2), Py.round(venda[1], 2), Py.round(venda[2], 2)),
                "recebido", U.lista(Py.round(recebido[0], 2), Py.round(recebido[1], 2), Py.round(recebido[2], 2)));
    }

    // ------------------------------------------------------------------ histórico da DRE
    public static Map<String, Object> historicoDre(Conexao con, LocalDate hoje, String visao) {
        Dre.Carga loaded = Dre.loadAll(con);
        List<Double> mesesFix = new ArrayList<>();
        double rb = 0, varded = 0;
        List<Map<String, Object>> detalhe = new ArrayList<>();
        List<Double> vds = new ArrayList<>();
        for (int ano : new TreeSet<>(U.lista(hoje.getYear() - 1, hoje.getYear()))) {
            Map<String, Object> d = Dre.compute(con, visao, (long) ano, loaded);
            Map<String, double[]> S = Dre.series(d);
            for (int m = 0; m < 12; m++) {
                if (ym(ano, m + 1) >= ym(hoje)) break;
                double fixos = S.get("fixos")[m], receita = S.get("rb")[m];
                if (fixos == 0 && receita == 0) continue;
                mesesFix.add(fixos);
                detalhe.add(Py.map("mes", ano + "-" + U.txt2(m + 1), "fixos", Py.round(fixos, 2), "receita", Py.round(receita, 2),
                        "variaveis", Py.round(S.get("variaveis")[m] + S.get("ded")[m], 2)));
                vds.add(S.get("ded")[m] + S.get("variaveis")[m]);
            }
        }
        double teto = 0;
        for (double f : mesesFix) teto = Math.max(teto, f);
        if (mesesFix.isEmpty()) teto = 0.0;
        else {
            teto = mesesFix.get(0);
            for (double f : mesesFix) if (f > teto) teto = f;
        }
        int ini = mesesFix.size();
        for (int i = 0; i < mesesFix.size(); i++) {
            double f = mesesFix.get(i);
            if (f > 0 && f >= 0.2 * teto) {
                ini = i;
                break;
            }
        }
        List<Integer> usadosIdx = new ArrayList<>();
        for (int i = Math.max(ini, mesesFix.size() - JANELA); i < mesesFix.size(); i++) usadosIdx.add(i);
        for (int i = 0; i < detalhe.size(); i++) {
            boolean u = usadosIdx.contains(i);
            detalhe.get(i).put("usado_fixos", u);
            if (u) {
                rb += Py.num(detalhe.get(i).get("receita"));
                varded += vds.get(i);
            }
        }
        double s = 0;
        for (int i : usadosIdx) s += mesesFix.get(i);
        double fixosMedio = usadosIdx.isEmpty() ? 0.0 : s / usadosIdx.size();
        Double margem = rb > 0 ? 1 - varded / rb : null;
        return Py.map("fixos_medio", Py.round(fixosMedio, 2), "margem", margem == null ? null : Py.round(margem, 4), "meses", (long) mesesFix.size(),
                "meses_fixos", (long) usadosIdx.size(), "detalhe", detalhe);
    }

    static final Pattern PARCELA = Pattern.compile("^\\s*(\\d+)\\s*/\\s*(\\d+)\\s*$");

    static List<Map<String, Object>> modeloParcelas(Conexao con, Map<Integer, Object> natureza) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (Row r0 : con.execute("SELECT * FROM custos_modelo WHERE COALESCE(ativo, 1)=1")) {
            Map<String, Object> r = r0.dict();
            Matcher m = PARCELA.matcher(Py.s(r.get("parcela")));
            LocalDate ref = Py.truthy(r.get("parcela_ref")) ? Py.parseDate(Py.str(r.get("parcela_ref")) + "-01") : null;
            Integer cod = U.cod(r.get("codigo"));
            if (!m.find() || ref == null || "Fixo".equals(cod == null ? null : natureza.get(cod))) continue;
            Map<String, Object> x = new LinkedHashMap<>(r);
            x.put("n", Integer.parseInt(m.group(1)));
            x.put("total", Integer.parseInt(m.group(2)));
            x.put("ref", ym(ref));
            x.put("chave", chaveParcela(r.get("descricao")));
            out.add(x);
        }
        return out;
    }

    public static Map<String, Object> recorrentes(Conexao con, LocalDate hoje, String visao, String padrao, Set<String> chavesParcela) {
        Set<Integer> comDados = new HashSet<>();
        for (Row r : con.execute("SELECT DISTINCT ano, mes FROM custos WHERE valor > 0")) comDados.add(ym(U.i0(r.get(0)), U.i0(r.get(1))));
        List<Integer> meses = new ArrayList<>();
        for (int k = 1; k <= 12; k++) {
            int x = ym(hoje) - k;
            if (comDados.contains(x) && meses.size() < JANELA) meses.add(x);
        }
        java.util.Collections.sort(meses);
        if (meses.isEmpty()) return Py.map("meses", new ArrayList<>(), "linhas", new ArrayList<>(), "total", new ArrayList<>(), "media", 0.0);
        Map<Integer, double[]> por = new LinkedHashMap<>();
        for (Integer c : RECORRENTES.keySet()) por.put(c, new double[meses.size()]);
        for (Row r : con.execute("SELECT ano, mes, codigo, descricao, empresa, valor, status FROM custos")) {
            int i = meses.indexOf(ym(U.i0(r.get("ano")), U.i0(r.get("mes"))));
            Integer cod = U.cod(r.get("codigo"));
            if (i < 0 || cod == null || !RECORRENTES.containsKey(cod) || Py.num(r.get("valor")) <= 0) continue;
            if (Py.s(r.get("status")).strip().toUpperCase().equals("PAUSADO") || chavesParcela.contains(chaveParcela(r.get("descricao")))) continue;
            if (!visao.equals("TOTAL") && !Py.normEmpresa(r.get("empresa"), padrao).equals(visao)) continue;
            por.get(cod)[i] += Py.num(r.get("valor"));
        }
        List<Map<String, Object>> linhas = new ArrayList<>();
        for (Map.Entry<Integer, double[]> e : por.entrySet()) {
            double[] vals = e.getValue();
            boolean algum = false;
            for (double v : vals) if (v != 0) algum = true;
            if (!algum) continue;
            List<Double> vs = new ArrayList<>();
            for (double v : vals) vs.add(Py.round(v, 2));
            linhas.add(Py.map("codigo", (long) e.getKey(), "nome", RECORRENTES.get(e.getKey()), "valores", vs, "media", Py.round(U.soma(vals) / meses.size(), 2)));
        }
        List<Double> total = new ArrayList<>();
        for (int i = 0; i < meses.size(); i++) {
            double s = 0;
            for (Map<String, Object> l : linhas) s += (double) ((List<?>) l.get("valores")).get(i);
            total.add(Py.round(s, 2));
        }
        double st = 0;
        for (double v : total) st += v;
        List<String> mt = new ArrayList<>();
        for (int x : meses) mt.add(txt(x));
        return Py.map("meses", mt, "linhas", linhas, "total", total, "media", Py.round(st / meses.size(), 2));
    }

    static double custoCadastrado(String tab, Map<String, Object> r, Map<String, Object> p, boolean estimarComissao) {
        double inst = Dre.temTerceiro(r.get("equipe")) ? Py.num(r.get("instalacao")) : 0.0;
        double c = inst + Py.num(r.get("material")) + Py.num(r.get("material_externo")) + Py.num(r.get("art"));
        if (tab.equals("instalacao")) {
            c += Py.num(r.get("compra_kit")) - Py.num(r.get("repasse_valor"));
            c += estimarComissao ? Projetos.comissaoEfetiva(r, p) : Py.num(r.get("comissao"));
        } else if (estimarComissao) {
            c += Projetos.comissaoEfetiva(r, p, tab, null, null);
        }
        return c;
    }

    static double[] impostoNota(String tab, Map<String, Object> r, Map<String, Object> p) {
        Map<String, Object> r2 = new LinkedHashMap<>(r);
        r2.put("status_nf", "EMITIDA");
        r2.put("status", "PAGO");
        Map<String, Object> imp = Projetos.impostos(tab, r2, p, false);
        return new double[] {Py.num(imp.get("base")), Py.num(imp.get("iss")) + Py.num(imp.get("venda")) + Py.num(imp.get("icms"))};
    }

    public static Map<String, Object> projetosVendidos(Conexao con, Map<String, Object> p, LocalDate hoje, String visao, LocalDate iniPeriodo) {
        LocalDate umAno = hoje.minusDays(365);
        Map<String, String[]> tabs = new LinkedHashMap<>();
        tabs.put("instalacao", new String[] {"inicio", "status_projeto"});
        tabs.put("manutencao", new String[] {"data", "status_fin"});
        Map<String, Map<String, Object>> medidas = new LinkedHashMap<>();
        Map<String, List<Map<String, Object>>> linhas = new LinkedHashMap<>();
        for (Map.Entry<String, String[]> e : tabs.entrySet()) {
            String tab = e.getKey();
            List<Map<String, Object>> rows = Row.dicts(con.execute("SELECT * FROM " + tab + " ORDER BY id").fetchall());
            linhas.put(tab, rows);
            double venda = 0, custo = 0, kit = 0, imposto = 0;
            long n = 0;
            for (Map<String, Object> r : rows) {
                LocalDate d = Py.parseDate(r.get(e.getValue()[0]));
                double v = Py.num(r.get("venda_valor"));
                String st = Py.s(r.get(e.getValue()[1])).strip().toUpperCase();
                if (d == null || d.isBefore(umAno) || v <= 0 || !comeca(st, EXECUTADO)) continue;
                if (tab.equals("instalacao") && Py.num(r.get("compra_kit")) <= 0) continue;
                if (!visao.equals("TOTAL") && !Dre.empresaDo(r, p).equals(visao)) continue;
                venda += v;
                custo += custoCadastrado(tab, r, p, true);
                kit += Py.num(r.get("compra_kit"));
                imposto += impostoNota(tab, r, p)[1];
                n++;
            }
            boolean ok = n >= 3 && venda > 0;
            medidas.put(tab, Py.map("projetos", n, "venda", Py.round(venda, 2), "custo", Py.round(custo, 2),
                    "pct_custo", ok ? Py.round(custo / venda, 4) : PADRAO_CUSTO.get(tab),
                    "pct_kit", ok ? Py.round(kit / venda, 4) : (tab.equals("instalacao") ? 0.5 : 0.0),
                    "pct_imposto", ok ? Py.round(imposto / venda, 4) : PADRAO_IMPOSTO, "estimado", !ok));
        }
        List<Map<String, Object>> pendentes = new ArrayList<>();
        for (Map.Entry<String, String[]> e : tabs.entrySet()) {
            String tab = e.getKey();
            Map<String, Object> med = medidas.get(tab);
            for (Map<String, Object> r : linhas.get(tab)) {
                String st = Py.s(r.get(e.getValue()[1])).strip().toUpperCase();
                double v = Py.num(r.get("venda_valor"));
                if (v <= 0 || !comeca(st, PENDENTE) || Projetos.nfEmitida(tab, r)) continue;
                String emp = Dre.empresaDo(r, p);
                if (!visao.equals("TOTAL") && !emp.equals(visao)) continue;
                LocalDate d = Py.parseDate(r.get(e.getValue()[0]));
                if (d == null) d = hoje;
                LocalDate ex = d.plusDays(EXECUCAO_DIAS);
                LocalDate execucao = ex.isAfter(hoje) ? ex : hoje;
                double cadastrado = custoCadastrado(tab, r, p, false);
                double estimado = v * Py.num(med.get("pct_custo"));
                Map<String, Object> rNota = new LinkedHashMap<>(r);
                if (tab.equals("instalacao") && Py.num(r.get("compra_kit")) <= 0 && (r.get("valor_nf") == null || "".equals(r.get("valor_nf")))) {
                    rNota.put("compra_kit", v * Py.num(med.get("pct_kit")));
                }
                double[] bi = impostoNota(tab, rNota, p);
                pendentes.add(Py.map("tab", tab, "id", r.get("id"), "projeto", r.get("id_projeto"), "cliente", r.get("cliente"), "empresa", emp,
                        "status", st, "inicio", d.toString(), "venda", Py.round(v, 2), "execucao", execucao.toString(),
                        "custo_estimado", Py.round(estimado, 2), "custo_cadastrado", Py.round(cadastrado, 2),
                        "custo_falta", Py.round(Math.max(0.0, estimado - cadastrado), 2), "mes_custo", txt(Math.max(ym(execucao), ym(iniPeriodo))),
                        "base_nota", Py.round(bi[0], 2), "imposto", Py.round(bi[1], 2), "mes_imposto", txt(ym(execucao) + 1)));
            }
        }
        pendentes.sort(Comparator.comparing((Map<String, Object> x) -> Py.str(x.get("execucao"))).thenComparing(x -> Py.s(x.get("projeto"))));
        return Py.map("medidas", medidas, "pendentes", pendentes);
    }

    public static Map<Integer, List<Map<String, Object>>> impostosPrevistos(Conexao con, Map<String, Object> p, LocalDate hoje, String visao,
            List<Map<String, Object>> pendentes, List<Integer> periodo) {
        Map<Integer, List<Map<String, Object>>> por = new LinkedHashMap<>();
        Map<String, Integer> alvo = new LinkedHashMap<>();
        for (int x : periodo) {
            por.put(x, new ArrayList<>());
            alvo.put(txt(x), x);
        }
        for (Map<String, Object> x : pendentes) {
            Integer y = alvo.get(Py.str(x.get("mes_imposto")));
            if (y != null && Py.truthy(x.get("imposto"))) {
                por.get(y).add(Py.map("data", x.get("execucao"), "descricao", Py.s(x.get("projeto")) + " · " + Py.s(x.get("cliente")),
                        "regra", "nota prevista (início + 45 dias)", "empresa", x.get("empresa"), "base", x.get("base_nota"), "valor", x.get("imposto")));
            }
        }
        for (Row r0 : con.execute("SELECT * FROM continua ORDER BY id")) {
            Map<String, Object> r = r0.dict();
            LocalDate d = Py.parseDate(r.get("vencimento"));
            if (d == null || ym(d) < ym(hoje) || Py.num(r.get("venda_valor")) <= 0) continue;
            int y = ym(d) + 1;
            if (!por.containsKey(y)) continue;
            String emp = Dre.empresaDo(r, p, "continua");
            if (!visao.equals("TOTAL") && !emp.equals(visao)) continue;
            double[] bi = impostoNota("continua", r, p);
            if (bi[1] != 0) {
                por.get(y).add(Py.map("data", d.toString(), "descricao", Py.s(r.get("id_contrato")) + " · " + Py.s(r.get("cliente")),
                        "regra", "boleto da manutenção preventiva", "empresa", emp, "base", Py.round(bi[0], 2), "valor", Py.round(bi[1], 2)));
            }
        }
        int seguinte = ym(hoje) + 1;
        if (por.containsKey(seguinte)) {
            for (String tab : U.lista("instalacao", "manutencao")) {
                for (Row r0 : con.execute("SELECT * FROM " + tab + " ORDER BY id")) {
                    Map<String, Object> r = r0.dict();
                    LocalDate d = Py.parseDate(r.get("data_conclusao"));
                    if (d == null || ym(d) != ym(hoje) || !Projetos.nfEmitida(tab, r)) continue;
                    String emp = Dre.empresaDo(r, p);
                    if (!visao.equals("TOTAL") && !emp.equals(visao)) continue;
                    Map<String, Object> imp = Projetos.impostos(tab, r, p, false);
                    double v = Py.num(imp.get("iss")) + Py.num(imp.get("venda")) + Py.num(imp.get("icms"));
                    if (v != 0) {
                        por.get(seguinte).add(Py.map("data", d.toString(), "descricao", Py.s(r.get("id_projeto")) + " · " + Py.s(r.get("cliente")),
                                "regra", "nota emitida neste mês", "empresa", emp, "base", Py.round(Py.num(imp.get("base")), 2), "valor", Py.round(v, 2)));
                    }
                }
            }
        }
        return por;
    }

    // ------------------------------------------------------------------ relatório
    public static Map<String, Object> relatorio(Conexao con, String visao, Object horizonte, Integer reservaMeses, String data, String mesBase, LocalDate hoje) {
        LocalDate hojeReal = hoje != null ? hoje : LocalDate.now();
        LocalDate ref = Py.truthy(data) ? Py.parseDate(data) : null;
        if (ref == null || ref.isAfter(hojeReal)) ref = hojeReal;
        Map<String, Object> r;
        if (U.i0(horizonte) == 0) {
            r = calcular(con, visao, 1, reservaMeses, ref, txt(ym(ref)));
            r.put("horizonte", 0L);
            LocalDate antes = ref.withDayOfMonth(1).minusDays(1);
            Map<String, Object> pr = calcular(con, visao, 1, (int) Py.toInt(r.get("reserva_meses")), antes, txt(ym(ref)));
            Map<String, Object> prev = Py.map("data", antes.toString());
            for (String k : U.lista("saldo_inicio", "saidas", "entradas_contratadas", "reserva", "caixa_necessario", "falta", "venda_necessaria_mes")) prev.put(k, pr.get(k));
            Map<String, Object> m0 = U.lm(pr.get("meses")).get(0);
            for (String k : U.lista("fixos_usados", "recorrentes_usados", "parcelas", "impostos_usados", "vendas_usadas", "outras_saidas")) prev.put(k, m0.get(k));
            prev.put("alvo_com_reserva_mes", U.m(pr.get("vendas_por_grupo")).get("alvo_com_reserva_mes"));
            r.put("previsto", prev);
        } else {
            r = calcular(con, visao, U.i0(horizonte), reservaMeses, ref, mesBase);
        }
        r.put("data_referencia", ref.toString());
        r.put("hoje_real", hojeReal.toString());
        return r;
    }

    static Map<String, Object> copia(Map<String, Object> m, Object... kv) {
        Map<String, Object> o = new LinkedHashMap<>(m);
        for (int i = 0; i + 1 < kv.length; i += 2) o.put((String) kv[i], kv[i + 1]);
        return o;
    }

    static List<Map<String, Object>> porData(List<Map<String, Object>> l) {
        List<Map<String, Object>> o = new ArrayList<>(l);
        o.sort(Comparator.comparing(i -> Py.str(i.get("data"))));
        return o;
    }

    @SuppressWarnings("unchecked")
    public static Map<String, Object> calcular(Conexao con, String visao0, int horizonte0, Integer reservaMeses0, LocalDate hoje, String mesBase) {
        if (hoje == null) hoje = LocalDate.now();
        String visao = (visao0 == null || visao0.isEmpty() ? "TOTAL" : visao0).toUpperCase();
        if (!U.lista("TOTAL", "ILUMINAR", "LUMERIS").contains(visao)) throw new IllegalArgumentException("Empresa inválida.");
        int horizonte = (horizonte0 != 0 ? horizonte0 : 1) >= 3 ? 3 : 1;
        int reservaMeses;
        if (reservaMeses0 == null) {
            Row r = con.execute("SELECT valor FROM params WHERE chave='fluxo_reserva_meses'").fetchone();
            int x = (int) (r != null ? Py.num(r.get(0)) : 1);
            reservaMeses = x != 0 ? x : 1;
        } else reservaMeses = reservaMeses0;
        if (!U.lista(1, 3, 6).contains(reservaMeses)) reservaMeses = 1;
        LocalDate base = Py.truthy(mesBase) ? Py.parseDate(mesBase + "-01") : null;
        int inicio = base != null ? ym(base) : ym(hoje) + 1;
        List<Integer> periodo = new ArrayList<>();
        for (int k = 0; k < horizonte; k++) periodo.add(inicio + k);
        LocalDate iniPeriodo = LocalDate.of(Math.floorDiv(inicio, 12), Math.floorMod(inicio, 12) + 1, 1);
        Map<String, Object> p = Params.get(con);
        String padrao = Py.normEmpresa(p.get("empresa_conta_azul"), "ILUMINAR");

        Map<Integer, Object> natureza = new LinkedHashMap<>();
        for (Row c : con.execute("SELECT codigo, natureza FROM plano_contas")) natureza.put(U.cod(c.get("codigo")), c.get("natureza"));
        List<Map<String, Object>> modelo = modeloParcelas(con, natureza);
        Set<String> chavesParcela = new LinkedHashSet<>();
        for (Map<String, Object> x : modelo) chavesParcela.add(Py.str(x.get("chave")));
        Map<String, Object[]> custoInfo = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT id, modelo_id, descricao FROM custos")) custoInfo.put(Py.str(r.get("id")), new Object[] {r.get("modelo_id"), chaveParcela(r.get("descricao"))});
        List<Map<String, Object>> titulos = U.lm(Ganchos.contasItens.apply(con, hoje).get("itens"));
        List<Map<String, Object>> contasFin = Row.dicts(con.execute("SELECT * FROM contas_fin ORDER BY ordem, id").fetchall());
        Set<Object> correntes = new HashSet<>();
        for (Map<String, Object> c : contasFin) if (Py.s(c.get("tipo")).strip().toLowerCase().startsWith("conta corrente")) correntes.add(c.get("id"));
        if (correntes.isEmpty()) correntes.add(-1L);
        String amanha = hoje.plusDays(1).toString();
        List<Map<String, Object>> baixas = Ganchos.baixasSemExtrato.apply(con);
        final LocalDate hj = hoje;
        Map<Object, Object[]> saldos = new LinkedHashMap<>();
        for (Map<String, Object> c : contasFin) {
            if (!(visao.equals("TOTAL") || visao.equals(c.get("empresa")))) continue;
            Row sb = con.execute("SELECT data, saldo, consultado_em FROM banco_saldo WHERE conta_id=? AND data<=? ORDER BY data DESC LIMIT 1",
                    c.get("id"), hj.toString()).fetchone();
            if (sb == null) {
                saldos.put(c.get("id"), new Object[] {Ganchos.saldoAntes.saldo(con, new LinkedHashSet<>(U.lista(c.get("id"))), null, amanha, baixas), "conciliação", null});
                continue;
            }
            double depois = Py.num(con.execute("SELECT COALESCE(SUM(valor),0) FROM extrato_mov WHERE conta_id=? AND data>? AND data<?",
                    c.get("id"), sb.get("data"), amanha).fetchone().get(0));
            String sd = Py.str(sb.get("data"));
            for (Map<String, Object> b : baixas) {
                String bd = Py.str(b.get("data"));
                if (java.util.Objects.equals(b.get("conta_id"), c.get("id")) && sd.compareTo(bd) < 0 && bd.compareTo(amanha) < 0) depois += Py.num(b.get("valor"));
            }
            saldos.put(c.get("id"), new Object[] {Py.round(Py.num(sb.get("saldo")) + depois, 2), "banco", sb.get("data")});
        }
        double sh = 0;
        for (Map.Entry<Object, Object[]> e : saldos.entrySet()) if (correntes.contains(e.getKey())) sh += Py.num(e.getValue()[0]);
        double saldoHoje = Py.round(sh, 2);

        Map<String, Double> ateInicio = new LinkedHashMap<>();
        ateInicio.put("receber", 0.0);
        ateInicio.put("pagar", 0.0);
        ateInicio.put("pagar_vencido", 0.0);
        double receberVencido = 0.0;
        Map<String, Object> origem = new LinkedHashMap<>();
        origem.put("receber_mes", new ArrayList<Map<String, Object>>());
        origem.put("pagar_mes", new ArrayList<Map<String, Object>>());
        origem.put("receber_vencido", new ArrayList<Map<String, Object>>());
        List<String> GRUPOS = U.lista("fixo", "recorrente", "parcela", "imposto", "venda", "outras");
        Map<Integer, Map<String, Object>> porMes = new LinkedHashMap<>();
        for (int y : periodo) {
            Map<String, Double> lanc = new LinkedHashMap<>();
            for (String g : GRUPOS) lanc.put(g, 0.0);
            porMes.put(y, Py.map("receber", 0.0, "lanc", lanc, "parcelas_lancadas", new HashSet<Object>(), "itens_receber", new ArrayList<Map<String, Object>>(),
                    "itens_pagar", new ArrayList<Map<String, Object>>()));
        }
        for (Map<String, Object> t : titulos) {
            if (Py.truthy(t.get("sem_valor")) || Py.truthy(t.get("historico"))) continue;
            if ("Baixado".equals(t.get("status"))) {
                LocalDate bx = Py.parseDate(t.get("baixa_data"));
                if (!(bx != null && bx.isAfter(hoje))) continue;
            }
            if (!visao.equals("TOTAL") && !visao.equals(t.get("empresa"))) continue;
            LocalDate d = Py.parseDate(t.get("data_efetiva"));
            double v = Py.num(t.get("valor"));
            if (d == null || v == 0) continue;
            boolean rec = "receber".equals(t.get("tipo"));
            Map<String, Object> it = Py.map("data", d.toString(), "descricao", t.get("descricao"), "cliente", t.get("cliente"), "valor", Py.round(v, 2),
                    "status", t.get("status"), "origem", t.get("origem"), "empresa", t.get("empresa"));
            if (d.isBefore(iniPeriodo)) {
                if ("Vencido".equals(t.get("status")) || d.isBefore(hoje)) {
                    if (rec) {
                        receberVencido += v;
                        ((List<Object>) origem.get("receber_vencido")).add(it);
                    } else {
                        ateInicio.put("pagar_vencido", ateInicio.get("pagar_vencido") + v);
                        ((List<Object>) origem.get("pagar_mes")).add(copia(it, "vencido", true));
                    }
                } else {
                    String k = rec ? "receber" : "pagar";
                    ateInicio.put(k, ateInicio.get(k) + v);
                    ((List<Object>) origem.get(rec ? "receber_mes" : "pagar_mes")).add(it);
                }
                continue;
            }
            Map<String, Object> x = porMes.get(ym(d));
            if (x == null) continue;
            Map<String, Object> item = Py.map("data", d.toString(), "descricao", t.get("descricao"), "cliente", t.get("cliente"), "valor", Py.round(v, 2),
                    "origem", t.get("origem"), "ref", t.get("ref"), "empresa", t.get("empresa"));
            if (rec) {
                x.put("receber", (double) x.get("receber") + v);
                ((List<Object>) x.get("itens_receber")).add(item);
                continue;
            }
            Integer cod = U.cod(t.get("codigo"));
            Object mid = null, chave = null;
            if ("custo".equals(t.get("origem"))) {
                Object[] ci = custoInfo.get(Py.str(t.get("ref")));
                if (ci != null) {
                    mid = ci[0];
                    chave = ci[1];
                }
            }
            Map<String, Object> parcela = null;
            for (Map<String, Object> pm : modelo) {
                if ((Py.truthy(mid) && Py.toInt(mid) == Py.toInt(pm.get("id"))) || (Py.truthy(chave) && chave.equals(pm.get("chave")))) {
                    parcela = pm;
                    break;
                }
            }
            String g;
            if (parcela != null) {
                g = "parcela";
                ((Set<Object>) x.get("parcelas_lancadas")).add(Py.toInt(parcela.get("id")));
            } else if (cod != null && "Fixo".equals(natureza.get(cod))) g = "fixo";
            else if (cod != null && RECORRENTES.containsKey(cod)) g = "recorrente";
            else if (cod != null && IMPOSTOS.contains(cod)) g = "imposto";
            else if (cod != null && VENDA.contains(cod)) g = "venda";
            else g = "outras";
            Map<String, Double> lanc = (Map<String, Double>) x.get("lanc");
            lanc.put(g, lanc.get(g) + v);
            ((List<Object>) x.get("itens_pagar")).add(copia(item, "grupo", g, "fixo", g.equals("fixo")));
        }
        double saldoInicio = saldoHoje + ateInicio.get("receber") - ateInicio.get("pagar") - ateInicio.get("pagar_vencido");
        List<Map<String, Object>> todas = new ArrayList<>();
        for (Map<String, Object> c : contasFin) {
            if (!saldos.containsKey(c.get("id"))) continue;
            Object[] s = saldos.get(c.get("id"));
            Map<String, Object> x = Py.map("descricao", c.get("nome"), "empresa", c.get("empresa"), "tipo", c.get("tipo"), "valor", s[0], "fonte", s[1],
                    "data_banco", s[2], "saldo_inicial", Py.round(Py.num(c.get("saldo_inicial")), 2), "corrente", correntes.contains(c.get("id")));
            if (Py.truthy(x.get("valor")) || Py.truthy(x.get("saldo_inicial"))) todas.add(x);
        }
        List<Object> so = new ArrayList<>(), sf = new ArrayList<>();
        for (Map<String, Object> x : todas) (Py.truthy(x.get("corrente")) ? so : sf).add(x);
        origem.put("saldo", so);
        origem.put("saldo_fora", sf);
        for (String k : U.lista("receber_mes", "pagar_mes", "receber_vencido")) origem.put(k, porData((List<Map<String, Object>>) origem.get(k)));
        Map<String, Object> hist = historicoDre(con, hoje, visao);
        Map<String, Object> conv = conversao(con, hoje, visao);
        Map<String, Object> recHist = recorrentes(con, hoje, visao, padrao, chavesParcela);
        Map<String, Object> vendidos = projetosVendidos(con, p, hoje, visao, iniPeriodo);
        List<Map<String, Object>> pend = U.lm(vendidos.get("pendentes"));
        Map<Integer, List<Map<String, Object>>> impPrev = impostosPrevistos(con, p, hoje, visao, pend, periodo);
        double fixosMedio = Py.num(hist.get("fixos_medio")), recMedio = Py.num(recHist.get("media"));

        Map<Object, Double> ultimo = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT ano, mes, modelo_id, descricao, valor FROM custos WHERE valor > 0 ORDER BY ano, mes, id")) {
            String ch = chaveParcela(r.get("descricao"));
            for (Map<String, Object> pm : modelo) {
                if ((Py.truthy(r.get("modelo_id")) && Py.toInt(r.get("modelo_id")) == Py.toInt(pm.get("id"))) || ch.equals(pm.get("chave"))) {
                    ultimo.put(Py.toInt(pm.get("id")), Py.num(r.get("valor")));
                }
            }
        }
        List<Map<String, Object>> meses = new ArrayList<>();
        for (int y : periodo) {
            Map<String, Object> x = porMes.get(y);
            Map<String, Double> L = (Map<String, Double>) x.get("lanc");
            List<Map<String, Object>> parcelas = new ArrayList<>();
            for (Map<String, Object> pm : modelo) {
                if (!visao.equals("TOTAL") && !Py.normEmpresa(pm.get("empresa"), padrao).equals(visao)) continue;
                int n = (int) pm.get("n") + (y - (int) pm.get("ref"));
                Object pid = Py.toInt(pm.get("id"));
                Double ul = ultimo.get(pid);
                if (n < 1 || n > (int) pm.get("total") || ((Set<Object>) x.get("parcelas_lancadas")).contains(pid) || ul == null || ul == 0) continue;
                double dia = Py.num(pm.get("dia"));
                parcelas.add(Py.map("data", txt(y) + "-" + U.txt2(dia != 0 ? (int) dia : 1), "descricao", Py.str(pm.get("descricao")) + " · parcela " + n + " de " + pm.get("total"),
                        "empresa", Py.normEmpresa(pm.get("empresa"), padrao), "valor", Py.round(ul, 2)));
            }
            double parcelasProj = 0;
            for (Map<String, Object> i : parcelas) parcelasProj += Py.num(i.get("valor"));
            List<Map<String, Object>> vendaItens = new ArrayList<>();
            for (Map<String, Object> v : pend) {
                if (txt(y).equals(v.get("mes_custo")) && Py.truthy(v.get("custo_falta"))) {
                    vendaItens.add(Py.map("data", v.get("execucao"), "descricao", Py.s(v.get("projeto")) + " · " + Py.s(v.get("cliente")), "empresa", v.get("empresa"),
                            "valor", v.get("custo_falta")));
                }
            }
            double vendaEst = 0, impEst = 0;
            for (Map<String, Object> i : vendaItens) vendaEst += Py.num(i.get("valor"));
            for (Map<String, Object> i : impPrev.get(y)) impEst += Py.num(i.get("valor"));
            double gF = Math.max(L.get("fixo"), fixosMedio), gR = Math.max(L.get("recorrente"), recMedio), gP = L.get("parcela") + parcelasProj,
                    gI = Math.max(L.get("imposto"), impEst), gV = Math.max(L.get("venda"), vendaEst), gO = L.get("outras");
            double saidas = gF + gR + gP + gI + gV + gO;
            meses.add(Py.map("mes", txt(y), "fixos_lancados", Py.round(L.get("fixo"), 2), "fixos_usados", Py.round(gF, 2),
                    "recorrentes_lancados", Py.round(L.get("recorrente"), 2), "recorrentes_usados", Py.round(gR, 2),
                    "parcelas_lancadas", Py.round(L.get("parcela"), 2), "parcelas_projetadas", Py.round(parcelasProj, 2), "parcelas", Py.round(gP, 2),
                    "impostos_lancados", Py.round(L.get("imposto"), 2), "impostos_estimados", Py.round(impEst, 2), "impostos_usados", Py.round(gI, 2),
                    "vendas_lancadas", Py.round(L.get("venda"), 2), "vendas_estimadas", Py.round(vendaEst, 2), "vendas_usadas", Py.round(gV, 2),
                    "outras_saidas", Py.round(gO, 2), "saidas", Py.round(saidas, 2), "entradas_contratadas", Py.round((double) x.get("receber"), 2),
                    "itens_receber", porData((List<Map<String, Object>>) x.get("itens_receber")), "itens_pagar", porData((List<Map<String, Object>>) x.get("itens_pagar")),
                    "itens_parcelas", parcelas, "itens_impostos", porData(impPrev.get(y)), "itens_vendas", porData(vendaItens)));
        }
        double saidas = 0, entradas = 0;
        for (Map<String, Object> mm : meses) {
            saidas += Py.num(mm.get("saidas"));
            entradas += Py.num(mm.get("entradas_contratadas"));
        }
        double baseReserva = fixosMedio + recMedio;
        double reserva = reservaMeses * baseReserva;
        double necessario = saidas - entradas + reserva;
        double falta = necessario - saldoInicio;
        Map<String, Object> med = U.m(U.m(vendidos.get("medidas")).get("instalacao"));
        Double margem;
        String fonteMargem;
        if (!Py.truthy(med.get("estimado"))) {
            margem = Py.round(1 - Py.num(med.get("pct_custo")) - Py.num(med.get("pct_imposto")), 4);
            fonteMargem = "projetos";
        } else {
            margem = hist.get("margem") == null ? null : Py.num(hist.get("margem"));
            fonteMargem = "dre";
        }
        double parteRecebida = horizonte == 1 ? Py.num(conv.get("mes0"))
                : (Py.num(conv.get("ate_mes2")) + Py.num(conv.get("ate_mes1")) + Py.num(conv.get("mes0"))) / 3;
        Double taxa = margem != null ? parteRecebida * margem : null;
        boolean temTaxa = taxa != null && taxa != 0;
        Double vendaTotal;
        if (falta <= 0) vendaTotal = 0.0;
        else if (taxa != null && taxa != 0 && taxa > 0) vendaTotal = falta / taxa;
        else vendaTotal = null;
        Double equilibrio = margem != null && margem != 0 && margem > 0 ? baseReserva / margem : null;

        String[][] ROT = {{"fixos", "Custos fixos", "fixos_usados"}, {"recorrentes", "Custos variáveis recorrentes", "recorrentes_usados"},
            {"parcelas", "Parcelamentos", "parcelas"}, {"impostos", "Impostos das notas", "impostos_usados"},
            {"vendas_fechadas", "Custos das vendas já fechadas", "vendas_usadas"}, {"outras", "Outras contas lançadas", "outras_saidas"}};
        double cobertura = saldoInicio + entradas;
        double fator = saidas <= 0 ? 1.0 : Math.min(1.0, Math.max(0.0, cobertura / saidas));
        List<Map<String, Object>> porGrupo = new ArrayList<>();
        for (String[] rr : ROT) {
            double valor = 0;
            for (Map<String, Object> mm : meses) valor += Py.num(mm.get(rr[2]));
            if (valor == 0) continue;
            double faltaG = valor * (1 - fator);
            porGrupo.add(Py.map("grupo", rr[0], "rotulo", rr[1], "valor", Py.round(valor, 2), "coberto", Py.round(valor * fator, 2),
                    "venda_bruta", temTaxa ? (Object) Py.round(valor / taxa, 2) : null, "venda_bruta_mes", temTaxa ? (Object) Py.round(valor / taxa / horizonte, 2) : null,
                    "falta", Py.round(faltaG, 2), "venda", temTaxa ? (Object) Py.round(faltaG / taxa, 2) : null,
                    "venda_mes", temTaxa ? (Object) Py.round(faltaG / taxa / horizonte, 2) : null));
        }
        double negativo = Math.max(0.0, -cobertura);
        if (negativo != 0) {
            porGrupo.add(Py.map("grupo", "saldo_negativo", "rotulo", "Saldo previsto negativo", "valor", Py.round(negativo, 2), "coberto", 0.0,
                    "falta", Py.round(negativo, 2), "venda", temTaxa ? (Object) Py.round(negativo / taxa, 2) : null,
                    "venda_mes", temTaxa ? (Object) Py.round(negativo / taxa / horizonte, 2) : null));
        }
        double faltaSemReserva = Math.max(0.0, saidas - cobertura);
        double faltaReserva = Math.max(0.0, reserva - Math.max(0.0, cobertura - saidas));
        Map<String, Object> vendasGrupo = Py.map("cobertura", Py.round(cobertura, 2), "fator_coberto", Py.round(fator, 4), "grupos", porGrupo,
                "venda_bruta", temTaxa ? (Object) Py.round(saidas / taxa, 2) : null,
                "abatimento_caixa", temTaxa ? (Object) Py.round(Math.min(Math.max(cobertura, 0.0), saidas) / taxa, 2) : null,
                "falta_sem_reserva", Py.round(faltaSemReserva, 2), "venda_sem_reserva", temTaxa ? (Object) Py.round(faltaSemReserva / taxa, 2) : null,
                "falta_reserva", Py.round(faltaReserva, 2), "venda_reserva", temTaxa ? (Object) Py.round(faltaReserva / taxa, 2) : null);
        double sp = 0;
        for (Map<String, Object> mm : meses) sp += Py.num(mm.get("parcelas"));
        double parcelasMes = sp / horizonte;
        double estrutura = fixosMedio + recMedio + parcelasMes;
        Double minima = null, reservaMes = null, alvoSem = null, alvoCom = null;
        if (margem != null && margem != 0 && margem > 0) {
            minima = estrutura / margem;
            reservaMes = reserva / RESERVA_EM_MESES / margem;
            Object vsr = vendasGrupo.get("venda_sem_reserva");
            alvoSem = Math.max(minima, (vsr != null ? Py.num(vsr) : 0) / horizonte);
            alvoCom = Math.max(alvoSem + reservaMes, vendaTotal != null && vendaTotal != 0 ? vendaTotal / horizonte : 0.0);
        }
        vendasGrupo.put("estrutura_mes", Py.round(estrutura, 2));
        vendasGrupo.put("parcelas_mes", Py.round(parcelasMes, 2));
        vendasGrupo.put("venda_minima_mes", minima == null ? null : Py.round(minima, 2));
        vendasGrupo.put("reserva_em_meses", (long) RESERVA_EM_MESES);
        vendasGrupo.put("venda_reserva_mes", reservaMes == null ? null : Py.round(reservaMes, 2));
        vendasGrupo.put("alvo_sem_reserva_mes", alvoSem == null ? null : Py.round(alvoSem, 2));
        vendasGrupo.put("alvo_com_reserva_mes", alvoCom == null ? null : Py.round(alvoCom, 2));
        double mv = Py.num(p.get("meta_vendas_mes"));
        double meta = mv != 0 ? mv : META_PADRAO;
        Double vendaMes = vendaTotal == null ? null : Py.round(vendaTotal / horizonte, 2);
        Map<String, Object> ai = new LinkedHashMap<>();
        for (Map.Entry<String, Double> e : ateInicio.entrySet()) ai.put(e.getKey(), Py.round(e.getValue(), 2));
        List<Object> per = new ArrayList<>();
        for (Map<String, Object> mm : meses) per.add(mm.get("mes"));
        return Py.map("visao", visao, "hoje", hoje.toString(), "horizonte", (long) horizonte, "reserva_meses", (long) reservaMeses, "periodo", per,
                "saldo_hoje", Py.round(saldoHoje, 2), "ate_inicio", ai, "receber_vencido_fora", Py.round(receberVencido, 2),
                "saldo_inicio", Py.round(saldoInicio, 2), "meses", meses, "saidas", Py.round(saidas, 2), "entradas_contratadas", Py.round(entradas, 2),
                "reserva", Py.round(reserva, 2), "base_reserva", Py.round(baseReserva, 2), "caixa_necessario", Py.round(necessario, 2), "falta", Py.round(falta, 2),
                "fixos_medio", fixosMedio, "recorrentes", recHist, "recorrentes_medio", recMedio, "projetos", vendidos, "execucao_dias", (long) EXECUCAO_DIAS,
                "margem", margem, "fonte_margem", fonteMargem, "conversao", conv, "parte_recebida", Py.round(parteRecebida, 4),
                "taxa_caixa", taxa == null ? null : Py.round(taxa, 4), "venda_necessaria_total", vendaTotal == null ? null : Py.round(vendaTotal, 2),
                "venda_necessaria_mes", vendaMes, "meta_vendas", Py.round(meta, 2), "meta_cobre", vendaMes == null ? null : (Object) (vendaMes <= meta),
                "ponto_equilibrio", equilibrio == null ? null : Py.round(equilibrio, 2), "vendas_por_grupo", vendasGrupo, "origem", origem, "historico", hist);
    }
}
