package br.com.lumeris.erp.pessoas;

import static br.com.lumeris.erp.pessoas.PessoasBase.m;
import static br.com.lumeris.erp.pessoas.PessoasBase.mm;
import static br.com.lumeris.erp.pessoas.PessoasBase.n;
import static br.com.lumeris.erp.pessoas.PessoasBase.r2;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Params;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * pessoas_contas.py: contas a pagar da folha do mês (adiantamento dia 15 de M; saldo CLT, estágio e cooperados dia 5 FIXO
 * de M+1; FGTS e INSS no dia dos encargos de M+1; VT e Flash no último dia útil de M) e a geração em Custos.
 */
public final class PessoasContas {
    private PessoasContas() {}

    /** n-ésimo dia útil (seg–sex, sem feriado) do mês. */
    static LocalDate diaUtil(int ano, int mes, int n, Set<String> fer) {
        int c = 0;
        for (LocalDate d : PessoasBase.dias(ano, mes)) {
            if (PessoasBase.wd(d) < 5 && !fer.contains(d.toString())) {
                c++;
                if (c == n) return d;
            }
        }
        return LocalDate.of(ano, mes, PessoasBase.diasNoMes(ano, mes));
    }

    /** _dia_fixo(ano, mes, dia): int(dia or 1) limitado ao mês. */
    static LocalDate diaFixo(int ano, int mes, double dia) {
        long x = dia != 0 ? (long) dia : 1;
        return LocalDate.of(ano, mes, (int) Math.min(Math.max(x, 1), PessoasBase.diasNoMes(ano, mes)));
    }

    static LocalDate ultimoDiaUtil(int ano, int mes, Set<String> fer) {
        List<LocalDate> ds = PessoasBase.dias(ano, mes);
        for (int k = ds.size() - 1; k >= 0; k--) {
            LocalDate d = ds.get(k);
            if (PessoasBase.wd(d) < 5 && !fer.contains(d.toString())) return d;
        }
        return LocalDate.of(ano, mes, PessoasBase.diasNoMes(ano, mes));
    }

    static double par(Map<String, Object> p, String k, long padrao) {
        return Py.num(Py.or(p.get(k), padrao));
    }

    /** Contas a pagar da folha do mês M (cada conta entra em Custos no mês do pagamento). */
    public static List<Map<String, Object>> planejar(Conexao con, int ano, int mes) {
        Map<String, Object> p = Params.get(con);
        Set<String> fer = PessoasFolha.feriadosSet(con);
        int[] pr = PessoasBase.prox(ano, mes);
        int pa = pr[0], pm = pr[1];
        LocalDate vAdiant = diaFixo(ano, mes, par(p, "folha_dia_adiantamento", 15));
        LocalDate vBenef = ultimoDiaUtil(ano, mes, fer);
        LocalDate vSalario = diaFixo(pa, pm, par(p, "folha_dia_saldo", 5));
        LocalDate vCoop = diaFixo(pa, pm, par(p, "folha_dia_cooperados", 5));
        LocalDate vEnc = diaFixo(pa, pm, par(p, "folha_dia_encargos", 20));
        String ref0 = ano + "-" + mm(mes), rot = mm(mes) + "/" + ano, rotProx = mm(pm) + "/" + pa;
        List<Map<String, Object>> contas = new ArrayList<>();
        Map<String, double[]> guias = new LinkedHashMap<>();          // emp -> [fgts, inss, taxa]
        Map<String, double[]> retidos = new LinkedHashMap<>();        // "emp|cod" -> [inss, irrf, consignado, contribuicao]
        Map<String, Integer> retCod = new HashMap<>();
        Map<String, String> retEmp = new HashMap<>();

        class Add {
            void add(String ref, int cod, String desc, Object forn, String emp, double valor, LocalDate venc, String cat, long pendente) {
                if (r2(valor) > 0) {
                    contas.add(Py.map("ref", ref, "codigo", (long) cod, "descricao", desc, "fornecedor", forn, "empresa", emp, "valor", r2(valor),
                            "vencimento", venc.toString(), "categoria", cat, "pendente", pendente));
                }
            }
        }
        Add a = new Add();
        for (Object o : Py.asList(PessoasFolha.folha(con, ano, mes, false).get("linhas"))) {
            Map<String, Object> l = Py.asMap(o);
            Map<String, Object> f = m(l.get("funcionario")), v = m(l.get("verbas"));
            String tipo = Py.str(l.get("tipo"));
            if (tipo.equals("TERCEIRIZADO")) continue;
            long pend = PessoasBase.i(m(l.get("contagem")), "nao_marcados");
            String emp = Py.normEmpresa(f.get("empresa"), "ILUMINAR");
            Object nome = f.get("nome");
            String area = Py.str(Py.or(f.get("area"), "OBRA")).toUpperCase();
            String ref = ref0 + ":" + f.get("id");
            if (Py.truthy(l.get("rescisao"))) {
                if (tipo.equals("CLT") && vAdiant.toString().compareTo(Py.str(m(l.get("rescisao")).get("data_saida"))) <= 0) {
                    a.add(ref + ":adiantamento", PessoasBase.codSalario("CLT", area, 26), "Folha " + rot + " · adiantamento · " + nome, nome, emp,
                            n(v, "adiantamento"), vAdiant, "Salários", 0);
                }
                continue;
            }
            if (tipo.equals("CLT")) {
                int cod = PessoasBase.codSalario("CLT", area, 26);
                a.add(ref + ":adiantamento", cod, "Folha " + rot + " · adiantamento · " + nome, nome, emp,
                        v.containsKey("adiantamento_liquido") ? n(v, "adiantamento_liquido") : n(v, "adiantamento"), vAdiant, "Salários", 0);
                a.add(ref + ":saldo", cod, "Folha " + rot + " · saldo do salário (líquido) · " + nome, nome, emp, n(v, "saldo_salario"), vSalario, "Salários", pend);
                a.add(ref + ":vt", PessoasBase.COD_BENEFICIOS, "Vale-transporte " + rotProx + " · " + nome, nome, emp, n(v, "vt_a_pagar"), vBenef, "Vale Transporte", 0);
                double[] g = guias.computeIfAbsent(emp, k -> new double[3]);
                g[0] += n(v, "fgts");
                g[1] += n(v, "inss_patronal");
                String rk = emp + "|" + cod;
                double[] r = retidos.computeIfAbsent(rk, k -> new double[4]);
                retCod.put(rk, cod);
                retEmp.put(rk, emp);
                r[0] += PessoasBase.nd(v, "inss_empregado", 0.0);
                r[1] += PessoasBase.nd(v, "irrf", 0.0);
                r[2] += PessoasBase.nd(v, "consignado", 0.0);
                r[3] += PessoasBase.nd(v, "contribuicao", 0.0);
            } else if (tipo.equals("COOPERADO")) {
                int cod = PessoasBase.codSalario("COOPERADO", area, 25);
                a.add(ref + ":pagamento", cod, "Folha " + rot + " · cooperado · " + nome, nome, emp, n(v, "remuneracao"), vCoop, "Cooperados", pend);
                a.add(ref + ":flash", PessoasBase.COD_BENEFICIOS, "Cartão Flash " + rotProx + " · " + nome, nome, emp, n(v, "flash_a_pagar"), vBenef, "Benefícios", 0);
                guias.computeIfAbsent(emp, k -> new double[3])[2] += n(v, "taxa_cooperativa");
            } else {
                a.add(ref + ":bolsa", PessoasBase.COD_ESTAGIO, "Folha " + rot + " · bolsa estágio · " + nome, nome, emp, n(v, "remuneracao"), vSalario, "Estágio", pend);
                a.add(ref + ":vt", PessoasBase.COD_BENEFICIOS, "Vale-transporte " + rotProx + " · " + nome, nome, emp, n(v, "vt_a_pagar"), vBenef, "Vale Transporte", 0);
            }
            if (Py.truthy(v.get("outros_beneficios"))) {
                a.add(ref + ":outros", PessoasBase.COD_BENEFICIOS, "Folha " + rot + " · outros benefícios · " + nome, nome, emp, n(v, "outros_beneficios"),
                        vSalario, "Benefícios", 0);
            }
        }
        // férias pagas neste mês: o líquido no dia do pagamento; INSS/IRRF retidos e FGTS nas guias do mês
        LocalDate fimMes = LocalDate.of(ano, mes, PessoasBase.diasNoMes(ano, mes));
        Map<Object, Map<String, Object>> funcs = new HashMap<>();
        for (Row r : con.execute("SELECT * FROM funcionarios")) funcs.put(r.get("id"), r.dict());
        for (Object o : Py.asList(PessoasFerias.feriasMes(con, ano, mes).get("pagar"))) {
            Map<String, Object> rc = Py.asMap(o);
            Map<String, Object> f = funcs.get(rc.get("func_id"));
            if (f == null || PessoasBase.desligado(f, fimMes)) continue;
            Map<String, Object> v = m(rc.get("valores"));
            String emp = Py.str(rc.get("empresa"));
            int cod = (int) Py.toInt(rc.get("codigo"));
            LocalDate ini = LocalDate.parse(Py.str(rc.get("inicio"))), fim = LocalDate.parse(Py.str(rc.get("fim")));
            String desc = "Férias " + mm(ini.getDayOfMonth()) + "/" + mm(ini.getMonthValue()) + " a " + PessoasBase.br(fim) + " · " + rc.get("nome");
            a.add(ref0 + ":" + f.get("id") + ":ferias:" + rc.get("id"), cod, desc, rc.get("nome"), emp, n(v, "liquido"),
                    LocalDate.parse(Py.str(rc.get("pagamento"))), "Salários", 0);
            double[] g = guias.computeIfAbsent(emp, k -> new double[3]);
            g[0] += n(v, "fgts");
            g[1] += n(v, "inss_patronal");
            String rk = emp + "|" + cod;
            double[] r = retidos.computeIfAbsent(rk, k -> new double[4]);
            retCod.put(rk, cod);
            retEmp.put(rk, emp);
            r[0] += n(v, "inss");
            r[1] += n(v, "irrf");
        }
        for (Map.Entry<String, double[]> e : guias.entrySet()) {
            String emp = e.getKey();
            double[] g = e.getValue();
            a.add(ref0 + ":" + emp + ":fgts", PessoasBase.COD_FGTS, "Folha " + rot + " · FGTS · " + emp, "FGTS (guia)", emp, g[0], vEnc, "FGTS", 0);
            a.add(ref0 + ":" + emp + ":inss", PessoasBase.COD_INSS, "Folha " + rot + " · INSS patronal · " + emp, "INSS (guia)", emp, g[1], vEnc, "INSS", 0);
            a.add(ref0 + ":" + emp + ":taxa", PessoasBase.COD_TAXA_COOP, "Folha " + rot + " · taxa da cooperativa · " + emp, "Cooperativa", emp, g[2], vCoop, "Cooperados", 0);
        }
        String[] chaves = {"inss", "irrf", "consignado", "contribuicao"};
        String[][] rotRet = {{"INSS descontado dos funcionários", "INSS (guia)", "INSS"}, {"IRRF retido (DARF)", "Receita Federal (DARF)", "Impostos"},
                {"Consignado – crédito do trabalhador (guia FGTS Digital)", "FGTS Digital (guia)", "Salários"},
                {"Contribuição assistencial (sindicato)", "Sindicato", "Salários"}};
        for (Map.Entry<String, double[]> e : retidos.entrySet()) {
            String emp = retEmp.get(e.getKey());
            int cod = retCod.get(e.getKey());
            for (int k = 0; k < 4; k++) {
                double val = e.getValue()[k];
                if (val >= 1) {                    // centavos não viram conta
                    a.add(ref0 + ":" + emp + ":" + cod + ":" + chaves[k], cod, "Folha " + rot + " · " + rotRet[k][0] + " · " + emp, rotRet[k][1], emp, val, vEnc,
                            rotRet[k][2], 0);
                }
            }
        }
        // possível duplicidade: lançamento manual (fora da folha) no mesmo mês de pagamento, mesma linha e empresa
        Map<String, List<Object>> manuais = new HashMap<>();
        for (Row r : con.execute("SELECT ano, mes, codigo, empresa, descricao, valor FROM custos WHERE folha_ref IS NULL AND codigo IS NOT NULL")) {
            String k = r.get("ano") + "|" + r.get("mes") + "|" + r.get("codigo") + "|" + Py.normEmpresa(r.get("empresa"), "ILUMINAR");
            // o Python troca vírgula e ponto no TEXTO INTEIRO (descrição incluída), não só no valor
            // corrigido: no Python a troca de vírgula por ponto pegava também a descrição
            String t = Py.str(r.get("descricao")) + " (R$ " + Py.fmtMilhar(Py.num(r.get("valor")), 2).replace(",", "X").replace(".", ",").replace("X", ".") + ")";
            manuais.computeIfAbsent(k, z -> new ArrayList<>()).add(t);
        }
        for (Map<String, Object> c : contas) {
            LocalDate d = LocalDate.parse(Py.str(c.get("vencimento")));
            c.put("ano", (long) d.getYear());
            c.put("mes", (long) d.getMonthValue());
            c.put("manuais", manuais.getOrDefault(d.getYear() + "|" + d.getMonthValue() + "|" + c.get("codigo") + "|" + c.get("empresa"), new ArrayList<>()));
        }
        return contas;
    }

    /**
     * Prévia (simular=true) ou criação das contas a pagar da folha em Custos. refs = só as contas escolhidas.
     * Recalcular recria as ainda não pagas; as pagas/conciliadas ficam.
     */
    public static Map<String, Object> gerarContas(Conexao con, Object anoObj, Object mesObj, Object refs, boolean simular) {
        int ano = (int) Py.toInt(anoObj), mes = (int) Py.toInt(mesObj);
        List<Map<String, Object>> contas = planejar(con, ano, mes);
        String ref0 = ano + "-" + mm(mes);
        Map<Object, Map<String, Object>> existentes = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT * FROM custos WHERE folha_ref LIKE ?", ref0 + ":%")) existentes.put(r.get("folha_ref"), r.dict());
        Set<Object> pagas = new HashSet<>();
        for (Map.Entry<Object, Map<String, Object>> e : existentes.entrySet()) {
            Map<String, Object> r = e.getValue();
            if (Py.truthy(r.get("data_pagamento")) || Py.s(r.get("status")).toUpperCase().equals("OK")) pagas.add(e.getKey());
        }
        Set<String> ligadas = new HashSet<>();
        for (Row r : con.execute("SELECT ref FROM conc_link WHERE origem='custo'")) ligadas.add(Py.str(r.get("ref")));
        Set<Object> travadas = new HashSet<>();
        for (Map.Entry<Object, Map<String, Object>> e : existentes.entrySet()) {
            if (pagas.contains(e.getKey()) || ligadas.contains(Py.str(e.getValue().get("id")))) travadas.add(e.getKey());
        }
        for (Map<String, Object> c : contas) {
            Object ref = c.get("ref");
            c.put("situacao", pagas.contains(ref) ? "paga" : travadas.contains(ref) ? "conciliada" : existentes.containsKey(ref) ? "gerada" : "nova");
            c.put("sugerir", !travadas.contains(ref) && (existentes.containsKey(ref)
                    || (!Py.truthy(c.get("manuais")) && !Py.truthy(c.get("pendente")))));
        }
        if (simular) {
            double t = 0;
            for (Map<String, Object> c : contas) t += n(c, "valor");
            return Py.map("contas", contas, "total", r2(t));
        }
        Set<Object> escolha = new HashSet<>();
        if (refs != null) {
            if (refs instanceof String s) for (char ch : s.toCharArray()) escolha.add(String.valueOf(ch));
            else escolha.addAll(Py.asList(refs));
        } else {
            for (Map<String, Object> c : contas) if (Py.truthy(c.get("sugerir"))) escolha.add(c.get("ref"));
        }
        List<String> bloq = new ArrayList<>();
        for (Map<String, Object> c : contas) {
            Object ref = c.get("ref");
            if (escolha.contains(ref) && Py.truthy(c.get("pendente")) && !existentes.containsKey(ref) && !travadas.contains(ref)) {
                bloq.add(c.get("fornecedor") + " (" + c.get("pendente") + " dia(s))");
            }
        }
        if (!bloq.isEmpty()) {
            throw new IllegalArgumentException("Presença incompleta: marque no Controle de presença os dias úteis que faltam antes de gerar "
                    + String.join("; ", bloq) + ".");
        }
        long criadas = Db.comTrava(() -> {
            long q = 0;
            for (Map.Entry<Object, Map<String, Object>> e : existentes.entrySet()) {
                if (!travadas.contains(e.getKey())) con.execute("DELETE FROM custos WHERE id=?", e.getValue().get("id"));
            }
            for (Map<String, Object> c : contas) {
                if (travadas.contains(c.get("ref")) || !escolha.contains(c.get("ref"))) continue;
                con.execute("INSERT INTO custos (ano, mes, codigo, descricao, empresa, valor, status, vencimento, fornecedor, categoria, "
                                + "so_pagamento, centro_custos, observacao, folha_ref) VALUES (?,?,?,?,?,?, 'AGENDADO', ?,?,?,0,?,?,?)",
                        c.get("ano"), c.get("mes"), c.get("codigo"), c.get("descricao"), c.get("empresa"), c.get("valor"), c.get("vencimento"),
                        c.get("fornecedor"), c.get("categoria"), "Folha de pagamento",
                        "Gerado pela folha (RH e Pessoas). Recalcular recria as contas ainda não pagas.", c.get("ref"));
                q++;
            }
            con.commit();
            return q;
        });
        long mantidas = 0, puladas = 0;
        double total = 0;
        for (Map<String, Object> c : contas) {
            Object ref = c.get("ref");
            if (travadas.contains(ref)) mantidas++;
            if (!travadas.contains(ref) && !escolha.contains(ref)) puladas++;
            if (escolha.contains(ref) && !travadas.contains(ref)) total += n(c, "valor");
        }
        return Py.map("criadas", criadas, "mantidas_pagas", mantidas, "puladas", puladas, "total", r2(total));
    }
}
