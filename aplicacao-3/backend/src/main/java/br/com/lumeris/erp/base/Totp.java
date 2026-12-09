package br.com.lumeris.erp.base;

import java.net.URLEncoder;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/** Código de 6 números do app autenticador (TOTP, RFC 6238) — totp.py. */
public final class Totp {
    private Totp() {}

    public static final int PASSO = 30;
    public static final int DIGITOS = 6;
    private static final String B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    private static final SecureRandom RND = new SecureRandom();

    public static String novoSegredo() {
        byte[] b = new byte[20];
        RND.nextBytes(b);
        return base32(b);
    }

    static String base32(byte[] dados) {
        StringBuilder s = new StringBuilder();
        int buffer = 0, bits = 0;
        for (byte x : dados) {
            buffer = (buffer << 8) | (x & 0xff);
            bits += 8;
            while (bits >= 5) {
                s.append(B32.charAt((buffer >> (bits - 5)) & 31));
                bits -= 5;
            }
        }
        if (bits > 0) s.append(B32.charAt((buffer << (5 - bits)) & 31));
        return s.toString();
    }

    static byte[] chave(String segredo) {
        String s = Py.s(segredo).replaceAll("\\s+", "").toUpperCase().replace("=", "");
        ByteBuffer out = ByteBuffer.allocate(s.length() * 5 / 8 + 1);
        int buffer = 0, bits = 0;
        for (char c : s.toCharArray()) {
            int v = B32.indexOf(c);
            if (v < 0) throw new IllegalArgumentException("base32 inválido");
            buffer = (buffer << 5) | v;
            bits += 5;
            if (bits >= 8) {
                out.put((byte) ((buffer >> (bits - 8)) & 0xff));
                bits -= 8;
            }
        }
        byte[] r = new byte[out.position()];
        out.flip();
        out.get(r);
        return r;
    }

    public static String codigo(String segredo, long passo) {
        try {
            Mac mac = Mac.getInstance("HmacSHA1");
            mac.init(new SecretKeySpec(chave(segredo), "HmacSHA1"));
            byte[] h = mac.doFinal(ByteBuffer.allocate(8).putLong(passo).array());
            int o = h[h.length - 1] & 0x0f;
            int n = ((h[o] & 0x7f) << 24 | (h[o + 1] & 0xff) << 16 | (h[o + 2] & 0xff) << 8 | (h[o + 3] & 0xff)) % 1_000_000;
            return String.format("%06d", n);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    public static long passoAtual() {
        return System.currentTimeMillis() / 1000 / PASSO;
    }

    /** Devolve o passo aceito (guardar para não aceitar de novo) ou null. */
    public static Long conferir(String segredo, Object digitado, Long ultimoPasso) {
        StringBuilder c = new StringBuilder();
        for (char ch : Py.s(digitado).toCharArray()) if (Character.isDigit(ch)) c.append(ch);
        if (c.length() != DIGITOS) return null;
        long atual = passoAtual();
        Long aceito = null;
        for (long p = atual - 1; p <= atual + 1; p++) {
            if (ultimoPasso != null && p <= ultimoPasso) continue;
            if (MessageDigest.isEqual(codigo(segredo, p).getBytes(StandardCharsets.US_ASCII), c.toString().getBytes(StandardCharsets.US_ASCII))) {
                aceito = p;
            }
        }
        return aceito;
    }

    public static String uri(String segredo, String conta, String emissor) {
        String e = URLEncoder.encode(emissor, StandardCharsets.UTF_8).replace("+", "%20");
        String c = URLEncoder.encode(conta, StandardCharsets.UTF_8).replace("+", "%20");
        return "otpauth://totp/" + e + ":" + c + "?secret=" + segredo + "&issuer=" + e + "&algorithm=SHA1&digits=" + DIGITOS + "&period=" + PASSO;
    }
}
