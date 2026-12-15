package br.com.lumeris.erp.estoque;

import static br.com.lumeris.erp.estoque.EstoqueBase.agora;
import static br.com.lumeris.erp.estoque.EstoqueBase.data;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Json;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.doc.Pdf;
import br.com.lumeris.erp.doc.PdfRico;
import br.com.lumeris.erp.doc.PdfRico.PaginaRica;
import br.com.lumeris.erp.web.Arquivo;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Bloco Estoque – Pedido de compra (estoque_pedidos.py). AGUARDANDO -> APROVADO -> ENVIADO -> RECEBIDO; ou CANCELADO.
 * Aprovar é de quem não é operador; só o pedido aguardando pode ser alterado; o pedido NÃO gera conta a pagar.
 */
public final class EstoquePedidos {
    private EstoquePedidos() {}

    public static final List<String> STATUS = List.of("AGUARDANDO", "APROVADO", "ENVIADO", "RECEBIDO", "CANCELADO");
    public static final Map<String, String> ROTULO = Map.of("AGUARDANDO", "Aguardando aprovação", "APROVADO", "Aprovado", "ENVIADO", "Enviado ao fornecedor",
            "RECEBIDO", "Recebido", "CANCELADO", "Cancelado");
    static final Map<String, List<String>> PASSOS = Map.of("aprovar", List.of("AGUARDANDO"), "enviar", List.of("APROVADO"),
            "receber", List.of("APROVADO", "ENVIADO"), "cancelar", List.of("AGUARDANDO", "APROVADO", "ENVIADO"), "reabrir", List.of("APROVADO", "CANCELADO"));
    static final Map<String, String> NOVO = Map.of("aprovar", "APROVADO", "enviar", "ENVIADO", "receber", "RECEBIDO", "cancelar", "CANCELADO",
            "reabrir", "AGUARDANDO");
    static final Map<String, String> CAMPO_DATA = Map.of("APROVADO", "aprovado_em", "ENVIADO", "enviado_em", "RECEBIDO", "recebido_em",
            "CANCELADO", "cancelado_em");

    record Linha(long iid, double qtd, double preco) {}

    static List<Linha> linhas(Conexao con, Object lista) {
        Map<Long, Map<String, Object>> cm = EstoqueBase.porId(EstoqueBase.itens(con));
        List<Linha> out = new ArrayList<>();
        Set<Long> vistos = new HashSet<>();
        int k = 0;
        for (Object o : Py.asList(lista)) {
            k++;
            Map<String, Object> x = Py.asMap(o);
            long iid = (long) Py.num(x.get("item_id"));
            double qtd = Py.num(x.get("qtd"));
            Map<String, Object> it = cm.get(iid);
            if (it == null) throw new IllegalArgumentException("Item " + k + ": escolha o produto.");
            if (vistos.contains(iid)) throw new IllegalArgumentException("\"" + it.get("nome") + "\" aparece duas vezes no pedido.");
            if (qtd <= 0) throw new IllegalArgumentException("\"" + it.get("nome") + "\": informe a quantidade.");
            Object pu = x.get("preco_unit");
            double preco = pu != null && !"".equals(pu) ? Py.num(pu) : Py.num(it.get("custo_medio"));
            if (preco < 0) throw new IllegalArgumentException("\"" + it.get("nome") + "\": preço inválido.");
            vistos.add(iid);
            out.add(new Linha(iid, qtd, Py.round(preco, 2)));
        }
        if (out.isEmpty()) throw new IllegalArgumentException("Inclua pelo menos um produto no pedido.");
        return out;
    }

    static Long forn(Conexao con, Object v) {
        long f = (long) Py.num(v);
        Long fid = f != 0 ? f : null;
        if (fid != null && con.execute("SELECT 1 FROM estoque_fornecedores WHERE id=?", fid).fetchone() == null) {
            throw new IllegalArgumentException("Fornecedor não encontrado.");
        }
        return fid;
    }

    static String empresa(Object e) {
        return "ILUMINAR".equals(e) || "LUMERIS".equals(e) ? (String) e : "ILUMINAR";
    }

    public static long criar(Conexao con, Map<String, Object> d, String quem) {
        List<Linha> linhas = linhas(con, d.get("itens"));
        Long fid = forn(con, d.get("fornecedor_id"));
        String data = data(Py.or(d.get("data"), LocalDate.now().toString()));
        String empresa = empresa(d.get("empresa"));
        return Db.comTrava(() -> {
            long pid = con.execute("INSERT INTO estoque_pedidos (data, fornecedor_id, empresa, status, obs, criado_por, criado_em) VALUES (?,?,?,?,?,?,?)",
                    data, fid, empresa, "AGUARDANDO", EstoqueBase.txtOuNulo(d.get("obs")), quem, agora()).lastrowid;
            for (Linha l : linhas) {
                con.execute("INSERT INTO estoque_pedido_itens (pedido_id, item_id, qtd, preco_unit) VALUES (?,?,?,?)", pid, l.iid(), l.qtd(), l.preco());
            }
            con.commit();
            return pid;
        });
    }

    public static void alterar(Conexao con, long pid, Map<String, Object> d) {
        Row p = con.execute("SELECT status FROM estoque_pedidos WHERE id=?", pid).fetchone();
        if (p == null) throw new IllegalArgumentException("Pedido não encontrado.");
        if (!"AGUARDANDO".equals(p.get("status"))) {
            throw new IllegalArgumentException("Só o pedido aguardando aprovação pode ser alterado. Reabra o pedido para mudar.");
        }
        List<Linha> linhas = linhas(con, d.get("itens"));
        Long fid = forn(con, d.get("fornecedor_id"));
        String empresa = empresa(d.get("empresa"));
        String data = data(Py.or(d.get("data"), LocalDate.now().toString()));
        Db.comTrava(() -> {
            con.execute("UPDATE estoque_pedidos SET data=?, fornecedor_id=?, empresa=?, obs=? WHERE id=?", data, fid, empresa, EstoqueBase.txtOuNulo(d.get("obs")), pid);
            con.execute("DELETE FROM estoque_pedido_itens WHERE pedido_id=?", pid);
            for (Linha l : linhas) {
                con.execute("INSERT INTO estoque_pedido_itens (pedido_id, item_id, qtd, preco_unit) VALUES (?,?,?,?)", pid, l.iid(), l.qtd(), l.preco());
            }
            con.commit();
        });
    }

    public static String mudar(Conexao con, long pid, String acao, String papel, String quem, Long nfId) {
        if (!PASSOS.containsKey(acao)) throw new IllegalArgumentException("Ação inválida.");
        if (acao.equals("aprovar") && "operador".equals(papel)) {
            throw new SecurityException("Aprovar o pedido é com o financeiro (master ou quem tem Contas a pagar).");
        }
        return Db.comTrava(() -> {
            Row p = con.execute("SELECT status FROM estoque_pedidos WHERE id=?", pid).fetchone();
            if (p == null) throw new IllegalArgumentException("Pedido não encontrado.");
            String st = p.str("status");
            if (!PASSOS.get(acao).contains(st)) {
                throw new IllegalArgumentException("O pedido está " + ROTULO.get(st).toLowerCase() + ": não dá para " + acao + ".");
            }
            String novo = NOVO.get(acao);
            List<String> sets = new ArrayList<>(List.of("status=?"));
            List<Object> args = new ArrayList<>(List.of(novo));
            if (CAMPO_DATA.containsKey(novo)) {
                sets.add(CAMPO_DATA.get(novo) + "=?");
                args.add(agora());
            }
            if (novo.equals("APROVADO")) {
                sets.add("aprovado_por=?");
                args.add(quem);
            }
            if (novo.equals("AGUARDANDO")) sets.addAll(List.of("aprovado_em=NULL", "aprovado_por=NULL", "enviado_em=NULL", "cancelado_em=NULL"));
            if (nfId != null && nfId != 0) {
                sets.add("nf_id=?");
                args.add(nfId);
            }
            args.add(pid);
            con.executeL("UPDATE estoque_pedidos SET " + String.join(", ", sets) + " WHERE id=?", args);
            con.commit();
            return novo;
        });
    }

    public static void excluir(Conexao con, long pid) {
        Row p = con.execute("SELECT status FROM estoque_pedidos WHERE id=?", pid).fetchone();
        if (p == null) throw new IllegalArgumentException("Pedido não encontrado.");
        if (!List.of("AGUARDANDO", "CANCELADO").contains(p.str("status"))) {
            throw new IllegalArgumentException("Só dá para excluir pedido aguardando aprovação ou cancelado.");
        }
        Db.comTrava(() -> {
            con.execute("DELETE FROM estoque_pedido_itens WHERE pedido_id=?", pid);
            con.execute("DELETE FROM estoque_pedidos WHERE id=?", pid);
            con.commit();
        });
    }

    public static List<Map<String, Object>> listar(Conexao con, Long pid) {
        Map<Long, Row> nomes = new HashMap<>();
        for (Row r : con.execute("SELECT id, nome, codigo, unidade FROM estoque_itens")) nomes.put(r.lng("id"), r);
        Map<Long, List<Map<String, Object>>> linhas = new HashMap<>();
        boolean um = pid != null && pid != 0;
        for (Row r : um ? con.execute("SELECT * FROM estoque_pedido_itens WHERE pedido_id=?", pid) : con.execute("SELECT * FROM estoque_pedido_itens")) {
            Row it = nomes.get(r.lng("item_id"));
            linhas.computeIfAbsent(r.lng("pedido_id"), k -> new ArrayList<>()).add(Py.map("item_id", r.get("item_id"),
                    "nome", it != null ? it.get("nome") : "(produto excluído)", "codigo", it != null ? it.get("codigo") : null,
                    "unidade", it != null ? it.get("unidade") : null, "qtd", r.get("qtd"), "preco_unit", r.get("preco_unit"),
                    "total", Py.round(r.num("qtd") * r.num("preco_unit"), 2)));
        }
        List<Map<String, Object>> out = new ArrayList<>();
        String sql = "SELECT p.*, f.nome fornecedor, f.cnpj fornecedor_cnpj FROM estoque_pedidos p "
                + "LEFT JOIN estoque_fornecedores f ON f.id=p.fornecedor_id" + (um ? " WHERE p.id=?" : "") + " ORDER BY p.id DESC";
        for (Row p : um ? con.execute(sql, pid) : con.execute(sql)) {
            List<Map<String, Object>> l = new ArrayList<>(linhas.getOrDefault(p.lng("id"), List.of()));
            l.sort(Comparator.comparing(x -> Py.str(x.get("nome")).toUpperCase()));
            double tot = 0;
            for (Map<String, Object> x : l) tot += (Double) x.get("total");
            Map<String, Object> d = p.dict();
            d.put("rotulo", ROTULO.getOrDefault(p.str("status"), p.str("status")));
            d.put("itens", l);
            d.put("total", Py.round(tot, 2));
            out.add(d);
        }
        return out;
    }

    public static Map<String, Object> obter(Conexao con, long pid) {
        List<Map<String, Object>> r = listar(con, pid);
        if (r.isEmpty()) throw new IllegalArgumentException("Pedido não encontrado.");
        return r.get(0);
    }

    // ------------------------------------------------------------------ PDF (A4 retrato)
    static String doc(Object v) {
        String d = Py.s(v).replaceAll("\\D", "");
        if (d.length() == 14) return d.substring(0, 2) + "." + d.substring(2, 5) + "." + d.substring(5, 8) + "/" + d.substring(8, 12) + "-" + d.substring(12);
        if (d.length() == 11) return d.substring(0, 3) + "." + d.substring(3, 6) + "." + d.substring(6, 9) + "-" + d.substring(9);
        return Py.truthy(v) ? Py.str(v) : "";
    }

    static String brl(Object v) {
        return "R$ " + Py.brl(Py.num(v));
    }

    /** Quantidade no formato brasileiro: inteira sem casas, senão até 3 casas. */
    static String qtd(Object v0) {
        double v = Py.num(v0);
        String s = Math.abs(v - Math.rint(v)) < 1e-9 ? Py.fmtMilhar(v, 0) : Py.fmtMilhar(v, 3).replaceAll("0+$", "");
        return s.replace(",", "X").replace(".", ",").replace("X", ".");
    }

    static Map<String, Object> empresaDados(Conexao con, Object emp) {
        Row r = con.execute("SELECT dados FROM fiscal_empresas WHERE empresa=?", Py.or(emp, "ILUMINAR")).fetchone();
        return r != null && Py.truthy(r.get("dados")) ? Py.asMap(Json.lerEstrito(r.str("dados"))) : new LinkedHashMap<>();
    }

    public static Arquivo pdf(Conexao con, long pid) {
        Map<String, Object> p = obter(con, pid);
        Map<String, Object> e = empresaDados(con, p.get("empresa"));
        Row f = Py.truthy(p.get("fornecedor_id")) ? con.execute("SELECT * FROM estoque_fornecedores WHERE id=?", p.get("fornecedor_id")).fetchone() : null;
        double W = Pdf.A4[0], H = Pdf.A4[1], M = 40;
        List<PaginaRica> paginas = new ArrayList<>();
        PaginaRica[] pg = new PaginaRica[1];
        double[] y = {0};
        Runnable nova = () -> {
            pg[0] = new PaginaRica(Pdf.A4);
            paginas.add(pg[0]);
            y[0] = M;
        };
        Runnable cabecalho = () -> {
            pg[0].caixa(M, y[0], W - 2 * M, 18, "#1E1E1E");
            Object[][] cols = {{M + 6, "Código", "e"}, {M + 70, "Produto", "e"}, {W - M - 200, "Un.", "e"}, {W - M - 150, "Qtd", "d"},
                    {W - M - 80, "Preço un.", "d"}, {W - M - 6, "Total", "d"}};
            for (Object[] c : cols) pg[0].escrever((Double) c[0], y[0] + 12.5, c[1], 8.5, true, "#FFFFFF", (String) c[2], 0);
            y[0] += 22;
        };
        nova.run();
        pg[0].caixa(M, y[0], W - 2 * M, 4, "#F2B705");
        y[0] += 18;
        pg[0].escrever(M, y[0] + 12, Py.or(e.get("razao"), p.get("empresa")), 13, true, "#1E1E1E", "e", 0);
        pg[0].escrever(W - M, y[0] + 12, String.format("PEDIDO DE COMPRA Nº %04d", Py.toInt(p.get("id"))), 13, true, "#1E1E1E", "d", 0);
        y[0] += 20;
        List<String> partes = new ArrayList<>();
        for (String k : List.of("logradouro", "numero", "bairro", "municipio", "uf")) if (Py.truthy(e.get(k))) partes.add(Py.str(e.get(k)));
        String ender = String.join(", ", partes);
        pg[0].escrever(M, y[0] + 9, "CNPJ " + doc(e.get("cnpj")) + (Py.truthy(e.get("ie")) ? " · IE " + Py.str(e.get("ie")) : ""), 8.5, false, "#444444", "e", 0);
        pg[0].escrever(W - M, y[0] + 9, "Data " + EstoqueBase.br(Py.str(p.get("data"))) + " · " + ROTULO.get(Py.str(p.get("status"))), 8.5, false, "#444444", "d", 0);
        y[0] += 13;
        if (!ender.isEmpty()) {
            pg[0].escrever(M, y[0] + 9, ender + (Py.truthy(e.get("cep")) ? " · CEP " + Py.str(e.get("cep")) : ""), 8.5, false, "#444444", "e", W - 2 * M);
            y[0] += 13;
        }
        y[0] += 10;
        pg[0].caixa(M, y[0], W - 2 * M, 58, "#F5F5F5", "#DDDDDD", 0.8);
        pg[0].escrever(M + 10, y[0] + 15, "FORNECEDOR", 7.5, true, "#777777", "e", 0);
        if (f != null) {
            pg[0].escrever(M + 10, y[0] + 30, f.get("nome"), 11, true, "#1E1E1E", "e", W - 2 * M - 20);
            List<String> l = new ArrayList<>();
            for (String x : new String[]{Py.truthy(f.get("cnpj")) ? "CNPJ " + doc(f.get("cnpj")) : "", f.s("contato"), f.s("telefone"), f.s("email")}) {
                if (!x.isEmpty()) l.add(x);
            }
            pg[0].escrever(M + 10, y[0] + 45, String.join(" · ", l), 8.5, false, "#444444", "e", W - 2 * M - 20);
        } else {
            pg[0].escrever(M + 10, y[0] + 32, "A definir (cotação)", 11, true, "#777777", "e", 0);
        }
        y[0] += 72;
        cabecalho.run();
        List<Object> itens = Py.asList(p.get("itens"));
        for (int k = 0; k < itens.size(); k++) {
            Map<String, Object> it = Py.asMap(itens.get(k));
            if (y[0] > H - 120) {
                nova.run();
                cabecalho.run();
            }
            if (k % 2 == 1) pg[0].caixa(M, y[0] - 4, W - 2 * M, 16, "#FAFAFA");
            pg[0].escrever(M + 6, y[0] + 8, Py.s(it.get("codigo")), 8.5, false, "#1E1E1E", "e", 60);
            pg[0].escrever(M + 70, y[0] + 8, it.get("nome"), 8.5, false, "#1E1E1E", "e", W - 2 * M - 280);
            pg[0].escrever(W - M - 200, y[0] + 8, Py.or(it.get("unidade"), "UN"), 8.5, false, "#1E1E1E", "e", 0);
            pg[0].escrever(W - M - 150, y[0] + 8, qtd(it.get("qtd")), 8.5, false, "#1E1E1E", "d", 0);
            pg[0].escrever(W - M - 80, y[0] + 8, brl(it.get("preco_unit")), 8.5, false, "#1E1E1E", "d", 0);
            pg[0].escrever(W - M - 6, y[0] + 8, brl(it.get("total")), 8.5, false, "#1E1E1E", "d", 0);
            y[0] += 16;
        }
        pg[0].traco(M, y[0], W - M, y[0], "#1E1E1E", 0.8);
        y[0] += 6;
        pg[0].escrever(W - M - 80, y[0] + 11, itens.size() + " produto(s) · Total estimado", 9, true, "#1E1E1E", "d", 0);
        pg[0].escrever(W - M - 6, y[0] + 11, brl(p.get("total")), 10, true, "#1E1E1E", "d", 0);
        y[0] += 26;
        pg[0].escrever(M, y[0] + 8, "Preços estimados pelo custo médio do nosso estoque; o fornecedor confirma o valor e o prazo de entrega.", 8, false, "#666666", "e", 0);
        y[0] += 14;
        if (Py.truthy(p.get("obs"))) y[0] = pg[0].paragrafo(M, y[0], "Observações: " + Py.str(p.get("obs")), 9, W - 2 * M, "#333333", 1.45, false, 0) + 6;
        if (y[0] > H - 110) nova.run();
        double yb = H - 90;
        for (Object[] c : new Object[][]{{M, "Solicitado por"}, {W / 2 + 10, "Aprovado por"}}) {
            double x0 = (Double) c[0];
            String rot = (String) c[1];
            pg[0].traco(x0, yb, x0 + (W / 2 - M - 10), yb, "#999999", 0.6);
            String nome = Py.s(rot.equals("Solicitado por") ? p.get("criado_por") : p.get("aprovado_por"));
            pg[0].escrever(x0, yb + 12, rot + (nome.isEmpty() ? "" : ": " + nome), 8.5, false, "#444444", "e", 0);
        }
        if (Py.truthy(p.get("aprovado_em"))) {
            String a = Py.str(p.get("aprovado_em"));
            pg[0].escrever(W / 2 + 10, yb + 24, "em " + a.substring(8, 10) + "/" + a.substring(5, 7) + "/" + a.substring(0, 4), 8, false, "#666666", "e", 0);
        }
        String n = String.format("%04d", Py.toInt(p.get("id")));
        return new Arquivo(PdfRico.montar(paginas, "Pedido de compra " + n), "application/pdf", "pedido_compra_" + n + ".pdf");
    }
}
