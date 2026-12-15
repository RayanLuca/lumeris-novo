package br.com.lumeris.erp.fin;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Json;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Trilha;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Configuração de propostas (vinda da Aplicação 1, 14/12/2026): valores do gerador que na Aplicação 2 eram fixos no código.
 * Os padrões são exatamente os valores antigos, então sem configuração salva nenhum preço muda.
 * Mão de obra por placa, imposto, comissão e margem mínima já eram configuráveis (Parâmetros e Regras comerciais) e
 * continuam lá. Gravado em params, chave "proposta_config" (JSON).
 */
public final class PropostaConfig {
    private PropostaConfig() {}

    static final String CHAVE = "proposta_config";

    /** campo -> {nome, padrão, mínimo, máximo} */
    static final Map<String, Object[]> CAMPOS = new LinkedHashMap<>();
    static {
        CAMPOS.put("fator_geracao", new Object[]{"Fator de geração (kWh/kWp por mês)", 105.0, 1.0, 400.0});
        CAMPOS.put("desloc_fixo", new Object[]{"Custo fixo de deslocamento (R$)", 80.0, 0.0, 100000.0});
        CAMPOS.put("desloc_km", new Object[]{"Custo variável por km (R$)", 0.95, 0.0, 1000.0});
        CAMPOS.put("material_p", new Object[]{"Material — inversor até 8 kW (R$)", 550.0, 0.0, 1000000.0});
        CAMPOS.put("material_m", new Object[]{"Material — inversor de 8 a 26 kW (R$)", 1455.0, 0.0, 1000000.0});
        CAMPOS.put("material_g", new Object[]{"Material — inversor acima de 26 kW (R$)", 6100.0, 0.0, 1000000.0});
        CAMPOS.put("custos_extras", new Object[]{"Custos extras por proposta (R$)", 0.0, 0.0, 1000000.0});
        CAMPOS.put("lucro_bloqueio", new Object[]{"Lucro líquido mínimo — abaixo bloqueia (%)", 0.12, 0.0, 0.9});
        CAMPOS.put("lucro_atencao", new Object[]{"Lucro líquido de atenção (%)", 0.15, 0.0, 0.9});
        CAMPOS.put("lucro_padrao", new Object[]{"Lucro líquido padrão da proposta (%)", 0.15, 0.0, 0.9});
    }

    /** Valores em uso (padrão + o que foi salvo). */
    public static Map<String, Double> valores(Conexao con) {
        var r = con.execute("SELECT valor FROM params WHERE chave=?", CHAVE).fetchone();
        Map<String, Object> salvo = Json.mapa(r != null ? r.get("valor") : null, "{}");
        Map<String, Double> out = new LinkedHashMap<>();
        for (var e : CAMPOS.entrySet()) {
            Object v = salvo.get(e.getKey());
            out.put(e.getKey(), v instanceof Number n ? n.doubleValue() : (Double) e.getValue()[1]);
        }
        return out;
    }

    public static Map<String, Object> ler(Conexao con, Map<String, Object> p) {
        Map<String, Object> campos = new LinkedHashMap<>();
        for (var e : CAMPOS.entrySet()) campos.put(e.getKey(), Py.map("nome", e.getValue()[0], "padrao", e.getValue()[1]));
        return Py.map("valores", valores(con), "campos", campos,
                "outros", Py.map("margem_minima", Py.num(p.get("margem_minima")), "custo_interno_modulo", Py.num(p.get("custo_interno_modulo")),
                        "valor_modulo_terceirizado", Py.num(p.get("valor_modulo_terceirizado")), "iss_aliquota", Py.num(p.get("iss_aliquota")),
                        "comissao", br.com.lumeris.erp.comercial.ComercialRegras.aliquotaHoje(p)));
    }

    public static Map<String, Double> salvar(Conexao con, Map<String, Object> d) {
        Map<String, Double> antes = valores(con), novo = new LinkedHashMap<>(antes);
        for (var e : CAMPOS.entrySet()) {
            if (!d.containsKey(e.getKey())) continue;
            Object v = d.get(e.getKey());
            Double n;
            try {
                n = v == null || "".equals(v) ? (Double) e.getValue()[1] : Py.toFloat(v instanceof String t ? t.replace(",", ".") : v);
            } catch (RuntimeException ex) {
                throw new IllegalArgumentException(e.getValue()[0] + ": número inválido.");
            }
            if (n.isNaN() || n.isInfinite() || n < (Double) e.getValue()[2] || n > (Double) e.getValue()[3]) {
                throw new IllegalArgumentException(e.getValue()[0] + ": valor fora do permitido.");
            }
            novo.put(e.getKey(), n);
        }
        if (novo.get("lucro_atencao") < novo.get("lucro_bloqueio")) {
            throw new IllegalArgumentException("O lucro de atenção não pode ser menor que o lucro mínimo (bloqueio).");
        }
        String js = Json.dumps(novo);
        if (con.execute("UPDATE params SET valor=? WHERE chave=?", js, CHAVE).rowcount == 0) {
            con.execute("INSERT INTO params (chave, valor) VALUES (?, ?)", CHAVE, js);
        }
        Trilha.registrar(con, "alterar", "params", CHAVE, new LinkedHashMap<>(antes), new LinkedHashMap<>(novo));
        con.commit();
        return novo;
    }
}
