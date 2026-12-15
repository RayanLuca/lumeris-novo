package br.com.lumeris.erp.pessoas;

import br.com.lumeris.erp.base.Json;
import br.com.lumeris.erp.base.Py;
import java.math.BigDecimal;
import java.math.MathContext;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * pessoas_base.py: tipos e áreas de funcionário, situações de presença, linhas da DRE de cada verba, feriados padrão,
 * campos do cadastro e os ajudantes de datas e da folha (regras da jornada, INSS e IRRF de 2026). Porte fiel: nenhuma
 * conta mudou.
 */
public final class PessoasBase {
    private PessoasBase() {}

    public static final List<String> TIPOS = java.util.Arrays.asList("CLT", "COOPERADO", "ESTAGIARIO", "TERCEIRIZADO");
    public static final List<String> AREAS = java.util.Arrays.asList("OBRA", "ADM", "COMERCIAL");
    public static final Map<String, Object> SITUACOES = Py.map("P", "Presente", "M", "Meio período", "F", "Falta", "A", "Atestado",
            "FE", "Férias", "FO", "Folga");
    /** situações em que a pessoa trabalhou (contam horas, VT e custo na obra) */
    public static final Set<String> TRABALHO = new java.util.HashSet<>(java.util.Arrays.asList("P", "M"));
    public static final String ESCRITORIO = "escritorio";

    /** linha da DRE do salário/pagamento por tipo e área (chave "TIPO|AREA") */
    public static final Map<String, Integer> COD_SALARIO = Map.of("CLT|OBRA", 26, "CLT|ADM", 34, "CLT|COMERCIAL", 30,
            "COOPERADO|OBRA", 25, "COOPERADO|ADM", 42, "COOPERADO|COMERCIAL", 30);
    public static final int COD_ESTAGIO = 46, COD_BENEFICIOS = 43, COD_FGTS = 44, COD_INSS = 45, COD_TAXA_COOP = 42;

    public static int codSalario(String tipo, String area, int padrao) {
        return COD_SALARIO.getOrDefault(tipo + "|" + area, padrao);
    }

    public static final String[][] FERIADOS_PADRAO = {
            {"2026-01-01", "Confraternização Universal"}, {"2026-02-16", "Carnaval"}, {"2026-02-17", "Carnaval"},
            {"2026-04-03", "Sexta-feira Santa"}, {"2026-04-21", "Tiradentes"}, {"2026-05-01", "Dia do Trabalho"},
            {"2026-06-04", "Corpus Christi"}, {"2026-08-15", "Aniversário de Sorocaba / N. Sra. da Ponte"},
            {"2026-09-07", "Independência"}, {"2026-10-12", "Nossa Senhora Aparecida"}, {"2026-11-02", "Finados"},
            {"2026-11-15", "Proclamação da República"}, {"2026-11-20", "Consciência Negra"}, {"2026-12-25", "Natal"},
            {"2027-01-01", "Confraternização Universal"}, {"2027-02-08", "Carnaval"}, {"2027-02-09", "Carnaval"},
            {"2027-03-26", "Sexta-feira Santa"}, {"2027-04-21", "Tiradentes"}, {"2027-05-01", "Dia do Trabalho"},
            {"2027-05-27", "Corpus Christi"}, {"2027-08-15", "Aniversário de Sorocaba / N. Sra. da Ponte"},
            {"2027-09-07", "Independência"}, {"2027-10-12", "Nossa Senhora Aparecida"}, {"2027-11-02", "Finados"},
            {"2027-11-15", "Proclamação da República"}, {"2027-11-20", "Consciência Negra"}, {"2027-12-25", "Natal"},
    };

    /** _r2: round(v + 0.0, 2) */
    public static double r2(double v) {
        return Py.round(v + 0.0, 2);
    }

    // ------------------------------------------------------------------ cadastros
    /** campo -> tipo ("str", "data", "float", "int"), na ordem do Python */
    public static final Map<String, String> CAMPOS_FUNC = new LinkedHashMap<>();

    static {
        String[][] c = {{"nome", "str"}, {"funcao", "str"}, {"tipo", "str"}, {"area", "str"}, {"empresa", "str"}, {"admissao", "data"},
                {"desligamento", "data"}, {"ativo", "int"}, {"ordem", "int"}, {"remuneracao_base", "str"}, {"salario", "float"},
                {"vt_dia", "float"}, {"flash_valor", "float"}, {"flash_base", "str"}, {"adiantamento_pct", "float"},
                {"taxa_coop_pct", "float"}, {"outros_beneficios", "float"}, {"obs", "str"}, {"diaria_obra", "float"},
                {"va_mensal", "float"}, {"cpf", "str"}, {"nascimento", "data"}, {"telefone", "str"}, {"cnh_categoria", "str"},
                {"contato_emergencia", "str"}, {"rg", "str"}, {"endereco", "str"}, {"pis", "str"}, {"banco_pix", "str"},
                {"escolaridade", "str"}, {"dependentes", "str"}, {"tam_camiseta", "str"}, {"tam_calca", "str"}, {"tam_botina", "str"},
                {"cep", "str"}};
        for (String[] x : c) CAMPOS_FUNC.put(x[0], x[1]);
    }

    // ------------------------------------------------------------------ calendário
    /** weekday() do Python: segunda = 0 … domingo = 6 */
    public static int wd(LocalDate d) {
        return d.getDayOfWeek().getValue() - 1;
    }

    public static int diasNoMes(int ano, int mes) {
        return LocalDate.of(ano, mes, 1).lengthOfMonth();
    }

    public static List<LocalDate> dias(int ano, int mes) {
        List<LocalDate> out = new ArrayList<>();
        for (int d = 1; d <= diasNoMes(ano, mes); d++) out.add(LocalDate.of(ano, mes, d));
        return out;
    }

    public static boolean vinculado(Map<String, Object> f, LocalDate d) {
        LocalDate a = Py.parseDate(f.get("admissao")), s = Py.parseDate(f.get("desligamento"));
        return (a == null || !d.isBefore(a)) && (s == null || !d.isAfter(s));
    }

    /** desligado: inativo no cadastro ou com data de desligamento até `ate`. */
    public static boolean desligado(Map<String, Object> f, LocalDate ate) {
        LocalDate s = Py.parseDate(f.get("desligamento"));
        return !Py.truthy(f.get("ativo")) || (s != null && !s.isAfter(ate));
    }

    public static boolean noMes(Map<String, Object> f, int ano, int mes) {
        for (LocalDate d : dias(ano, mes)) if (vinculado(f, d)) return true;
        return false;
    }

    public static int[] prox(int ano, int mes) {
        return mes == 12 ? new int[]{ano + 1, 1} : new int[]{ano, mes + 1};
    }

    public static String mm(int x) {
        return String.format("%02d", x);
    }

    // ------------------------------------------------------------------ regras da folha
    /** INSS do empregado 2026 (progressivo) */
    public static final List<double[]> INSS_FAIXAS_2026 = List.of(new double[]{1621.00, 7.5}, new double[]{2902.84, 9.0},
            new double[]{4354.27, 12.0}, new double[]{8475.55, 14.0});

    /** Jornada e adicionais (Parâmetros › Regras da folha). Vira o mesmo dicionário do Python no JSON (mapa()). */
    public static final class Regras {
        public double jornada, meio, horasMes, adicional, adicionalClt, adicional100, vtDesconto, contribuicao, toleranciaAtraso;
        public List<double[]> inssFaixas;

        public Map<String, Object> mapa() {
            List<Object> fx = new ArrayList<>();
            for (double[] x : inssFaixas) fx.add(List.of(x[0], x[1]));
            return Py.map("jornada", jornada, "meio", meio, "horas_mes", horasMes, "adicional", adicional, "adicional_clt", adicionalClt,
                    "adicional_100", adicional100, "vt_desconto", vtDesconto, "contribuicao", contribuicao, "inss_faixas", fx,
                    "tolerancia_atraso", toleranciaAtraso);
        }
    }

    private static boolean vazio(Map<String, Object> p, String k) {
        Object v = p.get(k);
        return v == null || "".equals(v);
    }

    public static Regras regras(Map<String, Object> p) {
        List<double[]> faixas;
        try {
            faixas = new ArrayList<>();
            Object o = Json.ler(Py.truthy(p.get("folha_inss_faixas")) ? Py.str(p.get("folha_inss_faixas")) : "[]");
            if (!(o instanceof List<?> l)) throw new IllegalArgumentException("faixas");
            for (Object x : l) {
                if (!(x instanceof List<?> par) || par.size() != 2) throw new IllegalArgumentException("faixas");
                faixas.add(new double[]{Py.toFloat(par.get(0)), Py.toFloat(par.get(1))});
            }
            if (faixas.isEmpty()) faixas = INSS_FAIXAS_2026;
        } catch (RuntimeException e) {
            faixas = INSS_FAIXAS_2026;
        }
        Regras r = new Regras();
        double ad = Py.num(p.get("folha_adicional_extra_pct"));
        ad = (ad != 0 ? ad : 50.0) / 100;
        r.adicional = ad;
        r.adicionalClt = !vazio(p, "folha_adicional_extra_clt_pct") ? Py.num(p.get("folha_adicional_extra_clt_pct")) / 100 : ad;
        double j = Py.num(p.get("folha_jornada_horas"));
        r.jornada = j != 0 ? j : 8.0;
        double m = Py.num(p.get("folha_meio_periodo_horas"));
        r.meio = m != 0 ? m : 4.0;
        double hm = Py.num(p.get("folha_horas_mes"));
        r.horasMes = hm != 0 ? hm : 220.0;
        double a100 = Py.num(p.get("folha_adicional_domingo_pct"));
        r.adicional100 = (a100 != 0 ? a100 : 100.0) / 100;
        r.vtDesconto = (!vazio(p, "folha_vt_desconto_pct") ? Py.num(p.get("folha_vt_desconto_pct")) : 6.0) / 100;
        r.contribuicao = (!vazio(p, "folha_contribuicao_pct") ? Py.num(p.get("folha_contribuicao_pct")) : 1.0) / 100;
        r.inssFaixas = faixas;
        r.toleranciaAtraso = !vazio(p, "folha_tolerancia_atraso_min") ? Py.num(p.get("folha_tolerancia_atraso_min")) : 10.0;
        return r;
    }

    /** Horas descontadas de um dia pelo atraso/saída antecipada (minutos), já com a tolerância. */
    public static double atrasoHoras(Object minutos, Regras rg) {
        double m = Py.num(minutos);
        return m <= rg.toleranciaAtraso ? 0.0 : Py.round(m / 60, 4);
    }

    /** INSS do empregado pela tabela progressiva; cada faixa com os centavos truncados, como a contabilidade. */
    public static double inssEmpregado(double base, List<double[]> faixas) {
        double total = 0.0, ant = 0.0;
        for (double[] fx : faixas == null || faixas.isEmpty() ? INSS_FAIXAS_2026 : faixas) {
            if (base <= ant) break;
            total += Math.floor(Py.round((Math.min(base, fx[0]) - ant) * fx[1], 6)) / 100;
            ant = fx[0];
        }
        return Py.round(total, 2);
    }

    /** IRRF 2026 (Lei 15.270/2025): limite (null = sem limite), alíquota, dedução */
    static final double[][] IRRF_FAIXAS_2026 = {{2428.80, 0.0, 0.0}, {2826.65, 7.5, 182.16}, {3751.05, 15.0, 394.16},
            {4664.68, 22.5, 675.49}, {Double.NaN, 27.5, 908.73}};
    static final double IRRF_DEPENDENTE = 189.59, IRRF_SIMPLIFICADO = 607.20;

    public static double irrfMensal(Object rendimentoObj, Object inss) {
        return irrfMensal(rendimentoObj, inss, 0, 0.0);
    }

    public static double irrfMensal(Object rendimentoObj, Object inss, long dependentes, double pensao) {
        double rendimento = Math.max(Py.num(rendimentoObj), 0.0);
        double deducoes = Math.max(Py.num(inss) + IRRF_DEPENDENTE * dependentes + Py.num(pensao), IRRF_SIMPLIFICADO);
        double base = Math.max(rendimento - deducoes, 0.0);
        double imposto = 0.0;
        for (double[] fx : IRRF_FAIXAS_2026) {
            if (Double.isNaN(fx[0]) || base <= fx[0]) {
                imposto = Math.max(base * fx[1] / 100 - fx[2], 0.0);
                break;
            }
        }
        double reducao;
        if (rendimento <= 5000.0) reducao = imposto;
        else if (rendimento <= 7350.0) reducao = Math.max(978.62 - 0.133145 * rendimento, 0.0);
        else reducao = 0.0;
        return Py.round(Math.max(imposto - Math.min(reducao, imposto), 0.0), 2);
    }

    // ------------------------------------------------------------------ ajudantes de Python
    /** f"{x:g}" do Python (6 algarismos significativos, sem zeros à direita). */
    public static String fmtG(double x) {
        if (x == Math.rint(x) && Math.abs(x) < 1e6) return String.valueOf((long) x);
        BigDecimal b = new BigDecimal(x).round(new MathContext(6, RoundingMode.HALF_EVEN)).stripTrailingZeros();
        int exp = b.precision() - b.scale() - 1;
        if (exp >= -4 && exp < 6) return b.toPlainString();
        return Py.repr(b.doubleValue());
    }

    /** Valor que vem do banco/JSON como dicionário (Map). */
    @SuppressWarnings("unchecked")
    static Map<String, Object> m(Object x) {
        return (Map<String, Object>) x;
    }

    static double n(Map<String, ?> m, String k) {
        return Py.num(m.get(k));
    }

    static long i(Map<String, ?> m, String k) {
        Object v = m.get(k);
        return v == null ? 0 : Py.toInt(v);
    }

    /** dict.get(k, padrao) numérico */
    static double nd(Map<String, ?> m, String k, double padrao) {
        return m.containsKey(k) ? Py.num(m.get(k)) : padrao;
    }

    /** str(x or "").strip() or None */
    static String txt(Object x) {
        String s = Py.s(x).strip();
        return s.isEmpty() ? null : s;
    }

    static String br(LocalDate d) {
        return String.format("%02d/%02d/%04d", d.getDayOfMonth(), d.getMonthValue(), d.getYear());
    }

    /** str.isdigit() de texto comum */
    static boolean digitos(String s) {
        if (s == null || s.isEmpty()) return false;
        for (int k = 0; k < s.length(); k++) if (!Character.isDigit(s.charAt(k))) return false;
        return true;
    }
}
