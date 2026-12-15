package br.com.lumeris.erp.banco;

import br.com.lumeris.erp.base.ApiError;
import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Py;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.function.BiFunction;

/**
 * Funções de OUTROS blocos que o Banco usa e que ainda não existem em Java. Cada gancho tem um padrão que funciona sozinho
 * (ou recusa com mensagem clara); a sessão principal liga o de verdade ao juntar os ramos.
 *
 * Do Financeiro (pacote fin, contas.py / contas_titulos.py):
 *   montarTitulos  = contas_titulos._montar(con, hoje)[0]   (títulos ainda sem o cruzamento com o extrato)
 *   contasItens    = contas.itens(con, hoje)                  ({"itens": [...], ...})
 *   baixar         = contas.baixar(con, origem, ref, n, data, valor) -> n_real
 *   criarConta     = contas.criar_conta(con, d) -> [ids]
 *   ajustarTitulo  = contas.ajustar_titulo(con, origem, ref, n, d)
 *   backup         = db.make_backup(con, motivo)
 * Do Fiscal (pacote fiscal):
 *   tomador        = fiscal_cadastros (cliente_do_projeto / procura em fiscal_tomadores) -> dados do pagador do boleto
 *   chamarRest     = sefaz.chamar_rest (mTLS)      — padrão: Certificados.chamarRest (Java puro, isolado)
 *   pemParaPfx     = sefaz.pem_para_pfx            — padrão: Certificados.pemParaPfx
 *   gerarCsr       = sefaz.gerar_csr               — padrão: Certificados.gerarCsr
 */
public final class Ganchos {
    private Ganchos() {}

    /** contas_titulos._montar(con, hoje)[0]. Padrão: só os lançamentos avulsos (TitulosAvulsos), até o Financeiro ligar. */
    public static volatile BiFunction<Conexao, LocalDate, List<Map<String, Object>>> montarTitulos = TitulosAvulsos::montar;

    /** contas.itens(con, hoje). Padrão: TitulosAvulsos.itens (montar + vínculos gravados). */
    public static volatile BiFunction<Conexao, LocalDate, Map<String, Object>> contasItens = TitulosAvulsos::itens;

    @FunctionalInterface
    public interface Baixar {
        long baixar(Conexao con, String origem, Object ref, Object n, String data, Object valor);
    }

    /** contas.baixar. Padrão: TitulosAvulsos.baixar (lançamento avulso e custo; os demais recusam). */
    public static volatile Baixar baixar = TitulosAvulsos::baixar;

    /** contas.criar_conta. Padrão: TitulosAvulsos.criarConta (só "Receber", em lancamentos; "Pagar" recusa até ligar). */
    public static volatile BiFunction<Conexao, Map<String, Object>, List<Object>> criarConta = TitulosAvulsos::criarConta;

    @FunctionalInterface
    public interface AjustarTitulo {
        Object ajustar(Conexao con, Object origem, Object ref, Object n, Map<String, Object> d);
    }

    /** contas.ajustar_titulo. Padrão: recusa (501) até o Financeiro ligar. */
    public static volatile AjustarTitulo ajustarTitulo = (con, o, r, n, d) -> {
        throw new ApiError("Esta parte do sistema ainda não foi passada para a Aplicação 3 (contas).", 501);
    };

    @FunctionalInterface
    public interface Backup {
        void fazer(Conexao con, String motivo);
    }

    /** db.make_backup(con, motivo). No PostgreSQL ainda não existe: não faz nada. */
    public static volatile Backup backup = (con, motivo) -> {};

    @FunctionalInterface
    public interface Tomador {
        /** dados do cliente (nome, cpf_cnpj, cep, logradouro, numero, bairro, municipio, uf, email) para o boleto. */
        Map<String, Object> dados(Conexao con, String origem, Object ref, Object cliente);
    }

    /** fiscal_cadastros: tomador do projeto ou cliente com o mesmo nome. Padrão: só o nome (o boleto recusa por cadastro incompleto). */
    public static volatile Tomador tomador = (con, origem, ref, cliente) -> Py.map("nome", cliente);

    @FunctionalInterface
    public interface ChamarRest {
        /** (código HTTP, corpo). */
        Object[] chamar(String pfx, String senha, String metodo, String url, String corpo, Map<String, String> cabecalhos, boolean form);
    }

    public static volatile ChamarRest chamarRest = Certificados::chamarRest;

    @FunctionalInterface
    public interface PemParaPfx {
        Map<String, Object> converter(byte[] crt, byte[] key, Path destino, String senha);
    }

    public static volatile PemParaPfx pemParaPfx = Certificados::pemParaPfx;

    @FunctionalInterface
    public interface GerarCsr {
        String gerar(String assunto, Path destinoChave);
    }

    public static volatile GerarCsr gerarCsr = Certificados::gerarCsr;

    // ------------------------------------------------------------------ atalhos
    @SuppressWarnings("unchecked")
    public static List<Map<String, Object>> itensDe(Conexao con, LocalDate hoje) {
        Object l = contasItens.apply(con, hoje).get("itens");
        return l == null ? new java.util.ArrayList<>() : (List<Map<String, Object>>) l;
    }
}
