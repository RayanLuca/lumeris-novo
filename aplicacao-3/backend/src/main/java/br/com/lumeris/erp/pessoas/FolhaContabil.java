package br.com.lumeris.erp.pessoas;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Json;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import java.text.Normalizer;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * folha_contabil.py: leitura do "Extrato Mensal" da contabilidade (linhas do PDF lidas no navegador), gravação por
 * empresa + competência + cálculo + CPF, valores reais para a folha do sistema e o recibo (holerite).
 */
public final class FolhaContabil {
    private FolhaContabil() {}

    static final int U = Pattern.UNICODE_CHARACTER_CLASS;
    static final String NUM = "\\d{1,3}(?:\\.\\d{3})*,\\d{2}";
    static final Pattern RUBRICA = Pattern.compile("(\\d{1,5})\\s+(.+?)\\s+(" + NUM + "|\\d+:\\d{2})\\s+(" + NUM + ")\\s*([PD])(?=\\s|$)", U);
    static final String[][] CALCULOS = {{"FOLHA MENSAL", "mensal"}, {"ADIANTAMENTO", "adiantamento"}, {"FERIAS", "ferias"}, {"13", "13"}, {"RESCIS", "rescisao"}};

    static double v(Object s) {
        if (s == null || "".equals(s)) return 0.0;
        return Py.num(Py.s(Py.or(s, "0")).replace(".", "").replace(",", "."));
    }

    static String semAcento(Object s) {
        String n = Normalizer.normalize(Py.s(s), Normalizer.Form.NFD);
        StringBuilder b = new StringBuilder();
        for (char c : n.toCharArray()) if (c < 128) b.append(c);
        return b.toString().toUpperCase();
    }

    static String texto(Object linha) {
        List<String> p = new ArrayList<>();
        for (Object t : Py.asList(linha)) p.add(Py.str(Py.asList(t).get(1)));
        return String.join(" ", p).strip();
    }

    static String campo(String txt, String rotulo) {
        Matcher m = Pattern.compile(Pattern.quote(rotulo) + "\\s*([^|]+?)(?=\\s+[A-ZÀ-Ú][\\wÀ-ú.() ]*:|$)", U).matcher(txt);
        return m.find() ? m.group(1).strip() : null;
    }

    static Matcher busca(String re, String t) {
        Matcher m = Pattern.compile(re, U).matcher(t);
        return m.find() ? m : null;
    }

    /** paginas = [[linha, …], …], linha = [[x, texto, largura, y], …]. Devolve o extrato. */
    public static Map<String, Object> lerExtrato(Object paginas) {
        List<String> linhas = new ArrayList<>();
        for (Object pg : Py.asList(paginas)) for (Object l : Py.asList(pg)) linhas.add(texto(l));
        Map<String, Object> resumo = new LinkedHashMap<>();
        List<Map<String, Object>> pessoas = new ArrayList<>();
        Map<String, Object> out = Py.map("empresa", null, "cnpj", null, "competencia", null, "calculo", null, "pessoas", pessoas, "resumo", resumo);
        Map<String, Object> atual = null;
        for (String t : linhas) {
            if (t.isEmpty()) continue;
            if (t.startsWith("Empresa:") && !Py.truthy(out.get("empresa"))) {
                out.put("empresa", t.substring(8).replaceAll("\\s*Página:.*$", "").strip());
                continue;
            }
            if (t.startsWith("CNPJ:") && !Py.truthy(out.get("cnpj"))) {
                out.put("cnpj", t.split("Emissão", -1)[0].replaceAll("\\D", ""));
                continue;
            }
            if (t.startsWith("Cálculo:") && !Py.truthy(out.get("calculo"))) {
                String c = semAcento(t.substring(8).replaceAll("\\s*Horas:.*$", "").strip());
                String calc = c.toLowerCase();
                for (String[] k : CALCULOS) if (c.contains(k[0])) { calc = k[1]; break; }
                out.put("calculo", calc);
                continue;
            }
            if (t.startsWith("Competência:") && !Py.truthy(out.get("competencia"))) {
                Matcher m = busca("(\\d{2})/(\\d{4})", t);
                out.put("competencia", m != null ? m.group(2) + "-" + m.group(1) : null);
                continue;
            }
            Matcher m = Pattern.compile("^(Empr|Contr)\\.?:\\s*(\\d+)\\s+(.+?)\\s+Situação:", U).matcher(t);
            if (m.find()) {
                String cpf = Py.s(campo(t, "CPF:")).replaceAll("\\D", "");
                atual = Py.map("codigo", m.group(2), "nome", m.group(3).strip(), "contribuinte", m.group(1).equals("Contr"), "cpf", cpf, "admissao", null,
                        "rubricas", new ArrayList<>());
                Matcher a = busca("Adm:\\s*(\\d{2})/(\\d{2})/(\\d{4})", t);
                if (a != null) atual.put("admissao", a.group(3) + "-" + a.group(2) + "-" + a.group(1));
                pessoas.add(atual);
                continue;
            }
            if (t.startsWith("Resumo por Rubrica") || t.startsWith("Total Geral")) {
                atual = null;
                continue;
            }
            if (atual == null) {
                String[][] rr = {{"Segurados:", "inss_segurados"}, {"Empresa:", "inss_empresa"}, {"RAT:", "rat"}, {"Terceiros:", "terceiros"},
                        {"Total INSS:", "inss_total"}, {"Valor do FGTS:", "fgts"}, {"Valor Total do IRRF:", "irrf"}};
                for (String[] x : rr) {
                    Matcher q = busca("(?:^|\\s)" + Pattern.quote(x[0]) + "\\s*(" + NUM + ")", t);
                    if (q != null && !resumo.containsKey(x[1])) resumo.put(x[1], v(q.group(1)));
                }
                continue;
            }
            if (t.startsWith("Vínculo:")) {
                atual.put("vinculo", Py.s(campo(t, "Vínculo:")).strip());
                Matcher hm = busca("Horas Mês:\\s*(" + NUM + ")", t);
                atual.put("horas_mes", hm != null ? (Object) v(hm.group(1)) : null);
                continue;
            }
            if (t.startsWith("Cargo:")) {
                Matcher c = Pattern.compile("^Cargo:\\s*\\d+\\s+(.+?)\\s+C\\.B\\.O:\\s*(\\d+)", U).matcher(t);
                if (c.find()) {
                    atual.put("cargo", c.group(1).strip());
                    atual.put("cbo", c.group(2));
                }
                Matcher s = busca("Salário:\\s*(" + NUM + ")", t);
                atual.put("salario", s != null ? (Object) v(s.group(1)) : null);
                continue;
            }
            if (t.startsWith("ND:")) {
                for (String[] x : new String[][]{{"Proventos:", "proventos"}, {"Descontos:", "descontos"}, {"Líquido:", "liquido"}}) {
                    Matcher q = busca(Pattern.quote(x[0]) + "\\s*(" + NUM + ")", t);
                    atual.put(x[1], q != null ? v(q.group(1)) : 0.0);
                }
                if (atual.containsKey("liquido") && busca("Líquido:\\s*" + NUM, t) == null) {
                    Matcher all = Pattern.compile(NUM, U).matcher(t);
                    String ult = null;
                    while (all.find()) ult = all.group();
                    atual.put("liquido", ult != null ? v(ult) : 0.0);
                }
                continue;
            }
            if (t.startsWith("NF:")) {
                for (String[] x : new String[][]{{"Base INSS:", "base_inss"}, {"Excedente INSS:", "excedente_inss"}, {"Base FGTS:", "base_fgts"},
                        {"Valor FGTS:", "valor_fgts"}, {"Base IRRF:", "base_irrf"}}) {
                    Matcher q = busca(Pattern.quote(x[0]) + "\\s*(" + NUM + ")", t);
                    atual.put(x[1], q != null ? v(q.group(1)) : 0.0);
                }
                continue;
            }
            Matcher r = RUBRICA.matcher(t);
            while (r.find()) {
                Py.asList(atual.get("rubricas")).add(Py.map("codigo", r.group(1), "descricao", r.group(2).strip(), "referencia", r.group(3),
                        "valor", v(r.group(4)), "tipo", r.group(5)));
            }
        }
        if (!Py.truthy(out.get("competencia")) || pessoas.isEmpty()) {
            throw new IllegalArgumentException("Não reconheci este arquivo como o Extrato Mensal da contabilidade (falta a competência ou os funcionários).");
        }
        for (Map<String, Object> p : pessoas) {
            double sp = 0, sd = 0;
            for (Object o : Py.asList(p.get("rubricas"))) {
                Map<String, Object> x = Py.asMap(o);
                if ("P".equals(x.get("tipo"))) sp += Py.num(x.get("valor"));
                if ("D".equals(x.get("tipo"))) sd += Py.num(x.get("valor"));
            }
            double pv = Py.round(sp, 2), ds = Py.round(sd, 2);
            double prov = p.containsKey("proventos") ? Py.num(p.get("proventos")) : pv;
            double desc = p.containsKey("descontos") ? Py.num(p.get("descontos")) : ds;
            double liq = p.containsKey("liquido") ? Py.num(p.get("liquido")) : pv - ds;
            p.put("confere", Math.abs(pv - prov) < 0.02 && Math.abs(ds - desc) < 0.02 && Math.abs(Py.round(pv - ds, 2) - liq) < 0.02);
        }
        return out;
    }

    // ------------------------------------------------------------------ classificação das rubricas
    public static String classificar(Map<String, Object> r) {
        String d = semAcento(r.get("descricao"));
        if ("P".equals(r.get("tipo"))) {
            if (d.contains("ALIMENTA") || d.contains("REFEICAO")) return "va";
            if (d.contains("ESTORNO") && d.contains("EMPREST")) return "consignado_estorno";
            if (d.contains("FERIAS") || d.contains("ABONO")) return "ferias";
            if (d.contains("ADIANTAMENTO")) return "adiantamento";
            return "salario";
        }
        if (d.contains("I.N.S.S") || d.startsWith("INSS") || d.contains(" INSS")) return "inss";
        if (d.contains("IRRF") || d.contains("IMPOSTO DE RENDA")) return "irrf";
        if (d.contains("TRANSPORTE")) return "vt";
        if (d.contains("CONTRIBUI") || d.contains("SINDIC")) return "sindicato";
        if (d.contains("EMP") && (d.contains("CRED") || d.contains("EMPREST") || d.contains("CONSIG"))) return "consignado";
        if (d.contains("SEGURO")) return "seguro";
        if (d.contains("ADIANT")) return "adiant_desconto";
        return "outro_desconto";
    }

    /** Totais por classe de um registro (mensal ou adiantamento). */
    public static Map<String, Double> resumoPessoa(Map<String, Object> reg) {
        Map<String, Double> s = new LinkedHashMap<>();
        for (Object o : Py.asList(Py.or(reg.get("rubricas"), List.of()))) {
            Map<String, Object> r = Py.asMap(o);
            String k = classificar(r);
            s.put(k, Py.round(s.getOrDefault(k, 0.0) + Py.num(r.get("valor")), 2));
        }
        return s;
    }

    // ------------------------------------------------------------------ importar
    static String digitos(Object s) {
        return Py.s(s).replaceAll("\\D", "");
    }

    static String empresaPorCnpj(Conexao con, Object cnpj) {
        if (!Py.truthy(cnpj)) return null;
        for (String e : Py.EMPRESAS) if (digitos(Ganchos.empresaCfg.apply(con, e).get("cnpj")).equals(cnpj)) return e;
        return null;
    }

    static Set<String> palavras(Object nome) {
        Set<String> out = new HashSet<>(Arrays.asList(semAcento(nome).strip().split("\\s+")));
        out.remove("");
        return out;
    }

    static Map<String, Object> casar(List<Map<String, Object>> funcs, Map<String, Object> p) {
        if (Py.truthy(p.get("cpf"))) {
            for (Map<String, Object> f : funcs) if (digitos(f.get("cpf")).equals(p.get("cpf"))) return f;
        }
        Set<String> alvo = palavras(p.get("nome"));
        List<Map<String, Object>> cands = new ArrayList<>();
        for (Map<String, Object> f : funcs) {
            if (Py.truthy(f.get("nome")) && alvo.containsAll(palavras(f.get("nome"))) && "CLT".equals(Py.or(f.get("tipo"), "CLT"))) cands.add(f);
        }
        if (cands.size() != 1) {
            cands = new ArrayList<>();
            for (Map<String, Object> f : funcs) if (Py.truthy(f.get("nome")) && alvo.containsAll(palavras(f.get("nome")))) cands.add(f);
        }
        return cands.size() == 1 ? cands.get(0) : null;
    }

    /** str.title() do Python */
    static String titulo(String s) {
        StringBuilder b = new StringBuilder();
        boolean ant = false;
        for (char c : s.toCharArray()) {
            b.append(ant ? Character.toLowerCase(c) : Character.toUpperCase(c));
            ant = Character.isLetter(c);
        }
        return b.toString();
    }

    /** Grava o extrato. vinculos = {cpf: func_id} para quem não foi reconhecido automaticamente. */
    public static Map<String, Object> importar(Conexao con, Object paginas, Object arquivo, Object vinculos) {
        Map<String, Object> ext = lerExtrato(paginas);
        String emp = empresaPorCnpj(con, ext.get("cnpj"));
        if (emp == null) {
            throw new IllegalArgumentException("O CNPJ do extrato (" + (Py.truthy(ext.get("cnpj")) ? ext.get("cnpj") : "não encontrado")
                    + ") não é de nenhuma das empresas cadastradas na Configuração fiscal.");
        }
        List<Map<String, Object>> funcs = Row.dicts(con.execute("SELECT * FROM funcionarios").fetchall());
        Map<String, Long> vinc = new HashMap<>();
        for (Map.Entry<String, Object> e : Py.asMap(vinculos).entrySet()) if (Py.truthy(e.getValue())) vinc.put(e.getKey().replaceAll("\\D", ""), Py.toInt(e.getValue()));
        Object ultima = con.execute("SELECT MAX(competencia) FROM folha_contabil WHERE empresa=? AND calculo='mensal'", emp).escalar();
        List<Object> gravados = new ArrayList<>(), semCad = new ArrayList<>(), ign = new ArrayList<>(), sal = new ArrayList<>(), naoConf = new ArrayList<>();
        Map<String, Object> res = Py.map("empresa", emp, "competencia", ext.get("competencia"), "calculo", ext.get("calculo"), "gravados", gravados,
                "sem_cadastro", semCad, "ignorados", ign, "salarios", sal, "nao_confere", naoConf);
        String agora = LocalDateTime.now().withNano(0).format(DateTimeFormatter.ISO_LOCAL_DATE_TIME);
        String arq = Py.s(arquivo);
        if (arq.length() > 200) arq = arq.substring(0, 200);
        String arqF = arq.isEmpty() ? null : arq;
        String comp = Py.str(ext.get("competencia"));
        Db.comTrava(() -> {
            for (Object o : Py.asList(ext.get("pessoas"))) {
                Map<String, Object> p = Py.asMap(o);
                if (Py.truthy(p.get("contribuinte"))) {
                    ign.add(p.get("nome"));
                    continue;
                }
                String cpf = Py.str(p.get("cpf"));
                Map<String, Object> f = null;
                if (vinc.containsKey(cpf)) {
                    for (Map<String, Object> x : funcs) if (Py.toInt(x.get("id")) == vinc.get(cpf)) f = x;
                } else {
                    f = casar(funcs, p);
                }
                if (p.containsKey("confere") && !Py.truthy(p.get("confere"))) naoConf.add(p.get("nome"));
                Map<String, Object> dd = new LinkedHashMap<>();
                for (String k : List.of("codigo", "nome", "cargo", "cbo", "vinculo", "horas_mes", "admissao", "salario", "rubricas", "proventos", "descontos",
                        "liquido", "base_inss", "excedente_inss", "base_fgts", "valor_fgts", "base_irrf")) dd.put(k, p.get(k));
                con.execute("INSERT INTO folha_contabil (empresa, competencia, calculo, cpf, func_id, nome, dados, liquido, arquivo, importado_em) "
                                + "VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(empresa, competencia, calculo, cpf) DO UPDATE SET func_id=excluded.func_id, "
                                + "nome=excluded.nome, dados=excluded.dados, liquido=excluded.liquido, arquivo=excluded.arquivo, importado_em=excluded.importado_em",
                        emp, comp, ext.get("calculo"), Py.or(p.get("cpf"), p.get("nome")), f != null ? f.get("id") : null, p.get("nome"), Json.dumps(dd),
                        p.get("liquido"), arqF, agora);
                if (f == null) {
                    semCad.add(Py.map("nome", p.get("nome"), "cpf", p.get("cpf")));
                    continue;
                }
                gravados.add(Py.map("func_id", f.get("id"), "nome", f.get("nome"), "liquido", p.get("liquido")));
                Map<String, Object> sets = new LinkedHashMap<>();
                if (Py.truthy(p.get("cpf")) && !Py.truthy(f.get("cpf"))) {
                    sets.put("cpf", cpf.substring(0, Math.min(3, cpf.length())) + "." + sub(cpf, 3, 6) + "." + sub(cpf, 6, 9) + "-" + sub(cpf, 9, cpf.length()));
                }
                if (Py.truthy(p.get("admissao")) && !Py.truthy(f.get("admissao"))) sets.put("admissao", p.get("admissao"));
                if (Py.truthy(p.get("cargo")) && !Py.truthy(f.get("funcao"))) sets.put("funcao", titulo(Py.str(p.get("cargo"))));
                if ("mensal".equals(ext.get("calculo")) && Py.truthy(p.get("salario")) && comp.compareTo(Py.s(ultima)) >= 0
                        && Math.abs(Py.num(f.get("salario")) - Py.num(p.get("salario"))) > 0.005) {
                    sal.add(Py.map("nome", f.get("nome"), "de", Py.num(f.get("salario")), "para", p.get("salario")));
                    sets.put("salario", p.get("salario"));
                }
                if (!sets.isEmpty()) {
                    List<String> s = new ArrayList<>();
                    for (String k : sets.keySet()) s.add(k + "=?");
                    List<Object> args = new ArrayList<>(sets.values());
                    args.add(f.get("id"));
                    con.executeL("UPDATE funcionarios SET " + String.join(",", s) + " WHERE id=?", args);
                }
            }
            Map<String, Object> rs = new LinkedHashMap<>(Py.asMap(ext.get("resumo")));
            rs.put("razao_social", Py.s(ext.get("empresa")).replaceFirst("^\\d+\\s*-\\s*", ""));
            con.execute("INSERT INTO folha_contabil_resumo (empresa, competencia, calculo, dados, arquivo, importado_em) VALUES (?,?,?,?,?,?) "
                            + "ON CONFLICT(empresa, competencia, calculo) DO UPDATE SET dados=excluded.dados, arquivo=excluded.arquivo, importado_em=excluded.importado_em",
                    emp, comp, ext.get("calculo"), Json.dumps(rs), arqF, agora);
            con.commit();
        });
        return res;
    }

    static String sub(String s, int a, int b) {
        if (a >= s.length()) return "";
        return s.substring(a, Math.min(b, s.length()));
    }

    /** {func_id: {"mensal": reg, "adiantamento": reg}} da competência ano-mes. */
    public static Map<Object, Map<String, Object>> registros(Conexao con, Object ano, Object mes) {
        Map<Object, Map<String, Object>> out = new HashMap<>();
        for (Row r : con.execute("SELECT * FROM folha_contabil WHERE competencia=? AND func_id IS NOT NULL",
                Py.toInt(ano) + "-" + PessoasBase.mm((int) Py.toInt(mes)))) {
            Map<String, Object> reg = new LinkedHashMap<>(Py.asMap(Json.ler(Py.str(r.get("dados")))));
            reg.put("empresa", r.get("empresa"));
            out.computeIfAbsent(r.get("func_id"), k -> new LinkedHashMap<>()).put(Py.str(r.get("calculo")), reg);
        }
        return out;
    }

    public static List<Map<String, Object>> importados(Conexao con) {
        return Row.dicts(con.execute("SELECT empresa, competencia, calculo, COUNT(*) n, SUM(CASE WHEN func_id IS NULL THEN 1 ELSE 0 END) sem, "
                + "SUM(liquido) liq, MAX(importado_em) quando, MAX(arquivo) arquivo FROM folha_contabil "
                + "GROUP BY empresa, competencia, calculo ORDER BY competencia DESC, empresa, calculo").fetchall());
    }

    // ------------------------------------------------------------------ recibo (holerite)
    static Map<String, Object> empresaRecibo(Conexao con, String emp) {
        Map<String, Object> cfg = Ganchos.empresaCfg.apply(con, emp);
        Row r = con.execute("SELECT dados FROM folha_contabil_resumo WHERE empresa=? ORDER BY competencia DESC LIMIT 1", emp).fetchone();
        Object nome = r != null ? Json.mapa(r.get("dados"), "{}").get("razao_social") : null;
        if (!Py.truthy(nome)) nome = Py.or(Py.or(cfg.get("razao_social"), cfg.get("nome")), emp);
        String cnpj = digitos(cfg.get("cnpj"));
        String fmt = cnpj.length() == 14 ? cnpj.substring(0, 2) + "." + cnpj.substring(2, 5) + "." + cnpj.substring(5, 8) + "/" + cnpj.substring(8, 12) + "-"
                + cnpj.substring(12) : cnpj;
        return Py.map("nome", nome, "cnpj", fmt);
    }

    static String hm(double h) {
        long i = (long) h;
        return i + ":" + String.format("%02d", Py.round((h - i) * 60));
    }

    /** Recibo de pagamento do mês: fiel ao da contabilidade quando importado; senão prévia calculada. */
    public static Map<String, Object> holerite(Conexao con, long fid, Object ano, Object mes, String calculo) {
        Row fr = con.execute("SELECT * FROM funcionarios WHERE id=?", fid).fetchone();
        if (fr == null) throw new IllegalArgumentException("Funcionário não encontrado.");
        Map<String, Object> f = fr.dict();
        String emp = Py.normEmpresa(f.get("empresa"), "ILUMINAR");
        Map<String, Object> regs = registros(con, ano, mes).get(f.get("id"));
        Map<String, Object> reg = regs != null && regs.get(calculo) != null ? Py.asMap(regs.get(calculo)) : null;
        String rot = calculo.equals("mensal") ? "Folha Mensal" : calculo.equals("adiantamento") ? "Adiantamento" : FolhaContabil.titulo(calculo);
        Map<String, Object> base = Py.map("empresa", empresaRecibo(con, emp), "competencia", Py.toInt(ano) + "-" + PessoasBase.mm((int) Py.toInt(mes)),
                "calculo", calculo, "calculo_rotulo", rot);
        if (reg != null) {
            List<Object> rub = new ArrayList<>();
            for (Object o : Py.asList(reg.get("rubricas"))) if ("P".equals(Py.asMap(o).get("tipo"))) rub.add(o);
            for (Object o : Py.asList(reg.get("rubricas"))) if (!"P".equals(Py.asMap(o).get("tipo"))) rub.add(o);
            Map<String, Object> out = new LinkedHashMap<>(base);
            out.putAll(Py.map("fonte", "contabilidade",
                    "funcionario", Py.map("codigo", reg.get("codigo"), "nome", reg.get("nome"), "cbo", reg.get("cbo"), "cargo", reg.get("cargo"),
                            "admissao", reg.get("admissao"), "vinculo", reg.get("vinculo")),
                    "rubricas", rub, "proventos", reg.get("proventos"), "descontos", reg.get("descontos"), "liquido", reg.get("liquido"),
                    "bases", Py.map("salario_base", reg.get("salario"), "sal_contr_inss", reg.get("base_inss"), "base_fgts", reg.get("base_fgts"),
                            "fgts_mes", reg.get("valor_fgts"), "base_irrf", reg.get("base_irrf"))));
            return out;
        }
        Map<String, Object> linha = null;
        for (Object o : Py.asList(PessoasFolha.folha(con, ano, mes, false).get("linhas"))) {
            Map<String, Object> l = Py.asMap(o);
            if (PessoasBase.m(l.get("funcionario")).get("id").equals(f.get("id"))) {
                linha = l;
                break;
            }
        }
        if (linha == null) throw new IllegalArgumentException("Esta pessoa não está na folha deste mês.");
        Map<String, Object> v = PessoasBase.m(linha.get("verbas")), c = PessoasBase.m(linha.get("contagem"));
        List<Object> rub = new ArrayList<>();
        class Add {
            void add(String cod, String desc, String ref, double valor, String tipo) {
                if (Py.round(valor, 2) > 0) rub.add(Py.map("codigo", cod, "descricao", desc, "referencia", ref, "valor", Py.round(valor, 2), "tipo", tipo));
            }
        }
        Add a = new Add();
        String tipo = Py.str(linha.get("tipo"));
        if (!tipo.equals("CLT")) {
            a.add("", tipo.equals("COOPERADO") ? "VALOR DO MÊS" : "BOLSA ESTÁGIO", c.get("presentes") + " d", PessoasBase.nd(v, "remuneracao", 0), "P");
            a.add("", "BENEFÍCIO (FLASH / VT)", "", v.containsKey("flash") ? Py.num(v.get("flash")) : PessoasBase.nd(v, "vt", 0), "P");
        } else if (calculo.equals("adiantamento")) {
            a.add("980", "ADIANTAMENTO SALARIAL", Py.brl(PessoasFolha.adiantPct(f)), PessoasBase.nd(v, "adiantamento", 0), "P");
        } else {
            double hx = Py.num(c.get("horas_extras"));
            a.add("8781", "DIAS NORMAIS", Py.brl(Math.min(PessoasBase.i(c, "dias_vinculo"), 30)), PessoasBase.nd(v, "salario_base", 0), "P");
            a.add("205", "VALE ALIMENTAÇÃO", Py.brl(PessoasBase.nd(v, "vale_alimentacao", 0)), PessoasBase.nd(v, "vale_alimentacao", 0), "P");
            a.add("202", "HORAS EXTRAS 60%", hm(hx), PessoasBase.nd(v, "horas_extras", 0), "P");
            a.add("8125", "REFLEXO HORAS EXTRAS DSR", "0:00", PessoasBase.nd(v, "reflexo_dsr", 0), "P");
            a.add("", "FALTAS", Py.brl(PessoasBase.nd(c, "faltas", 0)), -PessoasBase.nd(v, "desconto_faltas", 0), "D");
            a.add("", "ATRASOS / SAÍDAS ANTECIPADAS", hm(Py.num(c.get("horas_atraso"))), -PessoasBase.nd(v, "desconto_atraso", 0), "D");
            double bruto = PessoasBase.nd(v, "salario_bruto", 0);
            a.add("998", "I.N.S.S.", Py.brl(bruto != 0 ? PessoasBase.nd(v, "inss_empregado", 0) / bruto * 100 : 0), PessoasBase.nd(v, "inss_empregado", 0), "D");
            a.add("206", "CONTRIBUIÇÃO CONFEDERATIVA/ASSISTENCIAL", "1,00", PessoasBase.nd(v, "contribuicao", 0), "D");
            a.add("981", "DESC.ADIANT.SALARIAL", Py.brl(PessoasBase.nd(v, "adiantamento", 0)), PessoasBase.nd(v, "adiantamento", 0), "D");
            a.add("48", "VALE TRANSPORTE", Py.brl(PessoasBase.nd(v, "vt_desconto", 0)), PessoasBase.nd(v, "vt_desconto", 0), "D");
        }
        double sp = 0, sd = 0;
        for (Object o : rub) {
            Map<String, Object> x = Py.asMap(o);
            if ("P".equals(x.get("tipo"))) sp += Py.num(x.get("valor"));
            if ("D".equals(x.get("tipo"))) sd += Py.num(x.get("valor"));
        }
        double pv = Py.round(sp, 2), ds = Py.round(sd, 2);
        double bruto = v.containsKey("salario_bruto") ? Py.num(v.get("salario_bruto")) : PessoasBase.nd(v, "remuneracao", 0);
        boolean clt = tipo.equals("CLT");
        Map<String, Object> out = new LinkedHashMap<>(base);
        out.putAll(Py.map("fonte", "previa",
                "funcionario", Py.map("codigo", Py.str(f.get("id")), "nome", Py.str(f.get("nome")).toUpperCase(), "cbo", "", "cargo", Py.s(f.get("funcao")).toUpperCase(),
                        "admissao", f.get("admissao"), "vinculo", tipo),
                "rubricas", rub, "proventos", pv, "descontos", ds, "liquido", Py.round(pv - ds, 2),
                "bases", Py.map("salario_base", Py.num(f.get("salario")), "sal_contr_inss", clt ? bruto : 0L, "base_fgts", clt ? bruto : 0L,
                        "fgts_mes", PessoasBase.nd(v, "fgts", 0), "base_irrf", clt ? (Object) Py.round(bruto - PessoasBase.nd(v, "inss_empregado", 0), 2) : 0L)));
        return out;
    }

    public static void excluir(Conexao con, Object empresa, Object competencia, Object calculo) {
        Db.comTrava(() -> {
            con.execute("DELETE FROM folha_contabil WHERE empresa=? AND competencia=? AND calculo=?", empresa, competencia, calculo);
            con.execute("DELETE FROM folha_contabil_resumo WHERE empresa=? AND competencia=? AND calculo=?", empresa, competencia, calculo);
            con.commit();
        });
    }
}
