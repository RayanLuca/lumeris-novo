package br.com.lumeris.erp.banco;

import br.com.lumeris.erp.base.Py;
import java.io.ByteArrayInputStream;
import java.io.OutputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.Signature;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.security.spec.PKCS8EncodedKeySpec;
import java.security.spec.RSAPrivateCrtKeySpec;
import java.time.Duration;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.net.ssl.KeyManagerFactory;
import javax.net.ssl.SSLContext;
import org.bouncycastle.asn1.ASN1Sequence;
import org.bouncycastle.asn1.DERBitString;
import org.bouncycastle.asn1.DERSet;
import org.bouncycastle.asn1.pkcs.CertificationRequest;
import org.bouncycastle.asn1.pkcs.CertificationRequestInfo;
import org.bouncycastle.asn1.pkcs.PKCSObjectIdentifiers;
import org.bouncycastle.asn1.pkcs.RSAPrivateKey;
import org.bouncycastle.asn1.x500.X500Name;
import org.bouncycastle.asn1.x509.AlgorithmIdentifier;
import org.bouncycastle.asn1.x509.SubjectPublicKeyInfo;

/**
 * Padrões em Java puro (sem PowerShell) do que o Python fazia em sefaz.py para os bancos: chamar_rest (mTLS),
 * pem_para_pfx e gerar_csr. Ficam atrás de Ganchos.chamarRest / pemParaPfx / gerarCsr para o bloco Fiscal poder trocar.
 * chamarRest é a ÚNICA chamada de rede com certificado do bloco Banco: não é exercitada nos testes (nunca chamar banco real).
 */
public final class Certificados {
    private Certificados() {}

    /** API REST com o certificado (mTLS). Devolve {código HTTP (Integer), corpo (String)}. */
    public static Object[] chamarRest(String pfx, String senha, String metodo, String url, String corpo, Map<String, String> cab, boolean form) {
        try {
            KeyStore ks = KeyStore.getInstance("PKCS12");
            try (var in = Files.newInputStream(Path.of(pfx))) {
                ks.load(in, senha.toCharArray());
            }
            KeyManagerFactory kmf = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());
            kmf.init(ks, senha.toCharArray());
            SSLContext ctx = SSLContext.getInstance("TLS");
            ctx.init(kmf.getKeyManagers(), null, null);                 // confiança: a do sistema (tls_sistema=True)
            HttpClient cli = HttpClient.newBuilder().sslContext(ctx).connectTimeout(Duration.ofSeconds(30)).build();
            HttpRequest.Builder b = HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(120));
            if (cab != null) cab.forEach(b::header);
            if (corpo != null) b.header("Content-Type", form ? "application/x-www-form-urlencoded" : "application/json");
            HttpRequest.BodyPublisher pub = corpo == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(corpo);
            b.method(metodo, pub);
            HttpResponse<String> r = cli.send(b.build(), HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            return new Object[]{r.statusCode(), r.body()};
        } catch (java.io.IOException e) {
            String m = Py.s(e.getMessage()).toLowerCase();
            if (m.contains("password") || m.contains("mac")) throw new IllegalArgumentException("Senha do certificado incorreta: envie o certificado de novo.");
            if (m.contains("ssl") || m.contains("tls") || m.contains("certificate") || m.contains("handshake")) {
                throw new IllegalArgumentException("O servidor recusou a conexão com o certificado (verifique se é o certificado certo e se está válido).");
            }
            throw new IllegalArgumentException("Falha na comunicação com o servidor: " + Py.s(e.getMessage()));
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalArgumentException("Falha na comunicação com o servidor: interrompido");
        } catch (IllegalArgumentException e) {
            throw e;
        } catch (Exception e) {
            throw new IllegalArgumentException("Falha na comunicação com o servidor: " + Py.s(e.getMessage()));
        }
    }

    static byte[] pem(String texto, String rotulo) {
        Matcher m = Pattern.compile("-----BEGIN " + rotulo + "-----(.+?)-----END " + rotulo + "-----", Pattern.DOTALL).matcher(texto);
        return m.find() ? Base64.getMimeDecoder().decode(m.group(1)) : null;
    }

    static PrivateKey chave(byte[] keyPem) throws Exception {
        String t = new String(keyPem, StandardCharsets.US_ASCII);
        byte[] der = pem(t, "PRIVATE KEY");
        KeyFactory kf = KeyFactory.getInstance("RSA");
        if (der != null) return kf.generatePrivate(new PKCS8EncodedKeySpec(der));
        der = pem(t, "RSA PRIVATE KEY");
        if (der == null) throw new IllegalArgumentException("Chave (.key) inválida.");
        RSAPrivateKey k = RSAPrivateKey.getInstance(ASN1Sequence.getInstance(der));
        return kf.generatePrivate(new RSAPrivateCrtKeySpec(k.getModulus(), k.getPublicExponent(), k.getPrivateExponent(), k.getPrime1(),
                k.getPrime2(), k.getExponent1(), k.getExponent2(), k.getCoefficient()));
    }

    /** Certificado em PEM (.crt + .key, como o Banco Inter entrega) -> .pfx protegido por `senha` em `destino`. {titular, valido_ate}. */
    public static Map<String, Object> pemParaPfx(byte[] crtPem, byte[] keyPem, Path destino, String senha) {
        try {
            CertificateFactory cf = CertificateFactory.getInstance("X.509");
            List<java.security.cert.Certificate> cadeia = new ArrayList<>(cf.generateCertificates(new ByteArrayInputStream(crtPem)));
            if (cadeia.isEmpty()) throw new IllegalArgumentException("Certificado (.crt) inválido.");
            X509Certificate c = (X509Certificate) cadeia.get(0);
            KeyStore ks = KeyStore.getInstance("PKCS12");
            ks.load(null, null);
            ks.setKeyEntry("lumeris", chave(keyPem), senha.toCharArray(), cadeia.toArray(new java.security.cert.Certificate[0]));
            Files.createDirectories(destino.getParent());
            try (OutputStream out = Files.newOutputStream(destino)) {
                ks.store(out, senha.toCharArray());
            }
            return Py.map("titular", c.getSubjectX500Principal().getName(),
                    "valido_ate", c.getNotAfter().toInstant().atZone(ZoneId.systemDefault()).toLocalDate().toString());
        } catch (IllegalArgumentException e) {
            throw e;
        } catch (Exception e) {
            throw new IllegalArgumentException("A conversão do certificado falhou: " + Py.s(e.getMessage()));
        }
    }

    static String pemTexto(String rotulo, byte[] der) {
        String b = Base64.getMimeEncoder(64, "\n".getBytes(StandardCharsets.US_ASCII)).encodeToString(der);
        return "-----BEGIN " + rotulo + "-----\n" + b + "\n-----END " + rotulo + "-----\n";
    }

    /** Chave RSA 2048 nova gravada em `destinoChave` (PEM PKCS#8) e o pedido de certificado (CSR, PEM) para `assunto`. */
    public static String gerarCsr(String assunto, Path destinoChave) {
        try {
            KeyPairGenerator g = KeyPairGenerator.getInstance("RSA");
            g.initialize(2048);
            KeyPair kp = g.generateKeyPair();
            // o Python/.NET aceitava "S=" para o estado; no X.500 do BouncyCastle é "ST="
            X500Name nome = new X500Name(assunto.replaceAll("(^|,\\s*)S=", "$1ST="));
            CertificationRequestInfo info = new CertificationRequestInfo(nome, SubjectPublicKeyInfo.getInstance(kp.getPublic().getEncoded()), new DERSet());
            Signature s = Signature.getInstance("SHA256withRSA");
            s.initSign(kp.getPrivate());
            s.update(info.getEncoded("DER"));
            CertificationRequest csr = new CertificationRequest(info, new AlgorithmIdentifier(PKCSObjectIdentifiers.sha256WithRSAEncryption),
                    new DERBitString(s.sign()));
            Files.writeString(destinoChave, pemTexto("PRIVATE KEY", kp.getPrivate().getEncoded()), StandardCharsets.US_ASCII);
            return pemTexto("CERTIFICATE REQUEST", csr.getEncoded("DER"));
        } catch (Exception e) {
            throw new IllegalArgumentException("Não consegui gerar o pedido de certificado neste computador.");
        }
    }
}
