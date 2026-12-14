package br.com.lumeris.erp.pessoas;

import static br.com.lumeris.erp.pessoas.PessoasBase.mm;
import static br.com.lumeris.erp.pessoas.PessoasBase.r2;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Json;
import br.com.lumeris.erp.base.Params;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * pessoas_rescisao.py: rescisão CLT (saldo, aviso, férias vencidas e proporcionais + 1/3, 13º, FGTS e multa, INSS patronal)
 * e acerto de saída de cooperado/estagiário; confirmar grava o desligamento e gera as contas (linha 65).
 */
public final class PessoasRescisao {
    private PessoasRescisao() {}

    public static final int COD_RESCISAO = 65;

    public static final Map<String, Object> MOTIVOS = Py.map(
            "SEM_JUSTA_CAUSA", "Demissão sem justa causa",
            "PEDIDO", "Pedido de demissão",
            "JUSTA_CAUSA", "Demissão por justa causa",
            "ACORDO", "Acordo entre as partes (art. 484-A)",
            "FIM_EXPERIENCIA", "Fim do contrato de experiência",
            "SAIDA", "Saída (acerto de cooperado / estagiário)");

    static final Map<String, List<String>> AVISOS = Map.of("SEM_JUSTA_CAUSA", List.of("indenizado", "trabalhado"),
            "ACORDO", List.of("indenizado", "trabalhado"), "PEDIDO", List.of("trabalhado", "nao_cumprido", "dispensado"));

    static final int PRAZO_DIAS = 10;

    static final Map<String, String[]> VERBAS_CLT = new LinkedHashMap<>();
    static final Map<String, String[]> VERBAS_ACERTO = new LinkedHashMap<>();

    static {
        String[][] c = {{"saldo_salario", "Saldo de salário", "provento"}, {"aviso_indenizado", "Aviso prévio indenizado", "provento"},
                {"ferias_vencidas", "Férias vencidas", "provento"}, {"ferias_proporcionais", "Férias proporcionais", "provento"},
                {"terco_ferias", "1/3 de férias", "provento"}, {"decimo_terceiro", "13º salário proporcional", "provento"},
                {"outros_proventos", "Outros proventos (ex.: indenização art. 479, horas extras)", "provento"},
                {"adiantamento", "Adiantamento do mês já pago", "desconto"}, {"primeira_parcela_13", "1ª parcela do 13º já paga", "desconto"},
                {"aviso_nao_cumprido", "Aviso prévio não cumprido", "desconto"},
                {"descontos_funcionario", "INSS, IRRF e outros descontos do funcionário", "desconto"},
                {"fgts_rescisao", "FGTS do mês da rescisão", "encargo"}, {"saldo_fgts", "Saldo do FGTS antes da rescisão (base da multa)", "base"},
                {"multa_fgts", "Multa do FGTS", "encargo"}, {"inss_patronal", "INSS patronal sobre a rescisão", "encargo"}};
        for (String[] x : c) VERBAS_CLT.put(x[0], new String[]{x[1], x[2]});
        String[][] a = {{"remuneracao_mes", "Dias trabalhados no mês", "provento"}, {"valor_adicional", "Valor a mais", "provento"},
                {"deducao", "Dedução", "desconto"}, {"taxa_cooperativa", "Taxa da cooperativa", "encargo"}};
        for (String[] x : a) VERBAS_ACERTO.put(x[0], new String[]{x[1], x[2]});
    }

    /** Rescisão ou funcionário que não existe (a rota responde 404). É um ValueError no Python. */
    public static class NaoEncontrada extends IllegalArgumentException {
        public NaoEncontrada(String msg) {
            super(msg);
        }
    }

    // ------------------------------------------------------------------ datas
    static LocalDate addMeses(LocalDate d, long n) {
        long t = d.getMonthValue() - 1 + n;
        int y = (int) (d.getYear() + Math.floorDiv(t, 12)), m = (int) Math.floorMod(t, 12) + 1;
        return LocalDate.of(y, m, Math.min(d.getDayOfMonth(), PessoasBase.diasNoMes(y, m)));
    }

    static long anosCompletos(LocalDate ini, LocalDate fim) {
        if (ini == null || fim.isBefore(ini)) return 0;
        boolean antes = fim.getMonthValue() < ini.getMonthValue() || (fim.getMonthValue() == ini.getMonthValue() && fim.getDayOfMonth() < ini.getDayOfMonth());
        return fim.getYear() - ini.getYear() - (antes ? 1 : 0);
    }

    static long mesesCompletos(LocalDate ini, LocalDate fim) {
        if (ini == null || fim.isBefore(ini)) return 0;
        long n = (fim.getYear() - ini.getYear()) * 12L + fim.getMonthValue() - ini.getMonthValue();
        return addMeses(ini, n).isAfter(fim.plusDays(1)) ? n - 1 : n;
    }

    /** Meses do calendário com 15 dias ou mais de trabalho entre ini e fim. */
    static long avos13(LocalDate ini, LocalDate fim) {
        long n = 0;
        LocalDate d = LocalDate.of(ini.getYear(), ini.getMonthValue(), 1);
        while (!d.isAfter(fim)) {
            LocalDate ult = d.withDayOfMonth(d.lengthOfMonth());
            LocalDate a = ini.isAfter(d) ? ini : d, b = fim.isBefore(ult) ? fim : ult;
            if (!b.isBefore(a) && b.toEpochDay() - a.toEpochDay() + 1 >= 15) n++;
            d = ult.plusDays(1);
        }
        return n;
    }

    /** (avos, início do período aquisitivo em curso) */
    static Object[] avosFerias(LocalDate adm, LocalDate fim) {
        if (adm == null || fim.isBefore(adm)) return new Object[]{0L, null};
        LocalDate inicio = addMeses(adm, 12 * anosCompletos(adm, fim));
        long n = 0, k = 0;
        while (true) {
            LocalDate a = addMeses(inicio, k);
            if (a.isAfter(fim)) break;
            LocalDate b = addMeses(inicio, k + 1).minusDays(1);
            if (!b.isAfter(fim) || fim.toEpochDay() - a.toEpochDay() + 1 >= 15) n++;
            k++;
        }
        return new Object[]{Math.min(n, 12), inicio};
    }

    // ------------------------------------------------------------------ leitura e validação
    static Map<String, Object> funcionario(Conexao con, Object fid0) {
        long fid;
        try {
            if (fid0 == null) throw new IllegalArgumentException("None");
            fid = Py.toInt(fid0);
        } catch (IllegalArgumentException e) {
            throw new NaoEncontrada("Funcionário não encontrado.");
        }
        Row r = con.execute("SELECT * FROM funcionarios WHERE id=?", fid).fetchone();
        if (r == null) throw new NaoEncontrada("Funcionário não encontrado.");
        return r.dict();
    }

    static Map<String, Object> ajustes(Object v) {
        if (v instanceof String s) {
            try {
                v = Json.ler(s.isEmpty() ? "{}" : s);
            } catch (IllegalArgumentException e) {
                v = new LinkedHashMap<>();
            }
        }
        Map<String, Object> out = new LinkedHashMap<>();
        for (Map.Entry<String, Object> e : Py.asMap(v).entrySet()) {
            Object x = e.getValue();
            if (x == null || "".equals(x)) continue;
            out.put(e.getKey(), Py.num(x));
        }
        return out;
    }

    /** Confere os dados da rescisão e devolve [funcionário, dados limpos]. */
    @SuppressWarnings("unchecked")
    static Map<String, Object>[] normalizar(Conexao con, Map<String, Object> d, Map<String, Object> f) {
        if (f == null) f = funcionario(con, d.get("func_id"));
        String tipo = Py.str(Py.or(f.get("tipo"), "CLT")).toUpperCase();
        if (tipo.equals("TERCEIRIZADO")) throw new IllegalArgumentException("Terceirizado não tem rescisão aqui: o custo vem do cadastro do projeto.");
        LocalDate saida = Py.parseDate(d.get("data_saida"));
        if (saida == null) throw new IllegalArgumentException("Informe a data de saída (último dia trabalhado).");
        LocalDate adm = Py.parseDate(f.get("admissao"));
        if (adm != null && saida.isBefore(adm)) throw new IllegalArgumentException("A data de saída é anterior à admissão.");
        String motivo = Py.str(Py.or(d.get("motivo"), tipo.equals("CLT") ? "SEM_JUSTA_CAUSA" : "SAIDA")).toUpperCase();
        if (!MOTIVOS.containsKey(motivo)) throw new IllegalArgumentException("Motivo de saída inválido.");
        if (tipo.equals("CLT") && motivo.equals("SAIDA")) {
            throw new IllegalArgumentException("Para CLT escolha o motivo da rescisão (sem justa causa, pedido, justa causa, acordo ou fim de experiência).");
        }
        if (!tipo.equals("CLT")) motivo = "SAIDA";
        Object aviso = Py.truthy(d.get("aviso")) ? d.get("aviso") : null;
        if (AVISOS.containsKey(motivo)) {
            String av = Py.str(Py.truthy(aviso) ? aviso : AVISOS.get(motivo).get(0));
            if (!AVISOS.get(motivo).contains(av)) throw new IllegalArgumentException("Aviso prévio inválido para este motivo.");
            aviso = av;
        } else {
            aviso = null;
        }
        double venc = Py.num(d.get("ferias_vencidas"));
        if (venc < 0 || venc > 3) throw new IllegalArgumentException("Férias vencidas: informe de 0 a 3 períodos.");
        Map<String, String[]> validas = tipo.equals("CLT") ? VERBAS_CLT : VERBAS_ACERTO;
        Map<String, Object> aj = ajustes(d.get("ajustes"));
        List<String> fora = new ArrayList<>();
        for (String k : aj.keySet()) if (!validas.containsKey(k)) fora.add(k);
        if (!fora.isEmpty()) throw new IllegalArgumentException("Valor ajustado desconhecido: " + String.join(", ", fora) + ".");
        for (Object x : aj.values()) if (Py.num(x) < 0) throw new IllegalArgumentException("Os valores ajustados não podem ser negativos.");
        Object sf = d.get("salario_na_folha");
        boolean naFolha = (sf instanceof Number nn && nn.doubleValue() == 1) || "1".equals(sf) || Boolean.TRUE.equals(sf) || "true".equals(sf);
        String obs = Py.s(d.get("obs")).strip();
        Map<String, Object> r = Py.map("func_id", f.get("id"), "data_saida", saida.toString(), "motivo", motivo, "aviso", aviso,
                "salario_na_folha", naFolha ? 1L : 0L, "ferias_vencidas", venc, "ajustes", aj, "obs", obs.isEmpty() ? null : obs);
        return new Map[]{f, r};
    }

    // ------------------------------------------------------------------ cálculo
    static Map<String, Object> linha(String chave, String[] tab, double estimado, Map<String, Object> aj) {
        double fin = aj.containsKey(chave) ? Py.num(aj.get(chave)) : estimado;
        return Py.map("chave", chave, "nome", tab[0], "tipo", tab[1], "estimado", r2(estimado), "valor", r2(fin), "ajustado", aj.containsKey(chave));
    }

    static double val(List<Map<String, Object>> linhas, String k) {
        for (Map<String, Object> x : linhas) if (k.equals(x.get("chave"))) return Py.num(x.get("valor"));
        throw new java.util.NoSuchElementException(k);
    }

    /** Calcula a rescisão (sem gravar). */
    public static Map<String, Object> calcular(Conexao con, Map<String, Object> d, Map<String, Object> f0) {
        Map<String, Object>[] fr = normalizar(con, d, f0);
        Map<String, Object> f = fr[0], r = fr[1];
        Map<String, Object> p = Params.get(con);
        LocalDate saida = LocalDate.parse(Py.str(r.get("data_saida")));
        LocalDate adm = Py.parseDate(f.get("admissao"));
        Map<String, Object> aj = PessoasBase.m(r.get("ajustes"));
        String tipo = Py.str(Py.or(f.get("tipo"), "CLT")).toUpperCase();
        String emp = Py.normEmpresa(f.get("empresa"), "ILUMINAR");
        // calculadora da folha só até o dia da saída
        PessoasBase.Regras rg = PessoasBase.regras(p);
        Set<String> fer = PessoasFolha.feriadosSet(con);
        Map<String, Object> f2 = new LinkedHashMap<>(f);
        f2.put("desligamento", saida.toString());
        Map<String, Object> cont = PessoasFolha.contagem(con, f2, saida.getYear(), saida.getMonthValue(), fer, rg);
        Map<String, Object> calc = PessoasFolha.calcularFuncionario(f2, cont, p, new LinkedHashMap<>(), saida.getYear(), saida.getMonthValue(), null);
        Map<String, Object> v = PessoasBase.m(calc.get("verbas"));
        List<Object> avisos = new ArrayList<>();
        Map<String, Object> info;
        List<Map<String, Object>> linhas = new ArrayList<>();
        boolean naFolha = Py.truthy(r.get("salario_na_folha"));
        if (adm == null) avisos.add("Sem data de admissão no cadastro: aviso, férias, 13º e FGTS ficam sem estimativa.");
        if (tipo.equals("CLT")) {
            double s = Py.num(f.get("salario"));
            if (s == 0) avisos.add("Sem salário no cadastro: preencha em Funcionários e benefícios.");
            String motivo = Py.str(r.get("motivo"));
            Object aviso = r.get("aviso");
            long anos = anosCompletos(adm, saida);
            long diasAviso = java.util.Arrays.asList("SEM_JUSTA_CAUSA", "ACORDO", "PEDIDO").contains(motivo) ? Math.min(30 + 3 * anos, 90) : 0;
            boolean indenizado = (motivo.equals("SEM_JUSTA_CAUSA") || motivo.equals("ACORDO")) && "indenizado".equals(aviso);
            LocalDate projecao = indenizado ? saida.plusDays(diasAviso) : saida;
            double saldo, adiant;
            if (naFolha) {
                saldo = 0.0;
                adiant = 0.0;
            } else {
                saldo = PessoasBase.nd(v, "salario_bruto", 0.0);
                LocalDate diaAdiant = PessoasContas.diaFixo(saida.getYear(), saida.getMonthValue(), PessoasContas.par(p, "folha_dia_adiantamento", 20));
                String ref = saida.getYear() + "-" + mm(saida.getMonthValue()) + ":" + f.get("id") + ":adiantamento";
                Row g = con.execute("SELECT valor, status, data_pagamento FROM custos WHERE folha_ref=?", ref).fetchone();
                boolean pago = g != null && (Py.truthy(g.get("data_pagamento")) || Py.s(g.get("status")).toUpperCase().equals("OK"));
                if (pago || !diaAdiant.isAfter(saida)) adiant = g != null ? Py.num(g.get("valor")) : PessoasBase.nd(v, "adiantamento", 0.0);
                else adiant = 0.0;
            }
            double avisoVal = indenizado ? s / 30 * diasAviso : 0.0;
            if (motivo.equals("ACORDO")) avisoVal /= 2;
            double vencN = Py.num(r.get("ferias_vencidas"));
            boolean semProp = motivo.equals("JUSTA_CAUSA");
            Object[] af = semProp ? new Object[]{0L, null} : avosFerias(adm, projecao);
            long avosF = (long) af[0];
            LocalDate iniAq = (LocalDate) af[1];
            LocalDate jan1 = LocalDate.of(saida.getYear(), 1, 1);
            long avos13 = semProp ? 0 : avos13(adm != null ? (adm.isAfter(jan1) ? adm : jan1) : jan1, projecao);
            linhas.add(linha("saldo_salario", VERBAS_CLT.get("saldo_salario"), saldo, aj));
            linhas.add(linha("aviso_indenizado", VERBAS_CLT.get("aviso_indenizado"), avisoVal, aj));
            linhas.add(linha("ferias_vencidas", VERBAS_CLT.get("ferias_vencidas"), s * vencN, aj));
            linhas.add(linha("ferias_proporcionais", VERBAS_CLT.get("ferias_proporcionais"), s / 12 * avosF, aj));
            linhas.add(linha("terco_ferias", VERBAS_CLT.get("terco_ferias"), (val(linhas, "ferias_vencidas") + val(linhas, "ferias_proporcionais")) / 3, aj));
            linhas.add(linha("decimo_terceiro", VERBAS_CLT.get("decimo_terceiro"), s / 12 * avos13, aj));
            linhas.add(linha("outros_proventos", VERBAS_CLT.get("outros_proventos"), 0.0, aj));
            linhas.add(linha("adiantamento", VERBAS_CLT.get("adiantamento"), adiant, aj));
            linhas.add(linha("primeira_parcela_13", VERBAS_CLT.get("primeira_parcela_13"), 0.0, aj));
            linhas.add(linha("aviso_nao_cumprido", VERBAS_CLT.get("aviso_nao_cumprido"),
                    motivo.equals("PEDIDO") && "nao_cumprido".equals(aviso) ? s : 0.0, aj));
            linhas.add(linha("descontos_funcionario", VERBAS_CLT.get("descontos_funcionario"), 0.0, aj));
            double fgtsPct = Py.num(Py.or(p.get("folha_fgts_pct"), 8L)) / 100;
            double inssPct = Py.num(p.get("folha_inss_" + emp.toLowerCase() + "_pct")) / 100;
            linhas.add(linha("fgts_rescisao", VERBAS_CLT.get("fgts_rescisao"),
                    (val(linhas, "saldo_salario") + val(linhas, "aviso_indenizado") + val(linhas, "decimo_terceiro")) * fgtsPct, aj));
            long meses = mesesCompletos(adm, saida);
            linhas.add(linha("saldo_fgts", VERBAS_CLT.get("saldo_fgts"), s * fgtsPct * meses * 13 / 12, aj));
            double multaPct = motivo.equals("SEM_JUSTA_CAUSA") ? 0.4 : motivo.equals("ACORDO") ? 0.2 : 0.0;
            linhas.add(linha("multa_fgts", VERBAS_CLT.get("multa_fgts"), (val(linhas, "saldo_fgts") + val(linhas, "fgts_rescisao")) * multaPct, aj));
            linhas.add(linha("inss_patronal", VERBAS_CLT.get("inss_patronal"), (val(linhas, "saldo_salario") + val(linhas, "decimo_terceiro")) * inssPct, aj));
            if (multaPct != 0 && !aj.containsKey("saldo_fgts")) {
                avisos.add("O saldo do FGTS é uma estimativa (8% do salário × meses de vínculo, com 13º). Confira no extrato do FGTS e ajuste para a multa sair certa.");
            }
            if (vencN == 0 && anos >= 1) avisos.add("Mais de um ano de casa: confira se há férias vencidas não gozadas e informe os períodos.");
            info = Py.map("anos_completos", anos, "dias_aviso", diasAviso, "data_projetada", projecao.toString(), "avos_ferias", avosF,
                    "inicio_periodo_aquisitivo", iniAq != null ? iniAq.toString() : null, "avos_13", avos13, "meses_vinculo", meses,
                    "multa_pct", Py.round(multaPct * 100), "fgts_pct", Py.round(fgtsPct * 100, 2), "inss_pct", Py.round(inssPct * 100, 2), "salario", s);
        } else {
            double rem = naFolha ? 0.0 : PessoasBase.nd(v, "remuneracao", 0.0);
            linhas.add(linha("remuneracao_mes", VERBAS_ACERTO.get("remuneracao_mes"), rem, aj));
            linhas.add(linha("valor_adicional", VERBAS_ACERTO.get("valor_adicional"), 0.0, aj));
            linhas.add(linha("deducao", VERBAS_ACERTO.get("deducao"), 0.0, aj));
            double base = Math.max(val(linhas, "remuneracao_mes") + val(linhas, "valor_adicional") - val(linhas, "deducao"), 0.0);
            double pct = tipo.equals("COOPERADO") ? Py.num(f.get("taxa_coop_pct")) / 100 : 0.0;
            linhas.add(linha("taxa_cooperativa", VERBAS_ACERTO.get("taxa_cooperativa"), base * pct, aj));
            if (!tipo.equals("COOPERADO")) linhas.removeIf(x -> "taxa_cooperativa".equals(x.get("chave")));
            info = Py.map("taxa_pct", Py.round(pct * 100, 2));
        }
        if (naFolha) avisos.add("O salário do mês da saída sai na folha normal; a rescisão não repete esse valor.");
        double sp = 0, sd = 0, se = 0, devolve = 0;
        for (Map<String, Object> x : linhas) {
            double vl = Py.num(x.get("valor"));
            if ("provento".equals(x.get("tipo"))) sp += vl;
            if ("desconto".equals(x.get("tipo"))) sd += vl;
            if ("encargo".equals(x.get("tipo"))) se += vl;
            if ("aviso_nao_cumprido".equals(x.get("chave")) || "deducao".equals(x.get("chave"))) devolve += vl;
        }
        double prov = r2(sp), desc = r2(sd), enc = r2(se);
        double liquido = r2(Math.max(prov - desc, 0.0));
        if (prov - desc < 0) avisos.add("Os descontos passam dos proventos: o líquido fica zero (a diferença o funcionário deve à empresa).");
        List<Map<String, Object>> contas = planejarContas(f, r, linhas, liquido, p);
        Map<String, Object> func = new LinkedHashMap<>();
        for (String k : List.of("id", "nome", "tipo", "area", "empresa", "admissao", "salario", "funcao")) func.put(k, f.get(k));
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("funcionario", func);
        for (String k : List.of("func_id", "data_saida", "motivo", "aviso", "salario_na_folha", "ferias_vencidas", "obs")) out.put(k, r.get(k));
        double aPagar = 0;
        for (Map<String, Object> c : contas) aPagar += Py.num(c.get("valor"));
        out.putAll(Py.map("ajustes", aj, "motivo_nome", MOTIVOS.get(Py.str(r.get("motivo"))), "verbas", linhas, "info", info,
                "proventos", prov, "descontos", desc, "liquido", liquido, "encargos", enc,
                "custo_total", r2(prov + enc - devolve), "a_pagar", r2(aPagar), "contas", contas, "avisos", avisos));
        return out;
    }

    static List<Map<String, Object>> planejarContas(Map<String, Object> f, Map<String, Object> r, List<Map<String, Object>> linhas, double liquido,
                                                   Map<String, Object> p) {
        LocalDate saida = LocalDate.parse(Py.str(r.get("data_saida")));
        Object nome = f.get("nome");
        String emp = Py.normEmpresa(f.get("empresa"), "ILUMINAR");
        String tipo = Py.str(Py.or(f.get("tipo"), "CLT")).toUpperCase(), area = Py.str(Py.or(f.get("area"), "OBRA")).toUpperCase();
        Map<String, Double> val = new LinkedHashMap<>();
        for (Map<String, Object> x : linhas) val.put(Py.str(x.get("chave")), Py.num(x.get("valor")));
        int[] pr = PessoasBase.prox(saida.getYear(), saida.getMonthValue());
        String rot = PessoasBase.br(saida);
        List<Map<String, Object>> out = new ArrayList<>();
        class Add {
            void add(String conta, int cod, String desc, Object forn, double valor, LocalDate venc, String cat) {
                if (r2(valor) > 0) {
                    out.add(Py.map("conta", conta, "codigo", (long) cod, "descricao", desc, "fornecedor", forn, "empresa", emp, "valor", r2(valor),
                            "vencimento", venc.toString(), "ano", (long) venc.getYear(), "mes", (long) venc.getMonthValue(), "categoria", cat));
                }
            }
        }
        Add a = new Add();
        if (tipo.equals("CLT")) {
            LocalDate prazo = saida.plusDays(PRAZO_DIAS);
            a.add("liquido", COD_RESCISAO, "Rescisão · " + nome + " · saída " + rot, nome, liquido, prazo, "Rescisão");
            a.add("fgts", COD_RESCISAO, "Rescisão · FGTS e multa · " + nome, "FGTS (guia rescisória)",
                    val.getOrDefault("fgts_rescisao", 0.0) + val.getOrDefault("multa_fgts", 0.0), prazo, "FGTS");
            a.add("inss", COD_RESCISAO, "Rescisão · INSS patronal · " + nome, "INSS (guia)", val.getOrDefault("inss_patronal", 0.0),
                    PessoasContas.diaFixo(pr[0], pr[1], PessoasContas.par(p, "folha_dia_encargos", 20)), "INSS");
        } else if (tipo.equals("COOPERADO")) {
            LocalDate venc = PessoasContas.diaFixo(pr[0], pr[1], PessoasContas.par(p, "folha_dia_cooperados", 5));
            a.add("acerto", PessoasBase.codSalario("COOPERADO", area, 25), "Acerto de saída · cooperado · " + nome, nome, liquido, venc, "Cooperados");
            a.add("taxa", PessoasBase.COD_TAXA_COOP, "Acerto de saída · taxa da cooperativa · " + nome, "Cooperativa", val.getOrDefault("taxa_cooperativa", 0.0),
                    venc, "Cooperados");
        } else {
            LocalDate venc = PessoasContas.diaFixo(pr[0], pr[1], PessoasContas.par(p, "folha_dia_saldo", 5));
            a.add("acerto", PessoasBase.COD_ESTAGIO, "Acerto de saída · estágio · " + nome, nome, liquido, venc, "Estágio");
        }
        return out;
    }

    // ------------------------------------------------------------------ gravar, confirmar, desfazer
    static Map<String, Object> ler(Conexao con, Object rid0) {
        long rid;
        try {
            if (rid0 == null) throw new IllegalArgumentException("None");
            rid = Py.toInt(rid0);
        } catch (IllegalArgumentException e) {
            throw new NaoEncontrada("Rescisão não encontrada.");
        }
        Row r = con.execute("SELECT * FROM rescisoes WHERE id=?", rid).fetchone();
        if (r == null) throw new NaoEncontrada("Rescisão não encontrada.");
        return r.dict();
    }

    public static Map<String, Object> detalhe(Conexao con, Object rid) {
        Map<String, Object> r = ler(con, rid);
        Map<String, Object> out = calcular(con, r, null);
        out.put("id", r.get("id"));
        out.put("status", r.get("status"));
        out.put("criado_em", r.get("criado_em"));
        out.put("confirmado_em", r.get("confirmado_em"));
        out.put("contas_geradas", contasExistentes(con, r.get("id")));
        return out;
    }

    /** Lista para a tela (com os totais de cada uma). */
    public static List<Map<String, Object>> rescisoes(Conexao con) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (Row row : con.execute("SELECT * FROM rescisoes ORDER BY data_saida DESC, id DESC").fetchall()) {
            Map<String, Object> r = row.dict();
            Map<String, Object> tot;
            Object nome, tipo;
            try {
                Map<String, Object> c = calcular(con, r, null);
                tot = Py.map("liquido", c.get("liquido"), "custo_total", c.get("custo_total"), "motivo_nome", c.get("motivo_nome"));
                nome = PessoasBase.m(c.get("funcionario")).get("nome");
                tipo = PessoasBase.m(c.get("funcionario")).get("tipo");
            } catch (IllegalArgumentException e) {         // funcionário apagado ou cadastro mudou
                Object mn = MOTIVOS.containsKey(Py.str(r.get("motivo"))) ? MOTIVOS.get(Py.str(r.get("motivo"))) : r.get("motivo");
                tot = Py.map("liquido", null, "custo_total", null, "motivo_nome", mn, "erro", e.getMessage());
                nome = null;
                tipo = null;
            }
            Map<String, Object> x = Py.map("id", r.get("id"), "func_id", r.get("func_id"), "nome", nome, "tipo", tipo, "data_saida", r.get("data_saida"),
                    "motivo", r.get("motivo"), "status", r.get("status"));
            x.putAll(tot);
            out.add(x);
        }
        return out;
    }

    static List<Map<String, Object>> contasExistentes(Conexao con, Object rid) {
        List<Map<String, Object>> rows = Row.dicts(con.execute("SELECT id, folha_ref, valor, vencimento, status, data_pagamento FROM custos WHERE folha_ref LIKE ?",
                "resc:" + rid + ":%").fetchall());
        Set<String> ligadas = new java.util.HashSet<>();
        for (Row x : con.execute("SELECT ref FROM conc_link WHERE origem='custo'")) ligadas.add(Py.str(x.get("ref")));
        for (Map<String, Object> x : rows) {
            x.put("travada", Py.truthy(x.get("data_pagamento")) || Py.s(x.get("status")).toUpperCase().equals("OK") || ligadas.contains(Py.str(x.get("id"))));
        }
        return rows;
    }

    /** Recria as contas da rescisão ainda não pagas (dentro da transação). */
    static Map<String, Object> gerarContas(Conexao con, Object rid, List<?> plano) {
        Map<Object, Map<String, Object>> exist = new LinkedHashMap<>();
        for (Map<String, Object> x : contasExistentes(con, rid)) exist.put(x.get("folha_ref"), x);
        Set<Object> travadas = new java.util.HashSet<>();
        for (Map.Entry<Object, Map<String, Object>> e : exist.entrySet()) if (Py.truthy(e.getValue().get("travada"))) travadas.add(e.getKey());
        for (Map.Entry<Object, Map<String, Object>> e : exist.entrySet()) {
            if (!travadas.contains(e.getKey())) con.execute("DELETE FROM custos WHERE id=?", e.getValue().get("id"));
        }
        long criadas = 0;
        for (Object o : plano) {
            Map<String, Object> c = Py.asMap(o);
            String ref = "resc:" + rid + ":" + c.get("conta");
            if (travadas.contains(ref)) continue;
            con.execute("INSERT INTO custos (ano, mes, codigo, descricao, empresa, valor, status, vencimento, fornecedor, categoria, "
                            + "so_pagamento, centro_custos, observacao, folha_ref) VALUES (?,?,?,?,?,?, 'AGENDADO', ?,?,?,0,?,?,?)",
                    c.get("ano"), c.get("mes"), c.get("codigo"), c.get("descricao"), c.get("empresa"), c.get("valor"), c.get("vencimento"), c.get("fornecedor"),
                    c.get("categoria"), "Folha de pagamento", "Gerado pela rescisão (RH e Pessoas). Salvar de novo recria as contas ainda não pagas.", ref);
            criadas++;
        }
        return Py.map("criadas", criadas, "mantidas_pagas", (long) travadas.size());
    }

    /** Contas da folha do mês da saída já geradas para a pessoa (fora o adiantamento): precisam ser geradas de novo. */
    static String avisoFolha(Conexao con, Map<String, Object> r) {
        LocalDate saida = LocalDate.parse(Py.str(r.get("data_saida")));
        String ref = saida.getYear() + "-" + mm(saida.getMonthValue()) + ":" + r.get("func_id") + ":%";
        LocalDate diaAdiant = PessoasContas.diaFixo(saida.getYear(), saida.getMonthValue(), PessoasContas.par(Params.get(con), "folha_dia_adiantamento", 20));
        String fica = !diaAdiant.isAfter(saida) ? "%:adiantamento" : "%:nenhuma";
        long n = Py.toInt(con.execute("SELECT COUNT(*) FROM custos WHERE folha_ref LIKE ? AND folha_ref NOT LIKE ? "
                + "AND data_pagamento IS NULL AND UPPER(COALESCE(status,''))<>'OK'", ref, fica).escalar());
        if (n != 0 && !Py.truthy(r.get("salario_na_folha"))) {
            return "A folha de " + mm(saida.getMonthValue()) + "/" + saida.getYear() + " já tem contas desta pessoa. Em Folha do mês, gere as contas de novo "
                    + "para tirar o que agora sai na rescisão.";
        }
        return null;
    }

    /** Cria (rascunho) ou altera uma rescisão. Alterar uma confirmada recria as contas ainda não pagas. */
    public static Map<String, Object> salvar(Conexao con, Map<String, Object> d0, Long rid0) {
        return Db.transacaoImediata(con, () -> {
            Map<String, Object> d = d0;
            Long rid = rid0;
            Map<String, Object> atual = rid != null && rid != 0 ? ler(con, rid) : null;
            if (atual != null) {
                Map<String, Object> nd = new LinkedHashMap<>(atual);
                for (String k : List.of("data_saida", "motivo", "aviso", "salario_na_folha", "ferias_vencidas", "ajustes", "obs")) {
                    if (d0.containsKey(k)) nd.put(k, d0.get(k));
                }
                nd.put("func_id", atual.get("func_id"));
                d = nd;
            }
            Map<String, Object>[] fr = normalizar(con, d, null);
            Map<String, Object> f = fr[0], r = fr[1];
            if (atual == null && con.execute("SELECT 1 FROM rescisoes WHERE func_id=? AND status='rascunho'", r.get("func_id")).fetchone() != null) {
                throw new IllegalArgumentException("Já existe uma rescisão em rascunho para este funcionário: abra a que está na lista.");
            }
            if (con.execute("SELECT id FROM rescisoes WHERE func_id=? AND data_saida=? AND id<>?", r.get("func_id"), r.get("data_saida"),
                    rid != null ? rid : 0L).fetchone() != null) {
                throw new IllegalArgumentException("Já existe uma rescisão deste funcionário com essa data de saída.");
            }
            Object[] vals = {r.get("data_saida"), r.get("motivo"), r.get("aviso"), r.get("salario_na_folha"), r.get("ferias_vencidas"),
                    Json.dumps(r.get("ajustes")), r.get("obs")};
            if (atual != null) {
                con.execute("UPDATE rescisoes SET data_saida=?, motivo=?, aviso=?, salario_na_folha=?, ferias_vencidas=?, ajustes=?, obs=? WHERE id=?",
                        vals[0], vals[1], vals[2], vals[3], vals[4], vals[5], vals[6], atual.get("id"));
                rid = Py.toInt(atual.get("id"));
            } else {
                rid = con.execute("INSERT INTO rescisoes (data_saida, motivo, aviso, salario_na_folha, ferias_vencidas, ajustes, obs, func_id, status, criado_em) "
                        + "VALUES (?,?,?,?,?,?,?,?, 'rascunho', ?)", vals[0], vals[1], vals[2], vals[3], vals[4], vals[5], vals[6], r.get("func_id"), Py.agoraTxt()).lastrowid;
            }
            Map<String, Object> res = Py.map("id", rid);
            if (atual != null && "confirmada".equals(atual.get("status"))) {
                Map<String, Object> c = calcular(con, r, f);
                con.execute("UPDATE funcionarios SET desligamento=?, ativo=0 WHERE id=?", r.get("data_saida"), r.get("func_id"));
                res.putAll(gerarContas(con, rid, Py.asList(c.get("contas"))));
                res.put("aviso_folha", avisoFolha(con, r));
            }
            return res;
        });
    }

    /** Confirma: grava o desligamento, tira dos ativos e gera as contas em Custos. */
    public static Map<String, Object> confirmar(Conexao con, Object rid) {
        return Db.transacaoImediata(con, () -> {
            Map<String, Object> r = ler(con, rid);
            if ("confirmada".equals(r.get("status"))) throw new IllegalArgumentException("Esta rescisão já está confirmada.");
            Map<String, Object> c = calcular(con, r, null);
            con.execute("UPDATE rescisoes SET status='confirmada', confirmado_em=? WHERE id=?", Py.agoraTxt(), r.get("id"));
            con.execute("UPDATE funcionarios SET desligamento=?, ativo=0 WHERE id=?", r.get("data_saida"), r.get("func_id"));
            Map<String, Object> res = gerarContas(con, r.get("id"), Py.asList(c.get("contas")));
            res.put("id", r.get("id"));
            res.put("liquido", c.get("liquido"));
            res.put("aviso_folha", avisoFolha(con, r));
            return res;
        });
    }

    /** Volta para rascunho e apaga as contas ainda não pagas (não reativa o funcionário). */
    public static Map<String, Object> desfazer(Conexao con, Object rid) {
        return Db.transacaoImediata(con, () -> {
            Map<String, Object> r = ler(con, rid);
            if (!"confirmada".equals(r.get("status"))) throw new IllegalArgumentException("Esta rescisão ainda não foi confirmada.");
            List<Map<String, Object>> exist = contasExistentes(con, r.get("id"));
            for (Map<String, Object> x : exist) {
                if (Py.truthy(x.get("travada"))) {
                    throw new IllegalArgumentException("Há contas desta rescisão já pagas ou conciliadas: desfaça o pagamento em Custos antes.");
                }
            }
            for (Map<String, Object> x : exist) con.execute("DELETE FROM custos WHERE id=?", x.get("id"));
            con.execute("UPDATE rescisoes SET status='rascunho', confirmado_em=NULL WHERE id=?", r.get("id"));
            return Py.map("id", r.get("id"), "apagadas", (long) exist.size());
        });
    }

    public static void excluir(Conexao con, Object rid) {
        Db.transacaoImediata(con, () -> {
            Map<String, Object> r = ler(con, rid);
            if ("confirmada".equals(r.get("status"))) throw new IllegalArgumentException("Rescisão confirmada não pode ser excluída: desfaça a confirmação antes.");
            con.execute("DELETE FROM rescisoes WHERE id=?", r.get("id"));
        });
    }

    /** {func_id: data de saída} das rescisões confirmadas no mês com o salário do mês na rescisão. */
    public static Map<Object, Object> saidasNoMes(Conexao con, Object ano, Object mes) {
        String am = Py.toInt(ano) + "-" + mm((int) Py.toInt(mes));
        Map<Object, Object> out = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT func_id, data_saida FROM rescisoes WHERE status='confirmada' AND COALESCE(salario_na_folha,0)=0 AND data_saida BETWEEN ? AND ?",
                am + "-01", am + "-31")) out.put(r.get("func_id"), r.get("data_saida"));
        return out;
    }
}
