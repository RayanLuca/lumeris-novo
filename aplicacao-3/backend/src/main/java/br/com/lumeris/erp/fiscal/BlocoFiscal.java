package br.com.lumeris.erp.fiscal;

import br.com.lumeris.erp.base.ApiError;
import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Params;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Segredo;
import br.com.lumeris.erp.web.ApiController;
import br.com.lumeris.erp.web.Arquivo;
import br.com.lumeris.erp.web.Pedido;
import br.com.lumeris.erp.web.Rotas;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static br.com.lumeris.erp.base.Py.map;
import static br.com.lumeris.erp.fiscal.FiscalRegras.EMPRESAS;

/** Liga o bloco Fiscal: rota /api/fiscal/* (server_rotas._rota_fiscal), adaptadores, notas por projeto (DRE) e webhook. */
public final class BlocoFiscal {
    private BlocoFiscal() {}

    public static void ligar() {
        Fiscal.registrarAdaptadores();
        Rotas.registrar("fiscal", BlocoFiscal::rota);
        Params.notasPorProjeto = Fiscal::impostosPorProjeto;
        ApiController.webhook = FiscalProvedores::registrarWebhook;
    }

    static boolean digitos(String s) {
        return s != null && !s.isEmpty() && s.chars().allMatch(Character::isDigit);
    }

    static byte[] ler(Path p) {
        try {
            return Files.readAllBytes(p);
        } catch (java.io.IOException e) {
            throw new java.io.UncheckedIOException(e);
        }
    }

    static Object rota(Pedido p) {
        String method = p.method();
        List<String> parts = p.parts();
        Conexao con = p.con();
        Map<String, String> q = p.q();
        Map<String, Object> body = p.corpo();
        String sub = parts.size() > 1 ? parts.get(1) : "painel";
        String a2 = parts.size() > 2 ? parts.get(2) : null;
        String a3 = parts.size() > 3 ? parts.get(3) : null;
        Long nid = digitos(a2) ? Long.parseLong(a2) : null;
        switch (sub) {
            case "painel":
                return Fiscal.painel(con, q.get("mes"));
            case "opcoes":
                return Fiscal.opcoes(con);
            case "tomadores": {
                if ("sem-vinculo".equals(a2)) return FiscalCadastros.projetosSemCliente(con);
                if ("vincular".equals(a2) && method.equals("POST"))
                    return FiscalCadastros.vincularProjeto(con, body.get("tab"), (long) Py.num(Py.or(body.get("ref"), 0L)), body.get("cliente_id"));
                if (nid != null && "projetos".equals(a3)) return FiscalCadastros.projetosDoCliente(con, nid);
                if (method.equals("POST")) return FiscalCadastros.salvarCliente(con, body);
                if (method.equals("DELETE") && nid != null) return FiscalCadastros.excluirCliente(con, nid);
                return FiscalCadastros.tomadores(con, p.qs("q"), Py.truthy(q.get("todos")) ? 2000 : 40);
            }
            case "sefaz-status":
                return Sefaz.statusGeral(con, null);
            case "tabelas-rtc": {
                if (Py.truthy(q.get("tipo"))) return FiscalTabelas.buscar(q.get("tipo"), p.qs("q"), 40);
                Map<String, Object> r = new LinkedHashMap<>(FiscalTabelas.info());
                r.put("calculadora", map("configurada", FiscalTabelas.ativa(), "no_ar", FiscalTabelas.noAr()));
                return r;
            }
            case "conferir-claude":            // botão "Conferir com o Claude" (agente fiscal-lumeris; só no computador principal)
                if (method.equals("POST")) return FiscalClaude.iniciar(con, body);
                return Py.truthy(q.get("job")) ? FiscalClaude.situacao(q.get("job")) : FiscalClaude.disponivel();
            case "cliente-projeto":
                return FiscalCadastros.clienteDoProjeto(con, q.get("tab"), q.get("ref"));
            default:
                break;
        }
        if (sub.equals("validar") && method.equals("POST")) return Fiscal.validar(con, body);
        if (sub.equals("inutilizar") && method.equals("POST")) return Fiscal.inutilizar(con, body.get("empresa"), body);
        if (sub.equals("apuracao")) {                      // IBS/CBS do mês por empresa (19/11/2026)
            if (method.equals("PUT")) FiscalReforma.salvarApuracao(con, body);
            return FiscalReforma.apuracaoIbsCbs(con, q.get("mes"));
        }
        if (sub.equals("simular") && method.equals("POST")) return FiscalReforma.simularProjeto(con, body);   // Lumeris x Iluminar separado x empreitada
        if (sub.equals("agenda")) return FiscalReforma.agendaReforma(con, null);                              // prazos da reforma tributária
        if (sub.equals("planilha-notas")) {
            String mes = Py.truthy(q.get("mes")) ? q.get("mes") : F.corta(LocalDate.now().toString(), 7);
            return new Arquivo(Fiscal.planilhaNotas(con, mes, F.lista("admin", "master").contains(p.papel())), Arquivo.XLSX, "Notas_fiscais_" + mes + ".xlsx");
        }
        if (sub.equals("notas") && "importar".equals(a2) && method.equals("POST")) return FiscalEmitidasImport.importarLote(con, body.get("arquivos"));
        if (sub.equals("notas")) {
            if (nid == null) {
                if (method.equals("POST")) return map("id", Fiscal.salvarNota(con, body, null));
                return Fiscal.notas(con, q);
            }
            if (a3 == null) {
                if (method.equals("PUT")) Fiscal.salvarNota(con, body, nid);
                return Fiscal.nota(con, nid);
            }
            if (method.equals("POST")) {
                switch (a3) {
                    case "emitir": return Fiscal.emitir(con, nid, Py.truthy(body.get("confirmado")));
                    case "registrar": return Fiscal.registrarEmitida(con, nid, body);
                    case "cancelar": return Fiscal.cancelar(con, nid, body.get("motivo"), Py.truthy(body.get("desmarcar_projeto")));
                    case "consultar": return Fiscal.consultar(con, nid);
                    case "duplicar": return map("id", Fiscal.duplicar(con, nid));
                    case "cce": return Fiscal.cartaCorrecao(con, nid, body.get("texto"));
                    default: break;
                }
            }
            if (a3.equals("pdf")) {
                Object[] r;
                try {
                    r = Fiscal.pdfEmitida(con, nid);
                } catch (IllegalArgumentException e) {
                    throw new ApiError(e.getMessage(), 404);
                }
                return new Arquivo((byte[]) r[0], "application/pdf", (String) r[1]);
            }
            if (a3.equals("arquivo") && parts.size() > 4) {
                Map<String, Object> n = Fiscal.nota(con, nid);
                if (parts.get(4).equals("danfe")) {
                    if (!F.existe(n.get("xml_path"))) throw new ApiError("XML autorizado não encontrado.", 404);
                    Path x = Path.of(Py.str(n.get("xml_path")));
                    String xml = new String(ler(x), StandardCharsets.UTF_8);
                    boolean canc = "cancelada".equals(n.get("status"));
                    byte[] pdf = "NFSE".equals(n.get("tipo")) ? Danfse.gerar(xml, canc) : Danfe.gerar(xml, canc);
                    return new Arquivo(pdf, "application/pdf", x.getFileName().toString().replaceFirst("\\.[^.]*$", "") + ".pdf");
                }
                Object caminho = F.lista("pdf", "xml").contains(parts.get(4)) ? n.get(parts.get(4) + "_path") : null;
                if (!F.existe(caminho)) throw new ApiError("Arquivo não encontrado.", 404);
                Path c = Path.of(Py.str(caminho));
                return new Arquivo(ler(c), parts.get(4).equals("pdf") ? "application/pdf" : "application/xml", c.getFileName().toString());
            }
            throw new ApiError("Rota fiscal não encontrada.", 404);
        }
        if (sub.equals("recebidas")) {
            if ("importar".equals(a2) && method.equals("POST")) return FiscalRecebidas.importarLote(con, body.get("arquivos"));
            if ("distribuir".equals(a2) && method.equals("POST")) return FiscalRecebidas.distribuir(con, body.get("empresa"));
            if (nid != null && "manifestar".equals(a3) && method.equals("POST"))
                FiscalRecebidas.manifestar(con, nid, body.get("tipo"), body.get("justificativa"));
            else if (nid != null && "contas".equals(a3) && method.equals("POST")) return FiscalRecebidas.gerarContas(con, nid, body.get("codigo"));
            else if (nid != null && "credito".equals(a3) && method.equals("POST"))
                return FiscalRecebidas.marcarCredito(con, nid, Py.truthy(body.get("vedado")), body.get("motivo"));
            else if (nid != null && "estoque".equals(a3) && method.equals("POST"))
                return FiscalRecebidas.enviarEstoque(con, nid, !Boolean.FALSE.equals(body.getOrDefault("enviar", true)));
            else if ("planilha".equals(a2) && method.equals("GET")) {
                String mes = Py.truthy(q.get("mes")) ? q.get("mes") : F.corta(LocalDate.now().toString(), 7);
                return new Arquivo(Fiscal.planilhaRecebidas(con, mes), Arquivo.XLSX, "Notas_recebidas_" + mes + ".xlsx");
            } else if (nid != null && "xml".equals(a3))
                return new Arquivo(FiscalRecebidas.xmlRecebida(con, nid).getBytes(StandardCharsets.UTF_8), "application/xml", "nfe_" + nid + ".xml");
            else if (nid != null && "pdf".equals(a3)) {
                Object[] r = FiscalRecebidas.pdfRecebida(con, nid);
                return new Arquivo((byte[]) r[0], "application/pdf", (String) r[1]);
            }
            return FiscalRecebidas.recebidas(con, new LinkedHashMap<>(q));
        }
        if (sub.equals("config") && F.lista("produtos", "regra", "planilha").contains(a2)) {
            if (a2.equals("produtos") && method.equals("PUT")) {
                if (a3 != null) FiscalProdutos.salvarProduto(con, F.lista(ApiError.idDaRota(a3, "Produto não encontrado.")), body, false);
                else FiscalProdutos.salvarProduto(con, Py.or(body.get("ids"), new java.util.ArrayList<>()), body, true);
            } else if (a2.equals("produtos") && method.equals("POST") && "sugestoes".equals(body.get("acao"))) {
                int n = FiscalProdutos.aplicarSugestoes(con);
                Map<String, Object> r = new LinkedHashMap<>(FiscalProdutos.produtos(con, true));
                r.put("aplicadas", (long) n);
                return r;
            } else if (a2.equals("regra") && F.lista("POST", "PUT").contains(method)) {
                FiscalProdutos.salvarRegra(con, body, a3 != null ? (Object) ApiError.idDaRota(a3, "Regra não encontrada.") : null);
            } else if (a2.equals("regra") && a3 != null && method.equals("DELETE")) {
                FiscalProdutos.excluirRegra(con, ApiError.idDaRota(a3, "Regra não encontrada."));
            } else if (a2.equals("planilha") && method.equals("GET")) {
                return new Arquivo(FiscalProdutos.planilha(con), Arquivo.XLSX, "produtos_regras_fiscais.xlsx");
            } else if (a2.equals("planilha") && method.equals("POST")) {
                Map<String, Object> imp = FiscalProdutos.importarPlanilha(con, body.get("base64"));
                Map<String, Object> r = new LinkedHashMap<>(FiscalProdutos.produtos(con, true));
                r.put("importacao", imp);
                return r;
            }
            return FiscalProdutos.produtos(con, true);
        }
        if (sub.equals("config")) {
            if ("empresa".equals(a2) && a3 != null && method.equals("PUT")) FiscalCadastros.salvarEmpresa(con, a3, body);
            else if ("certificado".equals(a2) && a3 != null && method.equals("POST"))
                FiscalCadastros.salvarCertificado(con, a3, body.get("nome"), body.get("base64"), body.get("senha"));
            else if ("certificado".equals(a2) && a3 != null && method.equals("DELETE")) FiscalCadastros.removerCertificado(con, a3);
            else if ("integracao".equals(a2) && method.equals("PUT")) FiscalCadastros.salvarIntegracao(con, body);
            else if ("testar".equals(a2) && a3 != null && method.equals("POST")) return Sefaz.testar(con, a3.toUpperCase(), null);
            else if ("produto".equals(a2) && digitos(a3) && method.equals("PUT"))
                FiscalCadastros.salvarProdutoFiscal(con, Long.parseLong(a3), body, Py.or(body.get("empresa"), "ILUMINAR"));
            else if ("operacoes".equals(a2) && a3 != null && method.equals("PUT"))
                FiscalCadastros.salvarEmpresa(con, a3, map("nfe_operacoes", Py.or(body.get("nfe_operacoes"), map())));
            else if ("modelo".equals(a2) && F.lista("POST", "PUT").contains(method))
                FiscalCadastros.salvarModelo(con, body, digitos(a3) ? (Object) Long.parseLong(a3) : null);
            else if ("modelo".equals(a2) && digitos(a3) && method.equals("DELETE")) FiscalCadastros.excluirModelo(con, Long.parseLong(a3));
            Map<String, Object> ops = new LinkedHashMap<>(), emps = new LinkedHashMap<>(), certs = new LinkedHashMap<>(), dist = new LinkedHashMap<>();
            for (String e : EMPRESAS) ops.put(e, FiscalRegras.operacoesNfe(FiscalCadastros.empresaCfg(con, e)));
            for (String e : EMPRESAS) emps.put(e, FiscalCadastros.empresaCfg(con, e));
            for (String e : EMPRESAS) certs.put(e, FiscalCadastros.certificado(con, e));
            for (String e : EMPRESAS) dist.put(e, Sefaz.estado(con, e));
            return map("modelos", FiscalCadastros.modelos(con, false), "produtos", FiscalCadastros.produtosVenda(con), "operacoes", ops, "empresas", emps,
                    "certificados", certs, "integracoes", FiscalCadastros.integracoes(con), "provedores", FiscalRegras.PROVEDORES,
                    "webhook_base", "/api/fiscal/webhook/", "segredo_disponivel", Segredo.disponivel(), "distribuicao", dist);
        }
        throw new ApiError("Rota fiscal não encontrada.", 404);
    }
}
