package br.com.lumeris.erp.fin;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Manutenção Preventiva por contrato (preventiva.py, 23/11/2026): o contrato é a tabela preventiva; os boletos são as
 * linhas de continua ligadas pelo contrato_id, com os custos divididos em partes iguais.
 */
public final class Preventiva {
    private Preventiva() {}

    public static final List<String> CUSTOS = List.of("instalacao", "material", "material_externo", "art");
    public static final List<String> COMUNS = List.of("id_contrato", "cliente", "empresa", "equipe", "mod_pagto");

    public static List<Map<String, Object>> boletos(Conexao con, Object cid) {
        return Row.dicts(con.execute("SELECT * FROM continua WHERE contrato_id=? ORDER BY vencimento, id", cid).fetchall());
    }

    static List<Double> dividir(double total, int n) {
        List<Double> out = new ArrayList<>();
        if (n <= 0) return out;
        double cada = Py.round(total / n, 2);
        for (int i = 0; i < n - 1; i++) out.add(cada);
        out.add(Py.round(total - cada * (n - 1), 2));
        return out;
    }

    static Object ouNada(double v) {
        return v == 0 ? null : v;
    }

    public static int gerarBoletos(Conexao con, long cid) {
        Row c0 = con.execute("SELECT * FROM preventiva WHERE id=?", cid).fetchone();
        if (c0 == null || !boletos(con, cid).isEmpty()) return 0;
        Map<String, Object> c = c0.dict();
        int n = (int) Py.num(c.get("parcelas"));
        double total = Py.num(c.get("venda_valor"));
        LocalDate primeiro = Py.parseDate(c.get("primeiro_vencimento"));
        if (n <= 0 || total <= 0 || primeiro == null) return 0;
        if (n > 120) throw new IllegalArgumentException("Nº de parcelas deve ficar entre 1 e 120.");
        Map<String, List<Double>> custos = new LinkedHashMap<>();
        for (String k : CUSTOS) custos.put(k, dividir(Py.num(c.get(k)), n));
        List<Double> valores = dividir(total, n);
        for (int i = 0; i < n; i++) {
            Map<String, Object> b = new LinkedHashMap<>();
            for (String k : COMUNS) b.put(k, c.get(k));
            b.put("contrato_id", cid);
            b.put("venda_valor", valores.get(i));
            b.put("_gerado", true);
            b.put("vencimento", Vigencia.maisMeses(primeiro, i).toString());
            b.put("observacao", "Parcela " + (i + 1) + "/" + n);
            for (String k : CUSTOS) b.put(k, ouNada(custos.get(k).get(i)));
            Tabelas.insert(con, "continua", b);
        }
        return n;
    }

    public static void depoisDeSalvar(Conexao con, long cid, Map<String, Object> d) {
        List<Map<String, Object>> bs = boletos(con, cid);
        if (bs.isEmpty()) {
            gerarBoletos(con, cid);
            return;
        }
        Map<String, Object> c = con.execute("SELECT * FROM preventiva WHERE id=?", cid).fetchone().dict();
        Map<String, Object> upd = new LinkedHashMap<>();
        for (String k : COMUNS) if (d.containsKey(k)) upd.put(k, c.get(k));
        List<String> mudou = new ArrayList<>();
        for (String k : CUSTOS) {
            if (!d.containsKey(k)) continue;
            double soma = 0;
            for (Map<String, Object> b : bs) soma += Py.num(b.get(k));
            if (Py.round(Py.num(d.get(k)), 2) != Py.round(soma, 2)) mudou.add(k);
        }
        Db.comTrava(() -> {
            if (!upd.isEmpty()) {
                StringBuilder set = new StringBuilder();
                for (String k : upd.keySet()) set.append(set.length() > 0 ? "," : "").append(k).append("=?");
                List<Object> args = new ArrayList<>(upd.values());
                args.add(cid);
                con.executeL("UPDATE continua SET " + set + " WHERE contrato_id=?", args);
            }
            for (String k : mudou) {
                List<Double> v = dividir(Py.num(c.get(k)), bs.size());
                for (int i = 0; i < bs.size(); i++) con.execute("UPDATE continua SET " + k + "=? WHERE id=?", ouNada(v.get(i)), bs.get(i).get("id"));
            }
            con.commit();
        });
    }

    public static void redistribuirCustos(Conexao con, Object cid) {
        Row c = con.execute("SELECT * FROM preventiva WHERE id=?", cid).fetchone();
        List<Map<String, Object>> bs = boletos(con, cid);
        if (c == null || bs.isEmpty()) return;
        Db.comTrava(() -> {
            for (String k : CUSTOS) {
                List<Double> v = dividir(Py.num(c.get(k)), bs.size());
                for (int i = 0; i < bs.size(); i++) con.execute("UPDATE continua SET " + k + "=? WHERE id=?", ouNada(v.get(i)), bs.get(i).get("id"));
            }
            con.commit();
        });
    }

    public static void podeExcluir(Conexao con, long cid) {
        List<Map<String, Object>> bs = boletos(con, cid);
        for (Map<String, Object> b : bs) {
            if (Py.s(b.get("status")).toUpperCase().equals("PAGO")) {
                throw new IllegalArgumentException("Este contrato tem boletos já recebidos. Encerre o contrato (Finalizado) em vez de excluir.");
            }
        }
        List<Object> ids = new ArrayList<>();
        for (Map<String, Object> b : bs) ids.add(Py.str(b.get("id")));
        if (!ids.isEmpty() && con.executeL("SELECT 1 FROM conc_link WHERE origem='continua' AND ref IN ("
                + String.join(",", java.util.Collections.nCopies(ids.size(), "?")) + ")", ids).fetchone() != null) {
            throw new IllegalArgumentException("Há boleto deste contrato conciliado com o extrato. Desvincule na Conciliação antes de excluir.");
        }
    }

    public static Map<Object, Map<String, Object>> resumo(Conexao con, Map<String, Object> p) {
        Map<Object, Map<String, Object>> out = new LinkedHashMap<>();
        for (Row b0 : con.execute("SELECT * FROM continua WHERE contrato_id IS NOT NULL").fetchall()) {
            Map<String, Object> b = b0.dict();
            Map<String, Object> s = out.computeIfAbsent(b.get("contrato_id"), k -> Py.map("n_boletos", 0L, "n_pagos", 0L, "total_boletos", 0.0,
                    "total_recebido", 0.0, "resultado", 0.0, "venda_paga", 0.0, "custo_total", 0.0, "nf_faltando", 0L, "proximo_vencimento", null));
            double v = Py.num(b.get("venda_valor"));
            Map<String, Object> cb = Projetos.calcContinua(b, p);
            s.put("n_boletos", (long) s.get("n_boletos") + 1);
            s.put("total_boletos", (double) s.get("total_boletos") + v);
            s.put("custo_total", (double) s.get("custo_total") + Py.num(cb.get("custo_total")));
            if (Py.s(b.get("status")).toUpperCase().equals("PAGO")) {
                s.put("n_pagos", (long) s.get("n_pagos") + 1);
                s.put("total_recebido", (double) s.get("total_recebido") + v);
                s.put("venda_paga", (double) s.get("venda_paga") + v);
                s.put("resultado", (double) s.get("resultado") + Py.num(cb.get("resultado")));
                if (Py.s(b.get("nf")).strip().isEmpty()) s.put("nf_faltando", (long) s.get("nf_faltando") + 1);
            } else {
                Object d = b.get("vencimento");
                if (Py.truthy(d) && (s.get("proximo_vencimento") == null || Py.str(d).compareTo(Py.str(s.get("proximo_vencimento"))) < 0)) {
                    s.put("proximo_vencimento", d);
                }
            }
        }
        return out;
    }

    public static Map<String, Object> calcContrato(Map<String, Object> r, Map<String, Object> s0, Map<String, Object> p) {
        Map<String, Object> s = s0 == null ? Map.of() : s0;
        double venda = Py.num(r.get("venda_valor"));
        double recebido = Py.round(Py.num(s.getOrDefault("total_recebido", 0.0)), 2);
        double vp = Py.num(s.getOrDefault("venda_paga", 0.0));
        Double margem = vp != 0 ? Py.num(s.getOrDefault("resultado", 0.0)) / vp : null;
        double tb = Py.num(s.getOrDefault("total_boletos", 0.0));
        return Py.map("n_boletos", s.getOrDefault("n_boletos", 0L), "n_pagos", s.getOrDefault("n_pagos", 0L),
                "parcelas_txt", s.getOrDefault("n_pagos", 0L) + "/" + s.getOrDefault("n_boletos", 0L) + " pagas",
                "total_boletos", Py.round(tb, 2), "total_recebido", recebido, "a_receber", Py.round(tb - recebido, 2),
                "diferenca_boletos", Py.round(venda - tb, 2), "custo_total", Py.round(Py.num(s.getOrDefault("custo_total", 0.0)), 2),
                "resultado", Py.round(Py.num(s.getOrDefault("resultado", 0.0)), 2), "margem", margem,
                "proximo_vencimento", s.get("proximo_vencimento"), "nf_faltando", s.getOrDefault("nf_faltando", 0L),
                "alerta", margem == null ? "" : (Py.round(margem, 6) < Py.round(Py.num(p.get("margem_minima")), 6) ? "NEGATIVO" : "OK"));
    }
}
