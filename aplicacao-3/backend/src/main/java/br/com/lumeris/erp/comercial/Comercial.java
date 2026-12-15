package br.com.lumeris.erp.comercial;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Params;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.fin.Projetos;
import java.text.Normalizer;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;

/**
 * Relatório Comercial (comercial.py, 26/11/2026): vendas pela data de INÍCIO do projeto e por quem. Vendedores = RH área
 * Comercial + Parâmetros › Vendedores fora do RH.
 */
public final class Comercial {
    private Comercial() {}

    public static final String LEGADO = "Legado (sem vendedor)";
    public static final Map<String, String> TIPOS = new LinkedHashMap<>();

    static {
        TIPOS.put("instalacao", "Instalação");
        TIPOS.put("manutencao", "Manutenção");
        TIPOS.put("preventiva", "Manutenção Preventiva");
        TIPOS.put("seguro", "Seguro");
        TIPOS.put("monitoramento", "Monitoramento");
    }

    /** Nome sem acento, maiúsculo, espaços simples (para comparar nomes de vendedor). */
    public static String chave(Object nome) {
        String s = Normalizer.normalize(Py.s(nome), Normalizer.Form.NFKD).replaceAll("[^\\x00-\\x7F]", "").toUpperCase();
        return String.join(" ", s.strip().split("\\s+")).strip();
    }

    public static boolean ehVendedor(Object area) {
        return Py.s(area).strip().toUpperCase().equals("COMERCIAL");
    }

    public static List<Map<String, Object>> listaVendedores(Conexao con, Map<String, Object> p, LocalDate hoje) {
        if (p == null) p = Params.get(con);
        if (hoje == null) hoje = LocalDate.now();
        List<Map<String, Object>> out = new ArrayList<>();
        Set<String> vistos = new HashSet<>();
        for (Row r : con.execute("SELECT nome, funcao, area, admissao, desligamento, ativo FROM funcionarios ORDER BY nome COLLATE NOCASE")) {
            if (Py.s(r.get("nome")).strip().isEmpty() || !ehVendedor(r.get("area"))) continue;
            LocalDate desl = Py.parseDate(r.get("desligamento"));
            out.add(Py.map("nome", Py.str(r.get("nome")).strip(), "origem", "rh", "admissao", Py.truthy(r.get("admissao")) ? r.get("admissao") : null,
                    "desligamento", Py.truthy(r.get("desligamento")) ? r.get("desligamento") : null,
                    "desligado", (desl != null && desl.isBefore(hoje)) || !Py.truthy(r.get("ativo"))));
            vistos.add(chave(r.get("nome")));
        }
        for (String n : Py.s(p.get("vendedores")).replace(";", "\n").split("\\r?\\n|\\r")) {
            if (!n.strip().isEmpty() && !vistos.contains(chave(n))) {
                out.add(Py.map("nome", n.strip(), "origem", "parametros", "admissao", null, "desligamento", null, "desligado", false));
                vistos.add(chave(n));
            }
        }
        return out;
    }

    static Function<Object, String> canonico(List<Map<String, Object>> lista) {
        Map<String, String> m = new LinkedHashMap<>();
        for (Map<String, Object> v : lista) m.put(chave(v.get("nome")), Py.str(v.get("nome")));
        return nome -> m.getOrDefault(chave(nome), Py.s(nome));
    }

    /** Vendas do ano (ano=null: de todos os anos). */
    public static List<Map<String, Object>> vendas(Conexao con, Integer ano, Map<String, Object> p0) {
        Map<String, Object> p = p0 == null ? Params.get(con) : p0;
        String padrao = Py.normEmpresa(p.get("empresa_conta_azul"), "ILUMINAR");
        String padraoAbas = Py.normEmpresa(p.get("empresa_padrao_abas"), padrao);
        double wp = Py.num(p.get("wp_modulo"));
        List<Map<String, Object>> out = new ArrayList<>();
        Function<Object, String> canon = canonico(listaVendedores(con, p, null));
        interface Add {
            void add(String tab, String tipo, Row r, Object data, Object valor, Object codigo, Object status, String empPadrao);
        }
        Add add = (tab, tipo, r0, data, valor, codigo, status, empPadrao) -> {
            Map<String, Object> r = r0.dict();
            LocalDate d = Py.parseDate(data);
            if (d == null || (ano != null && d.getYear() != ano) || Py.num(valor) <= 0) return;
            double mods = Py.num(r.get("modulos"));
            double com = Projetos.comissaoEfetiva(r, p, tipo.equals("preventiva") ? "preventiva" : tab, d, Py.num(valor));
            String vend = canon.apply(Py.s(r.get("vendedor")).strip());
            out.add(Py.map("tab", tab, "tipo", tipo, "tipo_nome", TIPOS.get(tipo), "id", r.get("id"), "codigo", Py.s(codigo),
                    "cliente", Py.s(r.get("cliente")), "cliente_id", r.get("cliente_id"), "data", d.toString(), "ano", (long) d.getYear(),
                    "mes", (long) d.getMonthValue(), "valor", Py.round(Py.num(valor), 2), "empresa", Py.normEmpresa(r.get("empresa"), empPadrao),
                    "vendedor", vend.isEmpty() ? LEGADO : vend,
                    "mod_pagto", Py.s(r.get("mod_pagto")).strip().isEmpty() ? "(não informada)" : Py.s(r.get("mod_pagto")).strip(),
                    "status", Py.s(status), "modulos", mods != 0 ? mods : null,
                    "kwp", mods != 0 && wp != 0 ? Py.round(mods * wp / 1000, 2) : null, "comissao", Py.round(com, 2),
                    "comissao_digitada", tab.equals("instalacao") && Py.numOrNone(r.get("comissao")) != null));
        };
        for (Row r : con.execute("SELECT * FROM instalacao").fetchall()) {
            add.add("instalacao", "instalacao", r, r.get("inicio"), r.get("venda_valor"), r.get("id_projeto"), r.get("status_projeto"), padrao);
        }
        for (Row r : con.execute("SELECT * FROM manutencao").fetchall()) {
            add.add("manutencao", "manutencao", r, r.get("data"), r.get("venda_valor"), r.get("id_projeto"), r.get("status_fin"), padrao);
        }
        for (Row r : con.execute("SELECT * FROM preventiva").fetchall()) {
            add.add("continua", "preventiva", r, Py.or(r.get("vig_inicio"), r.get("primeiro_vencimento")), r.get("venda_valor"),
                    r.get("id_contrato"), r.get("status_fin"), padraoAbas);
        }
        for (Row r : con.execute("SELECT * FROM seguros").fetchall()) {
            String n = Py.s(r.get("numero")).strip().toUpperCase();
            add.add("seguros", n.startsWith("IMS") ? "monitoramento" : "seguro", r, r.get("data"), r.get("valor"), r.get("numero"),
                    r.get("status_fin"), padraoAbas);
        }
        out.sort(Comparator.comparing((Map<String, Object> x) -> Py.s(x.get("data"))).thenComparing(x -> Py.s(x.get("codigo"))));
        return out;
    }

    public static Map<String, Object> relatorio(Conexao con, int ano, int mes, String visao) {
        Map<String, Object> p = Params.get(con);
        List<Map<String, Object>> todas = vendas(con, ano, p);
        if (!visao.equals("TOTAL")) todas.removeIf(v -> !visao.equals(v.get("empresa")));
        List<Map<String, Object>> porMes = new ArrayList<>();
        for (int m = 0; m < 12; m++) porMes.add(Py.map("mes", (long) m + 1, "qtd", 0L, "valor", 0.0));
        for (Map<String, Object> v : todas) {
            Map<String, Object> x = porMes.get((int) Py.toInt(v.get("mes")) - 1);
            x.put("qtd", (long) x.get("qtd") + 1);
            x.put("valor", Py.round((double) x.get("valor") + (double) v.get("valor"), 2));
        }
        Map<Long, Map<String, Object>> ops = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT * FROM operacional WHERE ano=?", ano)) if (Py.truthy(r.get("mes"))) ops.put(r.lng("mes"), r.dict());
        for (Map<String, Object> x : porMes) {
            Map<String, Object> o = ops.getOrDefault((Long) x.get("mes"), Map.of());
            x.put("leads", o.get("leads"));
            x.put("propostas", o.get("propostas"));
        }
        List<Map<String, Object>> lista = listaVendedores(con, p, null);
        List<Object> nomes = new ArrayList<>();
        for (Map<String, Object> v : lista) nomes.add(v.get("nome"));
        return Py.map("ano", (long) ano, "mes", mes != 0 ? (Object) (long) mes : null, "visao", visao, "vendas", todas, "por_mes", porMes,
                "vendedores", nomes, "vendedores_info", lista, "legado", LEGADO, "tipos", TIPOS, "empresas", List.of(Py.EMPRESAS));
    }
}
