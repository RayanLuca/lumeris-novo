package br.com.lumeris.erp.fin;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Centros de custo (centros.py): cada cliente cadastrado ganha "ID - Cliente"; avulsos são criados à mão. */
public final class Centros {
    private Centros() {}

    /** tabela -> {campo do ID, rótulo da origem} */
    public static final Map<String, String[]> FONTES = new LinkedHashMap<>();

    static {
        FONTES.put("instalacao", new String[]{"id_projeto", "Instalação"});
        FONTES.put("manutencao", new String[]{"id_projeto", "Manutenção"});
        FONTES.put("continua", new String[]{"id_contrato", "Contínua"});
        FONTES.put("seguros", new String[]{"numero", "ISS/IMS"});
    }

    public static String nomeDe(String tab, Map<String, Object> row) {
        String idv = Py.s(row.get(FONTES.get(tab)[0])).strip();
        String cli = Py.s(row.get("cliente")).strip();
        if (!idv.isEmpty() && !cli.isEmpty()) return idv + " - " + cli;
        if (!idv.isEmpty()) return idv;
        return cli.isEmpty() ? null : cli;
    }

    static boolean garantir(Conexao con, String nome, String origem) {
        if (nome == null) return false;
        return con.execute("INSERT INTO centros_custo (nome, origem, criado_em) VALUES (?,?,?) ON CONFLICT DO NOTHING", nome, origem,
                Py.agoraTxt()).rowcount > 0;
    }

    public static long sincronizar(Conexao con) {
        return Db.comTrava(() -> {
            long novos = 0;
            for (Map.Entry<String, String[]> e : FONTES.entrySet()) {
                for (Row r : con.execute("SELECT * FROM " + e.getKey()).fetchall()) {
                    if (garantir(con, nomeDe(e.getKey(), r.dict()), e.getValue()[1])) novos++;
                }
            }
            con.commit();
            return novos;
        });
    }

    public static void sincronizarLinha(Conexao con, String tab, long rid) {
        if (!FONTES.containsKey(tab)) return;
        Row r = con.execute("SELECT * FROM " + tab + " WHERE id=?", rid).fetchone();
        if (r != null) {
            Db.comTrava(() -> {
                garantir(con, nomeDe(tab, r.dict()), FONTES.get(tab)[1]);
                con.commit();
            });
        }
    }

    public static String criar(Conexao con, Object nome0) {
        String nome = String.join(" ", Py.s(nome0).strip().split("\\s+")).strip();
        if (nome.isEmpty()) throw new IllegalArgumentException("Informe o nome do centro de custo.");
        Db.comTrava(() -> {
            if (con.execute("SELECT 1 FROM centros_custo WHERE lower(nome)=lower(?)", nome).fetchone() != null) {
                throw new IllegalArgumentException("Já existe um centro de custo com esse nome.");
            }
            con.execute("INSERT INTO centros_custo (nome, origem, criado_em) VALUES (?,?,?)", nome, "Manual", Py.agoraTxt());
            con.commit();
        });
        return nome;
    }

    public static List<Map<String, Object>> listar(Conexao con) {
        return Row.dicts(con.execute("SELECT nome, origem FROM centros_custo ORDER BY nome").fetchall());
    }
}
