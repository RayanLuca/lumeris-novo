package br.com.lumeris.erp.pessoas;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** pessoas_cadastro.py: funcionários (listar, salvar, excluir) e feriados (listar, salvar, excluir). */
public final class PessoasCadastro {
    private PessoasCadastro() {}

    /** Todos os funcionários (ativos primeiro, pela ordem e nome). Usado por Relatórios/Estoque. */
    public static List<Map<String, Object>> funcionarios(Conexao con) {
        return Row.dicts(con.execute("SELECT * FROM funcionarios ORDER BY ativo DESC, ordem, nome COLLATE NOCASE").fetchall());
    }

    public static Long salvarFuncionario(Conexao con, Map<String, Object> d, Long fid) {
        Map<String, Object> vals = new LinkedHashMap<>();
        for (Map.Entry<String, String> e : PessoasBase.CAMPOS_FUNC.entrySet()) {
            String k = e.getKey(), t = e.getValue();
            if (!d.containsKey(k)) continue;
            Object v = d.get(k);
            switch (t) {
                case "data" -> {
                    LocalDate x = Py.parseDate(v);
                    v = x != null ? x.toString() : null;
                }
                case "float" -> v = (v == null || "".equals(v)) ? null : (Object) Py.num(v);
                case "int" -> {
                    boolean zero = (v instanceof Number nn && nn.doubleValue() == 0) || "0".equals(v) || Boolean.FALSE.equals(v);
                    if (zero) v = 0L;
                    else {
                        String s = Py.str(v).replaceFirst("^-+", "");
                        v = PessoasBase.digitos(s) ? (Object) Py.toInt(v) : (Object) 1L;
                    }
                }
                default -> {
                    if (v != null) {
                        String s = Py.str(v).strip();
                        v = s.isEmpty() ? null : s;
                    }
                }
            }
            vals.put(k, v);
        }
        if (fid == null && !Py.truthy(vals.get("nome"))) throw new IllegalArgumentException("Informe o nome do funcionário.");
        if (vals.containsKey("nome") && !Py.truthy(vals.get("nome"))) throw new IllegalArgumentException("Informe o nome do funcionário.");
        if (Py.truthy(vals.get("tipo")) && !PessoasBase.TIPOS.contains(Py.str(vals.get("tipo")).toUpperCase())) {
            throw new IllegalArgumentException("Tipo inválido.");
        }
        if (Py.truthy(vals.get("area")) && !PessoasBase.AREAS.contains(Py.str(vals.get("area")).toUpperCase())) {
            throw new IllegalArgumentException("Área inválida.");
        }
        for (String k : List.of("tipo", "area")) if (Py.truthy(vals.get(k))) vals.put(k, Py.str(vals.get(k)).toUpperCase());
        if (vals.containsKey("empresa")) vals.put("empresa", Py.normEmpresa(vals.get("empresa"), "ILUMINAR"));
        final Long fid0 = fid;
        return Db.comTrava(() -> {
            Long id = fid0;
            if (id != null) {
                // corrigido: no Python o PUT de um id inexistente respondia 200 sem mudar nada
                if (con.execute("SELECT 1 FROM funcionarios WHERE id=?", id).fetchone() == null) {
                    throw new br.com.lumeris.erp.base.ApiError("Funcionário não encontrado.", 404);
                }
                if (!vals.isEmpty()) {
                    List<String> sets = new ArrayList<>();
                    for (String k : vals.keySet()) sets.add(k + "=?");
                    List<Object> args = new ArrayList<>(vals.values());
                    args.add(id);
                    con.executeL("UPDATE funcionarios SET " + String.join(",", sets) + " WHERE id=?", args);
                }
            } else {
                vals.putIfAbsent("empresa", "ILUMINAR");
                id = con.executeL("INSERT INTO funcionarios (" + String.join(",", vals.keySet()) + ") VALUES ("
                        + String.join(",", java.util.Collections.nCopies(vals.size(), "?")) + ")", vals.values()).lastrowid;
            }
            con.commit();
            return id;
        });
    }

    public static void excluirFuncionario(Conexao con, long fid) {
        if (con.execute("SELECT 1 FROM presenca WHERE func_id=? LIMIT 1", fid).fetchone() != null) {
            throw new IllegalArgumentException("Funcionário com presença lançada não pode ser excluído: informe a data de desligamento ou desative.");
        }
        Db.comTrava(() -> {
            con.execute("DELETE FROM funcionarios WHERE id=?", fid);
            con.commit();
        });
    }

    public static List<Map<String, Object>> feriados(Conexao con, Object ano) {
        String sql = "SELECT * FROM feriados";
        List<Object> args = new ArrayList<>();
        if (Py.truthy(ano)) {
            sql += " WHERE substr(data,1,4)=?";
            args.add(Py.str(ano));
        }
        return Row.dicts(con.executeL(sql + " ORDER BY data", args).fetchall());
    }

    public static void salvarFeriado(Conexao con, Map<String, Object> d) {
        LocalDate data = Py.parseDate(d.get("data"));
        if (data == null) throw new IllegalArgumentException("Data inválida.");
        String nome = Py.s(d.get("nome")).strip();
        Db.comTrava(() -> {
            con.execute("INSERT INTO feriados (data, nome) VALUES (?,?) ON CONFLICT(data) DO UPDATE SET nome=excluded.nome",
                    data.toString(), nome.isEmpty() ? "Feriado" : nome);
            con.commit();
        });
    }

    public static void excluirFeriado(Conexao con, String data) {
        Db.comTrava(() -> {
            con.execute("DELETE FROM feriados WHERE data=?", data);
            con.commit();
        });
    }
}
