package br.com.lumeris.erp.banco;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.DbErro;
import br.com.lumeris.erp.base.Params;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.base.Trilha;
import br.com.lumeris.erp.fin.ContasBase;
import br.com.lumeris.erp.fin.Tabelas;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Bloco Banco – conciliação (banco_conciliacao.py): sugestões automáticas (mesmo valor, data próxima), conciliar uma linha
 * do extrato com um ou mais lançamentos, desvincular, conciliar sugestões em lote, buscar títulos, sugestão de
 * transferência para aplicação e a tela de conciliação de uma conta.
 */
public final class BancoConciliacao {
    private BancoConciliacao() {}

    /** ValueError com o atributo "diferenca" (a rota responde 409 e oferece ajustar o valor). */
    public static class Diferenca extends IllegalArgumentException {
        public final double diferenca;

        public Diferenca(String msg, double diferenca) {
            super(msg);
            this.diferenca = diferenca;
        }
    }

    /** palavras do extrato que indicam aplicação/resgate de investimento */
    public static final List<String> INVEST_PALAVRAS = List.of("resgate", "aplicacao", "aplic ", "fundo", "invest", "cdb", "conta max",
            "poupanca", "rdb", "lci", "lca");

    static String brl(double v) {
        return "R$ " + Py.brl(v);
    }

    static long nDe(Map<String, Object> t) {
        Object n = t.get("n");
        return Py.truthy(n) ? Py.toInt(n) : 0;
    }

    static Map<String, Object> resumoTitulo(Map<String, Object> t) {
        Map<String, Object> r = new LinkedHashMap<>();
        r.put("chave", BancoBase.chave(t));
        r.put("origem", t.get("origem"));
        r.put("ref", t.get("ref"));
        r.put("n", nDe(t));
        r.put("tipo", t.get("tipo"));
        r.put("descricao", t.get("descricao"));
        r.put("cliente", t.get("cliente"));
        r.put("valor", t.get("valor"));
        r.put("vencimento", t.get("data_efetiva"));
        r.put("categoria", t.get("categoria"));
        r.put("centro_custos", t.get("centro_custos"));
        r.put("empresa", t.get("empresa"));
        r.put("banco", t.get("banco"));
        r.put("conta_id", t.get("conta_id"));
        r.put("baixado", "Baixado".equals(t.get("status")));
        r.put("status", t.get("status"));
        r.put("cod", t.get("cod"));
        return r;
    }

    static long tolerancia(Conexao con) {
        try {
            return Math.max(Py.toInt(Py.or(Params.get(con).get("tolerancia_dias"), 0L)), 3);
        } catch (RuntimeException e) {
            return 3;
        }
    }

    static String kTipoValor(Object tipo, double v) {
        double r = Py.round(v, 2);
        return Py.str(tipo) + "|" + (r == 0.0 ? 0.0 : r);
    }

    /** {mov_id: {candidatos: [...], auto: bool}}. auto = exatamente um candidato dentro da tolerância. */
    @SuppressWarnings("unchecked")
    public static Map<Long, Map<String, Object>> sugestoes(Conexao con, LocalDate hoje, List<Map<String, Object>> tits) {
        if (hoje == null) hoje = LocalDate.now();
        if (tits == null) tits = Ganchos.itensDe(con, hoje);
        long tol = tolerancia(con);
        Map<Long, Map<String, Object>> contasFin = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT * FROM contas_fin")) contasFin.put(r.lng("id"), r.dict());
        Map<String, List<Map<String, Object>>> porValor = new LinkedHashMap<>();
        for (Map<String, Object> t : tits) {
            if (t.get("link_mov") != null || Py.truthy(t.get("sem_valor")) || !Py.truthy(t.get("valor"))) continue;
            porValor.computeIfAbsent(kTipoValor(t.get("tipo"), Py.num(t.get("valor"))), k -> new ArrayList<>()).add(t);
        }
        Set<Long> links = new HashSet<>();
        for (Row r : con.execute("SELECT DISTINCT mov_id FROM conc_link")) links.add(r.lngOrNull("mov_id"));
        Map<Long, Map<String, Object>> out = new LinkedHashMap<>();
        for (Row m : con.execute("SELECT * FROM extrato_mov WHERE arquivado=0").fetchall()) {
            long mid = m.lng("id");
            if (links.contains(mid) || m.get("valor") == null) continue;
            Map<String, Object> conta = contasFin.getOrDefault(m.lngOrNull("conta_id"), new LinkedHashMap<>());
            double mv = m.num("valor");
            String tipo = mv > 0 ? "receber" : "pagar";
            LocalDate d0 = Py.parseDate(m.get("data"));
            List<Object[]> cands = new ArrayList<>();
            for (Map<String, Object> t : porValor.getOrDefault(kTipoValor(tipo, Math.abs(mv)), List.of())) {
                Long tc = BancoBase.lng(t.get("conta_id"));
                if (tc != null && tc != m.lng("conta_id")) continue;
                if (tc == null && Py.truthy(t.getOrDefault("empresa_definida", true)) && Py.truthy(t.get("empresa"))
                        && Py.truthy(conta.get("empresa")) && !t.get("empresa").equals(conta.get("empresa"))) continue;
                LocalDate ref = Py.parseDate(t.get("data_efetiva"));
                if (ref == null) ref = Py.parseDate(t.get("baixa_data"));
                Long gap = (d0 != null && ref != null) ? Math.abs(ChronoUnit.DAYS.between(ref, d0)) : null;
                if (gap != null && gap > 60) continue;
                cands.add(new Object[]{gap != null ? gap : 999L, "Baixado".equals(t.get("status")) ? 1 : 0, t});
            }
            if (cands.isEmpty()) continue;
            cands.sort(Comparator.comparing((Object[] x) -> (Long) x[0]).thenComparing(x -> (Integer) x[1])
                    .thenComparing(x -> Py.s(((Map<String, Object>) x[2]).get("cliente"))));
            List<Map<String, Object>> itens = new ArrayList<>();
            for (Object[] c : cands.subList(0, Math.min(6, cands.size()))) {
                Map<String, Object> r = resumoTitulo((Map<String, Object>) c[2]);
                r.put("gap", (Long) c[0] == 999L ? null : c[0]);
                itens.add(r);
            }
            List<Map<String, Object>> dentro = new ArrayList<>();
            for (Map<String, Object> c : itens) if (c.get("gap") != null && (Long) c.get("gap") <= tol) dentro.add(c);
            String desc = BancoBase.norm(m.get("descricao"));
            boolean invest = INVEST_PALAVRAS.stream().anyMatch(desc::contains);
            out.put(mid, Py.map("candidatos", itens, "auto", dentro.size() == 1 && itens.get(0) == dentro.get(0) && !invest));
        }
        return out;
    }

    public static Map<String, Map<String, Object>> titulosPorChave(Conexao con, LocalDate hoje) {
        Map<String, Map<String, Object>> out = new LinkedHashMap<>();
        for (Map<String, Object> t : Ganchos.itensDe(con, hoje)) out.put(BancoBase.chave(t), t);
        return out;
    }

    /** Liga a linha do extrato a um ou mais lançamentos (lote) e dá a baixa com a data e o valor do extrato. */
    public static Map<String, Object> conciliar(Conexao con, long movId, List<Object> itens, boolean forcar, LocalDate hoje,
                                                Map<String, Map<String, Object>> tits0) {
        Map<String, Object> m = BancoBase.mov(con, movId);
        if (Py.truthy(m.get("arquivado"))) throw new IllegalArgumentException("Esta linha está arquivada. Desarquive para conciliar.");
        if (con.execute("SELECT 1 FROM conc_link WHERE mov_id=?", movId).fetchone() != null) {
            throw new IllegalArgumentException("Esta linha já está conciliada.");
        }
        if (itens == null || itens.isEmpty()) throw new IllegalArgumentException("Escolha pelo menos um lançamento.");
        Map<String, Map<String, Object>> tits = tits0 != null ? tits0 : titulosPorChave(con, hoje);
        double mv = Py.num(m.get("valor"));
        List<Map<String, Object>> escolhidos = new ArrayList<>();
        for (Object it0 : itens) {
            Map<String, Object> it = Py.asMap(it0);
            Map<String, Object> t = tits.get(Py.str(it.get("origem")) + ":" + Py.str(it.get("ref")) + ":"
                    + (Py.truthy(it.get("n")) ? Py.toInt(it.get("n")) : 0));
            if (t == null) throw new IllegalArgumentException("Lançamento não encontrado (talvez já tenha sido alterado). Atualize a tela.");
            if (t.get("link_mov") != null) throw new IllegalArgumentException("\"" + Py.str(t.get("descricao")) + "\" já está conciliado com outra linha do extrato.");
            if (Py.truthy(t.get("sem_valor"))) {
                throw new IllegalArgumentException("\"" + Py.str(t.get("descricao")) + "\" ainda está sem valor: preencha o valor antes de conciliar.");
            }
            if ("receber".equals(t.get("tipo")) != (mv > 0)) {
                throw new IllegalArgumentException("Recebimentos só conciliam com entradas e pagamentos com saídas do extrato.");
            }
            escolhidos.add(t);
        }
        double s = 0;
        for (Map<String, Object> t : escolhidos) s += Py.num(t.get("valor"));
        double soma = Py.round(s, 2);
        double dif = Py.round(Math.abs(mv) - soma, 2);
        boolean umForcado = forcar && escolhidos.size() == 1;
        if (Math.abs(dif) > 0.01 && !umForcado) {
            throw new Diferenca("A soma dos lançamentos (" + brl(soma) + ") é diferente da linha do extrato (" + brl(Math.abs(mv))
                    + "); diferença de " + brl(dif) + ".", dif);
        }
        List<Object[]> pares = new ArrayList<>();
        for (Map<String, Object> t : escolhidos) pares.add(new Object[]{t, umForcado ? Math.abs(mv) : Py.num(t.get("valor"))});
        List<Long> ids = reservarVinculos(con, m, pares);
        try {
            for (int i = 0; i < pares.size(); i++) {
                @SuppressWarnings("unchecked")
                Map<String, Object> t = (Map<String, Object>) pares.get(i)[0];
                long[] pn = gravarVinculo(con, m, t, (Double) pares.get(i)[1]);
                long lid = ids.get(i);
                Db.comTrava(() -> {
                    con.execute("UPDATE conc_link SET baixa_previa=?, n=? WHERE id=?", pn[0], pn[1], lid);
                    con.commit();
                });
            }
        } catch (RuntimeException e) {
            desvincular(con, BancoBase.lng(m.get("id")));     // algo falhou no meio: desfaz as baixas e os vínculos desta conciliação
            throw e;
        }
        return Py.map("ok", true, "vinculados", (long) escolhidos.size());
    }

    public static Map<String, Object> conciliar(Conexao con, long movId, List<Object> itens, boolean forcar) {
        return conciliar(con, movId, itens, forcar, null, null);
    }

    @SuppressWarnings("unchecked")
    static List<Long> reservarVinculos(Conexao con, Map<String, Object> m, List<Object[]> pares) {
        return Db.transacaoImediata(con, () -> {
            List<Long> ids = new ArrayList<>();
            if (con.execute("SELECT 1 FROM conc_link WHERE mov_id=?", m.get("id")).fetchone() != null) {
                throw new IllegalArgumentException("Esta linha já está conciliada.");
            }
            for (Object[] p : pares) {
                Map<String, Object> t = (Map<String, Object>) p[0];
                String msg = "\"" + Py.str(t.get("descricao")) + "\" já está conciliado com outra linha do extrato.";
                if (con.execute("SELECT 1 FROM conc_link WHERE origem=? AND ref=? AND n=? AND origem NOT IN ('transferencia', 'ajuste')",
                        t.get("origem"), Py.str(t.get("ref")), nDe(t)).fetchone() != null) throw new IllegalArgumentException(msg);
                try {
                    ids.add(con.execute("INSERT INTO conc_link (mov_id, origem, ref, n, valor, baixa_previa, criado_em) VALUES (?,?,?,?,?,?,?)",
                            m.get("id"), t.get("origem"), Py.str(t.get("ref")), nDe(t), p[1], "Baixado".equals(t.get("status")) ? 1L : 0L,
                            BancoBase.agora()).lastrowid);
                } catch (DbErro.Integridade e) {
                    throw new IllegalArgumentException(msg);
                }
            }
            return ids;
        });
    }

    /** Baixa do lançamento já reservado. Devolve (baixa_previa, n) para o vínculo. */
    static long[] gravarVinculo(Conexao con, Map<String, Object> m, Map<String, Object> t, Double valorReal0) {
        long previa = "Baixado".equals(t.get("status")) ? 1 : 0;
        long n = nDe(t);
        String origem = Py.str(t.get("origem"));
        Object ref = t.get("ref");
        double tv = Py.num(t.get("valor"));
        double valorReal = valorReal0 == null ? tv : valorReal0;
        boolean avulso = origem.equals("custo") || origem.equals("lancamento");
        String tab = origem.equals("custo") ? "custos" : "lancamentos";
        if (previa == 0) {
            if (Math.abs(valorReal - tv) > 0.005 && avulso) Tabelas.update(con, tab, Py.toInt(ref), Py.map("valor", valorReal));
            long nReal = Ganchos.baixar.baixar(con, origem, ref, n, Py.str(m.get("data")), valorReal);
            if (origem != null && ContasBase.ORIGENS_PROJETO.contains(origem) && !origem.equals("continua") && n == 0) {
                previa = 2;
                n = nReal;
            }
        } else if (Math.abs(valorReal - tv) > 0.005 && avulso) {
            Tabelas.update(con, tab, Py.toInt(ref), Py.map("valor", valorReal));
        }
        return new long[]{previa, n};
    }

    public static void desvincular(Conexao con, long movId) {
        Map<String, Object> m = BancoBase.mov(con, movId);
        if (Py.truthy(m.get("manual")) && Py.s(m.get("descricao")).endsWith(BancoBase.ESPELHO)) {
            Row par = con.execute("SELECT ref FROM conc_link WHERE mov_id=? AND origem='transferencia'", movId).fetchone();
            if (par != null && Py.s(par.get(0)).matches("\\d+")) {
                desvincular(con, Long.parseLong(Py.s(par.get(0))));
                return;
            }
        }
        List<Map<String, Object>> links = Row.dicts(con.execute("SELECT * FROM conc_link WHERE mov_id=?", movId).fetchall());
        if (links.isEmpty()) throw new IllegalArgumentException("Esta linha não está conciliada.");
        for (Map<String, Object> l : links) {
            if ("ajuste".equals(l.get("origem"))) {
                throw new IllegalArgumentException("Depósito/retirada não é conciliação: use Excluir para remover o lançamento.");
            }
        }
        for (Map<String, Object> l : links) {
            if ("transferencia".equals(l.get("origem"))) {
                String ref = Py.s(l.get("ref"));
                if (ref.matches("\\d+")) {
                    long o = Long.parseLong(ref);
                    Db.comTrava(() -> {
                        con.execute("DELETE FROM conc_link WHERE mov_id=? AND origem='transferencia'", o);
                        con.execute("DELETE FROM extrato_mov WHERE id=? AND manual=1 AND descricao LIKE ?", o, "%" + BancoBase.ESPELHO);
                    });
                }
                continue;
            }
            long bp = BancoBase.lng(l.get("baixa_previa")) == null ? 0 : BancoBase.lng(l.get("baixa_previa"));
            if (bp == 2) {
                Db.comTrava(() -> {
                    con.execute("DELETE FROM contas_parcelas WHERE origem=? AND ref=? AND n=?", l.get("origem"), l.get("ref"), l.get("n"));
                    con.commit();
                });
            } else if (bp == 0) {
                try {
                    Ganchos.baixar.baixar(con, Py.str(l.get("origem")), l.get("ref"), l.get("n"), "", null);
                } catch (IllegalArgumentException e) {
                    // lançamento já excluído: só some o vínculo
                }
            }
        }
        Db.comTrava(() -> {
            con.execute("DELETE FROM conc_link WHERE mov_id=?", movId);
            List<Object> vs = new ArrayList<>();
            for (Map<String, Object> l : links) vs.add(Py.map("origem", l.get("origem"), "ref", l.get("ref"), "n", l.get("n"), "valor", l.get("valor")));
            Trilha.registrar(con, "desvincular conciliação", "extrato_mov", movId,
                    Py.map("data", m.get("data"), "valor", m.get("valor"), "vinculos", vs), null);
            con.commit();
        });
    }

    /** Conta de aplicação sugerida para uma linha do banco que parece aplicação/resgate (mesma empresa; nome parecido). */
    public static Long transfSugerida(Conexao con, Map<String, Object> m, List<Map<String, Object>> aplicacoes) {
        String d = BancoBase.norm(m.get("descricao"));
        if (INVEST_PALAVRAS.stream().noneMatch(d::contains)) return null;
        List<Map<String, Object>> apl = aplicacoes != null ? aplicacoes
                : Row.dicts(con.execute("SELECT * FROM contas_fin WHERE tipo='Aplicação' AND COALESCE(ativa,1)=1").fetchall());
        Row origem = con.execute("SELECT * FROM contas_fin WHERE id=?", m.get("conta_id")).fetchone();
        if (origem == null || "Aplicação".equals(origem.get("tipo"))) return null;
        List<Map<String, Object>> cands = new ArrayList<>();
        for (Map<String, Object> c : apl) if (java.util.Objects.equals(c.get("empresa"), origem.get("empresa"))) cands.add(c);
        if (cands.isEmpty()) cands = new ArrayList<>(apl);
        if (cands.isEmpty()) return null;
        Set<String> palavras = new LinkedHashSet<>();
        for (String w : d.split(" ")) if (w.length() >= 4) palavras.add(w);
        String[] bancoO = BancoBase.norm(Py.or(origem.get("banco"), origem.get("nome"))).split(" ");
        cands.sort(Comparator.comparing((Map<String, Object> c) -> {
            String n = BancoBase.norm(c.get("nome"));
            long nota = 0;
            for (String w : palavras) if (n.contains(w)) nota += 2;
            for (String w : bancoO) if (w.length() >= 4 && n.contains(w)) nota++;
            return nota;
        }).reversed());
        return BancoBase.lng(cands.get(0).get("id"));
    }

    /** Concilia de uma vez todas as linhas com UMA sugestão inequívoca. */
    @SuppressWarnings("unchecked")
    public static Map<String, Object> conciliarSugestoes(Conexao con, Object contaId, LocalDate hoje) {
        if (hoje == null) hoje = LocalDate.now();
        Map<Long, Map<String, Object>> sug = sugestoes(con, hoje, null);
        Map<String, Map<String, Object>> tits = titulosPorChave(con, hoje);
        long feitos = 0, falhas = 0;
        for (Map.Entry<Long, Map<String, Object>> e : sug.entrySet()) {
            Map<String, Object> s = e.getValue();
            if (!Py.truthy(s.get("auto"))) continue;
            long mid = e.getKey();
            if (Py.truthy(contaId) && con.execute("SELECT conta_id FROM extrato_mov WHERE id=?", mid).fetchone().lng("conta_id") != Py.toInt(contaId)) continue;
            Map<String, Object> c = ((List<Map<String, Object>>) s.get("candidatos")).get(0);
            try {
                conciliar(con, mid, List.of(Py.map("origem", c.get("origem"), "ref", c.get("ref"), "n", c.get("n"))), false, hoje, tits);
                Map<String, Object> t = tits.get((String) c.get("chave"));
                if (t != null) {
                    t.put("link_mov", mid);
                    t.put("status", "Baixado");
                }
                feitos++;
            } catch (IllegalArgumentException ex) {
                falhas++;
            }
        }
        return Py.map("conciliadas", feitos, "puladas", falhas);
    }

    /** Busca manual de lançamentos para ligar a uma linha do extrato. */
    public static List<Map<String, Object>> buscarTitulos(Conexao con, Long movId, String q, String tipo, String de, String ate, Object valor,
                                                          boolean soAbertos, int limite, LocalDate hoje) {
        List<Map<String, Object>> tits = Ganchos.itensDe(con, hoje);
        if (movId != null && movId != 0) {
            Map<String, Object> m = BancoBase.mov(con, movId);
            if (!Py.truthy(tipo)) tipo = Py.num(m.get("valor")) > 0 ? "receber" : "pagar";
        }
        String qn = BancoBase.norm(q);
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> t : tits) {
            if (t.get("link_mov") != null || Py.truthy(t.get("sem_valor"))) continue;
            if (Py.truthy(tipo) && !tipo.equals(t.get("tipo"))) continue;
            if (soAbertos && "Baixado".equals(t.get("status")) && !Py.truthy(q)) continue;
            Object d = t.get("data_efetiva");
            if (Py.truthy(de) && (!Py.truthy(d) || Py.str(d).compareTo(de) < 0)) continue;
            if (Py.truthy(ate) && (!Py.truthy(d) || Py.str(d).compareTo(ate) > 0)) continue;
            if (!BancoBase.vazio(valor) && Math.abs(Py.num(t.get("valor")) - Math.abs(Py.num(valor))) > 0.01) continue;
            if (!qn.isEmpty() && !BancoBase.norm(Py.str(t.get("cliente")) + " " + Py.str(t.get("descricao")) + " " + Py.s(t.get("categoria")) + " "
                    + Py.str(t.get("valor")) + " " + Py.s(t.get("cod"))).contains(qn)) continue;
            out.add(resumoTitulo(t));
            if (out.size() >= limite) break;
        }
        return out;
    }

    /** Cartões da tela de conciliação de uma conta financeira. */
    public static Map<String, Object> telaConciliacao(Conexao con, Object contaId, String tab, String tipo, String q, String de, String ate,
                                                      boolean arquivados, LocalDate hoje) {
        if (hoje == null) hoje = LocalDate.now();
        Map<String, Object> conta = BancoBase.conta(con, contaId);
        Map<Long, List<Map<String, Object>>> links = BancoBase.linksPorMov(con);
        List<Map<String, Object>> titsL = Ganchos.itensDe(con, hoje);
        Map<String, Map<String, Object>> tits = new LinkedHashMap<>();
        for (Map<String, Object> t : titsL) tits.put(BancoBase.chave(t), t);
        Map<Long, Map<String, Object>> sug = sugestoes(con, hoje, titsL);
        List<Map<String, Object>> movs = Row.dicts(con.execute("SELECT * FROM extrato_mov WHERE conta_id=? ORDER BY data DESC, id DESC", contaId).fetchall());
        List<Object[]> depara = Conciliacao.depara(con);
        List<Map<String, Object>> aplicacoes = Row.dicts(con.execute("SELECT * FROM contas_fin WHERE tipo='Aplicação' AND COALESCE(ativa,1)=1").fetchall());
        String qn = BancoBase.norm(q);
        long pendTotal = 0, arqTotal = 0, sugeridas = 0;
        for (Map<String, Object> m : movs) {
            long id = BancoBase.lng(m.get("id"));
            if (!Py.truthy(m.get("arquivado")) && !links.containsKey(id)) pendTotal++;
            if (Py.truthy(m.get("arquivado"))) arqTotal++;
            if (sug.containsKey(id) && Py.truthy(sug.get(id).get("auto")) && !links.containsKey(id)) sugeridas++;
        }
        List<Map<String, Object>> cards = new ArrayList<>();
        for (Map<String, Object> m : movs) {
            long id = BancoBase.lng(m.get("id"));
            boolean ligado = links.containsKey(id);
            double v = Py.num(m.get("valor"));
            if (tab.equals("pendentes") && (ligado || Py.truthy(m.get("arquivado")) != arquivados)) continue;
            if (tipo.equals("recebimentos") && v <= 0) continue;
            if (tipo.equals("pagamentos") && v >= 0) continue;
            if (Py.truthy(de) && Py.str(m.get("data")).compareTo(de) < 0) continue;
            if (Py.truthy(ate) && Py.str(m.get("data")).compareTo(ate) > 0) continue;
            if (!qn.isEmpty() && !BancoBase.norm(Py.str(m.get("descricao")) + " " + Py.str(m.get("valor"))).contains(qn)) continue;
            Map<String, Object> c = new LinkedHashMap<>();
            c.put("id", m.get("id"));
            c.put("conta_id", m.get("conta_id"));
            c.put("data", m.get("data"));
            c.put("descricao", m.get("descricao"));
            c.put("valor", m.get("valor"));
            c.put("arquivado", Py.truthy(m.get("arquivado")));
            c.put("manual", Py.truthy(m.get("manual")));
            c.put("conciliado", ligado);
            c.put("ajuste", ligado && "ajuste".equals(links.get(id).get(0).get("origem")));
            if (ligado) {
                c.put("vinculos", vinculosDesc(con, links.get(id), tits));
            } else {
                Map<String, Object> s = sug.get(id);
                c.put("candidatos", s != null ? s.get("candidatos") : new ArrayList<>());
                c.put("auto", s != null && Py.truthy(s.get("auto")));
                c.put("categoria_sugerida", Conciliacao.categoriaSugerida(m.get("descricao"), depara));
                c.put("transf_sugerida", transfSugerida(con, m, aplicacoes));
            }
            cards.add(c);
            if (cards.size() >= 400) break;
        }
        return Py.map("conta", conta, "cards", cards, "pendentes", pendTotal, "arquivadas", arqTotal, "sugeridas", sugeridas,
                "limitado", cards.size() >= 400);
    }

    static List<Map<String, Object>> vinculosDesc(Conexao con, List<Map<String, Object>> lista, Map<String, Map<String, Object>> tits) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> l : lista) {
            if ("ajuste".equals(l.get("origem"))) {
                out.add(Py.map("origem", "ajuste", "descricao", "deposito".equals(l.get("ref")) ? "Depósito" : "Retirada", "valor", l.get("valor")));
                continue;
            }
            if ("transferencia".equals(l.get("origem"))) {
                String r = Py.s(l.get("ref"));
                Row o;
                if (r.matches("\\d+")) {
                    o = con.execute("SELECT c.nome FROM extrato_mov m JOIN contas_fin c ON c.id=m.conta_id WHERE m.id=?", Long.parseLong(r)).fetchone();
                } else {
                    String[] ps = r.split(":", -1);
                    String cid = ps[ps.length - 1];
                    o = cid.matches("\\d+") ? con.execute("SELECT nome FROM contas_fin WHERE id=?", Long.parseLong(cid)).fetchone() : null;
                }
                out.add(Py.map("origem", "transferencia", "descricao", "Transferência" + (o != null ? " · " + Py.str(o.get(0)) : ""), "valor", l.get("valor")));
                continue;
            }
            Map<String, Object> t = tits.get(Py.str(l.get("origem")) + ":" + Py.str(l.get("ref")) + ":" + Py.str(l.get("n")));
            out.add(Py.map("origem", l.get("origem"), "ref", l.get("ref"), "n", l.get("n"), "valor", l.get("valor"),
                    "descricao", t != null ? t.get("descricao") : "(lançamento excluído)", "cliente", t != null ? t.get("cliente") : null,
                    "categoria", t != null ? t.get("categoria") : null, "cod", t != null ? t.get("cod") : null));
        }
        return out;
    }
}
