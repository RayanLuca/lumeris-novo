package br.com.lumeris.erp.fiscal;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static br.com.lumeris.erp.base.Py.map;
import static br.com.lumeris.erp.base.Py.num;
import static br.com.lumeris.erp.base.Py.round;

/** fiscal_produtos.py: produtos da NF-e e regras fiscais por NCM (modelo Conta Azul), sugestões das compras e planilha. */
public final class FiscalProdutos {
    private FiscalProdutos() {}

    public static final List<String> GERAIS = F.lista("ncm", "cest", "un", "origem", "gtin", "valor_venda");
    public static final List<String> REGRA = F.lista("cst", "aliq_icms", "pis_cst", "pis_aliq", "cofins_cst", "cofins_aliq", "cfop_dentro",
            "cfop_fora", "cbenef", "ibs_cst", "cclasstrib", "cativ_sn");
    public static final List<String> CST_COM_BENEFICIO = F.lista("20", "40");
    public static final List<String> NUMERICOS = F.lista("aliq_icms", "pis_aliq", "cofins_aliq", "valor_venda");
    public static final List<String> CST_ST = F.lista("10", "30", "60", "70", "201", "202", "203", "500");
    public static final List<String> CST_COM_ALIQ = F.lista("00", "20");
    public static final Map<String, Object> ROTULOS = map("ncm", "NCM", "cest", "CEST", "un", "unidade", "origem", "origem", "gtin", "GTIN",
            "valor_venda", "valor de venda", "cst", "CST/CSOSN do ICMS", "aliq_icms", "alíquota do ICMS", "pis_cst", "CST do PIS",
            "pis_aliq", "alíquota do PIS", "cofins_cst", "CST da COFINS", "cofins_aliq", "alíquota da COFINS", "cfop_dentro", "CFOP dentro de SP",
            "cfop_fora", "CFOP fora de SP", "cbenef", "código de benefício fiscal (cBenef)", "ibs_cst", "CST do IBS/CBS",
            "cclasstrib", "cClassTrib do IBS/CBS", "cativ_sn", "atividade do Simples (cAtivSN)");

    static boolean vazio(Object v) {
        return v == null || Py.str(v).strip().isEmpty();
    }

    public static boolean simples(Map<String, Object> cfg) {
        return Py.s(cfg.get("crt")).equals("1");
    }

    public static Map<String, Object> padraoPisCofins(Map<String, Object> cfg) {
        boolean s = simples(cfg);
        return map("pis_cst", Py.or(cfg.get("nfe_pis_cst"), s ? "49" : "01"),
                "pis_aliq", !vazio(cfg.get("nfe_pis_aliq")) ? num(cfg.get("nfe_pis_aliq")) : (s ? 0.0 : 1.65),
                "cofins_cst", Py.or(cfg.get("nfe_cofins_cst"), s ? "49" : "01"),
                "cofins_aliq", !vazio(cfg.get("nfe_cofins_aliq")) ? num(cfg.get("nfe_cofins_aliq")) : (s ? 0.0 : 7.6));
    }

    static final Set<String> SUL_SUDESTE_SEM_ES = F.conj("SP", "RJ", "MG", "PR", "SC", "RS");

    public static double aliqIcmsOperacao(Object aliqInterna, Object ufEmit0, Object ufDest0, Object origem) {
        String ufEmit = F.up(Py.s(Py.or(ufEmit0, "SP")));
        String ufDest = F.up(Py.s(Py.or(Py.or(ufDest0, ufEmit0), "SP")));
        if (ufEmit.equals(ufDest)) return num(aliqInterna);
        if (F.lista("1", "2", "3", "8").contains(Py.s(Py.or(origem, "0")))) return 4.0;
        if (SUL_SUDESTE_SEM_ES.contains(ufEmit) && !SUL_SUDESTE_SEM_ES.contains(ufDest)) return 7.0;
        return 12.0;
    }

    /** Valor normalizado do campo, ou ValueError com a explicação. Vazio devolve None. simplesEmp: null = não sabe. */
    public static Object limpar(String campo, Object v, Boolean simplesEmp) {
        if (vazio(v)) return null;
        String nome = (String) ROTULOS.get(campo);
        if (NUMERICOS.contains(campo)) {
            double x = num(v);
            if (x < 0 || (!campo.equals("valor_venda") && x > 100))
                throw new IllegalArgumentException(F.capitalize(nome) + ": valor inválido (" + Py.str(v) + ").");
            return x;
        }
        if (campo.equals("un")) return F.corta(F.up(Py.str(v).strip()), 6);
        if (campo.equals("cbenef")) {
            String c = F.up(Py.str(v).replaceAll("\\s", ""));
            if (!c.matches("[A-Z]{2}[A-Z0-9]{6}")) throw new IllegalArgumentException("Código de benefício fiscal (cBenef): 8 caracteres, ex.: SP010300.");
            return c;
        }
        String d = F.dig(v);
        if (campo.equals("ncm") && d.length() != 8) throw new IllegalArgumentException("NCM deve ter 8 dígitos.");
        if (campo.equals("cest") && (d.length() != 7 || F.strip(d, "0").isEmpty()))
            throw new IllegalArgumentException("CEST deve ter 7 dígitos (e não pode ser 0000000).");
        if (campo.equals("origem") && (d.length() != 1 || d.equals("9")))
            throw new IllegalArgumentException("Origem da mercadoria: use um dígito de 0 a 8 (0 = nacional).");
        if (campo.equals("gtin") && !F.lista(8, 12, 13, 14).contains(d.length()))
            throw new IllegalArgumentException("GTIN (código de barras) deve ter 8, 12, 13 ou 14 dígitos.");
        if (campo.equals("cst")) {
            if (Boolean.TRUE.equals(simplesEmp) && d.length() != 3)
                throw new IllegalArgumentException("Empresa do Simples usa CSOSN (3 dígitos, ex.: 102 ou 500).");
            if (Boolean.FALSE.equals(simplesEmp) && d.length() != 2)
                throw new IllegalArgumentException("Empresa do regime normal usa CST do ICMS (2 dígitos, ex.: 00 ou 60).");
        }
        if (campo.equals("ibs_cst") && d.length() != 3)
            throw new IllegalArgumentException("CST do IBS/CBS: 3 dígitos (ex.: 000 tributação integral, 200 com redução).");
        if (campo.equals("cclasstrib") && d.length() != 6)
            throw new IllegalArgumentException("cClassTrib: 6 dígitos (ex.: 000001), da tabela da NT 2025.002.");
        if (campo.equals("ibs_cst") || campo.equals("cclasstrib")) FiscalTabelas.checarCampo(campo, d);
        if (campo.equals("cativ_sn") && !F.lista("01", "02", "03", "04", "90").contains(d))
            throw new IllegalArgumentException("Atividade do Simples (cAtivSN): 01, 02, 03, 04 ou 90.");
        if ((campo.equals("pis_cst") || campo.equals("cofins_cst")) && d.length() != 2)
            throw new IllegalArgumentException(nome + ": 2 dígitos (ex.: 01, 04, 06, 49).");
        if (campo.equals("cfop_dentro") || campo.equals("cfop_fora")) {
            if (d.length() != 4) throw new IllegalArgumentException(nome + ": 4 dígitos.");
            if (campo.equals("cfop_dentro") && d.charAt(0) != '5')
                throw new IllegalArgumentException("CFOP dentro de SP começa com 5 (ex.: 5102, 5405); " + d + " não serve.");
            if (campo.equals("cfop_fora") && d.charAt(0) != '6')
                throw new IllegalArgumentException("CFOP fora de SP começa com 6 (ex.: 6102, 6404); " + d + " não serve.");
        }
        return d;
    }

    static Map<String, Object> limparRegra(Map<String, Object> d, Boolean simplesEmp) {
        Map<String, Object> out = new LinkedHashMap<>();
        for (String k : REGRA) if (d.containsKey(k)) out.put(k, limpar(k, d.get(k), simplesEmp));
        return out;
    }

    // ------------------------------------------------------------------ regras por NCM
    public static List<Map<String, Object>> regras(Conexao con, Object emp) {
        String sql = "SELECT * FROM fiscal_regras";
        List<Object> args = new ArrayList<>();
        if (Py.truthy(emp)) {
            sql += " WHERE empresa=?";
            args.add(Py.normEmpresa(emp, "ILUMINAR"));
        }
        List<Map<String, Object>> out = new ArrayList<>();
        for (Row r : con.executeL(sql + " ORDER BY empresa, ncm", args))
            out.add(map("id", r.get("id"), "empresa", r.get("empresa"), "ncm", r.get("ncm"), "nome", Py.or(r.get("nome"), ""),
                    "dados", F.jl(r.get("dados"), map()), "atualizado_em", r.get("atualizado_em")));
        return out;
    }

    public static Object salvarRegra(Conexao con, Map<String, Object> d, Object rid) {
        String emp = Py.normEmpresa(d.get("empresa"), "ILUMINAR");
        String ncm = F.dig(d.get("ncm"));
        if (!(2 <= ncm.length() && ncm.length() <= 8))
            throw new IllegalArgumentException("NCM da regra: de 2 a 8 dígitos (o começo do NCM vale para todos os produtos que começam assim).");
        Map<String, Object> fonte = Py.truthy(d.get("dados")) ? Py.asMap(d.get("dados")) : d;
        Map<String, Object> dados = new LinkedHashMap<>();
        for (Map.Entry<String, Object> e : limparRegra(fonte, simples(FiscalCadastros.empresaCfg(con, emp))).entrySet())
            if (e.getValue() != null) dados.put(e.getKey(), e.getValue());
        if (dados.isEmpty()) throw new IllegalArgumentException("Preencha pelo menos um campo da regra (ex.: CST do ICMS).");
        String nome0 = F.corta(Py.s(d.get("nome")).strip(), 80);
        String nome = nome0.isEmpty() ? "NCM " + ncm : nome0;
        return Db.comTrava(() -> {
            Row outra = con.execute("SELECT id FROM fiscal_regras WHERE empresa=? AND ncm=?", emp, ncm).fetchone();
            if (outra != null && !igualId(outra.get("id"), rid))
                throw new IllegalArgumentException("Já existe regra da " + F.title(emp) + " para o NCM " + ncm + ": edite a existente.");
            Object id = rid;
            if (Py.truthy(rid)) {
                if (con.execute("UPDATE fiscal_regras SET empresa=?, ncm=?, nome=?, dados=?, atualizado_em=? WHERE id=?",
                        emp, ncm, nome, F.js(dados), F.agora(), rid).rowcount != 1)
                    throw new IllegalArgumentException("Regra não encontrada.");
            } else {
                id = con.execute("INSERT INTO fiscal_regras (empresa, ncm, nome, dados, atualizado_em) VALUES (?,?,?,?,?)",
                        emp, ncm, nome, F.js(dados), F.agora()).lastrowid;
            }
            con.commit();
            return id;
        });
    }

    static boolean igualId(Object a, Object b) {
        if (a == null || b == null) return a == b;
        try {
            return Py.toInt(a) == Py.toInt(b);
        } catch (RuntimeException e) {
            return false;
        }
    }

    public static void excluirRegra(Conexao con, Object rid) {
        Db.comTrava(() -> {
            con.execute("DELETE FROM fiscal_regras WHERE id=?", rid);
            con.commit();
        });
    }

    // ------------------------------------------------------------------ produto
    static Map<String, Object> dadosProduto(Conexao con, Object itemId) {
        Row r = con.execute("SELECT dados FROM fiscal_produtos WHERE item_id=?", Py.toInt(itemId)).fetchone();
        return normalizar(r != null ? Py.asMap(F.jl(r.get("dados"), map())) : map());
    }

    public static Map<String, Object> normalizar(Map<String, Object> d0) {
        Map<String, Object> d = new LinkedHashMap<>(d0 == null ? F.mapaFixo() : d0);
        Map<String, Object> emp = new LinkedHashMap<>();
        for (Map.Entry<String, Object> e : F.m(d, "empresas").entrySet()) emp.put(e.getKey(), new LinkedHashMap<>(Py.asMap(e.getValue())));
        if (Py.truthy(d.get("cst")) && !Py.truthy(F.m(emp, "ILUMINAR").get("cst"))) {
            Map<String, Object> il = Py.asMap(emp.computeIfAbsent("ILUMINAR", k -> new LinkedHashMap<String, Object>()));
            il.put("cst", d.get("cst"));
            il.put("aliq_icms", d.get("aliq_icms"));
        }
        d.put("empresas", emp);
        return d;
    }

    static List<Map<String, Object>> regrasNcm(Object ncm0, List<Map<String, Object>> lista) {
        String ncm = F.dig(ncm0);
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> r : lista) if (!ncm.isEmpty() && ncm.startsWith(Py.s(r.get("ncm")))) out.add(r);
        out.sort((a, b) -> Integer.compare(Py.s(b.get("ncm")).length(), Py.s(a.get("ncm")).length()));
        return out;
    }

    public static Map<String, Object> resolver(Map<String, Object> dados0, String emp, Map<String, Object> cfg, List<Map<String, Object>> listaRegras) {
        Map<String, Object> dados = normalizar(dados0);
        Map<String, Object> exc = new LinkedHashMap<>();
        for (Map.Entry<String, Object> e : F.m(F.m(dados, "empresas"), emp).entrySet()) if (!vazio(e.getValue())) exc.put(e.getKey(), e.getValue());
        List<Map<String, Object>> daEmp = new ArrayList<>();
        for (Map<String, Object> r : listaRegras) if (emp.equals(r.get("empresa"))) daEmp.add(r);
        List<Map<String, Object>> rns = regrasNcm(dados.get("ncm"), daEmp);
        Map<String, Object> pad = padraoPisCofins(cfg);
        Map<String, Object> val = new LinkedHashMap<>(), fonte = new LinkedHashMap<>();
        for (String k : GERAIS) val.put(k, dados.get(k));
        val.put("un", Py.or(val.get("un"), "UN"));
        val.put("origem", vazio(val.get("origem")) ? "0" : val.get("origem"));
        for (String k : REGRA) {
            Map<String, Object> rn = null;
            for (Map<String, Object> r : rns) if (!vazio(F.m(r, "dados").get(k))) {
                rn = r;
                break;
            }
            if (exc.containsKey(k)) {
                val.put(k, exc.get(k));
                fonte.put(k, "produto");
            } else if (rn != null) {
                val.put(k, F.m(rn, "dados").get(k));
                fonte.put(k, "NCM " + rn.get("ncm"));
            } else if (pad.containsKey(k)) {
                val.put(k, pad.get(k));
                fonte.put(k, "empresa");
            } else val.put(k, null);
        }
        return map("valores", val, "fonte", fonte, "regra_ncm", rns.isEmpty() ? null : rns.get(0).get("id"),
                "pendencias", pendencias(val, simples(cfg)));
    }

    public static List<String> pendencias(Map<String, Object> v, boolean simplesEmp) {
        List<String> falta = new ArrayList<>();
        if (F.dig(v.get("ncm")).length() != 8) falta.add("NCM");
        String cst = F.dig(v.get("cst"));
        if (cst.isEmpty()) falta.add(simplesEmp ? "CSOSN do ICMS" : "CST do ICMS");
        else if (cst.length() != (simplesEmp ? 3 : 2)) falta.add(simplesEmp ? "CSOSN de 3 dígitos" : "CST de 2 dígitos");
        if (CST_COM_ALIQ.contains(cst) && num(v.get("aliq_icms")) <= 0) falta.add("alíquota do ICMS");
        if (CST_ST.contains(cst) && F.dig(v.get("cest")).length() != 7) falta.add("CEST (obrigatório com substituição tributária)");
        if (!simplesEmp && CST_COM_BENEFICIO.contains(cst) && Py.s(v.get("cbenef")).strip().isEmpty())
            falta.add("código de benefício fiscal (cBenef, ex.: SP010300 p/ módulo FV)");
        return falta;
    }

    public static Map<String, Object> regraDoItem(Conexao con, Object itemId, Object emp0, Map<String, Object> cfg) {
        String s = Py.s(itemId);
        if (s.isEmpty() || !s.matches("\\d+") || con.execute("SELECT 1 FROM estoque_itens WHERE id=?", Long.parseLong(s)).fetchone() == null)
            return null;
        String emp = Py.normEmpresa(emp0, "ILUMINAR");
        return resolver(dadosProduto(con, s), emp, cfg != null ? cfg : FiscalCadastros.empresaCfg(con, emp), regras(con, emp));
    }

    public static Map<String, Object> produtos(Conexao con, boolean comSugestoes) {
        Map<String, Map<String, Object>> cfgs = new LinkedHashMap<>();
        for (String e : FiscalRegras.EMPRESAS) cfgs.put(e, FiscalCadastros.empresaCfg(con, e));
        List<Map<String, Object>> lr = regras(con, null);
        Map<Long, Map<String, Object>> fz = new HashMap<>();
        for (Row r : con.execute("SELECT * FROM fiscal_produtos")) fz.put(r.lng("item_id"), normalizar(Py.asMap(F.jl(r.get("dados"), map()))));
        Map<Long, Map<String, Object>> sug = comSugestoes ? sugestoes(con) : new HashMap<>();
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> i : Ganchos.estoqueItens.apply(con)) {
            if (!Py.truthy(i.get("ativo")) || !FiscalRegras.CATEGORIAS_VENDA.contains(FiscalRegras.cat(i.get("categoria")))) continue;
            long id = Py.toInt(i.get("id"));
            Map<String, Object> d = fz.getOrDefault(id, map("empresas", map()));
            Map<String, Object> regra = new LinkedHashMap<>();
            for (String e : FiscalRegras.EMPRESAS) regra.put(e, resolver(d, e, cfgs.get(e), lr));
            out.add(map("id", i.get("id"), "codigo", i.get("codigo"), "nome", i.get("nome"), "categoria", i.get("categoria"), "saldo", i.get("saldo"),
                    "custo_medio", i.get("custo_medio"), "dados", d, "regra", regra, "sugestao", sug.get(id)));
        }
        Map<String, Object> emps = new LinkedHashMap<>();
        for (String e : FiscalRegras.EMPRESAS)
            emps.put(e, map("simples", simples(cfgs.get(e)), "padrao", padraoPisCofins(cfgs.get(e)), "regime", cfgs.get(e).get("regime")));
        return map("produtos", out, "regras", lr, "empresas", emps);
    }

    @SuppressWarnings("unchecked")
    public static int salvarProduto(Conexao con, Object itemIds, Map<String, Object> d, boolean parcial) {
        List<Long> ids = new ArrayList<>();
        if (itemIds instanceof List<?> l) for (Object x : l) ids.add(Py.toInt(x));
        else ids.add(Py.toInt(itemIds));
        if (ids.isEmpty()) throw new IllegalArgumentException("Escolha pelo menos um produto.");
        StringBuilder q = new StringBuilder();
        for (int i = 0; i < ids.size(); i++) q.append(i > 0 ? "," : "").append("?");
        Set<Long> achados = new HashSet<>();
        for (Row r : con.executeL("SELECT id FROM estoque_itens WHERE id IN (" + q + ")", ids)) achados.add(r.lng("id"));
        if (achados.size() != new HashSet<>(ids).size()) throw new IllegalArgumentException("Produto não encontrado no estoque.");
        Map<String, Object> gerais = new LinkedHashMap<>();
        for (String k : GERAIS) if (d.containsKey(k)) gerais.put(k, limpar(k, d.get(k), null));
        Map<String, Map<String, Object>> exc = new LinkedHashMap<>();
        for (Map.Entry<String, Object> e : F.m(d, "empresas").entrySet()) {
            String emp = Py.normEmpresa(e.getKey(), null);
            if (emp != null && FiscalRegras.EMPRESAS.contains(emp))
                exc.put(emp, limparRegra(Py.asMap(e.getValue()), simples(FiscalCadastros.empresaCfg(con, emp))));
        }
        Db.comTrava(() -> {
            for (long iid : ids) {
                Map<String, Object> atual = dadosProduto(con, iid);
                for (Map.Entry<String, Object> e : gerais.entrySet()) if (e.getValue() != null || !parcial) atual.put(e.getKey(), e.getValue());
                Map<String, Object> empresas = (Map<String, Object>) atual.get("empresas");
                for (Map.Entry<String, Map<String, Object>> e : exc.entrySet()) {
                    Map<String, Object> alvo = (Map<String, Object>) empresas.computeIfAbsent(e.getKey(), k -> new LinkedHashMap<String, Object>());
                    for (Map.Entry<String, Object> c : e.getValue().entrySet()) {
                        if (c.getValue() != null) alvo.put(c.getKey(), c.getValue());
                        else if (!parcial) alvo.remove(c.getKey());
                    }
                }
                if (!parcial && Py.truthy(atual.get("cst"))) {
                    atual.remove("cst");
                    atual.remove("aliq_icms");
                }
                atual.values().removeIf(x -> x == null);
                con.execute("INSERT INTO fiscal_produtos (item_id, dados, atualizado_em) VALUES (?,?,?) ON CONFLICT(item_id) DO UPDATE "
                        + "SET dados=excluded.dados, atualizado_em=excluded.atualizado_em", iid, F.js(atual), F.agora());
            }
            con.commit();
        });
        return ids.size();
    }

    // ------------------------------------------------------------------ sugestões
    static List<Object> cacheChave;
    static Map<Long, Map<String, Object>> cacheValor = new HashMap<>();
    static final Set<String> PALAVRAS_FRACAS = F.conj("DE", "DA", "DO", "COM", "PARA", "PC", "UN", "CX", "EM", "E", "C", "S", "P");

    static Set<String> tokens(Object s0) {
        String s = F.up(F.ascii(s0));
        Set<String> out = new LinkedHashSet<>();
        Matcher m = Pattern.compile("[A-Z0-9]+(?:[.,/][0-9]+)?").matcher(s);
        while (m.find()) if (m.group().length() > 1 && !PALAVRAS_FRACAS.contains(m.group())) out.add(m.group());
        return out;
    }

    static String tag(String det, String nome) {
        Matcher m = Pattern.compile("<" + nome + ">([^<]*)</" + nome + ">").matcher(det);
        return m.find() ? m.group(1).strip() : "";
    }

    static Map<Long, Map<String, Object>> linhasXml(Object caminho) {
        String x;
        try {
            x = new String(Files.readAllBytes(Path.of(Py.str(caminho))), StandardCharsets.UTF_8);
        } catch (Exception e) {
            return new HashMap<>();
        }
        Map<Long, Map<String, Object>> out = new HashMap<>();
        Matcher m = Pattern.compile("<det nItem=\"(\\d+)\">(.*?)</det>", Pattern.DOTALL).matcher(x);
        while (m.find()) {
            String det = m.group(2);
            Matcher cst = Pattern.compile("<ICMS\\w*>.*?<orig>(\\d)</orig>.*?<(?:CST|CSOSN)>(\\d+)</", Pattern.DOTALL).matcher(det);
            boolean temCst = cst.find();
            String gtin = tag(det, "cEAN");
            String cest = tag(det, "CEST");
            out.put(Long.parseLong(m.group(1)), map("cest", F.strip(cest, "0").isEmpty() ? "" : cest,
                    "gtin", gtin.matches("\\d+") ? gtin : "", "ncm", tag(det, "NCM"), "cfop", tag(det, "CFOP"),
                    "origem", temCst ? cst.group(1) : "", "cst", temCst ? cst.group(2) : "", "st_un", stPorUnidade(det)));
        }
        return out;
    }

    static Map<String, Object> stPorUnidade(String det) {
        Matcher icms = Pattern.compile("<ICMS>(.*?)</ICMS>", Pattern.DOTALL).matcher(det);
        double q = num(tag(det, "qCom"));
        if (!icms.find() || q <= 0) return null;
        String g = icms.group(1);
        java.util.function.Function<String, Double> t = nome -> num(tag(g, nome));
        Map<String, Object> v;
        if (!tag(g, "vICMSSTRet").isEmpty() || !tag(g, "vBCSTRet").isEmpty())
            v = map("v_bc_st_ret", t.apply("vBCSTRet"), "p_st", t.apply("pST"), "v_icms_substituto", t.apply("vICMSSubstituto"), "v_icms_st_ret", t.apply("vICMSSTRet"));
        else if (!tag(g, "vICMSST").isEmpty())
            v = map("v_bc_st_ret", t.apply("vBCST"), "p_st", t.apply("pICMSST") + t.apply("pFCPST"), "v_icms_substituto", t.apply("vICMS"), "v_icms_st_ret", t.apply("vICMSST"));
        else return null;
        if (num(v.get("v_icms_st_ret")) <= 0 && num(v.get("v_bc_st_ret")) <= 0) return null;
        Map<String, Object> out = new LinkedHashMap<>();
        for (Map.Entry<String, Object> e : v.entrySet()) out.put(e.getKey(), e.getKey().equals("p_st") ? e.getValue() : num(e.getValue()) / q);
        return out;
    }

    /** Item da venda com o grupo de ST retido preenchido pela compra: {item, origem}. */
    public static Object[] comStRetido(Conexao con, Map<String, Object> item) {
        if (!Py.s(item.get("v_icms_st_ret")).strip().isEmpty()) return new Object[]{item, map("nf", "informado na nota")};
        Map<String, Object> r = stRetidoCompra(con, item.get("item_id"));
        if (r == null) return new Object[]{item, null};
        double q = num(item.get("qtd"));
        Map<String, Object> novo = new LinkedHashMap<>(item);
        novo.put("v_bc_st_ret", round(num(r.get("v_bc_st_ret")) * q, 2));
        novo.put("p_st", r.get("p_st"));
        novo.put("v_icms_substituto", round(num(r.get("v_icms_substituto")) * q, 2));
        novo.put("v_icms_st_ret", round(num(r.get("v_icms_st_ret")) * q, 2));
        return new Object[]{novo, r};
    }

    public static Map<String, Object> stRetidoCompra(Conexao con, Object itemId) {
        String s0 = Py.s(itemId);
        Map<String, Object> s = !s0.isEmpty() && s0.matches("\\d+") ? sugestoes(con).get(Long.parseLong(s0)) : null;
        if (s == null || !"nota".equals(s.get("confianca")) || !Py.truthy(s.get("st_un"))) return null;
        Map<String, Object> out = new LinkedHashMap<>(Py.asMap(s.get("st_un")));
        out.put("nf", s.get("nf"));
        out.put("fornecedor", s.get("fornecedor"));
        return out;
    }

    @SuppressWarnings("unchecked")
    public static synchronized Map<Long, Map<String, Object>> sugestoes(Conexao con) {
        Row ch = con.execute("SELECT (SELECT COUNT(*) FROM fiscal_recebidas), (SELECT MAX(id) FROM fiscal_recebidas), "
                + "(SELECT COUNT(*) FROM estoque_entradas), (SELECT MAX(id) FROM estoque_entradas), "
                + "(SELECT COUNT(*) FROM estoque_itens)").fetchone();
        List<Object> chave = new ArrayList<>(ch.values());
        if (chave.equals(cacheChave)) return cacheValor;
        List<Map<String, Object>> linhas = new ArrayList<>();
        Map<String, List<Map<String, Object>>> porNf = new HashMap<>();
        for (Row r : con.execute("SELECT id, numero, emitente, emissao, xml_path, dados FROM fiscal_recebidas ORDER BY emissao")) {
            Map<String, Object> d = Py.asMap(F.jl(r.get("dados"), map()));
            if (!Py.truthy(d.get("itens"))) continue;
            Map<Long, Map<String, Object>> xml = Py.truthy(r.get("xml_path")) ? linhasXml(r.get("xml_path")) : new HashMap<>();
            for (Map<String, Object> it : F.lm(d.get("itens"))) {
                Map<String, Object> extra = xml.getOrDefault((long) num(Py.or(it.get("n"), 0L)), map());
                String ncm = F.dig(it.get("ncm"));
                String cfop = F.dig(it.get("cfop"));
                Map<String, Object> ln = map("descricao", Py.or(it.get("descricao"), ""), "ncm", ncm.isEmpty() ? extra.getOrDefault("ncm", "") : ncm,
                        "cest", extra.getOrDefault("cest", ""), "gtin", extra.getOrDefault("gtin", ""), "origem", extra.getOrDefault("origem", ""),
                        "cst_compra", extra.getOrDefault("cst", ""), "cfop_compra", cfop.isEmpty() ? extra.getOrDefault("cfop", "") : cfop,
                        "st_un", extra.get("st_un"), "fornecedor", Py.or(r.get("emitente"), ""), "nf", Py.or(r.get("numero"), ""),
                        "emissao", Py.or(r.get("emissao"), ""), "v_unit", num(it.get("v_unit")), "custo_unit", num(it.get("custo_unit")),
                        "_tok", tokens(it.get("descricao")));
                linhas.add(ln);
                String nd = F.dig(r.get("numero"));
                porNf.computeIfAbsent(String.valueOf(nd.isEmpty() ? 0 : Long.parseLong(nd)), k -> new ArrayList<>()).add(ln);
            }
        }
        Map<Long, Map<String, Object>> out = new LinkedHashMap<>();
        for (Row e : con.execute("SELECT item_id, nf, preco_unit FROM estoque_entradas WHERE nf IS NOT NULL AND nf<>'' ORDER BY data, id")) {
            String nf = F.dig(e.get("nf"));
            for (Map<String, Object> ln : porNf.getOrDefault(!nf.isEmpty() ? String.valueOf(Long.parseLong(nf)) : "-", F.lista())) {
                double pu = num(e.get("preco_unit"));
                if (Math.min(Math.abs(num(ln.get("custo_unit")) - pu), Math.abs(num(ln.get("v_unit")) - pu)) < 0.02 && Py.truthy(ln.get("ncm"))) {
                    Map<String, Object> v = new LinkedHashMap<>(ln);
                    v.put("confianca", "nota");
                    out.put(e.lng("item_id"), v);
                    break;
                }
            }
        }
        for (Row i : con.execute("SELECT id, nome, categoria FROM estoque_itens WHERE ativo=1")) {
            if (out.containsKey(i.lng("id")) || !FiscalRegras.CATEGORIAS_VENDA.contains(FiscalRegras.cat(i.get("categoria")))) continue;
            Set<String> t = tokens(i.get("nome"));
            if (t.size() < 2) continue;
            double nota = 0.0;
            Map<String, Object> melhor = null;
            for (Map<String, Object> ln : linhas) {
                Set<String> lt = (Set<String>) ln.get("_tok");
                Set<String> inter = new HashSet<>(t);
                inter.retainAll(lt);
                int comum = inter.size();
                if (comum >= 2 && Py.truthy(ln.get("ncm"))) {
                    Set<String> uni = new HashSet<>(t);
                    uni.addAll(lt);
                    double s = (double) comum / uni.size();
                    if (s > nota) {
                        nota = s;
                        melhor = ln;
                    }
                }
            }
            if (melhor != null && nota >= 0.45) {
                Map<String, Object> v = new LinkedHashMap<>(melhor);
                v.put("confianca", "parecido");
                out.put(i.lng("id"), v);
            }
        }
        for (Map<String, Object> v : out.values()) {
            v.remove("_tok");
            v.remove("v_unit");
            v.remove("custo_unit");
            String cf = Py.s(v.get("cfop_compra"));
            v.put("st", CST_ST.contains(Py.s(v.get("cst_compra"))) || F.lista("401", "403", "405").contains(F.fatia(cf, 1)));
        }
        cacheChave = chave;
        cacheValor = out;
        return out;
    }

    public static int aplicarSugestoes(Conexao con) {
        Map<Long, Map<String, Object>> fz = new HashMap<>();
        for (Row r : con.execute("SELECT * FROM fiscal_produtos")) fz.put(r.lng("item_id"), Py.asMap(F.jl(r.get("dados"), map())));
        Set<Long> vendaveis = new HashSet<>();
        for (Row i : con.execute("SELECT id, categoria FROM estoque_itens WHERE ativo=1"))
            if (FiscalRegras.CATEGORIAS_VENDA.contains(FiscalRegras.cat(i.get("categoria")))) vendaveis.add(i.lng("id"));
        int n = 0;
        for (Map.Entry<Long, Map<String, Object>> e : new ArrayList<>(sugestoes(con).entrySet())) {
            Map<String, Object> s = e.getValue();
            if (vendaveis.contains(e.getKey()) && "nota".equals(s.get("confianca")) && !Py.truthy(Py.asMap(fz.get(e.getKey())).get("ncm"))) {
                Map<String, Object> d = new LinkedHashMap<>();
                for (String k : F.lista("ncm", "cest", "gtin", "origem")) if (Py.truthy(s.get(k))) d.put(k, s.get(k));
                try {
                    salvarProduto(con, F.lista(e.getKey()), d, true);
                    n++;
                } catch (IllegalArgumentException ignored) {
                    // como no Python: sugestão inválida fica de fora
                }
            }
        }
        return n;
    }

    public static Map<String, Object> sugestaoRegra(Map<String, Object> s, boolean simplesEmp) {
        if (s == null || s.isEmpty()) return map();
        Map<String, Object> g = new LinkedHashMap<>();
        for (String k : F.lista("ncm", "cest", "gtin", "origem")) if (Py.truthy(s.get(k))) g.put(k, s.get(k));
        if (Py.truthy(s.get("st"))) g.put("empresa", map("cst", simplesEmp ? "500" : "60", "cfop_dentro", "5405", "cfop_fora", "6404"));
        return g;
    }

    // ------------------------------------------------------------------ planilha
    static final String[][] COLS_PROD = {{"id", "ID (não mexer)"}, {"codigo", "Código"}, {"nome", "Produto"}, {"categoria", "Categoria"},
            {"ncm", "NCM"}, {"cest", "CEST"}, {"origem", "Origem (0-8)"}, {"un", "Unidade"}, {"gtin", "GTIN"}, {"valor_venda", "Valor de venda"}};
    static final String[][] COLS_REGRA = {{"cst", "CST/CSOSN"}, {"aliq_icms", "ICMS %"}, {"pis_cst", "PIS CST"}, {"pis_aliq", "PIS %"},
            {"cofins_cst", "COFINS CST"}, {"cofins_aliq", "COFINS %"}, {"cfop_dentro", "CFOP SP"}, {"cfop_fora", "CFOP fora"}, {"cbenef", "cBenef"}};

    @SuppressWarnings("unchecked")
    public static byte[] planilha(Conexao con) {
        Map<String, Object> p = produtos(con, true);
        Xlsx wb = new Xlsx();
        Xlsx.Aba ws = wb.aba("Instruções");
        for (String linha : F.lista("Regras fiscais dos produtos — Lumeris Financeiro", "",
                "1. Aba 'Regras por NCM': uma linha por NCM e empresa. A regra vale para todos os produtos cujo NCM começa com o NCM da linha",
                "   (ex.: 8538 vale para 85381000 e 85389090). É o jeito mais rápido: preencha aqui o que vale para o NCM inteiro.",
                "2. Aba 'Produtos': NCM, CEST, origem etc. de cada produto e, só quando o produto for diferente da regra do NCM, as colunas da empresa.",
                "3. Células AMARELAS foram sugeridas pelas notas de compra (NCM/CEST/GTIN do fornecedor). Confira antes de devolver.",
                "4. Célula vazia não altera nada no sistema. Não mude a coluna ID nem a ordem das colunas.",
                "5. PIS/COFINS vazios usam o padrão da empresa: Iluminar (Lucro Real) CST 01 1,65% / 7,6%; Lumeris (Simples) CST 49 0%.",
                "6. CFOP SP / fora: só preencha se o produto NÃO usar o CFOP normal da venda (5102/6102) — ex.: 5405/6404 com substituição tributária.",
                "7. Iluminar = regime normal (CST de 2 dígitos). Lumeris = Simples Nacional (CSOSN de 3 dígitos)."))
            ws.append(F.lista(linha));
        ws.estilo(1, 1, Xlsx.TITULO);
        ws.largura(1, 140);
        Xlsx.Aba wr = wb.aba("Regras por NCM");
        List<Object> cabR = new ArrayList<>(F.lista("Empresa", "NCM (início)", "Nome da regra"));
        for (String[] c : COLS_REGRA) cabR.add(c[1]);
        wr.append(cabR);
        List<Map<String, Object>> rs = (List<Map<String, Object>>) p.get("regras");
        Set<String> existentes = new HashSet<>();
        for (Map<String, Object> r : rs) existentes.add(r.get("empresa") + "\u0000" + r.get("ncm"));
        for (Map<String, Object> r : rs) {
            List<Object> l = new ArrayList<>(F.lista(F.title(r.get("empresa")), r.get("ncm"), r.get("nome")));
            for (String[] c : COLS_REGRA) l.add(F.m(r, "dados").get(c[0]));
            wr.append(l);
        }
        Map<String, List<String>> ncms = new TreeMap<>();
        for (Map<String, Object> pr : (List<Map<String, Object>>) p.get("produtos")) {
            Object n = Py.or(F.m(pr, "dados").get("ncm"), F.m(pr, "sugestao").get("ncm"));
            if (Py.truthy(n)) ncms.computeIfAbsent(Py.str(n), k -> new ArrayList<>()).add(Py.s(pr.get("nome")));
        }
        for (Map.Entry<String, List<String>> e : ncms.entrySet()) {
            for (String emp : FiscalRegras.EMPRESAS) {
                boolean coberto = false;
                for (String x : existentes) {
                    String[] pz = x.split("\u0000", 2);
                    if (pz[0].equals(emp) && e.getKey().startsWith(pz[1])) coberto = true;
                }
                if (!coberto) {
                    List<String> nm = e.getValue();
                    wr.append(F.lista(F.title(emp), e.getKey(), F.corta(nm.get(0), 40) + (nm.size() > 1 ? " e +" + (nm.size() - 1) : "")));
                }
            }
        }
        Xlsx.Aba wp = wb.aba("Produtos");
        List<Object> cab = new ArrayList<>();
        for (String[] c : COLS_PROD) cab.add(c[1]);
        for (String emp : FiscalRegras.EMPRESAS) for (String[] c : COLS_REGRA) cab.add(F.title(emp) + " " + c[1]);
        cab.add("Sugestão (nota de compra)");
        wp.append(cab);
        for (Map<String, Object> pr : (List<Map<String, Object>>) p.get("produtos")) {
            Map<String, Object> d = F.m(pr, "dados"), s = F.m(pr, "sugestao");
            List<Object> linha = new ArrayList<>();
            Set<Integer> suger = new HashSet<>();
            for (String[] c : COLS_PROD) {
                String k = c[0];
                Object v = F.lista("id", "codigo", "nome", "categoria").contains(k) ? pr.get(k) : d.get(k);
                if (vazio(v) && F.lista("ncm", "cest", "gtin", "origem").contains(k) && Py.truthy(s.get(k))) {
                    v = s.get(k);
                    suger.add(linha.size());
                }
                linha.add(v);
            }
            for (String emp : FiscalRegras.EMPRESAS) {
                Map<String, Object> exc = F.m(F.m(d, "empresas"), emp);
                for (String[] c : COLS_REGRA) linha.add(exc.get(c[0]));
            }
            linha.add(!s.isEmpty() ? F.corta(Py.s(s.getOrDefault("fornecedor", "")), 30) + " NF " + Py.str(s.getOrDefault("nf", "")) + ": "
                    + F.corta(Py.s(s.getOrDefault("descricao", "")), 60) + " · CST " + Py.s(Py.or(s.get("cst_compra"), "?"))
                    + " · CFOP " + Py.s(Py.or(s.get("cfop_compra"), "?"))
                    + (Py.truthy(s.get("st")) ? " · VEIO COM ST" : "") + ("parecido".equals(s.get("confianca")) ? " (nome parecido, confira)" : "") : "");
            wp.append(linha);
            for (int c : suger) wp.estilo(wp.maxRow(), c + 1, Xlsx.AMARELO);
        }
        for (Xlsx.Aba w : F.lista(wr, wp)) {
            w.cabecalho(Xlsx.CABECALHO);
            w.congelar = w == wr ? "A2" : "D2";
            for (int c = 1; c <= w.colunas(); c++) w.largura(c, 12);
        }
        wp.largura(3, 46);
        wp.largura(cab.size(), 70);
        wr.largura(3, 40);
        return wb.salvar();
    }

    static final Map<String, Integer> ZEROS = F.mapaFixo("ncm", 8, "cst", 2, "pis_cst", 2, "cofins_cst", 2);

    static Object cel(String campo, Object v) {
        if (v instanceof Double d && d == Math.rint(d) && !Double.isInfinite(d) && !NUMERICOS.contains(campo)) v = (long) (double) d;
        if (v instanceof Long l && ZEROS.containsKey(campo)) return F.zeros(String.valueOf(l), ZEROS.get(campo));
        return v;
    }

    public static Map<String, Object> importarPlanilha(Conexao con, Object conteudoB64) {
        Map<String, List<List<Object>>> wb;
        try {
            wb = Xlsx.ler(Base64.getMimeDecoder().decode(Py.s(conteudoB64)));
        } catch (RuntimeException e) {
            throw new IllegalArgumentException("Não consegui abrir o arquivo. Envie a planilha .xlsx baixada pelo botão Planilha.");
        }
        if (!wb.containsKey("Produtos") || !wb.containsKey("Regras por NCM"))
            throw new IllegalArgumentException("Esta não é a planilha de produtos do sistema (faltam as abas 'Produtos' e 'Regras por NCM').");
        List<String> erros = new ArrayList<>();
        List<Object[]> regrasNovas = new ArrayList<>(), prods = new ArrayList<>();
        Map<String, Boolean> simp = new HashMap<>();
        for (String e : FiscalRegras.EMPRESAS) simp.put(e, simples(FiscalCadastros.empresaCfg(con, e)));
        Map<String, String> nomesEmp = new HashMap<>();
        for (String e : FiscalRegras.EMPRESAS) {
            nomesEmp.put(F.title(e), e);
            nomesEmp.put(e, e);
        }
        Map<String, Object> atuais = new HashMap<>();
        for (Map<String, Object> r : regras(con, null)) atuais.put(r.get("empresa") + "\u0000" + r.get("ncm"), r.get("id"));
        List<List<Object>> lr = wb.get("Regras por NCM");
        for (int k = 2; k <= lr.size(); k++) {
            List<Object> row = completar(lr.get(k - 1), 12);
            String emp = nomesEmp.get(Py.s(row.get(0)).strip());
            String ncm = F.dig(cel("ncm_regra", row.get(1)));
            Object nome = row.get(2);
            Map<String, Object> vals = new LinkedHashMap<>();
            for (int i = 0; i < COLS_REGRA.length; i++) vals.put(COLS_REGRA[i][0], cel(COLS_REGRA[i][0], row.get(3 + i)));
            boolean algum = false;
            for (Object v : vals.values()) if (!vazio(v)) algum = true;
            if (!algum) continue;
            try {
                if (emp == null) throw new IllegalArgumentException("empresa '" + Py.str(row.get(0)) + "' desconhecida (use Iluminar ou Lumeris).");
                if (!(2 <= ncm.length() && ncm.length() <= 8)) throw new IllegalArgumentException("NCM de 2 a 8 dígitos.");
                Map<String, Object> limpo = new LinkedHashMap<>();
                for (Map.Entry<String, Object> e : limparRegra(vals, simp.get(emp)).entrySet()) if (e.getValue() != null) limpo.put(e.getKey(), e.getValue());
                regrasNovas.add(new Object[]{atuais.get(emp + "\u0000" + ncm), map("empresa", emp, "ncm", ncm, "nome", nome, "dados", limpo)});
            } catch (IllegalArgumentException e) {
                erros.add("Regras por NCM, linha " + k + ": " + e.getMessage());
            }
        }
        Set<Long> validos = new HashSet<>();
        for (Row r : con.execute("SELECT id FROM estoque_itens")) validos.add(r.lng("id"));
        List<List<Object>> lp = wb.get("Produtos");
        for (int k = 2; k <= lp.size(); k++) {
            List<Object> row = completar(lp.get(k - 1), 40);
            if (vazio(row.get(0))) continue;
            try {
                long iid = (long) num(row.get(0));
                if (!validos.contains(iid)) throw new IllegalArgumentException("ID " + Py.str(row.get(0)) + " não existe no estoque.");
                Map<String, Object> g = new LinkedHashMap<>();
                for (int i = 0; i < COLS_PROD.length; i++) if (GERAIS.contains(COLS_PROD[i][0])) g.put(COLS_PROD[i][0], cel(COLS_PROD[i][0], row.get(i)));
                for (Map.Entry<String, Object> e : g.entrySet()) limpar(e.getKey(), e.getValue(), null);
                Map<String, Object> empresas = new LinkedHashMap<>();
                int base = COLS_PROD.length;
                for (int j = 0; j < FiscalRegras.EMPRESAS.size(); j++) {
                    String e = FiscalRegras.EMPRESAS.get(j);
                    Map<String, Object> v = new LinkedHashMap<>();
                    for (int i = 0; i < COLS_REGRA.length; i++) v.put(COLS_REGRA[i][0], cel(COLS_REGRA[i][0], row.get(base + j * COLS_REGRA.length + i)));
                    limparRegra(v, simp.get(e));
                    empresas.put(e, v);
                }
                Map<String, Object> d = new LinkedHashMap<>(g);
                d.put("empresas", empresas);
                prods.add(new Object[]{iid, d});
            } catch (IllegalArgumentException e) {
                erros.add("Produtos, linha " + k + " (" + Py.s(row.get(2)) + "): " + e.getMessage());
            }
        }
        if (!erros.isEmpty()) return map("ok", false, "erros", new ArrayList<>(erros.subList(0, Math.min(60, erros.size()))), "total_erros", (long) erros.size());
        Ganchos.fazerBackup.apply(con, "antes_planilha_produtos");
        for (Object[] r : regrasNovas) salvarRegra(con, Py.asMap(r[1]), r[0]);
        for (Object[] pr : prods) salvarProduto(con, F.lista(pr[0]), Py.asMap(pr[1]), true);
        return map("ok", true, "regras", (long) regrasNovas.size(), "produtos", (long) prods.size(), "erros", F.lista());
    }

    static List<Object> completar(List<Object> row, int extra) {
        List<Object> l = new ArrayList<>(row);
        for (int i = 0; i < extra; i++) l.add(null);
        return l;
    }
}
