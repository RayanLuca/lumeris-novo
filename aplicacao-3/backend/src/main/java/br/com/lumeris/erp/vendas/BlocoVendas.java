package br.com.lumeris.erp.vendas;

import br.com.lumeris.erp.rotina.Agenda;
import br.com.lumeris.erp.web.Rotas;

/** Bloco Vendas + Projetos: registra as rotas e liga os ganchos entre módulos. */
public final class BlocoVendas {
    private BlocoVendas() {}

    public static void ligar() {
        Agenda.concluirCrm = (con, aid, d) -> VendasCrm.concluirAtividade(con, aid, d);
        ProjetoStatus.ligar();
        Rotas.registrar("agenda", Agenda::rota);
        Rotas.registrar("vendas_crm", VendasCrm::rota);
    }
}
