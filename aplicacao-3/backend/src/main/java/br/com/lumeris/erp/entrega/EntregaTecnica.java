package br.com.lumeris.erp.entrega;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Config;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Json;
import br.com.lumeris.erp.base.Params;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.base.Trilha;
import br.com.lumeris.erp.doc.Pdf;
import br.com.lumeris.erp.estoque.LeitorXlsx;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.BiFunction;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

/**
 * Entrega técnica do projeto (entrega_tecnica.py): o documento que o cliente recebe ao final da obra. Mesmas regras de
 * segurança do Python (C3 fotos só da pasta da entrega com nome gerado; M4 pasta do Drive escolhida e conferida; C2 o
 * operador só vê fotos e a planilha de solicitação; M2 contato só pelo financeiro; B2 sem caminho de disco; M3 gerar é POST).
 */
public final class EntregaTecnica {
    private EntregaTecnica() {}

    /** tab -> {coluna do código, coluna da conclusão} */
    public static final Map<String, String[]> TABS = new LinkedHashMap<>();

    static {
        TABS.put("instalacao", new String[]{"id_projeto", "data_conclusao"});
        TABS.put("manutencao", new String[]{"id_projeto", "data_conclusao"});
    }

    static final Set<String> EXT_FOTO = Set.of(".jpg", ".jpeg", ".png", ".webp");
    static final Set<String> EXT_PDF = Set.of(".pdf");
    static final Set<String> EXT_PLANILHA = Set.of(".xlsx", ".xlsm");
    static final Pattern NOME_FOTO = Pattern.compile("[0-9a-f]{12}\\.jpg");
    static final int MAX_ARQUIVOS = 400;
    static final long MAX_ARQUIVO_BYTES = 25L * 1024 * 1024;
    public static final double HSP_SOROCABA = 4.7;
    public static final double PR = 0.80;

    static final String[][] SECOES_PADRAO = {
            {"padrao", "Padrão de entrada",
                    "O padrão de entrada da unidade consumidora foi adequado conforme os requisitos técnicos e as normas vigentes da "
                            + "concessionária, garantindo a conformidade para a conexão do sistema de geração."},
            {"quadro", "Quadro elétrico e proteções",
                    "O quadro elétrico do sistema fotovoltaico protege, controla e distribui a energia gerada, garantindo a segurança e o "
                            + "funcionamento adequado da instalação. Ele foi instalado em local de fácil acesso, facilitando a operação, a inspeção "
                            + "e a manutenção."},
            {"inversor", "Inversor",
                    "O inversor converte a corrente contínua gerada pelos módulos fotovoltaicos em corrente alternada, permitindo o uso "
                            + "da energia na instalação elétrica com segurança e eficiência."},
            {"paineis", "Painéis fotovoltaicos",
                    "Os módulos fotovoltaicos foram fixados com estrutura adequada ao telhado, com a orientação e a inclinação que "
                            + "aproveitam melhor a luz do sol ao longo do ano."},
            {"monitoramento", "Aplicativo de monitoramento",
                    "O desempenho e a geração de energia podem ser acompanhados em tempo real pelo aplicativo do fabricante, no "
                            + "celular. Os dados da geração ficam guardados na nuvem."},
            {"identificacao", "Identificação da geração",
                    "Foi feita a sinalização de autogeração de energia no padrão de entrada, conforme a concessionária, indicando a "
                            + "existência de um sistema de geração distribuída e contribuindo para a segurança de quem opera e faz manutenção."},
            {"fatura", "Como ler a sua fatura",
                    "Na fatura da concessionária aparecem a energia injetada na rede pelo seu sistema e o saldo de créditos acumulado. "
                            + "Os créditos são usados automaticamente para abater o consumo nos meses seguintes."},
    };
    static final String CONCLUSAO_PADRAO = "Sistema instalado, testado e operando, com os dados da geração sendo enviados para a nuvem pelo "
            + "aplicativo informado.";
    static final List<String> RECOMENDACOES_PADRAO = List.of(
            "Fazer a limpeza dos módulos e a manutenção preventiva a cada 6 meses.",
            "Acompanhar a geração pelo aplicativo e nos chamar se notar queda ou alerta.",
            "Não abrir o quadro elétrico nem mexer nas conexões: fale com a nossa equipe.");
    static final String[][] GARANTIAS_PADRAO = {
            {"Módulos fotovoltaicos (produto)", "12 anos"}, {"Módulos fotovoltaicos (desempenho)", "25 anos"}, {"Inversor", "10 anos"},
            {"Estrutura de fixação", "10 anos"}, {"Instalação (mão de obra)", "1 ano"}};
    public static final List<String> CHECKLIST_MANUTENCAO = List.of("Limpeza dos módulos fotovoltaicos", "Inspeção de conectores, cabos e fixações",
            "Reaperto de bornes e verificação do quadro de proteção", "Conferência do inversor e do monitoramento",
            "Comparação da geração com o esperado");
    static final List<String> CAMPOS_CONTATO = List.of("telefone", "email", "whatsapp", "site", "instagram");

    // ------------------------------------------------------------------ ganchos de outros blocos
    /** fiscal_cadastros.empresa_cfg(con, emp) (Fiscal). Padrão: {"empresa": emp} + o JSON de fiscal_empresas. */
    public static volatile BiFunction<Conexao, String, Map<String, Object>> empresaCfg = (con, emp) -> {
        Map<String, Object> base = Py.map("empresa", emp);
        Row r = con.execute("SELECT dados FROM fiscal_empresas WHERE empresa=?", emp).fetchone();
        if (r != null) base.putAll(Json.mapa(r.get("dados"), "{}"));
        return base;
    };

    public interface MoverVideos {
        void mover(Conexao con, String tab, long ref);
    }

    /** campo_app.mover_videos (app de campo). Padrão: não faz nada. */
    public static volatile MoverVideos moverVideos = (con, tab, ref) -> {};

    public interface FotosNovas {
        List<Map<String, Object>> desde(Conexao con, String tab, long ref, String desde);
    }

    /** campo_app.fotos_novas_desde (app de campo). Padrão: a mesma consulta do Python (só leitura). */
    public static volatile FotosNovas fotosNovasDesde = (con, tab, ref, desde) -> Row.dicts(con.execute(
            "SELECT secao, arquivo FROM campo_recebidos WHERE tab=? AND ref=? AND tipo='foto' AND destino='entrega' AND recebido_em>=?",
            tab, ref, desde == null ? "" : desde).fetchall());

    /** campo_app._ACORDAR.set() (app de campo). Padrão: não faz nada. */
    public static volatile Runnable acordarCampo = () -> {};

    // ------------------------------------------------------------------ ajudantes
    static boolean financeiro(String papel) {
        return "admin".equals(papel) || "master".equals(papel) || "financeiro".equals(papel);
    }

    static String txt(Object v, int n) {
        String s = Py.truthy(v) ? Py.str(v) : "";
        int cp = s.codePointCount(0, s.length());
        return cp <= n ? s : s.substring(0, s.offsetByCodePoints(0, n));
    }

    static String txt(Object v) {
        return txt(v, 4000);
    }

    static String titulo(String s) {
        StringBuilder b = new StringBuilder();
        boolean ini = true;
        for (char c : s.toCharArray()) {
            b.append(ini ? Character.toUpperCase(c) : Character.toLowerCase(c));
            ini = !Character.isLetter(c);
        }
        return b.toString();
    }

    static String agoraIso() {
        return LocalDateTime.now().withNano(0).toString();
    }

    static String ext(String nome) {
        String n = Path.of(nome).getFileName() == null ? "" : Path.of(nome).getFileName().toString();
        int k = n.lastIndexOf('.');
        return k > 0 ? n.substring(k).toLowerCase() : "";
    }

    // ------------------------------------------------------------------ projeto
    public static Map<String, Object> projeto(Conexao con, String tab, long ref) {
        if (!TABS.containsKey(tab)) throw new IllegalArgumentException("Entrega técnica só para projetos de instalação ou manutenção.");
        Row r = con.execute("SELECT * FROM " + tab + " WHERE id=?", ref).fetchone();
        if (r == null) throw new IllegalArgumentException("Projeto não encontrado.");
        String[] k = TABS.get(tab);
        return Py.map("tab", tab, "ref", ref, "codigo", Py.s(r.get(k[0])).strip(), "cliente", Py.s(r.get("cliente")).strip(),
                "empresa", Py.s(Py.or(r.get("empresa"), "LUMERIS")).toUpperCase(), "conclusao", Py.or(Py.or(col(r, k[1]), col(r, "data")), col(r, "inicio")),
                "modulos", col(r, "modulos"));
    }

    /** r.get(k) do dicionário do Python: coluna que a tabela não tem = None. */
    static Object col(Row r, String k) {
        return r.tem(k) ? r.get(k) : null;
    }

    static String codigoNum(String codigo) {
        Matcher m = Pattern.compile("\\d{2,4}-\\d{2}-\\d{2,4}").matcher(codigo == null ? "" : codigo);
        return m.find() ? m.group() : "";
    }

    // ------------------------------------------------------------------ pasta do projeto no Drive
    static Path base() {
        String pp = System.getenv("LUMERIS_PASTA_PROJETOS");
        Path b;
        if (pp != null && !pp.isEmpty()) {
            b = Path.of(pp);
        } else if (!Py.s(System.getenv("LUMERIS_BACKUP")).isEmpty() || !Py.s(System.getenv("LUMERIS_DB")).isEmpty()) {
            return null;
        } else {
            Object x = Config.settings().get("pasta_projetos");
            b = Py.truthy(x) ? Path.of(Py.str(x)) : null;
        }
        return b != null && Files.isDirectory(b) ? b : null;
    }

    static Path real(Path p) {
        try {
            return p.toRealPath();
        } catch (IOException e) {
            return p.toAbsolutePath().normalize();
        }
    }

    static boolean dentro(Path base, Path alvo) {
        return real(alvo).startsWith(real(base));
    }

    public static Path pastaProjeto(Object rel) {
        Path base = base();
        if (base == null || !Py.truthy(rel)) return null;
        Path p = base.resolve(Py.str(rel));
        return Files.isDirectory(p) && dentro(base, p) && !real(p).equals(real(base)) ? p : null;
    }

    static List<Path> ordenados(Stream<Path> s) {
        List<Path> l = new ArrayList<>(s.toList());
        l.sort(Comparator.comparing(x -> x.toString().toLowerCase()));
        return l;
    }

    static String relativo(Path base, Path p) {
        return base.relativize(p).toString().replace("\\", "/");
    }

    public static List<Map<String, Object>> sugestoesPastas(Conexao con, String tab, long ref, String busca, String papel) {
        Path base = base();
        if (base == null) return new ArrayList<>();
        String cod = codigoNum((String) projeto(con, tab, ref).get("codigo"));
        String termo = financeiro(papel) ? Py.s(busca).strip().toLowerCase() : "";
        List<Map<String, Object>> out = new ArrayList<>();
        List<Path> nivel1;
        try (Stream<Path> s = Files.list(base)) {
            nivel1 = ordenados(s);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        for (Path d1 : nivel1) {
            if (!Files.isDirectory(d1)) continue;
            List<Path> cands = new ArrayList<>();
            cands.add(d1);
            try (Stream<Path> s = Files.list(d1)) {
                for (Path d : ordenados(s)) if (Files.isDirectory(d)) cands.add(d);
            } catch (IOException e) {
                // pasta sem acesso
            }
            for (Path d : cands) {
                String nome = d.getFileName().toString();
                if ((!cod.isEmpty() && nome.contains(cod)) || (!termo.isEmpty() && termo.length() >= 3 && nome.toLowerCase().contains(termo))) {
                    out.add(Py.map("pasta", relativo(base, d), "nome", nome, "grupo", !d.equals(d1) ? d1.getFileName().toString() : ""));
                }
                if (out.size() >= 30) return out;
            }
        }
        return out;
    }

    public static Map<String, Object> escolherPasta(Conexao con, String tab, long ref, Object rel, String papel) {
        if (rel == null || "".equals(rel)) {
            gravarCampo(con, tab, ref, "pasta", null);
            return obter(con, tab, ref, papel);
        }
        Path p = pastaProjeto(rel);
        if (p == null) throw new IllegalArgumentException("Pasta não encontrada dentro da pasta de projetos do Drive.");
        if (!financeiro(papel)) {
            Set<Object> sug = new HashSet<>();
            for (Map<String, Object> x : sugestoesPastas(con, tab, ref, "", papel)) sug.add(x.get("pasta"));
            if (!sug.contains(rel)) throw new IllegalArgumentException("Escolha uma das pastas sugeridas para este projeto.");
        }
        gravarCampo(con, tab, ref, "pasta", relativo(base(), p));
        try {
            moverVideos.mover(con, tab, ref);
        } catch (RuntimeException e) {
            e.printStackTrace();
        }
        return obter(con, tab, ref, papel);
    }

    public static void gravarCampo(Conexao con, String tab, long ref, String campo, Object valor) {
        projeto(con, tab, ref);
        Row r = con.execute("SELECT dados FROM entregas_tecnicas WHERE vinc_tab=? AND vinc_ref=?", tab, ref).fetchone();
        Map<String, Object> dados = r != null && Py.truthy(r.get("dados")) ? Py.asMap(Json.lerEstrito(r.str("dados"))) : new LinkedHashMap<>();
        dados.put(campo, valor);
        String agora = agoraIso();
        Db.comTrava(() -> {
            con.execute("INSERT INTO entregas_tecnicas (vinc_tab, vinc_ref, dados, atualizado_em) VALUES (?,?,?,?) "
                    + "ON CONFLICT(vinc_tab, vinc_ref) DO UPDATE SET dados=excluded.dados, atualizado_em=excluded.atualizado_em", tab, ref, Json.dumps(dados), agora);
            con.commit();
        });
    }

    static boolean permitido(String rel, String papel) {
        String e = ext(rel);
        if (EXT_FOTO.contains(e)) return true;
        if (!financeiro(papel)) return EXT_PLANILHA.contains(e) && Path.of(rel).getFileName().toString().toLowerCase().contains("solicita");
        return EXT_PDF.contains(e) || EXT_PLANILHA.contains(e);
    }

    static Map<String, Object> arquivosPasta(Path pasta, String papel) {
        List<Object> fotos = new ArrayList<>(), pdfs = new ArrayList<>(), planilhas = new ArrayList<>();
        Map<String, Object> out = Py.map("fotos", fotos, "pdfs", pdfs, "planilhas", planilhas);
        if (pasta == null) return out;
        List<Path> todos;
        try (Stream<Path> s = Files.walk(pasta)) {
            todos = ordenados(s.filter(x -> !x.equals(pasta)));
        } catch (IOException | UncheckedIOException e) {
            return out;
        }
        int n = 0;
        for (Path f : todos) {
            if (n >= MAX_ARQUIVOS) break;
            if (!Files.isRegularFile(f) || f.getFileName().toString().startsWith(".") || !dentro(pasta, f)) continue;
            String rel = relativo(pasta, f);
            if (!permitido(rel, papel)) continue;
            String e = ext(rel);
            (EXT_FOTO.contains(e) ? fotos : EXT_PDF.contains(e) ? pdfs : planilhas).add(rel);
            n++;
        }
        return out;
    }

    public static Path arquivoDaPasta(Conexao con, String tab, long ref, Object rel0, String papel) {
        Path pasta = pastaProjeto(dados(con, tab, ref).get("pasta"));
        if (pasta == null) throw new IllegalArgumentException("Escolha a pasta do projeto no Drive primeiro.");
        String rel = Py.s(rel0).replace("\\", "/");
        boolean pontos = Arrays.asList(rel.split("/")).contains("..");
        if (rel.isEmpty() || rel.startsWith("/") || pontos || !permitido(rel, papel)) throw new IllegalArgumentException("Arquivo não permitido.");
        Path f = pasta.resolve(rel);
        if (!Files.isRegularFile(f) || !dentro(pasta, f)) throw new IllegalArgumentException("Arquivo não encontrado na pasta do projeto.");
        try {
            if (Files.size(f) > MAX_ARQUIVO_BYTES) throw new IllegalArgumentException("Arquivo grande demais.");
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        return f;
    }

    // ------------------------------------------------------------------ lista (também do operador)
    public static List<Map<String, Object>> listaProjetos(Conexao con) {
        Map<String, Map<String, Object>> feitas = new HashMap<>();
        for (Row r : con.execute("SELECT vinc_tab, vinc_ref, gerado_em, atualizado_em FROM entregas_tecnicas")) feitas.put(r.str("vinc_tab") + ":" + r.get("vinc_ref"), r.dict());
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map.Entry<String, String[]> t : TABS.entrySet()) {
            String tab = t.getKey(), kCod = t.getValue()[0], kConc = t.getValue()[1];
            String cols = "id, " + kCod + ", cliente, empresa, " + kConc + (tab.equals("instalacao") ? ", status_projeto" : "");
            for (Row r : con.execute("SELECT " + cols + " FROM " + tab + " ORDER BY id DESC")) {
                Map<String, Object> e = feitas.getOrDefault(tab + ":" + r.get("id"), new LinkedHashMap<>());
                String concl = Py.truthy(r.get(kConc)) ? "CONCLUÍDA" : "EM ANDAMENTO";
                Object obra = tab.equals("instalacao") ? Py.or(r.get("status_projeto"), concl) : concl;
                out.add(Py.map("tab", tab, "id", r.get("id"), "tipo", tab.equals("instalacao") ? "Instalação" : "Manutenção",
                        "codigo", Py.s(r.get(kCod)).strip(), "cliente", Py.s(r.get("cliente")).strip(), "empresa", Py.s(r.get("empresa")).toUpperCase(),
                        "conclusao", r.get(kConc), "obra", obra,
                        "entrega", Py.truthy(e.get("gerado_em")) ? "gerada" : (!e.isEmpty() ? "em preenchimento" : ""), "gerado_em", e.get("gerado_em")));
            }
        }
        return out;
    }

    // ------------------------------------------------------------------ dados salvos
    public static Path dir(String tab, long ref) {
        if (!TABS.containsKey(tab)) throw new IllegalArgumentException("Projeto inválido.");
        Path p = Config.pastaDados().resolve("entregas").resolve(tab + "_" + ref);
        try {
            Files.createDirectories(p);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        return p;
    }

    static Map<String, Object> padrao(Map<String, Object> p) {
        List<Object> secoes = new ArrayList<>();
        for (String[] s : SECOES_PADRAO) secoes.add(Py.map("chave", s[0], "titulo", s[1], "texto", s[2], "fotos", new ArrayList<>(), "extra", new LinkedHashMap<>()));
        List<Object> gar = new ArrayList<>();
        for (String[] g : GARANTIAS_PADRAO) gar.add(Py.map("item", g[0], "prazo", g[1], "serie", ""));
        String data = Py.truthy(p.get("conclusao")) ? Py.str(p.get("conclusao")) : LocalDate.now().toString();
        return Py.map("resumo", Py.map("placas", "", "potencia_modulo", "", "modulo", "", "inversor", "", "geracao_mensal", "", "tarifa", 0.95),
                "secoes", secoes, "materiais_extra", new ArrayList<>(), "materiais_ocultos", new ArrayList<>(), "nfs_anexas", new ArrayList<>(),
                "nfs_ocultas", new ArrayList<>(), "conclusao", CONCLUSAO_PADRAO, "recomendacoes", new ArrayList<>(RECOMENDACOES_PADRAO),
                "data", data.substring(0, Math.min(10, data.length())), "engenheiro", "", "crea", "", "assinatura", "",
                "manutencao_meses", 6L, "pasta", null, "aceite", null, "garantias", gar);
    }

    public static Map<String, Object> dados(Conexao con, String tab, long ref) {
        Map<String, Object> p = projeto(con, tab, ref);
        Row r = con.execute("SELECT dados FROM entregas_tecnicas WHERE vinc_tab=? AND vinc_ref=?", tab, ref).fetchone();
        Map<String, Object> out = padrao(p);
        if (r != null && Py.truthy(r.get("dados"))) out.putAll(Py.asMap(Json.lerEstrito(r.str("dados"))));
        return out;
    }

    public static Map<String, Object> obter(Conexao con, String tab, long ref, String papel) {
        Map<String, Object> p = projeto(con, tab, ref);
        Row r = con.execute("SELECT gerado_em FROM entregas_tecnicas WHERE vinc_tab=? AND vinc_ref=?", tab, ref).fetchone();
        Map<String, Object> dados = dados(con, tab, ref);
        Path pasta = pastaProjeto(dados.get("pasta"));
        return Py.map("projeto", p, "dados", dados, "gerado_em", r != null ? r.get("gerado_em") : null, "tem_pdf", pdfLocal(tab, ref, "pdf") != null,
                "tem_ppt", pdfLocal(tab, ref, "pptx") != null, "materiais_estoque", materiaisEstoque(con, tab, ref), "notas", notasProjeto(con, tab, ref),
                "pasta", pasta != null ? pasta.getFileName().toString() : null, "drive", base() != null, "arquivos", arquivosPasta(pasta, papel),
                "contato", contato(con, (String) p.get("empresa")), "pode_contato", financeiro(papel),
                "estimativa", Py.map("hsp", HSP_SOROCABA, "pr", PR), "checklist", CHECKLIST_MANUTENCAO,
                "carregado_em", Py.agoraTxt(), "campo", campo(con, tab, ref));
    }

    static Map<String, Object> campo(Conexao con, String tab, long ref) {
        try {
            List<Map<String, Object>> vids = Row.dicts(con.execute("SELECT arquivo, destino, pessoa, tirado_em FROM campo_recebidos WHERE tab=? AND ref=? "
                    + "AND tipo='video' ORDER BY recebido_em", tab, ref).fetchall());
            Object fotos = con.execute("SELECT COUNT(*) FROM campo_recebidos WHERE tab=? AND ref=? AND tipo='foto'", tab, ref).escalar();
            Row av = con.execute("SELECT pessoa, obs, em FROM campo_avisos WHERE tab=? AND ref=? ORDER BY em DESC LIMIT 1", tab, ref).fetchone();
            return Py.map("fotos", fotos, "videos", vids, "aviso", av != null ? av.dict() : null);
        } catch (RuntimeException e) {
            return new LinkedHashMap<>();
        }
    }

    static String fotoOk(Object nome) {
        return nome instanceof String s && NOME_FOTO.matcher(s).matches() ? s : null;
    }

    static List<Object> fatia(Object lista, int n) {
        List<Object> l = Py.asList(lista);
        return l.subList(0, Math.min(n, l.size()));
    }

    static Map<String, Object> limpar(Map<String, Object> d) {
        Map<String, Object> r = Py.asMap(d.get("resumo"));
        Map<String, Object> res = new LinkedHashMap<>();
        for (String k : List.of("placas", "potencia_modulo", "modulo", "inversor", "geracao_mensal", "tarifa")) res.put(k, txt(r.get(k), 200));
        Map<String, Object> out = Py.map("resumo", res);
        List<Object> secoes = new ArrayList<>();
        for (Object o : fatia(d.get("secoes"), 30)) {
            Map<String, Object> s = Py.asMap(o);
            List<Object> fotos = new ArrayList<>();
            for (Object fo : fatia(s.get("fotos"), 40)) {
                Map<String, Object> f = Py.asMap(fo);
                String a = fotoOk(f.get("arquivo"));
                if (a != null) fotos.add(Py.map("arquivo", a, "legenda", txt(f.get("legenda"), 160)));
            }
            Map<String, Object> ex = Py.asMap(s.get("extra"));
            Map<String, Object> exl = new LinkedHashMap<>();
            for (String k : List.of("app", "acesso")) if (Py.truthy(ex.get(k))) exl.put(k, txt(ex.get(k), 200));
            secoes.add(Py.map("chave", txt(s.get("chave"), 30), "titulo", txt(s.get("titulo"), 120), "texto", txt(s.get("texto")),
                    "oculta", Py.truthy(s.get("oculta")), "fotos", fotos, "extra", exl));
        }
        out.put("secoes", secoes);
        List<Object> me = new ArrayList<>();
        for (Object o : fatia(d.get("materiais_extra"), 300)) {
            Map<String, Object> m = Py.asMap(o);
            me.add(Py.map("nome", txt(m.get("nome"), 200), "qtd", Py.num(m.get("qtd")), "un", txt(m.get("un"), 12)));
        }
        out.put("materiais_extra", me);
        List<Object> mo = new ArrayList<>(), no = new ArrayList<>(), na = new ArrayList<>(), rec = new ArrayList<>(), gar = new ArrayList<>();
        for (Object x : fatia(d.get("materiais_ocultos"), 500)) mo.add(txt(x, 20));
        out.put("materiais_ocultos", mo);
        for (Object x : fatia(d.get("nfs_ocultas"), 200)) no.add(txt(x, 20));
        out.put("nfs_ocultas", no);
        for (Object o : fatia(d.get("nfs_anexas"), 20)) {
            Map<String, Object> a = Py.asMap(o);
            List<Object> pgs = new ArrayList<>();
            for (Object x : fatia(a.get("paginas"), 10)) if (fotoOk(x) != null) pgs.add(x);
            na.add(Py.map("titulo", txt(a.get("titulo"), 120), "paginas", pgs));
        }
        out.put("nfs_anexas", na);
        out.put("conclusao", txt(d.get("conclusao")));
        for (Object x : fatia(d.get("recomendacoes"), 10)) rec.add(txt(x, 400));
        out.put("recomendacoes", rec);
        out.put("data", txt(d.get("data"), 10));
        out.put("engenheiro", txt(d.get("engenheiro"), 120));
        out.put("crea", txt(d.get("crea"), 40));
        String ass = fotoOk(d.get("assinatura"));
        out.put("assinatura", ass != null ? ass : "");
        long mm = (long) Py.num(d.get("manutencao_meses"));
        out.put("manutencao_meses", Py.num(d.get("manutencao_meses")) != 0 ? mm : 6L);
        for (Object o : fatia(d.get("garantias"), 20)) {
            Map<String, Object> g = Py.asMap(o);
            if (Py.s(g.get("item")).strip().isEmpty()) continue;
            gar.add(Py.map("item", txt(g.get("item"), 120), "prazo", txt(g.get("prazo"), 40), "serie", txt(g.get("serie"), 400)));
        }
        out.put("garantias", gar);
        return out;
    }

    public static Map<String, Object> salvar(Conexao con, String tab, long ref, Map<String, Object> dados0, String papel, Object carregadoEm) {
        Map<String, Object> atual = dados(con, tab, ref);
        Map<String, Object> novo = limpar(dados0 != null ? dados0 : new LinkedHashMap<>());
        novo.put("pasta", atual.get("pasta"));
        novo.put("aceite", atual.get("aceite"));
        if (Py.truthy(carregadoEm)) {
            Set<Object> ja = new HashSet<>();
            List<Object> secoes = Py.asList(novo.get("secoes"));
            for (Object s : secoes) for (Object f : Py.asList(Py.asMap(s).get("fotos"))) ja.add(Py.asMap(f).get("arquivo"));
            String c = Py.str(carregadoEm);
            for (Map<String, Object> f : fotosNovasDesde.desde(con, tab, ref, c.substring(0, Math.min(19, c.length())))) {
                if (ja.contains(f.get("arquivo"))) continue;
                Map<String, Object> s = null;
                for (Object x : secoes) if (java.util.Objects.equals(Py.asMap(x).get("chave"), f.get("secao"))) {
                    s = Py.asMap(x);
                    break;
                }
                if (s == null) {
                    Map<String, Object> velha = null;
                    for (Object x : Py.asList(atual.get("secoes"))) if (java.util.Objects.equals(Py.asMap(x).get("chave"), f.get("secao"))) {
                        velha = Py.asMap(x);
                        break;
                    }
                    s = velha != null ? new LinkedHashMap<>(velha) : Py.map("chave", f.get("secao"), "titulo", f.get("secao"), "texto", "", "extra", new LinkedHashMap<>());
                    s.put("fotos", new ArrayList<>());
                    secoes.add(s);
                }
                Py.asList(s.get("fotos")).add(Py.map("arquivo", f.get("arquivo"), "legenda", ""));
            }
        }
        String agora = agoraIso();
        Db.comTrava(() -> {
            con.execute("INSERT INTO entregas_tecnicas (vinc_tab, vinc_ref, dados, atualizado_em) VALUES (?,?,?,?) "
                    + "ON CONFLICT(vinc_tab, vinc_ref) DO UPDATE SET dados=excluded.dados, atualizado_em=excluded.atualizado_em", tab, ref, Json.dumps(novo), agora);
            con.commit();
        });
        return obter(con, tab, ref, papel);
    }

    public static String guardarFoto(Conexao con, String tab, long ref, Object b640) {
        projeto(con, tab, ref);
        String b64 = Py.s(b640);
        int k = b64.indexOf(',');
        byte[] dados = Base64.getMimeDecoder().decode(k >= 0 ? b64.substring(k + 1) : b64);
        if (dados.length < 3 || (dados[0] & 255) != 0xFF || (dados[1] & 255) != 0xD8 || (dados[2] & 255) != 0xFF) {
            throw new IllegalArgumentException("A foto precisa chegar em JPEG.");
        }
        if (dados.length > 12 * 1024 * 1024) throw new IllegalArgumentException("Foto grande demais.");
        String nome = UUID.randomUUID().toString().replace("-", "").substring(0, 12) + ".jpg";
        try {
            Files.write(dir(tab, ref).resolve(nome), dados);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        return nome;
    }

    public static Path caminhoFoto(String tab, long ref, Object nome) {
        if (fotoOk(nome) == null) throw new IllegalArgumentException("Foto inválida.");
        Path f = dir(tab, ref).resolve((String) nome);
        if (!Files.isRegularFile(f)) throw new IllegalArgumentException("Foto não encontrada.");
        return f;
    }

    // ------------------------------------------------------------------ o que o sistema junta sozinho
    public static List<Map<String, Object>> materiaisEstoque(Conexao con, String tab, long ref) {
        List<Map<String, Object>> out = new ArrayList<>();
        // corrigido: o Python somava as retiradas sem descontar as devoluções
        for (Row r : con.execute("SELECT i.id, i.nome, SUM(s.qtd - COALESCE((SELECT SUM(d.qtd) FROM estoque_devolucoes d WHERE d.saida_id=s.id), 0)) q "
                + "FROM estoque_saidas s JOIN estoque_itens i ON i.id=s.item_id "
                + "WHERE s.vinc_tab=? AND s.vinc_ref=? GROUP BY i.id, i.nome ORDER BY i.nome", tab, ref)) {
            if (Py.num(r.get("q")) > 0) out.add(Py.map("item_id", r.get("id"), "nome", r.get("nome"), "qtd", Py.round(Py.num(r.get("q")), 3), "un", ""));
        }
        return out;
    }

    public static List<Map<String, Object>> notasProjeto(Conexao con, String tab, long ref) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (Row r : con.execute("SELECT id, empresa, tipo, numero, xml_path FROM fiscal_notas "
                + "WHERE vinc_tab=? AND vinc_ref=? AND status IN ('autorizada','emitida_fora') ORDER BY id", tab, ref)) {
            boolean tem = Py.truthy(r.get("xml_path")) && Files.exists(Path.of(r.str("xml_path")));
            out.add(Py.map("id", r.get("id"), "tipo", r.get("tipo"), "tem_xml", tem,
                    "rotulo", ("NFE".equals(r.get("tipo")) ? "NF-e" : "NFS-e") + " nº " + Py.str(r.get("numero")) + " · " + titulo(Py.s(r.get("empresa")))));
        }
        return out;
    }

    public static Map<String, Object> contato(Conexao con, String emp) {
        Map<String, Object> cfg = empresaCfg.apply(con, emp);
        Map<String, Object> prm = Params.get(con);
        return Py.map("empresa", emp, "nome", Py.or(Py.or(cfg.get("fantasia"), cfg.get("razao")), titulo(emp)),
                "telefone", Py.or(Py.or(prm.get("entrega_telefone_" + emp), cfg.get("telefone")), ""),
                "email", Py.or(prm.get("entrega_email_" + emp), ""), "whatsapp", Py.or(prm.get("entrega_whatsapp_" + emp), ""),
                "site", Py.or(prm.get("entrega_site_" + emp), ""), "instagram", Py.or(prm.get("entrega_instagram_" + emp), ""));
    }

    public static Map<String, Object> salvarContato(Conexao con, String emp0, Map<String, Object> d, String papel) {
        if (!financeiro(papel)) throw new SecurityException("O contato impresso para o cliente só é alterado pelo financeiro.");
        String emp = Py.s(emp0).toUpperCase();
        if (!Arrays.asList(Py.EMPRESAS).contains(emp)) throw new IllegalArgumentException("Empresa inválida.");
        Map<String, Object> v = new LinkedHashMap<>();
        for (String k : CAMPOS_CONTATO) if (d.containsKey(k)) v.put("entrega_" + k + "_" + emp, txt(d.get(k), 120).strip());
        Params.set(con, v);
        return contato(con, emp);
    }

    // ------------------------------------------------------------------ planilha "Solicitação de materiais"
    static final Pattern RE_PLACAS = Pattern.compile("PLACAS?\\s*:\\s*(\\d{3})");
    static final Pattern RE_QTD = Pattern.compile("QN?TD\\s*:\\s*(\\d+)");
    static final Pattern RE_INV = Pattern.compile("INVERSOR\\s*:\\s*([^|]+?)(?:\\s{2,}|POT|$)");

    public static Map<String, Object> lerPlanilhaMateriais(Path caminho) {
        LeitorXlsx wb = LeitorXlsx.ler(caminho);
        List<Map<String, Object>> itens = new ArrayList<>();
        Map<String, Object> resumo = new LinkedHashMap<>();
        for (List<List<Object>> ws : wb.abas.values()) {
            int[] cab = null; // nome, qtd, modelo (-1 = sem)
            for (List<Object> row : ws) {
                List<String> cel = new ArrayList<>();
                for (Object v : row) cel.add(v == null ? "" : Py.str(v).strip());
                String txt = String.join(" ", cel).toUpperCase();
                Matcher m = RE_PLACAS.matcher(txt);
                if (m.find()) resumo.put("potencia_modulo", Long.parseLong(m.group(1)));
                m = RE_QTD.matcher(txt);
                if (m.find() && txt.contains("PLACA")) resumo.put("placas", Long.parseLong(m.group(1)));
                List<String> naoVazias = new ArrayList<>();
                for (String c : cel) if (!c.isEmpty()) naoVazias.add(c);
                m = RE_INV.matcher(String.join(" ", naoVazias));
                if (m.find() && txt.contains("INVERSOR") && !Py.truthy(resumo.get("inversor"))) resumo.put("inversor", m.group(1).replaceAll("^[ \\-]+|[ \\-]+$", ""));
                if (cab == null) {
                    List<String> low = new ArrayList<>();
                    for (String c : cel) low.add(c.toLowerCase());
                    int iq = -1;
                    for (int i = 0; i < low.size(); i++) if (low.get(i).startsWith("quantidade")) {
                        iq = i;
                        break;
                    }
                    if (low.contains("material") && iq >= 0) cab = new int[]{low.indexOf("material"), iq, low.indexOf("modelo")};
                    continue;
                }
                String nome = cab[0] < cel.size() ? cel.get(cab[0]) : "";
                if (nome.isEmpty() || nome.toLowerCase().startsWith("total")) continue;
                double q = Py.num(cab[1] < row.size() ? row.get(cab[1]) : 0L);
                if (q <= 0) continue;
                String modelo = cab[2] >= 0 && cab[2] < cel.size() ? cel.get(cab[2]) : "";
                String un = cab[1] + 1 < cel.size() ? cel.get(cab[1] + 1) : "";
                List<String> partes = new ArrayList<>();
                for (String x : new String[]{nome, modelo}) if (!x.isEmpty()) partes.add(x);
                String n = String.join(" ", partes).strip();
                itens.add(Py.map("nome", n.substring(0, Math.min(200, n.length())), "qtd", q, "un", un.substring(0, Math.min(12, un.length()))));
            }
            if (!itens.isEmpty()) break;
        }
        return Py.map("itens", new ArrayList<>(itens.subList(0, Math.min(300, itens.size()))), "resumo", resumo);
    }

    public static Map<String, Object> resumoCalculado(Map<String, Object> r) {
        double placas = Py.num(r.get("placas")), pot = Py.num(r.get("potencia_modulo"));
        double kwp = placas != 0 && pot != 0 ? Py.round(placas * pot / 1000, 2) : 0;
        double ger = Py.num(r.get("geracao_mensal"));
        if (ger == 0) ger = kwp != 0 ? Py.round(kwp * HSP_SOROCABA * 30 * PR) : 0;
        double tar = Py.num(r.get("tarifa"));
        return Py.map("kwp", kwp, "geracao_mensal", ger, "economia_mensal", tar != 0 ? Py.round(ger * tar, 2) : 0.0,
                "economia_anual", tar != 0 ? Py.round(ger * tar * 12, 2) : 0.0);
    }

    // ------------------------------------------------------------------ gerar o PDF
    static String nomePdf(Map<String, Object> p) {
        String n = ("Entrega Técnica Completa " + p.get("codigo") + " " + p.get("cliente")).strip().replaceAll("[\\\\/:*?\"<>|]", "-");
        return n.substring(0, Math.min(150, n.length())) + ".pdf";
    }

    static Path pdfLocal(String tab, long ref, String ext) {
        Path d = Config.pastaDados().resolve("entregas").resolve(tab + "_" + ref);
        if (!Files.isDirectory(d)) return null;
        try (Stream<Path> s = Files.list(d)) {
            return s.filter(f -> f.getFileName().toString().startsWith("Entrega Técnica Completa") && f.getFileName().toString().endsWith("." + ext))
                    .max(Comparator.comparingLong(f -> f.toFile().lastModified())).orElse(null);
        } catch (IOException e) {
            return null;
        }
    }

    public record Gerado(byte[] pdf, String nome, boolean noDrive) {}

    public static Gerado gerar(Conexao con, String tab, long ref, String papel) {
        Map<String, Object> tudo = obter(con, tab, ref, papel);
        Map<Long, String> xmls = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT id, xml_path FROM fiscal_notas WHERE vinc_tab=? AND vinc_ref=?", tab, ref)) xmls.put(r.lng("id"), (String) r.get("xml_path"));
        tudo.put("notas_xml", xmls);
        java.util.function.Function<Object, Path> fotos = nome -> caminhoFoto(tab, ref, nome);
        byte[] pdf = EntregaPdf.montar(con, tudo, fotos);
        byte[] ppt = EntregaPdf.montarPptx.monta(con, tudo, fotos);      // 30/11/2026: o mesmo relatório em PowerPoint, para ajustes
        Map<String, Object> p = Py.asMap(tudo.get("projeto"));
        String nome = nomePdf(p);
        String nomePpt = nome.substring(0, nome.length() - 4) + ".pptx";
        try {
            Files.write(dir(tab, ref).resolve(nome), pdf);
            if (ppt != null) Files.write(dir(tab, ref).resolve(nomePpt), ppt);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        boolean noDrive = false;
        Path pasta = pastaProjeto(Py.asMap(tudo.get("dados")).get("pasta"));
        if (pasta != null) {
            try {
                Files.write(pasta.resolve(nome), pdf);
                if (ppt != null) Files.write(pasta.resolve(nomePpt), ppt);
                noDrive = true;
            } catch (IOException e) {
                noDrive = false;
            }
        }
        String agora = agoraIso();
        boolean nd = noDrive;
        Db.comTrava(() -> {
            con.execute("INSERT INTO entregas_tecnicas (vinc_tab, vinc_ref, dados, pdf_path, gerado_em, atualizado_em, design) "
                    + "VALUES (?,?,?,?,?,?,?) ON CONFLICT(vinc_tab, vinc_ref) DO UPDATE SET pdf_path=excluded.pdf_path, "
                    + "gerado_em=excluded.gerado_em, design=excluded.design", tab, ref, Json.dumps(tudo.get("dados")), nd ? "drive" : "sistema", agora, agora,
                    EntregaPdf.DESIGN);
            con.commit();
        });
        return new Gerado(pdf, nome, noDrive);
    }

    public static Map<String, Object> reabrir(Conexao con, String tab, long ref, Object motivo0, String papel) {
        if (!financeiro(papel)) throw new SecurityException("Só o financeiro, o administrador ou um master desfaz uma entrega técnica.");
        String motivo = txt(motivo0, 300).strip();
        if (motivo.length() < 5) throw new IllegalArgumentException("Escreva o motivo para desfazer a entrega.");
        projeto(con, tab, ref);
        Row r = con.execute("SELECT gerado_em, pdf_path FROM entregas_tecnicas WHERE vinc_tab=? AND vinc_ref=?", tab, ref).fetchone();
        if (r == null || !Py.truthy(r.get("gerado_em"))) throw new IllegalArgumentException("Esta entrega ainda não foi gerada.");
        List<Path> locais = new ArrayList<>();
        for (String ext : List.of("pdf", "pptx")) {
            try (Stream<Path> s = Files.list(dir(tab, ref))) {
                s.filter(f -> f.getFileName().toString().startsWith("Entrega Técnica Completa") && f.getFileName().toString().endsWith("." + ext)).forEach(locais::add);
            } catch (IOException e) {
                // sem arquivos
            }
        }
        Set<String> nomes = new LinkedHashSet<>();
        for (Path f : locais) nomes.add(f.getFileName().toString());
        String np = nomePdf(projeto(con, tab, ref));
        nomes.add(np);
        nomes.add(np.substring(0, np.length() - 4) + ".pptx");
        List<String> apagados = new ArrayList<>();
        Path pasta = pastaProjeto(dados(con, tab, ref).get("pasta"));
        List<Path> alvos = new ArrayList<>(locais);
        if (pasta != null) for (String n : nomes) alvos.add(pasta.resolve(n));
        for (Path f : alvos) {
            try {
                if (Files.isRegularFile(f)) {
                    Files.delete(f);
                    apagados.add((pasta != null && f.getParent().equals(pasta) ? "drive/" : "") + f.getFileName());
                }
            } catch (IOException e) {
                // arquivo aberto no Drive: a entrega reabre mesmo assim; a tela avisa
            }
        }
        List<String> noDrive = new ArrayList<>();
        for (String n : nomes) if (pasta != null && Files.isRegularFile(pasta.resolve(n))) noDrive.add(n);
        Object gerado = r.get("gerado_em");
        Db.comTrava(() -> {
            con.execute("UPDATE entregas_tecnicas SET gerado_em=NULL, pdf_path=NULL, atualizado_em=? WHERE vinc_tab=? AND vinc_ref=?", agoraIso(), tab, ref);
            Trilha.registrar(con, "desfazer_entrega", "entregas_tecnicas", tab + ":" + ref, Py.map("gerado_em", gerado),
                    Py.map("gerado_em", null, "motivo", motivo, "arquivos_apagados", apagados));
            con.commit();
        });
        try {
            acordarCampo.run();
        } catch (RuntimeException e) {
            // sem app de campo
        }
        Map<String, Object> out = obter(con, tab, ref, papel);
        out.put("nao_apagados", noDrive);
        return out;
    }

    public static Object[] pdfSalvo(Conexao con, String tab, long ref) {
        projeto(con, tab, ref);
        Path f = pdfLocal(tab, ref, "pdf");
        if (f == null) throw new IllegalArgumentException("A entrega ainda não foi gerada.");
        return new Object[]{ler(f), f.getFileName().toString()};
    }

    public static Object[] pptSalvo(Conexao con, String tab, long ref) {
        projeto(con, tab, ref);
        Path f = pdfLocal(tab, ref, "pptx");
        if (f == null) throw new IllegalArgumentException("Gere a entrega de novo para ter a versão em PowerPoint.");
        return new Object[]{ler(f), f.getFileName().toString()};
    }

    static byte[] ler(Path f) {
        try {
            return Files.readAllBytes(f);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    /** Usado só pelo desenho (Pdf.largura = danfe.largura do Python). */
    static double largura(Object t, double tam, boolean negrito) {
        return Pdf.largura(t, tam, negrito);
    }
}
