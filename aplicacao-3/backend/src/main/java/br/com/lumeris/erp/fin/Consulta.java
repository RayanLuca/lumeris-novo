package br.com.lumeris.erp.fin;

import br.com.lumeris.erp.base.ApiError;
import br.com.lumeris.erp.base.Json;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.web.Pedido;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Supplier;

/**
 * Consulta de CEP e CNPJ (consulta.py) para preencher cadastros. CEP: BrasilAPI e, se falhar, ViaCEP. CNPJ: BrasilAPI e,
 * se falhar, ReceitaWS. Só o número consultado sai do computador; respostas ficam em memória enquanto o servidor roda.
 */
public final class Consulta {
    private Consulta() {}

    static final Duration TIMEOUT = Duration.ofSeconds(8);
    static final Map<String, Map<String, Object>> CACHE = new ConcurrentHashMap<>();
    static final HttpClient HTTP = HttpClient.newBuilder().connectTimeout(TIMEOUT).followRedirects(HttpClient.Redirect.NORMAL).build();

    public static class ConsultaErro extends IllegalArgumentException {
        public ConsultaErro(String m) {
            super(m);
        }
    }

    /** GET que devolve o JSON; qualquer falha vira ConsultaErro. Gancho para os testes não saírem para a internet. */
    public static volatile java.util.function.Function<String, Object> get = Consulta::getHttp;

    static Object getHttp(String url) {
        HttpRequest req = HttpRequest.newBuilder(URI.create(url)).timeout(TIMEOUT).header("Accept", "application/json")
                .header("User-Agent", "lumeris-erp/1.0").GET().build();
        HttpResponse<byte[]> r;
        try {
            r = HTTP.send(req, HttpResponse.BodyHandlers.ofByteArray());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new ConsultaErro(e.getClass().getSimpleName());
        } catch (Exception e) {
            String m = e.getMessage();
            throw new ConsultaErro(m == null || m.isEmpty() ? e.getClass().getSimpleName() : m);
        }
        if (r.statusCode() >= 400) throw new ConsultaErro("HTTP " + r.statusCode());
        try {
            return Json.ler(new String(r.body(), StandardCharsets.UTF_8));
        } catch (RuntimeException e) {
            throw new ConsultaErro("JSON inválido");
        }
    }

    static Map<String, Object> getMap(String url) {
        Object o = get.apply(url);
        if (!(o instanceof Map<?, ?>)) throw new ConsultaErro("resposta inesperada");
        return Py.asMap(o);
    }

    static String dig(Object v) {
        return Py.s(v).replaceAll("\\D", "");
    }

    static String corte(String s, int n) {
        return s.length() > n ? s.substring(0, n) : s;
    }

    static String semAcento(Object s) {
        return Normalizer.normalize(Py.s(s).toUpperCase(), Normalizer.Form.NFD).replaceAll("\\p{Mn}", "").strip();
    }

    static Map<String, Object> guardado(String chave, Supplier<Map<String, Object>> fn) {
        Map<String, Object> c = CACHE.get(chave);
        if (c != null) return new LinkedHashMap<>(c);
        Map<String, Object> res = fn.get();
        CACHE.put(chave, new LinkedHashMap<>(res));
        return res;
    }

    static String txt(Object v) {
        return Py.truthy(v) ? Py.str(v) : "";
    }

    // ------------------------------------------------------------------ CEP
    static String ibgePorNome(String uf, String cidade) {
        List<Object> lista;
        try {
            lista = Py.asList(guardado("ibge:" + uf, () -> Py.map("l",
                    get.apply("https://brasilapi.com.br/api/ibge/municipios/v1/" + uf + "?providers=dados-abertos-br,gov,wikipedia"))).get("l"));
        } catch (ConsultaErro e) {
            return "";
        }
        String alvo = semAcento(cidade);
        for (Object o : lista) {
            Map<String, Object> m = Py.asMap(o);
            if (semAcento(m.get("nome")).equals(alvo)) return corte(dig(m.get("codigo_ibge")), 7);
        }
        return "";
    }

    static Map<String, Object> cepBrasilapi(String cep) {
        Map<String, Object> d = getMap("https://brasilapi.com.br/api/cep/v2/" + cep);
        return Py.map("cep", cep, "logradouro", txt(d.get("street")), "bairro", txt(d.get("neighborhood")), "municipio", txt(d.get("city")),
                "uf", txt(d.get("state")).toUpperCase(), "cod_municipio", "", "fonte", "BrasilAPI");
    }

    static Map<String, Object> cepViacep(String cep) {
        Map<String, Object> d = getMap("https://viacep.com.br/ws/" + cep + "/json/");
        if (Py.truthy(d.get("erro"))) throw new ConsultaErro("CEP não encontrado");
        return Py.map("cep", cep, "logradouro", txt(d.get("logradouro")), "bairro", txt(d.get("bairro")), "municipio", txt(d.get("localidade")),
                "uf", txt(d.get("uf")).toUpperCase(), "cod_municipio", corte(dig(d.get("ibge")), 7), "fonte", "ViaCEP");
    }

    public static Map<String, Object> cep(Object valor) {
        String c = dig(valor);
        if (c.length() != 8) throw new ConsultaErro("CEP deve ter 8 dígitos.");
        return guardado("cep:" + c, () -> {
            List<String> erros = new ArrayList<>();
            for (Object[] prov : new Object[][]{{"brasilapi", (java.util.function.Function<String, Map<String, Object>>) Consulta::cepBrasilapi},
                    {"viacep", (java.util.function.Function<String, Map<String, Object>>) Consulta::cepViacep}}) {
                Map<String, Object> r;
                try {
                    @SuppressWarnings("unchecked")
                    java.util.function.Function<String, Map<String, Object>> f = (java.util.function.Function<String, Map<String, Object>>) prov[1];
                    r = f.apply(c);
                } catch (ConsultaErro e) {
                    erros.add(prov[0] + ": " + e.getMessage());
                    continue;
                }
                if (!Py.truthy(r.get("cod_municipio")) && Py.truthy(r.get("uf")) && Py.truthy(r.get("municipio"))) {
                    try {
                        r.put("cod_municipio", cepViacep(c).get("cod_municipio"));
                    } catch (ConsultaErro e) {
                        r.put("cod_municipio", ibgePorNome(Py.str(r.get("uf")), Py.str(r.get("municipio"))));
                    }
                }
                return r;
            }
            throw new ConsultaErro("CEP não encontrado (" + String.join("; ", erros) + ").");
        });
    }

    // ------------------------------------------------------------------ CNPJ
    public static boolean cnpjValido(Object c0) {
        String c = dig(c0);
        if (c.length() != 14 || c.chars().allMatch(ch -> ch == c.charAt(0))) return false;
        for (int n : new int[]{12, 13}) {
            List<Integer> pesos = new ArrayList<>();
            for (int i = n - 7; i > 1; i--) pesos.add(i);
            for (int i = 9; i > 1; i--) pesos.add(i);
            int s = 0;
            for (int i = 0; i < n; i++) s += (c.charAt(i) - '0') * pesos.get(i);
            int dv = s % 11;
            if (c.charAt(n) - '0' != (dv < 2 ? 0 : 11 - dv)) return false;
        }
        return true;
    }

    static String regime(Object simples, Object mei) {
        if (Py.truthy(mei)) return "MEI";
        if (Py.truthy(simples)) return "Simples Nacional";
        if (Boolean.FALSE.equals(simples)) return "Fora do Simples (Lucro Presumido ou Real)";
        return "";
    }

    static Map<String, Object> cnpjBrasilapi(String c) {
        Map<String, Object> d = getMap("https://brasilapi.com.br/api/cnpj/v1/" + c);
        List<String> lg = new ArrayList<>();
        for (Object x : List.of(Py.or(d.get("descricao_tipo_de_logradouro"), ""), Py.or(d.get("logradouro"), ""))) if (Py.truthy(x)) lg.add(Py.str(x));
        return Py.map("cnpj", c, "razao", txt(d.get("razao_social")), "fantasia", txt(d.get("nome_fantasia")), "cep", dig(d.get("cep")),
                "logradouro", String.join(" ", lg), "numero", txt(d.get("numero")), "complemento", txt(d.get("complemento")), "bairro", txt(d.get("bairro")),
                "municipio", txt(d.get("municipio")), "uf", txt(d.get("uf")).toUpperCase(), "cod_municipio", corte(dig(d.get("codigo_municipio_ibge")), 7),
                "cnae", dig(d.get("cnae_fiscal")), "cnae_descricao", txt(d.get("cnae_fiscal_descricao")),
                "situacao", txt(d.get("descricao_situacao_cadastral")), "regime", regime(d.get("opcao_pelo_simples"), d.get("opcao_pelo_mei")),
                "telefone", dig(d.get("ddd_telefone_1")), "email", txt(d.get("email")).toLowerCase(), "fonte", "BrasilAPI");
    }

    static Map<String, Object> cnpjReceitaws(String c) {
        Map<String, Object> d = getMap("https://receitaws.com.br/v1/cnpj/" + c);
        if (Py.s(d.get("status")).toUpperCase().equals("ERROR")) throw new ConsultaErro(Py.str(Py.or(d.get("message"), "CNPJ não encontrado")));
        List<Object> at = Py.asList(d.get("atividade_principal"));
        Map<String, Object> ativ = at.isEmpty() ? Map.of() : Py.asMap(at.get(0));
        Object simples = d.get("simples") instanceof Map<?, ?> s ? s.get("optante") : null;
        Object mei = d.get("simei") instanceof Map<?, ?> s ? s.get("optante") : null;
        return Py.map("cnpj", c, "razao", txt(d.get("nome")), "fantasia", txt(d.get("fantasia")), "cep", dig(d.get("cep")),
                "logradouro", txt(d.get("logradouro")), "numero", txt(d.get("numero")), "complemento", txt(d.get("complemento")),
                "bairro", txt(d.get("bairro")), "municipio", txt(d.get("municipio")), "uf", txt(d.get("uf")).toUpperCase(), "cod_municipio", "",
                "cnae", dig(ativ.get("code")), "cnae_descricao", txt(ativ.get("text")), "situacao", txt(d.get("situacao")), "regime", regime(simples, mei),
                "telefone", dig(Py.s(d.get("telefone")).split("/", -1)[0]), "email", txt(d.get("email")).toLowerCase(), "fonte", "ReceitaWS");
    }

    public static Map<String, Object> cnpj(Object valor) {
        String c = dig(valor);
        if (!cnpjValido(c)) throw new ConsultaErro("CNPJ inválido (confira os dígitos).");
        return guardado("cnpj:" + c, () -> {
            List<String> erros = new ArrayList<>();
            for (String nome : List.of("brasilapi", "receitaws")) {
                Map<String, Object> r;
                try {
                    r = nome.equals("brasilapi") ? cnpjBrasilapi(c) : cnpjReceitaws(c);
                } catch (ConsultaErro e) {
                    erros.add(nome + ": " + e.getMessage());
                    continue;
                }
                if (!Py.truthy(r.get("cod_municipio")) && Py.truthy(r.get("cep"))) {
                    try {
                        r.put("cod_municipio", cep(r.get("cep")).get("cod_municipio"));
                    } catch (ConsultaErro e) {
                        r.put("cod_municipio", Py.truthy(r.get("uf")) ? ibgePorNome(Py.str(r.get("uf")), Py.str(r.get("municipio"))) : "");
                    }
                }
                return r;
            }
            throw new ConsultaErro("CNPJ não encontrado (" + String.join("; ", erros) + ").");
        });
    }

    /** /api/consulta/cep|cnpj/<número> */
    public static Object rota(Pedido p) {
        try {
            return p.parte(1).equals("cep") ? cep(p.parte(2)) : cnpj(p.parte(2));
        } catch (ConsultaErro e) {
            throw new ApiError(e.getMessage(), 404);
        }
    }
}
