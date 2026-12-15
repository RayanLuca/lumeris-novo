package br.com.lumeris.erp.fin;

import br.com.lumeris.erp.base.ApiError;
import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.web.Pedido;
import br.com.lumeris.erp.web.Rotas;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * Rotas do bloco Financeiro que no Python ficam em server_rotas.py: _rota_contas (contas e forma-pagamento),
 * _rota_tabelas, _rota_cadastros e _rota_preparar_mes.
 */
public final class FinRotas {
    private FinRotas() {}

    /** server_rotas._rota_boleto (boleto Itaú com Pix — bloco Banco): /api/contas/boleto/... */
    public static volatile Rotas.Modulo boleto = p -> {
        throw new ApiError("Esta parte do sistema ainda não foi passada para a Aplicação 3 (boleto).", 501);
    };

    // ------------------------------------------------------------------ /api/contas/* e /api/forma-pagamento/<origem>/<id>
    public static Object contas(Pedido p) {
        Conexao con = p.con();
        String method = p.method();
        Map<String, Object> body = p.corpo();
        if (p.head().equals("forma-pagamento")) {
            long ref = ApiError.idDaRota(p.parte(2), "Cadastro não encontrado.");
            try {
                if (method.equals("PUT")) return FormaPagamento.salvar(con, p.parte(1), ref, body);
                return FormaPagamento.formaPagamento(con, p.parte(1), ref);
            } catch (IllegalArgumentException e) {
                throw new ApiError(e.getMessage());
            }
        }
        if (p.n() > 1 && p.parte(1).equals("boleto")) return boleto.rota(p);
        if (method.equals("GET") && p.n() > 1) throw new ApiError("Rota não encontrada.", 404);
        if (method.equals("PUT") || method.equals("POST")) {
            try {
                String sub = p.parte(1);
                switch (sub) {
                    case "baixar" -> Contas.baixar(con, body.get("origem"), body.get("ref"), body.get("n"), body.get("data"), body.get("valor"));
                    case "editar-parcela" -> Contas.editarParcela(con, body.get("origem"), body.get("ref"), body.get("n"), body);
                    case "nova" -> Contas.criarConta(con, body);
                    case "editar" -> Contas.editarConta(con, body.get("origem"), body.get("ref"), body);
                    case "excluir" -> {
                        List<Object> itens = Py.truthy(body.get("itens")) ? Py.asList(body.get("itens")) : List.of(body);
                        for (Object o : itens) {
                            Map<String, Object> it = Py.asMap(o);
                            Contas.excluirConta(con, it.get("origem"), it.get("ref"));
                        }
                    }
                    case "baixar-lote" -> Contas.baixarLote(con, Py.asList(Py.or(body.get("itens"), new ArrayList<>())), body.get("data"));
                    case "contrato-continuo" -> Contas.gerarContratoContinuo(con, body);
                    default -> Contas.salvarPlano(con, body.get("origem") instanceof String s ? s : Py.str(body.get("origem")), body.get("ref"), body);
                }
            } catch (IllegalArgumentException e) {
                throw new ApiError(e.getMessage());
            }
        }
        return ContasTitulos.itens(con);
    }

    // ------------------------------------------------------------------ tabelas editáveis
    public static Object tabelas(Pedido p) {
        Conexao con = p.con();
        String method = p.method(), head = p.head();
        int n = p.n();
        Map<String, Object> body = p.corpo();
        if (method.equals("GET") && n == 1) {
            if (head.equals("lancamentos")) {
                List<Map<String, Object>> out = new ArrayList<>();
                for (Map<String, Object> l : ContasTitulos.lancamentosComStatus.apply(con)) if ("lancamento".equals(l.get("origem"))) out.add(l);
                return out;
            }
            return Tabelas.listRows(con, head);
        }
        if (method.equals("POST") && n == 1) {
            if (head.equals("operacional")) {
                Map<String, Object> d = Tabelas.clean(head, body);
                Row ex = con.execute("SELECT id FROM operacional WHERE ano=? AND mes=?", d.get("ano"), d.get("mes")).fetchone();
                if (ex != null) {
                    Tabelas.update(con, head, ex.lng("id"), body);
                    return Py.map("id", ex.get("id"));
                }
            }
            return Py.map("id", Tabelas.insert(con, head, body));
        }
        String origem = head.equals("custos") ? "custo" : head.equals("lancamentos") ? "lancamento" : null;
        if (method.equals("PUT") && n == 2) {
            long rid = ApiError.idDaRota(p.parte(1));
            if (origem != null) {
                try {
                    Contas.travarValorPago(con, origem, rid, Tabelas.clean(head, body));
                } catch (IllegalArgumentException e) {
                    throw new ApiError(e.getMessage(), 409);
                }
            }
            Tabelas.update(con, head, rid, body);
            return Py.map("ok", true);
        }
        if (method.equals("DELETE") && n == 2) {
            long rid = ApiError.idDaRota(p.parte(1));
            if (origem != null && con.execute("SELECT 1 FROM conc_link WHERE origem=? AND ref=?", origem, Py.str(rid)).fetchone() != null) {
                throw new ApiError("Este lançamento está conciliado com o extrato. Desvincule na Conciliação antes de excluir.", 409);
            }
            try {
                Tabelas.delete(con, head, rid);
            } catch (IllegalArgumentException e) {
                throw new ApiError(e.getMessage(), 409);
            }
            return Py.map("ok", true);
        }
        if (method.equals("POST") && n == 3 && p.parte(2).equals("renovar")) {
            try {
                return Vigencia.renovar(con, head, ApiError.idDaRota(p.parte(1)), body);
            } catch (IllegalArgumentException e) {
                throw new ApiError(e.getMessage());
            }
        }
        throw new ApiError("Rota não encontrada.", 404);
    }

    // ------------------------------------------------------------------ cadastros simples
    public static Object cadastros(Pedido p) {
        Conexao con = p.con();
        String method = p.method(), head = p.head();
        Map<String, Object> body = p.corpo();
        if (head.equals("plano")) {
            Object nat = body.get("natureza");
            Db.comTrava(() -> {
                con.execute("UPDATE plano_contas SET natureza=? WHERE codigo=?", nat, ApiError.idDaRota(p.parte(1)));
                con.commit();
            });
            return Py.map("ok", true);
        }
        if (head.equals("empresas")) {
            Db.comTrava(() -> {
                for (Object o : Py.asList(body.getOrDefault("empresas", new ArrayList<>()))) {
                    Map<String, Object> e = Py.asMap(o);
                    con.execute("UPDATE empresas SET regime=?, estimar_pis_cofins=?, aliq_pis_cofins=?, aliq_simples=? WHERE nome=?",
                            e.get("regime"), Py.truthy(e.get("estimar_pis_cofins")) ? 1L : 0L, Py.num(e.get("aliq_pis_cofins")),
                            Py.num(e.get("aliq_simples")), e.get("nome"));
                }
                con.commit();
            });
            return Py.map("ok", true);
        }
        if (head.equals("categorias")) {
            try {
                if (method.equals("POST")) Categorias.criarSub(con, body.get("nome"), body.get("codigo"));
                else if (method.equals("PUT") && p.n() > 1) Categorias.editarSub(con, p.parte(1), body);
                else if (method.equals("DELETE") && p.n() > 1) Categorias.excluirSub(con, p.parte(1));
            } catch (IllegalArgumentException e) {
                throw new ApiError(e.getMessage());
            }
            return Categorias.listarSub(con);
        }
        // depara
        if (method.equals("POST")) {
            Db.comTrava(() -> {
                con.execute("INSERT INTO depara_extrato (palavra, categoria) VALUES (?,?)", Py.s(body.get("palavra")).strip(), body.get("categoria"));
                con.commit();
            });
        } else if (method.equals("DELETE") && p.n() > 1) {
            Db.comTrava(() -> {
                con.execute("DELETE FROM depara_extrato WHERE id=?", ApiError.idDaRota(p.parte(1)));
                con.commit();
            });
        }
        return Row.dicts(con.execute("SELECT * FROM depara_extrato ORDER BY id").fetchall());
    }

    // ------------------------------------------------------------------ /api/custos/preparar-mes
    public static Object prepararMes(Pedido p) {
        Conexao con = p.con();
        try {
            if (p.method().equals("GET")) {
                return ModeloMes.gerarMes(con, (int) Py.toInt(p.q().get("ano")), (int) Py.toInt(p.q().get("mes")), true);
            }
            Map<String, Object> body = p.corpo();
            ModeloMes.backup.accept(con, "antes_abrir_mes");
            return ModeloMes.gerarMes(con, (int) Py.toInt(body.get("ano")), (int) Py.toInt(body.get("mes")), false);
        } catch (IllegalArgumentException | java.time.DateTimeException e) {
            throw new ApiError("Informe ano e mês.");
        }
    }
}
