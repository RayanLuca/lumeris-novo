package br.com.lumeris.erp.seguranca;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Json;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.base.Segredo;
import br.com.lumeris.erp.base.Totp;
import br.com.lumeris.erp.base.Trilha;
import com.google.zxing.BarcodeFormat;
import com.google.zxing.EncodeHintType;
import com.google.zxing.common.BitMatrix;
import com.google.zxing.qrcode.QRCodeWriter;
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel;
import java.security.SecureRandom;
import java.text.Normalizer;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Login de cada funcionário e quadro de acessos (acesso_usuarios.py, 27/11 e 8/12/2026): níveis (acesso total, gestor
 * de área, colaborador), abas liberadas (ver e editar ou só ver), funções especiais e modelos prontos. As permissões são
 * conferidas no servidor, rota a rota (podeOperacional), não só escondidas na tela.
 */
public final class AcessoUsuarios {
    private AcessoUsuarios() {}

    public static final int ERROS_BLOQUEIO = 5;
    public static final int NOVA_SENHA_MIN = 8;
    public static final List<String> TIPOS = List.of("admin", "master", "operacional");
    public static final int ADMIN_SENHA_MIN = 12;
    public static final int ADMIN_ESPERA_MIN = 15;
    public static final String PRECISA_CODIGO = "precisa_codigo";

    /** Abas que podem ser liberadas: {chave, rótulo, grupo}. */
    public static final List<String[]> ABAS = List.of(
            new String[]{"comercial", "Comercial", "Relatórios"}, new String[]{"financeiro", "DRE Financeiro", "Relatórios"},
            new String[]{"dre_contabil", "DRE Contábil", "Relatórios"}, new String[]{"planejamento", "Fluxo de Planejamento", "Relatórios"},
            new String[]{"avisos", "Comunicação", "Rotina"},
            new String[]{"crm", "CRM e oportunidades", "Comercial"}, new String[]{"vendas", "Vendas e ranking", "Comercial"},
            new String[]{"precificacao", "Precificação", "Comercial"}, new String[]{"clientes", "Cadastro de clientes", "Comercial"},
            new String[]{"protocolos", "Central de Protocolos", "Projetos"}, new String[]{"obras", "Status dos projetos (e Status Vendas)", "Projetos"},
            new String[]{"instalacoes", "Instalações", "Instalação"},
            new String[]{"instalacao", "Projetos instalação", "Financeiro"}, new String[]{"manutencao", "Projetos manutenção", "Financeiro"},
            new String[]{"continua", "Manutenção Preventiva", "Financeiro"}, new String[]{"seguro", "Seguro", "Financeiro"},
            new String[]{"monitoramento", "Monitoramento", "Financeiro"}, new String[]{"projeto360", "Projeto 360°", "Financeiro"},
            new String[]{"conciliacao", "Conciliação bancária", "Banco"}, new String[]{"pagar", "Contas a pagar", "Banco"},
            new String[]{"receber", "Contas a receber", "Banco"}, new String[]{"extrato", "Extrato de movimentações", "Banco"},
            new String[]{"custos", "Contas fixas", "Banco"}, new String[]{"fluxo", "Fluxo de caixa", "Banco"},
            new String[]{"fiscal", "Painel fiscal", "Fiscal"}, new String[]{"fiscal_emitidas", "Notas emitidas", "Fiscal"},
            new String[]{"fiscal_recebidas", "Notas recebidas", "Fiscal"},
            new String[]{"estoque", "Estoque, Produtos e Fornecedores", "Instalação"},
            new String[]{"entregas", "Entrega técnica", "Instalação"},
            new String[]{"campo", "App de campo (equipe e projetos)", "Instalação"},
            new String[]{"presenca", "Controle de presença", "Instalação"}, new String[]{"rh", "RH e Pessoas", "Pessoas"},
            new String[]{"folha", "Folha de pagamento", "Pessoas"});
    public static final List<String> CHAVES_ABAS = ABAS.stream().map(a -> a[0]).toList();

    public static final List<String[]> NIVEIS = List.of(new String[]{"total", "Acesso total"}, new String[]{"gestor", "Gestor de área"},
            new String[]{"colaborador", "Colaborador"});
    public static final List<String[]> FUNCOES = List.of(
            new String[]{"travar_agenda", "Travar a agenda de todos", "Agenda"},
            new String[]{"ver_agenda_todos", "Ver a agenda de todos (sem mexer)", "Agenda"},
            new String[]{"ver_salarios", "Ver salários e custo por pessoa", "Pessoas"});
    public static final List<String> CHAVES_FUNCOES = FUNCOES.stream().map(f -> f[0]).toList();

    public static final Set<String> ABAS_COM_PLANO = Set.of("comercial", "financeiro", "dre_contabil", "planejamento",
            "instalacao", "manutencao", "continua", "seguro", "monitoramento", "clientes", "projeto360", "precificacao",
            "conciliacao", "pagar", "receber", "extrato", "custos", "fluxo", "fiscal", "fiscal_emitidas", "fiscal_recebidas");

    // --------------------------------------------------------------------- rotas de cada aba
    /** Regra: métodos (null = todos), prefixo, exato. */
    record Regra(List<String> metodos, String prefixo, boolean exato) {}

    private static final List<String> G = List.of("GET"), P = List.of("POST"), PUT = List.of("PUT");

    private static Regra r(List<String> m, String p, boolean e) {
        return new Regra(m, p, e);
    }

    private static final List<Regra> CRUD = List.of(r(G, "banco/opcoes", true), r(G, "fiscal/tomadores", true), r(P, "fiscal/tomadores", true),
            r(G, "comercial", true));
    private static final List<Regra> BANCO = List.of(r(G, "banco/opcoes", true), r(G, "banco/centros-custo", true), r(G, "banco/contas", true));
    private static final List<Regra> PROJETO_DRE = List.of(r(G, "projeto-dre", true), r(G, "export/projeto-dre.xlsx", true));

    @SafeVarargs
    private static List<Regra> junta(List<Regra>... ls) {
        List<Regra> out = new ArrayList<>();
        for (List<Regra> l : ls) out.addAll(l);
        return out;
    }

    private static List<Regra> tabProjeto(String tabela, boolean forma) {
        List<Regra> r = junta(CRUD, PROJETO_DRE, List.of(r(null, tabela, false), r(G, "estoque/projeto/" + tabela, false)));
        if (forma) r.add(r(null, "forma-pagamento/" + tabela, false));
        return r;
    }

    public static final Map<String, List<Regra>> REGRAS = new HashMap<>();

    static {
        REGRAS.put("crm", List.of(r(G, "crm/opcoes", true), r(null, "crm/oportunidades", false), r(PUT, "crm/atividades", false),
                r(List.of("GET", "DELETE"), "crm/anexos", false), r(G, "crm/vendas", false), r(G, "crm/ranking", true),
                r(G, "fiscal/tomadores", true)));
        REGRAS.put("vendas", List.of(r(G, "crm/opcoes", true), r(G, "crm/vendas", false), r(G, "crm/ranking", true), r(null, "crm/rank", false)));
        REGRAS.put("campo", List.of(r(null, "campo/pessoas", false), r(G, "campo/projetos", true), r(P, "campo/buscar", true),
                r(G, "campo/andamento", true), r(G, "entrega/projetos", true)));
        REGRAS.put("obras", List.of(r(G, "crm/opcoes", true), r(G, "obras/painel", true), r(PUT, "obras/status", true),
                r(List.of("GET", "PUT"), "obras/projetos", false)));
        REGRAS.put("instalacoes", List.of(r(null, "obras/servicos", false), r(G, "obras/servicos-opcoes", true)));
        REGRAS.put("protocolos", List.of(r(G, "crm/opcoes", true), r(null, "obras/protocolos", false), r(G, "obras/painel", true),
                r(G, "obras/protocolos-opcoes", true), r(null, "obras/protocolos-listas", false)));
        REGRAS.put("avisos", List.of(r(G, "crm/opcoes", true), r(null, "avisos", false)));
        REGRAS.put("comercial", junta(CRUD, List.of(r(null, "operacional", false), r(G, "comercial/orcado", true), r(G, "comercial/regras", true))));
        REGRAS.put("financeiro", junta(PROJETO_DRE, List.of(r(G, "dre", false), r(G, "resumo", true), r(G, "kpis", true),
                r(PUT, "kpis/metas", true), r(G, "painel/composicao", true), r(null, "relatorio", true), r(G, "fluxo", true),
                r(G, "export/relatorio.xlsx", true), r(G, "banco/contas", true), r(G, "contas", true), r(G, "instalacao", true),
                r(G, "manutencao", true))));
        REGRAS.put("dre_contabil", List.of(r(G, "dre-contabil", true)));
        REGRAS.put("planejamento", List.of(r(G, "planejamento", true)));
        REGRAS.put("projeto360", junta(PROJETO_DRE, List.of(r(G, "instalacao", true), r(G, "manutencao", true), r(G, "estoque/saidas", true),
                r(G, "pessoas/escala", true), r(G, "pessoas/rateio", true))));
        REGRAS.put("precificacao", List.of(r(null, "precificacao", false)));
        REGRAS.put("instalacao", tabProjeto("instalacao", true));
        REGRAS.put("manutencao", tabProjeto("manutencao", true));
        REGRAS.put("continua", junta(tabProjeto("preventiva", false), List.of(r(null, "continua", false))));
        REGRAS.put("seguro", tabProjeto("seguros", true));
        REGRAS.put("monitoramento", tabProjeto("seguros", true));
        REGRAS.put("clientes", List.of(r(null, "fiscal/tomadores", false)));
        REGRAS.put("custos", junta(CRUD, BANCO, List.of(r(null, "custos", false))));
        REGRAS.put("pagar", junta(BANCO, List.of(r(G, "contas", true), r(null, "custos/preparar-mes", true))));
        REGRAS.put("receber", junta(BANCO, List.of(r(G, "contas", true), r(null, "custos/preparar-mes", true), r(G, "contas/boleto", false))));
        REGRAS.put("conciliacao", junta(BANCO, List.of(r(G, "conciliacao", true), r(null, "banco/contas", false), r(null, "banco/ajustar", true),
                r(null, "banco/buscar", true), r(null, "banco/conciliar", true), r(null, "banco/conciliar-sugestoes", true),
                r(null, "banco/desvincular", true), r(null, "banco/mov", false))));
        REGRAS.put("extrato", junta(BANCO, List.of(r(G, "banco/extrato", true))));
        REGRAS.put("fluxo", junta(BANCO, List.of(r(G, "banco/fluxo", true), r(G, "fluxo", true))));
        REGRAS.put("fiscal", List.of(r(G, "fiscal/painel", true), r(G, "fiscal/opcoes", true), r(G, "fiscal/agenda", true),
                r(G, "fiscal/apuracao", true), r(null, "fiscal/simular", true), r(G, "fiscal/sefaz-status", true), r(null, "fiscal/inutilizar", true)));
        REGRAS.put("fiscal_emitidas", List.of(r(G, "fiscal/opcoes", true), r(null, "fiscal/notas", false), r(null, "fiscal/validar", true),
                r(G, "fiscal/cliente-projeto", true), r(G, "fiscal/tomadores", true), r(G, "fiscal/planilha-notas", true),
                r(G, "fiscal/config/modelo", false)));
        REGRAS.put("fiscal_recebidas", List.of(r(G, "fiscal/opcoes", true), r(null, "fiscal/recebidas", false)));
        REGRAS.put("presenca", List.of(r(List.of("GET", "PUT"), "pessoas/presenca", true), r(P, "pessoas/alocar", true),
                r(null, "pessoas/escala", false), r(P, "pessoas/confirmar", true)));
        REGRAS.put("rh", List.of(r(null, "pessoas", false), r(null, "rh", false), r(G, "estoque/saidas", true), r(G, "export/funcionarios.xlsx", true)));
        REGRAS.put("folha", List.of(r(null, "pessoas/folha", false), r(null, "pessoas/contabil", false), r(G, "pessoas/rateio", true),
                r(G, "pessoas/presenca", true), r(P, "pessoas/confirmar", true), r(G, "pessoas/funcionarios", true),
                r(G, "pessoas/rescisoes", true), r(null, "pessoas/bonus", false)));
    }

    static final List<String> SEMPRE = List.of("ping", "sessao", "logout", "meta");
    static final List<String> CAMPOS_CUSTO_PESSOA = List.of("valor", "valor_hora", "base");
    static final Set<String> PARAMS_TELA = Set.of("ano", "mes_fechamento");
    static final List<String> NUNCA = List.of("acesso", "trilha", "backup", "importar", "dados-mensais", "categorias", "depara", "plano",
            "empresas", "custos_modelo", "lancamentos");

    static boolean casa(String p, String method, Regra r) {
        if (r.metodos() != null && !r.metodos().contains(method)) return false;
        return p.equals(r.prefixo()) || (!r.exato() && p.startsWith(r.prefixo() + "/"));
    }

    /** 'pagar' ou 'receber' de um título (origem + ref). */
    public static String tipoConta(Conexao con, Object origem, Object ref) {
        String o = Py.s(origem);
        if (ORIGENS_PROJETO.contains(o)) return "receber";
        if (o.equals("custo")) return "pagar";
        if (o.equals("lancamento")) {
            long id;
            try {
                id = Py.toInt(ref);
            } catch (RuntimeException e) {
                return null;
            }
            Row r = con.execute("SELECT tipo FROM lancamentos WHERE id=?", id).fetchone();
            if (r == null) return null;
            return switch (Py.s(r.get("tipo"))) {
                case "Pagar" -> "pagar";
                case "Receber" -> "receber";
                default -> null;
            };
        }
        return null;
    }

    /** contas_base.ORIGENS_PROJETO */
    public static final List<String> ORIGENS_PROJETO = List.of("instalacao", "manutencao", "continua", "seguros");

    static boolean contasOk(Set<String> abas, String method, String p, Object body, Conexao con) {
        Set<String> tem = new LinkedHashSet<>();
        for (String t : List.of("pagar", "receber")) if (abas.contains(t)) tem.add(t);
        if (tem.isEmpty()) return false;
        if (tem.size() == 2) return true;
        String sub = p.contains("/") ? p.split("/", 2)[1] : "";
        Map<String, Object> b = body instanceof Map<?, ?> ? Py.asMap(body) : new LinkedHashMap<>();
        if (sub.equals("nova")) return tem.contains(Py.s(b.get("tipo")).toLowerCase());
        if (sub.equals("contrato-continuo")) return tem.contains("receber");
        Object itensO = (sub.equals("excluir") || sub.equals("baixar-lote")) ? b.get("itens") : null;
        List<Object> itens = itensO instanceof List<?> l && !l.isEmpty() ? Py.asList(itensO) : List.of(b);
        for (Object i : itens) {
            if (!(i instanceof Map<?, ?> m)) return false;
            if (!tem.contains(tipoConta(con, m.get("origem"), m.get("ref")))) return false;
        }
        return true;
    }

    /** path sem /api/. True se alguma aba liberada usa esta rota. Aba "só ver" vale só para GET. */
    public static boolean podeOperacional(Collection<String> abas0, String method, String path, Object body, Conexao con, Collection<String> abasVer) {
        Set<String> abas = new LinkedHashSet<>(abas0 == null ? List.of() : abas0);
        Set<String> todas = new LinkedHashSet<>(abas);
        if (!method.equals("GET") && abasVer != null) abas.removeAll(abasVer);
        String p = Acesso.strip(path);
        if (SEMPRE.contains(p) || p.equals("acesso/minha-senha")) return true;
        if (p.equals("agenda") || p.startsWith("agenda/")) return true;
        if (method.equals("GET") && (p.equals("params") || (p.startsWith("consulta/") && p.split("/", -1).length == 3))) return true;
        if (p.equals("params") && method.equals("PUT")) {
            return !todas.isEmpty() && body instanceof Map<?, ?> m && !m.isEmpty() && PARAMS_TELA.containsAll(Py.asMap(m).keySet());
        }
        if ((p.startsWith("fiscal/config") && !method.equals("GET")) || (p.startsWith("banco/contas/") && p.contains("/api") && method.equals("PUT"))
                || NUNCA.contains(p.split("/")[0])) return false;
        if ((p.equals("contas") || p.startsWith("contas/")) && !method.equals("GET")) return con != null && contasOk(abas, method, p, body, con);
        if ((abas.contains("estoque") && (p.equals("estoque") || p.startsWith("estoque/"))) || (abas.contains("entregas") && p.startsWith("entrega/"))) {
            return abas.contains("pagar") || Acesso.operadorPode(method, p);
        }
        for (String aba : abas) {
            for (Regra r : REGRAS.getOrDefault(aba, List.of())) if (casa(p, method, r)) return true;
        }
        return false;
    }

    public static final Map<String, Set<String>> ABAS_DO_PROJETO = Map.of(
            "instalacao", Set.of("instalacao", "projeto360", "financeiro"),
            "manutencao", Set.of("manutencao", "projeto360", "financeiro"),
            "continua", Set.of("continua", "financeiro"));

    public static boolean projetoDreOk(Collection<String> abas, String sub, Map<String, String> q) {
        if (!sub.equals("projeto-dre") && !sub.equals("export/projeto-dre.xlsx")) return true;
        Set<String> s = new HashSet<>(ABAS_DO_PROJETO.getOrDefault(Py.s(q == null ? null : q.get("tab")), Set.of()));
        s.retainAll(abas == null ? List.of() : abas);
        return !s.isEmpty();
    }

    @SuppressWarnings("unchecked")
    static List<String> abasDe(Map<String, Object> u) {
        return (List<String>) u.getOrDefault("abas", List.of());
    }

    @SuppressWarnings("unchecked")
    static List<String> listaS(Map<String, Object> u, String k) {
        Object v = u.get(k);
        return v instanceof List<?> l ? (List<String>) l : List.of();
    }

    /** Papel passado ao route(): admin, master, financeiro (operacional com Contas a pagar) ou operador. */
    public static String papelRotas(Map<String, Object> u) {
        String tipo = Py.s(u.get("tipo"));
        if (tipo.equals("admin")) return "admin";
        if (tipo.equals("master")) return "master";
        return abasDe(u).contains("pagar") && !listaS(u, "abas_ver").contains("pagar") ? "financeiro" : "operador";
    }

    public static String rotulo(Map<String, Object> u) {
        return u.get("usuario") + " (" + u.get("tipo") + ")";
    }

    private static Object empresaPainel(Object e) {
        if (!(e instanceof Map<?, ?>)) return e;
        Map<String, Object> m = new LinkedHashMap<>(Py.asMap(e));
        Object c = m.get("certificado");
        if (c instanceof Map<?, ?> cm) {
            Map<String, Object> cc = new LinkedHashMap<>();
            for (String k : List.of("titular", "valido_ate", "dias_para_vencer", "situacao")) cc.put(k, cm.get(k));
            m.put("certificado", cc);
        }
        Map<String, Object> integ = new LinkedHashMap<>();
        for (Map.Entry<String, Object> s : Py.asMap(Py.or(m.get("integracoes"), new LinkedHashMap<>())).entrySet()) {
            if (s.getValue() instanceof Map<?, ?> i) {
                Map<String, Object> ii = new LinkedHashMap<>();
                for (String k : List.of("servico", "provedor", "ambiente", "ativo")) ii.put(k, i.get(k));
                integ.put(s.getKey(), ii);
            }
        }
        m.put("integracoes", integ);
        return m;
    }

    /** O que o operacional não pode ver nas rotas que pode usar. */
    public static Object filtrarResposta(Map<String, Object> u, String sub, Object res) {
        List<String> abas = abasDe(u);
        String tipo = Py.s(u.get("tipo"));
        if (tipo.equals("admin")) {
            if (sub.equals("meta") && res instanceof Map<?, ?> m) {
                Map<String, Object> out = new LinkedHashMap<>(Py.asMap(m));
                out.put("usuario", publico(u));
                return out;
            }
            return res;
        }
        if (sub.equals("meta") && res instanceof Map<?, ?> m0) {
            Map<String, Object> m = Py.asMap(m0);
            if (tipo.equals("master")) {
                Map<String, Object> out = new LinkedHashMap<>(m);
                out.put("papel", "master");
                out.put("usuario", publico(u));
                return out;
            }
            boolean financeiro = abas.stream().anyMatch(ABAS_COM_PLANO::contains);
            Map<String, Object> p = Py.asMap(m.get("params"));
            Map<String, Object> base = financeiro ? new LinkedHashMap<>(m) : Py.map("plano", List.of(), "empresas", List.of(), "categorias", List.of(),
                    "subcategorias", List.of(), "categoria_codigo", Map.of(), "params", Py.map("ano", p.get("ano"), "mes_fechamento", p.get("mes_fechamento")));
            base.put("versao", m.get("versao"));
            base.put("banco", "");
            base.put("pasta_backup", "");
            base.put("papel", "usuario");
            base.put("usuario", publico(u));
            return base;
        }
        if (tipo.equals("master")) return res;
        if (sub.equals("fiscal/painel") && res instanceof Map<?, ?> m) {
            Map<String, Object> out = new LinkedHashMap<>(Py.asMap(m));
            List<Object> emps = new ArrayList<>();
            for (Object e : Py.asList(Py.or(out.get("empresas"), List.of()))) emps.add(empresaPainel(e));
            out.put("empresas", emps);
            res = out;
        }
        if ((sub.equals("fiscal/config/modelo") || sub.startsWith("fiscal/config/modelo/")) && res instanceof Map<?, ?> m) {
            res = Py.map("modelos", Py.or(m.get("modelos"), List.of()));
        }
        if (sub.equals("comercial/orcado") && res instanceof Map<?, ?> m && !abas.contains("financeiro")) {
            Map<String, Object> out = new LinkedHashMap<>(Py.asMap(m));
            out.put("cac", null);
            res = out;
        }
        boolean folha = abas.contains("rh") || abas.contains("folha") || listaS(u, "funcoes").contains("ver_salarios");
        if (!folha && sub.equals("pessoas/presenca") && res instanceof Map<?, ?> m) {
            Map<String, Object> mm = Py.asMap(m);
            List<Object> fs = new ArrayList<>();
            for (Object f : Py.asList(mm.getOrDefault("funcionarios", List.of()))) {
                Map<String, Object> ff = new LinkedHashMap<>(Py.asMap(f));
                Acesso.CAMPOS_RH.forEach(ff::remove);
                fs.add(ff);
            }
            mm.put("funcionarios", fs);
        }
        if (!folha && sub.equals("pessoas/rateio") && res instanceof List<?> l) {
            List<Object> out = new ArrayList<>();
            for (Object x : l) {
                if (!(x instanceof Map<?, ?>)) continue;
                Map<String, Object> xx = new LinkedHashMap<>(Py.asMap(x));
                CAMPOS_CUSTO_PESSOA.forEach(xx::remove);
                out.add(xx);
            }
            res = out;
        }
        if (!abas.contains("pagar") && (sub.equals("estoque/nf/ler") || sub.startsWith("estoque/nf/fila/")) && res instanceof Map<?, ?> m) {
            Map<String, Object> mm = Py.asMap(m);
            mm.put("contas", new ArrayList<>());
            if (mm.get("conta_auto") instanceof Map<?, ?> ca) mm.put("conta_auto", Py.map("modo", ca.get("modo"), "texto", ca.get("texto")));
        }
        if (sub.equals("contas") && res instanceof Map<?, ?> m && !abas.contains("financeiro")) {
            Set<String> tem = new HashSet<>();
            for (String t : List.of("pagar", "receber")) if (abas.contains(t)) tem.add(t);
            if (tem.size() != 2) {
                Map<String, Object> mm = Py.asMap(m);
                List<Object> itens = new ArrayList<>();
                for (Object i : Py.asList(mm.getOrDefault("itens", List.of()))) if (tem.contains(Py.s(Py.asMap(i).get("tipo")))) itens.add(i);
                mm.put("itens", itens);
            }
        }
        return res;
    }

    // --------------------------------------------------------------------- cadastro
    static String agora() {
        return LocalDateTime.now().withNano(0).format(DateTimeFormatter.ISO_LOCAL_DATE_TIME);
    }

    static List<Object> listaJson(Object txt) {
        try {
            Object v = Json.ler(Py.truthy(txt) ? Py.str(txt) : "[]");
            return v instanceof List<?> ? Py.asList(v) : new ArrayList<>();
        } catch (RuntimeException e) {
            return new ArrayList<>();
        }
    }

    static List<String> abasTxt(Object txt) {
        List<String> out = new ArrayList<>();
        for (Object a : listaJson(txt)) if (a instanceof String s && CHAVES_ABAS.contains(s)) out.add(s);
        return out;
    }

    static List<Long> ids(Object txt) {
        List<Long> out = new ArrayList<>();
        for (Object x : listaJson(txt)) {
            try {
                out.add(Py.toInt(x));
            } catch (RuntimeException ignored) {
                // inválido
            }
        }
        return out;
    }

    static Map<String, Object> linha(Row r) {
        if (r == null) return null;
        Map<String, Object> d = r.dict();
        List<String> abas = abasTxt(d.get("abas"));
        d.put("abas", abas);
        List<String> ver = new ArrayList<>();
        for (String a : abasTxt(d.get("abas_ver"))) if (abas.contains(a)) ver.add(a);
        d.put("abas_ver", ver);
        List<String> fs = new ArrayList<>();
        for (Object f : listaJson(d.get("funcoes"))) if (f instanceof String s && CHAVES_FUNCOES.contains(s)) fs.add(s);
        d.put("funcoes", fs);
        List<String> areas = new ArrayList<>();
        for (Object a : listaJson(d.get("areas"))) if (!Py.str(a).strip().isEmpty()) areas.add(Py.str(a));
        d.put("areas", areas);
        d.put("equipe_mais", ids(d.get("equipe_mais")));
        d.put("equipe_menos", ids(d.get("equipe_menos")));
        d.put("gestor", Py.truthy(d.get("gestor")) && "operacional".equals(d.get("tipo")));
        return d;
    }

    public static String nivel(Map<String, Object> u) {
        String t = Py.s(u.get("tipo"));
        return (t.equals("admin") || t.equals("master")) ? "total" : Py.truthy(u.get("gestor")) ? "gestor" : "colaborador";
    }

    static String semAcento(String s) {
        return Normalizer.normalize(s, Normalizer.Form.NFKD).replaceAll("\\p{M}", "");
    }

    static String chaveArea(Object a) {
        return semAcento(Py.s(a)).strip().toLowerCase();
    }

    @SuppressWarnings("unchecked")
    public static Set<Long> equipeDe(Conexao con, Map<String, Object> u) {
        String tipo = Py.s(u.get("tipo"));
        if (tipo.equals("admin") || tipo.equals("master")) return null;
        long uid = Py.toInt(u.get("id"));
        Set<Long> ids = new TreeSet<>();
        ids.add(uid);
        if (!Py.truthy(u.get("gestor"))) return ids;
        Set<String> areas = new HashSet<>();
        for (Object a : (List<Object>) u.getOrDefault("areas", List.of())) areas.add(chaveArea(a));
        if (!areas.isEmpty()) {
            for (Row r : con.execute("SELECT a.id, f.area FROM acesso_usuarios a JOIN funcionarios f ON f.id=a.func_id WHERE a.tipo='operacional'")) {
                if (areas.contains(chaveArea(r.get("area")))) ids.add(r.lng("id"));
            }
        }
        Set<Long> validos = new HashSet<>();
        for (Row r : con.execute("SELECT id FROM acesso_usuarios WHERE tipo='operacional'")) validos.add(r.lng("id"));
        for (Object x : (List<Object>) u.getOrDefault("equipe_mais", List.of())) if (validos.contains(Py.toInt(x))) ids.add(Py.toInt(x));
        for (Object x : (List<Object>) u.getOrDefault("equipe_menos", List.of())) ids.remove(Py.toInt(x));
        ids.add(uid);
        return ids;
    }

    /** O que vai em Trilha.USUARIO a cada pedido. */
    public static Map<String, Object> contexto(Conexao con, Map<String, Object> u) {
        Map<String, Object> d = new LinkedHashMap<>();
        for (String k : List.of("id", "nome", "tipo", "abas")) d.put(k, u.get(k));
        d.put("abas_ver", new ArrayList<>(listaS(u, "abas_ver")));
        d.put("funcoes", new ArrayList<>(listaS(u, "funcoes")));
        d.put("gestor", nivel(u).equals("gestor"));
        Set<Long> eq = equipeDe(con, u);
        d.put("equipe", eq == null ? null : new ArrayList<>(eq));
        return d;
    }

    public static Map<String, Object> publico(Map<String, Object> u) {
        return Py.map("id", u.get("id"), "usuario", u.get("usuario"), "nome", u.get("nome"), "tipo", u.get("tipo"),
                "abas", new ArrayList<>(abasDe(u)), "abas_ver", new ArrayList<>(listaS(u, "abas_ver")),
                "funcoes", new ArrayList<>(listaS(u, "funcoes")), "nivel", nivel(u));
    }

    static boolean funcAtivo(Conexao con, Object funcId) {
        if (funcId == null) return true;
        Row r = con.execute("SELECT ativo, desligamento FROM funcionarios WHERE id=?", funcId).fetchone();
        if (r == null || !Py.truthy(r.get("ativo"))) return false;
        String d = Py.s(r.get("desligamento"));
        if (d.length() > 10) d = d.substring(0, 10);
        return d.isEmpty() || d.compareTo(LocalDate.now().toString()) > 0;
    }

    public static Map<String, Object> obter(Conexao con, Object uid) {
        return Db.comTrava(() -> linha(con.execute("SELECT * FROM acesso_usuarios WHERE id=?::bigint", uid).fetchone()));
    }

    public static Map<String, Object> usuarioValido(Conexao con, Object uid) {
        if (uid == null) return null;
        Map<String, Object> u = obter(con, uid);
        if (u == null || Py.truthy(u.get("bloqueado")) || !TIPOS.contains(Py.s(u.get("tipo"))) || !funcAtivo(con, u.get("func_id"))) return null;
        if ("admin".equals(u.get("tipo")) && !(Py.truthy(u.get("senha_hash")) && Py.truthy(u.get("totp_cifrado")))) return null;
        return u;
    }

    static String gerarUsuario(Conexao con, String nome) {
        StringBuilder b = new StringBuilder();
        for (char ch : semAcento(nome).toLowerCase().toCharArray()) b.append(Character.isLetterOrDigit(ch) ? ch : ' ');
        List<String> partes = new ArrayList<>();
        for (String p : b.toString().split("\\s+")) if (!p.isEmpty()) partes.add(p);
        if (partes.isEmpty()) throw new IllegalArgumentException("Informe o nome.");
        String base = partes.size() == 1 ? partes.get(0) : partes.get(0) + "." + partes.get(partes.size() - 1);
        String u = base;
        int n = 2;
        while (con.execute("SELECT 1 FROM acesso_usuarios WHERE usuario=?", u).fetchone() != null) {
            u = base + n;
            n++;
        }
        return u;
    }

    private static final SecureRandom RND = new SecureRandom();

    public static String gerarSenha() {
        StringBuilder s = new StringBuilder();
        for (int i = 0; i < 8; i++) s.append(RND.nextInt(10));
        return s.toString();
    }

    static List<String> limpaAbas(Object abas) {
        if (!(abas instanceof List<?> l)) throw new IllegalArgumentException("Lista de abas inválida.");
        List<String> fora = new ArrayList<>();
        for (Object a : l) if (!(a instanceof String s && CHAVES_ABAS.contains(s))) fora.add(Py.str(a));
        if (!fora.isEmpty()) throw new IllegalArgumentException("Aba que não pode ser liberada: " + String.join(", ", fora) + ".");
        List<String> out = new ArrayList<>();
        for (String a : CHAVES_ABAS) if (l.contains(a)) out.add(a);
        return out;
    }

    static void podeGerir(boolean quemAdmin, String alvoTipo) {
        if ("admin".equals(alvoTipo)) {
            throw new SecurityException("O administrador só é configurado na tela do próprio servidor (ou pelo RESETAR_ADMIN).");
        }
        if ("master".equals(alvoTipo) && !quemAdmin) throw new SecurityException("Só o computador principal cria, altera ou remove um usuário master.");
    }

    public static Map<String, Object> listar(Conexao con) {
        List<Map<String, Object>> us = new ArrayList<>();
        Db.comTrava(() -> {
            for (Row r : con.execute("SELECT * FROM acesso_usuarios WHERE tipo<>'admin' ORDER BY nome COLLATE NOCASE")) us.add(linha(r));
        });
        List<Map<String, Object>> funcs = Row.dicts(con.execute("SELECT id, nome, area, funcao, ativo, desligamento FROM funcionarios ORDER BY nome COLLATE NOCASE").fetchall());
        Set<Object> ativos = new HashSet<>();
        Map<Object, Object> areaDe = new HashMap<>();
        for (Map<String, Object> f : funcs) {
            if (funcAtivo(con, f.get("id"))) ativos.add(f.get("id"));
            areaDe.put(f.get("id"), f.get("area"));
        }
        Map<Long, String> nomes = new HashMap<>();
        for (Map<String, Object> u : us) nomes.put(Py.toInt(u.get("id")), Py.s(u.get("nome")));
        List<Object> lista = new ArrayList<>();
        for (Map<String, Object> u : us) {
            Set<Long> eq = equipeDe(con, u);
            List<String> equipe = new ArrayList<>();
            if (Py.truthy(u.get("gestor")) && eq != null) {
                List<Long> ord = new ArrayList<>(eq);
                ord.sort(Comparator.comparing(i -> nomes.getOrDefault(i, "")));
                for (Long i : ord) if (i != Py.toInt(u.get("id")) && nomes.containsKey(i)) equipe.add(nomes.get(i));
            }
            Object fid = u.get("func_id");
            lista.add(Py.map("id", u.get("id"), "usuario", u.get("usuario"), "nome", u.get("nome"), "func_id", fid, "tipo", u.get("tipo"),
                    "nivel", nivel(u), "area", Py.s(areaDe.get(fid)), "abas", u.get("abas"), "abas_ver", u.get("abas_ver"),
                    "funcoes", u.get("funcoes"), "areas", u.get("areas"), "equipe_mais", u.get("equipe_mais"), "equipe_menos", u.get("equipe_menos"),
                    "equipe", equipe, "perfil", Py.s(u.get("perfil")), "trocar_senha", Py.truthy(u.get("trocar_senha")),
                    "bloqueado", Py.truthy(u.get("bloqueado")), "funcionario_ativo", fid == null || ativos.contains(fid),
                    "ultimo_acesso", u.get("ultimo_acesso")));
        }
        Set<Object> usados = new HashSet<>();
        for (Map<String, Object> u : us) if (u.get("func_id") != null) usados.add(u.get("func_id"));
        TreeSet<String> areasSet = new TreeSet<>(Comparator.comparing((String s) -> chaveArea(s)).thenComparing(Comparator.naturalOrder()));
        for (Map<String, Object> f : funcs) if (ativos.contains(f.get("id")) && !Py.s(f.get("area")).strip().isEmpty()) areasSet.add(Py.str(f.get("area")).strip());
        List<Object> abasOut = new ArrayList<>(), funcsOut = new ArrayList<>(), niveisOut = new ArrayList<>(), funcionarios = new ArrayList<>();
        for (String[] a : ABAS) abasOut.add(Py.map("chave", a[0], "rotulo", a[1], "grupo", a[2]));
        for (String[] f : FUNCOES) funcsOut.add(Py.map("chave", f[0], "rotulo", f[1], "grupo", f[2]));
        for (String[] n : NIVEIS) niveisOut.add(Py.map("chave", n[0], "rotulo", n[1]));
        for (Map<String, Object> f : funcs) {
            if (ativos.contains(f.get("id")) && !usados.contains(f.get("id"))) {
                funcionarios.add(Py.map("id", f.get("id"), "nome", f.get("nome"), "area", f.get("area"), "funcao", f.get("funcao")));
            }
        }
        return Py.map("usuarios", lista, "abas", abasOut, "funcoes", funcsOut, "niveis", niveisOut, "areas", new ArrayList<>(areasSet),
                "perfis", perfis(con), "funcionarios", funcionarios);
    }

    static String tipoDoNivel(Map<String, Object> dados, String atual) {
        Object nv = dados.get("nivel");
        if (nv == null || "".equals(nv)) {
            Object t = dados.get("tipo");
            return Py.truthy(t) ? Py.str(t) : (atual != null ? atual : "operacional");
        }
        if (NIVEIS.stream().noneMatch(n -> n[0].equals(nv))) throw new IllegalArgumentException("Nível inválido.");
        return "total".equals(nv) ? "master" : "operacional";
    }

    static final List<String> COLS_PERM = List.of("abas", "abas_ver", "funcoes", "gestor", "areas", "equipe_mais", "equipe_menos", "perfil");

    static Map<String, Object> permissoes(Conexao con, Map<String, Object> dados, String tipo, Map<String, Object> atual) {
        Map<String, Object> at = atual == null ? Map.of() : atual;
        java.util.function.BiFunction<String, Object, Object> pega = (k, padrao) -> dados.containsKey(k) ? dados.get(k) : at.getOrDefault(k, padrao);
        if (tipo.equals("master")) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("abas", new ArrayList<>());
            m.put("abas_ver", new ArrayList<>());
            m.put("funcoes", new ArrayList<>());
            m.put("gestor", 0L);
            m.put("areas", new ArrayList<>());
            m.put("equipe_mais", new ArrayList<>());
            m.put("equipe_menos", new ArrayList<>());
            m.put("perfil", null);
            return m;
        }
        List<String> abas = limpaAbas(pega.apply("abas", new ArrayList<>()));
        Object verO = pega.apply("abas_ver", new ArrayList<>());
        if (!(verO instanceof List<?> verL)) throw new IllegalArgumentException("Lista de abas só para ver inválida.");
        List<Object> verF = new ArrayList<>();
        for (Object a : verL) if (a instanceof String s && CHAVES_ABAS.contains(s)) verF.add(a);
        List<String> ver = new ArrayList<>();
        for (String a : limpaAbas(verF)) if (abas.contains(a)) ver.add(a);
        Object funcsO = pega.apply("funcoes", new ArrayList<>());
        if (!(funcsO instanceof List<?> funcsL) || funcsL.stream().anyMatch(f -> !(f instanceof String s && CHAVES_FUNCOES.contains(s)))) {
            throw new IllegalArgumentException("Função especial inválida.");
        }
        Object nv = dados.get("nivel");
        boolean gestor = Py.truthy(nv) ? "gestor".equals(nv) : Py.truthy(at.get("gestor"));
        List<String> areas = new ArrayList<>();
        if (gestor) {
            for (Object a : Py.asList(Py.or(pega.apply("areas", new ArrayList<>()), new ArrayList<>()))) {
                String s = Py.str(a).strip();
                if (!s.isEmpty()) areas.add(s.length() > 60 ? s.substring(0, 60) : s);
            }
        }
        Set<Long> idsValidos = new HashSet<>();
        for (Row r : con.execute("SELECT id FROM acesso_usuarios WHERE tipo='operacional'")) idsValidos.add(r.lng("id"));
        java.util.function.Function<String, List<Long>> listaIds = k -> {
            Object v = Py.or(pega.apply(k, new ArrayList<>()), new ArrayList<>());
            if (!(v instanceof List<?> l)) throw new IllegalArgumentException("Equipe inválida.");
            TreeSet<Long> out = new TreeSet<>();
            for (Object x : l) {
                long xi;
                try {
                    xi = Py.toInt(x);
                } catch (RuntimeException e) {
                    throw new IllegalArgumentException("Equipe inválida.");
                }
                if (!idsValidos.contains(xi)) {
                    throw new IllegalArgumentException("Pessoa da equipe não encontrada (só colaboradores e gestores entram numa equipe).");
                }
                out.add(xi);
            }
            return new ArrayList<>(out);
        };
        Object perfil = pega.apply("perfil", null);
        String perfilS = null;
        if (Py.truthy(perfil)) {
            String s = Py.str(perfil).strip();
            if (s.length() > 60) s = s.substring(0, 60);
            perfilS = s.isEmpty() ? null : s;
        }
        List<String> funcs = new ArrayList<>();
        for (String f : CHAVES_FUNCOES) if (funcsL.contains(f)) funcs.add(f);
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("abas", abas);
        m.put("abas_ver", ver);
        m.put("funcoes", funcs);
        m.put("gestor", gestor ? 1L : 0L);
        m.put("areas", areas);
        m.put("equipe_mais", gestor ? listaIds.apply("equipe_mais") : new ArrayList<>());
        m.put("equipe_menos", gestor ? listaIds.apply("equipe_menos") : new ArrayList<>());
        m.put("perfil", perfilS);
        return m;
    }

    static Object[] valores(Map<String, Object> p) {
        Object[] out = new Object[COLS_PERM.size()];
        for (int i = 0; i < COLS_PERM.size(); i++) {
            Object v = p.get(COLS_PERM.get(i));
            out[i] = v instanceof List<?> ? Json.dumps(v, true, false) : v;
        }
        return out;
    }

    static Object[] concat(Object[] a, Object... b) {
        Object[] out = new Object[a.length + b.length];
        System.arraycopy(a, 0, out, 0, a.length);
        System.arraycopy(b, 0, out, a.length, b.length);
        return out;
    }

    // --------------------------------------------------------------------- modelos prontos (perfis)
    public static List<Object> perfis(Conexao con) {
        List<Object> out = new ArrayList<>();
        for (Row r : con.execute("SELECT * FROM acesso_perfis ORDER BY nome COLLATE NOCASE")) {
            List<String> abas = abasTxt(r.get("abas"));
            List<String> ver = new ArrayList<>();
            for (String a : abasTxt(r.get("abas_ver"))) if (abas.contains(a)) ver.add(a);
            List<String> fs = new ArrayList<>();
            for (Object f : listaJson(r.get("funcoes"))) if (f instanceof String s && CHAVES_FUNCOES.contains(s)) fs.add(s);
            out.add(Py.map("id", r.get("id"), "nome", r.get("nome"), "abas", abas, "abas_ver", ver, "funcoes", fs));
        }
        return out;
    }

    public static Map<String, Object> salvarPerfil(Conexao con, Map<String, Object> dados, Long pid0) {
        String nome = String.join(" ", Py.s(dados.get("nome")).strip().split("\\s+"));
        if (nome.length() > 60) nome = nome.substring(0, 60);
        if (nome.length() < 2) throw new IllegalArgumentException("Dê um nome ao modelo (ex.: Vendedor).");
        Map<String, Object> p = permissoes(con, Py.map("abas", Py.or(dados.get("abas"), new ArrayList<>()),
                "abas_ver", Py.or(dados.get("abas_ver"), new ArrayList<>()), "funcoes", Py.or(dados.get("funcoes"), new ArrayList<>())), "operacional", null);
        final String nomeF = nome;
        return Db.comTrava(() -> {
            Long pid = pid0;
            Row dup = con.execute("SELECT id FROM acesso_perfis WHERE nome=? COLLATE NOCASE", nomeF).fetchone();
            if (dup != null && !Long.valueOf(dup.lng("id")).equals(pid)) throw new IllegalArgumentException("Já existe um modelo com este nome.");
            Object[] vals = {nomeF, Json.dumps(p.get("abas"), true, false), Json.dumps(p.get("abas_ver"), true, false),
                    Json.dumps(p.get("funcoes"), true, false), agora()};
            if (pid != null && pid != 0) {
                if (con.execute("SELECT 1 FROM acesso_perfis WHERE id=?", pid).fetchone() == null) throw new java.util.NoSuchElementException("Modelo não encontrado.");
                con.execute("UPDATE acesso_perfis SET nome=?, abas=?, abas_ver=?, funcoes=?, atualizado=? WHERE id=?", concat(vals, pid));
            } else {
                pid = con.execute("INSERT INTO acesso_perfis (nome, abas, abas_ver, funcoes, atualizado) VALUES (?,?,?,?,?)", vals).lastrowid;
            }
            Map<String, Object> depois = new LinkedHashMap<>();
            depois.put("nome", nomeF);
            depois.putAll(p);
            Trilha.registrar(con, "acesso: salvar modelo", "acesso_perfis", pid, null, depois);
            con.commit();
            return Py.map("id", pid, "perfis", perfis(con));
        });
    }

    public static Map<String, Object> excluirPerfil(Conexao con, long pid) {
        return Db.comTrava(() -> {
            Row r = con.execute("SELECT nome FROM acesso_perfis WHERE id=?", pid).fetchone();
            if (r == null) throw new java.util.NoSuchElementException("Modelo não encontrado.");
            con.execute("DELETE FROM acesso_perfis WHERE id=?", pid);
            Trilha.registrar(con, "acesso: excluir modelo", "acesso_perfis", pid, Py.map("nome", r.get("nome")), null);
            con.commit();
            return Py.map("perfis", perfis(con));
        });
    }

    public static Map<String, Object> criar(Conexao con, Map<String, Object> dados, boolean quemAdmin) {
        String tipo = tipoDoNivel(dados, null);
        if (!TIPOS.contains(tipo)) throw new IllegalArgumentException("Tipo inválido.");
        podeGerir(quemAdmin, tipo);
        String senha = gerarSenha();
        return Db.comTrava(() -> {
            Map<String, Object> perm = permissoes(con, dados, tipo, null);
            Object funcId = dados.get("func_id");
            String nome;
            if (funcId != null && !"".equals(funcId)) {
                long fid;
                try {
                    fid = Py.toInt(funcId);
                } catch (RuntimeException e) {
                    throw new IllegalArgumentException("Funcionário inválido.");
                }
                Row f = con.execute("SELECT nome FROM funcionarios WHERE id=?", fid).fetchone();
                if (f == null || !funcAtivo(con, fid)) throw new IllegalArgumentException("Funcionário não encontrado ou desligado.");
                if (con.execute("SELECT 1 FROM acesso_usuarios WHERE func_id=?", fid).fetchone() != null) {
                    throw new IllegalArgumentException("Este funcionário já tem acesso.");
                }
                nome = Py.s(f.get("nome"));
                funcId = fid;
            } else {
                funcId = null;
                nome = String.join(" ", Py.s(dados.get("nome")).strip().split("\\s+"));
                if (nome.length() < 3) throw new IllegalArgumentException("Informe o nome de quem vai usar o acesso.");
            }
            String usuario = gerarUsuario(con, nome);
            String agora = agora();
            Object[] base = {usuario, nome, funcId, tipo, Acesso.hash(senha), agora, agora};
            long uid = con.execute("INSERT INTO acesso_usuarios (usuario, nome, func_id, tipo, senha_hash, trocar_senha, criado, atualizado, "
                    + String.join(", ", COLS_PERM) + ") VALUES (?,?,?,?,?,1,?,?," + String.join(",", java.util.Collections.nCopies(COLS_PERM.size(), "?")) + ")",
                    concat(base, valores(perm))).lastrowid;
            Map<String, Object> depois = Py.map("usuario", usuario, "nome", nome, "tipo", tipo);
            depois.putAll(perm);
            Trilha.registrar(con, "acesso: criar usuário", "acesso_usuarios", uid, null, depois);
            con.commit();
            return Py.map("id", uid, "usuario", usuario, "senha", senha);
        });
    }

    @SuppressWarnings("unchecked")
    public static Map<String, Object> alterar(Conexao con, long uid, Map<String, Object> dados, boolean quemAdmin) {
        return Db.comTrava(() -> {
            Map<String, Object> u = linha(con.execute("SELECT * FROM acesso_usuarios WHERE id=?::bigint", uid).fetchone());
            if (u == null) throw new java.util.NoSuchElementException("Usuário não encontrado.");
            podeGerir(quemAdmin, Py.s(u.get("tipo")));
            String tipo = tipoDoNivel(dados, Py.s(u.get("tipo")));
            if (!TIPOS.contains(tipo)) throw new IllegalArgumentException("Tipo inválido.");
            podeGerir(quemAdmin, tipo);
            Map<String, Object> perm = permissoes(con, dados, tipo, u);
            List<Long> mais = (List<Long>) perm.get("equipe_mais");
            if (mais.contains(uid)) {
                List<Long> m2 = new ArrayList<>();
                for (Long i : mais) if (i != uid) m2.add(i);
                perm.put("equipe_mais", m2);
            }
            StringBuilder set = new StringBuilder();
            for (String c : COLS_PERM) set.append(", ").append(c).append("=?");
            con.execute("UPDATE acesso_usuarios SET tipo=?, atualizado=?" + set + " WHERE id=?",
                    concat(concat(new Object[]{tipo, agora()}, valores(perm)), uid));
            Map<String, Object> antes = Py.map("tipo", u.get("tipo"));
            for (String c : COLS_PERM) antes.put(c, u.get(c));
            Map<String, Object> depois = Py.map("tipo", tipo);
            depois.putAll(perm);
            Trilha.registrar(con, "acesso: alterar permissões", "acesso_usuarios", uid, antes, depois);
            encerrar(con, uid);
            con.commit();
            return Py.map("ok", true);
        });
    }

    public static Map<String, Object> novaSenha(Conexao con, long uid, boolean quemAdmin) {
        String senha = gerarSenha();
        return Db.comTrava(() -> {
            Map<String, Object> u = linha(con.execute("SELECT * FROM acesso_usuarios WHERE id=?::bigint", uid).fetchone());
            if (u == null) throw new java.util.NoSuchElementException("Usuário não encontrado.");
            podeGerir(quemAdmin, Py.s(u.get("tipo")));
            con.execute("UPDATE acesso_usuarios SET senha_hash=?, trocar_senha=1, erros=0, bloqueado=0, atualizado=? WHERE id=?",
                    Acesso.hash(senha), agora(), uid);
            Trilha.registrar(con, "acesso: nova senha", "acesso_usuarios", uid, Py.map("bloqueado", Py.truthy(u.get("bloqueado"))),
                    Py.map("bloqueado", false));
            encerrar(con, uid);
            con.commit();
            return Py.map("id", uid, "usuario", u.get("usuario"), "senha", senha);
        });
    }

    public static Map<String, Object> remover(Conexao con, long uid, boolean quemAdmin) {
        return Db.comTrava(() -> {
            Map<String, Object> u = linha(con.execute("SELECT * FROM acesso_usuarios WHERE id=?::bigint", uid).fetchone());
            if (u == null) throw new java.util.NoSuchElementException("Usuário não encontrado.");
            podeGerir(quemAdmin, Py.s(u.get("tipo")));
            con.execute("DELETE FROM acesso_usuarios WHERE id=?::bigint", uid);
            for (Row r : con.execute("SELECT id, equipe_mais, equipe_menos FROM acesso_usuarios WHERE gestor=1").fetchall()) {
                List<Long> mais = new ArrayList<>(), menos = new ArrayList<>();
                for (Long i : ids(r.get("equipe_mais"))) if (i != uid) mais.add(i);
                for (Long i : ids(r.get("equipe_menos"))) if (i != uid) menos.add(i);
                con.execute("UPDATE acesso_usuarios SET equipe_mais=?, equipe_menos=? WHERE id=?", Json.dumps(mais, true, false),
                        Json.dumps(menos, true, false), r.get("id"));
            }
            Trilha.registrar(con, "acesso: remover usuário", "acesso_usuarios", uid,
                    Py.map("usuario", u.get("usuario"), "tipo", u.get("tipo"), "abas", u.get("abas")), null);
            encerrar(con, uid);
            con.commit();
            return Py.map("ok", true);
        });
    }

    static void encerrar(Conexao con, Object uid) {
        con.execute("DELETE FROM sessoes WHERE usuario_id=?::bigint", uid);
    }

    // --------------------------------------------------------------------- login e troca de senha
    public static class Bloqueado extends RuntimeException {
        public Bloqueado(String m) { super(m); }
    }

    private static final String HASH_FALSO = Acesso.hash(Acesso.novoToken());

    static String msgBloqueio(Map<String, Object> u) {
        if ("admin".equals(u.get("tipo"))) {
            return "Administrador bloqueado depois de " + ERROS_BLOQUEIO + " erros seguidos. Tente de novo em " + ADMIN_ESPERA_MIN + " minutos.";
        }
        return "Usuário bloqueado depois de 5 senhas erradas. Peça a um master para gerar uma senha nova.";
    }

    static void erroLogin(Conexao con, Map<String, Object> u, String motivo) {
        String ate = "admin".equals(u.get("tipo"))
                ? LocalDateTime.now().plusMinutes(ADMIN_ESPERA_MIN).withNano(0).format(DateTimeFormatter.ISO_LOCAL_DATE_TIME) : null;
        Row r = Db.comTrava(() -> {
            con.execute("UPDATE acesso_usuarios SET erros=erros+1, bloqueado=CASE WHEN erros+1>=? THEN 1 ELSE bloqueado END, "
                    + "bloqueado_ate=CASE WHEN erros+1>=? THEN ? ELSE bloqueado_ate END WHERE id=?::bigint", ERROS_BLOQUEIO, ERROS_BLOQUEIO, ate, u.get("id"));
            Row rr = con.execute("SELECT erros, bloqueado FROM acesso_usuarios WHERE id=?::bigint", u.get("id")).fetchone();
            Trilha.registrar(con, "acesso: " + motivo + (Py.truthy(rr.get("bloqueado")) ? " (bloqueado)" : ""), "acesso_usuarios",
                    u.get("id"), null, Py.map("erros", rr.get("erros")));
            con.commit();
            return rr;
        });
        if (Py.truthy(r.get("bloqueado"))) throw new Bloqueado(msgBloqueio(u));
    }

    static String abrirSessao(Conexao con, Map<String, Object> u, String ip, Long totpPasso) {
        Acesso.limparSessoes(con);
        String token = Acesso.novoToken();
        String agora = agora();
        Db.comTrava(() -> {
            if (totpPasso != null) {
                con.execute("UPDATE acesso_usuarios SET erros=0, bloqueado=0, bloqueado_ate=NULL, ultimo_acesso=?, totp_passo=? WHERE id=?::bigint",
                        agora, totpPasso, u.get("id"));
            } else {
                con.execute("UPDATE acesso_usuarios SET erros=0, bloqueado=0, bloqueado_ate=NULL, ultimo_acesso=? WHERE id=?::bigint", agora, u.get("id"));
            }
            con.execute("INSERT INTO sessoes (token_hash, papel, criado, ip, ultimo, usuario_id) VALUES (?,?,?,?,?,?::bigint)",
                    Acesso.sha256hex(token), "usuario", agora, ip, agora, u.get("id"));
            Trilha.registrar(con, "acesso: entrou", "acesso_usuarios", u.get("id"));
            con.commit();
        });
        return token;
    }

    /** Resultado do login: token + usuário, ou precisaCodigo, ou null (errado). */
    public record Entrada(String token, Map<String, Object> usuario, boolean precisaCodigo) {}

    public static Entrada login(Conexao con, Object usuario0, Object senha0, String ip, Object codigo, boolean local, boolean semCodigo) {
        if (!local && !Acesso.redeAtiva()) return null;
        String usuario = Py.s(usuario0).strip().toLowerCase();
        String senha = Py.s(senha0).strip();
        Map<String, Object> u = Db.comTrava(() -> linha(con.execute("SELECT * FROM acesso_usuarios WHERE usuario=?", usuario).fetchone()));
        String guardado = u != null && Py.truthy(u.get("senha_hash")) ? Py.str(u.get("senha_hash")) : HASH_FALSO;
        boolean certo = Acesso.confere(senha, guardado) && u != null && Py.truthy(u.get("senha_hash"));
        if (u == null) return null;
        Trilha.Quem anterior = Trilha.QUEM.get();
        Trilha.QUEM.set(new Trilha.Quem(rotulo(u), ip));
        try {
            if (Py.truthy(u.get("bloqueado")) && "admin".equals(u.get("tipo")) && Py.s(u.get("bloqueado_ate")).compareTo(agora()) <= 0) {
                Db.comTrava(() -> {
                    con.execute("UPDATE acesso_usuarios SET bloqueado=0, erros=0, bloqueado_ate=NULL WHERE id=?::bigint", u.get("id"));
                    con.commit();
                });
                u.put("bloqueado", 0L);
                u.put("erros", 0L);
            }
            if (Py.truthy(u.get("bloqueado"))) throw new Bloqueado(msgBloqueio(u));
            if (!certo) {
                erroLogin(con, u, "senha errada");
                return null;
            }
            if (!TIPOS.contains(Py.s(u.get("tipo"))) || !funcAtivo(con, u.get("func_id"))) return null;
            Long passo = null;
            if ("admin".equals(u.get("tipo")) && !semCodigo) {
                if (!Py.truthy(u.get("totp_cifrado"))) return null;
                if (Py.s(codigo).strip().isEmpty()) return new Entrada(null, null, true);
                String seg;
                try {
                    seg = Segredo.abrir(Py.str(u.get("totp_cifrado")));
                } catch (IllegalArgumentException e) {
                    throw new Bloqueado("O código do administrador foi cadastrado em outro computador. Rode o RESETAR_ADMIN neste "
                            + "servidor e configure o administrador de novo.");
                }
                passo = Totp.conferir(seg, codigo, u.get("totp_passo") == null ? null : Py.toInt(u.get("totp_passo")));
                if (passo == null) {
                    erroLogin(con, u, "código do celular errado");
                    return null;
                }
            }
            return new Entrada(abrirSessao(con, u, ip, passo), u, false);
        } finally {
            Trilha.QUEM.set(anterior);
        }
    }

    // --------------------------------------------------------------------- administrador
    private record Pendente(String usuario, String nome, String senhaHash, String segredo, LocalDateTime ate) {}

    private static final Map<String, Pendente> PENDENTES = new ConcurrentHashMap<>();
    private static final int PEND_MIN = 10;

    public static boolean adminConfigurado(Conexao con) {
        return Db.comTrava(() -> con.execute("SELECT 1 FROM acesso_usuarios WHERE tipo='admin' AND COALESCE(senha_hash,'')<>'' "
                + "AND COALESCE(totp_cifrado,'')<>''").fetchone() != null);
    }

    public static Map<String, Object> iniciarAdmin(Conexao con, Map<String, Object> dados) {
        if (adminConfigurado(con)) throw new SecurityException("O administrador já está configurado.");
        String usuario = Py.s(dados.get("usuario")).strip().toLowerCase();
        String nome = String.join(" ", Py.s(dados.get("nome")).strip().split("\\s+"));
        String senha = Py.s(dados.get("senha")).strip(), conf = Py.s(dados.get("confirmar")).strip();
        if (usuario.length() < 3 || usuario.length() > 30 || !usuario.matches("[a-z0-9._-]+")) {
            throw new IllegalArgumentException("Usuário: de 3 a 30 letras ou números, sem espaço nem acento (pode ter ponto).");
        }
        if (nome.length() < 3) throw new IllegalArgumentException("Informe o nome do administrador.");
        if (senha.length() < ADMIN_SENHA_MIN) {
            throw new IllegalArgumentException("A senha do administrador precisa de pelo menos " + ADMIN_SENHA_MIN + " caracteres.");
        }
        String msg = senhaFraca(senha);
        if (msg != null) throw new IllegalArgumentException(msg);
        if (!senha.equals(conf)) throw new IllegalArgumentException("A confirmação não é igual à senha.");
        Row r = Db.comTrava(() -> con.execute("SELECT tipo FROM acesso_usuarios WHERE usuario=?", usuario).fetchone());
        if (r != null && !"admin".equals(r.get("tipo"))) throw new IllegalArgumentException("Este usuário já existe. Escolha outro.");
        String seg = Totp.novoSegredo();
        String tok = Acesso.novoToken();
        LocalDateTime agora = LocalDateTime.now();
        for (Iterator<Map.Entry<String, Pendente>> it = PENDENTES.entrySet().iterator(); it.hasNext(); ) {
            if (it.next().getValue().ate().isBefore(agora)) it.remove();
        }
        PENDENTES.put(tok, new Pendente(usuario, nome, Acesso.hash(senha), seg, agora.plusMinutes(PEND_MIN)));
        return Py.map("token", tok, "segredo", seg, "qr", qr(Totp.uri(seg, usuario, "Lumeris")));
    }

    static List<List<Integer>> qr(String texto) {
        try {
            BitMatrix m = new QRCodeWriter().encode(texto, BarcodeFormat.QR_CODE, 0, 0,
                    Map.of(EncodeHintType.ERROR_CORRECTION, ErrorCorrectionLevel.M, EncodeHintType.MARGIN, 0));
            List<List<Integer>> out = new ArrayList<>();
            for (int y = 0; y < m.getHeight(); y++) {
                List<Integer> lin = new ArrayList<>();
                for (int x = 0; x < m.getWidth(); x++) lin.add(m.get(x, y) ? 1 : 0);
                out.add(lin);
            }
            return out;
        } catch (Exception e) {
            throw new IllegalStateException("QR Code", e);
        }
    }

    public static Entrada configurarAdminSemCelular(Conexao con, Map<String, Object> dados, String ip) {
        Map<String, Object> r = iniciarAdmin(con, dados);
        String seg = PENDENTES.get(Py.str(r.get("token"))).segredo();
        return confirmarAdmin(con, Py.map("token", r.get("token"), "codigo", Totp.codigo(seg, Totp.passoAtual())), ip);
    }

    public static Entrada confirmarAdmin(Conexao con, Map<String, Object> dados, String ip) {
        Pendente p = PENDENTES.get(Py.s(dados.get("token")));
        if (p == null || p.ate().isBefore(LocalDateTime.now())) throw new IllegalArgumentException("A configuração expirou. Comece de novo.");
        Long passo = Totp.conferir(p.segredo(), dados.get("codigo"), null);
        if (passo == null) {
            throw new IllegalArgumentException("Código errado. Confira se o app mostra a conta Lumeris e digite o código que está na tela agora.");
        }
        long uid = Db.comTrava(() -> {
            if (con.execute("SELECT 1 FROM acesso_usuarios WHERE tipo='admin' AND COALESCE(senha_hash,'')<>'' AND COALESCE(totp_cifrado,'')<>''").fetchone() != null) {
                throw new SecurityException("O administrador já está configurado.");
            }
            for (Row a : con.execute("SELECT id FROM acesso_usuarios WHERE tipo='admin'").fetchall()) encerrar(con, a.get("id"));
            con.execute("DELETE FROM acesso_usuarios WHERE tipo='admin'");
            String agora = agora();
            long id = con.execute("INSERT INTO acesso_usuarios (usuario, nome, func_id, tipo, abas, senha_hash, trocar_senha, criado, atualizado, "
                    + "totp_cifrado, totp_passo) VALUES (?,?,NULL,'admin','[]',?,0,?,?,?,?)",
                    p.usuario(), p.nome(), p.senhaHash(), agora, agora, Segredo.proteger(p.segredo()), passo).lastrowid;
            Trilha.Quem ant = Trilha.QUEM.get();
            Trilha.QUEM.set(new Trilha.Quem(p.usuario() + " (admin)", ip));
            try {
                Trilha.registrar(con, "acesso: administrador configurado", "acesso_usuarios", id, null, Py.map("usuario", p.usuario(), "nome", p.nome()));
            } finally {
                Trilha.QUEM.set(ant);
            }
            con.commit();
            return id;
        });
        PENDENTES.clear();
        Map<String, Object> u = obter(con, uid);
        return new Entrada(abrirSessao(con, u, ip, null), u, false);
    }

    public static int resetarAdmin(Conexao con) {
        return Db.comTrava(() -> {
            List<Row> admins = con.execute("SELECT id FROM acesso_usuarios WHERE tipo='admin'").fetchall();
            for (Row a : admins) {
                encerrar(con, a.get("id"));
                con.execute("UPDATE acesso_usuarios SET senha_hash='', totp_cifrado=NULL, totp_passo=NULL, erros=0, bloqueado=0, "
                        + "bloqueado_ate=NULL, atualizado=? WHERE id=?", agora(), a.get("id"));
                Trilha.Quem ant = Trilha.QUEM.get();
                Trilha.QUEM.set(new Trilha.Quem("RESETAR_ADMIN (no servidor)", "local"));
                try {
                    Trilha.registrar(con, "acesso: administrador zerado", "acesso_usuarios", a.get("id"));
                } finally {
                    Trilha.QUEM.set(ant);
                }
            }
            con.commit();
            return admins.size();
        });
    }

    static String senhaFraca(String s) {
        if (s.length() < NOVA_SENHA_MIN) return "Use pelo menos " + NOVA_SENHA_MIN + " caracteres.";
        if (s.chars().distinct().count() == 1) return "Não use o mesmo caractere repetido.";
        if (s.matches("\\d+") && ("01234567890123456789".contains(s) || "98765432109876543210".contains(s))) {
            return "Não use números em sequência.";
        }
        return null;
    }

    public static Map<String, Object> trocarSenha(Conexao con, Object uid, Object atual0, Object nova0, String tokenHash) {
        String atual = Py.s(atual0).strip(), nova = Py.s(nova0).strip();
        return Db.comTrava(() -> {
            Map<String, Object> u = linha(con.execute("SELECT * FROM acesso_usuarios WHERE id=?::bigint", uid).fetchone());
            if (u == null) throw new java.util.NoSuchElementException("Usuário não encontrado.");
            if (!Acesso.confere(atual, Py.s(u.get("senha_hash")))) throw new IllegalArgumentException("A senha atual não confere.");
            String msg = senhaFraca(nova);
            if (msg == null && "admin".equals(u.get("tipo")) && nova.length() < ADMIN_SENHA_MIN) {
                msg = "A senha do administrador precisa de pelo menos " + ADMIN_SENHA_MIN + " caracteres.";
            }
            if (msg != null) throw new IllegalArgumentException(msg);
            if (nova.equals(atual)) throw new IllegalArgumentException("A senha nova precisa ser diferente da atual.");
            con.execute("UPDATE acesso_usuarios SET senha_hash=?, trocar_senha=0, erros=0, atualizado=? WHERE id=?", Acesso.hash(nova), agora(), uid);
            Trilha.registrar(con, "acesso: trocou a senha", "acesso_usuarios", uid);
            con.execute("DELETE FROM sessoes WHERE usuario_id=?::bigint AND token_hash<>?", uid, tokenHash == null ? "" : tokenHash);
            con.commit();
            return Py.map("ok", true);
        });
    }
}
