package br.com.lumeris.erp.fiscal;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Json;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.base.Segredo;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static br.com.lumeris.erp.base.Py.map;
import static br.com.lumeris.erp.base.Py.num;

/**
 * sefaz.py: ligação direta com a SEFAZ (distribuição DF-e, manifestação, status do serviço) com o certificado A1. A
 * assinatura e o mTLS continuam no PowerShell/.NET (resources/fiscal/sefaz_cliente.ps1), como no Python.
 * Testes: `executar` (ou Sefaz.simulador) simula a SEFAZ; com LUMERIS_FISCAL_SEM_REDE=1 nada sai deste computador.
 */
public final class Sefaz {
    private Sefaz() {}

    public static final String NS = "http://www.portalfiscal.inf.br/nfe";
    public static final Map<String, Map<String, String>> URL = new HashMap<>();
    public static final Map<String, String> ACTION = new HashMap<>();
    public static final Map<String, String> ENVELOPE = new HashMap<>();

    static void url(String s, String prod, String hom) {
        URL.put(s, Map.of("producao", prod, "homologacao", hom));
    }

    static String env(String ws) {
        return "<soap12:Envelope xmlns:soap12=\"http://www.w3.org/2003/05/soap-envelope\"><soap12:Body>"
                + "<nfeDadosMsg xmlns=\"http://www.portalfiscal.inf.br/nfe/wsdl/" + ws + "\">@@DOC@@</nfeDadosMsg></soap12:Body></soap12:Envelope>";
    }

    static {
        url("dist", "https://www1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx", "https://hom1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx");
        url("evento", "https://www.nfe.fazenda.gov.br/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx", "https://hom1.nfe.fazenda.gov.br/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx");
        url("status_sp", "https://nfe.fazenda.sp.gov.br/ws/nfestatusservico4.asmx", "https://homologacao.nfe.fazenda.sp.gov.br/ws/nfestatusservico4.asmx");
        url("autorizacao", "https://nfe.fazenda.sp.gov.br/ws/nfeautorizacao4.asmx", "https://homologacao.nfe.fazenda.sp.gov.br/ws/nfeautorizacao4.asmx");
        url("ret_autorizacao", "https://nfe.fazenda.sp.gov.br/ws/nferetautorizacao4.asmx", "https://homologacao.nfe.fazenda.sp.gov.br/ws/nferetautorizacao4.asmx");
        url("consulta", "https://nfe.fazenda.sp.gov.br/ws/nfeconsultaprotocolo4.asmx", "https://homologacao.nfe.fazenda.sp.gov.br/ws/nfeconsultaprotocolo4.asmx");
        url("evento_sp", "https://nfe.fazenda.sp.gov.br/ws/nferecepcaoevento4.asmx", "https://homologacao.nfe.fazenda.sp.gov.br/ws/nferecepcaoevento4.asmx");
        url("inutilizacao", "https://nfe.fazenda.sp.gov.br/ws/nfeinutilizacao4.asmx", "https://homologacao.nfe.fazenda.sp.gov.br/ws/nfeinutilizacao4.asmx");
        url("autorizacao_svc", "https://www.svc.fazenda.gov.br/NFeAutorizacao4/NFeAutorizacao4.asmx", "https://hom.svc.fazenda.gov.br/NFeAutorizacao4/NFeAutorizacao4.asmx");
        url("ret_autorizacao_svc", "https://www.svc.fazenda.gov.br/NFeRetAutorizacao4/NFeRetAutorizacao4.asmx", "https://hom.svc.fazenda.gov.br/NFeRetAutorizacao4/NFeRetAutorizacao4.asmx");
        url("consulta_svc", "https://www.svc.fazenda.gov.br/NFeConsultaProtocolo4/NFeConsultaProtocolo4.asmx", "https://hom.svc.fazenda.gov.br/NFeConsultaProtocolo4/NFeConsultaProtocolo4.asmx");
        ACTION.put("dist", "http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe/nfeDistDFeInteresse");
        ACTION.put("evento", "http://www.portalfiscal.inf.br/nfe/wsdl/NFeRecepcaoEvento4/nfeRecepcaoEvento");
        ACTION.put("status_sp", "http://www.portalfiscal.inf.br/nfe/wsdl/NFeStatusServico4/nfeStatusServicoNF");
        ACTION.put("autorizacao", "http://www.portalfiscal.inf.br/nfe/wsdl/NFeAutorizacao4/nfeAutorizacaoLote");
        ACTION.put("ret_autorizacao", "http://www.portalfiscal.inf.br/nfe/wsdl/NFeRetAutorizacao4/nfeRetAutorizacaoLote");
        ACTION.put("consulta", "http://www.portalfiscal.inf.br/nfe/wsdl/NFeConsultaProtocolo4/nfeConsultaNF");
        ACTION.put("evento_sp", "http://www.portalfiscal.inf.br/nfe/wsdl/NFeRecepcaoEvento4/nfeRecepcaoEvento");
        ACTION.put("inutilizacao", "http://www.portalfiscal.inf.br/nfe/wsdl/NFeInutilizacao4/nfeInutilizacaoNF");
        for (String s : F.lista("autorizacao", "ret_autorizacao", "consulta")) ACTION.put(s + "_svc", ACTION.get(s));
        ENVELOPE.put("dist", "<soap12:Envelope xmlns:soap12=\"http://www.w3.org/2003/05/soap-envelope\"><soap12:Body>"
                + "<nfeDistDFeInteresse xmlns=\"http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe\"><nfeDadosMsg>@@DOC@@</nfeDadosMsg>"
                + "</nfeDistDFeInteresse></soap12:Body></soap12:Envelope>");
        ENVELOPE.put("evento", env("NFeRecepcaoEvento4"));
        ENVELOPE.put("status_sp", env("NFeStatusServico4"));
        String[][] ws = {{"autorizacao", "NFeAutorizacao4"}, {"ret_autorizacao", "NFeRetAutorizacao4"}, {"consulta", "NFeConsultaProtocolo4"},
                {"evento_sp", "NFeRecepcaoEvento4"}, {"inutilizacao", "NFeInutilizacao4"}, {"autorizacao_svc", "NFeAutorizacao4"},
                {"ret_autorizacao_svc", "NFeRetAutorizacao4"}, {"consulta_svc", "NFeConsultaProtocolo4"}};
        for (String[] w : ws) ENVELOPE.put(w[0], env(w[1]));
    }

    public static final Map<String, String[]> EVENTOS = Map.of("ciencia", new String[]{"210210", "Ciencia da Operacao"},
            "confirmada", new String[]{"210200", "Confirmacao da Operacao"}, "desconhecida", new String[]{"210220", "Desconhecimento da Operacao"},
            "nao_realizada", new String[]{"210240", "Operacao nao Realizada"});
    public static final String UF_SP = "35";
    public static final long ESPERA_MIN = 60;

    /** Simulação da SEFAZ (servico, ambiente, documento, tag assinada) -> XML de resposta. */
    public interface Executar {
        String rodar(String servico, String ambiente, String documento, String assinar);
    }

    /** API REST simulada: (método, url, corpo) -> {código HTTP, corpo}. */
    public interface Rest {
        Object[] chamar(String metodo, String url, String corpo);
    }

    /** Simuladores globais (testes). null = comunicação real (PowerShell). */
    public static volatile Executar simulador;
    public static volatile Rest simuladorRest;

    public static String tpAmb(Object ambiente) {
        return "producao".equals(ambiente) ? "1" : "2";
    }

    static boolean semRede() {
        return "1".equals(System.getenv("LUMERIS_FISCAL_SEM_REDE"));
    }

    // ------------------------------------------------------------------ comunicação
    static String shell() {
        for (String c : F.lista("pwsh", "powershell")) {
            String path = System.getenv("PATH");
            if (path == null) continue;
            for (String d : path.split(java.io.File.pathSeparator)) {
                for (String ext : F.lista("", ".exe")) if (Files.isRegularFile(Path.of(d, c + ext))) return Path.of(d, c + ext).toString();
            }
        }
        return "powershell";
    }

    static Path script() {
        try {
            Path p = FiscalCadastros.dir("ps").resolve("sefaz_cliente.ps1");
            try (InputStream in = Sefaz.class.getResourceAsStream("/fiscal/sefaz_cliente.ps1")) {
                byte[] b = in.readAllBytes();
                if (!Files.exists(p) || !java.util.Arrays.equals(Files.readAllBytes(p), b)) Files.write(p, b);
            }
            return p;
        } catch (Exception e) {
            throw new IllegalStateException("sefaz_cliente.ps1 não encontrado", e);
        }
    }

    public static Object[] chamar(String certArquivo, String senha, String servico, String ambiente, String documento, String assinar,
                                  Executar executar, String alg, boolean devolverAssinado) {
        if (executar == null) executar = simulador;
        if (executar != null) {
            String resp = executar.rodar(servico, ambiente, documento, assinar);
            return new Object[]{resp, documento};
        }
        Path tmp = criarTemp();
        try {
            Path fd = tmp.resolve("doc.xml"), fe = tmp.resolve("env.xml"), fs = tmp.resolve("assinado.xml");
            F.gravarTexto(fd, documento);
            F.gravarTexto(fe, ENVELOPE.get(servico));
            Map<String, String> v = new LinkedHashMap<>();
            v.put("LUM_PFX", certArquivo);
            v.put("LUM_PFX_SENHA", senha);
            v.put("LUM_DOC", fd.toString());
            v.put("LUM_ENVELOPE", fe.toString());
            v.put("LUM_ASSINAR", assinar == null ? "" : assinar);
            v.put("LUM_URL", URL.get(servico).get(ambiente));
            v.put("LUM_ACTION", ACTION.get(servico));
            v.put("LUM_ALG", alg == null ? "" : alg);
            v.put("LUM_SAIDA_DOC", devolverAssinado ? fs.toString() : "");
            String corpo = (String) rodar(v, "A SEFAZ", false);
            String assinado = devolverAssinado && Files.exists(fs) ? F.lerTexto(fs) : documento;
            return new Object[]{corpo, assinado};
        } finally {
            apagar(tmp);
        }
    }

    public static String chamar(String cert, String senha, String servico, String ambiente, String documento, String assinar, Executar executar) {
        return (String) chamar(cert, senha, servico, ambiente, documento, assinar, executar, null, false)[0];
    }

    public static String assinarDocumento(String certArquivo, String senha, String documento, String tag, String alg) {
        Path tmp = criarTemp();
        try {
            Path fd = tmp.resolve("doc.xml");
            F.gravarTexto(fd, documento);
            Map<String, String> v = new LinkedHashMap<>();
            v.put("LUM_PFX", certArquivo);
            v.put("LUM_PFX_SENHA", senha);
            v.put("LUM_DOC", fd.toString());
            v.put("LUM_ASSINAR", tag);
            v.put("LUM_URL", "");
            v.put("LUM_ALG", alg == null ? "" : alg);
            return (String) rodar(v, "A assinatura", false);
        } finally {
            apagar(tmp);
        }
    }

    /** API REST com o certificado (mTLS). Devolve {código HTTP (Long), corpo}. */
    public static Object[] chamarRest(String certArquivo, String senha, String metodo, String url, String corpoJson,
                                      Map<String, Object> cabecalhos, boolean form, boolean tlsSistema) {
        if (simuladorRest != null) return simuladorRest.chamar(metodo, url, corpoJson);
        Path tmp = criarTemp();
        try {
            Path fc = tmp.resolve("corpo.json"), fh = tmp.resolve("cab.json");
            F.gravarTexto(fc, corpoJson == null ? "" : corpoJson);
            Map<String, String> v = new LinkedHashMap<>();
            v.put("LUM_PFX", certArquivo);
            v.put("LUM_PFX_SENHA", senha);
            v.put("LUM_MODO", "rest");
            v.put("LUM_METODO", metodo);
            v.put("LUM_URL", url);
            v.put("LUM_CORPO", fc.toString());
            v.put("LUM_FORM", form ? "1" : "");
            v.put("LUM_CABECALHOS", "");
            v.put("LUM_TLS", tlsSistema ? "sistema" : "");
            if (cabecalhos != null && !cabecalhos.isEmpty()) {
                F.gravarTexto(fh, Json.dumps(cabecalhos, true, false));
                v.put("LUM_CABECALHOS", fh.toString());
            }
            return (Object[]) rodar(v, "O servidor", true);
        } finally {
            apagar(tmp);
        }
    }

    public static Object[] chamarRest(String cert, String senha, String metodo, String url, String corpo) {
        return chamarRest(cert, senha, metodo, url, corpo, null, false, false);
    }

    static Path criarTemp() {
        try {
            return Files.createTempDirectory("lumeris_sefaz");
        } catch (java.io.IOException e) {
            throw new java.io.UncheckedIOException(e);
        }
    }

    static void apagar(Path dir) {
        try (var s = Files.walk(dir)) {
            s.sorted(java.util.Comparator.reverseOrder()).forEach(p -> p.toFile().delete());
        } catch (Exception ignored) {
            // temporário
        }
    }

    static Object rodar(Map<String, String> variaveis, String quem, boolean comCodigo) {
        if (semRede()) throw new IllegalArgumentException("Comunicação externa desligada neste servidor (LUMERIS_FISCAL_SEM_REDE=1).");
        ProcessBuilder pb = new ProcessBuilder(shell(), "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script().toString());
        pb.environment().putAll(variaveis);
        String saida, erroTxt;
        int rc;
        try {
            Process pr = pb.start();
            Future<byte[]> err = Executors.newSingleThreadExecutor().submit(() -> pr.getErrorStream().readAllBytes());
            byte[] out = pr.getInputStream().readAllBytes();
            if (!pr.waitFor(150, TimeUnit.SECONDS)) {
                pr.destroyForcibly();
                throw new IllegalArgumentException(quem + " não respondeu a tempo. Tente de novo em alguns minutos.");
            }
            rc = pr.exitValue();
            saida = new String(out, StandardCharsets.UTF_8).strip();
            erroTxt = new String(err.get(), StandardCharsets.UTF_8);
        } catch (IllegalArgumentException e) {
            throw e;
        } catch (Exception e) {
            throw new IllegalArgumentException("Falha na comunicação com " + ("A SEFAZ".equals(quem) ? "a SEFAZ" : "o servidor") + ": " + e.getMessage());
        }
        if (rc != 0 || !saida.startsWith("HTTP")) {
            String erro = (erroTxt + saida).toLowerCase();
            if (erro.contains("password") || erro.contains("senha")) throw new IllegalArgumentException("Senha do certificado incorreta: envie o certificado de novo.");
            String onde = "A SEFAZ".equals(quem) ? "a SEFAZ" : "o servidor";
            if (erro.contains("ssl") || erro.contains("tls") || erro.contains("certificate") || erro.contains("handshake"))
                throw new IllegalArgumentException((onde.equals("a SEFAZ") ? "A SEFAZ" : "O servidor") + " recusou a conexão com o certificado "
                        + "(verifique se é o certificado certo e se está válido).");
            if ((erro.contains("name") && erro.contains("resolved")) || erro.contains("host"))
                throw new IllegalArgumentException("Sem acesso à internet ou ao servidor (" + onde + ").");
            String e1 = erroTxt.strip();
            throw new IllegalArgumentException("Falha na comunicação com " + onde + ": " + (!e1.isEmpty() ? ultimos(e1, 300) : ultimos(saida, 300)));
        }
        int nl = saida.indexOf('\n');
        String linha = nl >= 0 ? saida.substring(0, nl) : saida, corpo = nl >= 0 ? saida.substring(nl + 1) : "";
        String[] p = linha.strip().split("\\s+");
        long codigo = p.length > 1 ? Long.parseLong(p[1]) : 0;
        if (comCodigo) return new Object[]{codigo, corpo.strip()};
        if (codigo >= 500 && !corpo.contains("<")) throw new IllegalArgumentException(quem + " está fora do ar ou instável (HTTP " + codigo + "). Tente mais tarde.");
        return corpo.strip();
    }

    static String ultimos(String s, int n) {
        return s.length() <= n ? s : s.substring(s.length() - n);
    }

    /** Resposta XML sem namespace; página HTML de erro vira ValueError. */
    public static Xml.El semNs(Object texto) {
        String txt = texto instanceof byte[] b ? new String(b, StandardCharsets.UTF_8) : Py.s(texto);
        String inicio = F.corta(txt.stripLeading(), 200).toLowerCase();
        if (inicio.startsWith("<!doctype html") || inicio.startsWith("<html")) {
            Matcher t = Pattern.compile("<title>(.*?)</title>", Pattern.DOTALL | Pattern.CASE_INSENSITIVE).matcher(txt);
            throw new IllegalArgumentException("A SEFAZ não respondeu com XML (" + (t.find() ? t.group(1).strip() : "página de erro")
                    + "): o serviço dela parece fora do ar. Nada foi autorizado; tente de novo mais tarde.");
        }
        return Xml.seguro(texto);
    }

    /** {cfg, cnpj, arquivo, senha} */
    public static Object[] credenciais(Conexao con, String emp) {
        Map<String, Object> cfg = FiscalCadastros.empresaCfg(con, emp);
        Row r = con.execute("SELECT arquivo, senha_cifrada, valido_ate FROM fiscal_certificados WHERE empresa=?", emp).fetchone();
        if (r == null || !Py.truthy(r.get("arquivo")) || !Files.exists(Path.of(Py.str(r.get("arquivo")))))
            throw new IllegalArgumentException("Envie o certificado A1 da " + F.title(emp) + " (Configuração fiscal › Certificado A1).");
        if (Py.truthy(r.get("valido_ate")) && Py.str(r.get("valido_ate")).compareTo(LocalDate.now().toString()) < 0)
            throw new IllegalArgumentException("O certificado A1 da " + F.title(emp) + " está vencido.");
        String cnpj = F.dig(cfg.get("cnpj"));
        if (cnpj.length() != 14) throw new IllegalArgumentException("Cadastre o CNPJ da " + F.title(emp) + " em Configuração fiscal › Dados fiscais.");
        return new Object[]{cfg, cnpj, Py.str(r.get("arquivo")), Segredo.abrir(Py.str(r.get("senha_cifrada")))};
    }

    static String ambiente(Conexao con, String emp) {
        Map<String, Object> i = FiscalCadastros.integracao(con, emp, "recebimento");
        return Py.s(Py.or(i == null ? null : i.get("ambiente"), "homologacao"));
    }

    static String consStat(String amb) {
        return "<consStatServ xmlns=\"" + NS + "\" versao=\"4.00\"><tpAmb>" + tpAmb(amb) + "</tpAmb><cUF>" + UF_SP + "</cUF><xServ>STATUS</xServ></consStatServ>";
    }

    // ------------------------------------------------------------------ teste de conexão
    public static Map<String, Object> testar(Conexao con, String emp, Executar executar) {
        Object[] c = credenciais(con, emp);
        String amb = ambiente(con, emp);
        Xml.El r = semNs(chamar((String) c[2], (String) c[3], "status_sp", amb, consStat(amb), null, executar));
        Xml.El ret = r.iterPrimeiro("retConsStatServ");
        if (ret == null) throw new IllegalArgumentException("Resposta inesperada da SEFAZ-SP.");
        String cstat = ret.findtext("cStat"), mot = ret.findtext("xMotivo");
        FiscalCadastros.evento(con, null, null, "teste_sefaz", emp + ": " + Py.str(cstat) + " " + Py.str(mot) + " (" + amb + ")");
        return map("ok", "107".equals(cstat), "cStat", cstat, "motivo", mot, "ambiente", amb);
    }

    public static Map<String, Object> statusGeral(Conexao con, Executar executar) {
        List<Object[]> alvos = new ArrayList<>();
        for (String emp : FiscalRegras.EMPRESAS) {
            Object cred;
            try {
                cred = credenciais(con, emp);
            } catch (IllegalArgumentException e) {
                cred = e;
            }
            for (String amb : F.lista("homologacao", "producao")) alvos.add(new Object[]{emp, amb, cred});
        }
        ExecutorService ex = Executors.newFixedThreadPool(4);
        List<Future<Map<String, Object>>> fs = new ArrayList<>();
        for (Object[] a : alvos) fs.add(ex.submit(() -> um(a, executar)));
        List<Map<String, Object>> res = new ArrayList<>();
        try {
            for (Future<Map<String, Object>> f : fs) res.add(f.get());
        } catch (Exception e) {
            throw new IllegalStateException(e);
        } finally {
            ex.shutdown();
        }
        for (Map<String, Object> r : res)
            FiscalCadastros.evento(con, null, null, "teste_sefaz", F.corta(r.get("empresa") + " (" + r.get("ambiente") + "): "
                    + Py.s(r.get("cStat")) + " " + Py.str(r.get("motivo")), 300));
        return map("quando", Py.agoraIso(), "resultados", res);
    }

    static Map<String, Object> um(Object[] alvo, Executar executar) {
        String emp = (String) alvo[0], amb = (String) alvo[1];
        long t0 = System.nanoTime();
        Map<String, Object> base = map("empresa", emp, "ambiente", amb);
        if (alvo[2] instanceof Exception e) return F.junta(base, map("ok", false, "situacao", "certificado", "motivo", e.getMessage(), "ms", 0L));
        Object[] c = (Object[]) alvo[2];
        try {
            Xml.El r = semNs(chamar((String) c[2], (String) c[3], "status_sp", amb, consStat(amb), null, executar));
            Xml.El ret = r.iterPrimeiro("retConsStatServ");
            if (ret == null) throw new IllegalArgumentException("Resposta inesperada da SEFAZ-SP.");
            String cstat = ret.findtext("cStat");
            return F.junta(base, map("ok", "107".equals(cstat), "situacao", "107".equals(cstat) ? "no_ar" : "instavel", "cStat", cstat,
                    "motivo", ret.findtext("xMotivo"), "tempo_medio", ret.findtext("tMed"), "ms", (System.nanoTime() - t0) / 1_000_000));
        } catch (Exception e) {
            String txt = String.valueOf(e.getMessage());
            boolean fora = txt.contains("não respondeu com XML") || txt.contains("503");
            Matcher m = Pattern.compile("\\(([^)]*)\\)").matcher(txt);
            String motivo = fora ? "Serviço da SEFAZ indisponível (" + (m.find() ? m.group(1) : "sem resposta") + "). Teste de novo mais tarde." : txt;
            return F.junta(base, map("ok", false, "situacao", fora ? "fora_do_ar" : "erro", "motivo", motivo, "ms", (System.nanoTime() - t0) / 1_000_000));
        }
    }

    // ------------------------------------------------------------------ distribuição DF-e
    static boolean reservar(Conexao con, String emp, int minutos) {
        return Db.comTrava(() -> {
            con.execute("INSERT INTO fiscal_dist (empresa, ult_nsu) VALUES (?, '0') ON CONFLICT DO NOTHING", emp);
            long n = con.execute("UPDATE fiscal_dist SET em_uso_ate=? WHERE empresa=? AND (em_uso_ate IS NULL OR em_uso_ate < ?)",
                    F.agoraMais(minutos), emp, F.agora()).rowcount;
            con.commit();
            return n == 1;
        });
    }

    static void liberar(Conexao con, String emp) {
        Db.comTrava(() -> {
            con.execute("UPDATE fiscal_dist SET em_uso_ate=NULL WHERE empresa=?", emp);
            con.commit();
        });
    }

    public static Map<String, Object> estado(Conexao con, String emp) {
        Row r = con.execute("SELECT * FROM fiscal_dist WHERE empresa=?", emp).fetchone();
        return r != null ? new LinkedHashMap<>(r) : map("empresa", emp, "ult_nsu", "0", "max_nsu", null, "proxima", null, "cstat", null,
                "motivo", null, "novas", 0L, "atualizado", null);
    }

    static Map<String, Object> gravarEstado(Conexao con, String emp, Map<String, Object> k) {
        Map<String, Object> e = F.junta(estado(con, emp), k, map("atualizado", F.agora()));
        Db.comTrava(() -> {
            con.execute("INSERT INTO fiscal_dist (empresa, ult_nsu, max_nsu, proxima, cstat, motivo, novas, atualizado) VALUES (?,?,?,?,?,?,?,?) "
                            + "ON CONFLICT(empresa) DO UPDATE SET ult_nsu=excluded.ult_nsu, "
                            + "max_nsu=excluded.max_nsu, proxima=excluded.proxima, cstat=excluded.cstat, motivo=excluded.motivo, "
                            + "novas=excluded.novas, atualizado=excluded.atualizado",
                    emp, e.get("ult_nsu"), e.get("max_nsu"), e.get("proxima"), e.get("cstat"), e.get("motivo"), e.get("novas"), e.get("atualizado"));
            con.commit();
        });
        return e;
    }

    static String abrirDoczip(String b64) {
        return new String(F.gunzip(Base64.getMimeDecoder().decode(b64)), StandardCharsets.UTF_8);
    }

    static Object guardarResumo(Conexao con, String emp, Xml.El x) {
        String ch = F.dig(x.findtext("chNFe"));
        if (ch.isEmpty() || con.execute("SELECT 1 FROM fiscal_recebidas WHERE chave=?", ch).fetchone() != null) return null;
        String sit = switch (Py.s(Py.or(x.findtext("cSitNFe"), "1"))) {
            case "2" -> "denegada";
            case "3" -> "cancelada";
            default -> "resumo";
        };
        String cnpj = Py.s(Py.or(x.findtext("CNPJ"), x.findtext("CPF")));
        Object rid = Db.comTrava(() -> {
            Object id = con.execute("INSERT INTO fiscal_recebidas (empresa, tipo, chave, numero, serie, emissao, emitente, emitente_cnpj, valor, situacao, "
                            + "manifestacao, origem, dados, criado_em) VALUES (?, 'NFE', ?,?,?,?,?,?,?,?, 'pendente', 'sefaz', '{}', ?)",
                    emp, ch, String.valueOf(Long.parseLong(ch.substring(25, 34))), String.valueOf(Long.parseLong(ch.substring(22, 25))),
                    F.corta(Py.s(x.findtext("dhEmi")), 10), x.findtext("xNome"), cnpj.isEmpty() ? null : cnpj, num(x.findtext("vNF")), sit, F.agora()).lastrowid;
            con.commit();
            return id;
        });
        FiscalCadastros.evento(con, null, rid, "sefaz", "Resumo recebido da SEFAZ (aguardando ciência para baixar o XML).");
        Ganchos.fornecedoresSincronizar.accept(con);
        return rid;
    }

    static void guardarEvento(Conexao con, Xml.El x) {
        String ch = F.dig(x.findtext(".//chNFe"));
        String tp = x.findtext(".//tpEvento");
        if (ch.isEmpty()) return;
        Row r = con.execute("SELECT id FROM fiscal_recebidas WHERE chave=?", ch).fetchone();
        if (r != null && F.lista("110111", "110112").contains(tp)) {
            Db.comTrava(() -> {
                con.execute("UPDATE fiscal_recebidas SET situacao='cancelada' WHERE id=?", r.get("id"));
                con.commit();
            });
            FiscalCadastros.evento(con, null, r.get("id"), "cancelada", "O emitente cancelou esta nota (evento recebido da SEFAZ).");
        }
    }

    public static Map<String, Object> distribuir(Conexao con, String emp, Executar executar, boolean forcar, int maxLotes) {
        credenciais(con, emp);
        if (!reservar(con, emp, 30)) return map("novas", 0L, "mensagem", "Já há uma consulta à SEFAZ em andamento para esta empresa. Aguarde ela terminar.");
        try {
            return distribuir0(con, emp, executar, forcar, maxLotes);
        } finally {
            liberar(con, emp);
        }
    }

    static Map<String, Object> distribuir0(Conexao con, String emp, Executar executar, boolean forcar, int maxLotes) {
        Object[] c = credenciais(con, emp);
        String cnpj = (String) c[1], arq = (String) c[2], senha = (String) c[3];
        String amb = ambiente(con, emp);
        Map<String, Object> est = estado(con, emp);
        if (Py.truthy(est.get("proxima")) && !forcar && Py.str(est.get("proxima")).compareTo(F.agora()) > 0)
            return map("novas", 0L, "aguardar_ate", est.get("proxima"), "mensagem", "A SEFAZ só permite nova consulta às "
                    + F.fatia(Py.str(est.get("proxima")), 11, 16) + " (regra de 1 hora).");
        String ult = Py.s(Py.or(est.get("ult_nsu"), "0"));
        long novas = 0, xmls = 0, ciencias = 0;
        List<Object> resumos = new ArrayList<>();
        String cstat = null, motivo = null, maxnsu = null;
        for (int lote = 0; lote < maxLotes; lote++) {
            String doc = "<distDFeInt xmlns=\"" + NS + "\" versao=\"1.01\"><tpAmb>" + tpAmb(amb) + "</tpAmb><cUFAutor>" + UF_SP + "</cUFAutor><CNPJ>"
                    + cnpj + "</CNPJ><distNSU><ultNSU>" + F.zeros(String.valueOf(Long.parseLong(ult)), 15) + "</ultNSU></distNSU></distDFeInt>";
            Xml.El r = semNs(chamar(arq, senha, "dist", amb, doc, null, executar));
            Xml.El ret = r.iterPrimeiro("retDistDFeInt");
            if (ret == null) throw new IllegalArgumentException("Resposta inesperada da SEFAZ na distribuição.");
            cstat = ret.findtext("cStat");
            motivo = ret.findtext("xMotivo");
            if ("656".equals(cstat)) break;
            if (!F.lista("137", "138").contains(cstat)) throw new IllegalArgumentException("SEFAZ: " + Py.str(cstat) + " – " + Py.str(motivo));
            ult = Py.s(Py.or(ret.findtext("ultNSU"), ult));
            maxnsu = (String) Py.or(ret.findtext("maxNSU"), maxnsu);
            for (Xml.El dz : ret.iter("docZip")) {
                String esquema = Py.s(dz.get("schema"));
                String texto = abrirDoczip(Py.s(dz.text()));
                Xml.El x = semNs(texto);
                if (esquema.startsWith("resNFe")) {
                    Object rid = guardarResumo(con, emp, x);
                    if (rid != null) {
                        novas++;
                        resumos.add(rid);
                    }
                } else if (esquema.startsWith("procNFe")) {
                    Map<String, Object> res = FiscalRecebidas.salvarXmlRecebido(con, texto, "sefaz", emp);
                    if (Py.truthy(res.get("id")) && !Py.truthy(res.get("atualizada"))) novas++;
                    xmls++;
                } else if (esquema.startsWith("resEvento") || esquema.startsWith("procEvento")) {
                    guardarEvento(con, x);
                }
            }
            gravarEstado(con, emp, map("ult_nsu", ult, "max_nsu", maxnsu, "cstat", cstat, "motivo", motivo, "novas", novas));
            if ("137".equals(cstat) || (Py.truthy(maxnsu) && Long.parseLong(ult) >= Long.parseLong(maxnsu))) break;
        }
        boolean espera = F.lista("137", "656").contains(cstat) || (Py.truthy(maxnsu) && Long.parseLong(ult) >= Long.parseLong(maxnsu));
        String prox = espera ? F.agoraMais(ESPERA_MIN) : null;
        gravarEstado(con, emp, map("ult_nsu", ult, "max_nsu", maxnsu, "cstat", cstat, "motivo", motivo, "novas", novas, "proxima", prox));
        if (FiscalRecebidas.cienciaAutomatica(con, emp)) {
            for (Object rid : resumos) {
                try {
                    manifestar(con, rid, "ciencia", null, executar);
                    ciencias++;
                } catch (IllegalArgumentException e) {
                    FiscalCadastros.evento(con, null, rid, "erro", "Ciência automática não registrada: " + e.getMessage());
                }
            }
        }
        FiscalCadastros.evento(con, null, null, "distribuicao", emp + ": " + novas + " novas, " + xmls + " XML completos, " + ciencias + " ciências · "
                + Py.str(cstat) + " " + Py.str(motivo) + " · NSU " + ult + "/" + Py.str(maxnsu));
        String msg = novas + " nota(s) nova(s), " + xmls + " XML completo(s)" + (ciencias > 0 ? ", ciência registrada em " + ciencias : "") + ".";
        if ("656".equals(cstat)) msg = "A SEFAZ bloqueou a consulta por 1 hora (consumo indevido). O sistema tenta de novo sozinho depois.";
        return map("novas", novas, "xmls", xmls, "ciencias", ciencias, "cStat", cstat, "motivo", motivo, "ult_nsu", ult, "max_nsu", maxnsu,
                "aguardar_ate", prox, "mensagem", msg);
    }

    // ------------------------------------------------------------------ manifestação
    public static Map<String, Object> manifestar(Conexao con, Object rid, String tipo, Object justificativa, Executar executar) {
        Row r = con.execute("SELECT * FROM fiscal_recebidas WHERE id=?", rid).fetchone();
        if (r == null) throw new IllegalArgumentException("Nota não encontrada.");
        String emp = Py.s(Py.or(r.get("empresa"), "ILUMINAR"));
        Object[] c = credenciais(con, emp);
        String amb = ambiente(con, emp);
        String[] ev = tipo == null ? null : EVENTOS.get(tipo);
        if (ev == null) throw new IllegalArgumentException("Tipo de manifestação inválido.");   // corrigido: no Python era KeyError (500)
        String tp = ev[0], desc = ev[1];
        Object ch = r.get("chave");
        String just = "nao_realizada".equals(tipo) ? "<xJust>" + esc(F.corta(Py.s(justificativa).strip(), 255)) + "</xJust>" : "";
        String doc = "<envEvento xmlns=\"" + NS + "\" versao=\"1.00\"><idLote>" + (System.currentTimeMillis() / 1000) + "</idLote><evento versao=\"1.00\">"
                + "<infEvento Id=\"ID" + tp + Py.str(ch) + "01\"><cOrgao>91</cOrgao><tpAmb>" + tpAmb(amb) + "</tpAmb><CNPJ>" + c[1] + "</CNPJ><chNFe>" + Py.str(ch) + "</chNFe>"
                + "<dhEvento>" + F.agoraTz(0) + "</dhEvento><tpEvento>" + tp + "</tpEvento><nSeqEvento>1</nSeqEvento><verEvento>1.00</verEvento>"
                + "<detEvento versao=\"1.00\"><descEvento>" + desc + "</descEvento>" + just + "</detEvento></infEvento></evento></envEvento>";
        Xml.El resp = semNs(chamar((String) c[2], (String) c[3], "evento", amb, doc, "infEvento", executar));
        Xml.El ret = resp.iterPrimeiro("retEvento"), lote = resp.iterPrimeiro("retEnvEvento");
        String cstat = (String) Py.or(ret != null ? ret.findtext(".//cStat") : null, lote != null ? lote.findtext("cStat") : null);
        String mot = (String) Py.or(ret != null ? ret.findtext(".//xMotivo") : null, lote != null ? lote.findtext("xMotivo") : "");
        if (!F.lista("135", "136", "573").contains(cstat))
            throw new IllegalArgumentException("SEFAZ recusou a manifestação: " + Py.str(cstat) + " – " + Py.str(mot));
        Db.comTrava(() -> {
            con.execute("UPDATE fiscal_recebidas SET manifestacao=? WHERE id=?", tipo, rid);
            con.commit();
        });
        FiscalCadastros.evento(con, null, rid, "manifestacao", desc + ": " + cstat + " " + Py.str(mot));
        return map("cStat", cstat, "motivo", mot);
    }

    static String esc(String t) {
        return t.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;");
    }

    /** Provedor 'sefaz' (recebimento e emissão de NF-e). */
    public static class Adaptador extends FiscalProvedores.Adaptador {
        public Adaptador(Conexao con, String empresa, Map<String, Object> integracao) {
            super(con, empresa, integracao);
        }

        @Override
        public Object distribuir(Object x) {
            return Sefaz.distribuir(con, empresa, null, false, 10);
        }

        @Override
        public Object manifestar(Object d0) {
            Map<String, Object> d = Py.asMap(d0);
            Row r = con.execute("SELECT id FROM fiscal_recebidas WHERE chave=?", d.get("chave")).fetchone();
            return Sefaz.manifestar(con, r.get("id"), Py.str(d.get("tipo")), d.get("justificativa"), null);
        }

        @Override
        public Map<String, Object> emitir(Map<String, Object> nota) {
            return NfeEmissao.emitir(con, nota, null);
        }

        @Override
        public Map<String, Object> consultar(Map<String, Object> nota) {
            return NfeEmissao.consultar(con, nota, null);
        }

        @Override
        public Map<String, Object> recuperar(Map<String, Object> nota) {
            return NfeEmissao.recuperar(con, nota, null);
        }

        @Override
        public Object cancelar(Map<String, Object> nota) {
            return NfeEmissao.cancelar(con, nota, Py.s(nota.get("motivo")), null);
        }
    }
}
