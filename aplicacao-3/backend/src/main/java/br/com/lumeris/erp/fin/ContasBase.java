package br.com.lumeris.erp.fin;

import br.com.lumeris.erp.base.Py;
import java.text.Normalizer;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** Contas a pagar e a receber – peças comuns (contas_base.py). */
public final class ContasBase {
    private ContasBase() {}

    public static final List<String> FORMAS = List.of("PIX", "Boleto", "Cartão de crédito", "Financiamento", "Transferência / TED", "Dinheiro",
            "Cheque", "Outra");
    public static final List<String> BANCOS = List.of("Inter Iluminar", "Inter Lumeris", "Santander Ilu", "Santander Lum");
    public static final List<String> ORIGENS = List.of("instalacao", "manutencao", "continua", "seguros", "lancamento", "custo");
    public static final List<String> ORIGENS_PROJETO = List.of("instalacao", "manutencao", "continua", "seguros");
    public static final Set<Integer> CODIGOS_RECEITA = Set.of(1, 2, 3, 4, 5, 6, 49, 52, 53, 54, 55, 68);
    public static final List<String> FP_ORIGENS = List.of("instalacao", "manutencao", "seguros");

    public static final Map<String, Integer> CATEGORIA_CODIGO = Map.ofEntries(Map.entry("KIT Fotovoltaico", 14),
            Map.entry("Materiais Aplicados na Prestação de Serviços", 15), Map.entry("Fretes pagos", 19),
            Map.entry("Honorários - Instaladores Terceirizados", 20), Map.entry("CREA / ART / Taxas Técnicas", 21),
            Map.entry("Comissões de Vendedores", 28), Map.entry("Marketing e Publicidade", 29), Map.entry("ISS sobre Faturamento", 9),
            Map.entry("Aluguel", 36), Map.entry("Energia Elétrica", 37), Map.entry("Telefonia e Internet", 37), Map.entry("Telefonia Móvel", 37),
            Map.entry("Seguros de Veículos", 40), Map.entry("Materiais de Escritório", 41), Map.entry("Água e Saneamento", 48),
            Map.entry("Tarifas Bancárias", 57));

    /** (lista ordenada, nomes): entrada(s) primeiro, depois parcelas, pela data. */
    public record Rotulos(List<Map<String, Object>> ordem, List<String> nomes) {}

    public static Rotulos rotulos(List<Map<String, Object>> lista) {
        List<Map<String, Object>> ord = new ArrayList<>(lista);
        ord.sort(Comparator.comparing((Map<String, Object> x) -> "entrada".equals(x.get("tipo")) ? 0 : 1)
                .thenComparing(x -> Py.truthy(x.get("data_prevista")) ? Py.str(x.get("data_prevista")) : "9999")
                .thenComparing(x -> Py.toInt(x.get("n"))));
        List<Map<String, Object>> ents = new ArrayList<>(), parc = new ArrayList<>();
        for (Map<String, Object> x : ord) ("entrada".equals(x.get("tipo")) ? ents : parc).add(x);
        List<String> nomes = new ArrayList<>();
        for (int i = 1; i <= ents.size(); i++) nomes.add(ents.size() == 1 ? "entrada" : "entrada " + i + "/" + ents.size());
        for (int i = 1; i <= parc.size(); i++) nomes.add("parcela " + i + "/" + parc.size());
        List<Map<String, Object>> out = new ArrayList<>(ents);
        out.addAll(parc);
        return new Rotulos(out, nomes);
    }

    public static String dataOk(Object v, String nome) {
        if (v == null || "".equals(v)) return null;
        LocalDate d = Py.parseDate(v);
        if (d == null) throw new IllegalArgumentException(nome + " inválida.");
        return d.toString();
    }

    public static LocalDate addMeses(LocalDate d, int k) {
        return Vigencia.maisMeses(d, k);
    }

    public static LocalDate custoVencimento(Map<String, Object> r) {
        LocalDate v = Py.parseDate(r.get("vencimento"));
        if (v != null) return v;
        int dia;
        try {
            dia = (int) Py.toFloat(Py.s(r.get("dia")).strip());
        } catch (RuntimeException e) {
            return null;
        }
        try {
            int a = (int) Py.toInt(Py.or(r.get("ano"), 0L)), m = (int) Py.toInt(Py.or(r.get("mes"), 0L));
            int ult = LocalDate.of(a, m, 1).lengthOfMonth();
            return LocalDate.of(a, m, Math.min(Math.max(dia, 1), ult));
        } catch (RuntimeException e) {
            return null;
        }
    }

    public static String norm(Object s) {
        String t = Normalizer.normalize(Py.s(s), Normalizer.Form.NFKD).replaceAll("[^\\x00-\\x7F]", "");
        return String.join(" ", t.toLowerCase().strip().split("\\s+")).strip();
    }

    public static String brlTxt(double v) {
        return Py.brl(v);
    }
}
