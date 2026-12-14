package br.com.lumeris.erp.estoque;

import static br.com.lumeris.erp.estoque.EstoqueBase.AJUSTE;
import static br.com.lumeris.erp.estoque.EstoqueBase.agora;
import static br.com.lumeris.erp.estoque.EstoqueBase.g;
import static br.com.lumeris.erp.estoque.EstoqueBase.norm;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.TreeSet;

/**
 * Bloco Estoque – importação da planilha de controle (estoque_planilha.py), da transição planilha -> sistema: abas
 * Base_Estoque, Requisicao e Abastecimento. Substitui o que veio de importações anteriores, mantém o lançado no sistema,
 * não conta em dobro (mesma data, item e quantidade) e reimportar não duplica.
 * Chamada pela rota POST /api/importar/estoque (bloco Financeiro, "arquivos"): EstoquePlanilha.importarPlanilha(con, caminho).
 */
public final class EstoquePlanilha {
    private EstoquePlanilha() {}

    static List<List<Object>> ws(LeitorXlsx wb, String... nomes) {
        for (Map.Entry<String, List<List<Object>>> e : wb.abas.entrySet()) {
            for (String x : nomes) if (norm(e.getKey()).equals(norm(x))) return e.getValue();
        }
        throw new IllegalArgumentException("A planilha não tem a aba \"" + nomes[0] + "\".");
    }

    static Object cel(List<Object> row, int i) {
        return i < row.size() ? row.get(i) : null;
    }

    static String txt(Object v) {
        return Py.s(v).strip();
    }

    static LocalDate dataPl(Object v) {
        LocalDate d = Py.parseDate(v);
        if (d == null && v instanceof String s) {
            String dig = s.replaceAll("\\D", "");
            if (dig.length() == 8) d = Py.parseDate(dig.substring(0, 2) + "/" + dig.substring(2, 4) + "/" + dig.substring(4));
        }
        return d;
    }

    record LinhaPl(LocalDate d, List<Object> row, String item, double q) {}

    static List<LinhaPl> ler(List<List<Object>> ws, String nomeAba, int inicio, List<String> ignoradas) {
        List<LinhaPl> out = new ArrayList<>();
        for (int n = inicio; n <= ws.size(); n++) {
            List<Object> row = ws.get(n - 1);
            String item = txt(cel(row, 3));
            if (item.isEmpty()) continue;
            LocalDate d = dataPl(cel(row, 0));
            double q = Py.num(cel(row, 5));
            if (d == null) ignoradas.add(nomeAba + " linha " + n + ": data inválida (" + Py.str(cel(row, 0)) + ")");
            else if (q <= 0) ignoradas.add(nomeAba + " linha " + n + ": quantidade vazia ou zero (" + item + ")");
            else out.add(new LinhaPl(d, row, item, q));
        }
        return out;
    }

    public static Map<String, Object> importarPlanilha(Conexao con, Path caminho) {
        LeitorXlsx wb = LeitorXlsx.ler(caminho);
        List<List<Object>> base = ws(wb, "Base_Estoque"), req = ws(wb, "Requisicao", "Requisição"), aba = ws(wb, "Abastecimento");
        List<String> ignoradas = new ArrayList<>();
        List<Map<String, Object>> itensPl = new ArrayList<>();
        for (int n = 2; n <= base.size(); n++) {
            List<Object> row = base.get(n - 1);
            String nome = txt(cel(row, 3));
            if (nome.isEmpty()) continue;
            String cod = txt(cel(row, 2)), cat = txt(cel(row, 4)).toUpperCase();
            itensPl.add(Py.map("codigo", cod.isEmpty() ? null : cod, "nome", nome, "categoria", cat.isEmpty() ? null : cat, "minimo", Py.num(cel(row, 5)),
                    "maximo", Py.num(cel(row, 6)), "saldo_inicial", Py.num(cel(row, 7)), "custo_inicial", Py.num(cel(row, 8))));
        }
        List<Object[]> ents = new ArrayList<>(), sais = new ArrayList<>();
        for (LinhaPl l : ler(aba, "Abastecimento", 3, ignoradas)) {
            ents.add(new Object[]{l.d().toString(), EstoqueBase.txtOuNulo(cel(l.row(), 1)), EstoqueBase.txtOuNulo(cel(l.row(), 2)), l.item(), l.q(), Py.num(cel(l.row(), 6))});
        }
        for (LinhaPl l : ler(req, "Requisicao", 3, ignoradas)) {
            sais.add(new Object[]{l.d().toString(), EstoqueBase.txtOuNulo(cel(l.row(), 1)), EstoqueBase.txtOuNulo(cel(l.row(), 2)), l.item(), l.q()});
        }
        if (itensPl.isEmpty()) throw new IllegalArgumentException("Nenhum item encontrado na aba Base_Estoque.");

        Map<String, Object> res = Db.comTrava(() -> {
            Map<String, Long> existentes = new HashMap<>();
            for (Row r : con.execute("SELECT id, nome FROM estoque_itens")) existentes.put(norm(r.get("nome")), r.lng("id"));
            int novos = 0, atualizados = 0;
            for (Map<String, Object> it : itensPl) {
                Long iid = existentes.get(norm(it.get("nome")));
                Object[] vals = {it.get("codigo"), it.get("categoria"), it.get("minimo"), it.get("maximo"), it.get("saldo_inicial"), it.get("custo_inicial")};
                if (iid != null) {
                    con.execute("UPDATE estoque_itens SET codigo=?, categoria=?, minimo=?, maximo=?, saldo_inicial=?, custo_inicial=? WHERE id=?",
                            vals[0], vals[1], vals[2], vals[3], vals[4], vals[5], iid);
                    atualizados++;
                } else {
                    existentes.put(norm(it.get("nome")), con.execute(
                            "INSERT INTO estoque_itens (codigo, categoria, minimo, maximo, saldo_inicial, custo_inicial, nome, origem) VALUES (?,?,?,?,?,?,?, 'planilha')",
                            vals[0], vals[1], vals[2], vals[3], vals[4], vals[5], it.get("nome")).lastrowid);
                    novos++;
                }
            }
            TreeSet<String> semCadastro = new TreeSet<>();
            java.util.function.Function<String, Long> itemId = nome -> {
                String k = norm(nome);
                if (!existentes.containsKey(k)) {
                    existentes.put(k, con.execute("INSERT INTO estoque_itens (nome, categoria, origem) VALUES (?, 'SEM CADASTRO', 'planilha')", nome).lastrowid);
                    semCadastro.add(nome);
                }
                return existentes.get(k);
            };
            // devoluções feitas no sistema sobre requisições da planilha: guardadas pela "assinatura" da linha
            Map<List<Object>, List<Map<String, Object>>> devPl = new LinkedHashMap<>();
            for (Row r : con.execute("SELECT d.*, s.data sd, s.quem sq, s.destino_texto st, s.item_id si, s.qtd sqtd FROM estoque_devolucoes d "
                    + "JOIN estoque_saidas s ON s.id=d.saida_id WHERE s.origem='planilha'")) {
                devPl.computeIfAbsent(java.util.Arrays.asList(r.get("sd"), r.get("sq"), r.get("st"), r.get("si"), r.get("sqtd")), k -> new ArrayList<>()).add(r.dict());
            }
            con.execute("DELETE FROM estoque_devolucoes WHERE saida_id IN (SELECT id FROM estoque_saidas WHERE origem='planilha')");
            con.execute("DELETE FROM estoque_entradas WHERE origem='planilha'");
            con.execute("DELETE FROM estoque_saidas WHERE origem='planilha'");
            String ag = agora();
            // "IS NOT 'planilha'" do SQLite = IS DISTINCT FROM no PostgreSQL
            Map<String, Integer> livresS = livres(con, "SELECT data, item_id, qtd FROM estoque_saidas WHERE origem IS DISTINCT FROM 'planilha'");
            Map<String, Integer> livresE = livres(con, "SELECT data, item_id, qtd FROM estoque_entradas WHERE origem IS DISTINCT FROM 'planilha' AND fornecedor IS DISTINCT FROM '"
                    + AJUSTE + "'");
            List<String> duplicadas = new ArrayList<>();
            for (Object[] e : ents) {
                String d = (String) e[0], item = (String) e[3];
                double q = (Double) e[4];
                if (jaNoSistema(livresE, d, itemId.apply(item), q)) {
                    duplicadas.add("Compra " + EstoqueBase.br(d) + " · " + item + " · " + g(q));
                    continue;
                }
                con.execute("INSERT INTO estoque_entradas (data, fornecedor, nf, item_id, qtd, preco_unit, origem, criado_em) VALUES (?,?,?,?,?,?, 'planilha', ?)",
                        d, e[1], e[2], itemId.apply(item), q, e[5], ag);
            }
            Map<Long, List<EstoqueBase.Ent>> entIdx = EstoqueBase.entradasPorItem(con);
            Map<Long, Map<String, Object>> itRows = new HashMap<>();
            for (Row r : con.execute("SELECT * FROM estoque_itens")) itRows.put(r.lng("id"), r);
            var idx = EstoqueDestinos.indiceProjetos(con);
            Map<String, Map<String, Object>> mapa = new HashMap<>();
            for (Row r : con.execute("SELECT * FROM estoque_destinos")) mapa.put(r.str("chave"), r.dict());
            int vinc = 0;
            for (Object[] s : sais) {
                String d = (String) s[0], item = (String) s[3];
                double q = (Double) s[4];
                long iid = itemId.apply(item);
                if (jaNoSistema(livresS, d, iid, q)) {
                    duplicadas.add("Retirada " + EstoqueBase.br(d) + " · " + item + " · " + g(q));
                    continue;
                }
                if (!itRows.containsKey(iid)) itRows.put(iid, con.execute("SELECT * FROM estoque_itens WHERE id=?", iid).fetchone());
                double custo = EstoqueBase.custoNoDia(itRows.get(iid), entIdx.getOrDefault(iid, List.of()), d);
                EstoqueDestinos.Destino dd = EstoqueDestinos.resolver(con, s[2], idx, mapa);
                if (dd.tab() != null || (dd.centro() != null && dd.centro() != 0)) vinc++;
                long sid = con.execute("INSERT INTO estoque_saidas (data, quem, destino_texto, item_id, qtd, custo_unit, valor, vinc_tab, vinc_ref, centro_id, origem, criado_em) "
                        + "VALUES (?,?,?,?,?,?,?,?,?,?, 'planilha', ?)", d, s[1], s[2], iid, q, custo, Py.round(q * custo, 2), dd.tab(), dd.ref(), dd.centro(), ag).lastrowid;
                List<Map<String, Object>> devs = null;
                for (List<Object> k : new ArrayList<>(devPl.keySet())) {
                    if (Objects.equals(k.get(0), d) && Objects.equals(k.get(1), s[1]) && Objects.equals(k.get(2), s[2])
                            && Objects.equals(Py.toInt(Py.or(k.get(3), 0L)), iid) && k.get(4) != null && Py.num(k.get(4)) == q) {
                        devs = devPl.remove(k);
                        break;
                    }
                }
                if (devs != null) {
                    for (Map<String, Object> x : devs) {
                        con.execute("INSERT INTO estoque_devolucoes (saida_id, data, qtd, quem, obs, criado_em) VALUES (?,?,?,?,?,?)",
                                sid, x.get("data"), x.get("qtd"), x.get("quem"), x.get("obs"), x.get("criado_em"));
                    }
                }
            }
            con.commit();
            int nDupS = 0;
            for (String x : duplicadas) if (x.startsWith("Retirada")) nDupS++;
            int perdidas = 0;
            for (List<Map<String, Object>> v : devPl.values()) perdidas += v.size();
            return Py.map("itens_novos", novos, "itens_atualizados", atualizados, "entradas", ents.size() - (duplicadas.size() - nDupS),
                    "requisicoes", sais.size() - nDupS, "duplicadas_ignoradas", duplicadas, "vinculadas", vinc, "sem_vinculo", sais.size() - nDupS - vinc,
                    "itens_sem_cadastro", new ArrayList<>(semCadastro), "linhas_ignoradas", ignoradas, "devolucoes_perdidas", perdidas);
        });
        EstoqueDestinos.sincronizarProjetos(con);
        return res;
    }

    static String chave(String d, long iid, double q) {
        return d + "|" + iid + "|" + Py.round(q, 4);
    }

    static Map<String, Integer> livres(Conexao con, String sql) {
        Map<String, Integer> c = new HashMap<>();
        for (Row r : con.execute(sql)) c.merge(chave(r.str("data"), r.lng("item_id"), r.num("qtd")), 1, Integer::sum);
        return c;
    }

    static boolean jaNoSistema(Map<String, Integer> livres, String d, long iid, double q) {
        String k = chave(d, iid, q);
        if (livres.getOrDefault(k, 0) > 0) {
            livres.put(k, livres.get(k) - 1);
            return true;
        }
        return false;
    }
}
