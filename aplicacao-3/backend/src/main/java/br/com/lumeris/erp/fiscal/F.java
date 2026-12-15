package br.com.lumeris.erp.fiscal;

import br.com.lumeris.erp.base.Json;
import br.com.lumeris.erp.base.Py;

import java.math.BigDecimal;
import java.math.MathContext;
import java.math.RoundingMode;
import java.text.Normalizer;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/** Ajudantes do bloco Fiscal: o que o Python faz "de graça" (json, :g, dict.get com padrão, NFKD). */
public final class F {
    private F() {}

    /** fiscal_regras._agora: datetime.now().strftime("%Y-%m-%d %H:%M:%S"). */
    public static String agora() {
        return LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss"));
    }

    /** fiscal_regras._js: json.dumps(v, ensure_ascii=False) ou None. */
    public static String js(Object v) {
        return v == null ? null : Json.dumps(v);
    }

    /** fiscal_regras._jl: json.loads(v) se houver texto, senão o padrão (também em erro). */
    public static Object jl(Object v, Object padrao) {
        if (!Py.truthy(v)) return padrao;
        try {
            return Json.ler(Py.str(v));
        } catch (RuntimeException e) {
            return padrao;
        }
    }

    public static Map<String, Object> jm(Object v) {
        Object o = jl(v, null);
        return o instanceof Map<?, ?> ? Py.asMap(o) : new LinkedHashMap<>();
    }

    /** re.sub(r"\D", "", str(v or "")) */
    public static String dig(Object v) {
        return Py.s(v).replaceAll("\\D", "");
    }

    /** x in (None, "") */
    public static boolean vazio(Object x) {
        return x == null || (x instanceof String s && s.isEmpty());
    }

    /** (m.get(k) or {}) — mapa (vazio se faltar). Não grava de volta. */
    public static Map<String, Object> m(Map<String, Object> d, String k) {
        return d == null ? new LinkedHashMap<>() : Py.asMap(d.get(k));
    }

    public static List<Object> l(Map<String, Object> d, String k) {
        return d == null ? new ArrayList<>() : Py.asList(d.get(k));
    }

    @SuppressWarnings("unchecked")
    public static List<Map<String, Object>> lm(Object x) {
        List<Map<String, Object>> out = new ArrayList<>();
        if (x instanceof List<?> l) for (Object o : l) if (o instanceof Map<?, ?>) out.add((Map<String, Object>) o);
        return out;
    }

    /** d.get(k) or padrão */
    public static Object ou(Map<String, Object> d, String k, Object padrao) {
        return d == null ? padrao : Py.or(d.get(k), padrao);
    }

    /** str(d.get(k) or "") */
    public static String t(Map<String, Object> d, String k) {
        return d == null ? "" : Py.s(d.get(k));
    }

    public static Map<String, Object> copia(Map<String, Object> d) {
        return Py.asMap(Json.copia(d));
    }

    /** dict(a, **b) — junta dois mapas (o segundo vence). */
    @SafeVarargs
    public static Map<String, Object> junta(Map<String, Object>... ms) {
        Map<String, Object> out = new LinkedHashMap<>();
        for (Map<String, Object> m : ms) if (m != null) out.putAll(m);
        return out;
    }

    /** unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode() */
    public static String ascii(Object s) {
        return Normalizer.normalize(Py.s(s), Normalizer.Form.NFKD).replaceAll("[^\\x00-\\x7F]", "");
    }

    public static String up(String s) {
        return s.toUpperCase(Locale.ROOT);
    }

    /** f"{x:g}" do Python: 6 dígitos significativos, sem zeros à direita, notação científica fora de 1e-4..1e6. */
    public static String g(double x) {
        if (Double.isNaN(x)) return "nan";
        if (Double.isInfinite(x)) return x > 0 ? "inf" : "-inf";
        if (x == 0) return (1 / x < 0) ? "-0" : "0";
        BigDecimal bd = new BigDecimal(x).round(new MathContext(6, RoundingMode.HALF_EVEN));
        int exp = bd.precision() - bd.scale() - 1;
        if (exp < -4 || exp >= 6) {
            BigDecimal mant = bd.movePointLeft(exp).stripTrailingZeros();
            String ms = mant.toPlainString();
            String e = String.valueOf(Math.abs(exp));
            if (e.length() < 2) e = "0" + e;
            return ms + "e" + (exp < 0 ? "-" : "+") + e;
        }
        String s = bd.stripTrailingZeros().toPlainString();
        return s;
    }

    /** float vindo do banco/JSON: Long vira Double só quando o Python teria float. */
    public static double d(Object x) {
        return Py.num(x);
    }

    /** texto[:n] */
    public static String corta(String s, int n) {
        if (s == null) return "";
        return s.length() <= n ? s : s.substring(0, n);
    }

    /** texto[a:b] sem erro de limites (fatiamento do Python, índices não negativos). */
    public static String fatia(String s, int a, int b) {
        if (s == null) return "";
        int n = s.length();
        a = Math.min(Math.max(a, 0), n);
        b = Math.min(Math.max(b, 0), n);
        return a >= b ? "" : s.substring(a, b);
    }

    public static String fatia(String s, int a) {
        return fatia(s, a, s == null ? 0 : s.length());
    }

    /** "x".zfill / f"{d:0>n}" */
    public static String zeros(String s, int n) {
        StringBuilder b = new StringBuilder();
        for (int i = s.length(); i < n; i++) b.append('0');
        return b + s;
    }

    /** Valor de dicionário Python 'k in d' (chave presente). */
    public static boolean tem(Map<String, Object> d, String k) {
        return d != null && d.containsKey(k);
    }

    /** pct in (None, "", 0, "0") */
    public static boolean nuloOuZero(Object p) {
        if (p == null) return true;
        if (p instanceof String s) return s.isEmpty() || s.equals("0");
        if (p instanceof Boolean b) return !b;
        if (p instanceof Number n) return n.doubleValue() == 0.0;
        return false;
    }

    public static String rstripBarra(String s) {
        String t = s;
        while (t.endsWith("/")) t = t.substring(0, t.length() - 1);
        return t;
    }

    /** re.sub(r"\s+", " ", s).strip() */
    public static String espacos(Object s) {
        return Py.s(s).replaceAll("\\s+", " ").strip();
    }

    /** str.title() do Python: primeira letra de cada palavra maiúscula, o resto minúsculo. */
    public static String title(Object o) {
        String s = br.com.lumeris.erp.base.Py.s(o);
        StringBuilder b = new StringBuilder();
        boolean ant = false;
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            boolean letra = Character.isLetter(c);
            if (letra) b.append(ant ? Character.toLowerCase(c) : Character.toUpperCase(c));
            else b.append(c);
            ant = letra;
        }
        return b.toString();
    }

    /** str.capitalize(): primeira maiúscula, resto minúsculo. */
    public static String capitalize(String s) {
        if (s == null || s.isEmpty()) return "";
        return s.substring(0, 1).toUpperCase() + s.substring(1).toLowerCase();
    }

    /** s.strip(chars) */
    public static String strip(String s, String chars) {
        return rstrip(lstrip(s, chars), chars);
    }

    public static String lstrip(String s, String chars) {
        int i = 0;
        while (i < s.length() && chars.indexOf(s.charAt(i)) >= 0) i++;
        return s.substring(i);
    }

    public static String rstrip(String s, String chars) {
        int j = s.length();
        while (j > 0 && chars.indexOf(s.charAt(j - 1)) >= 0) j--;
        return s.substring(0, j);
    }

    /** List.of que aceita None e contains(null) (List.of quebra com null). */
    @SafeVarargs
    public static <T> List<T> lista(T... xs) {
        return java.util.Collections.unmodifiableList(java.util.Arrays.asList(xs));
    }

    @SafeVarargs
    public static <T> java.util.Set<T> conj(T... xs) {
        return java.util.Collections.unmodifiableSet(new java.util.LinkedHashSet<>(java.util.Arrays.asList(xs)));
    }

    /** Map.of que aceita null em get/containsKey. */
    public static <V> Map<String, V> mapaFixo(Object... kv) {
        Map<String, V> m = new LinkedHashMap<>();
        for (int i = 0; i + 1 < kv.length; i += 2) {
            @SuppressWarnings("unchecked") V v = (V) kv[i + 1];
            m.put(String.valueOf(kv[i]), v);
        }
        return java.util.Collections.unmodifiableMap(m);
    }

    /** datetime.now().astimezone().replace(microsecond=0) - minutos, em isoformat ("2026-12-14T10:00:00-03:00"). */
    public static String agoraTz(int minutosAtras) {
        return java.time.OffsetDateTime.now().minusMinutes(minutosAtras).withNano(0)
                .format(java.time.format.DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ssXXX"));
    }

    /** datetime.now().strftime("%Y-%m-%d %H:%M:%S") somado de minutos. */
    public static String agoraMais(long minutos) {
        return LocalDateTime.now().plusMinutes(minutos).format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss"));
    }

    public static String lerTexto(java.nio.file.Path p) {
        try {
            return new String(java.nio.file.Files.readAllBytes(p), java.nio.charset.StandardCharsets.UTF_8);
        } catch (java.io.IOException e) {
            throw new java.io.UncheckedIOException(e);
        }
    }

    public static void gravarTexto(java.nio.file.Path p, String s) {
        gravar(p, s.getBytes(java.nio.charset.StandardCharsets.UTF_8));
    }

    public static void gravar(java.nio.file.Path p, byte[] b) {
        try {
            java.nio.file.Files.write(p, b);
        } catch (java.io.IOException e) {
            throw new java.io.UncheckedIOException(e);
        }
    }

    public static boolean existe(Object caminho) {
        return br.com.lumeris.erp.base.Py.truthy(caminho) && java.nio.file.Files.exists(java.nio.file.Path.of(br.com.lumeris.erp.base.Py.str(caminho)));
    }

    public static byte[] gunzip(byte[] b) {
        try (java.util.zip.GZIPInputStream in = new java.util.zip.GZIPInputStream(new java.io.ByteArrayInputStream(b))) {
            return in.readAllBytes();
        } catch (java.io.IOException e) {
            throw new IllegalArgumentException("gzip inválido");
        }
    }

    public static byte[] gzip(byte[] b) {
        try {
            java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream();
            try (java.util.zip.GZIPOutputStream z = new java.util.zip.GZIPOutputStream(bo)) {
                z.write(b);
            }
            return bo.toByteArray();
        } catch (java.io.IOException e) {
            throw new java.io.UncheckedIOException(e);
        }
    }
}
