package br.com.lumeris.erp.pessoas;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Params;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * pessoas_presenca.py: locais possíveis (projetos e Escritório), grade do mês, escala (presença prevista) e confirmação,
 * marcar a presença do dia e alocar várias pessoas em vários dias.
 */
public final class PessoasPresenca {
    private PessoasPresenca() {}

    /** Locais possíveis: Escritório + projetos de instalação e manutenção. */
    public static List<Map<String, Object>> destinos(Conexao con) {
        List<Map<String, Object>> out = new ArrayList<>();
        out.add(Py.map("valor", PessoasBase.ESCRITORIO, "rotulo", "Escritório", "curto", "ESC", "tipo", "Escritório"));
        for (Map<String, Object> p : Ganchos.projetosEstoque.apply(con)) {
            String rot = Py.str(p.get("rotulo"));
            String[] partes = rot.split(" ", -1);
            String curto = (partes[0] + " " + (rot.contains(" ") ? partes[1] : "")).strip();
            Map<String, Object> x = new LinkedHashMap<>(p);
            x.put("curto", curto);
            out.add(x);
        }
        return out;
    }

    /** Tudo para a tela de presença do mês. */
    public static Map<String, Object> grade(Conexao con, Object anoObj, Object mesObj) {
        int ano = (int) Py.toInt(anoObj), mes = (int) Py.toInt(mesObj);
        String am = ano + "-" + PessoasBase.mm(mes);
        Map<String, Object> fer = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT * FROM feriados WHERE substr(data,1,7)=?", am)) fer.put(Py.str(r.get("data")), r.get("nome"));
        List<Map<String, Object>> dias = new ArrayList<>();
        for (LocalDate d : PessoasBase.dias(ano, mes)) {
            int w = PessoasBase.wd(d);
            dias.add(Py.map("data", d.toString(), "dia", (long) d.getDayOfMonth(), "semana", (long) w, "fim_semana", w >= 5,
                    "feriado", fer.get(d.toString())));
        }
        List<Map<String, Object>> funcs = new ArrayList<>();
        for (Map<String, Object> f : PessoasCadastro.funcionarios(con)) {
            if (Py.truthy(f.get("ativo")) && PessoasBase.noMes(f, ano, mes)) funcs.add(f);
        }
        String ini = am + "-01", fim = am + "-31";
        Map<String, Object> marc = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT * FROM presenca WHERE data BETWEEN ? AND ?", ini, fim)) {
            marc.put(r.get("func_id") + ":" + r.get("data"), Py.map("situacao", r.get("situacao"), "obs", r.get("obs"),
                    "locais", new ArrayList<>(), "horas_extra", Py.or(r.get("horas_extra"), 0L), "atraso_min", Py.or(r.get("atraso_min"), 0L)));
        }
        for (Row r : con.execute("SELECT * FROM presenca_locais WHERE data BETWEEN ? AND ? ORDER BY destino", ini, fim)) {
            String k = r.get("func_id") + ":" + r.get("data");
            if (marc.containsKey(k)) Py.asList(PessoasBase.m(marc.get(k)).get("locais")).add(r.get("destino"));
        }
        for (Map<String, Object> f : funcs) {
            List<Object> vinc = new ArrayList<>();
            for (Map<String, Object> d : dias) if (PessoasBase.vinculado(f, LocalDate.parse(Py.str(d.get("data"))))) vinc.add(d.get("data"));
            f.put("vinculo", vinc);
            Row ult = con.execute("SELECT data FROM presenca_locais WHERE func_id=? AND data < ? ORDER BY data DESC LIMIT 1", f.get("id"), ini).fetchone();
            List<Object> locs = new ArrayList<>();
            if (ult != null) {
                for (Row r : con.execute("SELECT destino FROM presenca_locais WHERE func_id=? AND data=?", f.get("id"), ult.get("data"))) {
                    locs.add(r.get("destino"));
                }
            }
            f.put("ultimo_local", locs);
        }
        List<LocalDate> ds = new ArrayList<>();
        for (Map<String, Object> d : dias) ds.add(LocalDate.parse(Py.str(d.get("data"))));
        Map<String, Object> prev = new LinkedHashMap<>();
        for (Map.Entry<String, List<Object>> e : previstos(con, funcs, ds, fer.keySet()).entrySet()) {
            if (!marc.containsKey(e.getKey())) prev.put(e.getKey(), e.getValue());
        }
        return Py.map("ano", (long) ano, "mes", (long) mes, "dias", dias, "funcionarios", funcs, "marcacoes", marc,
                "situacoes", PessoasBase.SITUACOES, "destinos", destinos(con), "regras", PessoasBase.regras(Params.get(con)).mapa(),
                "previstos", prev, "escala", escalaLista(con, ini, fim));
    }

    // ------------------------------------------------------------------ escala por projeto (presença prevista)
    /** {'func:data': [locais]} dos dias úteis: o que a escala diz; sem escala, ADM e COMERCIAL ficam no Escritório. */
    static Map<String, List<Object>> previstos(Conexao con, List<Map<String, Object>> funcs, List<LocalDate> dias, Set<String> fer) {
        Map<String, List<Object>> out = new LinkedHashMap<>();
        if (dias.isEmpty()) return out;
        Map<Object, List<Row>> esc = new HashMap<>();
        for (Row r : con.execute("SELECT * FROM escala WHERE de<=? AND ate>=? ORDER BY id", dias.get(dias.size() - 1).toString(),
                dias.get(0).toString())) {
            esc.computeIfAbsent(r.get("func_id"), k -> new ArrayList<>()).add(r);
        }
        for (Map<String, Object> f : funcs) {
            for (LocalDate d : dias) {
                String di = d.toString();
                if (PessoasBase.wd(d) >= 5 || fer.contains(di) || !PessoasBase.vinculado(f, d)) continue;
                Set<Object> locs = new LinkedHashSet<>();
                for (Row r : esc.getOrDefault(f.get("id"), List.of())) {
                    if (Py.str(r.get("de")).compareTo(di) <= 0 && di.compareTo(Py.str(r.get("ate"))) <= 0) locs.add(r.get("destino"));
                }
                if (locs.isEmpty() && ("ADM".equals(f.get("area")) || "COMERCIAL".equals(f.get("area")))) locs.add(PessoasBase.ESCRITORIO);
                if (!locs.isEmpty()) out.put(f.get("id") + ":" + di, new ArrayList<>(locs));
            }
        }
        return out;
    }

    public static List<Map<String, Object>> escalaLista(Conexao con, String de, String ate) {
        Map<Object, Object> rot = new HashMap<>();
        for (Map<String, Object> d : destinos(con)) rot.put(d.get("valor"), d.get("rotulo"));
        Map<Object, Object> nomes = new HashMap<>();
        for (Map<String, Object> f : PessoasCadastro.funcionarios(con)) nomes.put(f.get("id"), f.get("nome"));
        String sql = "SELECT * FROM escala";
        List<Object> args = new ArrayList<>();
        if (Py.truthy(de) && Py.truthy(ate)) {
            sql += " WHERE de<=? AND ate>=?";
            args = List.of(ate, de);
        }
        List<Map<String, Object>> out = new ArrayList<>();
        for (Row r : con.executeL(sql + " ORDER BY de DESC, id DESC", args)) {
            Map<String, Object> x = r.dict();
            x.put("nome", nomes.getOrDefault(r.get("func_id"), "?"));
            x.put("rotulo", rot.getOrDefault(r.get("destino"), r.get("destino")));
            out.add(x);
        }
        return out;
    }

    static List<Long> ids(Object lista) {
        List<Long> out = new ArrayList<>();
        Object l = Py.truthy(lista) ? lista : List.of();
        if (l instanceof String s) {                       // o Python iteraria as letras do texto
            for (char c : s.toCharArray()) out.add(Py.toInt(String.valueOf(c)));
            return out;
        }
        for (Object x : Py.asList(l)) out.add(Py.toInt(x));
        return out;
    }

    /** Põe uma ou mais pessoas num projeto/local por um período: {funcionarios: [ids], destino, de, ate}. */
    public static Map<String, Object> salvarEscala(Conexao con, Map<String, Object> d) {
        LocalDate ini = Py.parseDate(d.get("de")), fim = Py.parseDate(d.get("ate"));
        if (ini == null || fim == null || fim.isBefore(ini)) throw new IllegalArgumentException("Informe o período (de / até).");
        if (ChronoUnit.DAYS.between(ini, fim) > 366) throw new IllegalArgumentException("Período muito longo (máx. 1 ano).");
        String dest = Py.s(d.get("destino"));
        boolean ok = false;
        for (Map<String, Object> x : destinos(con)) if (dest.equals(x.get("valor"))) ok = true;
        if (!ok) throw new IllegalArgumentException("Escolha o projeto ou local.");
        List<Long> fids = ids(d.get("funcionarios"));
        Set<Object> validos = new HashSet<>();
        for (Map<String, Object> f : PessoasCadastro.funcionarios(con)) validos.add(f.get("id"));
        if (fids.isEmpty() || !validos.containsAll(fids)) throw new IllegalArgumentException("Escolha pelo menos uma pessoa.");
        if (!dest.equals(PessoasBase.ESCRITORIO)) Rh.checarEscala(con, fids, ini, fim, null);
        String agora = LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss"));
        Db.comTrava(() -> {
            for (Long fid : fids) {
                con.execute("INSERT INTO escala (func_id, destino, de, ate, criado_em) VALUES (?,?,?,?,?)", fid, dest, ini.toString(), fim.toString(), agora);
            }
            con.commit();
        });
        return Py.map("criadas", (long) fids.size());
    }

    public static void excluirEscala(Conexao con, long eid) {
        Db.comTrava(() -> {
            con.execute("DELETE FROM escala WHERE id=?", eid);
            con.commit();
        });
    }

    /** Confirma como Presente, no local previsto, os dias do período (até hoje) que ainda não têm marcação. */
    public static Map<String, Object> confirmarPrevistos(Conexao con, Object de, Object ate, LocalDate hoje) {
        if (hoje == null) hoje = LocalDate.now();
        LocalDate ini = Py.parseDate(de), fim = Py.parseDate(ate);
        if (ini == null || fim == null || fim.isBefore(ini) || ChronoUnit.DAYS.between(ini, fim) > 62) {
            throw new IllegalArgumentException("Período inválido (máx. 2 meses).");
        }
        if (hoje.isBefore(fim)) fim = hoje;
        if (fim.isBefore(ini)) return Py.map("confirmados", 0L);
        List<LocalDate> dias = new ArrayList<>();
        for (LocalDate x = ini; !x.isAfter(fim); x = x.plusDays(1)) dias.add(x);
        Set<String> fer = new HashSet<>();
        for (Row r : con.execute("SELECT data FROM feriados")) fer.add(Py.str(r.get("data")));
        Set<String> ocupados = new HashSet<>();
        for (Row r : con.execute("SELECT func_id, data FROM presenca WHERE data BETWEEN ? AND ?", ini.toString(), fim.toString())) {
            ocupados.add(r.get("func_id") + ":" + r.get("data"));
        }
        List<Map<String, Object>> ativos = new ArrayList<>();
        for (Map<String, Object> f : PessoasCadastro.funcionarios(con)) if (Py.truthy(f.get("ativo"))) ativos.add(f);
        List<Map<String, Object>> lista = new ArrayList<>();
        for (Map.Entry<String, List<Object>> e : previstos(con, ativos, dias, fer).entrySet()) {
            if (ocupados.contains(e.getKey())) continue;
            String[] k = e.getKey().split(":");
            lista.add(Py.map("func_id", Long.parseLong(k[0]), "data", k[1], "situacao", "P", "locais", e.getValue()));
        }
        marcar(con, lista);
        return Py.map("confirmados", (long) lista.size());
    }

    /** Grava marcações: [{func_id, data, situacao (vazio apaga), locais: [...], horas_extra, atraso_min, obs}]. */
    public static void marcar(Conexao con, List<?> lista) {
        Set<Object> validos = new HashSet<>();
        for (Map<String, Object> d : destinos(con)) validos.add(d.get("valor"));
        PessoasBase.Regras rg = PessoasBase.regras(Params.get(con));
        Db.comTrava(() -> {
            for (Object o : lista) {
                Map<String, Object> x = Py.asMap(o);
                long fid = Py.toInt(Py.or(x.get("func_id"), 0L));
                LocalDate d = Py.parseDate(x.get("data"));
                if (fid == 0 || d == null) throw new IllegalArgumentException("Marcação inválida.");
                Object sit = x.get("situacao");
                con.execute("DELETE FROM presenca_locais WHERE func_id=? AND data=?", fid, d.toString());
                if (!Py.truthy(sit)) {
                    con.execute("DELETE FROM presenca WHERE func_id=? AND data=?", fid, d.toString());
                    continue;
                }
                if (!(sit instanceof String s) || !PessoasBase.SITUACOES.containsKey(s)) throw new IllegalArgumentException("Situação inválida.");
                boolean trab = PessoasBase.TRABALHO.contains(s);
                double he = trab ? Py.num(x.get("horas_extra")) : 0.0;
                if (he < 0 || he > 16) throw new IllegalArgumentException("Horas extras inválidas.");
                Long at;
                if (!trab) {
                    at = 0L;
                } else if (x.containsKey("atraso_min")) {
                    double a = Py.num(x.get("atraso_min"));
                    double jornadaMin = (s.equals("P") ? rg.jornada : rg.meio) * 60;
                    if (a < 0 || a > jornadaMin || a != (long) a) {
                        throw new IllegalArgumentException("Atraso inválido: informe os minutos (até a jornada do dia).");
                    }
                    at = (long) a;
                } else {
                    at = null;
                }
                String obs = Py.s(x.get("obs")).strip();
                con.execute("INSERT INTO presenca (func_id, data, situacao, obs, horas_extra, atraso_min) VALUES (?,?,?,?,?,?) ON CONFLICT(func_id, data) "
                                + "DO UPDATE SET situacao=excluded.situacao, obs=excluded.obs, horas_extra=excluded.horas_extra, "
                                + "atraso_min=COALESCE(excluded.atraso_min, presenca.atraso_min)",
                        fid, d.toString(), s, obs.isEmpty() ? null : obs, he != 0 ? (Object) he : null, at);
                if (trab) {
                    Object ls = Py.or(x.get("locais"), List.of());
                    for (Object loc : new LinkedHashSet<>(Py.asList(ls))) {
                        if (!validos.contains(loc)) throw new IllegalArgumentException("Local inválido.");
                        con.execute("INSERT INTO presenca_locais (func_id, data, destino) VALUES (?,?,?) ON CONFLICT DO NOTHING", fid, d.toString(), loc);
                    }
                }
            }
            con.commit();
        });
    }

    /** Escala por período: várias pessoas, um ou mais locais, de/até. Só dias úteis e só onde não há marcação (padrão). */
    public static Map<String, Object> alocar(Conexao con, Map<String, Object> d) {
        LocalDate ini = Py.parseDate(d.get("de")), fim = Py.parseDate(d.get("ate"));
        if (ini == null || fim == null || fim.isBefore(ini)) throw new IllegalArgumentException("Informe o período (de / até).");
        if (ChronoUnit.DAYS.between(ini, fim) > 62) throw new IllegalArgumentException("Período muito longo (máx. 2 meses por vez).");
        List<Long> fids = ids(d.get("funcionarios"));
        if (fids.isEmpty()) throw new IllegalArgumentException("Escolha pelo menos uma pessoa.");
        Object sit = Py.or(d.get("situacao"), "P");
        List<Object> locais = Py.asList(Py.or(d.get("locais"), List.of()));
        boolean obra = false;
        for (Object x : locais) if (!PessoasBase.ESCRITORIO.equals(x)) obra = true;
        if (PessoasBase.TRABALHO.contains(sit) && obra) Rh.checarEscala(con, fids, ini, fim, null);
        Set<String> fer = new HashSet<>();
        for (Row r : con.execute("SELECT data FROM feriados")) fer.add(Py.str(r.get("data")));
        Map<Object, Map<String, Object>> funcs = new HashMap<>();
        for (Map<String, Object> f : PessoasCadastro.funcionarios(con)) funcs.put(f.get("id"), f);
        Set<String> ocupados = new HashSet<>();
        for (Row r : con.execute("SELECT func_id, data FROM presenca WHERE data BETWEEN ? AND ?", ini.toString(), fim.toString())) {
            ocupados.add(r.get("func_id") + ":" + r.get("data"));
        }
        List<Map<String, Object>> lista = new ArrayList<>();
        for (LocalDate dia = ini; !dia.isAfter(fim); dia = dia.plusDays(1)) {
            boolean util = PessoasBase.wd(dia) < 5 && !fer.contains(dia.toString());
            if (util || Py.truthy(d.get("fins_de_semana"))) {
                for (Long fid : fids) {
                    Map<String, Object> f = funcs.get(fid);
                    if (f != null && PessoasBase.vinculado(f, dia) && (Py.truthy(d.get("sobrescrever")) || !ocupados.contains(fid + ":" + dia))) {
                        lista.add(Py.map("func_id", fid, "data", dia.toString(), "situacao", sit, "locais", locais));
                    }
                }
            }
        }
        marcar(con, lista);
        return Py.map("marcados", (long) lista.size());
    }
}
