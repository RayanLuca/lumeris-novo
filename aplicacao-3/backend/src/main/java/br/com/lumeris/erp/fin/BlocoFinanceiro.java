package br.com.lumeris.erp.fin;

import br.com.lumeris.erp.web.Rotas;

/** Bloco Financeiro: registra as rotas (contas, tabelas, cadastros, modelo do mês, precificação, consulta) e liga os ganchos. */
public final class BlocoFinanceiro {
    private BlocoFinanceiro() {}

    public static void ligar() {
        Rotas.TABELAS.addAll(Tabelas.TABLES.keySet());
        Rotas.garantirMes = ModeloMes::garantirMesAtual;
        Rotas.categoriaCodigo = Categorias::categoriaCodigo;
        Tabelas.resumoContas = ContasTitulos::resumoProjetos;
        Tabelas.bonusObra = BonusOperacional::porObra;
        FormaPagamento.salvarPlano = Contas::salvarPlano;
        Rotas.registrar("contas", FinRotas::contas);
        Rotas.registrar("tabelas", FinRotas::tabelas);
        Rotas.registrar("cadastros", FinRotas::cadastros);
        Rotas.registrar("preparar_mes", FinRotas::prepararMes);
        Rotas.registrar("precificacao", Precificacao::rota);
        Rotas.registrar("consulta", Consulta::rota);
        // provisório: enquanto o bloco Pessoas não registra "pessoas", atende só terceiros/prestadoras/bonus (para testar).
        // putIfAbsent: se o bloco Pessoas já registrou, nada muda; se registrar depois, o dele substitui este.
        Rotas.MODULOS.putIfAbsent("pessoas", BlocoFinanceiro::pessoasProvisorio);
    }

    static Object pessoasProvisorio(br.com.lumeris.erp.web.Pedido p) {
        String sub = p.parte(1);
        if (sub.equals("terceiros") || sub.equals("prestadoras")) return Terceiros.rota(p);
        if (sub.equals("bonus")) return BonusOperacional.rota(p);
        throw new br.com.lumeris.erp.base.ApiError("Esta parte do sistema ainda não foi passada para a Aplicação 3 (pessoas).", 501);
    }
}
