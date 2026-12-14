package br.com.lumeris.erp.estoque;

import static br.com.lumeris.erp.estoque.EstoqueBase.AJUSTE;
import static br.com.lumeris.erp.estoque.EstoqueBase.PERDAS;
import static br.com.lumeris.erp.estoque.EstoqueBase.PROJ_TABS;
import static br.com.lumeris.erp.estoque.EstoqueBase.norm;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.DbErro;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Bloco Estoque – destinos das requisições (estoque_destinos.py): conferir o destino (projeto ou centro), achar o projeto
 * pelo texto, destinos sem vínculo, vincular, cadastro de centros, centros especiais e a soma do material nos projetos.
 */
public final class EstoqueDestinos {
    private EstoqueDestinos() {}

    /** Destino conferido: (vinc_tab, vinc_ref, centro_id). */
    public record Destino(String tab, Long ref, Long centro) {}

    static final Pattern DIGITOS = Pattern.compile("[0-9]+");

    /** 'instalacao:12' | 'manutencao:3' | 'centro:2' | '' -> destino. */
    public static Destino destino(Conexao con, Object alvo0) {
        String alvo = Py.s(alvo0).strip();
        if (alvo.isEmpty()) return new Destino(null, null, null);
        int p = alvo.indexOf(':');
        String tipo = p >= 0 ? alvo.substring(0, p) : alvo, ref = p >= 0 ? alvo.substring(p + 1) : "";
        boolean digito = DIGITOS.matcher(ref).matches();
        if (PROJ_TABS.contains(tipo) && digito) {
            if (con.execute("SELECT 1 FROM " + tipo + " WHERE id=?", Long.parseLong(ref)).fetchone() == null) {
                throw new IllegalArgumentException("Projeto não encontrado.");
            }
            return new Destino(tipo, Long.parseLong(ref), null);
        }
        if (tipo.equals("centro") && digito) {
            if (con.execute("SELECT 1 FROM estoque_centros WHERE id=?", Long.parseLong(ref)).fetchone() == null) {
                throw new IllegalArgumentException("Centro de custo não encontrado.");
            }
            return new Destino(null, null, Long.parseLong(ref));
        }
        throw new IllegalArgumentException("Destino inválido.");
    }

    public static String rotuloDestino(Conexao con, Object vincTab, Object vincRef, Object centroId) {
        if (vincTab != null && PROJ_TABS.contains(vincTab)) {
            Row r = con.execute("SELECT id_projeto, cliente FROM " + vincTab + " WHERE id=?", vincRef).fetchone();
            return r != null ? (r.s("id_projeto") + " " + r.s("cliente")).strip() : null;
        }
        if (Py.truthy(centroId)) {
            Row r = con.execute("SELECT nome FROM estoque_centros WHERE id=?", centroId).fetchone();
            return r != null ? r.str("nome") : null;
        }
        return null;
    }

    public static long salvarCentro(Conexao con, Map<String, Object> d, Long cid) {
        String nome = Py.s(d.get("nome")).strip();
        if (nome.isEmpty()) throw new IllegalArgumentException("Informe o nome do centro de custo.");
        Object c = d.get("codigo_dre");
        Long cod = DIGITOS.matcher(Py.s(c)).matches() ? Long.valueOf(Py.s(c)) : null;
        if (cod != null && con.execute("SELECT 1 FROM plano_contas WHERE codigo=?", cod).fetchone() == null) {
            throw new IllegalArgumentException("Linha da DRE inválida.");
        }
        String emp = Py.normEmpresa(d.get("empresa"), "ILUMINAR");
        String repetido = "Já existe um centro com esse nome.";
        try {
            return Db.comTrava(() -> {
                if (con.execute("SELECT 1 FROM estoque_centros WHERE nome=? AND id<>?", nome, cid != null ? cid : 0L).fetchone() != null) {
                    throw new IllegalArgumentException(repetido);
                }
                long id;
                if (cid != null && cid != 0) {
                    con.execute("UPDATE estoque_centros SET nome=?, codigo_dre=?, empresa=?, ativo=? WHERE id=?",
                            nome, cod, emp, EstoqueBase.zeroFalso(d.get("ativo")) ? 0 : 1, cid);
                    id = cid;
                } else {
                    id = con.execute("INSERT INTO estoque_centros (nome, codigo_dre, empresa) VALUES (?,?,?)", nome, cod, emp).lastrowid;
                }
                con.commit();
                return id;
            });
        } catch (DbErro.Integridade e) {
            con.rollback();
            throw new IllegalArgumentException(repetido);
        }
    }

    // ------------------------------------------------------------------ vínculo com projetos
    public static final Set<String> PALAVRAS_VAZIAS = Set.of("MN", "IE", "IEV", "LE", "LEV", "IEP", "DE", "DA", "DO", "DOS", "DAS", "E", "TROCA",
            "PREVENTIVA", "INVERSOR", "PLACAS", "PLACA", "RETIRADA", "HIBRIDO", "CASA", "USINA", "AMPLIACAO", "SISTEMA", "COMPLETO", "MANUTENCAO",
            "REDE", "PAINEL", "GERAL", "CABOS", "SOLAR", "RECOLOCACAO", "REPOSICIONAMENTO", "ESCRITORIO", "LIMPEZA");
    private static final Pattern PALAVRA = Pattern.compile("[A-Z]{3,}");
    private static final Pattern REPETIDA = Pattern.compile("(.)\\1+");

    static Set<String> palavras(Object s) {
        Set<String> out = new HashSet<>();
        Matcher m = PALAVRA.matcher(norm(s));
        while (m.find()) {
            String w = m.group();
            if (!PALAVRAS_VAZIAS.contains(w)) out.add(REPETIDA.matcher(w).replaceAll("$1"));
        }
        return out;
    }

    public record Projeto(String tab, long id, Object idProjeto, Object cliente, EstoqueBase.ChaveId chave, Set<String> palavras) {}

    public static List<Projeto> projetos(Conexao con) {
        List<Projeto> out = new ArrayList<>();
        for (String t : PROJ_TABS) {
            for (Row r : con.execute("SELECT id, id_projeto, cliente FROM " + t)) {
                out.add(new Projeto(t, r.lng("id"), r.get("id_projeto"), r.get("cliente"), EstoqueBase.chaveId(r.get("id_projeto")),
                        palavras(Py.str(r.get("id_projeto")) + " " + Py.str(r.get("cliente")))));
            }
        }
        return out;
    }

    /** ID do projeto -> lista de projetos com esse ID. */
    static Map<EstoqueBase.ChaveId, List<Projeto>> indiceProjetos(Conexao con) {
        Map<EstoqueBase.ChaveId, List<Projeto>> idx = new HashMap<>();
        for (Projeto p : projetos(con)) if (p.chave() != null) idx.computeIfAbsent(p.chave(), k -> new ArrayList<>()).add(p);
        return idx;
    }

    private static final Pattern NUMERO = Pattern.compile("\\b0*(\\d{3,4})\\b");

    static String titulo(String s) {
        StringBuilder b = new StringBuilder();
        boolean ini = true;
        for (char c : s.toCharArray()) {
            b.append(ini ? Character.toUpperCase(c) : Character.toLowerCase(c));
            ini = !Character.isLetter(c);
        }
        return b.toString();
    }

    /** Projetos prováveis para um texto de destino (pontos por número e por palavras do cliente). */
    public static Map<String, Object> sugerir(Conexao con, Object texto, List<Projeto> projetos0) {
        List<Projeto> projetos = projetos0 != null ? projetos0 : projetos(con);
        EstoqueBase.ChaveId k = EstoqueBase.chaveId(texto);
        Set<String> pal = palavras(texto);
        Matcher mm = NUMERO.matcher(norm(texto));
        Long num = mm.find() ? Long.valueOf(mm.group(1)) : null;
        List<Map<String, Object>> cands = new ArrayList<>();
        for (Projeto p : projetos) {
            EstoqueBase.ChaveId pk = p.chave();
            int pts = 0;
            List<String> motivo = new ArrayList<>();
            if (pk != null && k != null && pk.numero() == k.numero() && pk.mes().equals(k.mes()) && pk.ano().equals(k.ano())) {
                pts += 70;
                motivo.add("mesmo nº, mês e ano" + (pk.prefixo().equals(k.prefixo()) ? "" : " (prefixo " + pk.prefixo() + ")"));
            } else if (pk != null && num != null && pk.numero() == num) {
                pts += 45;
                motivo.add("mesmo nº do projeto");
            }
            Set<String> comuns = new TreeSet<>(pal);
            comuns.retainAll(p.palavras());
            if (!comuns.isEmpty()) {
                pts += Math.min(50, 25 * comuns.size());
                motivo.add("nome: " + titulo(String.join(", ", comuns)));
            }
            if (pts >= 25) {
                cands.add(Py.map("destino", p.tab() + ":" + p.id(), "rotulo", (Py.s(p.idProjeto()) + " " + Py.s(p.cliente())).strip(),
                        "pontos", pts, "motivo", String.join(" · ", motivo)));
            }
        }
        cands.sort(Comparator.comparingInt(c -> -(Integer) c.get("pontos")));
        List<Map<String, Object>> top = new ArrayList<>(cands.subList(0, Math.min(4, cands.size())));
        boolean forte = !top.isEmpty() && (Integer) top.get(0).get("pontos") >= 70
                && (top.size() == 1 || (Integer) top.get(0).get("pontos") - (Integer) top.get(1).get("pontos") >= 25);
        return Py.map("candidatos", top, "forte", forte);
    }

    private static final Pattern EPI = Pattern.compile("\\bEPI\\b");

    static Long centroPorTexto(Conexao con, Object texto) {
        String n = norm(texto);
        for (Row c : con.execute("SELECT id, nome FROM estoque_centros WHERE ativo=1")) {
            String cn = norm(c.get("nome"));
            if (n.equals(cn) || (cn.equals("FERRAMENTAS") && n.contains("FERRAMENTA")) || (cn.equals("UNIFORME") && n.contains("UNIFORME"))
                    || (cn.equals("EPI") && EPI.matcher(n).find())) return c.lng("id");
        }
        return null;
    }

    /** Destino pelo texto livre: vínculo salvo > ID do projeto > nome do centro interno. */
    public static Destino resolver(Conexao con, Object texto, Map<EstoqueBase.ChaveId, List<Projeto>> idx0, Map<String, Map<String, Object>> mapa0) {
        Map<String, Map<String, Object>> mapa = mapa0;
        if (mapa == null) {
            mapa = new HashMap<>();
            for (Row r : con.execute("SELECT * FROM estoque_destinos")) mapa.put(r.str("chave"), r.dict());
        }
        Map<String, Object> m = mapa.get(norm(texto));
        if (m != null) return new Destino((String) m.get("vinc_tab"), EstoqueBase.idOuNulo(m.get("vinc_ref")), EstoqueBase.idOuNulo(m.get("centro_id")));
        EstoqueBase.ChaveId k = EstoqueBase.chaveId(texto);
        Map<EstoqueBase.ChaveId, List<Projeto>> idx = idx0 != null ? idx0 : indiceProjetos(con);
        List<Projeto> lista = k == null ? List.of() : idx.getOrDefault(k, List.of());
        if (lista.size() > 1) {
            Set<String> pal = palavras(texto);
            List<Projeto> comNome = new ArrayList<>();
            for (Projeto x : lista) {
                Set<String> i = new HashSet<>(x.palavras());
                i.retainAll(pal);
                if (!i.isEmpty()) comNome.add(x);
            }
            lista = comNome.size() == 1 ? comNome : List.of();
        }
        if (lista.size() == 1) return new Destino(lista.get(0).tab(), lista.get(0).id(), null);
        return new Destino(null, null, centroPorTexto(con, texto));
    }

    /** Textos de destino das requisições, agrupados, com o vínculo atual. */
    public static List<Map<String, Object>> destinos(Conexao con) {
        Map<String, Map<String, Object>> out = new LinkedHashMap<>();
        for (Row s : con.execute("SELECT destino_texto, vinc_tab, vinc_ref, centro_id, valor - COALESCE((SELECT SUM(d.qtd) FROM estoque_devolucoes d "
                + "WHERE d.saida_id=estoque_saidas.id), 0) * COALESCE(custo_unit, 0) AS valor FROM estoque_saidas WHERE codigo_dre IS NULL")) {
            String ch = norm(s.get("destino_texto"));
            if (ch.isEmpty()) ch = "(SEM DESTINO)";
            Map<String, Object> x = out.computeIfAbsent(ch, kk -> Py.map("chave", kk, "texto", Py.or(s.get("destino_texto"), "(sem destino)"), "qtd", 0L,
                    "valor", 0.0, "vinc_tab", s.get("vinc_tab"), "vinc_ref", s.get("vinc_ref"), "centro_id", s.get("centro_id")));
            x.put("qtd", (Long) x.get("qtd") + 1);
            x.put("valor", Py.round((Double) x.get("valor") + s.num("valor"), 2));
        }
        List<Map<String, Object>> lista = new ArrayList<>(out.values());
        List<Projeto> projetos = projetos(con);
        for (Map<String, Object> x : lista) {
            boolean vinc = Py.truthy(x.get("vinc_tab")) || Py.truthy(x.get("centro_id"));
            x.put("vinculado", vinc);
            x.put("sugestao", vinc ? null : sugerir(con, x.get("texto"), projetos));
            x.put("destino", Py.truthy(x.get("vinc_tab")) ? x.get("vinc_tab") + ":" + Py.str(x.get("vinc_ref"))
                    : Py.truthy(x.get("centro_id")) ? "centro:" + x.get("centro_id") : "");
            x.put("rotulo", rotuloDestino(con, x.get("vinc_tab"), x.get("vinc_ref"), x.get("centro_id")));
        }
        lista.sort(Comparator.<Map<String, Object>, Boolean>comparing(x -> (Boolean) x.get("vinculado")).thenComparing(x -> -(Double) x.get("valor")));
        return lista;
    }

    /** Liga um texto de destino a um projeto/centro (ou desliga), para todas as requisições com esse texto. */
    public static void vincularDestino(Conexao con, Object chave0, Object alvo) {
        Destino dd = destino(con, alvo);
        String chave = norm(chave0);
        List<Object> textos = new ArrayList<>();
        Set<Object> vistos = new LinkedHashSet<>();
        for (Row r : con.execute("SELECT DISTINCT destino_texto FROM estoque_saidas")) {
            if (norm(r.get("destino_texto")).equals(chave) && vistos.add(r.get("destino_texto"))) textos.add(r.get("destino_texto"));
        }
        Db.comTrava(() -> {
            con.execute("INSERT INTO estoque_destinos (chave, texto, vinc_tab, vinc_ref, centro_id) VALUES (?,?,?,?,?) "
                            + "ON CONFLICT(chave) DO UPDATE SET vinc_tab=excluded.vinc_tab, vinc_ref=excluded.vinc_ref, centro_id=excluded.centro_id",
                    chave, textos.isEmpty() ? chave : textos.get(0), dd.tab(), dd.ref(), dd.centro());
            // "destino_texto IS ?" do SQLite = IS NOT DISTINCT FROM no PostgreSQL (vale também para o texto vazio/None)
            for (Object t : textos) {
                con.execute("UPDATE estoque_saidas SET vinc_tab=?, vinc_ref=?, centro_id=? WHERE destino_texto IS NOT DISTINCT FROM CAST(? AS TEXT)",
                        dd.tab(), dd.ref(), dd.centro(), t);
            }
            con.commit();
        });
        sincronizarProjetos(con);
    }

    /** Campo Estoque (material) dos projetos = soma das requisições vinculadas a eles (ligado em Tabelas.sincronizarEstoque). */
    public static void sincronizarProjetos(Conexao con) {
        Map<String, Double> soma = new HashMap<>();
        for (Row r : con.execute("SELECT vinc_tab, vinc_ref, SUM(valor - COALESCE((SELECT SUM(d.qtd) FROM estoque_devolucoes d WHERE d.saida_id=s.id), 0) "
                + "* COALESCE(custo_unit, 0)) v FROM estoque_saidas s WHERE vinc_tab IS NOT NULL GROUP BY vinc_tab, vinc_ref")) {
            soma.put(r.str("vinc_tab") + ":" + Py.str(r.get("vinc_ref")), Py.round(r.num("v"), 2));
        }
        Db.comTrava(() -> {
            for (String t : PROJ_TABS) {
                for (Row r : con.execute("SELECT id, material, estoque_auto, estoque_manual FROM " + t).fetchall()) {
                    if (Long.valueOf(1).equals(r.get("estoque_manual"))) continue;
                    Double v = soma.get(t + ":" + r.lng("id"));
                    boolean auto = Long.valueOf(1).equals(r.get("estoque_auto"));
                    if (v != null) {
                        if (!auto || Math.abs(r.num("material") - v) > 0.004) {
                            con.execute("UPDATE " + t + " SET material=?, estoque_auto=1 WHERE id=?", v, r.get("id"));
                        }
                    } else if (auto && r.num("material") != 0) {
                        con.execute("UPDATE " + t + " SET material=0 WHERE id=?", r.get("id"));
                    }
                }
            }
            con.commit();
        });
    }

    static Long centroEspecial(Conexao con, String nome, Long codigoDre, boolean criar) {
        Row r = con.execute("SELECT id FROM estoque_centros WHERE nome=?", nome).fetchone();
        if (r != null) return r.lng("id");
        if (!criar) return null;
        return Db.comTrava(() -> {
            long cid = con.execute("INSERT INTO estoque_centros (nome, codigo_dre, empresa) VALUES (?,?,?)", nome, codigoDre, "ILUMINAR").lastrowid;
            con.commit();
            return cid;
        });
    }

    public static Long centroPerdas(Conexao con, boolean criar) {
        return centroEspecial(con, PERDAS, 50L, criar);
    }

    public static Long centroAjuste(Conexao con, boolean criar) {
        return centroEspecial(con, AJUSTE, null, criar);
    }

    /** Centros cujas saídas não são consumo: ajuste de contagem e perdas. */
    public static Set<Long> centrosForaConsumo(Conexao con) {
        Set<Long> out = new HashSet<>();
        Long a = centroAjuste(con, false), p = centroPerdas(con, false);
        if (a != null && a != 0) out.add(a);
        if (p != null && p != 0) out.add(p);
        return out;
    }
}
