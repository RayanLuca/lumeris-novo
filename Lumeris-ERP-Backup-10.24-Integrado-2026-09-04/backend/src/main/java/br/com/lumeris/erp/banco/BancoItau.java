package br.com.lumeris.erp.banco;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.DbErro;
import br.com.lumeris.erp.base.Json;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.base.Segredo;
import br.com.lumeris.erp.base.Trilha;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.locks.ReentrantLock;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Banco Itaú pela API (banco_itau.py): extrato e saldo da conta corrente e boleto registrado com Pix (BoleCode).
 * Credencial + token provisório -> chave nova, certificado dinâmico (CSR enviado ao Itaú), client_secret e .pfx protegido;
 * depois OAuth2 client_credentials com mTLS e chamadas com Bearer + x-itau-apikey.
 * Toda chamada de rede está isolada: pedirCertificado (sem mTLS) e http (Ganchos.chamarRest); os testes passam `executar`.
 */
public final class BancoItau {
    private BancoItau() {}

    public static final Map<String, String> URLS = Map.of(
            "token", "https://sts.itau.com.br/api/oauth/token",
            "certificado", "https://sts.itau.com.br/seguranca/v1/certificado/solicitacao",
            "extrato", "https://account-statement.api.itau.com/account-statement/v1",
            "boleto_emitir", "https://api.itau.com.br/cash_management/v2/boletos",
            "boleto_consultar", "https://secure.api.cloud.itau.com.br/boletoscash/v2/boletos",
            "boleto_baixar", "https://api.itau.com.br/cash_management/v2/boletos/{id_boleto}/baixa");
    public static final Map<String, Object> SERVICOS = Py.map("extrato", "Extrato e saldo", "cobranca", "Cobrança (boleto com Pix)", "pix", "Pix");
    static final Map<String, String> RESERVA = new LinkedHashMap<>();

    static {
        RESERVA.put("pix", "cobranca");
        RESERVA.put("cobranca", "pix");
        RESERVA.put("extrato", null);
    }

    public static final String CARTEIRA_PADRAO = "109";
    public static final String ESPECIE_PADRAO = "99";
    public static final int DIAS_BUSCA = 7;
    static final Map<String, Object[]> TOKENS = new ConcurrentHashMap<>();
    static final ReentrantLock TRAVA_BOLETOS = new ReentrantLock();

    static String agora() {
        return Py.agoraIso();
    }

    public static boolean ehItau(Object banco) {
        String b = Py.s(banco).toLowerCase();
        return b.contains("itau") || b.contains("itaú") || b.strip().equals("341");
    }

    static Map<String, Object> conta(Conexao con, long contaId) {
        Row r = con.execute("SELECT * FROM contas_fin WHERE id=?", contaId).fetchone();
        if (r == null) throw new IllegalArgumentException("Conta não encontrada.");
        if (!ehItau(r.get("banco"))) throw new IllegalArgumentException("Esta conta não é do Itaú.");
        return r.dict();
    }

    static String soDig(Object s) {
        return Py.s(s).replaceAll("\\D", "");
    }

    static String corte(String s, int n) {
        return s.length() > n ? s.substring(0, n) : s;
    }

    // ------------------------------------------------------------------ dados da conta
    public static Map<String, Object> cobranca(Conexao con, long contaId) {
        Row r = con.execute("SELECT * FROM banco_cobranca WHERE conta_id=?", contaId).fetchone();
        Map<String, Object> d = r != null ? r.dict() : new LinkedHashMap<>();
        return Py.map("agencia", Py.or(d.get("agencia"), ""), "conta", Py.or(d.get("conta"), ""), "carteira", Py.or(d.get("carteira"), CARTEIRA_PADRAO),
                "chave_pix", Py.or(d.get("chave_pix"), ""), "multa_pct", d.get("multa_pct"), "juros_mes_pct", d.get("juros_mes_pct"),
                "especie", Py.or(d.get("especie"), ESPECIE_PADRAO));
    }

    static Double pct(Object v, String nome, double teto) {
        if (BancoBase.vazio(v)) return null;
        double x = Py.num(v);
        if (x < 0 || x > teto) throw new IllegalArgumentException(nome + ": entre 0 e " + Py.str(teto).replaceAll("\\.0$", "") + "%.");
        double r = Py.round(x, 4);
        return r == 0.0 ? null : r;
    }

    public static Map<String, Object> salvarCobranca(Conexao con, long contaId, Map<String, Object> d) {
        conta(con, contaId);
        String ag = soDig(d.get("agencia")), cc = soDig(d.get("conta"));
        if (ag.length() != 4) throw new IllegalArgumentException("Agência: 4 números.");
        if (cc.length() < 2 || cc.length() > 8) throw new IllegalArgumentException("Conta: número com o dígito (ex.: 99421-6).");
        String cart = soDig(d.get("carteira")).isEmpty() ? CARTEIRA_PADRAO : soDig(d.get("carteira"));
        String esp = soDig(d.get("especie")).isEmpty() ? ESPECIE_PADRAO : soDig(d.get("especie"));
        Double multa = pct(d.get("multa_pct"), "Multa", 2), juros = pct(d.get("juros_mes_pct"), "Juros ao mês", 10);
        Db.comTrava(() -> {
            con.execute("INSERT INTO banco_cobranca (conta_id, agencia, conta, carteira, chave_pix, multa_pct, juros_mes_pct, especie, atualizado_em) "
                            + "VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(conta_id) DO UPDATE SET agencia=excluded.agencia, conta=excluded.conta, "
                            + "carteira=excluded.carteira, chave_pix=excluded.chave_pix, multa_pct=excluded.multa_pct, "
                            + "juros_mes_pct=excluded.juros_mes_pct, especie=excluded.especie, atualizado_em=excluded.atualizado_em",
                    contaId, ag, cc.substring(0, cc.length() - 1) + "-" + cc.substring(cc.length() - 1), cart, Py.s(d.get("chave_pix")).strip(),
                    multa, juros, esp, agora());
            con.commit();
        });
        return cobranca(con, contaId);
    }

    /** id_beneficiario / statement_id: agência(4) + conta(7, com zeros) + dígito. */
    static String ids(Map<String, Object> cfg) {
        String ag = soDig(cfg.get("agencia")), cc = soDig(cfg.get("conta"));
        if (ag.length() != 4 || cc.length() < 2) throw new IllegalArgumentException("Preencha agência e conta do Itaú (botão API da conta, na Conciliação).");
        String sem = cc.substring(0, cc.length() - 1);
        return ag + "0".repeat(Math.max(0, 7 - sem.length())) + sem + cc.substring(cc.length() - 1);
    }

    // ------------------------------------------------------------------ credenciais e certificado dinâmico
    public static Map<String, Object> credenciais(Conexao con, long contaId) {
        Map<String, Object> out = new LinkedHashMap<>();
        for (String s : SERVICOS.keySet()) {
            Row r = con.execute("SELECT client_id, titular, valido_ate, atualizado_em FROM banco_cred WHERE conta_id=? AND servico=?", contaId, s).fetchone();
            out.put(s, Py.map("nome", SERVICOS.get(s), "ativa", r != null, "client_id", r != null ? Py.or(r.get("client_id"), "") : "",
                    "valido_ate", r != null ? r.get("valido_ate") : null, "atualizado_em", r != null ? r.get("atualizado_em") : null));
        }
        return out;
    }

    static String[] assunto(Conexao con, Map<String, Object> conta) {
        Row raw = con.execute("SELECT dados FROM fiscal_empresas WHERE empresa=?", conta.get("empresa")).fetchone();
        Map<String, Object> dados;
        try {
            dados = raw != null ? Py.asMap(Json.ler(raw.s("dados"))) : new LinkedHashMap<>();
        } catch (RuntimeException e) {
            dados = new LinkedHashMap<>();
        }
        return new String[]{limpo(Py.or(dados.get("razao"), conta.get("empresa"))), limpo(Py.or(dados.get("municipio"), "Sorocaba")),
                limpo(Py.or(dados.get("uf"), "SP"))};
    }

    static String limpo(Object s) {
        return corte(Py.s(s).replaceAll("[^A-Za-z0-9 .-]", ""), 60).strip();
    }

    @FunctionalInterface
    public interface Abrir {
        /** POST do CSR: devolve o corpo da resposta, ou lança IllegalArgumentException com a mensagem do Python. */
        String post(String url, String csr, String tokenTemporario);
    }

    /** POST do CSR ao Itaú (sem certificado de cliente). Chamada de rede isolada; testes passam `abrir`. */
    static String pedirCertificado(String tokenTemporario, String csr, Abrir abrir) {
        if (abrir != null) return abrir.post(URLS.get("certificado"), csr, tokenTemporario);
        try {
            HttpClient cli = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(60)).build();
            HttpRequest req = HttpRequest.newBuilder(URI.create(URLS.get("certificado"))).timeout(Duration.ofSeconds(60))
                    .header("Content-Type", "text/plain").header("Authorization", "Bearer " + tokenTemporario.strip())
                    .POST(HttpRequest.BodyPublishers.ofString(csr)).build();
            HttpResponse<String> r = cli.send(req, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            if (r.statusCode() >= 400) {
                if (r.statusCode() == 401 || r.statusCode() == 403) {
                    throw new IllegalArgumentException("O Itaú recusou o token provisório: ele vale 7 dias e só pode ser usado uma vez. "
                            + "Peça um novo à Implantação Técnica do Itaú.");
                }
                throw new IllegalArgumentException("O Itaú não gerou o certificado (HTTP " + r.statusCode() + "): " + corte(r.body(), 300));
            }
            return r.body();
        } catch (IllegalArgumentException e) {
            throw e;
        } catch (java.io.IOException e) {
            throw new IllegalArgumentException("Sem acesso ao Itaú: " + e.getMessage());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalArgumentException("Sem acesso ao Itaú: interrompido");
        }
    }

    /** (client_secret, certificado PEM) da resposta do Itaú — texto "Secret: …" + PEM, ou JSON. */
    public static String[] lerRespostaCertificado(String texto) {
        try {
            Object o = Json.ler(texto);
            if (o instanceof Map<?, ?> d) {
                Object sec = Py.or(d.get("client_secret"), Py.or(d.get("secret"), d.get("clientSecret")));
                String crt = Py.s(Py.or(d.get("certificate"), Py.or(d.get("certificado"), "")));
                if (Py.truthy(sec) && crt.contains("BEGIN CERTIFICATE")) return new String[]{Py.str(sec), crt};
            }
        } catch (RuntimeException e) {
            // não é JSON
        }
        Matcher m = Pattern.compile("secret\\s*[:=]\\s*\"?([A-Za-z0-9._~+/=-]+)", Pattern.CASE_INSENSITIVE).matcher(texto);
        Matcher c = Pattern.compile("-----BEGIN CERTIFICATE-----.+?-----END CERTIFICATE-----", Pattern.DOTALL).matcher(texto);
        if (!m.find() || !c.find()) throw new IllegalArgumentException("A resposta do Itaú não trouxe o certificado e a senha (client secret). Nada foi gravado.");
        return new String[]{m.group(1), c.group(0)};
    }

    /** Um botão: credencial + token provisório do e-mail do Itaú -> chave nova, certificado dinâmico, client_secret e .pfx protegido. */
    public static Map<String, Object> ativar(Conexao con, long contaId, String servico, Object clientId0, Object token0, Abrir abrir) {
        Map<String, Object> conta = conta(con, contaId);
        if (!SERVICOS.containsKey(servico)) throw new IllegalArgumentException("Escolha qual API do Itaú esta credencial libera.");
        String clientId = Py.s(clientId0).strip(), token = Py.s(token0).strip();
        if (clientId.isEmpty() || token.isEmpty()) throw new IllegalArgumentException("Cole a CREDENCIAL e o TOKEN que vieram no e-mail do Itaú.");
        String[] a = assunto(con, conta);
        Path tmp;
        try {
            tmp = Files.createTempDirectory("lumeris-itau");
        } catch (java.io.IOException e) {
            throw new IllegalStateException(e);
        }
        String sec, senha;
        Path destino;
        Map<String, Object> info;
        try {
            Path chave = tmp.resolve("itau.key");
            String csr = Ganchos.gerarCsr.gerar("CN=" + clientId + ", OU=" + a[0] + ", L=" + a[1] + ", S=" + a[2] + ", C=BR", chave);
            String[] sc = lerRespostaCertificado(pedirCertificado(token, csr, abrir));
            sec = sc[0];
            senha = BancoApi.senhaAleatoria();
            destino = BancoApi.dir().resolve("itau_" + contaId + "_" + servico + ".pfx");
            info = Ganchos.pemParaPfx.converter(sc[1].getBytes(StandardCharsets.UTF_8), Files.readAllBytes(chave), destino, senha);
        } catch (java.io.IOException e) {
            throw new IllegalStateException(e);
        } finally {
            try {
                Files.deleteIfExists(tmp.resolve("itau.key"));
                Files.deleteIfExists(tmp);
            } catch (java.io.IOException ignored) {
                // pasta temporária
            }
        }
        Map<String, Object> inf = info == null ? new LinkedHashMap<>() : info;
        Db.comTrava(() -> {
            con.execute("INSERT INTO banco_cred (conta_id, servico, client_id, segredo_cifrado, pfx_path, pfx_senha_cifrada, titular, valido_ate, "
                            + "atualizado_em) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(conta_id, servico) DO UPDATE SET client_id=excluded.client_id, "
                            + "segredo_cifrado=excluded.segredo_cifrado, pfx_path=excluded.pfx_path, pfx_senha_cifrada=excluded.pfx_senha_cifrada, "
                            + "titular=excluded.titular, valido_ate=excluded.valido_ate, atualizado_em=excluded.atualizado_em",
                    contaId, servico, clientId, Segredo.proteger(sec), destino.toString(), Segredo.proteger(senha), inf.get("titular"), inf.get("valido_ate"), agora());
            con.commit();
        });
        TOKENS.remove(contaId + "|" + servico);
        return credenciais(con, contaId);
    }

    static Map<String, Object> cred(Conexao con, long contaId, String servico) {
        for (String s : new String[]{servico, RESERVA.get(servico)}) {
            if (s == null) continue;
            Row r = con.execute("SELECT * FROM banco_cred WHERE conta_id=? AND servico=?", contaId, s).fetchone();
            if (r != null && Py.truthy(r.get("pfx_path")) && Py.truthy(r.get("segredo_cifrado"))) {
                Map<String, Object> c = r.dict();
                c.put("segredo", Segredo.abrir(r.s("segredo_cifrado")));
                c.put("pfx_senha", Segredo.abrir(r.s("pfx_senha_cifrada")));
                c.put("servico", servico);
                return c;
            }
        }
        throw new IllegalArgumentException("Esta conta ainda não tem a credencial do Itaú para " + SERVICOS.get(servico) + ".");
    }

    // ------------------------------------------------------------------ chamadas
    /** O único ponto que fala com o Itaú com mTLS: Ganchos.chamarRest; nos testes, `executar` simula o banco. */
    static Object[] http(Map<String, Object> c, String metodo, String url, String corpo, Map<String, String> cab, boolean form, BancoApi.Executar executar) {
        if (executar != null) return executar.chamar(metodo, url, corpo, cab == null ? new LinkedHashMap<>() : cab);
        return Ganchos.chamarRest.chamar(Py.str(c.get("pfx_path")), Py.str(c.get("pfx_senha")), metodo, url, corpo, cab, form);
    }

    static String msg(String resp) {
        try {
            Object o = Json.ler(resp);
            if (o instanceof Map<?, ?> d) {
                List<String> det = new ArrayList<>();
                for (Object x : Py.asList(Py.or(d.get("campos"), Py.or(d.get("fields"), List.of())))) {
                    if (x instanceof Map<?, ?> xm) {
                        det.add(Py.str(Py.or(xm.get("campo"), xm.get("field"))) + ": " + Py.str(Py.or(xm.get("mensagem"), xm.get("message"))));
                    }
                }
                Object base = Py.or(d.get("mensagem"), Py.or(d.get("message"), Py.or(d.get("detail"), d.get("title"))));
                String b = Py.truthy(base) ? Py.str(base) : corte(Json.dumps(o), 200);
                return b + (det.isEmpty() ? "" : " (" + String.join("; ", det) + ")");
            }
            return corte(Py.str(o), 200);
        } catch (RuntimeException e) {
            return corte(Py.s(resp), 200);
        }
    }

    static String token(Map<String, Object> c, BancoApi.Executar executar) {
        String k = Py.toInt(c.get("conta_id")) + "|" + c.get("servico");
        Object[] t = TOKENS.get(k);
        double agoraS = System.currentTimeMillis() / 1000.0;
        if (t != null && (Double) t[1] > agoraS + 60) return (String) t[0];
        Map<String, String> f = new LinkedHashMap<>();
        f.put("grant_type", "client_credentials");
        f.put("client_id", Py.s(c.get("client_id")));
        f.put("client_secret", Py.s(c.get("segredo")));
        Object[] r = http(c, "POST", URLS.get("token"), BancoApi.form(f), null, true, executar);
        int codigo = ((Number) r[0]).intValue();
        if (codigo != 200) {
            throw new IllegalArgumentException("O Itaú recusou o acesso (HTTP " + codigo + "): " + msg((String) r[1]) + " — confira se a credencial está ativa "
                    + "(o Itaú leva até 2 dias úteis para liberar depois de gerar o certificado).");
        }
        Map<String, Object> d = Py.asMap(Json.ler((String) r[1]));
        TOKENS.put(k, new Object[]{Py.str(d.get("access_token")), agoraS + Py.toInt(Py.or(d.get("expires_in"), 300L))});
        return Py.str(d.get("access_token"));
    }

    static Map<String, String> cab(Map<String, Object> c, BancoApi.Executar executar) {
        Map<String, String> h = new LinkedHashMap<>();
        h.put("Authorization", "Bearer " + token(c, executar));
        h.put("x-itau-apikey", Py.s(c.get("client_id")));
        h.put("x-itau-correlationID", UUID.randomUUID().toString());
        h.put("x-itau-flowID", UUID.randomUUID().toString());
        return h;
    }

    static Object[] api(Map<String, Object> c, String metodo, String url, Object corpo, BancoApi.Executar executar) {
        String cj = corpo != null ? Json.dumps(corpo, true, false) : null;
        Object[] r = http(c, metodo, url, cj, cab(c, executar), false, executar);
        if (((Number) r[0]).intValue() == 401) {
            TOKENS.remove(Py.toInt(c.get("conta_id")) + "|" + c.get("servico"));
            r = http(c, metodo, url, cj, cab(c, executar), false, executar);
        }
        return r;
    }

    static void guardar(String nome, long contaId, String resp) {
        try {
            Files.writeString(BancoApi.dir().resolve("itau_" + nome + "_" + contaId + ".json"), resp == null ? "" : resp, StandardCharsets.UTF_8);
        } catch (Exception e) {
            // só para conferência
        }
    }

    // ------------------------------------------------------------------ extrato e saldo
    static final List<String> K_VALOR = List.of("amount", "value", "valor", "transaction_amount", "event_amount", "valor_lancamento");
    static final List<String> K_DATA = List.of("date", "event_date", "transaction_date", "booking_date", "data", "data_lancamento", "accounting_date");
    static final List<String> K_DESC = List.of("description", "event_description", "descricao", "title", "history", "historico", "complement", "complemento");
    static final List<String> K_TIPO = List.of("credit_debit_type", "credit_debit_indicator", "indicator", "nature", "type", "tipo", "operation_type");

    static Object primeiro(Map<?, ?> d, List<String> chaves) {
        for (String k : chaves) {
            if (d.containsKey(k) && !BancoBase.vazio(d.get(k))) {
                Object v = d.get(k);
                if (v instanceof Map<?, ?> m) v = m.containsKey("value") ? m.get("value") : m.get("amount");
                return v;
            }
        }
        return null;
    }

    static void andarEventos(Object x, List<Map<?, ?>> achados) {
        if (x instanceof Map<?, ?> m) {
            if (primeiro(m, K_VALOR) != null && Py.truthy(primeiro(m, K_DATA))) {
                achados.add(m);
                return;
            }
            for (Object v : m.values()) andarEventos(v, achados);
        } else if (x instanceof List<?> l) {
            for (Object v : l) andarEventos(v, achados);
        }
    }

    static double numero(Object v) {
        return (v instanceof Number && !(v instanceof Boolean)) ? ((Number) v).doubleValue() : Py.num(Py.str(v).replace(",", "."));
    }

    public static List<Map<String, Object>> linhasItau(Object resposta) {
        List<Map<?, ?>> evs = new ArrayList<>();
        andarEventos(resposta, evs);
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<?, ?> e : evs) {
            double v = numero(primeiro(e, K_VALOR));
            String tipo = Py.s(primeiro(e, K_TIPO)).strip().toLowerCase();
            if (List.of("d", "debit", "debito", "débito", "saida", "saída").contains(tipo) || tipo.startsWith("deb")) v = -Math.abs(v);
            else if (List.of("c", "credit", "credito", "crédito", "entrada").contains(tipo) || tipo.startsWith("cred")) v = Math.abs(v);
            String data = corte(Py.str(primeiro(e, K_DATA)), 10);
            if (!data.matches("\\d{4}-\\d{2}-\\d{2}") || Math.abs(v) < 0.005) continue;
            out.add(Py.map("data", data, "descricao", corte(Py.s(Py.or(primeiro(e, K_DESC), "Itaú")).strip(), 200), "valor", Py.round(v, 2)));
        }
        return out;
    }

    static final List<String> K_SALDO = List.of("available_amount", "available_balance", "availableAmount", "saldo_disponivel", "available", "balance", "amount");

    static Double saldoDe(Object x) {
        if (x instanceof Map<?, ?> m) {
            for (String k : K_SALDO) {
                if (m.containsKey(k) && !BancoBase.vazio(m.get(k))) {
                    Object v = m.get(k);
                    if (v instanceof Map<?, ?> vm) v = vm.containsKey("value") ? vm.get("value") : vm.get("amount");
                    if (!BancoBase.vazio(v) && !(v instanceof Map) && !(v instanceof List)) return numero(v);
                }
            }
            for (Object v : m.values()) {
                Double r = saldoDe(v);
                if (r != null) return r;
            }
        } else if (x instanceof List<?> l) {
            for (Object v : l) {
                Double r = saldoDe(v);
                if (r != null) return r;
            }
        }
        return null;
    }

    static String qs(Map<String, Object> m) {
        List<String> ps = new ArrayList<>();
        for (Map.Entry<String, Object> e : m.entrySet()) {
            ps.add(URLEncoder.encode(e.getKey(), StandardCharsets.UTF_8) + "=" + URLEncoder.encode(Py.str(e.getValue()), StandardCharsets.UTF_8));
        }
        return String.join("&", ps);
    }

    public static Map<String, Object> sincronizar(Conexao con, long contaId, int dias, LocalDate hoje, BancoApi.Executar executar) {
        if (hoje == null) hoje = LocalDate.now();
        try {
            Map<String, Object> c = cred(con, contaId, "extrato");
            String sid = ids(cobranca(con, contaId));
            LocalDate ini = hoje.minusDays(Math.min(dias, 89));
            List<Map<String, Object>> linhas = new ArrayList<>();
            int pagina = 1;
            while (true) {
                String q = qs(Py.map("type", "current_account", "start_date", ini.toString(), "end_date", hoje.toString(), "page_size", 200L, "page", (long) pagina));
                Object[] r = api(c, "GET", URLS.get("extrato") + "/statements/" + sid + "?" + q, null, executar);
                int codigo = ((Number) r[0]).intValue();
                if (codigo != 200) throw new IllegalArgumentException("O Itaú não devolveu o extrato (HTTP " + codigo + "): " + msg((String) r[1]));
                guardar("extrato", contaId, (String) r[1]);
                Object d = Json.ler((String) r[1]);
                List<Map<String, Object>> novas = linhasItau(d);
                linhas.addAll(novas);
                Map<String, Object> pag = new LinkedHashMap<>();
                if (d instanceof Map<?, ?> dm) pag = Py.asMap(Py.or(dm.get("pagination"), Py.or(dm.get("paginacao"), new LinkedHashMap<>())));
                long total = (long) Py.num(Py.or(pag.get("total_pages"), Py.or(pag.get("totalPages"), Py.or(pag.get("total_paginas"), 1L))));
                if (pagina >= total || novas.isEmpty() || pagina >= 20) break;
                pagina++;
            }
            Map<String, Object> g = BancoImportacao.gravarLinhas(con, contaId, BancoApi.rotuloApi("Itaú"), linhas, null, false);
            Object[] r = api(c, "GET", URLS.get("extrato") + "/balances", null, executar);
            Double saldo = null;
            if (((Number) r[0]).intValue() == 200) {
                guardar("saldo", contaId, (String) r[1]);
                saldo = saldoDe(Json.ler((String) r[1]));
                if (saldo != null) BancoApi.gravarSaldo(con, contaId, hoje, saldo, null, null);
            }
            BancoApi.status(con, contaId, saldo != null ? null : "Extrato lido; o saldo não veio no formato esperado (conferir).");
            return Py.map("conta_id", contaId, "lidas", (long) linhas.size(), "novas", g.get("novas"), "repetidas", g.get("repetidas"), "saldo", saldo);
        } catch (RuntimeException e) {
            BancoApi.status(con, contaId, corte(Py.s(e.getMessage()), 400));
            throw e;
        }
    }

    // ------------------------------------------------------------------ boletos com Pix
    static String valor17(Object v) {
        String s = String.valueOf(Py.round(Py.num(v) * 100));
        return "0".repeat(Math.max(0, 17 - s.length())) + s;
    }

    static String pct12(Object p) {
        String s = String.valueOf(Py.round(Py.num(p) * 100000));
        return "0".repeat(Math.max(0, 12 - s.length())) + s;
    }

    static Map<String, Object> pagador(Conexao con, String origem, Object ref, Object cliente) {
        Map<String, Object> tom = Py.asMap(Ganchos.tomador.dados(con, origem, ref, cliente));
        String doc = soDig(tom.get("cpf_cnpj"));
        List<String> falta = new ArrayList<>();
        if (doc.length() != 11 && doc.length() != 14) falta.add("CPF/CNPJ");
        if (soDig(tom.get("cep")).length() != 8) falta.add("CEP");
        if (!Py.truthy(tom.get("logradouro"))) falta.add("endereço");
        if (!Py.truthy(tom.get("municipio"))) falta.add("cidade");
        if (!Py.truthy(tom.get("uf"))) falta.add("UF");
        if (!falta.isEmpty()) {
            throw new IllegalArgumentException("Cadastro do cliente \"" + Py.str(Py.or(tom.get("nome"), cliente)) + "\" incompleto para o boleto: falta "
                    + String.join(", ", falta) + ". Complete em Projetos › Clientes e gere de novo.");
        }
        return Py.map("nome", corte(Py.str(Py.or(tom.get("nome"), cliente)), 50), "doc", doc,
                "logradouro", corte(Py.str(tom.get("logradouro")) + ", " + Py.str(Py.or(tom.get("numero"), "SN")), 45),
                "bairro", corte(Py.s(tom.get("bairro")), 15), "cidade", corte(Py.str(tom.get("municipio")), 20),
                "uf", corte(Py.str(tom.get("uf")).toUpperCase(), 2), "cep", soDig(tom.get("cep")), "email", Py.or(tom.get("email"), ""));
    }

    /** Corpo do POST /boletos (Cobrança v2, BoleCode). Valores em centavos com 17 dígitos; percentuais com 12 (5 decimais). */
    public static Map<String, Object> payloadBoleto(Map<String, Object> cfg, String idBenef, String nosso, Object valor, String venc,
                                                    Map<String, Object> pag, String seuNumero, LocalDate hoje) {
        String doc = Py.str(pag.get("doc"));
        Map<String, Object> tipoPessoa = doc.length() == 11 ? Py.map("codigo_tipo_pessoa", "F", "numero_cadastro_pessoa_fisica", doc)
                : Py.map("codigo_tipo_pessoa", "J", "numero_cadastro_nacional_pessoa_juridica", doc);
        Map<String, Object> pessoa = Py.map("nome_pessoa", pag.get("nome"), "tipo_pessoa", tipoPessoa);
        Map<String, Object> dado = new LinkedHashMap<>();
        dado.put("descricao_instrumento_cobranca", Py.truthy(cfg.get("chave_pix")) ? "boleto_pix" : "boleto");
        dado.put("tipo_boleto", "a vista");
        dado.put("codigo_carteira", Py.or(cfg.get("carteira"), CARTEIRA_PADRAO));
        dado.put("valor_total_titulo", valor17(valor));
        dado.put("codigo_especie", Py.or(cfg.get("especie"), ESPECIE_PADRAO));
        dado.put("data_emissao", hoje.toString());
        dado.put("pagador", Py.map("pessoa", pessoa, "endereco", Py.map("nome_logradouro", pag.get("logradouro"), "nome_bairro", pag.get("bairro"),
                "nome_cidade", pag.get("cidade"), "sigla_UF", pag.get("uf"), "numero_CEP", pag.get("cep"))));
        dado.put("dados_individuais_boleto", List.of(Py.map("numero_nosso_numero", nosso, "data_vencimento", venc, "valor_titulo", valor17(valor),
                "texto_uso_beneficiario", corte(seuNumero, 25), "texto_seu_numero", corte(seuNumero, 10))));
        dado.put("recebimento_divergente", Py.map("codigo_tipo_autorizacao", "03"));
        if (Py.truthy(cfg.get("multa_pct"))) {
            dado.put("multa", Py.map("codigo_tipo_multa", "02", "quantidade_dias_multa", 1L, "percentual_multa", pct12(cfg.get("multa_pct"))));
        }
        if (Py.truthy(cfg.get("juros_mes_pct"))) {
            dado.put("juros", Py.map("codigo_tipo_juros", "90", "quantidade_dias_juros", 1L, "percentual_juros", pct12(cfg.get("juros_mes_pct"))));
        }
        Map<String, Object> corpo = Py.map("etapa_processo_boleto", "efetivacao", "beneficiario", Py.map("id_beneficiario", idBenef), "dado_boleto", dado);
        if (Py.truthy(cfg.get("chave_pix"))) corpo.put("dados_qrcode", Py.map("chave", cfg.get("chave_pix")));
        return corpo;
    }

    /** Primeiro valor de qualquer uma das chaves, em qualquer nível da resposta. */
    static Object achar(Object d, List<String> chaves) {
        if (d instanceof Map<?, ?> m) {
            for (String k : chaves) {
                Object v = m.get(k);
                boolean vazio = v == null || "".equals(v) || (v instanceof List<?> l0 && l0.isEmpty()) || (v instanceof Map<?, ?> m0 && m0.isEmpty());
                if (!vazio) return v;
            }
            for (Object v : m.values()) {
                Object r = achar(v, chaves);
                if (!BancoBase.vazio(r)) return r;
            }
        } else if (d instanceof List<?> l) {
            for (Object v : l) {
                Object r = achar(v, chaves);
                if (!BancoBase.vazio(r)) return r;
            }
        }
        return null;
    }

    static Map<String, Object> titulo(Conexao con, String origem, Object ref, Object n, LocalDate hoje) {
        long nn = Py.truthy(n) ? Py.toInt(n) : 0;
        for (Map<String, Object> t : Ganchos.montarTitulos.apply(con, hoje)) {
            long tn = Py.truthy(t.get("n")) ? Py.toInt(t.get("n")) : 0;
            if (origem.equals(t.get("origem")) && Py.str(t.get("ref")).equals(Py.str(ref)) && tn == nn && "receber".equals(t.get("tipo"))) return t;
        }
        throw new IllegalArgumentException("Conta a receber não encontrada (pode ter sido baixada ou reprogramada). Atualize a tela.");
    }

    static long contaCobranca(Conexao con, Object empresa, Object contaId) {
        List<Long> ids = new ArrayList<>();
        for (Row r : con.execute("SELECT b.conta_id FROM banco_cobranca b JOIN contas_fin c ON c.id=b.conta_id WHERE c.ativa=1 AND UPPER(c.empresa)=UPPER(?)",
                Py.s(empresa))) {
            long i = r.lng("conta_id");
            if (con.execute("SELECT 1 FROM banco_cred WHERE conta_id=? AND servico IN ('cobranca','pix')", i).fetchone() != null) ids.add(i);
        }
        if (!BancoBase.vazio(contaId)) {
            if (!ids.contains(Py.toInt(contaId))) throw new IllegalArgumentException("Esta conta não está pronta para boleto (credencial de Cobrança do Itaú e dados da conta).");
            return Py.toInt(contaId);
        }
        if (ids.isEmpty()) {
            throw new IllegalArgumentException("A " + (Py.truthy(empresa) ? Py.str(empresa) : "empresa") + " ainda não tem conta Itaú pronta para boleto: "
                    + "ative a credencial de Cobrança na Conciliação (botão API da conta Itaú).");
        }
        return ids.get(0);
    }

    /** Registra no Itaú o boleto (com Pix, se a conta tem chave Pix) de uma conta a receber em aberto. */
    public static Map<String, Object> emitir(Conexao con, String origem, Object ref, Object n, String vencimento, Object contaId, LocalDate hoje,
                                             BancoApi.Executar executar) {
        if (hoje == null) hoje = LocalDate.now();
        Map<String, Object> t = titulo(con, origem, ref, n, hoje);
        if ("Baixado".equals(t.get("status"))) throw new IllegalArgumentException("Esta conta já foi recebida.");
        if (Py.num(t.get("valor")) <= 0) throw new IllegalArgumentException("Conta sem valor.");
        Object venc = Py.truthy(vencimento) ? vencimento : t.get("data_efetiva");
        if (!Py.truthy(venc)) throw new IllegalArgumentException("Informe o vencimento do boleto.");
        LocalDate vencD;
        try {
            vencD = LocalDate.parse(corte(Py.str(venc), 10));
        } catch (RuntimeException e) {
            throw new IllegalArgumentException("Vencimento inválido.");
        }
        if (vencD.isBefore(hoje)) throw new IllegalArgumentException("O vencimento já passou: escolha uma data a partir de hoje.");
        long cid = contaCobranca(con, t.get("empresa"), contaId);
        Map<String, Object> cfg = cobranca(con, cid);
        String idBenef = ids(cfg);
        Map<String, Object> pag = pagador(con, origem, ref, t.get("cliente"));
        Map<String, Object> c = cred(con, cid, "cobranca");
        long nn = Py.truthy(n) ? Py.toInt(n) : 0;
        String seu = corte(origem, 3).toUpperCase() + Py.str(ref) + "-" + Py.str(n);
        LocalDate hj = hoje;
        String[] nossoBox = new String[1];
        long bid = Db.comTrava(() -> {
            Object ult = con.execute("SELECT MAX(CAST(nosso_numero AS INTEGER)) FROM banco_boletos WHERE conta_id=?", cid).escalar();
            String s = String.valueOf((ult == null ? 0 : Py.toInt(ult)) + 1);
            String nosso = "0".repeat(Math.max(0, 8 - s.length())) + s;
            nossoBox[0] = nosso;
            try {
                long id = con.execute("INSERT INTO banco_boletos (conta_id, origem, ref, n, nosso_numero, valor, vencimento, emissao, pagador, descricao, "
                                + "situacao, criado_em, atualizado_em) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                        cid, origem, Py.str(ref), nn, nosso, t.get("valor"), vencD.toString(), hj.toString(), Json.dumps(pag), t.get("descricao"),
                        "pendente", agora(), agora()).lastrowid;
                con.commit();
                return id;
            } catch (DbErro e) {
                con.rollback();
                String m = Py.s(e.getMessage()).toLowerCase();
                if (m.contains("unique") || m.contains("ux_boleto_ativo") || e instanceof DbErro.Integridade) {
                    throw new IllegalArgumentException("Esta conta a receber já tem um boleto ativo. Cancele o anterior para gerar outro.");
                }
                throw e;
            }
        });
        String nosso = nossoBox[0];
        Map<String, Object> corpo = payloadBoleto(cfg, idBenef, nosso, t.get("valor"), vencD.toString(), pag, seu, hoje);
        String resp;
        Object d;
        try {
            Object[] r = api(c, "POST", URLS.get("boleto_emitir"), corpo, executar);
            resp = (String) r[1];
            guardar("boleto", cid, resp);
            int codigo = ((Number) r[0]).intValue();
            if (codigo != 200 && codigo != 201) throw new IllegalArgumentException("O Itaú não registrou o boleto (HTTP " + codigo + "): " + msg(resp));
            d = Json.ler(resp);
        } catch (RuntimeException e) {
            Db.comTrava(() -> {
                con.execute("UPDATE banco_boletos SET situacao='erro', erro=?, atualizado_em=? WHERE id=?", corte(Py.s(e.getMessage()), 400), agora(), bid);
                con.commit();
            });
            throw e;
        }
        Object[] campos = {achar(d, List.of("id_boleto", "id_boleto_individual")), achar(d, List.of("numero_linha_digitavel", "linha_digitavel")),
                achar(d, List.of("codigo_barras")), achar(d, List.of("emv", "pix_copia_e_cola", "copia_e_cola")), achar(d, List.of("txid"))};
        Object[] args = new Object[8];
        for (int i = 0; i < 5; i++) args[i] = campos[i] != null ? Py.str(campos[i]) : null;
        args[5] = corte(resp, 20000);
        args[6] = agora();
        args[7] = bid;
        Db.comTrava(() -> {
            con.execute("UPDATE banco_boletos SET id_boleto=?, linha_digitavel=?, codigo_barras=?, pix_emv=?, txid=?, situacao='emitido', "
                    + "resposta=?, atualizado_em=? WHERE id=?", args);
            Trilha.registrar(con, "boleto emitido", origem, ref, null, Py.map("n", nn, "nosso_numero", nosso, "valor", t.get("valor"),
                    "vencimento", vencD.toString(), "conta_id", cid));
            con.commit();
        });
        return boleto(con, bid);
    }

    public static Map<String, Object> boleto(Conexao con, long bid) {
        Row r = con.execute("SELECT * FROM banco_boletos WHERE id=?", bid).fetchone();
        if (r == null) throw new IllegalArgumentException("Boleto não encontrado.");
        Map<String, Object> d = r.dict();
        d.remove("resposta");
        d.put("pagador", Json.ler(Py.truthy(d.get("pagador")) ? Py.str(d.get("pagador")) : "{}"));
        return d;
    }

    /** chave do título -> boleto mais recente (para a lista de Contas a receber). */
    public static Map<String, Object> boletosAtivos(Conexao con) {
        Map<String, Object> out = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT id, origem, ref, n, situacao, nosso_numero, vencimento, valor, pago_em, linha_digitavel, pix_emv "
                + "FROM banco_boletos WHERE situacao IN ('emitido','pago') ORDER BY id")) {
            out.put(r.s("origem") + ":" + Py.str(r.get("ref")) + ":" + Py.str(r.get("n")), r.dict());
        }
        return out;
    }

    static String idBoleto(Conexao con, Map<String, Object> b) {
        if (Py.truthy(b.get("id_boleto"))) return Py.str(b.get("id_boleto"));
        long cid = Py.toInt(b.get("conta_id"));
        return ids(cobranca(con, cid)) + Py.str(cobranca(con, cid).get("carteira")) + Py.str(b.get("nosso_numero"));
    }

    /** Pergunta ao Itaú a situação do boleto; pago -> dá baixa na conta a receber (data e valor do banco). */
    public static Map<String, Object> consultar(Conexao con, long bid, BancoApi.Executar executar) {
        Map<String, Object> b = boleto(con, bid);
        if (!"emitido".equals(b.get("situacao"))) return b;
        long cid = Py.toInt(b.get("conta_id"));
        Map<String, Object> cfg = cobranca(con, cid);
        String idBenef = ids(cfg);
        Map<String, Object> c = cred(con, cid, "cobranca");
        String q = qs(Py.map("id_beneficiario", idBenef, "codigo_carteira", cfg.get("carteira"), "nosso_numero", b.get("nosso_numero")));
        Object[] r = api(c, "GET", URLS.get("boleto_consultar") + "?" + q, null, executar);
        int codigo = ((Number) r[0]).intValue();
        if (codigo != 200) throw new IllegalArgumentException("O Itaú não respondeu a consulta do boleto (HTTP " + codigo + "): " + msg((String) r[1]));
        Object d = Json.ler((String) r[1]);
        String sit = Py.s(achar(d, List.of("situacao_geral_boleto", "status_boleto", "situacao"))).toLowerCase();
        if (sit.contains("pag") || sit.contains("liquid")) {
            Object pe = achar(d, List.of("data_inclusao_pagamento", "data_pagamento", "data_credito"));
            String pagoEm = corte(Py.truthy(pe) ? Py.str(pe) : LocalDate.now().toString(), 10);
            Object v = achar(d, List.of("valor_pago_total_cobranca", "valor_pago", "valor_total_pago"));
            double valor;
            if (BancoBase.vazio(v)) valor = Py.num(b.get("valor"));
            else if (v instanceof String vs && vs.matches("\\d+") && vs.length() >= 10) valor = Py.num(vs) / 100;
            else valor = Py.num(v);
            Db.comTrava(() -> {
                con.execute("UPDATE banco_boletos SET situacao='pago', pago_em=?, valor_pago=?, atualizado_em=? WHERE id=? AND situacao='emitido'",
                        pagoEm, valor, agora(), b.get("id"));
                con.commit();
            });
            try {
                Map<String, Object> t = titulo(con, Py.str(b.get("origem")), b.get("ref"), b.get("n"), LocalDate.now());
                if (!"Baixado".equals(t.get("status"))) Ganchos.baixar.baixar(con, Py.str(b.get("origem")), b.get("ref"), b.get("n"), pagoEm, valor);
            } catch (IllegalArgumentException e) {
                // já recebido/reprogramado: o boleto fica como pago
            }
        } else if (sit.contains("baix") || sit.contains("cancel")) {
            Db.comTrava(() -> {
                con.execute("UPDATE banco_boletos SET situacao='baixado', atualizado_em=? WHERE id=?", agora(), b.get("id"));
                Trilha.registrar(con, "boleto baixado no banco", Py.str(b.get("origem")), b.get("ref"), null, Py.map("nosso_numero", b.get("nosso_numero")));
                con.commit();
            });
        }
        return boleto(con, bid);
    }

    /** Pede a baixa (cancelamento) do boleto no Itaú; o título volta a poder ter boleto novo. */
    public static Map<String, Object> cancelar(Conexao con, long bid, BancoApi.Executar executar) {
        Map<String, Object> b = boleto(con, bid);
        if ("pago".equals(b.get("situacao"))) throw new IllegalArgumentException("Boleto já pago: não dá para cancelar.");
        if ("emitido".equals(b.get("situacao"))) {
            Map<String, Object> c = cred(con, Py.toInt(b.get("conta_id")), "cobranca");
            Object[] r = api(c, "PATCH", URLS.get("boleto_baixar").replace("{id_boleto}", idBoleto(con, b)), new LinkedHashMap<>(), executar);
            int codigo = ((Number) r[0]).intValue();
            if (codigo != 200 && codigo != 204) throw new IllegalArgumentException("O Itaú não cancelou o boleto (HTTP " + codigo + "): " + msg((String) r[1]));
        }
        Db.comTrava(() -> {
            con.execute("UPDATE banco_boletos SET situacao='baixado', atualizado_em=? WHERE id=?", agora(), b.get("id"));
            Trilha.registrar(con, "boleto cancelado", Py.str(b.get("origem")), b.get("ref"), null, Py.map("nosso_numero", b.get("nosso_numero")));
            con.commit();
        });
        return boleto(con, bid);
    }

    /** Rotina: consulta os boletos em aberto (do mais antigo ao mais novo). Um com erro não para os outros. */
    public static Map<String, Object> atualizarBoletos(Conexao con, BancoApi.Executar executar) {
        long consultados = 0, pagos = 0, erros = 0;
        TRAVA_BOLETOS.lock();
        try {
            for (Row r : con.execute("SELECT id FROM banco_boletos WHERE situacao='emitido' ORDER BY vencimento").fetchall()) {
                try {
                    Map<String, Object> b = consultar(con, r.lng("id"), executar);
                    consultados++;
                    if ("pago".equals(b.get("situacao"))) pagos++;
                } catch (RuntimeException e) {
                    erros++;
                }
            }
        } finally {
            TRAVA_BOLETOS.unlock();
        }
        return Py.map("consultados", consultados, "pagos", pagos, "erros", erros);
    }
}
