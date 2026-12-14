package br.com.lumeris.erp.fiscal;

import br.com.lumeris.erp.base.Config;
import br.com.lumeris.erp.base.Json;
import br.com.lumeris.erp.base.Py;

import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static br.com.lumeris.erp.base.Py.map;
import static br.com.lumeris.erp.base.Py.num;
import static br.com.lumeris.erp.base.Py.round;

/**
 * fiscal_tabelas.py: tabelas oficiais da reforma (CST IBS/CBS, cClassTrib, NBS, NCM) em resources/fiscal/tabelas_rtc.json
 * e a conferência com a calculadora oficial da Receita rodando em 127.0.0.1. gerar() (que lê o SQLite da calculadora)
 * não foi portado: a tabela é gerada pelo sistema Python e copiada para cá.
 */
public final class FiscalTabelas {
    private FiscalTabelas() {}

    public static final String URL_PADRAO = "http://127.0.0.1:8080/api/calculadora";
    public static final String PREFIXO = "Calculadora oficial da Receita";
    private static Map<String, Object> cache;
    private static final Map<String, Map<String, Object>> RESP = new HashMap<>();

    /** Tabelas: arquivo LUMERIS_TABELAS_RTC (se existir) ou o do jar. */
    public static synchronized Map<String, Object> carregar() {
        if (cache != null) return cache;
        try {
            String env = System.getenv("LUMERIS_TABELAS_RTC");
            byte[] b;
            if (env != null && Files.exists(Path.of(env))) b = Files.readAllBytes(Path.of(env));
            else {
                try (InputStream in = FiscalTabelas.class.getResourceAsStream("/fiscal/tabelas_rtc.json")) {
                    if (in == null) return null;
                    b = in.readAllBytes();
                }
            }
            cache = Py.asMap(Json.ler(new String(b, StandardCharsets.UTF_8)));
            return cache;
        } catch (Exception e) {
            return null;
        }
    }

    public static Map<String, Object> info() {
        Map<String, Object> t = carregar();
        if (t == null) return map("carregada", false);
        Map<String, Object> out = map("carregada", true, "versao", t.get("versao"), "data_base", t.get("data_base"), "descricao", t.get("descricao"));
        for (String k : F.lista("cst", "cclasstrib", "nbs", "ncm")) out.put("qtd_" + k, (long) Py.asMap(t.get(k)).size());
        return out;
    }

    static boolean vale(Map<String, Object> reg, LocalDate data) {
        String d = data.toString();
        String ini = Py.s(Py.or(reg.get("ini"), "0000"));
        return ini.compareTo(d) <= 0 && (!Py.truthy(reg.get("fim")) || Py.str(reg.get("fim")).compareTo(d) >= 0);
    }

    public static void checarCampo(String campo, String codigo) {
        Map<String, Object> t = carregar();
        if (t == null || codigo == null || codigo.isEmpty()) return;
        String v = "tabela oficial " + Py.str(t.get("versao")) + " de " + Py.str(t.get("data_base"));
        if (campo.equals("ibs_cst") && !Py.asMap(t.get("cst")).containsKey(codigo))
            throw new IllegalArgumentException("CST do IBS/CBS " + codigo + " não existe na " + v
                    + ". Ex.: 000 integral, 200 alíquota reduzida, 410 imunidade/não incidência.");
        if (campo.equals("cclasstrib") && !Py.asMap(t.get("cclasstrib")).containsKey(codigo))
            throw new IllegalArgumentException("cClassTrib " + codigo + " não existe na " + v + " (IT 2025.002). Se for código novo, atualize as tabelas da Receita.");
    }

    static boolean comecaCom(String x, List<Object> prefixos) {
        for (Object p : prefixos) if (x.startsWith(Py.str(p))) return true;
        return false;
    }

    public static List<String> problemas(Object cst0, Object cclass0, LocalDate data, Object ncm0, Object nbs0, String documento) {
        Map<String, Object> t = carregar();
        if (t == null) return new ArrayList<>();
        if (data == null) data = LocalDate.now();
        String cst = F.dig(cst0), cclass = F.dig(cclass0), ncm = F.dig(ncm0), nbs = F.dig(nbs0);
        if (cst.isEmpty()) cst = "000";
        if (cclass.isEmpty()) cclass = "000001";
        List<String> out = new ArrayList<>();
        Map<String, Object> tc = Py.asMap(t.get("cst"));
        if (!tc.containsKey(cst)) out.add("CST do IBS/CBS " + cst + " não existe na tabela oficial.");
        List<Map<String, Object>> regs = F.lm(Py.asMap(t.get("cclasstrib")).get(cclass));
        if (regs.isEmpty()) out.add("cClassTrib " + cclass + " não existe na tabela oficial (" + Py.str(t.get("versao")) + ").");
        else {
            Map<String, Object> r = null;
            for (Map<String, Object> x : regs) if (vale(x, data)) {
                r = x;
                break;
            }
            if (r == null) out.add("cClassTrib " + cclass + " não está vigente em " + data.format(DateTimeFormatter.ofPattern("dd/MM/yyyy")) + ".");
            else {
                if (!cst.equals(r.get("cst")))
                    out.add("cClassTrib " + cclass + " é do CST " + r.get("cst") + " (" + Py.s(F.m(tc, Py.str(r.get("cst"))).getOrDefault("desc", ""))
                            + "), não do CST " + cst + ".");
                List<Object> dfe = Py.asList(r.get("dfe"));
                if (!dfe.isEmpty() && !dfe.contains(documento)) {
                    List<String> ds = new ArrayList<>();
                    for (Object o : dfe) ds.add(Py.str(o));
                    out.add("cClassTrib " + cclass + " não é aceito em " + documento + " (só em " + String.join(", ", ds) + ").");
                }
                if (!ncm.isEmpty() && !Py.asList(r.get("ncm")).isEmpty() && !comecaCom(ncm, Py.asList(r.get("ncm"))))
                    out.add("cClassTrib " + cclass + " (" + F.corta(Py.s(r.get("desc")), 60) + ") só vale para NCMs da lista da lei; o NCM " + ncm + " não está nela.");
                if (!nbs.isEmpty() && !Py.asList(r.get("nbs")).isEmpty() && !comecaCom(nbs, Py.asList(r.get("nbs"))))
                    out.add("cClassTrib " + cclass + " só vale para NBS da lista da lei; a NBS " + nbs + " não está nela.");
            }
        }
        if (!ncm.isEmpty() && ncm.length() == 8 && !Py.asMap(t.get("ncm")).containsKey(ncm))
            out.add("NCM " + ncm + " não consta na tabela NCM vigente da Receita — a SEFAZ rejeita NCM inexistente (778).");
        if (!nbs.isEmpty() && !Py.asMap(t.get("nbs")).containsKey(nbs)) out.add("NBS " + nbs + " não consta na tabela NBS vigente (MDIC).");
        return out;
    }

    public static List<Map<String, Object>> buscar(String tipo, Object q0, int limite) {
        Map<String, Object> t = carregar();
        if (t == null || !F.lista("cclasstrib", "cst", "nbs", "ncm").contains(tipo)) return new ArrayList<>();
        String q = Py.s(q0).strip().toLowerCase();
        String qd = F.dig(q);
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map.Entry<String, Object> e : Py.asMap(t.get(tipo)).entrySet()) {
            String cod = e.getKey();
            Object v = e.getValue();
            Object desc = tipo.equals("cclasstrib") ? F.lm(v).get(0).get("desc") : tipo.equals("cst") ? Py.asMap(v).get("desc") : v;
            if (q.isEmpty() || (!qd.isEmpty() && cod.startsWith(qd)) || Py.s(desc).toLowerCase().contains(q)) {
                Map<String, Object> item = map("codigo", cod, "descricao", desc);
                if (tipo.equals("cclasstrib")) {
                    Map<String, Object> v0 = F.lm(v).get(0);
                    item.put("cst", v0.get("cst"));
                    item.put("tipo_aliq", v0.get("tipo_aliq"));
                    item.put("reducao", v0.get("reducao"));
                }
                out.add(item);
                if (out.size() >= limite) break;
            }
        }
        return out;
    }

    // ------------------------------------------------------------------ calculadora oficial
    static Map<String, Object> cfgCalc() {
        Object c = Config.settings().get("calculadora_rtc");
        return c instanceof Map<?, ?> ? Py.asMap(c) : new LinkedHashMap<>();
    }

    public static boolean ativa() {
        String e = System.getenv("LUMERIS_CALCULADORA");
        if ("1".equals(e)) return true;
        if ("0".equals(e) || System.getenv("LUMERIS_DB") != null) return false;
        return !cfgCalc().isEmpty();
    }

    public static String url() {
        String e = System.getenv("LUMERIS_CALCULADORA_URL");
        String u = e != null && !e.isEmpty() ? e : Py.s(Py.or(cfgCalc().get("url"), URL_PADRAO));
        return F.rstripBarra(u);
    }

    static final HttpClient HTTP = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(4)).build();

    static Map<String, Object> post(String caminho, Map<String, Object> corpo) throws Exception {
        String dados = Json.dumps(corpo);
        String chave = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest((caminho + dados).getBytes(StandardCharsets.UTF_8)));
        synchronized (RESP) {
            if (RESP.containsKey(chave)) return RESP.get(chave);
        }
        HttpResponse<String> r = HTTP.send(HttpRequest.newBuilder(URI.create(url() + caminho)).timeout(Duration.ofSeconds(4))
                .header("Content-Type", "application/json").POST(HttpRequest.BodyPublishers.ofString(dados)).build(), HttpResponse.BodyHandlers.ofString());
        if (r.statusCode() >= 400) throw new java.io.IOException("HTTP Error " + r.statusCode());
        Map<String, Object> resp = Py.asMap(Json.ler(r.body()));
        synchronized (RESP) {
            if (RESP.size() > 300) RESP.clear();
            RESP.put(chave, resp);
        }
        return resp;
    }

    public static boolean noAr() {
        try {
            HTTP.send(HttpRequest.newBuilder(URI.create(url() + "/dados-abertos/situacoes-tributarias/cbs-ibs")).timeout(Duration.ofMillis(1500)).GET().build(),
                    HttpResponse.BodyHandlers.discarding());
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    /** Sobe a calculadora junto com o sistema (configuracao.json "calculadora_rtc": {"pasta", "java"}), só em 127.0.0.1. */
    public static String iniciar() {
        Map<String, Object> c = cfgCalc();
        if (c.isEmpty() || System.getenv("LUMERIS_DB") != null || noAr()) return !c.isEmpty() && noAr() ? "ja_no_ar" : "desligada";
        Path pasta = Path.of(Py.s(c.get("pasta"))), java = Path.of(Py.s(c.get("java")));
        Path jar = pasta.resolve("target").resolve("api-regime-geral.jar");
        if (!(Files.exists(jar) && Files.exists(java) && Files.exists(pasta.resolve("calculadora").resolve("db").resolve("calculadora-pro.db"))))
            return "nao_instalada";
        try {
            Path log = pasta.getParent().getParent().resolve("calculadora.log");
            new ProcessBuilder(java.toString(), "-Dspring.profiles.active=offline", "-Dserver.address=127.0.0.1",
                    "-Dmanagement.server.address=127.0.0.1", "-jar", jar.toString()).directory(pasta.toFile())
                    .redirectErrorStream(true).redirectOutput(ProcessBuilder.Redirect.appendTo(log.toFile())).start();
        } catch (Exception e) {
            return "nao_instalada";
        }
        return "iniciada";
    }

    static String fmt(Object v) {
        return "R$ " + Py.brl(num(v));
    }

    static void comparar(String nomeItem, Map<String, Object> calc, Map<String, Object> esperado, List<String> avisos) {
        if (!F.lista("CALCULADO", "CALCULO_SIMULADO").contains(Py.s(calc.get("estadoItem")))) {
            List<Map<String, Object>> erros = F.lm(calc.get("erros"));
            for (Map<String, Object> e : erros)
                avisos.add(PREFIXO + " — " + nomeItem + ": " + Py.str(e.get("title")) + ": " + Py.str(e.get("detail")) + " (" + Py.str(e.get("code")) + ").");
            if (erros.isEmpty()) avisos.add(PREFIXO + " — " + nomeItem + ": não calculou (" + Py.str(calc.get("estadoItem")) + ").");
            return;
        }
        Map<String, Object> g = F.m(F.m(F.m(calc, "tribCalc"), "IBSCBS"), "gIBSCBS");
        Map<String, Object> oficial = map("vBC", g.get("vBC"), "vCBS", F.m(g, "gCBS").get("vCBS"),
                "vIBSUF", F.m(g, "gIBSUF").get("vIBSUF"), "vIBSMun", F.m(g, "gIBSMun").get("vIBSMun"));
        List<String> dif = new ArrayList<>();
        for (String k : esperado.keySet())
            if (oficial.get(k) != null && Math.abs(num(esperado.get(k)) - num(oficial.get(k))) > 0.009)
                dif.add(k + " sistema " + fmt(esperado.get(k)) + " × oficial " + fmt(oficial.get(k)));
        if (!dif.isEmpty()) avisos.add(PREFIXO + " — " + nomeItem + ": valores diferentes (" + String.join("; ", dif) + "). Confira antes de emitir.");
    }

    public static List<String> conferir(Map<String, Object> nota, Map<String, Object> cfg, Map<String, Object> v, LocalDate data) {
        if (!ativa()) return new ArrayList<>();
        if (data == null) data = LocalDate.now();
        Map<String, Object> a = FiscalRegras.aliquotasIbsCbs(cfg, data);
        if (FiscalRegras.b(a, "simples_das") || (Py.s(cfg.get("crt")).equals("1") && FiscalRegras.b(a, "teste"))) return new ArrayList<>();
        Map<String, Object> t = F.m(nota, "tomador"), s = F.m(nota, "servico"), fz = F.m(s, "fiscal");
        String mun = F.dig(t.get("cod_municipio"));
        if (mun.isEmpty()) mun = F.dig(cfg.get("cod_municipio"));
        if (mun.isEmpty()) mun = "3552205";
        String uf = F.up(Py.s(Py.or(Py.or(t.get("uf"), cfg.get("uf")), "SP")));
        Map<String, Object> aliq = FiscalRegras.b(a, "teste") ? null : map("cbs", a.get("cbs"), "ibsEstadual", a.get("ibs_uf"), "ibsMunicipal", a.get("ibs_mun"));
        List<Map<String, Object>> itens = new ArrayList<>(), esperados = new ArrayList<>();
        List<String> nomes = new ArrayList<>();
        if ("NFE".equals(nota.get("tipo"))) {
            List<Map<String, Object>> lista = F.lm(nota.get("itens"));
            if (lista.isEmpty()) return new ArrayList<>();
            List<Map<String, Object>> xs = FiscalRegras.itensNfe(lista, num(Py.or(s.get("frete"), nota.get("frete"))),
                    num(Py.or(s.get("desconto_nfe"), nota.get("desconto"))), cfg, data, FiscalProdutos.padraoPisCofins(cfg), FiscalRegras.destinoNfe(nota, cfg)).xs();
            for (int k = 1; k <= Math.min(lista.size(), xs.size()); k++) {
                Map<String, Object> i = lista.get(k - 1), x = xs.get(k - 1);
                String cst = F.dig(Py.or(i.get("ibs_cst"), fz.get("ibs_cst"))), cc = F.dig(Py.or(i.get("cclasstrib"), fz.get("cclasstrib")));
                double q = num(i.get("qtd"));
                Map<String, Object> it = map("numero", (long) k, "ncm", F.dig(i.get("ncm")), "cst", cst.isEmpty() ? "000" : cst,
                        "cClassTrib", cc.isEmpty() ? "000001" : cc, "baseCalculo", x.get("base_ibs_cbs"), "quantidade", q != 0 ? q : 1L,
                        "unidade", F.corta(Py.s(Py.or(i.get("un"), "UN")), 6));
                if (aliq != null) it.put("aliquotasNominais", aliq);
                itens.add(it);
                esperados.add(map("vBC", x.get("base_ibs_cbs"), "vCBS", x.get("cbs"), "vIBSUF", x.get("ibs_uf"), "vIBSMun", x.get("ibs_mun")));
                nomes.add("produto " + k);
            }
        } else {
            if (num(v.get("base_ibs_cbs")) <= 0) return new ArrayList<>();
            String cst = F.dig(fz.get("ibs_cst")), cc = F.dig(fz.get("cclasstrib"));
            Map<String, Object> it = map("numero", 1L, "nbs", F.dig(fz.get("nbs")), "cst", cst.isEmpty() ? "000" : cst,
                    "cClassTrib", cc.isEmpty() ? "000001" : cc, "baseCalculo", round(num(v.get("base_ibs_cbs")), 2));
            if (aliq != null) it.put("aliquotasNominais", aliq);
            itens.add(it);
            double ibsUf = round(num(v.get("base_ibs_cbs")) * (FiscalRegras.b(a, "teste") ? num(v.get("ibs_pct")) : num(a.get("ibs_uf"))) / 100, 2);
            esperados.add(map("vBC", v.get("base_ibs_cbs"), "vCBS", v.get("cbs"), "vIBSUF", ibsUf, "vIBSMun", round(num(v.get("ibs")) - ibsUf, 2)));
            nomes.add("serviço");
        }
        OffsetDateTime fato = data.atTime(LocalTime.NOON).atZone(ZoneId.systemDefault()).toOffsetDateTime();
        Map<String, Object> corpo = map("id", "lumeris-" + Py.s(Py.or(nota.get("id"), "nova")), "versao", "1.0.0",
                "dhFatoGerador", fato.format(DateTimeFormatter.ISO_OFFSET_DATE_TIME), "municipio", Long.parseLong(mun), "uf", uf, "itens", itens);
        Map<String, Object> resp;
        try {
            resp = post("/observabilidade/regime-geral", corpo);
        } catch (java.io.IOException | InterruptedException e) {
            return new ArrayList<>(F.lista(PREFIXO + " desligada neste computador: o IBS/CBS desta nota não foi conferido (a emissão segue normal)."));
        } catch (Exception e) {
            return new ArrayList<>(F.lista(PREFIXO + ": não consegui conferir (" + F.corta(String.valueOf(e.getMessage()), 120) + ")."));
        }
        List<String> avisos = new ArrayList<>();
        Map<Object, Map<String, Object>> porN = new HashMap<>();
        for (Map<String, Object> o : F.lm(resp.get("objetos"))) porN.put(o.get("nObj") instanceof Number n ? n.longValue() : o.get("nObj"), o);
        for (int k = 1; k <= esperados.size(); k++)
            comparar(nomes.get(k - 1), porN.getOrDefault((long) k, map()), esperados.get(k - 1), avisos);
        return avisos;
    }
}
