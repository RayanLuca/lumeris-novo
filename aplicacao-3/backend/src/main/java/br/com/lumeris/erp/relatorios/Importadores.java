package br.com.lumeris.erp.relatorios;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Params;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.relatorios.Planilha.Folha;
import java.text.Normalizer;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;

/** Importa os dados das planilhas atuais (DRE_LUMERIS.xlsx e Conciliacao_Bancaria.xlsm): importers.py. */
public final class Importadores {
    private Importadores() {}

    /** str() do Python para o que vem da planilha. */
    static String pyStr(Object x) {
        if (x instanceof LocalDateTime t) return t.format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss"));
        if (x instanceof Boolean b) return b ? "True" : "False";
        return Py.str(x);
    }

    static String norm(Object s) {
        String t = s == null ? "" : pyStr(s);
        t = Normalizer.normalize(t, Normalizer.Form.NFKD).replaceAll("[^\\x00-\\x7F]", "");
        return String.join(" ", t.toUpperCase().strip().split("\\s+")).strip();
    }

    static Folha findSheet(List<Folha> wb, String... needles) {
        for (Folha ws : wb) {
            String n = norm(ws.title);
            boolean ok = true;
            for (String x : needles) if (!n.contains(x)) ok = false;
            if (ok) return ws;
        }
        return null;
    }

    /** Valor da célula: número digitado, fórmula aritmética simples (=4277*6) resolvida, outras fórmulas ignoradas. */
    static Object v(Object x) {
        if (x instanceof String s) {
            s = s.strip();
            if (s.startsWith("=")) return Py.evalSimpleFormula(s);
            return s.isEmpty() ? null : s;
        }
        return x;
    }

    static boolean numero(Object x) {
        return x instanceof Number || x instanceof Boolean;
    }

    static double dbl(Object x) {
        return x instanceof Boolean b ? (b ? 1.0 : 0.0) : ((Number) x).doubleValue();
    }

    static Double money(Object cell) {
        Object x = v(cell);
        return numero(x) ? dbl(x) : null;
    }

    static String text(Object cell) {
        Object x = v(cell);
        if (x == null) return null;
        if (x instanceof Double d && d == Math.floor(d) && !d.isInfinite()) x = (long) (double) d;
        String s = pyStr(x).strip();
        return s.isEmpty() ? null : s;
    }

    static String date(Object cell) {
        return Py.iso(v(cell));
    }

    static Object col(Folha ws, int r, String letra) {
        return ws.cell(r, Planilha.colunaNum(letra));
    }

    static long insert(Conexao con, String table, List<Map<String, Object>> rows) {
        if (rows.isEmpty()) return 0;
        List<String> cols = new ArrayList<>(rows.get(0).keySet());
        String q = "INSERT INTO " + table + " (" + String.join(",", cols) + ") VALUES (" + String.join(",", Collections.nCopies(cols.size(), "?")) + ")";
        List<Object[]> seq = new ArrayList<>();
        for (Map<String, Object> r : rows) {
            Object[] t = new Object[cols.size()];
            for (int i = 0; i < cols.size(); i++) t[i] = r.get(cols.get(i));
            seq.add(t);
        }
        con.executemany(q, seq);
        return rows.size();
    }

    static Map<String, Object> linha(Object... kv) {
        Map<String, Object> m = new LinkedHashMap<>();
        for (int i = 0; i + 1 < kv.length; i += 2) m.put((String) kv[i], kv[i + 1]);
        return m;
    }

    static String upperOuVazio(String s) {
        return (s == null ? "" : s).toUpperCase();
    }

    // ------------------------------------------------------------------ DRE_LUMERIS.xlsx
    public static Map<String, Object> importDre(Conexao con, byte[] arquivo, String modo, Object ano0) {
        List<Folha> wb = Planilha.ler(arquivo);
        Map<String, Object> res = linha("instalacao", 0L, "manutencao", 0L, "continua", 0L, "seguros", 0L, "custos", 0L, "parametros", 0L,
                "dados_mensais", 0L, "avisos", new ArrayList<>());
        List<Object> avisos = Py.asList(res.get("avisos"));
        Map<String, Object> p = Params.get(con);
        String defaultEmp = Py.normEmpresa(p.get("empresa_conta_azul"));
        String defaultAbas = Py.normEmpresa(p.get("empresa_padrao_abas"), defaultEmp);

        Folha ws = findSheet(wb, "PARAMETROS");
        Map<String, Object> novos = new LinkedHashMap<>();
        if (ws != null) {
            String[][] mapa = {{"ANO DE REFERENCIA", "ano"}, {"MES DE FECHAMENTO (1", "mes_fechamento"}, {"MARGEM MINIMA", "margem_minima"},
                {"CUSTO INTERNO", "custo_interno_modulo"}, {"SALDO DE ESTOQUE INICIAL", "estoque_inicial"},
                {"VALOR PAGO POR MODULO", "valor_modulo_terceirizado"}, {"POTENCIA MEDIA", "wp_modulo"},
                {"EMPRESA DOS LANCAMENTOS", "empresa_conta_azul"}, {"EMPRESA PADRAO", "empresa_padrao_abas"}};
            for (int r = 1; r <= ws.maxRow; r++) {
                String rot = norm(ws.cell(r, 2));
                for (String[] m : mapa) {
                    if (rot.startsWith(m[0])) {
                        Object val = v(ws.cell(r, 3));
                        if (val != null) novos.put(m[1], m[1].equals("empresa_conta_azul") || m[1].equals("empresa_padrao_abas") ? Py.normEmpresa(val) : val);
                    }
                }
            }
        }
        if (!novos.isEmpty()) {
            Params.set(con, novos);
            res.put("parametros", (long) novos.size());
            p = Params.get(con);
            defaultEmp = Py.normEmpresa(p.get("empresa_conta_azul"));
            defaultAbas = Py.normEmpresa(p.get("empresa_padrao_abas"), defaultEmp);
        }
        long ano = Py.toInt(Py.truthy(ano0) ? ano0 : p.get("ano"));
        final String dEmp = defaultEmp, dAbas = defaultAbas;

        Db.comTrava(() -> {
            if ("substituir".equals(modo)) for (String t : List.of("instalacao", "manutencao", "continua", "seguros", "custos")) con.execute("DELETE FROM " + t);

            Folha wsp = findSheet(wb, "PARAMETROS");
            if (wsp != null) {
                Map<String, String> rotulos = new HashMap<>();
                for (String[] ind : Params.INDICADORES_MENSAIS) rotulos.put(norm(ind[1]), ind[0]);
                Map<String, Object> pacote = new LinkedHashMap<>();
                for (int r = 1; r <= wsp.maxRow; r++) {
                    String chave = rotulos.get(norm(wsp.cell(r, 8)));
                    String emp = Py.normEmpresa(text(wsp.cell(r, 9)), "");
                    if (chave == null || emp.isEmpty()) continue;
                    List<Object> vals = new ArrayList<>();
                    boolean algum = false;
                    for (int m = 0; m < 12; m++) {
                        Double x = money(wsp.cell(r, 10 + m));
                        vals.add(x);
                        if (x != null) algum = true;
                    }
                    if (algum) Py.asMap(pacote.computeIfAbsent(chave, k -> new LinkedHashMap<String, Object>())).put(emp, vals);
                }
                for (String ind : Params.INDICADORES_GERAIS) {
                    if (pacote.containsKey(ind)) {
                        Double[] soma = new Double[12];
                        for (Object vals : Py.asMap(pacote.get(ind)).values()) {
                            List<Object> l = Py.asList(vals);
                            for (int m = 0; m < l.size(); m++) if (l.get(m) != null) soma[m] = (soma[m] == null ? 0.0 : soma[m]) + (Double) l.get(m);
                        }
                        pacote.put(ind, linha("GERAL", new ArrayList<Object>(Arrays.asList(soma))));
                    }
                }
                if (!pacote.isEmpty()) {
                    Params.setDadosMensais(con, ano, pacote);
                    long n = 0;
                    for (Object d : pacote.values()) for (Object vals : Py.asMap(d).values()) for (Object x : Py.asList(vals)) if (x != null) n++;
                    res.put("dados_mensais", n);
                }
            }

            Folha w = findSheet(wb, "PROJETOS", "INSTALA");
            if (w != null) {
                List<Map<String, Object>> rows = new ArrayList<>();
                for (int r = 6; r <= w.maxRow; r++) {
                    String idp = text(col(w, r, "A")), cli = text(col(w, r, "B"));
                    if (idp == null && cli == null) continue;
                    rows.add(linha("id_projeto", idp, "cliente", cli, "inicio", date(col(w, r, "C")),
                            "mod_pagto", text(col(w, r, "D")), "venda_valor", money(col(w, r, "E")),
                            "status_projeto", text(col(w, r, "F")), "status_nf", text(col(w, r, "G")),
                            "valor_nf", money(col(w, r, "H")), "data_conclusao", date(col(w, r, "I")),
                            "entrada", money(col(w, r, "J")), "data_entrada", date(col(w, r, "K")),
                            "final", money(col(w, r, "L")), "data_final", date(col(w, r, "M")),
                            "total_recebido_planilha", money(col(w, r, "N")), "nf_repasse", text(col(w, r, "O")), "repasse_valor", money(col(w, r, "P")),
                            "repasse_data", date(col(w, r, "Q")), "compra_kit", money(col(w, r, "R")),
                            "instalacao", money(col(w, r, "S")), "material", money(col(w, r, "T")),
                            "art", money(col(w, r, "U")), "comissao", money(col(w, r, "W")),
                            "equipe", text(col(w, r, "AC")), "empresa", Py.normEmpresa(text(col(w, r, "AD")), dEmp),
                            "modulos", null, "observacao", null));
                }
                res.put("instalacao", insert(con, "instalacao", rows));
            } else avisos.add("Aba 'PROJETOS INSTALAÇÃO' não encontrada.");

            w = findSheet(wb, "PROJETOS", "MANUTEN");
            if (w != null) {
                List<Map<String, Object>> rows = new ArrayList<>();
                for (int r = 5; r <= w.maxRow; r++) {
                    String idp = text(col(w, r, "A")), cli = text(col(w, r, "B"));
                    if (idp == null && cli == null) continue;
                    rows.add(linha("id_projeto", idp, "cliente", cli, "data", date(col(w, r, "C")),
                            "mod_pagto", text(col(w, r, "D")), "venda_valor", money(col(w, r, "E")),
                            "status_fin", text(col(w, r, "F")), "status_nf", text(col(w, r, "G")),
                            "valor_nf", null, "data_conclusao", date(col(w, r, "I")),
                            "entrada", money(col(w, r, "J")), "data_entrada", date(col(w, r, "K")),
                            "final", money(col(w, r, "L")), "data_final", date(col(w, r, "M")),
                            "instalacao", money(col(w, r, "O")), "material", money(col(w, r, "Q")),
                            "art", money(col(w, r, "R")), "equipe", text(col(w, r, "X")),
                            "empresa", Py.normEmpresa(text(col(w, r, "Y")), dEmp), "observacao", null));
                }
                res.put("manutencao", insert(con, "manutencao", rows));
            }

            w = findSheet(wb, "MANUTEN", "CONT");
            if (w != null) {
                List<Map<String, Object>> rows = new ArrayList<>();
                for (int r = 5; r <= w.maxRow; r++) {
                    String idc = text(col(w, r, "A")), cli = text(col(w, r, "B"));
                    if (idc == null && cli == null) continue;
                    String st = upperOuVazio(text(col(w, r, "G")));
                    rows.add(linha("id_contrato", idc, "cliente", cli, "mod_pagto", text(col(w, r, "C")),
                            "venda_valor", money(col(w, r, "D")), "nf", text(col(w, r, "E")),
                            "vencimento", date(col(w, r, "F")), "status", st.isEmpty() ? null : st,
                            "data_recebimento", date(col(w, r, "H")), "instalacao", money(col(w, r, "I")),
                            "material", money(col(w, r, "K")), "art", money(col(w, r, "L")),
                            "equipe", "Terceirizada", "empresa", Py.normEmpresa(text(col(w, r, "R")), dAbas), "observacao", null));
                }
                res.put("continua", insert(con, "continua", rows));
            }

            w = findSheet(wb, "ISS");
            if (w != null) {
                List<Map<String, Object>> rows = new ArrayList<>();
                for (int r = 6; r <= w.maxRow; r++) {
                    String num = text(col(w, r, "B")), cli = text(col(w, r, "C"));
                    if (num == null && cli == null) continue;
                    Object dr = v(col(w, r, "H"));
                    String obs = null;
                    if (dr instanceof String s && Py.iso(s) == null) {
                        obs = "Datas de recebimento: " + s;
                        dr = null;
                    }
                    rows.add(linha("data", date(col(w, r, "A")), "numero", num, "cliente", cli,
                            "mod_pagto", text(col(w, r, "D")), "valor", money(col(w, r, "E")),
                            "status_fin", text(col(w, r, "F")), "recebido", money(col(w, r, "G")),
                            "data_recebimento", Py.iso(dr), "seguradora", money(col(w, r, "J")),
                            "empresa", Py.normEmpresa(text(col(w, r, "O")), dAbas), "observacao", obs));
                }
                res.put("seguros", insert(con, "seguros", rows));
            }

            w = findSheet(wb, "CUSTOS");
            if (w != null) res.put("custos", insert(con, "custos", custosLayoutDre(w, ano)));
            con.commit();
        });
        return res;
    }

    // ------------------------------------------------------------------ Conciliacao_Bancaria.xlsm
    public static Map<String, Object> importConciliacao(Conexao con, byte[] arquivo, String modo) {
        List<Folha> wb = Planilha.ler(arquivo);
        Map<String, Object> res = linha("categorias", 0L, "depara", 0L, "lancamentos", 0L, "extrato_inter", 0L, "extrato_santander", 0L,
                "avisos", new ArrayList<>());
        Db.comTrava(() -> {
            Folha ws = findSheet(wb, "LISTAS");
            if (ws != null) {
                List<String> cats = new ArrayList<>();
                for (int r = 5; r <= ws.maxRow; r++) if (Py.truthy(ws.cell(r, 1))) cats.add(pyStr(ws.cell(r, 1)).strip());
                for (String c : cats) con.execute("INSERT INTO categorias (nome) VALUES (?) ON CONFLICT DO NOTHING", c);
                res.put("categorias", (long) cats.size());
                List<Object[]> dep = new ArrayList<>();
                for (int r = 5; r <= ws.maxRow; r++) {
                    if (Py.truthy(ws.cell(r, 4))) {
                        Object e = ws.cell(r, 5);
                        dep.add(new Object[] {pyStr(ws.cell(r, 4)).strip(), (Py.truthy(e) ? pyStr(e) : "").strip()});
                    }
                }
                if (!dep.isEmpty()) {
                    con.execute("DELETE FROM depara_extrato");
                    con.executemany("INSERT INTO depara_extrato (palavra, categoria) VALUES (?,?)", dep);
                }
                res.put("depara", (long) dep.size());
            }

            ws = findSheet(wb, "CONFIG");
            if (ws != null) {
                Object tol = v(ws.cell("B4"));
                if (numero(tol)) Params.set(con, linha("tolerancia_dias", (long) dbl(tol)));
                for (Object[] bl : new Object[][] {{"Inter", 2}, {"Santander", 3}}) {
                    Folha f = ws;
                    int c = (Integer) bl[1];
                    Ganchos.salvarConfigConciliacao.salvar(con, (String) bl[0], linha("primeira_linha", v(f.cell(8, c)), "col_data", v(f.cell(9, c)),
                            "col_desc", v(f.cell(10, c)), "col_desc2", v(f.cell(11, c)), "col_valor", v(f.cell(12, c)), "col_debito", v(f.cell(13, c))));
                }
            }

            ws = findSheet(wb, "LANCAMENTOS");
            if (ws != null) {
                if ("substituir".equals(modo)) con.execute("DELETE FROM lancamentos");
                List<Map<String, Object>> rows = new ArrayList<>();
                for (int r = 5; r <= ws.maxRow; r++) {
                    String tipo = text(ws.cell(r, 2));
                    Double valor = money(ws.cell(r, 4));
                    if (tipo == null || valor == null) continue;
                    Object man = v(ws.cell(r, 9));
                    rows.add(linha("tipo", tipo.toLowerCase().startsWith("rec") ? "Receber" : "Pagar", "vencimento", Py.iso(v(ws.cell(r, 3))),
                            "valor", Math.abs(valor), "fornecedor_cliente", text(ws.cell(r, 5)), "categoria", text(ws.cell(r, 6)),
                            "centro_custos", text(ws.cell(r, 7)), "observacao", text(ws.cell(r, 8)),
                            "conciliar_manual", numero(man) ? (Object) (long) dbl(man) : null));
                }
                res.put("lancamentos", insert(con, "lancamentos", rows));
            }

            for (String[] bs : new String[][] {{"Inter", "ILUMINAR"}, {"Santander", "LUMERIS"}}) {
                Folha f = findSheet(wb, norm(bs[0]));
                if (f == null) continue;
                List<List<Object>> grid = new ArrayList<>();
                for (int r = 1; r <= Math.min(f.maxRow, 2500); r++) {
                    List<Object> cells = new ArrayList<>();
                    for (int c = 1; c <= 26; c++) {
                        Object x = f.cell(r, c);
                        if (x instanceof LocalDateTime t) x = t.toLocalDate().toString();
                        else if (x instanceof LocalDate d) x = d.toString();
                        else if (x instanceof String s) x = s.strip().isEmpty() ? null : s.strip();
                        cells.add(x);
                    }
                    grid.add(cells);
                }
                while (!grid.isEmpty() && grid.get(grid.size() - 1).stream().allMatch(java.util.Objects::isNull)) grid.remove(grid.size() - 1);
                if (!grid.isEmpty()) {
                    String nomeConta = bs[1].equals("ILUMINAR") ? "Banco Inter Iluminar" : "Banco Inter Lumeris";
                    Row r = con.execute("SELECT id FROM contas_fin WHERE nome=?", nomeConta).fetchone();
                    if (r != null) {
                        Map<String, Object> out = Ganchos.importarExtrato.importar(con, r.get("id"), "planilha de conciliação", grid,
                                Ganchos.configConciliacao.apply(con).get(bs[1]));
                        res.put("extrato_" + bs[0].toLowerCase(), out.getOrDefault("novas", 0L));
                    }
                }
            }
            con.commit();
        });
        return res;
    }

    // ------------------------------------------------------------------ custos
    static List<Map<String, Object>> custosLayoutDre(Folha ws, long ano) {
        List<Map<String, Object>> rows = new ArrayList<>();
        for (int r = 5; r <= ws.maxRow; r++) {
            String desc = text(col(ws, r, "C"));
            Object mes = v(col(ws, r, "A"));
            if (desc == null || !numero(mes)) continue;
            Object cod = v(col(ws, r, "B"));
            Long codigo = numero(cod) ? (Long) (long) dbl(cod) : null;
            for (String[] el : new String[][] {{"ILUMINAR", "D"}, {"LUMERIS", "E"}}) {
                Double val = money(col(ws, r, el[1]));
                if (val == null || val == 0) continue;
                rows.add(linha("ano", ano, "mes", (long) dbl(mes), "codigo", codigo, "descricao", desc, "empresa", el[0], "valor", val,
                        "dia", text(col(ws, r, "F")), "status", upperOuVazio(text(col(ws, r, "G"))), "observacao", null));
            }
        }
        return rows;
    }

    static List<Map<String, Object>> custosPorCabecalho(Folha ws, long ano, String defaultEmp) {
        Integer r0 = null;
        Map<Integer, String> cels = null;
        for (int r = 1; r <= Math.min(ws.maxRow, 30); r++) {
            Map<Integer, String> cs = new LinkedHashMap<>();
            for (int c = 1; c <= ws.maxColumn; c++) if (ws.cell(r, c) != null) cs.put(c, norm(ws.cell(r, c)));
            boolean tem = false;
            for (String x : cs.values()) if (x.startsWith("DESCRI") || x.contains("CUSTO")) tem = true;
            if (tem && cs.size() >= 3) {
                r0 = r;
                cels = cs;
                break;
            }
        }
        if (r0 == null) return null;
        Map<String, Integer> m = new HashMap<>();
        for (Map.Entry<Integer, String> e : cels.entrySet()) {
            int c = e.getKey();
            String x = e.getValue();
            if (x.startsWith("DESCRI") || x.startsWith("CUSTOS FIXOS")) m.putIfAbsent("desc", c);
            else if (x.equals("MES") || x.equals("MES (1-12)") || x.startsWith("MES")) m.putIfAbsent("mes", c);
            else if (x.equals("ANO")) m.put("ano", c);
            else if (x.startsWith("DATA") || x.startsWith("VENC")) m.putIfAbsent("data", c);
            else if (x.startsWith("COD") || x.equals("DRE") || x.startsWith("DRE ")) m.putIfAbsent("cod", c);
            else if (x.equals("ILUMINAR")) m.put("ILUMINAR", c);
            else if (x.equals("LUMERIS")) m.put("LUMERIS", c);
            else if (x.startsWith("VALOR")) m.putIfAbsent("valor", c);
            else if (x.startsWith("EMPRESA")) m.put("emp", c);
            else if (x.equals("DIA")) m.put("dia", c);
            else if (x.startsWith("STATUS")) m.put("status", c);
            else if (x.startsWith("OBS")) m.put("obs", c);
        }
        if (!m.containsKey("desc") || (!m.containsKey("mes") && !m.containsKey("data"))
                || !(m.containsKey("valor") || m.containsKey("ILUMINAR") || m.containsKey("LUMERIS"))) return null;
        List<Map<String, Object>> rows = new ArrayList<>();
        for (int r = r0 + 1; r <= ws.maxRow; r++) {
            String desc = text(ws.cell(r, m.get("desc")));
            if (desc == null) continue;
            long a = ano;
            Long mes = null;
            String diaTxt = null;
            if (m.containsKey("data")) {
                Object raw = v(ws.cell(r, m.get("data")));
                String d = raw instanceof LocalDateTime || raw instanceof LocalDate || (raw instanceof String s && s.length() >= 8) ? Py.iso(raw) : null;
                if (d != null) {
                    a = Long.parseLong(d.substring(0, 4));
                    mes = Long.parseLong(d.substring(5, 7));
                } else diaTxt = text(ws.cell(r, m.get("data")));
            }
            if (m.containsKey("mes")) {
                Object x = v(ws.cell(r, m.get("mes")));
                if (numero(x) && 1 <= (long) dbl(x) && (long) dbl(x) <= 12) mes = (long) dbl(x);
                else if (x instanceof LocalDateTime t) {
                    a = t.getYear();
                    mes = (long) t.getMonthValue();
                }
            }
            if (m.containsKey("ano")) {
                Object x = v(ws.cell(r, m.get("ano")));
                if (numero(x)) a = (long) dbl(x);
            }
            if (mes == null || mes == 0) continue;
            Object cod = m.containsKey("cod") ? v(ws.cell(r, m.get("cod"))) : null;
            Long codigo = numero(cod) ? (Long) (long) dbl(cod) : null;
            Map<String, Object> comuns = linha("ano", a, "mes", mes, "codigo", codigo, "descricao", desc,
                    "dia", m.containsKey("dia") ? text(ws.cell(r, m.get("dia"))) : diaTxt,
                    "status", (m.containsKey("status") ? upperOuVazio(text(ws.cell(r, m.get("status")))) : ""),
                    "observacao", m.containsKey("obs") ? text(ws.cell(r, m.get("obs"))) : null);
            if (m.containsKey("ILUMINAR") || m.containsKey("LUMERIS")) {
                for (String emp : List.of("ILUMINAR", "LUMERIS")) {
                    Double val = m.containsKey(emp) ? money(ws.cell(r, m.get(emp))) : null;
                    if (val != null && val != 0) {
                        Map<String, Object> l = new LinkedHashMap<>(comuns);
                        l.put("empresa", emp);
                        l.put("valor", val);
                        rows.add(l);
                    }
                }
            } else {
                Double val = money(ws.cell(r, m.get("valor")));
                if (val != null && val != 0) {
                    String emp = Py.normEmpresa(m.containsKey("emp") ? text(ws.cell(r, m.get("emp"))) : null, defaultEmp);
                    Map<String, Object> l = new LinkedHashMap<>(comuns);
                    l.put("empresa", emp);
                    l.put("valor", val);
                    rows.add(l);
                }
            }
        }
        return rows;
    }

    static List<Object> chave(Map<String, Object> r) {
        Object cod = r.get("codigo");
        if (cod != null && Py.toInt(cod) == 0) cod = null;
        return Arrays.asList(Py.toInt(Py.truthy(r.get("ano")) ? r.get("ano") : 0), Py.toInt(Py.truthy(r.get("mes")) ? r.get("mes") : 0),
                cod == null ? null : Py.toInt(cod), norm(r.get("descricao")), r.get("empresa"),
                Py.round(Py.num(Py.truthy(r.get("valor")) ? r.get("valor") : 0), 2));
    }

    /** Importa só os custos: aba CUSTOS (ou a primeira com cabeçalho reconhecível); senão o layout da DRE_LUMERIS. */
    public static Map<String, Object> importCustos(Conexao con, byte[] arquivo, String modo, Object ano0) {
        List<Folha> wb = Planilha.ler(arquivo);
        Map<String, Object> p = Params.get(con);
        long ano = Py.toInt(Py.truthy(ano0) ? ano0 : p.get("ano"));
        String defaultEmp = Py.normEmpresa(p.get("empresa_conta_azul"));
        List<Folha> cand = new ArrayList<>();
        for (Folha w : wb) if (norm(w.title).contains("CUSTO")) cand.add(w);
        cand.addAll(wb);
        List<Map<String, Object>> rows = null;
        String usada = null;
        List<Object> avisos = new ArrayList<>();
        for (Folha w : cand) {
            rows = custosPorCabecalho(w, ano, defaultEmp);
            if (rows != null && !rows.isEmpty()) {
                usada = w.title;
                break;
            }
        }
        if (rows == null || rows.isEmpty()) {
            Folha w = findSheet(wb, "CUSTOS");
            if (w == null) {
                if (wb.isEmpty()) throw new IndexOutOfBoundsException("list index out of range");
                w = wb.get(0);
            }
            rows = custosLayoutDre(w, ano);
            usada = w.title;
            if (!rows.isEmpty()) avisos.add("Cabeçalho não reconhecido; usei o layout da aba CUSTOS da DRE_LUMERIS.");
        }
        if (rows.isEmpty()) {
            throw new IllegalArgumentException("Não encontrei custos. A planilha precisa ter colunas como Mês (ou Data), Descrição e Valor "
                    + "(ou Iluminar / Lumeris).");
        }
        TreeSet<Long> anos = new TreeSet<>();
        TreeSet<List<Long>> meses = new TreeSet<>((x, y) -> x.get(0).equals(y.get(0)) ? Long.compare(x.get(1), y.get(1)) : Long.compare(x.get(0), y.get(0)));
        for (Map<String, Object> r : rows) {
            anos.add(Py.toInt(r.get("ano")));
            meses.add(List.of(Py.toInt(r.get("ano")), Py.toInt(r.get("mes"))));
        }
        final List<Map<String, Object>> todas = rows;
        long[] ignorados = {0};
        Object[] saida = new Object[2];
        Db.comTrava(() -> {
            List<Map<String, Object>> lista = todas;
            if ("substituir".equals(modo)) {
                List<Object[]> s = new ArrayList<>();
                for (long a : anos) s.add(new Object[] {a});
                con.executemany("DELETE FROM custos WHERE ano=?", s);
            } else if ("meses".equals(modo)) {
                List<Object[]> s = new ArrayList<>();
                for (List<Long> am : meses) s.add(new Object[] {am.get(0), am.get(1)});
                con.executemany("DELETE FROM custos WHERE ano=? AND mes=?", s);
            } else if ("acrescentar".equals(modo)) {
                Map<List<Object>, Integer> ja = new HashMap<>();
                for (Row x : con.execute("SELECT ano, mes, codigo, descricao, empresa, valor FROM custos")) ja.merge(chave(x.dict()), 1, Integer::sum);
                List<Map<String, Object>> novos = new ArrayList<>();
                for (Map<String, Object> r : lista) {
                    List<Object> k = chave(r);
                    if (ja.getOrDefault(k, 0) > 0) {
                        ja.put(k, ja.get(k) - 1);
                        ignorados[0]++;
                    } else novos.add(r);
                }
                lista = novos;
            }
            saida[0] = lista.isEmpty() ? 0L : insert(con, "custos", lista);
            saida[1] = lista;
            con.commit();
        });
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> fim = (List<Map<String, Object>>) saida[1];
        String rot = switch (modo == null ? "" : modo) {
            case "substituir" -> " (custos desses anos foram substituídos).";
            case "meses" -> " (só os meses da planilha foram substituídos; os demais ficaram intactos).";
            default -> "";
        };
        List<String> as = new ArrayList<>();
        for (long a : anos) as.add(Long.toString(a));
        avisos.add("Aba lida: " + usada + ". Anos: " + String.join(", ", as) + (rot.isEmpty() ? "." : rot));
        if (ignorados[0] > 0) avisos.add(ignorados[0] + " linha(s) já existiam e foram ignoradas (sem duplicar).");
        boolean semStatus = false;
        long semCod = 0;
        for (Map<String, Object> r : fim) {
            if (Py.s(r.get("status")).strip().isEmpty()) semStatus = true;
            if (r.get("codigo") == null) semCod++;
        }
        if (semStatus) avisos.add("Linhas sem Status entram como contas a pagar em aberto; use OK para o que já foi pago.");
        if (semCod > 0) avisos.add(semCod + " linha(s) sem código DRE ficam fora da DRE até você informar o código.");
        return linha("custos", saida[0], "avisos", avisos);
    }
}
