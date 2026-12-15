package br.com.lumeris.erp.banco;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;

/**
 * Bloco Banco – relatórios, só leitura (banco_relatorios.py): extrato de movimentações (realizado + previsto, com filtros
 * e cards), caixa realizado do período e fluxo de caixa por período, com os saldos de cada conta.
 *
 * Para o pacote relatorios (públicas e estáticas): extrato(con, filtros), fluxo(con, filtros), caixaRealizado(con, de, ate,
 * empresa), saldoAntes(con, contas, empresa, antesDe, baixas), saldos(...), linhas(con, filtros).
 */
public final class BancoRelatorios {
    private BancoRelatorios() {}

    /** _ids: filtro de contas ("todas"/vazio = None; lista; "1,2,3"). */
    public static Set<Long> ids(Object v) {
        if (v == null || "".equals(v) || "todas".equals(v)) return null;
        Set<Long> out = new LinkedHashSet<>();
        if (v instanceof Collection<?> c) {
            for (Object x : c) out.add(Py.toInt(x));
            return out;
        }
        for (String x : Py.str(v).split(",")) if (x.strip().matches("\\d+")) out.add(Long.parseLong(x.strip()));
        return out;
    }

    /** Filtro de empresa: ILUMINAR, LUMERIS, SEM (lançamentos sem empresa definida) ou None (todas). */
    public static String fEmp(Map<String, ?> filtros) {
        String e = Py.s(filtros.get("empresa")).toUpperCase().strip();
        return Conciliacao.BANCOS.contains(e) || e.equals("SEM") ? e : null;
    }

    static Object filtroContas(Map<String, ?> f) {
        return Py.or(f.get("contas"), f.get("conta_id"));
    }

    static long nInt(Object n) {
        return Py.truthy(n) ? Py.toInt(n) : 0;
    }

    /** Todas as linhas (sem corte de período): movimentações do banco, baixas sem extrato e lançamentos em aberto. */
    public static List<Map<String, Object>> linhas(Conexao con, Map<String, ?> filtros, LocalDate hoje) {
        if (hoje == null) hoje = LocalDate.now();
        Set<Long> fContas = ids(filtroContas(filtros));
        String fEmp = fEmp(filtros);
        String fCat = Py.s(filtros.get("categoria")).strip();
        String fCc = Py.s(filtros.get("centro_custos")).strip();
        List<Map<String, Object>> tits = Ganchos.itensDe(con, hoje);
        Map<String, Map<String, Object>> porChave = new LinkedHashMap<>();
        for (Map<String, Object> t : tits) porChave.put(BancoBase.chave(t), t);
        Map<Long, Map<String, Object>> cmap = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT * FROM contas_fin")) cmap.put(r.lng("id"), r.dict());
        Map<Long, List<Map<String, Object>>> links = BancoBase.linksPorMov(con);
        Set<Long> expostas = fContas != null && !fContas.isEmpty() ? null : BancoBase.idsExpostas(con);
        if (fContas != null && fContas.isEmpty()) fContas = null;
        List<Map<String, Object>> linhas = new ArrayList<>();
        for (Row m : con.execute("SELECT * FROM extrato_mov ORDER BY data, id")) {
            Long contaId = m.lngOrNull("conta_id");
            Map<String, Object> c = cmap.getOrDefault(contaId, new LinkedHashMap<>());
            if (fContas != null && !fContas.contains(contaId)) continue;
            if (expostas != null && !expostas.contains(contaId)) continue;
            if (fEmp != null && !fEmp.equals("SEM") && !fEmp.equals(c.get("empresa"))) continue;
            double v = m.num("valor");
            Map<String, Object> L = new LinkedHashMap<>();
            L.put("fonte", "banco");
            L.put("mov_id", m.get("id"));
            L.put("data", m.get("data"));
            L.put("valor", m.get("valor"));
            L.put("conta_id", contaId);
            L.put("conta", c.get("nome"));
            L.put("empresa", c.get("empresa"));
            L.put("arquivado", Py.truthy(m.get("arquivado")));
            L.put("banco_desc", m.get("descricao"));
            L.put("resumo", Py.or(m.get("descricao"), "Movimentação"));
            L.put("cliente", null);
            L.put("categoria", null);
            L.put("centro_custos", null);
            L.put("situacao", "Não conciliado");
            L.put("tipo", v > 0 ? "receita" : "despesa");
            L.put("sem_extrato", false);
            L.put("n_vinculos", 0L);
            List<Map<String, Object>> ls = links.getOrDefault(m.lng("id"), List.of());
            if (!ls.isEmpty()) {
                Object o0 = ls.get(0).get("origem");
                if ("ajuste".equals(o0)) {
                    L.put("situacao", v > 0 ? "Depósito" : "Retirada");
                } else if ("transferencia".equals(o0)) {
                    L.put("tipo", "transferencia");
                    L.put("situacao", "Transferido");
                    L.put("resumo", "Transferência entre contas");
                    String o = Py.str(ls.get(0).get("ref"));
                    Row r;
                    if (o.matches("\\d+")) {
                        r = con.execute("SELECT c.id, c.nome FROM extrato_mov x JOIN contas_fin c ON c.id=x.conta_id WHERE x.id=?", Long.parseLong(o)).fetchone();
                    } else {
                        String[] ps = o.split(":", -1);
                        String cid = ps[ps.length - 1];
                        r = cid.matches("\\d+") ? con.execute("SELECT id, nome FROM contas_fin WHERE id=?", Long.parseLong(cid)).fetchone() : null;
                    }
                    if (r != null) {
                        L.put("resumo", L.get("resumo") + (v < 0 ? " para " : " de ") + Py.str(r.get("nome")));
                        if (expostas != null && !expostas.contains(r.lng("id"))) {
                            L.put("tipo", "investimento");
                            L.put("situacao", v < 0 ? "Aplicação" : "Resgate");
                            L.put("resumo", (v < 0 ? "Aplicação em " : "Resgate de ") + Py.str(r.get("nome")));
                        }
                    }
                } else {
                    List<Map<String, Object>> ts = new ArrayList<>();
                    for (Map<String, Object> l : ls) {
                        Map<String, Object> t = porChave.get(Py.str(l.get("origem")) + ":" + Py.str(l.get("ref")) + ":" + Py.str(l.get("n")));
                        if (t != null) ts.add(t);
                    }
                    L.put("situacao", v > 0 ? "Recebido" : "Pago");
                    L.put("n_vinculos", (long) ls.size());
                    if (ts.size() == 1) {
                        Map<String, Object> t = ts.get(0);
                        L.put("resumo", t.get("descricao"));
                        L.put("cliente", t.get("cliente"));
                        L.put("categoria", t.get("categoria"));
                        L.put("centro_custos", t.get("centro_custos"));
                        L.put("origem", t.get("origem"));
                        L.put("ref", t.get("ref"));
                        L.put("n", nInt(t.get("n")));
                    } else if (!ts.isEmpty()) {
                        L.put("resumo", "Lote de " + ts.size() + " lançamentos");
                        TreeSet<String> clis = new TreeSet<>();
                        for (Map<String, Object> t : ts) if (Py.truthy(t.get("cliente"))) clis.add(Py.s(t.get("cliente")));
                        String cl = String.join(", ", clis);
                        L.put("cliente", cl.length() > 80 ? cl.substring(0, 80) : cl);
                        Set<Object> cats = new LinkedHashSet<>(), ccs = new LinkedHashSet<>();
                        for (Map<String, Object> t : ts) {
                            cats.add(t.get("categoria"));
                            ccs.add(t.get("centro_custos"));
                        }
                        L.put("categoria", cats.size() == 1 ? ts.get(0).get("categoria") : "Várias");
                        L.put("centro_custos", ccs.size() == 1 ? ts.get(0).get("centro_custos") : null);
                    }
                    boolean semEmp = !ts.isEmpty();
                    for (Map<String, Object> t : ts) semEmp &= Py.truthy(t.get("sem_empresa"));
                    L.put("sem_empresa", semEmp);
                }
            }
            if ("SEM".equals(fEmp) && !Py.truthy(L.get("sem_empresa"))) continue;
            linhas.add(L);
        }
        for (Map<String, Object> t : tits) {
            if (t.get("link_mov") != null || Py.truthy(t.get("sem_valor")) || Py.truthy(t.get("historico"))) continue;
            Long tc = Py.truthy(t.get("conta_id")) ? BancoBase.lng(t.get("conta_id")) : null;
            if (fContas != null && !fContas.contains(tc)) continue;
            if (expostas != null && tc != null && cmap.containsKey(tc) && !expostas.contains(tc)) continue;
            if ("SEM".equals(fEmp)) {
                if (!Py.truthy(t.get("sem_empresa"))) continue;
            } else if (fEmp != null && !fEmp.equals(t.get("empresa"))) continue;
            boolean baixado = "Baixado".equals(t.get("status"));
            Object data = baixado ? t.get("baixa_data") : t.get("data_efetiva");
            if (!Py.truthy(data)) continue;
            boolean rec = "receber".equals(t.get("tipo"));
            Map<String, Object> c = cmap.getOrDefault(tc, new LinkedHashMap<>());
            double tv = Py.num(t.get("valor"));
            Map<String, Object> L = new LinkedHashMap<>();
            L.put("fonte", baixado ? "baixa" : "aberto");
            L.put("mov_id", null);
            L.put("data", data);
            L.put("valor", rec ? tv : -tv);
            L.put("conta_id", t.get("conta_id"));
            L.put("conta", c.get("nome"));
            L.put("empresa", t.get("empresa"));
            L.put("arquivado", false);
            L.put("banco_desc", null);
            L.put("resumo", t.get("descricao"));
            L.put("cliente", t.get("cliente"));
            L.put("categoria", t.get("categoria"));
            L.put("centro_custos", t.get("centro_custos"));
            L.put("situacao", baixado ? (rec ? "Recebido" : "Pago") : ("Vencido".equals(t.get("status")) ? "Vencido" : "Em aberto"));
            L.put("tipo", rec ? "receita" : "despesa");
            L.put("sem_extrato", baixado);
            L.put("origem", t.get("origem"));
            L.put("ref", t.get("ref"));
            L.put("n", nInt(t.get("n")));
            L.put("n_vinculos", 0L);
            linhas.add(L);
        }
        if (!fCat.isEmpty()) linhas.removeIf(l -> !Py.s(l.get("categoria")).equals(fCat));
        if (!fCc.isEmpty()) linhas.removeIf(l -> !Py.s(l.get("centro_custos")).equals(fCc));
        return linhas;
    }

    /** _saldo_antes: saldo das contas filtradas antes de uma data (saldo inicial + banco + baixas sem extrato anteriores). */
    public static double saldoAntes(Conexao con, Collection<?> fContas0, String fEmp, String antesDe, List<Map<String, Object>> baixas) {
        double tot = 0.0;
        if (baixas == null) baixas = BancoBase.baixasSemExtrato(con);
        Set<Long> fContas = new LinkedHashSet<>();
        if (fContas0 != null) for (Object x : fContas0) fContas.add(Py.toInt(x));
        if (fContas.isEmpty()) fContas = BancoBase.idsExpostas(con);
        List<Row> cs = con.execute("SELECT * FROM contas_fin").fetchall();
        Set<Long> idsOk = new LinkedHashSet<>();
        for (Row c : cs) if (fContas.contains(c.lng("id")) && (fEmp == null || fEmp.isEmpty() || fEmp.equals(c.get("empresa")))) idsOk.add(c.lng("id"));
        for (Map<String, Object> b : baixas) {
            if (idsOk.contains(BancoBase.lng(b.get("conta_id"))) && Py.str(b.get("data")).compareTo(antesDe) < 0) tot += Py.num(b.get("valor"));
        }
        for (Row c : cs) {
            if (!fContas.contains(c.lng("id"))) continue;
            if (fEmp != null && !fEmp.isEmpty() && !fEmp.equals(c.get("empresa"))) continue;
            tot += Py.num(c.get("saldo_inicial"));
            tot += Py.num(con.execute("SELECT COALESCE(SUM(valor),0) FROM extrato_mov WHERE conta_id=? AND data<?", c.get("id"), antesDe).escalar());
        }
        return Py.round(tot, 2);
    }

    public record Saldos(double antes, Map<Object, Double> mapa) {}

    /** _saldos: (saldo antes de `de`, {mov_id ou chave da baixa: saldo após}) somando as contas filtradas. */
    public static Saldos saldos(Conexao con, Set<Long> fContas, String fEmp, String de, List<Map<String, Object>> baixas) {
        if (baixas == null) baixas = BancoBase.baixasSemExtrato(con);
        if (fContas == null || fContas.isEmpty()) fContas = BancoBase.idsExpostas(con);
        double inicial = 0.0;
        List<Long> ids = new ArrayList<>();
        for (Row c : con.execute("SELECT * FROM contas_fin").fetchall()) {
            if (!fContas.contains(c.lng("id"))) continue;
            if (fEmp != null && !fEmp.equals(c.get("empresa"))) continue;
            inicial += Py.num(c.get("saldo_inicial"));
            ids.add(c.lng("id"));
        }
        if (ids.isEmpty()) return new Saldos(0.0, new LinkedHashMap<>());
        List<Object[]> ev = new ArrayList<>();
        for (Row m : con.executeL("SELECT id, data, valor FROM extrato_mov WHERE conta_id IN (" + String.join(",", java.util.Collections.nCopies(ids.size(), "?"))
                + ") ORDER BY data, id", ids)) {
            ev.add(new Object[]{Py.str(m.get("data")), 0, m.lng("id"), m.lng("id"), Py.num(m.get("valor"))});
        }
        for (int i = 0; i < baixas.size(); i++) {
            Map<String, Object> b = baixas.get(i);
            if (ids.contains(BancoBase.lng(b.get("conta_id")))) ev.add(new Object[]{Py.str(b.get("data")), 1, (long) i, b.get("chave"), Py.num(b.get("valor"))});
        }
        ev.sort(Comparator.comparing((Object[] e) -> (String) e[0]).thenComparing(e -> (Integer) e[1]).thenComparing(e -> (Long) e[2]));
        double acc = Py.round(inicial, 2);
        Double antes = null;
        Map<Object, Double> mapa = new LinkedHashMap<>();
        for (Object[] e : ev) {
            if (antes == null && ((String) e[0]).compareTo(de) >= 0) antes = acc;
            acc = Py.round(acc + (Double) e[4], 2);
            mapa.put(e[3], acc);
        }
        return new Saldos(antes == null ? acc : antes, mapa);
    }

    static boolean falso(Object x) {
        String s = Py.str(x);
        return s.equals("0") || s.equals("false") || s.equals("False");
    }

    public static Map<String, Object> extrato(Conexao con, Map<String, ?> filtros, LocalDate hoje) {
        if (hoje == null) hoje = LocalDate.now();
        String de = Py.truthy(filtros.get("de")) ? Py.str(filtros.get("de")) : "0000-01-01";
        String ate = Py.truthy(filtros.get("ate")) ? Py.str(filtros.get("ate")) : "9999-12-31";
        String sit = Py.truthy(filtros.get("situacao")) ? Py.str(filtros.get("situacao")).toLowerCase() : "todas";
        String q = BancoBase.norm(filtros.get("q"));
        boolean incluirSem = !falso(filtros.containsKey("sem_extrato") ? filtros.get("sem_extrato") : "1");
        Set<Long> fContas = ids(filtroContas(filtros));
        String fEmp = fEmp(filtros);
        List<Map<String, Object>> sel = new ArrayList<>();
        for (Map<String, Object> l : linhas(con, filtros, hoje)) {
            if (Py.truthy(l.get("arquivado")) && !sit.equals("arquivado")) continue;
            String data = Py.str(l.get("data"));
            if (!(de.compareTo(data) <= 0 && data.compareTo(ate) <= 0)) continue;
            if (Py.truthy(l.get("sem_extrato")) && !incluirSem) continue;
            String s = Py.str(l.get("situacao"));
            if (sit.equals("recebido") && !s.equals("Recebido")) continue;
            if (sit.equals("pago") && !s.equals("Pago")) continue;
            if (sit.equals("transferido") && !List.of("Transferido", "Aplicação", "Resgate").contains(s)) continue;
            if (sit.equals("deposito") && !List.of("Depósito", "Retirada").contains(s)) continue;
            if (sit.equals("aberto") && !List.of("Em aberto", "Vencido").contains(s)) continue;
            if (sit.equals("nao_conciliado") && !s.equals("Não conciliado")) continue;
            if (!q.isEmpty() && !BancoBase.norm(Py.str(l.get("resumo")) + " " + Py.str(l.get("cliente")) + " " + Py.str(l.get("categoria")) + " "
                    + Py.str(l.get("banco_desc")) + " " + Py.str(l.get("valor")) + " " + Py.str(l.get("conta"))).contains(q)) continue;
            sel.add(l);
        }
        sel.sort(Comparator.comparing((Map<String, Object> l) -> Py.str(l.get("data")))
                .thenComparing(l -> "banco".equals(l.get("fonte")) ? 0 : 1)
                .thenComparing(l -> Py.truthy(l.get("mov_id")) ? Py.toInt(l.get("mov_id")) : 0L));
        Saldos ss = saldos(con, fContas, fEmp, de, null);
        double saldoIni = ss.antes(), saldo = saldoIni;
        double[] cards = new double[4];     // receitas_aberto, receitas_realizadas, despesas_aberto, despesas_realizadas
        for (Map<String, Object> l : sel) {
            if ("banco".equals(l.get("fonte"))) {
                Double sv = ss.mapa().get(BancoBase.lng(l.get("mov_id")));
                l.put("saldo", sv);
                if (sv != null) saldo = sv;
            } else if ("baixa".equals(l.get("fonte"))) {
                Double sv = ss.mapa().get(Py.str(l.get("origem")) + ":" + Py.str(l.get("ref")) + ":" + Py.str(l.get("n")));
                l.put("saldo", sv);
                if (sv != null) saldo = sv;
            }
            double v = Math.abs(Py.num(l.get("valor")));
            String st = Py.str(l.get("situacao"));
            boolean receita = "receita".equals(l.get("tipo"));
            if (st.equals("Em aberto") || st.equals("Vencido")) cards[receita ? 0 : 2] += v;
            else if (st.equals("Recebido") || st.equals("Pago")) cards[receita ? 1 : 3] += v;
        }
        Map<String, Object> c = Py.map("receitas_aberto", Py.round(cards[0], 2), "receitas_realizadas", Py.round(cards[1], 2),
                "despesas_aberto", Py.round(cards[2], 2), "despesas_realizadas", Py.round(cards[3], 2));
        c.put("total_periodo", Py.round(Py.round(cards[1], 2) - Py.round(cards[3], 2), 2));
        return Py.map("linhas", sel, "cards", c, "saldo_inicial", saldoIni, "saldo_final", saldo, "hoje", hoje.toString());
    }

    public static Map<String, Object> extrato(Conexao con, Map<String, ?> filtros) {
        return extrato(con, filtros, null);
    }

    /**
     * O CAIXA DO PERÍODO, conta única para Relatório semanal/mensal, Fluxo de caixa e Análise Controller: o que passou no
     * banco + baixas sem extrato, das contas correntes; fora as transferências e a aplicação/resgate (mostradas à parte).
     */
    @SuppressWarnings("unchecked")
    public static Map<String, Object> caixaRealizado(Conexao con, String de, String ate, String empresa, LocalDate hoje) {
        Map<String, Object> ex = extrato(con, Py.map("de", de, "ate", ate, "empresa", empresa == null ? "" : empresa), hoje);
        Map<String, Double> t = new LinkedHashMap<>();
        for (String k : List.of("recebimentos", "pagamentos", "transferencias", "aplicacoes", "resgates", "nao_conciliado_recebimentos",
                "nao_conciliado_pagamentos", "em_aberto_receitas", "em_aberto_despesas")) t.put(k, 0.0);
        List<Map<String, Object>> linhas = new ArrayList<>();
        for (Map<String, Object> l : (List<Map<String, Object>>) Py.or(ex.get("linhas"), new ArrayList<>())) {
            if (Py.truthy(l.get("arquivado"))) continue;
            double v = Py.truthy(l.get("valor")) ? Py.toFloat(l.get("valor")) : 0.0;
            Object fonte = l.get("fonte"), tipo = l.get("tipo");
            if (!"banco".equals(fonte) && !"baixa".equals(fonte)) {
                if (!"transferencia".equals(tipo) && !"investimento".equals(tipo)) t.merge("em_aberto_" + (v > 0 ? "receitas" : "despesas"), Math.abs(v), Double::sum);
                continue;
            }
            if ("transferencia".equals(tipo)) {
                t.merge("transferencias", Math.abs(v), Double::sum);
                continue;
            }
            if ("investimento".equals(tipo)) {
                t.merge(v > 0 ? "resgates" : "aplicacoes", Math.abs(v), Double::sum);
                continue;
            }
            t.merge(v > 0 ? "recebimentos" : "pagamentos", Math.abs(v), Double::sum);
            if ("banco".equals(fonte) && "Não conciliado".equals(l.get("situacao"))) {
                t.merge("nao_conciliado_" + (v > 0 ? "recebimentos" : "pagamentos"), Math.abs(v), Double::sum);
            }
            linhas.add(l);
        }
        Map<String, Object> out = new LinkedHashMap<>();
        for (Map.Entry<String, Double> e : t.entrySet()) out.put(e.getKey(), Py.round(e.getValue(), 2));
        out.put("resultado", Py.round(t.get("recebimentos") - t.get("pagamentos"), 2));
        out.put("linhas", linhas);
        return out;
    }

    /** Fluxo de caixa no formato Conta Azul: diário (um mês) ou mensal (um ano). */
    public static Map<String, Object> fluxo(Conexao con, Map<String, ?> filtros, LocalDate hoje) {
        if (hoje == null) hoje = LocalDate.now();
        String modo = Py.s(filtros.get("modo")).toLowerCase().startsWith("m") ? "mensal" : "diario";
        int ano = (int) Py.toInt(Py.or(filtros.get("ano"), (long) hoje.getYear()));
        int mes = (int) Py.toInt(Py.or(filtros.get("mes"), (long) hoje.getMonthValue()));
        boolean previstos = !falso(filtros.containsKey("previstos") ? filtros.get("previstos") : "1");
        Object se = filtros.containsKey("sem_extrato") ? filtros.get("sem_extrato") : "1";
        boolean incluirSem = List.of("1", "true", "True").contains(Py.str(se));
        Set<Long> fContas = ids(filtroContas(filtros));
        String fEmp = fEmp(filtros);
        LocalDate ini, fim;
        List<String> chaves = new ArrayList<>();
        boolean diario = modo.equals("diario");
        if (diario) {
            ini = LocalDate.of(ano, mes, 1);
            fim = ini.withDayOfMonth(ini.lengthOfMonth());
            for (LocalDate d = ini; !d.isAfter(fim); d = d.plusDays(1)) chaves.add(d.toString());
        } else {
            ini = LocalDate.of(ano, 1, 1);
            fim = LocalDate.of(ano, 12, 31);
            for (int m = 1; m <= 12; m++) chaves.add(String.format("%d-%02d", ano, m));
        }
        Map<String, double[]> P = new LinkedHashMap<>();   // rec_real, rec_prev, pag_real, pag_prev, transf_ent, transf_sai, inv_ent, inv_sai
        for (String k : chaves) P.put(k, new double[8]);
        String iniS = ini.toString(), fimS = fim.toString();
        for (Map<String, Object> l : linhas(con, filtros, hoje)) {
            String data = Py.str(l.get("data"));
            if (Py.truthy(l.get("arquivado")) || !(iniS.compareTo(data) <= 0 && data.compareTo(fimS) <= 0)) continue;
            double[] p = P.get(diario ? data : data.substring(0, Math.min(7, data.length())));
            if (p == null) continue;
            double v = Py.num(l.get("valor"));
            Object fonte = l.get("fonte");
            if ("banco".equals(fonte)) {
                if ("transferencia".equals(l.get("tipo"))) p[v > 0 ? 4 : 5] += Math.abs(v);
                else if ("investimento".equals(l.get("tipo"))) p[v > 0 ? 6 : 7] += Math.abs(v);
                else if (v > 0) p[0] += v;
                else p[2] += -v;
            } else if ("baixa".equals(fonte)) {
                if (incluirSem) p[v > 0 ? 0 : 2] += Math.abs(v);
            } else if (previstos) {
                p[v > 0 ? 1 : 3] += Math.abs(v);
            }
        }
        double saldo = saldoAntes(con, fContas, fEmp, iniS, null);
        double saldoIni = saldo;
        List<Object> out = new ArrayList<>();
        double tRec = 0, tPag = 0, tEnt = 0, tSai = 0, tIent = 0, tIsai = 0;
        for (String k : chaves) {
            double[] p = P.get(k);
            double rec = p[0] + p[1], pag = p[2] + p[3];
            saldo = Py.round(saldo + rec - pag + p[4] - p[5] + p[6] - p[7], 2);
            out.add(Py.map("periodo", k, "recebimentos", Py.round(rec, 2), "pagamentos", Py.round(pag, 2),
                    "recebimentos_previstos", Py.round(p[1], 2), "pagamentos_previstos", Py.round(p[3], 2),
                    "transf_entrada", Py.round(p[4], 2), "transf_saida", Py.round(p[5], 2),
                    "invest_entrada", Py.round(p[6], 2), "invest_saida", Py.round(p[7], 2), "saldo_final", saldo));
            tRec += rec;
            tPag += pag;
            tEnt += p[4];
            tSai += p[5];
            tIent += p[6];
            tIsai += p[7];
        }
        return Py.map("modo", modo, "ano", (long) ano, "mes", (long) mes, "saldo_inicial", saldoIni, "linhas", out, "previstos", previstos,
                "totais", Py.map("recebimentos", Py.round(tRec, 2), "pagamentos", Py.round(tPag, 2), "transf_entrada", Py.round(tEnt, 2),
                        "transf_saida", Py.round(tSai, 2), "invest_entrada", Py.round(tIent, 2), "invest_saida", Py.round(tIsai, 2),
                        "saldo_final", saldo),
                "hoje", hoje.toString());
    }

    public static Map<String, Object> fluxo(Conexao con, Map<String, ?> filtros) {
        return fluxo(con, filtros, null);
    }
}
