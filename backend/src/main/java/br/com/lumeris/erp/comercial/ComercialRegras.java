package br.com.lumeris.erp.comercial;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Json;
import br.com.lumeris.erp.base.Params;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.base.Trilha;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Comercial › Configurações (comercial_regras.py, 2/12/2026): regras de comissão, metas e bônus com vigência. Cada regra
 * vale da data de início até a véspera da seguinte; ao gravar, ganha um compromisso na Agenda no dia em que entra em vigor.
 */
public final class ComercialRegras {
    private ComercialRegras() {}

    public static final List<String> BONUS = List.of("individual", "equipe", "nenhum");
    static final List<String> CAMPOS_PCT = List.of("comissao_padrao", "mensal_pct", "mensal_faixa_min", "mensal_faixa_pct", "trimestre_pct",
            "semestre_pct", "anual_pct");
    static final List<String> CAMPOS_RS = List.of("meta_individual", "meta_equipe", "decendio_valor", "decendio_minimo");

    static Map<String, Object> base() {
        return Py.map("comissao_padrao", 0.04, "meta_individual", 200000.0, "meta_equipe", null, "decendio_valor", 400.0,
                "decendio_minimo", 67000.0, "mensal_pct", 0.005, "mensal_faixa_min", 0.8, "mensal_faixa_pct", 0.0025,
                "trimestre_pct", 0.004, "semestre_pct", 0.003, "anual_pct", 0.002);
    }

    public static String chave(Object nome) {
        return Comercial.chave(nome);
    }

    // ------------------------------------------------------------------ leitura
    public static List<Map<String, Object>> carregar(Conexao con) {
        List<Row> rows;
        try {
            rows = con.execute("SELECT * FROM comercial_regras ORDER BY inicio").fetchall();
        } catch (RuntimeException e) {
            return new ArrayList<>();
        }
        List<Map<String, Object>> out = new ArrayList<>();
        for (Row r : rows) {
            Map<String, Object> d = base();
            d.putAll(Json.mapa(r.get("dados"), "{}"));
            d.put("id", r.get("id"));
            d.put("nome", r.get("nome"));
            d.put("inicio", r.get("inicio"));
            d.put("agenda_id", r.get("agenda_id"));
            d.put("alterado_em", r.tem("alterado_em") ? r.get("alterado_em") : null);
            out.add(d);
        }
        for (int i = 0; i + 1 < out.size(); i++) {
            out.get(i).put("fim", Py.parseDate(out.get(i + 1).get("inicio")).minusDays(1).toString());
        }
        if (!out.isEmpty()) out.get(out.size() - 1).put("fim", null);
        return out;
    }

    public static Map<String, Object> em(List<Map<String, Object>> regras, Object data) {
        LocalDate d = data instanceof LocalDate ld ? ld : Py.parseDate(data);
        if (d == null) return null;
        String iso = d.toString();
        Map<String, Object> atual = null;
        for (Map<String, Object> r : regras) {
            if (Py.s(r.get("inicio")).compareTo(iso) <= 0) atual = r;
            else break;
        }
        return atual;
    }

    public static Map<String, Object> pessoa(Map<String, Object> regra, Object nome) {
        if (regra == null) return null;
        String k = chave(nome);
        for (Object x : Py.asList(Py.or(regra.get("pessoas"), List.of()))) {
            Map<String, Object> m = Py.asMap(x);
            if (chave(m.get("nome")).equals(k)) return m;
        }
        return null;
    }

    public static double aliquota(List<Map<String, Object>> regras, Map<String, Object> p, Object vendedor, Object dataVenda, String tab) {
        Map<String, Object> r = em(regras, dataVenda);
        if (r == null) return tab.equals("instalacao") ? Py.toFloat(Py.or(p.get("comissao_aliquota"), 0L)) : 0.0;
        Map<String, Object> x = pessoa(r, vendedor);
        return Py.toFloat(x != null && x.get("comissao") != null ? x.get("comissao") : Py.or(r.get("comissao_padrao"), 0L));
    }

    @SuppressWarnings("unchecked")
    public static double aliquotaHoje(Map<String, Object> p) {
        List<Map<String, Object>> regras = p.get("_regras_com") instanceof List<?> l ? (List<Map<String, Object>>) l : List.of();
        Map<String, Object> r = em(regras, LocalDate.now());
        return r != null ? Py.toFloat(Py.or(r.get("comissao_padrao"), 0L)) : Py.toFloat(Py.or(p.get("comissao_aliquota"), 0L));
    }

    // ------------------------------------------------------------------ gravação
    static Double numero(Object v, String nome, boolean pct, boolean vazio) {
        if (v == null || "".equals(v)) {
            if (vazio) return null;
            throw new IllegalArgumentException("Preencha " + nome + ".");
        }
        double x;
        try {
            x = v instanceof String s ? Py.toFloat(s.replace(",", ".")) : Py.toFloat(v);
        } catch (RuntimeException e) {
            throw new IllegalArgumentException(nome + ": número inválido.");
        }
        if (Double.isNaN(x) || Double.isInfinite(x) || x < 0) throw new IllegalArgumentException(nome + ": precisa ser maior ou igual a zero.");
        if (pct && x > 1) throw new IllegalArgumentException(nome + ": use a fração (4% = 0,04).");
        return Py.round(x, pct ? 6 : 2);
    }

    static final Map<String, String> NOMES = Map.ofEntries(Map.entry("comissao_padrao", "a comissão de quem não está na lista"),
            Map.entry("meta_individual", "a meta individual do mês"), Map.entry("meta_equipe", "a meta da equipe"),
            Map.entry("decendio_valor", "o bônus do decêndio"), Map.entry("decendio_minimo", "a venda mínima do decêndio"),
            Map.entry("mensal_pct", "o bônus do mês"), Map.entry("mensal_faixa_min", "o início da faixa do mês"),
            Map.entry("mensal_faixa_pct", "o bônus da faixa do mês"), Map.entry("trimestre_pct", "o bônus do trimestre"),
            Map.entry("semestre_pct", "o bônus do semestre"), Map.entry("anual_pct", "o bônus do ano"));

    record Validada(String nome, String inicio, Map<String, Object> dados) {}

    static Validada validar(Map<String, Object> d, Map<String, String> nomesVendedores) {
        String nome = Py.s(d.get("nome")).strip();
        if (nome.isEmpty()) throw new IllegalArgumentException("Dê um nome à regra (ex.: Regras comerciais 2027).");
        LocalDate ini = Py.parseDate(d.get("inicio"));
        if (ini == null || ini.getYear() < 2000 || ini.getYear() > 2100) throw new IllegalArgumentException("Informe a data em que a regra começa a valer.");
        Map<String, Object> out = new LinkedHashMap<>();
        for (String k : CAMPOS_PCT) out.put(k, numero(d.get(k), NOMES.get(k), true, false));
        for (String k : CAMPOS_RS) out.put(k, numero(d.get(k), NOMES.get(k), false, k.equals("meta_equipe")));
        if ((Double) out.get("mensal_faixa_min") > 1) throw new IllegalArgumentException("O início da faixa do mês é uma fração da meta (80% = 0,8).");
        List<Object> pessoas = new ArrayList<>();
        Set<String> vistos = new HashSet<>();
        for (Object x0 : Py.asList(Py.or(d.get("pessoas"), List.of()))) {
            Map<String, Object> x = Py.asMap(x0);
            String n = Py.s(x.get("nome")).strip();
            if (n.isEmpty()) continue;
            String k = chave(n);
            if (vistos.contains(k)) throw new IllegalArgumentException(n + " aparece duas vezes na regra.");
            if (!nomesVendedores.containsKey(k)) throw new IllegalArgumentException(n + " não está na lista de vendedores (RH área Comercial ou Parâmetros).");
            vistos.add(k);
            String b = Py.truthy(x.get("bonus")) ? Py.str(x.get("bonus")) : "nenhum";
            if (!BONUS.contains(b)) throw new IllegalArgumentException("Tipo de bônus inválido para " + n + ".");
            pessoas.add(Py.map("nome", nomesVendedores.get(k), "comissao", numero(x.get("comissao"), "a comissão de " + n, true, false),
                    "bonus", b, "meta", Py.truthy(x.get("meta"))));
        }
        out.put("pessoas", pessoas);
        return new Validada(nome, ini.toString(), out);
    }

    static String brl(Object v) {
        return v == null ? "sem meta" : Py.brl(Py.num(v));
    }

    static String pct(Object v) {
        String s = String.format(java.util.Locale.ROOT, "%.2f", Py.num(v) * 100);
        s = s.replaceAll("0+$", "");
        s = s.replaceAll("[,.]+$", "");
        return s.replace(".", ",") + "%";
    }

    public static String resumo(String nome, String inicio, Map<String, Object> d) {
        List<String> l = new ArrayList<>();
        l.add("A partir de " + Py.parseDate(inicio).format(DateTimeFormatter.ofPattern("dd/MM/yyyy")) + " o sistema passa a usar \"" + nome
                + "\" no Comercial (Orçado × Realizado) e na DRE.");
        l.add("Meta individual do mês: " + brl(d.get("meta_individual")) + ". Meta da equipe: " + brl(d.get("meta_equipe")) + ".");
        l.add("Decêndio: " + brl(d.get("decendio_valor")) + " com venda de " + brl(d.get("decendio_minimo")) + " ou mais.");
        l.add("Mês: " + pct(d.get("mensal_pct")) + " com a meta batida; " + pct(d.get("mensal_faixa_pct")) + " a partir de "
                + pct(d.get("mensal_faixa_min")) + " da meta.");
        l.add("Trimestre " + pct(d.get("trimestre_pct")) + ", semestre " + pct(d.get("semestre_pct")) + ", ano " + pct(d.get("anual_pct"))
                + " com a meta batida.");
        l.add("Comissão de quem não está na lista: " + pct(d.get("comissao_padrao")) + ".");
        for (Object x0 : Py.asList(Py.or(d.get("pessoas"), List.of()))) {
            Map<String, Object> x = Py.asMap(x0);
            String b = switch (Py.s(x.get("bonus"))) {
                case "individual" -> "bônus pela meta individual";
                case "equipe" -> "bônus pela meta da equipe";
                default -> "sem bônus";
            };
            l.add(x.get("nome") + ": comissão " + pct(x.get("comissao")) + ", " + b + (Py.truthy(x.get("meta")) ? "" : ", sem meta individual") + ".");
        }
        return String.join("\n", l);
    }

    static String agora() {
        return LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss"));
    }

    static Object agenda(Conexao con, Object agendaId, String nome, String inicio, Map<String, Object> d) {
        String titulo = nome.toLowerCase().startsWith("regras") ? "Entram em vigor as " + nome : "Entra em vigor: " + nome;
        String desc = resumo(nome, inicio, d);
        if (agendaId != null && con.execute("SELECT 1 FROM agenda_itens WHERE id=?", agendaId).fetchone() != null) {
            con.execute("UPDATE agenda_itens SET titulo=?, descricao=?, data=?, rec='unica', modo='dia', tela='comercial' WHERE id=?",
                    titulo, desc, inicio, agendaId);
            return agendaId;
        }
        return con.execute("INSERT INTO agenda_itens (titulo, descricao, categoria, rec, data, modo, ajuste, responsavel, tela, ativo, criado_em) "
                + "VALUES (?,?,?,?,?,?,?,?,?,1,?)", titulo, desc, "Gestão", "unica", inicio, "dia", "manter", null, "comercial", agora()).lastrowid;
    }

    public static long salvar(Conexao con, Map<String, Object> d, Long rid) {
        Map<String, Object> p = Params.get(con);
        Map<String, String> nomes = new LinkedHashMap<>();
        for (Map<String, Object> v : Comercial.listaVendedores(con, p, null)) nomes.put(chave(v.get("nome")), Py.str(v.get("nome")));
        Validada v = validar(d == null ? Map.of() : d, nomes);
        String ag0 = agora();
        String dadosTxt = Json.dumps(v.dados());
        return Db.comTrava(() -> {
            Row outra = con.execute("SELECT id FROM comercial_regras WHERE inicio=?", v.inicio()).fetchone();
            if (outra != null && (rid == null || rid == 0 || outra.lng("id") != rid)) {
                throw new IllegalArgumentException("Já existe uma regra começando nessa data: edite a regra existente.");
            }
            long id;
            if (rid != null && rid != 0) {
                Row antes = con.execute("SELECT * FROM comercial_regras WHERE id=?", rid).fetchone();
                if (antes == null) throw new IllegalArgumentException("Regra não encontrada.");
                Object ag = agenda(con, antes.get("agenda_id"), v.nome(), v.inicio(), v.dados());
                con.execute("UPDATE comercial_regras SET nome=?, inicio=?, dados=?, agenda_id=?, alterado_em=? WHERE id=?",
                        v.nome(), v.inicio(), dadosTxt, ag, ag0, rid);
                Trilha.registrar(con, "regra comercial", "comercial_regras", String.valueOf(rid),
                        Py.map("nome", antes.get("nome"), "inicio", antes.get("inicio"), "dados", antes.get("dados")),
                        Py.map("nome", v.nome(), "inicio", v.inicio(), "dados", dadosTxt));
                id = rid;
            } else {
                Object ag = agenda(con, null, v.nome(), v.inicio(), v.dados());
                id = con.execute("INSERT INTO comercial_regras (nome, inicio, dados, agenda_id, criado_em, alterado_em) VALUES (?,?,?,?,?,?)",
                        v.nome(), v.inicio(), dadosTxt, ag, ag0, ag0).lastrowid;
                Trilha.registrar(con, "regra comercial", "comercial_regras", String.valueOf(id), new LinkedHashMap<>(),
                        Py.map("nome", v.nome(), "inicio", v.inicio(), "dados", dadosTxt));
            }
            con.commit();
            return id;
        });
    }

    public static void excluir(Conexao con, long rid) {
        Db.comTrava(() -> {
            Row r = con.execute("SELECT * FROM comercial_regras WHERE id=?", rid).fetchone();
            if (r == null) throw new IllegalArgumentException("Regra não encontrada.");
            if (Py.truthy(r.get("agenda_id"))) {
                con.execute("DELETE FROM agenda_feitos WHERE tipo='cal' AND ref=?", r.get("agenda_id"));
                con.execute("DELETE FROM agenda_itens WHERE id=?", r.get("agenda_id"));
            }
            con.execute("DELETE FROM comercial_regras WHERE id=?", rid);
            Trilha.registrar(con, "regra comercial excluída", "comercial_regras", String.valueOf(rid),
                    Py.map("nome", r.get("nome"), "inicio", r.get("inicio"), "dados", r.get("dados")), new LinkedHashMap<>());
            con.commit();
        });
    }
}
