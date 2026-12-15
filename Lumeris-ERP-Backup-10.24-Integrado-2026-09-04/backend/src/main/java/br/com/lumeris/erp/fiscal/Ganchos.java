package br.com.lumeris.erp.fiscal;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.BiFunction;
import java.util.function.Consumer;
import java.util.function.Function;

/**
 * Pontos onde o Fiscal chama outros blocos que ainda não existem em Java (Estoque, DRE, backup). Cada um tem um padrão
 * seguro; o bloco dono troca a função ao ligar (ex.: Estoque: Ganchos.estoqueItens = con -> Estoque.itens(con)).
 */
public final class Ganchos {
    private Ganchos() {}

    /** estoque.itens(con): itens com id, codigo, nome, categoria, ativo, saldo, custo_medio. Padrão: a tabela, sem saldo. */
    public static volatile Function<Conexao, List<Map<String, Object>>> estoqueItens = con -> {
        List<Map<String, Object>> out = new ArrayList<>();
        for (Row r : con.execute("SELECT * FROM estoque_itens ORDER BY nome")) {
            Map<String, Object> m = new LinkedHashMap<>(r);
            m.putIfAbsent("saldo", Py.num(r.get("saldo_inicial")));
            m.putIfAbsent("custo_medio", Py.num(r.get("custo_inicial")));
            out.add(m);
        }
        return out;
    };

    /** estoque.salvar_saida(con, dados) -> id da saída (baixa do estoque pela NF-e de venda). Padrão: não baixa (null). */
    public static volatile BiFunction<Conexao, Map<String, Object>, Object> estoqueSalvarSaida = (con, d) -> null;

    /** estoque.excluir_saida(con, id) (cancelamento da NF-e de venda). Padrão: nada. */
    public static volatile BiFunction<Conexao, Object, Object> estoqueExcluirSaida = (con, id) -> null;

    /** estoque.PROJ_TABS: tabelas de projeto aceitas na saída do estoque. */
    public static volatile List<String> estoqueProjTabs = F.lista("instalacao", "manutencao");

    /** estoque_fornecedores.sincronizar(con): fornecedor novo das notas entra no cadastro. Padrão: nada. */
    public static volatile Consumer<Conexao> fornecedoresSincronizar = con -> {};

    /** dre._projeto_do_cliente(data, doc, nome). Padrão: a mesma regra do Python (instalação/manutenção por CPF/CNPJ ou nome). */
    public static volatile ProjetoDoCliente dreProjetoDoCliente = Ganchos::projetoDoClientePadrao;

    public interface ProjetoDoCliente {
        String achar(Map<String, List<Map<String, Object>>> data, Object doc, Object nome);
    }

    static String projetoDoClientePadrao(Map<String, List<Map<String, Object>>> data, Object doc, Object nome) {
        String d = F.dig(doc);
        String alvo = F.up(F.espacos(nome));
        for (String tab : F.lista("instalacao", "manutencao")) {
            for (Map<String, Object> r : data.getOrDefault(tab, F.lista())) {
                String cli = F.up(F.espacos(r.get("cliente")));
                String docR = F.dig(Py.or(r.get("cpf_cnpj"), r.get("documento")));
                if ((!d.isEmpty() && !docR.isEmpty() && d.equals(docR)) || (!alvo.isEmpty() && alvo.length() >= 6 && !cli.isEmpty()
                        && (cli.contains(alvo) || alvo.contains(cli))))
                    return (Py.s(r.get("id_projeto")) + " " + Py.s(r.get("cliente"))).strip();
            }
        }
        return null;
    }

    /** db.make_backup(con, motivo). Padrão: nada (o PostgreSQL tem o backup próprio). */
    public static volatile BiFunction<Conexao, String, Object> fazerBackup = (con, motivo) -> null;

    /** fiscal_cadastros.CADASTRO_CLIENTES_ERP: cadastro de clientes do ERP oficial (None = desligado). */
    public static volatile BiFunction<Conexao, Map<String, Object>, Map<String, Object>> cadastroClientesErp = null;
}
