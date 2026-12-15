package br.com.lumeris.erp.estoque;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import java.math.BigDecimal;
import java.math.MathContext;
import java.math.RoundingMode;
import java.text.Normalizer;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Bloco Estoque – peças comuns (estoque_base.py): constantes, normalização de texto, ID do projeto no texto, data/hora,
 * custo médio do dia e o saldo de cada item. Também os ajudantes de formatação do Python ({x:g}, %d/%m/%Y) usados no bloco.
 */
public final class EstoqueBase {
    private EstoqueBase() {}

    private static final Pattern ESPACOS = Pattern.compile("\\s+");
    public static final List<String> PROJ_TABS = List.of("instalacao", "manutencao");
    public static final Map<String, String> ROTULO_TAB = Map.of("instalacao", "Instalação", "manutencao", "Manutenção");
    public static final List<String> TIPOS = List.of("MATERIAL", "USO_INTERNO", "PATRIMONIO");
    public static final int VIDA_UTIL_PADRAO = 60;
    public static final Set<String> CATEGORIAS_USO_INTERNO = Set.of("EPI", "UNIFORME", "LIMPEZA", "COPA", "MATERIAL ESCRITORIO", "CARRO");
    public static final String AJUSTE = "Ajuste de inventário";
    public static final String PERDAS = "Perdas de estoque";
    public static final Set<String> FORA_FORNECEDOR = Set.of("RETORNO OBRA", norm(AJUSTE));
    public static final int DIAS_CONSUMO = 90, DIAS_MIN = 15, DIAS_MAX = 60, DIAS_ALERTA = 30;

    // ------------------------------------------------------------------ tipo do produto
    public static String tipoPadrao(Object categoria) {
        return CATEGORIAS_USO_INTERNO.contains(norm(categoria)) ? "USO_INTERNO" : "MATERIAL";
    }

    /** "chave" in item.keys() ? item[chave] : None */
    static Object campo(Map<String, Object> m, String k) {
        return m.containsKey(k) ? m.get(k) : null;
    }

    public static String tipoDe(Map<String, Object> item) {
        Object t = campo(item, "tipo");
        if ("FERRAMENTA".equals(t)) t = "PATRIMONIO";
        return Py.truthy(t) ? Py.str(t) : tipoPadrao(campo(item, "categoria"));
    }

    public static boolean deGiro(Map<String, Object> item) {
        return tipoDe(item).equals("MATERIAL");
    }

    // ------------------------------------------------------------------ texto

    /** _norm: sem acento, espaços simples, MAIÚSCULAS. */
    public static String norm(Object s) {
        String t = Normalizer.normalize(Py.s(s), Normalizer.Form.NFKD);
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < t.length(); i++) if (t.charAt(i) < 128) b.append(t.charAt(i));
        return ESPACOS.matcher(b.toString()).replaceAll(" ").strip().toUpperCase();
    }

    public record ChaveId(String prefixo, long numero, String mes, String ano) {}

    private static final Pattern CHAVE = Pattern.compile("([A-Z]+)\\s*-?\\s*0*(\\d+)\\s*-\\s*(\\d{1,2})\\s*-\\s*(\\d{2})");

    /** 'IE 1251-07-26- Salvador' -> (IE, 1251, 07, 26); null se não tiver um ID de projeto. */
    public static ChaveId chaveId(Object s) {
        Matcher m = CHAVE.matcher(norm(s));
        if (!m.lookingAt()) return null;
        String mes = m.group(3).length() < 2 ? "0" + m.group(3) : m.group(3);
        return new ChaveId(m.group(1), Long.parseLong(m.group(2)), mes, m.group(4));
    }

    static String agora() {
        return Py.agoraTxt();
    }

    /** _data: data em AAAA-MM-DD ou ValueError "<nome> inválida." */
    public static String data(Object v, String nome) {
        LocalDate d = Py.parseDate(v);
        if (d == null) throw new IllegalArgumentException(nome + " inválida.");
        return d.toString();
    }

    public static String data(Object v) {
        return data(v, "Data");
    }

    /** f"{date.fromisoformat(iso):%d/%m/%Y}" */
    static String br(String iso) {
        LocalDate d = isoDate(iso);
        return String.format("%02d/%02d/%04d", d.getDayOfMonth(), d.getMonthValue(), d.getYear());
    }

    /** date.fromisoformat (ValueError com a mesma mensagem do Python). */
    public static LocalDate isoDate(Object iso) {
        try {
            return LocalDate.parse(Py.str(iso));
        } catch (RuntimeException e) {
            throw new IllegalArgumentException("Invalid isoformat string: '" + Py.str(iso) + "'");
        }
    }

    /** f"{x:g}" do Python (6 algarismos significativos, sem zeros à direita). */
    public static String g(double x) {
        if (Double.isNaN(x)) return "nan";
        if (Double.isInfinite(x)) return x > 0 ? "inf" : "-inf";
        if (x == 0) return (1 / x < 0) ? "-0" : "0";
        BigDecimal bd = new BigDecimal(x).round(new MathContext(6, RoundingMode.HALF_EVEN));
        int exp = bd.precision() - bd.scale() - 1;
        if (exp >= -4 && exp < 6) {
            String s = bd.setScale(Math.max(5 - exp, 0), RoundingMode.HALF_EVEN).toPlainString();
            if (s.contains(".")) s = s.replaceAll("0+$", "").replaceAll("\\.$", "");
            return s;
        }
        BigDecimal mant = bd.movePointLeft(exp);
        String ms = mant.setScale(5, RoundingMode.HALF_EVEN).toPlainString().replaceAll("0+$", "").replaceAll("\\.$", "");
        return ms + "e" + (exp < 0 ? "-" : "+") + (Math.abs(exp) < 10 ? "0" : "") + Math.abs(exp);
    }

    /** d.get(k) in (0, False, "0") */
    static boolean zeroFalso(Object v) {
        if (v instanceof Boolean b) return !b;
        if (v instanceof Number n) return n.doubleValue() == 0;
        return "0".equals(v);
    }

    /** (d.get(k) or "").strip() or None */
    static String txtOuNulo(Object v) {
        String s = Py.s(v).strip();
        return s.isEmpty() ? null : s;
    }

    /** int(d.get(k) or 0) */
    static long inteiro(Object v) {
        return Py.toInt(Py.or(v, 0L));
    }

    static Long idOuNulo(Object v) {
        return v == null ? null : Py.toInt(v);
    }

    /** ",".join("?" * n) */
    static String marcas(int n) {
        return String.join(",", java.util.Collections.nCopies(n, "?"));
    }

    // ------------------------------------------------------------------ custo médio e saldos
    public record Ent(String data, double qtd, double preco) {}

    public static Map<Long, List<Ent>> entradasPorItem(Conexao con) {
        Map<Long, List<Ent>> out = new LinkedHashMap<>();
        for (Row e : con.execute("SELECT item_id, data, qtd, preco_unit FROM estoque_entradas ORDER BY data, id")) {
            out.computeIfAbsent(e.lng("item_id"), k -> new ArrayList<>()).add(new Ent(e.str("data"), e.num("qtd"), e.num("preco_unit")));
        }
        return out;
    }

    public static double custoNoDia(Map<String, Object> item, List<Ent> entradas, String data) {
        double si = Py.num(item.get("saldo_inicial")), ci = Py.num(item.get("custo_inicial"));
        double q = si, v = si * ci;
        for (Ent e : entradas) {
            if (data == null || e.data().compareTo(data) <= 0) {
                q += e.qtd();
                v += e.qtd() * e.preco();
            }
        }
        return q > 0 ? Py.round(v / q, 4) : Py.round(ci, 4);
    }

    public static double custoNoDia(Conexao con, long itemId, String data) {
        Row it = con.execute("SELECT * FROM estoque_itens WHERE id=?", itemId).fetchone();
        if (it == null) throw new IllegalArgumentException("Item não encontrado.");
        return custoNoDia(it, entradasPorItem(con).getOrDefault(itemId, List.of()), data);
    }

    /** Cada item com entradas, saídas (menos devoluções), saldo, custo médio, valor e situação. Usado por Relatórios. */
    public static List<Map<String, Object>> itens(Conexao con) {
        Map<Long, List<Ent>> ent = entradasPorItem(con);
        Map<Long, double[]> sai = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT item_id, SUM(qtd) q, SUM(valor) v FROM estoque_saidas GROUP BY item_id")) {
            sai.put(r.lng("item_id"), new double[]{r.num("q"), r.num("v")});
        }
        for (Row r : con.execute("SELECT s.item_id, SUM(d.qtd) q FROM estoque_devolucoes d JOIN estoque_saidas s ON s.id=d.saida_id GROUP BY s.item_id")) {
            double[] qv = sai.getOrDefault(r.lng("item_id"), new double[]{0.0, 0.0});
            sai.put(r.lng("item_id"), new double[]{qv[0] - r.num("q"), qv[1]});
        }
        List<Map<String, Object>> out = new ArrayList<>();
        for (Row it : con.execute("SELECT * FROM estoque_itens ORDER BY nome COLLATE NOCASE")) {
            long id = it.lng("id");
            List<Ent> e = ent.getOrDefault(id, List.of());
            double qEnt = 0;
            for (Ent x : e) qEnt += x.qtd();
            double qSai = sai.getOrDefault(id, new double[]{0.0, 0.0})[0];
            double saldo = Py.round(it.num("saldo_inicial") + qEnt - qSai, 4);
            double cm = custoNoDia(it, e, null);
            double mn = it.num("minimo"), mx = it.num("maximo");
            boolean abaixo = mn > 0 && saldo < mn;
            Map<String, Object> d = it.dict();
            d.put("tipo", tipoDe(it));
            d.put("entradas", Py.round(qEnt, 4));
            d.put("saidas", Py.round(qSai, 4));
            d.put("saldo", saldo);
            d.put("custo_medio", Py.round(cm, 4));
            d.put("valor", Py.round(Math.max(saldo, 0) * cm, 2));
            d.put("status", saldo < 0 ? "NEGATIVO" : abaixo ? "COMPRAR" : "OK");
            d.put("abaixo_min", abaixo);
            d.put("acima_max", mx > 0 && saldo > mx);
            d.put("zerado", saldo <= 0);
            out.add(d);
        }
        return out;
    }

    static double d(Map<String, Object> m, String k) {
        return Py.num(m.get(k));
    }

    static Map<Long, Map<String, Object>> porId(List<Map<String, Object>> its) {
        Map<Long, Map<String, Object>> out = new LinkedHashMap<>();
        for (Map<String, Object> i : its) out.put(Py.toInt(i.get("id")), i);
        return out;
    }
}
