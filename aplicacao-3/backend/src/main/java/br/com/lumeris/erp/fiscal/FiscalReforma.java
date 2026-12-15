package br.com.lumeris.erp.fiscal;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Json;
import br.com.lumeris.erp.base.Params;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;

import java.time.DateTimeException;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static br.com.lumeris.erp.base.Py.map;
import static br.com.lumeris.erp.base.Py.num;
import static br.com.lumeris.erp.fiscal.FiscalRegras.ANO_COBRANCA;
import static br.com.lumeris.erp.fiscal.FiscalRegras.EMITIDAS;
import static br.com.lumeris.erp.fiscal.FiscalRegras.EMPRESAS;

/**
 * fiscal_reforma.py (19/11/2026): apuração mensal de IBS/CBS por empresa (débitos das notas emitidas − créditos das
 * compras, saldo credor que passa para o mês seguinte, uso do saldo de PIS/COFINS), simulador por projeto (Lumeris no DAS
 * x Iluminar com notas separadas x Iluminar empreitada) e agenda de prazos. Tudo é conferência gerencial: a apuração que
 * vale é a assistida da Receita/CGIBS (confira com ela e com a contabilidade).
 */
public final class FiscalReforma {
    private FiscalReforma() {}

    /** params: {EMPRESA: {"AAAA-MM": valor usado do saldo de PIS/COFINS}}. */
    public static final String USO_PC = "apuracao_uso_pis_cofins";

    static double r(double v) {
        return Py.round(v + 0.0, 2);
    }

    static Map<String, Object> paramsJson(Conexao con, String chave) {
        Row r = con.execute("SELECT valor FROM params WHERE chave=?", chave).fetchone();
        try {
            if (r == null || !Py.truthy(r.get("valor"))) return new LinkedHashMap<>();
            Object o = Json.ler(Py.str(r.get("valor")));
            // json.loads de algo que não é dicionário: o Python quebraria depois em .get; aqui vira vazio
            return o instanceof Map<?, ?> ? Py.asMap(o) : new LinkedHashMap<>();
        } catch (IllegalArgumentException e) {
            return new LinkedHashMap<>();
        }
    }

    static String chave(Object emp, String mes) {
        return Py.str(emp) + "|" + mes;
    }

    /** {(empresa, 'AAAA-MM'): {"cbs", "ibs", "notas"}} das notas emitidas (devolução de venda entra negativa). */
    static Map<String, Map<String, Object>> debitos(Conexao con) {
        Map<String, Map<String, Object>> out = new HashMap<>();
        Map<String, Map<String, Object>> cfgs = new HashMap<>();
        for (Map<String, Object> n : Fiscal.notas(con, null)) {
            if (!EMITIDAS.contains(Py.s(n.get("status"))) || !Py.truthy(n.get("data_emissao"))) continue;
            Map<String, Object> v = Py.asMap(Py.or(n.get("valores"), new LinkedHashMap<>()));
            int sinal = 1;
            if ("NFE".equals(n.get("tipo"))) {
                Map<String, Object> cfg = cfgs.computeIfAbsent(Py.str(n.get("empresa")), e -> FiscalCadastros.empresaCfg(con, e));
                Map<String, Object> op = FiscalRegras.operacaoDaNota(n, cfg);
                if ("devolucao_venda".equals(op.get("chave"))) sinal = -1;
                else if (!(op.get("tp") instanceof Number t && t.doubleValue() == 1)) continue;
            }
            Map<String, Object> x = out.computeIfAbsent(chave(n.get("empresa"), F.corta(Py.str(n.get("data_emissao")), 7)),
                    k -> map("cbs", 0.0, "ibs", 0.0, "notas", 0L));
            x.put("cbs", num(x.get("cbs")) + sinal * num(v.get("cbs")));
            x.put("ibs", num(x.get("ibs")) + sinal * num(v.get("ibs")));
            x.put("notas", (long) x.get("notas") + 1);
        }
        return out;
    }

    /** {(empresa, 'AAAA-MM'): {"cbs", "ibs", "notas", "vedado_cbs", "vedado_ibs", "simples"}} das compras. */
    static Map<String, Map<String, Object>> creditos(Conexao con) {
        Map<String, Map<String, Object>> out = new HashMap<>();
        for (Map<String, Object> c : FiscalRecebidas.creditosIbsCbs(con)) {
            Map<String, Object> x = out.computeIfAbsent(chave(c.get("empresa"), F.corta(Py.str(c.get("data")), 7)),
                    k -> map("cbs", 0.0, "ibs", 0.0, "notas", 0L, "vedado_cbs", 0.0, "vedado_ibs", 0.0, "simples", 0L));
            if (Py.truthy(c.get("credito"))) {
                x.put("cbs", num(x.get("cbs")) + num(c.get("cbs")));
                x.put("ibs", num(x.get("ibs")) + num(c.get("ibs")));
                x.put("notas", (long) x.get("notas") + 1);
                x.put("simples", (long) x.get("simples") + (Py.truthy(c.get("fornecedor_simples")) ? 1 : 0));
            } else if (Py.truthy(c.get("vedado"))) {     // uso pessoal (art. 57); empresa sem direito (Simples no DAS) nem entra
                x.put("vedado_cbs", num(x.get("vedado_cbs")) + num(c.get("cbs")));
                x.put("vedado_ibs", num(x.get("vedado_ibs")) + num(c.get("ibs")));
            }
        }
        return out;
    }

    static double val(Map<String, Map<String, Object>> m, String k, String campo) {
        Map<String, Object> x = m.get(k);
        return x == null ? 0.0 : num(x.getOrDefault(campo, 0.0));
    }

    /** int() do Python (aceita espaços em volta). */
    static int inteiro(String s) {
        return Integer.parseInt(s.strip());
    }

    static LocalDate data(int ano, int mes, int dia) {
        if (ano < 1 || ano > 9999) throw new IllegalArgumentException("year " + ano + " is out of range");
        try {
            return LocalDate.of(ano, mes, dia);
        } catch (DateTimeException e) {        // datetime.date levanta ValueError (400)
            throw new IllegalArgumentException(mes < 1 || mes > 12 ? "month must be in 1..12" : "year " + ano + " is out of range");
        }
    }

    /**
     * Apuração do mês (AAAA-MM) por empresa. CBS e IBS separados (sem compensação cruzada, art. 47 §1º). O saldo credor
     * de um tributo passa para os meses seguintes (art. 53). Na CBS a pagar ainda se abate o saldo de PIS/COFINS usado no
     * mês (art. 378), informado aqui. 2026 = ano de teste (só informativo). Simples no DAS: IBS/CBS vão no DAS.
     */
    public static Map<String, Object> apuracaoIbsCbs(Conexao con, String mes0) {
        String mes = Py.truthy(mes0) ? mes0 : F.corta(LocalDate.now().toString(), 7);
        int ano = inteiro(F.fatia(mes, 0, 4));
        int mm = inteiro(F.fatia(mes, 5, 7));
        Map<String, Map<String, Object>> deb = debitos(con), cred = creditos(con);
        Map<String, Object> uso = paramsJson(con, USO_PC);
        List<Map<String, Object>> empresas = new ArrayList<>();
        for (String emp : EMPRESAS) {
            Map<String, Object> cfg = FiscalCadastros.empresaCfg(con, emp);
            Map<String, Object> a = FiscalRegras.aliquotasIbsCbs(cfg, data(ano, mm, 1));
            // saldo credor acumulado dos meses anteriores (de jan/2027 até o mês anterior)
            Map<String, Double> saldo = new LinkedHashMap<>();
            saldo.put("cbs", 0.0);
            saldo.put("ibs", 0.0);
            Map<String, Object> usoEmp = Py.asMap(Py.or(uso.get(emp), new LinkedHashMap<>()));
            if (ano >= ANO_COBRANCA) {
                LocalDate m = LocalDate.of(ANO_COBRANCA, 1, 1);
                LocalDate alvo = data(ano, mm, 1);
                while (m.isBefore(alvo)) {
                    String k = F.corta(m.toString(), 7);
                    for (String t : F.lista("cbs", "ibs")) {
                        double d = val(deb, chave(emp, k), t), c = val(cred, chave(emp, k), t);
                        saldo.put(t, Math.max(saldo.get(t) + c - d, 0.0));   // crédito que sobrou passa; débito maior consome o saldo
                    }
                    m = m.plusMonths(1);
                }
            }
            String ke = chave(emp, mes);
            Map<String, Object> d = deb.getOrDefault(ke, new LinkedHashMap<>()), c = cred.getOrDefault(ke, new LinkedHashMap<>());
            Map<String, Map<String, Object>> linhas = new LinkedHashMap<>();
            for (String t : F.lista("cbs", "ibs")) {
                double debito = r(num(d.getOrDefault(t, 0.0))), credito = r(num(c.getOrDefault(t, 0.0)));
                double liquido = debito - credito - saldo.get(t);
                linhas.put(t, map("debito", debito, "credito", credito, "saldo_anterior", r(saldo.get(t)),
                        "a_pagar", r(Math.max(liquido, 0)), "saldo_credor", r(Math.max(-liquido, 0))));
            }
            // saldo de PIS/COFINS (Lucro Real): abate a CBS a pagar do mês
            double saldoPc = num(cfg.get("pis_cofins_saldo"));
            double usadoAntes = 0;
            for (Map.Entry<String, Object> e : usoEmp.entrySet()) if (e.getKey().compareTo(mes) < 0) usadoAntes += num(e.getValue());
            Map<String, Object> cbs = linhas.get("cbs");
            double usoMes = Math.min(num(usoEmp.get(mes)), num(cbs.get("a_pagar")));
            cbs.put("uso_pis_cofins", r(usoMes));
            cbs.put("a_pagar", r(num(cbs.get("a_pagar")) - usoMes));
            String obs;
            if (Py.truthy(a.get("teste"))) obs = "2026 é ano de teste: CBS/IBS destacados não são pagos (compensados com PIS/COFINS).";
            else if (Py.truthy(a.get("simples_das"))) obs = "IBS/CBS recolhidos dentro do DAS: não há apuração separada nem crédito nas compras.";
            else obs = "Confira com a apuração assistida da Receita/CGIBS antes de pagar.";
            empresas.add(map("empresa", emp, "regime", cfg.get("regime"), "teste", a.get("teste"),
                    "simples_das", Py.s(cfg.get("crt")).equals("1") && !Py.truthy(cfg.get("ibs_cbs_por_fora")),
                    "cobrado", a.get("cobrado"), "cbs_pct", a.get("cbs"), "ibs_pct", a.get("ibs"), "provisoria", a.get("provisoria"),
                    "cbs", linhas.get("cbs"), "ibs", linhas.get("ibs"), "notas_emitidas", d.getOrDefault("notas", 0L),
                    "notas_credito", c.getOrDefault("notas", 0L), "notas_fornecedor_simples", c.getOrDefault("simples", 0L),
                    "vedado", map("cbs", r(num(c.getOrDefault("vedado_cbs", 0.0))), "ibs", r(num(c.getOrDefault("vedado_ibs", 0.0)))),
                    "pis_cofins", map("saldo_inicial", r(saldoPc), "usado_antes", r(usadoAntes), "uso_mes", r(usoMes),
                            "disponivel", r(Math.max(saldoPc - usadoAntes - usoMes, 0))),
                    "observacao", obs));
        }
        return map("mes", mes, "empresas", empresas);
    }

    /** Grava quanto do saldo de PIS/COFINS foi usado para abater a CBS no mês (e, se vier, o saldo inicial). */
    public static Map<String, Object> salvarApuracao(Conexao con, Map<String, Object> body) {
        String emp = Py.s(body.get("empresa")).toUpperCase(), mes = F.corta(Py.s(body.get("mes")), 7);
        if (!EMPRESAS.contains(emp) || mes.length() != 7) throw new IllegalArgumentException("Informe a empresa e o mês.");
        if (body.containsKey("saldo_inicial"))
            FiscalCadastros.salvarEmpresa(con, emp, map("pis_cofins_saldo", num(body.get("saldo_inicial"))));
        if (body.containsKey("uso_pis_cofins")) {
            Map<String, Object> uso = paramsJson(con, USO_PC);
            Map<String, Object> cfg = FiscalCadastros.empresaCfg(con, emp);
            double outros = 0;
            for (Map.Entry<String, Object> e : Py.asMap(Py.or(uso.get(emp), new LinkedHashMap<>())).entrySet())
                if (!e.getKey().equals(mes)) outros += num(e.getValue());
            double valor = num(body.get("uso_pis_cofins"));
            if (valor < 0 || valor + outros > num(cfg.get("pis_cofins_saldo")) + 0.005)
                throw new IllegalArgumentException("O uso passa do saldo de PIS/COFINS informado.");
            if (!(uso.get(emp) instanceof Map<?, ?>)) uso.put(emp, new LinkedHashMap<String, Object>());
            Py.asMap(uso.get(emp)).put(mes, valor);
            Params.set(con, map(USO_PC, Json.dumps(uso, true, false)));
        }
        return map("ok", true);
    }

    // ------------------------------------------------------------------ simulador por projeto
    static double entre0e100(Object x) {
        return Math.min(Math.max(num(x), 0), 100);
    }

    /**
     * Impostos do mesmo projeto em 3 formas (estimativa para decidir, confirmar com a contabilidade):
     * A) Lumeris no DAS; B) Iluminar com NF-e do equipamento + NFS-e da instalação; C) Iluminar empreitada (construção civil,
     * redução de 50% de IBS/CBS — art. 261 da LC 214, enquadramento a confirmar). valor = preço líquido do projeto
     * (sem CBS/IBS por fora); pct_equip = % do valor que é equipamento; pct_isento = % do equipamento isento de ICMS
     * (Conv. 101/97); pct_compras = compras do projeto com CBS/IBS destacado, em % do valor (crédito no regime regular;
     * compras em R$ ainda é aceito); aliq_das_equip = DAS da venda de equipamento (Anexo I, comércio) — vazio = mesmo
     * DAS do serviço; margem = lucro do projeto antes do IR, em % — preenchida, soma IRPJ+CSLL (34%) na Iluminar, que o
     * DAS da Lumeris já inclui (26/11/2026: comparação justa entre Simples e Lucro Real).
     */
    public static Map<String, Object> simularProjeto(Conexao con, Map<String, Object> body) {
        double valor = num(body.get("valor"));
        if (valor <= 0) throw new IllegalArgumentException("Informe o valor do projeto.");
        double anoN = num(body.get("ano"));            // int(num(ano) or hoje.year)
        int ano = (int) (anoN != 0 ? anoN : LocalDate.now().getYear());
        double pe = entre0e100(body.get("pct_equip")) / 100;
        double pi = entre0e100(body.get("pct_isento")) / 100;
        Object pc = body.get("pct_compras");
        double compras = pc != null && !"".equals(pc) ? valor * entre0e100(pc) / 100 : num(body.get("compras"));
        double margem = entre0e100(body.get("margem")) / 100;
        double pIcms = num(Py.or(body.get("aliq_icms"), 18L)), pIss = num(Py.or(body.get("aliq_iss"), 5L));
        Map<String, Object> ilu = FiscalCadastros.empresaCfg(con, "ILUMINAR"), lum = FiscalCadastros.empresaCfg(con, "LUMERIS");
        Map<String, Object> aIlu = FiscalRegras.aliquotasIbsCbs(ilu, data(ano, 6, 1));
        double das = num(body.get("aliq_das"));
        if (das == 0) das = num(lum.get("nfse_p_tot_trib_sn"));
        double dasEq = num(body.get("aliq_das_equip"));
        double equip = valor * pe, serv = valor * (1 - pe);
        double icms = equip * (1 - pi) * pIcms / 100;
        List<Map<String, Object>> cen = new ArrayList<>();
        // A) Lumeris: equipamento no Anexo I (comércio) e instalação no anexo de serviço, quando o Anexo I é informado
        Map<String, Object> impL = new LinkedHashMap<>();
        List<String> obsL = new ArrayList<>();
        if (dasEq != 0) {
            impL.put("DAS do equipamento (Anexo I)", r(equip * dasEq / 100));
            impL.put("DAS da instalação", r(serv * das / 100));
            obsL.add("DAS: equipamento " + F.g(dasEq) + "% (Anexo I) e instalação " + F.g(das) + "% (Configuração fiscal da Lumeris).");
        } else {
            impL.put("DAS", r(valor * das / 100));
            obsL.add(das != 0 ? "DAS " + F.g(das) + "% sobre tudo. Informe o DAS do Anexo I para calcular o equipamento à parte."
                    : "Preencha o % total de tributos do Simples na Configuração fiscal da Lumeris.");
        }
        obsL.add("O DAS já inclui IRPJ e CSLL." + (margem != 0 ? "" : " Informe a margem para somar esses impostos na Iluminar."));
        obsL.add("Se a instalação for Anexo IV, o INSS patronal é pago fora do DAS (não está aqui).");
        obsL.add("Cliente empresa só credita o IBS/CBS que está no DAS (pouco).");
        cen.add(map("nome", "Lumeris (Simples, dentro do DAS)", "impostos", impL, "preco_cliente", r(valor), "obs", obsL));
        double reg = num(aIlu.get("ibs")) + num(aIlu.get("cbs"));
        boolean teste = Py.truthy(aIlu.get("teste"));

        Map<String, Double> partesB = new LinkedHashMap<>();
        partesB.put("ICMS", icms);
        partesB.put("ISS", serv * pIss / 100);
        cen.add(regular("Iluminar: NF-e do equipamento + NFS-e da instalação", partesB, 1.0,
                F.lista("ICMS do equipamento tributado está dentro do preço; módulos isentos pelo Conv. 101/97."), valor, margem, teste, reg, compras));
        Map<String, Double> partesC = new LinkedHashMap<>();
        partesC.put("ISS", valor * pIss / 100);
        cen.add(regular("Iluminar: empreitada (construção civil)", partesC, !teste ? 0.5 : 1.0,
                F.lista("Redução de 50% do IBS/CBS (art. 261) só se a instalação for enquadrada como construção civil — "
                                + "confirmar com a contabilidade.", "ISS sobre o total: confira se Sorocaba deixa deduzir os materiais.",
                        "Sem ICMS na saída, mas sem crédito do ICMS das compras."), valor, margem, teste, reg, compras));
        Map<String, Object> menorCarga = null, menorPreco = null;
        for (Map<String, Object> c : cen) {
            double tot = 0;
            for (Object v : Py.asMap(c.get("impostos")).values()) tot += num(v);
            c.put("total_impostos", r(tot));
            c.put("carga_pct", r(num(c.get("total_impostos")) / valor * 100));
        }
        for (Map<String, Object> c : cen) {
            if (menorCarga == null || num(c.get("total_impostos")) < num(menorCarga.get("total_impostos"))) menorCarga = c;
            if (menorPreco == null || num(c.get("preco_cliente")) < num(menorPreco.get("preco_cliente"))) menorPreco = c;
        }
        return map("ano", (long) ano, "teste", aIlu.get("teste"), "cbs_pct", aIlu.get("cbs"), "provisoria", aIlu.get("provisoria"),
                "cenarios", cen, "menor_carga", menorCarga.get("nome"), "menor_preco", menorPreco.get("nome"));
    }

    static Map<String, Object> regular(String nome, Map<String, Double> partes, double redutor, List<String> obs, double valor, double margem,
                                       boolean teste, double reg, double compras) {
        Map<String, Object> imp = new LinkedHashMap<>();
        for (Map.Entry<String, Double> e : partes.entrySet()) if (e.getValue() != 0) imp.put(e.getKey(), r(e.getValue()));
        if (margem != 0)                 // Lucro Real: 15% IRPJ + 10% adicional + 9% CSLL sobre o lucro (estimativa)
            imp.put("IRPJ+CSLL (34% do lucro)", r(valor * margem * 0.34));
        double cbsIbs;
        if (teste) {
            imp.put("PIS/COFINS", r(valor * 9.25 / 100));
            cbsIbs = 0.0;
        } else {
            double base = valor - partes.getOrDefault("ICMS", 0.0) - partes.getOrDefault("ISS", 0.0);
            cbsIbs = base * reg / 100 * redutor;
            double cred = compras * reg / 100;
            imp.put("CBS+IBS (por fora)", r(cbsIbs));
            if (cred != 0) imp.put("Crédito das compras", r(-cred));
        }
        List<String> o = new ArrayList<>(obs);
        if (!teste) o.add("CBS/IBS por fora: custo real para pessoa física; empresa do regime regular recupera como crédito.");
        return map("nome", nome, "impostos", imp, "preco_cliente", r(valor + cbsIbs), "obs", o);
    }

    // ------------------------------------------------------------------ agenda da reforma
    /** Prazos da reforma que pedem ação, com a situação de cada um no sistema. */
    public static List<Map<String, Object>> agendaReforma(Conexao con, LocalDate hoje0) {
        LocalDate hoje = hoje0 == null ? LocalDate.now() : hoje0;
        Map<String, Object> ilu = FiscalCadastros.empresaCfg(con, "ILUMINAR"), lum = FiscalCadastros.empresaCfg(con, "LUMERIS");
        Object cbs27 = ilu.get("cbs_pct_2027");
        boolean cbs27Vazio = cbs27 == null || "".equals(cbs27);
        Object[][] itens = {
                {LocalDate.of(2026, 12, 15), "Senado fixa a alíquota da CBS de 2027", "ILUMINAR",
                        cbs27Vazio ? "Informe em Configuração fiscal › Reforma tributária (hoje: provisória 11,2%)."
                                : "Informada: " + F.g(num(cbs27)) + "%.", !cbs27Vazio},
                {LocalDate.of(2026, 12, 31), "Fechar e escriturar os créditos de PIS/COFINS de 2026 (EFD-Contribuições)", "ILUMINAR",
                        "Depois informe o saldo credor em Apuração IBS/CBS (abate a CBS a pagar).", num(ilu.get("pis_cofins_saldo")) > 0},
                {LocalDate.of(2027, 1, 1), "PIS/COFINS acabam; CBS e IBS passam a ser cobrados (regime regular)", "ILUMINAR",
                        "O sistema já calcula e emite assim a partir desta data.", true},
                {LocalDate.of(2027, 1, 4), "NF-e do Simples com o grupo IBS/CBS (alíquotas efetivas do DAS)", "LUMERIS",
                        num(lum.get("sn_p_cbs")) <= 0 ? "Preencha as alíquotas de CBS e IBS do DAS em Configuração fiscal › Reforma tributária."
                                : "Alíquotas do DAS preenchidas — atualize quando mudar a faixa.", num(lum.get("sn_p_cbs")) > 0},
                {LocalDate.of(2027, 3, 31), "Opção do Simples pelo IBS/CBS por fora do DAS (2º semestre/2027)", "LUMERIS",
                        "Com ~80% de clientes pessoa física, a recomendação é continuar no DAS. A opção é feita no Portal do Simples.",
                        !Py.truthy(lum.get("ibs_cbs_por_fora"))},
                {LocalDate.of(2029, 1, 1), "IBS começa a subir e ICMS/ISS a cair (90% em 2029)", "",
                        "O sistema precisará das novas alíquotas do IBS (ainda não publicadas).", false},
        };
        List<Map<String, Object>> out = new ArrayList<>();
        for (Object[] i : itens) {
            LocalDate data = (LocalDate) i[0];
            boolean ok = (Boolean) i[4];
            long dias = ChronoUnit.DAYS.between(hoje, data);
            String situacao = ok ? "feito" : dias < 0 ? "vencido" : dias <= 30 ? "urgente" : "a fazer";
            out.add(map("data", data.toString(), "titulo", i[1], "empresa", i[2], "acao", i[3], "ok", ok, "dias", dias, "situacao", situacao));
        }
        return out;
    }
}
