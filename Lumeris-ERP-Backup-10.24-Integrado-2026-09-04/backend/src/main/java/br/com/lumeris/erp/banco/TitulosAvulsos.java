package br.com.lumeris.erp.banco;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Params;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.base.Trilha;
import br.com.lumeris.erp.fin.ContasBase;
import br.com.lumeris.erp.fin.Tabelas;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * PADRÃO PROVISÓRIO dos ganchos do Financeiro (Ganchos.montarTitulos / contasItens / baixar / criarConta), para o Banco
 * funcionar e ser testado antes de o contas.py ser portado. Cobre as CONTAS A PAGAR do Custos e os LANÇAMENTOS AVULSOS (sem as parcelas de projeto), com os
 * mesmos campos e regras de contas_titulos._montar/itens; a baixa cobre "lancamento" e "custo" (contas._baixar) e o
 * criar_conta é o do Python. Quando o bloco Financeiro ligar os ganchos, esta classe deixa de ser usada.
 */
public final class TitulosAvulsos {
    private TitulosAvulsos() {}

    public static List<Map<String, Object>> montar(Conexao con, LocalDate hoje) {
        if (hoje == null) hoje = LocalDate.now();
        Map<String, Object> p = Params.get(con);
        Map<Long, Object> cmap = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT id, nome FROM contas_fin")) cmap.put(r.lng("id"), r.get("nome"));
        Map<String, Long> links = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT mov_id, origem, ref, n FROM conc_link WHERE origem<>'transferencia'")) {
            links.put(r.s("origem") + "|" + Py.str(r.get("ref")) + "|" + r.lng("n"), r.lngOrNull("mov_id"));
        }
        List<Map<String, Object>> out = new ArrayList<>();
        out.addAll(custos(con, hoje, p, cmap, links));
        for (Row l : con.execute("SELECT * FROM lancamentos ORDER BY id")) {
            double valor = Py.num(l.get("valor"));
            Object tp = l.get("tipo");
            if (!("Pagar".equals(tp) || "Receber".equals(tp)) || valor <= 0) continue;
            long id = l.lng("id");
            boolean baixado = Py.truthy(l.get("baixa_data"));
            LocalDate venc = Py.parseDate(l.get("vencimento"));
            String status;
            if (baixado) status = "Baixado";
            else if (venc == null) status = "Sem previsão";
            else if (venc.isBefore(hoje)) status = "Vencido";
            else status = "Em aberto";
            Long cid = BancoBase.lng(l.get("conta_id"));
            Object banco = null;
            if (cid != null && cmap.containsKey(cid)) banco = cmap.get(cid);
            else cid = null;
            Long lk = links.get("lancamento|" + id + "|0");
            String empresa = Py.normEmpresa(l.get("empresa"), Py.normEmpresa(p.get("empresa_conta_azul")));
            Map<String, Object> t = new LinkedHashMap<>();
            t.put("origem", "lancamento");
            t.put("ref", id);
            t.put("n", 0L);
            t.put("tipo", "Receber".equals(tp) ? "receber" : "pagar");
            t.put("descricao", Py.or(l.get("observacao"), Py.or(l.get("categoria"), "Lançamento")));
            t.put("cliente", l.get("fornecedor_cliente"));
            t.put("valor", Py.round(valor, 2));
            t.put("vencimento", venc == null ? null : venc.toString());
            t.put("data_prevista", null);
            t.put("data_efetiva", venc == null ? null : venc.toString());
            t.put("banco", banco);
            t.put("status", status);
            t.put("empresa", empresa);
            t.put("categoria", l.get("categoria"));
            t.put("baixa_data", l.get("baixa_data"));
            t.put("baixavel", false);
            t.put("editavel_data", false);
            t.put("cod", String.format("L%04d", id));
            t.put("centro_custos", l.get("centro_custos"));
            t.put("observacao_original", l.get("observacao"));
            t.put("conciliar_manual", lk);
            t.put("baixado_manual", baixado);
            t.put("empresa_definida", Py.truthy(l.get("empresa")));
            t.put("sem_empresa", !List.of(Py.EMPRESAS).contains(Py.s(l.get("empresa")).strip().toUpperCase()));
            t.put("conta_id", cid);
            t.put("sem_valor", false);
            t.put("link_mov", lk);
            t.put("valor_principal", Py.round(valor, 2));
            t.put("valor_caixa", Py.round(valor, 2));
            t.put("historico", false);
            t.put("status_conciliacao", null);
            t.put("n_extrato", null);
            t.put("conciliado", false);
            t.put("ambiguo", false);
            t.put("chave", "lancamento:" + id + ":0");
            out.add(t);
        }
        return out;
    }

    /** Contas a pagar do bloco Custos (contas_titulos._montar, parte "custos"; PAUSADO e códigos de receita ficam de fora). */
    static List<Map<String, Object>> custos(Conexao con, LocalDate hoje, Map<String, Object> p, Map<Long, Object> cmap, Map<String, Long> links) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (Row row : con.execute("SELECT * FROM custos ORDER BY id")) {
            Map<String, Object> r = row.dict();
            double v = Py.num(r.get("valor"));
            Object cod = r.get("codigo");
            boolean receita = cod != null && ContasBase.CODIGOS_RECEITA.contains((int) Py.toInt(cod));
            if (Py.s(r.get("status")).strip().toUpperCase().equals("PAUSADO") || receita) continue;
            long ano = Py.truthy(r.get("ano")) ? Py.toInt(r.get("ano")) : 0, mes = Py.truthy(r.get("mes")) ? Py.toInt(r.get("mes")) : 0;
            boolean aPreencher = v <= 0 && (ano > hoje.getYear() || (ano == hoje.getYear() && mes >= hoje.getMonthValue()));
            if (v <= 0 && !aPreencher) continue;
            long id = row.lng("id");
            String nome = Py.s(r.get("fornecedor")).strip();
            Object nomeF = nome.isEmpty() ? Py.or(r.get("descricao"), "Custo") : nome;
            String desc = Py.str(Py.or(r.get("descricao"), "Custo")) + (Py.truthy(r.get("parcela")) ? " (" + Py.str(r.get("parcela")) + ")" : "");
            LocalDate venc = ContasBase.custoVencimento(r);
            boolean baixado = !aPreencher && (Py.truthy(r.get("data_pagamento")) || Py.s(r.get("status")).strip().toUpperCase().equals("OK"));
            Object baixa = Py.truthy(r.get("data_pagamento")) ? r.get("data_pagamento") : (venc != null ? venc.toString() : null);
            String status;
            if (baixado) status = "Baixado";
            else if (venc == null) status = "Sem previsão";
            else if (venc.isBefore(hoje)) status = "Vencido";
            else status = "Em aberto";
            Long cid = BancoBase.lng(r.get("conta_id"));
            Object banco = null;
            if (cid != null && cmap.containsKey(cid)) banco = cmap.get(cid);
            else cid = null;
            Long lk = links.get("custo|" + id + "|0");
            String empresa = Py.normEmpresa(r.get("empresa"), Py.normEmpresa(p.get("empresa_conta_azul")));
            Map<String, Object> t = new LinkedHashMap<>();
            t.put("origem", "custo");
            t.put("ref", id);
            t.put("n", 0L);
            t.put("tipo", "pagar");
            t.put("descricao", desc);
            t.put("cliente", nomeF);
            t.put("valor", Py.round(v, 2));
            t.put("vencimento", venc == null ? null : venc.toString());
            t.put("data_prevista", null);
            t.put("data_efetiva", venc == null ? null : venc.toString());
            t.put("banco", banco);
            t.put("status", status);
            t.put("empresa", empresa);
            t.put("categoria", r.get("categoria"));
            t.put("baixa_data", baixado ? baixa : null);
            t.put("baixavel", true);
            t.put("editavel_data", false);
            t.put("cod", String.format("C%04d", id));
            t.put("centro_custos", r.get("centro_custos"));
            t.put("observacao_original", r.get("observacao"));
            t.put("conciliar_manual", lk);
            t.put("baixado_manual", baixado);
            t.put("empresa_definida", true);
            t.put("sem_empresa", false);
            t.put("conta_id", cid);
            t.put("sem_valor", aPreencher);
            t.put("link_mov", lk);
            t.put("valor_principal", Py.round(v, 2));
            t.put("valor_caixa", Py.round(v, 2));
            t.put("historico", false);
            t.put("status_conciliacao", null);
            t.put("n_extrato", null);
            t.put("conciliado", false);
            t.put("ambiguo", false);
            t.put("chave", "custo:" + id + ":0");
            t.put("codigo", r.get("codigo"));
            t.put("so_pagamento", r.get("so_pagamento"));
            out.add(t);
        }
        return out;
    }

    /** contas.itens: títulos cruzados com os vínculos gravados; conciliado = Baixado na data do extrato. */
    public static Map<String, Object> itens(Conexao con, LocalDate hoje) {
        if (hoje == null) hoje = LocalDate.now();
        List<Map<String, Object>> tits = Conciliacao.titulosConciliados(con, null, hoje);
        for (Map<String, Object> t : tits) {
            if (Py.truthy(t.get("conciliado")) && !Py.truthy(t.get("baixado_manual"))
                    && ("pagar".equals(t.get("tipo")) || "lancamento".equals(t.get("origem")))) {
                t.put("status", "Baixado");
                t.put("baixa_data", t.get("data_baixa"));
            }
        }
        tits.sort(Comparator.comparing((Map<String, Object> x) -> Py.truthy(x.get("data_efetiva")) ? Py.str(x.get("data_efetiva")) : "9999-12-31")
                .thenComparing(x -> Py.s(x.get("cliente"))));
        return Py.map("hoje", hoje.toString(), "itens", tits, "formas", ContasBase.FORMAS, "bancos", ContasBase.BANCOS);
    }

    /** contas.baixar (só lançamento avulso e custo; as parcelas de projeto ficam para o Financeiro). */
    public static long baixar(Conexao con, String origem, Object ref, Object n, String data, Object valor) {
        if (!ContasBase.ORIGENS.contains(origem)) throw new IllegalArgumentException("Item inválido.");
        String dd = ContasBase.dataOk(data, "Data da baixa");
        if (origem.equals("lancamento")) {
            if (con.execute("SELECT id FROM lancamentos WHERE id=?", ref).fetchone() == null) {
                throw new IllegalArgumentException("Lançamento não encontrado.");
            }
            Db.comTrava(() -> {
                con.execute("UPDATE lancamentos SET baixa_data=? WHERE id=?", dd, ref);
                con.commit();
            });
        } else if (origem.equals("custo")) {
            if (con.execute("SELECT id FROM custos WHERE id=?", ref).fetchone() == null) {
                throw new IllegalArgumentException("Conta a pagar não encontrada.");
            }
            Db.comTrava(() -> {
                con.execute("UPDATE custos SET data_pagamento=?, status=? WHERE id=?", dd, dd != null ? "OK" : "AGENDADO", ref);
                con.commit();
            });
        } else {
            throw new IllegalArgumentException("Baixa de títulos de projeto ainda não foi passada para a Aplicação 3 (contas).");
        }
        Db.comTrava(() -> {
            Trilha.registrar(con, Py.truthy(data) ? "baixa" : "desfazer baixa", origem, ref, null,
                    Py.map("n", null, "data", Py.truthy(data) ? data : null, "valor", BancoBase.vazio(valor) ? null : valor));
            con.commit();
        });
        return 0;
    }

    /** contas.criar_conta. */
    public static List<Object> criarConta(Conexao con, Map<String, Object> d) {
        Object tipo = d.get("tipo");
        if (!"Pagar".equals(tipo) && !"Receber".equals(tipo)) throw new IllegalArgumentException("Tipo inválido.");
        LocalDate primeira = Py.parseDate(d.get("vencimento"));
        double valor = Py.num(d.get("valor"));
        String nome = Py.s(d.get("fornecedor_cliente")).strip();
        if (primeira == null || valor <= 0 || nome.isEmpty()) throw new IllegalArgumentException("Informe fornecedor/cliente, valor e vencimento.");
        int n = (int) Py.toInt(Py.or(d.get("parcelas"), 1L));
        if (n < 1 || n > 120) throw new IllegalArgumentException("Nº de parcelas deve ficar entre 1 e 120.");
        Map<String, Object> p = Params.get(con);
        String empresa = Py.normEmpresa(d.get("empresa"), Py.normEmpresa(p.get("empresa_conta_azul")));
        boolean total = Py.truthy(d.get("valor_e_total"));
        double cada = total ? Py.round(valor / n, 2) : valor;
        List<Object> ids = new ArrayList<>();
        for (int i = 0; i < n; i++) {
            double v = (!total || i < n - 1) ? cada : Py.round(valor - cada * (n - 1), 2);
            LocalDate venc = ContasBase.addMeses(primeira, i);
            String obs = Py.s(d.get("observacao")).strip();
            boolean pago = Py.truthy(d.get("pago")) && i == 0;
            String dataPg = null;
            if (pago) {
                dataPg = ContasBase.dataOk(d.get("data_pagamento"), "Data do pagamento");
                if (dataPg == null) dataPg = venc.toString();
            }
            Long cid = BancoBase.vazio(d.get("conta_id")) ? null : Py.toInt(d.get("conta_id"));
            if ("Receber".equals(tipo)) {
                if (n > 1) obs = (obs.isEmpty() ? "" : obs + " ") + "(" + (i + 1) + "/" + n + ")";
                long lid = Conciliacao.cadastrarLancamento(con, Py.map("tipo", tipo, "vencimento", venc.toString(), "valor", v,
                        "fornecedor_cliente", nome, "categoria", d.get("categoria"), "centro_custos", d.get("centro_custos"),
                        "observacao", obs.isEmpty() ? null : obs, "empresa", empresa));
                String dp = dataPg;
                Db.comTrava(() -> {
                    con.execute("UPDATE lancamentos SET conta_id=?, baixa_data=? WHERE id=?", cid, dp, lid);
                    con.commit();
                });
                ids.add(lid);
                continue;
            }
            Object codigo = d.get("codigo");
            Object cod = !BancoBase.vazio(codigo) ? (Object) Py.toInt(codigo) : ContasBase.CATEGORIA_CODIGO.get(Py.s(d.get("categoria")));
            Object sp = d.get("so_pagamento");
            Map<String, Object> linha = new LinkedHashMap<>();
            linha.put("ano", (long) venc.getYear());
            linha.put("mes", (long) venc.getMonthValue());
            linha.put("codigo", cod);
            linha.put("descricao", Py.s(d.get("descricao")).strip().isEmpty() ? nome : Py.s(d.get("descricao")).strip());
            linha.put("empresa", empresa);
            linha.put("valor", v);
            linha.put("status", pago ? "OK" : Py.s(Py.or(d.get("status"), "AGENDADO")).toUpperCase());
            linha.put("observacao", obs.isEmpty() ? null : obs);
            linha.put("fornecedor", nome);
            linha.put("categoria", d.get("categoria"));
            linha.put("forma", d.get("forma"));
            linha.put("vencimento", venc.toString());
            String cc = Py.s(d.get("centro_custos")).strip();
            linha.put("centro_custos", cc.isEmpty() ? null : cc);
            linha.put("conta_id", cid);
            linha.put("data_pagamento", dataPg);
            linha.put("parcela", n > 1 ? (i + 1) + "/" + n : null);
            linha.put("so_pagamento", BancoBase.vazio(sp) ? null : (Object) Py.toInt(sp));
            ids.add(Tabelas.insert(con, "custos", linha));
        }
        return ids;
    }
}
