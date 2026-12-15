package br.com.lumeris.erp.banco;

import br.com.lumeris.erp.base.Config;
import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Json;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.base.Segredo;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.SecureRandom;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.locks.ReentrantLock;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Extrato e saldo diário direto da API do banco (banco_api.py) — Banco Inter (API Banking v2) e, pela conta, o Itaú
 * (BancoItau). OAuth2 client_credentials com mTLS; escopo só de leitura. As linhas entram pela mesma regra do arquivo
 * (BancoImportacao.gravarLinhas). Segredos cifrados com base/Segredo; o .pfx fica na pasta de dados/bancos.
 * A chamada HTTP real fica isolada em Ganchos.chamarRest (padrão: Certificados.chamarRest); os testes passam `executar`.
 */
public final class BancoApi {
    private BancoApi() {}

    private static final Logger LOG = LoggerFactory.getLogger(BancoApi.class);

    public static final Map<String, String> INTER = Map.of("producao", "https://cdpj.partners.bancointer.com.br",
            "homologacao", "https://cdpj-sandbox.partners.uatinter.co");
    public static final Map<String, String> BANCOS = Map.of("inter", "Banco Inter");
    public static final int DIAS_BUSCA = 7;
    static final Map<Long, Object[]> TOKENS = new ConcurrentHashMap<>();     // conta_id -> (token, expira_em em segundos)
    static final ReentrantLock TRAVA = new ReentrantLock();

    /** Simulador do banco para testes: (método, url, corpo, cabeçalhos) -> {código, corpo}. */
    @FunctionalInterface
    public interface Executar {
        Object[] chamar(String metodo, String url, String corpo, Map<String, String> cab);
    }

    static String agora() {
        return Py.agoraIso();
    }

    static Path dir() {
        Path p = Config.pastaDados().resolve("bancos");
        try {
            Files.createDirectories(p);
        } catch (java.io.IOException e) {
            throw new IllegalStateException(e);
        }
        return p;
    }

    static String bancoDaConta(Conexao con, Object contaId) {
        Row r = con.execute("SELECT banco FROM contas_fin WHERE id=?", Py.toInt(contaId)).fetchone();
        if (r == null) throw new IllegalArgumentException("Conta não encontrada.");
        if (BancoItau.ehItau(r.get("banco"))) return "itau";
        String b = Py.s(r.get("banco")).toLowerCase();
        return b.contains("inter") ? "inter" : b;
    }

    /** Situação da API da conta, sem nenhum segredo. */
    public static Map<String, Object> integracao(Conexao con, long contaId) {
        Row r = con.execute("SELECT * FROM banco_api WHERE conta_id=?", contaId).fetchone();
        Map<String, Object> d = r != null ? r.dict() : Py.map("conta_id", contaId, "ativo", 0L);
        Row s = con.execute("SELECT data, saldo, bloqueado, limite, consultado_em FROM banco_saldo WHERE conta_id=? ORDER BY data DESC LIMIT 1", contaId).fetchone();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("conta_id", d.get("conta_id"));
        out.put("banco", Py.truthy(d.get("banco")) ? d.get("banco") : bancoDaConta(con, contaId));
        out.put("ambiente", Py.or(d.get("ambiente"), "producao"));
        out.put("client_id", Py.or(d.get("client_id"), ""));
        out.put("tem_segredo", Py.truthy(d.get("segredo_cifrado")));
        out.put("tem_certificado", Py.truthy(d.get("pfx_path")));
        out.put("titular", d.get("titular"));
        out.put("valido_ate", d.get("valido_ate"));
        out.put("conta_corrente", Py.or(d.get("conta_corrente"), ""));
        out.put("ativo", Py.truthy(d.get("ativo")));
        out.put("ultimo_sync", d.get("ultimo_sync"));
        out.put("ultimo_erro", d.get("ultimo_erro"));
        out.put("saldo_banco", s != null ? s.dict() : null);
        if (bancoDaConta(con, contaId).equals("itau")) {
            out.put("credenciais", BancoItau.credenciais(con, contaId));
            out.put("cobranca", BancoItau.cobranca(con, contaId));
            out.put("servicos", BancoItau.SERVICOS);
        }
        return out;
    }

    static Map<String, Object> salvarItau(Conexao con, long contaId, Map<String, Object> d) {
        if (Py.truthy(d.get("cobranca"))) BancoItau.salvarCobranca(con, contaId, Py.asMap(d.get("cobranca")));
        if (!Py.s(d.get("token_temporario")).strip().isEmpty()) {
            BancoItau.ativar(con, contaId, Py.s(d.get("servico")), d.get("client_id"), d.get("token_temporario"), null);
        }
        long ligar = Py.truthy(d.get("ativo")) ? 1 : 0;
        if (ligar == 1 && con.execute("SELECT 1 FROM banco_cred WHERE conta_id=? AND servico='extrato'", contaId).fetchone() == null) ligar = 0;
        long lg = ligar;
        Db.comTrava(() -> {
            con.execute("INSERT INTO banco_api (conta_id, banco, ambiente, ativo, atualizado_em) VALUES (?,?,?,?,?) ON CONFLICT(conta_id) "
                    + "DO UPDATE SET banco=excluded.banco, ativo=excluded.ativo, atualizado_em=excluded.atualizado_em", contaId, "itau", "producao", lg, agora());
            con.commit();
        });
        return integracao(con, contaId);
    }

    /** Grava o que veio da tela: client_id, client_secret (só se trocar), certificado .crt + .key (base64), conta corrente, ambiente, ligado. */
    public static Map<String, Object> salvar(Conexao con, long contaId, Map<String, Object> d) {
        String banco = bancoDaConta(con, contaId);
        if (banco.equals("itau")) return salvarItau(con, contaId, d);
        if (!BANCOS.containsKey(banco)) throw new IllegalArgumentException("Por enquanto só o Inter e o Itaú têm busca automática pela API.");
        Row ra = con.execute("SELECT * FROM banco_api WHERE conta_id=?", contaId).fetchone();
        Map<String, Object> atual = ra != null ? ra.dict() : new LinkedHashMap<>();
        Map<String, Object> campos = new LinkedHashMap<>();
        campos.put("banco", banco);
        campos.put("ambiente", INTER.containsKey(Py.s(d.get("ambiente"))) ? d.get("ambiente") : Py.or(atual.get("ambiente"), "producao"));
        campos.put("client_id", Py.s(d.get("client_id") != null ? d.get("client_id") : Py.or(atual.get("client_id"), "")).strip());
        campos.put("segredo_cifrado", atual.get("segredo_cifrado"));
        campos.put("pfx_path", atual.get("pfx_path"));
        campos.put("pfx_senha_cifrada", atual.get("pfx_senha_cifrada"));
        campos.put("titular", atual.get("titular"));
        campos.put("valido_ate", atual.get("valido_ate"));
        String cc = Py.s(d.get("conta_corrente") != null ? d.get("conta_corrente") : Py.or(atual.get("conta_corrente"), "")).replaceAll("\\D", "")
                .replaceFirst("^0+", "");
        campos.put("conta_corrente", cc);
        campos.put("ativo", Py.truthy(d.containsKey("ativo") ? d.get("ativo") : atual.get("ativo")) ? 1L : 0L);
        if (!Py.s(d.get("client_secret")).strip().isEmpty()) campos.put("segredo_cifrado", Segredo.proteger(Py.str(d.get("client_secret")).strip()));
        if (Py.truthy(d.get("crt_base64")) && Py.truthy(d.get("key_base64"))) {
            String senha = senhaAleatoria();
            Path destino = dir().resolve("conta_" + contaId + ".pfx");
            Map<String, Object> info = Ganchos.pemParaPfx.converter(Base64.getMimeDecoder().decode(Py.str(d.get("crt_base64"))),
                    Base64.getMimeDecoder().decode(Py.str(d.get("key_base64"))), destino, senha);
            campos.put("pfx_path", destino.toString());
            campos.put("pfx_senha_cifrada", Segredo.proteger(senha));
            campos.put("titular", info.get("titular"));
            campos.put("valido_ate", info.get("valido_ate"));
        }
        if (Py.toInt(campos.get("ativo")) == 1 && !(Py.truthy(campos.get("client_id")) && Py.truthy(campos.get("segredo_cifrado")) && Py.truthy(campos.get("pfx_path")))) {
            throw new IllegalArgumentException("Para ligar, preencha Client ID, Client Secret e envie o certificado (.crt e .key) do Inter.");
        }
        Db.comTrava(() -> {
            con.execute("INSERT INTO banco_api (conta_id, banco, ambiente, client_id, segredo_cifrado, pfx_path, pfx_senha_cifrada, conta_corrente, "
                            + "titular, valido_ate, ativo, atualizado_em) VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(conta_id) DO UPDATE SET "
                            + "banco=excluded.banco, ambiente=excluded.ambiente, client_id=excluded.client_id, segredo_cifrado=excluded.segredo_cifrado, "
                            + "pfx_path=excluded.pfx_path, pfx_senha_cifrada=excluded.pfx_senha_cifrada, conta_corrente=excluded.conta_corrente, "
                            + "titular=excluded.titular, valido_ate=excluded.valido_ate, ativo=excluded.ativo, atualizado_em=excluded.atualizado_em",
                    contaId, campos.get("banco"), campos.get("ambiente"), campos.get("client_id"), campos.get("segredo_cifrado"), campos.get("pfx_path"),
                    campos.get("pfx_senha_cifrada"), campos.get("conta_corrente"), campos.get("titular"), campos.get("valido_ate"), campos.get("ativo"), agora());
            con.commit();
        });
        TOKENS.remove(contaId);
        return integracao(con, contaId);
    }

    /** secrets.token_urlsafe(18) */
    static String senhaAleatoria() {
        byte[] b = new byte[18];
        new SecureRandom().nextBytes(b);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(b);
    }

    // ------------------------------------------------------------------ chamadas ao Inter
    static Map<String, Object> cred(Conexao con, long contaId) {
        Row r = con.execute("SELECT * FROM banco_api WHERE conta_id=?", contaId).fetchone();
        if (r == null || !Py.truthy(r.get("pfx_path")) || !Py.truthy(r.get("segredo_cifrado"))) {
            throw new IllegalArgumentException("Esta conta ainda não tem as credenciais da API do banco.");
        }
        Map<String, Object> c = r.dict();
        c.put("segredo", Segredo.abrir(r.s("segredo_cifrado")));
        c.put("pfx_senha", Segredo.abrir(r.s("pfx_senha_cifrada")));
        return c;
    }

    /** O único ponto que fala com o Inter (rede): isolado aqui; nos testes, `executar` simula o banco. */
    static Object[] chamar(Map<String, Object> c, String metodo, String caminho, String corpo, Map<String, String> cab, boolean form, Executar executar) {
        String url = INTER.get(Py.s(Py.or(c.get("ambiente"), "producao"))) + caminho;
        if (executar != null) return executar.chamar(metodo, url, corpo, cab == null ? new LinkedHashMap<>() : cab);
        return Ganchos.chamarRest.chamar(Py.str(c.get("pfx_path")), Py.str(c.get("pfx_senha")), metodo, url, corpo, cab, form);
    }

    static String form(Map<String, String> m) {
        List<String> ps = new ArrayList<>();
        for (Map.Entry<String, String> e : m.entrySet()) {
            ps.add(URLEncoder.encode(e.getKey(), StandardCharsets.UTF_8) + "=" + URLEncoder.encode(Py.s(e.getValue()), StandardCharsets.UTF_8));
        }
        return String.join("&", ps);
    }

    static String token(Map<String, Object> c, Executar executar) {
        long cid = Py.toInt(c.get("conta_id"));
        Object[] t = TOKENS.get(cid);
        double agoraS = System.currentTimeMillis() / 1000.0;
        if (t != null && (Double) t[1] > agoraS + 60) return (String) t[0];
        Map<String, String> f = new LinkedHashMap<>();
        f.put("client_id", Py.s(c.get("client_id")));
        f.put("client_secret", Py.s(c.get("segredo")));
        f.put("grant_type", "client_credentials");
        f.put("scope", "extrato.read");
        Object[] r = chamar(c, "POST", "/oauth/v2/token", form(f), null, true, executar);
        int codigo = ((Number) r[0]).intValue();
        if (codigo != 200) {
            throw new IllegalArgumentException("O Inter recusou o acesso (HTTP " + codigo + "): " + msg((String) r[1]) + " — confira Client ID, Client Secret, "
                    + "o certificado e se a integração tem a permissão de extrato.");
        }
        Map<String, Object> d = Py.asMap(Json.ler((String) r[1]));
        TOKENS.put(cid, new Object[]{Py.str(d.get("access_token")), agoraS + Py.toInt(Py.or(d.get("expires_in"), 3600L))});
        return Py.str(d.get("access_token"));
    }

    static String msg(String resp) {
        try {
            Object o = Json.ler(resp);
            if (o instanceof Map<?, ?> m) {
                Object v = Py.or(m.get("detail"), Py.or(m.get("title"), m.get("message")));
                if (Py.truthy(v)) return Py.str(v);
                String s = Json.dumps(o);
                return s.length() > 200 ? s.substring(0, 200) : s;
            }
            String s = Py.str(o);
            return s.length() > 200 ? s.substring(0, 200) : s;
        } catch (RuntimeException e) {
            String s = Py.s(resp);
            return s.length() > 200 ? s.substring(0, 200) : s;
        }
    }

    static Map<String, Object> get(Map<String, Object> c, String caminho, Executar executar) {
        Map<String, String> cab = new LinkedHashMap<>();
        cab.put("Authorization", "Bearer " + token(c, executar));
        if (Py.truthy(c.get("conta_corrente"))) cab.put("x-conta-corrente", Py.str(c.get("conta_corrente")));
        Object[] r = chamar(c, "GET", caminho, null, cab, false, executar);
        if (((Number) r[0]).intValue() == 401) {
            TOKENS.remove(Py.toInt(c.get("conta_id")));
            cab.put("Authorization", "Bearer " + token(c, executar));
            r = chamar(c, "GET", caminho, null, cab, false, executar);
        }
        int codigo = ((Number) r[0]).intValue();
        if (codigo != 200) throw new IllegalArgumentException("O Inter não devolveu os dados (HTTP " + codigo + "): " + msg((String) r[1]));
        return Py.asMap(Json.ler((String) r[1]));
    }

    /** Transações da API -> linhas do extrato no padrão do CSV do Inter (Título: "descrição"). */
    public static List<Map<String, Object>> linhasInter(Object transacoes) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (Object o : Py.asList(transacoes)) {
            Map<String, Object> t = Py.asMap(o);
            double v = Py.num(Py.str(Py.or(t.get("valor"), "0")).replace(",", "."));
            v = Py.s(t.get("tipoOperacao")).toUpperCase().equals("D") ? -Math.abs(v) : Math.abs(v);
            String data = Py.s(Py.or(t.get("dataEntrada"), Py.or(t.get("dataTransacao"), Py.or(t.get("dataInclusao"), ""))));
            data = data.length() > 10 ? data.substring(0, 10) : data;
            if (data.isEmpty() || Math.abs(v) < 0.005) continue;
            String tit = Py.s(t.get("titulo")).strip(), desc = Py.s(t.get("descricao")).strip();
            String d = !tit.isEmpty() && !desc.isEmpty() ? tit + ": \"" + desc + "\"" : (!tit.isEmpty() ? tit : desc);
            out.add(Py.map("data", data, "descricao", d, "valor", Py.round(v, 2)));
        }
        return out;
    }

    static String rotuloApi(String banco) {
        String a = agora();
        return "API " + banco + " " + a.substring(0, 16).replace('T', ' ');
    }

    /** Busca o extrato dos últimos `dias` e o saldo do dia (e o fechamento de ontem); grava só o que é novo. */
    public static Map<String, Object> sincronizar(Conexao con, long contaId, int dias, LocalDate hoje, Executar executar) {
        if (bancoDaConta(con, contaId).equals("itau")) return BancoItau.sincronizar(con, contaId, dias, hoje, executar);
        if (hoje == null) hoje = LocalDate.now();
        Map<String, Object> c = cred(con, contaId);
        try {
            LocalDate ini = hoje.minusDays(Math.min(dias, 89));
            Map<String, Object> ext = get(c, "/banking/v2/extrato?dataInicio=" + ini + "&dataFim=" + hoje, executar);
            List<Map<String, Object>> linhas = linhasInter(ext.get("transacoes"));
            Map<String, Object> r = BancoImportacao.gravarLinhas(con, contaId, rotuloApi("Inter"), linhas, null, false);
            Map<String, Object> s = get(c, "/banking/v2/saldo", executar);
            double bloq = 0;
            for (String k : List.of("bloqueadoCheque", "bloqueadoJudicialmente", "bloqueadoAdministrativo")) bloq += Py.num(s.get(k));
            gravarSaldo(con, contaId, hoje, Py.num(s.get("disponivel")), bloq, Py.num(s.get("limite")));
            LocalDate ontem = hoje.minusDays(1);
            if (con.execute("SELECT 1 FROM banco_saldo WHERE conta_id=? AND data=?", contaId, ontem.toString()).fetchone() == null) {
                Map<String, Object> so = get(c, "/banking/v2/saldo?dataSaldo=" + ontem, executar);
                gravarSaldo(con, contaId, ontem, Py.num(so.get("disponivel")), null, null);
            }
            status(con, contaId, null);
            return Py.map("conta_id", contaId, "lidas", (long) linhas.size(), "novas", r.get("novas"), "repetidas", r.get("repetidas"),
                    "saldo", Py.num(s.get("disponivel")));
        } catch (RuntimeException e) {
            String m = Py.s(e.getMessage());
            status(con, contaId, m.length() > 400 ? m.substring(0, 400) : m);
            throw e;
        }
    }

    static void gravarSaldo(Conexao con, long contaId, LocalDate data, double saldo, Double bloq, Double limite) {
        Db.comTrava(() -> {
            con.execute("INSERT INTO banco_saldo (conta_id, data, saldo, bloqueado, limite, consultado_em) VALUES (?,?,?,?,?,?) "
                    + "ON CONFLICT(conta_id, data) DO UPDATE SET saldo=excluded.saldo, bloqueado=COALESCE(excluded.bloqueado, banco_saldo.bloqueado), "
                    + "limite=COALESCE(excluded.limite, banco_saldo.limite), consultado_em=excluded.consultado_em",
                    contaId, data.toString(), Py.round(saldo, 2), bloq, limite, agora());
            con.commit();
        });
    }

    static void status(Conexao con, long contaId, String erro) {
        Db.comTrava(() -> {
            con.execute("UPDATE banco_api SET ultimo_sync=?, ultimo_erro=? WHERE conta_id=?", agora(), erro, contaId);
            con.commit();
        });
    }

    public static List<Object> sincronizarTodas(Conexao con, Executar executar) {
        List<Object> out = new ArrayList<>();
        TRAVA.lock();
        try {
            for (Row r : con.execute("SELECT conta_id FROM banco_api WHERE ativo=1").fetchall()) {
                try {
                    out.add(sincronizar(con, r.lng("conta_id"), DIAS_BUSCA, null, executar));
                } catch (RuntimeException e) {
                    out.add(Py.map("conta_id", r.get("conta_id"), "erro", Py.s(e.getMessage())));
                }
            }
        } finally {
            TRAVA.unlock();
        }
        if (con.execute("SELECT 1 FROM banco_boletos WHERE situacao='emitido' LIMIT 1").fetchone() != null) {
            try {
                out.add(Py.map("boletos", BancoItau.atualizarBoletos(con, executar)));
            } catch (RuntimeException e) {
                out.add(Py.map("boletos", Py.map("erro", Py.s(e.getMessage()))));
            }
        }
        return out;
    }

    // ------------------------------------------------------------------ rotina: 7h e de hora em hora (8h–18h), dia útil
    /** Rótulo do horário de busca em que `agora` cai (ex.: '2026-11-18 09h'), ou null fora da rotina. */
    public static String horarioDeBuscar(LocalDateTime agora) {
        if (agora.getDayOfWeek() == DayOfWeek.SATURDAY || agora.getDayOfWeek() == DayOfWeek.SUNDAY || agora.getHour() < 7 || agora.getHour() > 18) {
            return null;
        }
        return agora.format(DateTimeFormatter.ofPattern("yyyy-MM-dd")) + " " + String.format("%02dh", agora.getHour());
    }

    private static volatile Thread rotina;

    /** Liga a rotina (uma vez): a cada minuto confere o horário; no horário novo busca as contas ligadas e os boletos em aberto. */
    public static synchronized void iniciarRotina() {
        if (rotina != null) return;
        Thread t = new Thread(() -> {
            String feito = null;
            while (!Thread.currentThread().isInterrupted()) {
                try {
                    Thread.sleep(60_000);
                } catch (InterruptedException e) {
                    return;
                }
                try {
                    String rot = horarioDeBuscar(LocalDateTime.now());
                    if (rot == null || rot.equals(feito)) continue;
                    try (Conexao con = Db.connect()) {
                        if (con.execute("SELECT 1 FROM banco_api WHERE ativo=1 UNION ALL SELECT 1 FROM banco_boletos WHERE situacao='emitido' LIMIT 1")
                                .fetchone() != null) sincronizarTodas(con, null);
                    }
                    feito = rot;
                } catch (Exception e) {
                    LOG.error("rotina do banco", e);
                }
            }
        }, "banco-api-rotina");
        t.setDaemon(true);
        t.start();
        rotina = t;
    }
}
