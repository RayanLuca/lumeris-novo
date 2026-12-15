package br.com.lumeris.erp.entrega;

import br.com.lumeris.erp.base.ApiError;
import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.web.Arquivo;
import br.com.lumeris.erp.web.Pedido;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;

/** Rotas /api/entrega/* (server_rotas._rota_entrega). ValueError -> 400 pelo Rotas (VALOR); PermissionError -> 403 aqui. */
public final class EntregaRotas {
    private EntregaRotas() {}

    static final Map<String, String> TIPOS = Map.of(".pdf", "application/pdf", ".png", "image/png", ".jpg", "image/jpeg", ".jpeg", "image/jpeg",
            ".webp", "image/webp");

    static byte[] ler(Path f) {
        try {
            return Files.readAllBytes(f);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    public static Object rota(Pedido p) {
        Conexao con = p.con();
        String method = p.method(), papel = p.papel() == null ? "admin" : p.papel();
        List<String> parts = p.parts();
        Map<String, Object> body = p.corpo();
        if (parts.size() == 2 && parts.get(1).equals("projetos")) return EntregaTecnica.listaProjetos(con);
        if (parts.size() == 3 && parts.get(1).equals("contato")) {
            if (method.equals("PUT")) {
                try {
                    return EntregaTecnica.salvarContato(con, parts.get(2), body, papel);
                } catch (SecurityException e) {
                    throw new ApiError(e.getMessage(), 403);
                }
            }
            return EntregaTecnica.contato(con, parts.get(2).toUpperCase());
        }
        if (parts.size() < 3 || !EntregaTecnica.TABS.containsKey(parts.get(1)) || !parts.get(2).matches("[0-9]+")) throw new ApiError("Rota não encontrada.", 404);
        String tab = parts.get(1);
        long ref = Long.parseLong(parts.get(2));
        String acao = parts.size() > 3 ? parts.get(3) : null;
        if (acao == null) {
            if (method.equals("PUT")) {
                return EntregaTecnica.salvar(con, tab, ref, Py.truthy(body.get("dados")) ? Py.asMap(body.get("dados")) : null, papel, body.get("carregado_em"));
            }
            return EntregaTecnica.obter(con, tab, ref, papel);
        }
        if (acao.equals("foto")) {
            if (method.equals("POST")) return Py.map("arquivo", EntregaTecnica.guardarFoto(con, tab, ref, Py.or(body.get("base64"), "")));
            Path f = EntregaTecnica.caminhoFoto(tab, ref, parts.size() > 4 ? parts.get(4) : "");
            return new Arquivo(ler(f), "image/jpeg", f.getFileName().toString());
        }
        if (acao.equals("pastas")) return EntregaTecnica.sugestoesPastas(con, tab, ref, p.qs("busca"), papel);
        if (acao.equals("pasta")) {
            if (method.equals("PUT")) return EntregaTecnica.escolherPasta(con, tab, ref, body.get("pasta"), papel);
            Path f = EntregaTecnica.arquivoDaPasta(con, tab, ref, p.qs("caminho"), papel);
            return new Arquivo(ler(f), TIPOS.getOrDefault(EntregaTecnica.ext(f.getFileName().toString()), "application/octet-stream"), f.getFileName().toString());
        }
        if (acao.equals("planilha") && method.equals("POST")) {
            return EntregaTecnica.lerPlanilhaMateriais(EntregaTecnica.arquivoDaPasta(con, tab, ref, Py.or(body.get("caminho"), ""), papel));
        }
        if (acao.equals("pdf")) {
            if (method.equals("POST")) {
                EntregaTecnica.Gerado g = EntregaTecnica.gerar(con, tab, ref, papel);
                return new Arquivo(g.pdf(), "application/pdf", g.nome());
            }
            Object[] s = EntregaTecnica.pdfSalvo(con, tab, ref);
            return new Arquivo((byte[]) s[0], "application/pdf", (String) s[1]);
        }
        if (acao.equals("reabrir") && method.equals("POST")) {
            try {
                return EntregaTecnica.reabrir(con, tab, ref, body.get("motivo"), papel);
            } catch (SecurityException e) {
                throw new ApiError(e.getMessage(), 403);
            }
        }
        if (acao.equals("ppt") && method.equals("GET")) {
            Object[] s;
            try {
                s = EntregaTecnica.pptSalvo(con, tab, ref);
            } catch (IllegalArgumentException e) {
                throw new ApiError(e.getMessage(), 404);
            }
            return new Arquivo((byte[]) s[0], "application/vnd.openxmlformats-officedocument.presentationml.presentation", (String) s[1]);
        }
        throw new ApiError("Rota não encontrada.", 404);
    }
}
