package br.com.lumeris.erp.banco;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.base.Trilha;
import br.com.lumeris.erp.fin.Centros;
import br.com.lumeris.erp.fin.ContasBase;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;

/**
 * Banco › Configurações (banco_config.py): manutenção dos centros de custo e das subcategorias da DRE. Tudo fica na trilha.
 * Para o Financeiro (rota /api/categorias): listarSub, criarSub, editarSub, excluirSub; para Rotas: categoriaCodigo.
 */
public final class BancoConfig {
    private BancoConfig() {}

    static final List<String> TABELAS_CC = List.of("custos", "lancamentos");

    static String limpo(Object nome) {
        return String.join(" ", Py.s(nome).strip().split("\\s+")).strip();
    }

    // ------------------------------------------------------------------ centros de custo
    static Set<String> automaticos(Conexao con) {
        Set<String> out = new LinkedHashSet<>();
        for (String tab : Centros.FONTES.keySet()) {
            for (Row r : con.execute("SELECT * FROM " + tab)) {
                String n = Centros.nomeDe(tab, r.dict());
                if (Py.truthy(n)) out.add(n);
            }
        }
        return out;
    }

    public static List<Map<String, Object>> listarCentros(Conexao con) {
        Centros.sincronizar(con);
        Map<String, Long> uso = new LinkedHashMap<>();
        for (String tab : TABELAS_CC) {
            for (Row r : con.execute("SELECT centro_custos AS n, COUNT(*) AS q FROM " + tab + " WHERE centro_custos IS NOT NULL "
                    + "AND centro_custos<>'' GROUP BY centro_custos")) uso.merge(r.s("n"), r.lng("q"), Long::sum);
        }
        Map<String, Object> reg = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT nome, origem FROM centros_custo")) reg.put(r.s("nome"), r.get("origem"));
        Set<String> auto = automaticos(con);
        TreeSet<String> nomes = new TreeSet<>((a, b) -> {
            int c = a.toLowerCase().compareTo(b.toLowerCase());
            return c != 0 ? c : a.compareTo(b);
        });
        nomes.addAll(reg.keySet());
        nomes.addAll(uso.keySet());
        List<Map<String, Object>> out = new ArrayList<>();
        for (String n : nomes) {
            out.add(Py.map("nome", n, "origem", reg.containsKey(n) ? Py.or(reg.get(n), "Manual") : "Só nos lançamentos",
                    "lancamentos", uso.getOrDefault(n, 0L), "do_projeto", auto.contains(n)));
        }
        return out;
    }

    static boolean existe(Conexao con, String nome) {
        if (con.execute("SELECT 1 FROM centros_custo WHERE nome=?", nome).fetchone() != null) return true;
        for (String t : TABELAS_CC) if (con.execute("SELECT 1 FROM " + t + " WHERE centro_custos=? LIMIT 1", nome).fetchone() != null) return true;
        return false;
    }

    static long mover(Conexao con, String de, String para) {
        long n = 0;
        for (String t : TABELAS_CC) n += con.execute("UPDATE " + t + " SET centro_custos=? WHERE centro_custos=?", para, de).rowcount;
        return n;
    }

    public static Map<String, Object> renomearCentro(Conexao con, Object nome0, Object novo0) {
        String nome = limpo(nome0), novo = limpo(novo0);
        if (novo.isEmpty()) throw new IllegalArgumentException("Informe o nome novo.");
        if (novo.equals(nome)) return Py.map("nome", novo, "lancamentos", 0L);
        return Db.comTrava(() -> {
            if (!existe(con, nome)) throw new IllegalArgumentException("Centro de custo não encontrado.");
            if (automaticos(con).contains(nome)) {
                throw new IllegalArgumentException("Este centro vem do cadastro do projeto: o nome muda junto com o ID ou o cliente do projeto.");
            }
            if (!novo.equalsIgnoreCase(nome) && (con.execute("SELECT 1 FROM centros_custo WHERE lower(nome)=lower(?)", novo).fetchone() != null
                    || existe(con, novo))) {
                throw new IllegalArgumentException("Já existe um centro com esse nome. Para juntar os dois, use Excluir e mova os lançamentos para ele.");
            }
            Row r = con.execute("SELECT origem, criado_em FROM centros_custo WHERE nome=?", nome).fetchone();
            con.execute("DELETE FROM centros_custo WHERE nome=?", nome);
            con.execute("INSERT INTO centros_custo (nome, origem, criado_em) VALUES (?,?,?)", novo,
                    r != null && Py.truthy(r.get("origem")) ? r.get("origem") : "Manual",
                    r != null && Py.truthy(r.get("criado_em")) ? r.get("criado_em") : Py.agoraTxt());
            long n = mover(con, nome, novo);
            Trilha.registrar(con, "renomear centro de custo", "centros_custo", nome, Py.map("nome", nome), Py.map("nome", novo, "lancamentos", n));
            con.commit();
            return Py.map("nome", novo, "lancamentos", n);
        });
    }

    public static Map<String, Object> excluirCentro(Conexao con, Object nome0, Object destino0) {
        String nome = limpo(nome0);
        String destino = limpo(destino0).isEmpty() ? null : limpo(destino0);
        return Db.comTrava(() -> {
            if (!existe(con, nome)) throw new IllegalArgumentException("Centro de custo não encontrado.");
            if (automaticos(con).contains(nome)) {
                throw new IllegalArgumentException("Este centro vem do cadastro de um projeto que ainda existe: ele voltaria sozinho. "
                        + "Ele sai quando o projeto sair.");
            }
            long uso = 0;
            for (String t : TABELAS_CC) uso += Py.toInt(con.execute("SELECT COUNT(*) FROM " + t + " WHERE centro_custos=?", nome).escalar());
            if (uso > 0 && destino == null) {
                throw new IllegalArgumentException("Há " + uso + " lançamento(s) neste centro. Escolha para qual centro movê-los.");
            }
            if (destino != null && (destino.equals(nome) || !existe(con, destino))) {
                throw new IllegalArgumentException("Escolha outro centro de custo que já exista para receber os lançamentos.");
            }
            long n = uso > 0 ? mover(con, nome, destino) : 0;
            con.execute("DELETE FROM centros_custo WHERE nome=?", nome);
            Trilha.registrar(con, "excluir centro de custo", "centros_custo", nome, Py.map("nome", nome, "lancamentos", uso),
                    Py.map("movidos_para", destino, "lancamentos", n));
            con.commit();
            return Py.map("movidos", n);
        });
    }

    // ------------------------------------------------------------------ subcategorias
    static Long codigoOk(Conexao con, Object codigo) {
        if (BancoBase.vazio(codigo)) return null;
        long c;
        try {
            if (codigo instanceof Double dd) c = (long) (double) dd;
            else c = Py.toInt(codigo);
        } catch (RuntimeException e) {
            throw new IllegalArgumentException("Linha da DRE inválida.");
        }
        if (con.execute("SELECT 1 FROM plano_contas WHERE codigo=?", c).fetchone() == null) throw new IllegalArgumentException("Linha da DRE inválida.");
        return c;
    }

    public static List<Map<String, Object>> listarSub(Conexao con) {
        Map<String, Object> uso = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT categoria AS n, COUNT(*) AS q FROM custos WHERE categoria IS NOT NULL GROUP BY categoria")) uso.put(r.s("n"), r.get("q"));
        List<Map<String, Object>> out = new ArrayList<>();
        for (Row r : con.execute("SELECT nome, codigo FROM categorias ORDER BY nome COLLATE NOCASE")) {
            out.add(Py.map("nome", r.get("nome"), "codigo", r.get("codigo"), "lancamentos", uso.getOrDefault(r.s("nome"), 0L)));
        }
        return out;
    }

    /** Subcategoria -> linha da DRE (a da tabela vale sobre a lista fixa antiga). Ligado em Rotas.categoriaCodigo. */
    public static Map<String, Object> categoriaCodigo(Conexao con) {
        Map<String, Object> out = new LinkedHashMap<>(ContasBase.CATEGORIA_CODIGO);
        for (Row r : con.execute("SELECT nome, codigo FROM categorias WHERE codigo IS NOT NULL")) out.put(r.s("nome"), r.get("codigo"));
        return out;
    }

    public static void criarSub(Conexao con, Object nome0, Object codigo) {
        String nome = limpo(nome0);
        if (nome.isEmpty()) throw new IllegalArgumentException("Informe o nome da subcategoria.");
        Long cod = codigoOk(con, codigo);
        Db.comTrava(() -> {
            if (con.execute("SELECT 1 FROM categorias WHERE lower(nome)=lower(?)", nome).fetchone() != null) {
                throw new IllegalArgumentException("Já existe uma subcategoria com esse nome.");
            }
            if (con.execute("SELECT 1 FROM plano_contas WHERE lower(nome)=lower(?)", nome).fetchone() != null) {
                throw new IllegalArgumentException("Esse nome já é de uma linha da DRE. Use um nome diferente para a subcategoria.");
            }
            con.execute("INSERT INTO categorias (nome, codigo) VALUES (?,?)", nome, cod);
            Trilha.registrar(con, "criar subcategoria", "categorias", nome, null, Py.map("nome", nome, "codigo", cod));
            con.commit();
        });
    }

    public static Map<String, Object> editarSub(Conexao con, Object nome0, Map<String, Object> d) {
        String nome = limpo(nome0);
        String novo = limpo(d.get("nome")).isEmpty() ? nome : limpo(d.get("nome"));
        return Db.comTrava(() -> {
            Row r = con.execute("SELECT nome, codigo FROM categorias WHERE nome=?", nome).fetchone();
            if (r == null) throw new IllegalArgumentException("Subcategoria não encontrada.");
            Object cod = d.containsKey("codigo") ? codigoOk(con, d.get("codigo")) : r.get("codigo");
            long n = 0;
            if (!novo.equals(nome)) {
                if (con.execute("SELECT 1 FROM categorias WHERE lower(nome)=lower(?) AND nome<>?", novo, nome).fetchone() != null) {
                    throw new IllegalArgumentException("Já existe uma subcategoria com esse nome.");
                }
                if (con.execute("SELECT 1 FROM plano_contas WHERE lower(nome)=lower(?)", novo).fetchone() != null) {
                    throw new IllegalArgumentException("Esse nome já é de uma linha da DRE. Use um nome diferente para a subcategoria.");
                }
                for (String t : List.of("custos", "lancamentos", "depara_extrato")) {
                    n += con.execute("UPDATE " + t + " SET categoria=? WHERE categoria=?", novo, nome).rowcount;
                }
            }
            con.execute("UPDATE categorias SET nome=?, codigo=? WHERE nome=?", novo, cod, nome);
            Trilha.registrar(con, "editar subcategoria", "categorias", nome, Py.map("nome", nome, "codigo", r.get("codigo")),
                    Py.map("nome", novo, "codigo", cod, "lancamentos", n));
            con.commit();
            return Py.map("lancamentos", n);
        });
    }

    /** Sai da lista; os lançamentos antigos guardam o nome e seguem na mesma linha da DRE. */
    public static void excluirSub(Conexao con, Object nome) {
        Db.comTrava(() -> {
            Row r = con.execute("SELECT nome, codigo FROM categorias WHERE nome=?", nome).fetchone();
            if (r == null) throw new IllegalArgumentException("Subcategoria não encontrada.");
            con.execute("DELETE FROM categorias WHERE nome=?", nome);
            Trilha.registrar(con, "excluir subcategoria", "categorias", nome, Py.map("nome", nome, "codigo", r.get("codigo")), null);
            con.commit();
        });
    }
}
