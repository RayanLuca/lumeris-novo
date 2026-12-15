package br.com.lumeris.erp.fin;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** Aba "Forma de pagamento" do cadastro do projeto (contas_forma_pagamento.py). */
public final class FormaPagamento {
    private FormaPagamento() {}

    /** contas.salvar_plano(con, "continua", ref, {forma, conta_id}): ligado pelo bloco Financeiro. */
    public interface SalvarPlano {
        void salvar(Conexao con, String origem, Object ref, Map<String, Object> d);
    }

    public static volatile SalvarPlano salvarPlano = (con, o, r, d) -> {
        throw new IllegalStateException("contas.salvar_plano ainda não foi passado para a Aplicação 3");
    };

    record Fp(Map<String, Object> r, double venda, double antigo) {}

    static Fp fpProjeto(Conexao con, String origem, Object ref) {
        if (!ContasBase.FP_ORIGENS.contains(origem)) throw new IllegalArgumentException("Cadastro sem forma de pagamento por parcelas.");
        Row r0 = con.execute("SELECT * FROM " + origem + " WHERE id=?", Py.toInt(ref)).fetchone();
        if (r0 == null) throw new IllegalArgumentException("Cadastro não encontrado.");
        Map<String, Object> r = r0.dict();
        double venda = Py.num(origem.equals("seguros") ? r.get("valor") : r.get("venda_valor"));
        double antigo = origem.equals("seguros") ? Py.num(r.get("recebido")) : Projetos.recebidoBase(origem, r);
        return new Fp(r, venda, antigo);
    }

    static Set<Long> links(Conexao con, String origem, Object ref) {
        Set<Long> out = new HashSet<>();
        for (Row x : con.execute("SELECT n FROM conc_link WHERE origem=? AND ref=?", origem, Py.str(ref))) out.add((long) Py.num(x.get("n")));
        return out;
    }

    public static Map<String, Object> formaPagamento(Conexao con, String origem, Object ref) {
        Map<Object, Object> cmap = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT id, nome FROM contas_fin ORDER BY ordem, id")) cmap.put(r.get("id"), r.get("nome"));
        List<Object> contasLista = new ArrayList<>();
        cmap.forEach((i, n) -> contasLista.add(Py.map("id", i, "nome", n)));
        if (origem.equals("continua")) {
            Row pl = con.execute("SELECT forma, conta_id FROM contas_plano WHERE origem='continua' AND ref=?", Py.str(ref)).fetchone();
            return Py.map("origem", origem, "forma", pl != null ? pl.get("forma") : null, "conta_id", pl != null ? pl.get("conta_id") : null,
                    "contas", contasLista, "formas", ContasBase.FORMAS);
        }
        Fp fp = fpProjeto(con, origem, ref);
        List<Map<String, Object>> rows = Row.dicts(con.execute("SELECT * FROM contas_parcelas WHERE origem=? AND ref=?", origem, Py.str(ref)).fetchall());
        Set<Long> lk = links(con, origem, ref);
        ContasBase.Rotulos rot = ContasBase.rotulos(rows);
        List<Map<String, Object>> lista = new ArrayList<>();
        for (int i = 0; i < rot.ordem().size(); i++) {
            Map<String, Object> x = rot.ordem().get(i);
            Object cid = x.get("conta_id");
            Object banco = cmap.get(cid);
            lista.add(Py.map("n", x.get("n"), "rotulo", rot.nomes().get(i), "tipo", Py.or(x.get("tipo"), "parcela"),
                    "data_prevista", x.get("data_prevista"), "valor", Py.round(Py.num(x.get("valor")), 2), "forma", x.get("forma"),
                    "conta_id", cid, "banco", Py.truthy(banco) ? banco : x.get("banco"), "antecipado", Py.truthy(x.get("antecipado")),
                    "vezes", x.get("vezes"), "baixa_data", x.get("baixa_data"), "baixa_valor", x.get("baixa_valor"),
                    "desconto", Py.num(x.get("desconto")), "juros", Py.num(x.get("juros")), "multa", Py.num(x.get("multa")),
                    "conciliada", lk.contains(Py.toInt(x.get("n"))), "obs", x.get("obs")));
        }
        double recebido = 0, aberto = 0;
        for (Map<String, Object> x : lista) {
            if (Py.truthy(x.get("baixa_data"))) recebido += Py.num(x.get("baixa_valor") != null ? x.get("baixa_valor") : x.get("valor"));
            else aberto += (double) x.get("valor");
        }
        return Py.map("origem", origem, "ref", ref, "venda", Py.round(fp.venda(), 2), "parcelas", lista, "contas", contasLista,
                "formas", ContasBase.FORMAS, "recebido_antigo", Py.round(fp.antigo(), 2), "recebido", Py.round(recebido + fp.antigo(), 2),
                "programado_aberto", Py.round(aberto, 2), "nao_programado", Py.round(fp.venda() - fp.antigo() - recebido - aberto, 2));
    }

    static boolean digitos(Object v) {
        String s = Py.s(v);
        return !s.isEmpty() && s.chars().allMatch(Character::isDigit);
    }

    public static Map<String, Object> salvar(Conexao con, String origem, Object ref, Map<String, Object> d) {
        if (origem.equals("continua")) {
            salvarPlano.salvar(con, "continua", ref, Py.map("forma", d.get("forma"), "conta_id", d.get("conta_id")));
            return formaPagamento(con, origem, ref);
        }
        Fp fp = fpProjeto(con, origem, ref);
        List<Object> itensNovos = Py.asList(Py.or(d.get("parcelas"), List.of()));
        String refS = Py.str(ref);
        Map<Long, Map<String, Object>> atuais = new LinkedHashMap<>();
        for (Row x : con.execute("SELECT * FROM contas_parcelas WHERE origem=? AND ref=?", origem, refS).fetchall()) atuais.put(x.lng("n"), x.dict());
        Set<Long> lk = links(con, origem, ref);
        List<Map<String, Object>> validas = new ArrayList<>();
        double total = 0;
        for (int i = 1; i <= itensNovos.size(); i++) {
            Map<String, Object> x = Py.asMap(itensNovos.get(i - 1));
            String nome = "entrada".equals(x.get("tipo")) ? "Entrada" : "Parcela " + i;
            double v = Py.round(Py.num(x.get("valor")), 2);
            if (v <= 0) throw new IllegalArgumentException(nome + ": informe o valor.");
            String dp = ContasBase.dataOk(x.get("data_prevista"), nome + ": vencimento");
            if (dp == null) throw new IllegalArgumentException(nome + ": informe o vencimento.");
            String bd = ContasBase.dataOk(x.get("baixa_data"), nome + ": data do recebimento");
            Double bv = null;
            if (bd != null) bv = Py.num(x.get("baixa_valor")) > 0 ? Py.round(Py.num(x.get("baixa_valor")), 2) : v;
            Object cid = x.get("conta_id");
            Long cidL = cid == null || "".equals(cid) ? null : Py.toInt(cid);
            Long n = digitos(x.get("n")) && atuais.containsKey(Long.parseLong(Py.s(x.get("n")))) ? Long.parseLong(Py.s(x.get("n"))) : null;
            if (n != null && lk.contains(n)) {
                Map<String, Object> a = atuais.get(n);
                Object abd = Py.truthy(a.get("baixa_data")) ? a.get("baixa_data") : null;
                if (Math.abs(Py.num(a.get("valor")) - v) > 0.004 || !java.util.Objects.equals(abd, bd)) {
                    throw new IllegalArgumentException(nome + " está conciliada no banco: desfaça a conciliação para mudar valor ou recebimento.");
                }
            }
            Object vz = x.get("vezes");
            Long vezes = digitos(vz) && Long.parseLong(Py.s(vz)) > 1 ? Long.parseLong(Py.s(vz)) : null;
            String forma = Py.s(x.get("forma")).strip();
            String obs = Py.s(x.get("obs")).strip();
            validas.add(Py.map("n", n, "tipo", "entrada".equals(x.get("tipo")) ? "entrada" : "parcela", "data_prevista", dp, "valor", v,
                    "forma", forma.isEmpty() ? null : forma, "conta_id", cidL, "antecipado", Py.truthy(x.get("antecipado")) ? 1L : null,
                    "vezes", vezes, "baixa_data", bd, "baixa_valor", bv, "obs", obs.isEmpty() ? null : obs));
            total += bd != null ? bv : v;
        }
        if (total + fp.antigo() > fp.venda() + 0.01) {
            throw new IllegalArgumentException("A soma da entrada e das parcelas (" + Py.brl(total + fp.antigo()) + ") passa do valor da venda ("
                    + Py.brl(fp.venda()) + ").");
        }
        Set<Long> manter = new HashSet<>();
        for (Map<String, Object> x : validas) if (x.get("n") != null) manter.add((Long) x.get("n"));
        List<Long> removidas = new ArrayList<>();
        for (Long n : atuais.keySet()) if (!manter.contains(n)) removidas.add(n);
        for (Long n : removidas) {
            if (lk.contains(n)) throw new IllegalArgumentException("Uma parcela conciliada no banco foi removida: desfaça a conciliação antes de excluí-la.");
        }
        Db.comTrava(() -> {
            for (Long n : removidas) con.execute("DELETE FROM contas_parcelas WHERE origem=? AND ref=? AND n=?", origem, refS, n);
            Object mx0 = con.execute("SELECT MAX(n) FROM (SELECT n FROM contas_parcelas WHERE origem=? AND ref=? UNION ALL "
                    + "SELECT n FROM conc_link WHERE origem=? AND ref=? UNION ALL SELECT n FROM contas_ajustes WHERE origem=? AND ref=?) t",
                    origem, refS, origem, refS, origem, refS).fetchone().get(0);
            long mx = mx0 == null ? 0 : (long) Py.num(mx0);
            for (Long a : atuais.keySet()) mx = Math.max(mx, a);
            for (Map<String, Object> x : validas) {
                Object[] vals = {x.get("data_prevista"), x.get("valor"), x.get("forma"), x.get("conta_id"), x.get("tipo"), x.get("antecipado"),
                        x.get("vezes"), x.get("baixa_data"), x.get("baixa_valor"), x.get("obs")};
                if (x.get("n") != null) {
                    con.execute("UPDATE contas_parcelas SET data_prevista=?, valor=?, forma=?, conta_id=?, tipo=?, antecipado=?, vezes=?, "
                            + "baixa_data=?, baixa_valor=?, obs=? WHERE origem=? AND ref=? AND n=?", concat(vals, origem, refS, x.get("n")));
                } else {
                    mx++;
                    con.execute("INSERT INTO contas_parcelas (data_prevista, valor, forma, conta_id, tipo, antecipado, vezes, baixa_data, "
                            + "baixa_valor, obs, origem, ref, n) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)", concat(vals, origem, refS, mx));
                }
            }
            con.commit();
        });
        return formaPagamento(con, origem, ref);
    }

    static Object[] concat(Object[] a, Object... b) {
        Object[] out = new Object[a.length + b.length];
        System.arraycopy(a, 0, out, 0, a.length);
        System.arraycopy(b, 0, out, a.length, b.length);
        return out;
    }
}
