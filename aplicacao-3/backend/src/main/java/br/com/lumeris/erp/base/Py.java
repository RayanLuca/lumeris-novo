package br.com.lumeris.erp.base;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Funções de apoio com o MESMO comportamento do Python do Financeiro (util.py e as conversões que o Python faz sozinho).
 * As regras de negócio foram escritas em Python: arredondamento, conversão de texto em número e "verdadeiro/falso"
 * precisam dar exatamente o mesmo resultado aqui, senão DRE, folha e impostos mudam de centavo.
 */
public final class Py {
    private Py() {}

    public static final String[] EMPRESAS = {"ILUMINAR", "LUMERIS"};
    public static final String[] MESES = {"Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"};
    public static final String[] MESES_LONGOS = {"Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto",
            "Setembro", "Outubro", "Novembro", "Dezembro"};

    // ------------------------------------------------------------------ números
    /** util.num: converte para double; vazio/inválido/infinito vira 0. Vírgula vale como ponto. */
    public static double num(Object x) {
        Double v = numOrNoneComVirgula(x);
        return v == null ? 0.0 : v;
    }

    private static Double numOrNoneComVirgula(Object x) {
        if (x == null) return null;
        if (x instanceof String s && s.isEmpty()) return null;
        Double v;
        if (x instanceof Boolean b) v = b ? 1.0 : 0.0;
        else if (x instanceof Number n) v = n.doubleValue();
        else v = pyFloat(String.valueOf(x).replace(",", "."));
        if (v == null || v.isNaN() || v.isInfinite()) return null;
        return v;
    }

    /** util.num_or_none: None para vazio/inválido/infinito (sem trocar vírgula por ponto, como no Python). */
    public static Double numOrNone(Object x) {
        if (x == null) return null;
        if (x instanceof String s && s.isEmpty()) return null;
        Double v;
        if (x instanceof Boolean b) v = b ? 1.0 : 0.0;
        else if (x instanceof Number n) v = n.doubleValue();
        else v = pyFloat(String.valueOf(x));
        if (v == null || v.isNaN() || v.isInfinite()) return null;
        return v;
    }

    private static final Pattern FLOAT_PY = Pattern.compile(
            "[+-]?((\\d(_?\\d)*)?\\.?\\d(_?\\d)*([eE][+-]?\\d(_?\\d)*)?|\\d(_?\\d)*\\.|inf|infinity|nan)", Pattern.CASE_INSENSITIVE);

    /** float(texto) do Python: aceita espaços nas pontas, "1_000", "inf", "nan"; recusa "1d", "0x10". null = ValueError. */
    public static Double pyFloat(String s) {
        if (s == null) return null;
        String t = s.strip();
        if (t.isEmpty() || !FLOAT_PY.matcher(t).matches()) return null;
        String low = t.toLowerCase();
        if (low.endsWith("inf") || low.endsWith("infinity")) return low.startsWith("-") ? Double.NEGATIVE_INFINITY : Double.POSITIVE_INFINITY;
        if (low.endsWith("nan")) return Double.NaN;
        try {
            return Double.parseDouble(t.replace("_", ""));
        } catch (NumberFormatException e) {
            return null;
        }
    }

    /** float(x) do Python: lança ValueError (IllegalArgumentException) se não for número. */
    public static double toFloat(Object x) {
        if (x == null) throw new IllegalArgumentException("float() argument must be a string or a real number, not 'NoneType'");
        if (x instanceof Boolean b) return b ? 1.0 : 0.0;
        if (x instanceof Number n) return n.doubleValue();
        Double v = pyFloat(String.valueOf(x));
        if (v == null) throw new IllegalArgumentException("could not convert string to float: '" + x + "'");
        return v;
    }

    /** int(x) do Python para texto/número: trunca em direção a zero. */
    public static long toInt(Object x) {
        if (x == null) throw new IllegalArgumentException("int() argument must be a string or a number, not 'NoneType'");
        if (x instanceof Boolean b) return b ? 1 : 0;
        if (x instanceof Double || x instanceof Float) {
            double d = ((Number) x).doubleValue();
            if (Double.isNaN(d) || Double.isInfinite(d)) throw new IllegalArgumentException("cannot convert float to integer");
            return (long) d;
        }
        if (x instanceof Number n) return n.longValue();
        String t = String.valueOf(x).strip().replace("_", "");
        if (!t.matches("[+-]?\\d+")) throw new IllegalArgumentException("invalid literal for int() with base 10: '" + x + "'");
        return Long.parseLong(t.startsWith("+") ? t.substring(1) : t);
    }

    /** round(x, n) do Python: arredonda o valor binário EXATO com meio-para-par (igual ao CPython). */
    public static double round(double x, int n) {
        if (Double.isNaN(x) || Double.isInfinite(x)) return x;
        if (x == 0.0) return x;
        double r = new BigDecimal(x).setScale(n, RoundingMode.HALF_EVEN).doubleValue();
        if (r == 0.0 && x < 0) return -0.0;
        return r;
    }

    public static double round(Object x, int n) {
        return round(toFloat(x), n);
    }

    /** round(x) do Python (sem casas): inteiro, meio-para-par. */
    public static long round(double x) {
        return new BigDecimal(x).setScale(0, RoundingMode.HALF_EVEN).longValueExact();
    }

    /** f"{x:.Nf}" do Python (meio-para-par sobre o valor binário exato). */
    public static String fmt(double x, int casas) {
        if (Double.isNaN(x)) return "nan";
        if (Double.isInfinite(x)) return x > 0 ? "inf" : "-inf";
        String s = new BigDecimal(x).setScale(casas, RoundingMode.HALF_EVEN).toPlainString();
        if (x < 0 || (x == 0.0 && 1 / x < 0)) {
            if (!s.startsWith("-")) s = "-" + s;
        }
        return s;
    }

    /** f"{x:,.Nf}" do Python (separador de milhar vírgula, decimal ponto). */
    public static String fmtMilhar(double x, int casas) {
        String s = fmt(x, casas);
        boolean neg = s.startsWith("-");
        if (neg) s = s.substring(1);
        String inteiro = s, dec = "";
        int p = s.indexOf('.');
        if (p >= 0) { inteiro = s.substring(0, p); dec = s.substring(p); }
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < inteiro.length(); i++) {
            if (i > 0 && (inteiro.length() - i) % 3 == 0) b.append(',');
            b.append(inteiro.charAt(i));
        }
        return (neg ? "-" : "") + b + dec;
    }

    /** Valor em reais no formato brasileiro (1.234,56), como as telas e PDFs do Financeiro montam. */
    public static String brl(double x) {
        return fmtMilhar(x, 2).replace(",", "X").replace(".", ",").replace("X", ".");
    }

    public static Double safeDiv(Double a, Double b) {
        if (b == null || b == 0.0 || a == null) return null;
        return a / b;
    }

    // ------------------------------------------------------------------ texto e "verdadeiro"
    /** Verdadeiro/falso do Python: None, 0, "", lista/dicionário vazio são falsos. */
    public static boolean truthy(Object x) {
        if (x == null) return false;
        if (x instanceof Boolean b) return b;
        if (x instanceof Number n) return n.doubleValue() != 0.0;
        if (x instanceof CharSequence s) return s.length() > 0;
        if (x instanceof Collection<?> c) return !c.isEmpty();
        if (x instanceof Map<?, ?> m) return !m.isEmpty();
        if (x instanceof byte[] b) return b.length > 0;
        return true;
    }

    /** x or y do Python. */
    public static Object or(Object x, Object y) {
        return truthy(x) ? x : y;
    }

    /** str(x or "") — o uso mais comum no Financeiro. */
    public static String s(Object x) {
        return truthy(x) ? str(x) : "";
    }

    /** str(x) do Python (None vira "None", 5.0 vira "5.0", True vira "True"). */
    public static String str(Object x) {
        if (x == null) return "None";
        if (x instanceof Boolean b) return b ? "True" : "False";
        if (x instanceof Double d) return repr(d);
        if (x instanceof Float f) return repr(f.doubleValue());
        return String.valueOf(x);
    }

    /** repr de float do Python (5.0, 0.1, 1e+16, 1e-05). */
    public static String repr(double d) {
        if (Double.isNaN(d)) return "nan";
        if (Double.isInfinite(d)) return d > 0 ? "inf" : "-inf";
        if (d == Math.rint(d) && Math.abs(d) < 1e16) {
            return (d == 0.0 && 1 / d < 0 ? "-" : "") + new BigDecimal(d).toPlainString() + ".0";
        }
        BigDecimal bd = new BigDecimal(Double.toString(d));
        double abs = Math.abs(d);
        if (abs >= 1e-4 && abs < 1e16) return bd.stripTrailingZeros().toPlainString();
        String sci = String.format("%s", Double.toString(d));
        Matcher m = Pattern.compile("^(-?)(\\d)(?:\\.(\\d+))?E(-?)(\\d+)$").matcher(sci);
        if (!m.matches()) return sci;
        String mant = m.group(2) + (m.group(3) != null && !m.group(3).matches("0+") ? "." + m.group(3) : "");
        String exp = m.group(5);
        if (exp.length() < 2) exp = "0" + exp;
        return m.group(1) + mant + "e" + (m.group(4).isEmpty() ? "+" : "-") + exp;
    }

    public static String strip(Object x) {
        return s(x).strip();
    }

    public static String upper(Object x) {
        return s(x).toUpperCase();
    }

    // ------------------------------------------------------------------ datas
    private static final Pattern ISO = Pattern.compile("(\\d{4})-(\\d{2})-(\\d{2})(?:[T ].*)?", Pattern.DOTALL);
    private static final Pattern BR = Pattern.compile("(\\d{1,2})/(\\d{1,2})/(\\d{2,4})");

    /** util.parse_date: date/datetime, "AAAA-MM-DD" ou "DD/MM/AAAA" (ano com 2 ou 4 dígitos). */
    public static LocalDate parseDate(Object x) {
        if (x == null || (x instanceof String s0 && s0.isEmpty())) return null;
        if (x instanceof LocalDateTime t) return t.toLocalDate();
        if (x instanceof LocalDate d) return d;
        String s = String.valueOf(x).strip();
        Matcher m = ISO.matcher(s);
        if (m.matches()) {
            try {
                return LocalDate.of(Integer.parseInt(m.group(1)), Integer.parseInt(m.group(2)), Integer.parseInt(m.group(3)));
            } catch (Exception e) {
                return null;
            }
        }
        m = BR.matcher(s);
        if (m.matches()) {
            int y = Integer.parseInt(m.group(3));
            if (y < 100) y += 2000;
            try {
                return LocalDate.of(y, Integer.parseInt(m.group(2)), Integer.parseInt(m.group(1)));
            } catch (Exception e) {
                return null;
            }
        }
        return null;
    }

    public static String iso(Object x) {
        LocalDate d = parseDate(x);
        return d == null ? null : d.toString();
    }

    public static LocalDate monthEnd(int year, int month) {
        return LocalDate.of(year, month, 1).plusMonths(1).minusDays(1);
    }

    public static String normEmpresa(Object x, String padrao) {
        String s = s(x).strip().toUpperCase();
        for (String e : EMPRESAS) if (e.equals(s)) return s;
        return padrao;
    }

    public static String normEmpresa(Object x) {
        return normEmpresa(x, "ILUMINAR");
    }

    /** datetime.now().strftime("%Y-%m-%d %H:%M:%S") (db.agora_txt). */
    public static String agoraTxt() {
        return LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss"));
    }

    /** datetime.now().isoformat(timespec="seconds"). */
    public static String agoraIso() {
        return LocalDateTime.now().withNano(0).format(DateTimeFormatter.ISO_LOCAL_DATE_TIME);
    }

    public static String hoje() {
        return LocalDate.now().toString();
    }

    // ------------------------------------------------------------------ coleções
    @SafeVarargs
    public static <T> List<T> list(T... xs) {
        List<T> l = new ArrayList<>(xs.length);
        for (T x : xs) l.add(x);
        return l;
    }

    /** Dicionário na ordem de criação: map("a", 1, "b", 2). */
    public static Map<String, Object> map(Object... kv) {
        Map<String, Object> m = new LinkedHashMap<>();
        for (int i = 0; i + 1 < kv.length; i += 2) m.put(String.valueOf(kv[i]), kv[i + 1]);
        return m;
    }

    @SuppressWarnings("unchecked")
    public static Map<String, Object> asMap(Object x) {
        return x instanceof Map<?, ?> m ? (Map<String, Object>) m : new LinkedHashMap<>();
    }

    @SuppressWarnings("unchecked")
    public static List<Object> asList(Object x) {
        return x instanceof List<?> l ? (List<Object>) l : new ArrayList<>();
    }

    /** Avaliador seguro de fórmula simples do Excel ("=167.71+167.71"), como util.eval_simple_formula. */
    public static Double evalSimpleFormula(Object text) {
        if (!(text instanceof String t) || !t.startsWith("=")) return null;
        String expr = t.substring(1).strip().replace("%", "/100");
        if (!expr.matches("[0-9+\\-*/(). ]+")) return null;
        try {
            Formula f = new Formula(expr.replace(" ", ""));
            double v = f.expr();
            if (f.pos != f.s.length()) return null;
            return v;
        } catch (RuntimeException e) {
            return null;
        }
    }

    private static final class Formula {
        final String s;
        int pos;

        Formula(String s) { this.s = s; }

        double expr() {
            double v = term();
            while (pos < s.length() && (s.charAt(pos) == '+' || s.charAt(pos) == '-')) {
                char op = s.charAt(pos++);
                double r = term();
                v = op == '+' ? v + r : v - r;
            }
            return v;
        }

        double term() {
            double v = unary();
            while (pos < s.length() && (s.charAt(pos) == '*' || s.charAt(pos) == '/')) {
                char op = s.charAt(pos++);
                double r = unary();
                if (op == '/' && r == 0) throw new ArithmeticException("divisão por zero");
                v = op == '*' ? v * r : v / r;
            }
            return v;
        }

        double unary() {
            if (pos < s.length() && s.charAt(pos) == '-') { pos++; return -unary(); }
            if (pos < s.length() && s.charAt(pos) == '+') { pos++; return unary(); }
            return atom();
        }

        double atom() {
            if (pos < s.length() && s.charAt(pos) == '(') {
                pos++;
                double v = expr();
                if (pos >= s.length() || s.charAt(pos) != ')') throw new IllegalStateException("parêntese");
                pos++;
                return v;
            }
            int ini = pos;
            while (pos < s.length() && (Character.isDigit(s.charAt(pos)) || s.charAt(pos) == '.')) pos++;
            if (ini == pos) throw new IllegalStateException("número");
            return Double.parseDouble(s.substring(ini, pos));
        }
    }
}
