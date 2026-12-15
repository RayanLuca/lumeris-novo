package br.com.lumeris.erp.relatorios;

import br.com.lumeris.erp.base.ApiError;
import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.web.Arquivo;
import br.com.lumeris.erp.web.Pedido;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Base64;
import java.util.Map;

/**
 * Arquivos (server_rotas._rota_arquivos): GET /api/export/&lt;planilha&gt;.xlsx, POST /api/importar/&lt;tipo&gt; e /api/backup.
 * Backup: BackupPg (pg_dump, só leitura do banco).
 */
public final class Arquivos {
    private Arquivos() {}

    public static Object rota(Pedido pd) {
        Conexao con = pd.con();
        String head = pd.head();
        Map<String, String> q = pd.q();
        if (head.equals("export")) {
            Object[] va = Indicadores.anoVisao(q, con);
            String v = (String) va[0];
            int a = (Integer) va[1];
            String what = pd.parte(1);
            if (what.equals("relatorio.xlsx")) return new Arquivo(Exportadores.relatorioGerencial(con, v, a), Arquivo.XLSX,
                    "Lumeris_Relatorio_" + Exportadores.titulo(v) + "_" + a + ".xlsx");
            if (what.equals("projeto-dre.xlsx")) {
                try {
                    return new Arquivo(Exportadores.projetoDreXlsx(con, Py.truthy(q.get("tab")) ? q.get("tab") : "", Indicadores.intQ(q.get("id"))),
                            Arquivo.XLSX, "DRE_Projeto_" + Py.str(q.get("id")) + ".xlsx");
                } catch (IllegalArgumentException e) {
                    throw new ApiError(e.getMessage());
                }
            }
            if (what.equals("dados.xlsx")) return new Arquivo(Exportadores.dadosCompletos(con), Arquivo.XLSX, "Lumeris_Dados_Completos.xlsx");
            if (what.equals("conciliacao.xlsx")) return new Arquivo(Exportadores.conciliacaoXlsx(con), Arquivo.XLSX, "Lumeris_Conciliacao.xlsx");
            if (what.equals("funcionarios.xlsx")) return new Arquivo(Exportadores.funcionariosAtivosXlsx(con), Arquivo.XLSX, "Funcionarios_ativos.xlsx");
            throw new ApiError("Exportação inválida.", 404);
        }
        if (head.equals("importar")) {                 // só POST chega aqui
            String kind = pd.parte(1);
            Map<String, Object> body = pd.corpo();
            byte[] raw;
            try {
                raw = Base64.getMimeDecoder().decode(Py.truthy(body.get("base64")) ? Py.str(body.get("base64")) : "");
            } catch (IllegalArgumentException e) {
                throw new ApiError("Não foi possível ler a planilha: " + e.getMessage());
            }
            if (raw.length == 0) throw new ApiError("Selecione um arquivo.");
            String suffix = Py.s(body.get("nome")).toLowerCase().endsWith(".xlsm") ? ".xlsm" : ".xlsx";
            Ganchos.backup.fazer(con, "antes_importar");
            String modo = Py.truthy(body.get("modo")) ? Py.str(body.get("modo")) : "substituir";
            try {
                if (kind.equals("dre")) return Importadores.importDre(con, raw, modo, body.get("ano"));
                if (kind.equals("custos")) return Importadores.importCustos(con, raw, modo, body.get("ano"));
                if (kind.equals("estoque")) {
                    Path tmp = Files.createTempDirectory("lumeris-imp");
                    Path fp = tmp.resolve("entrada" + suffix);
                    try {
                        Files.write(fp, raw);
                        return Ganchos.importarEstoque.importar(con, fp);
                    } finally {
                        Files.deleteIfExists(fp);
                        Files.deleteIfExists(tmp);
                    }
                }
                if (kind.equals("conciliacao")) return Importadores.importConciliacao(con, raw, modo);
            } catch (Exception e) {
                con.rollback();
                throw new ApiError("Não foi possível ler a planilha: " + e.getMessage());
            }
            throw new ApiError("Tipo de importação inválido.", 404);
        }
        // backup: cópia com o pg_dump (só lê o banco); restaurar fica fora do sistema (pg_restore no servidor)
        String m = pd.method();
        int n = pd.n();
        if (m.equals("GET") && n == 1) return BackupPg.listar();
        if (m.equals("POST") && n == 1) return BackupPg.criar();
        if (m.equals("POST") && pd.parte(1).equals("restaurar")) {
            throw new ApiError("Restaurar substitui o banco inteiro: por segurança é feito no servidor, com o pg_restore (veja o LEIA-ME).", 400);
        }
        throw new ApiError("Rota não encontrada.", 404);
    }
}
