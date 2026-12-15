package br.com.lumeris.erp.fin;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Params;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.base.Trilha;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.BiFunction;
import java.util.function.Consumer;

/** Tabelas editáveis (tables.py): colunas por tipo, limpeza do que vem da tela, gravação e a lista com os cálculos. */
public final class Tabelas {
    private Tabelas() {}

    public record Def(List<String> text, List<String> num, List<String> date, List<String> ints, Projetos.Calc calc) {
        public List<String> colunas() {
            List<String> c = new ArrayList<>(text);
            c.addAll(num);
            c.addAll(date);
            c.addAll(ints);
            return c;
        }
    }

    public static final Map<String, Def> TABLES = new LinkedHashMap<>();

    static {
        TABLES.put("instalacao", new Def(
                List.of("id_projeto", "cliente", "mod_pagto", "status_projeto", "status_nf", "nf_repasse", "equipe", "empresa", "observacao", "vendedor", "homologado"),
                List.of("venda_valor", "valor_nf", "entrada", "final", "repasse_valor", "compra_kit", "instalacao", "material", "material_externo", "art",
                        "comissao", "modulos", "total_recebido_planilha"),
                List.of("inicio", "data_conclusao", "data_entrada", "data_final", "repasse_data", "data_homologacao"),
                List.of("estoque_manual", "simular_impostos", "cliente_id"), Projetos::calcInstalacao));
        TABLES.put("manutencao", new Def(
                List.of("id_projeto", "cliente", "mod_pagto", "status_fin", "status_nf", "equipe", "empresa", "observacao", "vendedor"),
                List.of("venda_valor", "valor_nf", "entrada", "final", "instalacao", "material", "material_externo", "art"),
                List.of("data", "data_conclusao", "data_entrada", "data_final"),
                List.of("estoque_manual", "simular_impostos", "cliente_id"), Projetos::calcManutencao));
        TABLES.put("continua", new Def(
                List.of("id_contrato", "cliente", "mod_pagto", "nf", "status_nf", "status", "equipe", "empresa", "observacao"),
                List.of("venda_valor", "instalacao", "material", "material_externo", "art"),
                List.of("vencimento", "data_recebimento"), List.of("contrato_id", "cliente_id"), Projetos::calcContinua));
        TABLES.put("preventiva", new Def(
                List.of("id_contrato", "cliente", "mod_pagto", "status_fin", "equipe", "empresa", "observacao", "vendedor"),
                List.of("venda_valor", "instalacao", "material", "material_externo", "art"),
                List.of("primeiro_vencimento", "vig_inicio", "vig_fim"), List.of("parcelas", "renovado_de", "cliente_id"), null));
        TABLES.put("seguros", new Def(
                List.of("numero", "cliente", "mod_pagto", "status_fin", "status_nf", "empresa", "observacao", "vendedor"),
                List.of("valor", "recebido", "seguradora"), List.of("data", "data_recebimento", "vig_inicio", "vig_fim"),
                List.of("renovado_de", "cliente_id"), Projetos::calcSeguros));
        TABLES.put("custos", new Def(
                List.of("descricao", "empresa", "dia", "status", "observacao", "fornecedor", "categoria", "forma", "parcela", "centro_custos"),
                List.of("valor"), List.of("vencimento", "data_pagamento"),
                List.of("ano", "mes", "codigo", "so_pagamento", "conciliar_manual", "conta_id"), null));
        TABLES.put("custos_modelo", new Def(
                List.of("descricao", "empresa", "dia", "fornecedor", "parcela", "parcela_ref", "observacao"),
                List.of(), List.of(), List.of("ordem", "codigo", "conta_id", "ativo"), null));
        TABLES.put("operacional", new Def(List.of(), List.of("leads", "propostas", "estoque_entradas", "estoque_saidas"), List.of(),
                List.of("ano", "mes"), null));
        TABLES.put("lancamentos", new Def(
                List.of("tipo", "fornecedor_cliente", "categoria", "centro_custos", "observacao", "empresa"),
                List.of("valor"), List.of("vencimento", "baixa_data"), List.of("conciliar_manual", "conta_id"), null));
    }

    public static List<String> columns(String name) {
        return TABLES.get(name).colunas();
    }

    public static Map<String, Object> clean(String name, Map<String, Object> payload) {
        Def s = TABLES.get(name);
        Map<String, Object> out = new LinkedHashMap<>();
        for (String k : s.text()) {
            if (payload.containsKey(k)) {
                Object v = payload.get(k);
                String t = v == null ? null : Py.str(v).strip();
                out.put(k, t == null || t.isEmpty() ? null : t);
            }
        }
        for (String k : s.num()) if (payload.containsKey(k)) out.put(k, Py.numOrNone(payload.get(k)));
        for (String k : s.date()) if (payload.containsKey(k)) out.put(k, Py.iso(payload.get(k)));
        for (String k : s.ints()) {
            if (payload.containsKey(k)) {
                Object v = payload.get(k);
                Long x = null;
                if (v != null && !"".equals(v)) {
                    try {
                        double f = Py.toFloat(v);
                        if (!Double.isNaN(f) && !Double.isInfinite(f)) x = (long) f;
                    } catch (RuntimeException ignored) {
                        // inválido -> None
                    }
                }
                out.put(k, x);
            }
        }
        if (Py.truthy(out.get("empresa"))) out.put("empresa", Py.normEmpresa(out.get("empresa"), Py.str(out.get("empresa")).toUpperCase()));
        if (name.equals("lancamentos")) {
            String t = Py.s(out.get("tipo")).toLowerCase();
            if (out.containsKey("tipo")) out.put("tipo", t.startsWith("rec") ? "Receber" : t.startsWith("pag") ? "Pagar" : out.get("tipo"));
            if (out.get("valor") != null) out.put("valor", Math.abs((Double) out.get("valor")));
        }
        if (name.equals("custos") && Py.truthy(out.get("status"))) out.put("status", Py.str(out.get("status")).toUpperCase());
        if (name.equals("continua") && Py.truthy(out.get("status"))) out.put("status", Py.str(out.get("status")).toUpperCase());
        if (name.equals("continua") && Py.truthy(out.get("nf"))) out.put("status_nf", "EMITIDA");
        if (name.equals("seguros") || name.equals("preventiva")) {
            if (Py.truthy(out.get("status_fin"))) out.put("status_fin", Py.str(out.get("status_fin")).toUpperCase());
            if (Py.truthy(out.get("vig_inicio")) && out.containsKey("vig_fim") && !Py.truthy(out.get("vig_fim"))) {
                out.put("vig_fim", Vigencia.fimPadrao(out.get("vig_inicio")));
            }
        }
        return out;
    }

    // ------------------------------------------------------------------ ganchos de módulos de outros blocos
    /** pessoas.mao_obra_projetos: {"tab:id": valor} */
    public static volatile java.util.function.Function<Conexao, Map<String, Double>> maoObra = con -> Map.of();
    /** bonus_operacional.por_obra: {id: valor} */
    public static volatile java.util.function.Function<Conexao, Map<Long, Double>> bonusObra = con -> Map.of();
    /** contas.resumo_projetos(con, tab): {"id": {desconto, recebido}} */
    public static volatile BiFunction<Conexao, String, Map<String, Map<String, Object>>> resumoContas = (con, t) -> Map.of();
    /** estoque.sincronizar_projetos */
    public static volatile Consumer<Conexao> sincronizarEstoque = con -> {};

    public static List<Map<String, Object>> listRows(Conexao con, String name) {
        Map<String, Object> p = Params.get(con);
        Projetos.Calc calc = TABLES.get(name).calc();
        Map<String, Double> mao = name.equals("instalacao") || name.equals("manutencao") ? maoObra.apply(con) : Map.of();
        Map<Long, Double> bonus = name.equals("instalacao") ? bonusObra.apply(con) : Map.of();
        boolean projeto = List.of("instalacao", "manutencao", "seguros").contains(name);
        Map<String, Map<String, Object>> extra = projeto ? resumoContas.apply(con, name) : Map.of();
        String ordem = name.equals("custos_modelo") ? "ordem, id" : "id";
        Map<Object, Map<String, Object>> prev = name.equals("preventiva") ? Preventiva.resumo(con, p) : null;
        List<Map<String, Object>> rows = new ArrayList<>();
        for (Row r : con.execute("SELECT * FROM " + name + " ORDER BY " + ordem).fetchall()) {
            Map<String, Object> d = r.dict();
            if (Vigencia.TABS.contains(name)) d.putAll(Vigencia.calc(d));
            if (prev != null) d.putAll(Preventiva.calcContrato(d, prev.get(d.get("id")), p));
            if (projeto) {
                Map<String, Object> e = extra.getOrDefault(Py.str(d.get("id")), Map.of());
                d.put("desconto_total", e.getOrDefault("desconto", 0.0));
                d.put("recebido_contas", e.getOrDefault("recebido", 0.0));
            }
            if (name.equals("instalacao") || name.equals("manutencao")) d.put("mao_obra", mao.getOrDefault(name + ":" + d.get("id"), 0.0));
            if (name.equals("instalacao")) d.put("bonificacao", bonus.getOrDefault(Py.toInt(d.get("id")), 0.0));
            if (calc != null) d.putAll(calc.calc(d, p));
            rows.add(d);
        }
        return rows;
    }

    static void centro(Conexao con, String name, long rid) {
        if (Centros.FONTES.containsKey(name)) Centros.sincronizarLinha(con, name, rid);
    }

    public static long insert(Conexao con, String name, Map<String, Object> payload) {
        Map<String, Object> d = clean(name, payload);
        List<String> cols = new ArrayList<>(d.keySet());
        long rid = Db.comTrava(() -> {
            long id = con.executeL("INSERT INTO " + name + " (" + String.join(",", cols) + ") VALUES ("
                    + String.join(",", Collections.nCopies(cols.size(), "?")) + ")", new ArrayList<>(d.values())).lastrowid;
            con.commit();
            return id;
        });
        centro(con, name, rid);
        if (name.equals("preventiva")) Preventiva.gerarBoletos(con, rid);
        else if (name.equals("continua") && Py.truthy(d.get("contrato_id")) && !Py.truthy(payload.get("_gerado"))) {
            Preventiva.redistribuirCustos(con, d.get("contrato_id"));
        }
        return rid;
    }

    public static void update(Conexao con, String name, long rid, Map<String, Object> payload) {
        Map<String, Object> d = clean(name, payload);
        if (d.isEmpty()) return;
        Db.comTrava(() -> {
            Map<String, Object> antes = Trilha.linha(con, name, rid);
            StringBuilder set = new StringBuilder();
            for (String c : d.keySet()) set.append(set.length() > 0 ? "," : "").append(c).append("=?");
            List<Object> args = new ArrayList<>(d.values());
            args.add(rid);
            con.executeL("UPDATE " + name + " SET " + set + " WHERE id=?", args);
            if (antes != null) Trilha.registrar(con, "alterar", name, rid, antes, Trilha.linha(con, name, rid));
            con.commit();
        });
        centro(con, name, rid);
        if (name.equals("preventiva")) Preventiva.depoisDeSalvar(con, rid, d);
        if (Long.valueOf(0).equals(d.get("estoque_manual"))) sincronizarEstoque.accept(con);
    }

    public static void delete(Conexao con, String name, long rid) {
        Object contrato = null;
        if (name.equals("preventiva")) {
            Preventiva.podeExcluir(con, rid);
            for (Map<String, Object> b : Preventiva.boletos(con, rid)) delete(con, "continua", Py.toInt(b.get("id")));
        } else if (name.equals("continua")) {
            Row r = con.execute("SELECT contrato_id FROM continua WHERE id=?", rid).fetchone();
            contrato = r != null ? r.get("contrato_id") : null;
        }
        Db.comTrava(() -> {
            Map<String, Object> antes = Trilha.linha(con, name, rid);
            con.execute("DELETE FROM " + name + " WHERE id=?", rid);
            if (name.equals("seguros") || name.equals("preventiva")) con.execute("UPDATE " + name + " SET renovado_para=NULL WHERE renovado_para=?", rid);
            if (antes != null) Trilha.registrar(con, "excluir", name, rid, antes, null);
            con.commit();
        });
        if (Py.truthy(contrato)) Preventiva.redistribuirCustos(con, contrato);
    }
}
