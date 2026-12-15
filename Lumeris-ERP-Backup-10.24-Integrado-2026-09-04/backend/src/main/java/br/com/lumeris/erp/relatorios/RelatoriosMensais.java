package br.com.lumeris.erp.relatorios;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Params;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.comercial.Comercial;
import br.com.lumeris.erp.web.Pedido;
import java.util.List;
import java.util.Map;

/** Rotas /api/planejamento, /api/comercial e /api/dre-contabil (relatorios_mensais.py). */
public final class RelatoriosMensais {
    private RelatoriosMensais() {}

    static String visao(Map<String, String> q) {
        String v = (Py.truthy(q.get("visao")) ? q.get("visao") : "TOTAL").toUpperCase();
        if (!U.lista("TOTAL", "ILUMINAR", "LUMERIS").contains(v)) throw new IllegalArgumentException("Empresa inválida.");
        return v;
    }

    static int inteiro(String s) {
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
        if (head.equals("planejamento")) {
            String res = q.get("reserva");
            String hz = q.get("horizonte");
            int horizonte = hz != null && !hz.isEmpty() ? inteiro(hz) : 1;
            Integer reserva = Py.truthy(res) ? inteiro(res) : null;
            return Planejamento.relatorio(con, visao(q), (long) horizonte, reserva, Py.truthy(q.get("data")) ? q.get("data") : null,
                    Py.truthy(q.get("mes")) ? q.get("mes") : null, null);
        }
        if (head.equals("comercial")) {
            Map<String, Object> p = Params.get(con);
            if (Py.truthy(q.get("vendedores"))) return Comercial.listaVendedores(con, p, null);
            int ano = Py.truthy(q.get("ano")) ? inteiro(q.get("ano")) : (int) Py.toInt(p.get("ano"));
            return Comercial.relatorio(con, ano, Py.truthy(q.get("mes")) ? inteiro(q.get("mes")) : 0, visao(q));
        }
        if (head.equals("dre-contabil")) {
            Map<String, Object> p = Params.get(con);
            if (Py.truthy(q.get("simular"))) {
                double vida = Py.num(q.get("vida"));
                return DreContabil.simularTrimestre(con, null, null, Py.num(q.get("faturar")), Py.num(q.get("gasto")),
                        Py.truthy(q.get("tipo")) ? q.get("tipo") : "despesa", vida != 0 ? vida : 5.0, "ILUMINAR");
            }
            int ano = Py.truthy(q.get("ano")) ? inteiro(q.get("ano")) : (int) Py.toInt(p.get("ano"));
            return DreContabil.calcular(con, ano, visao(q));
        }
        throw new IllegalArgumentException("Relatório inexistente.");
    }
}
