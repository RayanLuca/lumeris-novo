package br.com.lumeris.erp.banco;

import br.com.lumeris.erp.web.Rotas;

/**
 * Bloco Banco: registra as rotas /api/banco/* ("banco") e /api/conciliacao/* ("conciliacao"), liga o gancho
 * Rotas.categoriaCodigo e a rotina de busca automática do extrato/boletos (7h–18h, dia útil).
 * O webhook (ApiController.webhook) NÃO é do Banco: é fiscal_provedores.registrar_webhook (bloco Fiscal).
 */
public final class BlocoBanco {
    private BlocoBanco() {}

    public static void ligar() {
        Rotas.registrar("banco", Banco::rota);
        Rotas.registrar("conciliacao", Banco::rotaConciliacao);
        Rotas.categoriaCodigo = BancoConfig::categoriaCodigo;
        BancoApi.iniciarRotina();
    }
}
