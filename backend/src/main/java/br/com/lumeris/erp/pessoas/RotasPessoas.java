package br.com.lumeris.erp.pessoas;

import br.com.lumeris.erp.base.ApiError;
import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.web.Pedido;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;

/** server_rotas._rota_pessoas, _rota_rescisoes e _rota_rh: mesmas rotas, mesma ordem, mesmas mensagens. */
public final class RotasPessoas {
    private RotasPessoas() {}

    /** /api/pessoas/*: funcionários, feriados, presença, folha, rateio, contabilidade, escala, rescisões. */
    public static Object pessoas(Pedido pd) {
        Conexao con = pd.con();
        String method = pd.method();
        Map<String, Object> body = pd.corpo();
        Map<String, String> q = pd.q();
        String sub = pd.parte(1);
        String rid = pd.n() > 2 ? pd.parte(2) : null;
        Object ano = Py.or(q.get("ano"), body.get("ano")), mes = Py.or(q.get("mes"), body.get("mes"));
        switch (sub) {
            case "funcionarios" -> {
                if (method.equals("POST")) return Py.map("id", PessoasCadastro.salvarFuncionario(con, body, null));
                if (method.equals("PUT") && rid != null) PessoasCadastro.salvarFuncionario(con, body, ApiError.idDaRota(rid, "Funcionário não encontrado."));
                else if (method.equals("DELETE") && rid != null) PessoasCadastro.excluirFuncionario(con, ApiError.idDaRota(rid, "Funcionário não encontrado."));
                return PessoasCadastro.funcionarios(con);
            }
            case "feriados" -> {
                if (method.equals("POST")) PessoasCadastro.salvarFeriado(con, body);
                else if (method.equals("DELETE") && rid != null) PessoasCadastro.excluirFeriado(con, rid);
                return PessoasCadastro.feriados(con, q.get("ano"));
            }
            case "presenca" -> {
                if (method.equals("PUT")) PessoasPresenca.marcar(con, Py.asList(Py.or(body.get("marcacoes"), List.of())));
                return PessoasPresenca.grade(con, ano, mes);
            }
            case "folha" -> {
                if ("ajuste".equals(rid) && method.equals("PUT")) {
                    PessoasFolha.salvarAjuste(con, ano, mes, body.get("func_id"), body.get("campo"), body.get("valor"));
                } else if ("ferias".equals(rid) && method.equals("PUT")) {
                    PessoasFerias.salvarAjuste(con, body.get("id"), body.get("campo"), body.get("valor"));
                    return Py.map("ok", true);
                } else if ("gerar".equals(rid) && method.equals("POST")) {
                    return PessoasContas.gerarContas(con, ano, mes, body.get("refs"), Py.truthy(body.get("simular")));
                }
                return PessoasFolha.folhaPublica(con, ano, mes);
            }
            case "rateio" -> {
                return PessoasFolha.rateio(con, ano, mes);
            }
            case "bonus" -> {
                return Ganchos.bonus.rota(pd);
            }
            case "contabil", "holerite" -> {
                if (sub.equals("holerite")) {
                    return FolhaContabil.holerite(con, ApiError.idDaRota(q.get("func_id"), "Funcionário não encontrado."), ano, mes,
                            Py.truthy(q.get("calculo")) ? q.get("calculo") : "mensal");
                }
                if ("importar".equals(rid) && method.equals("POST")) {
                    return FolhaContabil.importar(con, body.get("paginas"), body.get("arquivo"), body.get("vinculos"));
                }
                if (method.equals("DELETE")) FolhaContabil.excluir(con, q.get("empresa"), q.get("competencia"), q.get("calculo"));
                return FolhaContabil.importados(con);
            }
            case "alocar" -> {
                if (method.equals("POST")) return PessoasPresenca.alocar(con, body);
            }
            case "escala" -> {
                if (method.equals("POST")) PessoasPresenca.salvarEscala(con, body);
                else if (method.equals("DELETE") && rid != null) PessoasPresenca.excluirEscala(con, ApiError.idDaRota(rid, "Escala não encontrada."));
                return PessoasPresenca.escalaLista(con, null, null);
            }
            case "confirmar" -> {
                if (method.equals("POST")) return PessoasPresenca.confirmarPrevistos(con, body.get("de"), body.get("ate"), null);
            }
            case "terceiros", "prestadoras" -> {
                return Ganchos.terceiros.rota(pd);
            }
            case "rescisoes" -> {
                try {
                    return rescisoes(pd);
                } catch (PessoasRescisao.NaoEncontrada e) {
                    throw new ApiError(e.getMessage(), 404);
                }
            }
            default -> {
            }
        }
        throw new ApiError("Rota de Pessoas não encontrada.", 404);
    }

    static Object rescisoes(Pedido pd) {
        Conexao con = pd.con();
        String method = pd.method();
        String rid = pd.n() > 2 ? pd.parte(2) : null, acao = pd.n() > 3 ? pd.parte(3) : null;
        if (pd.n() > 4) throw new ApiError("Rota não encontrada.", 404);
        Map<String, Object> body = pd.corpo();
        if (rid == null) {
            if (method.equals("GET")) return PessoasRescisao.rescisoes(con);
            if (method.equals("POST")) return PessoasRescisao.salvar(con, body, null);
        } else if (rid.equals("calcular") && acao == null && method.equals("POST")) {
            return PessoasRescisao.calcular(con, body, null);
        } else if (PessoasBase.digitos(rid)) {
            if (acao == null && method.equals("GET")) return PessoasRescisao.detalhe(con, rid);
            if (acao == null && method.equals("PUT")) return PessoasRescisao.salvar(con, body, Py.toInt(rid));
            if (acao == null && method.equals("DELETE")) {
                PessoasRescisao.excluir(con, rid);
                return Py.map("ok", true);
            }
            if ("confirmar".equals(acao) && method.equals("POST")) return PessoasRescisao.confirmar(con, rid);
            if ("desfazer".equals(acao) && method.equals("POST")) return PessoasRescisao.desfazer(con, rid);
        }
        throw new ApiError("Rota não encontrada.", 404);
    }

    /** /api/rh/*: documentos e vencimentos, férias, EPI, indicadores, admissão, banco de horas, avaliações, clima e alertas. */
    public static Object rh(Pedido pd) {
        Conexao con = pd.con();
        String method = pd.method();
        Map<String, Object> body = pd.corpo();
        Map<String, String> q = pd.q();
        String sub = pd.n() > 1 ? pd.parte(1) : "alertas";
        String a2 = pd.n() > 2 ? pd.parte(2) : null, a3 = pd.n() > 3 ? pd.parte(3) : null;
        Long rid = a2 != null && PessoasBase.digitos(a2) ? ApiError.idDaRota(a2, "Registro não encontrado.") : null;
        switch (sub) {
            case "alertas":
                return Rh.alertas(con, null);
            case "documentos":
                if (rid != null && "arquivo".equals(a3)) return Rh.arquivoDocumento(con, rid);
                if (method.equals("POST")) return Py.map("id", Rh.salvarDocumento(con, body, null));
                if (method.equals("PUT") && rid != null) Rh.salvarDocumento(con, body, rid);
                else if (method.equals("DELETE") && rid != null) Rh.excluirDocumento(con, rid);
                return Rh.documentos(con, q.get("func_id"), null);
            case "vencimentos":
                return Rh.vencimentos(con, null);
            case "ferias":
                if (method.equals("POST")) return Rh.salvarFerias(con, body, null, null);
                if (method.equals("PUT") && rid != null) return Rh.salvarFerias(con, body, rid, null);
                if (method.equals("DELETE") && rid != null) Rh.excluirFerias(con, rid);
                return Rh.ferias(con, null);
            case "epi":
                if ("itens".equals(a2)) {
                    if (method.equals("PUT") && a3 != null && PessoasBase.digitos(a3)) Rh.salvarCaItem(con, Long.parseLong(a3), body);
                    return Rh.epiItens(con);
                }
                if ("alertas".equals(a2)) return Rh.epiAlertas(con, null);
                if (method.equals("POST")) return Rh.salvarEpi(con, body, null);
                if (method.equals("PUT") && rid != null) return Rh.salvarEpi(con, body, rid);
                if (method.equals("DELETE") && rid != null) {
                    Rh.excluirEpi(con, rid);
                    return Py.map("ok", true);
                }
                return Rh.epiFicha(con, q.get("func_id"), null);
            case "indicadores": {
                LocalDate h = LocalDate.now();
                return Rh.indicadores(con, Py.or(q.get("ano"), (long) h.getYear()), Py.or(q.get("mes"), (long) h.getMonthValue()), null);
            }
            case "checklist":
                if (method.equals("PUT")) Rh.marcarChecklist(con, body);
                return Rh.checklist(con, q.get("func_id"), null);
            case "ficha-admissao":
                return Rh.fichaAdmissao(con, q.get("func_id"), q.get("tipo"), q.get("empresa"));
            case "banco-horas":
                if (method.equals("POST")) return Py.map("id", Rh.lancarBanco(con, body));
                if (method.equals("DELETE") && rid != null) Rh.excluirBanco(con, rid);
                return Rh.bancoHoras(con, null);
            case "avaliacoes":
                if (method.equals("POST")) return Rh.salvarAvaliacao(con, body, null);
                if (method.equals("PUT") && rid != null) return Rh.salvarAvaliacao(con, body, rid);
                if (method.equals("DELETE") && rid != null) Rh.excluirAvaliacao(con, rid);
                return Rh.avaliacoes(con, q.get("func_id"));
            case "clima":
                if (rid != null && "responder".equals(a3) && method.equals("POST")) {
                    Rh.responder(con, rid, body);
                    return Py.map("ok", true);
                }
                if (method.equals("POST")) return Py.map("id", Rh.salvarPesquisa(con, body, null));
                if (method.equals("PUT") && rid != null) Rh.salvarPesquisa(con, body, rid);
                else if (method.equals("DELETE") && rid != null) Rh.excluirPesquisa(con, rid);
                return Rh.clima(con);
            default:
                throw new ApiError("Rota do RH não encontrada.", 404);
        }
    }
}
