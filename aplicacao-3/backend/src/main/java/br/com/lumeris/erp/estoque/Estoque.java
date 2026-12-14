package br.com.lumeris.erp.estoque;

import static br.com.lumeris.erp.estoque.EstoqueBase.AJUSTE;
import static br.com.lumeris.erp.estoque.EstoqueBase.PROJ_TABS;
import static br.com.lumeris.erp.estoque.EstoqueBase.ROTULO_TAB;
import static br.com.lumeris.erp.estoque.EstoqueBase.TIPOS;
import static br.com.lumeris.erp.estoque.EstoqueBase.agora;
import static br.com.lumeris.erp.estoque.EstoqueBase.data;
import static br.com.lumeris.erp.estoque.EstoqueBase.g;
import static br.com.lumeris.erp.estoque.EstoqueBase.inteiro;
import static br.com.lumeris.erp.estoque.EstoqueBase.norm;
import static br.com.lumeris.erp.estoque.EstoqueBase.txtOuNulo;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.DbErro;
import br.com.lumeris.erp.base.Json;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.base.Trilha;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeSet;

/**
 * Módulo Estoque (estoque.py): cadastro de itens, compras (entradas), requisições (saídas), devoluções, lotes, contagem,
 * mínimo/máximo, listas e painel. Regras: custo médio ponderado do dia; requisição para projeto soma no campo Estoque do
 * projeto; para centro interno entra na DRE na linha do centro; sem destino só baixa o estoque.
 */
public final class Estoque {
    private Estoque() {}

    // ------------------------------------------------------------------ cadastros
    public static long salvarItem(Conexao con, Map<String, Object> d, Long iid0) {
        Long iid = iid0 != null && iid0 != 0 ? iid0 : null;
        String nome = Py.s(d.get("nome")).strip();
        if (nome.isEmpty()) throw new IllegalArgumentException("Informe o nome do item.");
        if (con.execute("SELECT id FROM estoque_itens WHERE UPPER(TRIM(nome))=UPPER(TRIM(?)) AND id<>?", nome, iid != null ? iid : 0L).fetchone() != null) {
            throw new IllegalArgumentException("Já existe um item com esse nome.");
        }
        String categoria = Py.s(d.get("categoria")).strip().toUpperCase();
        Row atual = iid != null ? con.execute("SELECT tipo, unidade, fornecedor_id, vida_util_meses, aquisicao FROM estoque_itens WHERE id=?", iid).fetchone() : null;
        Object tipo0 = d.containsKey("tipo") ? d.get("tipo") : (atual != null ? atual.get("tipo") : null);
        String tipo = Py.s(tipo0).strip().toUpperCase();
        if (tipo.equals("FERRAMENTA")) tipo = "PATRIMONIO";
        if (!tipo.isEmpty() && !TIPOS.contains(tipo)) throw new IllegalArgumentException("Tipo do produto inválido.");
        String unidade = d.containsKey("unidade") ? txtOuNulo(Py.s(d.get("unidade")).strip().toUpperCase()) : (atual != null ? (String) atual.get("unidade") : null);
        Object forn0 = d.containsKey("fornecedor_id") ? d.get("fornecedor_id") : (atual != null ? atual.get("fornecedor_id") : null);
        long fornN = (long) Py.num(forn0);
        Long forn = fornN != 0 ? fornN : null;
        if (forn != null && con.execute("SELECT 1 FROM estoque_fornecedores WHERE id=?", forn).fetchone() == null) {
            throw new IllegalArgumentException("Fornecedor não encontrado.");
        }
        Object vida0 = d.containsKey("vida_util_meses") ? d.get("vida_util_meses") : (atual != null ? atual.get("vida_util_meses") : null);
        long vidaN = (long) Py.num(vida0);
        Long vida = vidaN != 0 ? vidaN : null;
        if (vida != null && !(1 <= vida && vida <= 600)) throw new IllegalArgumentException("Vida útil inválida (em meses).");
        Object aq0 = d.containsKey("aquisicao") ? d.get("aquisicao") : (atual != null ? atual.get("aquisicao") : null);
        String aquis = Py.truthy(aq0) ? data(aq0, "Data de aquisição") : null;
        Object[] vals = {txtOuNulo(d.get("codigo")), nome, categoria.isEmpty() ? null : categoria, Py.num(d.get("minimo")), Py.num(d.get("maximo")),
                Py.num(d.get("saldo_inicial")), Py.num(d.get("custo_inicial")), EstoqueBase.zeroFalso(d.get("ativo")) ? 0 : 1,
                tipo.isEmpty() ? null : tipo, unidade, forn, vida, aquis};
        try {
            return Db.comTrava(() -> {
                long id;
                if (iid != null) {
                    List<Object> a = new ArrayList<>(java.util.Arrays.asList(vals));
                    a.add(iid);
                    con.executeL("UPDATE estoque_itens SET codigo=?, nome=?, categoria=?, minimo=?, maximo=?, saldo_inicial=?, "
                            + "custo_inicial=?, ativo=?, tipo=?, unidade=?, fornecedor_id=?, vida_util_meses=?, aquisicao=? WHERE id=?", a);
                    id = iid;
                } else {
                    id = con.execute("INSERT INTO estoque_itens (codigo, nome, categoria, minimo, maximo, saldo_inicial, custo_inicial, ativo, "
                            + "tipo, unidade, fornecedor_id, vida_util_meses, aquisicao) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)", vals).lastrowid;
                }
                con.commit();
                return id;
            });
        } catch (DbErro.Integridade e) {
            con.rollback();
            throw new IllegalArgumentException("Já existe um item com esse nome.");
        }
    }

    public static void excluirItem(Conexao con, long iid) {
        if (con.execute("SELECT 1 FROM estoque_entradas WHERE item_id=? UNION SELECT 1 FROM estoque_saidas WHERE item_id=?", iid, iid).fetchone() != null) {
            throw new IllegalArgumentException("Item com movimentação não pode ser excluído: desative-o.");
        }
        Db.comTrava(() -> {
            con.execute("DELETE FROM estoque_itens WHERE id=?", iid);
            con.commit();
        });
    }

    public static long salvarEntrada(Conexao con, Map<String, Object> d, Long eid) {
        long itemId = inteiro(d.get("item_id"));
        if (con.execute("SELECT 1 FROM estoque_itens WHERE id=?", itemId).fetchone() == null) throw new IllegalArgumentException("Escolha o item.");
        double qtd = Py.num(d.get("qtd")), preco = Py.num(d.get("preco_unit"));
        if (qtd <= 0) throw new IllegalArgumentException("Informe a quantidade comprada.");
        if (preco < 0) throw new IllegalArgumentException("Preço inválido.");
        Object[] vals = {data(d.get("data")), txtOuNulo(d.get("fornecedor")), txtOuNulo(d.get("nf")), itemId, qtd, preco};
        return Db.comTrava(() -> {
            long id;
            if (eid != null && eid != 0) {
                con.execute("UPDATE estoque_entradas SET data=?, fornecedor=?, nf=?, item_id=?, qtd=?, preco_unit=? WHERE id=?",
                        vals[0], vals[1], vals[2], vals[3], vals[4], vals[5], eid);
                id = eid;
            } else {
                id = con.execute("INSERT INTO estoque_entradas (data, fornecedor, nf, item_id, qtd, preco_unit, criado_em) VALUES (?,?,?,?,?,?,?)",
                        vals[0], vals[1], vals[2], vals[3], vals[4], vals[5], agora()).lastrowid;
            }
            con.commit();
            return id;
        });
    }

    public static void excluirEntrada(Conexao con, long eid) {
        Db.comTrava(() -> {
            con.execute("DELETE FROM estoque_entradas WHERE id=?", eid);
            con.commit();
        });
    }

    /** Material de obra vai para projeto/centro; uso interno para centro de custo + linha da DRE; patrimônio não sai. */
    static void regraTipo(Map<String, Object> item, String vt, Long cid, Long cod, Long sid) {
        String tipo = EstoqueBase.tipoDe(item);
        if (sid != null && sid != 0) return;
        if (tipo.equals("PATRIMONIO")) {
            throw new IllegalArgumentException("\"" + item.get("nome") + "\" é patrimônio: não sai por requisição (fica em Patrimônio e só deprecia).");
        }
        if (tipo.equals("USO_INTERNO") && vt != null) {
            throw new IllegalArgumentException("\"" + item.get("nome") + "\" é de uso interno: retire pela aba Uso interno, com centro de custo e linha da DRE.");
        }
        if (tipo.equals("USO_INTERNO") && cid == null && cod == null) {
            throw new IllegalArgumentException("\"" + item.get("nome") + "\" é de uso interno: escolha o centro de custo e a linha da DRE.");
        }
    }

    static Long linhaDre(Conexao con, Map<String, Object> d) {
        String c = Py.s(d.get("codigo_dre")).strip();
        Long cod = !c.isEmpty() && c.chars().allMatch(Character::isDigit) ? Long.valueOf(c) : null;
        if (cod != null && con.execute("SELECT 1 FROM plano_contas WHERE codigo=?", cod).fetchone() == null) {
            throw new IllegalArgumentException("Linha da DRE inválida.");
        }
        return cod;
    }

    static boolean vazio(Object o) {
        return o == null || (o instanceof Number n && n.longValue() == 0);
    }

    /**
     * Regra nova (pedido do usuário em 14/12/2026): retirada feita por pessoa (tela de retirada e retirada em lote) só com
     * projeto vendido (instalação ou manutenção, qualquer status). Perda, venda por NF-e e ajuste de contagem não passam aqui.
     */
    public static void exigirProjeto(Conexao con, Object destino) {
        if (EstoqueDestinos.destino(con, destino).tab() == null) {
            throw new IllegalArgumentException("A retirada precisa ser vinculada a um projeto vendido (instalação ou manutenção).");
        }
    }

    public static long salvarSaida(Conexao con, Map<String, Object> d, Long sid0) {
        Long sid = sid0 != null && sid0 != 0 ? sid0 : null;
        long itemId = inteiro(d.get("item_id"));
        Row item = con.execute("SELECT * FROM estoque_itens WHERE id=?", itemId).fetchone();
        if (item == null) throw new IllegalArgumentException("Escolha o item.");
        double qtd = Py.num(d.get("qtd"));
        if (qtd <= 0) throw new IllegalArgumentException("Informe a quantidade retirada.");
        String data = data(d.get("data"));
        EstoqueDestinos.Destino dd = EstoqueDestinos.destino(con, d.get("destino"));
        String vt = dd.tab();
        Long vr = dd.ref(), cid = dd.centro();
        Long cod = !(vt != null || !vazio(cid)) ? linhaDre(con, d) : null;
        String cc = cod != null ? txtOuNulo(d.get("centro_custos")) : null;
        String emp = cod != null ? Py.normEmpresa(d.get("empresa"), "ILUMINAR") : null;
        if (cod != null && cc == null) throw new IllegalArgumentException("Escolha o centro de custo.");
        regraTipo(item, vt, cid, cod, sid);
        String texto = txtOuNulo(d.get("destino_texto"));
        if (texto == null) {
            String rot = EstoqueDestinos.rotuloDestino(con, vt, vr, cid);
            texto = Py.truthy(rot) ? rot : cc;
        }
        double custo = EstoqueBase.custoNoDia(con, itemId, data);
        if (sid != null) {
            Row ant = con.execute("SELECT * FROM estoque_saidas WHERE id=?", sid).fetchone();
            if (ant == null) throw new IllegalArgumentException("Requisição não encontrada.");
            double dev = Py.num(con.execute("SELECT SUM(qtd) FROM estoque_devolucoes WHERE saida_id=?", sid).escalar());
            if (qtd < dev - 1e-9) {
                throw new IllegalArgumentException("Já foram devolvidas " + g(dev) + " unidades desta requisição: a quantidade não pode ficar menor.");
            }
            if (Objects.equals(ant.get("item_id"), itemId) && Objects.equals(ant.get("data"), data) && ant.get("custo_unit") != null) {
                custo = (Double) ant.get("custo_unit");
            }
        }
        double c = custo;
        Object[] vals = {data, txtOuNulo(d.get("quem")), texto, itemId, qtd, c, Py.round(qtd * c, 2), vt, vr, cid, txtOuNulo(d.get("obs")), cod, cc, emp};
        long id = Db.comTrava(() -> {
            long r;
            List<Object> a;
            if (sid != null) {
                a = new ArrayList<>(java.util.Arrays.asList(vals));
                a.add(sid);
                con.executeL("UPDATE estoque_saidas SET data=?, quem=?, destino_texto=?, item_id=?, qtd=?, custo_unit=?, valor=?, "
                        + "vinc_tab=?, vinc_ref=?, centro_id=?, obs=?, codigo_dre=?, centro_custos=?, empresa=? WHERE id=?", a);
                r = sid;
            } else {
                a = new ArrayList<>(java.util.Arrays.asList(vals));
                a.add(agora());
                a.add(Trilha.lancador());
                r = con.executeL("INSERT INTO estoque_saidas (data, quem, destino_texto, item_id, qtd, custo_unit, valor, vinc_tab, "
                        + "vinc_ref, centro_id, obs, codigo_dre, centro_custos, empresa, criado_em, lancado_por) "
                        + "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", a).lastrowid;
            }
            con.commit();
            return r;
        });
        EstoqueDestinos.sincronizarProjetos(con);
        return id;
    }

    /** Devolução completa ou parcial de uma requisição: volta pelo mesmo custo da retirada. */
    public static long devolver(Conexao con, Map<String, Object> d) {
        Row s = con.execute("SELECT * FROM estoque_saidas WHERE id=?", inteiro(d.get("saida_id"))).fetchone();
        if (s == null) throw new IllegalArgumentException("Requisição não encontrada.");
        double qtd = Py.num(d.get("qtd"));
        double ja = Py.num(con.execute("SELECT SUM(qtd) FROM estoque_devolucoes WHERE saida_id=?", s.get("id")).escalar());
        double resta = Py.round(s.num("qtd") - ja, 4);
        if (qtd <= 0) throw new IllegalArgumentException("Informe a quantidade devolvida.");
        if (qtd > resta + 1e-9) throw new IllegalArgumentException("Só restam " + g(resta) + " unidades desta requisição para devolver.");
        String data = data(Py.or(d.get("data"), LocalDate.now().toString()), "Data da devolução");
        if (data.compareTo(s.str("data")) < 0) throw new IllegalArgumentException("A devolução não pode ser antes da retirada.");
        br.com.lumeris.erp.base.Cur cur = Db.comTrava(() -> {
            // o PostgreSQL não deduz o tipo de "?" na lista do SELECT: os CAST dizem o tipo de cada coluna (mesmo comando do Python)
            br.com.lumeris.erp.base.Cur c = con.execute(
                    "INSERT INTO estoque_devolucoes (saida_id, data, qtd, quem, obs, criado_em, lancado_por) SELECT CAST(? AS BIGINT),CAST(? AS TEXT),"
                            + "CAST(? AS DOUBLE PRECISION),CAST(? AS TEXT),CAST(? AS TEXT),CAST(? AS TEXT),CAST(? AS TEXT) "
                            + "WHERE (SELECT COALESCE(SUM(qtd), 0) FROM estoque_devolucoes WHERE saida_id=?) + CAST(? AS DOUBLE PRECISION) <= "
                            + "(SELECT qtd FROM estoque_saidas WHERE id=?) + 1e-9",
                    s.get("id"), data, qtd, txtOuNulo(d.get("quem")), txtOuNulo(d.get("obs")), agora(), Trilha.lancador(), s.get("id"), qtd, s.get("id"));
            con.commit();
            return c;
        });
        if (cur.rowcount != 1) {
            double ja2 = Py.num(con.execute("SELECT SUM(qtd) FROM estoque_devolucoes WHERE saida_id=?", s.get("id")).escalar());
            throw new IllegalArgumentException("Só restam " + g(Py.round(s.num("qtd") - ja2, 4)) + " unidades desta requisição para devolver.");
        }
        EstoqueDestinos.sincronizarProjetos(con);
        return cur.lastrowid;
    }

    public static void excluirDevolucao(Conexao con, long did) {
        Db.comTrava(() -> {
            con.execute("DELETE FROM estoque_devolucoes WHERE id=?", did);
            con.commit();
        });
        EstoqueDestinos.sincronizarProjetos(con);
    }

    public static void excluirSaida(Conexao con, long sid) {
        Db.comTrava(() -> {
            con.execute("DELETE FROM estoque_devolucoes WHERE saida_id=?", sid);
            con.execute("DELETE FROM estoque_saidas WHERE id=?", sid);
            con.commit();
        });
        EstoqueDestinos.sincronizarProjetos(con);
    }

    // ------------------------------------------------------------------ consultas
    public static List<Map<String, Object>> saidas(Conexao con, Map<String, Object> filtros) {
        Map<String, Object> f = filtros != null ? filtros : Map.of();
        String sql = "SELECT s.*, i.nome item, i.codigo item_codigo, c.nome centro FROM estoque_saidas s "
                + "JOIN estoque_itens i ON i.id=s.item_id LEFT JOIN estoque_centros c ON c.id=s.centro_id WHERE 1=1";
        List<Object> args = new ArrayList<>();
        if (Py.truthy(f.get("projeto"))) {
            String p = Py.str(f.get("projeto"));
            int k = p.indexOf(':');
            String t = k >= 0 ? p.substring(0, k) : p, r = k >= 0 ? p.substring(k + 1) : "";
            sql += " AND s.vinc_tab=? AND s.vinc_ref=?";
            args.add(t);
            args.add(Py.toInt(r.isEmpty() ? "0" : r));
        }
        sql += " ORDER BY s.data DESC, s.id DESC";
        Map<String, String> rot = new HashMap<>();
        Map<Long, List<Map<String, Object>>> devs = new HashMap<>();
        for (Row r : con.execute("SELECT * FROM estoque_devolucoes ORDER BY data, id")) devs.computeIfAbsent(r.lng("saida_id"), x -> new ArrayList<>()).add(r.dict());
        List<Map<String, Object>> out = new ArrayList<>();
        for (Row s : con.executeL(sql, args)) {
            Map<String, Object> d = s.dict();
            String k = d.get("vinc_tab") + "|" + d.get("vinc_ref") + "|" + d.get("centro_id");
            if (!rot.containsKey(k)) rot.put(k, EstoqueDestinos.rotuloDestino(con, d.get("vinc_tab"), d.get("vinc_ref"), d.get("centro_id")));
            d.put("destino_rotulo", rot.get(k));
            d.put("destino", Py.truthy(d.get("vinc_tab")) ? d.get("vinc_tab") + ":" + Py.str(d.get("vinc_ref"))
                    : Py.truthy(d.get("centro_id")) ? "centro:" + d.get("centro_id") : "");
            boolean interno = Py.truthy(d.get("codigo_dre"));
            d.put("interno", interno);
            if (interno && !Py.truthy(d.get("destino_rotulo"))) d.put("destino_rotulo", d.get("centro_custos"));
            List<Map<String, Object>> dv = devs.getOrDefault(s.lng("id"), new ArrayList<>());
            d.put("devolucoes", dv);
            double soma = 0;
            for (Map<String, Object> x : dv) soma += Py.num(x.get("qtd"));
            double devolvido = Py.round(soma, 4);
            d.put("devolvido", devolvido);
            d.put("valor_liquido", Py.round(Py.num(d.get("valor")) - devolvido * Py.num(d.get("custo_unit")), 2));
            out.add(d);
        }
        return out;
    }

    /** Saídas que são a baixa de uma NF-e de venda (Fiscal › Registrar emitida): só o financeiro altera. */
    public static Set<Long> saidasNfe(Conexao con) {
        Set<Long> ids = new HashSet<>();
        for (Row r : con.execute("SELECT servico FROM fiscal_notas WHERE servico LIKE '%saidas_estoque%'")) {
            try {
                Map<String, Object> m = Py.asMap(Json.lerEstrito(Py.s(r.get("servico")).isEmpty() ? "{}" : Py.s(r.get("servico"))));
                for (Object x : Py.asList(Py.or(m.get("saidas_estoque"), List.of()))) ids.add(Py.toInt(x));
            } catch (RuntimeException e) {
                // texto inválido: ignora, como o Python
            }
        }
        return ids;
    }

    public static List<Map<String, Object>> entradas(Conexao con) {
        return Row.dicts(con.execute("SELECT e.*, i.nome item, i.codigo item_codigo, ROUND(e.qtd*e.preco_unit, 2) valor "
                + "FROM estoque_entradas e JOIN estoque_itens i ON i.id=e.item_id ORDER BY e.data DESC, e.id DESC").fetchall());
    }

    /** estoque.opcoes(con)["projetos"]: [{valor "tab:id", rotulo, tipo, status}] (para o gancho projetosEstoque do bloco Pessoas). */
    @SuppressWarnings("unchecked")
    public static List<Map<String, Object>> projetos(Conexao con) {
        return (List<Map<String, Object>>) opcoes(con).get("projetos");
    }

    public static Map<String, Object> opcoes(Conexao con) {
        List<Map<String, Object>> proj = new ArrayList<>();
        for (String t : PROJ_TABS) {
            for (Row r : con.execute("SELECT id, id_projeto, cliente, status_" + (t.equals("instalacao") ? "projeto" : "fin") + " st FROM " + t + " ORDER BY id DESC")) {
                proj.add(Py.map("valor", t + ":" + r.get("id"), "rotulo", (r.s("id_projeto") + " " + r.s("cliente")).strip(), "tipo", ROTULO_TAB.get(t),
                        "status", r.get("st")));
            }
        }
        List<Map<String, Object>> centros = Row.dicts(con.execute(
                "SELECT c.*, p.nome linha_dre FROM estoque_centros c LEFT JOIN plano_contas p ON p.codigo=c.codigo_dre ORDER BY c.nome").fetchall());
        TreeSet<String> cats = new TreeSet<>();
        for (Row r : con.execute("SELECT DISTINCT categoria FROM estoque_itens WHERE categoria IS NOT NULL")) cats.add(r.str("categoria"));
        Set<String> ccs = new HashSet<>();
        for (Row r : con.execute("SELECT nome FROM centros_custo")) ccs.add(Py.str(r.get(0)));
        for (Row r : con.execute("SELECT DISTINCT centro_custos FROM estoque_saidas WHERE centro_custos IS NOT NULL")) ccs.add(Py.str(r.get(0)));
        List<String> cc = new ArrayList<>(ccs);
        cc.sort(Comparator.comparing(EstoqueBase::norm));
        return Py.map("projetos", proj, "centros", centros, "categorias", new ArrayList<>(cats), "centros_custo", cc,
                "plano", Row.dicts(con.execute("SELECT codigo, grupo, nome FROM plano_contas ORDER BY codigo").fetchall()));
    }

    public static Map<String, Object> painel(Conexao con, LocalDate hoje0) {
        LocalDate hoje = hoje0 != null ? hoje0 : LocalDate.now();
        List<Map<String, Object>> its = EstoqueBase.itens(con);
        String mes = hoje.toString().substring(0, 7);
        double sMes = Py.num(con.execute("SELECT COALESCE(SUM(valor),0) FROM estoque_saidas WHERE substr(data,1,7)=?", mes).escalar());
        sMes -= Py.num(con.execute("SELECT COALESCE(SUM(d.qtd * COALESCE(s.custo_unit,0)),0) FROM estoque_devolucoes d JOIN estoque_saidas s ON s.id=d.saida_id "
                + "WHERE substr(d.data,1,7)=?", mes).escalar());
        double eMes = Py.num(con.execute("SELECT COALESCE(SUM(qtd*preco_unit),0) FROM estoque_entradas WHERE substr(data,1,7)=?", mes).escalar());
        Map<String, Map<String, Object>> cat = new LinkedHashMap<>();
        for (Map<String, Object> i : its) {
            String k = Py.truthy(i.get("categoria")) ? Py.str(i.get("categoria")) : "SEM CATEGORIA";
            Map<String, Object> c = cat.computeIfAbsent(k, x -> Py.map("categoria", x, "itens", 0L, "valor", 0.0));
            c.put("itens", (Long) c.get("itens") + 1);
            c.put("valor", Py.round((Double) c.get("valor") + (Double) i.get("valor"), 2));
        }
        Map<String, Map<String, Object>> proj = new LinkedHashMap<>();
        for (Map<String, Object> s : saidas(con, null)) {
            String k = Py.truthy(s.get("destino_rotulo")) ? Py.str(s.get("destino_rotulo")) : ("(sem vínculo) " + Py.s(s.get("destino_texto"))).strip();
            Map<String, Object> x = proj.computeIfAbsent(k, kk -> Py.map("destino", kk, "vinculado", Py.truthy(s.get("destino")), "valor", 0.0, "qtd", 0L));
            x.put("valor", Py.round((Double) x.get("valor") + Py.num(s.get("valor_liquido")), 2));
            x.put("qtd", (Long) x.get("qtd") + 1);
        }
        int nSem = 0;
        double vSem = 0;
        for (Map<String, Object> x : EstoqueDestinos.destinos(con)) {
            if (!(Boolean) x.get("vinculado")) {
                nSem++;
                vSem += (Double) x.get("valor");
            }
        }
        Map<String, Double> porTipo = new LinkedHashMap<>();
        for (String t : TIPOS) {
            double v = 0;
            for (Map<String, Object> i : its) if (t.equals(i.get("tipo"))) v += (Double) i.get("valor");
            porTipo.put(t, Py.round(v, 2));
        }
        long nMat = 0, comprar = 0, zerados = 0, excesso = 0;
        List<Map<String, Object>> aComprar = new ArrayList<>();
        for (Map<String, Object> i : its) {
            if ("MATERIAL".equals(i.get("tipo"))) nMat++;
            if ((Boolean) i.get("abaixo_min")) {
                comprar++;
                if (aComprar.size() < 60) aComprar.add(i);
            }
            if ((Boolean) i.get("zerado")) zerados++;
            if ((Boolean) i.get("acima_max")) excesso++;
        }
        List<Map<String, Object>> cats = new ArrayList<>(cat.values());
        cats.sort(Comparator.comparingDouble(x -> -(Double) x.get("valor")));
        List<Map<String, Object>> pd = new ArrayList<>(proj.values());
        pd.sort(Comparator.comparingDouble(x -> -(Double) x.get("valor")));
        return Py.map("valor_total", porTipo.get("MATERIAL"), "valor_uso_interno", porTipo.get("USO_INTERNO"), "valor_patrimonio", porTipo.get("PATRIMONIO"),
                "itens", nMat, "comprar", comprar, "zerados", zerados, "excesso", excesso, "saidas_mes", Py.round(sMes, 2), "entradas_mes", Py.round(eMes, 2),
                "categorias", cats, "por_destino", new ArrayList<>(pd.subList(0, Math.min(25, pd.size()))),
                "sem_vinculo", Py.map("destinos", nSem, "valor", Py.round(vSem, 2)), "a_comprar", aComprar);
    }

    // ------------------------------------------------------------------ lançamentos em lote
    record Linha(long iid, double qtd, Double preco) {}

    /** Valida a lista inteira antes de gravar qualquer linha. */
    static List<Linha> itensLote(Conexao con, Object itens, boolean comPreco) {
        List<Linha> out = new ArrayList<>();
        int i = 0;
        for (Object o : Py.asList(itens)) {
            i++;
            Map<String, Object> x = Py.asMap(o);
            long iid = inteiro(x.get("item_id"));
            double qtd = Py.num(x.get("qtd"));
            Row it = con.execute("SELECT nome FROM estoque_itens WHERE id=?", iid).fetchone();
            if (it == null) throw new IllegalArgumentException("Item " + i + ": escolha o item.");
            if (qtd <= 0) throw new IllegalArgumentException("\"" + it.get("nome") + "\": informe a quantidade.");
            Double preco = comPreco ? Py.num(x.get("preco_unit")) : null;
            Object pu = x.get("preco_unit");
            if (comPreco && (pu == null || "".equals(pu) || preco < 0)) throw new IllegalArgumentException("\"" + it.get("nome") + "\": informe o preço unitário.");
            out.add(new Linha(iid, qtd, preco));
        }
        if (out.isEmpty()) throw new IllegalArgumentException("Adicione pelo menos um item.");
        return out;
    }

    /** Requisição rápida: uma retirada com vários itens para o mesmo destino e pessoa. */
    public static Map<String, Object> loteSaidas(Conexao con, Map<String, Object> d) {
        List<Linha> itens = itensLote(con, d.get("itens"), false);
        String data = data(Py.or(d.get("data"), LocalDate.now().toString()));
        EstoqueDestinos.Destino dd = EstoqueDestinos.destino(con, d.get("destino"));
        Long cod = !(dd.tab() != null || !vazio(dd.centro())) ? linhaDre(con, d) : null;
        for (Linha l : itens) regraTipo(con.execute("SELECT * FROM estoque_itens WHERE id=?", l.iid()).fetchone(), dd.tab(), dd.centro(), cod, null);
        List<Long> ids = new ArrayList<>();
        for (Linha l : itens) {
            Map<String, Object> x = Py.map("data", data, "quem", d.get("quem"), "destino", d.get("destino"), "obs", d.get("obs"),
                    "item_id", l.iid(), "qtd", l.qtd(), "codigo_dre", d.get("codigo_dre"), "centro_custos", d.get("centro_custos"), "empresa", d.get("empresa"));
            ids.add(salvarSaida(con, x, null));
        }
        Object total = con.executeL("SELECT COALESCE(SUM(valor),0) FROM estoque_saidas WHERE id IN (" + EstoqueBase.marcas(ids.size()) + ")", ids).escalar();
        return Py.map("lancadas", ids.size(), "total", Py.round(Py.num(total), 2), "ids", ids);
    }

    /** Compra por nota digitada: passa pelo mesmo registro da nota lida (estoque_fin.registrar_nf). */
    public static Map<String, Object> loteEntradas(Conexao con, Map<String, Object> d) {
        List<Linha> itens = itensLote(con, d.get("itens"), true);
        Map<String, Object> conta = Py.truthy(d.get("conta_pagar")) ? Py.map("modo", "criar", "vencimento", d.get("vencimento"))
                : Py.map("modo", Py.or(d.get("conta_modo"), "nenhuma"));
        List<Object> brutos = Py.asList(d.get("itens"));
        List<Object> linhas = new ArrayList<>();
        for (int k = 0; k < itens.size() && k < brutos.size(); k++) {
            Linha l = itens.get(k);
            linhas.add(Py.map("acao", "item", "item_id", l.iid(), "qtd", l.qtd(), "preco_unit", l.preco(), "tipo", Py.asMap(brutos.get(k)).get("tipo")));
        }
        Map<String, Object> r = EstoqueFinNota.registrarNf(con, Py.map("data", d.get("data"), "fornecedor", d.get("fornecedor"), "numero", d.get("nf"),
                "empresa", d.get("empresa"), "origem", "manual", "linhas", linhas, "conta", conta, "liberacao", d.get("liberacao")), null);
        if (Py.truthy(d.get("pedido_id"))) {
            long pid = (long) Py.num(d.get("pedido_id"));
            try {
                EstoquePedidos.mudar(con, pid, "receber", "admin", null, Py.toInt(r.get("nf_id")));
            } catch (IllegalArgumentException e) {
                // pedido já recebido, cancelado ou excluído: a entrada vale do mesmo jeito
            }
            Row p = con.execute("SELECT fornecedor_id FROM estoque_pedidos WHERE id=?", pid).fetchone();
            String nome = Py.s(d.get("fornecedor")).strip();
            if (p != null && Py.truthy(p.get("fornecedor_id")) && !nome.isEmpty() && EstoqueFornecedores.fornecedorDoNome(con, nome) == null) {
                EstoqueFornecedores.ligar(con, List.of(Py.map("nome", nome, "fornecedor_id", p.get("fornecedor_id"))));
            }
        }
        return Py.map("lancadas", r.get("lancadas"), "total", r.get("total"), "conta_id", r.get("conta_id"), "nf_id", r.get("nf_id"),
                "liberacao_id", r.get("liberacao_id"));
    }

    /** Grava mínimo e máximo em vários itens de uma vez: [{id, minimo, maximo}]. */
    public static Map<String, Object> aplicarMinmax(Conexao con, Object lista) {
        long n = Db.comTrava(() -> {
            long t = 0;
            for (Object o : Py.asList(lista)) {
                Map<String, Object> x = Py.asMap(o);
                double mn = Py.num(x.get("minimo")), mx = Py.num(x.get("maximo"));
                if (mn < 0 || mx < 0 || (mx != 0 && mn > mx)) {
                    con.rollback();
                    throw new IllegalArgumentException("Mínimo e máximo inválidos.");
                }
                t += con.execute("UPDATE estoque_itens SET minimo=?, maximo=? WHERE id=?", mn, mx, inteiro(x.get("id"))).rowcount;
            }
            con.commit();
            return t;
        });
        return Py.map("alterados", n);
    }

    /** Inventário: a diferença para o saldo do sistema vira ajuste datado (sobra = entrada pelo custo médio; falta = saída). */
    public static Map<String, Object> contagem(Conexao con, Map<String, Object> d) {
        String data = data(Py.or(d.get("data"), LocalDate.now().toString()));
        String quem = txtOuNulo(d.get("quem"));
        return Db.transacaoImediata(con, () -> {
            Map<Long, Map<String, Object>> saldos = EstoqueBase.porId(EstoqueBase.itens(con));
            List<Object[]> ajustes = new ArrayList<>();
            int contados = 0;
            for (Object o : Py.asList(d.get("itens"))) {
                Map<String, Object> x = Py.asMap(o);
                if (x.get("contado") == null || "".equals(x.get("contado"))) continue;
                contados++;
                Map<String, Object> it = saldos.get(inteiro(x.get("item_id")));
                if (it == null) throw new IllegalArgumentException("Item não encontrado.");
                double contado = Py.num(x.get("contado"));
                if (contado < 0) throw new IllegalArgumentException("\"" + it.get("nome") + "\": a quantidade contada não pode ser negativa.");
                double dif = Py.round(contado - (Double) it.get("saldo"), 4);
                if (Math.abs(dif) > 1e-6) ajustes.add(new Object[]{it, dif});
            }
            // corrigido: no Python a contagem sem nenhum item respondia "tudo certo" (zerado)
            if (contados == 0) throw new IllegalArgumentException("Informe a quantidade contada de pelo menos um item.");
            if (ajustes.isEmpty()) return Py.map("ajustados", 0, "sobras", 0, "faltas", 0, "valor", 0.0);
            Row r = con.execute("SELECT id FROM estoque_centros WHERE nome=?", AJUSTE).fetchone();
            long cid = r != null ? r.lng("id") : con.execute("INSERT INTO estoque_centros (nome, codigo_dre, empresa) VALUES (?,?,?)", AJUSTE, null, "ILUMINAR").lastrowid;
            double valor = 0;
            int sobras = 0, faltas = 0;
            for (Object[] a : ajustes) {
                @SuppressWarnings("unchecked")
                Map<String, Object> it = (Map<String, Object>) a[0];
                double dif = (Double) a[1], saldo = (Double) it.get("saldo");
                String obs = "Contagem de " + EstoqueBase.br(data) + ": sistema " + g(saldo) + ", contado " + g(saldo + dif);
                long iid = Py.toInt(it.get("id"));
                if (dif > 0) {
                    sobras++;
                    con.execute("INSERT INTO estoque_entradas (data, fornecedor, nf, item_id, qtd, preco_unit, criado_em) VALUES (?,?,?,?,?,?,?)",
                            data, AJUSTE, null, iid, dif, it.get("custo_medio"), agora());
                } else {
                    faltas++;
                    double custo = EstoqueBase.custoNoDia(con, iid, data);
                    con.execute("INSERT INTO estoque_saidas (data, quem, destino_texto, item_id, qtd, custo_unit, valor, vinc_tab, vinc_ref, centro_id, obs, criado_em) "
                            + "VALUES (?,?,?,?,?,?,?,NULL,NULL,?,?,?)", data, quem, AJUSTE, iid, -dif, custo, Py.round(-dif * custo, 2), cid, obs, agora());
                }
                valor += dif * Py.num(it.get("custo_medio"));
            }
            return Py.map("ajustados", ajustes.size(), "sobras", sobras, "faltas", faltas, "valor", Py.round(valor, 2));
        });
    }

    /** Ponte para as rotas: as saídas com a marca "nfe" (baixa de NF-e de venda). */
    static List<Map<String, Object>> saidasComNfe(Conexao con) {
        Set<Long> nfe = saidasNfe(con);
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> s : saidas(con, null)) {
            Map<String, Object> m = new LinkedHashMap<>(s);
            m.put("nfe", nfe.contains(Py.toInt(s.get("id"))));
            out.add(m);
        }
        return out;
    }

    static String normTxt(Object o) {
        return norm(o);
    }
}
