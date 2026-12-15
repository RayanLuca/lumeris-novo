package br.com.lumeris.erp.relatorios;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.fin.Tabelas;
import br.com.lumeris.erp.relatorios.Planilha.Alinhamento;
import br.com.lumeris.erp.relatorios.Planilha.Celula;
import br.com.lumeris.erp.relatorios.Planilha.Fonte;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Exportação para Excel (.xlsx) com a identidade visual da Lumeris (exporters.py). */
public final class Exportadores {
    private Exportadores() {}

    static final String GOLD = "FBBF07";
    static final String INK = "14130F";
    static final String MONEY = "#,##0.00;[Red]-#,##0.00;\"-\"";
    static final String PCT = "0.0%";
    static final Alinhamento CENTRO_QUEBRA = new Alinhamento("center", "center", true);

    /** O logo em imagem (logo_lumeris.png) não é embutido: fica sempre o texto, que é o caminho do Python quando o logo falha. */
    static void title(Planilha.Aba ws, String title, String subtitle, int ncols) {
        for (int r = 1; r <= 3; r++) for (int c = 1; c <= Math.max(ncols, 6); c++) ws.cell(r, c).fundo(INK);
        ws.cell(1, 1, "LUMERIS ENGENHARIA").fonte(new Fonte(true, false, 14.0, GOLD));
        ws.cell(1, 4, title).fonte(new Fonte(true, false, 14.0, "FFFFFF"));
        ws.cell(2, 4, subtitle).fonte(new Fonte(false, false, 10.0, "D9D9D9"));
        for (int r = 1; r <= 3; r++) ws.altura(r, 24);
        ws.semGrade();
    }

    static void head(Planilha.Aba ws, int row, List<String> headers) {
        for (int i = 0; i < headers.size(); i++) {
            ws.cell(row, 1 + i, headers.get(i)).fonte(new Fonte(true, false, null, INK)).fundo(GOLD).alinhar(CENTRO_QUEBRA);
        }
    }

    static List<String> com(List<String> a, String... b) {
        List<String> l = new ArrayList<>(a);
        l.addAll(List.of(b));
        return l;
    }

    static List<String> meses() {
        return new ArrayList<>(List.of(Py.MESES));
    }

    static void dreSheet(Planilha wb, Map<String, Object> D) {
        Planilha.Aba ws = wb.criar("DRE");
        title(ws, "DRE gerencial", "Visão: " + titulo(Py.str(D.get("visao"))) + "  |  Ano " + Py.str(D.get("ano")), 17);
        List<String> h = new ArrayList<>(List.of("Código", "Demonstração do Resultado"));
        h.addAll(meses());
        h.addAll(List.of("Total no ano", "AV % (s/ Rec. Líquida)"));
        head(ws, 5, h);
        int r = 6;
        for (Map<String, Object> ln : U.lm(D.get("linhas"))) {
            String tipo = Py.str(ln.get("tipo"));
            if (tipo.equals("secao")) {
                ws.cell(r, 2, ln.get("nome")).fonte(new Fonte(true, false, null, INK));
                for (int c = 1; c < 16; c++) ws.cell(r, c).fundo("EDEDED");
                r++;
                continue;
            }
            ws.cell(r, 1, ln.get("codigo"));
            ws.cell(r, 2, (tipo.equals("conta") ? "   " : "") + Py.str(ln.get("nome")));
            List<Object> vals = Py.asList(ln.get("valores"));
            for (int m = 0; m < vals.size(); m++) ws.cell(r, 3 + m, vals.get(m)).formato(tipo.equals("pct") ? PCT : MONEY);
            ws.cell(r, 15, ln.get("total")).formato(tipo.equals("pct") ? PCT : MONEY);
            if (ln.get("av") != null) ws.cell(r, 16, ln.get("av")).formato(PCT);
            if (tipo.equals("subtotal") || tipo.equals("total")) {
                for (int c = 1; c < 17; c++) {
                    Celula cell = ws.cell(r, c).negrito().bordaTopo("BFBFBF");
                    if (tipo.equals("total")) cell.fundo("FFF3C4");
                }
            }
            if (tipo.equals("pct")) for (int c = 1; c < 17; c++) ws.cell(r, c).fonte(new Fonte(false, true, null, "595959"));
            r++;
        }
        ws.largura("A", 8);
        ws.largura("B", 56);
        for (int c = 3; c < 16; c++) ws.largura(c, 13);
        ws.largura("P", 12);
        ws.congelar("C6");
    }

    static void kpiSheet(Planilha wb, Map<String, Object> K) {
        Planilha.Aba ws = wb.criar("KPIs");
        title(ws, "KPIs gerenciais", "Visão: " + titulo(Py.str(K.get("visao"))) + "  |  Ano " + Py.str(K.get("ano")) + "  |  Fechamento: "
                + Py.MESES_LONGOS[(int) Py.toInt(K.get("mes_fechamento")) - 1], 18);
        List<String> h = new ArrayList<>(List.of("Indicador", "Unid."));
        h.addAll(meses());
        h.addAll(List.of("Acum. ano", "Mês de fechamento", "Meta", "Status"));
        head(ws, 5, h);
        int r = 6;
        Object grupo = null;
        for (Map<String, Object> it : U.lm(K.get("itens"))) {
            if (!java.util.Objects.equals(it.get("grupo"), grupo)) {
                grupo = it.get("grupo");
                ws.cell(r, 1, grupo).negrito();
                for (int c = 1; c < 19; c++) ws.cell(r, c).fundo("EDEDED");
                r++;
            }
            ws.cell(r, 1, it.get("nome"));
            ws.cell(r, 2, it.get("unidade"));
            String fmt = "%".equals(it.get("unidade")) ? PCT : "R$".equals(it.get("unidade")) ? "#,##0.00" : "#,##0.0";
            List<Object> vals = new ArrayList<>(Py.asList(it.get("valores")));
            vals.add(it.get("acum"));
            vals.add(it.get("fechamento"));
            vals.add(it.get("meta"));
            for (int i = 0; i < vals.size(); i++) if (vals.get(i) != null) ws.cell(r, 3 + i, vals.get(i)).formato(fmt);
            ws.cell(r, 18, it.get("status"));
            r++;
        }
        ws.largura("A", 58);
        ws.largura("B", 7);
        for (int c = 3; c < 18; c++) ws.largura(c, 13);
        ws.congelar("C6");
        r++;
        for (Object n : Py.asList(K.get("notas"))) {
            ws.cell(r, 1, "• " + Py.str(n)).alinhar(new Alinhamento(null, null, false));
            r++;
        }
    }

    /** str.title() do Python (primeira letra de cada palavra maiúscula). */
    static String titulo(String s) {
        StringBuilder b = new StringBuilder();
        boolean ant = false;
        for (char c : s.toCharArray()) {
            b.append(ant ? Character.toLowerCase(c) : Character.toUpperCase(c));
            ant = Character.isLetter(c);
        }
        return b.toString();
    }

    public static byte[] relatorioGerencial(Conexao con, String visao, Object ano) {
        Dre.Carga loaded = Dre.loadAll(con);
        Map<String, Object> p = loaded.p();
        Map<String, Object> R = Kpis.resumo(con, visao, ano);
        Object a = Py.truthy(ano) ? ano : p.get("ano");
        Map<String, Object> D = Dre.compute(con, visao, a, loaded);
        Map<String, Object> K = Kpis.computeKpis(con, visao, a, loaded, D);
        Planilha wb = new Planilha();
        Planilha.Aba ws = wb.criar("Resumo");
        title(ws, "Resumo executivo – fechamento mensal", "Fechamento: " + Py.str(R.get("mes_nome")) + "/" + Py.str(R.get("ano"))
                + "  |  Visão: " + titulo(Py.str(R.get("visao"))), 14);
        String[][] labels = {{"Receita bruta", "receita_bruta", MONEY}, {"Receita líquida", "receita_liquida", MONEY},
            {"Lucro bruto", "lucro_bruto", MONEY}, {"EBITDA", "ebitda", MONEY}, {"Lucro líquido", "lucro_liquido", MONEY},
            {"Margem bruta", "margem_bruta", PCT}, {"Ponto de equilíbrio (mês)", "ponto_equilibrio", MONEY},
            {"Custos operacionais", "custos_operacionais", MONEY}, {"Contas a receber", "contas_receber", MONEY}, {"Saldo de caixa", "saldo_caixa", MONEY}};
        head(ws, 5, List.of("Indicador do mês de fechamento", "Valor"));
        Map<String, Object> cards = U.m(R.get("cards"));
        for (int i = 0; i < labels.length; i++) {
            ws.cell(6 + i, 1, labels[i][0]);
            ws.cell(6 + i, 2, cards.get(labels[i][1])).formato(labels[i][2]);
        }
        ws.cell(17, 1, "Vendas contratadas no mês (R$)");
        ws.cell(17, 2, R.get("vendas_mes")).formato(MONEY);
        ws.cell(18, 1, "Obras concluídas no mês (nº)");
        ws.cell(18, 2, R.get("obras_mes"));
        head(ws, 20, List.of("Mês", "Receita líquida", "EBITDA", "Lucro líquido", "Margem bruta", "Margem EBITDA"));
        List<Map<String, Object>> mensal = U.lm(R.get("mensal"));
        String[] ks = {"receita_liquida", "ebitda", "lucro_liquido", "margem_bruta", "margem_ebitda"};
        for (int i = 0; i < mensal.size(); i++) {
            ws.cell(21 + i, 1, mensal.get(i).get("mes"));
            for (int j = 0; j < ks.length; j++) ws.cell(21 + i, 2 + j, mensal.get(i).get(ks[j])).formato(ks[j].contains("margem") ? PCT : MONEY);
        }
        ws.largura("A", 38);
        for (String c : List.of("B", "C", "D", "E", "F")) ws.largura(c, 18);
        dreSheet(wb, D);
        kpiSheet(wb, K);
        return wb.salvar();
    }

    static final Map<String, Object[]> LABELS = new LinkedHashMap<>();

    static String[][] pares(String... kv) {
        String[][] o = new String[kv.length / 2][];
        for (int i = 0; i < o.length; i++) o[i] = new String[] {kv[2 * i], kv[2 * i + 1]};
        return o;
    }

    static {
        LABELS.put("instalacao", new Object[] {"Projetos Instalação", pares(
                "id_projeto", "ID PROJETO", "cliente", "CLIENTE", "inicio", "INÍCIO", "mod_pagto", "MOD PAGTO",
                "venda_valor", "VENDA VALOR", "status_projeto", "STATUS PROJETO", "status_nf", "STATUS NF",
                "valor_nf_calc", "VALOR NF", "data_conclusao", "DATA DE CONCLUSÃO", "entrada", "ENTRADA",
                "data_entrada", "DATA", "final", "FINAL", "data_final", "DATA", "total_recebido", "TOTAL RECEBIDO",
                "nf_repasse", "NF REPASSE", "repasse_valor", "R$ REPASSE", "repasse_data", "DATA REPASSE",
                "compra_kit", "COMPRA KIT", "instalacao", "INSTALAÇÃO", "material", "ESTOQUE", "material_externo", "MATERIAL EXTERNO", "art", "ART",
                "iss", "ISS", "comissao_calc", "COMISSÃO", "custo_total", "CUSTO TOTAL", "lucro", "LUCRO",
                "pct_custo", "% CUSTO s/ VENDA", "margem", "MARGEM REAL %", "alerta", "ALERTA MARGEM",
                "equipe", "EQUIPE", "empresa", "EMPRESA", "a_receber", "A RECEBER")});
        LABELS.put("manutencao", new Object[] {"Projetos Manutenção", pares(
                "id_projeto", "IE/IEV/MN", "cliente", "CLIENTE", "data", "DATA", "mod_pagto", "MOD PAGTO",
                "venda_valor", "VENDA VALOR", "status_fin", "STATUS-FIN", "status_nf", "NF", "valor_nf_calc", "VALOR NF",
                "data_conclusao", "DATA DE CONCLUSÃO", "entrada", "ENTRADA", "data_entrada", "DATA", "final", "FINAL",
                "data_final", "DATA", "total", "TOTAL", "instalacao", "INSTALAÇÃO", "imposto", "IMPOSTO",
                "material", "ESTOQUE", "material_externo", "MATERIAL EXTERNO", "art", "ART", "custo_total", "CUSTO TOTAL", "lucro", "LUCRO",
                "pct_custo", "% CUSTO s/ VENDA", "margem", "MARGEM %", "alerta", "ALERTA MARGEM",
                "equipe", "EQUIPE", "empresa", "EMPRESA", "a_receber", "A RECEBER")});
        LABELS.put("continua", new Object[] {"Manutenção Contínua", pares(
                "id_contrato", "IE/IEV/MN", "cliente", "CLIENTE", "mod_pagto", "MOD PAGTO", "venda_valor", "VENDA VALOR",
                "nf", "NF", "vencimento", "VENCTO", "status", "RECEBIDO", "data_recebimento", "DATA",
                "instalacao", "INSTALAÇÃO", "imposto", "IMPOSTO", "material", "ESTOQUE", "material_externo", "MATERIAL EXTERNO", "art", "ART",
                "custo_total", "CUSTO TOTAL", "lucro", "LUCRO", "pct_custo", "% CUSTO s/ VENDA",
                "margem", "MARGEM %", "alerta", "ALERTA MARGEM", "equipe", "EQUIPE", "empresa", "EMPRESA")});
        LABELS.put("seguros", new Object[] {"ISS - IMS", pares(
                "data", "DATA", "numero", "ISS/IMS", "cliente", "CLIENTE", "mod_pagto", "MOD PAGTO", "valor", "VALOR",
                "status_fin", "STATUS-FIN", "recebido", "RECEBIDO", "data_recebimento", "DATA",
                "total_recebido", "TOTAL RECEBIDO", "seguradora", "SEGURADORA", "custo_total", "CUSTO TOTAL",
                "lucro", "LUCRO", "pct_custo", "% CUSTO s/ VENDA", "margem", "MARGEM %", "empresa", "EMPRESA")});
        LABELS.put("custos", new Object[] {"CUSTOS", pares(
                "mes", "MÊS", "codigo", "DRE", "descricao", "Custos Fixos", "empresa", "EMPRESA",
                "valor", "VALOR", "dia", "Data:", "status", "Status:", "ano", "ANO", "fornecedor", "FORNECEDOR",
                "categoria", "CATEGORIA", "vencimento", "VENCIMENTO", "parcela", "PARCELA", "so_pagamento", "SÓ PAGAMENTO",
                "data_pagamento", "DATA PAGAMENTO")});
    }

    static void tableSheet(Planilha wb, String title, String[][] headers, List<Map<String, Object>> rows) {
        Planilha.Aba ws = wb.criar(title.substring(0, Math.min(31, title.length())));
        title(ws, title, "Exportado da aplicação Lumeris Financeiro", headers.length);
        List<String> h = new ArrayList<>();
        for (String[] x : headers) h.add(x[1]);
        head(ws, 5, h);
        for (int i = 0; i < rows.size(); i++) {
            for (int j = 0; j < headers.length; j++) {
                String k = headers[j][0];
                Object v = rows.get(i).get(k);
                if (v instanceof Map || v instanceof List) v = Py.str(v); // openpyxl recusaria; aqui vira texto
                Celula c = ws.cell(6 + i, 1 + j, v);
                if (v instanceof Double) c.formato(k.contains("pct") || k.equals("margem") ? PCT : MONEY);
            }
        }
        for (int j = 0; j < headers.length; j++) ws.largura(j + 1, headers[j][0].equals("cliente") || headers[j][0].equals("descricao") ? 34 : 15);
        ws.congelar("A6");
    }

    public static byte[] dadosCompletos(Conexao con) {
        Planilha wb = new Planilha();
        for (Map.Entry<String, Object[]> e : LABELS.entrySet()) {
            tableSheet(wb, (String) e.getValue()[0], (String[][]) e.getValue()[1], Tabelas.listRows(con, e.getKey()));
        }
        return wb.salvar();
    }

    public static byte[] conciliacaoXlsx(Conexao con) {
        List<Map<String, Object>> ext = Ganchos.extratoUnificado.apply(con, false);
        List<Map<String, Object>> lans = Ganchos.lancamentosComStatus.lancamentos(con, ext, null);
        List<Map<String, Object>> exs = Ganchos.extratoComStatus.extrato(con, ext, lans);
        Map<String, Object> P = Ganchos.painelConciliacao.apply(con);
        Planilha wb = new Planilha();
        Planilha.Aba ws = wb.criar("Painel");
        Map<String, Object> per = U.m(P.get("periodo")), ex = U.m(P.get("extrato")), la = U.m(P.get("lancamentos"));
        title(ws, "Painel de conciliação", "Período do extrato: " + Py.str(per.get("inicio")) + " a " + Py.str(per.get("fim")), 4);
        head(ws, 5, List.of("Extrato bancário (período colado)", "Qtde", "Valor (R$)"));
        Object[][] linhas = {{"Linhas no extrato", ex.get("linhas")}, {"Conciliadas", ex.get("conciliadas")},
            {"Só no banco", ex.get("so_no_banco")}, {"Verificar leitura", ex.get("verificar_leitura")}, {null, null},
            {"Lançamentos cadastrados", la.get("cadastrados")}, {"Conciliados", la.get("conciliados")}, {"Em aberto", la.get("em_aberto")},
            {"Atrasados / não localizados", la.get("atrasados")}, {"Fora do período do extrato", la.get("fora_periodo")},
            {"Com problema", la.get("com_problema")}};
        for (int i = 0; i < linhas.length; i++) {
            if (linhas[i][0] != null) {
                Map<String, Object> d = U.m(linhas[i][1]);
                ws.cell(6 + i, 1, linhas[i][0]);
                ws.cell(6 + i, 2, d.get("qtd"));
                ws.cell(6 + i, 3, d.get("valor")).formato(MONEY);
            }
        }
        ws.largura("A", 42);
        ws.largura("B", 10);
        ws.largura("C", 18);
        tableSheet(wb, "Lançamentos", pares("cod", "ID", "origem", "Origem", "empresa", "Empresa", "tipo", "Tipo", "vencimento", "Vencimento", "valor", "Valor",
                "fornecedor_cliente", "Fornecedor / Cliente", "categoria", "Categoria", "centro_custos", "Centro de custos",
                "observacao", "Observação", "conciliar_manual", "Conciliar manual (nº extrato)",
                "valor_sinal", "Valor com sinal", "n_extrato", "Nº do extrato", "data_baixa", "Data da baixa", "status", "Status"), lans);
        tableSheet(wb, "Extrato unificado", pares("n", "Nº", "banco", "Banco", "linha_banco", "Linha na aba do banco", "data", "Data",
                "descricao", "Descrição", "valor", "Valor", "lancamento", "Lançamento conciliado", "status", "Status",
                "categoria_sugerida", "Categoria sugerida"), exs);
        return wb.salvar();
    }

    public static byte[] projetoDreXlsx(Conexao con, String tab, long rid) {
        Map<String, Object> D = DreProjeto.dreProjeto(con, tab, rid);
        Map<String, Object> i = U.m(D.get("info"));
        Planilha wb = new Planilha();
        Planilha.Aba ws = wb.criar("DRE do projeto");
        title(ws, "DRE do projeto " + (Py.truthy(i.get("id_projeto")) ? Py.str(i.get("id_projeto")) : ""),
                Py.str(i.get("tipo")) + " · " + (Py.truthy(i.get("cliente")) ? Py.str(i.get("cliente")) : "") + " · " + Py.str(i.get("empresa"))
                        + " · competência " + Py.str(i.get("competencia")), 4);
        int r = 5;
        Object[][] info = {{"Cliente", i.get("cliente")}, {"Empresa", i.get("empresa")}, {"Equipe", i.get("equipe")}, {"Status", i.get("status")},
            {"Modalidade de pagamento", i.get("mod_pagto")}, {"Status NF", i.get("status_nf")},
            {"Data de conclusão (competência)", Py.str(i.get("data_conclusao")) + (Py.truthy(i.get("simulado")) ? " (simulada: projeto ainda não entregue)" : "")},
            {"Valor da venda", i.get("venda")}, {"Total recebido", i.get("total_recebido")}, {"A receber", i.get("a_receber")}};
        for (Object[] x : info) {
            ws.cell(r, 1, x[0]).negrito();
            Celula c = ws.cell(r, 2, x[1]);
            if (x[1] instanceof Number && !(x[1] instanceof Boolean)) c.formato(MONEY);
            r++;
        }
        r++;
        head(ws, r, List.of("Conta", "Valor (R$)", "% da receita bruta"));
        r++;
        for (Map<String, Object> l : U.lm(D.get("linhas"))) {
            String tipo = Py.str(l.get("tipo"));
            boolean forte = tipo.equals("subtotal") || tipo.equals("total");
            ws.cell(r, 1, (tipo.equals("conta") ? "  " : "") + Py.str(l.get("nome")) + (Py.truthy(l.get("codigo")) ? " (cód. " + Py.str(l.get("codigo")) + ")" : ""));
            ws.cell(r, 2, l.get("valor")).formato(MONEY);
            if (l.get("av") != null) ws.cell(r, 3, l.get("av")).formato(PCT);
            for (int col = 1; col <= 3; col++) {
                ws.cell(r, col).fonte(new Fonte(forte, false, null, null));
                if (tipo.equals("total")) ws.cell(r, col).fundo("FFF3C4");
            }
            r++;
        }
        ws.cell(r, 1, "Margem do projeto (resultado com impostos ÷ venda)").negrito();
        ws.cell(r, 3, D.get("margem")).formato(PCT);
        r += 2;
        Map<String, Object> pl = U.m(D.get("planilha"));
        ws.cell(r, 1, "Conta antiga da planilha, sem o imposto sobre a venda (só para conferência)").negrito();
        r++;
        Object[][] pls = {{"Custo total", pl.get("custo_total"), MONEY}, {"Lucro", pl.get("lucro"), MONEY}, {"Margem", pl.get("margem"), PCT}};
        for (Object[] x : pls) {
            ws.cell(r, 1, x[0]);
            ws.cell(r, 2, x[1]).formato((String) x[2]);
            r++;
        }
        if (Py.truthy(D.get("equipe_propria_custo"))) {
            ws.cell(r, 1, "Custo de instalação da equipe própria (não entra na DRE do projeto: a folha está nos custos fixos)");
            ws.cell(r, 2, D.get("equipe_propria_custo")).formato(MONEY);
        }
        ws.largura("A", 62);
        ws.largura("B", 22);
        ws.largura("C", 20);
        return wb.salvar();
    }

    static final Map<String, String> TIPOS_FUNC = Map.of("CLT", "CLT", "COOPERADO", "Cooperado (PJ)", "ESTAGIARIO", "Estagiário", "TERCEIRIZADO", "Terceirizado");
    static final Map<String, String> AREAS_FUNC = Map.of("OBRA", "Obra / instalação", "ADM", "Administrativo (escritório)", "COMERCIAL", "Comercial");

    /** Funcionários ativos (quem já tem data de saída vencida fica de fora). */
    public static byte[] funcionariosAtivosXlsx(Conexao con) {
        LocalDate hoje = LocalDate.now();
        List<Object[]> lista = new ArrayList<>();
        for (Row f : con.execute("SELECT nome, funcao, tipo, area, empresa, admissao, desligamento, ativo FROM funcionarios "
                + "ORDER BY ordem, LOWER(nome)")) {
            LocalDate saida = Py.truthy(f.get("desligamento")) ? Py.parseDate(f.get("desligamento")) : null;
            if (!Py.truthy(f.get("ativo")) || (saida != null && !saida.isAfter(hoje))) continue;
            lista.add(new Object[] {f, saida});
        }
        Planilha wb = new Planilha();
        Planilha.Aba ws = wb.criar("Funcionários ativos");
        List<String> cab = List.of("Nome", "Função", "Tipo", "Área", "Empresa", "Admissão", "Desligamento", "Situação");
        title(ws, "Funcionários ativos", lista.size() + " pessoa(s) · " + hoje.format(DateTimeFormatter.ofPattern("dd/MM/yyyy")), cab.size());
        head(ws, 5, cab);
        for (int i = 0; i < lista.size(); i++) {
            Row f = (Row) lista.get(i)[0];
            int r = 6 + i;
            LocalDate adm = Py.truthy(f.get("admissao")) ? Py.parseDate(f.get("admissao")) : null;
            String tipo = Py.truthy(f.get("tipo")) ? Py.str(f.get("tipo")) : "CLT";
            Object area = f.get("area");
            Object[] vals = {f.get("nome"), f.get("funcao"), TIPOS_FUNC.containsKey(tipo) ? TIPOS_FUNC.get(tipo) : f.get("tipo"),
                area != null && AREAS_FUNC.containsKey(Py.str(area)) ? AREAS_FUNC.get(Py.str(area)) : area, f.get("empresa"), adm, lista.get(i)[1], "ATIVO"};
            for (int j = 0; j < vals.length; j++) {
                Celula c = ws.cell(r, 1 + j, vals[j]);
                if (j == 5 || j == 6) c.formato("DD/MM/YYYY").alinhar(new Alinhamento("center", null, false));
                if (i % 2 == 1) c.fundo("F3F2EE");
            }
        }
        int[] w = {34, 26, 18, 28, 12, 13, 14, 11};
        for (int j = 0; j < w.length; j++) ws.largura(j + 1, w[j]);
        ws.congelar("A6");
        if (!lista.isEmpty()) ws.filtro("A5:H" + (5 + lista.size()));
        return wb.salvar();
    }
}
