package br.com.lumeris.erp.web;

import br.com.lumeris.erp.base.ApiError;
import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Params;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.base.Trilha;
import br.com.lumeris.erp.base.Versao;
import br.com.lumeris.erp.seguranca.AcessoUsuarios;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Consumer;

/**
 * route() do Financeiro: decide quem atende cada endereço, na MESMA ordem do Python (a ordem importa: "custos/preparar-mes"
 * antes das tabelas, "comercial/orcado" antes dos relatórios mensais etc.). Cada bloco (Vendas, Financeiro, Fiscal, Pessoas…)
 * registra os seus módulos em MODULOS ao subir.
 */
public final class Rotas {
    private Rotas() {}

    @FunctionalInterface
    public interface Modulo {
        Object rota(Pedido p);
    }

    /** nome do módulo -> quem atende. */
    public static final Map<String, Modulo> MODULOS = new ConcurrentHashMap<>();
    /** tabelas editáveis (tables.TABLES): preenchido pelo bloco Financeiro. */
    public static final Set<String> TABELAS = ConcurrentHashMap.newKeySet();
    /** modelo_mes.garantir_mes_atual: ligado pelo bloco Financeiro. */
    public static volatile Consumer<Conexao> garantirMes = con -> {};

    public static void registrar(String nome, Modulo m) {
        MODULOS.put(nome, m);
    }

    /** Conversões de erro de cada módulo (no Python: except ValueError / PermissionError / LookupError -> ApiError). */
    static final int VALOR = 1, PERM = 2, BUSCA = 4;

    static Object chamar(String nome, Pedido p, int conv) {
        Modulo m = MODULOS.get(nome);
        if (m == null) throw new ApiError("Esta parte do sistema ainda não foi passada para a Aplicação 3 (" + nome + ").", 501);
        try {
            return m.rota(p);
        } catch (SecurityException e) {
            if ((conv & PERM) != 0) throw new ApiError(e.getMessage(), 403);
            throw e;
        } catch (NoSuchElementException e) {
            if ((conv & BUSCA) != 0) throw new ApiError(e.getMessage(), 404);
            throw e;
        } catch (IllegalArgumentException e) {
            if ((conv & VALOR) != 0) throw new ApiError(e.getMessage());
            throw e;
        }
    }

    static Object chamar(String nome, Pedido p) {
        return chamar(nome, p, 0);
    }

    public static Object route(String method, String path, Map<String, String> q, Object body, Conexao con, String papel) {
        List<String> parts = new ArrayList<>();
        for (String x : path.split("/")) if (!x.isEmpty()) parts.add(x);
        if (parts.isEmpty()) throw new ApiError("Rota inválida.", 404);
        Pedido p = new Pedido(method, path, parts, q, body, con, papel);
        String head = parts.get(0);
        int n = parts.size();
        String p1 = n > 1 ? parts.get(1) : "";
        if (!head.equals("ping") && !method.equals("GET")) garantirMes.accept(con);

        if (Set.of("ping", "params", "dados-mensais", "meta").contains(head)) return rotaConfig(p);
        if (head.equals("relatorio")) return chamar("relatorio", p);
        if (head.equals("trilha")) return rotaTrilha(p);
        if (head.equals("contas")) return chamar("contas", p);

        if (head.equals("acesso")) {
            if (p1.equals("usuarios")) {
                if (!papel.equals("admin") && !papel.equals("master")) throw new ApiError("Acesso restrito.", 403);
                return rotaAcessoUsuarios(p);
            }
            if (p1.equals("perfis")) {
                if (!papel.equals("admin") && !papel.equals("master")) throw new ApiError("Acesso restrito.", 403);
                try {
                    if (n == 2 && method.equals("GET")) return Py.map("perfis", AcessoUsuarios.perfis(con));
                    if (n == 2 && method.equals("POST")) return AcessoUsuarios.salvarPerfil(con, p.corpo(), null);
                    if (n == 3) {
                        long pid = ApiError.idDaRota(parts.get(2), "Modelo não encontrado.");
                        if (method.equals("PUT")) return AcessoUsuarios.salvarPerfil(con, p.corpo(), pid);
                        if (method.equals("DELETE")) return AcessoUsuarios.excluirPerfil(con, pid);
                    }
                } catch (NoSuchElementException e) {
                    throw new ApiError(e.getMessage(), 404);
                } catch (IllegalArgumentException e) {
                    throw new ApiError(e.getMessage());
                }
                throw new ApiError("Rota não encontrada.", 404);
            }
            // a tela "Acesso pela rede" saiu (14/12/2026): o acesso de fora é ligado na configuração do servidor
            throw new ApiError("O acesso de outros aparelhos é ligado na configuração do servidor (LUMERIS_ACESSO_REDE e LUMERIS_HOSTS).", 404);
        }

        if (head.equals("fiscal")) {
            if (p1.equals("conferir-claude") && !papel.equals("admin")) {
                throw new ApiError("A conferência com o Claude só funciona no computador principal do sistema.", 403);
            }
            return chamar("fiscal", p, VALOR | BUSCA);
        }
        if (head.equals("pessoas")) return chamar("pessoas", p, VALOR);
        if (head.equals("entrega")) return chamar("entrega", p, VALOR);
        if (head.equals("rh")) return chamar("rh", p, VALOR);
        if (head.equals("estoque")) return chamar("estoque", p, VALOR);
        if (head.equals("agenda")) return chamar("agenda", p, VALOR | PERM);
        if (Set.of("crm", "obras", "avisos").contains(head)) return chamar("vendas_crm", p, VALOR | PERM | BUSCA);
        if (head.equals("precificacao")) return chamar("precificacao", p, VALOR);
        if (head.equals("consulta") && n == 3 && (p1.equals("cep") || p1.equals("cnpj"))) return chamar("consulta", p);
        if (head.equals("controller")) {
            if (!papel.equals("admin")) throw new ApiError("A Análise Controller só pode ser usada pelo administrador.", 403);
            return chamar("controller", p, VALOR);
        }
        if (head.equals("campo")) return chamar("campo", p, VALOR | PERM);
        if (head.equals("comercial") && ((n == 2 && (p1.equals("orcado") || p1.equals("metas"))) || (n >= 2 && n <= 4 && p1.equals("regras")))) {
            return chamar("comercial_metas", p, VALOR | PERM);
        }
        if (Set.of("planejamento", "comercial", "dre-contabil").contains(head) && method.equals("GET")) return chamar("relatorios_mensais", p, VALOR);
        if (head.equals("forma-pagamento") && n == 3) return chamar("contas", p);
        if (Set.of("resumo", "dre", "kpis", "projeto-dre", "fluxo").contains(head) || (head.equals("painel") && n == 2 && p1.equals("composicao"))) {
            return chamar("indicadores", p);
        }
        if ((head.equals("plano") && method.equals("PUT") && n == 2) || (head.equals("empresas") && method.equals("PUT"))
                || head.equals("categorias") || head.equals("depara")) return chamar("cadastros", p);
        if (head.equals("conciliacao")) return chamar("conciliacao", p);
        if (head.equals("banco")) return chamar("banco", p, VALOR);
        if (head.equals("custos") && n == 2 && p1.equals("preparar-mes") && (method.equals("GET") || method.equals("POST"))) {
            return chamar("preparar_mes", p);
        }
        if (head.equals("export") || head.equals("backup") || (head.equals("importar") && method.equals("POST"))) return chamar("arquivos", p);
        if (TABELAS.contains(head)) return chamar("tabelas", p);
        throw new ApiError("Rota não encontrada.", 404);
    }

    // ------------------------------------------------------------------ /api/ping, params, dados-mensais, meta
    static Object rotaConfig(Pedido p) {
        Conexao con = p.con();
        switch (p.head()) {
            case "ping":
                return Py.map("ok", true, "app", "lumeris-financeiro", "versao", Versao.VERSAO);
            case "params": {
                if (p.method().equals("PUT")) {
                    Map<String, Object> v = new java.util.LinkedHashMap<>();
                    for (Map.Entry<String, Object> e : p.corpo().entrySet()) if (Params.CHAVES.contains(e.getKey())) v.put(e.getKey(), e.getValue());
                    Params.set(con, v);
                }
                return Params.tela(con);
            }
            case "dados-mensais": {
                long ano = Py.toInt(Py.or(p.q().get("ano"), Params.get(con).get("ano")));
                if (p.method().equals("PUT")) {
                    Map<String, Object> b = p.corpo();
                    ano = Py.toInt(Py.or(b.get("ano"), ano));
                    Params.setDadosMensais(con, ano, Py.asMap(Py.or(b.get("dados"), new java.util.LinkedHashMap<>())));
                }
                List<Object> inds = new ArrayList<>();
                for (String[] i : Params.INDICADORES_MENSAIS) inds.add(Py.map("chave", i[0], "nome", i[1], "unidade", i[2]));
                return Py.map("ano", ano, "dados", Params.dadosMensais(con, ano), "indicadores", inds);
            }
            default: {
                List<Object> cats = new ArrayList<>();
                for (Row r : con.execute("SELECT nome FROM categorias ORDER BY nome COLLATE NOCASE")) cats.add(r.get("nome"));
                return Py.map(
                        "plano", Row.dicts(con.execute("SELECT * FROM plano_contas ORDER BY codigo").fetchall()),
                        "empresas", Row.dicts(con.execute("SELECT * FROM empresas").fetchall()),
                        "categorias", cats,
                        "subcategorias", Row.dicts(con.execute("SELECT nome, codigo FROM categorias WHERE codigo IS NOT NULL ORDER BY nome COLLATE NOCASE").fetchall()),
                        "params", Params.tela(con), "versao", Versao.VERSAO, "categoria_codigo", categoriaCodigo.apply(con),
                        "banco", "PostgreSQL", "pasta_backup", br.com.lumeris.erp.base.Config.backupDir().toString());
            }
        }
    }

    /** banco_config.categoria_codigo: ligado pelo bloco Banco. */
    public static volatile java.util.function.Function<Conexao, Object> categoriaCodigo = con -> new java.util.LinkedHashMap<>();

    static Object rotaTrilha(Pedido p) {
        if (!p.get()) throw new ApiError("A trilha de alterações só pode ser consultada.", 405);
        try {
            return Trilha.listar(p.con(), Py.or(p.q().get("limite"), 500L), p.q().getOrDefault("tabela", null) == null || p.qs("tabela").isEmpty()
                    ? null : p.qs("tabela"), p.q().get("ref"));
        } catch (IllegalArgumentException e) {
            throw new ApiError("Parâmetros inválidos.");
        }
    }

    static Object rotaAcessoUsuarios(Pedido p) {
        boolean admin = p.admin();
        Conexao con = p.con();
        String m = p.method();
        try {
            if (p.n() == 2) {
                if (m.equals("GET")) return AcessoUsuarios.listar(con);
                if (m.equals("POST")) return AcessoUsuarios.criar(con, p.corpo(), admin);
            } else if (p.n() == 3 || p.n() == 4) {
                long uid = ApiError.idDaRota(p.parte(2), "Usuário não encontrado.");
                if (p.n() == 4 && p.parte(3).equals("senha") && m.equals("POST")) return AcessoUsuarios.novaSenha(con, uid, admin);
                if (p.n() == 3 && m.equals("PUT")) return AcessoUsuarios.alterar(con, uid, p.corpo(), admin);
                if (p.n() == 3 && m.equals("DELETE")) return AcessoUsuarios.remover(con, uid, admin);
            }
        } catch (SecurityException e) {
            throw new ApiError(e.getMessage(), 403);
        } catch (NoSuchElementException e) {
            throw new ApiError(e.getMessage(), 404);
        } catch (IllegalArgumentException e) {
            throw new ApiError(e.getMessage());
        }
        throw new ApiError("Rota não encontrada.", 404);
    }
}
