package br.com.lumeris.erp.base;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Tradução do SQL escrito "do jeito do SQLite" para o PostgreSQL — cópia fiel de pg.py (traduzir/separar_script) do
 * Financeiro. Assim as consultas do Python vêm para o Java sem mudar uma vírgula, e o risco de mudar regra cai.
 */
public final class SqlTrad {
    private SqlTrad() {}

    public enum Tipo { PRAGMA_INFO, PRAGMA, BEGIN_IMEDIATO, DDL, DML, OUTRO }

    public record Traducao(String sql, Tipo tipo) {}

    private static final Pattern PRAGMA_INFO = Pattern.compile("^\\s*PRAGMA\\s+table_info\\s*\\(\\s*\"?(\\w+)\"?\\s*\\)\\s*;?\\s*$", Pattern.CASE_INSENSITIVE);
    private static final Pattern PRAGMA = Pattern.compile("^PRAGMA\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern BEGIN_IMM = Pattern.compile("^BEGIN\\s+IMMEDIATE\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern SQLITE_MASTER = Pattern.compile(
            "^SELECT\\s+1\\s+FROM\\s+sqlite_master\\s+WHERE\\s+type\\s*=\\s*'(table|index)'\\s+AND\\s+name\\s*=\\s*\\?\\s*$", Pattern.CASE_INSENSITIVE);
    private static final Pattern SO_SQLITE = Pattern.compile(
            "\\bsqlite_master\\b|\\bINSERT\\s+OR\\s+(IGNORE|REPLACE)\\b|\\b(datetime|julianday|strftime)\\s*\\(", Pattern.CASE_INSENSITIVE);
    private static final Pattern LIKE = Pattern.compile("\\bLIKE\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern NOCASE = Pattern.compile("([\\w.]+)\\s+COLLATE\\s+NOCASE\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern ROUND = Pattern.compile("\\bROUND\\s*\\(", Pattern.CASE_INSENSITIVE);
    private static final Pattern PRIMEIRA = Pattern.compile("^\\s*(\\w+)");

    private static final Pattern NOCASE_PAREN = Pattern.compile("\\)\\s+COLLATE\\s+NOCASE\\b", Pattern.CASE_INSENSITIVE);

    /** "func(a, b) COLLATE NOCASE" -> "lower(func(a, b))": a expressão vai até o parêntese que abre (e o nome da função). */
    static String nocaseExpressao(String t) {
        Matcher m = NOCASE_PAREN.matcher(t);
        while (m.find()) {
            int fecha = m.start(), nivel = 0, abre = -1;
            for (int i = fecha; i >= 0; i--) {
                char c = t.charAt(i);
                if (c == ')') nivel++;
                else if (c == '(' && --nivel == 0) {
                    abre = i;
                    break;
                }
            }
            if (abre < 0) break;
            int ini = abre;
            while (ini > 0 && (Character.isLetterOrDigit(t.charAt(ini - 1)) || t.charAt(ini - 1) == '_' || t.charAt(ini - 1) == '.')) ini--;
            t = t.substring(0, ini) + "lower(" + t.substring(ini, fecha + 1) + ")" + t.substring(m.end());
            m = NOCASE_PAREN.matcher(t);
        }
        return t;
    }

    public static Traducao traduzir(String sql) {
        String s = sql.strip();
        Matcher m = PRAGMA_INFO.matcher(s);
        if (m.matches()) {
            return new Traducao("SELECT ordinal_position - 1 AS cid, column_name AS name, data_type AS type, "
                    + "CASE WHEN is_nullable = 'NO' THEN 1 ELSE 0 END AS notnull, column_default AS dflt_value, 0 AS pk "
                    + "FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = '"
                    + m.group(1).toLowerCase() + "' ORDER BY ordinal_position", Tipo.PRAGMA_INFO);
        }
        if (PRAGMA.matcher(s).find()) return new Traducao("", Tipo.PRAGMA);
        if (BEGIN_IMM.matcher(s).find()) return new Traducao("", Tipo.BEGIN_IMEDIATO);
        m = SQLITE_MASTER.matcher(s);
        if (m.matches()) {
            return new Traducao(m.group(1).equalsIgnoreCase("table")
                    ? "SELECT 1 FROM information_schema.tables WHERE table_schema=current_schema() AND table_name=?"
                    : "SELECT 1 FROM pg_indexes WHERE schemaname=current_schema() AND indexname=?", Tipo.OUTRO);
        }
        if (SO_SQLITE.matcher(s).find()) {
            throw new DbErro.Operacional("Comando só do SQLite, sem tradução para o PostgreSQL: " + s.substring(0, Math.min(160, s.length())));
        }
        StringBuilder out = new StringBuilder();
        for (String[] p : foraDeAspas(s)) {
            String texto = p[0];
            if (p[1] == null) {
                texto = LIKE.matcher(texto).replaceAll("ILIKE");
                texto = nocaseExpressao(texto);
                texto = NOCASE.matcher(texto).replaceAll("lower($1)");
                if (ROUND.matcher(texto).find()) texto = roundNumeric(texto);
            }
            out.append(texto);
        }
        s = out.toString();
        Matcher pm = PRIMEIRA.matcher(s);
        String primeira = pm.find() ? pm.group(1).toUpperCase() : "";
        if (primeira.equals("CREATE") || primeira.equals("ALTER")) return new Traducao(tiposDdl(s), Tipo.DDL);
        if (primeira.equals("INSERT") || primeira.equals("UPDATE") || primeira.equals("DELETE") || primeira.equals("REPLACE")) {
            return new Traducao(s, Tipo.DML);
        }
        return new Traducao(s, Tipo.OUTRO);
    }

    /** Pedaços {texto, null} fora de aspas e {texto, "x"} dentro de '...' ou "...". */
    static List<String[]> foraDeAspas(String sql) {
        List<String[]> pedacos = new ArrayList<>();
        StringBuilder atual = new StringBuilder();
        Character aspa = null;
        int i = 0;
        while (i < sql.length()) {
            char c = sql.charAt(i);
            if (aspa == null && (c == '\'' || c == '"')) {
                if (atual.length() > 0) pedacos.add(new String[]{atual.toString(), null});
                atual = new StringBuilder().append(c);
                aspa = c;
            } else if (aspa != null && c == aspa) {
                atual.append(c);
                if (i + 1 < sql.length() && sql.charAt(i + 1) == aspa) {
                    atual.append(sql.charAt(i + 1));
                    i++;
                } else {
                    pedacos.add(new String[]{atual.toString(), "x"});
                    atual = new StringBuilder();
                    aspa = null;
                }
            } else {
                atual.append(c);
            }
            i++;
        }
        if (atual.length() > 0) pedacos.add(new String[]{atual.toString(), aspa != null ? "x" : null});
        return pedacos;
    }

    /** ROUND(x, n) -> CAST(ROUND(CAST(x AS NUMERIC),n) AS DOUBLE PRECISION), respeitando parênteses dentro de x. */
    static String roundNumeric(String sql) {
        StringBuilder out = new StringBuilder();
        int i = 0;
        Matcher m = ROUND.matcher(sql);
        while (m.find()) {
            if (m.start() < i) continue;
            int ini = m.end(), nivel = 1, j = ini;
            Integer virgula = null;
            while (j < sql.length() && nivel > 0) {
                char c = sql.charAt(j);
                if (c == '(') nivel++;
                else if (c == ')') nivel--;
                else if (c == ',' && nivel == 1 && virgula == null) virgula = j;
                j++;
            }
            if (nivel > 0 || virgula == null) continue;
            out.append(sql, i, m.start());
            out.append("CAST(ROUND(CAST(").append(sql.substring(ini, virgula).strip()).append(" AS NUMERIC),")
                    .append(sql, virgula + 1, j - 1).append(") AS DOUBLE PRECISION)");
            i = j;
        }
        out.append(sql.substring(i));
        return out.toString();
    }

    static String tiposDdl(String sql) {
        String s = sql.replaceAll("(?i)\\bINTEGER\\s+PRIMARY\\s+KEY(\\s+AUTOINCREMENT)?\\b", "BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY");
        s = s.replaceAll("(?i)\\bINTEGER\\b", "BIGINT");
        s = s.replaceAll("(?i)\\bREAL\\b", "DOUBLE PRECISION");
        s = s.replaceAll("(?i)\\bADD\\s+COLUMN\\s+(?!IF\\s+NOT\\s+EXISTS)", "ADD COLUMN IF NOT EXISTS ");
        return s;
    }

    /** executescript: divide nos ';' fora de aspas e de comentários (pg.separar_script). */
    public static List<String> separarScript(String script) {
        List<String> comandos = new ArrayList<>();
        StringBuilder atual = new StringBuilder();
        String estado = null;
        int n = script.length();
        for (int i = 0; i < n; i++) {
            char c = script.charAt(i);
            if ("--".equals(estado)) {
                if (c == '\n') {
                    estado = null;
                    atual.append(c);
                }
            } else if ("'".equals(estado) || "\"".equals(estado)) {
                atual.append(c);
                if (c == estado.charAt(0)) {
                    if (i + 1 < n && script.charAt(i + 1) == estado.charAt(0)) {
                        atual.append(script.charAt(i + 1));
                        i++;
                    } else {
                        estado = null;
                    }
                }
            } else if (c == '-' && i + 1 < n && script.charAt(i + 1) == '-') {
                estado = "--";
                i++;
            } else if (c == '\'' || c == '"') {
                estado = String.valueOf(c);
                atual.append(c);
            } else if (c == ';') {
                comandos.add(atual.toString());
                atual = new StringBuilder();
            } else {
                atual.append(c);
            }
        }
        comandos.add(atual.toString());
        List<String> out = new ArrayList<>();
        for (String c : comandos) if (!c.strip().isEmpty()) out.add(c.strip());
        return out;
    }
}
