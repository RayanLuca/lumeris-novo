package br.com.lumeris.erp.estoque;

import br.com.lumeris.erp.base.ApiError;
import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Py;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.BiFunction;
import java.util.function.Function;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Ganchos para funções de OUTROS blocos que o Estoque usa e que ainda não existem em Java. Cada bloco, ao ligar, troca o
 * padrão pela função real. Os padrões são seguros: não gravam nada e não chamam serviço externo.
 */
public final class Ganchos {
    private Ganchos() {}

    /** contas.criar_conta(con, d) -> lista de ids criados (bloco Financeiro). */
    public static volatile BiFunction<Conexao, Map<String, Object>, List<Long>> criarConta = (con, d) -> {
        throw new ApiError("Criar a conta a pagar ainda não foi passado para a Aplicação 3 (contas.criar_conta).", 501);
    };

    /** nfe.ler_xml(texto) -> nota {fornecedor, cnpj, numero, chave, emissao, itens[{n, codigo, descricao, qtd, custo_unit, custo_total}], ...} (Fiscal). */
    public static volatile Function<String, Map<String, Object>> nfeLerXml = x -> {
        throw new ApiError("A leitura do XML da nota ainda não foi passada para a Aplicação 3 (nfe.ler_xml).", 501);
    };

    /** nfe.ler_texto(paginas) -> nota (texto do PDF / OCR feito no navegador) (Fiscal). */
    public static volatile Function<Object, Map<String, Object>> nfeLerTexto = x -> {
        throw new ApiError("A leitura do PDF da nota ainda não foi passada para a Aplicação 3 (nfe.ler_texto).", 501);
    };

    public interface Sugerir {
        List<Map<String, Object>> sugerir(Conexao con, Map<String, Object> nota, List<Map<String, Object>> itens);
    }

    /** nfe.sugerir(con, nota, itens) -> [{n, acao, item_id, confianca, fator, candidatos}] (Fiscal). Padrão: nada sugerido. */
    public static volatile Sugerir nfeSugerir = (con, nota, itens) -> {
        List<Map<String, Object>> out = new ArrayList<>();
        for (Object o : Py.asList(nota.get("itens"))) {
            out.add(Py.map("n", Py.asMap(o).get("n"), "acao", "indefinido", "item_id", null, "confianca", null, "fator", 1.0, "candidatos", new ArrayList<>()));
        }
        return out;
    };

    private static final Pattern PALAVRA = Pattern.compile("[A-Z0-9]+");

    /** nfe._forn_chave: primeira palavra que identifica o fornecedor. Padrão = cópia fiel da função do Python (pura). */
    public static volatile Function<Object, String> nfeFornChave = s -> {
        Matcher m = PALAVRA.matcher(EstoqueBase.norm(s));
        while (m.find()) {
            String w = m.group();
            if (w.length() > 2 && !List.of("LTDA", "IND", "COM", "COMERCIO", "INDUSTRIA").contains(w)) return w;
        }
        return "";
    };

    /** fiscal.fila_estoque(con): notas recebidas aguardando conferência no estoque (Fiscal). Padrão: lista vazia. */
    public static volatile Function<Conexao, Object> filaEstoque = con -> new ArrayList<>();

    public interface Evento {
        void registrar(Conexao con, Object notaId, Object recebidaId, String tipo, String descricao);
    }

    /** fiscal_cadastros.evento (Fiscal). Padrão: grava em fiscal_eventos como o Python. */
    public static volatile Evento eventoFiscal = (con, nota, rec, tipo, desc) -> br.com.lumeris.erp.base.Db.comTrava(() -> {
        con.execute("INSERT INTO fiscal_eventos (nota_id, recebida_id, quando, tipo, descricao) VALUES (?,?,?,?,?)", nota, rec, Py.agoraTxt(), tipo, desc);
        con.commit();
    });
}
