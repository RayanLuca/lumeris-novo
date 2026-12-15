package br.com.lumeris.erp.fin;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.base.Trilha;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Subcategorias da DRE (parte "subcategorias" de banco_config.py): tabela categorias com a linha da DRE (codigo).
 * A subcategoria só detalha; a DRE soma pelo codigo. Tudo fica na trilha.
 */
public final class Categorias {
    private Categorias() {}

    static String limpo(Object nome) {
        return String.join(" ", Py.s(nome).strip().split("\\s+")).strip();
    }

    static Long codigoOk(Conexao con, Object codigo) {
        if (codigo == null || "".equals(codigo)) return null;
        long c;
        try {
            c = Py.toInt(codigo);
        } catch (RuntimeException e) {
            throw new IllegalArgumentException("Linha da DRE inválida.");
        }
        if (con.execute("SELECT 1 FROM plano_contas WHERE codigo=?", c).fetchone() == null) throw new IllegalArgumentException("Linha da DRE inválida.");
        return c;
    }

    public static List<Map<String, Object>> listarSub(Conexao con) {
        Map<Object, Object> uso = new HashMap<>();
        for (Row r : con.execute("SELECT categoria AS n, COUNT(*) AS q FROM custos WHERE categoria IS NOT NULL GROUP BY categoria")) uso.put(r.get("n"), r.get("q"));
        List<Map<String, Object>> out = new ArrayList<>();
        for (Row r : con.execute("SELECT nome, codigo FROM categorias ORDER BY nome COLLATE NOCASE")) {
            out.add(Py.map("nome", r.get("nome"), "codigo", r.get("codigo"), "lancamentos", uso.getOrDefault(r.get("nome"), 0L)));
        }
        return out;
    }

    /** Subcategoria -> linha da DRE (a da tabela vale sobre a lista fixa antiga). Gancho Rotas.categoriaCodigo. */
    public static Map<String, Object> categoriaCodigo(Conexao con) {
        Map<String, Object> out = new LinkedHashMap<>();
        ContasBase.CATEGORIA_CODIGO.forEach((k, v) -> out.put(k, (long) v));
        for (Row r : con.execute("SELECT nome, codigo FROM categorias WHERE codigo IS NOT NULL")) out.put(Py.str(r.get("nome")), r.get("codigo"));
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
        String n1 = limpo(d.get("nome"));
        String novo = n1.isEmpty() ? nome : n1;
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

    public static void excluirSub(Conexao con, String nome) {
        Db.comTrava(() -> {
            Row r = con.execute("SELECT nome, codigo FROM categorias WHERE nome=?", nome).fetchone();
            if (r == null) throw new IllegalArgumentException("Subcategoria não encontrada.");
            con.execute("DELETE FROM categorias WHERE nome=?", nome);
            Trilha.registrar(con, "excluir subcategoria", "categorias", nome, Py.map("nome", nome, "codigo", r.get("codigo")), null);
            con.commit();
        });
    }
}
