package br.com.lumeris.erp;

import br.com.lumeris.erp.banco.Banco;
import br.com.lumeris.erp.banco.BancoBase;
import br.com.lumeris.erp.banco.BancoImportacao;
import br.com.lumeris.erp.banco.BancoRelatorios;
import br.com.lumeris.erp.banco.Conciliacao;
import br.com.lumeris.erp.entrega.EntregaTecnica;
import br.com.lumeris.erp.estoque.Estoque;
import br.com.lumeris.erp.estoque.EstoqueBase;
import br.com.lumeris.erp.estoque.EstoquePlanilha;
import br.com.lumeris.erp.estoque.EstoqueRelatorios;
import br.com.lumeris.erp.fin.BonusOperacional;
import br.com.lumeris.erp.fin.Categorias;
import br.com.lumeris.erp.fin.Contas;
import br.com.lumeris.erp.fin.ContasTitulos;
import br.com.lumeris.erp.fin.FinRotas;
import br.com.lumeris.erp.fin.MotorDre;
import br.com.lumeris.erp.fin.Terceiros;
import br.com.lumeris.erp.pessoas.CampoApp;
import br.com.lumeris.erp.pessoas.PessoasFolha;
import br.com.lumeris.erp.relatorios.BlocoRelatorios;
import br.com.lumeris.erp.web.Rotas;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Liga os blocos entre si (os ganchos que cada bloco deixou para o outro). Chamado depois de todos os Bloco*.ligar().
 */
final class Juncao {
    private Juncao() {}

    static void ligar() {
        // ---------------------------------------------------------------- Financeiro <- Banco
        Contas.cadastrarLancamento = Conciliacao::cadastrarLancamento;
        FinRotas.boleto = Banco::rotaBoleto;
        // cadastro de subcategorias: fica o do Financeiro (dono da rota "cadastros")
        Rotas.categoriaCodigo = Categorias::categoriaCodigo;

        // ---------------------------------------------------------------- Financeiro <- Relatórios (motor da DRE)
        MotorDre.carregar = BlocoRelatorios::motorCarregar;
        MotorDre.coletar = BlocoRelatorios::motorColetar;
        MotorDre.consolidar = BlocoRelatorios::motorConsolidar;
        MotorDre.series = BlocoRelatorios::motorSeries;

        // ---------------------------------------------------------------- Financeiro <- Pessoas (app de campo)
        Terceiros.acordarCampo = CampoApp::acordar;

        // ---------------------------------------------------------------- Banco <- Financeiro
        br.com.lumeris.erp.banco.Ganchos.montarTitulos = ContasTitulos::titulos;
        br.com.lumeris.erp.banco.Ganchos.contasItens = ContasTitulos::itens;
        br.com.lumeris.erp.banco.Ganchos.baixar = Contas::baixar;
        br.com.lumeris.erp.banco.Ganchos.criarConta = (con, d) -> new ArrayList<>(Contas.criarConta(con, d));
        br.com.lumeris.erp.banco.Ganchos.ajustarTitulo = Contas::ajustarTitulo;

        // ---------------------------------------------------------------- Pessoas <- Financeiro, Estoque, Entrega
        br.com.lumeris.erp.pessoas.Ganchos.bonus = BonusOperacional::rota;
        br.com.lumeris.erp.pessoas.Ganchos.terceiros = Terceiros::rota;
        br.com.lumeris.erp.pessoas.Ganchos.projetosEstoque = Estoque::projetos;
        br.com.lumeris.erp.pessoas.Ganchos.entrega = new br.com.lumeris.erp.pessoas.Ganchos.EntregaCampo() {
            @Override
            public Path dir(String tab, long ref) {
                return EntregaTecnica.dir(tab, ref);
            }

            @Override
            public Map<String, Object> dados(br.com.lumeris.erp.base.Conexao con, String tab, long ref) {
                return EntregaTecnica.dados(con, tab, ref);
            }

            @Override
            public void gravarCampo(br.com.lumeris.erp.base.Conexao con, String tab, long ref, String campo, Object valor) {
                EntregaTecnica.gravarCampo(con, tab, ref, campo, valor);
            }

            @Override
            public String guardarFoto(br.com.lumeris.erp.base.Conexao con, String tab, long ref, String b64) {
                return EntregaTecnica.guardarFoto(con, tab, ref, b64);
            }

            @Override
            public Path pastaProjeto(Object rel) {
                return EntregaTecnica.pastaProjeto(rel);
            }
        };

        // ---------------------------------------------------------------- Estoque / Entrega <- Financeiro, Pessoas
        br.com.lumeris.erp.estoque.Ganchos.criarConta = Contas::criarConta;
        EntregaTecnica.moverVideos = CampoApp::moverVideos;
        EntregaTecnica.fotosNovasDesde = CampoApp::fotosNovasDesde;
        EntregaTecnica.acordarCampo = CampoApp::acordar;

        // ---------------------------------------------------------------- Relatórios <- Estoque, Pessoas, Financeiro, Banco
        br.com.lumeris.erp.relatorios.Ganchos.saidasInternas = EstoqueRelatorios::saidasInternas;
        br.com.lumeris.erp.relatorios.Ganchos.estoqueItens = EstoqueBase::itens;
        br.com.lumeris.erp.relatorios.Ganchos.custoNoDia = (con, item, data) -> EstoqueBase.custoNoDia(con, item, data);
        br.com.lumeris.erp.relatorios.Ganchos.importarEstoque = EstoquePlanilha::importarPlanilha;
        br.com.lumeris.erp.relatorios.Ganchos.bonusCustosEquipe = BonusOperacional::custosEquipe;
        br.com.lumeris.erp.relatorios.Ganchos.maoObraLinhas = con -> {
            Map<String, Map<Integer, Double>> out = new LinkedHashMap<>();
            PessoasFolha.maoObraProjetosLinhas(con).forEach((k, v) -> {
                Map<Integer, Double> m = new LinkedHashMap<>();
                v.forEach((cod, val) -> m.put(cod.intValue(), val));
                out.put(k, m);
            });
            return out;
        };
        br.com.lumeris.erp.relatorios.Ganchos.contasItens = ContasTitulos::itens;
        br.com.lumeris.erp.relatorios.Ganchos.extratoUnificado = Conciliacao::extratoUnificado;
        br.com.lumeris.erp.relatorios.Ganchos.lancamentosComStatus = Conciliacao::lancamentosComStatus;
        br.com.lumeris.erp.relatorios.Ganchos.extratoComStatus = Conciliacao::extratoComStatus;
        br.com.lumeris.erp.relatorios.Ganchos.painelConciliacao = Conciliacao::painel;
        br.com.lumeris.erp.relatorios.Ganchos.configConciliacao = Conciliacao::getConfig;
        br.com.lumeris.erp.relatorios.Ganchos.salvarConfigConciliacao = Conciliacao::saveConfig;
        br.com.lumeris.erp.relatorios.Ganchos.importarExtrato = BancoImportacao::importar;
        br.com.lumeris.erp.relatorios.Ganchos.baixasSemExtrato = BancoBase::baixasSemExtrato;
        br.com.lumeris.erp.relatorios.Ganchos.saldoAntes = BancoRelatorios::saldoAntes;
        br.com.lumeris.erp.relatorios.Ganchos.extratoBanco = BancoRelatorios::extrato;
        br.com.lumeris.erp.relatorios.Ganchos.fluxoBanco = BancoRelatorios::fluxo;
        br.com.lumeris.erp.relatorios.Ganchos.listarContas = Banco::listarContas;
    }

}
