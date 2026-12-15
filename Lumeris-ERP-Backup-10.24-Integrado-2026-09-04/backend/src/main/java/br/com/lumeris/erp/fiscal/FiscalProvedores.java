package br.com.lumeris.erp.fiscal;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Json;
import br.com.lumeris.erp.base.Py;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.BiPredicate;

import static br.com.lumeris.erp.base.Py.map;

/** fiscal_provedores.py: interface dos provedores (adaptadores), registro dos ligados e o recebimento dos webhooks. */
public final class FiscalProvedores {
    private FiscalProvedores() {}

    /** Interface de um provedor. O padrão responde "pronta para vincular" (o _Adaptador do Python). */
    public static class Adaptador {
        protected final Conexao con;
        protected final String empresa;
        protected final Map<String, Object> cfg;

        public Adaptador(Conexao con, String empresa, Map<String, Object> integracao) {
            this.con = con;
            this.empresa = empresa;
            this.cfg = integracao;
        }

        protected RuntimeException naoLigado() {
            return new IllegalArgumentException("Integração \"" + F.m(FiscalRegras.PROVEDORES, Py.str(cfg.get("provedor"))).get("nome")
                    + "\" pronta para vincular: falta ligar a API. Por enquanto emita no site e use “Registrar emitida”.");
        }

        public Map<String, Object> emitir(Map<String, Object> nota) {
            throw naoLigado();
        }

        public Map<String, Object> consultar(Map<String, Object> nota) {
            throw naoLigado();
        }

        public Object cancelar(Map<String, Object> nota) {
            throw naoLigado();
        }

        public Object distribuir(Object x) {
            throw naoLigado();
        }

        public Object manifestar(Object x) {
            throw naoLigado();
        }

        /** O _Adaptador do Python não tem recuperar (AttributeError, erro 500). */
        public Map<String, Object> recuperar(Map<String, Object> nota) {
            throw new IllegalStateException("'_Adaptador' object has no attribute 'recuperar'");
        }
    }

    public interface Fabrica {
        Adaptador criar(Conexao con, String empresa, Map<String, Object> integracao);
    }

    public static final Map<String, Fabrica> ADAPTADORES = new ConcurrentHashMap<>();

    public static Adaptador adaptador(Conexao con, String emp, String serv) {
        Map<String, Object> i = FiscalCadastros.integracao(con, emp, serv);
        if (i == null || F.lista("manual", "xml").contains(Py.s(i.get("provedor"))) || !Py.truthy(i.get("ativo"))) return null;
        Fabrica f = ADAPTADORES.get(Py.s(i.get("provedor")));
        return f != null ? f.criar(con, emp, i) : new Adaptador(con, emp, i);
    }

    /** provedor -> confere a assinatura HMAC do corpo bruto (vazio até cada provedor ser ligado). */
    public static final Map<String, BiPredicate<byte[], Map<String, String>>> ASSINATURAS = new ConcurrentHashMap<>();

    public static final List<String> CAMPOS_ID_EVENTO = F.lista("event_id", "evento_id", "id_evento", "webhook_id", "delivery_id");
    public static final List<String> CAMPOS_RESUMO;

    static {
        List<String> l = new ArrayList<>(CAMPOS_ID_EVENTO);
        l.addAll(F.lista("evento", "event", "tipo", "type", "status", "situacao", "ref", "referencia", "numero",
                "chave", "chave_acesso", "protocolo", "codigo", "mensagem"));
        CAMPOS_RESUMO = List.copyOf(l);
    }

    static String sha256(byte[] b) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(b));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    public static Map<String, Object> registrarWebhook(Conexao con, String servico, String segredoRecebido, byte[] bruto, Map<String, String> cabecalhos) {
        byte[] corpo = bruto == null ? new byte[0] : bruto;
        byte[] recebido = Py.s(segredoRecebido).getBytes(StandardCharsets.UTF_8);
        List<Map<String, Object>> ok = new ArrayList<>();
        for (Map<String, Object> i : FiscalCadastros.integracoes(con))
            if (servico != null && servico.equals(i.get("servico")) && Py.truthy(i.get("webhook_segredo"))
                    && MessageDigest.isEqual(Py.str(i.get("webhook_segredo")).getBytes(StandardCharsets.UTF_8), recebido)) ok.add(i);
        if (ok.isEmpty()) throw new IllegalArgumentException("Webhook não autorizado.");
        String provedor = Py.str(ok.get(0).get("provedor"));
        BiPredicate<byte[], Map<String, String>> conferir = ASSINATURAS.get(provedor);
        if (conferir != null && !conferir.test(corpo, cabecalhos == null ? F.mapaFixo() : cabecalhos))
            throw new IllegalArgumentException("Webhook não autorizado.");
        Object p = corpo.length > 0 ? Json.ler(new String(corpo, StandardCharsets.UTF_8)) : map();
        Map<String, Object> payload = p instanceof Map<?, ?> ? Py.asMap(p) : map("dados", p);
        String ev = null;
        for (String k : CAMPOS_ID_EVENTO) if (!F.vazio(payload.get(k))) {
            ev = Py.str(payload.get(k));
            break;
        }
        byte[] base = ev != null ? ("evento:" + ev).getBytes(StandardCharsets.UTF_8) : corpo;
        String chave = servico + ":" + provedor + ":" + sha256(base);
        boolean novo = Db.transacaoImediata(con, () -> {
            long n = con.execute("INSERT INTO fiscal_webhook_recebidos (chave, servico, provedor, recebido_em) VALUES (?,?,?,?) "
                    + "ON CONFLICT(chave) DO NOTHING", chave, servico, provedor, F.agora()).rowcount;
            if (n > 0)
                con.execute("INSERT INTO fiscal_eventos (nota_id, recebida_id, quando, tipo, descricao) VALUES (?,?,?,?,?)",
                        null, null, F.agora(), "webhook", provedor + " · " + resumoAviso(payload));
            return n > 0;
        });
        return novo ? map("ok", true) : map("ok", true, "repetido", true);
    }

    public static String resumoAviso(Map<String, Object> payload) {
        Map<String, Object> partes = new LinkedHashMap<>();
        for (String k : CAMPOS_RESUMO)
            if (payload.containsKey(k) && !(payload.get(k) instanceof Map) && !(payload.get(k) instanceof List))
                partes.put(k, F.corta(Py.str(payload.get(k)), 120));
        TreeSet<String> outros = new TreeSet<>();
        for (String k : payload.keySet()) if (!partes.containsKey(k)) outros.add(k);
        String txt = Json.dumps(partes);
        List<String> o = new ArrayList<>(outros);
        String s = txt + (o.isEmpty() ? "" : " · outros campos: " + String.join(", ", o.subList(0, Math.min(20, o.size()))));
        return F.corta(s, 900);
    }
}
