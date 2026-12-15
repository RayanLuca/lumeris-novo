package br.com.lumeris.erp.fin;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Params;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;

/**
 * Ganchos para o motor da DRE (dre.py, bloco Relatórios), usados pela Precificação (custo fixo do trimestre) e pela
 * Composição do mês. Representação combinada:
 *   carregar(con)         = dre.load_all  -> {"p": parâmetros, "data": dados}; "data" é um Map cujas tabelas
 *                           ("instalacao", "manutencao", "continua", "seguros", "custos", "operacional") são List de Map e
 *                           "plano" é a List de Map do plano_contas;
 *   coletar(p, data, ano) = dre.collect   -> {empresa: {código: double[12]}};
 *   consolidar(L, visao)  = dre.consolidar -> {código: double[12]};
 *   series(lines, plano)  = dre.series_from_lines -> {"rb","ded","rl","cmv","inst","lb","com","adm","outras","ebitda","fin","ir","ll",...: double[12]}.
 * Padrões seguros enquanto o bloco Relatórios não liga: carga das tabelas e DRE vazia (custo fixo 0%).
 */
public final class MotorDre {
    private MotorDre() {}

    public interface Coletar {
        Map<String, Map<Integer, double[]>> coletar(Map<String, Object> p, Map<String, Object> data, int ano);
    }

    public interface Consolidar {
        Map<Integer, double[]> consolidar(Map<String, Map<Integer, double[]>> L, String visao);
    }

    public interface Series {
        Map<String, double[]> series(Map<Integer, double[]> lines, List<Map<String, Object>> plano);
    }

    public static volatile Function<Conexao, Map<String, Object>> carregar = MotorDre::carregarPadrao;
    public static volatile Coletar coletar = (p, data, ano) -> {
        Map<String, Map<Integer, double[]>> L = new LinkedHashMap<>();
        for (String e : Py.EMPRESAS) L.put(e, new LinkedHashMap<>());
        return L;
    };
    public static volatile Consolidar consolidar = (L, visao) -> new LinkedHashMap<>();
    public static volatile Series series = (lines, plano) -> {
        Map<String, double[]> s = new LinkedHashMap<>();
        for (String k : List.of("rb", "ded", "rl", "cmv", "inst", "lb", "com", "adm", "outras", "ebitda", "fin", "ir", "ll")) s.put(k, new double[12]);
        return s;
    };

    // constantes de dre.py
    public static final Set<Integer> INST_COD = Set.of(20, 21, 22, 23, 24, 25, 26, 27, 62, 73);
    public static final Set<Integer> ADM_COD = Set.of(34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 63, 65);
    public static final Set<Integer> RB_COD = Set.of(1, 2, 3, 4, 5, 6, 64);
    public static final Set<Integer> COM_COD = Set.of(28, 29, 30, 31, 32, 33, 70);
    public static final int COD_REPASSE = 68;
    public static final Set<Integer> OUTRAS_REC = Set.of(49, 52);
    public static final Set<Integer> OUTRAS_DESP = Set.of(50, 51);
    public static final Set<Integer> FORA_DRE = Set.of(69, 71, 72);

    public static Map<String, Object> carregarPadrao(Conexao con) {
        Map<String, Object> data = new LinkedHashMap<>();
        for (String t : List.of("instalacao", "manutencao", "continua", "seguros", "custos", "operacional")) {
            data.put(t, Row.dicts(con.execute("SELECT * FROM " + t).fetchall()));
        }
        data.put("plano", Row.dicts(con.execute("SELECT * FROM plano_contas ORDER BY codigo").fetchall()));
        return Py.map("p", Params.get(con), "data", data);
    }

    static boolean temTerceiro(Object equipe) {
        String s = Py.s(equipe).strip().toLowerCase();
        return s.startsWith("terc") || s.startsWith("mist");
    }
}
