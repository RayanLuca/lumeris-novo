package br.com.lumeris.erp.estoque;

import static br.com.lumeris.erp.estoque.EstoqueBase.agora;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Json;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;

/**
 * Controle financeiro do estoque – pendências (estoque_fin_pendencias.py): compra sem conta a pagar, valor da nota diferente
 * da conta, custo de estoque sem nota, liberações em aberto, e a ação que resolve cada uma.
 */
public final class EstoqueFinPendencias {
    private EstoqueFinPendencias() {}

    /** Entradas de compra a partir de `desde`, agrupadas por nota (nf_id) ou por fornecedor + NF + data. */
    static Map<String, Map<String, Object>> gruposEntradas(Conexao con, String desde) {
        Map<String, Map<String, Object>> g = new LinkedHashMap<>();
        for (Row e : con.execute("SELECT * FROM estoque_entradas WHERE data>=? ORDER BY data, id", desde)) {
            if (EstoqueFinTeto.fora(e.get("fornecedor"))) continue;
            String k = Py.truthy(e.get("nf_id")) ? "nf:" + e.get("nf_id")
                    : "g:" + EstoqueBase.norm(e.get("fornecedor")) + "|" + Py.s(e.get("nf")).strip() + "|" + e.get("data");
            Map<String, Object> x = g.computeIfAbsent(k, kk -> Py.map("chave", kk, "nf_id", e.get("nf_id"), "fornecedor", e.get("fornecedor"), "nf", e.get("nf"),
                    "data", e.get("data"), "valor", 0.0, "itens", 0L, "ids", new ArrayList<Long>()));
            x.put("valor", Py.round((Double) x.get("valor") + e.num("qtd") * e.num("preco_unit"), 2));
            x.put("itens", (Long) x.get("itens") + 1);
            Py.asList(x.get("ids")).add(e.lng("id"));
        }
        return g;
    }

    static final List<String> ORDEM = List.of("sem_conta", "valor", "custo_sem_nota");

    public static Map<String, Object> pendencias(Conexao con, LocalDate hoje0) {
        LocalDate hoje = hoje0 != null ? hoje0 : LocalDate.now();
        String desde = Py.str(EstoqueFinTeto.config(con, hoje).get("desde"));
        Set<String> disp = new HashSet<>();
        for (Row r : con.execute("SELECT tipo, ref FROM estoque_dispensas")) disp.add(r.str("tipo") + "\u0000" + r.str("ref"));
        Map<Long, Row> nfs = new HashMap<>();
        for (Row r : con.execute("SELECT * FROM estoque_nf")) nfs.put(r.lng("id"), r);
        List<Map<String, Object>> lista = new ArrayList<>();
        for (Map.Entry<String, Map<String, Object>> en : gruposEntradas(con, desde).entrySet()) {
            String k = en.getKey();
            Map<String, Object> g = en.getValue();
            Row nf = Py.truthy(g.get("nf_id")) ? nfs.get(Py.toInt(g.get("nf_id"))) : null;
            Map<String, Object> base = new LinkedHashMap<>();
            for (String kk : List.of("chave", "fornecedor", "nf", "data", "itens")) base.put(kk, g.get(kk));
            if (nf != null) {
                List<Long> ids = EstoqueFinNota.custoIds(nf);
                if (!ids.isEmpty()) {
                    double s = 0;
                    for (Row r : con.executeL("SELECT valor FROM custos WHERE id IN (" + EstoqueBase.marcas(ids.size()) + ")", ids)) s += r.num("valor");
                    double pago = Py.round(s, 2);
                    double tn = nf.num("total_nota");
                    double alvo = Py.round(tn != 0 ? tn : (Double) g.get("valor"), 2);
                    if (Math.abs(pago - alvo) > 0.05 && !disp.contains("valor\u0000" + k)) {
                        Map<String, Object> x = new LinkedHashMap<>(base);
                        x.put("tipo", "valor");
                        x.put("valor", alvo);
                        x.put("conta", pago);
                        x.put("diferenca", Py.round(pago - alvo, 2));
                        x.put("custo_ids", ids);
                        lista.add(x);
                    }
                    continue;
                }
                if (Py.truthy(nf.get("sem_conta"))) continue;
            } else if (disp.contains("grupo\u0000" + k)) {
                continue;
            }
            double alvo = Py.round(nf != null && nf.num("total_nota") != 0 ? nf.num("total_nota") : (Double) g.get("valor"), 2);
            Map<String, Object> x = new LinkedHashMap<>(base);
            x.put("tipo", "sem_conta");
            x.put("valor", alvo);
            x.put("valor_estoque", g.get("valor"));
            x.put("candidatas", EstoqueFinNota.contasCandidatas(con, g.get("fornecedor"), g.get("nf"), alvo, g.get("data"), 3));
            lista.add(x);
        }
        Set<Long> usados = EstoqueFinNota.custosUsados(con);
        for (Row c : con.execute("SELECT * FROM custos WHERE codigo=15 AND valor>0 ORDER BY id DESC")) {
            LocalDate d = EstoqueFinNota.dataCusto(c);
            if (usados.contains(c.lng("id")) || disp.contains("custo\u0000" + c.get("id")) || d == null || d.toString().compareTo(desde) < 0) continue;
            lista.add(Py.map("tipo", "custo_sem_nota", "chave", "custo:" + c.get("id"), "custo_id", c.get("id"), "fornecedor", c.get("fornecedor"),
                    "descricao", c.get("descricao"), "valor", Py.round(c.num("valor"), 2), "data", d.toString(), "so_pagamento", c.get("so_pagamento")));
        }
        long nSem = 0, qSem = 0;
        double vSem = 0;
        for (Map<String, Object> x : EstoqueDestinos.destinos(con)) {
            if (!(Boolean) x.get("vinculado")) {
                nSem++;
                vSem += (Double) x.get("valor");
                qSem += Py.toInt(Py.or(x.get("qtd"), 0L));
            }
        }
        List<Map<String, Object>> neg = new ArrayList<>();
        for (Map<String, Object> i : EstoqueBase.itens(con)) {
            if ((Double) i.get("saldo") < 0) neg.add(Py.map("id", i.get("id"), "nome", i.get("nome"), "saldo", i.get("saldo")));
        }
        List<Map<String, Object>> libs = new ArrayList<>();
        for (Map<String, Object> l : EstoqueFinTeto.liberacoes(con, null)) if ("pendente".equals(l.get("status"))) libs.add(l);
        lista.sort(Comparator.<Map<String, Object>>comparingInt(x -> ORDEM.indexOf(x.get("tipo"))).thenComparing(x -> Py.s(x.get("data"))));
        Map<String, Object> resumo = new LinkedHashMap<>();
        for (String t : ORDEM) {
            long n = 0;
            for (Map<String, Object> x : lista) if (t.equals(x.get("tipo"))) n++;
            resumo.put(t, n);
        }
        return Py.map("desde", desde, "lista", lista, "liberacoes", libs, "negativos", neg,
                "sem_vinculo", Py.map("destinos", nSem, "valor", Py.round(vSem, 2), "saidas", qSem),
                "total", lista.size() + libs.size() + (nSem > 0 ? 1 : 0) + (neg.isEmpty() ? 0 : 1), "resumo", resumo);
    }

    /** Id da nota de uma pendência; nas entradas antigas (sem nota), cria a nota a partir do grupo. */
    static long nfDaChave(Conexao con, String chave) {
        if (chave.startsWith("nf:")) {
            long nid = Py.toInt(chave.substring(3));
            if (con.execute("SELECT 1 FROM estoque_nf WHERE id=?", nid).fetchone() == null) throw new IllegalArgumentException("Nota não encontrada.");
            return nid;
        }
        Map<String, Object> g = gruposEntradas(con, "0000-00-00").get(chave);
        if (g == null) throw new IllegalArgumentException("Entradas não encontradas (talvez já tenham sido resolvidas).");
        return Db.comTrava(() -> {
            String nf = Py.s(g.get("nf")).strip();
            long nid = con.execute("INSERT INTO estoque_nf (numero, fornecedor, emissao, data, total_nota, total_estoque, empresa, origem, criado_em) "
                            + "VALUES (?,?,?,?,?,?,?,?,?)", nf.isEmpty() ? null : nf, g.get("fornecedor"), g.get("data"), g.get("data"), g.get("valor"), g.get("valor"),
                    "ILUMINAR", "planilha", agora()).lastrowid;
            List<Object> args = new ArrayList<>();
            args.add(nid);
            args.addAll(Py.asList(g.get("ids")));
            con.executeL("UPDATE estoque_entradas SET nf_id=? WHERE id IN (" + EstoqueBase.marcas(args.size() - 1) + ")", args);
            con.commit();
            return nid;
        });
    }

    public static final List<String> ACOES_RESOLVER = List.of("dispensar_custo", "aceitar_valor", "vincular", "desvincular", "sem_conta", "criar");

    public static Map<String, Object> resolver(Conexao con, Map<String, Object> d) {
        Object acao = d.get("acao");
        String chave = Py.s(d.get("chave"));
        if (acao == null || !ACOES_RESOLVER.contains(acao)) throw new IllegalArgumentException("Ação inválida.");
        if ("dispensar_custo".equals(acao)) {
            long cid = Py.toInt(d.get("custo_id"));
            Db.comTrava(() -> {
                con.execute("INSERT INTO estoque_dispensas (tipo, ref, criado_em) VALUES ('custo', ?, ?) ON CONFLICT DO NOTHING", String.valueOf(cid), agora());
                con.commit();
            });
            return Py.map("ok", true);
        }
        if ("aceitar_valor".equals(acao)) {
            Db.comTrava(() -> {
                con.execute("INSERT INTO estoque_dispensas (tipo, ref, criado_em) VALUES ('valor', ?, ?) ON CONFLICT DO NOTHING", chave, agora());
                con.commit();
            });
            return Py.map("ok", true);
        }
        long nid = nfDaChave(con, chave);
        Row nf = con.execute("SELECT * FROM estoque_nf WHERE id=?", nid).fetchone();
        if ("vincular".equals(acao)) {
            List<Long> ids = new ArrayList<>();
            for (Object x : Py.asList(d.get("custo_ids"))) ids.add(Py.toInt(x));
            boolean falta = ids.isEmpty();
            for (Long i : ids) if (con.execute("SELECT 1 FROM custos WHERE id=?", i).fetchone() == null) falta = true;
            if (falta) throw new IllegalArgumentException("Escolha a conta a pagar.");
            TreeSet<Long> todos = new TreeSet<>(EstoqueFinNota.custoIds(nf));
            todos.addAll(ids);
            String novo = Json.dumps(new ArrayList<>(todos));
            Db.comTrava(() -> {
                con.execute("UPDATE estoque_nf SET custo_ids=?, sem_conta=0 WHERE id=?", novo, nid);
                con.commit();
            });
            return Py.map("ok", true, "nf_id", nid);
        }
        if ("desvincular".equals(acao)) {
            Db.comTrava(() -> {
                con.execute("UPDATE estoque_nf SET custo_ids=NULL WHERE id=?", nid);
                con.execute("DELETE FROM estoque_dispensas WHERE tipo='valor' AND ref=?", "nf:" + nid);
                con.commit();
            });
            return Py.map("ok", true, "nf_id", nid);
        }
        if ("sem_conta".equals(acao)) {
            Db.comTrava(() -> {
                con.execute("UPDATE estoque_nf SET sem_conta=1, obs=? WHERE id=?", EstoqueBase.txtOuNulo(d.get("obs")), nid);
                con.commit();
            });
            return Py.map("ok", true, "nf_id", nid);
        }
        // criar
        if (Py.s(nf.get("fornecedor")).strip().isEmpty()) {
            throw new IllegalArgumentException("A entrada não tem fornecedor: corrija em Compras antes de criar a conta.");
        }
        double tn = nf.num("total_nota");
        double valor = Py.round(tn != 0 ? tn : nf.num("total_estoque"), 2);
        String venc = EstoqueBase.data(Py.or(d.get("vencimento"), nf.get("data")), "Vencimento");
        long cid = Ganchos.criarConta.apply(con, Py.map("tipo", "Pagar", "vencimento", venc, "valor", valor, "fornecedor_cliente", nf.get("fornecedor"),
                "categoria", EstoqueFinTeto.CATEGORIA, "codigo", 15, "so_pagamento", 1, "empresa", Py.normEmpresa(Py.or(d.get("empresa"), nf.get("empresa")), "ILUMINAR"),
                "parcelas", 1, "descricao", "Compra de estoque" + (Py.truthy(nf.get("numero")) ? " · NF " + nf.get("numero") : "") + " · " + nf.get("fornecedor"),
                "observacao", "Gerada pelo controle do estoque (entrada de " + EstoqueBase.br(nf.str("data")) + ")")).get(0);
        Db.comTrava(() -> {
            con.execute("UPDATE estoque_nf SET custo_ids=?, sem_conta=0 WHERE id=?", Json.dumps(List.of(cid)), nid);
            con.commit();
        });
        return Py.map("ok", true, "nf_id", nid, "conta_id", cid);
    }
}
