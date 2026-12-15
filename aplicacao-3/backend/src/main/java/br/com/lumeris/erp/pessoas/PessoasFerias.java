package br.com.lumeris.erp.pessoas;

import static br.com.lumeris.erp.pessoas.PessoasBase.r2;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Json;
import br.com.lumeris.erp.base.Params;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;

/**
 * pessoas_ferias.py: recibo de férias do CLT ("como a lei diz"): pagamento até 2 dias antes do início (dia útil anterior),
 * salário ÷ 30 × dias + médias + 1/3, abono + 1/3 sem INSS/IR, INSS progressivo e IRRF à parte, FGTS e INSS patronal.
 */
public final class PessoasFerias {
    private PessoasFerias() {}

    public static final List<String> CAMPOS = java.util.Arrays.asList("ferias", "medias", "terco", "inss", "irrf");

    public static LocalDate dataPagamento(LocalDate inicio, Set<String> fer) {
        LocalDate d = inicio.minusDays(2);
        while (PessoasBase.wd(d) >= 5 || fer.contains(d.toString())) d = d.minusDays(1);
        return d;
    }

    /** Dias corridos de férias programadas (RH › Férias) dentro do mês. */
    public static long diasNoMes(Conexao con, Object fid, int ano, int mes) {
        LocalDate ini = LocalDate.of(ano, mes, 1), fim = LocalDate.of(ano, mes, PessoasBase.diasNoMes(ano, mes));
        long n = 0;
        for (Row g : con.execute("SELECT inicio, dias FROM rh_ferias WHERE func_id=?", fid)) {
            LocalDate gi = Py.parseDate(g.get("inicio"));
            if (gi == null) continue;
            LocalDate gf = gi.plusDays(Py.toInt(g.get("dias")) - 1);
            LocalDate a = gi.isAfter(ini) ? gi : ini, b = gf.isBefore(fim) ? gf : fim;
            if (!a.isAfter(b)) n += b.toEpochDay() - a.toEpochDay() + 1;
        }
        return n;
    }

    public static boolean emFerias(Conexao con, Object fid, LocalDate dia) {
        for (Row g : con.execute("SELECT inicio, dias FROM rh_ferias WHERE func_id=?", fid)) {
            LocalDate gi = Py.parseDate(g.get("inicio"));
            if (gi != null && !gi.isAfter(dia) && !dia.isAfter(gi.plusDays(Py.toInt(g.get("dias")) - 1))) return true;
        }
        return false;
    }

    static Map<String, Object> ajustes(Map<String, Object> g) {
        Map<String, Object> out = new LinkedHashMap<>();
        try {
            for (Map.Entry<String, Object> e : Json.mapa(g.get("ajustes"), "{}").entrySet()) {
                if (CAMPOS.contains(e.getKey()) && e.getValue() != null) out.put(e.getKey(), e.getValue());
            }
        } catch (RuntimeException e) {
            return new LinkedHashMap<>();
        }
        return out;
    }

    /** Recibo estimado de uma programação de férias (g = linha de rh_ferias, f = funcionário). */
    public static Map<String, Object> recibo(Map<String, Object> g, Map<String, Object> f, Map<String, Object> p, Set<String> fer) {
        PessoasBase.Regras rg = PessoasBase.regras(p);
        Map<String, Object> aj = ajustes(g);
        double s = Py.num(f.get("salario"));
        LocalDate ini = Py.parseDate(g.get("inicio"));
        long dias = Py.toInt(g.get("dias")), abonoD = Py.toInt(Py.or(g.get("abono_dias"), 0L));
        Map<String, Double> v = new LinkedHashMap<>();
        v.put("ferias", s / 30 * dias);
        v.put("medias", 0.0);
        for (String k : List.of("ferias", "medias")) if (aj.containsKey(k)) v.put(k, Py.num(aj.get(k)));
        v.put("terco", aj.containsKey("terco") ? Py.num(aj.get("terco")) : (v.get("ferias") + v.get("medias")) / 3);
        v.put("abono", s / 30 * abonoD);
        v.put("terco_abono", v.get("abono") / 3);
        double trib = v.get("ferias") + v.get("medias") + v.get("terco");
        v.put("inss", aj.containsKey("inss") ? Py.num(aj.get("inss")) : PessoasBase.inssEmpregado(trib, rg.inssFaixas));
        v.put("irrf", aj.containsKey("irrf") ? Py.num(aj.get("irrf")) : PessoasBase.irrfMensal(trib, v.get("inss")));
        v.put("bruto", trib + v.get("abono") + v.get("terco_abono"));
        v.put("liquido", v.get("bruto") - v.get("inss") - v.get("irrf"));
        String emp = Py.normEmpresa(f.get("empresa"), "ILUMINAR");
        v.put("fgts", trib * Py.num(Py.or(p.get("folha_fgts_pct"), 8L)) / 100);
        v.put("inss_patronal", trib * Py.num(p.get("folha_inss_" + emp.toLowerCase() + "_pct")) / 100);
        LocalDate fim = ini.plusDays(dias - 1);
        String area = Py.str(Py.or(f.get("area"), "OBRA")).toUpperCase();
        Map<String, Object> vals = new LinkedHashMap<>();
        for (Map.Entry<String, Double> e : v.entrySet()) vals.put(e.getKey(), r2(e.getValue()));
        return Py.map("id", g.get("id"), "func_id", f.get("id"), "nome", f.get("nome"), "empresa", emp, "area", area,
                "salario", s, "inicio", ini.toString(), "fim", fim.toString(), "retorno", fim.plusDays(1).toString(),
                "dias", dias, "abono_dias", abonoD, "pagamento", dataPagamento(ini, fer).toString(),
                "codigo", (long) PessoasBase.codSalario("CLT", area, 26), "valores", vals, "ajustado", new ArrayList<>(new TreeSet<>(aj.keySet())));
    }

    /** Recibos das férias de CLT pagas no mês (pela data de pagamento) e quem está de férias no mês. */
    public static Map<String, Object> feriasMes(Conexao con, int ano, int mes) {
        Map<String, Object> p = Params.get(con);
        Set<String> fer = PessoasFolha.feriadosSet(con);
        Map<Object, Map<String, Object>> funcs = new HashMap<>();
        for (Row r : con.execute("SELECT * FROM funcionarios")) funcs.put(r.get("id"), r.dict());
        List<Map<String, Object>> pagar = new ArrayList<>(), gozo = new ArrayList<>();
        LocalDate iniM = LocalDate.of(ano, mes, 1), fimM = LocalDate.of(ano, mes, PessoasBase.diasNoMes(ano, mes));
        String am = ano + "-" + PessoasBase.mm(mes);
        for (Row r : con.execute("SELECT * FROM rh_ferias ORDER BY inicio")) {
            Map<String, Object> g = r.dict(), f = funcs.get(r.get("func_id"));
            if (f == null || !Py.s(f.get("tipo")).toUpperCase().equals("CLT") || Py.parseDate(g.get("inicio")) == null) continue;
            Map<String, Object> rc = recibo(g, f, p, fer);
            if (Py.str(rc.get("pagamento")).substring(0, 7).equals(am)) pagar.add(rc);
            LocalDate ri = LocalDate.parse(Py.str(rc.get("inicio"))), rf = LocalDate.parse(Py.str(rc.get("fim")));
            LocalDate a = ri.isAfter(iniM) ? ri : iniM, b = rf.isBefore(fimM) ? rf : fimM;
            if (!a.isAfter(b)) {
                gozo.add(Py.map("id", rc.get("id"), "func_id", rc.get("func_id"), "nome", rc.get("nome"), "inicio", rc.get("inicio"),
                        "fim", rc.get("fim"), "dias_no_mes", b.toEpochDay() - a.toEpochDay() + 1, "pagamento", rc.get("pagamento")));
            }
        }
        double tl = 0;
        for (Map<String, Object> x : pagar) tl += Py.num(PessoasBase.m(x.get("valores")).get("liquido"));
        return Py.map("pagar", pagar, "gozo", gozo, "total_liquido", r2(tl));
    }

    public static void salvarAjuste(Conexao con, Object gid, Object campo, Object valor) {
        if (!(campo instanceof String c) || !CAMPOS.contains(c)) throw new IllegalArgumentException("Campo inválido.");
        long id = Py.toInt(gid);
        Db.comTrava(() -> {
            Row g = con.execute("SELECT * FROM rh_ferias WHERE id=?", id).fetchone();
            if (g == null) throw new IllegalArgumentException("Férias não encontradas.");
            Map<String, Object> aj = ajustes(g.dict());
            if (valor == null || "".equals(valor)) aj.remove(c);
            else aj.put(c, Py.num(valor));
            con.execute("UPDATE rh_ferias SET ajustes=? WHERE id=?", aj.isEmpty() ? null : Json.dumps(aj, true, false), id);
            con.commit();
        });
    }
}
