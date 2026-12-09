package br.com.lumeris.erp.web;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Py;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** O que cada rota recebe: método, partes do endereço (sem /api/), parâmetros da URL, corpo, conexão e papel. */
public record Pedido(String method, String path, List<String> parts, Map<String, String> q, Object body, Conexao con, String papel) {

    public String head() {
        return parts.get(0);
    }

    public String parte(int i) {
        return i < parts.size() ? parts.get(i) : "";
    }

    public int n() {
        return parts.size();
    }

    /** body or {} */
    public Map<String, Object> corpo() {
        return body instanceof Map<?, ?> m ? Py.asMap(m) : new LinkedHashMap<>();
    }

    public String qs(String k) {
        String v = q.get(k);
        return v == null ? "" : v;
    }

    public boolean get() {
        return method.equals("GET");
    }

    public boolean admin() {
        return "admin".equals(papel);
    }
}
