package br.com.lumeris.erp.base;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Caminhos e configurações (config.py). Pasta de dados, backups e configuracao.json ficam na pasta de onde o sistema é
 * aberto, ou nas variáveis LUMERIS_DADOS / LUMERIS_BACKUP (servidor).
 */
public final class Config {
    private Config() {}

    public static Path pastaApp() {
        String env = System.getenv("LUMERIS_APP");
        return Path.of(env != null && !env.isBlank() ? env : System.getProperty("user.dir")).toAbsolutePath();
    }

    public static Path arquivoConfig() {
        return pastaApp().resolve("configuracao.json");
    }

    public static Map<String, Object> settings() {
        Map<String, Object> cfg = new LinkedHashMap<>();
        cfg.put("porta", 8790L);
        cfg.put("porta_rede", null);
        cfg.put("abrir_navegador", true);
        cfg.put("pasta_backup", null);
        cfg.put("backups_a_manter", 40L);
        cfg.put("pasta_xml_notas", null);
        cfg.put("pasta_projetos", null);
        cfg.put("pasta_sistema_drive", null);
        Path f = arquivoConfig();
        if (Files.exists(f)) {
            try {
                cfg.putAll(Py.asMap(Json.ler(Files.readString(f))));
            } catch (Exception ignored) {
                // arquivo inválido: valem os padrões
            }
        }
        return cfg;
    }

    /** Pasta de dados do sistema (antes: a pasta do lumeris.db). Arquivos fiscais, anexos do CRM, chave dos segredos. */
    public static Path pastaDados() {
        String env = System.getenv("LUMERIS_DADOS");
        return env != null && !env.isBlank() ? Path.of(env) : pastaApp().resolve("dados");
    }

    public static Path backupDir() {
        String env = System.getenv("LUMERIS_BACKUP");
        if (env != null && !env.isBlank()) return Path.of(env);
        Object p = settings().get("pasta_backup");
        return Py.truthy(p) ? Path.of(Py.str(p)) : pastaApp().resolve("backups");
    }

    public static List<Path> xmlNotasDirs() {
        List<Path> out = new ArrayList<>();
        out.add(backupDir().resolve("xml_fiscais"));
        Object p = settings().get("pasta_xml_notas");
        if (Py.truthy(p) && Files.isDirectory(Path.of(Py.str(p))) && System.getenv("LUMERIS_BACKUP") == null) {
            out.add(0, Path.of(Py.str(p)));
        }
        return out;
    }

    /** Modo desenvolvimento: administrador sem o código do celular, só neste computador. */
    public static boolean modoDesenvolvimento() {
        return Boolean.TRUE.equals(settings().get("modo_desenvolvimento"));
    }

    public static boolean inSyncedFolder(Path path) {
        String low = path.toString().toLowerCase();
        return low.contains("onedrive") || low.contains("dropbox") || low.contains("google drive") || low.contains(".shortcut-targets-by-id")
                || low.contains("meu drive") || low.contains("my drive") || low.contains("drives compartilhados") || low.contains("shared drives");
    }
}
