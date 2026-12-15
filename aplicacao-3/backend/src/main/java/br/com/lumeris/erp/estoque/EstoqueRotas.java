package br.com.lumeris.erp.estoque;

import br.com.lumeris.erp.base.ApiError;
import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.base.Trilha;
import br.com.lumeris.erp.web.Pedido;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Rotas /api/estoque/* (server_rotas._rota_estoque e _trava_operador_estoque): painel, itens, entradas, saídas
 * (requisições), destinos, centros, opções, projeto; controle financeiro (nota, teto, liberações, perdas, pendências);
 * produtos, patrimônio, curva ABC, fornecedores e pedidos de compra. ValueError -> 400 é feito pelo Rotas (VALOR).
 */
public final class EstoqueRotas {
    private EstoqueRotas() {}

    static boolean digitos(String s) {
        return !s.isEmpty() && s.chars().allMatch(c -> c >= '0' && c <= '9');
    }

    static boolean tem(Long rid) {
        return rid != null && rid != 0;
    }

    /** Acesso da rede (operador): o que muda o custo na DRE é do financeiro. */
    static Map<String, Object> travaOperador(Conexao con, String sub, String method, Long rid, Map<String, Object> body) {
        String fin = "é com o financeiro (computador principal ou acesso master).";
        if (sub.equals("centros") && List.of("POST", "PUT", "DELETE").contains(method)) throw new ApiError("Criar ou alterar centro de custo " + fin, 403);
        if (sub.equals("itens") && List.of("POST", "PUT").contains(method)) {
            Row atual = tem(rid) ? con.execute("SELECT saldo_inicial, custo_inicial FROM estoque_itens WHERE id=?", rid).fetchone() : null;
            Map<String, Object> base = Py.map("saldo_inicial", atual != null ? Py.num(atual.get("saldo_inicial")) : 0.0,
                    "custo_inicial", atual != null ? Py.num(atual.get("custo_inicial")) : 0.0);
            for (Map.Entry<String, Object> e : base.entrySet()) {
                Object v = body.get(e.getKey());
                if (v != null && !"".equals(v) && Math.abs(Py.num(v) - (Double) e.getValue()) > 1e-9) {
                    throw new ApiError("Saldo e custo inicial do item " + fin + " Para acertar a quantidade, use a contagem do estoque.", 403);
                }
            }
            Map<String, Object> nb = new LinkedHashMap<>(body);
            nb.putAll(base);
            body = nb;
        }
        if (sub.equals("entradas") && List.of("PUT", "DELETE").contains(method) && tem(rid)) {
            Row r = con.execute("SELECT nf_id FROM estoque_entradas WHERE id=?", rid).fetchone();
            if (r != null && Py.truthy(r.get("nf_id"))) throw new ApiError("Esta compra veio de uma nota de compra lançada: alterar ou excluir " + fin, 403);
        }
        if (sub.equals("saidas") && List.of("PUT", "DELETE").contains(method) && tem(rid) && Estoque.saidasNfe(con).contains(rid)) {
            throw new ApiError("Esta saída é a baixa de uma NF-e de venda: alterar ou excluir " + fin, 403);
        }
        if (sub.equals("devolucoes") && method.equals("POST") && Estoque.saidasNfe(con).contains((long) Py.num(body.get("saida_id")))) {
            throw new ApiError("Esta saída é a baixa de uma NF-e de venda: devolução " + fin, 403);
        }
        return body;
    }

    static Map<String, Object> ok() {
        return Py.map("ok", true);
    }

    public static Object rota(Pedido p) {
        Conexao con = p.con();
        String method = p.method(), papel = p.papel() == null ? "admin" : p.papel();
        List<String> parts = p.parts();
        Map<String, Object> body = p.corpo();
        String sub = parts.size() > 1 ? parts.get(1) : "painel";
        Long rid = parts.size() > 2 && digitos(parts.get(2)) ? Long.valueOf(parts.get(2)) : null;
        switch (sub) {
            case "painel":
                return Estoque.painel(con, null);
            case "opcoes":
                return Estoque.opcoes(con);
            default:
                break;
        }
        if (sub.equals("projeto") && parts.size() == 4) return Estoque.saidas(con, Py.map("projeto", parts.get(2) + ":" + parts.get(3)));
        if (sub.equals("destinos")) {
            if (method.equals("PUT")) {
                List<Object> lst = Py.truthy(body.get("lista")) ? Py.asList(body.get("lista")) : List.of(body);
                for (Object o : lst) {
                    Map<String, Object> it = Py.asMap(o);
                    EstoqueDestinos.vincularDestino(con, it.get("chave"), it.get("destino"));
                }
            }
            return EstoqueDestinos.destinos(con);
        }
        // ---- Requisições Obras: pessoas ativas, devolução de vários produtos do projeto e PDF da retirada
        if (sub.equals("pessoas") && method.equals("GET")) return EstoqueRequisicao.pessoasAtivas(con, null);
        if (sub.equals("devolucoes-lote") && method.equals("POST")) return EstoqueRequisicao.devolverLote(con, body);
        if (sub.equals("retirada-pdf") && method.equals("GET")) return EstoqueRequisicao.retiradaPdf(con, Arrays.asList(p.qs("ids").split(",", -1)));
        if (sub.equals("devolucoes")) {
            if (papel.equals("operador")) travaOperador(con, sub, method, rid, body);
            if (method.equals("POST")) return Py.map("id", Estoque.devolver(con, body));
            if (method.equals("DELETE") && tem(rid)) {
                Estoque.excluirDevolucao(con, rid);
                return ok();
            }
            throw new ApiError("Use POST para devolver.", 405);
        }
        if (sub.equals("reposicao")) return EstoqueRelatorios.reposicao(con, null);
        if (sub.equals("minmax") && method.equals("PUT")) return Estoque.aplicarMinmax(con, body.get("lista"));
        if (sub.equals("contagem") && method.equals("POST")) return Estoque.contagem(con, body);
        if (sub.equals("lote-saidas") && method.equals("POST")) {
            Estoque.exigirProjeto(con, body.get("destino"));
            return Estoque.loteSaidas(con, body);
        }
        if (sub.equals("lote-entradas") && method.equals("POST")) return Estoque.loteEntradas(con, body);
        // ---- controle financeiro do estoque
        String acao = parts.size() > 2 ? parts.get(2) : "";
        if (sub.equals("nf") && method.equals("POST") && acao.equals("ler")) return EstoqueFinNota.lerNota(con, body, null);
        if (sub.equals("nf") && acao.equals("fila")) {
            if (parts.size() > 3 && method.equals("POST")) return EstoqueFinNota.lerRecebida(con, ApiError.idDaRota(parts.get(3), "Nota não encontrada."), null);
            return Ganchos.filaEstoque.apply(con);
        }
        if (sub.equals("nf") && method.equals("POST") && acao.equals("lancar")) {
            Object modo = Py.or(Py.asMap(Py.or(body.get("conta"), new LinkedHashMap<>())).get("modo"), "nenhuma");
            if (papel.equals("operador") && !Py.truthy(body.get("recebida_id")) && !"nenhuma".equals(modo)) {
                throw new ApiError("Conta a pagar é com o financeiro: lance a nota com “Deixar para depois”.", 403);
            }
            return EstoqueFinNota.registrarNf(con, body, null);
        }
        if (sub.equals("teto")) {
            String mes = p.qs("mes");
            if (mes.isEmpty()) {
                String d = p.qs("data");
                mes = d.substring(0, Math.min(7, d.length()));
            }
            String v = p.qs("valor");
            return EstoqueFinTeto.teto(con, mes, v.isEmpty() ? 0.0 : Py.toFloat(v), null);
        }
        if (sub.equals("perdas") && method.equals("POST")) return Py.map("id", EstoqueFinTeto.registrarPerda(con, body));
        if (sub.equals("liberacoes")) {
            if (method.equals("POST")) return Py.map("id", EstoqueFinTeto.pedirLiberacao(con, body, null));
            if (method.equals("PUT") && tem(rid)) return EstoqueFinTeto.decidirLiberacao(con, rid, body);
            return EstoqueFinTeto.liberacoes(con, p.q().get("mes"));
        }
        if (sub.equals("controle")) {
            if (method.equals("PUT") && acao.equals("config")) return EstoqueFinTeto.salvarConfig(con, body);
            return EstoqueFinPainel.painel(con, p.q().get("mes"), null);
        }
        if (sub.equals("pendencias")) {
            if (method.equals("POST") && acao.equals("resolver")) return EstoqueFinPendencias.resolver(con, body);
            return EstoqueFinPendencias.pendencias(con, null);
        }
        // ---- Produtos e Fornecedores
        if (sub.equals("produtos") && tem(rid) && method.equals("GET")) return EstoqueProdutos.detalhe(con, rid);
        if (sub.equals("patrimonio")) {
            if (acao.equals("sugestoes") && method.equals("GET")) return EstoquePatrimonio.sugestoes(con);
            if (acao.equals("mover") && method.equals("POST")) return Py.map("alterados", EstoquePatrimonio.mover(con, body.get("ids"), body.get("tipo")));
            if (method.equals("GET")) return EstoquePatrimonio.listar(con, null);
        }
        if (sub.equals("abc") && method.equals("GET")) {
            return EstoqueProdutos.curvaAbc(con, p.qs("de").isEmpty() ? null : p.qs("de"), p.qs("ate").isEmpty() ? null : p.qs("ate"), null);
        }
        if (sub.equals("fornecedores")) {
            if (acao.equals("nomes")) return method.equals("PUT") ? EstoqueFornecedores.ligar(con, body.get("lista")) : EstoqueFornecedores.nomes(con);
            if (method.equals("POST")) return Py.map("id", EstoqueFornecedores.salvar(con, body, null));
            if (method.equals("PUT") && tem(rid)) {
                EstoqueFornecedores.salvar(con, body, rid);
                return ok();
            }
            if (method.equals("DELETE") && tem(rid)) {
                EstoqueFornecedores.excluir(con, rid);
                return ok();
            }
            if (tem(rid)) return EstoqueFornecedores.detalhe(con, rid);
            return EstoqueFornecedores.listar(con, p.qs("de").isEmpty() ? null : p.qs("de"), p.qs("ate").isEmpty() ? null : p.qs("ate"));
        }
        if (sub.equals("pedidos")) {
            String autor = Trilha.AUTOR.get();
            String quem = autor != null && !autor.isEmpty() ? autor : (!papel.equals("operador") ? "Financeiro" : "Almoxarifado");
            String passo = parts.size() > 3 ? parts.get(3) : "";
            if (tem(rid) && passo.equals("pdf")) return EstoquePedidos.pdf(con, rid);
            if (tem(rid) && method.equals("POST") && !passo.isEmpty()) {
                try {
                    return Py.map("status", EstoquePedidos.mudar(con, rid, passo, papel, quem, null));
                } catch (SecurityException e) {
                    throw new ApiError(e.getMessage(), 403);
                }
            }
            if (method.equals("POST")) return Py.map("id", EstoquePedidos.criar(con, body, quem));
            if (method.equals("PUT") && tem(rid)) {
                EstoquePedidos.alterar(con, rid, body);
                return ok();
            }
            if (method.equals("DELETE") && tem(rid)) {
                EstoquePedidos.excluir(con, rid);
                return ok();
            }
            return tem(rid) ? EstoquePedidos.obter(con, rid) : EstoquePedidos.listar(con, null);
        }
        if (papel.equals("operador")) body = travaOperador(con, sub, method, rid, body);
        switch (sub) {
            case "itens":
                if (method.equals("POST")) return Py.map("id", Estoque.salvarItem(con, body, null));
                if (method.equals("PUT") && tem(rid)) {
                    Estoque.salvarItem(con, body, rid);
                    return ok();
                }
                if (method.equals("DELETE") && tem(rid)) {
                    Estoque.excluirItem(con, rid);
                    return ok();
                }
                return EstoqueBase.itens(con);
            case "entradas":
                if (method.equals("POST")) return Py.map("id", Estoque.salvarEntrada(con, body, null));
                if (method.equals("PUT") && tem(rid)) {
                    Estoque.salvarEntrada(con, body, rid);
                    return ok();
                }
                if (method.equals("DELETE") && tem(rid)) {
                    Estoque.excluirEntrada(con, rid);
                    return ok();
                }
                return Estoque.entradas(con);
            case "saidas":
                if (method.equals("POST")) {
                    Estoque.exigirProjeto(con, body.get("destino"));
                    return Py.map("id", Estoque.salvarSaida(con, body, null));
                }
                if (method.equals("PUT") && tem(rid)) {
                    Estoque.exigirProjeto(con, body.get("destino"));
                    Estoque.salvarSaida(con, body, rid);
                    return ok();
                }
                if (method.equals("DELETE") && tem(rid)) {
                    Estoque.excluirSaida(con, rid);
                    return ok();
                }
                return Estoque.saidasComNfe(con);
            case "centros":
                if (method.equals("POST")) return Py.map("id", EstoqueDestinos.salvarCentro(con, body, null));
                if (method.equals("PUT") && tem(rid)) {
                    EstoqueDestinos.salvarCentro(con, body, rid);
                    return ok();
                }
                return Estoque.opcoes(con).get("centros");
            default:
                throw new ApiError("Rota do Estoque não encontrada.", 404);
        }
    }
}
