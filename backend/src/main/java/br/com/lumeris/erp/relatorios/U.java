package br.com.lumeris.erp.relatorios;

import br.com.lumeris.erp.base.Py;
import java.text.Normalizer;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Map;

/** Ajudantes do bloco Relatórios: séries de 12 meses, somas e textos como o Python faz. */
final class U {
    private U() {}

    static double[] z12() {
        return new double[12];
    }

    static double soma(double[] a) {
        double s = 0;
        for (double x : a) s += x;
        return s;
    }

    /** sum(x for x in a if x is not None) */
    static double somaN(List<?> a) {
        double s = 0;
        for (Object x : a) if (x != null) s += ((Number) x).doubleValue();
        return s;
    }

    static List<Double> l(double[] a) {
        List<Double> out = new ArrayList<>(a.length);
        for (double x : a) out.add(x);
        return out;
    }

    static double[] arr(Object lista) {
        if (lista instanceof double[] d) return d;
        List<Object> l = Py.asList(lista);
        double[] out = new double[l.size()];
        for (int i = 0; i < out.length; i++) out[i] = Py.num(l.get(i));
        return out;
    }

    static List<Object> nulos12() {
        List<Object> l = new ArrayList<>(12);
        for (int i = 0; i < 12; i++) l.add(null);
        return l;
    }

    static Double div(Double a, Double b) {
        return Py.safeDiv(a, b);
    }

    static Double div(double a, double b) {
        return Py.safeDiv(a, b);
    }

    static Double dObj(Object x) {
        return x == null ? null : ((Number) x).doubleValue();
    }

    /** round(x, 2) que aceita None (r2 do controller_pacote). */
    static Double r2(Object v) {
        if (v == null) return null;
        try {
            return Py.round(Py.toFloat(v), 2);
        } catch (RuntimeException e) {
            return null;
        }
    }

    static double r(double v) {
        return Py.round(v, 2);
    }

    /** util.month_end (mês 0 = 31/12 do ano anterior, como o Python faz). */
    static LocalDate fimMes(int a, int m) {
        if (m == 0) return LocalDate.of(a, 1, 1).minusDays(1);
        return Py.monthEnd(a, m);
    }

    /** Índice de lista do Python (negativo conta do fim). */
    static int idx(int i, int n) {
        return i < 0 ? i + n : i;
    }

    /** sum(...) do Python: inteiro se todos forem inteiros. */
    static Number tsoma(List<?> a) {
        boolean ints = true;
        long li = 0;
        double d = 0;
        for (Object x : a) {
            if (x == null) continue;
            if (x instanceof Long || x instanceof Integer) li += ((Number) x).longValue();
            else ints = false;
            d += ((Number) x).doubleValue();
        }
        return ints ? (Number) li : (Number) d;
    }

    /** int(x or 0) do Python. */
    static int i0(Object x) {
        return Py.truthy(x) ? (int) Py.toInt(x) : 0;
    }

    /** int(x) que devolve null quando o Python daria TypeError/ValueError. */
    static Integer intOuNulo(Object x) {
        if (x == null || x instanceof Boolean) return x == null ? null : (((Boolean) x) ? 1 : 0);
        try {
            return (int) Py.toInt(x);
        } catch (RuntimeException e) {
            return null;
        }
    }

    /** Valor de um código da DRE vindo do banco (Long) como inteiro. */
    static Integer cod(Object x) {
        if (x == null || "".equals(x)) return null;
        if (x instanceof Number n) return n.intValue();
        return intOuNulo(x);
    }

    static String semAcento(String s) {
        return Normalizer.normalize(s, Normalizer.Form.NFKD).replaceAll("[^\\p{ASCII}]", "");
    }

    /** unicodedata.normalize("NFD") e tira as marcas (Mn), em minúsculas. */
    static String semAcentoMin(String s) {
        return Normalizer.normalize(s.toLowerCase(), Normalizer.Form.NFD).replaceAll("\\p{Mn}", "");
    }

    static String espacos(String s) {
        return String.join(" ", s.strip().split("\\s+")).strip();
    }

    static boolean em(Object x, Collection<?> c) {
        if (x == null) { for (Object y : c) if (y == null) return true; return false; }
        return c.contains(x);
    }

    static Map<String, Object> m(Object x) {
        return Py.asMap(x);
    }

    @SuppressWarnings("unchecked")
    static List<Map<String, Object>> lm(Object x) {
        if (x instanceof List<?> l) return (List<Map<String, Object>>) l;
        return new ArrayList<>();
    }

    static String txt2(int n) {
        return String.format("%02d", n);
    }

    /** Set que aceita contains(null) (o Set.of do Java lança NullPointerException). */
    @SafeVarargs
    static <T> java.util.Set<T> set(T... xs) {
        return java.util.Collections.unmodifiableSet(new java.util.LinkedHashSet<>(java.util.Arrays.asList(xs)));
    }

    /** List que aceita null e contains(null). */
    @SafeVarargs
    static <T> List<T> lista(T... xs) {
        return java.util.Collections.unmodifiableList(new java.util.ArrayList<>(java.util.Arrays.asList(xs)));
    }
}
