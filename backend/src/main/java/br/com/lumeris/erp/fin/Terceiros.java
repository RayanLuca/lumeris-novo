package br.com.lumeris.erp.fin;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.base.Trilha;
import br.com.lumeris.erp.web.Pedido;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Predicate;

/**
 * Cadastro de terceiros (terceiros.py): empresas prestadoras e as pessoas delas, fora da folha. Rotas
 * /api/pessoas/terceiros[/id] e /api/pessoas/prestadoras[/id] — quem despacha /api/pessoas é o bloco Pessoas, que chama
 * Terceiros.rota(p) (ValueError vira 400 lá).
 */
public final class Terceiros {
    private Terceiros() {}

    static final String[][] DOCS = {{"aso_validade", "ASO"}, {"nr35_validade", "NR-35"}, {"nr10_validade", "NR-10"}};
    static final int ALERTA_DIAS = 30;
    static final List<String> FUNCOES = List.of("Instalador", "Eletricista", "Ajudante", "Encarregado", "Engenheiro", "Outro");

    /** fiscal_regras.cnpj_ok / cpf_ok (bloco Fiscal): padrão = porte fiel. */
    public static volatile Predicate<Object> cnpjOk = Terceiros::cnpjOkPadrao;
    public static volatile Predicate<Object> cpfOk = Terceiros::cpfOkPadrao;
    /** campo_app._ACORDAR.set() (app de campo): avisa que uma pessoa saiu. Padrão: nada. */
    public static volatile Runnable acordarCampo = () -> {};

    static String dig(Object v) {
        StringBuilder b = new StringBuilder();
        for (char c : Py.s(v).toCharArray()) if (Character.isDigit(c)) b.append(c);
        return b.toString();
    }

    static boolean todosIguais(String d) {
        return d.chars().distinct().count() == 1;
    }

    public static boolean cnpjOkPadrao(Object v) {
        String d = Py.s(v).replaceAll("\\D", "");
        if (d.length() != 14 || todosIguais(d)) return false;
        int[] p1 = {5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2};
        int[] p2 = {6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2};
        return d.charAt(12) == dv(d, p1) && d.charAt(13) == dv(d, p2);
    }

    static char dv(String base, int[] pesos) {
        int s = 0;
        for (int i = 0; i < pesos.length; i++) s += (base.charAt(i) - '0') * pesos[i];
        s %= 11;
        return s < 2 ? '0' : (char) ('0' + (11 - s));
    }

    public static boolean cpfOkPadrao(Object v) {
        String d = Py.s(v).replaceAll("\\D", "");
        if (d.length() != 11 || todosIguais(d)) return false;
        for (int n : new int[]{9, 10}) {
            int s = 0;
            for (int i = 0; i < n; i++) s += (d.charAt(i) - '0') * (n + 1 - i);
            s %= 11;
            if (!String.valueOf(d.charAt(n)).equals(String.valueOf(s < 2 ? 0 : 11 - s))) return false;
        }
        return true;
    }

    static String txt(Object v, int n) {
        String s = String.join(" ", Py.s(v).strip().split("\\s+")).strip();
        if (s.length() > n) s = s.substring(0, n);
        return s.isEmpty() ? null : s;
    }

    static String data(Object v) {
        if (v == null || "".equals(v)) return null;
        LocalDate d = Py.parseDate(v);
        if (d == null) throw new IllegalArgumentException("Data inválida.");
        return d.toString();
    }

    static String sitDoc(Object validade, LocalDate hoje) {
        if (!Py.truthy(validade)) return "sem";
        String s = Py.str(validade);
        LocalDate d = LocalDate.parse(s.length() > 10 ? s.substring(0, 10) : s);
        if (d.isBefore(hoje)) return "vencido";
        return ChronoUnit.DAYS.between(hoje, d) <= ALERTA_DIAS ? "vencendo" : "ok";
    }

    static long ativo(Map<String, Object> d) {
        return Py.truthy(d.getOrDefault("ativo", true)) ? 1L : 0L;
    }

    // ------------------------------------------------------------------ empresas prestadoras
    public static List<Map<String, Object>> empresas(Conexao con) {
        Map<Object, Object> n = new HashMap<>();
        for (Row r : con.execute("SELECT empresa_id, COUNT(*) q FROM terceiros WHERE ativo=1 GROUP BY empresa_id")) n.put(r.get("empresa_id"), r.get("q"));
        List<Map<String, Object>> out = new ArrayList<>();
        for (Row r : con.execute("SELECT * FROM terc_empresas ORDER BY ativo DESC, razao COLLATE NOCASE")) {
            Map<String, Object> d = r.dict();
            d.put("pessoas_ativas", n.getOrDefault(r.get("id"), 0L));
            out.add(d);
        }
        return out;
    }

    public static long salvarEmpresa(Conexao con, Map<String, Object> d, Long eid) {
        String razao = txt(d.get("razao"), 160);
        if (razao == null) throw new IllegalArgumentException("Informe a razão social da empresa.");
        String cnpj = dig(d.get("cnpj"));
        String cnpjV = cnpj.isEmpty() ? null : cnpj;
        if (cnpjV != null && !cnpjOk.test(cnpjV)) throw new IllegalArgumentException("CNPJ inválido.");
        Map<String, Object> vals = Py.map("razao", razao, "cnpj", cnpjV, "contato", txt(d.get("contato"), 120), "telefone", txt(d.get("telefone"), 40),
                "email", txt(d.get("email"), 160), "obs", txt(d.get("obs"), 1000), "ativo", ativo(d));
        return Db.comTrava(() -> {
            long id;
            if (cnpjV != null && con.execute("SELECT 1 FROM terc_empresas WHERE cnpj=? AND id<>?", cnpjV, eid != null ? eid : 0L).fetchone() != null) {
                throw new IllegalArgumentException("Já existe uma empresa com esse CNPJ.");
            }
            if (eid != null && eid != 0) {
                Row antes = con.execute("SELECT * FROM terc_empresas WHERE id=?", eid).fetchone();
                if (antes == null) throw new IllegalArgumentException("Empresa não encontrada.");
                List<Object> a = new ArrayList<>(vals.values());
                a.add(eid);
                con.executeL("UPDATE terc_empresas SET " + sets(vals) + " WHERE id=?", a);
                Trilha.registrar(con, "editar empresa terceira", "terc_empresas", Py.str(eid), antes.dict(), vals);
                id = eid;
            } else {
                List<Object> a = new ArrayList<>(vals.values());
                a.add(Py.agoraTxt());
                id = con.executeL("INSERT INTO terc_empresas (" + String.join(", ", vals.keySet()) + ", criado_em) VALUES (" + marcas(vals.size()) + ",?)", a).lastrowid;
                Trilha.registrar(con, "criar empresa terceira", "terc_empresas", Py.str(id), null, vals);
            }
            con.commit();
            return id;
        });
    }

    static String sets(Map<String, Object> vals) {
        List<String> s = new ArrayList<>();
        for (String k : vals.keySet()) s.add(k + "=?");
        return String.join(", ", s);
    }

    static String marcas(int n) {
        return String.join(",", java.util.Collections.nCopies(n, "?"));
    }

    public static void excluirEmpresa(Conexao con, long eid) {
        Db.comTrava(() -> {
            if (con.execute("SELECT 1 FROM terceiros WHERE empresa_id=?", eid).fetchone() != null) {
                throw new IllegalArgumentException("A empresa tem pessoas cadastradas. Mude a empresa delas ou marque a empresa como inativa.");
            }
            Row antes = con.execute("SELECT * FROM terc_empresas WHERE id=?", eid).fetchone();
            if (antes == null) throw new IllegalArgumentException("Empresa não encontrada.");
            con.execute("DELETE FROM terc_empresas WHERE id=?", eid);
            Trilha.registrar(con, "excluir empresa terceira", "terc_empresas", Py.str(eid), antes.dict(), null);
            con.commit();
        });
    }

    // ------------------------------------------------------------------ pessoas
    public static List<Map<String, Object>> pessoas(Conexao con) {
        LocalDate hoje = LocalDate.now();
        List<Map<String, Object>> out = new ArrayList<>();
        for (Row r : con.execute("SELECT t.*, e.razao AS empresa, e.ativo AS empresa_ativa FROM terceiros t "
                + "LEFT JOIN terc_empresas e ON e.id=t.empresa_id ORDER BY t.ativo DESC, t.nome COLLATE NOCASE")) {
            Map<String, Object> x = r.dict();
            Map<String, Object> docs = new LinkedHashMap<>();
            for (String[] dc : DOCS) docs.put(dc[1], sitDoc(x.get(dc[0]), hoje));
            x.put("docs", docs);
            x.put("alerta", docs.containsValue("vencido") ? "vencido" : docs.containsValue("vencendo") ? "vencendo" : null);
            out.add(x);
        }
        return out;
    }

    public static long salvarPessoa(Conexao con, Map<String, Object> d, Long tid) {
        String nome = txt(d.get("nome"), 120);
        if (nome == null) throw new IllegalArgumentException("Informe o nome.");
        String cpf0 = dig(d.get("cpf"));
        String cpf = cpf0.isEmpty() ? null : cpf0;
        if (cpf != null && !cpfOk.test(cpf)) throw new IllegalArgumentException("CPF inválido.");
        Object e0 = d.get("empresa_id");
        Long emp = e0 == null || "".equals(e0) ? null : Py.toInt(e0);
        if (emp != null && emp != 0 && con.execute("SELECT 1 FROM terc_empresas WHERE id=?", emp).fetchone() == null) {
            throw new IllegalArgumentException("Empresa não encontrada.");
        }
        Map<String, Object> vals = Py.map("nome", nome, "cpf", cpf, "telefone", txt(d.get("telefone"), 40), "funcao", txt(d.get("funcao"), 60),
                "empresa_id", emp, "obs", txt(d.get("obs"), 1000), "ativo", ativo(d));
        for (String[] dc : DOCS) vals.put(dc[0], data(d.get(dc[0])));
        return Db.comTrava(() -> {
            long id;
            if (cpf != null && con.execute("SELECT 1 FROM terceiros WHERE cpf=? AND id<>?", cpf, tid != null ? tid : 0L).fetchone() != null) {
                throw new IllegalArgumentException("Já existe uma pessoa com esse CPF.");
            }
            if (tid != null && tid != 0) {
                Row antes = con.execute("SELECT * FROM terceiros WHERE id=?", tid).fetchone();
                if (antes == null) throw new IllegalArgumentException("Pessoa não encontrada.");
                List<Object> a = new ArrayList<>(vals.values());
                a.add(Py.agoraTxt());
                a.add(tid);
                con.executeL("UPDATE terceiros SET " + sets(vals) + ", atualizado_em=? WHERE id=?", a);
                Trilha.registrar(con, "editar terceiro", "terceiros", Py.str(tid), antes.dict(), vals);
                if ((long) vals.get("ativo") == 0) acordarCampo.run();
                id = tid;
            } else {
                List<Object> a = new ArrayList<>(vals.values());
                a.add(Py.agoraTxt());
                id = con.executeL("INSERT INTO terceiros (" + String.join(", ", vals.keySet()) + ", criado_em) VALUES (" + marcas(vals.size()) + ",?)", a).lastrowid;
                Trilha.registrar(con, "criar terceiro", "terceiros", Py.str(id), null, vals);
            }
            if (id != 0) {
                Row r = emp != null && emp != 0 ? con.execute("SELECT razao FROM terc_empresas WHERE id=?", emp).fetchone() : null;
                con.execute("UPDATE campo_pessoas SET nome=?, empresa=? WHERE terc_id=?", nome, r != null ? r.get("razao") : null, id);
            }
            con.commit();
            return id;
        });
    }

    public static void excluirPessoa(Conexao con, long tid) {
        Db.comTrava(() -> {
            if (con.execute("SELECT 1 FROM campo_pessoas WHERE terc_id=?", tid).fetchone() != null) {
                throw new IllegalArgumentException("Esta pessoa tem login no App de campo. Marque como inativa em vez de excluir.");
            }
            Row antes = con.execute("SELECT * FROM terceiros WHERE id=?", tid).fetchone();
            if (antes == null) throw new IllegalArgumentException("Pessoa não encontrada.");
            con.execute("DELETE FROM terceiros WHERE id=?", tid);
            Trilha.registrar(con, "excluir terceiro", "terceiros", Py.str(tid), antes.dict(), null);
            con.commit();
        });
    }

    /** /api/pessoas/terceiros[/id] e /api/pessoas/prestadoras[/id]. */
    public static Object rota(Pedido p) {
        Conexao con = p.con();
        String m = p.method(), sub = p.parte(1);
        String rid = p.n() > 2 ? p.parte(2) : null;
        if (rid != null && (rid.isEmpty() || !rid.chars().allMatch(Character::isDigit))) throw new IllegalArgumentException("Registro não encontrado.");
        Long id = rid != null ? Long.parseLong(rid) : null;
        Map<String, Object> body = p.corpo();
        if (sub.equals("prestadoras")) {
            if (m.equals("POST")) salvarEmpresa(con, body, null);
            else if (m.equals("PUT") && id != null) salvarEmpresa(con, body, id);
            else if (m.equals("DELETE") && id != null) excluirEmpresa(con, id);
            return empresas(con);
        }
        if (m.equals("POST")) salvarPessoa(con, body, null);
        else if (m.equals("PUT") && id != null) salvarPessoa(con, body, id);
        else if (m.equals("DELETE") && id != null) excluirPessoa(con, id);
        return Py.map("pessoas", pessoas(con), "empresas", empresas(con), "funcoes", FUNCOES);
    }
}
