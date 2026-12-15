package br.com.lumeris.erp.base;

import java.io.ByteArrayInputStream;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyStore;
import java.security.SecureRandom;
import java.security.cert.X509Certificate;
import java.time.ZoneId;
import java.util.Base64;
import java.util.Collections;
import java.util.Map;
import javax.crypto.Cipher;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * Guarda segredos (senha do certificado A1, tokens de API) cifrados — segredo.py.
 * No Python era a proteção do Windows (DPAPI), que só abre no mesmo computador. Aqui é AES-256-GCM com a chave da
 * variável LUMERIS_CHAVE (base64 de 32 bytes) ou, sem ela, do arquivo chave-segredos.bin na pasta de dados (criado na
 * primeira vez). Funciona igual no notebook e no servidor; no banco nunca fica o segredo em texto.
 */
public final class Segredo {
    private Segredo() {}

    private static final String PREFIXO = "v1:";
    private static final SecureRandom RND = new SecureRandom();
    private static volatile SecretKey chave;

    public static boolean disponivel() {
        return true;
    }

    private static SecretKey chave() {
        if (chave != null) return chave;
        synchronized (Segredo.class) {
            if (chave != null) return chave;
            try {
                String env = System.getenv("LUMERIS_CHAVE");
                byte[] k;
                if (env != null && !env.isBlank()) {
                    k = Base64.getDecoder().decode(env.strip());
                } else {
                    Path arq = Config.pastaDados().resolve("chave-segredos.bin");
                    if (Files.exists(arq)) {
                        k = Files.readAllBytes(arq);
                    } else {
                        k = new byte[32];
                        RND.nextBytes(k);
                        Files.createDirectories(arq.getParent());
                        Files.write(arq, k);
                        try {
                            arq.toFile().setReadable(false, false);
                            arq.toFile().setReadable(true, true);
                        } catch (SecurityException ignored) {
                            // sistema sem permissão por usuário
                        }
                    }
                }
                if (k.length != 32) throw new IllegalStateException("A chave dos segredos deve ter 32 bytes.");
                chave = new SecretKeySpec(k, "AES");
                return chave;
            } catch (Exception e) {
                throw new IllegalStateException("Não foi possível abrir a chave dos segredos: " + e.getMessage(), e);
            }
        }
    }

    public static String proteger(String texto) {
        if (texto == null || texto.isEmpty()) return "";
        try {
            byte[] iv = new byte[12];
            RND.nextBytes(iv);
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, chave(), new GCMParameterSpec(128, iv));
            byte[] cif = c.doFinal(texto.getBytes(StandardCharsets.UTF_8));
            return PREFIXO + Base64.getEncoder().encodeToString(ByteBuffer.allocate(iv.length + cif.length).put(iv).put(cif).array());
        } catch (Exception e) {
            throw new IllegalArgumentException("Não foi possível cifrar o segredo.");
        }
    }

    public static String abrir(String cifrado) {
        if (cifrado == null || cifrado.isEmpty()) return "";
        if (!cifrado.startsWith(PREFIXO)) {
            throw new IllegalArgumentException("Segredo cifrado no Windows (sistema antigo): cadastre de novo neste sistema.");
        }
        try {
            byte[] tudo = Base64.getDecoder().decode(cifrado.substring(PREFIXO.length()));
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, chave(), new GCMParameterSpec(128, tudo, 0, 12));
            return new String(c.doFinal(tudo, 12, tudo.length - 12), StandardCharsets.UTF_8);
        } catch (Exception e) {
            throw new IllegalArgumentException("Não foi possível abrir o segredo (foi cifrado com outra chave).");
        }
    }

    /** Abre o .pfx com a senha e devolve titular, emissor, validade, série e se tem a chave privada. */
    public static Map<String, Object> lerCertificado(byte[] pfx, String senha) {
        try {
            KeyStore ks = KeyStore.getInstance("PKCS12");
            ks.load(new ByteArrayInputStream(pfx), senha.toCharArray());
            for (String alias : Collections.list(ks.aliases())) {
                if (!(ks.getCertificate(alias) instanceof X509Certificate c)) continue;
                boolean temChave = ks.isKeyEntry(alias);
                if (!temChave && ks.size() > 1) continue;
                return Py.map("titular", c.getSubjectX500Principal().getName(), "emissor", c.getIssuerX500Principal().getName(),
                        "valido_de", c.getNotBefore().toInstant().atZone(ZoneId.systemDefault()).toLocalDate().toString(),
                        "valido_ate", c.getNotAfter().toInstant().atZone(ZoneId.systemDefault()).toLocalDate().toString(),
                        "serie", c.getSerialNumber().toString(16).toUpperCase(), "tem_chave", temChave);
            }
            throw new IllegalArgumentException("Não consegui abrir o certificado. Confira se é o arquivo .pfx (A1) e a senha.");
        } catch (java.io.IOException e) {
            String m = String.valueOf(e.getMessage()).toLowerCase();
            if (m.contains("password") || m.contains("mac")) throw new IllegalArgumentException("Senha do certificado incorreta.");
            throw new IllegalArgumentException("Não consegui abrir o certificado. Confira se é o arquivo .pfx (A1) e a senha.");
        } catch (IllegalArgumentException e) {
            throw e;
        } catch (Exception e) {
            throw new IllegalArgumentException("Não consegui abrir o certificado. Confira se é o arquivo .pfx (A1) e a senha.");
        }
    }

    public static Map<String, Object> lerCertificado(Path caminho, String senha) {
        try {
            return lerCertificado(Files.readAllBytes(caminho), senha);
        } catch (java.io.IOException e) {
            throw new IllegalArgumentException("Arquivo do certificado não encontrado.");
        }
    }
}
