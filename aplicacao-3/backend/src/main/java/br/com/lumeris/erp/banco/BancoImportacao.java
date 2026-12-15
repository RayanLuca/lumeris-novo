package br.com.lumeris.erp.banco;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Json;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.base.Trilha;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.HashSet;

/**
 * Bloco Banco – importação do extrato (banco_importacao.py): reconhecer as colunas do arquivo do banco, normalizar as
 * linhas, gravar só o que ainda não existe na conta (extrato acumulativo), histórico dos envios e desfazer um envio.
 */
public final class BancoImportacao {
    private BancoImportacao() {}

    public static final List<String> HEAD_DESC = List.of("historico", "descricao", "lancamento", "memo", "nome", "detalhe");

    /** Procura a linha de títulos (Data / Histórico / Valor ou Crédito e Débito) nas primeiras linhas do arquivo. */
    public static Map<String, Object> detectarConfig(List<List<Object>> grid) {
        for (int i = 0; i < Math.min(60, grid.size()); i++) {
            List<String> cells = new ArrayList<>();
            for (Object c : grid.get(i)) cells.add(BancoBase.norm(c));
            Integer colData = null, colValor = null, colCred = null, colDeb = null;
            for (int j = 0; j < cells.size(); j++) if (colData == null && cells.get(j).startsWith("data")) colData = j;
            if (colData == null) continue;
            for (int j = 0; j < cells.size(); j++) {
                String c = cells.get(j);
                if (colValor == null && c.startsWith("valor") && !c.contains("saldo")) colValor = j;
                if (colCred == null && (c.startsWith("credito") || c.startsWith("entrada"))) colCred = j;
                if (colDeb == null && (c.startsWith("debito") || c.startsWith("saida"))) colDeb = j;
            }
            Integer colDebUse;
            if (colValor == null && colCred != null) {
                colValor = colCred;
                colDebUse = colDeb;
            } else colDebUse = null;
            if (colValor == null) continue;
            List<Integer> descs = new ArrayList<>();
            for (int j = 0; j < cells.size(); j++) {
                if (j == colData || j == colValor) continue;
                String c = cells.get(j);
                for (String h : HEAD_DESC) {
                    if (c.startsWith(h)) {
                        descs.add(j);
                        break;
                    }
                }
            }
            if (descs.isEmpty()) {
                for (int j = 0; j < cells.size(); j++) {
                    String c = cells.get(j);
                    if (!c.isEmpty() && j != colData && j != colValor && (colDebUse == null || j != colDebUse) && !c.contains("saldo")
                            && !c.contains("docto") && !c.contains("situacao")) {
                        descs.add(j);
                        break;
                    }
                }
            }
            Map<String, Object> r = new LinkedHashMap<>();
            r.put("primeira_linha", (long) i + 2);
            r.put("col_data", (long) colData + 1);
            r.put("col_desc", descs.isEmpty() ? null : (Object) (long) (descs.get(0) + 1));
            r.put("col_desc2", descs.size() > 1 ? (Object) (long) (descs.get(1) + 1) : null);
            r.put("col_valor", (long) colValor + 1);
            r.put("col_debito", colDebUse != null ? (Object) (long) (colDebUse + 1) : null);
            return r;
        }
        return null;
    }

    public record Normalizado(List<Map<String, Object>> linhas, int ignoradas) {}

    /** Linhas do arquivo -> [{data, descricao, valor}] e quantidade ignorada (sem data ou sem valor). */
    public static Normalizado normalizar(List<List<Object>> grid, Map<String, Object> c) {
        List<Map<String, Object>> out = new ArrayList<>();
        int ign = 0;
        long ini = Py.truthy(c.get("primeira_linha")) ? Py.toInt(c.get("primeira_linha")) : 1;
        for (int i = 1; i <= grid.size(); i++) {
            List<Object> row = grid.get(i - 1);
            if (i < ini || row.stream().allMatch(BancoBase::vazio)) continue;
            LocalDate dd = Py.parseDate(Conciliacao.cell(row, c.get("col_data")));
            Double val = Conciliacao.parseValor(Conciliacao.cell(row, c.get("col_valor")));
            Object debRaw = Conciliacao.cell(row, c.get("col_debito"));
            if (val != null && Py.truthy(c.get("col_debito")) && !BancoBase.vazio(debRaw)) {
                Double deb = Conciliacao.parseValor(debRaw);
                val = deb == null ? null : Py.round(val - Math.abs(deb), 2);
            }
            if (dd == null || val == null || Math.abs(val) < 0.005) {
                ign++;
                continue;
            }
            String desc = Conciliacao.juntarDesc(Conciliacao.cell(row, c.get("col_desc")), Conciliacao.cell(row, c.get("col_desc2")));
            out.add(Py.map("data", dd.toString(), "descricao", desc, "valor", val));
        }
        return new Normalizado(out, ign);
    }

    /** Acrescenta ao extrato da conta só o que ainda não existe. Devolve o resumo ou {precisa_config, previa}. */
    @SuppressWarnings("unchecked")
    public static Map<String, Object> importar(Conexao con, Object contaId, String nomeArquivo, List<List<Object>> grid, Object cfg0,
                                               Map<String, Object> cfgSugerida) {
        Map<String, Object> conta = BancoBase.conta(con, contaId);
        Object cfgO = Py.truthy(cfg0) ? cfg0 : (Py.truthy(cfgSugerida) ? cfgSugerida : null);
        if (!Py.truthy(cfgO)) cfgO = detectarConfig(grid);
        if (!Py.truthy(cfgO)) cfgO = conta.get("config");
        Map<String, Object> cfg = cfgO instanceof Map<?, ?> ? (Map<String, Object>) cfgO : null;
        List<List<Object>> previa = grid.subList(0, Math.min(25, grid.size()));
        if (cfg == null || !Py.truthy(cfg.get("col_data")) || !Py.truthy(cfg.get("col_valor"))) {
            return Py.map("precisa_config", true, "previa", previa);
        }
        Normalizado nz = normalizar(grid, cfg);
        if (nz.linhas().isEmpty()) {
            return Py.map("precisa_config", true, "previa", previa,
                    "aviso", "Nenhuma linha com data e valor foi lida com estas colunas. Confira a configuração.");
        }
        Map<String, Object> r = gravarLinhas(con, BancoBase.intPy(contaId), nomeArquivo, nz.linhas(), cfg, true);
        String min = null, max = null;
        for (Map<String, Object> l : nz.linhas()) {
            String d = (String) l.get("data");
            if (min == null || d.compareTo(min) < 0) min = d;
            if (max == null || d.compareTo(max) > 0) max = d;
        }
        return Py.map("importacao_id", r.get("importacao_id"), "lidas", (long) nz.linhas().size(), "novas", r.get("novas"),
                "repetidas", r.get("repetidas"), "ignoradas", (long) nz.ignoradas(), "periodo", List.of(min, max), "config", cfg);
    }

    /** gancho para relatorios.Ganchos.importarExtrato: banco.importar(con, conta_id, origem, grade, cfg). */
    public static Map<String, Object> importar(Conexao con, Object contaId, String origem, List<List<Object>> grade, Object cfg) {
        return importar(con, contaId, origem, grade, cfg, null);
    }

    static String chaveDV(Object data, double valor) {
        double v = Py.round(valor, 2);
        return Py.str(data) + "|" + (v == 0.0 ? 0.0 : v);
    }

    /**
     * Grava no extrato da conta só as linhas que ainda não existem — a mesma regra para o arquivo do banco e para a API:
     * mesma data e mesmo valor = já existe (contando as repetidas). Devolve {importacao_id, novas, repetidas}.
     */
    public static Map<String, Object> gravarLinhas(Conexao con, long contaId, String origem, List<Map<String, Object>> linhas,
                                                   Map<String, Object> cfg, boolean registrarSemNovas) {
        return Db.transacaoImediata(con, () -> {
            Map<String, Integer> existentes = new LinkedHashMap<>();
            List<Map<String, Object>> espelhos = new ArrayList<>();
            for (Row r : con.execute("SELECT id, data, valor FROM extrato_mov WHERE conta_id=? AND manual=1 AND descricao LIKE ?", contaId,
                    "%" + BancoBase.ESPELHO)) espelhos.add(r.dict());
            Set<Long> idsEsp = new HashSet<>();
            for (Map<String, Object> e : espelhos) idsEsp.add(BancoBase.lng(e.get("id")));
            for (Row r : con.execute("SELECT id, data, valor FROM extrato_mov WHERE conta_id=?", contaId)) {
                if (idsEsp.contains(r.lng("id"))) continue;
                existentes.merge(chaveDV(r.get("data"), Py.num(r.get("valor"))), 1, Integer::sum);
            }
            List<Map<String, Object>> novas = new ArrayList<>();
            List<Object[]> adotadas = new ArrayList<>();
            int rep = 0;
            for (Map<String, Object> l : linhas) {
                String k = chaveDV(l.get("data"), Py.num(l.get("valor")));
                if (existentes.getOrDefault(k, 0) > 0) {
                    existentes.merge(k, -1, Integer::sum);
                    rep++;
                    continue;
                }
                Map<String, Object> esp = espelhoPara(espelhos, l, 5);
                if (esp != null) {
                    espelhos.remove(esp);
                    adotadas.add(new Object[]{esp.get("id"), l});
                } else novas.add(l);
            }
            Long iid = null;
            if (!novas.isEmpty() || !adotadas.isEmpty() || registrarSemNovas) {
                iid = con.execute("INSERT INTO extrato_import (conta_id, arquivo, criado_em, lidas, novas, repetidas) VALUES (?,?,?,?,?,?)",
                        contaId, origem, BancoBase.agora(), (long) linhas.size(), (long) (novas.size() + adotadas.size()), (long) rep).lastrowid;
                List<Object[]> seq = new ArrayList<>();
                for (Map<String, Object> l : novas) seq.add(new Object[]{contaId, l.get("data"), l.get("descricao"), l.get("valor"), iid, BancoBase.agora()});
                con.executemany("INSERT INTO extrato_mov (conta_id, data, descricao, valor, arquivado, importacao_id, manual, criado_em) "
                        + "VALUES (?,?,?,?,0,?,0,?)", seq);
                for (Object[] a : adotadas) {
                    Map<?, ?> l = (Map<?, ?>) a[1];
                    con.execute("UPDATE extrato_mov SET data=?, descricao=?, valor=?, manual=0, importacao_id=? WHERE id=?",
                            l.get("data"), l.get("descricao"), l.get("valor"), iid, a[0]);
                }
            }
            if (cfg != null) con.execute("UPDATE contas_fin SET config=? WHERE id=?", Json.dumps(cfg, true, false), contaId);
            return Py.map("importacao_id", iid, "novas", (long) novas.size(), "repetidas", (long) rep);
        });
    }

    /** Espelho com o mesmo valor e data até `dias` de distância (o mais próximo), para a linha do banco ocupar. */
    static Map<String, Object> espelhoPara(List<Map<String, Object>> espelhos, Map<String, Object> l, int dias) {
        LocalDate d = Py.parseDate(l.get("data"));
        Map<String, Object> melhor = null;
        long melhorGap = 0;
        for (Map<String, Object> e : espelhos) {
            LocalDate de = Py.parseDate(e.get("data"));
            if (Math.abs(Py.round(Py.num(e.get("valor")), 2) - Py.round(Py.num(l.get("valor")), 2)) >= 0.005 || d == null || de == null) continue;
            long gap = Math.abs(ChronoUnit.DAYS.between(d, de));
            if (gap <= dias && (melhor == null || gap < melhorGap)) {
                melhor = e;
                melhorGap = gap;
            }
        }
        return melhor;
    }

    public static List<Map<String, Object>> importacoes(Conexao con, Object contaId) {
        return Row.dicts(con.execute("SELECT * FROM extrato_import WHERE conta_id=? ORDER BY id DESC LIMIT 30", contaId).fetchall());
    }

    /** Remove as linhas de um envio, desde que nenhuma esteja conciliada. */
    public static void desfazerImportacao(Conexao con, long iid) {
        if (con.execute("SELECT 1 FROM extrato_mov m JOIN conc_link l ON l.mov_id=m.id WHERE m.importacao_id=? LIMIT 1", iid).fetchone() != null) {
            throw new IllegalArgumentException("Há linhas deste envio já conciliadas. Desvincule-as antes de desfazer o envio.");
        }
        Db.comTrava(() -> {
            Row imp = con.execute("SELECT * FROM extrato_import WHERE id=?", iid).fetchone();
            long n = con.execute("DELETE FROM extrato_mov WHERE importacao_id=?", iid).rowcount;
            con.execute("DELETE FROM extrato_import WHERE id=?", iid);
            Map<String, Object> antes = imp != null ? imp.dict() : new LinkedHashMap<>();
            antes.put("linhas", n);
            Trilha.registrar(con, "desfazer envio de extrato", "extrato_import", iid, antes, null);
            con.commit();
        });
    }
}
