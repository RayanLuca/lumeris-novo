package br.com.lumeris.erp.fin;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Params;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

/**
 * Bonificação operacional (bonus_operacional.py): obras de instalação com entrega técnica no mês, pelo nº de módulos;
 * coordenador (todas as obras + homologação), ajudante (obras da presença) e terceiro (valor da Instalação do projeto).
 * A rota /api/pessoas/bonus/... é do bloco Pessoas, que chama as funções públicas daqui. A parte da equipe própria
 * vai ao custo da obra (Tabelas.bonusObra) e à DRE linha 73 (custosEquipe, para o bloco Relatórios).
 */
public final class BonusOperacional {
    private BonusOperacional() {}

    public static final Map<String, Object> PAPEIS = Py.map("coordenador", "Coordenador (todas as obras + homologação)",
            "ajudante", "Ajudante (obras em que trabalhou)", "terceiro", "Terceiro (valor da Instalação do projeto)");
    public static final int COD_DRE = 73;
    public static final String INICIO_PADRAO = "2026-11";
    public static final List<String> CAMPOS_PROJETO = List.of("modulos", "homologado", "data_homologacao", "instalacao");
    static final LocalDate DATA_MIN = LocalDate.of(1, 1, 1);

    static double r2(double v) {
        return Py.round(v + 0.0, 2);
    }

    static int[] inicio(Map<String, Object> p) {
        String s = Py.str(Py.or(p.get("bonus_inicio"), INICIO_PADRAO));
        try {
            return new int[]{(int) Py.toInt(s.substring(0, Math.min(4, s.length()))), (int) Py.toInt(s.length() > 5 ? s.substring(5, Math.min(7, s.length())) : "")};
        } catch (RuntimeException e) {
            return new int[]{2026, 11};
        }
    }

    static int[] prox(int a, int m) {
        return m == 12 ? new int[]{a + 1, 1} : new int[]{a, m + 1};
    }

    static int[] mesDe(Object d0) {
        LocalDate d = Py.parseDate(d0);
        return d != null ? new int[]{d.getYear(), d.getMonthValue()} : null;
    }

    static int cmp(int[] a, int[] b) {
        return a[0] != b[0] ? Integer.compare(a[0], b[0]) : Integer.compare(a[1], b[1]);
    }

    static boolean igual(int[] a, int ano, int mes) {
        return a != null && a[0] == ano && a[1] == mes;
    }

    // ------------------------------------------------------------------ cadastro
    public static List<Map<String, Object>> participantes(Conexao con) {
        Map<Object, List<Map<String, Object>>> vals = new HashMap<>();
        for (Row r : con.execute("SELECT * FROM bonus_valores ORDER BY inicio")) vals.computeIfAbsent(r.get("part_id"), x -> new ArrayList<>()).add(r.dict());
        List<Map<String, Object>> out = new ArrayList<>();
        for (Row r : con.execute("SELECT * FROM bonus_participantes ORDER BY ativo DESC, COALESCE(ordem, 99), id")) {
            Map<String, Object> d = r.dict();
            d.put("valores", vals.getOrDefault(r.get("id"), new ArrayList<>()));
            out.add(d);
        }
        return out;
    }

    @SuppressWarnings("unchecked")
    static Map<String, Double> valorEm(Map<String, Object> part, Object data) {
        String dt = Py.s(data);
        if (dt.length() > 10) dt = dt.substring(0, 10);
        double vm = 0.0, vh = 0.0;
        for (Map<String, Object> x : (List<Map<String, Object>>) part.get("valores")) {
            if (Py.str(x.get("inicio")).compareTo(dt) <= 0) {
                vm = Py.num(x.get("valor_modulo"));
                vh = Py.num(x.get("valor_homologacao"));
            }
        }
        Map<String, Double> v = new LinkedHashMap<>();
        v.put("valor_modulo", vm);
        v.put("valor_homologacao", vh);
        return v;
    }

    public static long salvarParticipante(Conexao con, Map<String, Object> d) {
        String nome = String.join(" ", Py.s(d.get("nome")).strip().split("\\s+")).strip();
        if (nome.length() > 80) nome = nome.substring(0, 80);
        Object papel = d.get("papel");
        if (nome.isEmpty()) throw new IllegalArgumentException("Informe o nome.");
        if (!PAPEIS.containsKey(Py.s(papel)) || !(papel instanceof String)) throw new IllegalArgumentException("Papel inválido.");
        Object f = d.get("func_id");
        String fs = Py.s(f);
        Long fid = !fs.isEmpty() && fs.chars().allMatch(Character::isDigit) ? Long.parseLong(fs) : null;
        if (papel.equals("ajudante") && (fid == null || fid == 0)) {
            throw new IllegalArgumentException("Escolha o funcionário: o ajudante recebe pelas obras em que aparece no Controle de presença.");
        }
        Object a = d.get("ativo");
        long ativo = Objects.equals(a, 0L) || Objects.equals(a, 0.0) || "0".equals(a) || Boolean.FALSE.equals(a) ? 0 : 1;
        String nomeF = nome;
        long pid = Db.comTrava(() -> {
            Object p0 = d.get("id");
            long id;
            if (Py.truthy(p0)) {
                id = Py.toInt(p0);
                con.execute("UPDATE bonus_participantes SET nome=?, papel=?, func_id=?, ativo=? WHERE id=?", nomeF, papel, fid, ativo, id);
            } else {
                id = con.execute("INSERT INTO bonus_participantes (nome, papel, func_id, ativo, criado_em) VALUES (?,?,?,?,?)", nomeF, papel, fid, ativo,
                        LocalDateTime.now().withNano(0).format(DateTimeFormatter.ISO_LOCAL_DATE_TIME)).lastrowid;
            }
            con.commit();
            return id;
        });
        if (d.get("valor_modulo") != null && !"".equals(d.get("valor_modulo")) && !Py.truthy(d.get("id"))) {
            salvarValor(con, Py.map("part_id", pid, "inicio", d.get("inicio"), "valor_modulo", d.get("valor_modulo"), "valor_homologacao", d.get("valor_homologacao")));
        }
        return pid;
    }

    public static void excluirParticipante(Conexao con, long pid) {
        Db.comTrava(() -> {
            for (String t : List.of("bonus_valores", "bonus_obra", "bonus_descontos")) con.execute("DELETE FROM " + t + " WHERE part_id=?", pid);
            con.execute("DELETE FROM bonus_participantes WHERE id=?", pid);
            con.commit();
        });
    }

    public static void salvarValor(Conexao con, Map<String, Object> d) {
        long pid = Py.toInt(Py.or(d.get("part_id"), 0L));
        LocalDate ini = Py.parseDate(d.get("inicio"));
        if (ini == null) throw new IllegalArgumentException("Informe a data em que o valor passa a valer.");
        if (con.execute("SELECT 1 FROM bonus_participantes WHERE id=?", pid).fetchone() == null) throw new IllegalArgumentException("Participante não encontrado.");
        double vm = Py.num(d.get("valor_modulo")), vh = Py.num(d.get("valor_homologacao"));
        if (vm < 0 || vh < 0) throw new IllegalArgumentException("Valor não pode ser negativo.");
        Db.comTrava(() -> {
            con.execute("INSERT INTO bonus_valores (part_id, inicio, valor_modulo, valor_homologacao) VALUES (?,?,?,?) "
                    + "ON CONFLICT(part_id, inicio) DO UPDATE SET valor_modulo=excluded.valor_modulo, valor_homologacao=excluded.valor_homologacao",
                    pid, ini.toString(), vm, vh);
            con.commit();
        });
    }

    public static void excluirValor(Conexao con, long vid) {
        Db.comTrava(() -> {
            con.execute("DELETE FROM bonus_valores WHERE id=?", vid);
            con.commit();
        });
    }

    static boolean sim(Object inc) {
        return Objects.equals(inc, 1L) || Objects.equals(inc, 1.0) || "1".equals(inc) || Boolean.TRUE.equals(inc);
    }

    public static void marcarObra(Conexao con, Map<String, Object> d) {
        long ref = Py.toInt(Py.or(d.get("ref"), 0L)), pid = Py.toInt(Py.or(d.get("part_id"), 0L));
        Object inc = d.get("incluido");
        Map<String, Object> part = null;
        for (Map<String, Object> x : participantes(con)) if (Objects.equals(x.get("id"), pid)) {
            part = x;
            break;
        }
        Row obra = con.execute("SELECT * FROM instalacao WHERE id=?", ref).fetchone();
        if (part == null || obra == null) throw new IllegalArgumentException("Obra ou participante não encontrado.");
        Db.comTrava(() -> {
            if (inc == null || "".equals(inc)) {
                con.execute("DELETE FROM bonus_obra WHERE ref=? AND part_id=?", ref, pid);
            } else {
                con.execute("INSERT INTO bonus_obra (ref, part_id, incluido) VALUES (?,?,?) ON CONFLICT(ref, part_id) DO UPDATE SET incluido=excluded.incluido",
                        ref, pid, sim(inc) ? 1L : 0L);
            }
            con.commit();
        });
        if ("terceiro".equals(part.get("papel")) && sim(inc) && obra.num("instalacao") <= 0) {
            double v = obra.num("modulos") * valorEm(part, Py.or(obra.get("data_conclusao"), "")).get("valor_modulo");
            if (v > 0) salvarProjeto(con, Py.map("ref", ref, "instalacao", r2(v)));
        }
    }

    public static void salvarDesconto(Conexao con, Map<String, Object> d) {
        long a = Py.toInt(d.get("ano")), m = Py.toInt(d.get("mes")), pid = Py.toInt(Py.or(d.get("part_id"), 0L));
        Object v = d.get("valor");
        Db.comTrava(() -> {
            String obs = Py.s(d.get("obs")).strip();
            if ((v == null || "".equals(v)) && obs.isEmpty()) {
                con.execute("DELETE FROM bonus_descontos WHERE ano=? AND mes=? AND part_id=?", a, m, pid);
            } else {
                con.execute("INSERT INTO bonus_descontos (ano, mes, part_id, valor, obs) VALUES (?,?,?,?,?) ON CONFLICT(ano, mes, part_id) "
                        + "DO UPDATE SET valor=excluded.valor, obs=excluded.obs", a, m, pid, -Math.abs(Py.num(v)),
                        obs.isEmpty() ? null : obs.substring(0, Math.min(200, obs.length())));
            }
            con.commit();
        });
    }

    public static void salvarProjeto(Conexao con, Map<String, Object> d) {
        long ref = Py.toInt(Py.or(d.get("ref"), 0L));
        if (con.execute("SELECT 1 FROM instalacao WHERE id=?", ref).fetchone() == null) throw new IllegalArgumentException("Obra não encontrada.");
        Map<String, Object> pay = new LinkedHashMap<>();
        for (String k : CAMPOS_PROJETO) if (d.containsKey(k)) pay.put(k, d.get(k));
        if (pay.containsKey("homologado")) {
            String h0 = Py.s(pay.get("homologado")).strip();
            String h = h0.isEmpty() ? h0 : h0.substring(0, 1).toUpperCase() + h0.substring(1).toLowerCase();
            pay.put("homologado", h.equals("Sim") || h.equals("Não") ? h : null);
            if (h.equals("Sim") && !Py.truthy(d.get("data_homologacao"))) {
                Object atual = con.execute("SELECT data_homologacao FROM instalacao WHERE id=?", ref).escalar();
                pay.put("data_homologacao", Py.truthy(atual) ? atual : LocalDate.now().toString());
            }
            if (!h.equals("Sim")) pay.put("data_homologacao", null);
        }
        Tabelas.update(con, "instalacao", ref, pay);
    }

    // ------------------------------------------------------------------ cálculo
    record Base(Map<String, Object> p, List<Map<String, Object>> parts, List<Map<String, Object>> obras, Map<Long, Set<Object>> pres,
                Map<String, Object> marc) {}

    static Base base(Conexao con) {
        Map<String, Object> p = Params.get(con);
        List<Map<String, Object>> parts = participantes(con);
        List<Map<String, Object>> obras = Row.dicts(con.execute("SELECT id, id_projeto, cliente, data_conclusao, modulos, equipe, empresa, instalacao, "
                + "homologado, data_homologacao FROM instalacao").fetchall());
        Map<Long, Set<Object>> pres = new HashMap<>();
        for (Row r : con.execute("SELECT DISTINCT func_id, destino FROM presenca_locais WHERE destino LIKE 'instalacao:%'")) {
            String dest = Py.str(r.get("destino"));
            int i = dest.indexOf(':');
            String ref = i >= 0 ? dest.substring(i + 1) : "";
            if (!ref.isEmpty() && ref.chars().allMatch(Character::isDigit)) pres.computeIfAbsent(Long.parseLong(ref), x -> new HashSet<>()).add(r.get("func_id"));
        }
        Map<String, Object> marc = new HashMap<>();
        for (Row r : con.execute("SELECT * FROM bonus_obra")) marc.put(Py.str(r.get("ref")) + ":" + Py.str(r.get("part_id")), r.get("incluido"));
        Map<Object, Row> funcs = new HashMap<>();
        for (Row r : con.execute("SELECT id, ativo, desligamento FROM funcionarios")) funcs.put(r.get("id"), r);
        for (Map<String, Object> x : parts) {
            Row f = Py.truthy(x.get("func_id")) ? funcs.get(x.get("func_id")) : null;
            LocalDate saida;
            if (f == null) saida = null;
            else if (!Py.truthy(f.get("ativo")) && Py.parseDate(f.get("desligamento")) == null) saida = DATA_MIN;
            else saida = Py.parseDate(f.get("desligamento"));
            x.put("_saida", saida);
        }
        return new Base(p, parts, obras, pres, marc);
    }

    static boolean noQuadro(Map<String, Object> x, int a, int m) {
        LocalDate fim = LocalDate.of(a, m, 1).plusMonths(1).minusDays(1);
        LocalDate s = (LocalDate) x.get("_saida");
        return Py.truthy(x.get("ativo")) && (s == null || s.isAfter(fim));
    }

    /** (incluído, padrão da regra) do participante na obra. */
    static boolean[] celula(Map<String, Object> part, Map<String, Object> o, Map<Long, Set<Object>> pres, Map<String, Object> marc) {
        boolean padrao;
        if ("coordenador".equals(part.get("papel"))) padrao = true;
        else if ("ajudante".equals(part.get("papel"))) padrao = Fin.em(pres.getOrDefault(Py.toInt(o.get("id")), Set.of()), part.get("func_id"));
        else padrao = false;
        String k = Py.str(o.get("id")) + ":" + Py.str(part.get("id"));
        Object m = marc.get(k);
        return new boolean[]{marc.containsKey(k) && m != null ? Py.truthy(m) : padrao, padrao};
    }

    record Bruto(List<Map<String, Object>> linhas, List<Map<String, Object>> homolog, Map<Object, Map<String, Double>> pp, boolean vale) {}

    static Bruto brutoMes(Base b, int a, int m) {
        int[] ini = inicio(b.p());
        boolean vale = cmp(new int[]{a, m}, ini) >= 0;
        List<Map<String, Object>> ativos = new ArrayList<>();
        for (Map<String, Object> x : b.parts()) if (noQuadro(x, a, m)) ativos.add(x);
        List<Map<String, Object>> doMes = new ArrayList<>();
        if (vale) {
            for (Map<String, Object> o : b.obras()) if (igual(mesDe(o.get("data_conclusao")), a, m)) doMes.add(o);
            doMes.sort(Comparator.comparing((Map<String, Object> o) -> Py.str(o.get("data_conclusao"))).thenComparing(o -> Py.toInt(o.get("id"))));
        }
        List<Map<String, Object>> linhas = new ArrayList<>();
        Map<Object, Map<String, Double>> pp = new HashMap<>();
        for (Map<String, Object> x : b.parts()) {
            Map<String, Double> z = new LinkedHashMap<>();
            for (String k : List.of("modulos", "obras", "valor_obras", "homologacoes", "valor_homologacao")) z.put(k, 0.0);
            pp.put(x.get("id"), z);
        }
        for (Map<String, Object> o : doMes) {
            double mod = Py.num(o.get("modulos"));
            Map<String, Object> cel = new LinkedHashMap<>();
            for (Map<String, Object> x : ativos) {
                boolean[] c = celula(x, o, b.pres(), b.marc());
                boolean inc = c[0];
                double vm = valorEm(x, o.get("data_conclusao")).get("valor_modulo");
                double v = "terceiro".equals(x.get("papel")) ? (inc ? Py.num(o.get("instalacao")) : 0.0) : (inc ? mod * vm : 0.0);
                cel.put(Py.str(x.get("id")), Py.map("incluido", inc, "padrao", c[1], "valor", r2(v), "taxa", vm,
                        "na_presenca", Fin.em(b.pres().getOrDefault(Py.toInt(o.get("id")), Set.of()), x.get("func_id"))));
                if (inc) {
                    Map<String, Double> q = pp.get(x.get("id"));
                    q.merge("modulos", !"terceiro".equals(x.get("papel")) ? mod : 0, Double::sum);
                    q.merge("obras", 1.0, Double::sum);
                    q.merge("valor_obras", v, Double::sum);
                }
            }
            linhas.add(Py.map("id", o.get("id"), "id_projeto", o.get("id_projeto"), "cliente", o.get("cliente"), "data", o.get("data_conclusao"),
                    "modulos", o.get("modulos"), "equipe", o.get("equipe"), "empresa", o.get("empresa"), "instalacao", o.get("instalacao"),
                    "homologado", o.get("homologado"), "data_homologacao", o.get("data_homologacao"), "celulas", cel));
        }
        List<Map<String, Object>> homolog = new ArrayList<>();
        for (Map<String, Object> o : b.obras()) {
            if (vale && Py.s(o.get("homologado")).equals("Sim") && igual(mesDe(o.get("data_homologacao")), a, m)) homolog.add(o);
        }
        homolog.sort(Comparator.comparing((Map<String, Object> o) -> Py.str(o.get("data_homologacao"))).thenComparing(o -> Py.toInt(o.get("id"))));
        for (Map<String, Object> x : ativos) {
            if ("coordenador".equals(x.get("papel"))) {
                for (Map<String, Object> o : homolog) {
                    Map<String, Double> q = pp.get(x.get("id"));
                    q.merge("homologacoes", 1.0, Double::sum);
                    q.merge("valor_homologacao", valorEm(x, o.get("data_homologacao")).get("valor_homologacao"), Double::sum);
                }
            }
        }
        return new Bruto(linhas, homolog, pp, vale);
    }

    public static Map<String, Object> calcular(Conexao con, Object ano, Object mes) {
        int a = (int) Py.toInt(ano), m = (int) Py.toInt(mes);
        Base base = base(con);
        int[] ini = inicio(base.p());
        Map<String, Object[]> desc = new HashMap<>();
        for (Row r : con.execute("SELECT * FROM bonus_descontos")) {
            desc.put(Py.str(r.get("ano")) + ":" + Py.str(r.get("mes")) + ":" + Py.str(r.get("part_id")), new Object[]{Py.num(r.get("valor")), r.get("obs")});
        }
        Map<Object, Double> saldo = new HashMap<>();
        for (Map<String, Object> x : base.parts()) saldo.put(x.get("id"), 0.0);
        int[] cur = ini;
        while (cmp(cur, new int[]{a, m}) < 0) {
            Bruto bm = brutoMes(base, cur[0], cur[1]);
            for (Map<String, Object> x : base.parts()) {
                Map<String, Double> q = bm.pp().get(x.get("id"));
                Object[] dv = desc.getOrDefault(cur[0] + ":" + cur[1] + ":" + Py.str(x.get("id")), new Object[]{0.0, null});
                double t = q.get("valor_obras") + q.get("valor_homologacao") + (double) dv[0] + saldo.get(x.get("id"));
                saldo.put(x.get("id"), t < 0 ? t : 0.0);
            }
            cur = prox(cur[0], cur[1]);
        }
        Bruto bm = brutoMes(base, a, m);
        List<Map<String, Object>> pessoas = new ArrayList<>();
        for (Map<String, Object> x : base.parts()) {
            if (!noQuadro(x, a, m)) continue;
            Map<String, Double> q = bm.pp().get(x.get("id"));
            Object[] dv = desc.getOrDefault(a + ":" + m + ":" + Py.str(x.get("id")), new Object[]{0.0, null});
            double bruto = q.get("valor_obras") + q.get("valor_homologacao");
            Map<String, Double> v = valorEm(x, String.format("%d-%02d-28", a, m));
            double sd = saldo.get(x.get("id"));
            Map<String, Object> pz = new LinkedHashMap<>();
            pz.put("id", x.get("id"));
            pz.put("nome", x.get("nome"));
            pz.put("papel", x.get("papel"));
            pz.put("func_id", x.get("func_id"));
            pz.put("ativo", x.get("ativo"));
            pz.put("valor_modulo", v.get("valor_modulo"));
            pz.put("valor_homologacao", v.get("valor_homologacao"));
            pz.put("modulos", q.get("modulos"));
            pz.put("obras", (long) (double) q.get("obras"));
            pz.put("valor_obras", r2(q.get("valor_obras")));
            pz.put("homologacoes", (long) (double) q.get("homologacoes"));
            pz.put("valor_homologacao_total", r2(q.get("valor_homologacao")));
            pz.put("bruto", r2(bruto));
            pz.put("desconto", r2((double) dv[0]));
            pz.put("desconto_obs", dv[1]);
            pz.put("saldo_anterior", r2(sd));
            pz.put("total", r2(bruto + (double) dv[0] + sd));
            pessoas.add(pz);
        }
        List<Object> semMod = new ArrayList<>();
        double modMes = 0;
        for (Map<String, Object> o : bm.linhas()) {
            if (Py.num(o.get("modulos")) <= 0) semMod.add(Py.or(o.get("id_projeto"), o.get("cliente")));
            modMes += Py.num(o.get("modulos"));
        }
        List<Object> homs = new ArrayList<>();
        for (Map<String, Object> o : bm.homolog()) {
            homs.add(Py.map("id", o.get("id"), "id_projeto", o.get("id_projeto"), "cliente", o.get("cliente"), "data", o.get("data_homologacao"), "empresa", o.get("empresa")));
        }
        List<Object> parts = new ArrayList<>();
        LocalDate hoje = LocalDate.now();
        for (Map<String, Object> x : base.parts()) {
            Map<String, Object> y = new LinkedHashMap<>(x);
            y.remove("_saida");
            y.put("no_mes", noQuadro(x, a, m));
            LocalDate s = (LocalDate) x.get("_saida");
            y.put("desligado", s != null && !s.isAfter(hoje));
            parts.add(y);
        }
        double tg = 0, te = 0, tt = 0;
        for (Map<String, Object> x : pessoas) {
            double t = Math.max((double) x.get("total"), 0);
            tg += t;
            if (!"terceiro".equals(x.get("papel"))) te += t;
            else tt += t;
        }
        int[] pr = prox(a, m);
        return Py.map("ano", (long) a, "mes", (long) m, "vale", bm.vale(), "inicio", String.format("%d-%02d", ini[0], ini[1]), "obras", bm.linhas(),
                "homologacoes", homs, "pessoas", pessoas, "papeis", PAPEIS, "sem_modulos", semMod, "participantes", parts, "modulos_mes", modMes,
                "totais", Py.map("geral", r2(tg), "equipe", r2(te), "terceiros", r2(tt)),
                "funcionarios", Row.dicts(con.execute("SELECT id, nome, funcao, tipo FROM funcionarios WHERE ativo=1 "
                        + "AND (desligamento IS NULL OR desligamento='' OR desligamento > ?) ORDER BY nome", hoje.toString()).fetchall()),
                "pagamento", String.format("%d-%02d-01", pr[0], pr[1]));
    }

    // ------------------------------------------------------------------ custo da obra e DRE (linha 73)
    public static List<Map<String, Object>> custosEquipe(Conexao con) {
        Base b = base(con);
        int[] ini = inicio(b.p());
        List<Map<String, Object>> equipe = new ArrayList<>();
        for (Map<String, Object> x : b.parts()) if (Py.truthy(x.get("ativo")) && !"terceiro".equals(x.get("papel"))) equipe.add(x);
        List<Map<String, Object>> out = new ArrayList<>();
        if (equipe.isEmpty()) return out;
        for (Map<String, Object> o : b.obras()) {
            int[] mm = mesDe(o.get("data_conclusao"));
            if (mm != null && cmp(mm, ini) >= 0 && Py.num(o.get("modulos")) > 0) {
                double v = 0.0;
                for (Map<String, Object> x : equipe) {
                    if (noQuadro(x, mm[0], mm[1]) && celula(x, o, b.pres(), b.marc())[0]) {
                        v += Py.num(o.get("modulos")) * valorEm(x, o.get("data_conclusao")).get("valor_modulo");
                    }
                }
                if (v != 0) {
                    out.add(Py.map("ref", o.get("id"), "data", Py.parseDate(o.get("data_conclusao")).toString(), "valor", r2(v), "empresa", o.get("empresa"),
                            "rotulo", "Bônus por módulo · " + Py.s(o.get("id_projeto")) + " · " + Py.s(o.get("cliente"))));
                }
            }
            int[] mh = mesDe(o.get("data_homologacao"));
            if (Py.s(o.get("homologado")).equals("Sim") && mh != null && cmp(mh, ini) >= 0) {
                double v = 0.0;
                for (Map<String, Object> x : equipe) {
                    if ("coordenador".equals(x.get("papel")) && noQuadro(x, mh[0], mh[1])) v += valorEm(x, o.get("data_homologacao")).get("valor_homologacao");
                }
                if (v != 0) {
                    out.add(Py.map("ref", o.get("id"), "data", Py.parseDate(o.get("data_homologacao")).toString(), "valor", r2(v), "empresa", o.get("empresa"),
                            "rotulo", "Bônus de homologação · " + Py.s(o.get("id_projeto")) + " · " + Py.s(o.get("cliente"))));
                }
            }
        }
        return out;
    }

    /** {id da obra de instalação: bônus da equipe própria} — gancho Tabelas.bonusObra. */
    public static Map<Long, Double> porObra(Conexao con) {
        Map<Long, Double> out = new LinkedHashMap<>();
        for (Map<String, Object> x : custosEquipe(con)) {
            long ref = Py.toInt(x.get("ref"));
            out.put(ref, r2(out.getOrDefault(ref, 0.0) + (double) x.get("valor")));
        }
        return out;
    }

    // ------------------------------------------------------------------ rota (trecho "bonus" de server_rotas._rota_pessoas)
    /** /api/pessoas/bonus[/acao[/id]]: o bloco Pessoas chama daqui (ValueError vira 400 lá). */
    public static Object rota(br.com.lumeris.erp.web.Pedido p) {
        Conexao con = p.con();
        String m = p.method();
        Map<String, Object> body = p.corpo();
        Object ano = Py.or(p.q().get("ano"), body.get("ano")), mes = Py.or(p.q().get("mes"), body.get("mes"));
        String rid = p.n() > 2 ? p.parte(2) : null;
        String a3 = p.n() > 3 ? p.parte(3) : null;
        List<String> acoes = List.of("participante", "valor", "obra", "desconto", "projeto");
        if (m.equals("PUT") && rid != null && acoes.contains(rid)) {
            switch (rid) {
                case "participante" -> salvarParticipante(con, body);
                case "valor" -> salvarValor(con, body);
                case "obra" -> marcarObra(con, body);
                case "desconto" -> salvarDesconto(con, body);
                default -> salvarProjeto(con, body);
            }
        } else if (m.equals("DELETE") && "participante".equals(rid) && Py.truthy(a3)) {
            excluirParticipante(con, br.com.lumeris.erp.base.ApiError.idDaRota(a3, "Participante não encontrado."));
        } else if (m.equals("DELETE") && "valor".equals(rid) && Py.truthy(a3)) {
            excluirValor(con, br.com.lumeris.erp.base.ApiError.idDaRota(a3, "Valor não encontrado."));
        } else if (!m.equals("GET")) {
            throw new br.com.lumeris.erp.base.ApiError("Rota de bonificação não encontrada.", 404);
        }
        if (!(Py.truthy(ano) && Py.truthy(mes))) {
            LocalDate hoje = LocalDate.now();
            ano = (long) (hoje.getMonthValue() > 1 ? hoje.getYear() : hoje.getYear() - 1);
            mes = (long) (hoje.getMonthValue() > 1 ? hoje.getMonthValue() - 1 : 12);
        }
        return calcular(con, ano, mes);
    }
}
