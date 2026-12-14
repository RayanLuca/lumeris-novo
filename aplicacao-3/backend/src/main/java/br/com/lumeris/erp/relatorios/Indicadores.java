package br.com.lumeris.erp.relatorios;

import br.com.lumeris.erp.base.ApiError;
import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Params;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.web.Pedido;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Rotas /api/resumo, /api/dre, /api/kpis, /api/painel/composicao, /api/projeto-dre, /api/fluxo e /api/relatorio (server_rotas.py). */
public final class Indicadores {
    private Indicadores() {}

    /** _ano_visao: (visão, ano). */
    static Object[] anoVisao(Map<String, String> q, Conexao con) {
        Map<String, Object> p = Params.get(con);
        String visao = (Py.truthy(q.get("visao")) ? q.get("visao") : "TOTAL").toUpperCase();
        if (!Dre.VISOES.contains(visao)) throw new ApiError("Visão inválida.");
        int ano = (int) Py.toInt(Py.truthy(q.get("ano")) ? q.get("ano") : p.get("ano"));
        return new Object[] {visao, ano};
    }

    /** int(x or 0) com o erro do Python quando não é número. */
    static int intQ(String s) {
        if (!Py.truthy(s)) return 0;
        try {
            return Integer.parseInt(s.strip());
        } catch (NumberFormatException e) {
            throw new IllegalArgumentException("invalid literal for int() with base 10: " + "'" + s + "'");
        }
    }

    public static Object rota(Pedido pd) {
        Conexao con = pd.con();
        String head = pd.head();
        Map<String, String> q = pd.q();
        if (head.equals("resumo")) {
            Object[] va = anoVisao(q, con);
            return Kpis.resumo(con, (String) va[0], (long) (int) va[1]);
        }
        if (head.equals("dre")) {
            Object[] va = anoVisao(q, con);
            if (pd.n() > 1 && pd.parte(1).equals("origem")) {
                try {
                    return Dre.origem(con, (String) va[0], (long) (int) va[1], (long) intQ(q.get("codigo")), (long) intQ(q.get("mes")));
                } catch (IllegalArgumentException e) {
                    throw new ApiError(Py.truthy(e.getMessage()) ? e.getMessage() : "Linha inválida.");
                }
            }
            Map<String, Object> d = Dre.compute(con, (String) va[0], (long) (int) va[1]);
            d.put("series", null);
            return d;
        }
        if (head.equals("kpis")) {
            if (pd.n() > 1 && pd.parte(1).equals("metas") && pd.method().equals("PUT")) {
                List<Object[]> novas = new ArrayList<>();
                for (Map.Entry<String, Object> e : pd.corpo().entrySet()) {
                    Map<String, Object> m = Py.asMap(e.getValue());
                    Object meta = m.get("meta");
                    Double mt;
                    if (meta == null || "".equals(meta)) mt = null;
                    else {
                        mt = Py.numOrNone(meta);
                        if (mt == null) throw new ApiError("Meta inválida em “" + e.getKey() + "”: use só números (ex.: 1500.50).");
                    }
                    Object dir = m.get("direcao");
                    novas.add(new Object[] {mt, "maior".equals(dir) || "menor".equals(dir) ? dir : "maior", e.getKey()});
                }
                Db.comTrava(() -> {
                    for (Object[] n : novas) con.execute("UPDATE kpi_metas SET meta=?, direcao=? WHERE chave=?", n);
                    con.commit();
                });
                return Py.map("ok", true);
            }
            Object[] va = anoVisao(q, con);
            return Kpis.computeKpis(con, (String) va[0], (long) (int) va[1], null, null);
        }
        if (head.equals("painel")) {
            Object[] va = anoVisao(q, con);
            try {
                return Composicao.composicao(con, (String) va[0], (int) va[1], intQ(q.get("mes")));
            } catch (IllegalArgumentException e) {
                throw new ApiError(e.getMessage());
            }
        }
        if (head.equals("projeto-dre")) {
            try {
                return DreProjeto.dreProjeto(con, Py.s(q.get("tab")), (long) intQ(q.get("id")));
            } catch (IllegalArgumentException e) {
                throw new ApiError(e.getMessage());
            }
        }
        String visao = (Py.truthy(q.get("visao")) ? q.get("visao") : "TOTAL").toUpperCase();
        if (!Dre.VISOES.contains(visao)) throw new ApiError("Visão inválida.");
        return Kpis.fluxoCaixa(con, Py.truthy(q.get("dias")) ? intQ(q.get("dias")) : 90, visao);
    }

    /** /api/relatorio (_rota_relatorio). */
    public static Object relatorio(Pedido pd) {
        Conexao con = pd.con();
        Map<String, Object> q = new LinkedHashMap<>(pd.q());
        if (pd.method().equals("PUT")) {
            Map<String, Object> body = pd.corpo();
            if (body.get("grupo_categoria") != null) Relatorio.salvarGrupo(con, body.get("grupo_categoria"), body.get("grupo"));
            else Relatorio.salvarManual(con, body.get("inicio"), body.get("fim"), Py.asMap(Py.or(body.get("saldos"), Map.of())), body.get("saldo_anterior"));
            Map<String, Object> nq = new LinkedHashMap<>();
            nq.put("inicio", Py.or(body.get("inicio"), q.get("inicio")));
            nq.put("fim", Py.or(body.get("fim"), q.get("fim")));
            nq.put("visao", Py.or(body.get("visao"), q.get("visao")));
            q = nq;
        }
        String modo = Py.truthy(q.get("modo")) ? Py.str(q.get("modo")) : "semana";
        if (!Py.truthy(q.get("inicio"))) {
            LocalDate[] ab = Relatorio.periodo(modo, LocalDate.now());
            q.put("inicio", ab[0].toString());
            q.put("fim", ab[1].toString());
        }
        try {
            return Relatorio.relatorio(con, Py.str(q.get("inicio")), q.get("fim") == null ? null : Py.str(q.get("fim")),
                    Py.truthy(q.get("visao")) ? Py.str(q.get("visao")) : "TOTAL");
        } catch (IllegalArgumentException e) {
            throw new ApiError(e.getMessage());
        }
    }
}
