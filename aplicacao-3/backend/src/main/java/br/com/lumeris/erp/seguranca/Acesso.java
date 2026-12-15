package br.com.lumeris.erp.seguranca;

import br.com.lumeris.erp.base.Config;
import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.concurrent.ConcurrentHashMap;
import org.bouncycastle.crypto.generators.SCrypt;

/**
 * Sessões, senhas (scrypt) e bloqueio de tentativas — acesso.py. Desde 27/11/2026 todos entram com usuário e senha
 * (AcessoUsuarios); as senhas gerais de operador/master não entram mais, então aqui fica só o que continua em uso.
 */
public final class Acesso {
    private Acesso() {}

    public static final String COOKIE = "lumeris_sessao";
    public static final int DIAS_SESSAO = 30;
    public static final int HORAS_INATIVA = 12;
    public static final int MIN_ATUALIZAR = 5;
    public static final List<String> LOCAIS = List.of("127.0.0.1", "::1", "::ffff:127.0.0.1", "0:0:0:0:0:0:0:1");
    public static final int SENHA_MIN = 8;
    static final int ERROS_POR_IP = 5, JANELA_IP = 15 * 60, BLOQUEIO_IP = 15 * 60;
    static final int ERROS_GERAL = 30, JANELA_GERAL = 10 * 60, BLOQUEIO_GERAL = 10 * 60;

    public static final List<String> CAMPOS_RH = List.of("salario", "diaria_obra", "vt_dia", "flash_valor", "flash_base",
            "adiantamento_pct", "taxa_coop_pct", "outros_beneficios", "remuneracao_base", "obs", "cpf", "nascimento", "telefone",
            "contato_emergencia", "rg", "endereco", "cep", "pis", "banco_pix", "escolaridade", "dependentes");

    private static final SecureRandom RND = new SecureRandom();
    private static final DateTimeFormatter ISO_S = DateTimeFormatter.ISO_LOCAL_DATE_TIME;

    /** Acesso de outros aparelhos: ligado pela configuração do servidor (LUMERIS_ACESSO_REDE=1, ou acesso_rede no
     *  configuracao.json). Não há mais tela para isso. */
    public static boolean redeAtiva() {
        String e = System.getenv("LUMERIS_ACESSO_REDE");
        if (e != null && !e.isBlank()) return Set.of("1", "true", "sim", "s").contains(e.strip().toLowerCase());
        return Py.truthy(Config.settings().get("acesso_rede"));
    }

    /** Nomes pelos quais o servidor é acessado de fora (ex.: erp.empresa.com.br), separados por vírgula: LUMERIS_HOSTS. */
    public static List<String> hostsServidor() {
        String e = System.getenv("LUMERIS_HOSTS");
        List<String> out = new ArrayList<>();
        if (e != null) for (String h : e.split(",")) if (!h.isBlank()) out.add(h.strip().toLowerCase());
        return out;
    }

    // ------------------------------------------------------------------ senhas
    static String sha256hex(String s) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    static String hashAntigo(String senha) {
        return sha256hex("lumeris:" + Py.s(senha));
    }

    /** scrypt com sal aleatório, no mesmo formato do Python (as senhas já cadastradas continuam valendo). */
    public static String hash(String senha) {
        byte[] sal = new byte[16];
        RND.nextBytes(sal);
        byte[] h = SCrypt.generate(Py.s(senha).getBytes(StandardCharsets.UTF_8), sal, 16384, 8, 1, 32);
        return "scrypt$16384$8$1$" + HexFormat.of().formatHex(sal) + "$" + HexFormat.of().formatHex(h);
    }

    public static boolean confere(String senha, String guardado) {
        if (guardado == null || guardado.isEmpty()) return false;
        if (guardado.startsWith("scrypt$")) {
            String[] p = guardado.split("\\$");
            if (p.length != 6) return false;
            try {
                byte[] calc = SCrypt.generate(Py.s(senha).getBytes(StandardCharsets.UTF_8), HexFormat.of().parseHex(p[4]),
                        Integer.parseInt(p[1]), Integer.parseInt(p[2]), Integer.parseInt(p[3]), p[5].length() / 2);
                return MessageDigest.isEqual(HexFormat.of().formatHex(calc).getBytes(), p[5].getBytes());
            } catch (RuntimeException e) {
                return false;
            }
        }
        return MessageDigest.isEqual(hashAntigo(senha).getBytes(), guardado.getBytes());
    }

    // ------------------------------------------------------------------ bloqueio de tentativas
    private static final Map<String, List<Long>> ERROS_IP = new ConcurrentHashMap<>();
    private static final Map<String, Long> BLOQ_IP = new ConcurrentHashMap<>();
    private static final List<Long> ERROS_GER = new ArrayList<>();
    private static long bloqGeral = 0;

    private static long agoraS() {
        return System.nanoTime() / 1_000_000_000L;
    }

    /** Segundos que faltam para este aparelho tentar de novo; 0 = livre. */
    public static synchronized int bloqueio(String ip) {
        long resta = Math.max(BLOQ_IP.getOrDefault(ip, 0L), bloqGeral) - agoraS();
        return resta > 0 ? (int) resta + 1 : 0;
    }

    public static synchronized void registrarErro(String ip) {
        long agora = agoraS();
        List<Long> lst = new ArrayList<>();
        for (Long t : ERROS_IP.getOrDefault(ip, List.of())) if (agora - t < JANELA_IP) lst.add(t);
        lst.add(agora);
        ERROS_IP.put(ip, lst);
        if (lst.size() >= ERROS_POR_IP) {
            BLOQ_IP.put(ip, agora + BLOQUEIO_IP);
            ERROS_IP.put(ip, new ArrayList<>());
        }
        ERROS_GER.removeIf(t -> agora - t >= JANELA_GERAL);
        ERROS_GER.add(agora);
        if (ERROS_GER.size() >= ERROS_GERAL) {
            bloqGeral = agora + BLOQUEIO_GERAL;
            ERROS_GER.clear();
        }
    }

    public static synchronized void registrarAcerto(String ip) {
        ERROS_IP.remove(ip);
        BLOQ_IP.remove(ip);
    }

    public static synchronized void zerarTentativas() {
        ERROS_IP.clear();
        BLOQ_IP.clear();
        ERROS_GER.clear();
        bloqGeral = 0;
    }

    public static List<String> ipsLocais() {
        TreeSet<String> ips = new TreeSet<>();
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                for (InetAddress a : Collections.list(ni.getInetAddresses())) {
                    String h = a.getHostAddress();
                    if (!h.contains(":") && !h.startsWith("127.")) ips.add(h);
                }
            }
        } catch (Exception ignored) {
            // sem rede
        }
        try (DatagramSocket s = new DatagramSocket()) {
            s.connect(InetAddress.getByName("10.255.255.255"), 1);
            String h = s.getLocalAddress().getHostAddress();
            if (!h.startsWith("127.") && !h.equals("0.0.0.0")) ips.add(h);
        } catch (Exception ignored) {
            // sem rede
        }
        return new ArrayList<>(ips);
    }

    // ------------------------------------------------------------------ sessões
    static String agoraIso() {
        return LocalDateTime.now().withNano(0).format(ISO_S);
    }

    public static String novoToken() {
        byte[] b = new byte[32];
        RND.nextBytes(b);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(b);
    }

    public static int limparSessoes(Conexao con) {
        LocalDateTime agora = LocalDateTime.now();
        return Db.comTrava(() -> {
            long n = con.execute("DELETE FROM sessoes WHERE criado < ? OR COALESCE(ultimo, criado) < ?",
                    agora.minusDays(DIAS_SESSAO).withNano(0).format(ISO_S), agora.minusHours(HORAS_INATIVA).withNano(0).format(ISO_S)).rowcount;
            con.commit();
            return (int) n;
        });
    }

    public static String tokenDoCookie(String cookieHeader) {
        String token = null;
        for (String parte : Py.s(cookieHeader).split(";")) {
            String p = parte.strip();
            int i = p.indexOf('=');
            String k = i < 0 ? p : p.substring(0, i);
            if (k.equals(COOKIE)) token = i < 0 ? "" : p.substring(i + 1);
        }
        return token;
    }

    /** {papel, usuario_id, token_hash} da sessão do cookie, ou null (sem cookie, vencida ou encerrada). */
    public static Map<String, Object> sessao(Conexao con, String cookieHeader) {
        String token = tokenDoCookie(cookieHeader);
        if (token == null || token.isEmpty()) return null;
        String th = sha256hex(token);
        return Db.comTrava(() -> {
            Row r = con.execute("SELECT papel, criado, ultimo, usuario_id FROM sessoes WHERE token_hash=?", th).fetchone();
            if (r == null) return null;
            LocalDateTime agora = LocalDateTime.now();
            LocalDateTime ultimo = LocalDateTime.parse(Py.s(Py.or(r.get("ultimo"), r.get("criado"))));
            if (LocalDateTime.parse(r.s("criado")).isBefore(agora.minusDays(DIAS_SESSAO)) || ultimo.isBefore(agora.minusHours(HORAS_INATIVA))) {
                con.execute("DELETE FROM sessoes WHERE token_hash=?", th);
                con.commit();
                return null;
            }
            if (java.time.Duration.between(ultimo, agora).toSeconds() > MIN_ATUALIZAR * 60L) {
                con.execute("UPDATE sessoes SET ultimo=? WHERE token_hash=?", agora.withNano(0).format(ISO_S), th);
                con.commit();
            }
            return Py.map("papel", r.get("papel"), "usuario_id", r.get("usuario_id"), "token_hash", th);
        });
    }

    public static void logout(Conexao con, String cookieHeader) {
        String token = tokenDoCookie(cookieHeader);
        if (token == null || token.isEmpty()) return;
        Db.comTrava(() -> {
            con.execute("DELETE FROM sessoes WHERE token_hash=?", sha256hex(token));
            con.commit();
        });
    }

    public static void encerrarTodas(Conexao con) {
        Db.comTrava(() -> {
            con.execute("DELETE FROM sessoes");
            con.commit();
        });
    }

    // ------------------------------------------------------------------ permissões
    /** Master: tudo, menos certificado A1, credenciais do banco e configuração do acesso. */
    public static boolean masterPode(String method, String path) {
        String p = strip(path);
        if (!method.equals("GET") && p.startsWith("fiscal/config")) return false;
        if (method.equals("PUT") && p.startsWith("banco/contas/") && p.endsWith("/api")) return false;
        return !(p.equals("acesso") || p.startsWith("acesso/"));
    }

    /** Travas do operador no estoque, presença e entrega técnica (usadas por quem não tem Contas a pagar). */
    public static boolean operadorPode(String method, String path) {
        String p = strip(path);
        if (p.equals("ping") || p.equals("sessao") || p.equals("logout") || p.equals("meta")) return true;
        if (p.equals("estoque") || p.startsWith("estoque/")) {
            if (p.startsWith("estoque/controle") || p.startsWith("estoque/pendencias")
                    || (p.startsWith("estoque/liberacoes/") && method.equals("PUT"))) return false;
            return true;
        }
        if (p.equals("pessoas/presenca") && (method.equals("GET") || method.equals("PUT"))) return true;
        if (p.startsWith("entrega/") && !(p.startsWith("entrega/contato/") && !method.equals("GET"))) return true;
        if (p.equals("pessoas/alocar") && method.equals("POST")) return true;
        return p.equals("pessoas/escala") || p.startsWith("pessoas/escala/") || (p.equals("pessoas/confirmar") && method.equals("POST"));
    }

    static String strip(String p) {
        String s = Py.s(p);
        int a = 0, b = s.length();
        while (a < b && s.charAt(a) == '/') a++;
        while (b > a && s.charAt(b - 1) == '/') b--;
        return s.substring(a, b);
    }
}
