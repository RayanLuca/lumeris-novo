package br.com.lumeris.erp.estoque;

import static br.com.lumeris.erp.estoque.EstoqueBase.FORA_FORNECEDOR;
import static br.com.lumeris.erp.estoque.EstoqueBase.norm;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Json;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Bloco Estoque – Produtos (estoque_produtos.py): ficha do produto e a curva ABC das saídas para projetos.
 * Curva ABC: só MATERIAL; retiradas para instalação/manutenção e do centro "Projetos antigos", menos devoluções;
 * A até 80%, B até 95%, C o resto; por valor e por quantidade.
 */
public final class EstoqueProdutos {
    private EstoqueProdutos() {}

    public static final String PROJETOS_ANTIGOS = "PROJETOS ANTIGOS";

    public static Map<String, Object> detalhe(Conexao con, long iid) {
        Map<String, Object> it = EstoqueBase.porId(EstoqueBase.itens(con)).get(iid);
        if (it == null) throw new IllegalArgumentException("Produto não encontrado.");
        List<Map<String, Object>> compras = new ArrayList<>();
        Map<String, Map<String, Object>> porForn = new LinkedHashMap<>();
        for (Row e : con.execute("SELECT data, fornecedor, nf, qtd, preco_unit, origem FROM estoque_entradas WHERE item_id=? ORDER BY data DESC, id DESC", iid)) {
            compras.add(e.dict());
            if (FORA_FORNECEDOR.contains(norm(e.get("fornecedor"))) || EstoqueFornecedores.nomeFora(e.get("fornecedor"))) continue;
            Object k = Py.or(e.get("fornecedor"), "(sem fornecedor)");
            Map<String, Object> x = porForn.computeIfAbsent(norm(k), kk -> Py.map("fornecedor", k, "fornecedor_id", EstoqueFornecedores.fornecedorDoNome(con, k),
                    "compras", 0L, "qtd", 0.0, "valor", 0.0, "ultima", e.get("data"), "ultimo_preco", e.num("preco_unit"), "menor_preco", null));
            x.put("compras", (Long) x.get("compras") + 1);
            x.put("qtd", (Double) x.get("qtd") + e.num("qtd"));
            x.put("valor", Py.round((Double) x.get("valor") + e.num("qtd") * e.num("preco_unit"), 2));
            double p = e.num("preco_unit");
            if (p > 0 && (x.get("menor_preco") == null || p < (Double) x.get("menor_preco"))) x.put("menor_preco", p);
        }
        Map<String, Object> ult = null;
        for (Map<String, Object> c : compras) {
            if (!EstoqueFornecedores.nomeFora(c.get("fornecedor"))) {
                ult = c;
                break;
            }
        }
        Row fp = con.execute("SELECT dados FROM fiscal_produtos WHERE item_id=?", iid).fetchone();
        Map<String, Object> fiscal = new LinkedHashMap<>();
        if (fp != null && Py.truthy(fp.get("dados"))) {
            try {
                fiscal = Py.asMap(Py.or(Json.lerEstrito(fp.str("dados")), new LinkedHashMap<>()));
            } catch (RuntimeException ex) {
                fiscal = new LinkedHashMap<>();
            }
        }
        Row pref = Py.truthy(it.get("fornecedor_id")) ? con.execute("SELECT id, nome, cnpj FROM estoque_fornecedores WHERE id=?", it.get("fornecedor_id")).fetchone() : null;
        Row saidas = con.execute("SELECT COUNT(*) n, MAX(data) ult FROM estoque_saidas WHERE item_id=?", iid).fetchone();
        List<Map<String, Object>> pf = new ArrayList<>(porForn.values());
        pf.sort(Comparator.comparing((Map<String, Object> x) -> Py.s(x.get("ultima"))).reversed());
        Map<String, Object> out = new LinkedHashMap<>(it);
        out.put("compras", new ArrayList<>(compras.subList(0, Math.min(60, compras.size()))));
        out.put("por_fornecedor", pf);
        out.put("ultimo_preco", ult != null ? Py.num(ult.get("preco_unit")) : null);
        out.put("ultima_compra", ult != null ? ult.get("data") : null);
        out.put("ultimo_fornecedor", ult != null ? ult.get("fornecedor") : null);
        out.put("ncm", fiscal.get("ncm"));
        out.put("fiscal_descricao", fiscal.get("descricao"));
        out.put("fornecedor", pref != null ? pref.dict() : null);
        out.put("retiradas", saidas.get("n"));
        out.put("ultima_saida", saidas.get("ult"));
        return out;
    }

    /** Curva ABC das retiradas para projetos (por valor e por quantidade). */
    public static Map<String, Object> curvaAbc(Conexao con, String de0, String ate0, LocalDate hoje0) {
        LocalDate hoje = hoje0 != null ? hoje0 : LocalDate.now();
        String ate = Py.truthy(ate0) ? ate0 : hoje.toString();
        String de = Py.truthy(de0) ? de0 : hoje.minusDays(182).toString();
        Map<Long, Map<String, Object>> its = new LinkedHashMap<>();
        for (Map<String, Object> i : EstoqueBase.itens(con)) {
            if (!Long.valueOf(0).equals(i.get("ativo")) || (Double) i.get("saldo") > 0) its.put(Py.toInt(i.get("id")), i);
        }
        Set<Long> antigos = new HashSet<>();
        for (Row r : con.execute("SELECT id, nome FROM estoque_centros")) if (norm(r.get("nome")).equals(PROJETOS_ANTIGOS)) antigos.add(r.lng("id"));
        Map<Long, double[]> mov = new LinkedHashMap<>();         // qtd, valor, retiradas, inst, manut
        for (Row s : con.execute("SELECT s.item_id, s.qtd, s.valor, s.vinc_tab, s.centro_id, "
                + "COALESCE((SELECT SUM(d.qtd) FROM estoque_devolucoes d WHERE d.saida_id=s.id),0) dev, s.custo_unit "
                + "FROM estoque_saidas s WHERE s.data>=? AND s.data<=?", de, ate)) {
            Object vt = s.get("vinc_tab");
            if (!"instalacao".equals(vt) && !"manutencao".equals(vt) && !(s.get("centro_id") != null && antigos.contains(s.lng("centro_id")))) continue;
            Map<String, Object> it = its.get(s.lng("item_id"));
            if (it == null || !EstoqueBase.deGiro(it)) continue;
            double[] x = mov.computeIfAbsent(s.lng("item_id"), k -> new double[5]);
            double q = s.num("qtd") - s.num("dev");
            double v = s.num("valor") - s.num("dev") * s.num("custo_unit");
            x[0] += q;
            x[1] += v;
            x[2] += 1;
            x["manutencao".equals(vt) ? 4 : 3] += v;
        }
        long dias = Math.max(ChronoUnit.DAYS.between(EstoqueBase.isoDate(de), EstoqueBase.isoDate(ate)) + 1, 1);
        List<Map<String, Object>> linhas = new ArrayList<>();
        for (Map.Entry<Long, double[]> e : mov.entrySet()) {
            Map<String, Object> it = its.get(e.getKey());
            double[] x = e.getValue();
            if (x[0] <= 0 && x[1] <= 0) continue;
            double diario = x[0] / dias;
            double saldo = (Double) it.get("saldo");
            Object cob;
            if (diario > 0 && saldo > 0) cob = Py.round(saldo / diario);
            else if (diario > 0) cob = 0L;
            else cob = null;
            linhas.add(Py.map("id", e.getKey(), "codigo", it.get("codigo"), "nome", it.get("nome"), "categoria", it.get("categoria"),
                    "unidade", it.get("unidade"), "qtd", Py.round(x[0], 3), "valor", Py.round(x[1], 2), "retiradas", (long) x[2],
                    "instalacao", Py.round(x[3], 2), "manutencao", Py.round(x[4], 2), "saldo", saldo, "valor_estoque", it.get("valor"), "cobertura_dias", cob));
        }
        classificar(linhas, "valor");
        classificar(linhas, "qtd");
        Map<String, Object> resumo = new LinkedHashMap<>();
        for (String campo : List.of("valor", "qtd")) {
            Map<String, Object> r = new LinkedHashMap<>();
            for (String c : List.of("A", "B", "C")) r.put(c, Py.map("itens", 0L, "valor", 0.0, "qtd", 0.0, "estoque", 0.0));
            for (Map<String, Object> l : linhas) {
                Map<String, Object> c = Py.asMap(r.get(l.get("classe_" + campo)));
                c.put("itens", (Long) c.get("itens") + 1);
                c.put("valor", Py.round((Double) c.get("valor") + (Double) l.get("valor"), 2));
                c.put("qtd", Py.round((Double) c.get("qtd") + (Double) l.get("qtd"), 3));
                c.put("estoque", Py.round((Double) c.get("estoque") + Py.num(l.get("valor_estoque")), 2));
            }
            resumo.put(campo, r);
        }
        List<Map<String, Object>> parados = new ArrayList<>();
        for (Map<String, Object> i : its.values()) {
            if (EstoqueBase.deGiro(i) && (Double) i.get("valor") > 0 && !mov.containsKey(Py.toInt(i.get("id")))) {
                parados.add(Py.map("id", i.get("id"), "codigo", i.get("codigo"), "nome", i.get("nome"), "categoria", i.get("categoria"),
                        "saldo", i.get("saldo"), "valor", i.get("valor")));
            }
        }
        parados.sort(Comparator.comparingDouble(x -> -(Double) x.get("valor")));
        Map<String, Map<String, Object>> fora = new LinkedHashMap<>();
        for (Map<String, Object> i : its.values()) {
            if (!EstoqueBase.deGiro(i) && (Double) i.get("valor") > 0) {
                Map<String, Object> f = fora.computeIfAbsent(Py.str(i.get("tipo")), t -> Py.map("tipo", t, "itens", 0L, "valor", 0.0));
                f.put("itens", (Long) f.get("itens") + 1);
                f.put("valor", Py.round((Double) f.get("valor") + (Double) i.get("valor"), 2));
            }
        }
        List<Map<String, Object>> ordenadas = new ArrayList<>(linhas);
        ordenadas.sort(Comparator.comparingDouble(l -> -(Double) l.get("valor")));
        List<Map<String, Object>> fg = new ArrayList<>(fora.values());
        fg.sort(Comparator.comparingDouble(x -> -(Double) x.get("valor")));
        double tv = 0, tq = 0, pv = 0;
        for (Map<String, Object> l : linhas) {
            tv += (Double) l.get("valor");
            tq += (Double) l.get("qtd");
        }
        for (Map<String, Object> p : parados) pv += (Double) p.get("valor");
        return Py.map("de", de, "ate", ate, "dias", dias, "linhas", ordenadas, "resumo", resumo, "total_valor", Py.round(tv, 2), "total_qtd", Py.round(tq, 3),
                "parados", parados, "parados_valor", Py.round(pv, 2), "fora_giro", fg);
    }

    static void classificar(List<Map<String, Object>> linhas, String campo) {
        double tot = 0;
        for (Map<String, Object> l : linhas) tot += Math.max((Double) l.get(campo), 0);
        if (tot == 0) tot = 1;
        double acum = 0;
        List<Map<String, Object>> ord = new ArrayList<>(linhas);
        ord.sort(Comparator.comparingDouble(l -> -(Double) l.get(campo)));
        for (Map<String, Object> l : ord) {
            double antes = acum;
            acum += Math.max((Double) l.get(campo), 0);
            l.put("classe_" + campo, antes / tot < 0.80 ? "A" : (antes / tot < 0.95 ? "B" : "C"));
            l.put("pct_" + campo, Py.round(Math.max((Double) l.get(campo), 0) / tot * 100, 2));
            l.put("acum_" + campo, Py.round(acum / tot * 100, 2));
        }
    }
}
