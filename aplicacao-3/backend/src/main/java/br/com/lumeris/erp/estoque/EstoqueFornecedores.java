package br.com.lumeris.erp.estoque;

import static br.com.lumeris.erp.estoque.EstoqueBase.FORA_FORNECEDOR;
import static br.com.lumeris.erp.estoque.EstoqueBase.agora;
import static br.com.lumeris.erp.estoque.EstoqueBase.norm;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Bloco Estoque – Fornecedores (estoque_fornecedores.py): cadastro pelo CNPJ das notas recebidas (ou à mão), nomes
 * digitados nas compras ligados ao cadastro, soma das compras pelas notas recebidas.
 */
public final class EstoqueFornecedores {
    private EstoqueFornecedores() {}

    public static final List<String> CAMPOS = List.of("nome", "fantasia", "telefone", "email", "contato", "cidade", "obs");

    static String cnpj(Object v) {
        String d = Py.s(v).replaceAll("\\D", "");
        if (!d.isEmpty() && d.length() != 11 && d.length() != 14) {
            throw new IllegalArgumentException("CNPJ (ou CPF) inválido: use 14 dígitos (ou 11 para CPF).");
        }
        return d.isEmpty() ? null : d;
    }

    /** Entradas que não são compra de fornecedor: ajuste de inventário, retorno de obra. */
    public static boolean nomeFora(Object nome) {
        String n = norm(nome);
        return n.isEmpty() || FORA_FORNECEDOR.contains(n) || n.startsWith("AJUSTE") || n.startsWith("RETORNO");
    }

    /** Cria o cadastro de cada CNPJ das notas recebidas que ainda não tem. */
    public static int sincronizar(Conexao con) {
        List<Row> novos = con.execute(
                "SELECT r.emitente_cnpj cnpj, (SELECT r2.emitente FROM fiscal_recebidas r2 WHERE r2.emitente_cnpj=r.emitente_cnpj "
                        + "ORDER BY r2.emissao DESC, r2.id DESC LIMIT 1) nome FROM fiscal_recebidas r "
                        + "WHERE COALESCE(r.emitente_cnpj,'')<>'' AND NOT EXISTS (SELECT 1 FROM estoque_fornecedores f WHERE f.cnpj=r.emitente_cnpj) "
                        + "GROUP BY r.emitente_cnpj").fetchall();
        if (novos.isEmpty()) return 0;
        Db.comTrava(() -> {
            for (Row r : novos) {
                con.execute("INSERT INTO estoque_fornecedores (cnpj, nome, origem, criado_em) VALUES (?,?,?,?) ON CONFLICT(cnpj) DO NOTHING",
                        r.get("cnpj"), Py.str(Py.or(r.get("nome"), r.get("cnpj"))).strip(), "notas", agora());
            }
            con.commit();
        });
        return novos.size();
    }

    static Map<Long, List<String>> ligados(Conexao con) {
        Map<Long, List<String>> out = new HashMap<>();
        for (Row r : con.execute("SELECT nome, fornecedor_id FROM estoque_forn_nomes WHERE fornecedor_id IS NOT NULL")) {
            out.computeIfAbsent(r.lng("fornecedor_id"), k -> new ArrayList<>()).add(r.str("nome"));
        }
        return out;
    }

    static String max(String a, String b) {
        return a.compareTo(b) >= 0 ? a : b;
    }

    /** Fornecedores com a soma das compras no período (vazio = tudo). */
    public static List<Map<String, Object>> listar(Conexao con, String de, String ate) {
        sincronizar(con);
        String filtro = "";
        List<Object> args = new ArrayList<>();
        if (Py.truthy(de)) {
            filtro += " AND emissao>=?";
            args.add(de);
        }
        if (Py.truthy(ate)) {
            filtro += " AND emissao<=?";
            args.add(ate);
        }
        Map<String, Map<String, Object>> notas = new HashMap<>();
        for (Row r : con.executeL("SELECT emitente_cnpj cnpj, tipo, COUNT(*) n, SUM(valor) v, MAX(emissao) ult FROM fiscal_recebidas "
                + "WHERE COALESCE(situacao,'')<>'cancelada' AND COALESCE(emitente_cnpj,'')<>''" + filtro + " GROUP BY emitente_cnpj, tipo", args)) {
            Map<String, Object> x = notas.computeIfAbsent(r.str("cnpj"), k -> Py.map("mercadoria", 0.0, "servico", 0.0, "notas", 0L, "ultima", ""));
            String k = "NFSE".equals(r.get("tipo")) ? "servico" : "mercadoria";
            x.put(k, (Double) x.get(k) + r.num("v"));
            x.put("notas", (Long) x.get("notas") + r.lng("n"));
            x.put("ultima", max((String) x.get("ultima"), r.s("ult")));
        }
        Map<String, Object[]> ent = new HashMap<>();
        String fe = filtro.replace("emissao", "data");
        for (Row r : con.executeL("SELECT fornecedor, COUNT(*) n, SUM(qtd*preco_unit) v, MAX(data) ult FROM estoque_entradas "
                + "WHERE fornecedor IS NOT NULL" + fe + " GROUP BY fornecedor", args)) {
            Object[] x = ent.computeIfAbsent(norm(r.get("fornecedor")), k -> new Object[]{0L, 0.0, ""});
            x[0] = (Long) x[0] + r.lng("n");
            x[1] = (Double) x[1] + r.num("v");
            x[2] = max((String) x[2], r.s("ult"));
        }
        Map<Long, List<String>> lig = ligados(con);
        List<Map<String, Object>> out = new ArrayList<>();
        for (Row f : con.execute("SELECT * FROM estoque_fornecedores ORDER BY nome COLLATE NOCASE")) {
            Map<String, Object> n = notas.getOrDefault(f.str("cnpj"), Py.map("mercadoria", 0.0, "servico", 0.0, "notas", 0L, "ultima", ""));
            long eN = 0;
            double eV = 0;
            String eU = "";
            for (String nome : lig.getOrDefault(f.lng("id"), List.of())) {
                Object[] x = ent.get(nome);
                if (x != null) {
                    eN += (Long) x[0];
                    eV += (Double) x[1];
                    eU = max(eU, (String) x[2]);
                }
            }
            Map<String, Object> d = f.dict();
            double merc = (Double) n.get("mercadoria"), serv = (Double) n.get("servico");
            d.put("mercadoria", Py.round(merc, 2));
            d.put("servico", Py.round(serv, 2));
            d.put("total", Py.round(merc + serv, 2));
            d.put("notas", n.get("notas"));
            d.put("entradas_estoque", Py.round(eV, 2));
            d.put("entradas_n", eN);
            d.put("nomes", lig.getOrDefault(f.lng("id"), List.of()));
            String u = max((String) n.get("ultima"), eU);
            d.put("ultima_compra", u.isEmpty() ? null : u);
            out.add(d);
        }
        out.sort(Comparator.<Map<String, Object>>comparingDouble(x -> -(Double) x.get("total")).thenComparingDouble(x -> -(Double) x.get("entradas_estoque"))
                .thenComparing(x -> Py.str(x.get("nome")).toUpperCase()));
        return out;
    }

    public static long salvar(Conexao con, Map<String, Object> d, Long fid0) {
        Long fid = fid0 != null && fid0 != 0 ? fid0 : null;
        String nome = Py.s(d.get("nome")).strip();
        if (nome.isEmpty()) throw new IllegalArgumentException("Informe o nome do fornecedor.");
        String cnpj = cnpj(d.get("cnpj"));
        if (cnpj != null && con.execute("SELECT 1 FROM estoque_fornecedores WHERE cnpj=? AND id<>?", cnpj, fid != null ? fid : 0L).fetchone() != null) {
            throw new IllegalArgumentException("Já existe um fornecedor com esse CNPJ.");
        }
        List<Object> vals = new ArrayList<>();
        vals.add(nome);
        for (String k : CAMPOS.subList(1, CAMPOS.size())) vals.add(EstoqueBase.txtOuNulo(d.get(k)));
        vals.add(EstoqueBase.zeroFalso(d.get("ativo")) ? 0 : 1);
        vals.add(cnpj);
        return Db.comTrava(() -> {
            long id;
            if (fid != null) {
                if (con.execute("SELECT 1 FROM estoque_fornecedores WHERE id=?", fid).fetchone() == null) throw new IllegalArgumentException("Fornecedor não encontrado.");
                List<String> sets = new ArrayList<>();
                for (String k : CAMPOS) sets.add(k + "=?");
                vals.add(fid);
                con.executeL("UPDATE estoque_fornecedores SET " + String.join(", ", sets) + ", ativo=?, cnpj=? WHERE id=?", vals);
                id = fid;
            } else {
                vals.add("manual");
                vals.add(agora());
                id = con.executeL("INSERT INTO estoque_fornecedores (" + String.join(", ", CAMPOS) + ", ativo, cnpj, origem, criado_em) VALUES ("
                        + EstoqueBase.marcas(CAMPOS.size() + 2) + ",?,?)", vals).lastrowid;
            }
            con.commit();
            return id;
        });
    }

    public static void excluir(Conexao con, long fid) {
        Row f = con.execute("SELECT cnpj FROM estoque_fornecedores WHERE id=?", fid).fetchone();
        if (f == null) throw new IllegalArgumentException("Fornecedor não encontrado.");
        if ((Py.truthy(f.get("cnpj")) && con.execute("SELECT 1 FROM fiscal_recebidas WHERE emitente_cnpj=?", f.get("cnpj")).fetchone() != null)
                || con.execute("SELECT 1 FROM estoque_pedidos WHERE fornecedor_id=?", fid).fetchone() != null) {
            throw new IllegalArgumentException("Fornecedor com notas ou pedidos não pode ser excluído: desative-o.");
        }
        Db.comTrava(() -> {
            con.execute("DELETE FROM estoque_forn_nomes WHERE fornecedor_id=?", fid);
            con.execute("UPDATE estoque_itens SET fornecedor_id=NULL WHERE fornecedor_id=?", fid);
            con.execute("DELETE FROM estoque_fornecedores WHERE id=?", fid);
            con.commit();
        });
    }

    public static Map<String, Object> detalhe(Conexao con, long fid) {
        Row f = con.execute("SELECT * FROM estoque_fornecedores WHERE id=?", fid).fetchone();
        if (f == null) throw new IllegalArgumentException("Fornecedor não encontrado.");
        List<Map<String, Object>> notas = Py.truthy(f.get("cnpj")) ? Row.dicts(con.execute(
                "SELECT id, tipo, numero, emissao, valor, situacao, empresa FROM fiscal_recebidas WHERE emitente_cnpj=? "
                        + "ORDER BY emissao DESC, id DESC", Py.or(f.get("cnpj"), "-")).fetchall()) : new ArrayList<>();
        List<String> nomes = new ArrayList<>();
        for (Row r : con.execute("SELECT nome FROM estoque_forn_nomes WHERE fornecedor_id=?", fid)) nomes.add(r.str("nome"));
        Map<Long, Map<String, Object>> itens = new LinkedHashMap<>();
        for (Row e : con.execute("SELECT e.data, e.fornecedor, e.nf, e.item_id, e.qtd, e.preco_unit, i.nome, i.codigo FROM estoque_entradas e "
                + "JOIN estoque_itens i ON i.id=e.item_id ORDER BY e.data, e.id")) {
            if (!nomes.contains(norm(e.get("fornecedor")))) continue;
            Map<String, Object> x = itens.computeIfAbsent(e.lng("item_id"), k -> Py.map("item_id", k, "nome", e.get("nome"), "codigo", e.get("codigo"),
                    "qtd", 0.0, "valor", 0.0, "compras", 0L, "ultima", null, "ultimo_preco", null));
            x.put("qtd", (Double) x.get("qtd") + e.num("qtd"));
            x.put("valor", Py.round((Double) x.get("valor") + e.num("qtd") * e.num("preco_unit"), 2));
            x.put("compras", (Long) x.get("compras") + 1);
            x.put("ultima", e.get("data"));
            x.put("ultimo_preco", e.num("preco_unit"));
        }
        List<Map<String, Object>> pedidos = Row.dicts(con.execute(
                "SELECT p.id, p.data, p.status, (SELECT SUM(qtd*COALESCE(preco_unit,0)) FROM estoque_pedido_itens WHERE pedido_id=p.id) total "
                        + "FROM estoque_pedidos p WHERE p.fornecedor_id=? ORDER BY p.id DESC", fid).fetchall());
        List<Map<String, Object>> li = new ArrayList<>(itens.values());
        li.sort(Comparator.comparingDouble(x -> -(Double) x.get("valor")));
        Map<String, Object> out = f.dict();
        out.put("notas", notas);
        out.put("nomes", nomes);
        out.put("itens", li);
        out.put("pedidos", pedidos);
        out.put("produtos_preferidos", Row.dicts(con.execute("SELECT id, nome, codigo FROM estoque_itens WHERE fornecedor_id=? ORDER BY nome", fid).fetchall()));
        return out;
    }

    /** Nomes digitados nas compras do estoque, com o cadastro ligado (ou a sugestão pelo nome). */
    public static List<Map<String, Object>> nomes(Conexao con) {
        sincronizar(con);
        List<Row> forns = con.execute("SELECT id, nome, fantasia, cnpj FROM estoque_fornecedores WHERE ativo<>0").fetchall();
        Map<String, Object> lig = new HashMap<>();
        for (Row r : con.execute("SELECT nome, fornecedor_id FROM estoque_forn_nomes")) lig.put(r.str("nome"), r.get("fornecedor_id"));
        Map<String, Map<String, Object>> grupos = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT fornecedor, COUNT(*) n, SUM(qtd*preco_unit) v, MAX(data) ult FROM estoque_entradas "
                + "WHERE fornecedor IS NOT NULL GROUP BY fornecedor")) {
            if (nomeFora(r.get("fornecedor"))) continue;
            String k = norm(r.get("fornecedor"));
            Map<String, Object> g = grupos.computeIfAbsent(k, kk -> Py.map("nome", kk, "exemplo", r.get("fornecedor"), "compras", 0L, "valor", 0.0, "ultima", ""));
            g.put("compras", (Long) g.get("compras") + r.lng("n"));
            g.put("valor", Py.round((Double) g.get("valor") + r.num("v"), 2));
            g.put("ultima", max((String) g.get("ultima"), r.s("ult")));
        }
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map.Entry<String, Map<String, Object>> e : grupos.entrySet()) {
            String k = e.getKey();
            Object fid = lig.get(k);
            Map<String, Object> sug = null;
            if (!Py.truthy(fid)) {
                List<String> palavras = new ArrayList<>();
                for (String p : k.split("[^A-Z0-9]+")) if (p.length() >= 3) palavras.add(p);
                List<Row> cand = new ArrayList<>();
                for (Row f : forns) if (!palavras.isEmpty() && norm(Py.str(f.get("nome")) + " " + Py.s(f.get("fantasia"))).contains(palavras.get(0))) cand.add(f);
                if (cand.size() == 1) sug = Py.map("id", cand.get(0).get("id"), "nome", cand.get(0).get("nome"));
            }
            Map<String, Object> x = new LinkedHashMap<>(e.getValue());
            x.put("fornecedor_id", fid);
            x.put("sugestao", sug);
            out.add(x);
        }
        out.sort(Comparator.<Map<String, Object>, Boolean>comparing(x -> x.get("fornecedor_id") != null).thenComparingDouble(x -> -(Double) x.get("valor")));
        return out;
    }

    /** [{nome, fornecedor_id}] (fornecedor_id vazio desliga). */
    public static List<Map<String, Object>> ligar(Conexao con, Object lista) {
        Db.comTrava(() -> {
            for (Object o : Py.asList(lista)) {
                Map<String, Object> x = Py.asMap(o);
                String k = norm(x.get("nome"));
                if (k.isEmpty()) continue;
                long fidN = (long) Py.num(x.get("fornecedor_id"));
                Long fid = fidN != 0 ? fidN : null;
                if (fid != null && con.execute("SELECT 1 FROM estoque_fornecedores WHERE id=?", fid).fetchone() == null) {
                    con.rollback();
                    throw new IllegalArgumentException("Fornecedor não encontrado.");
                }
                if (fid != null) {
                    con.execute("INSERT INTO estoque_forn_nomes (nome, fornecedor_id) VALUES (?,?) "
                            + "ON CONFLICT(nome) DO UPDATE SET fornecedor_id=excluded.fornecedor_id", k, fid);
                } else {
                    con.execute("DELETE FROM estoque_forn_nomes WHERE nome=?", k);
                }
            }
            con.commit();
        });
        return nomes(con);
    }

    public static Object fornecedorDoNome(Conexao con, Object nome) {
        Row r = con.execute("SELECT fornecedor_id FROM estoque_forn_nomes WHERE nome=?", norm(nome)).fetchone();
        return r != null ? r.get("fornecedor_id") : null;
    }
}
