package br.com.lumeris.erp.vendas;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Config;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Json;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.base.Trilha;
import br.com.lumeris.erp.comercial.Comercial;
import br.com.lumeris.erp.fin.ContasBase;
import br.com.lumeris.erp.fin.FormaPagamento;
import br.com.lumeris.erp.fin.Tabelas;
import br.com.lumeris.erp.rotina.Agenda;
import br.com.lumeris.erp.web.Arquivo;
import br.com.lumeris.erp.web.Pedido;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.SecureRandom;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Vendas e CRM sobre o banco do Financeiro (vendas_crm.py, 7–8/12/2026): oportunidades, atividades, anexos, venda que grava
 * direto no Financeiro (instalação, manutenção, preventiva, seguro, monitoramento) com cliente e parcelas, ranking, status
 * das obras por setor e avisos entre setores.
 */
public final class VendasCrm {
    private VendasCrm() {}

    public static final List<String> ETAPAS = List.of("LEAD", "CONTATO", "VISITA", "PROPOSTA", "NEGOCIACAO", "GANHO", "PERDIDO");
    public static final Map<String, String> NOMES_ETAPA = new LinkedHashMap<>();
    public static final Map<String, String> TIPOS = new LinkedHashMap<>();
    public static final Map<String, List<String>> SETORES = new LinkedHashMap<>();
    public static final List<String> SETORES_AVISO = List.of("GERAL", "COMERCIAL", "FINANCEIRO", "OPERAÇÃO", "ESTOQUE");
    public static final List<String> CAMPOS_OPORT = List.of("titulo", "cliente_nome", "cliente_id", "cpf_cnpj", "telefone", "email", "cidade", "origem",
            "tipo", "empresa", "etapa", "valor_estimado", "modulos", "potencia_kwp", "vendedor", "precificacao_id", "motivo_perda", "obs");
    public static final List<String> ETAPAS_COM_PROPOSTA = List.of("PROPOSTA", "NEGOCIACAO", "GANHO");
    public static final List<String> GESTAO = List.of("admin", "master", "financeiro");
    public static final List<String> TIPOS_CONVERSA = List.of("Ligação", "WhatsApp", "E-mail", "Reunião", "Visita", "Nota");
    public static final Map<String, String> SIGLA = new LinkedHashMap<>();
    public static final Map<String, String> CATEGORIAS_ANEXO = new LinkedHashMap<>();
    public static final Map<String, String> EXTENSOES = new LinkedHashMap<>();
    static final Map<String, byte[]> ASSINATURA = new LinkedHashMap<>();
    static final int LIMITE_ANEXO = 10 * 1024 * 1024;

    static {
        String[][] e = {{"LEAD", "Lead"}, {"CONTATO", "Contato feito"}, {"VISITA", "Visita técnica"}, {"PROPOSTA", "Proposta enviada"},
                {"NEGOCIACAO", "Negociação"}, {"GANHO", "Ganho (venda)"}, {"PERDIDO", "Perdido"}};
        for (String[] x : e) NOMES_ETAPA.put(x[0], x[1]);
        TIPOS.put("instalacao", "Instalação");
        TIPOS.put("manutencao", "Manutenção");
        TIPOS.put("preventiva", "Manutenção preventiva");
        TIPOS.put("seguro", "Seguro");
        TIPOS.put("monitoramento", "Monitoramento");
        SETORES.put("vendas", List.of("PENDENTE ENVIO DE DOCUMENTOS", "DOCUMENTOS ENVIADOS", "AGUARDANDO STATUS DA HOMOLOGAÇÃO", "CONCLUÍDO"));
        SETORES.put("kit", List.of("AGUARDANDO COMPRA", "COMPRADO", "EM TRÂNSITO", "ENTREGUE"));
        SETORES.put("instalacao", List.of("A AGENDAR", "AGENDADA", "EM EXECUÇÃO", "CONCLUÍDA"));
        SETORES.put("homologacao", List.of("A PROTOCOLAR", "PROTOCOLADA", "EM ANÁLISE", "APROVADA", "REPROVADA"));
        SIGLA.put("instalacao", "IE");
        SIGLA.put("manutencao", "MN");
        SIGLA.put("preventiva", "MP");
        SIGLA.put("seguro", "ISS");
        SIGLA.put("monitoramento", "IMS");
        CATEGORIAS_ANEXO.put("conta_energia", "Conta de energia");
        CATEGORIAS_ANEXO.put("foto", "Foto do local");
        CATEGORIAS_ANEXO.put("documento", "Documento");
        EXTENSOES.put(".pdf", "application/pdf");
        EXTENSOES.put(".jpg", "image/jpeg");
        EXTENSOES.put(".jpeg", "image/jpeg");
        EXTENSOES.put(".png", "image/png");
        EXTENSOES.put(".webp", "image/webp");
        ASSINATURA.put(".pdf", "%PDF".getBytes());
        ASSINATURA.put(".jpg", new byte[]{(byte) 0xff, (byte) 0xd8, (byte) 0xff});
        ASSINATURA.put(".jpeg", new byte[]{(byte) 0xff, (byte) 0xd8, (byte) 0xff});
        ASSINATURA.put(".png", new byte[]{(byte) 0x89, 'P', 'N', 'G'});
        ASSINATURA.put(".webp", "RIFF".getBytes());
    }

    // ===================================================================== numeração: OP e ID do projeto
    static final Pattern RE_ID = Pattern.compile("^\\s*([A-Za-z]+)[\\s-]*(\\d+)-(\\d{1,2})-(\\d{2,4})");
    /** sigla -> {tabela, coluna, só os que começam com…} */
    static final Map<String, List<String[]>> FONTES_ID = Map.of(
            "IE", List.<String[]>of(new String[]{"instalacao", "id_projeto", null}),
            "MN", List.<String[]>of(new String[]{"manutencao", "id_projeto", null}),
            "MP", List.of(new String[]{"preventiva", "id_contrato", null}, new String[]{"continua", "id_contrato", null}),
            "ISS", List.<String[]>of(new String[]{"seguros", "numero", "ISS"}),
            "IMS", List.<String[]>of(new String[]{"seguros", "numero", "IMS"}),
            "OP", List.<String[]>of(new String[]{"crm_oportunidades", "numero", null}));

    static String ano2(Object v) {
        String s = Py.str(v);
        return s.length() > 2 ? s.substring(s.length() - 2) : s;
    }

    static int proximo(Conexao con, String sigla, int ano) {
        int maior = 0;
        for (String[] f : FONTES_ID.get(sigla)) {
            for (Row r : con.execute("SELECT " + f[1] + " FROM " + f[0] + " WHERE " + f[1] + " IS NOT NULL")) {
                Matcher m = RE_ID.matcher(Py.str(r.get(0)));
                if (!m.find() || !ano2(m.group(4)).equals(ano2(ano))) continue;
                if (f[2] != null && !m.group(1).toUpperCase().equals(f[2])) continue;
                maior = Math.max(maior, Integer.parseInt(m.group(2)));
            }
        }
        return maior + 1;
    }

    public static String montarId(Conexao con, String sigla, Object dataIso) {
        String s = Py.str(dataIso);
        LocalDate d = LocalDate.parse(s.length() > 10 ? s.substring(0, 10) : s);
        int n = proximo(con, sigla, d.getYear());
        if (sigla.equals("ISS") || sigla.equals("IMS")) return String.format("%s-%03d-%02d-%d", sigla, n, d.getMonthValue(), d.getYear());
        return String.format("%s %04d-%02d-%s", sigla, n, d.getMonthValue(), ano2(d.getYear()));
    }

    static String agora() {
        return LocalDateTime.now().withNano(0).format(DateTimeFormatter.ISO_LOCAL_DATE_TIME);
    }

    static String txt(Object v, int limite) {
        String s = v != null ? Py.str(v).strip() : "";
        if (s.length() > limite) s = s.substring(0, limite);
        return s.isEmpty() ? null : s;
    }

    static String txt(Object v) {
        return txt(v, 500);
    }

    static Long inteiro(Object v) {
        if (v == null || "".equals(v)) return null;
        try {
            double f = Py.toFloat(v);
            if (Double.isNaN(f) || Double.isInfinite(f)) return null;
            return (long) f;
        } catch (RuntimeException e) {
            return null;
        }
    }

    static Double numero(Object v) {
        return v == null || "".equals(v) ? null : Py.round(Py.num(v), 2);
    }

    static Map<String, Object> linha(Conexao con, String tabela, Object rid) {
        Row r = con.execute("SELECT * FROM " + tabela + " WHERE id=?", Py.toInt(rid)).fetchone();
        if (r == null) throw new NoSuchElementException("Registro não encontrado.");
        return r.dict();
    }

    static String soDigitos(Object v) {
        return Py.s(v).replaceAll("\\D", "");
    }

    // ===================================================================== CRM: oportunidades
    static Map<String, Object> limpaOport(Map<String, Object> d, boolean parcial) {
        Map<String, Object> out = new LinkedHashMap<>();
        for (String k : CAMPOS_OPORT) {
            if (!d.containsKey(k)) continue;
            Object v = d.get(k);
            switch (k) {
                case "valor_estimado", "modulos", "potencia_kwp" -> out.put(k, numero(v));
                case "cliente_id", "precificacao_id" -> out.put(k, inteiro(v));
                case "empresa" -> out.put(k, Py.truthy(v) ? Py.normEmpresa(v) : null);
                case "obs" -> out.put(k, txt(v, 4000));
                default -> out.put(k, txt(v));
            }
        }
        if (out.containsKey("tipo") && !TIPOS.containsKey(Py.s(out.get("tipo"))) ) throw new IllegalArgumentException("Tipo de oportunidade inválido.");
        if (out.containsKey("etapa")) {
            String et = Py.s(out.get("etapa")).toUpperCase();
            out.put("etapa", et);
            if (et.equals("GANHO")) throw new IllegalArgumentException("A oportunidade só vira GANHO ao registrar a venda.");
            if (!ETAPAS.contains(et)) throw new IllegalArgumentException("Etapa inválida.");
        }
        if (!parcial && !Py.truthy(out.get("cliente_nome"))) throw new IllegalArgumentException("Informe o nome do cliente.");
        return out;
    }

    static void ajudaVenda(Conexao con, List<Map<String, Object>> rows) {
        LocalDate hoje = LocalDate.now();
        Map<Object, Object[]> prox = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT oportunidade_id, descricao, data FROM crm_atividades WHERE feito_em IS NULL "
                + "ORDER BY CASE WHEN data IS NULL THEN 1 ELSE 0 END, data, id")) {
            prox.putIfAbsent(Py.toInt(r.get("oportunidade_id")), new Object[]{r.get("descricao"), r.get("data")});
        }
        Map<Object, Object> pend = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT oportunidade_id, COUNT(*) AS n FROM crm_atividades WHERE feito_em IS NULL GROUP BY oportunidade_id")) {
            pend.put(Py.toInt(r.get("oportunidade_id")), r.get("n"));
        }
        Set<Long> contas = new HashSet<>();
        for (Row r : con.execute("SELECT DISTINCT oportunidade_id FROM crm_anexos WHERE categoria='conta_energia'")) contas.add(Py.toInt(r.get(0)));
        Map<Long, Long> sims = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT oportunidade_id, COUNT(*) FROM precificacoes WHERE oportunidade_id IS NOT NULL GROUP BY oportunidade_id")) {
            sims.put(Py.toInt(r.get(0)), Py.toInt(r.get(1)));
        }
        for (Map<String, Object> r : rows) {
            long id = Py.toInt(r.get("id"));
            r.put("tarefas_abertas", pend.getOrDefault(id, 0L));
            Object[] p = prox.get(id);
            r.put("proxima_acao", p != null ? p[0] : null);
            r.put("proxima_data", p != null ? p[1] : null);
            r.put("atrasada", Py.truthy(r.get("proxima_data")) && Py.str(r.get("proxima_data")).compareTo(hoje.toString()) < 0);
            String desde = Py.s(Py.or(r.get("etapa_desde"), Py.or(r.get("criado_em"), "")));
            if (desde.length() > 10) desde = desde.substring(0, 10);
            Object dias = null;
            if (!desde.isEmpty()) {
                try {
                    dias = ChronoUnit.DAYS.between(LocalDate.parse(desde), hoje);
                } catch (RuntimeException ignored) {
                    dias = null;
                }
            }
            r.put("dias_etapa", dias);
            long ns = sims.getOrDefault(id, 0L);
            r.put("simulacoes", ns);
            r.put("checklist", Py.map("conta_energia", contas.contains(id), "simulacao", ns > 0, "proposta", ETAPAS_COM_PROPOSTA.contains(Py.s(r.get("etapa")))));
            r.put("coluna", r.get("etapa"));
        }
    }

    static Set<Long> minhasTarefasOp(Conexao con, Set<Long> ids0) {
        List<Long> ids = new ArrayList<>(ids0);
        ids.sort(null);
        Set<Long> out = new HashSet<>();
        if (ids.isEmpty()) {
            return out;
        }
        for (Row r : con.executeL("SELECT DISTINCT oportunidade_id FROM crm_atividades WHERE responsavel_id IN (" + marcas(ids.size()) + ")",
                new ArrayList<>(ids))) out.add(Py.toInt(r.get(0)));
        return out;
    }

    static String marcas(int n) {
        return String.join(",", Collections.nCopies(n, "?"));
    }

    static Set<String> nomesEquipe(Conexao con) {
        Set<Long> eq = Trilha.equipe();
        if (eq == null) return null;
        List<Long> ids = new ArrayList<>(eq);
        ids.sort(null);
        Set<String> nomes = new HashSet<>();
        if (!ids.isEmpty()) {
            for (Row r : con.executeL("SELECT nome FROM acesso_usuarios WHERE id IN (" + marcas(ids.size()) + ")", new ArrayList<>(ids))) {
                nomes.add(chave(r.get("nome")));
            }
        }
        nomes.add(chave(Trilha.usuario().get("nome")));
        return nomes;
    }

    static final Set<String> NAO_CALCULADO = Collections.unmodifiableSet(new HashSet<>());

    static boolean podeVerOp(Conexao con, Map<String, Object> o, Set<Long> tarefas, Set<String> nomes) {
        if (nomes == NAO_CALCULADO) nomes = nomesEquipe(con);
        if (nomes == null) return true;
        if (nomes.contains(chave(Py.or(o.get("vendedor"), "")))) return true;
        Set<Long> t = tarefas != null ? tarefas : minhasTarefasOp(con, Trilha.equipe());
        return t.contains(Py.toInt(o.get("id")));
    }

    public static Map<String, Object> checarOp(Conexao con, Object rid) {
        Map<String, Object> o = linha(con, "crm_oportunidades", rid);
        if (!podeVerOp(con, o, null, NAO_CALCULADO)) throw new SecurityException("Esta oportunidade é de outro vendedor.");
        return o;
    }

    public static List<Map<String, Object>> listarOportunidades(Conexao con, Map<String, String> q) {
        String sql = "SELECT * FROM crm_oportunidades";
        List<Object> args = new ArrayList<>();
        if (q != null && Py.truthy(q.get("vendedor"))) {
            sql += " WHERE vendedor=?";
            args.add(q.get("vendedor"));
        }
        List<Map<String, Object>> rows = Row.dicts(con.executeL(sql + " ORDER BY id DESC", args).fetchall());
        Set<String> nomes = nomesEquipe(con);
        if (nomes != null) {
            Set<Long> minhas = minhasTarefasOp(con, Trilha.equipe());
            rows.removeIf(r -> !podeVerOp(con, r, minhas, nomes));
        }
        ajudaVenda(con, rows);
        return rows;
    }

    public static Map<String, Object> obterOportunidade(Conexao con, Object rid) {
        Map<String, Object> r = checarOp(con, rid);
        ajudaVenda(con, new ArrayList<>(List.of(r)));
        return r;
    }

    static String chave(Object nome) {
        return Comercial.chave(nome);
    }

    public static List<String> vendedores(Conexao con) {
        List<String> nomes = new ArrayList<>();
        Set<String> vistos = new HashSet<>();
        try {
            for (Row r : con.execute("SELECT nome, tipo, abas FROM acesso_usuarios WHERE bloqueado=0 ORDER BY nome COLLATE NOCASE").fetchall()) {
                List<Object> abas;
                try {
                    abas = Json.lista(r.get("abas"), "[]");
                } catch (RuntimeException e) {
                    abas = List.of();
                }
                String tipo = Py.s(r.get("tipo"));
                if (tipo.equals("admin") || tipo.equals("master") || abas.contains("crm")) {
                    nomes.add(Py.str(r.get("nome")));
                    vistos.add(chave(r.get("nome")));
                }
            }
        } catch (RuntimeException ignored) {
            // nada
        }
        try {
            for (Map<String, Object> v : Comercial.listaVendedores(con, null, null)) {
                if (!Py.truthy(v.get("desligado")) && !vistos.contains(chave(v.get("nome")))) {
                    nomes.add(Py.str(v.get("nome")));
                    vistos.add(chave(v.get("nome")));
                }
            }
        } catch (RuntimeException ignored) {
            // cadastro vazio
        }
        return nomes;
    }

    static Map<String, String> listaVend(Conexao con) {
        Map<String, String> m = new LinkedHashMap<>();
        for (String n : vendedores(con)) m.put(chave(n), n);
        return m;
    }

    static String vendedor(Object digitado, String papel, Conexao con) {
        if (!GESTAO.contains(papel) && Trilha.gestor() && con != null && Py.truthy(digitado) && !Py.str(digitado).strip().isEmpty()) {
            String nome = Py.str(digitado).strip();
            Set<String> ne = nomesEquipe(con);
            if (ne == null || !ne.contains(chave(nome))) throw new IllegalArgumentException(nome + " não é da sua equipe.");
            return listaVend(con).getOrDefault(chave(nome), nome);
        }
        if (GESTAO.contains(papel)) {
            String nome;
            if (Py.truthy(digitado)) {
                String s = Py.str(digitado).strip();
                nome = s.isEmpty() ? null : s;
            } else nome = Trilha.AUTOR.get();
            if (Py.truthy(nome) && con != null && Trilha.usuario() != null) {
                Map<String, String> lista = listaVend(con);
                if (!lista.isEmpty() && !lista.containsKey(chave(nome))) {
                    throw new IllegalArgumentException(nome + " não está na lista de vendedores (logins com o CRM e equipe comercial).");
                }
                nome = lista.getOrDefault(chave(nome), nome);
            }
            return nome;
        }
        return Trilha.autor(digitado);
    }

    public static boolean veEquipe() {
        return Trilha.chefe() || Trilha.gestor();
    }

    static Object[] pessoa(Conexao con, Object pid) {
        Row r = con.execute("SELECT id, nome FROM acesso_usuarios WHERE id=? AND bloqueado=0", Py.toInt(pid)).fetchone();
        if (r == null) throw new IllegalArgumentException("Responsável não encontrado entre os logins.");
        return new Object[]{r.get("id"), r.get("nome")};
    }

    static void clienteDaOp(Conexao con, Map<String, Object> o) {
        Object cid = o.get("cliente_id");
        if (Py.truthy(cid)) {
            Row r = con.execute("SELECT id, nome, cpf_cnpj FROM fiscal_tomadores WHERE id=?", cid).fetchone();
            if (r == null) throw new IllegalArgumentException("Cliente não encontrado no cadastro.");
            o.put("cliente_nome", r.get("nome"));
            o.put("cpf_cnpj", Py.truthy(r.get("cpf_cnpj")) ? r.get("cpf_cnpj") : o.get("cpf_cnpj"));
            return;
        }
        String nome = Py.s(o.get("cliente_nome")).strip();
        if (nome.isEmpty()) throw new IllegalArgumentException("Escolha o cliente do cadastro ou cadastre um novo.");
        String doc = soDigitos(o.get("cpf_cnpj"));
        if (!doc.isEmpty()) {
            Row r = con.execute("SELECT id, nome FROM fiscal_tomadores WHERE cpf_cnpj=?", doc).fetchone();
            if (r != null) {
                o.put("cliente_id", r.get("id"));
                o.put("cliente_nome", r.get("nome"));
                return;
            }
        }
        Map<String, Object> dados = new LinkedHashMap<>();
        for (String k : List.of("telefone", "email", "cidade")) if (Py.truthy(o.get(k))) dados.put(k, o.get(k));
        long id = con.execute("INSERT INTO fiscal_tomadores (nome, cpf_cnpj, dados, atualizado_em) VALUES (?,?,?,?)", nome, doc.isEmpty() ? null : doc,
                Json.dumps(dados), agora()).lastrowid;
        o.put("cliente_id", id);
        Trilha.registrar(con, "criar", "fiscal_tomadores", id, null, Py.map("nome", nome, "origem", "CRM"));
    }

    public static Map<String, Object> criarOportunidade(Conexao con, Map<String, Object> d, String papel) {
        Map<String, Object> o = limpaOport(d, false);
        o.putIfAbsent("tipo", "instalacao");
        o.putIfAbsent("etapa", "LEAD");
        o.put("vendedor", vendedor(o.get("vendedor"), papel, con));
        String ag = agora();
        o.put("criado_por", Trilha.lancador());
        o.put("criado_em", ag);
        o.put("atualizado_em", ag);
        o.put("etapa_desde", ag);
        long rid = Db.comTrava(() -> {
            try {
                clienteDaOp(con, o);
                o.put("numero", montarId(con, "OP", ag));
                List<String> cols = new ArrayList<>(o.keySet());
                long id = con.executeL("INSERT INTO crm_oportunidades (" + String.join(",", cols) + ") VALUES (" + marcas(cols.size()) + ")",
                        new ArrayList<>(o.values())).lastrowid;
                Trilha.registrar(con, "criar", "crm_oportunidades", id, null, o);
                con.commit();
                return id;
            } catch (RuntimeException e) {
                con.rollback();
                throw e;
            }
        });
        return obterOportunidade(con, rid);
    }

    public static Map<String, Object> alterarOportunidade(Conexao con, long rid, Map<String, Object> d, String papel) {
        Db.comTrava(() -> {
            Map<String, Object> antes = linha(con, "crm_oportunidades", rid);
            if ("GANHO".equals(antes.get("etapa"))) {
                throw new IllegalArgumentException("Oportunidade ganha não muda mais: a venda já está no Financeiro. Peça a alteração ao financeiro.");
            }
            Map<String, Object> o = limpaOport(d, true);
            if (!GESTAO.contains(papel) && !Trilha.gestor()) o.remove("vendedor");
            else if (o.containsKey("vendedor")) o.put("vendedor", vendedor(o.get("vendedor"), papel, con));
            if (o.containsKey("tipo") && !java.util.Objects.equals(o.get("tipo"), antes.get("tipo")) && Py.truthy(antes.get("venda_id"))) {
                throw new IllegalArgumentException("O tipo de negócio não muda depois da venda registrada.");
            }
            if (Py.truthy(o.get("cliente_id")) && !java.util.Objects.equals(Py.toInt(o.get("cliente_id")),
                    antes.get("cliente_id") == null ? null : Py.toInt(antes.get("cliente_id")))) {
                clienteDaOp(con, o);
            } else if (Py.truthy(antes.get("cliente_id"))) {
                for (String k : List.of("cliente_id", "cliente_nome", "cpf_cnpj")) o.remove(k);
            }
            if (o.isEmpty()) return;
            if ("PERDIDO".equals(o.get("etapa")) && !(Py.truthy(o.get("motivo_perda")) || Py.truthy(antes.get("motivo_perda")))) {
                throw new IllegalArgumentException("Informe o motivo da perda.");
            }
            o.put("atualizado_em", agora());
            if (Py.truthy(o.get("etapa")) && !o.get("etapa").equals(antes.get("etapa"))) {
                o.put("etapa_desde", o.get("atualizado_em"));
                String a = Py.str(antes.get("etapa")), n = Py.str(o.get("etapa"));
                historico(con, rid, "Etapa", NOMES_ETAPA.getOrDefault(a, a) + " → " + NOMES_ETAPA.getOrDefault(n, n)
                        + (n.equals("PERDIDO") ? " (motivo: " + Py.or(o.get("motivo_perda"), antes.get("motivo_perda")) + ")" : ""));
            }
            if (Py.truthy(o.get("tipo")) && !o.get("tipo").equals(antes.get("tipo"))) {
                historico(con, rid, "Tipo", "Tipo de negócio: " + TIPOS.get(Py.str(antes.get("tipo"))) + " → " + TIPOS.get(Py.str(o.get("tipo"))));
            }
            StringBuilder set = new StringBuilder();
            for (String c : o.keySet()) set.append(set.length() > 0 ? "," : "").append(c).append("=?");
            List<Object> args = new ArrayList<>(o.values());
            args.add(rid);
            con.executeL("UPDATE crm_oportunidades SET " + set + " WHERE id=?", args);
            Trilha.registrar(con, "alterar", "crm_oportunidades", rid, antes, linha(con, "crm_oportunidades", rid));
            con.commit();
        });
        return obterOportunidade(con, rid);
    }

    public static Map<String, Object> excluirOportunidade(Conexao con, long rid) {
        List<String> arquivos = Db.comTrava(() -> {
            Map<String, Object> antes = linha(con, "crm_oportunidades", rid);
            if ("GANHO".equals(antes.get("etapa")) || Py.truthy(antes.get("venda_id"))) {
                throw new IllegalArgumentException("Oportunidade com venda registrada não pode ser excluída.");
            }
            List<String> arqs = new ArrayList<>();
            for (Row r : con.execute("SELECT arquivo FROM crm_anexos WHERE oportunidade_id=?", rid)) arqs.add(Py.str(r.get("arquivo")));
            con.execute("DELETE FROM crm_atividades WHERE oportunidade_id=?", rid);
            con.execute("DELETE FROM crm_anexos WHERE oportunidade_id=?", rid);
            con.execute("UPDATE precificacoes SET oportunidade_id=NULL WHERE oportunidade_id=?", rid);
            con.execute("DELETE FROM crm_oportunidades WHERE id=?", rid);
            Trilha.registrar(con, "excluir", "crm_oportunidades", rid, antes, null);
            con.commit();
            return arqs;
        });
        for (String a : arquivos) {
            try {
                Files.deleteIfExists(pastaAnexos(rid).resolve(Path.of(a).getFileName()));
            } catch (IOException ignored) {
                // nada
            }
        }
        return Py.map("ok", true);
    }

    // --------------------------------------------------------------------- anexos
    static Path pastaAnexos(Object oportId) {
        Path p = Config.pastaDados().resolve("crm").resolve(String.valueOf(Py.toInt(oportId)));
        try {
            Files.createDirectories(p);
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
        return p;
    }

    public static List<Map<String, Object>> listarAnexos(Conexao con, long oportId) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (Row r : con.execute("SELECT id, oportunidade_id, categoria, nome, tamanho, criado_por, criado_em FROM crm_anexos "
                + "WHERE oportunidade_id=? ORDER BY id DESC", oportId).fetchall()) {
            Map<String, Object> x = r.dict();
            x.put("rotulo", CATEGORIAS_ANEXO.getOrDefault(Py.s(x.get("categoria")), Py.s(x.get("categoria"))));
            out.add(x);
        }
        return out;
    }

    static String nomeArquivo(Object v) {
        String s = Py.s(v);
        int i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
        return i >= 0 ? s.substring(i + 1) : s;
    }

    static String sufixo(String nome) {
        int i = nome.lastIndexOf('.');
        return i > 0 ? nome.substring(i).toLowerCase() : "";
    }

    public static Map<String, Object> anexar(Conexao con, long oportId, Map<String, Object> d) {
        linha(con, "crm_oportunidades", oportId);
        String cat = Py.s(d.get("categoria"));
        if (!CATEGORIAS_ANEXO.containsKey(cat)) throw new IllegalArgumentException("Escolha o que é o arquivo (conta de energia, foto ou documento).");
        String nome = nomeArquivo(d.get("nome"));
        if (nome.length() > 150) nome = nome.substring(0, 150);
        String ext = sufixo(nome);
        if (!EXTENSOES.containsKey(ext)) throw new IllegalArgumentException("Anexe PDF ou imagem (JPG, PNG, WEBP).");
        byte[] dados;
        try {
            String b = Py.s(d.get("base64"));
            String[] partes = b.split(",", -1);
            dados = Base64.getDecoder().decode(partes[partes.length - 1]);
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException("Arquivo inválido.");
        }
        if (dados.length == 0) throw new IllegalArgumentException("Arquivo vazio.");
        if (dados.length > LIMITE_ANEXO) throw new IllegalArgumentException("Arquivo grande demais (máx. 10 MB).");
        byte[] ass = ASSINATURA.get(ext);
        if (dados.length < ass.length || !java.util.Arrays.equals(java.util.Arrays.copyOf(dados, ass.length), ass)) {
            throw new IllegalArgumentException("O conteúdo do arquivo não confere com o tipo (" + ext + ").");
        }
        byte[] rnd = new byte[8];
        new SecureRandom().nextBytes(rnd);
        String arquivo = HexFormat.of().formatHex(rnd) + ext;
        try {
            Files.write(pastaAnexos(oportId).resolve(arquivo), dados);
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
        String nomeF = nome;
        long aid = Db.comTrava(() -> {
            long id = con.execute("INSERT INTO crm_anexos (oportunidade_id, categoria, nome, arquivo, tamanho, criado_por, criado_em) VALUES (?,?,?,?,?,?,?)",
                    oportId, cat, nomeF, arquivo, (long) dados.length, Trilha.lancador(), agora()).lastrowid;
            Trilha.registrar(con, "anexar", "crm_anexos", id, null, Py.map("oportunidade_id", oportId, "categoria", cat, "nome", nomeF));
            con.commit();
            return id;
        });
        return Py.map("id", aid);
    }

    public static Arquivo baixarAnexo(Conexao con, long aid) {
        Map<String, Object> r = linha(con, "crm_anexos", aid);
        Path f = pastaAnexos(r.get("oportunidade_id")).resolve(nomeArquivo(r.get("arquivo")));
        if (!Files.isRegularFile(f)) throw new NoSuchElementException("Arquivo não encontrado.");
        try {
            return new Arquivo(Files.readAllBytes(f), EXTENSOES.getOrDefault(sufixo(f.getFileName().toString()), "application/octet-stream"),
                    Py.str(r.get("nome")));
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    public static Map<String, Object> excluirAnexo(Conexao con, long aid) {
        Map<String, Object> r = Db.comTrava(() -> {
            Map<String, Object> x = linha(con, "crm_anexos", aid);
            con.execute("DELETE FROM crm_anexos WHERE id=?", aid);
            Trilha.registrar(con, "excluir", "crm_anexos", aid, x, null);
            con.commit();
            return x;
        });
        try {
            Files.deleteIfExists(pastaAnexos(r.get("oportunidade_id")).resolve(nomeArquivo(r.get("arquivo"))));
        } catch (IOException ignored) {
            // nada
        }
        return Py.map("ok", true);
    }

    public static List<Map<String, Object>> simulacoes(Conexao con, long oportId) {
        return Row.dicts(con.execute("SELECT id, cliente, empresa, opcao, preco, margem, status, atualizado_em FROM precificacoes WHERE oportunidade_id=? "
                + "ORDER BY id DESC", oportId).fetchall());
    }

    // --------------------------------------------------------------------- atividades
    public static List<Map<String, Object>> atividades(Conexao con, long oportId) {
        return Row.dicts(con.execute("SELECT * FROM crm_atividades WHERE oportunidade_id=? ORDER BY COALESCE(data, criado_em) DESC, id DESC", oportId).fetchall());
    }

    static void historico(Conexao con, long oportId, String tipo, String texto) {
        con.execute("INSERT INTO crm_atividades (oportunidade_id, tipo, descricao, data, responsavel, feito_em, agendada, criado_por, criado_em) "
                + "VALUES (?,?,?,?,?,?,0,?,?)", oportId, tipo, texto.length() > 2000 ? texto.substring(0, 2000) : texto, LocalDate.now().toString(),
                Trilha.lancador(), agora(), Trilha.lancador(), agora());
    }

    static Object[] responsavel(Conexao con, Map<String, Object> d, String papel) {
        Map<String, Object> u = Trilha.usuario();
        Long pid = inteiro(d.get("responsavel_id"));
        if (pid != null && pid != 0 && (GESTAO.contains(papel) || u == null)) return pessoa(con, pid);
        if (pid != null && pid != 0 && Trilha.gestor()) {
            if (!Trilha.naEquipe(pid)) throw new IllegalArgumentException("Esta pessoa não é da sua equipe.");
            return pessoa(con, pid);
        }
        if (u != null) return new Object[]{u.get("id"), u.get("nome")};
        return new Object[]{null, Trilha.autor(d.get("responsavel"))};
    }

    public static Map<String, Object> criarAtividade(Conexao con, long oportId, Map<String, Object> d, String papel) {
        linha(con, "crm_oportunidades", oportId);
        String desc = txt(d.get("descricao"), 2000);
        if (desc == null) throw new IllegalArgumentException("Descreva a atividade.");
        String tipo = txt(d.get("tipo")) != null ? txt(d.get("tipo")) : "Tarefa";
        String data = Py.iso(d.get("data"));
        String hora = Py.s(d.get("hora")).strip().isEmpty() ? null : Agenda.hora(d.get("hora"), "Horário");
        Object t = d.get("tarefa");
        boolean tarefa = Boolean.TRUE.equals(t) || Long.valueOf(1).equals(t) || "1".equals(t) || tipo.equals("Tarefa")
                || (data != null && data.compareTo(LocalDate.now().toString()) > 0);
        if (tarefa && data == null) throw new IllegalArgumentException("Informe a data da próxima ação.");
        Object[] resp = tarefa ? responsavel(con, d, papel) : new Object[]{null, Trilha.autor(d.get("responsavel"))};
        if (tarefa) Agenda.checarTrava(con, data, hora);
        long id = Db.comTrava(() -> {
            long x = con.execute("INSERT INTO crm_atividades (oportunidade_id, tipo, descricao, data, hora, responsavel, responsavel_id, feito_em, agendada, "
                    + "criado_por, criado_em) VALUES (?,?,?,?,?,?,?,?,?,?,?)", oportId, tipo, desc, data, hora, resp[1], resp[0],
                    tarefa ? null : agora(), tarefa ? 1L : 0L, Trilha.lancador(), agora()).lastrowid;
            con.commit();
            return x;
        });
        return linha(con, "crm_atividades", id);
    }

    public static Map<String, Object> concluirAtividade(Conexao con, long aid, Map<String, Object> d) {
        Db.comTrava(() -> {
            Map<String, Object> a = linha(con, "crm_atividades", aid);
            if ((d.containsKey("descricao") || d.containsKey("data") || d.containsKey("hora")) && !Py.truthy(a.get("feito_em"))) {
                Object desc = d.containsKey("descricao") ? txt(d.get("descricao"), 2000) : a.get("descricao");
                Object data = d.containsKey("data") ? Py.iso(d.get("data")) : a.get("data");
                Object hora = a.get("hora");
                if (d.containsKey("hora")) hora = Py.s(d.get("hora")).strip().isEmpty() ? null : Agenda.hora(d.get("hora"), "Horário");
                if (!Py.truthy(desc) || !Py.truthy(data)) throw new IllegalArgumentException("Informe o que fazer e a data.");
                Agenda.checarTrava(con, data, (String) hora);
                con.execute("UPDATE crm_atividades SET descricao=?, data=?, hora=? WHERE id=?", desc, data, hora, aid);
            } else {
                con.execute("UPDATE crm_atividades SET feito_em=? WHERE id=?", Py.truthy(d.get("reabrir")) ? null : agora(), aid);
            }
            con.commit();
        });
        return linha(con, "crm_atividades", aid);
    }

    public static Map<String, Object> linhaDoTempo(Conexao con, long oportId) {
        Map<String, Object> o = linha(con, "crm_oportunidades", oportId);
        List<Map<String, Object>> ev = new ArrayList<>(), abertas = new ArrayList<>();
        for (Row a0 : con.execute("SELECT * FROM crm_atividades WHERE oportunidade_id=?", oportId).fetchall()) {
            Map<String, Object> a = a0.dict();
            if (!Py.truthy(a.get("feito_em"))) {
                abertas.add(a);
                continue;
            }
            String criado = Py.s(a.get("criado_em"));
            Object quando;
            if (Py.truthy(a.get("agendada"))) quando = a.get("feito_em");
            else if (Py.truthy(a.get("data")) && Py.truthy(a.get("criado_em")) && !Py.str(a.get("data")).equals(criado.length() >= 10 ? criado.substring(0, 10) : criado)) {
                quando = a.get("data") + "T" + (criado.length() >= 19 ? criado.substring(11, 19) : criado.length() > 11 ? criado.substring(11) : "");
            } else quando = a.get("criado_em");
            String tipoA = Py.s(a.get("tipo"));
            ev.add(Py.map("quando", quando, "tipo", Py.truthy(a.get("tipo")) ? a.get("tipo") : "Nota", "texto", a.get("descricao"),
                    "por", Py.or(a.get("responsavel"), a.get("criado_por")),
                    "grupo", Py.truthy(a.get("agendada")) ? "tarefa" : (tipoA.equals("Etapa") || tipoA.equals("Tipo") ? "sistema" : "conversa"),
                    "atividade_id", a.get("id")));
        }
        for (Row r : con.execute("SELECT nome, categoria, criado_por, criado_em FROM crm_anexos WHERE oportunidade_id=?", oportId)) {
            String cat = Py.s(r.get("categoria"));
            ev.add(Py.map("quando", r.get("criado_em"), "tipo", "Arquivo", "texto", CATEGORIAS_ANEXO.getOrDefault(cat, cat) + ": " + r.get("nome"),
                    "por", r.get("criado_por"), "grupo", "sistema"));
        }
        for (Row r : con.execute("SELECT id, opcao, preco, status, atualizado_em FROM precificacoes WHERE oportunidade_id=?", oportId)) {
            String texto = "Simulação de preço nº " + r.get("id") + (Py.truthy(r.get("opcao")) ? " (" + r.get("opcao") + ")" : "")
                    + (Py.truthy(r.get("preco")) ? ": " + Py.brl(Py.num(r.get("preco"))) : "")
                    + (Py.truthy(r.get("status")) ? " · " + r.get("status") : "");
            ev.add(Py.map("quando", r.get("atualizado_em"), "tipo", "Simulação", "grupo", "sistema", "por", null, "texto", texto));
        }
        for (Row r : con.execute("SELECT texto, status, criado_por, criado_em, resolvido_por FROM avisos WHERE ref_tipo='crm_oportunidades' AND ref_id=?", oportId)) {
            ev.add(Py.map("quando", r.get("criado_em"), "tipo", "Pedido ao financeiro", "texto", Py.s(r.get("texto")), "por", r.get("criado_por"),
                    "grupo", "sistema", "situacao", "RESOLVIDO".equals(r.get("status")) ? "respondido" : "aguardando o financeiro"));
        }
        if (Py.truthy(o.get("venda_id"))) {
            Row v = con.execute("SELECT id, id_projeto, valor, criado_por, criado_em FROM vendas WHERE id=?", o.get("venda_id")).fetchone();
            if (v != null) {
                ev.add(Py.map("quando", v.get("criado_em"), "tipo", "Venda", "grupo", "venda", "por", v.get("criado_por"),
                        "texto", "Venda nº " + v.get("id") + " registrada: projeto " + Py.s(v.get("id_projeto")) + " no Financeiro"));
            }
        }
        ev.add(Py.map("quando", o.get("criado_em"), "tipo", "Abertura", "texto", "Oportunidade " + Py.s(o.get("numero")) + " aberta",
                "por", o.get("criado_por"), "grupo", "sistema"));
        ev.removeIf(e -> !Py.truthy(e.get("quando")));
        ev.sort(Comparator.comparing((Map<String, Object> e) -> Py.str(e.get("quando"))).reversed());
        abertas.sort(Comparator.comparing((Map<String, Object> a) -> Py.truthy(a.get("data")) ? Py.str(a.get("data")) : "9999")
                .thenComparing(a -> Py.s(a.get("hora"))));
        return Py.map("eventos", ev, "abertas", abertas);
    }

    public static Map<String, Object> pedirFinanceiro(Conexao con, long oportId, Map<String, Object> d) {
        Map<String, Object> o = linha(con, "crm_oportunidades", oportId);
        String texto = txt(d.get("texto"), 2000);
        if (texto == null) throw new IllegalArgumentException("Escreva o que precisa do financeiro.");
        return criarAviso(con, Py.map("titulo", "Pedido do comercial: " + o.get("cliente_nome"), "texto", texto, "setor", "FINANCEIRO",
                "ref_tipo", "crm_oportunidades", "ref_id", o.get("id")));
    }

    // ===================================================================== VENDA -> Financeiro
    static Object cliente(Conexao con, Map<String, Object> o, Map<String, Object> d) {
        Object cid = Py.or(inteiro(d.get("cliente_id")), o.get("cliente_id"));
        if (Py.truthy(cid) && con.execute("SELECT 1 FROM fiscal_tomadores WHERE id=?", cid).fetchone() != null) return cid;
        String doc = soDigitos(Py.or(d.get("cpf_cnpj"), o.get("cpf_cnpj")));
        String nome = Py.s(Py.or(d.get("cliente_nome"), o.get("cliente_nome"))).strip();
        if (!doc.isEmpty()) {
            Row r = con.execute("SELECT id FROM fiscal_tomadores WHERE cpf_cnpj=?", doc).fetchone();
            if (r != null) return r.get("id");
        }
        Map<String, Object> dados = new LinkedHashMap<>();
        for (String k : List.of("telefone", "email", "cidade")) if (Py.truthy(o.get(k))) dados.put(k, o.get(k));
        return con.execute("INSERT INTO fiscal_tomadores (nome, cpf_cnpj, dados, atualizado_em) VALUES (?,?,?,?)", nome, doc.isEmpty() ? null : doc,
                Json.dumps(dados), agora()).lastrowid;
    }

    static List<Map<String, Object>> parcelas(Map<String, Object> d, double valor) {
        List<Map<String, Object>> lista = new ArrayList<>();
        double total = 0;
        List<Object> itens = Py.asList(Py.or(d.get("parcelas"), List.of()));
        for (int i = 1; i <= itens.size(); i++) {
            if (!(itens.get(i - 1) instanceof Map<?, ?> x0)) throw new IllegalArgumentException("Parcelas inválidas.");
            Map<String, Object> x = Py.asMap(x0);
            boolean ent = "entrada".equals(x.get("tipo"));
            String nome = ent ? "Entrada" : "Parcela " + i;
            double v = Py.round(Py.num(x.get("valor")), 2);
            if (v <= 0) throw new IllegalArgumentException(nome + ": informe o valor.");
            String venc = Py.iso(x.get("data_prevista"));
            if (venc == null) throw new IllegalArgumentException(nome + ": informe o vencimento.");
            String forma = txt(x.get("forma"));
            if (forma != null && !ContasBase.FORMAS.contains(forma)) throw new IllegalArgumentException(nome + ": forma de pagamento inválida.");
            lista.add(Py.map("tipo", ent ? "entrada" : "parcela", "valor", v, "data_prevista", venc, "forma", forma, "conta_id", inteiro(x.get("conta_id")),
                    "obs", txt(x.get("obs"))));
            total += v;
        }
        if (!lista.isEmpty() && Math.abs(Py.round(total, 2) - valor) > 0.009) {
            throw new IllegalArgumentException("A entrada e as parcelas somam " + Py.brl(total) + "; a venda é de " + Py.brl(valor)
                    + ". Os valores precisam fechar.");
        }
        return lista;
    }

    record Destino(String tab, Map<String, Object> campos) {}

    static Destino projeto(Map<String, Object> o, Map<String, Object> venda, Object clienteId, List<Map<String, Object>> parcelas) {
        String tipo = Py.str(venda.get("tipo"));
        Object data = venda.get("data"), codigo = venda.get("id_projeto");
        Map<String, Object> base = Py.map("cliente", venda.get("cliente_nome"), "cliente_id", clienteId, "empresa", venda.get("empresa"),
                "vendedor", venda.get("vendedor"), "mod_pagto", venda.get("mod_pagto"),
                "observacao", "Venda nº " + venda.get("id") + " registrada no CRM (" + (Py.truthy(o.get("numero")) ? o.get("numero") : "oportunidade " + o.get("id")) + ").");
        switch (tipo) {
            case "instalacao" -> {
                base.putAll(Py.map("id_projeto", codigo, "inicio", data, "venda_valor", venda.get("valor"), "modulos", venda.get("modulos"),
                        "status_projeto", "A INICIAR", "status_nf", "NÃO EMITIDA"));
                return new Destino("instalacao", base);
            }
            case "manutencao" -> {
                base.putAll(Py.map("id_projeto", codigo, "data", data, "venda_valor", venda.get("valor"), "status_fin", "A INICIAR", "status_nf", "NÃO EMITIDA"));
                return new Destino("manutencao", base);
            }
            case "preventiva" -> {
                long n = parcelas.isEmpty() ? 12 : Math.max(1, parcelas.size());
                Object primeiro = parcelas.isEmpty() ? data : parcelas.get(0).get("data_prevista");
                base.putAll(Py.map("id_contrato", codigo, "venda_valor", venda.get("valor"), "parcelas", n, "primeiro_vencimento", primeiro,
                        "vig_inicio", data, "vig_fim", "", "status_fin", "VIGENTE"));
                return new Destino("preventiva", base);
            }
            default -> {
                base.putAll(Py.map("numero", codigo, "data", data, "valor", venda.get("valor"), "vig_inicio", data, "vig_fim", "", "status_fin", "VIGENTE",
                        "status_nf", "NÃO EMITIDA"));
                return new Destino("seguros", base);
            }
        }
    }

    public static Map<String, Object> registrarVenda(Conexao con, long oportId, Map<String, Object> d, String papel) {
        long vid = Db.comTrava(() -> {
            Map<String, Object> o = linha(con, "crm_oportunidades", oportId);
            if ("GANHO".equals(o.get("etapa")) || con.execute("SELECT 1 FROM vendas WHERE oportunidade_id=?", oportId).fetchone() != null) {
                throw new IllegalArgumentException("Esta oportunidade já tem venda registrada.");
            }
            if ("PERDIDO".equals(o.get("etapa"))) throw new IllegalArgumentException("Oportunidade perdida: reabra antes de registrar a venda.");
            double valor = Py.round(Py.num(d.get("valor")), 2);
            if (valor <= 0) throw new IllegalArgumentException("Informe o valor da venda.");
            String tipo = Py.s(Py.or(d.get("tipo"), o.get("tipo")));
            if (!TIPOS.containsKey(tipo)) throw new IllegalArgumentException("Tipo de venda inválido.");
            String data = Py.iso(d.get("data"));
            if (data == null) data = LocalDate.now().toString();
            List<Map<String, Object>> parcelas = parcelas(d, valor);
            TreeSet<String> formas = new TreeSet<>();
            for (Map<String, Object> p : parcelas) if (Py.truthy(p.get("forma"))) formas.add(Py.str(p.get("forma")));
            Map<String, Object> venda = new LinkedHashMap<>();
            venda.put("oportunidade_id", o.get("id"));
            venda.put("data", data);
            venda.put("tipo", tipo);
            venda.put("empresa", Py.normEmpresa(Py.or(d.get("empresa"), o.get("empresa"))));
            venda.put("cliente_nome", txt(d.get("cliente_nome")) != null ? txt(d.get("cliente_nome")) : o.get("cliente_nome"));
            venda.put("valor", valor);
            venda.put("vendedor", vendedor(Py.or(d.get("vendedor"), o.get("vendedor")), papel, con));
            Object mods = d.get("modulos"), kwp = d.get("potencia_kwp");
            venda.put("modulos", mods != null && !"".equals(mods) ? numero(mods) : o.get("modulos"));
            venda.put("potencia_kwp", kwp != null && !"".equals(kwp) ? numero(kwp) : o.get("potencia_kwp"));
            venda.put("kit", txt(d.get("kit"), 2000));
            venda.put("forma", Json.dumps(parcelas));
            String obs = txt(d.get("obs"), 2000);
            venda.put("obs", obs != null ? obs : (parcelas.isEmpty() ? "Forma de pagamento a combinar com o financeiro." : null));
            venda.put("criado_por", Trilha.lancador());
            venda.put("criado_em", agora());
            if (!Py.truthy(venda.get("vendedor"))) throw new IllegalArgumentException("Informe o vendedor.");
            Object clienteId;
            try {
                clienteId = cliente(con, o, d);
                venda.put("cliente_id", clienteId);
                List<String> cols = new ArrayList<>(venda.keySet());
                venda.put("id", con.executeL("INSERT INTO vendas (" + String.join(",", cols) + ") VALUES (" + marcas(cols.size()) + ")",
                        new ArrayList<>(venda.values())).lastrowid);
                con.commit();
            } catch (RuntimeException e) {
                con.rollback();
                throw e;
            }
            venda.put("mod_pagto", formas.isEmpty() ? null : String.join(", ", formas));
            venda.put("id_projeto", montarId(con, SIGLA.get(tipo), Py.or(o.get("criado_em"), data)));
            Destino dest = projeto(o, venda, clienteId, parcelas);
            String tab = dest.tab();
            Long ref = null;
            try {
                ref = Tabelas.insert(con, tab, dest.campos());
                if (!parcelas.isEmpty() && ContasBase.FP_ORIGENS.contains(tab)) {
                    FormaPagamento.salvar(con, tab, ref, Py.map("parcelas", new ArrayList<Object>(parcelas)));
                }
                con.execute("UPDATE vendas SET destino_tab=?, destino_ref=?, id_projeto=? WHERE id=?", tab, ref, venda.get("id_projeto"), venda.get("id"));
                if (tab.equals("instalacao")) {
                    List<Object> sims = new ArrayList<>();
                    for (Row r : con.execute("SELECT id FROM precificacoes WHERE oportunidade_id=? AND status='FECHADO'", o.get("id"))) sims.add(r.get(0));
                    if (sims.isEmpty()) {
                        for (Row r : con.execute("SELECT id FROM precificacoes WHERE oportunidade_id=? ORDER BY id DESC LIMIT 1", o.get("id"))) sims.add(r.get(0));
                    }
                    for (Object sid : sims) con.execute("UPDATE precificacoes SET projeto_id=? WHERE id=? AND projeto_id IS NULL", ref, sid);
                }
                con.execute("UPDATE crm_oportunidades SET etapa='GANHO', venda_id=?, cliente_id=?, atualizado_em=? WHERE id=?", venda.get("id"), clienteId,
                        agora(), o.get("id"));
                Map<String, Object> reg = new LinkedHashMap<>();
                for (String k : List.of("oportunidade_id", "id_projeto", "tipo", "empresa", "cliente_nome", "valor", "vendedor")) reg.put(k, venda.get(k));
                reg.put("destino", tab + "#" + ref);
                reg.put("parcelas", (long) parcelas.size());
                Trilha.registrar(con, "venda", "vendas", venda.get("id"), null, reg);
                con.commit();
            } catch (RuntimeException e) {
                con.rollback();
                if (ref != null) {
                    con.execute("DELETE FROM contas_parcelas WHERE origem=? AND ref=?", tab, String.valueOf(ref));
                    if (tab.equals("preventiva")) con.execute("DELETE FROM continua WHERE contrato_id=?", ref);
                    con.execute("DELETE FROM " + tab + " WHERE id=?", ref);
                }
                con.execute("DELETE FROM vendas WHERE id=?", venda.get("id"));
                con.commit();
                throw e;
            }
            return Py.toInt(venda.get("id"));
        });
        return obterVenda(con, vid);
    }

    public static Map<String, Object> obterVenda(Conexao con, long vid) {
        Map<String, Object> v = linha(con, "vendas", vid);
        Set<String> nomes = nomesEquipe(con);
        if (nomes != null && !nomes.contains(chave(Py.or(v.get("vendedor"), "")))) throw new SecurityException("Esta venda é de outro vendedor.");
        v.put("parcelas", Json.lista(v.get("forma"), "[]"));
        return v;
    }

    public static List<Map<String, Object>> listarVendas(Conexao con, Map<String, String> q) {
        int ano = Py.truthy(q.get("ano")) ? (int) Py.toInt(q.get("ano")) : LocalDate.now().getYear();
        Map<String, Map<String, Object>> origem = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT v.id, v.destino_tab, v.destino_ref, v.oportunidade_id, v.forma, o.numero FROM vendas v "
                + "LEFT JOIN crm_oportunidades o ON o.id=v.oportunidade_id WHERE v.destino_ref IS NOT NULL")) {
            String tab = "preventiva".equals(r.get("destino_tab")) ? "continua" : Py.str(r.get("destino_tab"));
            origem.put(tab + ":" + Py.toInt(r.get("destino_ref")), Py.map("venda_id", r.get("id"), "oportunidade_id", r.get("oportunidade_id"),
                    "op_numero", r.get("numero"), "parcelas", (long) Json.lista(r.get("forma"), "[]").size()));
        }
        Set<String> nomes = nomesEquipe(con);
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> v : Comercial.vendas(con, ano, null)) {
            if (nomes != null && !nomes.contains(chave(v.get("vendedor")))) continue;
            if (Py.truthy(q.get("vendedor")) && !chave(v.get("vendedor")).equals(chave(q.get("vendedor")))) continue;
            Map<String, Object> x = new LinkedHashMap<>(v);
            x.putAll(origem.getOrDefault(v.get("tab") + ":" + Py.toInt(v.get("id")),
                    Py.map("venda_id", null, "oportunidade_id", null, "op_numero", null, "parcelas", null)));
            out.add(x);
        }
        out.sort(Comparator.comparing((Map<String, Object> x) -> Py.str(x.get("data"))).thenComparing(x -> Py.str(x.get("codigo"))).reversed());
        return out;
    }

    static Map<String, Object> novoRank(Object vendedor) {
        return Py.map("vendedor", vendedor, "vendas", 0L, "valor", 0.0, "modulos", 0.0, "comissao", 0.0, "abertas", 0L, "ganhas", 0L, "perdidas", 0L);
    }

    public static List<Map<String, Object>> ranking(Conexao con, int ano, int mes) {
        Map<String, Map<String, Object>> por = new LinkedHashMap<>();
        for (Map<String, Object> v : Comercial.vendas(con, ano, null)) {
            if (mes != 0 && Py.toInt(v.get("mes")) != mes) continue;
            Map<String, Object> x = por.computeIfAbsent(chave(v.get("vendedor")), k -> novoRank(v.get("vendedor")));
            x.put("vendas", (long) x.get("vendas") + 1);
            x.put("valor", (double) x.get("valor") + Py.num(v.get("valor")));
            x.put("modulos", (double) x.get("modulos") + Py.num(v.get("modulos")));
            x.put("comissao", (double) x.get("comissao") + Py.num(v.get("comissao")));
        }
        String pref = String.format("%04d", ano) + (mes != 0 ? String.format("-%02d", mes) : "");
        for (Row r : con.execute("SELECT vendedor, etapa FROM crm_oportunidades WHERE substr(criado_em,1,?)=?", (long) pref.length(), pref)) {
            if (!Py.truthy(r.get("vendedor"))) continue;
            Map<String, Object> x = por.computeIfAbsent(chave(r.get("vendedor")), k -> novoRank(r.get("vendedor")));
            String k = "GANHO".equals(r.get("etapa")) ? "ganhas" : "PERDIDO".equals(r.get("etapa")) ? "perdidas" : "abertas";
            x.put(k, (long) x.get(k) + 1);
        }
        List<Map<String, Object>> rows = new ArrayList<>(por.values());
        rows.sort(Comparator.comparing((Map<String, Object> x) -> -(double) x.get("valor")).thenComparing(x -> Py.str(x.get("vendedor"))));
        for (int i = 0; i < rows.size(); i++) {
            Map<String, Object> r = rows.get(i);
            r.put("posicao", (long) i + 1);
            r.put("valor", Py.round((double) r.get("valor"), 2));
            r.put("comissao", Py.round((double) r.get("comissao"), 2));
            r.put("modulos", Py.round((double) r.get("modulos"), 2));
            long fech = (long) r.get("ganhas") + (long) r.get("perdidas");
            r.put("conversao", fech != 0 ? Py.round((double) (long) r.get("ganhas") / fech, 4) : null);
            r.put("ticket", (long) r.get("vendas") != 0 ? Py.round((double) r.get("valor") / (long) r.get("vendas"), 2) : null);
            r.put("de", (long) rows.size());
        }
        Set<String> nomes = nomesEquipe(con);
        if (nomes != null) rows.removeIf(r -> !nomes.contains(chave(r.get("vendedor"))));
        return rows;
    }

    // ===================================================================== OBRAS: status por setor
    public static List<Map<String, Object>> painelObras(Conexao con, String setor) {
        if (!SETORES.containsKey(setor)) throw new IllegalArgumentException("Setor inválido.");
        Map<String, Map<String, Object>> st = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT * FROM obra_status WHERE setor=?", setor)) st.put(r.get("vinc_tab") + ":" + Py.toInt(r.get("vinc_ref")), r.dict());
        List<Map<String, Object>> out = new ArrayList<>();
        for (String[] t : new String[][]{{"instalacao", "inicio"}, {"manutencao", "data"}}) {
            if (setor.equals("kit") && !t[0].equals("instalacao")) continue;
            for (Row r : con.execute("SELECT id, id_projeto, cliente, empresa, vendedor, " + t[1] + " AS data FROM " + t[0] + " ORDER BY id DESC").fetchall()) {
                Map<String, Object> s = st.get(t[0] + ":" + Py.toInt(r.get("id")));
                out.add(Py.map("vinc_tab", t[0], "vinc_ref", r.get("id"), "id_projeto", r.get("id_projeto"), "cliente", r.get("cliente"),
                        "empresa", r.get("empresa"), "vendedor", r.get("vendedor"), "data", r.get("data"),
                        "coluna", s != null ? s.get("etapa") : SETORES.get(setor).get(0), "obs", s != null ? s.get("obs") : null,
                        "por", s != null ? s.get("por") : null, "atualizado_em", s != null ? s.get("atualizado_em") : null));
            }
        }
        return out;
    }

    public static Map<String, Object> mudarStatus(Conexao con, Map<String, Object> d) {
        Object tab0 = d.get("vinc_tab");
        Long ref = inteiro(d.get("vinc_ref"));
        String setor = Py.s(d.get("setor"));
        if (!("instalacao".equals(tab0) || "manutencao".equals(tab0)) || ref == null || ref == 0 || !SETORES.containsKey(setor)) {
            throw new IllegalArgumentException("Projeto ou setor inválido.");
        }
        String tab = (String) tab0;
        String etapa = Py.s(d.get("etapa")).toUpperCase();
        if (!SETORES.get(setor).contains(etapa)) throw new IllegalArgumentException("Etapa inválida para este setor.");
        if (con.execute("SELECT 1 FROM " + tab + " WHERE id=?", ref).fetchone() == null) throw new NoSuchElementException("Projeto não encontrado.");
        Db.comTrava(() -> {
            Row antes = con.execute("SELECT etapa FROM obra_status WHERE vinc_tab=? AND vinc_ref=? AND setor=?", tab, ref, setor).fetchone();
            con.execute("INSERT INTO obra_status (vinc_tab, vinc_ref, setor, etapa, obs, por, atualizado_em) VALUES (?,?,?,?,?,?,?) "
                    + "ON CONFLICT (vinc_tab, vinc_ref, setor) DO UPDATE SET etapa=excluded.etapa, obs=excluded.obs, "
                    + "por=excluded.por, atualizado_em=excluded.atualizado_em", tab, ref, setor, etapa, txt(d.get("obs")), Trilha.lancador(), agora());
            Trilha.registrar(con, "status", "obra_status", tab + "#" + ref + "#" + setor, Py.map("etapa", antes != null ? antes.get("etapa") : null),
                    Py.map("etapa", etapa));
            con.commit();
        });
        return Py.map("ok", true);
    }

    // ===================================================================== COMUNICAÇÃO
    public static List<Map<String, Object>> listarAvisos(Conexao con, Map<String, String> q) {
        String sql = "SELECT * FROM avisos";
        List<Object> args = new ArrayList<>();
        if (q != null && Py.truthy(q.get("status"))) {
            sql += " WHERE status=?";
            args.add(q.get("status").toUpperCase());
        }
        return Row.dicts(con.executeL(sql + " ORDER BY id DESC LIMIT 300", args).fetchall());
    }

    public static Map<String, Object> criarAviso(Conexao con, Map<String, Object> d) {
        String titulo = txt(d.get("titulo"), 200);
        if (titulo == null) throw new IllegalArgumentException("Informe o título do aviso.");
        String setor = (txt(d.get("setor")) != null ? txt(d.get("setor")) : "GERAL").toUpperCase();
        if (!SETORES_AVISO.contains(setor)) throw new IllegalArgumentException("Setor inválido.");
        long id = Db.comTrava(() -> {
            long x = con.execute("INSERT INTO avisos (titulo, texto, setor, ref_tipo, ref_id, criado_por, criado_em) VALUES (?,?,?,?,?,?,?)",
                    titulo, txt(d.get("texto"), 4000), setor, txt(d.get("ref_tipo")), inteiro(d.get("ref_id")), Trilha.lancador(), agora()).lastrowid;
            con.commit();
            return x;
        });
        return linha(con, "avisos", id);
    }

    public static Map<String, Object> resolverAviso(Conexao con, long aid, Map<String, Object> d) {
        Db.comTrava(() -> {
            linha(con, "avisos", aid);
            if (Py.truthy(d.get("reabrir"))) con.execute("UPDATE avisos SET status='ABERTO', resolvido_por=NULL, resolvido_em=NULL WHERE id=?", aid);
            else con.execute("UPDATE avisos SET status='RESOLVIDO', resolvido_por=?, resolvido_em=? WHERE id=?", Trilha.lancador(), agora(), aid);
            con.commit();
        });
        return linha(con, "avisos", aid);
    }

    // ===================================================================== opções da tela
    public static Map<String, Object> opcoes(Conexao con) {
        List<Object> contas = new ArrayList<>();
        for (Row r : con.execute("SELECT id, nome FROM contas_fin WHERE ativa=1 AND tipo='Conta corrente' ORDER BY ordem, id")) {
            contas.add(Py.map("id", r.get("id"), "nome", r.get("nome")));
        }
        Map<String, Object> u = Trilha.usuario();
        List<?> abas = u != null && u.get("abas") instanceof List<?> l ? l : List.of();
        List<?> ver = u != null && u.get("abas_ver") instanceof List<?> l ? l : List.of();
        boolean todos = u == null || "admin".equals(u.get("tipo")) || "master".equals(u.get("tipo")) || (abas.contains("pagar") && !ver.contains("pagar"));
        boolean gestao = todos || Trilha.gestor();
        List<String> vend = vendedores(con);
        if (!todos && gestao) {
            Set<String> nomes = nomesEquipe(con);
            Set<String> nn = nomes == null ? Set.of() : nomes;
            vend.removeIf(n -> !nn.contains(chave(n)));
        }
        Map<String, Object> setores = new LinkedHashMap<>(SETORES);
        return Py.map("etapas", ETAPAS, "nomes_etapa", NOMES_ETAPA, "tipos", TIPOS, "setores", setores, "setores_aviso", SETORES_AVISO,
                "formas", ContasBase.FORMAS, "contas", contas, "vendedores", vend, "empresas", List.of("ILUMINAR", "LUMERIS"),
                "conversas", TIPOS_CONVERSA, "eu", u != null ? Py.map("id", u.get("id"), "nome", u.get("nome")) : null, "gestao", gestao,
                "equipe", veEquipe(), "pessoas", todos ? Agenda.pessoas(con, false) : gestao ? Agenda.pessoas(con, true) : new ArrayList<>());
    }

    // ===================================================================== rotas (/api/crm, /api/obras, /api/avisos)
    public static Object rota(Pedido p) {
        Conexao con = p.con();
        String head = p.head(), m = p.method(), sub = p.parte(1), papel = p.papel();
        Map<String, Object> body = p.corpo();
        String p2 = p.parte(2);
        Long rid = !p2.isEmpty() && p2.chars().allMatch(Character::isDigit) ? Long.parseLong(p2) : null;
        int n = p.n();
        try {
            if (head.equals("crm")) {
                if (sub.equals("opcoes") && m.equals("GET")) return opcoes(con);
                if (sub.equals("oportunidades")) {
                    if (n == 2) {
                        if (m.equals("GET")) return listarOportunidades(con, p.q());
                        if (m.equals("POST")) return criarOportunidade(con, body, papel);
                    } else if (rid != null && n == 3) {
                        checarOp(con, rid);
                        if (m.equals("PUT")) return alterarOportunidade(con, rid, body, papel);
                        if (m.equals("DELETE")) return excluirOportunidade(con, rid);
                        if (m.equals("GET")) return obterOportunidade(con, rid);
                    } else if (rid != null && n == 4) {
                        checarOp(con, rid);
                        String acao = p.parte(3);
                        if (acao.equals("anexos") && m.equals("GET")) return listarAnexos(con, rid);
                        if (acao.equals("anexos") && m.equals("POST")) return anexar(con, rid, body);
                        if (acao.equals("simulacoes") && m.equals("GET")) return simulacoes(con, rid);
                        if (acao.equals("atividades") && m.equals("GET")) return atividades(con, rid);
                        if (acao.equals("atividades") && m.equals("POST")) return criarAtividade(con, rid, body, papel);
                        if (acao.equals("linha") && m.equals("GET")) return linhaDoTempo(con, rid);
                        if (acao.equals("vender") && m.equals("POST")) return registrarVenda(con, rid, body, papel);
                        if (acao.equals("pedir-financeiro") && m.equals("POST")) return pedirFinanceiro(con, rid, body);
                    }
                }
                if (sub.equals("atividades") && rid != null && m.equals("PUT")) {
                    Map<String, Object> a = linha(con, "crm_atividades", rid);
                    if (!(Py.truthy(a.get("responsavel_id")) && Trilha.naEquipe(a.get("responsavel_id")))) checarOp(con, a.get("oportunidade_id"));
                    return concluirAtividade(con, rid, body);
                }
                if (sub.equals("anexos") && rid != null && n == 3) {
                    checarOp(con, linha(con, "crm_anexos", rid).get("oportunidade_id"));
                    if (m.equals("GET")) return baixarAnexo(con, rid);
                    if (m.equals("DELETE")) return excluirAnexo(con, rid);
                }
                if (sub.equals("vendas") && m.equals("GET")) return rid != null ? obterVenda(con, rid) : listarVendas(con, p.q());
                if (sub.equals("rank")) return RankingTv.rota(p);
                if (sub.equals("ranking") && m.equals("GET")) {
                    return ranking(con, Py.truthy(p.q().get("ano")) ? (int) Py.toInt(p.q().get("ano")) : LocalDate.now().getYear(),
                            Py.truthy(p.q().get("mes")) ? (int) Py.toInt(p.q().get("mes")) : 0);
                }
            }
            if (head.equals("obras")) {
                if (sub.equals("painel") && m.equals("GET")) return painelObras(con, Py.truthy(p.q().get("setor")) ? p.q().get("setor") : "instalacao");
                if (sub.equals("status") && m.equals("PUT")) return mudarStatus(con, body);
                if (sub.equals("projetos")) return ProjetoStatus.rota(p);
                if (sub.startsWith("servicos")) return Instalacoes.rota(p);
                if (sub.startsWith("protocolos")) return Protocolos.rota(p);
            }
            if (head.equals("avisos")) {
                Long aid = !sub.isEmpty() && sub.chars().allMatch(Character::isDigit) ? Long.parseLong(sub) : null;
                if (m.equals("GET") && aid == null) return listarAvisos(con, p.q());
                if (m.equals("POST") && aid == null) return criarAviso(con, body);
                if (m.equals("PUT") && aid != null) return resolverAviso(con, aid, body);
            }
        } catch (NoSuchElementException e) {
            throw new IllegalArgumentException(e.getMessage());
        }
        throw new NoSuchElementException("Rota não encontrada.");
    }
}
