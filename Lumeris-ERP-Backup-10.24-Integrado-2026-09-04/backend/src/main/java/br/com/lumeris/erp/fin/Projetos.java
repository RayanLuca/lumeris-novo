package br.com.lumeris.erp.fin;

import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.comercial.ComercialRegras;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Cálculos linha a linha das abas de projetos (projetos.py: mesmas regras das planilhas). */
public final class Projetos {
    private Projetos() {}

    public static String empresaDe(Map<String, Object> r, Map<String, Object> p, String tab) {
        String chave = "continua".equals(tab) || "seguros".equals(tab) ? "empresa_padrao_abas" : "empresa_conta_azul";
        return Py.normEmpresa(r.get("empresa"), Py.normEmpresa(Py.or(p.get(chave), p.get("empresa_conta_azul"))));
    }

    public static boolean simples(Map<String, Object> r, Map<String, Object> p, String tab) {
        Object s = p.get("_simples");
        return s instanceof List<?> l && l.contains(empresaDe(r, p, tab));
    }

    public static boolean nfEmitida(String tab, Map<String, Object> r) {
        String s = Py.s(r.get("status_nf")).strip().toUpperCase();
        if (tab.equals("continua")) return !(s.startsWith("NÃO") || s.startsWith("NAO"));
        return s.equals("EMITIDA");
    }

    public static double baseNf(String tab, Map<String, Object> r) {
        if (tab.equals("instalacao")) return valorNfInstalacao(r);
        if (tab.equals("manutencao")) {
            Double v = Py.numOrNone(r.get("valor_nf"));
            return v == null ? Py.num(r.get("venda_valor")) : v;
        }
        return Py.num(tab.equals("seguros") ? r.get("valor") : r.get("venda_valor"));
    }

    /** Chave de _notas (impostos reais das notas por projeto): "tab:id". */
    public static String chaveNotas(String tab, long id) {
        return tab + ":" + id;
    }

    public static Map<String, Object> impostos(String tab, Map<String, Object> r, Map<String, Object> p, boolean projeto) {
        boolean smp = simples(r, p, tab);
        Map<String, Object> pis = p.get("_pis") instanceof Map<?, ?> m ? Py.asMap(m) : Map.of();
        double aliqVenda = Py.num(pis.get(empresaDe(r, p, tab)));
        Object idv = r.get("id");
        Map<String, Object> reais = null;
        if (idv != null && !"".equals(idv) && p.get("_notas") instanceof Map<?, ?> notas) {
            Object x = notas.get(chaveNotas(tab, (long) Py.num(idv)));
            if (x instanceof Map<?, ?> xm && !xm.isEmpty()) reais = Py.asMap(xm);
        }
        if (reais != null) {
            double base = Py.num(reais.get("base"));
            return Py.map("base", reais.get("base"), "emitida", true, "simulado", false, "simples", smp, "fonte", "notas",
                    "iss", smp ? 0.0 : reais.get("iss"), "icms", smp ? 0.0 : reais.get("icms"),
                    "ibs", reais.get("ibs"), "cbs", reais.get("cbs"), "venda", base * aliqVenda,
                    "nfse", reais.get("nfse"), "nfe", reais.get("nfe"),
                    "notas", new ArrayList<>(Py.asList(Py.or(reais.get("notas"), List.of()))));
        }
        boolean emitida = nfEmitida(tab, r);
        String sim = Py.s(r.get("simular_impostos"));
        boolean simulado = projeto && !emitida && (sim.equals("1") || sim.equals("1.0") || sim.equals("True")
                || Long.valueOf(1).equals(r.get("simular_impostos")));
        boolean tributa = emitida || simulado;
        if (tab.equals("continua") && !Py.s(r.get("status")).strip().toUpperCase().equals("PAGO")) tributa = false;
        double base = tributa ? baseNf(tab, r) : 0.0;
        return Py.map("base", base, "emitida", emitida, "simulado", simulado && tributa, "simples", smp, "fonte", "cadastro",
                "iss", smp || tab.equals("seguros") ? 0.0 : base * Py.num(p.get("iss_aliquota")), "icms", 0.0, "ibs", 0.0, "cbs", 0.0,
                "venda", base * aliqVenda);
    }

    static Map<String, Object> oficial(double venda, double lucroPlanilha, double pis, Map<String, Object> p, String vazio) {
        double res = lucroPlanilha - pis;
        Double margem = Py.safeDiv(res, venda);
        String alerta;
        if (margem == null) alerta = "";
        else alerta = Py.round(margem, 6) < Py.round(Py.num(p.get("margem_minima")), 6) ? "NEGATIVO" : (vazio.isEmpty() ? "" : "OK");
        return Py.map("pis_cofins", Py.round(pis, 2), "resultado", Py.round(res, 2), "margem", margem,
                "margem_planilha", Py.safeDiv(lucroPlanilha, venda), "alerta", alerta);
    }

    public static double instalacaoEfetiva(Map<String, Object> r, Map<String, Object> p) {
        Double manual = Py.numOrNone(r.get("instalacao"));
        if (manual != null) return manual;
        double mod = Py.num(r.get("modulos"));
        if (mod <= 0) return 0.0;
        String eq = Py.s(r.get("equipe"));
        if (eq.toLowerCase().startsWith("terc")) return mod * Py.num(p.get("valor_modulo_terceirizado"));
        if (eq.strip().toLowerCase().startsWith("mist")) return 0.0;
        if (Py.num(r.get("mao_obra")) > 0) return 0.0;
        return mod * Py.num(p.get("custo_interno_modulo"));
    }

    public static final Map<String, String> DATA_VENDA = Map.of("instalacao", "inicio", "manutencao", "data", "preventiva", "vig_inicio",
            "continua", "vencimento", "seguros", "data");

    @SuppressWarnings("unchecked")
    public static double comissaoEfetiva(Map<String, Object> r, Map<String, Object> p, String tab, Object dataVenda, Double base) {
        Double manual = tab.equals("instalacao") ? Py.numOrNone(r.get("comissao")) : null;
        if (manual != null) return manual;
        if (dataVenda == null) {
            dataVenda = Py.or(r.get(DATA_VENDA.getOrDefault(tab, "inicio")), tab.equals("preventiva") ? r.get("primeiro_vencimento") : null);
            if (!Py.truthy(dataVenda)) dataVenda = null;
        }
        List<Map<String, Object>> regras = p.get("_regras_com") instanceof List<?> l ? (List<Map<String, Object>>) l : List.of();
        double taxa = ComercialRegras.aliquota(regras, p, r.get("vendedor"), dataVenda, tab);
        return (base == null ? Py.num(r.get("venda_valor")) : base) * taxa;
    }

    public static double comissaoEfetiva(Map<String, Object> r, Map<String, Object> p) {
        return comissaoEfetiva(r, p, "instalacao", null, null);
    }

    public static double valorNfInstalacao(Map<String, Object> r) {
        Double manual = Py.numOrNone(r.get("valor_nf"));
        if (manual != null) return manual;
        return Math.max(Py.num(r.get("venda_valor")) - Py.num(r.get("compra_kit")), 0.0);
    }

    public static double recebidoBase(String tab, Map<String, Object> r) {
        double base = Py.num(r.get("entrada")) + Py.num(r.get("final"));
        if (tab.equals("instalacao")) base = Math.max(base, Py.num(r.get("total_recebido_planilha")));
        return base + Py.num(r.get("recebido_contas"));
    }

    public static Map<String, Object> calcInstalacao(Map<String, Object> r, Map<String, Object> p) {
        double venda = Py.num(r.get("venda_valor"));
        Map<String, Object> imp = impostos("instalacao", r, p, true);
        double iss = Py.num(imp.get("iss"));
        double inst = instalacaoEfetiva(r, p);
        double comissao = comissaoEfetiva(r, p);
        double custoBruto = Py.num(r.get("compra_kit")) + inst + Py.num(r.get("material")) + Py.num(r.get("material_externo")) + Py.num(r.get("art"))
                + iss + comissao + Py.num(r.get("mao_obra")) + Py.num(r.get("bonificacao"));
        double custoTotal = custoBruto - Py.num(r.get("repasse_valor"));
        double lucro = venda - custoTotal;
        Map<String, Object> out = Py.map("valor_nf_calc", Py.round(valorNfInstalacao(r), 2), "iss", Py.round(iss, 2),
                "instalacao_calc", Py.round(inst, 2), "comissao_calc", Py.round(comissao, 2), "custo_total", Py.round(custoTotal, 2),
                "lucro", Py.round(lucro, 2), "pct_custo", Py.safeDiv(custoTotal, venda));
        out.putAll(oficial(venda, lucro, Py.num(imp.get("venda")), p, ""));
        out.put("impostos_simulados", imp.get("simulado"));
        out.put("base_impostos", Py.round(Py.num(imp.get("base")), 2));
        out.put("total_recebido", Py.round(recebidoBase("instalacao", r), 2));
        out.put("a_receber", Py.round(venda - recebidoBase("instalacao", r), 2));
        return out;
    }

    public static Map<String, Object> calcManutencao(Map<String, Object> r, Map<String, Object> p) {
        double venda = Py.num(r.get("venda_valor"));
        Double valorNf = Py.numOrNone(r.get("valor_nf"));
        if (valorNf == null) valorNf = venda;
        Map<String, Object> imp = impostos("manutencao", r, p, true);
        double imposto = Py.num(imp.get("iss"));
        double total = recebidoBase("manutencao", r);
        double custo = Py.num(r.get("instalacao")) + imposto + Py.num(r.get("material")) + Py.num(r.get("material_externo")) + Py.num(r.get("art"))
                + Py.num(r.get("mao_obra"));
        double lucro = total - custo;
        Map<String, Object> of = oficial(venda, venda - custo, Py.num(imp.get("venda")), p, "OK");
        of.put("margem_planilha", Py.safeDiv(lucro, total));
        of.put("impostos_simulados", imp.get("simulado"));
        of.put("base_impostos", Py.round(Py.num(imp.get("base")), 2));
        Map<String, Object> out = Py.map("valor_nf_calc", Py.round(valorNf, 2), "imposto", Py.round(imposto, 2), "total", Py.round(total, 2),
                "custo_total", Py.round(custo, 2), "lucro", Py.round(lucro, 2), "pct_custo", Py.safeDiv(custo, total));
        out.putAll(of);
        out.put("a_receber", Py.round(venda - total, 2));
        return out;
    }

    public static Map<String, Object> calcContinua(Map<String, Object> r, Map<String, Object> p) {
        double venda = Py.num(r.get("venda_valor"));
        boolean pago = Py.s(r.get("status")).strip().toUpperCase().equals("PAGO");
        Map<String, Object> imp = impostos("continua", r, p, true);
        double imposto = Py.num(imp.get("iss"));
        double custo = Py.num(r.get("instalacao")) + imposto + Py.num(r.get("material")) + Py.num(r.get("material_externo")) + Py.num(r.get("art"));
        if (!pago || venda == 0) {
            return Py.map("imposto", Py.round(imposto, 2), "custo_total", Py.round(custo, 2), "lucro", null, "pct_custo", null, "margem", null,
                    "alerta", "", "pis_cofins", null, "resultado", null, "margem_planilha", null);
        }
        double lucro = venda - custo;
        Map<String, Object> out = Py.map("imposto", Py.round(imposto, 2), "custo_total", Py.round(custo, 2), "lucro", Py.round(lucro, 2),
                "pct_custo", Py.safeDiv(custo, venda));
        out.putAll(oficial(venda, lucro, Py.num(imp.get("venda")), p, "OK"));
        return out;
    }

    public static Map<String, Object> calcSeguros(Map<String, Object> r, Map<String, Object> p) {
        double recebido = Py.num(r.get("recebido")) + Py.num(r.get("recebido_contas"));
        double custo = Py.num(r.get("seguradora"));
        double lucro = recebido - custo;
        return Py.map("total_recebido", Py.round(recebido, 2), "a_receber", Py.round(Py.num(r.get("valor")) - recebido, 2),
                "custo_total", Py.round(custo, 2), "lucro", Py.round(lucro, 2), "pct_custo", Py.safeDiv(custo, recebido),
                "margem", Py.safeDiv(lucro, recebido));
    }

    public interface Calc {
        Map<String, Object> calc(Map<String, Object> r, Map<String, Object> p);
    }

    public static final Map<String, Calc> CALCULADORES = new LinkedHashMap<>();

    static {
        CALCULADORES.put("instalacao", Projetos::calcInstalacao);
        CALCULADORES.put("manutencao", Projetos::calcManutencao);
        CALCULADORES.put("continua", Projetos::calcContinua);
        CALCULADORES.put("seguros", Projetos::calcSeguros);
    }
}
