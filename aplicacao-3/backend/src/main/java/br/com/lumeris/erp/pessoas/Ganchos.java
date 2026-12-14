package br.com.lumeris.erp.pessoas;

import br.com.lumeris.erp.base.ApiError;
import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Config;
import br.com.lumeris.erp.base.Json;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.web.Rotas;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.BiFunction;
import java.util.function.Function;

/**
 * Funções de OUTROS blocos que o bloco Pessoas usa e que ainda não existem em Java. Cada gancho tem um padrão seguro;
 * o bloco dono atribui a versão dele no seu ligar().
 */
public final class Ganchos {
    private Ganchos() {}

    /**
     * Estoque (estoque.opcoes(con)["projetos"]): [{valor "tab:id", rotulo, tipo, status}]. Padrão: a mesma consulta do
     * Python (só leitura), para a presença funcionar antes do bloco Estoque chegar.
     */
    public static volatile Function<Conexao, List<Map<String, Object>>> projetosEstoque = Ganchos::projetosPadrao;

    static List<Map<String, Object>> projetosPadrao(Conexao con) {
        List<Map<String, Object>> proj = new ArrayList<>();
        for (String t : List.of("instalacao", "manutencao")) {
            String st = t.equals("instalacao") ? "projeto" : "fin";
            for (Row r : con.execute("SELECT id, id_projeto, cliente, status_" + st + " st FROM " + t + " ORDER BY id DESC")) {
                proj.add(Py.map("valor", t + ":" + r.get("id"), "rotulo", (Py.s(r.get("id_projeto")) + " " + Py.s(r.get("cliente"))).strip(),
                        "tipo", t.equals("instalacao") ? "Instalação" : "Manutenção", "status", r.get("st")));
            }
        }
        return proj;
    }

    /**
     * Fiscal (fiscal_cadastros.empresa_cfg(con, emp)): configuração fiscal da empresa (razao, cnpj…). Padrão: o que está
     * gravado em fiscal_empresas.dados sobre os valores básicos (sem os padrões fiscais completos).
     */
    public static volatile BiFunction<Conexao, String, Map<String, Object>> empresaCfg = (con, emp0) -> {
        String emp = Py.normEmpresa(emp0, "ILUMINAR");
        Map<String, Object> base = new LinkedHashMap<>(Py.map("empresa", emp));
        Row r = con.execute("SELECT dados FROM fiscal_empresas WHERE empresa=?", emp).fetchone();
        if (r != null) {
            try {
                base.putAll(Json.mapa(r.get("dados"), "{}"));
            } catch (RuntimeException ignored) {
                // dados inválidos: fica o básico
            }
        }
        return base;
    };

    /** Entrega técnica (bloco Estoque, entrega_tecnica.py): o que o app de campo usa. */
    public interface EntregaCampo {
        /** et._dir(tab, ref): pasta da entrega (criada se faltar). */
        Path dir(String tab, long ref);

        /** et._dados(con, tab, ref): dados salvos sobre o padrão. */
        Map<String, Object> dados(Conexao con, String tab, long ref);

        /** et._gravar_campo(con, tab, ref, campo, valor) */
        void gravarCampo(Conexao con, String tab, long ref, String campo, Object valor);

        /** et.guardar_foto(con, tab, ref, base64) -> nome do arquivo */
        String guardarFoto(Conexao con, String tab, long ref, String b64);

        /** et.pasta_projeto(rel): pasta do projeto no Drive, ou null */
        Path pastaProjeto(Object rel);
    }

    public static volatile EntregaCampo entrega = new EntregaCampo() {
        @Override
        public Path dir(String tab, long ref) {
            if (!CampoApp.TABS.contains(tab)) throw new IllegalArgumentException("Projeto inválido.");
            Path p = Config.pastaDados().resolve("entregas").resolve(tab + "_" + ref);
            try {
                java.nio.file.Files.createDirectories(p);
            } catch (java.io.IOException e) {
                throw new IllegalArgumentException(e.getMessage());
            }
            return p;
        }

        @Override
        public Map<String, Object> dados(Conexao con, String tab, long ref) {
            Row r = con.execute("SELECT dados FROM entregas_tecnicas WHERE vinc_tab=? AND vinc_ref=?", tab, ref).fetchone();
            return r == null ? new LinkedHashMap<>() : new LinkedHashMap<>(Json.mapa(r.get("dados"), "{}"));
        }

        @Override
        public void gravarCampo(Conexao con, String tab, long ref, String campo, Object valor) {
            throw new IllegalArgumentException("A entrega técnica ainda não foi passada para a Aplicação 3.");
        }

        @Override
        public String guardarFoto(Conexao con, String tab, long ref, String b64) {
            throw new IllegalArgumentException("A entrega técnica ainda não foi passada para a Aplicação 3.");
        }

        @Override
        public Path pastaProjeto(Object rel) {
            return null;
        }
    };

    /** /api/pessoas/bonus/* (bonus_operacional.py): ainda fora deste porte. */
    public static volatile Rotas.Modulo bonus = p -> {
        throw new ApiError("Esta parte do sistema ainda não foi passada para a Aplicação 3 (bonus_operacional).", 501);
    };

    /** /api/pessoas/terceiros|prestadoras/* (terceiros.py): ainda fora deste porte. */
    public static volatile Rotas.Modulo terceiros = p -> {
        throw new ApiError("Esta parte do sistema ainda não foi passada para a Aplicação 3 (terceiros).", 501);
    };
}
