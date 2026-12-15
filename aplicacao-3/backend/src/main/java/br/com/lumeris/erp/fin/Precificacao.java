package br.com.lumeris.erp.fin;

import br.com.lumeris.erp.base.ApiError;
import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Json;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.comercial.ComercialRegras;
import br.com.lumeris.erp.web.Pedido;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Precificação de projetos de instalação (precificacao.py). Tudo em % do preço de venda; markup divisor:
 * preço = (custos diretos − t·kit) ÷ (1 − comissão − t − margem). O servidor sempre recalcula.
 */
public final class Precificacao {
    private Precificacao() {}

    static final int GERACAO_KWH_KWP_MES = 105;
    static final double GREENER_RWP = 2.84;
    static final double LUCRO_BLOQUEIO = 0.12, LUCRO_ATENCAO = 0.15, LUCRO_PADRAO = 0.15;
    static final double DESLOC_FIXO = 80.0, DESLOC_KM = 0.95;
    static final Map<String, Object> FORMAS = Py.map("avista", "À vista / PIX / boleto", "financiamento", "Financiamento (o banco cobra do cliente)",
            "cartao", "Cartão (taxa repassada ao cliente)");
    static final List<String> STATUS = List.of("ABERTO", "FECHADO", "PERDIDO");
    static final List<String> OPCOES = List.of("essencial", "completa", "premium");
    static final Map<String, Object> ADICIONAIS = Py.map("monitoramento", "Monitoramento (12 meses)", "seguro", "Seguro (12 meses)",
            "preventiva", "Manutenção preventiva (12 meses)");
    static final Map<String, List<String>> INCLUI = Map.of("essencial", List.of(), "completa", List.of("monitoramento"),
            "premium", List.of("monitoramento", "seguro", "preventiva"));
    static final long VALIDADE_PADRAO = 3;
    static final Map<String, String> FORMAS_CLIENTE = Map.of("avista", "à vista, PIX ou boleto", "financiamento", "financiamento", "cartao", "cartão de crédito");
    static final Map<String, String[]> NOMES_OPCAO = Map.of("essencial", new String[]{"Essencial", "Sistema fotovoltaico instalado"},
            "completa", new String[]{"Completa", "Sistema + monitoramento"},
            "premium", new String[]{"Premium", "Sistema + monitoramento + seguro + manutenção preventiva"});

    @SuppressWarnings("unchecked")
    static List<Map<String, Object>> tab(Map<String, Object> data, String t) {
        return (List<Map<String, Object>>) data.getOrDefault(t, List.of());
    }

    // ---------------------------------------------------------------- custo fixo (DRE do grupo, por trimestre)
    static int[] mesAntes(int a, int m) {
        m -= 1;
        if (m == 0) {
            a -= 1;
            m = 12;
        }
        return new int[]{a, m};
    }

    static int cmp(int a1, int m1, int a2, int m2) {
        return a1 != a2 ? Integer.compare(a1, a2) : Integer.compare(m1, m2);
    }

    /** [(ano, mês, fixos, receita)] dos n meses que terminam em `ate`. */
    static List<double[]> serieMeses(Map<String, Object> p, Map<String, Object> data, int[] ate, int n) {
        List<Integer> cods = new ArrayList<>();
        for (Map<String, Object> c : tab(data, "plano")) {
            int cod = (int) Py.toInt(c.get("codigo"));
            if ("Fixo".equals(c.get("natureza")) && !MotorDre.INST_COD.contains(cod)) cods.add(cod);
        }
        List<int[]> meses = new ArrayList<>();
        int[] am = ate;
        for (int i = 0; i < n; i++) {
            meses.add(am);
            am = mesAntes(am[0], am[1]);
        }
        Collections.reverse(meses);
        Map<Integer, Object[]> porAno = new HashMap<>();
        List<double[]> out = new ArrayList<>();
        for (int[] x : meses) {
            int a = x[0], m = x[1];
            if (!porAno.containsKey(a)) {
                Map<String, Map<Integer, double[]>> L = MotorDre.coletar.coletar(p, data, a);
                Map<Integer, double[]> lines = MotorDre.consolidar.consolidar(L, "TOTAL");
                porAno.put(a, new Object[]{lines, MotorDre.series.series(lines, tab(data, "plano"))});
            }
            @SuppressWarnings("unchecked")
            Map<Integer, double[]> lines = (Map<Integer, double[]>) porAno.get(a)[0];
            @SuppressWarnings("unchecked")
            Map<String, double[]> S = (Map<String, double[]>) porAno.get(a)[1];
            double f = 0;
            for (int c : cods) if (lines.containsKey(c)) f += lines.get(c)[m - 1];
            out.add(new double[]{a, m, f, S.get("rb")[m - 1]});
        }
        return out;
    }

    public static Map<String, Object> fixoTrimestral(Map<String, Object> p, Map<String, Object> data, LocalDate hoje) {
        if (hoje == null) hoje = LocalDate.now();
        int[] ultimoFechado = mesAntes(hoje.getYear(), hoje.getMonthValue());
        List<double[]> serie = serieMeses(p, data, ultimoFechado, 24);
        double maior = 0.0;
        for (double[] x : serie) maior = Math.max(maior, x[2]);
        int[] inicio = null;
        for (double[] x : serie) {
            if (maior > 0 && x[2] >= 0.2 * maior) {
                inicio = new int[]{(int) x[0], (int) x[1]};
                break;
            }
        }
        int iniTri = ((hoje.getMonthValue() - 1) / 3) * 3 + 1;
        int[] fimTri = mesAntes(hoje.getYear(), iniTri);
        LocalDate prox = LocalDate.of(hoje.getYear() + (iniTri == 10 ? 1 : 0), iniTri == 10 ? 1 : iniTri + 3, 1);
        List<double[]> meses = janela(serie, inicio, fimTri);
        String regra = "trimestre";
        if (meses.size() < 3) {
            meses = janela(serie, inicio, ultimoFechado);
            regra = "parcial";
        }
        double fixos = 0, receita = 0;
        for (double[] x : meses) {
            fixos += x[2];
            receita += x[3];
        }
        Double pct = Py.safeDiv(fixos, receita);
        return Py.map("pct", pct == null || pct == 0 ? 0.0 : pct, "fixos", Py.round(fixos, 2), "receita", Py.round(receita, 2), "n", (long) meses.size(),
                "de", meses.isEmpty() ? "" : String.format("%02d/%d", (int) meses.get(0)[1], (int) meses.get(0)[0]),
                "ate", meses.isEmpty() ? "" : String.format("%02d/%d", (int) meses.get(meses.size() - 1)[1], (int) meses.get(meses.size() - 1)[0]),
                "regra", regra, "proxima_revisao", prox.toString());
    }

    static List<double[]> janela(List<double[]> serie, int[] inicio, int[] fim) {
        List<double[]> l = new ArrayList<>();
        if (inicio == null) return l;
        for (double[] x : serie) {
            int a = (int) x[0], m = (int) x[1];
            if (cmp(a, m, inicio[0], inicio[1]) >= 0 && cmp(a, m, fim[0], fim[1]) <= 0) l.add(x);
        }
        return l.size() > 12 ? new ArrayList<>(l.subList(l.size() - 12, l.size())) : l;
    }

    // ---------------------------------------------------------------- referências tiradas dos dados
    static double mediana(List<Double> v) {
        int n = v.size();
        return n % 2 == 1 ? v.get(n / 2) : (v.get(n / 2 - 1) + v.get(n / 2)) / 2;
    }

    static Map<String, Object> quartis(List<Double> v0) {
        if (v0.isEmpty()) return Py.map("n", 0L, "mediana", null, "p25", null, "p75", null);
        List<Double> v = new ArrayList<>(v0);
        Collections.sort(v);
        int ld = v.size();
        if (ld < 4) return Py.map("n", (long) ld, "mediana", mediana(v), "p25", v.get(0), "p75", v.get(ld - 1));
        double[] q = new double[3];
        int m = ld + 1;
        for (int i = 1; i < 4; i++) {
            int j = i * m / 4;
            j = j < 1 ? 1 : Math.min(j, ld - 1);
            int delta = i * m - j * 4;
            q[i - 1] = (v.get(j - 1) * (4 - delta) + v.get(j) * delta) / 4;
        }
        return Py.map("n", (long) ld, "mediana", q[1], "p25", q[0], "p75", q[2]);
    }

    public static Map<String, Object> historicoRwp(Conexao con, Map<String, Object> p, Map<String, Object> data, String empresa) {
        double wp = Py.num(p.get("wp_modulo"));
        LocalDate hoje = LocalDate.now();
        String limite = LocalDate.of(hoje.getYear() - 2, hoje.getMonthValue(), 1).toString();
        List<Double> v = new ArrayList<>();
        Set<Long> ligados = new HashSet<>();
        for (Row r : con.execute("SELECT resultado, projeto_id, atualizado_em FROM precificacoes WHERE status='FECHADO' AND empresa=?", empresa)) {
            if (Py.truthy(r.get("projeto_id"))) ligados.add(Py.toInt(r.get("projeto_id")));
            String at = Py.s(r.get("atualizado_em"));
            if ((at.length() > 10 ? at.substring(0, 10) : at).compareTo(limite) < 0) continue;
            try {
                Map<String, Object> res = Json.mapa(r.get("resultado"), "{}");
                if (Py.num(res.get("wp_total")) > 0) {
                    if (!res.containsKey("sugerido")) continue;
                    Map<String, Object> sug = Py.asMap(res.get("sugerido"));
                    if (!sug.containsKey("preco")) continue;
                    v.add(Py.num(sug.get("preco")) / Py.num(res.get("wp_total")));
                }
            } catch (RuntimeException e) {
                // resultado ilegível: ignora
            }
        }
        if (wp > 0) {
            for (Map<String, Object> r : tab(data, "instalacao")) {
                double venda = Py.num(r.get("venda_valor")), mod = Py.num(r.get("modulos"));
                if (venda <= 0 || mod <= 0 || ligados.contains(Py.toInt(r.get("id"))) || !Projetos.empresaDe(r, p, null).equals(empresa)) continue;
                LocalDate d = Py.parseDate(r.get("inicio"));
                if (d == null) d = Py.parseDate(r.get("data_conclusao"));
                if (d != null && d.toString().compareTo(limite) < 0) continue;
                v.add(venda / (mod * wp));
            }
        }
        Map<String, Object> out = quartis(v);
        out.put("wp_modulo", wp);
        return out;
    }

    static double med(List<Double> xs0) {
        List<Double> xs = new ArrayList<>();
        for (double x : xs0) if (x > 0) xs.add(x);
        if (xs.isEmpty()) return 0.0;
        Collections.sort(xs);
        return Py.round(mediana(xs), 2);
    }

    public static Map<String, Object> adicionaisHistorico(Map<String, Object> data) {
        Map<String, Object> out = new LinkedHashMap<>();
        for (String[] cp : new String[][]{{"monitoramento", "IMS"}, {"seguro", "ISS"}}) {
            List<Double> vendas = new ArrayList<>(), custos = new ArrayList<>();
            for (Map<String, Object> r : tab(data, "seguros")) {
                if (Py.s(r.get("numero")).strip().toUpperCase().startsWith(cp[1])) {
                    vendas.add(Py.num(r.get("valor")));
                    custos.add(Py.num(r.get("seguradora")));
                }
            }
            out.put(cp[0], Py.map("venda", med(vendas), "custo", med(custos)));
        }
        List<Double> vendas = new ArrayList<>(), custos = new ArrayList<>();
        for (Map<String, Object> r : tab(data, "continua")) {
            vendas.add(Py.num(r.get("venda_valor")));
            custos.add(Py.num(r.get("instalacao")) + Py.num(r.get("material")) + Py.num(r.get("material_externo")) + Py.num(r.get("art")));
        }
        out.put("preventiva", Py.map("venda", Py.round(med(vendas) * 12, 2), "custo", Py.round(med(custos) * 12, 2)));
        return out;
    }

    static Map<String, Object> ultimo(Conexao con) {
        Row r = con.execute("SELECT entrada FROM precificacoes ORDER BY id DESC LIMIT 1").fetchone();
        try {
            return r != null ? Py.asMap(Json.ler(Py.str(r.get("entrada")))) : new LinkedHashMap<>();
        } catch (RuntimeException e) {
            return new LinkedHashMap<>();
        }
    }

    @SuppressWarnings("unchecked")
    public static Map<String, Object> base(Conexao con) {
        Map<String, Object> pd = MotorDre.carregar.apply(con);
        Map<String, Object> p = (Map<String, Object>) pd.get("p"), data = (Map<String, Object>) pd.get("data");
        Map<String, Object> ult = ultimo(con);
        Map<String, Object> adicUlt = ult.get("adicionais") instanceof Map<?, ?> m ? (Map<String, Object>) m : Map.of();
        Map<String, Object> adic = new LinkedHashMap<>();
        for (String k : ADICIONAIS.keySet()) {
            Map<String, Object> a = Py.asMap(Py.or(adicUlt.get(k), new LinkedHashMap<>()));
            adic.put(k, Py.map("venda", Py.num(a.get("venda")), "custo", Py.num(a.get("custo"))));
        }
        Object lucro = ult.get("lucro_pct") != null && !"".equals(ult.get("lucro_pct")) ? (Object) Py.num(ult.get("lucro_pct")) : (Object) cfg("lucro_padrao", LUCRO_PADRAO);
        double tarifa = Py.num(ult.get("tarifa"));
        double payback = Py.num(ult.get("payback_max"));
        double validade = Py.num(ult.get("validade_dias"));
        List<Map<String, Object>> inst = new ArrayList<>(tab(data, "instalacao"));
        inst.sort((x, y) -> Long.compare(Py.toInt(y.get("id")), Py.toInt(x.get("id"))));
        List<Object> projetos = new ArrayList<>();
        for (Map<String, Object> r : inst) {
            projetos.add(Py.map("id", r.get("id"), "rotulo", stripChars(Py.s(r.get("id_projeto")) + " · " + Py.s(r.get("cliente")), " ·")));
        }
        Object empUlt = ult.get("empresa");
        return Py.map("empresas", List.of(Py.EMPRESAS),
                "empresa", Fin.em(List.of(Py.EMPRESAS), empUlt) ? empUlt : Py.EMPRESAS[Py.EMPRESAS.length - 1],
                "fixo", fixoTrimestral(p, data, null), "formas", FORMAS,
                "travas", Py.map("bloqueio", cfg("lucro_bloqueio", LUCRO_BLOQUEIO), "atencao", cfg("lucro_atencao", LUCRO_ATENCAO)),
                "padrao", Py.map("wp", Py.num(p.get("wp_modulo")), "equipe", Py.or(ult.get("equipe"), "Terceirizada"), "lucro_pct", lucro,
                        "tarifa", tarifa != 0 ? tarifa : 0.95, "payback_max", payback != 0 ? (Object) payback : (Object) 5L,
                        "taxa_cartao", Py.num(ult.get("taxa_cartao")), "validade_dias", validade != 0 ? (long) validade : VALIDADE_PADRAO, "adicionais", adic),
                "adicionais_nomes", ADICIONAIS, "adicionais_historico", adicionaisHistorico(data), "projetos", projetos,
                "orcamentos", listar(con, p, data));
    }

    static String stripChars(String s, String chars) {
        int i = 0, j = s.length();
        while (i < j && chars.indexOf(s.charAt(i)) >= 0) i++;
        while (j > i && chars.indexOf(s.charAt(j - 1)) >= 0) j--;
        return s.substring(i, j);
    }

    static Map<String, Object> taxas(Map<String, Object> p, String empresa) {
        boolean smp = Py.asList(p.get("_simples")).contains(empresa);
        double venda = Py.num(Py.asMap(p.get("_pis")).get(empresa));
        double iss = smp ? 0.0 : Py.num(p.get("iss_aliquota"));
        return Py.map("simples", smp, "iss", iss, "venda", venda, "total", iss + venda);
    }

    // 14/12/2026: valores da Configuração de propostas (padrão = os fixos de antes)
    static final ThreadLocal<Map<String, Double>> CFG = ThreadLocal.withInitial(() -> null);
    static double cfg(String k, double padrao) {
        Map<String, Double> c = CFG.get();
        return c != null && c.get(k) != null ? c.get(k) : padrao;
    }

    static Object[] materialFaixa(double inversorKw) {
        if (inversorKw < 8) return new Object[]{cfg("material_p", 550.0), "P"};
        if (inversorKw < 26) return new Object[]{cfg("material_m", 1455.0), "M"};
        return new Object[]{cfg("material_g", 6100.0), "G"};
    }

    // ---------------------------------------------------------------- cálculo
    static Double precoPara(double margem, double D, double K, double c, double t) {
        double den = 1 - c - t - margem;
        if (den <= 0) return null;
        return Math.max((D - t * K) / den, 0.0);
    }

    static String trava(Double lucro) {
        if (lucro == null) return "";
        return lucro < cfg("lucro_bloqueio", LUCRO_BLOQUEIO) - 1e-6 ? "BLOQUEADO" : lucro < cfg("lucro_atencao", LUCRO_ATENCAO) - 1e-6 ? "ATENCAO" : "OK";
    }

    static Map<String, Object> resultado(double P, double D, double K, double c, double t, double fixo) {
        double imposto = t * Math.max(P - K, 0.0);
        double comissao = c * P;
        double res = P - D - comissao - imposto;
        Double margem = Py.safeDiv(res, P);
        Double liq = margem == null ? null : margem - fixo;
        return Py.map("preco", Py.round(P, 2), "imposto", Py.round(imposto, 2), "comissao", Py.round(comissao, 2), "custo_fixo", Py.round(fixo * P, 2),
                "resultado", Py.round(res, 2), "margem", margem, "lucro_liquido", liq, "lucro_reais", Py.round(res - fixo * P, 2), "trava", trava(liq));
    }

    @SuppressWarnings("unchecked")
    public static Map<String, Object> calcular(Conexao con, Map<String, Object> e) {
        Map<String, Object> pd = MotorDre.carregar.apply(con);
        return calcular(con, e, (Map<String, Object>) pd.get("p"), (Map<String, Object>) pd.get("data"), null);
    }

    public static Map<String, Object> calcular(Conexao con, Map<String, Object> e, Map<String, Object> p, Map<String, Object> data, LocalDate hoje) {
        String empresa = Py.s(e.get("empresa")).toUpperCase();
        if (!List.of(Py.EMPRESAS).contains(empresa)) throw new IllegalArgumentException("Escolha a empresa do orçamento.");
        double mod = Py.num(e.get("modulos"));
        double wp = Py.num(e.get("wp"));
        if (wp == 0) wp = Py.num(p.get("wp_modulo"));
        if (mod <= 0 || wp <= 0) throw new IllegalArgumentException("Informe o número de módulos e a potência do módulo (Wp).");
        double kwp = mod * wp / 1000;
        boolean terc = Py.str(Py.or(e.get("equipe"), "Terceirizada")).toLowerCase().startsWith("terc");
        Double inst0 = Py.numOrNone(e.get("instalacao"));
        double inst = inst0 != null ? inst0 : mod * Py.num(p.get(terc ? "valor_modulo_terceirizado" : "custo_interno_modulo"));
        double invKw = Py.num(e.get("inversor_kw"));
        if (invKw == 0) invKw = kwp;
        Object[] mf = materialFaixa(invKw);
        double matAuto = (double) mf[0];
        Double material = Py.numOrNone(e.get("material"));
        double km = Py.num(e.get("km"));
        if (km < 0) throw new IllegalArgumentException("Distância não pode ser negativa.");
        double kit = Py.num(e.get("kit"));
        Map<String, Double> custos = new LinkedHashMap<>();
        custos.put("kit", kit);
        custos.put("instalacao", inst);
        custos.put("material", material == null ? matAuto : material);
        custos.put("material_externo", Py.num(e.get("material_externo")));
        custos.put("art", Py.num(e.get("art")));
        custos.put("deslocamento", cfg("desloc_fixo", DESLOC_FIXO) + cfg("desloc_km", DESLOC_KM) * km);
        if (cfg("custos_extras", 0.0) > 0) custos.put("extras", cfg("custos_extras", 0.0));
        double D = 0;
        for (double v : custos.values()) if (v < 0) throw new IllegalArgumentException("Custo não pode ser negativo.");
        for (double v : custos.values()) D += v;
        if (kit <= 0) throw new IllegalArgumentException("Informe o custo do kit.");
        Map<String, Object> tx = taxas(p, empresa);
        double t = (double) tx.get("total");
        double padraoCom = ComercialRegras.aliquotaHoje(p);
        double c = e.get("comissao_pct") != null && !"".equals(e.get("comissao_pct")) ? Py.num(e.get("comissao_pct")) : padraoCom;
        Map<String, Object> fx = fixoTrimestral(p, data, hoje);
        double fixo = (double) fx.get("pct");
        double lucro = e.get("lucro_pct") != null && !"".equals(e.get("lucro_pct")) ? Py.num(e.get("lucro_pct")) : cfg("lucro_padrao", LUCRO_PADRAO);
        double mm = Py.num(p.get("margem_minima"));
        for (Object[] nv : new Object[][]{{"Comissão", c}, {"Lucro", lucro}}) {
            double v = (double) nv[1];
            if (!(0 <= v && v < 1)) throw new IllegalArgumentException(nv[0] + ": informe uma porcentagem entre 0 e 100.");
        }
        String forma = FORMAS.containsKey(Py.s(e.get("forma"))) && e.get("forma") instanceof String s ? s : "avista";
        double taxaCartao = forma.equals("cartao") ? Py.num(e.get("taxa_cartao")) : 0.0;
        if (!(0 <= taxaCartao && taxaCartao < 0.5)) throw new IllegalArgumentException("Taxa do cartão: informe uma porcentagem entre 0 e 50.");

        double margemPiso = Math.max(mm, fixo + cfg("lucro_bloqueio", LUCRO_BLOQUEIO));
        Double pPiso = precoPara(margemPiso, D, kit, c, t);
        Double pAlvo = precoPara(fixo + lucro, D, kit, c, t);
        if (pPiso == null || pAlvo == null) {
            throw new IllegalArgumentException("Comissão + impostos + custo fixo + lucro passam de 100% da venda: não existe preço que feche a conta.");
        }
        double sugerido = Math.max(pPiso, pAlvo);
        double tc = taxaCartao, dD = D, kitF = kit, cF = c, tF = t, fixoF = fixo, modWp = mod * wp;
        java.util.function.DoubleUnaryOperator noCartao = P -> !forma.equals("cartao") || tc == 0 ? Py.round(P, 2) : Py.round(P * (1 - tF) / (1 - tc - tF), 2);

        double geracao = kwp * cfg("fator_geracao", GERACAO_KWH_KWP_MES);
        double tarifa = Py.num(e.get("tarifa"));
        if (tarifa == 0) tarifa = 0.95;
        double econAno = geracao * tarifa * 12;
        double pbm = Py.num(e.get("payback_max"));
        Object paybackMax = pbm != 0 ? (Object) pbm : (Object) 5L;
        double teto = econAno * (pbm != 0 ? pbm : 5);
        Map<String, Object> hist = historicoRwp(con, p, data, empresa);
        java.util.function.Function<Double, Map<String, Object>> ref = P -> {
            Map<String, Object> r = resultado(P, dD, kitF, cF, tF, fixoF);
            r.put("payback", Py.safeDiv(P, econAno));
            r.put("rwp", P / modWp);
            r.put("preco_cliente", noCartao.applyAsDouble(P));
            return r;
        };
        Map<String, Map<String, Object>> adic = new LinkedHashMap<>();
        Map<String, Object> adicE = Py.asMap(Py.or(e.get("adicionais"), new LinkedHashMap<>()));
        for (String k : ADICIONAIS.keySet()) {
            Map<String, Object> a = Py.asMap(Py.or(adicE.get(k), new LinkedHashMap<>()));
            Map<String, Object> x = Py.map("venda", Py.num(a.get("venda")), "custo", Py.num(a.get("custo")));
            adic.put(k, x);
            if ((double) x.get("venda") < 0 || (double) x.get("custo") < 0) throw new IllegalArgumentException("Valor do adicional não pode ser negativo.");
        }
        Map<String, Object> baseSis = resultado(sugerido, D, kit, c, t, fixo);
        Map<String, Object> opcoes = new LinkedHashMap<>();
        for (String o : OPCOES) {
            double extraV = 0, extraC = 0;
            for (String k : INCLUI.get(o)) {
                extraV += (double) adic.get(k).get("venda");
                extraC += (double) adic.get(k).get("custo");
            }
            double preco = sugerido + extraV;
            double res = (double) baseSis.get("resultado") + extraV - extraC - t * extraV - c * extraV;
            Double margem = Py.safeDiv(res, preco);
            Double liq = margem == null ? null : margem - fixo;
            opcoes.put(o, Py.map("preco", Py.round(preco, 2), "preco_cliente", noCartao.applyAsDouble(preco), "inclui", new ArrayList<>(INCLUI.get(o)),
                    "resultado", Py.round(res, 2), "margem", margem, "lucro_liquido", liq, "lucro_reais", Py.round(res - fixo * preco, 2),
                    "trava", trava(liq), "payback", Py.safeDiv(preco, econAno)));
        }
        double umPct = 0.01 * sugerido * (1 - c - t - fixo);
        double descontoMax = sugerido != 0 ? Math.max(1 - pPiso / sugerido, 0.0) : 0.0;
        Map<String, Object> custosR = new LinkedHashMap<>();
        custos.forEach((k, v) -> custosR.put(k, Py.round(v, 2)));
        Map<String, Object> mercado = new LinkedHashMap<>(hist);
        mercado.put("preco_mediana", hist.get("mediana") != null && Py.num(hist.get("mediana")) != 0 ? (Object) Py.round(Py.num(hist.get("mediana")) * mod * wp, 2) : null);
        mercado.put("greener_rwp", GREENER_RWP);
        mercado.put("preco_greener", Py.round(GREENER_RWP * mod * wp, 2));
        boolean semAdic = true;
        for (Map<String, Object> a : adic.values()) if ((double) a.get("venda") != 0) semAdic = false;
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("empresa", empresa);
        out.put("kwp", Py.round(kwp, 2));
        out.put("wp_total", Py.round(mod * wp, 0));
        out.put("custos", custosR);
        out.put("custo_direto", Py.round(D, 2));
        out.put("material_faixa", mf[1]);
        out.put("material_auto", material == null);
        out.put("inversor_kw", invKw);
        out.put("taxas", tx);
        out.put("comissao_pct", c);
        out.put("fixo_pct", fixo);
        out.put("fixo_calc", fx);
        out.put("lucro_pct", lucro);
        out.put("margem_minima", mm);
        out.put("margem_piso", margemPiso);
        out.put("travas", Py.map("bloqueio", cfg("lucro_bloqueio", LUCRO_BLOQUEIO), "atencao", cfg("lucro_atencao", LUCRO_ATENCAO)));
        out.put("forma", forma);
        out.put("taxa_cartao", taxaCartao);
        out.put("piso", ref.apply(pPiso));
        out.put("alvo", ref.apply(pAlvo));
        out.put("sugerido", ref.apply(sugerido));
        out.put("mercado", mercado);
        out.put("valor", Py.map("geracao_mes", Py.round(geracao), "fator", Py.round(cfg("fator_geracao", GERACAO_KWH_KWP_MES), 2), "economia_ano", Py.round(econAno, 2), "tarifa", tarifa,
                "payback_max", paybackMax, "teto", Py.round(teto, 2)));
        out.put("acima_do_teto", sugerido > teto && teto > 0);
        out.put("desconto", Py.map("um_pct_reais", Py.round(umPct, 2), "um_pct_do_lucro", Py.safeDiv(umPct, (Double) baseSis.get("lucro_reais")), "maximo", descontoMax));
        out.put("adicionais", adic);
        out.put("opcoes", opcoes);
        out.put("sem_adicionais", semAdic);
        return out;
    }

    // ---------------------------------------------------------------- orçamentos salvos
    static Map<String, Object> real(Map<String, Object> rProj, Map<String, Object> p) {
        if (rProj == null || rProj.isEmpty()) return null;
        Map<String, Object> c = Projetos.calcInstalacao(rProj, p);
        return Py.map("venda", Py.num(rProj.get("venda_valor")), "margem", c.get("margem"), "resultado", c.get("resultado"),
                "id_projeto", rProj.get("id_projeto"), "concluido", Py.truthy(rProj.get("data_conclusao")));
    }

    @SuppressWarnings("unchecked")
    public static List<Map<String, Object>> listar(Conexao con) {
        Map<String, Object> pd = MotorDre.carregar.apply(con);
        return listar(con, (Map<String, Object>) pd.get("p"), (Map<String, Object>) pd.get("data"));
    }

    public static List<Map<String, Object>> listar(Conexao con, Map<String, Object> p, Map<String, Object> data) {
        Map<Long, Map<String, Object>> proj = new HashMap<>();
        for (Map<String, Object> r : tab(data, "instalacao")) proj.put(Py.toInt(r.get("id")), r);
        Map<Object, Object> ops = new HashMap<>();
        for (Row r : con.execute("SELECT id, numero FROM crm_oportunidades")) ops.put(r.get(0), r.get(1));
        List<Map<String, Object>> out = new ArrayList<>();
        for (Row r : con.execute("SELECT * FROM precificacoes ORDER BY id DESC")) {
            Map<String, Object> d = r.dict();
            d.put("oportunidade_numero", ops.get(d.get("oportunidade_id")));
            d.put("entrada", Json.ler(Py.str(Py.or(d.get("entrada"), "{}"))));
            Object res0 = d.remove("resultado");
            try {
                Map<String, Object> res = Json.mapa(res0, "{}");
                Map<String, Object> op = Py.asMap(Py.asMap(Py.or(res.get("opcoes"), new LinkedHashMap<>())).getOrDefault(Py.s(d.get("opcao")), new LinkedHashMap<>()));
                d.put("lucro_liquido", op.get("lucro_liquido"));
            } catch (RuntimeException ex) {
                d.put("lucro_liquido", null);
            }
            d.put("real", real(Py.truthy(d.get("projeto_id")) ? proj.get(Py.toInt(d.get("projeto_id"))) : null, p));
            out.add(d);
        }
        return out;
    }

    public static Map<String, Object> ler(Conexao con, long oid) {
        Row r = con.execute("SELECT * FROM precificacoes WHERE id=?", oid).fetchone();
        if (r == null) throw new IllegalArgumentException("Orçamento não encontrado.");
        Map<String, Object> d = r.dict();
        d.put("entrada", Json.ler(Py.str(Py.or(d.get("entrada"), "{}"))));
        d.put("resultado", Json.ler(Py.str(Py.or(d.get("resultado"), "{}"))));
        return d;
    }

    static long validade(Map<String, Object> e) {
        double x = Py.num(e.get("validade_dias"));
        long v = x != 0 ? (long) x : VALIDADE_PADRAO;
        if (!(1 <= v && v <= 90)) throw new IllegalArgumentException("Validade da proposta: de 1 a 90 dias.");
        return v;
    }

    @SuppressWarnings("unchecked")
    public static long salvar(Conexao con, Map<String, Object> body, Long oid) {
        Map<String, Object> e = Py.asMap(Py.or(body.get("entrada"), new LinkedHashMap<>()));
        Map<String, Object> res = calcular(con, e);
        String opcao = Fin.em(OPCOES, body.get("opcao")) ? (String) body.get("opcao") : "completa";
        String status = Fin.em(STATUS, body.get("status")) ? (String) body.get("status") : "ABERTO";
        long pid0 = (long) Py.num(body.get("projeto_id"));
        Long pid = pid0 != 0 ? pid0 : null;
        if (pid != null && con.execute("SELECT 1 FROM instalacao WHERE id=?", pid).fetchone() == null) {
            throw new IllegalArgumentException("Projeto de instalação não encontrado.");
        }
        String cliente = Py.s(e.get("cliente")).strip();
        if (cliente.length() > 200) cliente = cliente.substring(0, 200);
        if (cliente.isEmpty()) throw new IllegalArgumentException("Informe o cliente.");
        long op0 = (long) Py.num(body.get("oportunidade_id"));
        Long opid = op0 != 0 ? op0 : null;
        if (opid != null && con.execute("SELECT 1 FROM crm_oportunidades WHERE id=?", opid).fetchone() == null) {
            throw new IllegalArgumentException("Oportunidade do CRM não encontrada.");
        }
        String obs = Py.s(body.get("obs")).strip();
        if (obs.length() > 1000) obs = obs.substring(0, 1000);
        validade(e);
        Map<String, Object> op = (Map<String, Object>) ((Map<String, Object>) res.get("opcoes")).get(opcao);
        if ("BLOQUEADO".equals(op.get("trava")) && !status.equals("PERDIDO") && obs.length() < 10) {
            throw new IllegalArgumentException("Lucro líquido abaixo de " + Py.fmt(cfg("lucro_bloqueio", LUCRO_BLOQUEIO) * 100, 0) + "% (bloqueado): escreva na observação o motivo "
                    + "dessa exceção para salvar.");
        }
        Object[] vals = {cliente, res.get("empresa"), Json.dumps(e), Json.dumps(res), opcao, op.get("preco"), op.get("margem"), status, pid, obs, Py.agoraTxt()};
        return Db.comTrava(() -> {
            long id;
            if (oid != null) {
                if (con.execute("SELECT 1 FROM precificacoes WHERE id=?", oid).fetchone() == null) throw new IllegalArgumentException("Orçamento não encontrado.");
                List<Object> a = new ArrayList<>(java.util.Arrays.asList(vals));
                a.add(opid);
                a.add(oid);
                con.executeL("UPDATE precificacoes SET cliente=?, empresa=?, entrada=?, resultado=?, opcao=?, preco=?, margem=?, "
                        + "status=?, projeto_id=?, obs=?, atualizado_em=?, oportunidade_id=COALESCE(?, oportunidade_id) WHERE id=?", a);
                id = oid;
            } else {
                List<Object> a = new ArrayList<>(java.util.Arrays.asList(vals));
                a.add(Py.agoraTxt());
                a.add(opid);
                id = con.executeL("INSERT INTO precificacoes (cliente, empresa, entrada, resultado, opcao, preco, margem, status, "
                        + "projeto_id, obs, atualizado_em, criado_em, oportunidade_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)", a).lastrowid;
            }
            con.commit();
            return id;
        });
    }

    static String fmtCnpj(Object c) {
        String d = Py.s(c).replaceAll("\\D", "");
        if (d.length() == 14) return d.substring(0, 2) + "." + d.substring(2, 5) + "." + d.substring(5, 8) + "/" + d.substring(8, 12) + "-" + d.substring(12);
        return Py.s(c);
    }

    @SuppressWarnings("unchecked")
    public static Map<String, Object> impressao(Conexao con, long oid) {
        Map<String, Object> o = ler(con, oid);
        Map<String, Object> e = Py.asMap(o.get("entrada")), res = Py.asMap(o.get("resultado"));
        if (!Py.truthy(res.get("opcoes"))) throw new IllegalArgumentException("Orçamento sem cálculo salvo: abra e salve de novo.");
        Row r = con.execute("SELECT dados FROM fiscal_empresas WHERE empresa=?", o.get("empresa")).fetchone();
        Map<String, Object> ed;
        try {
            ed = r != null ? Json.mapa(r.get("dados"), "{}") : new LinkedHashMap<>();
        } catch (RuntimeException ex) {
            ed = new LinkedHashMap<>();
        }
        List<String> partes = new ArrayList<>();
        String l1 = (Py.s(ed.get("logradouro")) + " " + Py.s(ed.get("numero"))).strip();
        if (!l1.isEmpty()) partes.add(l1);
        if (Py.truthy(ed.get("bairro"))) partes.add(Py.str(ed.get("bairro")));
        String l3 = stripChars(Py.s(ed.get("municipio")) + "/" + Py.s(ed.get("uf")), "/");
        if (!l3.isEmpty()) partes.add(l3);
        String at = Py.s(o.get("atualizado_em"));
        LocalDate data = Py.parseDate(at.length() > 10 ? at.substring(0, 10) : at);
        if (data == null) data = LocalDate.now();
        long validade = validade(e);
        boolean cartao = "cartao".equals(res.get("forma")) && Py.num(res.get("taxa_cartao")) > 0;
        Map<String, Object> valor = Py.asMap(Py.or(res.get("valor"), new LinkedHashMap<>()));
        Map<String, Object> opcoesRes = Py.asMap(res.get("opcoes"));
        List<Object> opcoes = new ArrayList<>();
        for (String k : OPCOES) {
            Map<String, Object> ok = Py.asMap(opcoesRes.get(k));
            List<Object> inclui = new ArrayList<>();
            for (Object a : Py.asList(ok.get("inclui"))) inclui.add(Py.str(ADICIONAIS.get(Py.str(a))).replace(" (12 meses)", ""));
            opcoes.add(Py.map("chave", k, "nome", NOMES_OPCAO.get(k)[0], "descricao", NOMES_OPCAO.get(k)[1], "inclui", inclui, "preco", ok.get("preco"),
                    "preco_cartao", cartao ? ok.get("preco_cliente") : null, "payback", ok.get("payback")));
        }
        Object nomeEmp = Py.or(ed.get("fantasia"), Py.or(ed.get("razao"), o.get("empresa")));
        return Py.map("numero", o.get("id"), "data", data.toString(), "validade_dias", validade, "validade_ate", data.plusDays(validade).toString(),
                "cliente", o.get("cliente"),
                "empresa", Py.map("chave", o.get("empresa"), "nome", nomeEmp, "razao", Py.or(ed.get("razao"), ""), "cnpj", fmtCnpj(ed.get("cnpj")),
                        "endereco", String.join(", ", partes), "cep", Py.or(ed.get("cep"), ""), "telefone", Py.or(ed.get("telefone"), ""),
                        "email", Py.or(ed.get("email"), "")),
                "sistema", Py.map("modulos", (long) Py.num(e.get("modulos")), "wp", Py.num(e.get("wp")), "kwp", res.get("kwp"),
                        "inversor_kw", res.get("inversor_kw"), "geracao_mes", valor.get("geracao_mes"), "economia_ano", valor.get("economia_ano"),
                        "tarifa", valor.get("tarifa")),
                "forma", FORMAS_CLIENTE.getOrDefault(Py.str(Py.or(res.get("forma"), "avista")), ""), "cartao", cartao, "opcoes", opcoes,
                "recomendada", "completa", "escolhida", o.get("opcao"));
    }

    public static void excluir(Conexao con, long oid) {
        Db.comTrava(() -> {
            con.execute("DELETE FROM precificacoes WHERE id=?", oid);
            con.commit();
        });
    }

    /** server_rotas._rota_precificacao (ValueError vira 400 no Rotas). */
    public static Object rota(Pedido p) {
        Conexao con = p.con();
        String m = p.method(), sub = p.parte(1);
        if (sub.equals("config")) {                    // Configuração de propostas (14/12/2026)
            if (m.equals("GET")) return PropostaConfig.ler(con, br.com.lumeris.erp.base.Params.get(con));
            if (m.equals("PUT")) {
                if (!br.com.lumeris.erp.base.Trilha.chefe()) throw new ApiError("Só o administrador ou quem tem acesso total altera a configuração de propostas.", 403);
                return Db.comTrava(() -> PropostaConfig.salvar(con, p.corpo()));
            }
            throw new ApiError("Rota da Precificação não encontrada.", 404);
        }
        CFG.set(PropostaConfig.valores(con));
        try {
            return rotaCalc(p, con, m, sub);
        } finally {
            CFG.remove();
        }
    }

    static Object rotaCalc(Pedido p, Conexao con, String m, String sub) {
        Long oid = p.n() > 2 ? ApiError.idDaRota(p.parte(2), "Orçamento não encontrado.") : null;
        if (sub.isEmpty() && m.equals("GET")) return base(con);
        if (sub.equals("calcular") && m.equals("POST")) return calcular(con, p.corpo());
        if (sub.equals("orcamentos")) {
            boolean temOid = oid != null && oid != 0;
            if (p.n() == 4 && p.parte(3).equals("impressao") && m.equals("GET") && temOid) return impressao(con, oid);
            if (p.n() > 3) throw new ApiError("Rota da Precificação não encontrada.", 404);
            if (m.equals("POST") && !temOid) return Py.map("id", salvar(con, p.corpo(), null));
            if (m.equals("PUT") && temOid) return Py.map("id", salvar(con, p.corpo(), oid));
            if (m.equals("DELETE") && temOid) {
                excluir(con, oid);
                return Py.map("ok", true);
            }
            if (m.equals("GET")) return temOid ? ler(con, oid) : listar(con);
        }
        throw new ApiError("Rota da Precificação não encontrada.", 404);
    }
}
