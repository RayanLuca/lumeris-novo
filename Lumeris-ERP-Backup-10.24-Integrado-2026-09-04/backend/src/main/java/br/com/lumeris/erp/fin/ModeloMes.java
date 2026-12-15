package br.com.lumeris.erp.fin;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import java.text.Normalizer;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.BiConsumer;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * Modelo fixo dos Custos fixos / variáveis (modelo_mes.py): quando o mês começa, cada linha ativa do modelo vira uma linha
 * de Custos (AGENDADO) com o valor do mês anterior como previsão. A semente da planilha já vem no V2__dados_iniciais.
 */
public final class ModeloMes {
    private ModeloMes() {}

    private static final Logger LOG = Logger.getLogger(ModeloMes.class.getName());
    public static final String INICIO_PADRAO = "2026-12";

    /** db.make_backup(con, motivo) — bloco de arquivos/backup: ainda não passado; padrão não faz nada. */
    public static volatile BiConsumer<Conexao, String> backup = (con, motivo) -> {};

    static String norm(Object s) {
        String t = Normalizer.normalize(Py.s(s), Normalizer.Form.NFKD).replaceAll("[^\\x00-\\x7F]", "").toLowerCase();
        t = t.replaceAll("\\b\\d{1,2}\\s*/\\s*\\d{1,2}\\b", " ");
        return t.replaceAll("[^a-z0-9]+", " ").strip();
    }

    static int[] ym(Object s) {
        try {
            String[] p = Py.str(s).split("-", -1);
            if (p.length < 2) return null;
            return new int[]{(int) Py.toInt(p[0]), (int) Py.toInt(p[1])};
        } catch (RuntimeException e) {
            return null;
        }
    }

    static int cmp(int[] a, int[] b) {
        return a[0] != b[0] ? Integer.compare(a[0], b[0]) : Integer.compare(a[1], b[1]);
    }

    static String zfill2(Object v) {
        String s = Py.s(v);
        return s.length() >= 2 ? s : "0".repeat(2 - s.length()) + s;
    }

    /** (texto da parcela no mês, acabou?) */
    public static Object[] parcelaNoMes(Map<String, Object> t, int ano, int mes) {
        String p = Py.s(t.get("parcela")).strip();
        int[] ref = ym(t.get("parcela_ref"));
        if (p.isEmpty() || !p.contains("/")) return new Object[]{null, false};
        int x, tot;
        try {
            String[] ps = p.split("/", -1);
            x = (int) Py.toInt(ps[0]);
            tot = (int) Py.toInt(ps[1]);
        } catch (RuntimeException e) {
            return new Object[]{null, false};
        }
        if (ref != null) x += (ano * 12 + mes) - (ref[0] * 12 + ref[1]);
        if (x < 1 || x > tot) return new Object[]{null, true};
        return new Object[]{x + "/" + tot, false};
    }

    public static int[] inicio(Conexao con) {
        Row v = con.execute("SELECT valor FROM params WHERE chave='modelo_inicio'").fetchone();
        int[] r = ym(v != null ? v.get(0) : INICIO_PADRAO);
        return r != null ? r : ym(INICIO_PADRAO);
    }

    public static Map<String, Object> gerarMes(Conexao con, int ano, int mes, boolean simular) {
        if (simular) return gerar(con, ano, mes, true);
        return Db.transacaoImediata(con, () -> gerar(con, ano, mes, false));
    }

    static Map<String, Object> gerar(Conexao con, int ano, int mes, boolean simular) {
        int pa = mes > 1 ? ano : ano - 1, pm = mes > 1 ? mes - 1 : 12;
        List<Map<String, Object>> modelo = Row.dicts(con.execute("SELECT * FROM custos_modelo WHERE COALESCE(ativo,1)=1 ORDER BY ordem, id").fetchall());
        Set<Object> ja = new HashSet<>();
        for (Row r : con.execute("SELECT modelo_id FROM custos WHERE ano=?::bigint AND mes=?::bigint AND modelo_id IS NOT NULL", ano, mes)) ja.add(r.get(0));
        List<Map<String, Object>> anteriores = Row.dicts(con.execute("SELECT * FROM custos WHERE ano=?::bigint AND mes=?::bigint ORDER BY id", pa, pm).fetchall());
        Set<Object> usados = new HashSet<>();
        List<Object[]> criar = new ArrayList<>();
        for (Map<String, Object> t : modelo) {
            if (ja.contains(t.get("id"))) continue;
            Object[] pn = parcelaNoMes(t, ano, mes);
            if ((Boolean) pn[1]) continue;
            Map<String, Object> a = anterior(t, anteriores, usados);
            if (a != null) usados.add(a.get("id"));
            criar.add(new Object[]{t, pn[0], a != null ? Py.num(a.get("valor")) : 0.0});
        }
        if (simular) return Py.map("a_criar", (long) criar.size(), "destino", List.of((long) ano, (long) mes), "modelo", (long) modelo.size());
        for (Object[] c : criar) {
            @SuppressWarnings("unchecked")
            Map<String, Object> t = (Map<String, Object>) c[0];
            String venc = null;
            try {
                Double f = Py.pyFloat(Py.s(t.get("dia")).strip());
                if (f != null && !f.isNaN()) {
                    int dia = (int) (double) f;
                    int ult = LocalDate.of(ano, mes, 1).lengthOfMonth();
                    venc = LocalDate.of(ano, mes, Math.min(Math.max(dia, 1), ult)).toString();
                }
            } catch (RuntimeException ignored) {
                // dia inválido: sem vencimento
            }
            con.execute("INSERT INTO custos (ano, mes, codigo, descricao, empresa, valor, dia, status, vencimento, fornecedor, conta_id, parcela, "
                    + "observacao, modelo_id) VALUES (?,?,?,?,?,?,?, 'AGENDADO', ?,?,?,?,?,?)", ano, mes, t.get("codigo"), t.get("descricao"), t.get("empresa"),
                    Py.round((double) c[2], 2), t.get("dia") == null ? null : Py.str(t.get("dia")), venc, t.get("fornecedor"), t.get("conta_id"), c[1],
                    t.get("observacao"), t.get("id"));
        }
        return Py.map("criados", (long) criar.size(), "destino", List.of((long) ano, (long) mes));
    }

    static Map<String, Object> anterior(Map<String, Object> t, List<Map<String, Object>> anteriores, Set<Object> usados) {
        for (Map<String, Object> r : anteriores) {
            if (Objects.equals(r.get("modelo_id"), t.get("id")) && !usados.contains(r.get("id"))) return r;
        }
        List<Map<String, Object>> cands = new ArrayList<>();
        for (Map<String, Object> r : anteriores) {
            if (!usados.contains(r.get("id")) && !Py.truthy(r.get("modelo_id")) && norm(r.get("descricao")).equals(norm(t.get("descricao")))
                    && Objects.equals(r.get("empresa"), t.get("empresa"))) cands.add(r);
        }
        if (cands.isEmpty()) {
            List<Map<String, Object>> c3 = new ArrayList<>();
            for (Map<String, Object> r : anteriores) {
                if (!usados.contains(r.get("id")) && !Py.truthy(r.get("modelo_id")) && Objects.equals(r.get("codigo"), t.get("codigo"))
                        && Objects.equals(r.get("empresa"), t.get("empresa")) && zfill2(r.get("dia")).equals(zfill2(t.get("dia")))) c3.add(r);
            }
            cands = c3.size() == 1 ? c3 : new ArrayList<>();
        }
        String dt = zfill2(t.get("dia"));
        cands.sort(Comparator.comparing((Map<String, Object> r) -> !zfill2(r.get("dia")).equals(dt)));
        return cands.isEmpty() ? null : cands.get(0);
    }

    private static volatile int[] feito;

    /** Roda sozinho: na primeira chamada de cada mês (a partir do início do modelo) abre o mês. Gancho Rotas.garantirMes. */
    public static void garantirMesAtual(Conexao con) {
        LocalDate hoje = LocalDate.now();
        int[] alvo = {hoje.getYear(), hoje.getMonthValue()};
        int[] f = feito;
        if (f != null && cmp(f, alvo) == 0) return;
        try {
            if (cmp(alvo, inicio(con)) >= 0) {
                Row r = con.execute("SELECT valor FROM params WHERE chave='modelo_ultimo_mes'").fetchone();
                if (precisa(r, alvo)) {
                    try {
                        backup.accept(con, "antes_abrir_mes");
                    } catch (RuntimeException ignored) {
                        // o backup não impede abrir o mês
                    }
                    Db.transacaoImediata(con, () -> {
                        Row r2 = con.execute("SELECT valor FROM params WHERE chave='modelo_ultimo_mes'").fetchone();
                        if (precisa(r2, alvo)) {
                            gerar(con, alvo[0], alvo[1], false);
                            con.execute("INSERT INTO params (chave, valor) VALUES ('modelo_ultimo_mes', ?) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor",
                                    String.format("%d-%02d", alvo[0], alvo[1]));
                        }
                    });
                }
            }
            feito = alvo;
        } catch (RuntimeException e) {
            LOG.log(Level.WARNING, "modelo_mes.garantir_mes_atual", e);
        }
    }

    static boolean precisa(Row r, int[] alvo) {
        if (r == null) return true;
        int[] u = ym(r.get(0));
        return cmp(u != null ? u : new int[]{0, 0}, alvo) < 0;
    }
}
