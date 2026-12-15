package br.com.lumeris.erp.relatorios;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Py;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.BiFunction;
import java.util.function.Function;

/**
 * Funções de OUTROS blocos que os relatórios usam. Cada uma tem um padrão seguro (lista vazia, zero) até o bloco dono
 * atribuir a função de verdade no seu ligar(). Quem fornece está no comentário de cada gancho.
 */
public final class Ganchos {
    private Ganchos() {}

    // ------------------------------------------------------------------ Estoque (pacote estoque)
    /** estoque_relatorios.saidas_internas(con): [{id, data, valor, codigo, empresa, centro}]. */
    public static volatile Function<Conexao, List<Map<String, Object>>> saidasInternas = con -> new ArrayList<>();
    /** estoque_base.itens(con): [{..., tipo, valor}] (só "tipo" e "valor" são usados aqui). */
    public static volatile Function<Conexao, List<Map<String, Object>>> estoqueItens = con -> new ArrayList<>();

    @FunctionalInterface
    public interface CustoNoDia {
        Object custo(Conexao con, long itemId, String data);
    }

    /** estoque_base.custo_no_dia(con, item_id, data): custo médio do item no dia. */
    public static volatile CustoNoDia custoNoDia = (con, item, data) -> 0.0;

    @FunctionalInterface
    public interface ImportarPlanilha {
        Object importar(Conexao con, Path arquivo) throws Exception;
    }

    /** estoque_planilha.importar_planilha(con, caminho): POST /api/importar/estoque. */
    public static volatile ImportarPlanilha importarEstoque = (con, arq) -> {
        throw new IllegalStateException("a importação da planilha de estoque ainda não foi passada para a Aplicação 3");
    };

    // ------------------------------------------------------------------ Fiscal (pacote fiscal)
    /** fiscal.vendas_para_dre(con): NF-e de produto sem projeto [{id, data, empresa, numero, cliente, tomador, linhas:[[cod, valor]], ibs, cbs, base_pis}]. */
    public static volatile Function<Conexao, List<Map<String, Object>>> vendasParaDre = con -> new ArrayList<>();
    /** fiscal_recebidas.creditos_ibs_cbs(con): [{id, data, empresa, numero, fornecedor, credito, cbs, ibs}]. */
    public static volatile Function<Conexao, List<Map<String, Object>>> creditosIbsCbs = con -> new ArrayList<>();
    /** fiscal.notas(con): notas fiscais com {id, tipo, numero, status, empresa, competencia, data_emissao, valores{}, tomador{}, itens[], servico{}, vinc_tab, vinc_ref}. */
    public static volatile Function<Conexao, List<Map<String, Object>>> notasFiscais = con -> new ArrayList<>();
    /** fiscal_cadastros.empresa_cfg(con, empresa): configuração fiscal da empresa. */
    public static volatile BiFunction<Conexao, String, Map<String, Object>> empresaCfg = (con, emp) -> new LinkedHashMap<>();
    /** fiscal_regras.operacao_da_nota(nota, cfg): {chave, receita, tp, ...}. */
    public static volatile BiFunction<Map<String, Object>, Map<String, Object>, Map<String, Object>> operacaoDaNota = (n, cfg) -> new LinkedHashMap<>();
    /** fiscal_regras.EMITIDAS e fiscal.PROJETOS_NOTA (constantes copiadas daqui; mudar lá = mudar aqui). */
    public static final List<String> EMITIDAS = U.lista("autorizada", "emitida_fora");
    public static final List<String> PROJETOS_NOTA = U.lista("instalacao", "manutencao", "continua", "seguros");

    // ------------------------------------------------------------------ Pessoas (pacote pessoas)
    /** bonus_operacional.custos_equipe(con): [{data, valor, empresa, ref, rotulo}] (linha 73). */
    public static volatile Function<Conexao, List<Map<String, Object>>> bonusCustosEquipe = con -> new ArrayList<>();
    /** pessoas_folha.mao_obra_projetos_linhas(con): {"tab:id": {código da DRE: valor}}. */
    public static volatile Function<Conexao, Map<String, Map<Integer, Double>>> maoObraLinhas = con -> new LinkedHashMap<>();

    // ------------------------------------------------------------------ Financeiro (pacote fin)
    /** contas.itens(con, hoje): {"itens": [títulos a pagar/receber]}. hoje nulo = hoje. */
    public static volatile BiFunction<Conexao, LocalDate, Map<String, Object>> contasItens = (con, hoje) -> Py.map("itens", new ArrayList<>());

    // ------------------------------------------------------------------ Banco (pacote banco)
    /** conciliacao.extrato_unificado(con, todos): linhas do extrato {n, conta_id, banco, data, valor, ...}. */
    public static volatile BiFunction<Conexao, Boolean, List<Map<String, Object>>> extratoUnificado = (con, todos) -> new ArrayList<>();

    @FunctionalInterface
    public interface LancamentosComStatus {
        List<Map<String, Object>> lancamentos(Conexao con, List<Map<String, Object>> ext, LocalDate hoje);
    }

    /** conciliacao.lancamentos_com_status(con, ext, hoje). */
    public static volatile LancamentosComStatus lancamentosComStatus = (con, ext, hoje) -> new ArrayList<>();

    @FunctionalInterface
    public interface ExtratoComStatus {
        List<Map<String, Object>> extrato(Conexao con, List<Map<String, Object>> ext, List<Map<String, Object>> lans);
    }

    /** conciliacao.extrato_com_status(con, ext, lans). */
    public static volatile ExtratoComStatus extratoComStatus = (con, ext, lans) -> new ArrayList<>();
    /** conciliacao.painel(con): {extrato{...}, lancamentos{...}, periodo{inicio, fim}, ...}. */
    public static volatile Function<Conexao, Map<String, Object>> painelConciliacao = Ganchos::painelVazio;
    /** conciliacao.get_config(con): {"ILUMINAR": cfg, "LUMERIS": cfg}. */
    public static volatile Function<Conexao, Map<String, Object>> configConciliacao = con -> new LinkedHashMap<>();

    @FunctionalInterface
    public interface SalvarConfig {
        void salvar(Conexao con, String banco, Map<String, Object> cfg);
    }

    /** conciliacao.save_config(con, banco, cfg). */
    public static volatile SalvarConfig salvarConfigConciliacao = (con, banco, cfg) -> {};

    @FunctionalInterface
    public interface ImportarExtrato {
        Map<String, Object> importar(Conexao con, Object contaId, String origem, List<List<Object>> grade, Object cfg);
    }

    /** banco.importar(con, conta_id, origem, grade, cfg=...): {"novas": n, ...}. */
    public static volatile ImportarExtrato importarExtrato = (con, id, origem, grade, cfg) -> Py.map("novas", 0L);
    /** banco_base.baixas_sem_extrato(con): [{conta_id, data, valor, empresa}]. */
    public static volatile Function<Conexao, List<Map<String, Object>>> baixasSemExtrato = con -> new ArrayList<>();

    @FunctionalInterface
    public interface SaldoAntes {
        double saldo(Conexao con, Set<Object> contas, String empresa, String antesDe, List<Map<String, Object>> baixas);
    }

    /** banco_relatorios._saldo_antes(con, {conta}, None, antes_de, baixas). */
    public static volatile SaldoAntes saldoAntes = (con, contas, emp, antes, baixas) -> 0.0;
    /** banco_relatorios.extrato(con, filtros): {"linhas": [...]} (filtros de, ate, empresa). */
    public static volatile BiFunction<Conexao, Map<String, Object>, Map<String, Object>> extratoBanco = (con, f) -> Py.map("linhas", new ArrayList<>());
    /** banco_relatorios.fluxo(con, filtros): {"linhas": [{periodo, recebimentos, pagamentos, transf_entrada, transf_saida}]}. */
    public static volatile BiFunction<Conexao, Map<String, Object>, Map<String, Object>> fluxoBanco = (con, f) -> Py.map("linhas", new ArrayList<>());
    /** banco.listar_contas(con): [{nome, tipo, empresa, saldo, exposto}]. */
    public static volatile Function<Conexao, List<Map<String, Object>>> listarContas = con -> new ArrayList<>();

    // ------------------------------------------------------------------ Backup (base / sessão principal)
    @FunctionalInterface
    public interface Backup {
        void fazer(Conexao con, String motivo);
    }

    /** db.make_backup(con, motivo), chamado antes de importar planilha. No PostgreSQL ainda não existe: não faz nada. */
    public static volatile Backup backup = (con, motivo) -> {};

    // ------------------------------------------------------------------ Claude Code (fiscal_claude.exe)
    /** fiscal_claude.exe(): caminho do Claude Code deste computador (settings claude_cli, LUMERIS_CLAUDE_CLI ou ~/.local/bin/claude.exe). */
    public static volatile java.util.function.Supplier<Path> claudeExe = () -> {
        Object p = br.com.lumeris.erp.base.Config.settings().get("claude_cli");
        String s = Py.truthy(p) ? Py.str(p) : System.getenv("LUMERIS_CLAUDE_CLI");
        return s != null && !s.isEmpty() ? Path.of(s) : Path.of(System.getProperty("user.home"), ".local", "bin", "claude.exe");
    };

    static Map<String, Object> painelVazio(Conexao con) {
        Map<String, Object> z = Py.map("qtd", 0L, "valor", 0.0);
        return Py.map("extrato", Py.map("linhas", z, "conciliadas", z, "so_no_banco", z, "verificar_leitura", z),
                "lancamentos", Py.map("cadastrados", z, "conciliados", z, "em_aberto", z, "atrasados", z, "fora_periodo", z, "com_problema", z),
                "periodo", Py.map("inicio", null, "fim", null));
    }
}
