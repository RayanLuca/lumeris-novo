package br.com.lumeris.erp.base;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.temporal.TemporalAccessor;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/**
 * JSON com o mesmo formato do json do Python: ler devolve mapas na ordem, inteiros como Long e decimais como Double;
 * dumps escreve com ", " e ": " (o padrão do Python), para o texto guardado no banco ficar igual ao do Financeiro.
 */
public final class Json {
    private Json() {}

    public static final ObjectMapper MAPPER = new ObjectMapper()
            .configure(DeserializationFeature.USE_LONG_FOR_INTS, true)
            .configure(JsonParser.Feature.ALLOW_NON_NUMERIC_NUMBERS, false);

    /** json.loads: lança IllegalArgumentException se o texto não for JSON. */
    public static Object ler(String texto) {
        try {
            return MAPPER.readValue(texto, Object.class);
        } catch (Exception e) {
            throw new Invalido(e);
        }
    }

    /** Texto que não é JSON (json.JSONDecodeError, que no Python também é ValueError). */
    public static class Invalido extends IllegalArgumentException {
        public Invalido(Throwable causa) {
            super("JSON inválido", causa);
        }
    }

    /** Corpo do pedido: JSON sem NaN/Infinity. */
    public static Object lerEstrito(String texto) {
        return ler(texto);
    }

    /** json.loads(x or "{}") devolvendo mapa (ou mapa vazio se não for dicionário). */
    public static Map<String, Object> mapa(Object texto, String padrao) {
        String t = Py.truthy(texto) ? Py.str(texto) : padrao;
        return Py.asMap(ler(t));
    }

    public static List<Object> lista(Object texto, String padrao) {
        String t = Py.truthy(texto) ? Py.str(texto) : padrao;
        return Py.asList(ler(t));
    }

    /** json.dumps(obj, ensure_ascii=False) */
    public static String dumps(Object o) {
        return dumps(o, false, false);
    }

    public static String dumps(Object o, boolean ensureAscii, boolean sortKeys) {
        StringBuilder b = new StringBuilder();
        escrever(b, o, ensureAscii, sortKeys);
        return b.toString();
    }

    private static void escrever(StringBuilder b, Object o, boolean ascii, boolean sort) {
        if (o == null) {
            b.append("null");
        } else if (o instanceof Boolean x) {
            b.append(x ? "true" : "false");
        } else if (o instanceof Double || o instanceof Float) {
            double d = ((Number) o).doubleValue();
            if (Double.isNaN(d)) b.append("NaN");
            else if (Double.isInfinite(d)) b.append(d > 0 ? "Infinity" : "-Infinity");
            else b.append(Py.repr(d));
        } else if (o instanceof Number n) {
            b.append(n.toString());
        } else if (o instanceof Map<?, ?> m) {
            Map<?, ?> mm = sort ? new TreeMap<>(chavesTexto(m)) : m;
            b.append('{');
            boolean primeiro = true;
            for (Map.Entry<?, ?> e : mm.entrySet()) {
                if (!primeiro) b.append(", ");
                primeiro = false;
                texto(b, chave(e.getKey()), ascii);
                b.append(": ");
                escrever(b, e.getValue(), ascii, sort);
            }
            b.append('}');
        } else if (o instanceof Collection<?> c) {
            b.append('[');
            boolean primeiro = true;
            for (Object x : c) {
                if (!primeiro) b.append(", ");
                primeiro = false;
                escrever(b, x, ascii, sort);
            }
            b.append(']');
        } else if (o instanceof Object[] arr) {
            escrever(b, List.of(arr), ascii, sort);
        } else if (o instanceof TemporalAccessor) {
            texto(b, o.toString(), ascii);
        } else {
            texto(b, String.valueOf(o), ascii);
        }
    }

    private static Map<String, Object> chavesTexto(Map<?, ?> m) {
        Map<String, Object> t = new TreeMap<>();
        for (Map.Entry<?, ?> e : m.entrySet()) t.put(chave(e.getKey()), e.getValue());
        return t;
    }

    private static String chave(Object k) {
        if (k instanceof Boolean x) return x ? "true" : "false";
        if (k == null) return "null";
        if (k instanceof Double d) return Py.repr(d);
        return String.valueOf(k);
    }

    private static void texto(StringBuilder b, String s, boolean ascii) {
        b.append('"');
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"' -> b.append("\\\"");
                case '\\' -> b.append("\\\\");
                case '\n' -> b.append("\\n");
                case '\r' -> b.append("\\r");
                case '\t' -> b.append("\\t");
                case '\b' -> b.append("\\b");
                case '\f' -> b.append("\\f");
                default -> {
                    if (c < 0x20 || (ascii && c > 0x7e)) b.append(String.format("\\u%04x", (int) c));
                    else b.append(c);
                }
            }
        }
        b.append('"');
    }

    /** Cópia profunda (JSON ida e volta). */
    public static Object copia(Object o) {
        if (o instanceof Map<?, ?> m) {
            Map<String, Object> out = new java.util.LinkedHashMap<>();
            for (Map.Entry<?, ?> e : m.entrySet()) out.put(String.valueOf(e.getKey()), copia(e.getValue()));
            return out;
        }
        if (o instanceof Collection<?> c) {
            List<Object> out = new ArrayList<>();
            for (Object x : c) out.add(copia(x));
            return out;
        }
        return o;
    }
}
