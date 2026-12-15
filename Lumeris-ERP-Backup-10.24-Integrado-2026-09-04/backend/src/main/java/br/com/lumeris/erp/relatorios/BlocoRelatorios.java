package br.com.lumeris.erp.relatorios;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Params;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.comercial.ComercialRegras;
import br.com.lumeris.erp.web.Rotas;
import java.util.List;
import java.util.Map;

/** Bloco Relatórios (DRE, KPIs, relatórios, controller, planilhas): registra as rotas e liga os ganchos. */
public final class BlocoRelatorios {
    private BlocoRelatorios() {}

    public static void ligar() {
        Params.regrasComerciais = con -> ComercialRegras.carregar(con);
        Rotas.registrar("relatorio", Indicadores::relatorio);
        Rotas.registrar("indicadores", Indicadores::rota);
        Rotas.registrar("relatorios_mensais", RelatoriosMensais::rota);
        Rotas.registrar("comercial_metas", ComercialMetas::rota);
        Rotas.registrar("controller", ControllerClaude::rota);
        Rotas.registrar("arquivos", Arquivos::rota);
    }

    // ---- adaptadores para os ganchos fin.MotorDre do bloco Financeiro (ligar na junção):
    //   MotorDre.carregar = BlocoRelatorios::motorCarregar; MotorDre.coletar = BlocoRelatorios::motorColetar;
    //   MotorDre.consolidar = BlocoRelatorios::motorConsolidar; MotorDre.series = BlocoRelatorios::motorSeries;
    public static Map<String, Object> motorCarregar(Conexao con) {
        Dre.Carga c = Dre.loadAll(con);
        return Py.map("p", c.p(), "data", c.data());
    }

    public static Map<String, Map<Integer, double[]>> motorColetar(Map<String, Object> p, Map<String, Object> data, int ano) {
        return Dre.collect(p, data, ano).L();
    }

    public static Map<Integer, double[]> motorConsolidar(Map<String, Map<Integer, double[]>> L, String visao) {
        return Dre.consolidar(L, visao).lines();
    }

    public static Map<String, double[]> motorSeries(Map<Integer, double[]> lines, List<Map<String, Object>> plano) {
        return Dre.seriesFromLines(lines, plano);
    }
}
