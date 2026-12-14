package br.com.lumeris.erp.banco;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Json;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import java.text.Normalizer;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Bloco Banco – peças comuns (banco_base.py): constantes, data/hora de gravação, normalização de texto, leitura de uma
 * conta financeira e de uma linha do extrato, a chave de um título e as baixas feitas sem extrato.
 */
public final class BancoBase {
    private BancoBase() {}

    public static final List<String> TIPOS_CONTA = List.of("Caixa", "Conta corrente", "Poupança", "Cartão de crédito", "Aplicação", "Outra");
    public static final List<String> SITUACOES = List.of("todas", "recebido", "pago", "transferido", "aberto", "nao_conciliado");
    /** marca da movimentação criada na conta de aplicação (some ao desfazer a transferência) */
    public static final String ESPELHO = "[espelho]";

    public static String agora() {
        return Py.agoraIso();
    }

    /** _norm: sem acento, minúsculo, espaços simples. */
    public static String norm(Object s) {
        String t = Normalizer.normalize(s == null ? "" : (Py.truthy(s) ? Py.str(s) : ""), Normalizer.Form.NFKD).replaceAll("[^\\x00-\\x7F]", "");
        String[] ps = t.toLowerCase().strip().split("\\s+");
        return String.join(" ", ps).strip();
    }

    // ------------------------------------------------------------------ conversões (Long do banco, int() do Python)
    /** int(x) do Python: None dá TypeError (aqui IllegalStateException, que vira erro interno como no Python). */
    public static long intPy(Object x) {
        if (x == null) throw new IllegalStateException("int() argument must be a string or a number, not 'NoneType'");
        return Py.toInt(x);
    }

    public static Long lng(Object x) {
        if (x == null) return null;
        if (x instanceof Number n && !(x instanceof Double) && !(x instanceof Float)) return n.longValue();
        try {
            return Py.toInt(x);
        } catch (RuntimeException e) {
            return null;
        }
    }

    public static double d(Object x) {
        return x == null ? 0.0 : Py.toFloat(x);
    }

    public static boolean vazio(Object x) {
        return x == null || "".equals(x);
    }

    // ====================================================================== contas financeiras
    public static Map<String, Object> conta(Conexao con, Object cid) {
        Row r = con.execute("SELECT * FROM contas_fin WHERE id=?", cid).fetchone();
        if (r == null) throw new IllegalArgumentException("Conta financeira não encontrada.");
        Map<String, Object> dd = r.dict();
        dd.put("config", lerConfig(dd.get("config")));
        return dd;
    }

    static Object lerConfig(Object raw) {
        if (!Py.truthy(raw)) return null;
        try {
            return Json.ler(Py.str(raw));
        } catch (RuntimeException e) {
            return null;
        }
    }

    /** 1º/12/2026: só conta corrente tem o saldo à mostra e entra nos totais. */
    public static boolean saldoExposto(Object tipo) {
        return Py.s(tipo).strip().toLowerCase().startsWith("conta corrente");
    }

    public static Set<Long> idsExpostas(Conexao con) {
        Set<Long> out = new LinkedHashSet<>();
        for (Row r : con.execute("SELECT id, tipo FROM contas_fin")) if (saldoExposto(r.get("tipo"))) out.add(r.lng("id"));
        if (out.isEmpty()) out.add(-1L);
        return out;
    }

    public static Map<Long, List<Map<String, Object>>> linksPorMov(Conexao con) {
        Map<Long, List<Map<String, Object>>> out = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT * FROM conc_link ORDER BY id")) {
            out.computeIfAbsent(r.lngOrNull("mov_id"), k -> new ArrayList<>()).add(r.dict());
        }
        return out;
    }

    /** Pagamentos/recebimentos baixados à mão numa conta financeira e ainda sem linha de extrato conciliada. */
    public static List<Map<String, Object>> baixasSemExtrato(Conexao con, LocalDate hoje, List<Map<String, Object>> tits) {
        if (hoje == null) hoje = LocalDate.now();
        if (tits == null) tits = Ganchos.itensDe(con, hoje);
        Map<Long, Object> emp = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT id, empresa FROM contas_fin")) emp.put(r.lng("id"), r.get("empresa"));
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> t : tits) {
            if (!"Baixado".equals(t.get("status")) || t.get("link_mov") != null || Py.truthy(t.get("sem_valor"))) continue;
            Long cid = Py.truthy(t.get("conta_id")) ? lng(t.get("conta_id")) : null;
            if (cid == null || !emp.containsKey(cid) || !Py.truthy(t.get("baixa_data"))) continue;
            boolean rec = "receber".equals(t.get("tipo"));
            double v = Py.num(rec && t.get("valor_caixa") != null ? t.get("valor_caixa") : t.get("valor"));
            out.add(Py.map("conta_id", cid, "empresa", emp.get(cid), "data", t.get("baixa_data"), "chave", chave(t),
                    "valor", Py.round(rec ? v : -v, 2)));
        }
        return out;
    }

    public static List<Map<String, Object>> baixasSemExtrato(Conexao con) {
        return baixasSemExtrato(con, null, null);
    }

    public static Map<String, Object> mov(Conexao con, Object movId) {
        Row r = con.execute("SELECT * FROM extrato_mov WHERE id=?", movId).fetchone();
        if (r == null) throw new IllegalArgumentException("Movimentação não encontrada.");
        return r.dict();
    }

    public static String chave(Map<String, Object> t) {
        Object n = t.get("n");
        return Py.str(t.get("origem")) + ":" + Py.str(t.get("ref")) + ":" + (Py.truthy(n) ? Py.toInt(n) : 0);
    }
}
