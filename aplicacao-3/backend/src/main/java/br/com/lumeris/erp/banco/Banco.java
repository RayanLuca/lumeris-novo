package br.com.lumeris.erp.banco;

import br.com.lumeris.erp.base.ApiError;
import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Json;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.base.Trilha;
import br.com.lumeris.erp.fin.Centros;
import br.com.lumeris.erp.fin.ContasBase;
import br.com.lumeris.erp.fin.Tabelas;
import br.com.lumeris.erp.web.Arquivo;
import br.com.lumeris.erp.web.Pedido;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;

/**
 * Bloco Banco (banco.py, modelo Conta Azul): contas financeiras, movimentos (manual, depósito/retirada, ajuste,
 * transferência, novo lançamento a partir do extrato), opções da tela e as rotas /api/banco/* e /api/conciliacao/*.
 * Também oferece ao Financeiro: rotaBoleto (/api/contas/boleto…) e rotaCategorias (/api/categorias).
 */
public final class Banco {
    private Banco() {}

    // ====================================================================== contas financeiras
    public static long salvarConta(Conexao con, Map<String, Object> d, Long cid) {
        String nome = Py.s(d.get("nome")).strip();
        if (cid == null && nome.isEmpty()) throw new IllegalArgumentException("Informe o nome da conta.");
        String empresa = Py.s(d.get("empresa")).strip().toUpperCase();
        if (empresa.isEmpty()) empresa = null;
        if (empresa != null && !Conciliacao.BANCOS.contains(empresa)) throw new IllegalArgumentException("Empresa inválida (Iluminar ou Lumeris).");
        String tipo = Py.s(d.get("tipo")).strip();
        if (!tipo.isEmpty() && !BancoBase.TIPOS_CONTA.contains(tipo)) {
            throw new IllegalArgumentException("Tipo de conta inválido. Use: " + String.join(", ", BancoBase.TIPOS_CONTA) + ".");
        }
        Map<String, Object> campos = new LinkedHashMap<>();
        for (String k : List.of("nome", "tipo", "banco")) {
            if (d.containsKey(k)) {
                String v = Py.s(d.get(k)).strip();
                campos.put(k, v.isEmpty() ? null : v);
            }
        }
        if (d.containsKey("empresa")) campos.put("empresa", empresa);
        if (d.containsKey("saldo_inicial")) campos.put("saldo_inicial", Py.num(d.get("saldo_inicial")));
        if (d.containsKey("ativa")) campos.put("ativa", Py.truthy(d.get("ativa")) ? 1L : 0L);
        if (d.containsKey("config")) campos.put("config", Py.truthy(d.get("config")) ? Json.dumps(d.get("config"), true, false) : null);
        return Db.comTrava(() -> {
            long id;
            if (cid == null) {
                campos.putIfAbsent("tipo", "Conta corrente");
                campos.putIfAbsent("empresa", "ILUMINAR");
                long mx = Py.toInt(con.execute("SELECT COALESCE(MAX(ordem),0) FROM contas_fin").escalar());
                campos.put("ordem", mx + 1);
                List<String> cols = new ArrayList<>(campos.keySet());
                id = con.executeL("INSERT INTO contas_fin (" + String.join(",", cols) + ") VALUES ("
                        + String.join(",", java.util.Collections.nCopies(cols.size(), "?")) + ")", new ArrayList<>(campos.values())).lastrowid;
            } else {
                id = cid;
                if (!campos.isEmpty()) {
                    List<String> sets = new ArrayList<>();
                    for (String c : campos.keySet()) sets.add(c + "=?");
                    List<Object> args = new ArrayList<>(campos.values());
                    args.add(cid);
                    con.executeL("UPDATE contas_fin SET " + String.join(",", sets) + " WHERE id=?", args);
                }
            }
            con.commit();
            return id;
        });
    }

    public static void excluirContaFin(Conexao con, long cid) {
        BancoBase.conta(con, cid);
        if (con.execute("SELECT 1 FROM extrato_mov WHERE conta_id=?", cid).fetchone() != null) {
            throw new IllegalArgumentException("Esta conta tem movimentações do extrato e não pode ser excluída (o histórico é preservado). "
                    + "Use a opção de inativar.");
        }
        Db.comTrava(() -> {
            con.execute("DELETE FROM contas_fin WHERE id=?", cid);
            con.commit();
        });
    }

    /** banco.listar_contas: cada conta com saldo, pendentes, sugeridas, última importação, saldo do banco e API. */
    public static List<Map<String, Object>> listarContas(Conexao con, LocalDate hoje) {
        if (hoje == null) hoje = LocalDate.now();
        List<Map<String, Object>> tits = Ganchos.itensDe(con, hoje);
        Map<Long, Map<String, Object>> sug = BancoConciliacao.sugestoes(con, hoje, tits);
        List<Map<String, Object>> baixas = BancoBase.baixasSemExtrato(con, hoje, tits);
        Map<Long, List<Map<String, Object>>> links = BancoBase.linksPorMov(con);
        List<Map<String, Object>> out = new ArrayList<>();
        for (Row r : con.execute("SELECT * FROM contas_fin ORDER BY ordem, id").fetchall()) {
            Map<String, Object> c = r.dict();
            long id = r.lng("id");
            c.put("config", BancoBase.lerConfig(c.get("config")));
            List<Row> movs = con.execute("SELECT id, data, valor, arquivado FROM extrato_mov WHERE conta_id=?", id).fetchall();
            double sb = 0, sm = 0;
            for (Map<String, Object> b : baixas) if (Long.valueOf(id).equals(b.get("conta_id"))) sb += Py.num(b.get("valor"));
            for (Row m : movs) sm += m.get("valor") == null ? 0 : Py.num(m.get("valor"));
            c.put("saldo_baixas", Py.round(sb, 2));
            c.put("saldo", Py.round(Py.num(c.get("saldo_inicial")) + sm + Py.round(sb, 2), 2));
            c.put("exposto", BancoBase.saldoExposto(c.get("tipo")));
            long pend = 0, sugeridas = 0;
            String ultima = null;
            for (Row m : movs) {
                long mid = m.lng("id");
                if (!Py.truthy(m.get("arquivado")) && !links.containsKey(mid)) {
                    pend++;
                    if (sug.containsKey(mid) && Py.truthy(sug.get(mid).get("auto"))) sugeridas++;
                }
                if (Py.truthy(m.get("data")) && (ultima == null || Py.str(m.get("data")).compareTo(ultima) > 0)) ultima = Py.str(m.get("data"));
            }
            c.put("pendentes", pend);
            c.put("sugeridas", sugeridas);
            c.put("movimentacoes", (long) movs.size());
            c.put("ultima_data", ultima);
            Row imp = con.execute("SELECT criado_em, arquivo, novas, repetidas FROM extrato_import WHERE conta_id=? ORDER BY id DESC LIMIT 1", id).fetchone();
            c.put("ultima_importacao", imp != null ? imp.dict() : null);
            c.put("saldo_extrato", Py.round(Py.num(c.get("saldo_inicial")) + sm, 2));
            Row s = con.execute("SELECT data, saldo, consultado_em FROM banco_saldo WHERE conta_id=? ORDER BY data DESC LIMIT 1", id).fetchone();
            c.put("saldo_banco", s != null ? s.dict() : null);
            Row api = con.execute("SELECT ativo, ultimo_sync, ultimo_erro FROM banco_api WHERE conta_id=?", id).fetchone();
            c.put("api", api != null ? api.dict() : null);
            out.add(c);
        }
        return out;
    }

    public static List<Map<String, Object>> listarContas(Conexao con) {
        return listarContas(con, null);
    }

    public static long movManual(Conexao con, long contaId, Map<String, Object> d) {
        BancoBase.conta(con, contaId);
        LocalDate data = Py.parseDate(d.get("data"));
        double val = Py.num(d.get("valor"));
        if (data == null || Math.abs(val) < 0.005) throw new IllegalArgumentException("Informe data e valor (negativo para saída).");
        return Db.comTrava(() -> {
            long id = con.execute("INSERT INTO extrato_mov (conta_id, data, descricao, valor, arquivado, manual, criado_em) VALUES (?,?,?,?,0,1,?)",
                    contaId, data.toString(), Py.s(d.get("descricao")).strip(), val, BancoBase.agora()).lastrowid;
            con.commit();
            return id;
        });
    }

    /** Depósito (+) ou retirada (−) lançado à mão: entra no saldo e no extrato da conta, sem precisar de conciliação. */
    public static Map<String, Object> depositoRetirada(Conexao con, long contaId, String tipo, Map<String, Object> d) {
        Map<String, Object> conta = BancoBase.conta(con, contaId);
        double v = Math.abs(Py.num(d.get("valor")));
        if (v < 0.005) throw new IllegalArgumentException("Informe o valor.");
        LocalDate dt = Py.parseDate(d.get("data"));
        LocalDate data = dt != null ? dt : LocalDate.now();
        boolean dep = tipo.equals("deposito");
        String desc0 = Py.s(d.get("descricao")).strip();
        String desc = desc0.isEmpty() ? (dep ? "Depósito" : "Retirada") : desc0;
        long id = Db.comTrava(() -> {
            long mid = con.execute("INSERT INTO extrato_mov (conta_id, data, descricao, valor, arquivado, manual, criado_em) VALUES (?,?,?,?,0,1,?)",
                    contaId, data.toString(), desc, dep ? v : -v, BancoBase.agora()).lastrowid;
            con.execute("INSERT INTO conc_link (mov_id, origem, ref, n, valor, baixa_previa, criado_em) VALUES (?,?,?,?,?,1,?)",
                    mid, "ajuste", dep ? "deposito" : "retirada", 0L, dep ? v : -v, BancoBase.agora());
            con.commit();
            return mid;
        });
        Object saldo = null;
        for (Map<String, Object> c : listarContas(con)) if (c.get("id").equals(conta.get("id"))) {
            saldo = c.get("saldo");
            break;
        }
        return Py.map("id", id, "saldo", saldo);
    }

    /** Define o saldo atual da conta: a diferença vai para o saldo inicial (não cria movimentação). */
    public static Map<String, Object> ajustarSaldo(Conexao con, long contaId, Object novoSaldo) {
        Map<String, Object> c = null;
        for (Map<String, Object> x : listarContas(con)) if (Long.valueOf(contaId).equals(x.get("id"))) c = x;
        if (c == null) throw new IllegalArgumentException("Conta financeira não encontrada.");
        double novo = Py.num(novoSaldo);
        Map<String, Object> cc = c;
        Db.comTrava(() -> {
            con.execute("UPDATE contas_fin SET saldo_inicial=? WHERE id=?",
                    Py.round(Py.num(cc.get("saldo_inicial")) + novo - Py.num(cc.get("saldo")), 2), contaId);
            Trilha.registrar(con, "ajustar saldo", "contas_fin", contaId, Py.map("saldo", cc.get("saldo")), Py.map("saldo", Py.round(novo, 2)));
            con.commit();
        });
        return Py.map("saldo", Py.round(novo, 2));
    }

    public static void excluirMov(Conexao con, long movId) {
        Map<String, Object> m = BancoBase.mov(con, movId);
        boolean aj = con.execute("SELECT 1 FROM conc_link WHERE mov_id=? AND origem='ajuste'", movId).fetchone() != null;
        if (aj && Py.truthy(m.get("manual"))) {
            Db.comTrava(() -> {
                con.execute("DELETE FROM conc_link WHERE mov_id=?", movId);
                con.execute("DELETE FROM extrato_mov WHERE id=?", movId);
                Trilha.registrar(con, "excluir", "extrato_mov", movId, m, null);
                con.commit();
            });
            return;
        }
        if (!Py.truthy(m.get("manual"))) {
            throw new IllegalArgumentException("Só movimentações lançadas à mão podem ser excluídas. Linhas do extrato podem ser arquivadas.");
        }
        if (con.execute("SELECT 1 FROM conc_link WHERE mov_id=?", movId).fetchone() != null) {
            throw new IllegalArgumentException("Movimentação conciliada: desvincule antes.");
        }
        Db.comTrava(() -> {
            con.execute("DELETE FROM extrato_mov WHERE id=?", movId);
            Trilha.registrar(con, "excluir", "extrato_mov", movId, m, null);
            con.commit();
        });
    }

    public static void arquivar(Conexao con, long movId, boolean flag) {
        BancoBase.mov(con, movId);
        if (flag && con.execute("SELECT 1 FROM conc_link WHERE mov_id=?", movId).fetchone() != null) {
            throw new IllegalArgumentException("Linha conciliada: desvincule antes de arquivar.");
        }
        Db.comTrava(() -> {
            con.execute("UPDATE extrato_mov SET arquivado=? WHERE id=?", flag ? 1L : 0L, movId);
            con.commit();
        });
    }

    /** Cria o lançamento que falta (conta a pagar em Custos ou conta a receber) a partir da linha do banco e já concilia. */
    public static Map<String, Object> novoLancamento(Conexao con, long movId, Map<String, Object> d, LocalDate hoje) {
        Map<String, Object> m = BancoBase.mov(con, movId);
        if (con.execute("SELECT 1 FROM conc_link WHERE mov_id=?", movId).fetchone() != null) throw new IllegalArgumentException("Esta linha já está conciliada.");
        Map<String, Object> conta = BancoBase.conta(con, m.get("conta_id"));
        double mv = Py.num(m.get("valor"));
        boolean pagar = mv < 0;
        String nome = Py.s(d.get("fornecedor_cliente")).strip();
        if (nome.isEmpty()) nome = Py.s(d.get("descricao")).strip();
        if (nome.isEmpty()) {
            String md = Py.s(Py.or(m.get("descricao"), "Movimentação"));
            nome = md.length() > 60 ? md.substring(0, 60) : md;
        }
        String descricao = Py.s(d.get("descricao")).strip();
        Map<String, Object> nova = new LinkedHashMap<>();
        nova.put("tipo", pagar ? "Pagar" : "Receber");
        nova.put("vencimento", m.get("data"));
        nova.put("valor", Math.abs(mv));
        nova.put("fornecedor_cliente", nome);
        nova.put("descricao", descricao.isEmpty() ? nome : descricao);
        nova.put("categoria", d.get("categoria"));
        nova.put("centro_custos", d.get("centro_custos"));
        nova.put("empresa", Py.or(d.get("empresa"), conta.get("empresa")));
        nova.put("conta_id", m.get("conta_id"));
        nova.put("forma", d.get("forma"));
        nova.put("codigo", d.get("codigo"));
        nova.put("so_pagamento", d.get("so_pagamento"));
        nova.put("parcelas", 1L);
        nova.put("observacao", d.get("observacao"));
        List<Object> ids = Ganchos.criarConta.apply(con, nova);
        String origem = pagar ? "custo" : "lancamento";
        try {
            return BancoConciliacao.conciliar(con, movId, List.of(Py.map("origem", origem, "ref", ids.get(0), "n", 0L)), false, hoje, null);
        } catch (IllegalArgumentException e) {
            Tabelas.delete(con, pagar ? "custos" : "lancamentos", Py.toInt(ids.get(0)));
            throw e;
        }
    }

    static long criarEspelho(Conexao con, Map<String, Object> m, Map<String, Object> dest) {
        Row origem = con.execute("SELECT nome FROM contas_fin WHERE id=?", m.get("conta_id")).fetchone();
        String nome = origem != null ? Py.str(origem.get(0)) : "outra conta";
        double mv = Py.num(m.get("valor"));
        String desc;
        if ("Aplicação".equals(dest.get("tipo"))) desc = (-mv > 0 ? "Aplicação vinda de " + nome : "Resgate para " + nome) + " " + BancoBase.ESPELHO;
        else desc = (-mv > 0 ? "Transferência recebida de " + nome : "Transferência enviada para " + nome) + " " + BancoBase.ESPELHO;
        return con.execute("INSERT INTO extrato_mov (conta_id, data, descricao, valor, arquivado, manual, criado_em) VALUES (?,?,?,?,0,1,?)",
                dest.get("id"), m.get("data"), desc, Py.round(-mv, 2), BancoBase.agora()).lastrowid;
    }

    /** Transferência entre contas: não é receita nem despesa; só move os saldos (liga com a linha da outra conta ou cria o espelho). */
    public static Map<String, Object> transferencia(Conexao con, long movId, long contaDestinoId) {
        Map<String, Object> m = BancoBase.mov(con, movId);
        Map<String, Object> dest = BancoBase.conta(con, contaDestinoId);
        if (Long.valueOf(contaDestinoId).equals(BancoBase.lng(m.get("conta_id")))) {
            throw new IllegalArgumentException("Escolha uma conta diferente da conta desta linha.");
        }
        double av = Math.abs(Py.num(m.get("valor")));
        Long[] esp = new Long[1];
        Db.transacaoImediata(con, () -> {
            if (con.execute("SELECT 1 FROM conc_link WHERE mov_id=?", movId).fetchone() != null) throw new IllegalArgumentException("Esta linha já está conciliada.");
            Object[] par = acharPar(con, m, contaDestinoId);
            if (par == null) {
                esp[0] = criarEspelho(con, m, dest);
                par = new Object[]{0L, esp[0], false};
            }
            con.execute("INSERT INTO conc_link (mov_id, origem, ref, n, valor, baixa_previa, criado_em) VALUES (?,?,?,?,?,0,?)",
                    movId, "transferencia", Py.str(par[1]), 0L, av, BancoBase.agora());
            if ((Boolean) par[2]) {
                con.execute("UPDATE conc_link SET ref=? WHERE mov_id=? AND origem='transferencia'", String.valueOf(movId), par[1]);
            } else {
                con.execute("INSERT INTO conc_link (mov_id, origem, ref, n, valor, baixa_previa, criado_em) VALUES (?,?,?,?,?,0,?)",
                        par[1], "transferencia", String.valueOf(movId), 0L, av, BancoBase.agora());
            }
        });
        return Py.map("ok", true, "par_encontrado", esp[0] == null, "espelho", esp[0] != null);
    }

    /** Linha da outra conta com o valor oposto, até 5 dias: livre, ou ligada só "à conta" desta linha. (dias, id, ja_ligada) ou null. */
    static Object[] acharPar(Conexao con, Map<String, Object> m, long contaDestinoId) {
        LocalDate d0 = Py.parseDate(m.get("data"));
        Object[] par = null;
        for (Row o : con.execute("SELECT * FROM extrato_mov WHERE conta_id=? AND arquivado=0 AND ABS(valor + ?) < 0.005", contaDestinoId,
                Py.num(m.get("valor"))).fetchall()) {
            List<Row> links = con.execute("SELECT origem, ref FROM conc_link WHERE mov_id=?", o.get("id")).fetchall();
            boolean orfa = links.size() == 1 && "transferencia".equals(links.get(0).get("origem"))
                    && ("conta:" + Py.str(m.get("conta_id"))).equals(links.get(0).get("ref"));
            if (!links.isEmpty() && !orfa) continue;
            long gap = Math.abs(ChronoUnit.DAYS.between(d0, Py.parseDate(o.get("data"))));
            if (gap <= 5 && (par == null || gap < (Long) par[0])) par = new Object[]{gap, o.lng("id"), orfa};
        }
        return par;
    }

    /** Uma vez (25/11/2026): liga as transferências "órfãs" antigas ao par ou cria o espelho. */
    public static Map<String, Object> ligarTransferenciasOrfas(Conexao con) {
        long[] feitos = new long[2];
        List<Object> conferir = new ArrayList<>();
        Db.transacaoImediata(con, () -> {
            for (Row o : con.execute("SELECT l.mov_id, l.ref FROM conc_link l WHERE l.origem='transferencia' AND l.ref LIKE 'conta:%' ORDER BY l.id").fetchall()) {
                Row ainda = con.execute("SELECT ref FROM conc_link WHERE mov_id=? AND origem='transferencia'", o.get("mov_id")).fetchone();
                if (ainda == null || !Py.str(ainda.get("ref")).startsWith("conta:")) continue;
                Map<String, Object> m = BancoBase.mov(con, o.get("mov_id"));
                Map<String, Object> dest;
                try {
                    dest = BancoBase.conta(con, Py.toInt(Py.str(o.get("ref")).substring(6)));
                } catch (IllegalArgumentException e) {
                    continue;
                }
                long did = BancoBase.lng(dest.get("id"));
                double av = Math.abs(Py.num(m.get("valor")));
                Object[] par = acharPar(con, m, did);
                if (par != null) {
                    con.execute("UPDATE conc_link SET ref=? WHERE mov_id=? AND origem='transferencia'", Py.str(par[1]), m.get("id"));
                    if ((Boolean) par[2]) con.execute("UPDATE conc_link SET ref=? WHERE mov_id=? AND origem='transferencia'", Py.str(m.get("id")), par[1]);
                    else con.execute("INSERT INTO conc_link (mov_id, origem, ref, n, valor, baixa_previa, criado_em) VALUES (?,?,?,?,?,0,?)",
                            par[1], "transferencia", Py.str(m.get("id")), 0L, av, BancoBase.agora());
                    feitos[0]++;
                    continue;
                }
                Object ult = con.execute("SELECT MAX(data) FROM extrato_mov WHERE conta_id=? AND manual=0", did).escalar();
                if (!"Aplicação".equals(dest.get("tipo")) && Py.truthy(ult) && Py.str(ult).compareTo(Py.str(m.get("data"))) >= 0) {
                    conferir.add(Py.map("mov_id", m.get("id"), "data", m.get("data"), "valor", m.get("valor"), "conta", dest.get("nome")));
                    continue;
                }
                long e = criarEspelho(con, m, dest);
                con.execute("UPDATE conc_link SET ref=? WHERE mov_id=? AND origem='transferencia'", String.valueOf(e), m.get("id"));
                con.execute("INSERT INTO conc_link (mov_id, origem, ref, n, valor, baixa_previa, criado_em) VALUES (?,?,?,?,?,0,?)",
                        e, "transferencia", Py.str(m.get("id")), 0L, av, BancoBase.agora());
                feitos[1]++;
            }
        });
        return Py.map("pares", feitos[0], "espelhos", feitos[1], "conferir", conferir);
    }

    public static Map<String, Object> opcoes(Conexao con) {
        List<Object> cats = new ArrayList<>();
        for (Row r : con.execute("SELECT nome FROM categorias ORDER BY nome")) cats.add(r.get(0));
        Centros.sincronizar(con);
        TreeSet<String> cc = new TreeSet<>();
        for (Row r : con.execute("SELECT nome FROM centros_custo")) cc.add(r.s("nome"));
        for (String tab : List.of("custos", "lancamentos")) {
            for (Row r : con.execute("SELECT DISTINCT centro_custos FROM " + tab + " WHERE centro_custos IS NOT NULL AND centro_custos<>''")) cc.add(r.s("centro_custos"));
        }
        return Py.map("categorias", cats, "centros_custo", new ArrayList<>(cc), "formas", ContasBase.FORMAS, "tipos_conta", BancoBase.TIPOS_CONTA,
                "contas", Row.dicts(con.execute("SELECT id, nome, tipo, banco, empresa, ativa FROM contas_fin ORDER BY ordem, id").fetchall()));
    }

    // ====================================================================== rotas
    static Long i(String x) {
        return x == null || x.isEmpty() ? null : Py.toInt(x);
    }

    /** /api/banco/* (registrado como "banco"; o Rotas converte IllegalArgumentException em 400). */
    public static Object rota(Pedido p) {
        Conexao con = p.con();
        String method = p.method(), sub = p.parte(1);
        Map<String, Object> body = p.corpo();
        Map<String, String> q = p.q();
        List<String> parts = p.parts();
        if (sub.equals("opcoes")) return opcoes(con);
        if (sub.equals("centros-custo")) {
            if (method.equals("POST") && parts.size() == 3 && parts.get(2).equals("excluir")) {
                return BancoConfig.excluirCentro(con, body.get("nome"), body.get("destino"));
            }
            if (method.equals("POST")) return Py.map("nome", Centros.criar(con, body.get("nome")), "centros_custo", opcoes(con).get("centros_custo"));
            if (method.equals("PUT") && parts.size() == 2) return BancoConfig.renomearCentro(con, body.get("nome"), body.get("novo"));
            return Py.map("centros", BancoConfig.listarCentros(con));
        }
        if (sub.equals("contas")) {
            if (parts.size() == 2) {
                if (method.equals("POST")) return Py.map("id", salvarConta(con, body, null));
                return listarContas(con);
            }
            long cid = Py.toInt(parts.get(2));
            String acao = p.parte(3);
            if (acao.equals("api")) {
                if (parts.size() > 4 && parts.get(4).equals("buscar") && method.equals("POST")) return BancoApi.sincronizar(con, cid, BancoApi.DIAS_BUSCA, null, null);
                if (method.equals("PUT")) return BancoApi.salvar(con, cid, body);
                return BancoApi.integracao(con, cid);
            }
            if (acao.isEmpty()) {
                if (method.equals("PUT")) {
                    salvarConta(con, body, cid);
                    return Py.map("ok", true);
                }
                if (method.equals("DELETE")) {
                    excluirContaFin(con, cid);
                    return Py.map("ok", true);
                }
                return BancoBase.conta(con, cid);
            }
            if (acao.equals("importar") && method.equals("POST")) {
                Conciliacao.Lido lido;
                if (body.get("texto") != null) {
                    lido = new Conciliacao.Lido(Conciliacao.gridFromText(Py.str(body.get("texto"))), null);
                } else {
                    try {
                        byte[] bytes = Base64.getMimeDecoder().decode(Py.s(body.get("base64")));
                        lido = Conciliacao.parseExtratoArquivo(Py.s(body.get("nome")), bytes);
                    } catch (IllegalArgumentException e) {
                        throw new ApiError(e.getMessage());
                    }
                }
                if (lido.grid().isEmpty()) throw new ApiError("Nenhuma linha encontrada no arquivo.");
                Ganchos.backup.fazer(con, "antes_extrato");
                return BancoImportacao.importar(con, cid, Py.truthy(body.get("nome")) ? Py.str(body.get("nome")) : "colado", lido.grid(),
                        body.get("config"), lido.sugerida());
            }
            if (acao.equals("importacoes")) return BancoImportacao.importacoes(con, cid);
            if (acao.equals("conciliacao")) {
                return BancoConciliacao.telaConciliacao(con, cid, q.getOrDefault("tab", "pendentes"), q.getOrDefault("tipo", "todos"),
                        q.getOrDefault("q", ""), q.get("de"), q.get("ate"), "1".equals(q.get("arquivados")) || "true".equals(q.get("arquivados")), null);
            }
            if ((acao.equals("deposito") || acao.equals("retirada")) && method.equals("POST")) return depositoRetirada(con, cid, acao, body);
            if (acao.equals("ajustar-saldo") && method.equals("POST")) return ajustarSaldo(con, cid, body.get("saldo"));
            if (acao.equals("movimentacao") && method.equals("POST")) return Py.map("id", movManual(con, cid, body));
        }
        if (sub.equals("importacao") && method.equals("DELETE")) {
            BancoImportacao.desfazerImportacao(con, Py.toInt(parts.get(2)));
            return Py.map("ok", true);
        }
        if (sub.equals("mov") && parts.size() == 3 && method.equals("DELETE")) {
            excluirMov(con, Py.toInt(parts.get(2)));
            return Py.map("ok", true);
        }
        if (sub.equals("conciliar") && method.equals("POST")) {
            // corrigido: no Python, sem mov_id dava erro 500
            if (body.get("mov_id") == null || "".equals(body.get("mov_id"))) throw new IllegalArgumentException("Escolha o movimento do extrato.");
            try {
                return BancoConciliacao.conciliar(con, BancoBase.intPy(body.get("mov_id")), Py.asList(Py.or(body.get("itens"), new ArrayList<>())),
                        Py.truthy(body.get("forcar")));
            } catch (BancoConciliacao.Diferenca e) {
                throw new ApiError(e.getMessage() + " Se for juros, multa ou desconto, confirme para ajustar o valor do lançamento.", 409);
            }
        }
        if (sub.equals("ajustar") && method.equals("POST")) return Ganchos.ajustarTitulo.ajustar(con, body.get("origem"), body.get("ref"), body.get("n"), body);
        if (sub.equals("conciliar-sugestoes") && method.equals("POST")) return BancoConciliacao.conciliarSugestoes(con, body.get("conta_id"), null);
        if (sub.equals("desvincular") && method.equals("POST")) {
            BancoConciliacao.desvincular(con, BancoBase.intPy(body.get("mov_id")));
            return Py.map("ok", true);
        }
        if (sub.equals("arquivar") && method.equals("POST")) {
            arquivar(con, BancoBase.intPy(body.get("mov_id")), Py.truthy(body.getOrDefault("arquivar", true)));
            return Py.map("ok", true);
        }
        if (sub.equals("novo-lancamento") && method.equals("POST")) return novoLancamento(con, BancoBase.intPy(body.get("mov_id")), body, null);
        if (sub.equals("transferencia") && method.equals("POST")) {
            return transferencia(con, BancoBase.intPy(body.get("mov_id")), BancoBase.intPy(body.get("conta_destino_id")));
        }
        if (sub.equals("buscar")) {
            return BancoConciliacao.buscarTitulos(con, i(q.get("mov_id")), q.getOrDefault("q", ""), q.get("tipo"), q.get("de"), q.get("ate"),
                    q.get("valor"), !"0".equals(q.getOrDefault("abertos", "1")), 60, null);
        }
        if (sub.equals("extrato")) return BancoRelatorios.extrato(con, q);
        if (sub.equals("fluxo")) return BancoRelatorios.fluxo(con, q);
        throw new ApiError("Rota do Banco não encontrada.", 404);
    }

    /** /api/conciliacao/* — rotas antigas (a tela atual usa Banco > Conciliação bancária). */
    public static Object rotaConciliacao(Pedido p) {
        Conexao con = p.con();
        String sub = p.parte(1);
        if (sub.equals("painel")) return Conciliacao.painel(con);
        if (sub.equals("lancamentos")) return Conciliacao.lancamentosComStatus(con);
        if (sub.equals("extrato") && p.n() == 2) return Conciliacao.extratoComStatus(con);
        if (sub.equals("aplicar") && p.method().equals("POST")) return BancoConciliacao.conciliarSugestoes(con, null, null);
        throw new ApiError("Esta rota foi substituída: use Banco > Conciliação bancária.", 404);
    }

    /**
     * _rota_boleto, para o Financeiro chamar de dentro de /api/contas quando parts[1] == "boleto":
     * GET /api/contas/boleto/<id>.pdf — o PDF; POST /api/contas/boleto {origem, ref, n, vencimento} — emite;
     * POST /api/contas/boleto/<id>/consultar | cancelar {origem, ref} — o título do corpo tem de ser o do boleto.
     */
    public static Object rotaBoleto(Pedido p) {
        Conexao con = p.con();
        List<String> parts = p.parts();
        Map<String, Object> body = p.corpo();
        try {
            if (p.method().equals("GET") && parts.size() == 3 && parts.get(2).endsWith(".pdf")) {
                long bid = ApiError.idDaRota(parts.get(2).substring(0, parts.get(2).length() - 4), "Boleto não encontrado.");
                Map<String, Object> b = BancoItau.boleto(con, bid);
                return new Arquivo(BoletoPdf.gerar(con, bid), "application/pdf", "boleto_" + Py.str(b.get("nosso_numero")) + ".pdf");
            }
            if (!p.method().equals("POST")) throw new ApiError("Rota não encontrada.", 404);
            if (parts.size() == 2) {
                return BancoItau.emitir(con, Py.s(body.get("origem")), body.get("ref"), Py.or(body.get("n"), 0L),
                        Py.truthy(body.get("vencimento")) ? Py.str(body.get("vencimento")) : null, null, null, null);
            }
            long bid = ApiError.idDaRota(parts.get(2), "Boleto não encontrado.");
            Map<String, Object> b = BancoItau.boleto(con, bid);
            if (!(java.util.Objects.equals(b.get("origem"), body.get("origem")) && Py.str(b.get("ref")).equals(Py.str(body.get("ref"))))) {
                throw new ApiError("Boleto não pertence a esta conta a receber.", 403);
            }
            String acao = p.parte(3);
            if (acao.equals("consultar")) return BancoItau.consultar(con, bid, null);
            if (acao.equals("cancelar")) return BancoItau.cancelar(con, bid, null);
            throw new ApiError("Rota não encontrada.", 404);
        } catch (ApiError e) {
            throw e;
        } catch (IllegalArgumentException e) {
            throw new ApiError(e.getMessage());
        }
    }

    /** Parte "categorias" de _rota_cadastros (/api/categorias), para o Financeiro chamar. */
    public static Object rotaCategorias(Pedido p) {
        Conexao con = p.con();
        Map<String, Object> body = p.corpo();
        try {
            if (p.method().equals("POST")) BancoConfig.criarSub(con, body.get("nome"), body.get("codigo"));
            else if (p.method().equals("PUT") && p.n() > 1) BancoConfig.editarSub(con, p.parte(1), body);
            else if (p.method().equals("DELETE") && p.n() > 1) BancoConfig.excluirSub(con, p.parte(1));
        } catch (IllegalArgumentException e) {
            throw new ApiError(e.getMessage());
        }
        return BancoConfig.listarSub(con);
    }
}
