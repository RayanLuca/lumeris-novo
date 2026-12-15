package br.com.lumeris.erp.pessoas;

import static br.com.lumeris.erp.pessoas.PessoasBase.br;
import static br.com.lumeris.erp.pessoas.PessoasBase.txt;

import br.com.lumeris.erp.base.Config;
import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.DbErro;
import br.com.lumeris.erp.base.Json;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.web.Arquivo;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.SecureRandom;
import java.text.Normalizer;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;

/**
 * rh.py: documentos e vencimentos (ASO/NR-35/NR-10 bloqueiam a escala de obra), férias CLT (períodos e regras da lei),
 * EPI (NR-6), indicadores, checklist de admissão, banco de horas, avaliação de desempenho, clima (NR-1) e alertas.
 */
public final class Rh {
    private Rh() {}

    // ------------------------------------------------------------------ documentos e vencimentos
    /** tipo -> [rótulo, validade padrão em meses (null), exigido em OBRA] */
    public static final Map<String, Object[]> DOCUMENTOS = new LinkedHashMap<>();

    static {
        Object[][] d = {{"ASO", "ASO – exame médico ocupacional", 12L, true}, {"NR35", "NR-35 – trabalho em altura", 24L, true},
                {"NR10", "NR-10 – segurança em eletricidade", 24L, true}, {"NR10SEP", "NR-10 SEP – sistema elétrico de potência", 24L, false},
                {"NR06", "NR-06 – treinamento de uso de EPI", 12L, false}, {"NR12", "NR-12 – máquinas e equipamentos", 24L, false},
                {"NR18", "NR-18 – construção civil", 24L, false}, {"CNH", "CNH – carteira de motorista", null, false},
                {"CONTRATO", "Contrato de trabalho / cooperado", null, false}, {"OUTRO", "Outro documento / certificado", null, false}};
        for (Object[] x : d) DOCUMENTOS.put((String) x[0], new Object[]{x[1], x[2], x[3]});
    }

    public static final List<String> OBRIGATORIOS_OBRA = java.util.Arrays.asList("ASO", "NR35", "NR10");
    public static final int ALERTA_DIAS = 30;
    public static final Map<String, String> EXTENSOES = Map.of(".pdf", "application/pdf", ".jpg", "image/jpeg", ".jpeg", "image/jpeg",
            ".png", "image/png", ".webp", "image/webp");
    private static final SecureRandom RND = new SecureRandom();

    static String agora() {
        return LocalDateTime.now().withNano(0).format(DateTimeFormatter.ISO_LOCAL_DATE_TIME);
    }

    static LocalDate hoje(LocalDate h) {
        return h != null ? h : LocalDate.now();
    }

    static String rotulo(Object tipo) {
        Object[] d = DOCUMENTOS.get(Py.str(tipo));
        return d != null ? (String) d[0] : Py.str(tipo);
    }

    static Map<String, Object> func(Conexao con, Object fid) {
        Row r = con.execute("SELECT * FROM funcionarios WHERE id=?", Py.toInt(fid)).fetchone();
        if (r == null) throw new IllegalArgumentException("Funcionário não encontrado.");
        return r.dict();
    }

    /** Funcionários ativos hoje (ativo=1 e sem desligamento passado). Usado por Estoque/Relatórios. */
    public static List<Map<String, Object>> ativos(Conexao con, LocalDate h) {
        return Row.dicts(con.execute("SELECT * FROM funcionarios WHERE ativo=1 AND (desligamento IS NULL OR desligamento >= ?) "
                + "ORDER BY ordem, nome COLLATE NOCASE", hoje(h).toString()).fetchall());
    }

    static LocalDate maisMeses(LocalDate d, long n) {
        return PessoasRescisao.addMeses(d, n);
    }

    static Path pastaDocs(Object fid) {
        Path p = Config.pastaDados().resolve("rh").resolve(String.valueOf(Py.toInt(fid)));
        try {
            Files.createDirectories(p);
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
        return p;
    }

    /** ('ok'|'vence'|'vencido'|'sem', dias até vencer) */
    public static Object[] situacaoValidade(Object validade, LocalDate h) {
        LocalDate v = Py.parseDate(validade);
        if (v == null) return new Object[]{"sem", null};
        long d = v.toEpochDay() - hoje(h).toEpochDay();
        return new Object[]{d < 0 ? "vencido" : d <= ALERTA_DIAS ? "vence" : "ok", d};
    }

    public static List<Map<String, Object>> documentos(Conexao con, Object fid, LocalDate h) {
        String sql = "SELECT d.*, f.nome FROM rh_documentos d JOIN funcionarios f ON f.id=d.func_id";
        List<Object> a = new ArrayList<>();
        if (Py.truthy(fid)) {
            sql += " WHERE d.func_id=?";
            a.add(Py.toInt(fid));
        }
        List<Map<String, Object>> out = new ArrayList<>();
        for (Row r : con.executeL(sql + " ORDER BY d.func_id, d.tipo, COALESCE(d.validade, d.emissao) DESC, d.id DESC", a)) {
            Map<String, Object> x = r.dict();
            Object[] s = situacaoValidade(x.get("validade"), h);
            x.put("situacao", s[0]);
            x.put("dias", s[1]);
            x.put("rotulo", rotulo(x.get("tipo")));
            x.put("tem_arquivo", Py.truthy(x.get("arquivo")));
            x.remove("arquivo");
            out.add(x);
        }
        return out;
    }

    /** Path(nome).suffix.lower() */
    static String sufixo(String nome) {
        String n = nome;
        int b = Math.max(n.lastIndexOf('/'), n.lastIndexOf('\\'));
        if (b >= 0) n = n.substring(b + 1);
        int i = n.lastIndexOf('.');
        return 0 < i && i < n.length() - 1 ? n.substring(i).toLowerCase() : "";
    }

    public static Object salvarDocumento(Conexao con, Map<String, Object> d, Long did) {
        Object fid = did == null ? func(con, d.get("func_id")).get("id") : null;
        String tipo = Py.s(d.get("tipo")).toUpperCase();
        if (did == null && !DOCUMENTOS.containsKey(tipo)) throw new IllegalArgumentException("Escolha o tipo do documento.");
        LocalDate emissao = Py.parseDate(d.get("emissao")), validade = Py.parseDate(d.get("validade"));
        if (validade == null && emissao != null && DOCUMENTOS.containsKey(tipo) && DOCUMENTOS.get(tipo)[1] != null) {
            validade = maisMeses(emissao, (Long) DOCUMENTOS.get(tipo)[1]);
        }
        if (emissao != null && validade != null && validade.isBefore(emissao)) throw new IllegalArgumentException("A validade não pode ser antes da emissão.");
        String arquivo = null;
        if (Py.truthy(d.get("arquivo_base64"))) {
            String ext = sufixo(Py.s(d.get("arquivo_nome")));
            if (!EXTENSOES.containsKey(ext)) throw new IllegalArgumentException("Anexe PDF ou imagem (JPG, PNG, WEBP).");
            String b64 = Py.str(d.get("arquivo_base64"));
            byte[] dados = Base64.getMimeDecoder().decode(b64.substring(b64.lastIndexOf(',') + 1));
            if (dados.length > 15 * 1024 * 1024) throw new IllegalArgumentException("Arquivo grande demais (máx. 15 MB).");
            Object alvo = fid != null ? fid : con.execute("SELECT func_id FROM rh_documentos WHERE id=?", did).escalar();
            if (alvo == null) throw new IllegalArgumentException("Documento não encontrado.");
            byte[] tk = new byte[8];
            RND.nextBytes(tk);
            arquivo = HexFormat.of().formatHex(tk) + ext;
            try {
                Files.write(pastaDocs(alvo).resolve(arquivo), dados);
            } catch (IOException e) {
                throw new IllegalStateException(e);
            }
        }
        Map<String, Object> vals = Py.map("tipo", tipo.isEmpty() ? null : tipo, "descricao", txt(d.get("descricao")),
                "emissao", emissao != null ? emissao.toString() : null, "validade", validade != null ? validade.toString() : null, "obs", txt(d.get("obs")));
        final String arq = arquivo;
        return Db.comTrava(() -> {
            Object id = did;
            if (did != null) {
                if (con.execute("SELECT 1 FROM rh_documentos WHERE id=?", did).fetchone() == null) throw new IllegalArgumentException("Documento não encontrado.");
                if (vals.get("tipo") == null) vals.remove("tipo");
                if (arq != null) vals.put("arquivo", arq);
                List<String> sets = new ArrayList<>();
                for (String k : vals.keySet()) sets.add(k + "=?");
                List<Object> args = new ArrayList<>(vals.values());
                args.add(did);
                con.executeL("UPDATE rh_documentos SET " + String.join(",", sets) + " WHERE id=?", args);
            } else {
                id = con.execute("INSERT INTO rh_documentos (func_id, tipo, descricao, emissao, validade, arquivo, obs, criado_em) VALUES (?,?,?,?,?,?,?,?)",
                        fid, vals.get("tipo"), vals.get("descricao"), vals.get("emissao"), vals.get("validade"), arq, vals.get("obs"), agora()).lastrowid;
            }
            con.commit();
            return id;
        });
    }

    public static void excluirDocumento(Conexao con, long did) {
        Row r = con.execute("SELECT func_id, arquivo FROM rh_documentos WHERE id=?", did).fetchone();
        if (r == null) throw new IllegalArgumentException("Documento não encontrado.");
        Db.comTrava(() -> {
            con.execute("DELETE FROM rh_documentos WHERE id=?", did);
            con.commit();
        });
        if (Py.truthy(r.get("arquivo"))) {
            try {
                Files.deleteIfExists(pastaDocs(r.get("func_id")).resolve(Path.of(Py.str(r.get("arquivo"))).getFileName().toString()));
            } catch (IOException | RuntimeException ignored) {
                // como o Python: OSError ignorado
            }
        }
    }

    public static Arquivo arquivoDocumento(Conexao con, long did) {
        Row r = con.execute("SELECT d.*, f.nome FROM rh_documentos d JOIN funcionarios f ON f.id=d.func_id WHERE d.id=?", did).fetchone();
        if (r == null || !Py.truthy(r.get("arquivo"))) throw new IllegalArgumentException("Arquivo não encontrado.");
        Path f = pastaDocs(r.get("func_id")).resolve(Path.of(Py.str(r.get("arquivo"))).getFileName().toString());
        if (!Files.isRegularFile(f)) throw new IllegalArgumentException("Arquivo não encontrado.");
        String suf = sufixo(f.getFileName().toString());
        String nomeArq = f.getFileName().toString();
        int i = nomeArq.lastIndexOf('.');
        String sufOriginal = 0 < i && i < nomeArq.length() - 1 ? nomeArq.substring(i) : "";
        String nome = rotulo(r.get("tipo")).split(" – ")[0] + " " + r.get("nome") + sufOriginal;
        try {
            return new Arquivo(Files.readAllBytes(f), EXTENSOES.getOrDefault(suf, "application/octet-stream"), nome);
        } catch (IOException e) {
            throw new IllegalArgumentException("Arquivo não encontrado.");
        }
    }

    /** Quadro de conformidade por pessoa ativa. */
    public static Map<String, Object> vencimentos(Conexao con, LocalDate h) {
        Map<String, Map<String, Object>> ultimo = new HashMap<>();
        for (Map<String, Object> x : documentos(con, null, h)) ultimo.putIfAbsent(x.get("func_id") + "|" + x.get("tipo"), x);
        List<Map<String, Object>> pessoas = new ArrayList<>(), alertas = new ArrayList<>();
        for (Map<String, Object> f : ativos(con, h)) {
            if ("TERCEIRIZADO".equals(f.get("tipo"))) continue;
            boolean obra = "OBRA".equals(Py.or(f.get("area"), "OBRA"));
            Map<String, Object> docs = new LinkedHashMap<>();
            Map<String, Object> linha = Py.map("func_id", f.get("id"), "nome", f.get("nome"), "funcao", f.get("funcao"), "area", f.get("area"),
                    "tipo", f.get("tipo"), "docs", docs);
            for (String t : DOCUMENTOS.keySet()) {
                Map<String, Object> d = ultimo.get(f.get("id") + "|" + t);
                if (d != null) {
                    docs.put(t, Py.map("id", d.get("id"), "validade", d.get("validade"), "situacao", d.get("situacao"), "dias", d.get("dias"),
                            "tem_arquivo", d.get("tem_arquivo")));
                    if ("vencido".equals(d.get("situacao")) || "vence".equals(d.get("situacao"))) {
                        alertas.add(Py.map("func_id", f.get("id"), "nome", f.get("nome"), "tipo", t, "rotulo", rotulo(t), "validade", d.get("validade"),
                                "situacao", d.get("situacao"), "dias", d.get("dias"),
                                "bloqueia", obra && OBRIGATORIOS_OBRA.contains(t) && "vencido".equals(d.get("situacao"))));
                    }
                } else if (obra && OBRIGATORIOS_OBRA.contains(t)) {
                    docs.put(t, Py.map("situacao", "falta"));
                    alertas.add(Py.map("func_id", f.get("id"), "nome", f.get("nome"), "tipo", t, "rotulo", rotulo(t), "validade", null,
                            "situacao", "falta", "dias", null, "bloqueia", false));
                }
            }
            long pend = 0;
            for (Object v : docs.values()) {
                Object s = PessoasBase.m(v).get("situacao");
                if ("vencido".equals(s) || "falta".equals(s)) pend++;
            }
            linha.put("pendencias", pend);
            pessoas.add(linha);
        }
        Map<String, Integer> ordem = Map.of("vencido", 0, "falta", 1, "vence", 2);
        alertas.sort(Comparator.<Map<String, Object>>comparingInt(a -> ordem.getOrDefault(Py.str(a.get("situacao")), 3))
                .thenComparingLong(a -> a.get("dias") != null ? Py.toInt(a.get("dias")) : 0)
                .thenComparing(a -> Py.str(a.get("nome"))));
        List<Object> tipos = new ArrayList<>();
        for (Map.Entry<String, Object[]> e : DOCUMENTOS.entrySet()) {
            tipos.add(Py.map("tipo", e.getKey(), "rotulo", e.getValue()[0], "meses", e.getValue()[1], "obra", e.getValue()[2]));
        }
        return Py.map("tipos", tipos, "pessoas", pessoas, "alertas", alertas, "alerta_dias", (long) ALERTA_DIAS);
    }

    /** Bloqueio: ASO, NR-35 ou NR-10 vencido (ou vencendo no período) não entra na escala de obra. */
    public static void checarEscala(Conexao con, List<Long> fids, Object de, Object ate, LocalDate h) {
        LocalDate ini = Py.parseDate(de), fim = Py.parseDate(ate);
        if (fim == null) fim = Py.parseDate(de);
        if (ini == null) return;
        List<String> probs = new ArrayList<>();
        for (Long fid : fids) {
            for (String t : OBRIGATORIOS_OBRA) {
                Row r = con.execute("SELECT d.validade, f.nome FROM rh_documentos d JOIN funcionarios f ON f.id=d.func_id WHERE d.func_id=? AND d.tipo=? "
                        + "ORDER BY COALESCE(d.validade, d.emissao) DESC, d.id DESC LIMIT 1", fid, t).fetchone();
                LocalDate v = r != null ? Py.parseDate(r.get("validade")) : null;
                if (v != null && v.isBefore(fim)) {
                    LocalDate ref = ini.isAfter(hoje(h)) ? ini : hoje(h);
                    String quando = v.isBefore(ref) ? "venceu" : "vence";
                    probs.add(r.get("nome") + ": " + rotulo(t).split(" – ")[0] + " " + quando + " em " + br(v));
                }
            }
        }
        if (!probs.isEmpty()) {
            throw new IllegalArgumentException("Não dá para escalar em obra com documento de segurança vencido — " + String.join("; ", probs)
                    + ". Renove e atualize em RH › Vencimentos.");
        }
    }

    // ------------------------------------------------------------------ férias (CLT)
    static long diasDireito(long faltas) {
        return faltas <= 5 ? 30 : faltas <= 14 ? 24 : faltas <= 23 ? 18 : faltas <= 32 ? 12 : 0;
    }

    static long faltas(Conexao con, Object fid, LocalDate de, LocalDate ate) {
        return Py.toInt(con.execute("SELECT COUNT(*) FROM presenca WHERE func_id=? AND situacao='F' AND data BETWEEN ? AND ?",
                fid, de.toString(), ate.toString()).escalar());
    }

    public static List<Map<String, Object>> periodosFerias(Conexao con, Map<String, Object> f, LocalDate h0) {
        LocalDate h = hoje(h0);
        LocalDate adm = Py.parseDate(f.get("admissao"));
        List<Map<String, Object>> out = new ArrayList<>();
        if (adm == null) return out;
        LocalDate saida = Py.parseDate(f.get("desligamento"));
        List<Map<String, Object>> gozos = Row.dicts(con.execute("SELECT * FROM rh_ferias WHERE func_id=? ORDER BY inicio", f.get("id")).fetchall());
        for (long k = 0; ; k++) {
            LocalDate ini = maisMeses(adm, 12 * k);
            if (ini.isAfter(h) || (saida != null && ini.isAfter(saida))) break;
            LocalDate fimAq = maisMeses(adm, 12 * (k + 1)).minusDays(1);
            LocalDate lim = maisMeses(adm, 12 * (k + 2)).minusDays(1);
            boolean completo = fimAq.isBefore(h);
            long fal = faltas(con, f.get("id"), ini, fimAq.isBefore(h) ? fimAq : h);
            long direito = diasDireito(fal);
            List<Map<String, Object>> usados = new ArrayList<>();
            for (Map<String, Object> g : gozos) if (ini.toString().equals(g.get("periodo_inicio"))) usados.add(g);
            long tirados = 0;
            for (Map<String, Object> g : usados) tirados += Py.toInt(g.get("dias")) + Py.toInt(Py.or(g.get("abono_dias"), 0L));
            long saldo = Math.max(direito - tirados, 0);
            String st;
            if (!completo) st = "aquisicao";
            else if (saldo <= 0) st = "quitado";
            else if (lim.isBefore(h)) st = "vencido";
            else if (lim.toEpochDay() - h.toEpochDay() <= 60) st = "vence";
            else st = "aberto";
            out.add(Py.map("periodo_inicio", ini.toString(), "periodo_fim", fimAq.toString(), "limite", lim.toString(), "faltas", fal,
                    "direito", direito, "tirados", tirados, "saldo", saldo, "situacao", st, "dias_limite", lim.toEpochDay() - h.toEpochDay(),
                    "programacoes", usados));
        }
        return out;
    }

    public static Map<String, Object> ferias(Conexao con, LocalDate h0) {
        LocalDate h = hoje(h0);
        List<Map<String, Object>> pessoas = new ArrayList<>(), alertas = new ArrayList<>();
        for (Map<String, Object> f : ativos(con, h0)) {
            if (!"CLT".equals(f.get("tipo")) && !"ESTAGIARIO".equals(f.get("tipo"))) continue;
            List<Map<String, Object>> per = periodosFerias(con, f, h0);
            double sal = Py.num(f.get("salario"));
            long saldoTotal = 0;
            for (Map<String, Object> p : per) {
                if ("vencido".equals(p.get("situacao")) || "vence".equals(p.get("situacao"))) {
                    Map<String, Object> a = Py.map("func_id", f.get("id"), "nome", f.get("nome"));
                    for (String k : List.of("periodo_inicio", "limite", "saldo", "situacao", "dias_limite")) a.put(k, p.get(k));
                    alertas.add(a);
                }
                if (!"aquisicao".equals(p.get("situacao"))) saldoTotal += Py.toInt(p.get("saldo"));
            }
            pessoas.add(Py.map("func_id", f.get("id"), "nome", f.get("nome"), "tipo", f.get("tipo"), "admissao", f.get("admissao"), "salario", sal,
                    "periodos", per, "saldo_total", saldoTotal));
        }
        List<Map<String, Object>> prox = new ArrayList<>();
        for (Row r : con.execute("SELECT g.*, f.nome FROM rh_ferias g JOIN funcionarios f ON f.id=g.func_id ORDER BY g.inicio")) {
            Map<String, Object> x = r.dict();
            LocalDate ini = Py.parseDate(x.get("inicio"));
            LocalDate fim = ini.plusDays(Py.toInt(x.get("dias")) - 1);
            if (!fim.isBefore(h.minusDays(31))) {
                x.put("fim", fim.toString());
                x.put("retorno", fim.plusDays(1).toString());
                x.put("pagar_ate", ini.minusDays(2).toString());
                prox.add(x);
            }
        }
        alertas.sort(Comparator.comparingLong(a -> Py.toInt(a.get("dias_limite"))));
        return Py.map("pessoas", pessoas, "alertas", alertas, "programadas", prox);
    }

    public static Map<String, Object> validarFerias(Conexao con, Map<String, Object> f, Object periodoInicio, LocalDate inicio, long dias, long abono,
                                                    Long ignorarId, LocalDate h) {
        Map<String, Object> p = null;
        for (Map<String, Object> x : periodosFerias(con, f, h)) if (x.get("periodo_inicio").equals(periodoInicio)) p = x;
        if (p == null) throw new IllegalArgumentException("Período aquisitivo inválido.");
        if ("aquisicao".equals(p.get("situacao"))) {
            throw new IllegalArgumentException("Este período ainda está em aquisição (completa em " + br(Py.parseDate(p.get("periodo_fim")).plusDays(1)) + ").");
        }
        List<Map<String, Object>> outros = new ArrayList<>();
        for (Object o : Py.asList(p.get("programacoes"))) {
            Map<String, Object> g = Py.asMap(o);
            if (ignorarId == null || Py.toInt(g.get("id")) != ignorarId) outros.add(g);
        }
        long usado = 0;
        for (Map<String, Object> g : outros) usado += Py.toInt(g.get("dias")) + Py.toInt(Py.or(g.get("abono_dias"), 0L));
        long direito = Py.toInt(p.get("direito"));
        if (dias + abono > direito - usado) throw new IllegalArgumentException("Saldo do período: " + (direito - usado) + " dia(s). Pedido: " + (dias + abono) + ".");
        if (abono > Math.floorDiv(direito, 3)) {
            throw new IllegalArgumentException("Abono pecuniário (vender dias): no máximo 1/3, ou seja " + Math.floorDiv(direito, 3) + " dias.");
        }
        if (abono != 0) for (Map<String, Object> g : outros) if (Py.toInt(Py.or(g.get("abono_dias"), 0L)) != 0) throw new IllegalArgumentException("O abono já foi usado neste período.");
        List<Long> partes = new ArrayList<>();
        for (Map<String, Object> g : outros) partes.add(Py.toInt(g.get("dias")));
        partes.add(dias);
        if (partes.size() > 3) throw new IllegalArgumentException("As férias podem ser divididas em no máximo 3 partes (CLT art. 134 §1º).");
        if (dias < 5) throw new IllegalArgumentException("Cada parte das férias precisa ter pelo menos 5 dias corridos.");
        long restante = direito - usado - dias - abono;
        long maior = 0;
        for (long x : partes) maior = Math.max(maior, x);
        if (maior < 14 && (restante < 14 || partes.size() == 3)) {
            throw new IllegalArgumentException("Uma das partes precisa ter pelo menos 14 dias corridos (CLT art. 134 §1º).");
        }
        Set<String> fer = PessoasFolha.feriadosSet(con);
        for (int k : new int[]{1, 2}) {
            LocalDate d = inicio.plusDays(k);
            if (PessoasBase.wd(d) == 6 || fer.contains(d.toString())) {
                throw new IllegalArgumentException("As férias não podem começar nos 2 dias antes de feriado ou domingo (" + br(d) + "). Escolha outro início.");
            }
        }
        LocalDate fim = inicio.plusDays(dias - 1);
        for (Row g : con.execute("SELECT * FROM rh_ferias WHERE func_id=?", f.get("id"))) {
            if (ignorarId != null && Py.toInt(g.get("id")) == ignorarId) continue;
            LocalDate gi = Py.parseDate(g.get("inicio"));
            LocalDate gf = gi.plusDays(Py.toInt(g.get("dias")) - 1);
            if (!(fim.isBefore(gi) || inicio.isAfter(gf))) throw new IllegalArgumentException("Conflita com as férias de " + br(gi) + " a " + br(gf) + ".");
        }
        return p;
    }

    public static Map<String, Object> salvarFerias(Conexao con, Map<String, Object> d, Long gid, LocalDate h) {
        Map<String, Object> f = func(con, d.get("func_id"));
        LocalDate inicio = Py.parseDate(d.get("inicio"));
        if (inicio == null) throw new IllegalArgumentException("Informe o início das férias.");
        long dias = (long) Py.num(d.get("dias")), abono = (long) Py.num(d.get("abono_dias"));
        Object pi = d.get("periodo_inicio");
        validarFerias(con, f, pi, inicio, dias, abono, gid, h);
        LocalDate fim = inicio.plusDays(dias - 1);
        String obs = txt(d.get("obs"));
        Object id = Db.comTrava(() -> {
            Object g = gid;
            if (gid != null) {
                Row antigo = con.execute("SELECT * FROM rh_ferias WHERE id=?", gid).fetchone();
                if (antigo != null) desmarcarPresenca(con, f.get("id"), Py.parseDate(antigo.get("inicio")), Py.toInt(antigo.get("dias")));
                con.execute("UPDATE rh_ferias SET periodo_inicio=?, inicio=?, dias=?, abono_dias=?, obs=? WHERE id=?", pi, inicio.toString(), dias, abono, obs, gid);
            } else {
                g = con.execute("INSERT INTO rh_ferias (func_id, periodo_inicio, inicio, dias, abono_dias, obs, criado_em) VALUES (?,?,?,?,?,?,?)",
                        f.get("id"), pi, inicio.toString(), dias, abono, obs, agora()).lastrowid;
            }
            for (LocalDate dia = inicio; !dia.isAfter(fim); dia = dia.plusDays(1)) {
                con.execute("INSERT INTO presenca (func_id, data, situacao, obs) VALUES (?,?, 'FE', 'férias programadas no RH') ON CONFLICT(func_id, data) DO NOTHING",
                        f.get("id"), dia.toString());
            }
            con.commit();
            return g;
        });
        double sal = Py.num(f.get("salario"));
        return Py.map("id", id, "fim", fim.toString(), "retorno", fim.plusDays(1).toString(), "pagar_ate", inicio.minusDays(2).toString(),
                "valor_estimado", sal != 0 ? (Object) Py.round(sal / 30 * dias * (4.0 / 3) + sal / 30 * abono * (4.0 / 3), 2) : null);
    }

    static void desmarcarPresenca(Conexao con, Object fid, LocalDate inicio, long dias) {
        if (inicio == null) return;
        LocalDate fim = inicio.plusDays(dias - 1);
        con.execute("DELETE FROM presenca WHERE func_id=? AND situacao='FE' AND obs='férias programadas no RH' AND data BETWEEN ? AND ?",
                fid, inicio.toString(), fim.toString());
    }

    public static void excluirFerias(Conexao con, long gid) {
        Row g = con.execute("SELECT * FROM rh_ferias WHERE id=?", gid).fetchone();
        if (g == null) throw new IllegalArgumentException("Férias não encontradas.");
        Db.comTrava(() -> {
            desmarcarPresenca(con, g.get("func_id"), Py.parseDate(g.get("inicio")), Py.toInt(g.get("dias")));
            con.execute("DELETE FROM rh_ferias WHERE id=?", gid);
            con.commit();
        });
    }

    // ------------------------------------------------------------------ EPI (NR-6)
    public static Map<String, Object> epiFicha(Conexao con, Object fid, LocalDate h0) {
        Map<String, Object> f = func(con, fid);
        LocalDate h = hoje(h0);
        List<Map<String, Object>> linhas = new ArrayList<>();
        for (Row r : con.execute("SELECT e.*, i.nome AS item_nome, i.ca AS item_ca, i.ca_validade AS item_ca_validade, i.vida_util_dias "
                + "FROM rh_epi e LEFT JOIN estoque_itens i ON i.id=e.item_id WHERE e.func_id=? ORDER BY e.data DESC, e.id DESC", f.get("id"))) {
            Map<String, Object> x = r.dict();
            x.put("item", Py.or(x.get("descricao"), x.get("item_nome")));
            x.put("ca", Py.or(x.get("ca"), x.get("item_ca")));
            LocalDate caVal = Py.parseDate(Py.or(x.get("ca_validade"), x.get("item_ca_validade")));
            x.put("ca_validade", caVal != null ? caVal.toString() : null);
            x.put("ca_situacao", caVal != null ? situacaoValidade(x.get("ca_validade"), h)[0] : "sem");
            long vida = Py.toInt(Py.or(x.get("vida_util_dias"), 0L));
            LocalDate dt = Py.parseDate(x.get("data"));
            LocalDate troca = vida != 0 && dt != null && !Py.truthy(x.get("devolvido_em")) ? dt.plusDays(vida) : null;
            x.put("troca_prevista", troca != null ? troca.toString() : null);
            x.put("troca_situacao", troca != null ? (troca.isBefore(h) ? "vencido" : troca.toEpochDay() - h.toEpochDay() <= ALERTA_DIAS ? "vence" : "ok") : "sem");
            linhas.add(x);
        }
        Set<Object> vinc = new HashSet<>();
        for (Row r : con.execute("SELECT saida_id FROM rh_epi WHERE saida_id IS NOT NULL")) vinc.add(r.get(0));
        String p1 = primeiroNome(f.get("nome"));
        List<Map<String, Object>> sugestoes = new ArrayList<>();
        for (Row s : con.execute("SELECT s.*, i.nome AS item, i.categoria, COALESCE(c.nome, s.centro_custos) AS centro FROM estoque_saidas s "
                + "JOIN estoque_itens i ON i.id=s.item_id LEFT JOIN estoque_centros c ON c.id=s.centro_id "
                + "WHERE s.centro_id IS NOT NULL OR s.codigo_dre IS NOT NULL ORDER BY s.data DESC")) {
            if (vinc.contains(s.get("id")) || !primeiroNome(Py.s(s.get("quem"))).equals(p1)) continue;
            String alvo = (Py.s(s.get("centro")) + " " + Py.s(s.get("categoria"))).toUpperCase();
            if (!(alvo.contains("EPI") || alvo.contains("UNIFORME") || alvo.contains("FERRAMENTA"))) continue;
            sugestoes.add(Py.map("saida_id", s.get("id"), "data", s.get("data"), "item", s.get("item"), "qtd", s.get("qtd"), "centro", s.get("centro"),
                    "quem", s.get("quem")));
        }
        Map<String, Object> fu = new LinkedHashMap<>();
        for (String k : List.of("id", "nome", "funcao", "cpf", "admissao", "empresa", "area")) fu.put(k, f.get(k));
        return Py.map("funcionario", fu, "entregas", linhas, "sugestoes", sugestoes);
    }

    static String semAcento(Object s, Normalizer.Form forma) {
        String n = Normalizer.normalize(Py.s(s), forma);
        StringBuilder b = new StringBuilder();
        for (char c : n.toCharArray()) if (c < 128) b.append(c);
        return b.toString();
    }

    static String primeiroNome(Object s) {
        String t = semAcento(s, Normalizer.Form.NFD).strip().toLowerCase();
        return t.isEmpty() ? "" : t.split(" ", -1)[0];
    }

    public static Map<String, Object> salvarEpi(Conexao con, Map<String, Object> d, Long eid) {
        Object fid = func(con, d.get("func_id")).get("id");
        List<Object> vals = new ArrayList<>();
        List<Object> itens = Py.truthy(d.get("lista")) ? Py.asList(d.get("lista")) : List.of(d);
        Db.comTrava(() -> {
            for (Object o : itens) {
                Map<String, Object> x = Py.asMap(o);
                LocalDate data = Py.parseDate(x.get("data"));
                if (data == null) throw new IllegalArgumentException("Informe a data da entrega.");
                Object qtd = Py.num(x.get("qtd")) != 0 ? (Object) Py.num(x.get("qtd")) : (Object) 1L;
                long it = (long) Py.num(x.get("item_id"));
                Object itemId = it != 0 ? (Object) it : null;
                String desc = txt(x.get("descricao"));
                long sd = (long) Py.num(x.get("saida_id"));
                Object saida = sd != 0 ? (Object) sd : null;
                if (saida != null && eid == null) {
                    Row s = con.execute("SELECT item_id, qtd, data FROM estoque_saidas WHERE id=?", saida).fetchone();
                    if (s == null) throw new IllegalArgumentException("Requisição do estoque não encontrada.");
                    itemId = s.get("item_id");
                    qtd = s.get("qtd");
                    data = Py.parseDate(s.get("data"));
                }
                if (!Py.truthy(itemId) && desc == null) throw new IllegalArgumentException("Escolha o item do estoque ou escreva o EPI entregue.");
                LocalDate cv = Py.parseDate(x.get("ca_validade"));
                String caVal = cv != null ? cv.toString() : null;
                String dataTxt = data != null ? data.toString() : null;
                if (data == null) throw new IllegalArgumentException("Informe a data da entrega.");   // data inválida na requisição: o Python quebraria
                if (eid != null) {
                    LocalDate dv = Py.parseDate(x.get("devolvido_em"));
                    con.execute("UPDATE rh_epi SET data=?, item_id=?, descricao=?, qtd=?, ca=?, ca_validade=?, motivo=?, devolvido_em=? WHERE id=?",
                            dataTxt, itemId, desc, qtd, txt(x.get("ca")), caVal, txt(x.get("motivo")), dv != null ? dv.toString() : null, eid);
                    vals.add(eid);
                } else {
                    try {
                        vals.add(con.execute("INSERT INTO rh_epi (func_id, data, item_id, descricao, qtd, ca, ca_validade, saida_id, motivo, criado_em) "
                                + "VALUES (?,?,?,?,?,?,?,?,?,?)", fid, dataTxt, itemId, desc, qtd, txt(x.get("ca")), caVal, saida, txt(x.get("motivo")), agora()).lastrowid);
                    } catch (DbErro.Integridade e) {
                        throw new IllegalArgumentException("Esta requisição do estoque já está na ficha de EPI.");
                    }
                }
            }
            con.commit();
        });
        return Py.map("ids", vals);
    }

    public static void excluirEpi(Conexao con, long eid) {
        Db.comTrava(() -> {
            con.execute("DELETE FROM rh_epi WHERE id=?", eid);
            con.commit();
        });
    }

    /** CA, validade do CA e vida útil no item do estoque. */
    public static void salvarCaItem(Conexao con, long itemId, Map<String, Object> d) {
        if (con.execute("SELECT 1 FROM estoque_itens WHERE id=?", itemId).fetchone() == null) throw new IllegalArgumentException("Item não encontrado.");
        LocalDate v = Py.parseDate(d.get("ca_validade"));
        long vida = (long) Py.num(d.get("vida_util_dias"));
        Db.comTrava(() -> {
            con.execute("UPDATE estoque_itens SET ca=?, ca_validade=?, vida_util_dias=? WHERE id=?", txt(d.get("ca")), v != null ? v.toString() : null,
                    vida != 0 ? (Object) vida : null, itemId);
            con.commit();
        });
    }

    public static List<Map<String, Object>> epiItens(Conexao con) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (Row r : con.execute("SELECT id, nome, categoria, ca, ca_validade, vida_util_dias FROM estoque_itens WHERE ativo=1 ORDER BY nome COLLATE NOCASE")) {
            Map<String, Object> x = r.dict();
            String cat = Py.s(x.get("categoria")).toUpperCase();
            x.put("epi", Py.truthy(x.get("ca")) || cat.contains("EPI") || cat.contains("UNIFORME") || cat.contains("SEGURAN"));
            x.put("ca_situacao", situacaoValidade(x.get("ca_validade"), null)[0]);
            out.add(x);
        }
        return out;
    }

    public static List<Map<String, Object>> epiAlertas(Conexao con, LocalDate h) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> f : ativos(con, h)) {
            Map<String, Object> fic;
            try {
                fic = epiFicha(con, f.get("id"), h);
            } catch (IllegalArgumentException e) {
                continue;
            }
            for (Object o : Py.asList(fic.get("entregas"))) {
                Map<String, Object> e = Py.asMap(o);
                if ("vencido".equals(e.get("troca_situacao")) || "vence".equals(e.get("troca_situacao"))) {
                    out.add(Py.map("func_id", f.get("id"), "nome", f.get("nome"), "item", e.get("item"), "quando", e.get("troca_prevista"), "motivo", "troca",
                            "situacao", e.get("troca_situacao")));
                }
                if ("vencido".equals(e.get("ca_situacao")) && !Py.truthy(e.get("devolvido_em"))) {
                    out.add(Py.map("func_id", f.get("id"), "nome", f.get("nome"), "item", e.get("item"), "quando", e.get("ca_validade"), "motivo", "CA vencido",
                            "situacao", "vencido"));
                }
            }
        }
        return out;
    }

    // ------------------------------------------------------------------ indicadores
    public static Map<String, Object> indicadores(Conexao con, Object anoObj, Object mesObj, LocalDate h0) {
        int ano = (int) Py.toInt(anoObj), mes = (int) Py.toInt(mesObj);
        List<Map<String, Object>> funcs = Row.dicts(con.execute("SELECT * FROM funcionarios WHERE COALESCE(tipo,'CLT') <> 'TERCEIRIZADO'").fetchall());
        Set<String> fer = PessoasFolha.feriadosSet(con);
        List<Map<String, Object>> meses = new ArrayList<>();
        for (int k = 11; k >= 0; k--) {
            int t = ano * 12 + (mes - 1) - k;
            int a = Math.floorDiv(t, 12), m = Math.floorMod(t, 12) + 1;
            LocalDate ini = LocalDate.of(a, m, 1), fim = LocalDate.of(a, m, PessoasBase.diasNoMes(a, m));
            long noFim = 0, noIni = 0, adm = 0, desl = 0;
            for (Map<String, Object> f : funcs) {
                LocalDate ad = Py.parseDate(f.get("admissao")), de = Py.parseDate(f.get("desligamento"));
                boolean vale = Py.truthy(f.get("ativo")) || de != null;
                if ((ad == null || !ad.isAfter(fim)) && (de == null || de.isAfter(fim)) && vale) noFim++;
                if ((ad == null || ad.isBefore(ini)) && (de == null || !de.isBefore(ini)) && vale) noIni++;
                if (ad != null && !ad.isBefore(ini) && !ad.isAfter(fim)) adm++;
                if (de != null && !de.isBefore(ini) && !de.isAfter(fim)) desl++;
            }
            long uteis = 0;
            for (int d = 1; d <= fim.getDayOfMonth(); d++) {
                LocalDate x = LocalDate.of(a, m, d);
                if (PessoasBase.wd(x) < 5 && !fer.contains(x.toString())) uteis++;
            }
            Map<String, Long> p = new HashMap<>();
            long lancados = 0;
            for (Row r : con.execute("SELECT situacao, COUNT(*) n FROM presenca WHERE data BETWEEN ? AND ? GROUP BY situacao", ini.toString(), fim.toString())) {
                p.put(Py.str(r.get("situacao")), Py.toInt(r.get("n")));
                lancados += Py.toInt(r.get("n"));
            }
            Object he = con.execute("SELECT COALESCE(SUM(horas_extra),0) FROM presenca WHERE data BETWEEN ? AND ?", ini.toString(), fim.toString()).escalar();
            double media = (noIni + noFim) / 2.0;
            if (media == 0) media = 1;
            long fa = p.getOrDefault("F", 0L), at = p.getOrDefault("A", 0L);
            meses.add(Py.map("mes", a + "-" + PessoasBase.mm(m), "headcount", noFim, "admissoes", adm, "desligamentos", desl,
                    "turnover", Py.round(((adm + desl) / 2.0) / media * 100, 1), "faltas", fa, "atestados", at,
                    "absenteismo", noFim != 0 && uteis != 0 ? Py.round((double) (fa + at) / (noFim * uteis) * 100, 1) : 0.0,
                    "horas_extras", Py.round(Py.num(he), 1), "dias_lancados", lancados));
        }
        LocalDate h = hoje(h0);
        List<Map<String, Object>> ativos = new ArrayList<>();
        for (Map<String, Object> f : ativos(con, h0)) if (!"TERCEIRIZADO".equals(f.get("tipo"))) ativos.add(f);
        List<Double> casa = new ArrayList<>();
        for (Map<String, Object> f : ativos) {
            LocalDate ad = Py.parseDate(f.get("admissao"));
            if (ad != null) casa.add((h.toEpochDay() - ad.toEpochDay()) / 365.25);
        }
        Map<String, Object> faixas = Py.map("até 6 meses", 0L, "6 meses a 1 ano", 0L, "1 a 2 anos", 0L, "2 a 5 anos", 0L, "mais de 5 anos", 0L);
        for (double c : casa) {
            String k = c < .5 ? "até 6 meses" : c < 1 ? "6 meses a 1 ano" : c < 2 ? "1 a 2 anos" : c < 5 ? "2 a 5 anos" : "mais de 5 anos";
            faixas.put(k, (Long) faixas.get(k) + 1);
        }
        List<Map<String, Object>> aniversarios = new ArrayList<>();
        for (Map<String, Object> f : ativos) {
            LocalDate nn = Py.parseDate(f.get("nascimento"));
            if (nn != null && nn.getMonthValue() == mes) aniversarios.add(Py.map("nome", f.get("nome"), "dia", (long) nn.getDayOfMonth()));
            LocalDate a0 = Py.parseDate(f.get("admissao"));
            if (a0 != null && a0.getMonthValue() == mes && a0.getYear() < ano) {
                aniversarios.add(Py.map("nome", f.get("nome"), "dia", (long) a0.getDayOfMonth(), "empresa_anos", (long) (ano - a0.getYear())));
            }
        }
        aniversarios.sort(Comparator.comparingLong(x -> Py.toInt(x.get("dia"))));
        LocalDate ini = LocalDate.of(ano, mes, 1), fim = LocalDate.of(ano, mes, PessoasBase.diasNoMes(ano, mes));
        List<Map<String, Object>> hePessoa = new ArrayList<>();
        for (Row r : con.execute("SELECT f.nome, SUM(p.horas_extra) h FROM presenca p JOIN funcionarios f ON f.id=p.func_id WHERE p.data BETWEEN ? AND ? "
                + "AND p.horas_extra > 0 GROUP BY f.id ORDER BY h DESC", ini.toString(), fim.toString())) {
            hePessoa.add(Py.map("nome", r.get("nome"), "horas", Py.round(Py.num(r.get("h")), 1)));
        }
        List<Map<String, Object>> faltasPessoa = new ArrayList<>();
        for (Row r : con.execute("SELECT f.nome, SUM(CASE WHEN p.situacao='F' THEN 1 ELSE 0 END) f, SUM(CASE WHEN p.situacao='A' THEN 1 ELSE 0 END) a FROM presenca p "
                + "JOIN funcionarios f ON f.id=p.func_id WHERE p.data BETWEEN ? AND ? AND p.situacao IN ('F','A') GROUP BY f.id ORDER BY f DESC, a DESC",
                maisMeses(ini, -11).toString(), fim.toString())) {
            faltasPessoa.add(Py.map("nome", r.get("nome"), "faltas", r.get("f"), "atestados", r.get("a")));
        }
        double somaCasa = 0, somaTurn = 0, somaAbs = 0;
        for (double c : casa) somaCasa += c;
        for (Map<String, Object> x : meses) somaTurn += Py.num(x.get("turnover"));
        for (Map<String, Object> x : meses) somaAbs += Py.num(x.get("absenteismo"));
        return Py.map("meses", meses, "ativos", (long) ativos.size(), "tempo_medio_anos", casa.isEmpty() ? null : (Object) Py.round(somaCasa / casa.size(), 1),
                "tempo_de_casa", faixas, "por_tipo", por(ativos, "tipo"), "por_area", por(ativos, "area"), "aniversarios", aniversarios,
                "horas_extras_pessoa", hePessoa, "faltas_pessoa_12m", faltasPessoa,
                "turnover_12m", Py.round(somaTurn, 1), "absenteismo_12m", Py.round(somaAbs / 12, 1));
    }

    static Map<String, Object> por(List<Map<String, Object>> ativos, String k) {
        TreeMap<String, Object> out = new TreeMap<>();
        for (Map<String, Object> f : ativos) {
            String v = Py.truthy(f.get(k)) ? Py.str(f.get(k)) : "—";
            out.put(v, (out.containsKey(v) ? (Long) out.get(v) : 0L) + 1);
        }
        return new LinkedHashMap<>(out);
    }

    // ------------------------------------------------------------------ admissão (checklist)
    public static final Map<String, String[][]> CHECKLIST = new LinkedHashMap<>();

    static {
        CHECKLIST.put("CLT", new String[][]{{"docs", "Documentos pessoais (RG, CPF, CTPS digital, título, reservista, certidões)"},
                {"residencia", "Comprovante de residência"}, {"aso", "Exame admissional (ASO) antes de começar"},
                {"contrato", "Contrato de trabalho e de experiência (45 + 45 dias) assinados"},
                {"esocial", "Registro no eSocial (S-2200) até o dia anterior ao início"}, {"banco", "Conta para salário"},
                {"vt", "Opção / declaração de vale-transporte"}, {"dependentes", "Dependentes (salário-família e IR)"},
                {"integracao", "Integração de segurança e ordem de serviço (NR-1)"}, {"nr06", "Treinamento de EPI (NR-6) e ficha de EPI assinada"},
                {"nrs_obra", "NR-35 e NR-10 válidas (quem vai para obra)"}, {"uniforme", "Uniforme entregue"}, {"presenca", "Cadastro no controle de presença"}});
        CHECKLIST.put("COOPERADO", new String[][]{{"docs", "Documentos pessoais e comprovante de residência"},
                {"contrato", "Termo de adesão / contrato com a cooperativa"}, {"aso", "ASO válido"}, {"integracao", "Integração de segurança (NR-1)"},
                {"nr06", "Treinamento de EPI (NR-6) e ficha de EPI assinada"}, {"nrs_obra", "NR-35 e NR-10 válidas"}, {"uniforme", "Uniforme entregue"},
                {"presenca", "Cadastro no controle de presença"}});
        CHECKLIST.put("ESTAGIARIO", new String[][]{{"docs", "Documentos pessoais e comprovante de matrícula"},
                {"tce", "Termo de compromisso de estágio (escola + empresa)"}, {"seguro", "Seguro contra acidentes pessoais"},
                {"supervisor", "Supervisor de estágio definido"}, {"integracao", "Integração de segurança (NR-1)"}, {"presenca", "Cadastro no controle de presença"}});
    }

    public static List<Map<String, Object>> checklist(Conexao con, Object fid, LocalDate h0) {
        LocalDate h = hoje(h0);
        Map<Object, Map<String, Map<String, Object>>> feitos = new HashMap<>();
        for (Row r : con.execute("SELECT * FROM rh_checklist")) feitos.computeIfAbsent(r.get("func_id"), k -> new HashMap<>()).put(Py.str(r.get("chave")), r.dict());
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> f : ativos(con, h0)) {
            if (Py.truthy(fid) && Py.toInt(f.get("id")) != Py.toInt(fid)) continue;
            String[][] itens = CHECKLIST.get(Py.str(Py.or(f.get("tipo"), "CLT")));
            if (itens == null || itens.length == 0) continue;
            LocalDate adm = Py.parseDate(f.get("admissao"));
            Map<String, Map<String, Object>> fe = feitos.getOrDefault(f.get("id"), Map.of());
            List<Map<String, Object>> lista = new ArrayList<>();
            long nf = 0, tot = 0;
            for (String[] it : itens) {
                Map<String, Object> x = fe.getOrDefault(it[0], Map.of());
                Map<String, Object> l = Py.map("chave", it[0], "texto", it[1], "feito", Py.truthy(x.get("feito_em")), "feito_em", x.get("feito_em"),
                        "obs", x.get("obs"), "na", Py.truthy(x.get("nao_aplica")));
                lista.add(l);
                if (!Py.truthy(l.get("na"))) {
                    tot++;
                    if (Py.truthy(l.get("feito"))) nf++;
                }
            }
            out.add(Py.map("func_id", f.get("id"), "nome", f.get("nome"), "tipo", f.get("tipo"), "admissao", f.get("admissao"),
                    "recente", adm != null && h.toEpochDay() - adm.toEpochDay() <= 90, "itens", lista, "feitos", nf, "total", tot));
        }
        out.sort(Comparator.<Map<String, Object>, Boolean>comparing(x -> Py.toInt(x.get("feitos")) >= Py.toInt(x.get("total")))
                .thenComparing(x -> !Py.truthy(x.get("recente"))).thenComparing(x -> Py.str(x.get("nome"))));
        return out;
    }

    public static final List<String> CAMPOS_FICHA = List.of("nome", "cpf", "rg", "nascimento", "telefone", "endereco", "escolaridade", "cnh_categoria",
            "contato_emergencia", "funcao", "area", "admissao", "pis", "banco_pix", "dependentes", "tam_camiseta", "tam_calca", "tam_botina");

    static List<Object> itensVazios(String tipo) {
        List<Object> out = new ArrayList<>();
        for (String[] it : CHECKLIST.getOrDefault(tipo, new String[0][])) out.add(Py.map("chave", it[0], "texto", it[1], "feito", false, "na", false));
        return out;
    }

    /** Ficha de onboarding para imprimir e assinar (sem salário). */
    public static Map<String, Object> fichaAdmissao(Conexao con, Object fid, Object tipo0, Object empresa0) {
        Object tipo = tipo0, empresa = empresa0;
        Map<String, Object> pessoa = new LinkedHashMap<>();
        Object itens;
        if (Py.truthy(fid)) {
            Map<String, Object> f = func(con, fid);
            tipo = Py.or(f.get("tipo"), "CLT");
            for (String k : CAMPOS_FICHA) pessoa.put(k, f.get(k));
            List<Map<String, Object>> ck = checklist(con, f.get("id"), null);
            itens = ck.isEmpty() ? null : ck.get(0).get("itens");
            if (itens == null) itens = itensVazios(Py.str(tipo));
            empresa = f.get("empresa");
        } else {
            tipo = tipo instanceof String t && CHECKLIST.containsKey(t) ? t : "CLT";
            for (String k : CAMPOS_FICHA) pessoa.put(k, null);
            itens = itensVazios(Py.str(tipo));
        }
        if (!(tipo instanceof String t2) || !CHECKLIST.containsKey(t2)) throw new IllegalArgumentException("A ficha de admissão é para CLT, cooperado ou estagiário.");
        String e = Py.truthy(empresa) ? Py.str(empresa) : "ILUMINAR";
        Map<String, Object> emp = FolhaContabil.empresaRecibo(con, e);
        Object razao = Ganchos.empresaCfg.apply(con, e).get("razao");
        if (Py.truthy(razao)) emp.put("nome", razao);
        return Py.map("tipo", tipo, "empresa", emp, "pessoa", pessoa, "itens", itens);
    }

    public static void marcarChecklist(Conexao con, Map<String, Object> d) {
        Object fid = func(con, d.get("func_id")).get("id");
        String chave = Py.s(d.get("chave"));
        boolean ok = false;
        for (String[][] itens : CHECKLIST.values()) for (String[] it : itens) if (it[0].equals(chave)) ok = true;
        if (!ok) throw new IllegalArgumentException("Item inválido.");
        String feito = Py.truthy(d.get("feito")) ? LocalDate.now().toString() : null;
        Db.comTrava(() -> {
            con.execute("INSERT INTO rh_checklist (func_id, chave, feito_em, nao_aplica, obs) VALUES (?,?,?,?,?) ON CONFLICT(func_id, chave) DO UPDATE SET "
                    + "feito_em=excluded.feito_em, nao_aplica=excluded.nao_aplica, obs=excluded.obs", fid, chave, feito, Py.truthy(d.get("na")) ? 1L : 0L, txt(d.get("obs")));
            con.commit();
        });
    }

    // ------------------------------------------------------------------ banco de horas
    public static final int VALIDADE_BANCO_MESES = 6;

    public static Map<String, Object> bancoHoras(Conexao con, LocalDate h0) {
        LocalDate h = hoje(h0);
        List<Map<String, Object>> pessoas = new ArrayList<>();
        for (Map<String, Object> f : ativos(con, h0)) {
            if ("TERCEIRIZADO".equals(f.get("tipo"))) continue;
            List<Map<String, Object>> movs = Row.dicts(con.execute("SELECT * FROM rh_banco_horas WHERE func_id=? ORDER BY data, id", f.get("id")).fetchall());
            List<Object[]> abertos = new ArrayList<>();
            for (Map<String, Object> m : movs) {
                double v = Py.num(m.get("horas"));
                if (v > 0) abertos.add(new Object[]{Py.parseDate(m.get("data")), v});
                else {
                    double deb = -v;
                    while (deb > 1e-9 && !abertos.isEmpty()) {
                        double usa = Math.min((double) abertos.get(0)[1], deb);
                        abertos.get(0)[1] = (double) abertos.get(0)[1] - usa;
                        deb -= usa;
                        if ((double) abertos.get(0)[1] <= 1e-9) abertos.remove(0);
                    }
                }
            }
            double soma = 0;
            for (Map<String, Object> m : movs) soma += Py.num(m.get("horas"));
            List<Map<String, Object>> vencendo = new ArrayList<>();
            for (Object[] ab : abertos) {
                double v = (double) ab[1];
                if (v > 1e-9) {
                    LocalDate d = (LocalDate) ab[0];
                    LocalDate vence = maisMeses(d, VALIDADE_BANCO_MESES);
                    vencendo.add(Py.map("data", d.toString(), "horas", Py.round(v, 2), "vence", vence.toString(), "dias", vence.toEpochDay() - h.toEpochDay()));
                }
            }
            List<Map<String, Object>> aVencer = new ArrayList<>();
            double vencidas = 0;
            for (Map<String, Object> x : vencendo) {
                if (Py.toInt(x.get("dias")) <= 30) aVencer.add(x);
                if (Py.toInt(x.get("dias")) < 0) vencidas += Py.num(x.get("horas"));
            }
            List<Map<String, Object>> rev = new ArrayList<>(movs);
            java.util.Collections.reverse(rev);
            pessoas.add(Py.map("func_id", f.get("id"), "nome", f.get("nome"), "saldo", Py.round(soma, 2), "movimentos", rev,
                    "a_vencer", aVencer, "vencidas", Py.round(vencidas, 2)));
        }
        return Py.map("pessoas", pessoas, "validade_meses", (long) VALIDADE_BANCO_MESES);
    }

    public static Object lancarBanco(Conexao con, Map<String, Object> d) {
        Object fid = func(con, d.get("func_id")).get("id");
        LocalDate data = Py.parseDate(d.get("data"));
        double horas = Py.num(d.get("horas"));
        if (data == null || horas == 0) throw new IllegalArgumentException("Informe a data e as horas (positivo = crédito, negativo = compensação).");
        if (Math.abs(horas) > 24 * 31) throw new IllegalArgumentException("Horas inválidas.");
        return Db.comTrava(() -> {
            Long bid = con.execute("INSERT INTO rh_banco_horas (func_id, data, horas, motivo, criado_em) VALUES (?,?,?,?,?)",
                    fid, data.toString(), horas, txt(d.get("motivo")), agora()).lastrowid;
            if (Py.truthy(d.get("folga")) && horas < 0) {
                con.execute("INSERT INTO presenca (func_id, data, situacao, obs) VALUES (?,?, 'FO', 'folga do banco de horas') "
                        + "ON CONFLICT(func_id, data) DO UPDATE SET situacao='FO', obs=excluded.obs", fid, data.toString());
                con.execute("DELETE FROM presenca_locais WHERE func_id=? AND data=?", fid, data.toString());
            }
            con.commit();
            return bid;
        });
    }

    public static void excluirBanco(Conexao con, long bid) {
        Db.comTrava(() -> {
            con.execute("DELETE FROM rh_banco_horas WHERE id=?", bid);
            con.commit();
        });
    }

    // ------------------------------------------------------------------ avaliação de desempenho
    public static final Map<String, String[][]> CRITERIOS = new LinkedHashMap<>();

    static {
        CRITERIOS.put("OBRA", new String[][]{{"seguranca", "Segurança: usa EPI e segue os procedimentos"}, {"qualidade", "Qualidade da instalação / do serviço"},
                {"produtividade", "Produtividade e cumprimento de prazo"}, {"assiduidade", "Pontualidade e assiduidade"},
                {"equipe", "Trabalho em equipe"}, {"cuidado", "Cuidado com ferramentas, veículo e material"},
                {"cliente", "Postura com o cliente"}, {"iniciativa", "Iniciativa e resolução de problemas"}});
        CRITERIOS.put("ADM", new String[][]{{"qualidade", "Qualidade e precisão do trabalho"}, {"produtividade", "Organização e cumprimento de prazo"},
                {"assiduidade", "Pontualidade e assiduidade"}, {"equipe", "Trabalho em equipe e comunicação"},
                {"cliente", "Atendimento (cliente interno e externo)"}, {"iniciativa", "Iniciativa e melhoria contínua"},
                {"conhecimento", "Domínio das ferramentas e processos"}});
        CRITERIOS.put("COMERCIAL", CRITERIOS.get("ADM"));
    }

    public static Map<String, Object> avaliacoes(Conexao con, Object fid) {
        String sql = "SELECT v.*, f.nome, f.area FROM rh_avaliacoes v JOIN funcionarios f ON f.id=v.func_id";
        List<Object> a = new ArrayList<>();
        if (Py.truthy(fid)) {
            sql += " WHERE v.func_id=?";
            a.add(Py.toInt(fid));
        }
        List<Map<String, Object>> out = new ArrayList<>();
        for (Row r : con.executeL(sql + " ORDER BY v.data DESC, v.id DESC", a)) {
            Map<String, Object> x = r.dict();
            x.put("notas", Json.ler(Py.truthy(x.get("notas")) ? Py.str(x.get("notas")) : "{}"));
            out.add(x);
        }
        Map<Object, Map<String, Object>> ult = new HashMap<>();
        for (Map<String, Object> x : out) ult.putIfAbsent(x.get("func_id"), x);
        List<Map<String, Object>> equipe = new ArrayList<>();
        for (Map<String, Object> f : ativos(con, null)) {
            if ("TERCEIRIZADO".equals(f.get("tipo"))) continue;
            Map<String, Object> u = ult.get(f.get("id"));
            List<Object> hist = new ArrayList<>();
            for (Map<String, Object> x : out) if (x.get("func_id").equals(f.get("id"))) hist.add(x.get("media"));
            java.util.Collections.reverse(hist);
            equipe.add(Py.map("func_id", f.get("id"), "nome", f.get("nome"), "area", f.get("area"), "ultima", u != null ? u.get("data") : null,
                    "media", u != null ? u.get("media") : null, "historico", hist));
        }
        Map<String, Object> crit = new LinkedHashMap<>();
        for (Map.Entry<String, String[][]> e : CRITERIOS.entrySet()) {
            List<Object> l = new ArrayList<>();
            for (String[] c : e.getValue()) l.add(Py.map("chave", c[0], "texto", c[1]));
            crit.put(e.getKey(), l);
        }
        return Py.map("avaliacoes", out, "equipe", equipe, "criterios", crit);
    }

    public static Map<String, Object> salvarAvaliacao(Conexao con, Map<String, Object> d, Long aid) {
        Map<String, Object> f = func(con, d.get("func_id"));
        String[][] crit = CRITERIOS.getOrDefault(Py.str(Py.or(f.get("area"), "OBRA")), CRITERIOS.get("OBRA"));
        Map<String, Object> notas = new LinkedHashMap<>();
        Map<String, Object> dn = Py.asMap(Py.or(d.get("notas"), new LinkedHashMap<>()));
        for (String[] c : crit) {
            Object v = dn.get(c[0]);
            if (v == null || "".equals(v)) throw new IllegalArgumentException("Dê uma nota de 1 a 5 em todos os critérios.");
            long iv = (long) Py.num(v);
            if (iv < 1 || iv > 5) throw new IllegalArgumentException("As notas vão de 1 a 5.");
            notas.put(c[0], iv);
        }
        LocalDate data = Py.parseDate(d.get("data"));
        if (data == null) data = LocalDate.now();
        double soma = 0;
        for (Object v : notas.values()) soma += (Long) v;
        double media = Py.round(soma / notas.size(), 2);
        Object[] vals = {f.get("id"), data.toString(), txt(d.get("periodo")), txt(d.get("avaliador")), Json.dumps(notas, true, false), media,
                txt(d.get("pontos_fortes")), txt(d.get("melhorar")), txt(d.get("plano"))};
        Object id = Db.comTrava(() -> {
            Object x = aid;
            if (aid != null) {
                con.execute("UPDATE rh_avaliacoes SET func_id=?, data=?, periodo=?, avaliador=?, notas=?, media=?, pontos_fortes=?, melhorar=?, plano=? WHERE id=?",
                        vals[0], vals[1], vals[2], vals[3], vals[4], vals[5], vals[6], vals[7], vals[8], aid);
            } else {
                x = con.execute("INSERT INTO rh_avaliacoes (func_id, data, periodo, avaliador, notas, media, pontos_fortes, melhorar, plano, criado_em) "
                        + "VALUES (?,?,?,?,?,?,?,?,?,?)", vals[0], vals[1], vals[2], vals[3], vals[4], vals[5], vals[6], vals[7], vals[8], agora()).lastrowid;
            }
            con.commit();
            return x;
        });
        return Py.map("id", id, "media", media);
    }

    public static void excluirAvaliacao(Conexao con, long aid) {
        Db.comTrava(() -> {
            con.execute("DELETE FROM rh_avaliacoes WHERE id=?", aid);
            con.commit();
        });
    }

    // ------------------------------------------------------------------ clima e riscos psicossociais (NR-1)
    /** (dimensão, pergunta, invertida) */
    public static final Object[][] CLIMA = {
            {"carga", "Consigo fazer meu trabalho no tempo combinado, sem correria constante.", false},
            {"carga", "Com frequência preciso trabalhar além do horário para dar conta.", true},
            {"autonomia", "Tenho liberdade para decidir como fazer meu trabalho.", false},
            {"autonomia", "Sou ouvido quando dou sugestões.", false},
            {"lideranca", "Meu líder me orienta e ajuda quando tenho dificuldade.", false},
            {"lideranca", "Recebo retorno (feedback) sobre o meu trabalho.", false},
            {"respeito", "Sou tratado com respeito por colegas e líderes.", false},
            {"respeito", "Já presenciei ou sofri humilhação, gritos ou assédio no trabalho.", true},
            {"reconhecimento", "Meu esforço é reconhecido.", false},
            {"reconhecimento", "Vejo possibilidade de crescer na empresa.", false},
            {"clareza", "Sei exatamente o que se espera de mim.", false},
            {"clareza", "Recebo ordens contraditórias de pessoas diferentes.", true},
            {"seguranca", "Tenho EPI e ferramentas adequados para trabalhar com segurança.", false},
            {"seguranca", "Sinto medo de me acidentar no trabalho.", true},
            {"equilibrio", "Consigo equilibrar o trabalho com a vida pessoal e a família.", false},
            {"equilibrio", "Termino o dia esgotado física ou mentalmente.", true},
            {"comunicacao", "As informações importantes chegam até mim a tempo.", false},
            {"comunicacao", "Sei a quem recorrer quando tenho um problema.", false},
    };
    public static final Map<String, Object> DIMENSOES = Py.map("carga", "Carga e ritmo de trabalho", "autonomia", "Autonomia e participação",
            "lideranca", "Apoio da liderança", "respeito", "Respeito e assédio", "reconhecimento", "Reconhecimento e crescimento",
            "clareza", "Clareza do papel", "seguranca", "Segurança física", "equilibrio", "Equilíbrio trabalho e vida", "comunicacao", "Comunicação");
    public static final int MIN_RESPOSTAS = 3;

    public static Map<String, Object> clima(Conexao con) {
        List<Map<String, Object>> pesq = new ArrayList<>();
        for (Row p : con.execute("SELECT * FROM rh_clima ORDER BY inicio DESC, id DESC")) {
            Map<String, Object> x = p.dict();
            x.put("acoes", Json.ler(Py.truthy(x.get("acoes")) ? Py.str(x.get("acoes")) : "{}"));
            List<Map<String, Object>> resp = new ArrayList<>();
            for (Row r : con.execute("SELECT * FROM rh_clima_respostas WHERE pesquisa_id=?", x.get("id"))) {
                Map<String, Object> m = new LinkedHashMap<>(Py.asMap(Json.ler(Py.str(r.get("respostas")))));
                m.put("_setor", r.get("setor"));
                m.put("_comentario", r.get("comentario"));
                resp.add(m);
            }
            x.put("n", (long) resp.size());
            boolean mostra = resp.size() >= MIN_RESPOSTAS;
            x.put("resultado", mostra ? resultadoClima(resp) : null);
            List<Object> com = new ArrayList<>();
            if (mostra) for (Map<String, Object> r : resp) if (Py.truthy(r.get("_comentario"))) com.add(r.get("_comentario"));
            x.put("comentarios", com);
            pesq.add(x);
        }
        List<Object> perguntas = new ArrayList<>();
        for (int i = 0; i < CLIMA.length; i++) perguntas.add(Py.map("i", (long) i, "dimensao", CLIMA[i][0], "texto", CLIMA[i][1]));
        return Py.map("pesquisas", pesq, "perguntas", perguntas, "dimensoes", DIMENSOES, "minimo", (long) MIN_RESPOSTAS);
    }

    static List<Map<String, Object>> resultadoClima(List<Map<String, Object>> resps) {
        Map<String, Long> soma = new HashMap<>(), cont = new HashMap<>();
        for (Map<String, Object> r : resps) {
            for (int i = 0; i < CLIMA.length; i++) {
                Object v = r.get(String.valueOf(i));
                if (v == null || "".equals(v)) continue;
                long iv = Py.toInt(v);
                if ((Boolean) CLIMA[i][2]) iv = 6 - iv;
                String dim = (String) CLIMA[i][0];
                soma.merge(dim, iv, Long::sum);
                cont.merge(dim, 1L, Long::sum);
            }
        }
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map.Entry<String, Object> e : DIMENSOES.entrySet()) {
            Long c = cont.get(e.getKey());
            if (c == null || c == 0) continue;
            double m = Py.round((double) soma.get(e.getKey()) / c, 2);
            out.add(Py.map("dimensao", e.getKey(), "nome", e.getValue(), "media", m, "risco", m >= 4 ? "baixo" : m >= 3 ? "moderado" : "alto"));
        }
        return out;
    }

    public static Object salvarPesquisa(Conexao con, Map<String, Object> d, Long pid) {
        String t = Py.s(d.get("titulo")).strip();
        LocalDate h = LocalDate.now();
        String titulo = t.isEmpty() ? "Pesquisa de clima " + PessoasBase.mm(h.getMonthValue()) + "/" + h.getYear() : t;
        return Db.comTrava(() -> {
            Object id = pid;
            if (pid != null) {
                Map<String, Object> sets = Py.map("titulo", titulo, "status", Py.or(d.get("status"), "aberta"));
                if (d.containsKey("acoes")) sets.put("acoes", Json.dumps(Py.or(d.get("acoes"), new LinkedHashMap<>())));
                List<String> s = new ArrayList<>();
                for (String k : sets.keySet()) s.add(k + "=?");
                List<Object> args = new ArrayList<>(sets.values());
                args.add(pid);
                con.executeL("UPDATE rh_clima SET " + String.join(",", s) + " WHERE id=?", args);
            } else {
                id = con.execute("INSERT INTO rh_clima (titulo, inicio, status, acoes) VALUES (?,?, 'aberta', '{}')", titulo, h.toString()).lastrowid;
            }
            con.commit();
            return id;
        });
    }

    public static void responder(Conexao con, long pid, Map<String, Object> d) {
        Row p = con.execute("SELECT status FROM rh_clima WHERE id=?", pid).fetchone();
        if (p == null) throw new IllegalArgumentException("Pesquisa não encontrada.");
        if (!"aberta".equals(p.get("status"))) throw new IllegalArgumentException("Esta pesquisa já foi encerrada.");
        Map<String, Object> resp = new LinkedHashMap<>();
        Map<String, Object> dr = Py.asMap(Py.or(d.get("respostas"), new LinkedHashMap<>()));
        for (int i = 0; i < CLIMA.length; i++) {
            Object v = dr.get(String.valueOf(i));
            if (v == null || "".equals(v)) throw new IllegalArgumentException("Responda todas as perguntas.");
            long iv = (long) Py.num(v);
            if (iv < 1 || iv > 5) throw new IllegalArgumentException("Respostas de 1 a 5.");
            resp.put(String.valueOf(i), iv);
        }
        String setor = Py.s(d.get("setor")).strip().toUpperCase();
        String com = Py.s(d.get("comentario")).strip();
        if (com.length() > 1000) com = com.substring(0, 1000);
        String comF = com.isEmpty() ? null : com;
        Db.comTrava(() -> {
            con.execute("INSERT INTO rh_clima_respostas (pesquisa_id, setor, respostas, comentario) VALUES (?,?,?,?)",
                    pid, setor.isEmpty() ? null : setor, Json.dumps(resp, true, false), comF);
            con.commit();
        });
    }

    public static void excluirPesquisa(Conexao con, long pid) {
        Db.comTrava(() -> {
            con.execute("DELETE FROM rh_clima_respostas WHERE pesquisa_id=?", pid);
            con.execute("DELETE FROM rh_clima WHERE id=?", pid);
            con.commit();
        });
    }

    // ------------------------------------------------------------------ resumo de alertas
    public static Map<String, Object> alertas(Conexao con, LocalDate h) {
        Map<String, Object> v = vencimentos(con, h), fe = ferias(con, h);
        List<Map<String, Object>> ep = epiAlertas(con, h);
        List<Object> ck = new ArrayList<>();
        for (Map<String, Object> c : checklist(con, null, h)) {
            if (Py.truthy(c.get("recente")) && Py.toInt(c.get("feitos")) < Py.toInt(c.get("total"))) {
                ck.add(Py.map("func_id", c.get("func_id"), "nome", c.get("nome"), "feitos", c.get("feitos"), "total", c.get("total")));
            }
        }
        List<Object> bh = new ArrayList<>();
        for (Object o : Py.asList(bancoHoras(con, h).get("pessoas"))) {
            Map<String, Object> p = Py.asMap(o);
            if (Py.truthy(p.get("a_vencer")) || Py.truthy(p.get("vencidas"))) {
                double av = 0;
                for (Object x : Py.asList(p.get("a_vencer"))) if (Py.toInt(Py.asMap(x).get("dias")) >= 0) av += Py.num(Py.asMap(x).get("horas"));
                bh.add(Py.map("func_id", p.get("func_id"), "nome", p.get("nome"), "vencidas", p.get("vencidas"), "a_vencer", av));
            }
        }
        return Py.map("documentos", v.get("alertas"), "ferias", fe.get("alertas"), "epi", ep, "admissao", ck, "banco_horas", bh);
    }

}
