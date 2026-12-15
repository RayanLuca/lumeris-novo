package br.com.lumeris.erp.banco;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Json;
import br.com.lumeris.erp.base.Params;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.Charset;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Conciliação bancária (conciliacao.py): leitura dos extratos (texto/CSV, OFX, XLSX), extrato unificado e cruzamento com
 * os lançamentos (contas a pagar/receber). Mesmas regras da planilha Conciliacao_Bancaria.
 *
 * Usadas por outros blocos (públicas e estáticas): extratoUnificado, lancamentosComStatus, extratoComStatus, painel,
 * getConfig, saveConfig, titulosConciliados, conciliar (cruzamento), cadastrarLancamento, parseValor, categoriaSugerida.
 */
public final class Conciliacao {
    private Conciliacao() {}

    public static final List<String> BANCOS = List.of("ILUMINAR", "LUMERIS");
    public static final int MAX_COLS = 26;
    static final Map<String, String> ALIAS = Map.of("INTER", "ILUMINAR", "SANTANDER", "LUMERIS");
    static final List<String> ORIGENS_COM_DATA_PENDENTE = java.util.Arrays.asList("instalacao", "manutencao", "continua", "seguros");

    public static String normBanco(Object x) {
        String k = Py.s(x).strip().toUpperCase();
        k = ALIAS.getOrDefault(k, k);
        return BANCOS.contains(k) ? k : null;
    }

    // ------------------------------------------------------------------ leitura de arquivos
    static Object cleanCell(Object v) {
        if (v instanceof LocalDate d) return d.toString();
        if (v instanceof java.time.LocalDateTime t) return t.toLocalDate().toString();
        if (v instanceof String s) {
            s = s.strip();
            return s.isEmpty() ? null : s;
        }
        return v;
    }

    static String decode(byte[] content) {
        int ini = content.length >= 3 && (content[0] & 0xFF) == 0xEF && (content[1] & 0xFF) == 0xBB && (content[2] & 0xFF) == 0xBF ? 3 : 0;
        for (Charset cs : List.of(StandardCharsets.UTF_8, Charset.forName("windows-1252"))) {
            try {
                int off = cs == StandardCharsets.UTF_8 ? ini : 0;
                return cs.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT)
                        .decode(ByteBuffer.wrap(content, off, content.length - off)).toString();
            } catch (CharacterCodingException e) {
                // próxima
            }
        }
        return new String(content, StandardCharsets.ISO_8859_1);
    }

    private static final Pattern QUEBRAS = Pattern.compile("\r\n|[\n\r\u000b\u000c\u001c\u001d\u001e\u0085  ]");

    /** str.splitlines() do Python. */
    static List<String> splitlines(String text) {
        List<String> l = new ArrayList<>(Arrays.asList(QUEBRAS.split(text, -1)));
        if (!l.isEmpty() && l.get(l.size() - 1).isEmpty()) l.remove(l.size() - 1);
        return l;
    }

    static int conta(String s, char c) {
        int n = 0;
        for (int i = 0; i < s.length(); i++) if (s.charAt(i) == c) n++;
        return n;
    }

    /** Texto colado (do Excel = tabulações) ou CSV (ponto e vírgula / vírgula). */
    public static List<List<Object>> gridFromText(String text) {
        List<String> lines = splitlines(text);
        String sample = String.join("\n", lines.subList(0, Math.min(30, lines.size())));
        char delim = ';';
        int melhor = -1;
        for (char d : new char[]{';', '\t', ','}) {
            int c = conta(sample, d);
            if (c > melhor) {
                melhor = c;
                delim = d;
            }
        }
        if (conta(sample, delim) == 0) delim = ';';
        List<List<Object>> rows = new ArrayList<>();
        for (List<String> rec : csv(String.join("\n", lines), delim)) {
            List<Object> cells = new ArrayList<>();
            for (int i = 0; i < Math.min(rec.size(), MAX_COLS); i++) cells.add(cleanCell(rec.get(i)));
            rows.add(cells);
        }
        return rows;
    }

    /** csv.reader do Python (dialeto excel: aspas duplas, "" dentro de aspas, linha vazia = registro vazio). */
    static List<List<String>> csv(String s, char delim) {
        List<List<String>> out = new ArrayList<>();
        List<String> rec = new ArrayList<>();
        StringBuilder f = new StringBuilder();
        boolean emAspas = false, inicioCampo = true, temAlgo = false;
        int i = 0, n = s.length();
        while (i < n) {
            char c = s.charAt(i);
            if (emAspas) {
                if (c == '"') {
                    if (i + 1 < n && s.charAt(i + 1) == '"') {
                        f.append('"');
                        i += 2;
                        continue;
                    }
                    emAspas = false;
                } else f.append(c);
                i++;
                continue;
            }
            if (c == '"' && inicioCampo) {
                emAspas = true;
                inicioCampo = false;
                temAlgo = true;
            } else if (c == delim) {
                rec.add(f.toString());
                f.setLength(0);
                inicioCampo = true;
                temAlgo = true;
            } else if (c == '\n') {
                if (temAlgo || f.length() > 0) rec.add(f.toString());
                out.add(rec);
                rec = new ArrayList<>();
                f.setLength(0);
                inicioCampo = true;
                temAlgo = false;
            } else {
                f.append(c);
                inicioCampo = false;
                temAlgo = true;
            }
            i++;
        }
        if (temAlgo || f.length() > 0 || emAspas) {
            rec.add(f.toString());
            out.add(rec);
        }
        return out;
    }

    private static final Pattern STMTTRN = Pattern.compile("<STMTTRN>(.*?)</STMTTRN>", Pattern.DOTALL | Pattern.CASE_INSENSITIVE);

    static String tagOfx(String blk, String name) {
        Matcher m = Pattern.compile("<" + name + ">\\s*([^<\\r\\n]+)", Pattern.CASE_INSENSITIVE).matcher(blk);
        return m.find() ? m.group(1).strip() : null;
    }

    public static List<List<Object>> gridFromOfx(String text) {
        List<List<Object>> rows = new ArrayList<>();
        Matcher m = STMTTRN.matcher(text);
        while (m.find()) {
            String blk = m.group(1);
            String d = Py.s(tagOfx(blk, "DTPOSTED"));
            String date = d.length() >= 8 ? d.substring(0, 4) + "-" + d.substring(4, 6) + "-" + d.substring(6, 8) : null;
            String amt = tagOfx(blk, "TRNAMT");
            Double val = Py.pyFloat((amt == null || amt.isEmpty() ? "0" : amt).replace(",", "."));
            String memo = tagOfx(blk, "MEMO");
            List<Object> r = new ArrayList<>();
            r.add(date);
            r.add(memo != null && !memo.isEmpty() ? memo : tagOfx(blk, "NAME"));
            r.add(val);
            rows.add(r);
        }
        return rows;
    }

    public static List<List<Object>> gridFromXlsx(byte[] content) {
        List<List<Object>> rows = new ArrayList<>();
        for (List<Object> row : XlsxLeitor.primeiraPlanilha(content)) {
            List<Object> cells = new ArrayList<>();
            for (int i = 0; i < Math.min(row.size(), MAX_COLS); i++) cells.add(cleanCell(row.get(i)));
            rows.add(cells);
        }
        return rows;
    }

    /** (grade, config sugerida ou null). */
    public record Lido(List<List<Object>> grid, Map<String, Object> sugerida) {}

    public static Lido parseExtratoArquivo(String nome, byte[] content) {
        String low = Py.s(nome).toLowerCase();
        if (low.endsWith(".xlsx") || low.endsWith(".xlsm")) return new Lido(gridFromXlsx(content), null);
        if (low.endsWith(".xls")) throw new IllegalArgumentException("Arquivo .xls (Excel antigo) não é suportado. Abra no Excel e salve como .xlsx ou .csv.");
        String text = decode(content);
        String up = text.toUpperCase();
        if (low.endsWith(".ofx") || low.endsWith(".qfx") || up.substring(0, Math.min(2000, up.length())).contains("<OFX>")) {
            return new Lido(gridFromOfx(text), Py.map("primeira_linha", 1L, "col_data", 1L, "col_desc", 2L, "col_desc2", null,
                    "col_valor", 3L, "col_debito", null));
        }
        return new Lido(gridFromText(text), null);
    }

    // ------------------------------------------------------------------ banco de dados
    public static Map<String, Object> getConfig(Conexao con) {
        Map<String, Object> out = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT * FROM extrato_config")) out.put(r.s("banco"), r.dict());
        return out;
    }

    public static void saveConfig(Conexao con, String banco0, Map<String, Object> cfg) {
        String nb = normBanco(banco0);
        String banco = nb != null ? nb : banco0;
        Db.comTrava(() -> {
            con.execute("INSERT INTO extrato_config (banco, primeira_linha, col_data, col_desc, col_desc2, col_valor, col_debito) "
                    + "VALUES (?,?,?,?,?,?,?) ON CONFLICT(banco) DO UPDATE SET "
                    + "primeira_linha=excluded.primeira_linha, col_data=excluded.col_data, col_desc=excluded.col_desc, "
                    + "col_desc2=excluded.col_desc2, col_valor=excluded.col_valor, col_debito=excluded.col_debito",
                    banco, intOuNada(cfg.get("primeira_linha")), intOuNada(cfg.get("col_data")), intOuNada(cfg.get("col_desc")),
                    intOuNada(cfg.get("col_desc2")), intOuNada(cfg.get("col_valor")), intOuNada(cfg.get("col_debito")));
            con.commit();
        });
    }

    static Long intOuNada(Object x) {
        if (BancoBase.vazio(x)) return null;
        try {
            return Py.toInt(x);
        } catch (RuntimeException e) {
            return null;
        }
    }

    public static void saveExtratoRaw(Conexao con, String banco0, List<List<Object>> grid) {
        String nb = normBanco(banco0);
        String banco = nb != null ? nb : banco0;
        Db.comTrava(() -> {
            con.execute("DELETE FROM extrato_bruto WHERE banco=?", banco);
            List<Object[]> seq = new ArrayList<>();
            for (int i = 0; i < grid.size(); i++) seq.add(new Object[]{banco, (long) i + 1, Json.dumps(grid.get(i), false, false)});
            con.executemany("INSERT INTO extrato_bruto (banco, linha, dados) VALUES (?,?,?)", seq);
            con.commit();
        });
    }

    public static List<Object> getExtratoRaw(Conexao con, String banco0) {
        String nb = normBanco(banco0);
        String banco = nb != null ? nb : banco0;
        List<Object> out = new ArrayList<>();
        for (Row r : con.execute("SELECT dados FROM extrato_bruto WHERE banco=? ORDER BY linha", banco)) out.add(Json.ler(r.s("dados")));
        return out;
    }

    // ------------------------------------------------------------------ extrato unificado
    public static Double parseValor(Object x) {
        if (x instanceof Number nn && !(x instanceof Boolean)) return Py.round(nn.doubleValue(), 2);
        if (x instanceof Boolean b) return b ? 1.0 : 0.0;
        if (x == null || Py.str(x).strip().isEmpty()) return 0.0;
        String s = Py.str(x).strip().replace("R$", "").replace(" ", "").replace(" ", "");
        boolean neg = false;
        if (s.startsWith("(") && s.endsWith(")") && s.length() >= 2) {
            neg = true;
            s = s.substring(1, s.length() - 1);
        }
        if (s.endsWith("-")) {
            neg = true;
            s = s.substring(0, s.length() - 1);
        }
        if (s.contains(",")) s = s.replace(".", "").replace(",", ".");
        Double v = Py.pyFloat(s);
        if (v == null) return null;
        return Py.round(neg ? -Math.abs(v) : v, 2);
    }

    /** _cell(row, col): coluna começando em 1; fora da linha = None. */
    public static Object cell(List<?> row, Object col) {
        if (!Py.truthy(col)) return null;
        long c = Py.toInt(col);
        if (c < 1 || c > row.size()) return null;
        return row.get((int) c - 1);
    }

    public static String categoriaSugerida(Object desc, List<Object[]> depara) {
        String up = Py.s(desc).toUpperCase();
        for (Object[] pc : depara) {
            String palavra = Py.s(pc[0]);
            if (!palavra.isEmpty() && up.contains(palavra.toUpperCase())) return (String) pc[1];
        }
        return "";
    }

    static List<Object[]> depara(Conexao con) {
        List<Object[]> out = new ArrayList<>();
        for (Row r : con.execute("SELECT palavra, categoria FROM depara_extrato ORDER BY id")) out.add(new Object[]{r.get("palavra"), r.get("categoria")});
        return out;
    }

    /** Extrato a partir das grades brutas antigas (só usado na migração para o extrato permanente). */
    @SuppressWarnings("unchecked")
    public static List<Map<String, Object>> extratoUnificadoLegado(Conexao con) {
        Map<String, Object> cfg = getConfig(con);
        List<Object[]> dp = depara(con);
        List<Map<String, Object>> out = new ArrayList<>();
        long n = 0;
        for (String banco : BANCOS) {
            Map<String, Object> c = (Map<String, Object>) cfg.get(banco);
            List<Object> grid = getExtratoRaw(con, banco);
            if (c == null || grid.isEmpty() || !Py.truthy(c.get("primeira_linha")) || !Py.truthy(c.get("col_data"))) continue;
            long ini = Py.toInt(c.get("primeira_linha"));
            int ultima = 0;
            for (int i = 1; i <= grid.size(); i++) if (!BancoBase.vazio(cell((List<?>) grid.get(i - 1), c.get("col_data")))) ultima = i;
            for (long i = ini; i <= ultima; i++) {
                List<Object> row = (List<Object>) grid.get((int) i - 1);
                Object brutoData = cell(row, c.get("col_data"));
                if (row.stream().allMatch(BancoBase::vazio)) continue;
                n++;
                LocalDate dd = Py.parseDate(brutoData);
                String desc = juntarDesc(cell(row, c.get("col_desc")), cell(row, c.get("col_desc2")));
                Double val = parseValor(cell(row, c.get("col_valor")));
                Object debRaw = cell(row, c.get("col_debito"));
                if (val != null && Py.truthy(c.get("col_debito")) && !BancoBase.vazio(debRaw)) {
                    Double deb = parseValor(debRaw);
                    val = deb == null ? null : Py.round(val - Math.abs(deb), 2);
                }
                out.add(Py.map("n", n, "banco", banco, "linha_banco", i, "data", dd == null ? null : dd.toString(), "descricao", desc,
                        "valor", val, "categoria_sugerida", categoriaSugerida(desc, dp)));
            }
        }
        return out;
    }

    static String juntarDesc(Object d1, Object d2) {
        List<String> ps = new ArrayList<>();
        for (Object x : new Object[]{d1, d2}) if (!BancoBase.vazio(x)) ps.add(Py.str(x).strip());
        return String.join(" | ", ps).strip();
    }

    /** Movimentações do extrato permanente (todas as contas financeiras), no formato do cruzamento, fluxo e relatórios. */
    public static List<Map<String, Object>> extratoUnificado(Conexao con, boolean todos) {
        List<Object[]> dp = depara(con);
        List<Map<String, Object>> out = new ArrayList<>();
        List<Row> rows = con.execute("SELECT m.*, c.empresa AS empresa, c.nome AS conta_nome FROM extrato_mov m JOIN contas_fin c ON c.id=m.conta_id "
                + (todos ? "" : "WHERE m.arquivado=0 AND m.id NOT IN (SELECT mov_id FROM conc_link WHERE origem IN ('transferencia','ajuste')) ")
                + "ORDER BY m.data, m.id").fetchall();
        for (Row r : rows) {
            out.add(Py.map("n", r.get("id"), "banco", r.get("empresa"), "conta_id", r.get("conta_id"), "conta", r.get("conta_nome"),
                    "linha_banco", r.get("id"), "data", r.get("data"), "descricao", r.s("descricao"), "valor", r.get("valor"),
                    "categoria_sugerida", categoriaSugerida(r.get("descricao"), dp)));
        }
        return out;
    }

    public static List<Map<String, Object>> extratoUnificado(Conexao con) {
        return extratoUnificado(con, false);
    }

    // ------------------------------------------------------------------ cruzamento
    static String kv(Object banco, double v) {
        return Py.str(banco) + "|" + (v == 0.0 ? 0.0 : v);
    }

    static boolean ehNumero(Object v) {
        return v instanceof Number && !(v instanceof Boolean);
    }

    /**
     * Cruza títulos (a pagar/receber de qualquer origem) com o extrato da MESMA empresa. Preenche em cada título:
     * valor_sinal, no_periodo, n_extrato, data_baixa, conciliado, ambiguo e status_conciliacao.
     */
    public static List<Map<String, Object>> conciliar(List<Map<String, Object>> titulos, List<Map<String, Object>> ext, LocalDate hoje,
                                                      long tol, boolean auto) {
        List<Map<String, Object>> validos = new ArrayList<>();
        for (Map<String, Object> e : ext) if (Py.truthy(e.get("data")) && ehNumero(e.get("valor"))) validos.add(e);
        Map<Object, LocalDate[]> faixa = new LinkedHashMap<>();
        for (Map<String, Object> e : validos) {
            LocalDate d = Py.parseDate(e.get("data"));
            if (d == null) continue;
            LocalDate[] f = faixa.computeIfAbsent(e.get("banco"), k -> new LocalDate[]{d, d});
            if (d.isBefore(f[0])) f[0] = d;
            if (d.isAfter(f[1])) f[1] = d;
        }
        LocalDate[] geral = null;
        if (!faixa.isEmpty()) {
            LocalDate a = null, b = null;
            for (LocalDate[] f : faixa.values()) {
                if (a == null || f[0].isBefore(a)) a = f[0];
                if (b == null || f[1].isAfter(b)) b = f[1];
            }
            geral = new LocalDate[]{a, b};
        }
        Map<Long, Map<String, Object>> extByN = new LinkedHashMap<>();
        for (Map<String, Object> e : ext) extByN.put(BancoBase.lng(e.get("n")), e);

        for (Map<String, Object> t : titulos) {
            double valor = Py.num(t.get("valor"));
            t.put("valor_sinal", Py.round("pagar".equals(t.get("tipo")) ? -Math.abs(valor) : Math.abs(valor), 2));
            LocalDate ref = Py.truthy(t.get("baixado_manual")) && Py.truthy(t.get("baixa_data")) ? Py.parseDate(t.get("baixa_data"))
                    : Py.parseDate(t.get("data_efetiva"));
            t.put("_ref", ref);
            Object bancoT = Py.truthy(t.getOrDefault("empresa_definida", true)) ? t.get("empresa") : null;
            t.put("_banco", bancoT);
            LocalDate[] f = Py.truthy(bancoT) ? faixa.get(bancoT) : geral;
            t.put("no_periodo", ref != null && f != null && !f[0].minusDays(tol).isAfter(ref) && !ref.isAfter(f[1].plusDays(tol)));
            t.put("n_extrato", null);
            t.put("data_baixa", null);
            t.put("conciliado", false);
            t.put("ambiguo", false);
            t.put("status_conciliacao", "");
        }

        // 1) vínculos manuais
        Set<Long> claimed = new HashSet<>();
        for (Map<String, Object> t : titulos) {
            Object m0 = t.get("conciliar_manual");
            if (BancoBase.vazio(m0)) continue;
            long m = Py.toInt(m0);
            if (extByN.containsKey(m)) {
                t.put("n_extrato", m);
                claimed.add(m);
            } else t.put("n_extrato", "Nº inválido");
        }

        // 2) cruzamento automático
        Map<String, List<Map<String, Object>>> livres = new LinkedHashMap<>();
        for (Map<String, Object> e : validos) {
            if (!claimed.contains(BancoBase.lng(e.get("n")))) livres.computeIfAbsent(kv(e.get("banco"), Py.num(e.get("valor"))), k -> new ArrayList<>()).add(e);
        }
        for (List<Map<String, Object>> lst : livres.values()) {
            lst.sort(Comparator.comparing((Map<String, Object> e) -> Py.str(e.get("data"))).thenComparing(e -> BancoBase.lng(e.get("n"))));
        }
        List<Map<String, Object>> cand = new ArrayList<>();
        for (Map<String, Object> t : titulos) {
            if (auto && Py.truthy(t.get("no_periodo")) && BancoBase.vazio(t.get("conciliar_manual"))) cand.add(t);
        }
        cand.sort(Comparator.comparing((Map<String, Object> t) -> Py.truthy(t.get("baixado_manual")) ? 0 : 1)
                .thenComparing(t -> (LocalDate) t.get("_ref")).thenComparing(t -> Py.str(t.get("chave"))));
        for (Map<String, Object> t : cand) {
            Object[] melhor = null;
            List<Object> bs = Py.truthy(t.get("_banco")) ? List.of(t.get("_banco")) : new ArrayList<>(BANCOS);
            double vs = (Double) t.get("valor_sinal");
            for (Object b : bs) {
                for (Map<String, Object> e : livres.getOrDefault(kv(b, vs), List.of())) {
                    long gap = Math.abs(ChronoUnit.DAYS.between((LocalDate) t.get("_ref"), Py.parseDate(e.get("data"))));
                    if (gap <= tol && (melhor == null || gap < (long) melhor[0])) melhor = new Object[]{gap, e, b};
                }
            }
            if (melhor != null) {
                livres.get(kv(melhor[2], vs)).remove(melhor[1]);
                t.put("n_extrato", BancoBase.lng(((Map<?, ?>) melhor[1]).get("n")));
            }
        }

        // ambiguidade: outro título da mesma empresa e valor também caberia na data do lançamento do extrato
        Map<String, List<Map<String, Object>>> grupos = new LinkedHashMap<>();
        for (Map<String, Object> t : titulos) {
            if (Py.truthy(t.get("no_periodo"))) grupos.computeIfAbsent(kv(t.get("_banco"), (Double) t.get("valor_sinal")), k -> new ArrayList<>()).add(t);
        }
        for (Map<String, Object> t : titulos) {
            if (t.get("n_extrato") instanceof Long n && extByN.containsKey(n) && BancoBase.vazio(t.get("conciliar_manual"))) {
                LocalDate dx = Py.parseDate(extByN.get(n).get("data"));
                boolean amb = false;
                for (Map<String, Object> o : grupos.getOrDefault(kv(t.get("_banco"), (Double) t.get("valor_sinal")), List.of())) {
                    if (o != t && Math.abs(ChronoUnit.DAYS.between(dx, (LocalDate) o.get("_ref"))) <= tol) {
                        amb = true;
                        break;
                    }
                }
                t.put("ambiguo", amb);
            }
        }

        // 3) status
        Map<Long, Integer> uso = new LinkedHashMap<>();
        for (Map<String, Object> t : titulos) {
            Object m = t.get("conciliar_manual");
            if (!BancoBase.vazio(m)) uso.merge(Py.toInt(m), 1, Integer::sum);
        }
        Map<Long, Double> somaLote = new LinkedHashMap<>();
        for (Map<String, Object> t : titulos) {
            Object m = t.get("conciliar_manual");
            if (!BancoBase.vazio(m) && uso.getOrDefault(Py.toInt(m), 0) > 1) {
                long k = Py.toInt(m);
                somaLote.put(k, Py.round(somaLote.getOrDefault(k, 0.0) + (Double) t.get("valor_sinal"), 2));
            }
        }
        for (Map<String, Object> t : titulos) {
            Object n = t.get("n_extrato");
            Object m = t.get("conciliar_manual");
            LocalDate ref = (LocalDate) t.get("_ref");
            boolean temM = !BancoBase.vazio(m);
            long mi = temM ? Py.toInt(m) : 0;
            boolean lote = temM && uso.getOrDefault(mi, 0) > 1 && extByN.containsKey(mi);
            String st;
            if (lote && Math.abs(somaLote.get(mi) - Py.num(extByN.get(mi).get("valor"))) > 0.01) {
                st = "Soma do lote diferente do extrato";
                t.put("n_extrato", null);
                n = null;
                t.put("diferenca_lote", Py.round(Py.num(extByN.get(mi).get("valor")) - somaLote.get(mi), 2));
            } else if (temM && uso.getOrDefault(mi, 0) > 1 && !lote) {
                st = "Nº inválido";
            } else if ("Nº inválido".equals(n)) {
                st = "Nº inválido";
            } else if (n instanceof Long nl) {
                st = temM ? "Conciliado (manual)" : "Conciliado";
                t.put("conciliado", true);
                t.put("data_baixa", extByN.get(nl).get("data"));
            } else if (Py.truthy(t.get("baixado_manual"))) {
                st = "Baixado (manual)";
                t.put("data_baixa", t.get("baixa_data"));
            } else if (ref == null) {
                st = ORIGENS_COM_DATA_PENDENTE.contains(t.get("origem")) ? "Sem previsão" : "Verificar vencimento";
            } else if (!Py.truthy(t.get("no_periodo"))) {
                st = ref.isBefore(hoje) ? "Fora do período do extrato" : "Em aberto";
            } else {
                st = ref.isBefore(hoje) ? "Atrasado / não localizado" : "Em aberto";
            }
            t.put("status_conciliacao", st);
            t.remove("_ref");
            t.remove("_banco");
        }
        return titulos;
    }

    /** contas_titulos.titulos_conciliados: títulos já cruzados com os extratos (só os vínculos gravados valem). */
    public static List<Map<String, Object>> titulosConciliados(Conexao con, List<Map<String, Object>> ext, LocalDate hoje) {
        if (hoje == null) hoje = LocalDate.now();
        if (ext == null) ext = extratoUnificado(con);
        List<Map<String, Object>> tits = Ganchos.montarTitulos.apply(con, hoje);
        long tol = Py.toInt(Py.or(Params.get(con).get("tolerancia_dias"), 0L));
        conciliar(tits, ext, hoje, tol, false);
        return tits;
    }

    /** Visão 'lançamentos' de todos os títulos com o status do cruzamento com o extrato. */
    public static List<Map<String, Object>> lancamentosComStatus(Conexao con, List<Map<String, Object>> ext, LocalDate hoje) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> t : titulosConciliados(con, ext, hoje)) {
            Map<String, Object> o = new LinkedHashMap<>();
            o.put("id", "lancamento".equals(t.get("origem")) ? t.get("ref") : t.get("chave"));
            o.put("cod", Py.or(t.get("cod"), t.get("chave")));
            o.put("tipo", "receber".equals(t.get("tipo")) ? "Receber" : "Pagar");
            o.put("vencimento", t.get("data_efetiva"));
            o.put("valor", t.get("valor"));
            o.put("valor_sinal", t.get("valor_sinal"));
            o.put("fornecedor_cliente", t.get("cliente"));
            o.put("categoria", t.get("categoria"));
            o.put("centro_custos", t.get("centro_custos"));
            o.put("observacao", Py.or(t.get("observacao_original"), t.get("descricao")));
            o.put("descricao", t.get("descricao"));
            o.put("conciliar_manual", t.get("conciliar_manual"));
            o.put("empresa", t.get("empresa"));
            o.put("origem", t.get("origem"));
            o.put("ref", t.get("ref"));
            o.put("n", t.get("n"));
            o.put("n_extrato", t.get("n_extrato"));
            o.put("data_baixa", t.get("data_baixa"));
            o.put("status", t.get("status_conciliacao"));
            o.put("no_periodo", t.get("no_periodo"));
            o.put("ambiguo", t.get("ambiguo"));
            o.put("baixado_manual", t.get("baixado_manual"));
            out.add(o);
        }
        return out;
    }

    public static List<Map<String, Object>> lancamentosComStatus(Conexao con) {
        return lancamentosComStatus(con, null, null);
    }

    public static List<Map<String, Object>> extratoComStatus(Conexao con, List<Map<String, Object>> ext, List<Map<String, Object>> lans) {
        if (ext == null) ext = extratoUnificado(con);
        if (lans == null) lans = lancamentosComStatus(con, ext, null);
        Map<Long, Map<String, Object>> porN = new LinkedHashMap<>();
        Map<Long, Integer> qtdN = new LinkedHashMap<>();
        for (Map<String, Object> d : lans) {
            if (d.get("n_extrato") instanceof Long n && Py.str(d.get("status")).startsWith("Conciliado")) {
                porN.put(n, d);
                qtdN.merge(n, 1, Integer::sum);
            }
        }
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> e0 : ext) {
            Map<String, Object> e = new LinkedHashMap<>(e0);
            Long n = BancoBase.lng(e.get("n"));
            Map<String, Object> d = porN.get(n);
            int q = qtdN.getOrDefault(n, 0);
            e.put("lancamento", d != null ? (q <= 1 ? d.get("cod") : "Lote de " + q + " lançamentos") : "");
            e.put("lancamento_manual", d != null && !BancoBase.vazio(d.get("conciliar_manual")));
            if (!Py.truthy(e.get("data")) || !ehNumero(e.get("valor"))) e.put("status", "Verificar leitura");
            else if (d != null) e.put("status", Py.truthy(e.get("lancamento_manual")) ? "Conciliado (manual)" : "Conciliado");
            else e.put("status", "Só no banco");
            out.add(e);
        }
        return out;
    }

    public static List<Map<String, Object>> extratoComStatus(Conexao con) {
        return extratoComStatus(con, null, null);
    }

    interface Cond {
        boolean ok(Map<String, Object> i);
    }

    static Map<String, Object> soma(List<Map<String, Object>> items, String key, Cond cond) {
        long q = 0;
        double s = 0;
        for (Map<String, Object> i : items) {
            if (!cond.ok(i)) continue;
            q++;
            if (ehNumero(i.get(key))) s += ((Number) i.get(key)).doubleValue();
        }
        return Py.map("qtd", q, "valor", Py.round(s, 2));
    }

    public static Map<String, Object> painel(Conexao con) {
        List<Map<String, Object>> ext = extratoUnificado(con);
        List<Map<String, Object>> lans = lancamentosComStatus(con, ext, null);
        List<Map<String, Object>> exs = extratoComStatus(con, ext, lans);
        Map<String, Object> eTot = soma(exs, "valor", i -> !"".equals(i.get("status")));
        Map<String, Object> eCon = soma(exs, "valor", i -> Py.str(i.get("status")).startsWith("Conciliado"));
        Map<String, Object> eSb = soma(exs, "valor", i -> "Só no banco".equals(i.get("status")));
        Map<String, Object> eVl = soma(exs, "valor", i -> "Verificar leitura".equals(i.get("status")));
        Map<String, Object> lTot = soma(lans, "valor_sinal", i -> !List.of("", "Baixado (manual)", "Sem previsão").contains(i.get("status")));
        Map<String, Object> lCon = soma(lans, "valor_sinal", i -> Py.str(i.get("status")).startsWith("Conciliado"));
        Map<String, Object> lAb = soma(lans, "valor_sinal", i -> "Em aberto".equals(i.get("status")));
        Map<String, Object> lAt = soma(lans, "valor_sinal", i -> "Atrasado / não localizado".equals(i.get("status")));
        Map<String, Object> lFp = soma(lans, "valor_sinal", i -> "Fora do período do extrato".equals(i.get("status")));
        Map<String, Object> lPb = soma(lans, "valor_sinal", i -> Py.str(i.get("status")).startsWith("Nº ") || "Verificar vencimento".equals(i.get("status")));
        List<Object> bancos = new ArrayList<>();
        for (String b : BANCOS) {
            Map<String, Object> ent = soma(exs, "valor", i -> b.equals(i.get("banco")) && ehNumero(i.get("valor")) && Py.num(i.get("valor")) > 0);
            Map<String, Object> sai = soma(exs, "valor", i -> b.equals(i.get("banco")) && ehNumero(i.get("valor")) && Py.num(i.get("valor")) < 0);
            bancos.add(Py.map("banco", b, "entradas", ent, "saidas", sai));
        }
        String ini = null, fim = null;
        for (Map<String, Object> e : ext) {
            if (!Py.truthy(e.get("data"))) continue;
            String d = Py.str(e.get("data"));
            if (ini == null || d.compareTo(ini) < 0) ini = d;
            if (fim == null || d.compareTo(fim) > 0) fim = d;
        }
        return Py.map(
                "extrato", Py.map("linhas", eTot, "conciliadas", eCon, "so_no_banco", eSb, "verificar_leitura", eVl),
                "lancamentos", Py.map("cadastrados", lTot, "conciliados", lCon, "em_aberto", lAb, "atrasados", lAt, "fora_periodo", lFp,
                        "com_problema", lPb),
                "bancos", bancos,
                "conferencia", Py.round((Double) eCon.get("valor") - (Double) lCon.get("valor"), 2),
                "periodo", Py.map("inicio", ini, "fim", fim));
    }

    public static long cadastrarLancamento(Conexao con, Map<String, Object> d) {
        return Db.comTrava(() -> {
            Long id = con.execute("INSERT INTO lancamentos (tipo, vencimento, valor, fornecedor_cliente, categoria, centro_custos, observacao, "
                            + "conciliar_manual, empresa) VALUES (?,?,?,?,?,?,?,?,?)",
                    d.get("tipo"), Py.iso(d.get("vencimento")), Py.num(d.get("valor")), d.get("fornecedor_cliente"), d.get("categoria"),
                    d.get("centro_custos"), d.get("observacao"), intOuNada(d.get("conciliar_manual")),
                    Py.truthy(d.get("empresa")) ? Py.str(d.get("empresa")).strip().toUpperCase() : null).lastrowid;
            con.commit();
            return id;
        });
    }
}
