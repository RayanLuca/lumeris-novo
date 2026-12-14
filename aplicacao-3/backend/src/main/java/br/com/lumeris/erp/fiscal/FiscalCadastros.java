package br.com.lumeris.erp.fiscal;

import br.com.lumeris.erp.base.Config;
import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.base.Segredo;
import br.com.lumeris.erp.base.Trilha;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.SecureRandom;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static br.com.lumeris.erp.base.Py.map;
import static br.com.lumeris.erp.base.Py.num;

/** fiscal_cadastros.py: configuração fiscal das empresas, modelos, produtos, certificado A1, integrações, clientes (tomadores). */
public final class FiscalCadastros {
    private FiscalCadastros() {}

    // ------------------------------------------------------------------ empresas
    public static Map<String, Object> empresaCfg(Conexao con, Object emp0) {
        String emp = Py.normEmpresa(emp0, "ILUMINAR");
        Row r = con.execute("SELECT dados FROM fiscal_empresas WHERE empresa=?", emp).fetchone();
        Map<String, Object> base = map("empresa", emp, "ambiente", "homologacao", "uf", "SP", "municipio", "Sorocaba", "cod_municipio", "3552205",
                "nfse_serie", "1", "nfe_serie", "1", "nfe_natureza", "Venda de mercadoria", "nfe_cfop_dentro", "5102",
                "nfe_cfop_fora", "6102", "cbs_pct", 0.9, "ibs_pct", 0.1);
        base.putAll(F.copia(F.m(FiscalRegras.PADRAO_EMPRESA, emp)));
        base.put("nfe_cst", "1".equals(base.get("crt")) ? "102" : "00");
        if (r != null) base.putAll(Py.asMap(F.jl(r.get("dados"), map())));
        return base;
    }

    public static Map<String, Object> salvarEmpresa(Conexao con, Object emp0, Map<String, Object> d) {
        String emp = Py.normEmpresa(emp0, "ILUMINAR");
        Map<String, Object> atual = empresaCfg(con, emp);
        for (String k : FiscalRegras.CAMPOS_EMPRESA) if (d.containsKey(k)) atual.put(k, d.get(k));
        for (String k : F.lista("cnpj", "cep", "cod_municipio", "ie", "im"))
            if (Py.truthy(atual.get(k)) && !k.equals("ie")) atual.put(k, F.dig(atual.get(k)));
        if (Py.truthy(atual.get("cnpj")) && !FiscalRegras.cnpjOk(atual.get("cnpj")))
            throw new IllegalArgumentException("CNPJ da empresa inválido (confira os dígitos).");
        if (!F.lista("homologacao", "producao").contains(Py.s(atual.get("ambiente")))) atual.put("ambiente", "homologacao");
        Db.comTrava(() -> {
            con.execute("INSERT INTO fiscal_empresas (empresa, dados, atualizado_em) VALUES (?,?,?) ON CONFLICT(empresa) DO UPDATE SET dados=excluded.dados, atualizado_em=excluded.atualizado_em",
                    emp, F.js(atual), F.agora());
            con.commit();
        });
        return atual;
    }

    // ------------------------------------------------------------------ modelos
    static void semearModelos(Conexao con) {
        if (con.execute("SELECT 1 FROM fiscal_modelos LIMIT 1").fetchone() == null) {
            Db.transacaoImediata(con, () -> {
                if (con.execute("SELECT 1 FROM fiscal_modelos LIMIT 1").fetchone() == null) {
                    for (Map<String, Object> m : FiscalRegras.MODELOS_INICIAIS)
                        con.execute("INSERT INTO fiscal_modelos (empresa, tipo, nome, dados, padrao, ativo, atualizado_em) VALUES (?,?,?,?,1,1,?)",
                                m.get("empresa"), m.get("tipo"), m.get("nome"), F.js(m.get("dados")), F.agora());
                    con.execute("INSERT INTO params (chave, valor) VALUES ('fiscal_modelo_nfe_lumeris', '1') ON CONFLICT DO NOTHING");
                }
            });
        }
        if (con.execute("SELECT 1 FROM params WHERE chave='fiscal_modelo_nfe_lumeris'").fetchone() == null) {
            Db.transacaoImediata(con, () -> {
                if (con.execute("INSERT INTO params (chave, valor) VALUES ('fiscal_modelo_nfe_lumeris', '1') ON CONFLICT DO NOTHING").rowcount == 1) {
                    Map<String, Object> m = FiscalRegras.MODELO_NFE_LUMERIS;
                    long padrao = con.execute("SELECT 1 FROM fiscal_modelos WHERE empresa='LUMERIS' AND tipo='NFE' AND padrao=1").fetchone() != null ? 0 : 1;
                    con.execute("INSERT INTO fiscal_modelos (empresa, tipo, nome, dados, padrao, ativo, atualizado_em) VALUES (?,?,?,?,?,1,?)",
                            m.get("empresa"), m.get("tipo"), m.get("nome"), F.js(m.get("dados")), padrao, F.agora());
                }
            });
        }
        for (Row r : con.execute("SELECT id, dados FROM fiscal_modelos WHERE tipo='NFE'").fetchall()) {
            Map<String, Object> d = Py.asMap(F.jl(r.get("dados"), map()));
            Map<String, Object> novo = new LinkedHashMap<>(d);
            String il = Py.s(d.get("info_legal"));
            if (il.contains(FiscalRegras.TEXTO_ISENCAO_SP) || il.contains(FiscalRegras.TEXTO_ISENCAO_PR)) {
                String txt = Py.str(d.get("info_legal")).replace(FiscalRegras.TEXTO_ISENCAO_SP, "").replace(FiscalRegras.TEXTO_ISENCAO_PR, "");
                novo.put("info_legal", String.join(" ", txt.strip().isEmpty() ? new String[0] : txt.strip().split("\\s+")));
            }
            novo.putIfAbsent("operacao", "venda");
            novo.putIfAbsent("variante", 0L);
            if (!novo.equals(d)) {
                Db.comTrava(() -> {
                    con.execute("UPDATE fiscal_modelos SET dados=?, atualizado_em=? WHERE id=?", F.js(novo), F.agora(), r.get("id"));
                    con.commit();
                });
            }
        }
        for (Row r : con.execute("SELECT id, dados FROM fiscal_modelos WHERE tipo='NFSE'").fetchall()) {
            Map<String, Object> d = Py.asMap(F.jl(r.get("dados"), map()));
            if (!"tomador".equals(d.get("local_prestacao"))) {
                Map<String, Object> novo = new LinkedHashMap<>(d);
                novo.put("local_prestacao", "tomador");
                Db.comTrava(() -> {
                    con.execute("UPDATE fiscal_modelos SET dados=? WHERE id=?", F.js(novo), r.get("id"));
                    con.commit();
                });
            }
        }
        for (Map.Entry<String, Object> e : FiscalRegras.CADASTRO_NOTAS.entrySet()) {
            Map<String, Object> cfg = empresaCfg(con, e.getKey());
            if ((long) num(cfg.get("cadastro_rev")) >= FiscalRegras.CADASTRO_REV) continue;
            Map<String, Object> novos = new LinkedHashMap<>();
            for (Map.Entry<String, Object> c : Py.asMap(e.getValue()).entrySet())
                if (Py.s(cfg.get(c.getKey())).strip().isEmpty()) novos.put(c.getKey(), c.getValue());
            novos.put("cadastro_rev", FiscalRegras.CADASTRO_REV);
            salvarEmpresa(con, e.getKey(), novos);
        }
    }

    public static List<Map<String, Object>> modelos(Conexao con, boolean todos) {
        semearModelos(con);
        String sql = "SELECT * FROM fiscal_modelos" + (todos ? "" : " WHERE ativo=1") + " ORDER BY empresa, tipo DESC, padrao DESC, nome";
        List<Map<String, Object>> out = new ArrayList<>();
        for (Row r : con.execute(sql))
            out.add(map("id", r.get("id"), "empresa", r.get("empresa"), "tipo", r.get("tipo"), "nome", r.get("nome"), "padrao", Py.truthy(r.get("padrao")),
                    "ativo", Py.truthy(r.get("ativo")), "dados", F.jl(r.get("dados"), map()), "atualizado_em", r.get("atualizado_em")));
        return out;
    }

    public static Object salvarModelo(Conexao con, Map<String, Object> d, Object mid) {
        String emp = Py.normEmpresa(d.get("empresa"), "ILUMINAR");
        String tipo = "NFE".equals(d.get("tipo")) ? "NFE" : "NFSE";
        String nome = Py.s(d.get("nome")).strip();
        Map<String, Object> dados = F.m(d, "dados");
        if (nome.isEmpty()) throw new IllegalArgumentException("Dê um nome ao modelo.");
        if (tipo.equals("NFE")) {
            if (Py.truthy(dados.get("ncm")) && F.dig(dados.get("ncm")).length() != 8) throw new IllegalArgumentException("NCM deve ter 8 dígitos.");
            for (String k : F.lista("cfop_dentro", "cfop_fora"))
                if (Py.truthy(dados.get(k)) && F.dig(dados.get(k)).length() != 4)
                    throw new IllegalArgumentException("CFOP deve ter 4 dígitos (dentro e fora do estado).");
        } else if (Py.s(dados.get("cod_trib")).strip().isEmpty()) {
            throw new IllegalArgumentException("Informe o código de tributação do serviço.");
        }
        semearModelos(con);
        long padrao = Py.truthy(d.get("padrao")) ? 1 : 0;
        return Db.comTrava(() -> {
            Object id = mid;
            if (padrao == 1) con.execute("UPDATE fiscal_modelos SET padrao=0 WHERE empresa=? AND tipo=?", emp, tipo);
            if (Py.truthy(mid)) {
                con.execute("UPDATE fiscal_modelos SET empresa=?, tipo=?, nome=?, dados=?, padrao=?, ativo=1, atualizado_em=? WHERE id=?",
                        emp, tipo, nome, F.js(dados), padrao, F.agora(), mid);
            } else {
                id = con.execute("INSERT INTO fiscal_modelos (empresa, tipo, nome, dados, padrao, ativo, atualizado_em) VALUES (?,?,?,?,?,1,?)",
                        emp, tipo, nome, F.js(dados), padrao, F.agora()).lastrowid;
            }
            con.commit();
            return id;
        });
    }

    public static void excluirModelo(Conexao con, Object mid) {
        Db.comTrava(() -> {
            con.execute("UPDATE fiscal_modelos SET ativo=0, padrao=0, atualizado_em=? WHERE id=?", F.agora(), mid);
            con.commit();
        });
    }

    public static List<Map<String, Object>> produtosVenda(Conexao con) {
        Map<Long, Map<String, Object>> linhas = new HashMap<>();
        for (Row r : con.execute("SELECT * FROM fiscal_produtos")) linhas.put(r.lng("item_id"), Py.asMap(F.jl(r.get("dados"), map())));
        Map<String, Map<String, Object>> cfgs = new LinkedHashMap<>();
        for (String e : FiscalRegras.EMPRESAS) cfgs.put(e, empresaCfg(con, e));
        List<Map<String, Object>> lr = FiscalProdutos.regras(con, null);
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> i : Ganchos.estoqueItens.apply(con)) {
            if (!Py.truthy(i.get("ativo")) || !FiscalRegras.CATEGORIAS_VENDA.contains(FiscalRegras.cat(i.get("categoria")))) continue;
            long id = Py.toInt(i.get("id"));
            Map<String, Object> regra = new LinkedHashMap<>();
            for (String e : FiscalRegras.EMPRESAS) regra.put(e, FiscalProdutos.resolver(linhas.getOrDefault(id, map()), e, cfgs.get(e), lr));
            out.add(map("id", i.get("id"), "codigo", i.get("codigo"), "nome", i.get("nome"), "categoria", i.get("categoria"), "saldo", i.get("saldo"),
                    "custo_medio", i.get("custo_medio"), "fiscal", FiscalRegras.fiscalProduto(linhas.get(id)), "regra", regra));
        }
        return out;
    }

    @SuppressWarnings("unchecked")
    public static Map<String, Object> salvarProdutoFiscal(Conexao con, Object itemId0, Map<String, Object> d, Object empresa) {
        long itemId = Py.toInt(itemId0);
        String emp = Py.normEmpresa(Py.or(empresa, d.get("empresa")), "ILUMINAR");
        if (con.execute("SELECT 1 FROM estoque_itens WHERE id=?", itemId).fetchone() == null)
            throw new IllegalArgumentException("Produto não encontrado no estoque.");
        String ncm = F.dig(d.get("ncm"));
        if (ncm.length() != 8) throw new IllegalArgumentException("NCM deve ter 8 dígitos.");
        Row r = con.execute("SELECT dados FROM fiscal_produtos WHERE item_id=?", itemId).fetchone();
        Map<String, Object> dados = r != null ? new LinkedHashMap<>(Py.asMap(F.jl(r.get("dados"), map()))) : new LinkedHashMap<>();
        String org = F.corta(F.dig(d.get("origem")), 1);
        dados.put("ncm", ncm);
        dados.put("un", F.corta(F.up(Py.str(Py.or(d.get("un"), "UN")).strip()), 6));
        dados.put("origem", org.isEmpty() ? "0" : org);
        Map<String, Object> sit = map("cst", F.corta(F.dig(d.get("cst")), 3), "aliq_icms", num(d.get("aliq_icms")));
        if (emp.equals("ILUMINAR")) dados.putAll(sit);
        else ((Map<String, Object>) dados.computeIfAbsent("empresas", k -> new LinkedHashMap<String, Object>())).put(emp, sit);
        Db.comTrava(() -> {
            con.execute("INSERT INTO fiscal_produtos (item_id, dados, atualizado_em) VALUES (?,?,?) ON CONFLICT(item_id) DO UPDATE SET dados=excluded.dados, atualizado_em=excluded.atualizado_em",
                    itemId, F.js(dados), F.agora());
            con.commit();
        });
        return dados;
    }

    public static void lembrarProdutos(Conexao con, List<Map<String, Object>> itens, String emp) {
        for (Map<String, Object> i : itens == null ? F.<Map<String, Object>>lista() : itens) {
            String iid = Py.s(i.get("item_id"));
            if (!iid.isEmpty() && iid.matches("\\d+") && F.dig(i.get("ncm")).length() == 8) {
                Row r = con.execute("SELECT dados FROM fiscal_produtos WHERE item_id=?", Long.parseLong(iid)).fetchone();
                Map<String, Object> atual = r != null ? Py.asMap(F.jl(r.get("dados"), map())) : map();
                if (Py.truthy(atual.get("ncm"))) continue;
                try {
                    FiscalProdutos.salvarProduto(con, F.lista(Long.parseLong(iid)), map("ncm", i.get("ncm"), "un", i.get("un"), "origem", i.get("origem")), true);
                } catch (IllegalArgumentException ignored) {
                    // como no Python
                }
            }
        }
    }

    /** config.db_path().parent / "fiscal" / partes (cria a pasta). */
    public static Path dir(String... partes) {
        Path p = Config.pastaDados().resolve("fiscal");
        for (String x : partes) p = p.resolve(x);
        try {
            Files.createDirectories(p);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        return p;
    }

    // ------------------------------------------------------------------ certificado A1
    public static Map<String, Object> certificado(Conexao con, Object emp) {
        Row r = con.execute("SELECT * FROM fiscal_certificados WHERE empresa=?", Py.normEmpresa(emp, "ILUMINAR")).fetchone();
        if (r == null) return null;
        Map<String, Object> d = new LinkedHashMap<>(r);
        d.remove("senha_cifrada");
        LocalDate venc = Py.parseDate(d.get("valido_ate"));
        LocalDate hoje = LocalDate.now();
        Long dias = venc != null ? ChronoUnit.DAYS.between(hoje, venc) : null;
        d.put("dias_para_vencer", dias);
        d.put("situacao", venc != null && venc.isBefore(hoje) ? "vencido" : venc != null && dias <= 30 ? "vence_logo" : "ok");
        return d;
    }

    static String grupo(String rx, String txt, int g, String padrao) {
        Matcher m = Pattern.compile(rx).matcher(txt == null ? "" : txt);
        return m.find() ? m.group(g) : padrao;
    }

    public static Map<String, Object> salvarCertificado(Conexao con, Object emp0, Object nomeArquivo, Object conteudoB64, Object senha) {
        String emp = Py.normEmpresa(emp0, "ILUMINAR");
        if (!Py.truthy(senha)) throw new IllegalArgumentException("Informe a senha do certificado.");
        String na = Py.s(nomeArquivo).toLowerCase();
        if (!(na.endsWith(".pfx") || na.endsWith(".p12")))
            throw new IllegalArgumentException("Envie o certificado A1 (arquivo .pfx ou .p12). O A3 (cartão/token) não permite emissão automática.");
        byte[] dados;
        try {
            dados = Base64.getMimeDecoder().decode(Py.s(conteudoB64));
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException("Arquivo do certificado vazio ou inválido.");
        }
        if (dados.length < 500) throw new IllegalArgumentException("Arquivo do certificado vazio ou inválido.");
        Path destino = dir("certificados").resolve(emp.toLowerCase() + ".pfx");
        Path tmp = dir("certificados").resolve(emp.toLowerCase() + ".novo");
        try {
            Files.write(tmp, dados);
            Map<String, Object> info;
            try {
                info = Segredo.lerCertificado(tmp, Py.str(senha));
            } catch (IllegalArgumentException e) {
                Files.deleteIfExists(tmp);
                throw e;
            }
            String titularTxt = Py.s(info.get("titular"));
            String cnpj = grupo(":(\\d{14})", titularTxt, 1, null);
            Map<String, Object> cfg = empresaCfg(con, emp);
            if (cnpj != null && Py.truthy(cfg.get("cnpj")) && !F.dig(cfg.get("cnpj")).equals(cnpj)) {
                Files.deleteIfExists(tmp);
                throw new IllegalArgumentException("Este certificado é do CNPJ " + cnpj + ", diferente do cadastrado para " + F.title(emp) + ".");
            }
            if (!Py.truthy(info.get("tem_chave"))) {
                Files.deleteIfExists(tmp);
                throw new IllegalArgumentException("O arquivo não tem a chave privada: exporte o certificado A1 com a chave (.pfx).");
            }
            Files.move(tmp, destino, StandardCopyOption.REPLACE_EXISTING);
            String titular = grupo("CN=([^,]+)", titularTxt, 1, (String) info.get("titular"));
            String emissor = grupo("CN=([^,]+)", Py.s(info.get("emissor")), 1, (String) info.get("emissor"));
            String cn = cnpj;
            Db.comTrava(() -> {
                con.execute("INSERT INTO fiscal_certificados (empresa, arquivo, titular, cnpj, emissor, valido_de, valido_ate, senha_cifrada, enviado_em) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(empresa) DO UPDATE SET arquivo=excluded.arquivo, "
                                + "titular=excluded.titular, cnpj=excluded.cnpj, emissor=excluded.emissor, valido_de=excluded.valido_de, "
                                + "valido_ate=excluded.valido_ate, senha_cifrada=excluded.senha_cifrada, enviado_em=excluded.enviado_em",
                        emp, destino.toString(), titular, cn, emissor, info.get("valido_de"), info.get("valido_ate"), Segredo.proteger(Py.str(senha)), F.agora());
                con.commit();
            });
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        return certificado(con, emp);
    }

    public static void removerCertificado(Conexao con, Object emp0) {
        String emp = Py.normEmpresa(emp0, "ILUMINAR");
        Map<String, Object> c = certificado(con, emp);
        if (c != null && Py.truthy(c.get("arquivo"))) {
            try {
                Files.deleteIfExists(Path.of(Py.str(c.get("arquivo"))));
            } catch (IOException ignored) {
                // missing_ok
            }
        }
        Db.comTrava(() -> {
            con.execute("DELETE FROM fiscal_certificados WHERE empresa=?", emp);
            con.commit();
        });
    }

    // ------------------------------------------------------------------ integrações
    public static final String PREFIXO_CIFRADO = "dpapi:";

    static String webhookAbrir(Object v) {
        if (!Py.truthy(v) || !Py.str(v).startsWith(PREFIXO_CIFRADO)) return v == null ? null : Py.str(v);
        try {
            return Segredo.abrir(Py.str(v).substring(PREFIXO_CIFRADO.length()));
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    static String webhookGuardar(Object v) {
        if (!Py.truthy(v) || Py.str(v).startsWith(PREFIXO_CIFRADO) || !Segredo.disponivel()) return v == null ? null : Py.str(v);
        return PREFIXO_CIFRADO + Segredo.proteger(Py.str(v));
    }

    public static int cifrarSegredosWebhook(Conexao con) {
        if (!Segredo.disponivel()) return 0;
        return Db.comTrava(() -> {
            int n = 0;
            for (Row r : con.execute("SELECT empresa, servico, webhook_segredo FROM fiscal_integracoes WHERE webhook_segredo IS NOT NULL "
                    + "AND webhook_segredo <> '' AND webhook_segredo NOT LIKE ?", PREFIXO_CIFRADO + "%").fetchall()) {
                con.execute("UPDATE fiscal_integracoes SET webhook_segredo=? WHERE empresa=? AND servico=?",
                        webhookGuardar(r.get("webhook_segredo")), r.get("empresa"), r.get("servico"));
                n++;
            }
            con.commit();
            return n;
        });
    }

    public static List<Map<String, Object>> integracoes(Conexao con) {
        Map<String, Row> salvas = new HashMap<>();
        for (Row r : con.execute("SELECT * FROM fiscal_integracoes")) salvas.put(r.get("empresa") + "\u0000" + r.get("servico"), r);
        List<Map<String, Object>> out = new ArrayList<>();
        for (String emp : FiscalRegras.EMPRESAS) {
            for (String s : FiscalRegras.SERVICOS) {
                Map<String, Object> r = salvas.containsKey(emp + "\u0000" + s) ? salvas.get(emp + "\u0000" + s) : map();
                Object prov = Py.or(r.get("provedor"), s.equals("recebimento") ? "xml" : "manual");
                out.add(map("empresa", emp, "servico", s, "provedor", prov, "ambiente", Py.or(r.get("ambiente"), "homologacao"),
                        "url_base", r.get("url_base"), "tem_token", Py.truthy(r.get("token_cifrado")), "ativo", Py.truthy(r.get("ativo")),
                        "webhook", F.m(FiscalRegras.PROVEDORES, Py.str(prov)).getOrDefault("webhook", false),
                        "webhook_segredo", webhookAbrir(r.get("webhook_segredo")), "atualizado_em", r.get("atualizado_em")));
            }
        }
        return out;
    }

    static final SecureRandom ALEATORIO = new SecureRandom();

    /** secrets.token_urlsafe(n) */
    public static String tokenUrlsafe(int n) {
        byte[] b = new byte[n];
        ALEATORIO.nextBytes(b);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(b);
    }

    public static List<Map<String, Object>> salvarIntegracao(Conexao con, Map<String, Object> d) {
        String emp = Py.normEmpresa(d.get("empresa"), "ILUMINAR");
        Object serv = d.get("servico"), prov = d.get("provedor");
        Map<String, Object> pv = prov instanceof String ps ? F.m(FiscalRegras.PROVEDORES, ps) : map();
        if (!FiscalRegras.SERVICOS.contains(serv) || pv.isEmpty() || !Py.asList(pv.get("servicos")).contains(serv))
            throw new IllegalArgumentException("Provedor inválido para este serviço.");
        Row atual = con.execute("SELECT * FROM fiscal_integracoes WHERE empresa=? AND servico=?", emp, serv).fetchone();
        Object token = atual != null ? atual.get("token_cifrado") : null;
        if (Py.truthy(d.get("token"))) token = Segredo.proteger(Py.str(d.get("token")).strip());
        if (Py.truthy(d.get("remover_token"))) token = null;
        Object webhook = atual != null ? atual.get("webhook_segredo") : null;
        if (!Py.truthy(webhookAbrir(webhook))) webhook = tokenUrlsafe(24);
        String wh = webhookGuardar(webhook);
        String ambiente = F.lista("homologacao", "producao").contains(Py.s(d.get("ambiente"))) ? Py.s(d.get("ambiente")) : "homologacao";
        long ativo = Py.truthy(d.get("ativo")) ? 1 : 0;
        List<Object> precisa = Py.asList(pv.get("precisa"));
        if (ativo == 1 && precisa.contains("token") && !Py.truthy(token))
            throw new IllegalArgumentException("Este provedor precisa do token (chave da API) para ser ativado.");
        if (ativo == 1 && precisa.contains("certificado") && certificado(con, emp) == null)
            throw new IllegalArgumentException("Envie o certificado A1 da empresa antes de ativar esta integração.");
        String url = Py.s(d.get("url_base")).strip();
        Object tk = token;
        Db.comTrava(() -> {
            con.execute("INSERT INTO fiscal_integracoes (empresa, servico, provedor, ambiente, token_cifrado, url_base, webhook_segredo, ativo, atualizado_em) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(empresa, servico) DO UPDATE SET provedor=excluded.provedor, "
                            + "ambiente=excluded.ambiente, token_cifrado=excluded.token_cifrado, url_base=excluded.url_base, "
                            + "webhook_segredo=excluded.webhook_segredo, ativo=excluded.ativo, atualizado_em=excluded.atualizado_em",
                    emp, serv, prov, ambiente, tk, url.isEmpty() ? null : url, wh, ativo, F.agora());
            con.commit();
        });
        return integracoes(con);
    }

    public static Map<String, Object> integracao(Conexao con, String emp, String serv) {
        for (Map<String, Object> i : integracoes(con)) if (emp.equals(i.get("empresa")) && serv.equals(i.get("servico"))) return i;
        return null;
    }

    public static void evento(Conexao con, Object notaId, Object recebidaId, String tipo, String descricao) {
        Db.comTrava(() -> {
            con.execute("INSERT INTO fiscal_eventos (nota_id, recebida_id, quando, tipo, descricao) VALUES (?,?,?,?,?)",
                    notaId, recebidaId, F.agora(), tipo, descricao);
            con.commit();
        });
    }

    // ------------------------------------------------------------------ tomadores
    public static List<Map<String, Object>> tomadores(Conexao con, Object q, long limite) {
        String t = "%" + Py.s(q).strip() + "%";
        List<Map<String, Object>> out = new ArrayList<>();
        for (Row r : con.execute("SELECT * FROM fiscal_tomadores WHERE nome LIKE ? OR cpf_cnpj LIKE ? ORDER BY nome COLLATE NOCASE LIMIT ?", t, t, limite)) {
            Map<String, Object> m = new LinkedHashMap<>(Py.asMap(F.jl(r.get("dados"), map())));
            m.put("id", r.get("id"));
            m.put("nome", r.get("nome"));
            m.put("cpf_cnpj", r.get("cpf_cnpj"));
            m.put("atualizado_em", r.get("atualizado_em"));
            out.add(m);
        }
        return out;
    }

    public static final List<String> CAMPOS_TOMADOR = F.lista("nome", "cpf_cnpj", "ie", "ind_ie", "im", "email", "telefone", "cep", "logradouro",
            "numero", "complemento", "bairro", "municipio", "cod_municipio", "uf");

    static String nomeChave(Object s) {
        String a = F.up(F.ascii(Py.s(s))).strip();
        return a.isEmpty() ? "" : String.join(" ", a.split("\\s+"));
    }

    static Map<String, Object> limparTomador(Map<String, Object> d) {
        Map<String, Object> out = new LinkedHashMap<>();
        for (String k : CAMPOS_TOMADOR) if (!F.vazio(d.get(k))) out.put(k, d.get(k));
        return out;
    }

    /** banco_itau: pagador do boleto (cliente do projeto ou cliente das notas com o mesmo nome). */
    @SuppressWarnings("unchecked")
    public static Map<String, Object> tomadorBoleto(Conexao con, String origem, Object ref, Object cliente) {
        if (F.lista("instalacao", "manutencao", "continua", "seguros").contains(origem)) {
            Object t = clienteDoProjeto(con, origem, ref).get("tomador");
            return t instanceof Map ? (Map<String, Object>) t : new LinkedHashMap<>();
        }
        Map<String, Object> tom = new LinkedHashMap<>();
        tom.put("nome", cliente);
        String chave = nomeChave(Py.s(cliente).replaceAll("\\s*\\([^)]*\\)\\s*$", ""));
        for (Row t : con.execute("SELECT * FROM fiscal_tomadores ORDER BY atualizado_em DESC")) {
            if (!chave.isEmpty() && nomeChave(t.get("nome")).equals(chave)) {
                tom = new LinkedHashMap<>(Py.asMap(F.jl(t.get("dados"), new LinkedHashMap<>())));
                tom.put("nome", t.get("nome"));
                tom.put("cpf_cnpj", t.get("cpf_cnpj"));
                break;
            }
        }
        return tom;
    }

    public static Map<String, Object> clienteDoProjeto(Conexao con, Object tab, Object ref) {
        String rs = Py.s(ref);
        if (!F.lista("instalacao", "manutencao", "continua", "seguros").contains(tab) || rs.isEmpty() || !rs.matches("\\d+"))
            throw new IllegalArgumentException("Projeto inválido.");
        long rid = Long.parseLong(rs);
        Row r = con.execute("SELECT * FROM " + tab + " WHERE id=?", rid).fetchone();
        if (r == null) throw new IllegalArgumentException("Projeto não encontrado.");
        String nome = Py.s(r.get("cliente")).strip().replaceAll("\\s*\\([^)]*\\)\\s*$", "").strip();
        if (Ganchos.cadastroClientesErp != null) {
            Map<String, Object> d;
            try {
                d = Ganchos.cadastroClientesErp.apply(con, map("tab", tab, "ref", rid, "nome", nome));
            } catch (RuntimeException e) {
                d = null;
            }
            if (d != null && !d.isEmpty()) return map("tomador", limparTomador(d), "fonte", "erp", "rotulo", "cadastro de clientes do ERP");
        }
        Object cid = r.get("cliente_id");
        if (!Py.truthy(cid) && "continua".equals(tab) && Py.truthy(r.get("contrato_id"))) {
            Row c2 = con.execute("SELECT cliente_id FROM preventiva WHERE id=?", r.get("contrato_id")).fetchone();
            cid = c2 != null ? c2.get(0) : null;
        }
        if (Py.truthy(cid)) {
            Row t = con.execute("SELECT * FROM fiscal_tomadores WHERE id=?", Py.toInt(cid)).fetchone();
            if (t != null) {
                Map<String, Object> m = new LinkedHashMap<>(Py.asMap(F.jl(t.get("dados"), map())));
                m.put("nome", t.get("nome"));
                m.put("cpf_cnpj", t.get("cpf_cnpj"));
                return map("tomador", limparTomador(m), "fonte", "clientes", "rotulo", "cliente ligado ao projeto (cadastro de clientes)");
            }
        }
        Row n = con.execute("SELECT tomador FROM fiscal_notas WHERE vinc_tab=? AND vinc_ref=? AND tomador IS NOT NULL ORDER BY id DESC LIMIT 1", tab, rid).fetchone();
        if (n != null && Py.truthy(Py.asMap(F.jl(n.get("tomador"), map())).get("cpf_cnpj")))
            return map("tomador", limparTomador(Py.asMap(F.jl(n.get("tomador"), map()))), "fonte", "nota", "rotulo", "última nota deste projeto");
        if (!nome.isEmpty()) {
            String chave = nomeChave(nome);
            for (Row t : con.execute("SELECT * FROM fiscal_tomadores ORDER BY atualizado_em DESC")) {
                if (nomeChave(t.get("nome")).equals(chave)) {
                    Map<String, Object> m = new LinkedHashMap<>(Py.asMap(F.jl(t.get("dados"), map())));
                    m.put("nome", t.get("nome"));
                    m.put("cpf_cnpj", t.get("cpf_cnpj"));
                    return map("tomador", limparTomador(m), "fonte", "clientes", "rotulo", "cliente já usado em outra nota");
                }
            }
        }
        return map("tomador", nome.isEmpty() ? map() : map("nome", nome), "fonte", "projeto", "rotulo", "só o nome do projeto — complete os dados");
    }

    public static Map<String, Object> salvarCliente(Conexao con, Map<String, Object> body) {
        Map<String, Object> tom = new LinkedHashMap<>();
        for (String k : CAMPOS_TOMADOR) tom.put(k, Py.s(body.get(k)).strip());
        if (Py.s(tom.get("nome")).isEmpty()) throw new IllegalArgumentException("Informe o nome do cliente.");
        String doc = F.dig(tom.get("cpf_cnpj"));
        if (!doc.isEmpty() && doc.length() != 11 && doc.length() != 14) throw new IllegalArgumentException("CPF deve ter 11 dígitos e CNPJ 14.");
        // corrigido: no Python só o tamanho era conferido ("11111111111" passava); os dígitos só eram vistos ao validar a nota
        if (doc.length() == 11 && !FiscalRegras.cpfOk(doc)) throw new IllegalArgumentException("CPF inválido.");
        if (doc.length() == 14 && !FiscalRegras.cnpjOk(doc)) throw new IllegalArgumentException("CNPJ inválido.");
        tom.put("cep", F.dig(tom.get("cep")));
        tom.put("uf", F.corta(F.up(Py.s(tom.get("uf"))), 2));
        Object cid0 = body.get("id");
        if (!F.vazio(cid0)) {
            long cid = Py.toInt(cid0);
            Row antes = con.execute("SELECT * FROM fiscal_tomadores WHERE id=?", cid).fetchone();
            if (antes == null) throw new IllegalArgumentException("Cliente não encontrado.");
            if (!doc.isEmpty() && con.execute("SELECT id FROM fiscal_tomadores WHERE cpf_cnpj=? AND id<>?", doc, cid).fetchone() != null)
                throw new IllegalArgumentException("Já existe outro cliente com este CPF/CNPJ.");
            Map<String, Object> dd = new LinkedHashMap<>(tom);
            dd.remove("nome");
            dd.remove("cpf_cnpj");
            con.execute("UPDATE fiscal_tomadores SET nome=?, cpf_cnpj=?, dados=?, atualizado_em=? WHERE id=?",
                    tom.get("nome"), doc.isEmpty() ? null : doc, F.js(dd), F.agora(), cid);
            Map<String, Object> depois = new LinkedHashMap<>(tom);
            depois.put("cpf_cnpj", doc);
            Trilha.registrar(con, "editar", "fiscal_tomadores", cid, new LinkedHashMap<>(antes), depois);
            con.commit();
            return map("ok", true, "id", cid);
        }
        Map<String, Object> g = new LinkedHashMap<>(tom);
        g.put("cpf_cnpj", doc);
        guardarTomador(con, g);
        Row r = con.execute("SELECT id FROM fiscal_tomadores WHERE (cpf_cnpj=? AND ?<>'') OR (nome=? AND COALESCE(cpf_cnpj,'')='') "
                + "ORDER BY atualizado_em DESC LIMIT 1", doc, doc, tom.get("nome")).fetchone();
        Trilha.registrar(con, "criar", "fiscal_tomadores", r != null ? r.get("id") : null, null, g);
        int ligados = r != null ? vincularPorNome(con, r.get("id")) : 0;
        con.commit();
        return map("ok", true, "id", r != null ? r.get("id") : null, "projetos_ligados", (long) ligados);
    }

    // ------------------------------------------------------------------ projeto -> cliente
    public static final Map<String, String[]> TABS_CLIENTE = new LinkedHashMap<>();

    static {
        TABS_CLIENTE.put("instalacao", new String[]{"id_projeto", "inicio", "venda_valor", "Instalação"});
        TABS_CLIENTE.put("manutencao", new String[]{"id_projeto", "data", "venda_valor", "Manutenção"});
        TABS_CLIENTE.put("preventiva", new String[]{"id_contrato", "vig_inicio", "venda_valor", "Manutenção Preventiva"});
        TABS_CLIENTE.put("seguros", new String[]{"numero", "data", "valor", "Seguro / Monitoramento"});
    }

    static String chaveProjeto(Object nome) {
        return nomeChave(Py.s(nome).strip().replaceAll("\\s*\\([^)]*\\)\\s*$", ""));
    }

    public static int vincularPorNome(Conexao cur, Object tomadorId) {
        Map<String, List<Object>> porNome = new HashMap<>();
        for (Row t : cur.execute("SELECT id, nome FROM fiscal_tomadores")) porNome.computeIfAbsent(nomeChave(t.get(1)), k -> new ArrayList<>()).add(t.get(0));
        int n = 0;
        List<String> tabs = new ArrayList<>(TABS_CLIENTE.keySet());
        tabs.add("continua");
        for (String tab : tabs) {
            Set<String> cols = cur.colunas(tab);
            if (!cols.contains("cliente_id")) continue;
            for (Row r : cur.execute("SELECT id, cliente FROM " + tab + " WHERE cliente_id IS NULL").fetchall()) {
                List<Object> ids = porNome.getOrDefault(chaveProjeto(r.get(1)), F.lista());
                if (ids.size() == 1 && (tomadorId == null || FiscalProdutos.igualId(ids.get(0), tomadorId))) {
                    cur.execute("UPDATE " + tab + " SET cliente_id=? WHERE id=?", ids.get(0), r.get(0));
                    n++;
                }
            }
        }
        return n;
    }

    static Map<String, Object> linhaProjeto(String tab, Row r) {
        String[] c = TABS_CLIENTE.get(tab);
        String tipo = c[3];
        if (tab.equals("seguros")) tipo = F.up(Py.s(r.get("numero")).strip()).startsWith("IMS") ? "Monitoramento" : "Seguro";
        return map("tab", tab, "id", r.get("id"), "codigo", Py.or(r.get(c[0]), ""), "cliente", Py.or(r.get("cliente"), ""), "data", Py.or(r.get(c[1]), ""),
                "valor", num(r.get(c[2])), "tipo", tipo, "empresa", Py.or(r.get("empresa"), ""), "cliente_id", r.get("cliente_id"));
    }

    public static Map<String, Object> projetosDoCliente(Conexao con, long cid) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (String tab : TABS_CLIENTE.keySet()) for (Row r : con.execute("SELECT * FROM " + tab + " WHERE cliente_id=?", cid)) out.add(linhaProjeto(tab, r));
        out.sort((a, b) -> Py.s(b.get("data")).compareTo(Py.s(a.get("data"))));
        double t = 0;
        for (Map<String, Object> x : out) t += num(x.get("valor"));
        return map("projetos", out, "total", Py.round(t, 2), "qtd", (long) out.size());
    }

    public static List<Map<String, Object>> projetosSemCliente(Conexao con) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (String tab : TABS_CLIENTE.keySet())
            for (Row r : con.execute("SELECT * FROM " + tab + " WHERE cliente_id IS NULL AND TRIM(COALESCE(cliente,''))<>''")) out.add(linhaProjeto(tab, r));
        out.sort((a, b) -> Py.s(b.get("data")).compareTo(Py.s(a.get("data"))));
        return out;
    }

    public static Map<String, Object> vincularProjeto(Conexao con, Object tab0, Object ref, Object clienteId) {
        String tab = Py.s(tab0);
        if (!TABS_CLIENTE.containsKey(tab)) throw new IllegalArgumentException("Projeto inválido.");
        Long cid = F.vazio(clienteId) ? null : Py.toInt(clienteId);
        if (cid != null && con.execute("SELECT 1 FROM fiscal_tomadores WHERE id=?", cid).fetchone() == null)
            throw new IllegalArgumentException("Cliente não encontrado.");
        long rid = Py.toInt(ref);
        Row antes = con.execute("SELECT cliente_id FROM " + tab + " WHERE id=?", rid).fetchone();
        if (antes == null) throw new IllegalArgumentException("Projeto não encontrado.");
        con.execute("UPDATE " + tab + " SET cliente_id=? WHERE id=?", cid, rid);
        if (tab.equals("preventiva")) con.execute("UPDATE continua SET cliente_id=? WHERE contrato_id=?", cid, rid);
        Trilha.registrar(con, "editar", tab, rid, map("cliente_id", antes.get(0)), map("cliente_id", cid));
        con.commit();
        return map("ok", true);
    }

    public static Map<String, Object> excluirCliente(Conexao con, long cid) {
        Row antes = con.execute("SELECT * FROM fiscal_tomadores WHERE id=?", cid).fetchone();
        if (antes == null) throw new IllegalArgumentException("Cliente não encontrado.");
        List<String> tabs = new ArrayList<>(TABS_CLIENTE.keySet());
        tabs.add("continua");
        for (String tab : tabs) con.execute("UPDATE " + tab + " SET cliente_id=NULL WHERE cliente_id=?", cid);
        con.execute("DELETE FROM fiscal_tomadores WHERE id=?", cid);
        Trilha.registrar(con, "excluir", "fiscal_tomadores", cid, new LinkedHashMap<>(antes), null);
        con.commit();
        return map("ok", true);
    }

    public static void guardarTomador(Conexao con, Map<String, Object> tom) {
        String nome = Py.s(tom.get("nome")).strip(), doc = F.dig(tom.get("cpf_cnpj"));
        if (nome.isEmpty()) return;
        Map<String, Object> dd = new LinkedHashMap<>();
        for (Map.Entry<String, Object> e : tom.entrySet()) if (!F.lista("id", "nome", "cpf_cnpj").contains(e.getKey())) dd.put(e.getKey(), e.getValue());
        String dados = F.js(dd);
        Db.transacaoImediata(con, () -> {
            Row r = con.execute("SELECT id FROM fiscal_tomadores WHERE (cpf_cnpj=? AND ?<>'') OR (nome=? AND COALESCE(cpf_cnpj,'')='')", doc, doc, nome).fetchone();
            if (r != null)
                con.execute("UPDATE fiscal_tomadores SET nome=?, cpf_cnpj=?, dados=?, atualizado_em=? WHERE id=?", nome, doc.isEmpty() ? null : doc, dados, F.agora(), r.get("id"));
            else
                con.execute("INSERT INTO fiscal_tomadores (nome, cpf_cnpj, dados, atualizado_em) VALUES (?,?,?,?)", nome, doc.isEmpty() ? null : doc, dados, F.agora());
        });
    }
}
