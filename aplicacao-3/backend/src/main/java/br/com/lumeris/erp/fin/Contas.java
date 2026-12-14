package br.com.lumeris.erp.fin;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Params;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.base.Trilha;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.BiFunction;

/**
 * Contas a receber e a pagar – gravação (contas.py) e ajustes de valor (contas_ajustes.py): programar parcelas, baixar
 * (e em lote), criar conta, contrato contínuo, editar/excluir conta, editar parcela e ajustar título na conciliação.
 */
public final class Contas {
    private Contas() {}

    /** conciliacao.cadastrar_lancamento (bloco Banco): padrão = porte fiel. Devolve o id do lançamento. */
    public static volatile BiFunction<Conexao, Map<String, Object>, Long> cadastrarLancamento = Contas::cadastrarLancamentoPadrao;

    static Long intOuNada(Object x) {
        try {
            return x == null || "".equals(x) ? null : Py.toInt(x);
        } catch (RuntimeException e) {
            return null;
        }
    }

    public static Long cadastrarLancamentoPadrao(Conexao con, Map<String, Object> d) {
        return Db.comTrava(() -> {
            long id = con.execute("INSERT INTO lancamentos (tipo, vencimento, valor, fornecedor_cliente, categoria, centro_custos, observacao, conciliar_manual, empresa) "
                    + "VALUES (?,?,?,?,?,?,?,?,?)", d.get("tipo"), Py.iso(d.get("vencimento")), Py.num(d.get("valor")), d.get("fornecedor_cliente"),
                    d.get("categoria"), d.get("centro_custos"), d.get("observacao"), intOuNada(d.get("conciliar_manual")),
                    Py.truthy(d.get("empresa")) ? Py.str(d.get("empresa")).strip().toUpperCase() : null).lastrowid;
            con.commit();
            return id;
        });
    }

    static String limpo(Object v) {
        String s = Py.s(v).strip();
        return s.isEmpty() ? null : s;
    }

    static boolean digitos(Object v) {
        String s = Py.s(v);
        return !s.isEmpty() && s.chars().allMatch(Character::isDigit);
    }

    /** Justificativa/forma/banco/data prevista do item e, se vier parcelas_lista, a programação das parcelas. */
    public static void salvarPlano(Conexao con, String origem, Object ref, Map<String, Object> d) {
        if (!Fin.em(ContasBase.ORIGENS, origem) || ref == null || "".equals(ref)) throw new IllegalArgumentException("Item inválido.");
        Long parcelas;
        try {
            parcelas = d.get("parcelas") == null || "".equals(d.get("parcelas")) ? null : Py.toInt(d.get("parcelas"));
        } catch (RuntimeException e) {
            throw new IllegalArgumentException("Nº de parcelas inválido.");
        }
        if (parcelas != null && parcelas < 1) throw new IllegalArgumentException("Nº de parcelas deve ser 1 ou mais.");
        String dataPrev = ContasBase.dataOk(d.get("data_prevista"), "Data prevista");
        Object lista0 = d.get("parcelas_lista");
        List<Object[]> novas = new ArrayList<>();
        if (lista0 != null) {
            List<Object> lista = Py.asList(lista0);
            for (int i = 1; i <= lista.size(); i++) {
                Map<String, Object> x = Py.asMap(lista.get(i - 1));
                double v = Py.num(x.get("valor"));
                if (v <= 0) throw new IllegalArgumentException("Parcela " + i + ": informe o valor.");
                Object tp = x.get("tipo");
                novas.add(new Object[]{ContasBase.dataOk(x.get("data_prevista"), "Data da parcela " + i), v, limpo(x.get("forma")), limpo(x.get("banco")),
                        "entrada".equals(tp) || "parcela".equals(tp) ? tp : null, Py.truthy(x.get("antecipado")) ? 1L : null,
                        digitos(x.get("vezes")) ? Py.toInt(x.get("vezes")) : null});
            }
        }
        Object[] vals = {dataPrev, limpo(d.get("forma")), parcelas, limpo(d.get("banco")), limpo(d.get("justificativa"))};
        String refS = Py.str(ref);
        Db.comTrava(() -> {
            boolean algum = false;
            for (Object v : vals) if (v != null) algum = true;
            if (!algum && !Py.truthy(d.get("conta_id"))) {
                con.execute("DELETE FROM contas_plano WHERE origem=? AND ref=?", origem, refS);
            } else {
                con.execute("INSERT INTO contas_plano (origem, ref, data_prevista, forma, parcelas, banco, justificativa) "
                        + "VALUES (?,?,?,?,?,?,?) ON CONFLICT(origem, ref) DO UPDATE SET data_prevista=excluded.data_prevista, "
                        + "forma=excluded.forma, parcelas=excluded.parcelas, banco=excluded.banco, justificativa=excluded.justificativa",
                        origem, refS, vals[0], vals[1], vals[2], vals[3], vals[4]);
            }
            if (d.containsKey("conta_id")) {
                Object c = d.get("conta_id");
                Long cid = c == null || "".equals(c) ? null : Py.toInt(c);
                Row ex = con.execute("SELECT 1 FROM contas_plano WHERE origem=? AND ref=?", origem, refS).fetchone();
                if (ex != null) con.execute("UPDATE contas_plano SET conta_id=? WHERE origem=? AND ref=?", cid, origem, refS);
                else if (cid != null) con.execute("INSERT INTO contas_plano (origem, ref, conta_id) VALUES (?,?,?)", origem, refS, cid);
            }
            if (lista0 != null) {
                con.execute("DELETE FROM contas_parcelas WHERE origem=? AND ref=? AND baixa_data IS NULL", origem, refS);
                long mx = (long) Py.num(con.execute("SELECT COALESCE(MAX(n),0) FROM contas_parcelas WHERE origem=? AND ref=?", origem, refS).escalar());
                for (int i = 1; i <= novas.size(); i++) {
                    Object[] x = novas.get(i - 1);
                    con.execute("INSERT INTO contas_parcelas (origem, ref, n, data_prevista, valor, forma, banco, tipo, antecipado, vezes) "
                            + "VALUES (?,?,?,?,?,?,?,?,?,?)", origem, refS, mx + i, x[0], x[1], x[2], x[3], x[4], x[5], x[6]);
                }
            }
            con.commit();
        });
    }

    /** Dá baixa num item; data vazia desfaz. Fica na trilha. */
    public static long baixar(Conexao con, Object origem, Object ref, Object n, Object data, Object valor) {
        long nReal = baixarInterno(con, origem, ref, n, data, valor);
        Db.comTrava(() -> {
            Map<String, Object> depois = new LinkedHashMap<>();
            depois.put("n", nReal != 0 ? nReal : null);
            depois.put("data", Py.truthy(data) ? data : null);
            depois.put("valor", valor == null || "".equals(valor) ? null : valor);
            Trilha.registrar(con, Py.truthy(data) ? "baixa" : "desfazer baixa", Py.str(origem), ref, null, depois);
            con.commit();
        });
        return nReal;
    }

    /** Conta já paga/recebida ou conciliada: o valor não muda por edição. */
    public static void travarValorPago(Conexao con, String origem, Object ref, Map<String, Object> novos) {
        String tab = "custo".equals(origem) ? "custos" : "lancamento".equals(origem) ? "lancamentos" : null;
        if (tab == null || !novos.containsKey("valor")) return;
        Row r = con.execute("SELECT * FROM " + tab + " WHERE id=?", Py.toInt(ref)).fetchone();
        if (r == null || Math.abs(Py.num(novos.get("valor")) - Py.num(r.get("valor"))) < 0.005) return;
        Row conciliado = con.execute("SELECT 1 FROM conc_link WHERE origem=? AND ref=?", origem, Py.str(ref)).fetchone();
        boolean pago = tab.equals("custos") ? Py.s(r.get("status")).toUpperCase().equals("OK") || Py.truthy(r.get("data_pagamento"))
                : Py.truthy(r.get("baixa_data"));
        if (conciliado != null) {
            throw new IllegalArgumentException("Este lançamento está conciliado com o extrato: o valor não pode ser alterado. "
                    + "Desvincule na Conciliação antes de corrigir.");
        }
        if (pago) throw new IllegalArgumentException("Esta conta já foi paga/recebida: o valor não pode ser alterado. Desfaça a baixa antes de corrigir.");
    }

    static long baixarInterno(Conexao con, Object origem0, Object ref, Object n0, Object data, Object valor) {
        if (!Fin.em(ContasBase.ORIGENS, origem0)) throw new IllegalArgumentException("Item inválido.");
        String origem = (String) origem0;
        String d = ContasBase.dataOk(data, "Data da baixa");
        if (origem.equals("lancamento")) {
            if (con.execute("SELECT id FROM lancamentos WHERE id=?", ref).fetchone() == null) throw new IllegalArgumentException("Lançamento não encontrado.");
            Db.comTrava(() -> {
                con.execute("UPDATE lancamentos SET baixa_data=? WHERE id=?", d, ref);
                con.commit();
            });
            return 0;
        }
        if (origem.equals("custo")) {
            if (con.execute("SELECT id FROM custos WHERE id=?", ref).fetchone() == null) throw new IllegalArgumentException("Conta a pagar não encontrada.");
            Db.comTrava(() -> {
                con.execute("UPDATE custos SET data_pagamento=?, status=? WHERE id=?", d, d != null ? "OK" : "AGENDADO", ref);
                con.commit();
            });
            return 0;
        }
        if (origem.equals("continua")) {
            if (con.execute("SELECT id FROM continua WHERE id=?", ref).fetchone() == null) throw new IllegalArgumentException("Parcela não encontrada.");
            Db.comTrava(() -> {
                con.execute("UPDATE continua SET status=?, data_recebimento=? WHERE id=?", d != null ? "PAGO" : "", d, ref);
                con.commit();
            });
            return 0;
        }
        long n = Py.toInt(Py.or(n0, 0L));
        String refS = Py.str(ref);
        return Db.comTrava(() -> {
            long nn = n;
            Row row = nn != 0 ? con.execute("SELECT * FROM contas_parcelas WHERE origem=? AND ref=? AND n=?", origem, refS, nn).fetchone() : null;
            if (row != null) {
                if (d != null) {
                    double extra = row.num("juros") + row.num("multa");
                    double recebido = Py.num(valor);
                    Object v = recebido <= 0 ? row.get("valor") : (Object) Math.max(Py.round(recebido - extra, 2), 0.01);
                    con.execute("UPDATE contas_parcelas SET baixa_data=?, baixa_valor=? WHERE origem=? AND ref=? AND n=?", d, v, origem, refS, nn);
                } else {
                    con.execute("UPDATE contas_parcelas SET baixa_data=NULL, baixa_valor=NULL WHERE origem=? AND ref=? AND n=?", origem, refS, nn);
                }
            } else if (d != null) {
                double v = Py.num(valor);
                if (v <= 0) throw new IllegalArgumentException("Informe o valor recebido.");
                long mx = (long) Py.num(con.execute("SELECT COALESCE(MAX(n),0) FROM contas_parcelas WHERE origem=? AND ref=?", origem, refS).escalar());
                con.execute("INSERT INTO contas_parcelas (origem, ref, n, data_prevista, valor, baixa_data, baixa_valor) VALUES (?,?,?,?,?,?,?)",
                        origem, refS, mx + 1, d, v, d, v);
                nn = mx + 1;
            }
            con.commit();
            return nn;
        });
    }

    /** Cria contas a pagar (linhas de Custos) ou a receber avulsas (lançamentos). */
    public static List<Long> criarConta(Conexao con, Map<String, Object> d) {
        Object tipo = d.get("tipo");
        if (!"Pagar".equals(tipo) && !"Receber".equals(tipo)) throw new IllegalArgumentException("Tipo inválido.");
        LocalDate primeira = Py.parseDate(d.get("vencimento"));
        double valor = Py.num(d.get("valor"));
        String nome = Py.s(d.get("fornecedor_cliente")).strip();
        if (primeira == null || valor <= 0 || nome.isEmpty()) throw new IllegalArgumentException("Informe fornecedor/cliente, valor e vencimento.");
        long n = Py.toInt(Py.or(d.get("parcelas"), 1L));
        if (!(1 <= n && n <= 120)) throw new IllegalArgumentException("Nº de parcelas deve ficar entre 1 e 120.");
        Map<String, Object> p = Params.get(con);
        String empresa = Py.normEmpresa(d.get("empresa"), Py.normEmpresa(p.get("empresa_conta_azul")));
        boolean total = Py.truthy(d.get("valor_e_total"));
        double cada = total ? Py.round(valor / n, 2) : valor;
        List<Long> ids = new ArrayList<>();
        for (int i = 0; i < n; i++) {
            double v = !total || i < n - 1 ? cada : Py.round(valor - cada * (n - 1), 2);
            LocalDate venc = ContasBase.addMeses(primeira, i);
            String obs = Py.s(d.get("observacao")).strip();
            boolean pago = Py.truthy(d.get("pago")) && i == 0;
            String dataPg = null;
            if (pago) {
                String x = ContasBase.dataOk(d.get("data_pagamento"), "Data do pagamento");
                dataPg = x != null ? x : venc.toString();
            }
            Object c = d.get("conta_id");
            Long cid = c == null || "".equals(c) ? null : Py.toInt(c);
            if (tipo.equals("Receber")) {
                if (n > 1) obs = (obs.isEmpty() ? "" : obs + " ") + "(" + (i + 1) + "/" + n + ")";
                Long lid = cadastrarLancamento.apply(con, Py.map("tipo", tipo, "vencimento", venc.toString(), "valor", v, "fornecedor_cliente", nome,
                        "categoria", d.get("categoria"), "centro_custos", d.get("centro_custos"), "observacao", obs.isEmpty() ? null : obs,
                        "empresa", empresa));
                String dp = dataPg;
                Db.comTrava(() -> {
                    con.execute("UPDATE lancamentos SET conta_id=?, baixa_data=? WHERE id=?", cid, dp, lid);
                    con.commit();
                });
                ids.add(lid);
                continue;
            }
            Object codigo = d.get("codigo");
            Object cod = codigo != null && !"".equals(codigo) ? (Object) Py.toInt(codigo)
                    : ContasBase.CATEGORIA_CODIGO.get(Py.s(d.get("categoria")));
            Object sp = d.get("so_pagamento");
            String desc = Py.s(d.get("descricao")).strip();
            Map<String, Object> linha = Py.map("ano", (long) venc.getYear(), "mes", (long) venc.getMonthValue(), "codigo", cod,
                    "descricao", desc.isEmpty() ? nome : desc, "empresa", empresa, "valor", v,
                    "status", pago ? "OK" : Py.str(Py.or(d.get("status"), "AGENDADO")).toUpperCase(), "observacao", obs.isEmpty() ? null : obs,
                    "fornecedor", nome, "categoria", d.get("categoria"), "forma", d.get("forma"), "vencimento", venc.toString(),
                    "centro_custos", limpo(d.get("centro_custos")), "conta_id", cid, "data_pagamento", dataPg,
                    "parcela", n > 1 ? (i + 1) + "/" + n : null, "so_pagamento", sp == null || "".equals(sp) ? null : Py.toInt(sp));
            ids.add(Tabelas.insert(con, "custos", linha));
        }
        return ids;
    }

    /** Um cadastro gera todas as parcelas mensais da manutenção contínua. */
    public static List<Long> gerarContratoContinuo(Conexao con, Map<String, Object> d) {
        String cliente = Py.s(d.get("cliente")).strip();
        LocalDate primeira = Py.parseDate(d.get("primeiro_vencimento"));
        double valor = Py.num(d.get("valor"));
        long n = Py.toInt(Py.or(d.get("parcelas"), 12L));
        if (cliente.isEmpty() || primeira == null || valor <= 0) throw new IllegalArgumentException("Informe cliente, valor da parcela e primeiro vencimento.");
        if (!(1 <= n && n <= 120)) throw new IllegalArgumentException("Nº de parcelas deve ficar entre 1 e 120.");
        List<Long> ids = new ArrayList<>();
        for (int i = 0; i < n; i++) {
            String mod = limpo(d.get("mod_pagto"));
            ids.add(Tabelas.insert(con, "continua", Py.map("id_contrato", limpo(d.get("id_contrato")), "cliente", cliente,
                    "mod_pagto", mod != null ? mod : n + " parcelas", "venda_valor", valor, "vencimento", ContasBase.addMeses(primeira, i).toString(),
                    "empresa", Py.or(d.get("empresa"), null), "equipe", Py.or(d.get("equipe"), null), "observacao", "Parcela " + (i + 1) + "/" + n)));
        }
        return ids;
    }

    /** Baixa dos recebimentos de clientes que bateram sem ambiguidade com o extrato. */
    public static Map<String, Object> aplicarConciliacao(Conexao con, LocalDate hoje) {
        if (hoje == null) hoje = LocalDate.now();
        int feitos = 0, ambiguos = 0;
        for (Map<String, Object> t : ContasTitulos.titulosConciliados(con, null, hoje)) {
            if (!"receber".equals(t.get("tipo")) || !Fin.em(ContasBase.ORIGENS_PROJETO, t.get("origem")) || !Py.truthy(t.get("conciliado"))
                    || Py.truthy(t.get("baixado_manual"))) continue;
            if (Py.truthy(t.get("ambiguo")) || !Py.truthy(t.get("data_baixa"))) {
                ambiguos++;
                continue;
            }
            baixar(con, t.get("origem"), t.get("ref"), t.get("n"), t.get("data_baixa"), t.get("valor"));
            feitos++;
        }
        return Py.map("baixados", (long) feitos, "ambiguos", (long) ambiguos);
    }

    /** Edita um lançamento a pagar (linha de Custos) ou um lançamento avulso. */
    public static void editarConta(Conexao con, Object origem, Object ref, Map<String, Object> d) {
        String tab = "custo".equals(origem) ? "custos" : "lancamento".equals(origem) ? "lancamentos" : null;
        if (tab == null) throw new IllegalArgumentException("Este item vem de um cadastro de projeto: edite lá ou use a programação de parcelas.");
        List<String> mapa = tab.equals("custos")
                ? List.of("descricao", "fornecedor", "categoria", "forma", "centro_custos", "empresa", "observacao", "codigo", "conta_id", "valor", "vencimento", "so_pagamento")
                : List.of("fornecedor_cliente", "categoria", "centro_custos", "empresa", "observacao", "conta_id", "valor", "vencimento");
        Map<String, Object> campos = new LinkedHashMap<>();
        for (String k : mapa) if (d.containsKey(k)) campos.put(k, d.get(k));
        if (tab.equals("custos") && d.containsKey("fornecedor_cliente") && !campos.containsKey("fornecedor")) campos.put("fornecedor", d.get("fornecedor_cliente"));
        if (campos.containsKey("vencimento") && tab.equals("custos")) {
            LocalDate v = Py.parseDate(campos.get("vencimento"));
            if (v != null) {
                campos.put("ano", (long) v.getYear());
                campos.put("mes", (long) v.getMonthValue());
            }
        }
        travarValorPago(con, (String) origem, ref, campos);
        Tabelas.update(con, tab, Py.toInt(ref), campos);
    }

    public static void excluirConta(Conexao con, Object origem, Object ref) {
        String tab = "custo".equals(origem) ? "custos" : "lancamento".equals(origem) ? "lancamentos" : null;
        if (tab == null) throw new IllegalArgumentException("Só lançamentos a pagar (Custos) e avulsos podem ser excluídos aqui.");
        if (con.execute("SELECT 1 FROM conc_link WHERE origem=? AND ref=?", origem, Py.str(ref)).fetchone() != null) {
            throw new IllegalArgumentException("Este lançamento está conciliado com o extrato. Desvincule na Conciliação antes de excluir.");
        }
        Tabelas.delete(con, tab, Py.toInt(ref));
    }

    public static long baixarLote(Conexao con, List<Object> itens, Object data) {
        long feitos = 0;
        for (Object o : itens) {
            Map<String, Object> it = Py.asMap(o);
            baixar(con, it.get("origem"), it.get("ref"), it.get("n"), data, it.get("valor"));
            feitos++;
        }
        return feitos;
    }

    // ------------------------------------------------------------------ contas_ajustes.py
    static void conferirAtual(Map<String, Object> tit, Map<String, Object> d) {
        Object va = d.get("valor_atual");
        if (va != null && !"".equals(va) && Math.abs(Py.num(tit.get("valor")) - Py.num(va)) > 0.005) {
            throw new IllegalArgumentException("Este lançamento mudou desde que a tela foi aberta (agora está em " + ContasBase.brlTxt(Py.num(tit.get("valor")))
                    + "). Atualize a tela e confira antes de ajustar de novo.");
        }
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> titulo(Conexao con, Object origem, Object ref, long n) {
        for (Map<String, Object> t : (List<Map<String, Object>>) ContasTitulos.itens(con).get("itens")) {
            if (java.util.Objects.equals(t.get("origem"), origem) && Py.str(t.get("ref")).equals(Py.str(ref)) && Py.toInt(Py.or(t.get("n"), 0L)) == n) return t;
        }
        return null;
    }

    /** str.strip(" |") do Python. */
    static String stripBarra(String s) {
        int i = 0, j = s.length();
        while (i < j && (s.charAt(i) == ' ' || s.charAt(i) == '|')) i++;
        while (j > i && (s.charAt(j - 1) == ' ' || s.charAt(j - 1) == '|')) j--;
        return s.substring(i, j);
    }

    static final DateTimeFormatter DMY = DateTimeFormatter.ofPattern("dd/MM/yyyy");

    /** Edita UMA parcela a receber de projeto: vencimento, forma, conta e desconto/juros/multa/tarifa. */
    public static Map<String, Object> editarParcela(Conexao con, Object origem, Object ref, Object n0, Map<String, Object> d) {
        if (!Fin.em(List.of("instalacao", "manutencao", "seguros"), origem)) {
            throw new IllegalArgumentException("Só parcelas de projetos (instalação, manutenção, ISS/IMS) podem ser editadas aqui.");
        }
        long n1 = Py.toInt(Py.or(n0, 0L));
        double desc = Py.num(d.get("desconto")), juros = Py.num(d.get("juros")), multa = Py.num(d.get("multa")), tarifa = Py.num(d.get("tarifa"));
        if (Math.min(Math.min(desc, juros), Math.min(multa, tarifa)) < 0) throw new IllegalArgumentException("Desconto, juros, multa e tarifa não podem ser negativos.");
        String prev = ContasBase.dataOk(d.get("data_prevista"), "Vencimento previsto");
        String forma = limpo(d.get("forma"));
        Object c = d.get("conta_id");
        Long cid = c == null || "".equals(c) ? null : Py.toInt(c);
        String tabela = origem.equals("seguros") ? "seguros" : (String) origem;
        String campo = origem.equals("seguros") ? "valor" : "venda_valor";
        String refS = Py.str(ref);
        return Db.transacaoImediata(con, () -> {
            long n = n1;
            Map<String, Object> tit = titulo(con, origem, ref, n);
            if (tit == null) throw new IllegalArgumentException("Parcela não encontrada (talvez já tenha sido alterada). Atualize a tela.");
            if ("Baixado".equals(tit.get("status"))) throw new IllegalArgumentException("Parcela já recebida: desfaça o recebimento para editar.");
            conferirAtual(tit, d);
            Row row = n != 0 ? con.execute("SELECT * FROM contas_parcelas WHERE origem=? AND ref=? AND n=?", origem, refS, n).fetchone() : null;
            if (row == null) {
                long mx = (long) Py.num(con.execute("SELECT COALESCE(MAX(n),0) FROM contas_parcelas WHERE origem=? AND ref=?", origem, refS).escalar());
                n = mx + 1;
                con.execute("INSERT INTO contas_parcelas (origem, ref, n, data_prevista, valor) VALUES (?,?,?,?,?)", origem, refS, n,
                        tit.get("data_efetiva"), tit.get("valor"));
                row = con.execute("SELECT * FROM contas_parcelas WHERE origem=? AND ref=? AND n=?", origem, refS, n).fetchone();
            }
            double principal = row.num("valor");
            if (desc >= principal - 0.004) throw new IllegalArgumentException("O desconto não pode ser igual ou maior que o valor da parcela.");
            double novo = Py.round(principal - desc, 2);
            String obsU = Py.s(d.get("observacao")).strip();
            con.execute("UPDATE contas_parcelas SET valor=?, data_prevista=COALESCE(?, data_prevista), forma=?, conta_id=?, "
                    + "desconto=COALESCE(desconto,0)+?, juros=?, multa=?, tarifa=?, obs=? WHERE origem=? AND ref=? AND n=?",
                    novo, prev, forma, cid, desc, juros, multa, tarifa, obsU.isEmpty() ? row.get("obs") : obsU, origem, refS, n);
            Double antes = null, depois = null;
            if (desc > 0) {
                Row pr = con.execute("SELECT " + campo + " AS v, observacao FROM " + tabela + " WHERE id=?", ref).fetchone();
                antes = pr.num("v");
                depois = Py.round(antes - desc, 2);
                String nota = "Desconto de R$ " + Py.brl(desc) + " na parcela " + n + " em " + LocalDate.now().format(DMY);
                String obs = stripBarra(Py.s(pr.get("observacao")).strip() + " | " + nota);
                con.execute("UPDATE " + tabela + " SET " + campo + "=?, observacao=? WHERE id=?", depois, obs, ref);
            }
            con.execute("INSERT INTO contas_ajustes (origem, ref, n, data, desconto, juros, multa, tarifa, venda_antes, venda_depois, observacao, criado_em) "
                    + "VALUES (?,?,?,?,?,?,?,?,?,?,?,?)", origem, refS, n, LocalDate.now().toString(), desc, juros, multa, tarifa, antes, depois,
                    obsU.isEmpty() ? null : obsU, Py.agoraTxt());
            return Py.map("n", n, "valor", novo, "venda_antes", antes, "venda_depois", depois);
        });
    }

    /** Ajuste de valor feito na Conciliação bancária, em qualquer lançamento. */
    public static Map<String, Object> ajustarTitulo(Conexao con, Object origem, Object ref, Object n0, Map<String, Object> d) {
        if (!Fin.em(ContasBase.ORIGENS, origem)) throw new IllegalArgumentException("Lançamento inválido.");
        long n = Py.toInt(Py.or(n0, 0L));
        return Db.transacaoImediata(con, () -> {
            Map<String, Object> tit = titulo(con, origem, ref, n);
            if (tit == null) throw new IllegalArgumentException("Lançamento não encontrado (talvez já tenha sido alterado). Atualize a tela.");
            conferirAtual(tit, d);
            return ajustarTituloInterno(con, (String) origem, ref, n, d, tit);
        });
    }

    static Map<String, Object> ajustarTituloInterno(Conexao con, String origem, Object ref, long n0, Map<String, Object> d, Map<String, Object> tit) {
        if (tit.get("link_mov") != null) throw new IllegalArgumentException("Este lançamento já está conciliado: desvincule na conciliação antes de ajustar.");
        long n = n0;
        double atual = Py.round(Py.num(tit.get("valor")), 2);
        double desc = Py.num(d.get("desconto")), juros = Py.num(d.get("juros")), multa = Py.num(d.get("multa"));
        Object vf = d.get("valor_final");
        if (vf != null && !"".equals(vf)) {
            double fin = Py.round(Py.num(vf), 2);
            double dif = Py.round(fin - atual, 2);
            if (dif < 0) {
                desc = Py.round(-dif, 2);
                juros = 0.0;
            } else {
                desc = 0.0;
                juros = dif;
            }
            multa = 0.0;
        }
        if (Math.min(desc, Math.min(juros, multa)) < 0) throw new IllegalArgumentException("Desconto, juros e multa não podem ser negativos.");
        double novo = Py.round(atual - desc + juros + multa, 2);
        if (novo <= 0) throw new IllegalArgumentException("O valor final precisa ser maior que zero.");
        if (Math.abs(novo - atual) < 0.005) throw new IllegalArgumentException("Nada para ajustar: o valor continua o mesmo.");
        String obsUser = Py.s(d.get("observacao")).strip();
        List<String> partes = new ArrayList<>();
        if (desc != 0) partes.add("desconto " + ContasBase.brlTxt(desc));
        if (juros != 0) partes.add("juros " + ContasBase.brlTxt(juros));
        if (multa != 0) partes.add("multa " + ContasBase.brlTxt(multa));
        String nota = "Ajuste na conciliação em " + LocalDate.now().format(DMY) + ": " + String.join(", ", partes) + " ("
                + ContasBase.brlTxt(atual) + " → " + ContasBase.brlTxt(novo) + ")" + (obsUser.isEmpty() ? "" : " - " + obsUser);
        Double antes = null, depois = null;
        String refS = Py.str(ref);
        String tab = null, campo = null;
        Row pr = null;
        if (Fin.em(List.of("instalacao", "manutencao", "seguros"), origem)) {
            String tabela = origem.equals("seguros") ? "seguros" : origem;
            String campoP = origem.equals("seguros") ? "valor" : "venda_valor";
            Row row = n != 0 ? con.execute("SELECT * FROM contas_parcelas WHERE origem=? AND ref=? AND n=?", origem, refS, n).fetchone() : null;
            if (row == null) {
                n = (long) Py.num(con.execute("SELECT COALESCE(MAX(n),0) FROM contas_parcelas WHERE origem=? AND ref=?", origem, refS).escalar()) + 1;
                con.execute("INSERT INTO contas_parcelas (origem, ref, n, data_prevista, valor) VALUES (?,?,?,?,?)", origem, refS, n, tit.get("data_efetiva"), atual);
                row = con.execute("SELECT * FROM contas_parcelas WHERE origem=? AND ref=? AND n=?", origem, refS, n).fetchone();
            }
            boolean baixada = Py.truthy(row.get("baixa_data"));
            double principal = Py.num(baixada && row.get("baixa_valor") != null ? row.get("baixa_valor") : row.get("valor"));
            if (desc >= principal - 0.004) throw new IllegalArgumentException("O desconto não pode ser igual ou maior que o valor da parcela.");
            double pNovo = Py.round(principal - desc, 2);
            con.execute("UPDATE contas_parcelas SET valor=?, baixa_valor=CASE WHEN baixa_data IS NOT NULL THEN ? ELSE baixa_valor END, "
                    + "desconto=COALESCE(desconto,0)+?, juros=COALESCE(juros,0)+?, multa=COALESCE(multa,0)+?, "
                    + "obs=TRIM(COALESCE(obs,'') || ' | ' || ?, ' |') WHERE origem=? AND ref=? AND n=?", pNovo, pNovo, desc, juros, multa, nota, origem, refS, n);
            if (desc > 0) {
                Row p2 = con.execute("SELECT " + campoP + " AS v, observacao FROM " + tabela + " WHERE id=?", ref).fetchone();
                antes = p2.num("v");
                depois = Py.round(antes - desc, 2);
                String obs = stripBarra(Py.s(p2.get("observacao")).strip() + " | " + nota);
                con.execute("UPDATE " + tabela + " SET " + campoP + "=?, observacao=? WHERE id=?", depois, obs, ref);
            }
        } else {
            tab = origem.equals("custo") ? "custos" : origem.equals("lancamento") ? "lancamentos" : "continua";
            campo = origem.equals("continua") ? "venda_valor" : "valor";
            pr = con.execute("SELECT observacao FROM " + tab + " WHERE id=?", ref).fetchone();
            antes = atual;
            depois = novo;
        }
        if (Fin.em(List.of("custo", "lancamento", "continua"), origem)) {
            String obs = origem.equals("custo") ? stripBarra(Py.s(pr.get("observacao")).strip() + " | " + nota) : null;
            Map<String, Object> campos = new LinkedHashMap<>();
            campos.put(campo, novo);
            if (obs != null) campos.put("observacao", obs);
            StringBuilder set = new StringBuilder();
            for (String k : campos.keySet()) set.append(set.length() > 0 ? ", " : "").append(k).append("=?");
            List<Object> args = new ArrayList<>(campos.values());
            args.add(Py.toInt(ref));
            con.executeL("UPDATE " + tab + " SET " + set + " WHERE id=?", args);
        }
        con.execute("INSERT INTO contas_ajustes (origem, ref, n, data, desconto, juros, multa, tarifa, venda_antes, venda_depois, observacao, criado_em) "
                + "VALUES (?,?,?,?,?,?,?,0,?,?,?,?)", origem, refS, n, LocalDate.now().toString(), desc, juros, multa, antes, depois, nota, Py.agoraTxt());
        return Py.map("n", n, "valor_antes", atual, "valor", novo, "desconto", desc, "juros", juros, "multa", multa);
    }
}
