package br.com.lumeris.erp.estoque;

import static br.com.lumeris.erp.estoque.EstoqueBase.DIAS_ALERTA;
import static br.com.lumeris.erp.estoque.EstoqueBase.DIAS_CONSUMO;
import static br.com.lumeris.erp.estoque.EstoqueBase.DIAS_MAX;
import static br.com.lumeris.erp.estoque.EstoqueBase.DIAS_MIN;
import static br.com.lumeris.erp.estoque.EstoqueBase.FORA_FORNECEDOR;
import static br.com.lumeris.erp.estoque.EstoqueBase.d;
import static br.com.lumeris.erp.estoque.EstoqueBase.norm;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Bloco Estoque – relatórios só de leitura (estoque_relatorios.py): reposição automática, saídas para centros internos
 * (DRE) e valor requisitado por mês (KPIs). Funções públicas e estáticas: o bloco Relatórios chama saidasInternas e
 * requisicaoPorMes (esta também pelo gancho Params.requisicaoPorMes).
 */
public final class EstoqueRelatorios {
    private EstoqueRelatorios() {}

    /** Lista de compras: consumo médio dos últimos 90 dias, cobertura e quanto comprar; sugestões de mín/máx; parados. */
    public static Map<String, Object> reposicao(Conexao con, LocalDate hoje0) {
        LocalDate hoje = hoje0 != null ? hoje0 : LocalDate.now();
        String lim = hoje.minusDays(DIAS_CONSUMO).toString();
        Set<Long> fora = EstoqueDestinos.centrosForaConsumo(con);
        Map<Long, Double> cons = new HashMap<>();
        Map<Long, String> ultS = new HashMap<>();
        for (Row s : con.execute("SELECT s.item_id, s.data, s.qtd, s.centro_id, COALESCE((SELECT SUM(d.qtd) FROM estoque_devolucoes d WHERE d.saida_id=s.id),0) dev "
                + "FROM estoque_saidas s")) {
            if (s.get("centro_id") != null && fora.contains(s.lng("centro_id"))) continue;
            long iid = s.lng("item_id");
            String data = s.str("data");
            if (data.compareTo(lim) >= 0) cons.put(iid, cons.getOrDefault(iid, 0.0) + s.num("qtd") - s.num("dev"));
            if (data.compareTo(ultS.getOrDefault(iid, "")) > 0) ultS.put(iid, data);
        }
        Map<Long, Object[]> ultC = new HashMap<>();
        for (Row e : con.execute("SELECT item_id, data, fornecedor, preco_unit FROM estoque_entradas ORDER BY data, id")) {
            if (!FORA_FORNECEDOR.contains(norm(e.get("fornecedor")))) {
                ultC.put(e.lng("item_id"), new Object[]{e.get("data"), e.get("fornecedor"), e.num("preco_unit")});
            }
        }
        List<Map<String, Object>> comprar = new ArrayList<>(), sugestoes = new ArrayList<>(), parados = new ArrayList<>();
        for (Map<String, Object> i : EstoqueBase.itens(con)) {
            if (Long.valueOf(0).equals(i.get("ativo"))) continue;
            long id = Py.toInt(i.get("id"));
            double mes = cons.getOrDefault(id, 0.0) / (DIAS_CONSUMO / 30.0);
            double saldo = (Double) i.get("saldo"), mn = d(i, "minimo"), mx = d(i, "maximo");
            Long cob = null;
            if (mes > 0) cob = saldo > 0 ? Py.round(saldo / (mes / 30)) : 0L;
            Object[] uc = ultC.get(id);
            double preco = uc != null && (Double) uc[2] > 0 ? (Double) uc[2] : d(i, "custo_medio");
            Map<String, Object> base = Py.map("id", i.get("id"), "codigo", i.get("codigo"), "nome", i.get("nome"), "categoria", i.get("categoria"),
                    "saldo", saldo, "minimo", mn, "maximo", mx, "consumo_mes", Py.round(mes, 2), "cobertura_dias", cob,
                    "ultima_saida", ultS.get(id), "fornecedor", uc != null ? uc[1] : null, "ultima_compra", uc != null ? uc[0] : null,
                    "preco", Py.round(preco, 4), "custo_medio", i.get("custo_medio"), "valor", i.get("valor"));
            if ((mn > 0 && saldo < mn) || (cob != null && cob < DIAS_ALERTA)) {
                double alvo = mx > 0 ? mx : Math.ceil(mes * DIAS_MAX / 30);
                long qtd = Math.max((long) Math.ceil(alvo - Math.max(saldo, 0)), 0);
                if (qtd > 0) {
                    Map<String, Object> x = new LinkedHashMap<>(base);
                    x.put("comprar", qtd);
                    x.put("total", Py.round(qtd * preco, 2));
                    x.put("motivo", (mn > 0 && saldo < mn) ? "abaixo do mínimo" : "saldo para " + cob + " dia(s)");
                    comprar.add(x);
                }
            }
            if (mes > 0 && (mn <= 0 || mx <= 0)) {
                Map<String, Object> x = new LinkedHashMap<>(base);
                x.put("min_sugerido", mn > 0 ? (Object) mn : (Object) Math.max((long) Math.ceil(mes * DIAS_MIN / 30), 1L));
                x.put("max_sugerido", mx > 0 ? (Object) mx : (Object) Math.max((long) Math.ceil(mes * DIAS_MAX / 30), 1L));
                sugestoes.add(x);
            }
            if (saldo > 0 && ultS.getOrDefault(id, "").compareTo(lim) < 0) parados.add(base);
        }
        comprar.sort(Comparator.comparingDouble(x -> -(Double) x.get("total")));
        sugestoes.sort(Comparator.comparingDouble(x -> -((Double) x.get("consumo_mes") * Py.num(x.get("custo_medio")))));
        parados.sort(Comparator.comparingDouble(x -> -Py.num(x.get("valor"))));
        double total = 0, pv = 0;
        for (Map<String, Object> x : comprar) total += (Double) x.get("total");
        for (Map<String, Object> x : parados) pv += Py.num(x.get("valor"));
        return Py.map("comprar", comprar, "sugestoes", sugestoes, "parados", parados,
                "regras", Py.map("consumo_dias", DIAS_CONSUMO, "min_dias", DIAS_MIN, "max_dias", DIAS_MAX, "alerta_dias", DIAS_ALERTA),
                "total", Py.round(total, 2), "parados_valor", Py.round(pv, 2));
    }

    /** Requisições para centros internos: entram na DRE no mês da retirada; devoluções negativas no mês da devolução. */
    public static List<Map<String, Object>> saidasInternas(Conexao con) {
        String cod = "COALESCE(s.codigo_dre, c.codigo_dre)", emp = "COALESCE(s.empresa, c.empresa)", nome = "COALESCE(c.nome, s.centro_custos)";
        List<Map<String, Object>> out = new ArrayList<>(Row.dicts(con.execute(
                "SELECT s.id, s.data, s.valor, " + cod + " codigo, " + emp + " empresa, " + nome + " centro FROM estoque_saidas s LEFT JOIN estoque_centros c ON c.id=s.centro_id "
                        + "WHERE " + cod + " IS NOT NULL AND s.valor IS NOT NULL").fetchall()));
        out.addAll(Row.dicts(con.execute(
                "SELECT s.id, d.data, -d.qtd * COALESCE(s.custo_unit, 0) valor, " + cod + " codigo, " + emp + " empresa, " + nome + " || ' (devolução)' centro FROM estoque_devolucoes d "
                        + "JOIN estoque_saidas s ON s.id=d.saida_id LEFT JOIN estoque_centros c ON c.id=s.centro_id WHERE " + cod + " IS NOT NULL").fetchall()));
        return out;
    }

    /** {[ano, mes]: valor} de todas as requisições; meses sem saída depois da primeira = 0 (até o mês atual). */
    public static Map<List<Integer>, Double> requisicaoPorMes(Conexao con) {
        Map<List<Integer>, Double> out = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT substr(data,1,7) ym, SUM(valor) v FROM estoque_saidas GROUP BY ym")) {
            String ym = r.s("ym");
            if (!ym.isEmpty()) out.put(List.of(Integer.parseInt(ym.substring(0, 4)), Integer.parseInt(ym.substring(5, 7))), Py.round(r.num("v"), 2));
        }
        for (Row r : con.execute("SELECT substr(d.data,1,7) ym, SUM(d.qtd * COALESCE(s.custo_unit,0)) v FROM estoque_devolucoes d "
                + "JOIN estoque_saidas s ON s.id=d.saida_id GROUP BY ym")) {
            String ym = r.s("ym");
            if (!ym.isEmpty()) {
                List<Integer> k = List.of(Integer.parseInt(ym.substring(0, 4)), Integer.parseInt(ym.substring(5, 7)));
                out.put(k, Py.round(out.getOrDefault(k, 0.0) - r.num("v"), 2));
            }
        }
        if (!out.isEmpty()) {
            List<Integer> menor = null;
            for (List<Integer> k : out.keySet()) {
                if (menor == null || k.get(0) < menor.get(0) || (k.get(0).equals(menor.get(0)) && k.get(1) < menor.get(1))) menor = k;
            }
            int a = menor.get(0), m = menor.get(1);
            LocalDate hoje = LocalDate.now();
            while (a < hoje.getYear() || (a == hoje.getYear() && m <= hoje.getMonthValue())) {
                out.putIfAbsent(List.of(a, m), 0.0);
                if (m == 12) {
                    a++;
                    m = 1;
                } else {
                    m++;
                }
            }
        }
        return out;
    }
}
