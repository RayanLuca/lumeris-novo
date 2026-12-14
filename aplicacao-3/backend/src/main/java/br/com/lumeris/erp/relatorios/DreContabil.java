package br.com.lumeris.erp.relatorios;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Params;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** DRE Contábil (dre_contabil.py): sobre as notas fiscais do mês, pelo regime de cada empresa. */
public final class DreContabil {
    private DreContabil() {}

    static final double PIS = 0.0165, COFINS = 0.076, PIS_FIN = 0.0065, COFINS_FIN = 0.04;
    static final double IRPJ = 0.15, ADICIONAL = 0.10, LIMITE_ADICIONAL_TRI = 60000.0, CSLL = 0.09, LIMITE_COMPENSACAO = 0.30;
    static final List<Integer> COD_MATERIAIS = U.lista(14, 15, 16, 17, 18, 19);
    static final List<Integer> COD_MAT_PROJETO = U.lista(14, 15, 16);
    static final List<String> TABS_MAT_PROJETO = U.lista("instalacao", "manutencao");
    static final List<String> DEDUTIVEL = U.lista("mora", "atraso", "contratu", "rescis", "juros");
    static final Map<String, String> TIPOS_GASTO = new LinkedHashMap<>();

    static {
        TIPOS_GASTO.put("despesa", "Despesa ou serviço do trimestre (reduz o lucro)");
        TIPOS_GASTO.put("bem_pequeno", "Bem de até R$ 1.200 por unidade, ou vida útil de até 1 ano (vira despesa na hora)");
        TIPOS_GASTO.put("bem", "Bem do imobilizado acima de R$ 1.200 (reduz só pela depreciação)");
        TIPOS_GASTO.put("estoque", "Compra de estoque (não reduz o lucro até ser vendido)");
    }

    static double aliqDas(Map<String, Object> p, String emp) {
        return Py.num(Py.asMap(Py.or(p.get("_pis"), Map.of())).get(emp));
    }

    static LocalDate dataNota(Map<String, Object> n) {
        String s = Py.s(Py.or(n.get("competencia"), n.get("data_emissao")));
        return Py.parseDate(s.substring(0, Math.min(10, s.length())));
    }

    static boolean ehTp1(Map<String, Object> op) {
        Object tp = op.get("tp");
        return tp != null && Py.num(tp) == 1;
    }

    /** notas_do_ano: {empresa: 12 × {...}} e canceladas. */
    @SuppressWarnings("unchecked")
    static Object[] notasDoAno(Conexao con, int ano) {
        Map<String, Map<String, Object>> cfgs = new LinkedHashMap<>();
        Map<String, List<Map<String, Object>>> out = new LinkedHashMap<>();
        for (String e : Dre.EMPRESAS) {
            List<Map<String, Object>> l = new ArrayList<>();
            for (int i = 0; i < 12; i++) l.add(Py.map("receita", 0.0, "mercadorias", 0.0, "servicos", 0.0, "iss", 0.0, "iss_estimado", 0.0, "icms", 0.0,
                    "cbs", 0.0, "ibs", 0.0, "notas", new ArrayList<>()));
            out.put(e, l);
        }
        List<Map<String, Object>> canceladas = new ArrayList<>();
        for (Map<String, Object> n : Ganchos.notasFiscais.apply(con)) {
            LocalDate d = dataNota(n);
            if (d == null || d.getYear() != ano || !out.containsKey(n.get("empresa"))) continue;
            Map<String, Object> v = Py.asMap(Py.or(n.get("valores"), Map.of()));
            double total = Py.num(v.get("total"));
            Map<String, Object> resumo = Py.map("id", n.get("id"), "tipo", n.get("tipo"), "numero", n.get("numero"), "data", d.toString(), "status", n.get("status"),
                    "cliente", Py.asMap(Py.or(n.get("tomador"), Map.of())).get("nome"), "total", Py.round(total, 2));
            if ("cancelada".equals(n.get("status"))) {
                Map<String, Object> c = new LinkedHashMap<>(resumo);
                c.put("empresa", n.get("empresa"));
                canceladas.add(c);
                continue;
            }
            if (!Ganchos.EMITIDAS.contains(n.get("status"))) continue;
            String emp = (String) n.get("empresa");
            Map<String, Object> cfg = cfgs.computeIfAbsent(emp, k -> Ganchos.empresaCfg.apply(con, k));
            if ("NFE".equals(n.get("tipo"))) {
                Map<String, Object> op = Ganchos.operacaoDaNota.apply(n, cfg);
                if ("devolucao_venda".equals(op.get("chave"))) total = -total;
                else if (!(Py.truthy(op.get("receita")) && ehTp1(op))) continue;
            }
            Map<String, Object> x = out.get(emp).get(d.getMonthValue() - 1);
            x.put("receita", (double) x.get("receita") + total);
            String k = "NFSE".equals(n.get("tipo")) ? "servicos" : "mercadorias";
            x.put(k, (double) x.get(k) + total);
            int sinal = total < 0 ? -1 : 1;
            if ("NFSE".equals(n.get("tipo"))) {
                double iss = Py.num(v.get("iss"));
                if (iss == 0 && total != 0 && !Db.ehSimples(cfg.get("regime"))) {
                    double a = Py.num(cfg.get("nfse_aliq_iss"));
                    iss = total * (a != 0 ? a : 5) / 100;
                    x.put("iss_estimado", (double) x.get("iss_estimado") + iss);
                }
                x.put("iss", (double) x.get("iss") + iss);
            } else {
                x.put("icms", (double) x.get("icms") + sinal * Py.num(v.get("icms")));
            }
            x.put("cbs", (double) x.get("cbs") + sinal * Py.num(v.get("cbs")));
            x.put("ibs", (double) x.get("ibs") + sinal * Py.num(v.get("ibs")));
            Map<String, Object> nr = new LinkedHashMap<>(resumo);
            nr.put("total", Py.round(total, 2));
            nr.put("iss", Py.round(Py.num(v.get("iss")), 2));
            ((List<Object>) x.get("notas")).add(nr);
        }
        return new Object[] {out, canceladas};
    }

    static Map<String, double[]> custosGerenciais(Map<String, Map<Integer, double[]>> L, String emp, Map<String, Object> mat) {
        Map<Integer, double[]> lin = new LinkedHashMap<>();
        for (Map.Entry<Integer, double[]> e : L.get(emp).entrySet()) lin.put(e.getKey(), e.getValue().clone());
        List<Map<String, Object>> plano = new ArrayList<>();
        for (Integer c : lin.keySet()) plano.add(Py.map("codigo", (long) c, "natureza", ""));
        Map<String, double[]> S = Dre.seriesFromLines(lin, plano);
        double[] recFin = new double[12];
        for (int m = 0; m < 12; m++) recFin[m] = lin.get(53)[m] + lin.get(54)[m] + lin.get(55)[m];
        double[] rep = lin.getOrDefault(Dre.COD_REPASSE, new double[12]);
        double[] outras = new double[12];
        for (int m = 0; m < 12; m++) outras[m] = S.get("outras")[m] + rep[m];
        double[] cmv, serv;
        if (mat != null) {
            cmv = matSerie(mat, "cmv", emp);
            serv = matSerie(mat, "servicos", emp);
        } else {
            cmv = S.get("cmv_bruto");
            serv = new double[12];
        }
        Map<String, double[]> o = new LinkedHashMap<>();
        o.put("cmv", cmv);
        o.put("mat_serv", serv);
        o.put("inst", S.get("inst"));
        o.put("com", S.get("com"));
        o.put("adm", S.get("adm"));
        o.put("outras", outras);
        o.put("fin", S.get("fin"));
        o.put("rec_fin", recFin);
        return o;
    }

    @SuppressWarnings("unchecked")
    static double[] matSerie(Map<String, Object> mat, String k, String emp) {
        return ((Map<String, double[]>) mat.get(k)).get(emp);
    }

    static String txt(Object s) {
        return U.espacos(U.semAcentoMin(Py.s(s)));
    }

    @SuppressWarnings("unchecked")
    public static Map<String, Object> materiaisContabeis(Conexao con, Map<String, Object> p, Map<String, Object> data, int ano,
            Map<String, Map<Integer, double[]>> L, Map<Dre.Chave, List<Map<String, Object>>> rastro) {
        Map<String, double[]> cmv = new LinkedHashMap<>(), serv = new LinkedHashMap<>();
        for (String e : Dre.EMPRESAS) {
            cmv.put(e, new double[12]);
            double[] s = new double[12];
            for (int m = 0; m < 12; m++) {
                double t = 0;
                for (int c : COD_MATERIAIS) if (L.get(e).containsKey(c)) t += L.get(e).get(c)[m];
                s[m] = t;
            }
            serv.put(e, s);
        }
        List<Map<String, Object>> aConferir = new ArrayList<>(), detalhe = new ArrayList<>();
        Map<String, Map<String, Object[]>> notasProj = new LinkedHashMap<>();
        List<Object[]> avulsas = new ArrayList<>();
        Map<String, Map<String, Object>> cfgs = new LinkedHashMap<>();
        for (Map<String, Object> n : Ganchos.notasFiscais.apply(con)) {
            if (!Ganchos.EMITIDAS.contains(n.get("status"))) continue;
            LocalDate d = dataNota(n);
            if (d == null) continue;
            if ("NFE".equals(n.get("tipo"))) {
                Map<String, Object> cfg = cfgs.computeIfAbsent(Py.str(n.get("empresa")), k -> Ganchos.empresaCfg.apply(con, k));
                Map<String, Object> op = Ganchos.operacaoDaNota.apply(n, cfg);
                if (!(Py.truthy(op.get("receita")) && ehTp1(op)) || "devolucao_venda".equals(op.get("chave"))) continue;
            }
            boolean projeto = Ganchos.PROJETOS_NOTA.contains(n.get("vinc_tab")) && Py.truthy(n.get("vinc_ref"));
            if (projeto) {
                Map<String, Object[]> x = notasProj.computeIfAbsent(n.get("vinc_tab") + ":" + Py.toInt(n.get("vinc_ref")), k -> new LinkedHashMap<>());
                String k = "NFE".equals(n.get("tipo")) ? "nfe" : "nfse";
                if (!x.containsKey(k) || d.isBefore((LocalDate) x.get(k)[0])) x.put(k, new Object[] {d, n.get("numero")});
            } else if ("NFE".equals(n.get("tipo")) && d.getYear() == ano) {
                avulsas.add(new Object[] {n, d});
            }
        }
        for (int y = ano - 1; y <= ano + 1; y++) {
            Map<Dre.Chave, List<Map<String, Object>>> rY;
            if (y == ano) rY = rastro;
            else {
                rY = new LinkedHashMap<>();
                Dre.collect(p, data, y, true, rY);
            }
            for (Map.Entry<Dre.Chave, List<Map<String, Object>>> e : rY.entrySet()) {
                String emp = e.getKey().emp();
                int code = e.getKey().code(), m = e.getKey().m();
                if (!COD_MAT_PROJETO.contains(code)) continue;
                for (Map<String, Object> it : e.getValue()) {
                    Object id = it.get("id");
                    if (!"projeto".equals(it.get("tipo")) || !TABS_MAT_PROJETO.contains(it.get("tab")) || id == null || "".equals(id)) continue;
                    double v = Py.num(it.get("valor"));
                    if (y == ano) serv.get(emp)[m] -= v;
                    Map<String, Object[]> nt = notasProj.getOrDefault(it.get("tab") + ":" + (long) Py.num(id), Map.of());
                    LocalDate alvo;
                    Object numero;
                    Map<String, double[]> dest;
                    String regra;
                    if (nt.containsKey("nfe")) {
                        alvo = (LocalDate) nt.get("nfe")[0];
                        numero = nt.get("nfe")[1];
                        dest = cmv;
                        regra = "NF-e";
                    } else if (code == 14) {
                        if (y == ano) detalhe.add(Py.map("empresa", emp, "mes", (long) (m + 1), "linha", "fora", "projeto", it.get("rotulo"), "codigo", (long) code,
                                "valor", Py.round(v, 2), "regra", "kit faturado pelo fornecedor direto ao cliente (sem NF-e nossa)", "nota", null));
                        continue;
                    } else if (nt.containsKey("nfse")) {
                        alvo = (LocalDate) nt.get("nfse")[0];
                        numero = nt.get("nfse")[1];
                        dest = serv;
                        regra = "NFS-e";
                    } else {
                        alvo = LocalDate.of(y, m + 1, 1);
                        numero = null;
                        dest = serv;
                        regra = "entrega técnica (sem nota ligada ao projeto)";
                    }
                    if (alvo.getYear() == ano) {
                        dest.get(emp)[alvo.getMonthValue() - 1] += v;
                        detalhe.add(Py.map("empresa", emp, "mes", (long) alvo.getMonthValue(), "linha", dest == cmv ? "cmv" : "servicos", "projeto", it.get("rotulo"),
                                "codigo", (long) code, "valor", Py.round(v, 2), "regra", regra, "nota", numero));
                    }
                }
            }
        }
        List<Map<String, Object>> itensEst = null;
        for (Object[] a : avulsas) {
            Map<String, Object> n = (Map<String, Object>) a[0];
            LocalDate d = (LocalDate) a[1];
            String emp = cmv.containsKey(n.get("empresa")) ? (String) n.get("empresa") : "ILUMINAR";
            List<Long> ids = new ArrayList<>();
            for (Object i : Py.asList(Py.or(Py.asMap(Py.or(n.get("servico"), Map.of())).get("saidas_estoque"), U.lista()))) {
                String s = Py.str(i);
                if (!s.isEmpty() && s.chars().allMatch(Character::isDigit)) ids.add(Long.parseLong(s));
            }
            double custo = 0.0;
            if (!ids.isEmpty()) {
                String q = String.join(",", java.util.Collections.nCopies(ids.size(), "?"));
                for (Row s : con.executeL("SELECT s.data, s.valor, COALESCE(s.codigo_dre, c.codigo_dre) codigo_dre FROM estoque_saidas s "
                        + "LEFT JOIN estoque_centros c ON c.id=s.centro_id WHERE s.id IN (" + q + ")", new ArrayList<>(ids))) {
                    double v = Py.num(s.get("valor"));
                    custo += v;
                    LocalDate ds = Py.parseDate(s.get("data"));
                    Integer cd = U.cod(s.get("codigo_dre"));
                    if (cd != null && COD_MATERIAIS.contains(cd) && ds != null && ds.getYear() == ano) serv.get(emp)[ds.getMonthValue() - 1] -= v;
                }
            } else {
                if (itensEst == null) itensEst = Row.dicts(con.execute("SELECT id, codigo, nome FROM estoque_itens").fetchall());
                for (Map<String, Object> i : U.lm(Py.or(n.get("itens"), U.lista()))) {
                    double qtd = Py.num(i.get("qtd"));
                    if (qtd <= 0) continue;
                    Long item = null;
                    String iid = Py.s(i.get("item_id"));
                    if (!iid.isEmpty() && iid.chars().allMatch(Character::isDigit)) item = Long.parseLong(iid);
                    else {
                        String cod = txt(i.get("codigo")), desc = txt(i.get("descricao"));
                        for (Map<String, Object> e : itensEst) {
                            if ((!cod.isEmpty() && txt(e.get("codigo")).equals(cod)) || (!desc.isEmpty() && txt(e.get("nome")).equals(desc))) {
                                item = Py.toInt(e.get("id"));
                                break;
                            }
                        }
                    }
                    double cu = 0.0;
                    if (item != null && item != 0) {
                        try {
                            cu = Py.num(Ganchos.custoNoDia.custo(con, item, d.toString()));
                        } catch (IllegalArgumentException ex) {
                            cu = 0.0;
                        }
                    }
                    if (cu > 0) custo += qtd * cu;
                    else aConferir.add(Py.map("empresa", emp, "nota", n.get("numero"), "data", d.toString(),
                            "produto", Py.or(i.get("descricao"), i.get("codigo")), "qtd", qtd));
                }
            }
            cmv.get(emp)[d.getMonthValue() - 1] += custo;
            detalhe.add(Py.map("empresa", emp, "mes", (long) d.getMonthValue(), "linha", "cmv", "projeto", null, "codigo", 15L, "valor", Py.round(custo, 2),
                    "regra", "NF-e sem projeto" + (!ids.isEmpty() ? "" : " (custo médio do estoque)"), "nota", n.get("numero")));
        }
        return Py.map("cmv", cmv, "servicos", serv, "a_conferir", aConferir, "detalhe", detalhe);
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> empresa(Conexao con, Map<String, Object> p, String emp, List<Map<String, Object>> nts, Map<String, double[]> custos, int ano) {
        Row rg = con.execute("SELECT regime FROM empresas WHERE nome=?", emp).fetchone();
        boolean simples = Db.ehSimples(rg != null ? rg.get("regime") : "");
        List<Map<String, Object>> meses = new ArrayList<>();
        double dasAliq = simples ? aliqDas(p, emp) : 0.0;
        double[] dasPago = new double[12];
        if (simples) {
            for (Row r : con.execute("SELECT mes, SUM(valor) v FROM custos WHERE codigo=10 AND ano=? AND COALESCE(empresa,'')=? "
                    + "AND UPPER(COALESCE(status,''))='OK' GROUP BY mes", (long) ano, emp)) {
                if (Py.truthy(r.get("mes")) && 1 <= Py.toInt(r.get("mes")) && Py.toInt(r.get("mes")) <= 12) dasPago[(int) Py.toInt(r.get("mes")) - 1] = Py.num(r.get("v"));
            }
        }
        for (int m = 0; m < 12; m++) {
            Map<String, Object> x = nts.get(m);
            double rb = (double) x.get("receita");
            Map<String, Object> ded = new LinkedHashMap<>();
            if (simples) ded.put("das", rb * dasAliq);
            else {
                ded.put("iss", x.get("iss"));
                ded.put("icms", x.get("icms"));
                if (ano < Dre.ANO_CBS) {
                    ded.put("pis", rb * PIS);
                    ded.put("cofins", rb * COFINS);
                } else {
                    ded.put("cbs", x.get("cbs"));
                    ded.put("ibs", x.get("ibs"));
                }
            }
            double totDed = 0;
            for (Object v : ded.values()) totDed += (double) v;
            double rl = rb - totDed;
            final int mm = m;
            java.util.function.ToDoubleFunction<String> cst = k -> custos.get(k)[mm];
            double lucroBruto = rl - cst.applyAsDouble("cmv") - cst.applyAsDouble("mat_serv") - cst.applyAsDouble("inst");
            double operacional = lucroBruto - cst.applyAsDouble("com") - cst.applyAsDouble("adm") + cst.applyAsDouble("outras");
            double pcf = !simples && ano < Dre.ANO_CBS ? cst.applyAsDouble("rec_fin") * (PIS_FIN + COFINS_FIN) : 0.0;
            double lair = operacional + cst.applyAsDouble("fin") - pcf;
            meses.add(Py.map("mes", (long) (m + 1), "receita", rb, "mercadorias", x.get("mercadorias"), "servicos", x.get("servicos"), "deducoes", ded,
                    "total_deducoes", totDed, "receita_liquida", rl, "cmv", cst.applyAsDouble("cmv"), "materiais_servicos", cst.applyAsDouble("mat_serv"),
                    "instalacao", cst.applyAsDouble("inst"), "lucro_bruto", lucroBruto, "comerciais", cst.applyAsDouble("com"),
                    "administrativas", cst.applyAsDouble("adm"), "outras", cst.applyAsDouble("outras"), "resultado_operacional", operacional,
                    "financeiro", cst.applyAsDouble("fin"), "pis_cofins_financeiro", pcf, "lair", lair, "irpj", 0.0, "csll", 0.0, "adicional", 0.0,
                    "iss_estimado", x.get("iss_estimado"), "notas", x.get("notas"), "das_pago", dasPago[m]));
        }
        List<Map<String, Object>> trimestres = new ArrayList<>();
        if (!simples) {
            double dep = Py.num(p.get("lr_depreciacao_mensal"));
            double[] adic = adicoes(con, emp, ano);
            Double saldoInf = saldoPrejuizo(p);
            int[] desde = desdePrejuizo(p);
            Double saldo = null;
            for (Map<String, Object> mm : meses) {
                mm.put("depreciacao", dep);
                mm.put("lair", (double) mm.get("lair") - dep);
                mm.put("adicoes", adic[(int) (long) mm.get("mes") - 1]);
            }
            for (int t = 0; t < 4; t++) {
                if (saldoInf != null && saldo == null && (ano > desde[0] || (ano == desde[0] && t + 1 >= desde[1]))) saldo = saldoInf;
                double acum = 0, acumAdic = 0;
                for (int k = 0; k < 3; k++) {
                    Map<String, Object> mm = meses.get(t * 3 + k);
                    acum += (double) mm.get("lair");
                    acumAdic += (double) mm.get("adicoes");
                    mm.put("trimestre_lair", acum);
                }
                Map<String, Object> dev = impostoTrimestre(acum, acumAdic, saldo);
                Map<String, Object> fim = meses.get(t * 3 + 2);
                for (String kk : U.lista("irpj", "adicional", "csll")) fim.put(kk, dev.get(kk));
                boolean algum = false;
                for (int k = 0; k < 3; k++) {
                    Map<String, Object> mm = meses.get(t * 3 + k);
                    if ((double) mm.get("receita") != 0 || (double) mm.get("lair") != 0) algum = true;
                }
                if (algum) {
                    Map<String, Object> tr = Py.map("trimestre", (long) (t + 1));
                    for (Map.Entry<String, Object> e : dev.entrySet()) tr.put(e.getKey(), e.getValue() instanceof Double dv ? (Object) Py.round(dv, 2) : e.getValue());
                    tr.put("saldo_prejuizo_antes", saldo == null ? null : Py.round(saldo, 2));
                    trimestres.add(tr);
                }
                if (saldo != null) saldo = saldo - (double) dev.get("compensacao") + Math.max(0.0, -(acum + acumAdic));
            }
        }
        for (Map<String, Object> mm : meses) {
            mm.put("irpj_total", (double) mm.get("irpj") + (double) mm.get("adicional"));
            mm.put("lucro_liquido", (double) mm.get("lair") - (double) mm.get("irpj_total") - (double) mm.get("csll"));
            for (Map.Entry<String, Object> e : mm.entrySet()) if (e.getValue() instanceof Double dv) e.setValue(Py.round(dv, 2));
            Map<String, Object> dd = new LinkedHashMap<>();
            for (Map.Entry<String, Object> e : ((Map<String, Object>) mm.get("deducoes")).entrySet()) dd.put(e.getKey(), Py.round((double) e.getValue(), 2));
            mm.put("deducoes", dd);
        }
        return Py.map("empresa", emp, "regime", simples ? "Simples Nacional" : "Lucro Real", "simples", simples,
                "aliquota_das", simples ? (Object) Py.round(dasAliq, 6) : null, "meses", meses, "trimestres", trimestres);
    }

    static Double saldoPrejuizo(Map<String, Object> p) {
        String v = Py.s(p.get("lr_prejuizo_saldo")).strip();
        return v.isEmpty() ? null : Math.max(0.0, Py.num(v));
    }

    static int[] desdePrejuizo(Map<String, Object> p) {
        String v = Py.s(p.get("lr_prejuizo_desde")).strip();
        try {
            int a = Integer.parseInt(v.substring(0, Math.min(4, v.length())).strip());
            int m = Integer.parseInt(v.substring(Math.min(5, v.length()), Math.min(7, v.length())).strip());
            return new int[] {a, Math.floorDiv(m - 1, 3) + 1};
        } catch (RuntimeException e) {
            return new int[] {0, 0};
        }
    }

    static double[] adicoes(Conexao con, String emp, int ano) {
        double[] out = new double[12];
        for (Row r : con.execute("SELECT mes, valor, descricao, categoria FROM custos WHERE ano=? AND COALESCE(empresa,'')=? "
                + "AND UPPER(COALESCE(status,''))='OK'", (long) ano, emp)) {
            if (Py.truthy(r.get("mes")) && 1 <= Py.toInt(r.get("mes")) && Py.toInt(r.get("mes")) <= 12 && multaIndedutivel(r.get("descricao"), r.get("categoria"))) {
                out[(int) Py.toInt(r.get("mes")) - 1] += Py.num(r.get("valor"));
            }
        }
        return out;
    }

    public static boolean multaIndedutivel(Object descricao, Object categoria) {
        String texto = U.semAcentoMin(Py.s(descricao) + " " + Py.s(categoria));
        if (!texto.contains("multa")) return false;
        for (String p : DEDUTIVEL) if (texto.contains(p)) return false;
        return true;
    }

    public static Map<String, Object> impostoTrimestre(double resultado, double adicoes, Double saldoPrejuizo) {
        double antes = resultado + adicoes;
        double comp = 0.0;
        if (antes > 0) {
            comp = antes * LIMITE_COMPENSACAO;
            if (saldoPrejuizo != null) comp = Math.min(comp, saldoPrejuizo);
        }
        double base = Math.max(0.0, antes - comp);
        return Py.map("resultado", resultado, "adicoes", adicoes, "base_antes", antes, "compensacao", comp, "base", base, "irpj", base * IRPJ,
                "adicional", Math.max(0.0, base - LIMITE_ADICIONAL_TRI) * ADICIONAL, "csll", base * CSLL);
    }

    @SuppressWarnings("unchecked")
    public static Map<String, Object> calcular(Conexao con, int ano, String visao) {
        Dre.Carga c = Dre.loadAll(con);
        Map<String, Object> p = c.p(), data = c.data();
        Map<Dre.Chave, List<Map<String, Object>>> rastro = new LinkedHashMap<>();
        Dre.Coleta col = Dre.collect(p, data, ano, true, rastro);
        Map<String, Object> mat = materiaisContabeis(con, p, data, ano, col.L(), rastro);
        Object[] nc = notasDoAno(con, ano);
        Map<String, List<Map<String, Object>>> nts = (Map<String, List<Map<String, Object>>>) nc[0];
        List<Map<String, Object>> canceladas = (List<Map<String, Object>>) nc[1];
        List<String> emps = visao.equals("TOTAL") ? Dre.EMPRESAS : U.lista(visao);
        List<Map<String, Object>> res = new ArrayList<>();
        for (String e : emps) res.add(empresa(con, p, e, nts.get(e), custosGerenciais(col.L(), e, mat), ano));
        for (Map<String, Object> e : res) {
            List<Object> ac = new ArrayList<>(), de = new ArrayList<>();
            for (Map<String, Object> x : U.lm(mat.get("a_conferir"))) if (e.get("empresa").equals(x.get("empresa"))) ac.add(x);
            for (Map<String, Object> x : U.lm(mat.get("detalhe"))) if (e.get("empresa").equals(x.get("empresa"))) de.add(x);
            e.put("materiais", Py.map("a_conferir", ac, "detalhe", de));
        }
        List<Object> canc = new ArrayList<>();
        for (Map<String, Object> x : canceladas) if (emps.contains(x.get("empresa"))) canc.add(x);
        return Py.map("ano", (long) ano, "visao", visao, "empresas", res, "canceladas", canc,
                "regras", Py.map("pis", PIS, "cofins", COFINS, "irpj", IRPJ, "adicional", ADICIONAL, "limite_adicional_trimestre", LIMITE_ADICIONAL_TRI,
                        "csll", CSLL, "ano_cbs", (long) Dre.ANO_CBS));
    }

    static double efeitoGasto(String tipo, double valor, int mesesRestantes, double vidaAnos) {
        if (valor <= 0) return 0.0;
        if (tipo.equals("despesa") || tipo.equals("bem_pequeno")) return valor;
        if (tipo.equals("bem")) return valor / (Math.max(vidaAnos, 1.0) * 12) * Math.max(mesesRestantes, 1);
        return 0.0;
    }

    public static Map<String, Object> simularTrimestre(Conexao con, Object ano0, LocalDate hoje, double faturar, double gasto, String tipoGasto,
            double vidaAnos, String emp) {
        if (hoje == null) hoje = LocalDate.now();
        if (emp == null) emp = "ILUMINAR";
        int ano = Py.truthy(ano0) ? (int) Py.toInt(ano0) : hoje.getYear();
        int tri = ano == hoje.getYear() ? (hoje.getMonthValue() - 1) / 3 : 3;
        List<Integer> mesesTri = U.lista(tri * 3, tri * 3 + 1, tri * 3 + 2);
        int atual = ano == hoje.getYear() ? hoje.getMonthValue() - 1 : 11;
        Map<String, Object> p = Params.get(con);
        Map<String, Object> calc = U.lm(calcular(con, ano, emp).get("empresas")).get(0);
        if (Py.truthy(calc.get("simples"))) throw new IllegalArgumentException("O simulador é para empresa do Lucro Real.");
        Map<String, Object> hist = Planejamento.historicoDre(con, hoje, emp);
        double margem = hist.get("margem") == null ? 0.0 : Py.num(hist.get("margem"));
        double fixosMedio = Py.num(hist.get("fixos_medio"));
        double[] serieFixos = Dre.series(Dre.compute(con, emp, (long) ano)).get("fixos");
        double dep = Py.num(p.get("lr_depreciacao_mensal"));
        List<Map<String, Object>> cm = U.lm(calc.get("meses"));
        double resultadoAteAgora = 0, adic = 0, faltaFixos = 0;
        int restantes = 0;
        for (int m : mesesTri) {
            resultadoAteAgora += Py.num(cm.get(m).get("lair"));
            adic += Py.num(cm.get(m).get("adicoes"));
            if (m >= atual) faltaFixos += Math.max(0.0, fixosMedio - serieFixos[m]);
            if (m > atual) restantes++;
        }
        double efeito = efeitoGasto(tipoGasto, gasto, restantes + 1, vidaAnos != 0 ? vidaAnos : 5.0);
        double basePrevista = resultadoAteAgora - faltaFixos - efeito;
        int[] desde = desdePrejuizo(p);
        Double saldo = (ano > desde[0] || (ano == desde[0] && tri + 1 >= desde[1])) ? saldoPrejuizo(p) : null;
        final double adicF = adic, mg = margem, bp = basePrevista;
        final Double sd = saldo;
        java.util.function.DoubleFunction<Map<String, Object>> cenario = f -> {
            Map<String, Object> r = impostoTrimestre(bp + mg * f, adicF, sd);
            double imp = (double) r.get("irpj") + (double) r.get("adicional") + (double) r.get("csll");
            return Py.map("faturar", Py.round(f, 2), "resultado", Py.round((double) r.get("resultado"), 2), "base", Py.round((double) r.get("base"), 2),
                    "irpj", Py.round((double) r.get("irpj") + (double) r.get("adicional"), 2), "csll", Py.round((double) r.get("csll"), 2),
                    "imposto", Py.round(imp, 2), "lucro_depois", Py.round((double) r.get("resultado") - imp, 2));
        };
        java.util.function.DoubleFunction<Double> faturamentoAte = alvo -> {
            if (mg <= 0) return null;
            if ((double) impostoTrimestre(bp, adicF, sd).get("base") >= alvo && alvo > 0) return 0.0;
            double lo = 0.0, hi = 1.0;
            while ((double) impostoTrimestre(bp + mg * hi, adicF, sd).get("base") <= alvo && hi < 1e9) hi *= 2;
            for (int i = 0; i < 80; i++) {
                double mid = (lo + hi) / 2;
                if ((double) impostoTrimestre(bp + mg * mid, adicF, sd).get("base") <= alvo) lo = mid;
                else hi = mid;
            }
            return Py.round(lo, 2);
        };
        double passo = 10000.0;
        Map<String, Object> agora = cenario.apply(faturar);
        Map<String, Object> mais = cenario.apply(faturar + passo);
        List<Object> cens = new ArrayList<>();
        for (double f : new double[] {0, 50000, 100000, 200000, 300000, 500000}) cens.add(cenario.apply(f));
        List<Long> mt = new ArrayList<>();
        for (int m : mesesTri) mt.add((long) (m + 1));
        return Py.map("empresa", emp, "ano", (long) ano, "trimestre", (long) (tri + 1), "hoje", hoje.toString(), "meses", mt, "meses_restantes", (long) restantes,
                "resultado_ate_agora", Py.round(resultadoAteAgora, 2), "adicoes", Py.round(adic, 2), "custos_fixos_a_lancar", Py.round(faltaFixos, 2),
                "fixos_medio", fixosMedio, "depreciacao_mensal", dep,
                "gasto", Py.map("valor", Py.round(gasto, 2), "tipo", tipoGasto, "tipo_nome", TIPOS_GASTO.getOrDefault(tipoGasto, tipoGasto),
                        "efeito", Py.round(efeito, 2), "vida_anos", vidaAnos != 0 ? vidaAnos : 5.0),
                "resultado_previsto", Py.round(basePrevista, 2), "margem", Py.round(margem, 4), "saldo_prejuizo", saldo,
                "faturar_sem_imposto", faturamentoAte.apply(0.0), "faturar_sem_adicional", faturamentoAte.apply(LIMITE_ADICIONAL_TRI),
                "cenario", agora, "a_cada_10_mil", Py.round(Py.num(mais.get("imposto")) - Py.num(agora.get("imposto")), 2), "cenarios", cens,
                "tipos_gasto", TIPOS_GASTO);
    }
}
