package br.com.lumeris.erp.relatorios;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.fin.Projetos;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/** Relatório semanal / mensal para a chefia (relatorio.py). */
public final class Relatorio {
    private Relatorio() {}

    static final String[][] CONTAS = {{"saldo_inter_iluminar", "Inter Iluminar"}, {"saldo_inter_lumeris", "Inter Lumeris"},
        {"saldo_santander_iluminar", "Santander Ilu"}, {"saldo_santander_lumeris", "Santander Lum"}};
    public static final List<String> GRUPOS = U.lista("Fornecedores", "Folha", "Impostos", "Despesas Fixas", "Outros pagamentos", "Terceirizado");
    static final List<Object[]> REGRAS = new ArrayList<>();
    static final LocalDate MIN = LocalDate.of(1, 1, 1);
    static final DateTimeFormatter BR = DateTimeFormatter.ofPattern("dd/MM/yyyy");

    static void regra(String g, String... pads) {
        List<Pattern> l = new ArrayList<>();
        for (String s : pads) l.add(Pattern.compile(s));
        REGRAS.add(new Object[] {g, l});
    }

    static {
        regra("Terceirizado", "terceiriz", "instalador", "instalacao", "mao de obra");
        regra("Folha", "salari", "folha", "pro-?labore", "ferias", "13o", "decimo", "vale", "beneficio", "cooperad", "estagi", "rescis", "adiantamento", "flash");
        regra("Impostos", "imposto", "darf", "\\bdas\\b", "\\biss\\b", "\\binss\\b", "fgts", "irpj", "csll", "\\bpis\\b", "cofins", "icms", "simples", "tribut", "retencao");
        regra("Fornecedores", "compra", "fornecedor", "\\bkit", "material", "frete", "estoque", "ferramenta", "mercadoria", "equipamento");
        regra("Despesas Fixas", "aluguel", "energia", "internet", "telefon", "agua", "condominio", "software", "contab", "seguro", "tarifa", "limpeza",
                "manutencao predial", "sindicato");
    }

    static String norm(Object s) {
        return U.espacos(U.semAcento(Py.s(s)).toLowerCase());
    }

    @SuppressWarnings("unchecked")
    public static String grupoPadrao(Object categoria, Object fornecedor) {
        String txt = norm(categoria) + " | " + norm(fornecedor);
        for (Object[] g : REGRAS) for (Pattern p : (List<Pattern>) g[1]) if (p.matcher(txt).find()) return (String) g[0];
        return "Outros pagamentos";
    }

    static Map<String, Map<String, Object>> getManual(Conexao con, String inicio, String fim) {
        Map<String, Map<String, Object>> out = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT chave, valor, texto FROM relatorio_manual WHERE inicio=? AND fim=?", inicio, fim)) {
            out.put(Py.str(r.get("chave")), Py.map("valor", r.get("valor"), "texto", r.get("texto")));
        }
        return out;
    }

    static boolean vazio(Object v) {
        return v == null || "".equals(v);
    }

    public static void salvarManual(Conexao con, Object inicio, Object fim, Map<String, Object> saldos, Object saldoAnterior) {
        List<Object> vs = new ArrayList<>();
        for (String[] c : CONTAS) vs.add(saldos.get(c[0]));
        vs.add(saldoAnterior);
        for (Object v : vs) if (!vazio(v) && Py.numOrNone(v) == null) throw new IllegalArgumentException("Saldo inválido: use só números.");
        Db.comTrava(() -> {
            for (String[] c : CONTAS) {
                Object v = saldos.get(c[0]);
                if (vazio(v)) con.execute("DELETE FROM relatorio_manual WHERE inicio=? AND fim=? AND chave=?", inicio, fim, c[0]);
                else con.execute("INSERT INTO relatorio_manual (inicio, fim, chave, valor) VALUES (?,?,?,?) "
                        + "ON CONFLICT(inicio, fim, chave) DO UPDATE SET valor=excluded.valor", inicio, fim, c[0], Py.toFloat(v));
            }
            if (vazio(saldoAnterior)) con.execute("DELETE FROM relatorio_manual WHERE inicio=? AND fim=? AND chave='saldo_anterior'", inicio, fim);
            else con.execute("INSERT INTO relatorio_manual (inicio, fim, chave, valor) VALUES (?,?,'saldo_anterior',?) "
                    + "ON CONFLICT(inicio, fim, chave) DO UPDATE SET valor=excluded.valor", inicio, fim, Py.toFloat(saldoAnterior));
            con.commit();
        });
    }

    public static void salvarGrupo(Conexao con, Object categoria, Object grupo) {
        String chave = "grupo:" + norm(categoria);
        Db.comTrava(() -> {
            if (!Py.truthy(grupo) || !GRUPOS.contains(grupo)) {
                con.execute("DELETE FROM relatorio_manual WHERE inicio='*' AND fim='*' AND chave=?", chave);
            } else {
                con.execute("INSERT INTO relatorio_manual (inicio, fim, chave, texto) VALUES ('*','*',?,?) "
                        + "ON CONFLICT(inicio, fim, chave) DO UPDATE SET texto=excluded.texto", chave, grupo);
            }
            con.commit();
        });
    }

    static Map<String, Object> gruposSalvos(Conexao con) {
        Map<String, Object> out = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT chave, texto FROM relatorio_manual WHERE inicio='*' AND fim='*' AND chave LIKE 'grupo:%'")) {
            out.put(Py.str(r.get("chave")).substring(6), r.get("texto"));
        }
        return out;
    }

    static LocalDate ultimaData(Object... vals) {
        LocalDate m = null;
        for (Object v : vals) {
            LocalDate d = Py.parseDate(v);
            if (d != null && (m == null || d.isAfter(m))) m = d;
        }
        return m;
    }

    static LocalDate dataEncerramento(Map<String, Object> r) {
        LocalDate dFin = Py.parseDate(r.get("data_final"));
        if (dFin != null) return dFin;
        LocalDate dEnt = Py.parseDate(r.get("data_entrada")), dCon = Py.parseDate(r.get("data_conclusao"));
        LocalDate m = dEnt;
        if (Py.num(r.get("final")) > 0 && dCon != null && (m == null || dCon.isAfter(m))) m = dCon;
        if (m != null) return m;
        return dCon != null ? dCon : MIN;
    }

    static String chaveContrato(Map<String, Object> r) {
        String idc = norm(r.get("id_contrato"));
        String base = !idc.isEmpty() ? idc.split("-", -1)[0].strip() : "";
        return !base.isEmpty() ? base : norm(r.get("cliente"));
    }

    static LocalDate primeiraVez(Conexao con, String chave, LocalDate hoje) {
        Row row = con.execute("SELECT visto FROM contratos_visto WHERE chave=?", chave).fetchone();
        if (row != null) {
            LocalDate d = Py.parseDate(row.get("visto"));
            return d != null ? d : hoje;
        }
        Db.comTrava(() -> {
            con.execute("INSERT INTO contratos_visto (chave, visto) VALUES (?,?) ON CONFLICT DO NOTHING", chave, hoje.toString());
            con.commit();
        });
        return hoje;
    }

    static Map<String, Object> proj(String tipo, String sub, String nome, LocalDate inicio, LocalDate enc, double saldo, String aviso, String emp) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("tipo", tipo);
        m.put("sub", sub);
        m.put("nome", nome);
        m.put("inicio", inicio);
        m.put("enc", enc);
        m.put("saldo", saldo);
        m.put("aviso", aviso);
        m.put("empresa", emp);
        return m;
    }

    static List<Map<String, Object>> projetos(Conexao con, Map<String, Object> p, Map<String, Object> data, LocalDate hoje) {
        if (hoje == null) hoje = LocalDate.now();
        List<Map<String, Object>> out = new ArrayList<>();
        for (String[] t : new String[][] {{"IE/LE", "instalacao", "inicio"}, {"MN", "manutencao", "data"}}) {
            String tipo = t[0], tab = t[1], iniK = t[2];
            String sub = tab.equals("instalacao") ? "instalação" : "manutenção";
            for (Map<String, Object> r : U.lm(data.get(tab))) {
                double venda = Py.num(r.get("venda_valor"));
                String nome = (Py.s(r.get("id_projeto")) + " " + Py.s(r.get("cliente"))).strip();
                LocalDate ini = Py.parseDate(r.get(iniK));
                if (ini == null) ini = MIN;
                if (venda <= 0) {
                    String status = (tab.equals("instalacao") ? Py.str(r.get("status_projeto")) : Py.s(r.get("status_fin"))).strip().toUpperCase();
                    boolean finalizado = status.equals("FINALIZADO");
                    LocalDate enc = null;
                    if (finalizado) {
                        enc = Py.parseDate(r.get("data_final"));
                        if (enc == null) enc = Py.parseDate(r.get("data_conclusao"));
                        if (enc == null) enc = MIN;
                    }
                    out.add(proj(tipo, sub, nome, ini, enc, 0.0, finalizado ? "" : "sem valor de venda preenchido", Dre.empresaDo(r, p)));
                    continue;
                }
                double recebido = Projetos.recebidoBase(tab, r);
                Object[] bx = Dre.baixa(data, tab, r.get("id"));
                if (bx != null) recebido += (double) bx[0];
                double saldo = Py.round(venda - recebido, 2);
                boolean antigo = Py.num(r.get("entrada")) + Py.num(r.get("final")) > 0 || Py.truthy(r.get("data_final")) || Py.truthy(r.get("data_entrada"));
                LocalDate dBx = MIN;
                if (bx != null) {
                    LocalDate x = Py.parseDate(bx[1]);
                    dBx = x != null ? x : MIN;
                }
                LocalDate enc;
                if (saldo > 0.005) enc = null;
                else if (bx != null && !antigo) enc = dBx;
                else {
                    LocalDate de = dataEncerramento(r);
                    enc = de.isAfter(dBx) ? de : dBx;
                }
                out.add(proj(tipo, sub, nome, ini, enc, Math.max(saldo, 0.0), "", Dre.empresaDo(r, p)));
            }
        }
        Map<String, List<Map<String, Object>>> contratos = new LinkedHashMap<>();
        for (Map<String, Object> r : U.lm(data.get("continua"))) {
            String ch = chaveContrato(r);
            if (!ch.isEmpty()) contratos.computeIfAbsent(ch, k -> new ArrayList<>()).add(r);
        }
        for (List<Map<String, Object>> linhas : contratos.values()) {
            List<Map<String, Object>> abertas = new ArrayList<>();
            for (Map<String, Object> r : linhas) if (!Py.s(r.get("status")).strip().toUpperCase().equals("PAGO")) abertas.add(r);
            double s = 0;
            for (Map<String, Object> r : abertas) s += Py.num(r.get("venda_valor"));
            double saldo = Py.round(s, 2);
            List<LocalDate> datas = new ArrayList<>(), recs = new ArrayList<>();
            for (Map<String, Object> r : linhas) {
                LocalDate d = Py.parseDate(r.get("vencimento"));
                if (d != null) datas.add(d);
            }
            for (Map<String, Object> r : linhas) {
                LocalDate d = Py.parseDate(r.get("data_recebimento"));
                if (d != null) recs.add(d);
            }
            LocalDate inicio = datas.isEmpty() ? MIN : java.util.Collections.min(datas);
            if (inicio.isAfter(hoje)) {
                LocalDate pv = primeiraVez(con, chaveContrato(linhas.get(0)), hoje);
                if (pv.isBefore(inicio)) inicio = pv;
            }
            LocalDate enc = null;
            if (abertas.isEmpty()) {
                List<LocalDate> todas = new ArrayList<>(recs);
                todas.addAll(datas);
                enc = todas.isEmpty() ? MIN : java.util.Collections.max(todas);
            }
            String id0 = Py.s(linhas.get(0).get("id_contrato"));
            out.add(proj("MN", "contínua", (id0 + " " + Py.s(linhas.get(0).get("cliente")) + " (contínua)").strip(), inicio, enc, saldo, "",
                    Dre.empresaDo(linhas.get(0), p, "continua")));
        }
        for (Map<String, Object> r : U.lm(data.get("seguros"))) {
            double valor = Py.num(r.get("valor"));
            if (valor <= 0) continue;
            Object[] bx = Dre.baixa(data, "seguros", r.get("id"));
            double saldo = Py.round(valor - Py.num(r.get("recebido")) - (bx != null ? (double) bx[0] : 0), 2);
            LocalDate enc = null;
            if (saldo <= 0.005) {
                enc = ultimaData(r.get("data_recebimento"), bx != null ? bx[1] : null);
                if (enc == null) enc = Py.parseDate(r.get("data"));
                if (enc == null) enc = MIN;
            }
            LocalDate ini = Py.parseDate(r.get("data"));
            out.add(proj("IMS/ISS", "seguro/monitoramento", (Py.s(r.get("numero")) + " " + Py.s(r.get("cliente"))).strip(), ini != null ? ini : MIN, enc,
                    Math.max(saldo, 0.0), "", Dre.empresaDo(r, p, "seguros")));
        }
        return out;
    }

    static List<Map<String, Object>> foraLista(List<Map<String, Object>> todos, List<Map<String, Object>> atu, LocalDate fim) {
        Set<Map<String, Object>> ids = java.util.Collections.newSetFromMap(new IdentityHashMap<>());
        ids.addAll(atu);
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> x : todos) {
            if (ids.contains(x)) continue;
            String m;
            LocalDate d;
            if (Py.truthy(x.get("motivo"))) {
                m = Py.str(x.get("motivo"));
                d = null;
            } else if (((LocalDate) x.get("inicio")).isAfter(fim)) {
                m = "início em " + ((LocalDate) x.get("inicio")).format(BR) + ", depois do período";
                d = null;
            } else {
                d = (LocalDate) x.get("enc");
                m = "totalmente recebido" + (d != null && d.isAfter(MIN) ? " em " + d.format(BR) : "");
            }
            out.add(Py.map("tipo", x.get("tipo"), "sub", x.get("sub"), "nome", x.get("nome"), "motivo", m,
                    "data", d != null && d.isAfter(MIN) && d.isBefore(LocalDate.MAX) ? d.toString() : null));
        }
        // sort estável, reverse=True: o Python mantém a ordem original dos empates
        List<Map<String, Object>> ord = new ArrayList<>(out);
        java.util.Collections.reverse(ord);
        ord.sort(Comparator.comparing((Map<String, Object> x) -> Py.s(x.get("data"))));
        java.util.Collections.reverse(ord);
        return new ArrayList<>(ord.subList(0, Math.min(120, ord.size())));
    }

    static boolean aberto(Map<String, Object> x, LocalDate d) {
        LocalDate enc = (LocalDate) x.get("enc");
        return !((LocalDate) x.get("inicio")).isAfter(d) && (enc == null || enc.isAfter(d));
    }

    static Map<String, Object> projetosBloco(Conexao con, Map<String, Object> p, Map<String, Object> data, LocalDate ini, LocalDate fim, String visao) {
        List<Map<String, Object>> todos = new ArrayList<>();
        for (Map<String, Object> x : projetos(con, p, data, null)) if (visao.equals("TOTAL") || visao.equals(x.get("empresa"))) todos.add(x);
        LocalDate antes = ini.minusDays(1);
        List<Map<String, Object>> ant = new ArrayList<>(), atu = new ArrayList<>(), novos = new ArrayList<>(), enc = new ArrayList<>();
        for (Map<String, Object> x : todos) {
            if (aberto(x, antes)) ant.add(x);
            if (aberto(x, fim)) atu.add(x);
            LocalDate i = (LocalDate) x.get("inicio");
            if (!i.isBefore(ini) && !i.isAfter(fim)) novos.add(x);
            LocalDate e = (LocalDate) x.get("enc");
            if (e != null && !e.isBefore(ini) && !e.isAfter(fim)) enc.add(x);
        }
        List<String> tipos = U.lista("MN", "IE/LE", "IMS/ISS");
        java.util.function.BiFunction<List<Map<String, Object>>, String, Long> cont = (l, t) -> l.stream().filter(x -> t.equals(x.get("tipo"))).count();
        java.util.function.BiFunction<List<Map<String, Object>>, String, List<String>> nomes = (l, t) -> l.stream().filter(x -> t.equals(x.get("tipo")))
                .map(x -> Py.str(x.get("nome"))).sorted().toList();
        java.util.function.Function<List<Map<String, Object>>, Map<String, Object>> porTipo = l -> {
            Map<String, Object> o = new LinkedHashMap<>();
            for (String t : tipos) o.put(t, cont.apply(l, t));
            return o;
        };
        java.util.function.Function<List<Map<String, Object>>, Map<String, Object>> listaTipo = l -> {
            Map<String, Object> o = new LinkedHashMap<>();
            for (String t : tipos) o.put(t, new ArrayList<>(nomes.apply(l, t)));
            return o;
        };
        List<Map<String, Object>> abertos = new ArrayList<>();
        for (Map<String, Object> x : atu) abertos.add(Py.map("tipo", x.get("tipo"), "sub", x.get("sub"), "nome", x.get("nome"), "saldo", x.get("saldo"), "aviso", x.get("aviso")));
        abertos.sort(Comparator.comparing((Map<String, Object> x) -> Py.str(x.get("tipo"))).thenComparingDouble(x -> -Py.num(x.get("saldo"))));
        return Py.map("total_anterior", (long) ant.size(), "encerrados", (long) enc.size(), "novos", (long) novos.size(), "total_atualizado", (long) atu.size(),
                "atualizado_por_tipo", porTipo.apply(atu), "anterior_por_tipo", porTipo.apply(ant), "novos_por_tipo", porTipo.apply(novos),
                "encerrados_por_tipo", porTipo.apply(enc), "encerrados_lista", listaTipo.apply(enc), "novos_lista", listaTipo.apply(novos),
                "mn_detalhe", Py.map("manutencao", atu.stream().filter(x -> "manutenção".equals(x.get("sub"))).count(),
                        "continua", atu.stream().filter(x -> "contínua".equals(x.get("sub"))).count()),
                "fora_lista", foraLista(todos, atu, fim), "abertos_lista", abertos);
    }

    public static LocalDate[] periodo(String modo, LocalDate ref) {
        if ("mes".equals(modo)) return new LocalDate[] {ref.withDayOfMonth(1), U.fimMes(ref.getYear(), ref.getMonthValue())};
        LocalDate ini = ref.minusDays(ref.getDayOfWeek().getValue() - 1);
        return new LocalDate[] {ini, ini.plusDays(6)};
    }

    /** banco_relatorios.caixa_realizado, em cima do extrato do Banco (gancho). */
    public static Map<String, Object> caixaRealizado(Conexao con, String de, String ate, String empresa) {
        Map<String, Object> ex = Ganchos.extratoBanco.apply(con, Py.map("de", de, "ate", ate, "empresa", empresa == null ? "" : empresa));
        String[] ks = {"recebimentos", "pagamentos", "transferencias", "aplicacoes", "resgates", "nao_conciliado_recebimentos", "nao_conciliado_pagamentos",
            "em_aberto_receitas", "em_aberto_despesas"};
        Map<String, Double> t = new LinkedHashMap<>();
        for (String k : ks) t.put(k, 0.0);
        List<Map<String, Object>> linhas = new ArrayList<>();
        for (Map<String, Object> l : U.lm(Py.or(ex.get("linhas"), U.lista()))) {
            if (Py.truthy(l.get("arquivado"))) continue;
            double v = Py.truthy(l.get("valor")) ? Py.toFloat(l.get("valor")) : 0.0;
            Object fonte = l.get("fonte"), tipo = l.get("tipo");
            if (!"banco".equals(fonte) && !"baixa".equals(fonte)) {
                if (!"transferencia".equals(tipo) && !"investimento".equals(tipo)) {
                    String k = "em_aberto_" + (v > 0 ? "receitas" : "despesas");
                    t.put(k, t.get(k) + Math.abs(v));
                }
                continue;
            }
            if ("transferencia".equals(tipo)) {
                t.put("transferencias", t.get("transferencias") + Math.abs(v));
                continue;
            }
            if ("investimento".equals(tipo)) {
                String k = v > 0 ? "resgates" : "aplicacoes";
                t.put(k, t.get(k) + Math.abs(v));
                continue;
            }
            String k = v > 0 ? "recebimentos" : "pagamentos";
            t.put(k, t.get(k) + Math.abs(v));
            if ("banco".equals(fonte) && "Não conciliado".equals(l.get("situacao"))) {
                String k2 = "nao_conciliado_" + (v > 0 ? "recebimentos" : "pagamentos");
                t.put(k2, t.get(k2) + Math.abs(v));
            }
            linhas.add(l);
        }
        Map<String, Object> out = new LinkedHashMap<>();
        for (Map.Entry<String, Double> e : t.entrySet()) out.put(e.getKey(), Py.round(e.getValue(), 2));
        out.put("resultado", Py.round(t.get("recebimentos") - t.get("pagamentos"), 2));
        out.put("linhas", linhas);
        return out;
    }

    static boolean baixado(Map<String, Object> l) {
        String s = Py.s(l.get("status"));
        return s.startsWith("Conciliado") || s.startsWith("Baixado");
    }

    static double soma(List<Map<String, Object>> l) {
        double s = 0;
        for (Map<String, Object> x : l) s += Math.abs(Py.num(x.get("valor_sinal")));
        return Py.round(s, 2);
    }

    static boolean entre(LocalDate d, LocalDate a, LocalDate b) {
        return d != null && !d.isBefore(a) && !d.isAfter(b);
    }

    public static Map<String, Object> relatorio(Conexao con, String inicio, String fim, String visao0) {
        String visao = (visao0 == null || visao0.isEmpty() ? "TOTAL" : visao0).toUpperCase();
        LocalDate ini = Py.parseDate(inicio), end = Py.parseDate(fim);
        if (ini == null || end == null || end.isBefore(ini)) throw new IllegalArgumentException("Período inválido.");
        LocalDate hoje = LocalDate.now();
        Dre.Carga loaded = Dre.loadAll(con);
        Map<String, Object> p = loaded.p(), data = loaded.data();
        List<Map<String, Object>> ext = Ganchos.extratoUnificado.apply(con, false);
        List<Map<String, Object>> lans = new ArrayList<>();
        for (Map<String, Object> l : Ganchos.lancamentosComStatus.lancamentos(con, ext, hoje)) {
            if (("lancamento".equals(l.get("origem")) || "custo".equals(l.get("origem"))) && (visao.equals("TOTAL") || visao.equals(l.get("empresa")))) lans.add(l);
        }
        List<Map<String, Object>> receber = new ArrayList<>();
        for (Map<String, Object> l : lans) if ("Receber".equals(l.get("tipo")) && l.get("valor_sinal") != null) receber.add(l);
        List<Map<String, Object>> realizados = new ArrayList<>();
        for (Map<String, Object> l : receber) if (baixado(l) && entre(Py.parseDate(l.get("data_baixa")), ini, end)) realizados.add(l);
        LocalDate corte = hoje.isBefore(end) ? hoje : end;
        LocalDate fimMes = U.fimMes(end.getYear(), end.getMonthValue());
        LocalDate lim = fimMes.isAfter(end) ? fimMes : end;
        List<Map<String, Object>> abertos = new ArrayList<>(), vencidos = new ArrayList<>(), pendentes = new ArrayList<>();
        for (Map<String, Object> l : receber) if (!baixado(l) && Py.parseDate(l.get("vencimento")) != null) abertos.add(l);
        for (Map<String, Object> l : abertos) {
            LocalDate v = Py.parseDate(l.get("vencimento"));
            if (v.isBefore(corte)) vencidos.add(l);
        }
        for (Map<String, Object> l : abertos) if (entre(Py.parseDate(l.get("vencimento")), corte, lim)) pendentes.add(l);
        List<Map<String, Object>> cli = new ArrayList<>();
        for (Map<String, Object> i : U.lm(Ganchos.contasItens.apply(con, hoje).get("itens"))) {
            if ("receber".equals(i.get("tipo")) && !"lancamento".equals(i.get("origem")) && (visao.equals("TOTAL") || visao.equals(i.get("empresa")))) cli.add(i);
        }
        for (Map<String, Object> i : cli) {
            i.put("valor_sinal", i.get("valor"));
            i.put("_d", Py.truthy(i.get("data_efetiva")) ? Py.parseDate(i.get("data_efetiva")) : null);
        }
        for (Map<String, Object> i : cli) {
            if ("Baixado".equals(i.get("status")) && !Py.truthy(i.get("historico")) && entre(Py.parseDate(i.get("baixa_data")), ini, end)) realizados.add(i);
        }
        List<Map<String, Object>> abertosC = new ArrayList<>(), semPrev = new ArrayList<>();
        for (Map<String, Object> i : cli) if (!"Baixado".equals(i.get("status"))) abertosC.add(i);
        for (Map<String, Object> i : abertosC) {
            LocalDate d = (LocalDate) i.get("_d");
            if (d != null && d.isBefore(corte)) vencidos.add(i);
        }
        for (Map<String, Object> i : abertosC) if (entre((LocalDate) i.get("_d"), corte, lim)) pendentes.add(i);
        for (Map<String, Object> i : abertosC) if (i.get("_d") == null) semPrev.add(i);
        for (Map<String, Object> i : vencidos) {
            if (!i.containsKey("vencimento") || i.get("_d") != null) i.put("vencimento", Py.or(i.get("data_efetiva"), i.get("vencimento")));
        }
        Object[] nf = Kpis.semNfAte(p, data, visao, end);

        Map<String, Object> salvos = gruposSalvos(con);
        List<Map<String, Object>> pagos = new ArrayList<>();
        for (Map<String, Object> l : lans) {
            if ("Pagar".equals(l.get("tipo")) && l.get("valor_sinal") != null && baixado(l) && entre(Py.parseDate(l.get("data_baixa")), ini, end)) pagos.add(l);
        }
        Map<String, Double> grupos = new LinkedHashMap<>();
        for (String g : GRUPOS) grupos.put(g, 0.0);
        List<Map<String, Object>> detalhe = new ArrayList<>();
        for (Map<String, Object> l : pagos) {
            String cat = Py.s(l.get("categoria"));
            Object gs = salvos.get(norm(cat));
            String g = Py.truthy(gs) ? Py.str(gs) : grupoPadrao(cat, Py.s(l.get("fornecedor_cliente")) + " " + Py.s(l.get("descricao")));
            double v = Math.abs(Py.num(l.get("valor_sinal")));
            grupos.put(g, grupos.getOrDefault(g, 0.0) + v);
            detalhe.add(Py.map("data", l.get("data_baixa"), "fornecedor", l.get("fornecedor_cliente"), "categoria", cat, "grupo", g, "valor", Py.round(v, 2),
                    "automatico", !salvos.containsKey(norm(cat))));
        }
        detalhe.sort(Comparator.comparing((Map<String, Object> x) -> Py.str(x.get("grupo"))).thenComparing(x -> Py.s(x.get("data"))));

        Map<String, Map<String, Object>> man = getManual(con, inicio, fim);
        Map<String, Object> saldos = new LinkedHashMap<>();
        for (String[] c : CONTAS) saldos.put(c[0], man.containsKey(c[0]) ? man.get(c[0]).get("valor") : null);
        List<Double> informados = new ArrayList<>();
        for (Object v : saldos.values()) if (v != null) informados.add(Py.num(v));
        Double saldoAtual = null;
        if (!informados.isEmpty()) {
            double s = 0;
            for (double v : informados) s += v;
            saldoAtual = Py.round(s, 2);
        }
        Object antManual = man.containsKey("saldo_anterior") ? man.get("saldo_anterior").get("valor") : null;
        Double antAuto = null;
        String prevFim = ini.minusDays(1).toString();
        Row row = con.execute("SELECT inicio, fim FROM relatorio_manual WHERE fim=? AND chave LIKE 'saldo_%' AND chave<>'saldo_anterior' LIMIT 1", prevFim).fetchone();
        if (row != null) {
            List<Double> v = new ArrayList<>();
            for (Row r : con.execute("SELECT valor FROM relatorio_manual WHERE inicio=? AND fim=? AND chave LIKE 'saldo_%' AND chave<>'saldo_anterior'",
                    row.get("inicio"), row.get("fim"))) if (r.get("valor") != null) v.add(Py.num(r.get("valor")));
            if (!v.isEmpty()) {
                double s = 0;
                for (double x : v) s += x;
                antAuto = Py.round(s, 2);
            }
        }
        Object saldoAnterior = antManual != null ? antManual : antAuto;
        Map<String, Object> cx = caixaRealizado(con, ini.toString(), end.toString(), visao.equals("TOTAL") ? "" : visao);
        cx.remove("linhas");
        List<Object> contas = new ArrayList<>();
        for (String[] c : CONTAS) contas.add(Py.map("chave", c[0], "nome", c[1], "valor", saldos.get(c[0])));
        List<Map<String, Object>> vOrd = new ArrayList<>(vencidos);
        vOrd.sort(Comparator.comparing(x -> Py.s(x.get("vencimento"))));
        List<Object> vencLista = new ArrayList<>();
        for (Map<String, Object> l : vOrd) vencLista.add(Py.map("cliente", l.get("fornecedor_cliente"), "vencimento", l.get("vencimento"),
                "valor", Math.abs(Py.num(l.get("valor_sinal")))));
        List<Map<String, Object>> rOrd = new ArrayList<>(realizados);
        rOrd.sort(Comparator.comparing(x -> Py.s(Py.or(x.get("data_baixa"), x.get("baixa_data")))));
        List<Object> realLista = new ArrayList<>();
        for (Map<String, Object> l : rOrd) realLista.add(Py.map("cliente", Py.or(l.get("fornecedor_cliente"), l.get("cliente")),
                "data", Py.or(l.get("data_baixa"), l.get("baixa_data")), "valor", Math.abs(Py.num(l.get("valor_sinal")))));
        List<Object> gl = new ArrayList<>();
        double tg = 0;
        for (String g : GRUPOS) gl.add(Py.map("grupo", g, "valor", Py.round(grupos.get(g), 2)));
        for (double v : grupos.values()) tg += v;
        String origemAnt = antManual != null ? "manual" : (antAuto != null ? "relatório anterior" : null);
        Double variacao = saldoAtual != null && saldoAnterior != null ? Py.round(saldoAtual - Py.num(saldoAnterior), 2) : null;
        return Py.map("inicio", ini.toString(), "fim", end.toString(), "visao", visao, "caixa", cx, "contas", contas, "saldo_atual", saldoAtual,
                "saldo_anterior", saldoAnterior, "saldo_anterior_origem", origemAnt, "variacao_caixa", variacao,
                "entradas", Py.map("em_aberto", soma(pendentes) + soma(vencidos), "pendentes", soma(pendentes), "vencidos", soma(vencidos),
                        "recebido_novo", soma(realizados), "realizados", soma(realizados), "sem_previsao", soma(semPrev), "sem_previsao_qtd", (long) semPrev.size(),
                        "a_faturar", Py.round(Py.num(nf[1]), 2), "a_faturar_qtd", nf[0], "vencidos_lista", vencLista, "realizados_lista", realLista),
                "saidas", Py.map("grupos", gl, "total", Py.round(tg, 2), "detalhe", detalhe),
                "projetos", projetosBloco(con, p, data, ini, end, visao), "tem_extrato", !ext.isEmpty(), "grupos_disponiveis", GRUPOS);
    }
}
