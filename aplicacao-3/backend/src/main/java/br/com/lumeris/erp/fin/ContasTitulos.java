package br.com.lumeris.erp.fin;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Params;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeSet;
import java.util.function.Function;

/**
 * Contas a pagar e a receber – montagem dos títulos (contas_titulos.py), só leitura: saldos dos projetos, contínua, ISS/IMS,
 * lançamentos avulsos e Custos com a programação e as parcelas gravadas; cruza com os extratos; lista das telas e resumos.
 * Também traz, como ganchos com implementação padrão fiel ao Python, as partes de conciliacao.py que a lista usa
 * (extrato_unificado, conciliar, lancamentos_com_status): o bloco Banco pode trocar pelas dele.
 */
public final class ContasTitulos {
    private ContasTitulos() {}

    // ------------------------------------------------------------------ ganchos do bloco Banco (padrão = porte de conciliacao.py)
    public interface Conciliar {
        void conciliar(List<Map<String, Object>> titulos, List<Map<String, Object>> ext, LocalDate hoje, int tol, boolean auto);
    }

    /** conciliacao.extrato_unificado(con) */
    public static volatile Function<Conexao, List<Map<String, Object>>> extratoUnificado = ContasTitulos::extratoUnificadoPadrao;
    /** conciliacao.conciliar(titulos, ext, hoje, tol, auto) */
    public static volatile Conciliar conciliar = ContasTitulos::conciliarPadrao;

    static final List<String> BANCOS_CONC = List.of("ILUMINAR", "LUMERIS");
    static final List<String> ORIGENS_COM_DATA_PENDENTE = List.of("instalacao", "manutencao", "continua", "seguros");

    static String k(Object origem, Object ref) {
        return Py.str(origem) + "\u0000" + Py.str(ref);
    }

    static Map<String, Map<String, Object>> planos(Conexao con) {
        Map<String, Map<String, Object>> out = new HashMap<>();
        for (Row r : con.execute("SELECT * FROM contas_plano")) out.put(k(r.get("origem"), r.get("ref")), r.dict());
        return out;
    }

    static Map<String, List<Map<String, Object>>> parcelas(Conexao con) {
        Map<String, List<Map<String, Object>>> out = new HashMap<>();
        for (Row r : con.execute("SELECT * FROM contas_parcelas ORDER BY n")) {
            out.computeIfAbsent(k(r.get("origem"), r.get("ref")), x -> new ArrayList<>()).add(r.dict());
        }
        return out;
    }

    /** O que _montar usa do dre.load_all (só as tabelas lidas aqui: o resultado é o mesmo). */
    static Map<String, Object> carregar(Conexao con) {
        Map<String, Object> data = new LinkedHashMap<>();
        for (String t : List.of("instalacao", "manutencao", "continua", "seguros", "custos")) {
            data.put(t, Row.dicts(con.execute("SELECT * FROM " + t).fetchall()));
        }
        Set<String> baixas = new HashSet<>();
        for (Row b : con.execute("SELECT origem, ref FROM contas_parcelas WHERE baixa_data IS NOT NULL GROUP BY origem, ref")) {
            baixas.add(k(b.get("origem"), b.get("ref")));
        }
        data.put("contas_baixas", baixas);
        return data;
    }

    @SuppressWarnings("unchecked")
    static List<Map<String, Object>> tab(Map<String, Object> data, String t) {
        return (List<Map<String, Object>>) data.getOrDefault(t, List.of());
    }

    static String empresaDo(Map<String, Object> r, Map<String, Object> p, String tabela) {
        return Projetos.empresaDe(r, p, tabela);
    }

    /** Argumentos opcionais do add() do Python. */
    static final class Add {
        Object contrato, formaCtr, categoria, baixa, totalParc, cod, centro, observacao, contaId;
        boolean baixado, empresaDefinida = true, semValor;
        Map<String, Object> parc;
    }

    static final class Montagem {
        final List<Map<String, Object>> out = new ArrayList<>();
        Map<String, Object> p;
        Map<String, Object> data;
    }

    /** contas_titulos._montar(con, hoje)[0]: os títulos montados (para o Banco). */
    public static List<Map<String, Object>> titulos(Conexao con, LocalDate hoje) {
        return montar(con, hoje).out;
    }

    static Montagem montar(Conexao con, LocalDate hoje) {
        Montagem mt = new Montagem();
        Map<String, Object> p = Params.get(con);
        Map<String, Object> data = carregar(con);
        mt.p = p;
        mt.data = data;
        Map<String, Map<String, Object>> planos = planos(con);
        Map<String, List<Map<String, Object>>> parcs = parcelas(con);
        Map<Long, Object> cmap = new HashMap<>();
        for (Row r : con.execute("SELECT id, nome FROM contas_fin")) cmap.put(r.lng("id"), r.get("nome"));
        Map<String, Object> links = new HashMap<>();
        for (Row r : con.execute("SELECT mov_id, origem, ref, n FROM conc_link WHERE origem<>'transferencia'")) {
            links.put(k(r.get("origem"), r.get("ref")) + "\u0000" + (long) Py.num(r.get("n")), r.get("mov_id"));
        }
        Map<String, String> ccmap = new HashMap<>();
        for (String t : Centros.FONTES.keySet()) for (Map<String, Object> r : tab(data, t)) ccmap.put(k(t, r.get("id")), Centros.nomeDe(t, r));
        Map<String, Object> empBruta = new HashMap<>();
        for (String t : List.of("instalacao", "manutencao", "continua", "seguros", "custos")) {
            for (Map<String, Object> r : tab(data, t)) empBruta.put(k(t.equals("custos") ? "custo" : t, r.get("id")), r.get("empresa"));
        }
        for (Row r : con.execute("SELECT id, empresa FROM lancamentos")) empBruta.put(k("lancamento", r.get("id")), r.get("empresa"));
        List<Map<String, Object>> out = mt.out;

        // ---- add()
        interface AddFn {
            void add(String origem, Object ref, Object n, String tipo, String descr, Object cliente, double valor, LocalDate venc, String empresa, Add a);
        }
        AddFn add = (origem, ref, n, tipo, descr, cliente, valor, venc, empresa, a) -> {
            Map<String, Object> pl = planos.getOrDefault(k(origem, ref), Map.of());
            Map<String, Object> parc = a.parc;
            Map<String, Object> pc = parc == null ? Map.of() : parc;
            Object centro = Py.truthy(a.centro) ? a.centro : ccmap.get(k(origem, ref));
            LocalDate dataPrev = parc != null ? Py.parseDate(parc.get("data_prevista")) : Py.parseDate(pl.get("data_prevista"));
            LocalDate efetiva = dataPrev != null ? dataPrev : venc;
            Object forma = Py.or(pc.get("forma"), pl.get("forma"));
            if (Py.truthy(forma) && parc != null && Py.truthy(parc.get("antecipado")) && Py.toInt(Py.or(parc.get("vezes"), 0L)) > 1) {
                forma = Py.str(forma) + " " + Py.toInt(parc.get("vezes")) + "x (antecipado)";
            }
            Object banco = Py.or(pc.get("banco"), pl.get("banco"));
            Object cid = a.contaId != null && !"".equals(a.contaId) ? a.contaId : Py.or(pc.get("conta_id"), pl.get("conta_id"));
            if (cid != null && !"".equals(cid) && cmap.containsKey(Py.toInt(cid))) {
                cid = Py.toInt(cid);
                banco = cmap.get((Long) cid);
            } else {
                cid = null;
            }
            Object lk = links.get(k(origem, ref) + "\u0000" + Py.toInt(Py.or(n, 0L)));
            String status;
            if (a.baixado) status = "Baixado";
            else if (a.semValor) status = "A preencher";
            else if (efetiva == null) status = "Sem previsão";
            else if (efetiva.isBefore(hoje)) status = "Vencido";
            else status = "Em aberto";
            Object totalParc = a.totalParc;
            Map<String, Object> t = new LinkedHashMap<>();
            t.put("origem", origem);
            t.put("ref", ref);
            t.put("n", n);
            t.put("tipo", tipo);
            t.put("descricao", descr);
            t.put("cliente", cliente);
            t.put("valor", Py.round(valor, 2));
            t.put("valor_contrato", a.contrato);
            t.put("vencimento", venc != null ? venc.toString() : null);
            t.put("data_prevista", dataPrev != null ? dataPrev.toString() : null);
            t.put("data_efetiva", efetiva != null ? efetiva.toString() : null);
            t.put("forma", forma);
            t.put("forma_contrato", a.formaCtr);
            t.put("parcelas", Py.or(totalParc, pl.get("parcelas")));
            t.put("valor_parcela", null);
            t.put("banco", banco);
            t.put("justificativa", pl.get("justificativa"));
            t.put("status", status);
            t.put("empresa", empresa);
            t.put("categoria", a.categoria);
            t.put("baixa_data", a.baixa);
            t.put("baixavel", Fin.em(ContasBase.ORIGENS_PROJETO, origem) || origem.equals("custo"));
            t.put("tem_cronograma", Py.truthy(totalParc));
            t.put("editavel_data", !origem.equals("lancamento"));
            t.put("cod", a.cod);
            t.put("centro_custos", centro);
            t.put("observacao_original", a.observacao);
            t.put("conciliar_manual", lk);
            t.put("baixado_manual", a.baixado);
            t.put("empresa_definida", a.empresaDefinida);
            String eb = Py.s(empBruta.get(k(origem, ref))).strip().toUpperCase();
            t.put("sem_empresa", !List.of(Py.EMPRESAS).contains(eb));
            t.put("conta_id", cid);
            t.put("sem_valor", a.semValor);
            t.put("link_mov", lk);
            t.put("valor_principal", parc != null ? Py.round(valor - Py.num(pc.get("juros")) - Py.num(pc.get("multa")), 2) : Py.round(valor, 2));
            t.put("desconto", Py.num(pc.get("desconto")));
            t.put("juros", Py.num(pc.get("juros")));
            t.put("multa", Py.num(pc.get("multa")));
            t.put("tarifa", Py.num(pc.get("tarifa")));
            t.put("valor_caixa", Py.round(valor - Py.num(pc.get("tarifa")), 2));
            t.put("obs_parcela", pc.get("obs"));
            t.put("historico", Py.truthy(pc.get("historico")));
            t.put("status_conciliacao", null);
            t.put("n_extrato", null);
            t.put("conciliado", false);
            t.put("ambiguo", false);
            t.put("chave", origem + ":" + Py.str(ref) + ":" + Py.str(n));
            out.add(t);
        };

        // ---- saldo_com_parcelas()
        interface Saldo {
            void run(String origem, Object rid, Object cliente, double saldoBase, LocalDate venc, String emp, Object contrato, Object formaCtr, String rotulo);
        }
        Saldo saldoComParcelas = (origem, rid, cliente, saldoBase, venc, emp, contrato, formaCtr, rotulo) -> {
            List<Map<String, Object>> lista = parcs.getOrDefault(k(origem, rid), List.of());
            List<Map<String, Object>> baixadas = new ArrayList<>(), pend = new ArrayList<>();
            for (Map<String, Object> x : lista) (Py.truthy(x.get("baixa_data")) ? baixadas : pend).add(x);
            double recebidoB = 0;
            for (Map<String, Object> x : baixadas) recebidoB += Py.num(x.get("baixa_valor") != null ? x.get("baixa_valor") : x.get("valor"));
            double aberto = Py.round(saldoBase - recebidoB, 2);
            Long tot = lista.isEmpty() ? null : (long) lista.size();
            ContasBase.Rotulos rot = ContasBase.rotulos(lista);
            Map<Object, String> nome = new HashMap<>();
            for (int i = 0; i < rot.ordem().size(); i++) nome.put(rot.ordem().get(i).get("n"), rot.nomes().get(i));
            for (Map<String, Object> x : baixadas) {
                Add a = new Add();
                a.contrato = contrato;
                a.formaCtr = formaCtr;
                a.baixado = true;
                a.parc = x;
                a.baixa = x.get("baixa_data");
                a.totalParc = tot;
                double extra = Py.num(x.get("juros")) + Py.num(x.get("multa"));
                add.add(origem, rid, x.get("n"), "receber", rotulo + " · " + nome.get(x.get("n")), cliente,
                        Py.num(x.get("baixa_valor") != null ? x.get("baixa_valor") : x.get("valor")) + extra, null, emp, a);
            }
            if (aberto <= 0.005) return;
            double somaPend = 0.0;
            for (Map<String, Object> x : pend) {
                somaPend += Py.num(x.get("valor"));
                Add a = new Add();
                a.contrato = contrato;
                a.formaCtr = formaCtr;
                a.parc = x;
                a.totalParc = tot;
                double extra = Py.num(x.get("juros")) + Py.num(x.get("multa"));
                add.add(origem, rid, x.get("n"), "receber", rotulo + " · " + nome.get(x.get("n")), cliente, Py.num(x.get("valor")) + extra,
                        null, emp, a);
            }
            double resto = Py.round(aberto - somaPend, 2);
            if (resto > 0.005) {
                Add a = new Add();
                a.contrato = contrato;
                a.formaCtr = formaCtr;
                a.totalParc = tot;
                add.add(origem, rid, 0L, "receber", rotulo + " · " + (lista.isEmpty() ? "saldo do contrato" : "saldo ainda não programado"),
                        cliente, resto, venc, emp, a);
            }
        };

        @SuppressWarnings("unchecked")
        Set<String> contasBaixas = (Set<String>) data.get("contas_baixas");
        for (String[] tr : new String[][]{{"instalacao", "Instalação"}, {"manutencao", "Manutenção"}}) {
            String t = tr[0];
            for (Map<String, Object> r : tab(data, t)) {
                double venda = Py.num(r.get("venda_valor"));
                double saldo = venda - Projetos.recebidoBase(t, r);
                if (venda <= 0 || (saldo <= 0.005 && !contasBaixas.contains(k(t, r.get("id"))))) continue;
                saldoComParcelas.run(t, r.get("id"), r.get("cliente"), saldo, null, empresaDo(r, p, null), venda, r.get("mod_pagto"),
                        (Py.s(r.get("id_projeto")) + " " + tr[1]).strip());
            }
        }
        for (Map<String, Object> r : tab(data, "continua")) {
            double v = Py.num(r.get("venda_valor"));
            if (v <= 0) continue;
            boolean pago = Py.s(r.get("status")).strip().toUpperCase().equals("PAGO");
            Add a = new Add();
            a.formaCtr = r.get("mod_pagto");
            a.baixado = pago;
            a.baixa = pago ? r.get("data_recebimento") : null;
            String obs = Py.s(r.get("observacao"));
            add.add("continua", r.get("id"), 0L, "receber", Py.s(r.get("id_contrato")) + " · manutenção contínua"
                    + (obs.startsWith("Parcela") ? " (" + Py.str(r.get("observacao")) + ")" : ""), r.get("cliente"), v,
                    Py.parseDate(r.get("vencimento")), empresaDo(r, p, "continua"), a);
        }
        for (Map<String, Object> r : tab(data, "seguros")) {
            double valor = Py.num(r.get("valor"));
            double saldo = valor - Py.num(r.get("recebido"));
            if (valor <= 0 || (saldo <= 0.005 && !contasBaixas.contains(k("seguros", r.get("id"))))) continue;
            String numero = Py.s(r.get("numero"));
            saldoComParcelas.run("seguros", r.get("id"), r.get("cliente"), saldo, null, empresaDo(r, p, "seguros"), valor, r.get("mod_pagto"),
                    (numero + " · " + (numero.strip().toUpperCase().startsWith("IMS") ? "Monitoramento" : "Seguro")).strip());
        }

        // contas a pagar: nascem do bloco Custos (PAUSADO fica de fora)
        for (Map<String, Object> r : tab(data, "custos")) {
            double v = Py.num(r.get("valor"));
            Object codigo = r.get("codigo");
            boolean receita = codigo != null && ContasBase.CODIGOS_RECEITA.contains((int) Py.toInt(codigo));
            if (Py.s(r.get("status")).strip().toUpperCase().equals("PAUSADO") || receita) continue;
            long ano = Py.toInt(Py.or(r.get("ano"), 0L)), mes = Py.toInt(Py.or(r.get("mes"), 0L));
            boolean aPreencher = v <= 0 && (ano > hoje.getYear() || (ano == hoje.getYear() && mes >= hoje.getMonthValue()));
            if (v <= 0 && !aPreencher) continue;
            String fornecedor = Py.s(r.get("fornecedor")).strip();
            Object nome = !fornecedor.isEmpty() ? fornecedor : Py.or(r.get("descricao"), "Custo");
            String desc = Py.str(Py.or(r.get("descricao"), "Custo")) + (Py.truthy(r.get("parcela")) ? " (" + Py.str(r.get("parcela")) + ")" : "");
            LocalDate cv = ContasBase.custoVencimento(r);
            Add a = new Add();
            a.categoria = r.get("categoria");
            a.formaCtr = r.get("forma");
            a.baixado = !aPreencher && (Py.truthy(r.get("data_pagamento")) || Py.s(r.get("status")).strip().toUpperCase().equals("OK"));
            a.baixa = Py.truthy(r.get("data_pagamento")) ? r.get("data_pagamento") : (cv != null ? cv.toString() : null);
            a.cod = String.format("C%04d", Py.toInt(r.get("id")));
            a.observacao = r.get("observacao");
            a.contaId = r.get("conta_id");
            a.centro = r.get("centro_custos");
            a.semValor = aPreencher;
            add.add("custo", r.get("id"), 0L, "pagar", desc, nome, v, cv, empresaDo(r, p, null), a);
            out.get(out.size() - 1).put("codigo", r.get("codigo"));
            out.get(out.size() - 1).put("so_pagamento", r.get("so_pagamento"));
        }

        // lançamentos avulsos
        for (Row lr : con.execute("SELECT * FROM lancamentos ORDER BY id")) {
            Map<String, Object> l = lr.dict();
            double valor = Py.num(l.get("valor"));
            Object tipo = l.get("tipo");
            if (!("Pagar".equals(tipo) || "Receber".equals(tipo)) || valor <= 0) continue;
            Add a = new Add();
            a.categoria = l.get("categoria");
            a.cod = String.format("L%04d", Py.toInt(l.get("id")));
            a.baixado = Py.truthy(l.get("baixa_data"));
            a.baixa = l.get("baixa_data");
            a.centro = l.get("centro_custos");
            a.observacao = l.get("observacao");
            a.empresaDefinida = Py.truthy(l.get("empresa"));
            a.contaId = l.get("conta_id");
            add.add("lancamento", l.get("id"), 0L, "Receber".equals(tipo) ? "receber" : "pagar",
                    Py.str(Py.or(l.get("observacao"), Py.or(l.get("categoria"), "Lançamento"))), l.get("fornecedor_cliente"), valor,
                    Py.parseDate(l.get("vencimento")), Py.normEmpresa(l.get("empresa"), Py.normEmpresa(p.get("empresa_conta_azul"))), a);
        }
        return mt;
    }

    static void conciliarTitulos(Conexao con, List<Map<String, Object>> titulos, List<Map<String, Object>> ext, LocalDate hoje) {
        int tol = (int) Py.toInt(Py.or(Params.get(con).get("tolerancia_dias"), 0L));
        conciliar.conciliar(titulos, ext, hoje, tol, false);
    }

    /** Mesma lista de títulos, já cruzada com os extratos (conciliação, fluxo e relatório). */
    public static List<Map<String, Object>> titulosConciliados(Conexao con, List<Map<String, Object>> ext, LocalDate hoje) {
        if (hoje == null) hoje = LocalDate.now();
        if (ext == null) ext = extratoUnificado.apply(con);
        List<Map<String, Object>> tits = montar(con, hoje).out;
        conciliarTitulos(con, tits, ext, hoje);
        return tits;
    }

    public static Map<String, Object> itens(Conexao con) {
        return itens(con, null);
    }

    public static Map<String, Object> itens(Conexao con, LocalDate hoje) {
        if (hoje == null) hoje = LocalDate.now();
        List<Map<String, Object>> tits = titulosConciliados(con, null, hoje);
        for (Map<String, Object> t : tits) {
            if (Py.truthy(t.get("conciliado")) && !Py.truthy(t.get("baixado_manual")) && ("pagar".equals(t.get("tipo")) || "lancamento".equals(t.get("origem")))) {
                t.put("status", "Baixado");
                t.put("baixa_data", t.get("data_baixa"));
            }
        }
        Set<String> chaves = new HashSet<>();
        for (Map<String, Object> t : tits) {
            if ("receber".equals(t.get("tipo")) && Fin.em(ContasBase.ORIGENS_PROJETO, t.get("origem")) && !"Baixado".equals(t.get("status"))) {
                chaves.add(ContasBase.norm(t.get("cliente")) + "\u0000" + Py.num(t.get("valor")));
            }
        }
        for (Map<String, Object> t : tits) {
            t.put("possivel_duplicado", "lancamento".equals(t.get("origem")) && "receber".equals(t.get("tipo")) && !"Baixado".equals(t.get("status"))
                    && chaves.contains(ContasBase.norm(t.get("cliente")) + "\u0000" + Py.num(t.get("valor"))));
        }
        tits.sort(Comparator.comparing((Map<String, Object> x) -> Py.truthy(x.get("data_efetiva")) ? Py.str(x.get("data_efetiva")) : "9999-12-31")
                .thenComparing(x -> Py.s(x.get("cliente"))));
        List<Map<String, Object>> contasFin = Row.dicts(con.execute("SELECT id, nome, tipo, banco, empresa FROM contas_fin WHERE ativa=1 ORDER BY ordem, id").fetchall());
        Map<String, Object> bols = new HashMap<>();
        for (Row r : con.execute("SELECT id, origem, ref, n, situacao, nosso_numero, vencimento, valor, pago_em FROM banco_boletos "
                + "WHERE situacao IN ('emitido','pago') ORDER BY id")) {
            bols.put(Py.str(r.get("origem")) + ":" + Py.str(r.get("ref")) + ":" + Py.str(r.get("n")), r.dict());
        }
        for (Map<String, Object> t : tits) t.put("boleto", bols.get(Py.str(t.get("chave"))));
        TreeSet<String> prontas = new TreeSet<>();
        for (Row r : con.execute("SELECT c.empresa FROM banco_cobranca b JOIN contas_fin c ON c.id=b.conta_id WHERE c.ativa=1 AND EXISTS "
                + "(SELECT 1 FROM banco_cred k WHERE k.conta_id=b.conta_id AND k.servico IN ('cobranca','pix'))")) {
            prontas.add(Py.s(r.get("empresa")).toUpperCase());
        }
        return Py.map("hoje", hoje.toString(), "itens", tits, "formas", ContasBase.FORMAS, "bancos", ContasBase.BANCOS, "contas_fin", contasFin,
                "boleto_empresas", new ArrayList<>(prontas));
    }

    /** Total a receber em aberto e a classificação por atraso. */
    public static Map<String, Object> resumoReceber(List<Map<String, Object>> itensLista, String visao, LocalDate hoje, int diasInad, int diasPdd) {
        if (hoje == null) hoje = LocalDate.now();
        if (visao == null) visao = "TOTAL";
        double total = 0, vencido = 0, inad = 0, pdd = 0, semData = 0;
        for (Map<String, Object> i : itensLista) {
            if (!"receber".equals(i.get("tipo")) || "Baixado".equals(i.get("status"))) continue;
            if (!visao.equals("TOTAL") && !Objects.equals(i.get("empresa"), visao)) continue;
            double v = Py.num(i.get("valor"));
            total += v;
            LocalDate d = Py.parseDate(i.get("data_efetiva"));
            if (d == null) {
                semData += v;
                continue;
            }
            long atraso = ChronoUnit.DAYS.between(d, hoje);
            if (atraso > 0) vencido += v;
            if (atraso > diasInad) inad += v;
            if (atraso > diasPdd) pdd += v;
        }
        return Py.map("total", Py.round(total, 2), "vencido", Py.round(vencido, 2), "inadimplencia", Py.round(inad, 2), "pdd", Py.round(pdd, 2),
                "sem_data", Py.round(semData, 2), "dias_inad", (long) diasInad, "dias_pdd", (long) diasPdd);
    }

    /** {id do projeto: {recebido, desconto}} (gancho Tabelas.resumoContas). */
    public static Map<String, Map<String, Object>> resumoProjetos(Conexao con, String tab) {
        Map<String, Map<String, Object>> out = new LinkedHashMap<>();
        for (Row b : con.execute("SELECT ref, SUM(COALESCE(baixa_valor, valor)) s FROM contas_parcelas WHERE origem=? AND baixa_data IS NOT NULL GROUP BY ref", tab)) {
            out.computeIfAbsent(Py.str(b.get("ref")), x -> Py.map("recebido", 0.0, "desconto", 0.0)).put("recebido", Py.round(Py.num(b.get("s")), 2));
        }
        for (Row b : con.execute("SELECT ref, SUM(desconto) s FROM contas_ajustes WHERE origem=? GROUP BY ref", tab)) {
            out.computeIfAbsent(Py.str(b.get("ref")), x -> Py.map("recebido", 0.0, "desconto", 0.0)).put("desconto", Py.round(Py.num(b.get("s")), 2));
        }
        return out;
    }

    // ------------------------------------------------------------------ padrões dos ganchos (porte de conciliacao.py)
    static String categoriaSugerida(Object desc, List<String[]> depara) {
        String up = Py.s(desc).toUpperCase();
        for (String[] pc : depara) if (pc[0] != null && !pc[0].isEmpty() && up.contains(pc[0].toUpperCase())) return pc[1];
        return "";
    }

    public static List<Map<String, Object>> extratoUnificadoPadrao(Conexao con) {
        List<String[]> depara = new ArrayList<>();
        for (Row r : con.execute("SELECT palavra, categoria FROM depara_extrato ORDER BY id")) {
            depara.add(new String[]{r.get("palavra") == null ? null : Py.str(r.get("palavra")), r.get("categoria") == null ? null : Py.str(r.get("categoria"))});
        }
        List<Map<String, Object>> out = new ArrayList<>();
        for (Row r : con.execute("SELECT m.*, c.empresa AS empresa, c.nome AS conta_nome FROM extrato_mov m JOIN contas_fin c ON c.id=m.conta_id "
                + "WHERE m.arquivado=0 AND m.id NOT IN (SELECT mov_id FROM conc_link WHERE origem IN ('transferencia','ajuste')) ORDER BY m.data, m.id").fetchall()) {
            out.add(Py.map("n", r.get("id"), "banco", r.get("empresa"), "conta_id", r.get("conta_id"), "conta", r.get("conta_nome"),
                    "linha_banco", r.get("id"), "data", r.get("data"), "descricao", Py.or(r.get("descricao"), ""), "valor", r.get("valor"),
                    "categoria_sugerida", categoriaSugerida(r.get("descricao"), depara)));
        }
        return out;
    }

    static boolean vazio(Object m) {
        return m == null || "".equals(m);
    }

    static double numV(Object v) {
        return v instanceof Number n ? n.doubleValue() : Double.NaN;
    }

    record ChaveVal(String banco, double valor) {
        ChaveVal {
            valor = valor + 0.0;
        }
    }

    /** conciliacao.conciliar: cruza títulos com o extrato da MESMA empresa (vínculos manuais; depois valor e data). */
    @SuppressWarnings("unchecked")
    public static void conciliarPadrao(List<Map<String, Object>> titulos, List<Map<String, Object>> ext, LocalDate hoje, int tol, boolean auto) {
        List<Map<String, Object>> validos = new ArrayList<>();
        for (Map<String, Object> e : ext) if (Py.truthy(e.get("data")) && e.get("valor") instanceof Number) validos.add(e);
        Map<Object, LocalDate[]> faixa = new LinkedHashMap<>();
        for (Map<String, Object> e : validos) {
            LocalDate d = Py.parseDate(e.get("data"));
            LocalDate[] f = faixa.computeIfAbsent(e.get("banco"), x -> new LocalDate[]{d, d});
            if (d.isBefore(f[0])) f[0] = d;
            if (d.isAfter(f[1])) f[1] = d;
        }
        LocalDate[] geral = null;
        if (!faixa.isEmpty()) {
            geral = new LocalDate[]{null, null};
            for (LocalDate[] f : faixa.values()) {
                if (geral[0] == null || f[0].isBefore(geral[0])) geral[0] = f[0];
                if (geral[1] == null || f[1].isAfter(geral[1])) geral[1] = f[1];
            }
        }
        Map<Long, Map<String, Object>> extByN = new HashMap<>();
        for (Map<String, Object> e : ext) extByN.put(Py.toInt(e.get("n")), e);

        for (Map<String, Object> t : titulos) {
            double valor = Py.num(t.get("valor"));
            t.put("valor_sinal", Py.round("pagar".equals(t.get("tipo")) ? -Math.abs(valor) : Math.abs(valor), 2));
            LocalDate ref = Py.truthy(t.get("baixado_manual")) && Py.truthy(t.get("baixa_data")) ? Py.parseDate(t.get("baixa_data")) : Py.parseDate(t.get("data_efetiva"));
            t.put("_ref", ref);
            Object bancoT = Py.truthy(t.getOrDefault("empresa_definida", true)) ? t.get("empresa") : null;
            t.put("_banco", bancoT);
            LocalDate[] f = Py.truthy(bancoT) ? faixa.get(bancoT) : geral;
            t.put("no_periodo", ref != null && f != null && !f[0].minusDays(tol).isAfter(ref) && !ref.isAfter(f[1].plusDays(tol)));
            t.put("n_extrato", null);
            t.put("data_baixa", null);
            t.put("conciliado", false);
            t.put("ambiguo", false);
            t.put("status_conciliacao", "");
        }
        Set<Long> claimed = new HashSet<>();
        for (Map<String, Object> t : titulos) {
            Object m0 = t.get("conciliar_manual");
            if (vazio(m0)) continue;
            long m = Py.toInt(m0);
            if (extByN.containsKey(m)) {
                t.put("n_extrato", m);
                claimed.add(m);
            } else {
                t.put("n_extrato", "Nº inválido");
            }
        }
        Map<ChaveVal, List<Map<String, Object>>> livres = new HashMap<>();
        for (Map<String, Object> e : validos) {
            if (!claimed.contains(Py.toInt(e.get("n")))) livres.computeIfAbsent(new ChaveVal(Py.str(e.get("banco")), numV(e.get("valor"))), x -> new ArrayList<>()).add(e);
        }
        for (List<Map<String, Object>> lst : livres.values()) {
            lst.sort(Comparator.comparing((Map<String, Object> e) -> Py.str(e.get("data"))).thenComparing(e -> Py.toInt(e.get("n"))));
        }
        List<Map<String, Object>> cand = new ArrayList<>();
        for (Map<String, Object> t : titulos) if (auto && Py.truthy(t.get("no_periodo")) && vazio(t.get("conciliar_manual"))) cand.add(t);
        cand.sort(Comparator.comparing((Map<String, Object> t) -> Py.truthy(t.get("baixado_manual")) ? 0 : 1)
                .thenComparing(t -> (LocalDate) t.get("_ref")).thenComparing(t -> Py.str(t.get("chave"))));
        for (Map<String, Object> t : cand) {
            Object[] melhor = null;
            List<Object> bancos = Py.truthy(t.get("_banco")) ? List.of(t.get("_banco")) : new ArrayList<>(BANCOS_CONC);
            double vs = Py.num(t.get("valor_sinal"));
            for (Object b : bancos) {
                for (Map<String, Object> e : livres.getOrDefault(new ChaveVal(Py.str(b), vs), List.of())) {
                    long gap = Math.abs(ChronoUnit.DAYS.between((LocalDate) t.get("_ref"), Py.parseDate(e.get("data"))));
                    if (gap <= tol && (melhor == null || gap < (long) melhor[0])) melhor = new Object[]{gap, e, b};
                }
            }
            if (melhor != null) {
                livres.get(new ChaveVal(Py.str(melhor[2]), vs)).remove(melhor[1]);
                t.put("n_extrato", Py.toInt(((Map<String, Object>) melhor[1]).get("n")));
            }
        }
        Map<ChaveVal, List<Map<String, Object>>> grupos = new HashMap<>();
        for (Map<String, Object> t : titulos) {
            if (Py.truthy(t.get("no_periodo"))) grupos.computeIfAbsent(new ChaveVal(Py.str(t.get("_banco")), Py.num(t.get("valor_sinal"))), x -> new ArrayList<>()).add(t);
        }
        for (Map<String, Object> t : titulos) {
            if (t.get("n_extrato") instanceof Long n && extByN.containsKey(n) && vazio(t.get("conciliar_manual"))) {
                LocalDate dx = Py.parseDate(extByN.get(n).get("data"));
                boolean amb = false;
                for (Map<String, Object> o : grupos.getOrDefault(new ChaveVal(Py.str(t.get("_banco")), Py.num(t.get("valor_sinal"))), List.of())) {
                    if (o != t && Math.abs(ChronoUnit.DAYS.between(dx, (LocalDate) o.get("_ref"))) <= tol) amb = true;
                }
                t.put("ambiguo", amb);
            }
        }
        Map<Long, Integer> uso = new HashMap<>();
        for (Map<String, Object> t : titulos) {
            Object m = t.get("conciliar_manual");
            if (!vazio(m)) uso.merge(Py.toInt(m), 1, Integer::sum);
        }
        Map<Long, Double> somaLote = new HashMap<>();
        for (Map<String, Object> t : titulos) {
            Object m = t.get("conciliar_manual");
            if (!vazio(m) && uso.getOrDefault(Py.toInt(m), 0) > 1) {
                long mi = Py.toInt(m);
                somaLote.put(mi, Py.round(somaLote.getOrDefault(mi, 0.0) + Py.num(t.get("valor_sinal")), 2));
            }
        }
        for (Map<String, Object> t : titulos) {
            Object n = t.get("n_extrato"), m = t.get("conciliar_manual");
            LocalDate ref = (LocalDate) t.get("_ref");
            Long mi = vazio(m) ? null : Py.toInt(m);
            boolean lote = mi != null && uso.getOrDefault(mi, 0) > 1 && extByN.containsKey(mi);
            String st;
            if (lote && Math.abs(somaLote.get(mi) - Py.num(extByN.get(mi).get("valor"))) > 0.01) {
                st = "Soma do lote diferente do extrato";
                t.put("n_extrato", null);
                t.put("diferenca_lote", Py.round(Py.num(extByN.get(mi).get("valor")) - somaLote.get(mi), 2));
            } else if (mi != null && uso.getOrDefault(mi, 0) > 1 && !lote) {
                st = "Nº inválido";
            } else if ("Nº inválido".equals(n)) {
                st = "Nº inválido";
            } else if (n instanceof Long nl) {
                st = mi != null ? "Conciliado (manual)" : "Conciliado";
                t.put("conciliado", true);
                t.put("data_baixa", extByN.get(nl).get("data"));
            } else if (Py.truthy(t.get("baixado_manual"))) {
                st = "Baixado (manual)";
                t.put("data_baixa", t.get("baixa_data"));
            } else if (ref == null) {
                st = Fin.em(ORIGENS_COM_DATA_PENDENTE, t.get("origem")) ? "Sem previsão" : "Verificar vencimento";
            } else if (!Py.truthy(t.get("no_periodo"))) {
                st = ref.isBefore(hoje) ? "Fora do período do extrato" : "Em aberto";
            } else {
                st = ref.isBefore(hoje) ? "Atrasado / não localizado" : "Em aberto";
            }
            t.put("status_conciliacao", st);
            t.remove("_ref");
            t.remove("_banco");
        }
    }

    /** conciliacao.lancamentos_com_status (usada pelo GET /api/lancamentos). */
    public static volatile Function<Conexao, List<Map<String, Object>>> lancamentosComStatus = con -> lancamentosComStatus(con, null, null);

    public static List<Map<String, Object>> lancamentosComStatus(Conexao con, List<Map<String, Object>> ext, LocalDate hoje) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> t : titulosConciliados(con, ext, hoje)) {
            Map<String, Object> d = new LinkedHashMap<>();
            d.put("id", "lancamento".equals(t.get("origem")) ? t.get("ref") : t.get("chave"));
            d.put("cod", Py.or(t.get("cod"), t.get("chave")));
            d.put("tipo", "receber".equals(t.get("tipo")) ? "Receber" : "Pagar");
            d.put("vencimento", t.get("data_efetiva"));
            d.put("valor", t.get("valor"));
            d.put("valor_sinal", t.get("valor_sinal"));
            d.put("fornecedor_cliente", t.get("cliente"));
            d.put("categoria", t.get("categoria"));
            d.put("centro_custos", t.get("centro_custos"));
            d.put("observacao", Py.or(t.get("observacao_original"), t.get("descricao")));
            d.put("descricao", t.get("descricao"));
            d.put("conciliar_manual", t.get("conciliar_manual"));
            d.put("empresa", t.get("empresa"));
            d.put("origem", t.get("origem"));
            d.put("ref", t.get("ref"));
            d.put("n", t.get("n"));
            d.put("n_extrato", t.get("n_extrato"));
            d.put("data_baixa", t.get("data_baixa"));
            d.put("status", t.get("status_conciliacao"));
            d.put("no_periodo", t.get("no_periodo"));
            d.put("ambiguo", t.get("ambiguo"));
            d.put("baixado_manual", t.get("baixado_manual"));
            out.add(d);
        }
        return out;
    }
}
