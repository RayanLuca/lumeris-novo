package br.com.lumeris.erp.estoque;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

/**
 * Controle financeiro do estoque – painel, só leitura (estoque_fin_painel.py): dinheiro parado no estoque e sua evolução,
 * compras do mês e teto, giro e cobertura, itens parados, perdas e faltas de contagem, resumo das pendências.
 */
public final class EstoqueFinPainel {
    private EstoqueFinPainel() {}

    static LocalDate fimMes(int a, int m) {
        return LocalDate.of(a, m, 1).plusMonths(1).minusDays(1);
    }

    static List<int[]> meses(LocalDate hoje, int n) {
        List<int[]> out = new ArrayList<>();
        int a = hoje.getYear(), m = hoje.getMonthValue();
        for (int i = 0; i < n; i++) {
            out.add(new int[]{a, m});
            if (m == 1) {
                a--;
                m = 12;
            } else {
                m--;
            }
        }
        java.util.Collections.reverse(out);
        return out;
    }

    static double n(Map<String, Object> m, String k) {
        return Py.num(m.get(k));
    }

    static String s(Map<String, Object> m, String k) {
        return Py.str(m.get(k));
    }

    static Map<String, Object> grupo(Map<String, Map<String, Object>> g, String nome) {
        return g.computeIfAbsent(nome, k -> Py.map("nome", k, "itens", 0L, "valor", 0.0));
    }

    static void somar(Map<String, Object> x, double v) {
        x.put("itens", (Long) x.get("itens") + 1);
        x.put("valor", Py.round((Double) x.get("valor") + v, 2));
    }

    static Comparator<Map<String, Object>> porValorDesc() {
        return Comparator.comparingDouble(x -> -(Double) x.get("valor"));
    }

    public static Map<String, Object> painel(Conexao con, Object mes0, LocalDate hoje0) {
        LocalDate hoje = hoje0 != null ? hoje0 : LocalDate.now();
        String mes = EstoqueFinTeto.mes(mes0, hoje);
        List<Map<String, Object>> its = EstoqueBase.itens(con);
        Map<Long, Map<String, Object>> porId = EstoqueBase.porId(its);
        Set<Long> foraCons = EstoqueDestinos.centrosForaConsumo(con);
        Long cidAj = EstoqueDestinos.centroAjuste(con, false), cidPd = EstoqueDestinos.centroPerdas(con, false);

        List<Map<String, Object>> ent = Row.dicts(con.execute("SELECT item_id, data, qtd, preco_unit, fornecedor, nf FROM estoque_entradas ORDER BY data, id").fetchall());
        List<Map<String, Object>> sai = Row.dicts(con.execute(
                "SELECT id, item_id, data, qtd, valor, custo_unit, centro_id, vinc_tab, motivo, quem, obs FROM estoque_saidas ORDER BY data, id").fetchall());
        List<Map<String, Object>> dev = Row.dicts(con.execute(
                "SELECT s.item_id, d.data, d.qtd, s.custo_unit, s.centro_id FROM estoque_devolucoes d JOIN estoque_saidas s ON s.id=d.saida_id").fetchall());

        // 1) dinheiro no estoque
        double tot = 0, totG = 0;
        Set<Long> deGiro = new HashSet<>();
        for (Map<String, Object> i : its) {
            tot += (Double) i.get("valor");
            if (EstoqueBase.deGiro(i)) deGiro.add(Py.toInt(i.get("id")));
        }
        for (Map<String, Object> i : its) if (deGiro.contains(Py.toInt(i.get("id")))) totG += (Double) i.get("valor");
        double total = Py.round(tot, 2), totalGiro = Py.round(totG, 2);
        Map<String, Map<String, Object>> cat = new LinkedHashMap<>(), porForn = new LinkedHashMap<>();
        Map<Long, Object> fornItem = new HashMap<>();
        for (Map<String, Object> e : ent) {
            if (!EstoqueFinTeto.fora(e.get("fornecedor")) && Py.truthy(e.get("fornecedor"))) fornItem.put(Py.toInt(e.get("item_id")), e.get("fornecedor"));
        }
        for (Map<String, Object> i : its) {
            String c = Py.truthy(i.get("categoria")) ? Py.str(i.get("categoria")) : "SEM CATEGORIA";
            somar(grupo(cat, c), (Double) i.get("valor"));
            if ((Double) i.get("valor") > 0) {
                Object f = fornItem.get(Py.toInt(i.get("id")));
                somar(grupo(porForn, Py.truthy(f) ? Py.str(f) : "(sem compra registrada)"), (Double) i.get("valor"));
            }
        }
        Map<Long, List<EstoqueBase.Ent>> entItem = new HashMap<>();
        for (Map<String, Object> e : ent) {
            entItem.computeIfAbsent(Py.toInt(e.get("item_id")), k -> new ArrayList<>()).add(new EstoqueBase.Ent(s(e, "data"), n(e, "qtd"), n(e, "preco_unit")));
        }
        String minData = null;
        for (List<Map<String, Object>> l : List.of(ent, sai)) {
            for (Map<String, Object> x : l) {
                if (Py.truthy(x.get("data")) && (minData == null || s(x, "data").compareTo(minData) < 0)) minData = s(x, "data");
            }
        }
        String primeiro = minData != null ? minData.substring(0, Math.min(7, minData.length())) : hoje.toString().substring(0, 7);
        List<Map<String, Object>> evol = new ArrayList<>();
        for (int[] am : meses(hoje, 12)) {
            String ym = String.format("%d-%02d", am[0], am[1]);
            if (ym.compareTo(primeiro) < 0) continue;
            LocalDate fm = fimMes(am[0], am[1]);
            String lim = (fm.isBefore(hoje) ? fm : hoje).toString();
            Map<Long, Double> q = new HashMap<>();
            for (Map<String, Object> i : its) q.put(Py.toInt(i.get("id")), n(i, "saldo_inicial"));
            for (Map<String, Object> e : ent) if (s(e, "data").compareTo(lim) <= 0) q.merge(Py.toInt(e.get("item_id")), n(e, "qtd"), Double::sum);
            for (Map<String, Object> x : sai) if (s(x, "data").compareTo(lim) <= 0) q.merge(Py.toInt(x.get("item_id")), -n(x, "qtd"), Double::sum);
            for (Map<String, Object> d : dev) if (s(d, "data").compareTo(lim) <= 0) q.merge(Py.toInt(d.get("item_id")), n(d, "qtd"), Double::sum);
            double v = 0, vg = 0;
            for (Map<String, Object> i : its) {
                long id = Py.toInt(i.get("id"));
                double vi = Math.max(q.getOrDefault(id, 0.0), 0) * EstoqueBase.custoNoDia(i, entItem.getOrDefault(id, List.of()), lim);
                v += vi;
                if (deGiro.contains(id)) vg += vi;
            }
            evol.add(Py.map("mes", ym, "valor", Py.round(v, 2), "giro", Py.round(vg, 2)));
        }
        List<Map<String, Object>> cats = new ArrayList<>(cat.values()), forns = new ArrayList<>(porForn.values());
        cats.sort(porValorDesc());
        forns.sort(porValorDesc());
        List<Map<String, Object>> ordenados = new ArrayList<>(its);
        ordenados.sort(porValorDesc());
        List<Map<String, Object>> maiores = new ArrayList<>();
        for (Map<String, Object> i : ordenados.subList(0, Math.min(15, ordenados.size()))) {
            if ((Double) i.get("valor") > 0) {
                maiores.add(Py.map("id", i.get("id"), "nome", i.get("nome"), "saldo", i.get("saldo"), "custo_medio", i.get("custo_medio"), "valor", i.get("valor")));
            }
        }
        long comSaldo = 0;
        for (Map<String, Object> i : its) if ((Double) i.get("saldo") > 0) comSaldo++;
        Map<String, Object> valor = Py.map("total", total, "itens", comSaldo, "evolucao", evol, "categorias", cats, "fornecedores", forns, "maiores", maiores,
                "variacao", evol.size() > 1 ? (Object) Py.round((Double) evol.get(evol.size() - 1).get("valor") - (Double) evol.get(evol.size() - 2).get("valor"), 2) : null);

        // 2) compras do mês
        Map<String, Object[]> cf = new LinkedHashMap<>();
        for (Map<String, Object> e : ent) {
            if (s(e, "data").startsWith(mes) && s(e, "data").length() >= 7 && !EstoqueFinTeto.fora(e.get("fornecedor"))) {
                double v = n(e, "qtd") * n(e, "preco_unit");
                String nome = Py.truthy(e.get("fornecedor")) ? s(e, "fornecedor") : "(sem fornecedor)";
                Object[] f = cf.computeIfAbsent(nome, k -> new Object[]{0.0, new LinkedHashSet<Object>()});
                f[0] = Py.round((Double) f[0] + v, 2);
                @SuppressWarnings("unchecked")
                Set<Object> ns = (Set<Object>) f[1];
                ns.add(Py.truthy(e.get("nf")) ? e.get("nf") : e.get("data"));
            }
        }
        List<Map<String, Object>> serie = new ArrayList<>();
        for (int[] am : meses(LocalDate.of(Integer.parseInt(mes.substring(0, 4)), Integer.parseInt(mes.substring(5)), 1), 6)) {
            String ym = String.format("%d-%02d", am[0], am[1]);
            double c = 0, sd = 0, dv = 0;
            for (Map<String, Object> e : ent) if (s(e, "data").startsWith(ym) && !EstoqueFinTeto.fora(e.get("fornecedor"))) c += n(e, "qtd") * n(e, "preco_unit");
            for (Map<String, Object> x : sai) if (s(x, "data").startsWith(ym) && !foraCons.contains(Py.toInt(Py.or(x.get("centro_id"), -1L)))) sd += n(x, "valor");
            for (Map<String, Object> d : dev) if (s(d, "data").startsWith(ym)) dv += n(d, "qtd") * n(d, "custo_unit");
            serie.add(Py.map("mes", ym, "compras", Py.round(c, 2), "saidas", Py.round(sd - dv, 2)));
        }
        Map<String, Object> sit = EstoqueFinTeto.teto(con, mes, 0.0, hoje);
        List<Map<String, Object>> excesso = new ArrayList<>();
        for (Map<String, Object> i : its) {
            if (Boolean.TRUE.equals(i.get("acima_max"))) {
                excesso.add(Py.map("id", i.get("id"), "nome", i.get("nome"), "saldo", i.get("saldo"), "maximo", i.get("maximo"),
                        "valor", Py.round(((Double) i.get("saldo") - n(i, "maximo")) * (Double) i.get("custo_medio"), 2)));
            }
        }
        List<Map<String, Object>> cfl = new ArrayList<>();
        for (Map.Entry<String, Object[]> e : cf.entrySet()) cfl.add(Py.map("nome", e.getKey(), "valor", e.getValue()[0], "notas", ((Set<?>) e.getValue()[1]).size()));
        cfl.sort(porValorDesc());
        double exV = 0;
        for (Map<String, Object> x : excesso) exV += (Double) x.get("valor");
        List<Map<String, Object>> exOrd = new ArrayList<>(excesso);
        exOrd.sort(porValorDesc());
        Map<String, Object> compras = Py.map("mes", mes, "total", sit.get("compras"), "teto", sit, "serie", serie, "liberacoes", EstoqueFinTeto.liberacoes(con, mes),
                "fornecedores", cfl, "excesso", Py.map("itens", excesso.size(), "valor", Py.round(exV, 2), "lista", new ArrayList<>(exOrd.subList(0, Math.min(30, exOrd.size())))));

        // 3) giro e cobertura (consumo dos últimos 90 dias) e 4) parado
        String lim90 = hoje.minusDays(90).toString();
        double consV = 0;
        Map<Long, Double> consItem = new HashMap<>();
        Map<Long, String> ultS = new HashMap<>(), ultE = new HashMap<>();
        for (Map<String, Object> x : sai) {
            long iid = Py.toInt(x.get("item_id"));
            if (x.get("centro_id") != null && foraCons.contains(Py.toInt(x.get("centro_id"))) || !deGiro.contains(iid)) continue;
            if (s(x, "data").compareTo(lim90) >= 0) {
                consV += n(x, "valor");
                consItem.merge(iid, n(x, "valor"), Double::sum);
            }
            ultS.merge(iid, s(x, "data"), (a, b) -> a.compareTo(b) >= 0 ? a : b);
        }
        for (Map<String, Object> d : dev) {
            long iid = Py.toInt(d.get("item_id"));
            boolean foraC = d.get("centro_id") != null && foraCons.contains(Py.toInt(d.get("centro_id")));
            if (!foraC && deGiro.contains(iid) && s(d, "data").compareTo(lim90) >= 0) {
                consV -= n(d, "qtd") * n(d, "custo_unit");
                consItem.merge(iid, -n(d, "qtd") * n(d, "custo_unit"), Double::sum);
            }
        }
        for (Map<String, Object> e : ent) ultE.merge(Py.toInt(e.get("item_id")), s(e, "data"), (a, b) -> a.compareTo(b) >= 0 ? a : b);
        double medio;
        if (!evol.isEmpty()) {
            List<Map<String, Object>> ult3 = evol.subList(Math.max(0, evol.size() - 3), evol.size());
            double sm = 0;
            for (Map<String, Object> x : ult3) sm += (Double) x.get("giro");
            medio = sm / ult3.size();
        } else {
            medio = totalGiro;
        }
        Double giroAno = medio > 0 ? Py.round(consV * 365 / 90 / medio, 2) : null;
        Object cob = consV > 0 ? (Object) Py.round(totalGiro / (consV / 90)) : null;
        List<Map<String, Object>> lentos = new ArrayList<>();
        for (Map<String, Object> i : its) {
            long id = Py.toInt(i.get("id"));
            if ((Double) i.get("valor") <= 0 || !deGiro.contains(id)) continue;
            double c = consItem.getOrDefault(id, 0.0);
            lentos.add(Py.map("id", i.get("id"), "nome", i.get("nome"), "valor", i.get("valor"), "consumo_90d", Py.round(c, 2),
                    "cobertura_dias", c > 0 ? (Object) Py.round((Double) i.get("valor") / (c / 90)) : null));
        }
        lentos.sort(Comparator.<Map<String, Object>>comparingInt(x -> x.get("cobertura_dias") != null ? 1 : 0)
                .thenComparingLong(x -> x.get("cobertura_dias") != null ? -(Long) x.get("cobertura_dias") : 0L)
                .thenComparingDouble(x -> -(Double) x.get("valor")));
        List<Map<String, Object>> lentosF = new ArrayList<>();
        for (Map<String, Object> x : lentos) {
            if (x.get("cobertura_dias") == null || (Long) x.get("cobertura_dias") > 180) lentosF.add(x);
            if (lentosF.size() == 40) break;
        }
        long foraGiroItens = 0;
        for (Map<String, Object> i : its) if (!deGiro.contains(Py.toInt(i.get("id"))) && (Double) i.get("valor") > 0) foraGiroItens++;
        Map<String, Object> giro = Py.map("consumo_90d", Py.round(consV, 2), "consumo_mes", Py.round(consV / 3, 2), "estoque_medio", Py.round(medio, 2),
                "giro_ano", giroAno, "cobertura_dias", cob, "permanencia_dias", giroAno != null && giroAno != 0 ? (Object) Py.round(365 / giroAno) : null,
                "lentos", lentosF, "fora_giro", Py.map("itens", foraGiroItens, "valor", Py.round(total - totalGiro, 2), "material", totalGiro));

        Map<String, Map<String, Object>> faixas = new LinkedHashMap<>();
        faixas.put("30", Py.map("rotulo", "30 a 59 dias", "itens", 0L, "valor", 0.0));
        faixas.put("60", Py.map("rotulo", "60 a 89 dias", "itens", 0L, "valor", 0.0));
        faixas.put("90", Py.map("rotulo", "90 dias ou mais", "itens", 0L, "valor", 0.0));
        List<Map<String, Object>> par = new ArrayList<>();
        for (Map<String, Object> i : its) {
            long id = Py.toInt(i.get("id"));
            if ((Double) i.get("valor") <= 0 || !deGiro.contains(id)) continue;
            String ref = Py.truthy(ultS.get(id)) ? ultS.get(id) : ultE.get(id);
            Long dias = Py.truthy(ref) ? (Long) ChronoUnit.DAYS.between(EstoqueBase.isoDate(ref), hoje) : null;
            if (dias != null && dias < 30) continue;
            String fx = dias == null || dias >= 90 ? "90" : (dias >= 60 ? "60" : "30");
            somar(faixas.get(fx), (Double) i.get("valor"));
            par.add(Py.map("id", i.get("id"), "nome", i.get("nome"), "categoria", i.get("categoria"), "saldo", i.get("saldo"), "valor", i.get("valor"),
                    "dias", dias, "faixa", fx, "ultima_saida", ultS.get(id), "ultima_entrada", ultE.get(id), "nunca_saiu", !ultS.containsKey(id)));
        }
        par.sort(porValorDesc());
        double fs = 0;
        for (Map<String, Object> f : faixas.values()) fs += (Double) f.get("valor");
        Map<String, Object> parado = Py.map("total", Py.round(fs, 2), "itens", par.size(), "faixas", faixas, "lista", new ArrayList<>(par.subList(0, Math.min(80, par.size()))),
                "pct", totalGiro > 0 ? (Object) Py.round(fs / totalGiro * 100, 1) : null);

        // 5) perdas e divergências (mês escolhido e acumulado do ano)
        String ano = mes.substring(0, 4);
        Map<String, Object> pend = EstoqueFinPendencias.pendencias(con, hoje);
        Map<String, Object> pAno = perdas(ano, sai, ent, porId, cidAj, cidPd);
        pAno.remove("linhas");
        return Py.map("mes", mes, "hoje", hoje.toString(), "config", EstoqueFinTeto.config(con, hoje), "valor", valor, "compras", compras, "giro", giro,
                "parado", parado, "perdas", Py.map("mes", perdas(mes, sai, ent, porId, cidAj, cidPd), "ano", pAno, "negativos", pend.get("negativos")),
                "pendencias", pend, "motivos", EstoqueFinTeto.MOTIVOS);
    }

    static Object nomeItem(Map<Long, Map<String, Object>> porId, Object iid) {
        Map<String, Object> i = iid == null ? null : porId.get(Py.toInt(iid));
        return i != null ? i.get("nome") : null;
    }

    static Map<String, Object> perdas(String pref, List<Map<String, Object>> sai, List<Map<String, Object>> ent, Map<Long, Map<String, Object>> porId,
                                      Long cidAj, Long cidPd) {
        List<Map<String, Object>> linhas = new ArrayList<>();
        Map<String, Object> mot = new LinkedHashMap<>();
        double faltas = 0, sobras = 0, mov = 0;
        for (Map<String, Object> x : sai) {
            if (!s(x, "data").startsWith(pref)) continue;
            Long c = x.get("centro_id") != null ? Py.toInt(x.get("centro_id")) : null;
            if (Objects.equals(c, cidPd) && cidPd != null && cidPd != 0) {
                String m = Py.truthy(x.get("motivo")) ? s(x, "motivo") : "Sem motivo";
                mot.put(m, Py.round(Py.num(mot.getOrDefault(m, 0.0)) + n(x, "valor"), 2));
                linhas.add(Py.map("data", x.get("data"), "item", nomeItem(porId, x.get("item_id")), "qtd", x.get("qtd"), "valor", Py.round(n(x, "valor"), 2),
                        "tipo", m, "quem", x.get("quem"), "obs", x.get("obs")));
            } else if (Objects.equals(c, cidAj) && cidAj != null && cidAj != 0) {
                faltas += n(x, "valor");
                linhas.add(Py.map("data", x.get("data"), "item", nomeItem(porId, x.get("item_id")), "qtd", x.get("qtd"), "valor", Py.round(n(x, "valor"), 2),
                        "tipo", "Falta na contagem", "quem", x.get("quem"), "obs", x.get("obs")));
            } else {
                mov += n(x, "valor");
            }
        }
        for (Map<String, Object> e : ent) {
            if (s(e, "data").startsWith(pref) && EstoqueBase.norm(e.get("fornecedor")).equals(EstoqueBase.norm(EstoqueBase.AJUSTE))) {
                double v = n(e, "qtd") * n(e, "preco_unit");
                sobras += v;
                linhas.add(Py.map("data", e.get("data"), "item", nomeItem(porId, e.get("item_id")), "qtd", e.get("qtd"), "valor", Py.round(-v, 2),
                        "tipo", "Sobra na contagem", "quem", null, "obs", null));
            }
        }
        double ps = 0;
        for (Object v : mot.values()) ps += (Double) v;
        double perdas = Py.round(ps, 2);
        double liq = Py.round(perdas + faltas - sobras, 2);
        linhas.sort(Comparator.<Map<String, Object>, String>comparing(x -> s(x, "data")).reversed());
        return Py.map("perdas", perdas, "motivos", mot, "faltas", Py.round(faltas, 2), "sobras", Py.round(sobras, 2), "liquido", liq, "movimentado", Py.round(mov, 2),
                "pct", mov > 0 ? (Object) Py.round((perdas + faltas) / mov * 100, 2) : null, "linhas", new ArrayList<>(linhas.subList(0, Math.min(60, linhas.size()))));
    }
}
