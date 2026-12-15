package br.com.lumeris.erp.vendas;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.base.Trilha;
import br.com.lumeris.erp.comercial.Comercial;
import br.com.lumeris.erp.web.Pedido;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.Set;
import java.util.function.Predicate;

/**
 * Rank de vendas e painel da TV do escritório (ranking_tv.py, 8/12/2026): meta mensal por dezena (o que sobra passa
 * para a seguinte), metas por vendedor e lançamentos manuais da TV que substituem os números do sistema.
 */
public final class RankingTv {
    private RankingTv() {}

    static final Set<String> FAIXAS = Set.of("1-10", "11-20", "21-31", "all");

    static String agora() {
        return LocalDateTime.now().withNano(0).toString();
    }

    static String chave(Object nome) {
        return String.join(" ", Py.s(nome).strip().split("\\s+")).toLowerCase();
    }

    static String espacos(Object v) {
        return String.join(" ", Py.s(v).strip().split("\\s+"));
    }

    static void podeGravar() {
        if (!(Trilha.chefe() || Trilha.gestor())) throw new SecurityException("Só acesso total ou gestor de área mudam a meta e os dados da TV.");
    }

    static String periodoMes(Object p0) {
        String p = Py.s(p0).strip();
        if (p.length() > 7) p = p.substring(0, 7);
        try {
            LocalDate.of(Integer.parseInt(p.substring(0, 4)), Integer.parseInt(p.substring(5, 7)), 1);
        } catch (RuntimeException e) {
            throw new IllegalArgumentException("Período inválido (use ano-mês).");
        }
        return p;
    }

    static String periodoAno(Object p0) {
        String p = Py.s(p0).strip();
        if (p.length() > 4) p = p.substring(0, 4);
        if (!(p.length() > 0 && p.chars().allMatch(Character::isDigit) && Integer.parseInt(p) >= 2000 && Integer.parseInt(p) <= 2100)) {
            throw new IllegalArgumentException("Ano inválido.");
        }
        return p;
    }

    // ===================================================================== meta
    public static double meta(Conexao con, String periodo) {
        Row r = con.execute("SELECT meta FROM ranking_metas WHERE periodo=?", periodo).fetchone();
        return r != null ? Py.num(r.get("meta")) : 0.0;
    }

    public static Map<String, Object> salvarMeta(Conexao con, Map<String, Object> d) {
        podeGravar();
        String periodo = periodoMes(d.get("periodo"));
        double valor = Py.round(Py.num(d.get("meta")), 2);
        if (valor < 0) throw new IllegalArgumentException("A meta não pode ser negativa.");
        Db.comTrava(() -> {
            double antes = meta(con, periodo);
            con.execute("INSERT INTO ranking_metas (periodo, meta, atualizado_por, atualizado_em) VALUES (?,?,?,?) "
                    + "ON CONFLICT (periodo) DO UPDATE SET meta=excluded.meta, atualizado_por=excluded.atualizado_por, "
                    + "atualizado_em=excluded.atualizado_em", periodo, valor, Trilha.lancador(), agora());
            Trilha.registrar(con, "alterar", "ranking_metas", periodo, Py.map("meta", antes), Py.map("meta", valor));
            con.commit();
        });
        return Py.map("periodo", periodo, "meta", valor);
    }

    public static Map<String, Double> metasVendedor(Conexao con, String periodo) {
        Map<String, Double> out = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT vendedor, meta FROM ranking_metas_vendedor WHERE periodo=?", periodo)) out.put(chave(r.get("vendedor")), Py.num(r.get("meta")));
        return out;
    }

    public static Map<String, Object> salvarMetaVendedor(Conexao con, Map<String, Object> d) {
        podeGravar();
        String periodo = periodoMes(d.get("periodo"));
        double valor = Py.round(Py.num(d.get("meta")), 2);
        String vendedor = espacos(d.get("vendedor"));
        if (vendedor.length() > 120) vendedor = vendedor.substring(0, 120);
        if (vendedor.isEmpty()) throw new IllegalArgumentException("Informe o vendedor.");
        if (valor < 0) throw new IllegalArgumentException("A meta não pode ser negativa.");
        String v = vendedor;
        Db.comTrava(() -> {
            Double antes = metasVendedor(con, periodo).get(chave(v));
            if (valor == 0) con.execute("DELETE FROM ranking_metas_vendedor WHERE periodo=? AND vendedor=?", periodo, v);
            else {
                con.execute("INSERT INTO ranking_metas_vendedor (periodo, vendedor, meta, atualizado_por, atualizado_em) VALUES (?,?,?,?,?) "
                        + "ON CONFLICT (periodo, vendedor) DO UPDATE SET meta=excluded.meta, atualizado_por=excluded.atualizado_por, "
                        + "atualizado_em=excluded.atualizado_em", periodo, v, valor, Trilha.lancador(), agora());
            }
            Trilha.registrar(con, "alterar", "ranking_metas_vendedor", periodo + ":" + v, Py.map("meta", antes), Py.map("meta", valor));
            con.commit();
        });
        return Py.map("periodo", periodo, "vendedor", v, "meta", valor);
    }

    static List<Map<String, Object>> comMeta(List<Map<String, Object>> rows, Map<String, Double> metas, double fracao) {
        for (Map<String, Object> r : rows) {
            double m = metas.getOrDefault(chave(r.get("vendedor")), 0.0) * fracao;
            r.put("meta", m != 0 ? Py.round(m, 2) : null);
            r.put("pct_meta", m != 0 ? Py.round(Py.num(r.get("valor")) / m * 100, 1) : null);
        }
        return rows;
    }

    // ===================================================================== dados manuais da TV
    public static List<Map<String, Object>> listarTv(Conexao con, String modo, String periodo) {
        return Row.dicts(con.execute("SELECT * FROM ranking_tv WHERE modo=? AND periodo=? ORDER BY faixa, vendedor", modo, periodo).fetchall());
    }

    public static Map<String, Object> salvarTv(Conexao con, Map<String, Object> d, Long rid0) {
        podeGravar();
        String modo = "ano".equals(d.get("modo")) || "year".equals(d.get("modo")) ? "ano" : "mes";
        String periodo = modo.equals("ano") ? periodoAno(d.get("periodo")) : periodoMes(d.get("periodo"));
        String faixa = modo.equals("ano") ? "" : (Py.truthy(d.get("faixa")) ? Py.str(d.get("faixa")) : "1-10");
        if (modo.equals("mes") && !FAIXAS.contains(faixa)) throw new IllegalArgumentException("Faixa de dias inválida.");
        String vendedor0 = espacos(d.get("vendedor"));
        String vendedor = vendedor0.length() > 120 ? vendedor0.substring(0, 120) : vendedor0;
        if (vendedor.isEmpty()) throw new IllegalArgumentException("Selecione o vendedor.");
        long prop = (long) Py.num(d.get("propostas")), vend = (long) Py.num(d.get("vendas"));
        double fat = Py.round(Py.num(d.get("faturamento")), 2);
        if (prop < 0 || vend < 0 || fat < 0) throw new IllegalArgumentException("Os números não podem ser negativos.");
        Map<String, Object> linha = Py.map("modo", modo, "periodo", periodo, "faixa", faixa, "vendedor", vendedor, "propostas", prop, "vendas", vend,
                "faturamento", fat);
        long rid = Db.comTrava(() -> {
            long id;
            if (rid0 != null) {
                Row antes = con.execute("SELECT * FROM ranking_tv WHERE id=?", rid0).fetchone();
                if (antes == null) throw new NoSuchElementException("Lançamento não encontrado.");
                con.execute("UPDATE ranking_tv SET modo=?, periodo=?, faixa=?, vendedor=?, propostas=?, vendas=?, faturamento=? WHERE id=?",
                        modo, periodo, faixa, vendedor, prop, vend, fat, rid0);
                Trilha.registrar(con, "alterar", "ranking_tv", rid0, antes.dict(), linha);
                id = rid0;
            } else {
                id = Py.toInt(con.execute("INSERT INTO ranking_tv (modo, periodo, faixa, vendedor, propostas, vendas, faturamento, criado_por, criado_em) "
                        + "VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT (modo, periodo, faixa, vendedor) DO UPDATE SET "
                        + "propostas=excluded.propostas, vendas=excluded.vendas, faturamento=excluded.faturamento RETURNING id",
                        modo, periodo, faixa, vendedor, prop, vend, fat, Trilha.lancador(), agora()).fetchone().get(0));
                Trilha.registrar(con, "criar", "ranking_tv", id, null, linha);
            }
            con.commit();
            return id;
        });
        Map<String, Object> out = new LinkedHashMap<>(linha);
        out.put("id", rid);
        return out;
    }

    public static Map<String, Object> excluirTv(Conexao con, long rid) {
        podeGravar();
        Db.comTrava(() -> {
            Row antes = con.execute("SELECT * FROM ranking_tv WHERE id=?", rid).fetchone();
            if (antes == null) throw new NoSuchElementException("Lançamento não encontrado.");
            con.execute("DELETE FROM ranking_tv WHERE id=?", rid);
            Trilha.registrar(con, "excluir", "ranking_tv", rid, antes.dict(), null);
            con.commit();
        });
        return Py.map("ok", true);
    }

    // ===================================================================== números do sistema
    static List<Map<String, Object>> propostas(Conexao con, String prefixo) {
        return Row.dicts(con.execute("SELECT vendedor, substr(criado_em,1,10) AS data FROM crm_oportunidades WHERE substr(criado_em,1,?)=? AND vendedor<>''",
                (long) prefixo.length(), prefixo).fetchall());
    }

    static int dia(Object data) {
        return Integer.parseInt(Py.str(data).substring(8, 10));
    }

    public static List<Map<String, Object>> dezenas(String periodo, List<Map<String, Object>> vendas, double m) {
        int ano = Integer.parseInt(periodo.substring(0, 4)), mes = Integer.parseInt(periodo.substring(5, 7));
        int fim = LocalDate.of(ano, mes, 1).lengthOfMonth();
        LocalDate hoje = LocalDate.now();
        double alvo = m != 0 ? m / 3 : 0.0, sobra = 0.0;
        List<Map<String, Object>> out = new ArrayList<>();
        int[][] faixas = {{1, 10}, {11, 20}, {21, fim}};
        for (int n = 1; n <= 3; n++) {
            int ini = faixas[n - 1][0], ult = faixas[n - 1][1];
            double vendido = 0;
            for (Map<String, Object> v : vendas) {
                int d = dia(v.get("data"));
                if (ini <= d && d <= ult) vendido += Py.num(v.get("valor"));
            }
            vendido = Py.round(vendido, 2);
            double efetivo = vendido + sobra;
            double pct = alvo != 0 ? efetivo / alvo * 100 : 0.0;
            double entrou = sobra;
            sobra = alvo != 0 ? Math.max(0.0, efetivo - alvo) : 0.0;
            boolean acabou = LocalDate.of(ano, mes, ult).isBefore(hoje);
            out.add(Py.map("numero", (long) n, "inicio", (long) ini, "fim", (long) ult, "nome", n + "ª dezena", "meta", Py.round(alvo, 2),
                    "vendido", vendido, "efetivo", Py.round(efetivo, 2), "veio_da_anterior", Py.round(entrou, 2), "pct", Py.round(pct, 1),
                    "situacao", alvo != 0 && pct >= 100 ? "atingida" : acabou ? "perdida" : "em andamento"));
        }
        return out;
    }

    static List<Map<String, Object>> juntar(List<Map<String, Object>> vendas, List<Map<String, Object>> propostas, List<Map<String, Object>> manuais) {
        Map<String, Map<String, Object>> por = new LinkedHashMap<>();
        java.util.function.Function<Object, Map<String, Object>> linha = nome -> por.computeIfAbsent(chave(nome),
                k -> Py.map("vendedor", espacos(nome), "propostas", 0L, "vendas", 0L, "valor", 0.0, "manual", false));
        for (Map<String, Object> v : vendas) {
            Map<String, Object> x = linha.apply(v.get("vendedor"));
            x.put("vendas", (long) x.get("vendas") + 1);
            x.put("valor", (double) x.get("valor") + Py.num(v.get("valor")));
        }
        for (Map<String, Object> p : propostas) {
            Map<String, Object> x = linha.apply(p.get("vendedor"));
            x.put("propostas", (long) x.get("propostas") + 1);
        }
        for (Map<String, Object> mt : manuais) {
            Map<String, Object> x = linha.apply(mt.get("vendedor"));
            x.put("propostas", Py.truthy(mt.get("propostas")) ? Py.toInt(mt.get("propostas")) : 0L);
            x.put("vendas", Py.truthy(mt.get("vendas")) ? Py.toInt(mt.get("vendas")) : 0L);
            x.put("manual", true);
            if (Py.num(mt.get("faturamento")) > 0) x.put("valor", Py.num(mt.get("faturamento")));
        }
        List<Map<String, Object>> rows = new ArrayList<>(por.values());
        rows.sort(Comparator.comparing((Map<String, Object> x) -> -(double) x.get("valor")).thenComparing(x -> -(long) x.get("vendas"))
                .thenComparing(x -> Py.str(x.get("vendedor"))));
        for (int i = 0; i < rows.size(); i++) {
            Map<String, Object> r = rows.get(i);
            r.put("posicao", (long) i + 1);
            r.put("valor", Py.round((double) r.get("valor"), 2));
            long pr = (long) r.get("propostas");
            r.put("conversao", pr != 0 ? Py.round(Math.min(100.0, (double) (long) r.get("vendas") / pr * 100), 1) : 0.0);
        }
        return rows;
    }

    static Map<String, Object> kpis(List<Map<String, Object>> rows) {
        long prop = 0, vend = 0, comValor = 0;
        double fat = 0;
        for (Map<String, Object> r : rows) {
            prop += (long) r.get("propostas");
            vend += (long) r.get("vendas");
            fat += (double) r.get("valor");
            if ((double) r.get("valor") > 0) comValor++;
        }
        return Py.map("faturamento", Py.round(fat, 2), "vendas", vend, "propostas", prop,
                "conversao", prop != 0 ? Py.round(Math.min(100.0, (double) vend / prop * 100), 1) : 0.0, "vendedores", comValor);
    }

    static <T> List<T> filtrar(List<T> l, Predicate<T> p) {
        List<T> out = new ArrayList<>();
        for (T x : l) if (p.test(x)) out.add(x);
        return out;
    }

    public static Map<String, Object> tv(Conexao con, String modo0, String periodo0) {
        String modo = "ano".equals(modo0) || "year".equals(modo0) ? "ano" : "mes";
        String periodo = modo.equals("ano") ? periodoAno(periodo0) : periodoMes(periodo0);
        int ano = Integer.parseInt(periodo.substring(0, 4));
        List<Map<String, Object>> vendas = filtrar(Comercial.vendas(con, ano, null), v -> modo.equals("ano") || Py.str(v.get("data")).startsWith(periodo));
        List<Map<String, Object>> props = propostas(con, periodo);
        List<Map<String, Object>> manuais = listarTv(con, modo, periodo);
        List<Map<String, Object>> gerais = filtrar(manuais, m -> modo.equals("ano") || "all".equals(m.get("faixa")));
        List<Map<String, Object>> rows = juntar(vendas, props, gerais);
        Map<String, Object> k = kpis(rows);
        Map<String, Object> out = Py.map("modo", modo, "periodo", periodo, "ranking", rows, "kpis", k, "atualizado_em", agora());
        double fat = (double) k.get("faturamento");
        if (modo.equals("mes")) {
            Map<String, Double> mv = metasVendedor(con, periodo);
            comMeta(rows, mv, 1.0);
            double m = meta(con, periodo);
            out.put("meta", Py.map("meta", m, "vendido", fat, "pct", m != 0 ? Py.round(fat / m * 100, 1) : null));
            List<Map<String, Object>> dz = dezenas(periodo, vendas, m);
            for (Map<String, Object> z : dz) {
                long ini = (long) z.get("inicio"), fim = (long) z.get("fim");
                String ch = ini == 21 ? "21-31" : ini + "-" + fim;
                Predicate<Object> dentro = d -> Py.str(d).startsWith(periodo) && ini <= dia(d) && dia(d) <= fim;
                z.put("vendedores", comMeta(juntar(filtrar(vendas, v -> dentro.test(v.get("data"))), filtrar(props, p -> dentro.test(p.get("data"))),
                        filtrar(manuais, x -> ch.equals(x.get("faixa")))), mv, 1.0 / 3));
            }
            out.put("dezenas", dz);
        } else {
            double[] metas = new double[12];
            Map<String, Double> mv = new LinkedHashMap<>();
            for (int mm = 1; mm <= 12; mm++) {
                String per = String.format("%s-%02d", periodo, mm);
                metas[mm - 1] = meta(con, per);
                for (Map.Entry<String, Double> e : metasVendedor(con, per).entrySet()) mv.merge(e.getKey(), e.getValue(), Double::sum);
            }
            comMeta(rows, mv, 1.0);
            double total = 0;
            for (double x : metas) total += x;
            out.put("meta", Py.map("meta", total, "vendido", fat, "pct", total != 0 ? Py.round(fat / total * 100, 1) : null));
            List<Object> meses = new ArrayList<>();
            for (int mm = 1; mm <= 12; mm++) {
                double vend = 0;
                for (Map<String, Object> v : vendas) if (Py.toInt(v.get("mes")) == mm) vend += Py.num(v.get("valor"));
                meses.add(Py.map("mes", (long) mm, "meta", metas[mm - 1], "vendido", Py.round(vend, 2)));
            }
            out.put("meses", meses);
        }
        return out;
    }

    public static Map<String, Object> painel(Conexao con, Object periodo0) {
        String periodo = periodoMes(Py.truthy(periodo0) ? periodo0 : LocalDate.now().toString());
        int ano = Integer.parseInt(periodo.substring(0, 4)), mes = Integer.parseInt(periodo.substring(5, 7));
        List<Map<String, Object>> rk = VendasCrm.ranking(con, ano, mes);
        boolean equipe = VendasCrm.veEquipe();
        // corrigido: o Python comparava a chave casefold daqui com a de comercial.chave (maiúsculas) e o vendedor via andamento vazio.
        Set<String> nomes = VendasCrm.nomesEquipe(con);
        List<Map<String, Object>> vendas = filtrar(Comercial.vendas(con, ano, null),
                v -> Py.str(v.get("data")).startsWith(periodo) && (nomes == null || nomes.contains(VendasCrm.chave(v.get("vendedor")))));
        double m = meta(con, periodo);
        Map<String, Double> mv = metasVendedor(con, periodo);
        for (Map<String, Object> r : rk) {
            double mm = mv.getOrDefault(chave(r.get("vendedor")), 0.0);
            r.put("meta", mm != 0 ? mm : null);
            r.put("pct_meta", mm != 0 ? Py.round(Py.num(r.get("valor")) / mm * 100, 1) : null);
        }
        double vendido = 0;
        for (Map<String, Object> v : vendas) vendido += Py.num(v.get("valor"));
        vendido = Py.round(vendido, 2);
        Map<String, Object> mvOrd = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT vendedor, meta FROM ranking_metas_vendedor WHERE periodo=? ORDER BY vendedor", periodo)) {
            mvOrd.put(Py.str(r.get("vendedor")), Py.num(r.get("meta")));
        }
        return Py.map("periodo", periodo, "meta", m, "vendido", vendido, "pct", m != 0 ? Py.round(vendido / m * 100, 1) : null,
                "dezenas", dezenas(periodo, vendas, m), "ranking", rk, "equipe", equipe, "pode_editar", Trilha.chefe() || Trilha.gestor(),
                "tv_mes", listarTv(con, "mes", periodo), "tv_ano", listarTv(con, "ano", periodo.substring(0, 4)), "metas_vendedor", mvOrd);
    }

    public static Object rota(Pedido p) {
        Conexao con = p.con();
        String m = p.method();
        String sub = p.n() > 2 ? p.parte(2) : "painel";
        String p3 = p.parte(3);
        Long rid = !p3.isEmpty() && p3.chars().allMatch(Character::isDigit) ? Long.parseLong(p3) : null;
        Map<String, String> q = p.q();
        if (sub.equals("painel") && m.equals("GET")) return painel(con, q.get("periodo"));
        if (sub.equals("meta") && m.equals("PUT")) return salvarMeta(con, p.corpo());
        if (sub.equals("meta-vendedor") && m.equals("PUT")) return salvarMetaVendedor(con, p.corpo());
        if (sub.equals("tv-dados")) {
            if (m.equals("GET")) return listarTv(con, "ano".equals(q.get("modo")) ? "ano" : "mes", Py.truthy(q.get("periodo")) ? q.get("periodo") : "");
            if (m.equals("POST") && rid == null) return salvarTv(con, p.corpo(), null);
            if (m.equals("PUT") && rid != null) return salvarTv(con, p.corpo(), rid);
            if (m.equals("DELETE") && rid != null) return excluirTv(con, rid);
        }
        if (sub.equals("tv") && m.equals("GET")) {
            return tv(con, Py.truthy(q.get("modo")) ? q.get("modo") : "mes", Py.truthy(q.get("periodo")) ? q.get("periodo") : LocalDate.now().toString());
        }
        throw new NoSuchElementException("Rota não encontrada.");
    }
}
