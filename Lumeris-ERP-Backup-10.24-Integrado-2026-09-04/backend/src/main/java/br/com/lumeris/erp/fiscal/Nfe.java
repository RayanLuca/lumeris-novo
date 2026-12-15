package br.com.lumeris.erp.fiscal;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static br.com.lumeris.erp.base.Py.map;
import static br.com.lumeris.erp.base.Py.num;
import static br.com.lumeris.erp.base.Py.round;

/**
 * nfe.py: leitor da nota fiscal de compra (DANFE em texto ou XML da NF-e) e sugestão do item do estoque.
 * Tudo público e estático: o bloco Estoque chama lerXml, lerTexto, sugerir, tokens e xmlSeguro.
 */
public final class Nfe {
    private Nfe() {}

    public static String norm(Object s) {
        return F.up(F.ascii(Py.s(s)).replaceAll("\\s+", " ").strip());
    }

    static final String BORDA = "[]()|{}!;:'\"“”‘’";

    public static String limpo(Object t) {
        String s = Py.s(t).strip();
        s = F.strip(s, BORDA);
        s = F.rstrip(s, ",.");
        return F.strip(s, BORDA);
    }

    static boolean pareceNumero(String t) {
        return limpo(t).matches("-?\\d[\\d.,]*");
    }

    static String estilo(List<String> tokens) {
        int br = 0, us = 0;
        for (String t0 : tokens) {
            String t = limpo(t0);
            if (t.matches("-?[\\d.]*\\d,\\d{2,6}")) br++;
            else if (t.matches("-?[\\d,]*\\d\\.\\d{2}") || t.matches("-?\\d+\\.\\d{4,6}")) us++;
        }
        return us > br ? "us" : "br";
    }

    static Double valor(String t0, String estilo) {
        String t = limpo(t0);
        if (!t.matches("-?\\d[\\d.,]*")) return null;
        t = estilo.equals("br") ? t.replace(".", "").replace(",", ".") : t.replace(",", "");
        return Py.pyFloat(t);
    }

    static final Pattern DATA = Pattern.compile("(\\d{2})[/.](\\d{2})[/.](\\d{4})");

    static String data(Object t) {
        Matcher m = DATA.matcher(Py.s(t));
        if (!m.find()) return null;
        try {
            return LocalDate.of(Integer.parseInt(m.group(3)), Integer.parseInt(m.group(2)), Integer.parseInt(m.group(1))).toString();
        } catch (Exception e) {
            return null;
        }
    }

    public static boolean dvChave(String ch) {
        if (ch == null || !ch.matches("\\d{44}")) return false;
        int soma = 0;
        String r = new StringBuilder(ch.substring(0, 43)).reverse().toString();
        for (int i = 0; i < r.length(); i++) soma += (r.charAt(i) - '0') * (2 + i % 8);
        int dv = 11 - soma % 11;
        return (ch.charAt(43) - '0') == (dv >= 10 ? 0 : dv);
    }

    public static String cnpjFmt(Object c0) {
        String c = F.dig(c0);
        if (c.length() == 14) return c.substring(0, 2) + "." + c.substring(2, 5) + "." + c.substring(5, 8) + "/" + c.substring(8, 12) + "-" + c.substring(12);
        return c.isEmpty() ? null : c;
    }

    // ------------------------------------------------------------------ texto do PDF
    record Tok(double x, String t) {}

    record Linhas(List<List<Tok>> linhas, List<double[]> pos) {}

    static Linhas linhas(Object paginas) {
        List<List<Tok>> out = new ArrayList<>();
        List<double[]> pos = new ArrayList<>();
        List<Object> pgs = Py.asList(paginas);
        for (int p = 0; p < pgs.size(); p++) {
            List<Object> pg = Py.asList(pgs.get(p));
            for (int k = 0; k < pg.size(); k++) {
                List<Tok> toks = new ArrayList<>();
                Double y = null;
                for (Object cel0 : Py.asList(pg.get(k))) {
                    double x, w;
                    String s;
                    try {
                        List<Object> cel = Py.asList(cel0);
                        x = Py.toFloat(cel.get(0));
                        s = Py.str(cel.get(1));
                        w = cel.size() > 2 && Py.truthy(cel.get(2)) ? Py.toFloat(cel.get(2)) : 0.0;
                        if (y == null && cel.size() > 3 && cel.get(3) != null) y = Py.toFloat(cel.get(3));
                    } catch (RuntimeException e) {
                        continue;
                    }
                    int n = Math.max(s.length(), 1);
                    Matcher m = Pattern.compile("\\S+").matcher(s);
                    while (m.find()) {
                        if (Pattern.compile("[0-9A-Za-zÀ-ÿ]").matcher(m.group()).find())
                            toks.add(new Tok(round(x + w * m.start() / n, 1), m.group()));
                    }
                }
                if (!toks.isEmpty()) {
                    toks.sort((a, b) -> Double.compare(a.x, b.x));
                    out.add(toks);
                    pos.add(new double[]{p, y != null ? y : k * 9.0});
                }
            }
        }
        return new Linhas(out, pos);
    }

    static String txt(List<Tok> ln) {
        StringBuilder b = new StringBuilder();
        for (Tok t : ln) b.append(b.length() > 0 ? " " : "").append(t.t);
        return b.toString();
    }

    static final Set<String> INICIO_ROTULO = F.conj("BASE", "VALOR", "VAL.", "VAL", "VLR", "VLR.", "DESCONTO", "OUTRAS", "V.");
    static final String[][] ROTULOS = {{"total", "TOTAL DA NOTA|TOTAL NOTA"}, {"produtos", "TOTAL DOS PROD|TOTAL PROD|TOTAL DE PROD"},
            {"frete", "\\bFRETE"}, {"seguro", "\\bSEGURO"}, {"desconto", "^DESCONTO"}, {"outras", "^OUTRAS"}, {"ipi", "\\bIPI\\b"},
            {"st", "^V\\w*\\.? (DO |DE )?ICMS S"}};
    static final Pattern CENTAVOS = Pattern.compile("[.,]\\d{2}\\D*$");

    static Map<String, Double> totais(List<List<Tok>> linhas, String estilo) {
        Map<String, Double> out = new LinkedHashMap<>();
        for (int i = 0; i < linhas.size(); i++) {
            List<Object[]> segs = new ArrayList<>();
            for (Tok tk : linhas.get(i)) {
                if (INICIO_ROTULO.contains(norm(tk.t)) || segs.isEmpty()) segs.add(new Object[]{tk.x, norm(tk.t)});
                else segs.get(segs.size() - 1)[1] = segs.get(segs.size() - 1)[1] + " " + norm(tk.t);
            }
            List<Object[]> chaves = new ArrayList<>();
            boolean algum = false;
            for (Object[] sg : segs) {
                String s = (String) sg[1];
                if (s.contains("IMPOSTOS") || s.startsWith("BASE") || s.contains("APROX")) {
                    chaves.add(new Object[]{sg[0], null});
                    continue;
                }
                String k = null;
                for (String[] r : ROTULOS) if (Pattern.compile(r[1]).matcher(s).find()) {
                    k = r[0];
                    break;
                }
                if (k != null) algum = true;
                chaves.add(new Object[]{sg[0], k});
            }
            if (!algum) continue;
            for (int j = i + 1; j < Math.min(i + 3, linhas.size()); j++) {
                List<Object[]> nums = new ArrayList<>();
                for (Tok tk : linhas.get(j)) if (pareceNumero(tk.t) && CENTAVOS.matcher(tk.t).find()) nums.add(new Object[]{tk.x, valor(tk.t, estilo)});
                if (nums.isEmpty()) continue;
                for (Object[] nv : nums) {
                    double x = (double) nv[0];
                    String dono = null;
                    for (Object[] c : chaves) if ((double) c[0] <= x + 8) dono = (String) c[1];
                    if (dono != null && !out.containsKey(dono) && nv[1] != null) out.put(dono, (Double) nv[1]);
                }
                break;
            }
        }
        return out;
    }

    static final Pattern CFOP = Pattern.compile("[1-7]\\d{3}");
    static final Pattern FIM_ITENS = Pattern.compile("ISSQN|DADOS ADICIONAIS|INFORMA[CÇ][OÕ]ES COMPL|RESERVADO AO FISCO", Pattern.CASE_INSENSITIVE);

    static Map<String, Object> linhaItem(List<Tok> ln, String estilo) {
        for (int i = 0; i < ln.size(); i++) {
            Tok tk = ln.get(i);
            if (!limpo(tk.t).matches("\\d{8}") || i == 0) continue;
            Integer j = null;
            for (int k = i + 1; k < Math.min(i + 5, ln.size()); k++) if (CFOP.matcher(limpo(ln.get(k).t)).matches()) {
                j = k;
                break;
            }
            if (j == null) continue;
            List<String> resto = new ArrayList<>();
            for (Tok t2 : ln.subList(j + 1, ln.size())) resto.add(t2.t);
            String un = "";
            if (!resto.isEmpty() && !pareceNumero(resto.get(0))) {
                un = F.corta(F.up(resto.get(0).replaceAll("[^A-Za-z0-9]", "")), 6);
                resto = resto.subList(1, resto.size());
            }
            List<Double> vals = new ArrayList<>();
            for (String t2 : resto) if (pareceNumero(t2)) {
                Double v = valor(t2, estilo);
                if (v != null) vals.add(v);
            }
            if (vals.size() < 2) continue;
            List<Tok> antes = ln.subList(0, i);
            String cod = antes.size() >= 2 ? limpo(antes.get(0).t) : "";
            List<Tok> descToks = antes.size() >= 2 ? antes.subList(1, antes.size()) : antes;
            String desc = F.lstrip(txt(descToks).strip(), "[|").strip();
            return map("codigo", cod, "descricao", desc, "ncm", limpo(tk.t), "cfop", limpo(ln.get(j).t), "un", un, "_vals", vals,
                    "_xd", antes.size() >= 2 ? antes.get(0).x + 10 : antes.get(0).x - 5, "_xn", tk.x);
        }
        return null;
    }

    static boolean fecha(Double q, Double u, Double t) {
        return q != null && u != null && t != null && q != 0 && u != 0 && t != 0 && Math.abs(q * u - t) <= Math.max(0.021, Math.abs(t) * 0.006);
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> resolverValores(Map<String, Object> it) {
        List<Double> v = (List<Double>) it.remove("_vals");
        Double q = v.size() > 0 ? v.get(0) : null, u = v.size() > 1 ? v.get(1) : null, t = v.size() > 2 ? v.get(2) : null;
        boolean ok = fecha(q, u, t);
        if (!ok) {
            fora:
            for (int a = 0; a < Math.min(v.size(), 4); a++)
                for (int b = a + 1; b < Math.min(v.size(), 5); b++)
                    for (int c = b + 1; c < Math.min(v.size(), 6); c++)
                        if (v.get(a) != 0 && fecha(v.get(a), v.get(b), v.get(c))) {
                            q = v.get(a);
                            u = v.get(b);
                            t = v.get(c);
                            ok = true;
                            break fora;
                        }
        }
        if (!ok && v.size() >= 2 && v.get(0) != 0 && v.get(1) != 0
                && (v.size() == 2 || Math.abs(v.get(1) / v.get(0) - Py.round(v.get(1) / v.get(0))) < 0.006)) {
            u = v.get(0);
            t = v.get(1);
            q = v.size() == 2 ? round(t / u, 4) : (double) Py.round(t / u);
            it.put("qtd_calculada", true);
        }
        it.put("qtd", q);
        it.put("v_unit", u);
        it.put("v_total", t != null ? t : (q != null && u != null && q != 0 && u != 0 ? (Object) round(q * u, 2) : null));
        it.put("conferir", !ok);
        return it;
    }

    /** DANFE em linhas de texto -> nota. ValueError (IllegalArgumentException) se não parecer uma nota. */
    @SuppressWarnings("unchecked")
    public static Map<String, Object> lerTexto(Object paginas) {
        Linhas L = linhas(paginas);
        List<List<Tok>> linhas = L.linhas();
        List<double[]> pos = L.pos();
        List<String> todos = new ArrayList<>();
        for (List<Tok> ln : linhas) for (Tok t : ln) todos.add(t.t);
        String texto = norm(String.join(" ", todos));
        if (todos.size() < 25 || !Pattern.compile("DANFE|NOTA FISCAL|NF-E|CHAVE DE ACESSO").matcher(texto).find())
            throw new IllegalArgumentException("Não reconheci uma nota fiscal neste arquivo. Confira se é o DANFE (PDF) ou use o XML da nota.");
        String est = estilo(todos);
        List<String> avisos = new ArrayList<>();
        Map<String, Object> nota = map("origem", "pdf", "chave", null, "cnpj", null, "numero", null, "serie", null, "fornecedor", null,
                "emissao", null, "dest_nome", null, "dest_cnpj", null, "empresa", null);
        List<String> cands = new ArrayList<>();
        for (List<Tok> ln : linhas) {
            Matcher m = Pattern.compile("(?:\\d{4}\\s?){11}").matcher(txt(ln));
            while (m.find()) cands.add(m.group().replaceAll("\\s", ""));
            m = Pattern.compile("\\d{44}").matcher(txt(ln));
            while (m.find()) cands.add(m.group());
        }
        String chave = null;
        for (String c : cands) if (dvChave(c)) {
            chave = c;
            break;
        }
        if (chave != null) {
            nota.put("chave", chave);
            nota.put("cnpj", cnpjFmt(chave.substring(6, 20)));
            nota.put("serie", String.valueOf(Integer.parseInt(chave.substring(22, 25))));
            nota.put("numero", String.valueOf(Long.parseLong(chave.substring(25, 34))));
        } else {
            if (!cands.isEmpty()) avisos.add("A chave de acesso não foi lida com segurança: confira o número da nota e o fornecedor.");
            Matcher m = Pattern.compile("\\bN[º°O.]{0,2}\\s*[:.]?\\s*(\\d[\\d.]{2,13})\\b").matcher(texto);
            if (m.find()) nota.put("numero", String.valueOf(Long.parseLong(m.group(1).replaceAll("\\D", ""))));
        }
        List<String> cnpjs = new ArrayList<>();
        Matcher mc = Pattern.compile("\\d{2}\\.\\d{3}\\.\\d{3}/\\d{4}-\\d{2}").matcher(String.join(" ", todos));
        while (mc.find()) if (!cnpjs.contains(mc.group())) cnpjs.add(mc.group());
        if (!Py.truthy(nota.get("cnpj")) && !cnpjs.isEmpty()) nota.put("cnpj", cnpjs.get(0));
        for (List<Tok> ln : linhas.subList(0, Math.min(40, linhas.size()))) {
            Matcher m = Pattern.compile("RECEBEMOS DE (.+?) OS PRODUTOS").matcher(norm(txt(ln)));
            if (m.find()) {
                nota.put("fornecedor", F.strip(m.group(1), " .,-"));
                break;
            }
        }
        Integer dest = null;
        for (int i = 0; i < linhas.size(); i++) if (norm(txt(linhas.get(i))).contains("DESTINAT")) {
            dest = i;
            break;
        }
        if (dest != null) {
            for (int i = dest; i < Math.min(dest + 8, linhas.size() - 1); i++) {
                String n = norm(txt(linhas.get(i)));
                if (n.contains("RAZ") && n.contains("SOCIAL")) {
                    for (int j = i + 1; j < Math.min(i + 3, linhas.size()); j++) {
                        String t = txt(linhas.get(j));
                        Matcher m = Pattern.compile("\\d{2}\\.\\d{3}\\.\\d{3}/\\d{4}-\\d{2}|\\d{3}\\.\\d{3}\\.\\d{3}-\\d{2}").matcher(t);
                        boolean achou = m.find();
                        String nome = (achou ? t.substring(0, m.start()) : t).strip();
                        if (!nome.isEmpty() && !Pattern.compile("ENDERE|MUNIC").matcher(norm(nome)).find()) {
                            nota.put("dest_nome", F.corta(norm(nome), 80));
                            nota.put("dest_cnpj", achou ? m.group() : null);
                            break;
                        }
                    }
                    break;
                }
            }
        }
        String dn = Py.s(nota.get("dest_nome"));
        nota.put("empresa", dn.contains("LUMERIS") ? "LUMERIS" : (dn.contains("ILUMINAR") ? "ILUMINAR" : null));
        if (!dn.isEmpty() && nota.get("empresa") == null)
            avisos.add("A nota está em nome de " + F.title(dn) + ", não da empresa. Confira se o material vai mesmo para o estoque.");
        for (int i = 0; i < linhas.size(); i++) {
            List<Tok> ln = linhas.get(i);
            Integer k = null;
            for (int kk = 0; kk < ln.size(); kk++) if (norm(ln.get(kk).t).contains("EMISS")) {
                k = kk;
                break;
            }
            if (k == null) continue;
            double x0 = ln.get(k).x;
            while (k > 0 && F.lista("DATA", "DE", "DA", "DT").contains(norm(ln.get(k - 1).t)) && x0 - ln.get(k - 1).x < 60) {
                k--;
                x0 = ln.get(k).x;
            }
            List<List<Tok>> proxs = new ArrayList<>();
            proxs.add(ln);
            proxs.addAll(linhas.subList(Math.min(i + 1, linhas.size()), Math.min(i + 4, linhas.size())));
            for (List<Tok> prox : proxs) {
                String d = null;
                for (Tok t : prox) if (t.x >= x0 - 30 && data(t.t) != null) {
                    d = data(t.t);
                    break;
                }
                if (d != null) {
                    nota.put("emissao", d);
                    break;
                }
            }
            if (Py.truthy(nota.get("emissao"))) break;
        }
        if (!Py.truthy(nota.get("emissao"))) {
            for (String t : todos) if (data(t) != null) {
                nota.put("emissao", data(t));
                break;
            }
            if (Py.truthy(nota.get("emissao"))) avisos.add("Não achei o campo da data de emissão: usei a primeira data da nota. Confira.");
        }
        Map<String, Double> tot = totais(linhas, est);
        List<Map<String, Object>> dups = new ArrayList<>();
        Integer ini = null;
        for (int i = 0; i < linhas.size(); i++) if (Pattern.compile("\\bFATURA|DUPLICATA").matcher(norm(txt(linhas.get(i)))).find()) {
            ini = i;
            break;
        }
        if (ini != null) {
            for (int li = ini; li < Math.min(ini + 12, linhas.size()); li++) {
                List<Tok> ln = linhas.get(li);
                if (Pattern.compile("C.?LCULO DO IMPOSTO|BASE DE C").matcher(norm(txt(ln))).find() && li != ini) break;
                for (int k = 0; k < ln.size(); k++) {
                    String d = data(ln.get(k).t);
                    if (d == null) continue;
                    Double v = null;
                    for (Tok t2 : ln.subList(k + 1, Math.min(k + 3, ln.size())))
                        if (pareceNumero(t2.t) && CENTAVOS.matcher(t2.t).find()) {
                            v = valor(t2.t, est);
                            break;
                        }
                    if (v != null && v != 0) dups.add(map("vencimento", d, "valor", round(v, 2)));
                }
            }
        }
        List<Map<String, Object>> itens = new ArrayList<>();
        Map<Integer, Map<String, Object>> onde = new HashMap<>();
        for (int k = 0; k < linhas.size(); k++) {
            Map<String, Object> it = linhaItem(linhas.get(k), est);
            if (it != null) {
                it.put("_k", k);
                it.put("_antes", new ArrayList<String>());
                it.put("_depois", new ArrayList<String>());
                itens.add(resolverValores(it));
                onde.put(k, it);
            }
        }
        for (int k = 0; k < linhas.size(); k++) {
            List<Tok> ln = linhas.get(k);
            String t = txt(ln);
            if (onde.containsKey(k) || t.matches("[-\\s_.]+") || FIM_ITENS.matcher(t).find()) continue;
            Object[] perto = null;
            for (Map<String, Object> it : itens) {
                double[] pk = pos.get((int) it.get("_k"));
                double dy = Math.abs(pk[1] - pos.get(k)[1]);
                if (pk[0] == pos.get(k)[0] && dy <= 16 && Math.abs((int) it.get("_k") - k) <= 3 && (perto == null || dy < (double) perto[0]))
                    perto = new Object[]{dy, it};
            }
            if (perto != null) {
                Map<String, Object> it = (Map<String, Object>) perto[1];
                boolean todosDentro = true;
                for (Tok tk : ln) if (!((double) it.get("_xd") <= tk.x && tk.x < (double) it.get("_xn") - 2)) todosDentro = false;
                if (todosDentro) ((List<String>) (k < (int) it.get("_k") ? it.get("_antes") : it.get("_depois"))).add(t);
            }
        }
        for (Map<String, Object> it : itens) {
            List<String> antes = (List<String>) it.remove("_antes");
            List<String> depois = (List<String>) it.remove("_depois");
            List<String> partes = new ArrayList<>(antes.subList(Math.max(0, antes.size() - 2), antes.size()));
            partes.add((String) it.get("descricao"));
            partes.addAll(depois.subList(0, Math.min(2, depois.size())));
            String d = "";
            for (String p : partes) if (p != null && !p.isEmpty() && d.length() + p.length() <= 170) d = (d + " " + p).strip();
            String base = d.isEmpty() ? (String) it.get("descricao") : d;
            it.put("descricao", F.lstrip(base.replaceAll("\\s+", " ").strip(), "[|").strip());
            for (String c : F.lista("_xd", "_xn", "_k")) it.remove(c);
        }
        if (itens.isEmpty())
            throw new IllegalArgumentException("Li o cabeçalho da nota, mas não consegui separar os itens. Use o XML da nota ou lance pela busca de itens.");
        return fechar(nota, itens, tot, dups, avisos);
    }

    static Map<String, Object> fechar(Map<String, Object> nota, List<Map<String, Object>> itens, Map<String, Double> tot,
                                      List<Map<String, Object>> dups, List<String> avisos) {
        double s0 = 0;
        for (Map<String, Object> i : itens) s0 += num(i.get("v_total"));
        double soma = round(s0, 2);
        Double prod = tot.get("produtos");
        Double total = tot.get("total");
        Double comp = null;
        if (prod != null)
            comp = round(prod - num(tot.get("desconto")) + num(tot.get("frete")) + num(tot.get("seguro")) + num(tot.get("outras"))
                    + num(tot.get("ipi")) + num(tot.get("st")), 2);
        if (total == null) {
            total = comp != null ? comp : soma;
            avisos.add("Não achei o valor total da nota: usei a soma dos itens. Confira com a nota.");
        } else if (comp != null && Math.abs(comp - total) > 0.06) {
            avisos.add("Os totais do rodapé não fecham (produtos, desconto, frete e impostos dão " + Py.fmt(comp, 2) + "; a nota diz "
                    + Py.fmt(total, 2) + "). Confira.");
        }
        if (prod != null && Math.abs(soma - prod) > Math.max(0.06, prod * 0.002))
            avisos.add("A soma dos itens lidos (" + Py.fmt(soma, 2) + ") é diferente do total dos produtos da nota (" + Py.fmt(prod, 2) + "): "
                    + "pode faltar item ou ter valor lido errado. Confira as linhas.");
        for (Map<String, Object> i : itens) if (Py.truthy(i.get("conferir"))) {
            avisos.add("Em alguma linha a quantidade não foi lida (calculei por total ÷ unitário) ou não bate com o total: confira as marcadas.");
            break;
        }
        double base = (prod != null && prod != 0 && Math.abs(soma - prod) <= Math.max(0.06, prod * 0.002)) ? prod : soma;
        double fator = (base != 0 && total != 0) ? total / base : 1.0;
        double resto = round(total, 2);
        for (int k = 0; k < itens.size(); k++) {
            Map<String, Object> it = itens.get(k);
            double vt = num(it.get("v_total"));
            double ct = (k < itens.size() - 1 || base != soma) ? round(vt * fator, 2) : resto;
            resto = round(resto - ct, 2);
            it.put("custo_total", ct);
            double q = num(it.get("qtd"));
            it.put("custo_unit", q != 0 ? (Object) round(ct / q, 6) : null);
            it.put("n", (long) (k + 1));
        }
        double sd0 = 0;
        for (Map<String, Object> d : dups) sd0 += num(d.get("valor"));
        double sd = round(sd0, 2);
        if (!dups.isEmpty() && Math.abs(sd - total) > Math.max(0.06, total * 0.01))
            avisos.add("Os vencimentos lidos somam " + Py.fmt(sd, 2) + ", diferente do total da nota: confira as parcelas.");
        nota.put("itens", itens);
        nota.put("total_produtos", prod != null ? prod : soma);
        nota.put("total_nota", round(total, 2));
        nota.put("desconto", num(tot.get("desconto")));
        nota.put("frete", num(tot.get("frete")));
        nota.put("ipi", num(tot.get("ipi")));
        nota.put("st", num(tot.get("st")));
        nota.put("outras", round(num(tot.get("outras")) + num(tot.get("seguro")), 2));
        nota.put("duplicatas", dups);
        nota.put("avisos", avisos);
        nota.put("rateio", Math.abs(fator - 1) > 1e-6);
        return nota;
    }

    // ------------------------------------------------------------------ XML da NF-e
    /** nfe.xml_seguro: recusa DOCTYPE/ENTITY. */
    public static Xml.El xmlSeguro(Object texto) {
        return Xml.seguro(texto);
    }

    static double somaTags(Xml.El no, String... cam) {
        if (no == null) return 0.0;
        double s = 0;
        for (String c : cam) for (Xml.El e : no.iter(c)) s += num(e.text());
        return round(s, 2);
    }

    /** IBS e CBS destacados na NF-e (base do crédito na compra). */
    public static Map<String, Object> ibsCbsDaNota(Xml.El inf) {
        String crt = Py.s(inf.findtext("emit/CRT")).strip();
        Map<String, Object> reg = map("crt_fornecedor", crt, "fornecedor_simples", F.lista("1", "2", "4").contains(crt), "rev_credito", 2L);
        Xml.El tot = inf.find("total/IBSCBSTot");
        if (tot != null) {
            Xml.El gi = tot.find("gIBS"), gc = tot.find("gCBS"), sn = tot.find("gTribSN");
            double ibs = gi != null ? num(gi.findtext("vIBS")) : 0.0;
            double cbs = gc != null ? num(gc.findtext("vCBS")) : 0.0;
            double presIbs = gi != null ? num(gi.findtext("vCredPres")) : 0.0;
            double presCbs = gc != null ? num(gc.findtext("vCredPres")) : 0.0;
            if (sn != null && gi == null && gc == null) {
                ibs = num(sn.findtext("vIBSSN"));
                cbs = num(sn.findtext("vCBSSN"));
            }
            Map<String, Object> out = map("ibs", round(ibs, 2), "cbs", round(cbs, 2), "ibs_cred_presumido", round(presIbs, 2),
                    "cbs_cred_presumido", round(presCbs, 2), "ibs_cbs_base", num(tot.findtext("vBCIBSCBS")), "tem_ibs_cbs", true,
                    "ibs_cbs_das", sn != null && gi == null);
            out.putAll(reg);
            return out;
        }
        List<Xml.El> itens = new ArrayList<>();
        for (Xml.El d : inf.findall("det")) {
            Xml.El x = d.find("imposto/IBSCBS");
            if (x != null) itens.add(x);
        }
        Map<String, Object> out;
        if (itens.isEmpty()) {
            out = map("ibs", 0.0, "cbs", 0.0, "ibs_cred_presumido", 0.0, "cbs_cred_presumido", 0.0, "ibs_cbs_base", 0.0, "tem_ibs_cbs", false);
        } else {
            double i1 = 0, c1 = 0, b1 = 0;
            for (Xml.El x : itens) {
                i1 += somaTags(x, "vIBSUF", "vIBSMun", "vIBSSN");
                c1 += somaTags(x, "vCBS", "vCBSSN");
                b1 += somaTags(x, "vBC");
            }
            out = map("ibs", round(i1, 2), "cbs", round(c1, 2), "ibs_cred_presumido", 0.0, "cbs_cred_presumido", 0.0,
                    "ibs_cbs_base", round(b1, 2), "tem_ibs_cbs", true);
        }
        out.putAll(reg);
        return out;
    }

    /** XML da NF-e -> nota (itens com custo rateado, duplicatas, IBS/CBS). */
    public static Map<String, Object> lerXml(Object texto) {
        Xml.El raiz;
        try {
            raiz = Xml.seguro(texto);
        } catch (Xml.ParseError e) {
            throw new IllegalArgumentException("O arquivo XML não pôde ser lido. Confira se é o XML da NF-e.");
        }
        Xml.El inf = raiz.iterPrimeiro("infNFe");
        if (inf == null) throw new IllegalArgumentException("Este XML não é de uma NF-e (não achei o bloco infNFe).");
        Xml.El ide = inf.find("ide"), emit = inf.find("emit"), dest = inf.find("dest"), tot = inf.find("total/ICMSTot");
        String chave = F.dig(inf.get("Id"));
        String dn = norm(Xml.g(dest, "xNome"));
        String forn = norm(Py.or(Xml.g(emit, "xFant"), Xml.g(emit, "xNome")));
        String emi = F.corta(Py.s(Py.or(Xml.g(ide, "dhEmi"), Xml.g(ide, "dEmi"))), 10);
        Map<String, Object> nota = map("origem", "xml", "chave", chave.isEmpty() ? null : chave,
                "cnpj", cnpjFmt(Py.or(Xml.g(emit, "CNPJ"), Xml.g(emit, "CPF"))), "numero", Py.or(Xml.g(ide, "nNF"), null),
                "serie", Py.or(Xml.g(ide, "serie"), null), "fornecedor", forn.isEmpty() ? null : forn,
                "emissao", emi.isEmpty() ? null : emi, "dest_nome", dn.isEmpty() ? null : dn,
                "dest_cnpj", cnpjFmt(Py.or(Xml.g(dest, "CNPJ"), Xml.g(dest, "CPF"))),
                "empresa", dn.contains("LUMERIS") ? "LUMERIS" : (dn.contains("ILUMINAR") ? "ILUMINAR" : null));
        List<String> avisos = new ArrayList<>();
        if (!dn.isEmpty() && nota.get("empresa") == null)
            avisos.add("A nota está em nome de " + F.title(dn) + ", não da empresa. Confira se o material vai mesmo para o estoque.");
        List<Map<String, Object>> itens = new ArrayList<>();
        for (Xml.El det : inf.findall("det")) {
            Xml.El p = det.find("prod");
            double vt = num(Xml.g(p, "vProd"));
            double extra = -num(Xml.g(p, "vDesc")) + num(Xml.g(p, "vFrete")) + num(Xml.g(p, "vSeg")) + num(Xml.g(p, "vOutro"));
            Xml.El imp = det.find("imposto");
            if (imp != null) {
                double s = 0;
                for (String tag : F.lista("vIPI", "vICMSST", "vFCPST", "vII")) for (Xml.El e : imp.iter(tag)) s += num(e.text());
                extra += s;
            }
            double q = num(Xml.g(p, "qCom"));
            double ct = round(vt + extra, 2);
            itens.add(map("n", (long) (itens.size() + 1), "codigo", Xml.g(p, "cProd"), "descricao", Xml.g(p, "xProd"), "ncm", Xml.g(p, "NCM"),
                    "cfop", Xml.g(p, "CFOP"), "un", F.up(Xml.g(p, "uCom")), "qtd", q, "v_unit", num(Xml.g(p, "vUnCom")), "v_total", vt,
                    "conferir", false, "custo_total", ct, "custo_unit", q != 0 ? (Object) round(ct / q, 6) : null));
        }
        if (itens.isEmpty()) throw new IllegalArgumentException("O XML não tem itens de produto.");
        double somaCt = 0;
        for (Map<String, Object> i : itens) somaCt += num(i.get("custo_total"));
        double total = num(Xml.g(tot, "vNF"));
        if (total == 0) total = round(somaCt, 2);
        double dif = round(total - somaCt, 2);
        if (Math.abs(dif) >= 0.01) {
            Map<String, Object> maior = itens.get(0);
            for (Map<String, Object> i : itens) if (num(i.get("custo_total")) > num(maior.get("custo_total"))) maior = i;
            maior.put("custo_total", round(num(maior.get("custo_total")) + dif, 2));
            maior.put("custo_unit", num(maior.get("qtd")) != 0 ? (Object) round(num(maior.get("custo_total")) / num(maior.get("qtd")), 6) : null);
        }
        List<Map<String, Object>> dups = new ArrayList<>();
        for (Xml.El d : inf.findall("cobr/dup"))
            if (!Xml.g(d, "dVenc").isEmpty()) dups.add(map("vencimento", F.corta(Xml.g(d, "dVenc"), 10), "valor", num(Xml.g(d, "vDup"))));
        nota.putAll(ibsCbsDaNota(inf));
        boolean rateio = false;
        for (Map<String, Object> i : itens) if (Math.abs(num(i.get("custo_total")) - num(i.get("v_total"))) > 0.005) rateio = true;
        nota.put("itens", itens);
        nota.put("total_produtos", num(Xml.g(tot, "vProd")));
        nota.put("total_nota", round(total, 2));
        nota.put("desconto", num(Xml.g(tot, "vDesc")));
        nota.put("frete", num(Xml.g(tot, "vFrete")));
        nota.put("ipi", num(Xml.g(tot, "vIPI")));
        nota.put("st", num(Xml.g(tot, "vST")));
        nota.put("outras", round(num(Xml.g(tot, "vOutro")) + num(Xml.g(tot, "vSeg")), 2));
        nota.put("duplicatas", dups);
        nota.put("avisos", avisos);
        nota.put("rateio", rateio);
        return nota;
    }

    // ------------------------------------------------------------------ sugestão do item do estoque
    public static final Map<String, String> CORES = new HashMap<>();
    public static final Set<String> NOMES_COR;
    public static final Map<String, List<String>> SINONIMOS = new HashMap<>();
    public static final Set<String> VAZIAS = F.conj("DE", "DO", "DA", "DOS", "DAS", "COM", "PARA", "POR", "EM", "NO", "NA", "MM", "MM2", "MT",
            "MTS", "METRO", "METROS", "UN", "UND", "PC", "PCT", "PCS", "COD", "REF", "FLEX", "FLEXIVEL", "ANTI", "CHAMA", "TIPO", "PAR", "KIT",
            "ATE", "FURO", "RL");

    static {
        String[] c = {"PT", "PRETO", "PR", "PRETO", "PRETA", "PRETO", "VM", "VERMELHO", "VERMELHA", "VERMELHO", "AZ", "AZUL", "VD", "VERDE",
                "AM", "AMARELO", "AMARELA", "AMARELO", "BR", "BRANCO", "BC", "BRANCO", "BCO", "BRANCO", "BRANCA", "BRANCO", "CZ", "CINZA"};
        for (int i = 0; i < c.length; i += 2) CORES.put(c[i], c[i + 1]);
        NOMES_COR = new HashSet<>(CORES.values());
        SINONIMOS.put("SB", F.lista("STRING", "BOX"));
        SINONIMOS.put("REISOLAR", F.lista("SOLAR"));
        SINONIMOS.put("FOTOVOLTAICO", F.lista("SOLAR"));
        SINONIMOS.put("PLUG", F.lista("PLUGUE"));
        SINONIMOS.put("DISJ", F.lista("DISJUNTOR"));
        SINONIMOS.put("ABRAC", F.lista("ABRACADEIRA"));
        SINONIMOS.put("TERM", F.lista("TERMINAL"));
        SINONIMOS.put("ELETROD", F.lista("ELETRODUTO"));
        SINONIMOS.put("PARAF", F.lista("PARAFUSO"));
        SINONIMOS.put("CONEC", F.lista("CONECTOR"));
        SINONIMOS.put("BIPOLAR", F.lista("BI"));
        SINONIMOS.put("TRIPOLAR", F.lista("TRI"));
        SINONIMOS.put("SCHNRIDER", F.lista("SCHNEIDER"));
    }

    static final Pattern TOK = Pattern.compile("\\d+/\\d+|\\d+(?:[.,]\\d+)?[A-Z]*|[A-Z]+[0-9]*[A-Z0-9]*");
    static final Pattern MEDIDA = Pattern.compile("(\\d+)(?:[.,](\\d+))?(MM2?|M|MT|MTS)?");

    /** Palavras que identificam o item (sem acento, cores por extenso, medidas normalizadas). */
    public static Set<String> tokens(Object s0) {
        String s = norm(s0);
        s = s.replaceAll("\\bPCT\\.?\\s*\\d+\\b", " ");
        s = s.replaceAll("\\b1\\s*X\\s*(?=\\d)", " ");
        Set<String> out = new LinkedHashSet<>();
        Matcher m = TOK.matcher(s);
        while (m.find()) {
            String t = m.group();
            Matcher md = MEDIDA.matcher(t);
            if (md.matches()) {
                String dec = F.rstrip(md.group(2) == null ? "" : md.group(2), "0");
                String v = F.lstrip(md.group(1), "0") + (dec.isEmpty() ? "" : "." + dec);
                out.add(v.isEmpty() ? "0" : v);
                continue;
            }
            t = CORES.getOrDefault(t, t);
            if (SINONIMOS.containsKey(t)) out.addAll(SINONIMOS.get(t));
            else if (t.length() > 1 && !VAZIAS.contains(t)) out.add(t);
        }
        return out;
    }

    static boolean critico(String t) {
        return NOMES_COR.contains(t) || t.matches("\\d+(\\.\\d+)?|\\d+/\\d+");
    }

    static String fornChave(Object s) {
        Matcher m = Pattern.compile("[A-Z0-9]+").matcher(norm(s));
        while (m.find()) {
            String w = m.group();
            if (w.length() > 2 && !F.lista("LTDA", "IND", "COM", "COMERCIO", "INDUSTRIA").contains(w)) return w;
        }
        return "";
    }

    static Object chaveId(Object v) {
        return v instanceof Number n ? (Object) n.longValue() : v;
    }

    /** Para cada linha da nota: o item do estoque mais provável, a confiança e até 3 alternativas. */
    public static List<Map<String, Object>> sugerir(Conexao con, Map<String, Object> nota, List<Map<String, Object>> itensEstoque) {
        List<Map<String, Object>> ativos = new ArrayList<>();
        for (Map<String, Object> i : itensEstoque) {
            Object a = i.get("ativo");
            if (!(a instanceof Number n && n.doubleValue() == 0) && !Boolean.FALSE.equals(a)) ativos.add(i);
        }
        Map<Object, Set<String>> tk = new LinkedHashMap<>();
        for (Map<String, Object> i : ativos) tk.put(chaveId(i.get("id")), tokens(i.get("nome")));
        Map<String, Integer> df = new HashMap<>();
        for (Set<String> s : tk.values()) for (String t : s) df.merge(t, 1, Integer::sum);
        int n = Math.max(ativos.size(), 1);
        Map<String, Double> idf = new HashMap<>();
        for (Map.Entry<String, Integer> e : df.entrySet()) idf.put(e.getKey(), Math.log(1 + (double) n / e.getValue()));
        String cnpj = F.dig(nota.get("cnpj"));
        Map<String, Row> mapa = new HashMap<>();
        if (!cnpj.isEmpty()) {
            for (Row r : con.execute("SELECT cod_forn, descricao, item_id, fator FROM estoque_nf_mapa WHERE cnpj=?", cnpj)) {
                mapa.put(Py.s(r.get("cod_forn")) + "\u0000", r);
                mapa.put("\u0000" + norm(r.get("descricao")), r);
            }
        }
        String fk = fornChave(nota.get("fornecedor"));
        Set<Object> ja = new HashSet<>();
        if (!fk.isEmpty()) for (Row r : con.execute("SELECT DISTINCT item_id, fornecedor FROM estoque_entradas"))
            if (fornChave(r.get("fornecedor")).equals(fk)) ja.add(chaveId(r.get("item_id")));
        Map<Object, Map<String, Object>> porId = new LinkedHashMap<>();
        for (Map<String, Object> i : ativos) porId.put(chaveId(i.get("id")), i);
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> ln : F.lm(nota.get("itens"))) {
            Row r = Py.truthy(ln.get("codigo")) ? mapa.get(Py.s(ln.get("codigo")) + "\u0000") : null;
            if (r == null) r = mapa.get("\u0000" + norm(ln.get("descricao")));
            if (r != null && (r.get("item_id") == null || porId.containsKey(chaveId(r.get("item_id"))))) {
                double f = num(r.get("fator"));
                out.add(map("n", ln.get("n"), "acao", Py.truthy(r.get("item_id")) ? "item" : "fora", "item_id", r.get("item_id"),
                        "confianca", "aprendido", "fator", f != 0 ? f : 1.0, "candidatos", new ArrayList<>()));
                continue;
            }
            Set<String> tn = tokens(ln.get("descricao"));
            List<Object[]> cands = new ArrayList<>();
            for (Map<String, Object> i : ativos) {
                Object iid = chaveId(i.get("id"));
                Set<String> ti = tk.get(iid);
                double peso = 0;
                for (String t : ti) peso += idf.get(t);
                Set<String> comum = new LinkedHashSet<>(ti);
                comum.retainAll(tn);
                if (peso == 0 || comum.isEmpty() || (comum.size() < 2 && ti.size() > 1)) continue;
                double sc = 0;
                for (String t : comum) sc += idf.get(t);
                double s = sc / peso;
                for (String t : ti) if (!tn.contains(t) && critico(t)) {
                    s *= 0.6;
                    break;
                }
                double cu = num(ln.get("custo_unit")), cm = num(i.get("custo_medio"));
                if (cu > 0 && cm > 0) {
                    double rz = Math.max(cu, cm) / Math.min(cu, cm);
                    s += rz <= 1.35 ? 0.08 : (rz >= 4 ? -0.15 : 0);
                }
                if (ja.contains(iid)) s += 0.08;
                cands.add(new Object[]{round(Math.min(s, 1.0), 3), iid});
            }
            cands.sort((a, b) -> {
                int c = Double.compare((double) b[0], (double) a[0]);
                return c != 0 ? c : Py.s(porId.get(a[1]).get("nome")).compareTo(Py.s(porId.get(b[1]).get("nome")));
            });
            List<Object[]> top = cands.subList(0, Math.min(3, cands.size()));
            Object[] melhor = top.isEmpty() ? null : top.get(0);
            double folga = top.size() > 1 ? (double) melhor[0] - (double) top.get(1)[0] : 1.0;
            String conf = null;
            if (melhor != null && (double) melhor[0] >= 0.8 && folga >= 0.05 && tk.get(melhor[1]).size() >= 3) conf = "alta";
            else if (melhor != null && (double) melhor[0] >= 0.6) conf = "media";
            List<Map<String, Object>> cs = new ArrayList<>();
            for (Object[] c : top) cs.add(map("item_id", c[1], "nome", porId.get(c[1]).get("nome"), "pontos", c[0]));
            out.add(map("n", ln.get("n"), "acao", conf != null ? "item" : "indefinido", "item_id", conf != null ? melhor[1] : null,
                    "confianca", conf, "fator", 1.0, "candidatos", cs));
        }
        return out;
    }

    static int tamanho(Collection<?> c) {
        return c.size();
    }
}
