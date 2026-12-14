package br.com.lumeris.erp.relatorios;

import br.com.lumeris.erp.base.ApiError;
import br.com.lumeris.erp.base.Config;
import br.com.lumeris.erp.base.Py;
import java.io.File;
import java.net.URI;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.stream.Stream;

/**
 * Cópia de segurança do PostgreSQL (local ou Neon) com o pg_dump oficial (formato custom, .dump).
 * Só LÊ o banco: não altera nem restaura nada. Restaurar substitui o banco inteiro e por isso fica
 * fora do sistema (pg_restore no servidor, ver LEIA-ME).
 *
 * Configuração (variáveis de ambiente):
 *   LUMERIS_PG_DUMP   caminho do pg_dump (padrão: "pg_dump" do PATH; ou "pg_dump" em configuracao.json)
 *   LUMERIS_DB_URL / LUMERIS_DB_USUARIO / LUMERIS_DB_SENHA  os mesmos da conexão do sistema
 *   LUMERIS_BACKUP    pasta das cópias (padrão: pasta_backup da configuração ou ./backups)
 */
public final class BackupPg {
    private BackupPg() {}

    static final String URL_PADRAO = "jdbc:postgresql://localhost:5433/lumeris_app3";
    static final DateTimeFormatter NOME = DateTimeFormatter.ofPattern("yyyyMMdd-HHmmss");
    private static final Object TRAVA = new Object();

    static String env(String k, String padrao) {
        String v = System.getenv(k);
        return v != null && !v.isBlank() ? v : padrao;
    }

    static String pgDump() {
        String e = System.getenv("LUMERIS_PG_DUMP");
        if (e != null && !e.isBlank()) return e;
        Object c = Config.settings().get("pg_dump");
        return Py.truthy(c) ? Py.str(c) : "pg_dump";
    }

    /** jdbc:postgresql://host:porta/banco?sslmode=require → [host, porta, banco, sslmode] */
    static String[] destino() {
        String url = env("LUMERIS_DB_URL", URL_PADRAO);
        if (!url.startsWith("jdbc:postgresql://")) throw new ApiError("O banco configurado não é PostgreSQL.", 400);
        URI u = URI.create(url.substring(5));
        String banco = Py.s(u.getPath()).replaceFirst("^/", "");
        String ssl = null;
        if (u.getQuery() != null) {
            for (String par : u.getQuery().split("&")) {
                if (par.startsWith("sslmode=")) ssl = par.substring(8);
            }
        }
        return new String[] {u.getHost(), String.valueOf(u.getPort() > 0 ? u.getPort() : 5432), banco, ssl};
    }

    public static List<Map<String, Object>> listar() {
        Path dir = Config.backupDir();
        List<Map<String, Object>> out = new ArrayList<>();
        if (!Files.isDirectory(dir)) return out;
        try (Stream<Path> s = Files.list(dir)) {
            s.filter(p -> p.getFileName().toString().endsWith(".dump")).sorted(Comparator.comparing(Path::getFileName).reversed()).forEach(p -> {
                try {
                    String data = LocalDateTime.ofInstant(Files.getLastModifiedTime(p).toInstant(), ZoneId.systemDefault()).withNano(0).toString();
                    out.add(Py.map("arquivo", p.getFileName().toString(), "data", data, "tamanho", Files.size(p)));
                } catch (Exception ignored) {
                    // arquivo sumiu no meio da listagem
                }
            });
        } catch (Exception e) {
            throw new ApiError("Não foi possível ler a pasta das cópias de segurança.", 500);
        }
        return out;
    }

    public static Map<String, Object> criar() {
        synchronized (TRAVA) {
            String[] d = destino();
            Path dir = Config.backupDir();
            String nome = "lumeris-" + d[2] + "-" + LocalDateTime.now().format(NOME) + ".dump";
            Path arq = dir.resolve(nome);
            Path parcial = dir.resolve(nome + ".parcial");
            try {
                Files.createDirectories(dir);
                List<String> cmd = new ArrayList<>(List.of(pgDump(), "--format=custom", "--no-owner", "--no-privileges",
                        "--host=" + d[0], "--port=" + d[1], "--username=" + env("LUMERIS_DB_USUARIO", "postgres"),
                        "--dbname=" + d[2], "--file=" + parcial));
                ProcessBuilder pb = new ProcessBuilder(cmd).redirectErrorStream(true);
                pb.redirectOutput(ProcessBuilder.Redirect.to(new File(dir.toFile(), nome + ".log")));
                // a senha vai pelo ambiente do processo: não aparece na linha de comando nem no log
                pb.environment().put("PGPASSWORD", env("LUMERIS_DB_SENHA", ""));
                if (d[3] != null) pb.environment().put("PGSSLMODE", d[3]);
                Process pr;
                try {
                    pr = pb.start();
                } catch (java.io.IOException e) {
                    Files.deleteIfExists(dir.resolve(nome + ".log"));
                    throw new ApiError("O pg_dump do PostgreSQL não foi encontrado neste computador. Instale as ferramentas do PostgreSQL "
                            + "(mesma versão do banco ou mais nova) ou informe o caminho em LUMERIS_PG_DUMP.", 501);
                }
                if (!pr.waitFor(15, TimeUnit.MINUTES)) {
                    pr.destroyForcibly();
                    throw new ApiError("A cópia de segurança passou de 15 minutos e foi interrompida.", 504);
                }
                Path log = dir.resolve(nome + ".log");
                String saida = Files.exists(log) ? Files.readString(log).strip() : "";
                if (pr.exitValue() != 0) {
                    Files.deleteIfExists(parcial);
                    Files.deleteIfExists(log);
                    String curto = saida.length() > 300 ? saida.substring(0, 300) + "…" : saida;
                    throw new ApiError("O pg_dump não conseguiu copiar o banco: " + curto, 500);
                }
                Files.deleteIfExists(log);
                Files.move(parcial, arq);
                return Py.map("ok", true, "arquivo", nome, "tamanho", Files.size(arq));
            } catch (ApiError e) {
                throw e;
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new ApiError("A cópia de segurança foi interrompida.", 500);
            } catch (Exception e) {
                throw new ApiError("Não foi possível criar a cópia de segurança: " + e.getMessage(), 500);
            }
        }
    }
}
