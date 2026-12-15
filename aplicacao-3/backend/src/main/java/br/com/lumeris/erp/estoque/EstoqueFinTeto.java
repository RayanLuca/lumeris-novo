package br.com.lumeris.erp.estoque;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Params;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Controle financeiro do estoque – teto mensal de compras e liberações (estoque_fin_teto.py), mais as constantes e
 * ajudantes dos estoque_fin_*. Também registrar_perda (estoque_fin.py).
 */
public final class EstoqueFinTeto {
    private EstoqueFinTeto() {}

    public static final List<String> MOTIVOS = List.of("Avaria / dano", "Extravio / furto", "Descarte / obsoleto", "Outro");
    public static final String CATEGORIA = "Materiais Aplicados na Prestação de Serviços";

    static boolean fora(Object fornecedor) {
        String f = EstoqueBase.norm(fornecedor);
        return EstoqueBase.FORA_FORNECEDOR.contains(f) || f.startsWith("RETORNO");
    }

    static String mes(Object v0, LocalDate hoje) {
        String v = Py.s(v0);
        if (v.matches("\\d{4}-\\d{2}") && Integer.parseInt(v.substring(5)) >= 1 && Integer.parseInt(v.substring(5)) <= 12) return v;
        return (hoje != null ? hoje : LocalDate.now()).toString().substring(0, 7);
    }

    // ------------------------------------------------------------------ configuração
    public static Map<String, Object> config(Conexao con, LocalDate hoje) {
        Map<String, Object> p = Params.get(con);
        Object desde = p.get("estoque_controle_desde");
        if (Py.parseDate(desde) == null) {
            desde = (hoje != null ? hoje : LocalDate.now()).withDayOfMonth(1).toString();
            Params.set(con, Py.map("estoque_controle_desde", desde));
        }
        return Py.map("teto", Py.round(Py.num(p.get("estoque_teto")), 2), "desde", desde);
    }

    public static Map<String, Object> salvarConfig(Conexao con, Map<String, Object> d) {
        Map<String, Object> v = new LinkedHashMap<>();
        if (d.containsKey("teto")) {
            double t = Py.num(d.get("teto"));
            if (t < 0) throw new IllegalArgumentException("O teto não pode ser negativo.");
            v.put("estoque_teto", Py.round(t, 2));
        }
        if (Py.truthy(d.get("desde"))) {
            LocalDate dd = Py.parseDate(d.get("desde"));
            if (dd == null) throw new IllegalArgumentException("Data de início inválida.");
            v.put("estoque_controle_desde", dd.toString());
        }
        if (!v.isEmpty()) Params.set(con, v);
        return config(con, null);
    }

    // ------------------------------------------------------------------ teto e liberações
    public static double comprasMes(Conexao con, String mes) {
        double s = 0;
        for (Row r : con.execute("SELECT fornecedor, SUM(qtd*preco_unit) v FROM estoque_entradas WHERE substr(data,1,7)=? GROUP BY fornecedor", mes)) {
            if (!fora(r.get("fornecedor"))) s += r.num("v");
        }
        return Py.round(s, 2);
    }

    /** Situação do teto no mês; extra = compra que ainda vai entrar. */
    public static Map<String, Object> teto(Conexao con, Object mes0, double extra, LocalDate hoje) {
        String mes = mes(mes0, hoje);
        double t = (Double) config(con, hoje).get("teto");
        Map<String, Double> lib = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT status, SUM(valor) v FROM estoque_liberacoes WHERE mes=? GROUP BY status", mes)) lib.put(Py.str(r.get("status")), r.num("v"));
        double comp = comprasMes(con, mes);
        double liberada = lib.getOrDefault("liberada", 0.0), pendente = lib.getOrDefault("pendente", 0.0);
        double limite = Py.round(t + liberada, 2);
        double exc = t > 0 ? Py.round(Math.max(comp + extra - limite, 0), 2) : 0.0;
        return Py.map("mes", mes, "teto", t, "liberado", Py.round(liberada, 2), "pendente", Py.round(pendente, 2), "compras", comp, "limite", limite,
                "disponivel", t > 0 ? (Object) Py.round(Math.max(limite - comp, 0), 2) : null, "excedente", exc,
                "precisa", Py.round(Math.max(exc - pendente, 0), 2), "usado_pct", limite > 0 ? (Object) Py.round(comp / limite * 100, 1) : null);
    }

    public static long pedirLiberacao(Conexao con, Map<String, Object> d, LocalDate hoje) {
        double valor = Py.round(Py.num(d.get("valor")), 2);
        String motivo = Py.s(d.get("motivo")).strip();
        if (valor <= 0) throw new IllegalArgumentException("Informe o valor a liberar.");
        if (motivo.isEmpty()) throw new IllegalArgumentException("Informe o motivo da compra acima do teto.");
        return Db.comTrava(() -> {
            long lid = con.execute("INSERT INTO estoque_liberacoes (mes, valor, origem, fornecedor, nf_id, motivo, pedido_por, pedido_em) VALUES (?,?,?,?,?,?,?,?)",
                    mes(d.get("mes"), hoje), valor, Py.or(d.get("origem"), "previa"), EstoqueBase.txtOuNulo(d.get("fornecedor")), d.get("nf_id"),
                    motivo, EstoqueBase.txtOuNulo(d.get("por")), EstoqueBase.agora()).lastrowid;
            con.commit();
            return lid;
        });
    }

    public static Map<String, Object> decidirLiberacao(Conexao con, long lid, Map<String, Object> d) {
        Object st = d.get("status");
        if (st == null || !List.of("liberada", "recusada", "pendente").contains(st)) throw new IllegalArgumentException("Decisão inválida.");
        if (con.execute("SELECT 1 FROM estoque_liberacoes WHERE id=?", lid).fetchone() == null) {
            throw new IllegalArgumentException("Pedido de liberação não encontrado.");
        }
        Db.comTrava(() -> {
            con.execute("UPDATE estoque_liberacoes SET status=?, decidido_por=?, decidido_em=?, obs=? WHERE id=?", st, EstoqueBase.txtOuNulo(d.get("por")),
                    !"pendente".equals(st) ? EstoqueBase.agora() : null, EstoqueBase.txtOuNulo(d.get("obs")), lid);
            con.commit();
        });
        return Py.map("ok", true);
    }

    public static List<Map<String, Object>> liberacoes(Conexao con, Object mes) {
        String sql = "SELECT l.*, n.numero nf FROM estoque_liberacoes l LEFT JOIN estoque_nf n ON n.id=l.nf_id";
        List<Object> args = new ArrayList<>();
        if (Py.truthy(mes)) {
            sql += " WHERE l.mes=?";
            args.add(mes);
        }
        return Row.dicts(con.executeL(sql + " ORDER BY (l.status='pendente') DESC, l.id DESC", args).fetchall());
    }

    // ------------------------------------------------------------------ perdas (estoque_fin.registrar_perda)
    public static long registrarPerda(Conexao con, Map<String, Object> d) {
        String motivo = Py.s(d.get("motivo")).strip();
        if (!MOTIVOS.contains(motivo)) throw new IllegalArgumentException("Escolha o motivo da perda.");
        Long cid = EstoqueDestinos.centroPerdas(con, true);
        String obs = Py.s(d.get("obs")).strip();
        long sid = Estoque.salvarSaida(con, Py.map("data", Py.or(d.get("data"), LocalDate.now().toString()), "quem", d.get("quem"), "destino", "centro:" + cid,
                "item_id", d.get("item_id"), "qtd", d.get("qtd"), "obs", "Perda: " + motivo + (obs.isEmpty() ? "" : " — " + obs)), null);
        Db.comTrava(() -> {
            con.execute("UPDATE estoque_saidas SET motivo=? WHERE id=?", motivo, sid);
            con.commit();
        });
        return sid;
    }
}
