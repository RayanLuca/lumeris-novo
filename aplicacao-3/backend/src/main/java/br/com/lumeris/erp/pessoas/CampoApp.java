package br.com.lumeris.erp.pessoas;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Json;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.base.Segredo;
import br.com.lumeris.erp.base.Trilha;
import br.com.lumeris.erp.web.Pedido;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.text.Normalizer;
import java.time.Duration;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import java.util.concurrent.Semaphore;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.bouncycastle.crypto.generators.SCrypt;

/**
 * campo_app.py: ligação com o app de campo da entrega técnica. O ERP CHAMA o app (com a chave secreta): manda pessoas e
 * projetos abertos, baixa fotos e vídeos (SHA-256 conferido), recebe os avisos de conclusão/aceite e confirma.
 */
public final class CampoApp {
    private CampoApp() {}

    public static final int INTERVALO = 300;
    static final long MAX_VIDEO = 310L * 1024 * 1024, MAX_FOTO = 16L * 1024 * 1024;
    public static final List<String> TABS = java.util.Arrays.asList("instalacao", "manutencao");
    static final Pattern LOGIN_RE = Pattern.compile("[a-z0-9._-]{3,40}");
    private static final Semaphore SYNC = new Semaphore(1);
    private static final Object ACORDAR = new Object();
    private static volatile boolean acordado;
    private static final SecureRandom RND = new SecureRandom();
    private static final HttpClient HTTP = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(30)).followRedirects(HttpClient.Redirect.NEVER).build();

    /** _ACORDAR.set(): pessoa, senha ou projetos mudaram (Entrega técnica e Terceiros também chamam). */
    public static void acordar() {
        synchronized (ACORDAR) {
            acordado = true;
            ACORDAR.notifyAll();
        }
    }

    // ------------------------------------------------------------------ senha (scrypt$sal$hash)
    public static String hashSenha(String senha) {
        byte[] sal = new byte[16];
        RND.nextBytes(sal);
        byte[] h = SCrypt.generate(senha.getBytes(StandardCharsets.UTF_8), sal, 1 << 14, 8, 1, 32);
        return "scrypt$" + HexFormat.of().formatHex(sal) + "$" + HexFormat.of().formatHex(h);
    }

    // ------------------------------------------------------------------ configuração
    static Map<String, Object> cfg(Conexao con) {
        Row r = con.execute("SELECT * FROM campo_config WHERE id=1").fetchone();
        return r != null ? r.dict() : Py.map("id", 1L, "url", "", "chave", null, "ativo", 0L, "ultimo_sync", null, "ultimo_erro", null, "resumo", null,
                "link_equipe", null, "progresso", null);
    }

    public static Map<String, Object> configTela(Conexao con) {
        Map<String, Object> c = cfg(con);
        return Py.map("url", Py.s(c.get("url")), "link_equipe", Py.s(c.get("link_equipe")), "tem_chave", Py.truthy(c.get("chave")),
                "ativo", Py.truthy(c.get("ativo")), "ultimo_sync", c.get("ultimo_sync"), "ultimo_erro", c.get("ultimo_erro"),
                "resumo", Py.truthy(c.get("resumo")) ? Json.ler(Py.str(c.get("resumo"))) : null);
    }

    static String rstripBarra(String s) {
        int e = s.length();
        while (e > 0 && s.charAt(e - 1) == '/') e--;
        return s.substring(0, e);
    }

    /** urlparse: [scheme, host, path, query, userinfo] (null se inválida). */
    static String[] partes(String url) {
        try {
            URI u = new URI(url);
            String host = u.getHost();
            if (host == null && u.getRawAuthority() != null) {
                String a = u.getRawAuthority();
                if (a.contains("@")) a = a.substring(a.lastIndexOf('@') + 1);
                host = a.replaceAll(":\\d*$", "");
            }
            return new String[]{u.getScheme() == null ? "" : u.getScheme().toLowerCase(), host == null || host.isEmpty() ? null : host.toLowerCase(),
                    u.getRawPath() == null ? "" : u.getRawPath(), u.getRawQuery(), u.getRawUserInfo()};
        } catch (Exception e) {
            return new String[]{"", null, "", null, null};
        }
    }

    static String urlOk(Object url0) {
        String url = rstripBarra(Py.s(url0).strip());
        String[] u = partes(url);
        boolean local = "127.0.0.1".equals(u[1]) || "localhost".equals(u[1]);
        if (u[1] == null || !(u[0].equals("https") || u[0].equals("http")) || (u[0].equals("http") && !local) || !(u[2].isEmpty() || u[2].equals("/"))
                || Py.truthy(u[3]) || Py.truthy(u[4])) {
            throw new IllegalArgumentException("Endereço do app: http://127.0.0.1:8790 se o app roda neste computador, ou https://… se está num servidor.");
        }
        return url;
    }

    static String linkOk(Object link0) {
        String link = rstripBarra(Py.s(link0).strip());
        if (link.isEmpty()) return null;
        String[] u = partes(link);
        if (!u[0].equals("https") || u[1] == null || !(u[2].isEmpty() || u[2].equals("/")) || Py.truthy(u[3]) || Py.truthy(u[4]) || link.length() > 200) {
            throw new IllegalArgumentException("Link da equipe: o endereço https que abre no celular (o que aparece na janela do app e no arquivo LINK DO APP.txt).");
        }
        return link;
    }

    public static Map<String, Object> salvarConfig(Conexao con, Map<String, Object> d) {
        Map<String, Object> c = cfg(con);
        Object url = d.get("url") != null ? urlOk(d.get("url")) : c.get("url");
        Object link = d.get("link_equipe") != null ? linkOk(d.get("link_equipe")) : c.get("link_equipe");
        Object chave = c.get("chave");
        if (Py.truthy(d.get("chave"))) {
            String k = Py.str(d.get("chave")).strip();
            if (!k.matches("[A-Za-z0-9_-]{30,100}")) throw new IllegalArgumentException("Chave inválida: cole a chave que o app mostrou (python campo.py nova-chave).");
            chave = Segredo.proteger(k);
        }
        long ativo = Py.truthy(d.containsKey("ativo") ? d.get("ativo") : c.get("ativo")) ? 1 : 0;
        if (ativo == 1 && (!Py.truthy(url) || !Py.truthy(chave))) throw new IllegalArgumentException("Para ligar, informe o endereço e a chave do app.");
        Object ch = chave;
        Db.comTrava(() -> {
            con.execute("INSERT INTO campo_config (id, url, chave, ativo, link_equipe) VALUES (1,?,?,?,?) ON CONFLICT(id) DO UPDATE SET "
                    + "url=excluded.url, chave=excluded.chave, ativo=excluded.ativo, link_equipe=excluded.link_equipe", url, ch, ativo, link);
            Trilha.registrar(con, "configurar app de campo", "campo_config", "1",
                    Py.map("url", c.get("url"), "ativo", c.get("ativo"), "link_equipe", c.get("link_equipe")),
                    Py.map("url", url, "ativo", ativo, "link_equipe", link, "chave_trocada", Py.truthy(d.get("chave"))));
            con.commit();
        });
        return configTela(con);
    }

    // ------------------------------------------------------------------ pessoas de campo
    public static List<Map<String, Object>> pessoas(Conexao con) {
        Map<Object, List<Object>> acessos = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT pessoa_id, tab, ref FROM campo_acessos")) {
            acessos.computeIfAbsent(r.get("pessoa_id"), k -> new ArrayList<>()).add(r.get("tab") + ":" + r.get("ref"));
        }
        List<Map<String, Object>> out = new ArrayList<>();
        for (Row r : con.execute("SELECT p.*, f.nome AS nome_rh, f.ativo AS ativo_rh, t.ativo AS ativo_terc FROM campo_pessoas p "
                + "LEFT JOIN funcionarios f ON f.id=p.func_id LEFT JOIN terceiros t ON t.id=p.terc_id ORDER BY p.nome COLLATE NOCASE")) {
            Map<String, Object> x = r.dict();
            x.remove("senha_hash_pendente");
            x.put("senha_pendente", Py.truthy(r.get("senha_hash_pendente")));
            x.put("projetos", acessos.getOrDefault(r.get("id"), new ArrayList<>()));
            x.put("vale", Py.truthy(r.get("ativo")) && (r.get("func_id") == null || Py.truthy(r.get("ativo_rh")))
                    && (r.get("terc_id") == null || Py.truthy(r.get("ativo_terc"))));
            out.add(x);
        }
        return out;
    }

    static String loginDe(Object nome) {
        String n = Normalizer.normalize(Py.s(nome), Normalizer.Form.NFKD);
        StringBuilder b = new StringBuilder();
        for (char c : n.toCharArray()) if (c < 128) b.append(c);
        Matcher m = Pattern.compile("[a-z0-9]+").matcher(b.toString().toLowerCase());
        List<String> partes = new ArrayList<>();
        while (m.find()) partes.add(m.group());
        String s = partes.size() > 1 ? partes.get(0) + "." + partes.get(partes.size() - 1) : String.join(".", partes);
        return s.length() > 40 ? s.substring(0, 40) : s;
    }

    public static Long salvarPessoa(Conexao con, Map<String, Object> d, Long pid) {
        Object fv = d.get("func_id"), tv = d.get("terc_id");
        Long funcId = fv != null && !"".equals(fv) ? Py.toInt(fv) : null;
        Long tercId = tv != null && !"".equals(tv) && !(funcId != null && funcId != 0) ? Py.toInt(tv) : null;
        if (funcId != null && funcId == 0) funcId = null;   // int 0 é falso no Python: segue como "sem funcionário"
        String nome = String.join(" ", Py.s(d.get("nome")).strip().split("\\s+")).strip();
        String emp0 = String.join(" ", Py.s(d.get("empresa")).strip().split("\\s+")).strip();
        if (emp0.length() > 120) emp0 = emp0.substring(0, 120);
        Object emp = emp0.isEmpty() ? null : emp0;
        if (funcId != null) {
            Row f = con.execute("SELECT nome FROM funcionarios WHERE id=?", funcId).fetchone();
            if (f == null) throw new IllegalArgumentException("Funcionário não encontrado no RH.");
            nome = Py.s(f.get("nome"));
        } else if (tercId != null && tercId != 0) {
            Row t = con.execute("SELECT t.nome, e.razao FROM terceiros t LEFT JOIN terc_empresas e ON e.id=t.empresa_id WHERE t.id=?", tercId).fetchone();
            if (t == null) throw new IllegalArgumentException("Terceiro não encontrado no cadastro.");
            nome = Py.s(t.get("nome"));
            emp = t.get("razao");
        } else if (pid == null) {
            throw new IllegalArgumentException("Escolha um funcionário do RH ou um terceiro do cadastro (RH e Pessoas › Terceiros).");
        }
        if (nome.isEmpty()) throw new IllegalArgumentException("Informe o nome.");
        String login = Py.str(Py.or(d.get("login"), loginDe(nome))).strip().toLowerCase();
        if (!LOGIN_RE.matcher(login).matches()) throw new IllegalArgumentException("Login: de 3 a 40 letras minúsculas, números, ponto, hífen ou sublinhado.");
        long ativo = Py.truthy(d.containsKey("ativo") ? d.get("ativo") : true) ? 1 : 0;
        final String nomeF = nome;
        final Object empF = emp;
        final Long fId = funcId, tId = tercId;
        return Db.comTrava(() -> {
            Long func = fId, terc = tId, id = pid;
            if (con.execute("SELECT 1 FROM campo_pessoas WHERE login=? AND id<>?", login, pid != null ? pid : 0L).fetchone() != null) {
                throw new IllegalArgumentException("O login “" + login + "” já é de outra pessoa.");
            }
            if (pid != null) {
                Row antes = con.execute("SELECT * FROM campo_pessoas WHERE id=?", pid).fetchone();
                if (antes == null) throw new IllegalArgumentException("Pessoa não encontrada.");
                if (!Py.truthy(func) && !Py.truthy(terc)) {
                    func = antes.lngOrNull("func_id");
                    terc = antes.lngOrNull("terc_id");
                }
                con.execute("UPDATE campo_pessoas SET nome=?, login=?, func_id=?, terc_id=?, empresa=?, ativo=? WHERE id=?", nomeF, login, func, terc, empF, ativo, pid);
                Trilha.registrar(con, "editar pessoa de campo", "campo_pessoas", String.valueOf(pid),
                        Py.map("nome", antes.get("nome"), "login", antes.get("login"), "empresa", antes.get("empresa"), "ativo", antes.get("ativo")),
                        Py.map("nome", nomeF, "login", login, "empresa", empF, "ativo", ativo));
            } else {
                if (Py.truthy(terc) && con.execute("SELECT 1 FROM campo_pessoas WHERE terc_id=?", terc).fetchone() != null) {
                    throw new IllegalArgumentException(nomeF + " já tem login no app.");
                }
                if (Py.truthy(func) && con.execute("SELECT 1 FROM campo_pessoas WHERE func_id=?", func).fetchone() != null) {
                    throw new IllegalArgumentException(nomeF + " já tem login no app.");
                }
                id = con.execute("INSERT INTO campo_pessoas (nome, login, func_id, terc_id, empresa, ativo, criado_em) VALUES (?,?,?,?,?,?,?)",
                        nomeF, login, func, terc, empF, ativo, Py.agoraTxt()).lastrowid;
                Trilha.registrar(con, "criar pessoa de campo", "campo_pessoas", String.valueOf(id), null, Py.map("nome", nomeF, "login", login, "empresa", empF));
            }
            con.commit();
            return id;
        });
    }

    /** Senha provisória de 8 números, mostrada UMA vez. Vai ao app como hash na próxima busca. */
    public static String novaSenha(Conexao con, long pid) {
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < 8; i++) b.append((char) ('0' + RND.nextInt(10)));
        String senha = b.toString();
        Db.comTrava(() -> {
            if (con.execute("SELECT 1 FROM campo_pessoas WHERE id=?", pid).fetchone() == null) throw new IllegalArgumentException("Pessoa não encontrada.");
            con.execute("UPDATE campo_pessoas SET senha_hash_pendente=? WHERE id=?", hashSenha(senha), pid);
            Trilha.registrar(con, "senha provisória app de campo", "campo_pessoas", String.valueOf(pid), null, Py.map("gerada", true));
            con.commit();
        });
        return senha;
    }

    /** Projetos que a pessoa vê no app: 'instalacao:12', 'manutencao:5'. */
    public static void salvarAcessos(Conexao con, long pid, List<Object> projetos) {
        Set<String> lista = new java.util.LinkedHashSet<>();
        for (Object x : projetos) {
            String s = Py.str(x);
            int k = s.indexOf(':');
            String tab = k < 0 ? s : s.substring(0, k), ref = k < 0 ? "" : s.substring(k + 1);
            if (!TABS.contains(tab) || !PessoasBase.digitos(ref) || con.execute("SELECT 1 FROM " + tab + " WHERE id=?", Long.parseLong(ref)).fetchone() == null) {
                throw new IllegalArgumentException("Projeto inválido.");
            }
            lista.add(tab + ":" + Long.parseLong(ref));
        }
        Db.comTrava(() -> {
            if (con.execute("SELECT 1 FROM campo_pessoas WHERE id=?", pid).fetchone() == null) throw new IllegalArgumentException("Pessoa não encontrada.");
            List<String> antes = new ArrayList<>();
            for (Row r : con.execute("SELECT tab, ref FROM campo_acessos WHERE pessoa_id=?", pid)) antes.add(r.get("tab") + ":" + r.get("ref"));
            java.util.Collections.sort(antes);
            con.execute("DELETE FROM campo_acessos WHERE pessoa_id=?", pid);
            for (String x : lista) {
                String[] p = x.split(":");
                con.execute("INSERT INTO campo_acessos (pessoa_id, tab, ref) VALUES (?,?,?)", pid, p[0], Long.parseLong(p[1]));
            }
            Trilha.registrar(con, "liberar projetos no app de campo", "campo_pessoas", String.valueOf(pid), Py.map("projetos", antes),
                    Py.map("projetos", new ArrayList<>(new TreeSet<>(lista))));
            con.commit();
        });
    }

    // ------------------------------------------------------------------ o que vai ao app
    static Set<String> gerados(Conexao con) {
        Set<String> s = new HashSet<>();
        for (Row r : con.execute("SELECT vinc_tab, vinc_ref FROM entregas_tecnicas WHERE gerado_em IS NOT NULL")) s.add(r.get("vinc_tab") + ":" + r.get("vinc_ref"));
        return s;
    }

    static String[] endereco(Conexao con, Row r) {
        Object cid = r.tem("cliente_id") ? r.get("cliente_id") : null;
        if (!Py.truthy(cid)) return new String[]{"", ""};
        Row t = con.execute("SELECT dados FROM fiscal_tomadores WHERE id=?", cid).fetchone();
        Map<String, Object> d;
        try {
            d = t != null && Py.truthy(t.get("dados")) ? Py.asMap(Json.ler(Py.str(t.get("dados")))) : new LinkedHashMap<>();
        } catch (IllegalArgumentException e) {
            d = new LinkedHashMap<>();
        }
        String rua = juntar(", ", d.get("logradouro"), d.get("numero"));
        String end = juntar(" – ", rua, d.get("bairro"));
        String cidade = juntar("/", d.get("municipio"), d.get("uf"));
        return new String[]{end, cidade};
    }

    static String juntar(String sep, Object... xs) {
        List<String> l = new ArrayList<>();
        for (Object x : xs) if (Py.truthy(x)) l.add(Py.str(x));
        return String.join(sep, l);
    }

    public static Map<String, Object> pacote(Conexao con) {
        Set<String> ger = gerados(con);
        List<Map<String, Object>> ps = new ArrayList<>();
        for (Map<String, Object> p : pessoas(con)) if (Py.truthy(p.get("vale"))) ps.add(p);
        Map<String, Object> abertos = new LinkedHashMap<>();
        List<Object> acessos = new ArrayList<>();
        for (Map<String, Object> p : ps) {
            for (Object o : Py.asList(p.get("projetos"))) {
                String x = Py.str(o);
                String tab = x.substring(0, x.indexOf(':'));
                long ref = Long.parseLong(x.substring(x.indexOf(':') + 1));
                if (ger.contains(tab + ":" + ref)) continue;
                if (!abertos.containsKey(x)) {
                    Row r = con.execute("SELECT * FROM " + tab + " WHERE id=?", ref).fetchone();
                    if (r == null) continue;
                    String[] ec = endereco(con, r);
                    abertos.put(x, Py.map("ref", x, "codigo", Py.s(r.get("id_projeto")).strip(), "cliente", Py.s(r.get("cliente")).strip(), "cidade", ec[1],
                            "endereco", ec[0]));
                }
                acessos.add(Py.map("login", p.get("login"), "projeto", x));
            }
        }
        List<Object> usuarios = new ArrayList<>();
        for (Map<String, Object> p : ps) {
            Map<String, Object> u = Py.map("login", p.get("login"), "nome", p.get("nome"), "ativo", true);
            Object h = con.execute("SELECT senha_hash_pendente FROM campo_pessoas WHERE id=?", p.get("id")).escalar();
            if (Py.truthy(h)) u.put("senha_hash", h);
            usuarios.add(u);
        }
        return Py.map("usuarios", usuarios, "projetos", new ArrayList<>(abertos.values()), "acessos", acessos);
    }

    // ------------------------------------------------------------------ chamadas ao app
    static HttpResponse<InputStream> abrir(String url, String chave, String metodo, byte[] corpo, int timeout) {
        HttpRequest.Builder b = HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(timeout))
                .header("Authorization", "Bearer " + chave).header("User-Agent", "lumeris-erp");
        if (corpo != null) b.header("Content-Type", "application/json").method(metodo, HttpRequest.BodyPublishers.ofByteArray(corpo));
        else b.method(metodo, HttpRequest.BodyPublishers.noBody());
        HttpResponse<InputStream> r;
        try {
            r = HTTP.send(b.build(), HttpResponse.BodyHandlers.ofInputStream());
        } catch (IOException e) {
            throw new IllegalArgumentException("Não consegui falar com o app de campo (" + e.getMessage() + ").");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalArgumentException("Não consegui falar com o app de campo (interrompido).");
        }
        if (r.statusCode() >= 400) {
            String msg = null;
            try (InputStream in = r.body()) {
                msg = Py.s(Py.asMap(Json.ler(new String(in.readNBytes(1 << 20), StandardCharsets.UTF_8))).get("erro"));
            } catch (Exception ignored) {
                // sem corpo JSON
            }
            throw new IllegalArgumentException("App de campo respondeu " + r.statusCode() + ": " + (Py.truthy(msg) ? msg : "erro"));
        }
        return r;
    }

    static Map<String, Object> json(String url, String chave, String metodo, Object d) {
        HttpResponse<InputStream> r = abrir(url, chave, metodo, d != null ? Json.dumps(d, true, false).getBytes(StandardCharsets.UTF_8) : null, 60);
        try (InputStream in = r.body()) {
            return Py.asMap(Json.ler(new String(in.readNBytes(4 * 1024 * 1024), StandardCharsets.UTF_8)));
        } catch (IOException e) {
            throw new IllegalArgumentException("Não consegui falar com o app de campo (" + e.getMessage() + ").");
        }
    }

    static void baixar(String url, String chave, Path destino, long limite, String sha) {
        Path tmp = destino.resolveSibling(destino.getFileName() + ".parte");
        try {
            MessageDigest h = MessageDigest.getInstance("SHA-256");
            long lidos = 0;
            HttpResponse<InputStream> r = abrir(url, chave, "GET", null, 300);
            try (InputStream in = r.body(); OutputStream out = Files.newOutputStream(tmp)) {
                byte[] buf = new byte[1024 * 1024];
                int n;
                while ((n = in.read(buf)) > 0) {
                    lidos += n;
                    if (lidos > limite) throw new IllegalArgumentException("Arquivo do app maior que o limite.");
                    h.update(buf, 0, n);
                    out.write(buf, 0, n);
                }
            }
            if (!HexFormat.of().formatHex(h.digest()).equals(sha)) throw new IllegalArgumentException("Arquivo chegou diferente do enviado (SHA-256 não confere).");
            Files.move(tmp, destino, StandardCopyOption.REPLACE_EXISTING);
        } catch (IOException e) {
            throw new IllegalArgumentException(e.getMessage());
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        } finally {
            try {
                Files.deleteIfExists(tmp);
            } catch (IOException ignored) {
                // já movido
            }
        }
    }

    static String[] credenciais(Conexao con) {
        Map<String, Object> c = cfg(con);
        if (!Py.truthy(c.get("url")) || !Py.truthy(c.get("chave"))) throw new IllegalArgumentException("Configure o endereço e a chave do app de campo.");
        return new String[]{Py.str(c.get("url")), Segredo.abrir(Py.str(c.get("chave")))};
    }

    public static Map<String, Object> testar(Conexao con, Object url, Object chave) {
        String u, k;
        if (Py.truthy(url) || Py.truthy(chave)) {
            u = Py.truthy(url) ? urlOk(url) : credenciais(con)[0];
            String kk = Py.s(chave).strip();
            k = !kk.isEmpty() ? kk : credenciais(con)[1];
        } else {
            String[] c = credenciais(con);
            u = c[0];
            k = c[1];
        }
        Map<String, Object> r = json(u + "/api/erp/ping", k, "GET", null);
        return Py.map("ok", true, "versao", r.get("versao"), "ultimo_sync", r.get("ultimo_sync"));
    }

    // ------------------------------------------------------------------ busca
    static Object[] receberFoto(Conexao con, Map<String, Object> a, String url, String chave) {
        String pr = Py.str(a.get("projeto_ref"));
        String tab = pr.substring(0, pr.indexOf(':'));
        long ref = Py.toInt(pr.substring(pr.indexOf(':') + 1));
        String nome = UUID.randomUUID().toString().replace("-", "").substring(0, 12) + ".jpg";
        Path destino = Ganchos.entrega.dir(tab, ref).resolve(nome);
        baixar(url + "/api/erp/arquivo/" + a.get("id"), chave, destino, MAX_FOTO, Py.str(a.get("sha256")));
        try {
            byte[] ini = new byte[3];
            try (InputStream in = Files.newInputStream(destino)) {
                int n = in.readNBytes(ini, 0, 3);
                if (n < 3 || (ini[0] & 0xff) != 0xff || (ini[1] & 0xff) != 0xd8 || (ini[2] & 0xff) != 0xff) {
                    Files.deleteIfExists(destino);
                    throw new IllegalArgumentException("Foto do app não é JPEG.");
                }
            }
        } catch (IOException e) {
            throw new IllegalArgumentException(e.getMessage());
        }
        Map<String, Object> dados = Ganchos.entrega.dados(con, tab, ref);
        List<Object> secoes = new ArrayList<>(Py.asList(Py.or(dados.get("secoes"), new ArrayList<>())));
        Map<String, Object> s = null;
        for (Object o : secoes) if (Py.asMap(o).get("chave") != null && Py.asMap(o).get("chave").equals(a.get("secao"))) { s = Py.asMap(o); break; }
        if (s == null) {
            s = Py.map("chave", a.get("secao"), "titulo", a.get("secao"), "texto", "", "fotos", new ArrayList<>(), "extra", new LinkedHashMap<>());
            secoes.add(s);
        }
        if (!(s.get("fotos") instanceof List)) s.put("fotos", new ArrayList<>());
        String leg = Py.s(a.get("item_titulo"));
        Py.asList(s.get("fotos")).add(Py.map("arquivo", nome, "legenda", leg.length() > 160 ? leg.substring(0, 160) : leg));
        Ganchos.entrega.gravarCampo(con, tab, ref, "secoes", secoes);
        return new Object[]{tab, ref, nome, "entrega"};
    }

    static String corta(Object x, int n) {
        String s = Py.s(x);
        return s.length() > n ? s.substring(0, n) : s;
    }

    static void gravarAceite(Conexao con, String tab, long ref, Map<String, Object> c) {
        boolean ausente = Py.truthy(c.get("ausente"));
        if (con.execute("SELECT 1 FROM campo_avisos WHERE app_id=?", c.get("id")).fetchone() != null) return;
        if (!Py.truthy(c.get("assin_tecnico")) && !Py.truthy(c.get("assin_cliente")) && !ausente) return;
        if (!Py.truthy(c.get("assin_tecnico")) || (!ausente && !Py.truthy(c.get("assin_cliente")))) throw new IllegalArgumentException("assinatura faltando.");
        String assinCli = ausente ? null : Ganchos.entrega.guardarFoto(con, tab, ref, Py.str(c.get("assin_cliente")));
        String assinTec = Ganchos.entrega.guardarFoto(con, tab, ref, Py.str(c.get("assin_tecnico")));
        Ganchos.entrega.gravarCampo(con, tab, ref, "aceite", Py.map(
                "em", corta(c.get("em"), 19), "ausente", ausente,
                "cliente_nome", ausente ? null : corta(c.get("cliente_nome"), 120),
                "motivo", ausente ? corta(c.get("motivo"), 500) : null,
                "declaracao", corta(c.get("declaracao"), 600),
                "assinatura_cliente", assinCli, "tecnico_nome", corta(Py.or(c.get("tecnico_nome"), c.get("nome")), 120),
                "assinatura_tecnico", assinTec));
    }

    /** '2026-12-02 12h31' na hora deste computador (o celular manda em UTC). */
    static String horaLocal(Object txt) {
        String s = Py.s(txt).strip();
        if (s.isEmpty()) return "";
        try {
            String t = s.replace("Z", "+00:00");
            LocalDateTime d;
            try {
                d = OffsetDateTime.parse(t).atZoneSameInstant(ZoneId.systemDefault()).toLocalDateTime();
            } catch (Exception e) {
                d = LocalDateTime.parse(t.replace(" ", "T"));
            }
            return d.format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH'h'mm"));
        } catch (Exception e) {
            return corta(s, 16).replace(":", "h").replace("T", " ");
        }
    }

    /** Vídeos que chegaram antes de o projeto ter pasta no Drive vão para lá quando a pasta é escolhida (Entrega técnica chama). */
    public static int moverVideos(Conexao con, String tab, long ref) {
        Path pasta = Ganchos.entrega.pastaProjeto(Ganchos.entrega.dados(con, tab, ref).get("pasta"));
        if (pasta == null) return 0;
        int n = 0;
        for (Row r : con.execute("SELECT app_id, arquivo FROM campo_recebidos WHERE tab=? AND ref=? AND tipo='video' AND destino='local'", tab, ref).fetchall()) {
            Path org = Ganchos.entrega.dir(tab, ref).resolve("videos").resolve(Py.str(r.get("arquivo")));
            if (!Files.isRegularFile(org)) continue;
            try {
                Path destDir = pasta.resolve("Vídeos da entrega técnica");
                Files.createDirectories(destDir);
                Path dest = destDir.resolve(Py.str(r.get("arquivo")));
                if (Files.exists(dest)) {
                    String nm = org.getFileName().toString();
                    int i = nm.lastIndexOf('.');
                    String stem = i > 0 ? nm.substring(0, i) : nm, suf = i > 0 ? nm.substring(i) : "";
                    dest = destDir.resolve(stem + " " + UUID.randomUUID().toString().replace("-", "").substring(0, 4) + suf);
                }
                Files.move(org, dest);
                Path dd = dest;
                Db.comTrava(() -> {
                    con.execute("UPDATE campo_recebidos SET destino='drive', arquivo=? WHERE app_id=?", dd.getFileName().toString(), r.get("app_id"));
                    con.commit();
                });
                n++;
            } catch (IOException e) {
                throw new IllegalArgumentException(e.getMessage());
            }
        }
        return n;
    }

    static Object[] receberVideo(Conexao con, Map<String, Object> a, String url, String chave) {
        String pr = Py.str(a.get("projeto_ref"));
        String tab = pr.substring(0, pr.indexOf(':'));
        long ref = Py.toInt(pr.substring(pr.indexOf(':') + 1));
        String ext = java.util.Arrays.asList(".mp4", ".mov", ".webm").contains(a.get("ext")) ? Py.str(a.get("ext")) : ".mp4";
        String hl = horaLocal(Py.or(a.get("tirado_em"), a.get("enviado_em")));
        String nome = ((hl.isEmpty() ? "video" : hl) + " " + Py.s(a.get("login")) + " " + corta(a.get("id"), 6) + ext).strip();
        nome = nome.replaceAll("[^\\w .-]", "_");
        Path pasta = Ganchos.entrega.pastaProjeto(Ganchos.entrega.dados(con, tab, ref).get("pasta"));
        Path destDir;
        String onde;
        if (pasta != null) {
            destDir = pasta.resolve("Vídeos da entrega técnica");
            onde = "drive";
        } else {
            destDir = Ganchos.entrega.dir(tab, ref).resolve("videos");
            onde = "local";
        }
        try {
            Files.createDirectories(destDir);
        } catch (IOException e) {
            throw new IllegalArgumentException(e.getMessage());
        }
        baixar(url + "/api/erp/arquivo/" + a.get("id"), chave, destDir.resolve(nome), MAX_VIDEO, Py.str(a.get("sha256")));
        return new Object[]{tab, ref, nome, onde};
    }

    /** Uma rodada completa. Só uma de cada vez (rotina automática e botão). */
    public static Map<String, Object> buscar(Conexao con) {
        if (!SYNC.tryAcquire()) throw new IllegalArgumentException("Já há uma busca em andamento. Aguarde um instante.");
        List<Object> erros = new ArrayList<>();
        Map<String, Object> resumo = Py.map("pessoas", 0L, "projetos", 0L, "fotos", 0L, "videos", 0L, "avisos", 0L, "erros", erros);
        try {
            String[] cr = credenciais(con);
            String url = cr[0], chave = cr[1];
            Map<String, Object> p = pacote(con);
            Map<String, Object> r = json(url + "/api/erp/sincronizar", chave, "POST", p);
            resumo.put("pessoas", Py.or(r.get("usuarios"), 0L));
            resumo.put("projetos", Py.or(r.get("projetos"), 0L));
            if (r.get("progresso") instanceof Map<?, ?> prog) {
                String pj = Json.dumps(prog, true, false);
                String pjF = pj.length() > 200000 ? pj.substring(0, 200000) : pj;
                Db.comTrava(() -> {
                    con.execute("UPDATE campo_config SET progresso=? WHERE id=1", pjF);
                    con.commit();
                });
            }
            List<Object> enviados = new ArrayList<>();
            for (Object o : Py.asList(p.get("usuarios"))) if (Py.truthy(Py.asMap(o).get("senha_hash"))) enviados.add(Py.asMap(o).get("login"));
            if (!enviados.isEmpty()) {
                Db.comTrava(() -> {
                    for (Object log : enviados) con.execute("UPDATE campo_pessoas SET senha_hash_pendente=NULL WHERE login=?", log);
                    con.commit();
                });
            }
            Map<String, Object> nov = json(url + "/api/erp/novidades", chave, "GET", null);
            List<Object> okArq = new ArrayList<>(), okConc = new ArrayList<>();
            for (Object o : Py.asList(nov.get("arquivos"))) {
                Map<String, Object> a = Py.asMap(o);
                if (con.execute("SELECT 1 FROM campo_recebidos WHERE app_id=?", a.get("id")).fetchone() != null) {
                    okArq.add(a.get("id"));
                    continue;
                }
                String pr = Py.s(a.get("projeto_ref"));
                String tab = pr.contains(":") ? pr.substring(0, pr.indexOf(':')) : pr;
                if (!TABS.contains(tab) || !Py.truthy(Py.s(a.get("sha256")).strip())) {
                    erros.add("Arquivo " + Py.str(a.get("id")) + ": projeto inválido.");
                    continue;
                }
                Object[] rec;
                try {
                    rec = "foto".equals(a.get("tipo")) ? receberFoto(con, a, url, chave) : receberVideo(con, a, url, chave);
                } catch (IllegalArgumentException e) {
                    erros.add("Arquivo de " + Py.str(Py.or(a.get("nome"), a.get("login"))) + ": " + e.getMessage());
                    continue;
                }
                Db.comTrava(() -> {
                    con.execute("INSERT INTO campo_recebidos (app_id, tab, ref, secao, tipo, arquivo, destino, pessoa, tirado_em, lat, lon, recebido_em) "
                                    + "VALUES (?,?,?,?,?,?,?,?,?,?,?,?)", a.get("id"), rec[0], rec[1], a.get("secao"), a.get("tipo"), rec[2], rec[3],
                            Py.or(a.get("nome"), a.get("login")), a.get("tirado_em"), a.get("lat"), a.get("lon"), Py.agoraTxt());
                    con.commit();
                });
                String k = "foto".equals(a.get("tipo")) ? "fotos" : "videos";
                resumo.put(k, Py.toInt(resumo.get(k)) + 1);
                okArq.add(a.get("id"));
            }
            for (Object o : Py.asList(nov.get("conclusoes"))) {
                Map<String, Object> c = Py.asMap(o);
                String pr = Py.s(c.get("projeto_ref"));
                int k = pr.indexOf(':');
                String tab = k < 0 ? pr : pr.substring(0, k), ref = k < 0 ? "" : pr.substring(k + 1);
                if (TABS.contains(tab) && PessoasBase.digitos(ref)) {
                    try {
                        gravarAceite(con, tab, Long.parseLong(ref), c);
                    } catch (IllegalArgumentException e) {
                        erros.add("Aceite de " + Py.str(Py.or(c.get("nome"), c.get("login"))) + ": " + e.getMessage());
                        continue;
                    }
                    Db.comTrava(() -> {
                        con.execute("INSERT INTO campo_avisos (app_id, tab, ref, pessoa, obs, em, recebido_em) VALUES (?,?,?,?,?,?,?) ON CONFLICT DO NOTHING",
                                c.get("id"), tab, Long.parseLong(ref), Py.or(c.get("nome"), c.get("login")), corta(c.get("obs"), 1000), c.get("em"), Py.agoraTxt());
                        con.commit();
                    });
                    resumo.put("avisos", Py.toInt(resumo.get("avisos")) + 1);
                }
                okConc.add(c.get("id"));
            }
            if (!okArq.isEmpty() || !okConc.isEmpty()) json(url + "/api/erp/confirmar", chave, "POST", Py.map("arquivos", okArq, "conclusoes", okConc));
            gravarStatus(con, null, resumo);
            return resumo;
        } catch (IllegalArgumentException e) {
            gravarStatus(con, e.getMessage(), resumo);
            throw e;
        } finally {
            SYNC.release();
        }
    }

    static void gravarStatus(Conexao con, String erro, Map<String, Object> resumo) {
        List<Object> erros = Py.asList(resumo.get("erros"));
        String e = erro;
        if (e == null && !erros.isEmpty()) {
            List<String> l = new ArrayList<>();
            for (Object x : erros) l.add(Py.str(x));
            e = String.join("; ", l);
            if (e.length() > 500) e = e.substring(0, 500);
        }
        String ef = e;
        Db.comTrava(() -> {
            con.execute("INSERT INTO campo_config (id, ultimo_sync, ultimo_erro, resumo) VALUES (1,?,?,?) ON CONFLICT(id) DO UPDATE SET "
                    + "ultimo_sync=excluded.ultimo_sync, ultimo_erro=excluded.ultimo_erro, resumo=excluded.resumo", Py.agoraTxt(), ef, Json.dumps(resumo));
            con.commit();
        });
    }

    // ------------------------------------------------------------------ o que a tela de entregas mostra
    /** {'tab:id': {fotos, videos, aviso_em, aviso_pessoa, aviso_obs, pessoas}} (Entrega técnica usa). */
    public static Map<String, Object> porProjeto(Conexao con) {
        Map<String, Object> out = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT tab, ref, tipo, COUNT(*) q FROM campo_recebidos GROUP BY tab, ref, tipo")) {
            Map<String, Object> x = Py.asMap(out.computeIfAbsent(r.get("tab") + ":" + r.get("ref"), k -> Py.map("fotos", 0L, "videos", 0L)));
            String k = "foto".equals(r.get("tipo")) ? "fotos" : "videos";
            x.put(k, Py.toInt(x.get(k)) + Py.toInt(r.get("q")));
        }
        for (Row r : con.execute("SELECT tab, ref, pessoa, obs, em FROM campo_avisos ORDER BY em")) {
            Map<String, Object> x = Py.asMap(out.computeIfAbsent(r.get("tab") + ":" + r.get("ref"), k -> Py.map("fotos", 0L, "videos", 0L)));
            x.put("aviso_em", r.get("em"));
            x.put("aviso_pessoa", r.get("pessoa"));
            x.put("aviso_obs", r.get("obs"));
        }
        for (Row r : con.execute("SELECT a.tab, a.ref, p.nome FROM campo_acessos a JOIN campo_pessoas p ON p.id=a.pessoa_id WHERE p.ativo=1")) {
            Map<String, Object> x = Py.asMap(out.computeIfAbsent(r.get("tab") + ":" + r.get("ref"), k -> Py.map("fotos", 0L, "videos", 0L)));
            Py.asList(x.computeIfAbsent("pessoas", k -> new ArrayList<>())).add(r.get("nome"));
        }
        return out;
    }

    /** "Projetos no app": uma linha por projeto aberto liberado a alguém. */
    public static List<Map<String, Object>> andamento(Conexao con) {
        Map<String, Object> c = cfg(con);
        Map<String, Object> prog;
        try {
            prog = Json.mapa(c.get("progresso"), "{}");
        } catch (IllegalArgumentException e) {
            prog = new LinkedHashMap<>();
        }
        Set<String> ger = gerados(con);
        Map<String, Map<String, Object>> rec = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT tab, ref, tipo, COUNT(*) q, MAX(recebido_em) ult FROM campo_recebidos GROUP BY tab, ref, tipo")) {
            Map<String, Object> x = rec.computeIfAbsent(r.get("tab") + ":" + r.get("ref"), k -> Py.map("fotos", 0L, "videos", 0L, "ult", null));
            String k = "foto".equals(r.get("tipo")) ? "fotos" : "videos";
            x.put(k, Py.toInt(x.get(k)) + Py.toInt(r.get("q")));
            Object a = x.get("ult"), b = r.get("ult");
            if (!Py.truthy(a)) x.put("ult", Py.truthy(b) ? b : null);
            else if (Py.truthy(b) && Py.str(b).compareTo(Py.str(a)) > 0) x.put("ult", b);
        }
        Map<String, List<Object>> quem = new LinkedHashMap<>();
        Map<String, Object[]> chaves = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT a.tab, a.ref, p.nome FROM campo_acessos a JOIN campo_pessoas p ON p.id=a.pessoa_id "
                + "LEFT JOIN funcionarios f ON f.id=p.func_id WHERE p.ativo=1 AND (p.func_id IS NULL OR f.ativo=1) ORDER BY p.nome COLLATE NOCASE")) {
            String k = r.get("tab") + ":" + r.get("ref");
            quem.computeIfAbsent(k, z -> new ArrayList<>()).add(r.get("nome"));
            chaves.putIfAbsent(k, new Object[]{Py.str(r.get("tab")), Py.toInt(r.get("ref"))});
        }
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map.Entry<String, List<Object>> e : quem.entrySet()) {
            String k = e.getKey();
            String tab = (String) chaves.get(k)[0];
            long ref = (long) chaves.get(k)[1];
            if (ger.contains(k)) continue;
            Row p = con.execute("SELECT id_projeto, cliente FROM " + tab + " WHERE id=?", ref).fetchone();
            if (p == null) continue;
            Map<String, Object> a = con.execute("SELECT 1 FROM entregas_tecnicas WHERE vinc_tab=? AND vinc_ref=?", tab, ref).fetchone() != null
                    ? Py.asMap(Py.or(Ganchos.entrega.dados(con, tab, ref).get("aceite"), new LinkedHashMap<>())) : new LinkedHashMap<>();
            Map<String, Object> g = Py.asMap(Py.or(prog.get(k), new LinkedHashMap<>()));
            Map<String, Object> r = rec.getOrDefault(k, new LinkedHashMap<>());
            out.add(Py.map("tab", tab, "id", ref, "codigo", Py.s(p.get("id_projeto")).strip(), "cliente", Py.s(p.get("cliente")).strip(),
                    "pessoas", e.getValue(), "fotos_app", g.get("fotos"), "videos_app", g.get("videos"), "ultimo_envio", g.get("ultimo_envio"),
                    "fotos_erp", Py.or(r.get("fotos"), 0L), "videos_erp", Py.or(r.get("videos"), 0L), "recebido_em", r.get("ult"),
                    "aceite", Py.truthy(a.get("assinatura_tecnico"))
                            ? Py.map("ausente", Py.truthy(a.get("ausente")), "cliente", a.get("cliente_nome"), "em", a.get("em")) : null));
        }
        out.sort(java.util.Comparator.comparing(x -> Py.str(x.get("codigo"))));
        return out;
    }

    /** Fotos do campo que chegaram depois que a tela da entrega foi aberta (Entrega técnica chama). */
    public static List<Map<String, Object>> fotosNovasDesde(Conexao con, String tab, long ref, String desde) {
        return Row.dicts(con.execute("SELECT secao, arquivo FROM campo_recebidos WHERE tab=? AND ref=? AND tipo='foto' AND destino='entrega' AND recebido_em>=?",
                tab, ref, desde == null ? "" : desde).fetchall());
    }

    // ------------------------------------------------------------------ rota e rotina automática
    public static Object rota(Pedido pd) {
        Conexao con = pd.con();
        String method = pd.method(), sub = pd.parte(1);
        Map<String, Object> body = pd.corpo();
        if (!"admin".equals(pd.papel()) && !"master".equals(pd.papel())) {
            Map<String, Object> u = Trilha.usuario();
            boolean pode = u != null && Py.asList(Py.or(u.get("abas"), List.of())).contains("campo")
                    && java.util.Arrays.asList("pessoas", "projetos", "buscar", "andamento").contains(sub);
            if (!pode) throw new SecurityException("O app de campo é configurado só por quem tem acesso total.");
        }
        if (sub.equals("config")) return method.equals("PUT") ? salvarConfig(con, body) : configTela(con);
        if (sub.equals("testar") && method.equals("POST")) return testar(con, body.get("url"), body.get("chave"));
        if (sub.equals("buscar") && method.equals("POST")) return buscar(con);
        if (sub.equals("pessoas")) {
            if (pd.n() == 2) {
                if (method.equals("POST")) {
                    Long pid = salvarPessoa(con, body, null);
                    String senha = novaSenha(con, pid);
                    acordar();
                    return Py.map("id", pid, "senha", senha, "pessoas", pessoas(con));
                }
                return Py.map("pessoas", pessoas(con),
                        "funcionarios", Row.dicts(con.execute("SELECT id, nome, funcao, area FROM funcionarios WHERE ativo=1 ORDER BY nome COLLATE NOCASE").fetchall()),
                        "terceiros", Row.dicts(con.execute("SELECT t.id, t.nome, t.funcao, e.razao AS empresa FROM terceiros t LEFT JOIN terc_empresas e ON e.id=t.empresa_id "
                                + "WHERE t.ativo=1 ORDER BY t.nome COLLATE NOCASE").fetchall()));
            }
            long pid = Py.toInt(pd.parte(2));
            String acao = pd.parte(3);
            if (acao.equals("senha") && method.equals("POST")) {
                String senha = novaSenha(con, pid);
                acordar();
                return Py.map("senha", senha);
            }
            if (acao.equals("projetos") && method.equals("PUT")) {
                salvarAcessos(con, pid, Py.asList(Py.or(body.get("projetos"), new ArrayList<>())));
                acordar();
                return Py.map("pessoas", pessoas(con));
            }
            if (acao.isEmpty() && method.equals("PUT")) {
                salvarPessoa(con, body, pid);
                acordar();
                return Py.map("pessoas", pessoas(con));
            }
        }
        if (sub.equals("projetos") && method.equals("GET")) return porProjeto(con);
        if (sub.equals("andamento") && method.equals("GET")) return Py.map("projetos", andamento(con));
        throw new IllegalArgumentException("Rota não encontrada.");
    }

    private static volatile Thread rotina;

    /** start_thread: a cada 5 min (90 s na primeira vez), ou na hora em que algo muda no ERP; só se a ligação estiver ativa. */
    public static synchronized void iniciarRotina() {
        if (rotina != null) return;
        Thread t = new Thread(() -> {
            long espera = 90;
            while (!Thread.currentThread().isInterrupted()) {
                synchronized (ACORDAR) {
                    try {
                        if (!acordado) ACORDAR.wait(espera * 1000);
                    } catch (InterruptedException e) {
                        return;
                    }
                    acordado = false;
                }
                espera = INTERVALO;
                try (Conexao con = Db.connect()) {
                    if (Py.truthy(cfg(con).get("ativo"))) {
                        try {
                            buscar(con);
                        } catch (IllegalArgumentException ignored) {
                            // o erro fica gravado em campo_config e aparece na tela
                        }
                    }
                } catch (RuntimeException e) {
                    e.printStackTrace();
                }
            }
        }, "campo-app");
        t.setDaemon(true);
        t.start();
        rotina = t;
    }
}
