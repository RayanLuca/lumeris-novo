package br.com.lumeris.erp.estoque;

import br.com.lumeris.erp.base.Params;
import br.com.lumeris.erp.entrega.EntregaRotas;
import br.com.lumeris.erp.fin.Tabelas;
import br.com.lumeris.erp.web.Rotas;

/** Bloco Estoque + Entrega técnica: registra as rotas "estoque" e "entrega" e liga os ganchos que os outros blocos usam. */
public final class BlocoEstoque {
    private BlocoEstoque() {}

    public static void ligar() {
        Tabelas.sincronizarEstoque = EstoqueDestinos::sincronizarProjetos;
        Params.requisicaoPorMes = EstoqueRelatorios::requisicaoPorMes;
        Rotas.registrar("estoque", EstoqueRotas::rota);
        Rotas.registrar("entrega", EntregaRotas::rota);
    }
}
