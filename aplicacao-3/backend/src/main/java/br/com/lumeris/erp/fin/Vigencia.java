package br.com.lumeris.erp.fin;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;

/** Contratos com vigência (vigencia.py, 23/11/2026): Seguro, Monitoramento e Manutenção Preventiva. */
public final class Vigencia {
    private Vigencia() {}

    public static final int DIAS_RENOVACAO = 30;
    public static final List<String> TABS = List.of("seguros", "preventiva");

    public static LocalDate maisMeses(LocalDate d, int n) {
        int m = d.getMonthValue() - 1 + n;
        int a = d.getYear() + Math.floorDiv(m, 12);
        m = Math.floorMod(m, 12) + 1;
        int dias = LocalDate.of(a, m, 1).lengthOfMonth();
        return LocalDate.of(a, m, Math.min(d.getDayOfMonth(), dias));
    }

    public static String fimPadrao(Object inicio) {
        LocalDate d = inicio instanceof LocalDate ld ? ld : Py.parseDate(inicio);
        return d == null ? null : maisMeses(d, 12).minusDays(1).toString();
    }

    public static String etapa(Map<String, Object> r, LocalDate hoje) {
        if (hoje == null) hoje = LocalDate.now();
        String st = Py.s(r.get("status_fin")).strip().toUpperCase();
        if (st.equals("FINALIZADO")) return "FINALIZADO";
        if (!st.equals("VIGENTE")) return "PROPOSTA";
        LocalDate ini = Py.parseDate(r.get("vig_inicio")), fim = Py.parseDate(r.get("vig_fim"));
        if (Py.truthy(r.get("renovado_de")) && ini != null && ini.isAfter(hoje)) return "PROXIMO";
        if (fim != null && hoje.isAfter(fim)) return Py.truthy(r.get("renovado_para")) ? "RENOVADO" : "FINALIZADO";
        if (Py.truthy(r.get("renovado_para"))) return "VIGENTE";
        if (fim != null && !hoje.isBefore(fim.minusDays(DIAS_RENOVACAO))) return "RENOVACAO";
        return "VIGENTE";
    }

    public static Map<String, Object> calc(Map<String, Object> r) {
        LocalDate fim = Py.parseDate(r.get("vig_fim"));
        return Py.map("etapa", etapa(r, null), "dias_para_fim", fim == null ? null : ChronoUnit.DAYS.between(LocalDate.now(), fim));
    }

    public static Map<String, Object> renovar(Conexao con, String tab, long rid, Map<String, Object> d) {
        if (!TABS.contains(tab)) throw new IllegalArgumentException("Renovação só existe em Seguro, Monitoramento e Manutenção Preventiva.");
        Row r0 = con.execute("SELECT * FROM " + tab + " WHERE id=?", rid).fetchone();
        if (r0 == null) throw new IllegalArgumentException("Contrato não encontrado.");
        Map<String, Object> r = r0.dict();
        if (Py.truthy(r.get("renovado_para"))) throw new IllegalArgumentException("Este contrato já foi renovado.");
        LocalDate ini = Py.parseDate(d.get("vig_inicio"));
        if (ini == null) {
            LocalDate fimAnt = Py.parseDate(r.get("vig_fim"));
            ini = fimAnt != null ? fimAnt.plusDays(1) : LocalDate.now();
        }
        LocalDate fim = Py.parseDate(d.get("vig_fim"));
        if (fim == null) fim = Py.parseDate(fimPadrao(ini));
        if (fim.isBefore(ini)) throw new IllegalArgumentException("O fim da vigência não pode ser antes do início.");
        double valor = Py.num(d.get("valor"));
        if (valor <= 0) throw new IllegalArgumentException("Informe o valor do novo período.");
        Object ident = Py.or(r.get("numero"), Py.or(r.get("id_contrato"), "#" + rid));
        Map<String, Object> novo = Py.map("cliente", r.get("cliente"), "empresa", r.get("empresa"),
                "mod_pagto", Py.or(d.get("mod_pagto"), r.get("mod_pagto")), "status_fin", "VIGENTE", "vig_inicio", ini.toString(),
                "vig_fim", fim.toString(), "renovado_de", rid, "observacao", "Renovação de " + ident);
        if (tab.equals("seguros")) {
            String numero = Py.s(d.get("numero")).strip();
            if (numero.isEmpty()) throw new IllegalArgumentException("Informe o número do novo período.");
            String n0 = Py.s(r.get("numero")).strip().toUpperCase();
            String pre = n0.length() > 3 ? n0.substring(0, 3) : n0;
            if ((pre.equals("ISS") || pre.equals("IMS")) && !numero.toUpperCase().startsWith(pre)) numero = pre + " " + numero;
            novo.put("numero", numero);
            novo.put("valor", valor);
            novo.put("data", ini.toString());
            novo.put("status_nf", "NÃO EMITIDA");
            novo.put("seguradora", d.get("seguradora"));
        } else {
            String idc = Py.s(d.get("id_contrato")).strip();
            novo.put("id_contrato", idc.isEmpty() ? r.get("id_contrato") : idc);
            novo.put("venda_valor", valor);
            novo.put("equipe", r.get("equipe"));
            double np = Py.num(d.get("parcelas"));
            if (np == 0) np = Py.num(r.get("parcelas"));
            if (np == 0) np = 12;
            novo.put("parcelas", (long) np);
            novo.put("primeiro_vencimento", d.get("primeiro_vencimento"));
        }
        long nid = Tabelas.insert(con, tab, novo);
        Db.comTrava(() -> {
            con.execute("UPDATE " + tab + " SET renovado_para=?, status_fin='VIGENTE' WHERE id=?", nid, rid);
            con.commit();
        });
        return Py.map("id", nid);
    }
}
