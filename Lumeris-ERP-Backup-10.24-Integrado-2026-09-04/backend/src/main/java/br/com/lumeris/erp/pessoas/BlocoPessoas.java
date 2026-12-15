package br.com.lumeris.erp.pessoas;

import br.com.lumeris.erp.fin.Tabelas;
import br.com.lumeris.erp.web.Rotas;

/** Liga o bloco Pessoas: rotas /api/pessoas, /api/rh, /api/campo, o gancho de mão de obra e a rotina do app de campo. */
public final class BlocoPessoas {
    private BlocoPessoas() {}

    public static void ligar() {
        Tabelas.maoObra = PessoasFolha::maoObraProjetos;
        Rotas.registrar("pessoas", RotasPessoas::pessoas);
        Rotas.registrar("rh", RotasPessoas::rh);
        Rotas.registrar("campo", CampoApp::rota);
        CampoApp.iniciarRotina();
    }
}
