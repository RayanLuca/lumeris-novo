package br.com.lumeris.erp.base;

import java.math.BigDecimal;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.SQLException;
import java.sql.Statement;
import java.sql.Types;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Conexão com o PostgreSQL que se comporta como a conexão do Financeiro (pg.Conexao): o SQL é o do Python, traduzido
 * na hora; leitura roda sozinha; o primeiro INSERT/UPDATE/DELETE abre a transação, que vai até commit() ou rollback().
 * Os valores vão como texto sem tipo e o PostgreSQL deduz o tipo pela coluna (o mesmo que o pg8000 fazia).
 */
public final class Conexao implements AutoCloseable {
    public static final long TRAVA_GRAVACAO = 7_531_001L;
    private static final Pattern INSERT_TABELA = Pattern.compile("^\\s*INSERT\\s+INTO\\s+\"?(\\w+)\"?", Pattern.CASE_INSENSITIVE);
    private static final Pattern RETURNING = Pattern.compile("\\bRETURNING\\b", Pattern.CASE_INSENSITIVE);

    private final Connection raw;
    private boolean tx;
    private Set<String> ids;

    public Conexao(Connection raw) {
        this.raw = raw;
        try {
            raw.setAutoCommit(true);
        } catch (SQLException e) {
            throw new DbErro.Operacional(e.getMessage(), e);
        }
    }

    public boolean inTransaction() {
        return tx;
    }

    public Connection raw() {
        return raw;
    }

    private void comecar(boolean imediato) throws SQLException {
        if (!tx) {
            raw.setAutoCommit(false);
            tx = true;
        }
        if (imediato) {
            try (Statement st = raw.createStatement()) {
                st.execute("SELECT pg_advisory_xact_lock(" + TRAVA_GRAVACAO + ")");
            }
        }
    }

    private boolean temId(String tabela) throws SQLException {
        if (ids == null) {
            ids = new HashSet<>();
            try (Statement st = raw.createStatement();
                 ResultSet rs = st.executeQuery("SELECT table_name FROM information_schema.columns WHERE table_schema = current_schema() AND column_name = 'id'")) {
                while (rs.next()) ids.add(rs.getString(1));
            }
        }
        return ids.contains(tabela.toLowerCase(Locale.ROOT));
    }

    public Cur execute(String sql, Object... params) {
        Cur c = new Cur();
        SqlTrad.Traducao t = SqlTrad.traduzir(sql);
        String trad = t.sql();
        try {
            switch (t.tipo()) {
                case PRAGMA:
                    return c;
                case BEGIN_IMEDIATO:
                    comecar(true);
                    return c;
                case DML: {
                    comecar(false);
                    Matcher m = INSERT_TABELA.matcher(trad);
                    if (m.find() && !RETURNING.matcher(trad).find() && temId(m.group(1))) trad += " RETURNING id";
                    break;
                }
                default:
                    break;
            }
            try (PreparedStatement ps = raw.prepareStatement(trad)) {
                bind(ps, params);
                boolean temResultado = ps.execute();
                if (temResultado) {
                    try (ResultSet rs = ps.getResultSet()) {
                        ResultSetMetaData md = rs.getMetaData();
                        List<String> nomes = new ArrayList<>();
                        for (int i = 1; i <= md.getColumnCount(); i++) nomes.add(md.getColumnLabel(i));
                        List<String> nomesFixos = List.copyOf(nomes);
                        while (rs.next()) {
                            List<Object> vals = new ArrayList<>(nomes.size());
                            for (int i = 1; i <= nomes.size(); i++) vals.add(valor(rs.getObject(i)));
                            c.linhas.add(new Row(nomesFixos, vals));
                        }
                        c.rowcount = c.linhas.size();
                        if (t.tipo() == SqlTrad.Tipo.DML && nomes.size() == 1 && nomes.get(0).equals("id")) {
                            c.lastrowid = c.linhas.isEmpty() ? null : (Long) c.linhas.get(0).get(0);
                            c.linhas = new ArrayList<>();
                        }
                    }
                } else {
                    c.rowcount = ps.getUpdateCount();
                }
            }
            if (t.tipo() == SqlTrad.Tipo.DDL) ids = null;
            return c;
        } catch (SQLException e) {
            if (tx) rollback();
            String estado = e.getSQLState() == null ? "" : e.getSQLState();
            if (estado.startsWith("23")) throw new DbErro.Integridade(e.getMessage(), e);
            throw new DbErro.Operacional(e.getMessage(), e);
        }
    }

    /** Nomes das colunas de uma tabela (o PRAGMA table_info do Python). */
    public java.util.Set<String> colunas(String tabela) {
        java.util.Set<String> out = new java.util.LinkedHashSet<>();
        for (Row r : execute("SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ? "
                + "ORDER BY ordinal_position", tabela.toLowerCase(Locale.ROOT)).linhas) out.add(String.valueOf(r.get(0)));
        return out;
    }

    /** execute com lista de parâmetros (quando o Python monta a tupla numa variável). */
    public Cur executeL(String sql, Collection<?> params) {
        return execute(sql, params.toArray());
    }

    public long executemany(String sql, Iterable<Object[]> seq) {
        long total = 0;
        for (Object[] p : seq) total += Math.max(execute(sql, p).rowcount, 0);
        return total;
    }

    public void executescript(String script) {
        commit();
        for (String cmd : SqlTrad.separarScript(script)) execute(cmd);
        commit();
    }

    public void commit() {
        if (!tx) return;
        try {
            raw.commit();
            raw.setAutoCommit(true);
        } catch (SQLException e) {
            throw new DbErro.Operacional(e.getMessage(), e);
        } finally {
            tx = false;
        }
    }

    public void rollback() {
        if (!tx) return;
        try {
            raw.rollback();
            raw.setAutoCommit(true);
        } catch (SQLException e) {
            throw new DbErro.Operacional(e.getMessage(), e);
        } finally {
            tx = false;
        }
    }

    @Override
    public void close() {
        try {
            rollback();
        } finally {
            try {
                raw.close();
            } catch (SQLException ignored) {
                // conexão já fechada
            }
        }
    }

    // ------------------------------------------------------------------ valores
    private static void bind(PreparedStatement ps, Object[] params) throws SQLException {
        if (params == null) return;
        for (int i = 0; i < params.length; i++) {
            Object v = params[i];
            if (v == null) ps.setNull(i + 1, Types.OTHER);
            else if (v instanceof byte[] b) ps.setBytes(i + 1, b);
            else ps.setString(i + 1, paramTexto(v));
        }
    }

    /** O valor como o Python o mandaria em texto (True vira 1, como no pg._param). */
    static String paramTexto(Object v) {
        if (v instanceof Boolean b) return b ? "1" : "0";
        if (v instanceof Double d) return Py.repr(d);
        if (v instanceof Float f) return Py.repr(f.doubleValue());
        if (v instanceof BigDecimal bd) return bd.toPlainString();
        return String.valueOf(v);
    }

    /** pg._valor: SUM de inteiros vem como NUMERIC e volta a ser inteiro; inteiros sempre como Long. */
    static Object valor(Object v) {
        if (v instanceof BigDecimal d) {
            if (d.signum() == 0 || d.stripTrailingZeros().scale() <= 0) {
                try {
                    return d.longValueExact();
                } catch (ArithmeticException e) {
                    return d.doubleValue();
                }
            }
            return d.doubleValue();
        }
        if (v instanceof Integer i) return i.longValue();
        if (v instanceof Short s) return s.longValue();
        if (v instanceof Float f) return f.doubleValue();
        return v;
    }
}
