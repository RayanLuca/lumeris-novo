package br.com.lumeris.erp.web;

import br.com.lumeris.erp.base.ApiError;
import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Config;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.DbErro;
import br.com.lumeris.erp.base.Json;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Trilha;
import br.com.lumeris.erp.base.Versao;
import br.com.lumeris.erp.seguranca.Acesso;
import br.com.lumeris.erp.seguranca.AcessoUsuarios;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Porta de entrada de /api/** (Handler._dispatch do Financeiro): confere host/origem, sessão e permissão, ignora envio
 * repetido, chama Rotas.route e filtra a resposta (segredos, caminhos do disco, o que o usuário não pode ver).
 */
@RestController
public class ApiController {
    private static final Logger LOG = LoggerFactory.getLogger(ApiController.class);

    static final int MAX_BODY = 80 * 1024 * 1024, MAX_BODY_JSON = 25 * 1024 * 1024, MAX_BODY_WEBHOOK = 2 * 1024 * 1024;
    static final List<String> ROTAS_ARQUIVO = List.of("/api/importar/", "/api/banco/contas/", "/api/fiscal/recebidas/importar",
            "/api/fiscal/notas/importar", "/api/fiscal/config", "/api/estoque/nf/", "/api/rh/documentos");
    public static final String CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; "
            + "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' blob: data:; "
            + "media-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";
    public static final Map<String, String> CABECALHOS_SEGURANCA = Map.of("X-Frame-Options", "DENY", "Content-Security-Policy", CSP,
            "X-Content-Type-Options", "nosniff", "Referrer-Policy", "no-referrer");
    static final List<String> PROXY_HEADERS = List.of("X-Forwarded-For", "X-Forwarded-Host", "X-Forwarded-Proto", "Forwarded", "X-Real-IP",
            "CF-Connecting-IP", "True-Client-IP", "X-Original-Forwarded-For", "Via");
    static final Pattern WEBHOOK_RE = Pattern.compile("^/api/fiscal/webhook/(nfse|nfe|recebimento)/?$");
    static final int ENVIO_JANELA = 10;
    static final List<String> ENVIO_ISENTOS = List.of("login", "logout", "fiscal/validar", "estoque/nf/ler", "backup", "importar",
            "contas/baixar", "contas/baixar-lote", "fiscal/recebidas/distribuir", "fiscal/config/testar", "estoque/nf/fila");
    static final List<String> SEGREDOS = List.of("webhook_segredo");
    static final List<String> CAMPOS_CAMINHO = List.of("xml_path", "pdf_path", "pfx_path");
    static final Pattern CAMINHO_DISCO = Pattern.compile("^([A-Za-z]:[\\\\/]|\\\\\\\\|/(Users|home|mnt|var|srv|opt)/)");
    static final DateTimeFormatter ISO_MS = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS");

    /** fiscal.registrar_webhook(con, servico, segredo, bruto, cabeçalhos): ligado pelo bloco Fiscal. */
    public interface Webhook {
        Object registrar(Conexao con, String servico, String segredo, byte[] bruto, Map<String, String> cabecalhos);
    }

    public static volatile Webhook webhook = (con, s, seg, b, h) -> {
        throw new IllegalArgumentException("Aviso não aceito.");
    };

    // ------------------------------------------------------------------ util
    static class Resposta {
        int status = 200;
        byte[] corpo;
        String tipo = "application/json; charset=utf-8";
        Map<String, String> extra = new LinkedHashMap<>();

        static Resposta json(Object o, int status) {
            Resposta r = new Resposta();
            r.status = status;
            r.corpo = Json.dumps(o, false, false).getBytes(StandardCharsets.UTF_8);
            return r;
        }
    }

    static String registrarErro(Throwable e, boolean detalhe) {
        byte[] b = new byte[3];
        new SecureRandom().nextBytes(b);
        String cod = HexFormat.of().formatHex(b).toUpperCase();
        if (detalhe) LOG.error("[erro {}] {}: {}", cod, e.getClass().getSimpleName(), e.getMessage(), e);
        else LOG.error("[erro {}] {}: {}", cod, e.getClass().getSimpleName(), e.getMessage());
        return cod;
    }

    String cookie(HttpServletRequest req, String valor, long idade) {
        String seguro = req.isSecure() ? "; Secure" : "";
        return Acesso.COOKIE + "=" + valor + "; HttpOnly; SameSite=Strict; Path=/; Max-Age=" + idade + seguro;
    }

    static boolean porProxy(HttpServletRequest req) {
        for (String h : PROXY_HEADERS) if (req.getHeader(h) != null && !req.getHeader(h).isEmpty()) return true;
        return false;
    }

    static boolean local(HttpServletRequest req) {
        return Acesso.LOCAIS.contains(req.getRemoteAddr()) && !porProxy(req);
    }

    static boolean hostOk(HttpServletRequest req) {
        String h = Py.s(req.getHeader("Host"));
        int i = h.lastIndexOf(':');
        if (i >= 0 && !h.endsWith("]")) h = h.substring(0, i);
        String host = h.replace("[", "").replace("]", "").toLowerCase();
        Set<String> nomes = new LinkedHashSet<>(List.of("localhost", "127.0.0.1", "::1"));
        boolean rede = Acesso.redeAtiva();
        if (rede) {
            nomes.addAll(Acesso.ipsLocais());
            nomes.addAll(Acesso.hostsServidor());
        }
        if (!nomes.contains(host)) return false;
        if (!local(req) && !rede) return false;
        String origin = req.getHeader("Origin");
        if (origin != null && !origin.isEmpty()) {
            String o;
            try {
                o = Py.s(URI.create(origin).getHost()).replace("[", "").replace("]", "").toLowerCase();
            } catch (RuntimeException e) {
                o = "";
            }
            if (!o.equals(host) && !(local(req) && Set.of("localhost", "127.0.0.1", "::1").contains(o)) && !(rede && Acesso.hostsServidor().contains(o))) return false;
        }
        return true;
    }

    static byte[] bruto(HttpServletRequest req, int limite) throws IOException {
        long n = req.getContentLengthLong();
        if (n > limite) throw new ApiError("Arquivo grande demais.", 413);
        if (n <= 0) return new byte[0];
        try (InputStream in = req.getInputStream()) {
            return in.readNBytes((int) n);
        }
    }

    static Map<String, String> query(HttpServletRequest req) {
        Map<String, String> q = new LinkedHashMap<>();
        String qs = req.getQueryString();
        if (qs == null || qs.isEmpty()) return q;
        for (String par : qs.split("&")) {
            if (par.isEmpty()) continue;
            int i = par.indexOf('=');
            if (i < 0) continue;                         // parse_qs ignora "chave" sem "="… e valor vazio também
            String v = URLDecoder.decode(par.substring(i + 1), StandardCharsets.UTF_8);
            if (v.isEmpty()) continue;
            q.put(URLDecoder.decode(par.substring(0, i), StandardCharsets.UTF_8), v);   // o último vence
        }
        return q;
    }

    static boolean envioIsento(String sub) {
        for (String p : ENVIO_ISENTOS) if (sub.equals(p) || sub.startsWith(p + "/")) return true;
        // corrigido: respostas iguais da pesquisa de clima anônima (vários funcionários no mesmo aparelho) não são envio repetido
        if (sub.startsWith("rh/clima/") && sub.endsWith("/responder")) return true;
        return sub.startsWith("banco/contas/") && sub.endsWith("/importar");
    }

    static boolean registrarEnvio(Conexao con, String chave, String rota) {
        LocalDateTime agora = LocalDateTime.now();
        return Db.comTrava(() -> {
            if (con.inTransaction()) con.commit();
            long n = con.execute("INSERT INTO envios (chave, rota, criado) VALUES (?,?,?) ON CONFLICT(chave) DO UPDATE SET criado=excluded.criado "
                    + "WHERE envios.criado < ?", chave, rota, agora.format(ISO_MS), agora.minusSeconds(ENVIO_JANELA).format(ISO_MS)).rowcount;
            con.execute("DELETE FROM envios WHERE criado < ?", agora.minusDays(1).format(ISO_MS));
            con.commit();
            return n == 1;
        });
    }

    static void esquecerEnvio(Conexao con, String chave) {
        try {
            Db.comTrava(() -> {
                con.rollback();
                con.execute("DELETE FROM envios WHERE chave=?", chave);
                con.commit();
            });
        } catch (DbErro ignored) {
            // nada
        }
    }

    static Object mascararSegredos(Object res) {
        if (res instanceof Map<?, ?> m) {
            Map<String, Object> out = new LinkedHashMap<>();
            for (Map.Entry<?, ?> e : m.entrySet()) {
                String k = Py.str(e.getKey());
                Object v = e.getValue();
                if (SEGREDOS.contains(k) && Py.truthy(v)) {
                    String s = Py.str(v);
                    out.put(k, "••••" + (s.length() > 4 ? s.substring(s.length() - 4) : s));
                } else out.put(k, mascararSegredos(v));
            }
            return out;
        }
        if (res instanceof List<?> l) {
            List<Object> out = new ArrayList<>();
            for (Object x : l) out.add(mascararSegredos(x));
            return out;
        }
        return res;
    }

    static Object semCaminhos(Object res) {
        if (res instanceof Map<?, ?> m) {
            Map<String, Object> out = new LinkedHashMap<>();
            for (Map.Entry<?, ?> e : m.entrySet()) {
                String k = Py.str(e.getKey());
                Object v = e.getValue();
                if (CAMPOS_CAMINHO.contains(k)) out.put(k, Py.truthy(v));
                else if (k.equals("arquivo") && v instanceof String s && CAMINHO_DISCO.matcher(s).find()) {
                    String[] ps = s.split("[\\\\/]", -1);
                    out.put(k, ps[ps.length - 1]);
                } else out.put(k, semCaminhos(v));
            }
            return out;
        }
        if (res instanceof List<?> l) {
            List<Object> out = new ArrayList<>();
            for (Object x : l) out.add(semCaminhos(x));
            return out;
        }
        return res;
    }

    static boolean modoDev(boolean local) {
        return local && Config.modoDesenvolvimento() && !Acesso.redeAtiva();
    }

    static Map<String, Object> sessaoTela(String papel, Map<String, Object> u, boolean local, boolean criarAdmin) {
        Map<String, Object> r = Py.map("papel", papel, "local", local, "criar_admin", criarAdmin);
        if (u != null) {
            r.put("usuario", Py.map("nome", u.get("nome"), "usuario", u.get("usuario"), "tipo", u.get("tipo"), "abas", u.get("abas"),
                    "abas_ver", Py.or(u.get("abas_ver"), List.of()), "funcoes", Py.or(u.get("funcoes"), List.of()),
                    "nivel", AcessoUsuarios.nivel(u), "trocar_senha", Py.truthy(u.get("trocar_senha"))));
        }
        return r;
    }

    @SuppressWarnings("unchecked")
    static boolean usuarioPode(Map<String, Object> u, String method, String sub, Object body, Conexao con) {
        if ("master".equals(u.get("tipo"))) {
            return Acesso.masterPode(method, sub) || sub.equals("acesso/usuarios") || sub.equals("acesso/perfis")
                    || sub.startsWith("acesso/usuarios/") || sub.startsWith("acesso/perfis/");
        }
        return AcessoUsuarios.podeOperacional((List<String>) u.get("abas"), method, sub, body, con, (List<String>) u.get("abas_ver"));
    }

    static void esperar(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    // ------------------------------------------------------------------ despacho
    @RequestMapping("/api/**")
    public void api(HttpServletRequest req, HttpServletResponse resp) throws IOException {
        Resposta r;
        try {
            r = despachar(req);
        } catch (ApiError e) {
            r = Resposta.json(Py.map("erro", e.getMessage()), e.status);
        } catch (DbErro.Integridade e) {
            String cod = registrarErro(e, false);
            r = Resposta.json(Py.map("erro", "Registro duplicado ou inválido: já existe um igual ou falta um campo obrigatório (código " + cod + ")."), 409);
        } catch (Json.Invalido e) {
            r = Resposta.json(Py.map("erro", "Dados inválidos."), 400);
        } catch (Exception e) {
            String cod = registrarErro(e, true);
            r = Resposta.json(Py.map("erro", "Erro interno (código " + cod + "). Os detalhes ficaram no registro do sistema."), 500);
        }
        resp.setStatus(r.status);
        resp.setContentType(r.tipo);
        resp.setContentLength(r.corpo.length);
        resp.setHeader("Cache-Control", "no-store");
        CABECALHOS_SEGURANCA.forEach(resp::setHeader);
        r.extra.forEach(resp::setHeader);
        resp.getOutputStream().write(r.corpo);
    }

    @SuppressWarnings("unchecked")
    Resposta despachar(HttpServletRequest req) throws IOException {
        String method = req.getMethod();
        String caminho = URLDecoder.decode(req.getRequestURI().replace("+", "%2B"), StandardCharsets.UTF_8);
        Matcher wh = WEBHOOK_RE.matcher(caminho);
        if (method.equals("POST") && wh.matches()) return webhook(req, wh.group(1), bruto(req, MAX_BODY_WEBHOOK));
        int limite = ROTAS_ARQUIVO.stream().anyMatch(caminho::startsWith) ? MAX_BODY : MAX_BODY_JSON;
        Object body = new LinkedHashMap<>();
        if (method.equals("POST") || method.equals("PUT")) {
            byte[] raw = bruto(req, limite);
            if (raw.length > 0) body = Json.lerEstrito(new String(raw, StandardCharsets.UTF_8));
        }
        if (Acesso.LOCAIS.contains(req.getRemoteAddr()) && porProxy(req)) {
            return Resposta.json(Py.map("erro", "Acesso pela internet bloqueado: só o aviso (webhook) dos provedores fiscais é aceito."), 403);
        }
        if (!hostOk(req)) {
            Resposta r = new Resposta();
            r.status = 403;
            r.corpo = "Acesso negado".getBytes(StandardCharsets.UTF_8);
            return r;
        }
        Map<String, String> q = query(req);
        String sfs = req.getHeader("Sec-Fetch-Site");
        if (!Set.of("same-origin", "none").contains(sfs == null || sfs.isEmpty() ? "same-origin" : sfs)) {
            throw new ApiError("Requisição não autorizada.", 403);
        }
        if (!method.equals("GET") && !"1".equals(req.getHeader("X-Lumeris"))) throw new ApiError("Requisição não autorizada.", 403);
        String ip = req.getRemoteAddr();
        Object res;
        try (Conexao con = Db.connect()) {
            String sub = caminho.substring(5).replaceAll("^/+|/+$", "");
            boolean local = local(req);
            if (sub.equals("login") && method.equals("POST")) return login(req, con, Py.asMap(body), local);
            if (sub.startsWith("acesso/admin/") && method.equals("POST")) {
                if (!local || AcessoUsuarios.adminConfigurado(con)) {
                    throw new ApiError("O administrador só é configurado na tela do próprio servidor, quando ainda não existe.", 403);
                }
                return configurarAdmin(req, con, sub, Py.asMap(body));
            }
            Map<String, Object> s = Acesso.sessao(con, req.getHeader("Cookie"));
            String papel = s != null ? Py.s(s.get("papel")) : null;
            Map<String, Object> usuario = null;
            if (!"usuario".equals(papel)) papel = null;
            else {
                usuario = AcessoUsuarios.usuarioValido(con, s.get("usuario_id"));
                if (usuario == null) papel = null;
                else if ("admin".equals(usuario.get("tipo"))) papel = "admin";
            }
            if (sub.equals("sessao")) {
                return Resposta.json(sessaoTela(papel, usuario, local, local && papel == null && !AcessoUsuarios.adminConfigurado(con)), 200);
            }
            if (sub.equals("logout")) {
                Acesso.logout(con, req.getHeader("Cookie"));
                Resposta r = Resposta.json(Py.map("ok", true), 200);
                r.extra.put("Set-Cookie", cookie(req, "", 0));
                return r;
            }
            if (papel == null) {
                if (sub.equals("ping") && method.equals("GET")) {
                    Map<String, Object> m = Py.map("ok", true, "app", "lumeris-financeiro");
                    if (local) m.put("versao", Versao.VERSAO);
                    return Resposta.json(m, 200);
                }
                throw new ApiError("Entre com o seu usuário e senha para continuar.", 401);
            }
            if (sub.equals("acesso/minha-senha") && method.equals("POST")) return minhaSenha(con, usuario, Py.asMap(body), Py.s(s.get("token_hash")), ip);
            if (Py.truthy(usuario.get("trocar_senha")) && !sub.equals("ping") && !sub.equals("meta")) {
                throw new ApiError("Troque a senha provisória antes de continuar.", 403);
            }
            if (!papel.equals("admin") && !usuarioPode(usuario, method, sub, body, con)) {
                if ("operacional".equals(usuario.get("tipo")) && Py.truthy(usuario.get("abas_ver"))
                        && AcessoUsuarios.podeOperacional((List<String>) usuario.get("abas"), method, sub, body, con, null)) {
                    throw new ApiError("O seu acesso a esta tela é só para ver: peça a quem libera os acessos para mudar.", 403);
                }
                throw new ApiError("Acesso restrito: esta tela não foi liberada para o seu usuário.", 403);
            }
            if ("operacional".equals(usuario.get("tipo")) && !AcessoUsuarios.projetoDreOk((List<String>) usuario.get("abas"), sub, q)) {
                throw new ApiError("Acesso restrito: esta tela não foi liberada para o seu usuário.", 403);
            }
            String quemRotulo = AcessoUsuarios.rotulo(usuario);
            String papelRota = AcessoUsuarios.papelRotas(usuario);
            String chaveEnvio = null;
            if (method.equals("POST") && !envioIsento(sub)) {
                chaveEnvio = sha256(ip + "|" + quemRotulo + "|" + sub + "|" + Json.dumps(body, false, true));
                if (!registrarEnvio(con, chaveEnvio, sub)) {
                    throw new ApiError("Este envio é igual a outro feito há poucos segundos e foi ignorado para não gravar em dobro. "
                            + "Se foi de propósito, aguarde alguns segundos e envie de novo.", 409);
                }
            }
            Trilha.QUEM.set(new Trilha.Quem(quemRotulo, ip));
            Trilha.AUTOR.set(Py.s(usuario.get("nome")));
            Trilha.USUARIO.set(AcessoUsuarios.contexto(con, usuario));
            try {
                res = Rotas.route(method, caminho.substring(5), q, body, con, papelRota);
            } catch (RuntimeException e) {
                if (chaveEnvio != null) esquecerEnvio(con, chaveEnvio);
                throw e;
            } finally {
                Trilha.USUARIO.remove();
                Trilha.AUTOR.remove();
                Trilha.QUEM.remove();
            }
            if (!papel.equals("admin")) res = mascararSegredos(res);
            if (!(res instanceof Arquivo)) res = semCaminhos(res);
            res = AcessoUsuarios.filtrarResposta(usuario, sub, res);
            if (con.inTransaction()) con.rollback();         // o Python fecha sem gravar o que ficou pendente
        }
        if (res instanceof Arquivo a) {
            Resposta r = new Resposta();
            r.corpo = a.dados();
            r.tipo = a.tipo();
            r.extra.put("Content-Disposition", "attachment; filename*=UTF-8''" + URLEncoder.encode(a.nome(), StandardCharsets.UTF_8).replace("+", "%20"));
            return r;
        }
        return Resposta.json(res, 200);
    }

    static String sha256(String s) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    Resposta login(HttpServletRequest req, Conexao con, Map<String, Object> body, boolean local) {
        String ip = req.getRemoteAddr();
        int espera = Acesso.bloqueio(ip);
        if (espera > 0) throw new ApiError("Muitas tentativas erradas. Tente de novo em " + Math.max((espera + 59) / 60, 1) + " minuto(s).", 429);
        if (Py.s(body.get("usuario")).strip().isEmpty()) {
            throw new ApiError("Informe o seu usuário. A senha geral foi desligada: peça o seu login ao administrador ou ao master.", 401);
        }
        AcessoUsuarios.Entrada ok;
        try {
            ok = AcessoUsuarios.login(con, body.get("usuario"), body.get("senha"), ip, body.get("codigo"), local, modoDev(local));
        } catch (AcessoUsuarios.Bloqueado e) {
            Acesso.registrarErro(ip);
            throw new ApiError(e.getMessage(), 403);
        }
        if (ok != null && ok.precisaCodigo()) return Resposta.json(Py.map("precisa_codigo", true), 200);
        if (ok == null) {
            Acesso.registrarErro(ip);
            esperar(1000);
            throw new ApiError(Py.truthy(body.get("codigo")) ? "Usuário, senha ou código incorretos." : "Usuário ou senha incorretos.", 401);
        }
        Acesso.registrarAcerto(ip);
        Resposta r = Resposta.json(Py.map("ok", true, "papel", "usuario"), 200);
        r.extra.put("Set-Cookie", cookie(req, ok.token(), Acesso.DIAS_SESSAO * 86400L));
        return r;
    }

    Resposta configurarAdmin(HttpServletRequest req, Conexao con, String sub, Map<String, Object> body) {
        String ip = req.getRemoteAddr();
        try {
            if (sub.equals("acesso/admin/iniciar") && modoDev(true)) {
                AcessoUsuarios.Entrada e = AcessoUsuarios.configurarAdminSemCelular(con, body, ip);
                Resposta r = Resposta.json(Py.map("ok", true, "pronto", true), 200);
                r.extra.put("Set-Cookie", cookie(req, e.token(), Acesso.DIAS_SESSAO * 86400L));
                return r;
            }
            if (sub.equals("acesso/admin/iniciar")) return Resposta.json(AcessoUsuarios.iniciarAdmin(con, body), 200);
            if (sub.equals("acesso/admin/confirmar")) {
                AcessoUsuarios.Entrada e = AcessoUsuarios.confirmarAdmin(con, body, ip);
                Resposta r = Resposta.json(Py.map("ok", true), 200);
                r.extra.put("Set-Cookie", cookie(req, e.token(), Acesso.DIAS_SESSAO * 86400L));
                return r;
            }
        } catch (SecurityException e) {
            throw new ApiError(e.getMessage(), 403);
        } catch (IllegalArgumentException e) {
            esperar(500);
            throw new ApiError(e.getMessage());
        }
        throw new ApiError("Rota não encontrada.", 404);
    }

    Resposta minhaSenha(Conexao con, Map<String, Object> u, Map<String, Object> body, String tokenHash, String ip) {
        Trilha.QUEM.set(new Trilha.Quem(AcessoUsuarios.rotulo(u), ip));
        try {
            return Resposta.json(AcessoUsuarios.trocarSenha(con, u.get("id"), body.get("atual"), body.get("nova"), tokenHash), 200);
        } catch (IllegalArgumentException e) {
            esperar(1000);
            throw new ApiError(e.getMessage());
        } finally {
            Trilha.QUEM.remove();
        }
    }

    Resposta webhook(HttpServletRequest req, String servico, byte[] bruto) {
        Map<String, String> q = query(req);
        Map<String, String> cab = new LinkedHashMap<>();
        for (String h : java.util.Collections.list(req.getHeaderNames())) cab.put(h, req.getHeader(h));
        try (Conexao con = Db.connect()) {
            String seg = req.getHeader("X-Lumeris-Segredo");
            if (seg == null || seg.isEmpty()) seg = q.get("s");
            return Resposta.json(webhook.registrar(con, servico, seg, bruto, cab), 200);
        } catch (Json.Invalido e) {
            return Resposta.json(Py.map("erro", "Dados inválidos."), 400);
        } catch (IllegalArgumentException e) {
            return Resposta.json(Py.map("erro", e.getMessage()), 403);
        }
    }
}
