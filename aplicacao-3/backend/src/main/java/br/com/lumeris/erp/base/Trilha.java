package br.com.lumeris.erp.base;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;

/**
 * Trilha de alterações (trilha.py): quem mudou o quê no financeiro, com o antes e o depois. Só acrescenta; no
 * PostgreSQL a trava contra alterar/apagar é feita por gatilho (V3), o mesmo efeito que o SQLite tinha.
 * QUEM, AUTOR e USUARIO são postos pelo servidor a cada requisição (ThreadLocal = contextvars do Python).
 */
public final class Trilha {
    private Trilha() {}

    public record Quem(String papel, String ip) {}

    public static final ThreadLocal<Quem> QUEM = ThreadLocal.withInitial(() -> new Quem("sistema", ""));
    public static final ThreadLocal<String> AUTOR = new ThreadLocal<>();
    /** login conectado: {"id","nome","tipo","abas","equipe","gestor","funcoes"}; null = rotina interna (vale como admin). */
    public static final ThreadLocal<Map<String, Object>> USUARIO = new ThreadLocal<>();

    public static final List<String> VIGIADAS = List.of("custos", "lancamentos", "instalacao", "manutencao", "continua",
            "preventiva", "seguros", "custos_modelo");

    private static final ObjectMapper JSON = new ObjectMapper().configure(SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS, true);

    public static Map<String, Object> usuario() {
        return USUARIO.get();
    }

    /** Acesso total: administrador ou master (ou rotina interna). */
    public static boolean chefe() {
        Map<String, Object> u = USUARIO.get();
        return u == null || "admin".equals(u.get("tipo")) || "master".equals(u.get("tipo"));
    }

    /** null = vê todos; senão os ids dos logins que esta pessoa comanda, ela incluída. */
    public static Set<Long> equipe() {
        if (chefe()) return null;
        Map<String, Object> u = USUARIO.get();
        Set<Long> out = new HashSet<>();
        Object eq = u.get("equipe");
        if (eq instanceof Collection<?> c && !c.isEmpty()) {
            for (Object x : c) out.add(Py.toInt(x));
        } else {
            out.add(Py.toInt(u.get("id")));
        }
        return out;
    }

    public static boolean naEquipe(Object uid) {
        Set<Long> eq = equipe();
        return eq == null || (uid != null && eq.contains(Py.toInt(uid)));
    }

    public static boolean gestor() {
        Map<String, Object> u = USUARIO.get();
        return u != null && Py.truthy(u.get("gestor")) && !chefe();
    }

    public static boolean funcao(String nome) {
        if (chefe()) return true;
        Object f = USUARIO.get().get("funcoes");
        return f instanceof Collection<?> c && c.contains(nome);
    }

    /** Quem fez: com login vale o nome do funcionário; sem pessoa, o que veio digitado. */
    public static String autor(Object digitado) {
        String nome = AUTOR.get();
        if (nome != null && !nome.isEmpty()) return nome;
        if (digitado == null) return null;
        String s = Py.str(digitado).strip();
        return s.isEmpty() ? null : s;
    }

    public static String lancador() {
        String a = AUTOR.get();
        return a != null && !a.isEmpty() ? a : QUEM.get().papel();
    }

    public static Map<String, Object> linha(Conexao con, String tabela, Object ref) {
        if (!VIGIADAS.contains(tabela) && !tabela.equals("contas_fin") && !tabela.equals("extrato_mov")) return null;
        Row r = con.execute("SELECT * FROM " + tabela + " WHERE id=?", ref).fetchone();
        return r == null ? null : r.dict();
    }

    static String txt(Object v) {
        if (v == null) return null;
        try {
            return JSON.writeValueAsString(ordenar(v));
        } catch (Exception e) {
            return String.valueOf(v);
        }
    }

    private static Object ordenar(Object v) {
        if (v instanceof Map<?, ?> m) {
            Map<String, Object> t = new TreeMap<>();
            for (Map.Entry<?, ?> e : m.entrySet()) t.put(String.valueOf(e.getKey()), ordenar(e.getValue()));
            return t;
        }
        if (v instanceof Collection<?> c) {
            List<Object> l = new ArrayList<>();
            for (Object x : c) l.add(ordenar(x));
            return l;
        }
        return v;
    }

    /** Acrescenta uma linha. Não faz commit: entra na mesma gravação da alteração. */
    public static void registrar(Conexao con, String acao, String tabela, Object ref, Map<String, Object> antes, Map<String, Object> depois) {
        Quem q = QUEM.get();
        if (antes != null && depois != null) {
            Set<String> chaves = new HashSet<>(antes.keySet());
            chaves.addAll(depois.keySet());
            Map<String, Object> a = new LinkedHashMap<>(), d = new LinkedHashMap<>();
            for (String k : chaves) {
                if (!iguais(antes.get(k), depois.get(k))) {
                    a.put(k, antes.get(k));
                    d.put(k, depois.get(k));
                }
            }
            if (a.isEmpty()) return;
            antes = a;
            depois = d;
        }
        con.execute("INSERT INTO trilha (quando, papel, ip, acao, tabela, ref, antes, depois) VALUES (?,?,?,?,?,?,?,?)",
                LocalDateTime.now().withNano(0).format(DateTimeFormatter.ISO_LOCAL_DATE_TIME), q.papel(), q.ip(), acao, tabela,
                ref == null ? null : Py.str(ref), txt(antes), txt(depois));
    }

    public static void registrar(Conexao con, String acao, String tabela, Object ref) {
        registrar(con, acao, tabela, ref, null, null);
    }

    /** Igualdade do Python: 5 == 5.0 é verdadeiro. */
    public static boolean iguais(Object a, Object b) {
        if (a instanceof Number x && b instanceof Number y && !(a instanceof Boolean) && !(b instanceof Boolean)) {
            return x.doubleValue() == y.doubleValue();
        }
        return Objects.equals(a, b);
    }

    public static List<Map<String, Object>> listar(Conexao con, Object limite, String tabela, Object ref) {
        String sql = "SELECT * FROM trilha";
        List<Object> args = new ArrayList<>();
        List<String> cond = new ArrayList<>();
        if (tabela != null && !tabela.isEmpty()) {
            cond.add("tabela=?");
            args.add(tabela);
        }
        if (ref != null && !"".equals(ref)) {
            cond.add("ref=?");
            args.add(Py.str(ref));
        }
        if (!cond.isEmpty()) sql += " WHERE " + String.join(" AND ", cond);
        sql += " ORDER BY id DESC LIMIT ?";
        long lim = Py.truthy(limite) ? Py.toInt(limite) : 500;
        args.add(Math.max(1, Math.min(lim, 5000)));
        List<Map<String, Object>> out = new ArrayList<>();
        for (Row r : con.executeL(sql, args)) {
            Map<String, Object> d = r.dict();
            for (String k : List.of("antes", "depois")) d.put(k, Py.truthy(d.get(k)) ? Json.ler(Py.str(d.get(k))) : null);
            out.add(d);
        }
        return out;
    }
}
