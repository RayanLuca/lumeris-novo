package br.com.lumeris.erp.estoque;

import static br.com.lumeris.erp.estoque.EstoqueBase.TIPOS;
import static br.com.lumeris.erp.estoque.EstoqueBase.VIDA_UTIL_PADRAO;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * Bloco Estoque – Patrimônio (estoque_patrimonio.py): ferramentas e bens fora do estoque de obra, depreciação linear pela
 * vida útil (padrão 60 meses) a partir da aquisição; sugestões de produtos com nome de ferramenta; mudança de tipo.
 */
public final class EstoquePatrimonio {
    private EstoquePatrimonio() {}

    static final Pattern PALAVRAS_FERRAMENTA = Pattern.compile(
            "FURADEIRA|PARAFUSADEIRA|ESMERILHADEIRA|LIXADEIRA|\\bSERRA\\b|SERRA (MARMORE|CIRCULAR|COPO|TICO)|ESCADA|ALICATE|"
                    + "CHAVE (DE |FENDA|PHILIPS|PHILLIPS|BOCA|ALLEN|CATRACA|COMBINADA|ESTRELA|TORX)|MARTELO|MARRETA|TRENA|MULTIMETRO|"
                    + "AMPERIMETRO|MEGOMETRO|TERROMETRO|\\bNIVEL\\b|CRIMPADOR|TORQUIMETRO|FERRAMENTA|SOPRADOR|PE DE CABRA|CARRINHO DE MAO|"
                    + "ANDAIME|EXTENSAO|LANTERNA|MALETA|COMPRESSOR|GERADOR|MAQUINA DE SOLDA|PISTOLA|DECAPADOR|TALHA|MACACO|NOTEBOOK|"
                    + "CAMERA TERMICA|DRONE");
    static final Pattern NAO_FERRAMENTA = Pattern.compile("PRENSA CABO|SECCIONADORA|DISJUNTOR|MODULO|INVERSOR");

    /** Meses inteiros completos de a até b. */
    static int mesesEntre(LocalDate a, LocalDate b) {
        int m = (b.getYear() - a.getYear()) * 12 + (b.getMonthValue() - a.getMonthValue());
        return Math.max(0, m - (b.getDayOfMonth() < a.getDayOfMonth() ? 1 : 0));
    }

    static Map<Long, Object> inicio(Conexao con) {
        Map<Long, Object> out = new HashMap<>();
        for (Row r : con.execute("SELECT item_id, MIN(data) d FROM estoque_entradas GROUP BY item_id")) out.put(r.lng("item_id"), r.get("d"));
        for (Row r : con.execute("SELECT item_id, MIN(data) d FROM estoque_saidas GROUP BY item_id")) out.putIfAbsent(r.lng("item_id"), r.get("d"));
        return out;
    }

    public static Map<String, Object> listar(Conexao con, LocalDate hoje0) {
        LocalDate hoje = hoje0 != null ? hoje0 : LocalDate.now();
        Map<Long, Object> ini = inicio(con);
        List<Map<String, Object>> linhas = new ArrayList<>();
        for (Map<String, Object> it : EstoqueBase.itens(con)) {
            if (!"PATRIMONIO".equals(it.get("tipo"))) continue;
            long id = Py.toInt(it.get("id"));
            int vida = (int) Py.toInt(Py.or(it.get("vida_util_meses"), (long) VIDA_UTIL_PADRAO));
            Object aq = Py.or(Py.or(it.get("aquisicao"), ini.get(id)), hoje.toString());
            LocalDate d0;
            try {
                String s = Py.str(aq);
                d0 = LocalDate.parse(s.substring(0, Math.min(10, s.length())));
            } catch (RuntimeException e) {
                d0 = hoje;
            }
            double base = Py.round((Double) it.get("valor"), 2);
            double mensal = vida != 0 ? Py.round(base / vida, 2) : 0.0;
            int meses = Math.min(vida, mesesEntre(d0, hoje));
            double acum = Py.round(Math.min(base, mensal * meses), 2);
            int fimM = d0.getMonthValue() - 1 + vida;
            String fim = LocalDate.of(d0.getYear() + Math.floorDiv(fimM, 12), Math.floorMod(fimM, 12) + 1, 1).toString().substring(0, 7);
            linhas.add(Py.map("id", it.get("id"), "codigo", it.get("codigo"), "nome", it.get("nome"), "categoria", it.get("categoria"), "saldo", it.get("saldo"),
                    "custo_medio", it.get("custo_medio"), "valor", base, "aquisicao", d0.toString(), "aquisicao_gravada", Py.truthy(it.get("aquisicao")),
                    "vida_util_meses", vida, "meses", meses, "depreciacao_mensal", meses < vida ? mensal : 0.0,
                    "depreciacao_acumulada", acum, "valor_liquido", Py.round(base - acum, 2), "fim", fim, "ativo", it.get("ativo")));
        }
        linhas.sort(Comparator.comparingDouble(x -> -(Double) x.get("valor")));
        return Py.map("linhas", linhas, "valor", soma(linhas, "valor"), "depreciacao_acumulada", soma(linhas, "depreciacao_acumulada"),
                "valor_liquido", soma(linhas, "valor_liquido"), "depreciacao_mes", soma(linhas, "depreciacao_mensal"), "vida_padrao", VIDA_UTIL_PADRAO);
    }

    static double soma(List<Map<String, Object>> l, String k) {
        double s = 0;
        for (Map<String, Object> x : l) s += (Double) x.get(k);
        return Py.round(s, 2);
    }

    /** Produtos ainda como estoque de obra com nome de ferramenta. */
    public static List<Map<String, Object>> sugestoes(Conexao con) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> it : EstoqueBase.itens(con)) {
            String n = EstoqueBase.norm(it.get("nome"));
            if (!Long.valueOf(0).equals(it.get("ativo")) && EstoqueBase.tipoDe(it).equals("MATERIAL") && PALAVRAS_FERRAMENTA.matcher(n).find()
                    && !NAO_FERRAMENTA.matcher(n).find()) {
                out.add(Py.map("id", it.get("id"), "codigo", it.get("codigo"), "nome", it.get("nome"), "categoria", it.get("categoria"),
                        "saldo", it.get("saldo"), "valor", it.get("valor")));
            }
        }
        out.sort(Comparator.comparingDouble(x -> -(Double) x.get("valor")));
        return out;
    }

    /** Muda o tipo de vários produtos de uma vez. */
    public static long mover(Conexao con, Object ids0, Object tipo0) {
        String tipo = Py.s(tipo0).strip().toUpperCase();
        if (!TIPOS.contains(tipo)) throw new IllegalArgumentException("Tipo do produto inválido.");
        List<Object> args = new ArrayList<>();
        args.add(tipo);
        for (Object x : Py.asList(ids0)) if (Py.str(x).strip().matches("[0-9]+")) args.add(Long.valueOf(Py.str(x).strip()));
        if (args.size() == 1) throw new IllegalArgumentException("Marque pelo menos um produto.");
        return Db.comTrava(() -> {
            long n = con.executeL("UPDATE estoque_itens SET tipo=? WHERE id IN (" + EstoqueBase.marcas(args.size() - 1) + ")", args).rowcount;
            con.commit();
            return n;
        });
    }
}
