package br.com.lumeris.erp.fiscal;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;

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

import static br.com.lumeris.erp.base.Py.map;
import static br.com.lumeris.erp.base.Py.num;

/**
 * fiscal_recebidas.py: notas recebidas (compras). Funções públicas e estáticas usadas pelo Estoque:
 * salvarXmlRecebido, importarXml, importarLote, recebidas, enviarEstoque, filaEstoque, pdfRecebida, xmlRecebida,
 * creditosIbsCbs.
 */
public final class FiscalRecebidas {
    private FiscalRecebidas() {}

    public static final List<String> CAMPOS_CREDITO = F.lista("ibs", "cbs", "ibs_cred_presumido", "cbs_cred_presumido", "ibs_cbs_base", "tem_ibs_cbs",
            "ibs_cbs_das", "crt_fornecedor", "fornecedor_simples", "rev_credito");

    public static Map<String, Object> salvarXmlRecebido(Conexao con, String texto, String origem, String emp0) {
        Map<String, Object> n = Nfe.lerXml(texto);
        if (!Py.truthy(n.get("chave"))) throw new IllegalArgumentException("XML sem chave de acesso.");
        String dest = FiscalRegras.soDigitos(n.get("dest_cnpj"));
        String emp = null;
        for (String e : FiscalRegras.EMPRESAS)
            if (!dest.isEmpty() && FiscalRegras.soDigitos(FiscalCadastros.empresaCfg(con, e).get("cnpj")).equals(dest)) {
                emp = e;
                break;
            }
        if (emp == null) emp = (String) Py.or(emp0, n.get("empresa") == null ? null : Py.str(n.get("empresa")));
        if (emp != null && emp.isEmpty()) emp = null;
        Row atual = con.execute("SELECT id, situacao FROM fiscal_recebidas WHERE chave=?", n.get("chave")).fetchone();
        if (atual != null && !"resumo".equals(atual.get("situacao"))) return map("duplicada", true, "chave", n.get("chave"), "id", atual.get("id"));
        Path p = FiscalCadastros.dir("recebidas", (emp == null ? "outras" : emp).toLowerCase()).resolve(n.get("chave") + ".xml");
        F.gravarTexto(p, texto);
        Map<String, Object> resumo = new LinkedHashMap<>();
        List<String> ks = new ArrayList<>(F.lista("itens", "duplicatas", "total_produtos", "frete", "desconto", "ipi", "st", "avisos", "dest_nome", "dest_cnpj"));
        ks.addAll(CAMPOS_CREDITO);
        for (String k : ks) resumo.put(k, n.get(k));
        final String empF = emp;
        Object[] vals = {emp, n.get("numero"), n.get("serie"), n.get("emissao"), n.get("fornecedor"), FiscalRegras.soDigitos(n.get("cnpj")),
                n.get("total_nota"), p.toString(), F.js(resumo)};
        Object rid = Db.comTrava(() -> {
            Object id;
            if (atual != null) {
                List<Object> a = new ArrayList<>(java.util.Arrays.asList(vals));
                a.add(atual.get("id"));
                con.executeL("UPDATE fiscal_recebidas SET empresa=?, numero=?, serie=?, emissao=?, emitente=?, emitente_cnpj=?, valor=?, xml_path=?, dados=?, "
                        + "situacao='completa' WHERE id=?", a);
                id = atual.get("id");
            } else {
                List<Object> a = new ArrayList<>(java.util.Arrays.asList(vals));
                a.addAll(java.util.Arrays.asList(n.get("chave"), origem, F.agora()));
                id = con.executeL("INSERT INTO fiscal_recebidas (empresa, numero, serie, emissao, emitente, emitente_cnpj, valor, xml_path, dados, "
                        + "tipo, chave, situacao, manifestacao, origem, criado_em) VALUES (?,?,?,?,?,?,?,?,?, 'NFE', ?, 'completa', 'pendente', ?, ?)", a).lastrowid;
            }
            con.commit();
            return id;
        });
        FiscalCadastros.evento(con, null, rid, "xml", "XML completo recebido" + ("sefaz".equals(origem) ? " da SEFAZ." : "."));
        Ganchos.fornecedoresSincronizar.accept(con);
        return map("id", rid, "chave", n.get("chave"), "empresa", empF, "atualizada", atual != null);
    }

    public static Map<String, Object> importarXml(Conexao con, Object nome, Object conteudoB64) {
        byte[] b;
        try {
            b = Base64.getMimeDecoder().decode(Py.s(conteudoB64));
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException("Incorrect padding");
        }
        String texto = new String(b, StandardCharsets.UTF_8);
        Map<String, Object> r = salvarXmlRecebido(con, texto, "xml", null);
        if (!Py.truthy(r.get("duplicada"))) FiscalCadastros.evento(con, null, r.get("id"), "importada", "XML importado (" + Py.str(nome) + ").");
        return r;
    }

    public static Map<String, Object> importarLote(Conexao con, Object arquivos) {
        List<Map<String, Object>> itens = new ArrayList<>();
        List<Map<String, Object>> erros = new ArrayList<>();
        for (Map<String, Object> a : F.lm(arquivos)) {
            try {
                itens.add(importarXml(con, a.get("nome"), a.get("base64")));
            } catch (IllegalArgumentException e) {
                erros.add(map("nome", Py.or(a.get("nome"), "(sem nome)"), "erro", e.getMessage()));
            }
        }
        if (!erros.isEmpty() && itens.isEmpty()) {
            if (erros.size() == 1) throw new IllegalArgumentException(Py.str(erros.get(0).get("erro")));
            List<String> p = new ArrayList<>();
            for (Map<String, Object> x : erros.subList(0, Math.min(5, erros.size()))) p.add(x.get("nome") + ": " + x.get("erro"));
            throw new IllegalArgumentException("Nenhum arquivo foi importado: " + String.join(" · ", p));
        }
        long imp = 0, dup = 0;
        for (Map<String, Object> r : itens) {
            if (Py.truthy(r.get("id")) && !Py.truthy(r.get("duplicada"))) imp++;
            if (Py.truthy(r.get("duplicada"))) dup++;
        }
        return map("importadas", imp, "duplicadas", dup, "itens", itens, "erros", erros);
    }

    public static boolean cienciaAutomatica(Conexao con, String emp) {
        Map<String, Object> c = FiscalCadastros.empresaCfg(con, emp);
        return !c.containsKey("ciencia_auto") || Py.truthy(c.get("ciencia_auto"));
    }

    static boolean temTabela(Conexao con, String nome) {
        return con.colunas(nome).contains("chave");
    }

    public static List<Map<String, Object>> recebidas(Conexao con, Map<String, Object> filtros) {
        Map<String, Object> f = filtros == null ? Map.of() : filtros;
        StringBuilder sql = new StringBuilder("SELECT * FROM fiscal_recebidas WHERE 1=1");
        List<Object> a = new ArrayList<>();
        for (String k : F.lista("empresa", "manifestacao"))
            if (Py.truthy(f.get(k))) {
                sql.append(" AND ").append(k).append("=?");
                a.add(f.get(k));
            }
        Map<String, Object> lancadas = new HashMap<>();
        if (temTabela(con, "estoque_nf"))
            for (Row r : con.execute("SELECT chave, id FROM estoque_nf WHERE chave IS NOT NULL")) lancadas.put(FiscalRegras.soDigitos(r.get(0)), r.get(1));
        List<Map<String, Object>> out = new ArrayList<>();
        for (Row r : con.executeL(sql + " ORDER BY emissao DESC, id DESC", a)) {
            Map<String, Object> d = new LinkedHashMap<>(r);
            d.put("dados", F.jl(d.get("dados"), new LinkedHashMap<>()));
            d.put("manifestacao_rotulo", Py.or(FiscalRegras.MANIFESTACOES.get(Py.str(d.get("manifestacao"))), d.get("manifestacao")));
            d.put("no_estoque", lancadas.containsKey(FiscalRegras.soDigitos(d.get("chave"))));
            if (Py.truthy(d.get("no_estoque"))) d.put("estoque_status", "lancada");
            d.put("estoque_divergencia", F.jl(d.get("estoque_divergencia"), null));
            out.add(d);
        }
        return out;
    }

    public static Map<String, Object> enviarEstoque(Conexao con, Object rid, boolean enviar) {
        Row r = con.execute("SELECT * FROM fiscal_recebidas WHERE id=?", rid).fetchone();
        if (r == null) throw new IllegalArgumentException("Nota não encontrada.");
        boolean lancada = "lancada".equals(r.get("estoque_status"))
                || (temTabela(con, "estoque_nf") && con.execute("SELECT 1 FROM estoque_nf WHERE chave=?", r.get("chave")).fetchone() != null);
        if (lancada) throw new IllegalArgumentException("Esta nota já deu entrada no estoque.");
        if (enviar) {
            if ("NFSE".equals(r.get("tipo"))) throw new IllegalArgumentException("NFS-e é de serviço: não tem material para dar entrada no estoque.");
            if ("cancelada".equals(r.get("situacao"))) throw new IllegalArgumentException("Nota cancelada pelo emitente não vai para o estoque.");
            if (!F.existe(r.get("xml_path")))
                throw new IllegalArgumentException("Esta nota ainda não tem o XML completo (só o resumo da SEFAZ). Dê ciência ou importe o XML antes de enviar ao estoque.");
            Db.comTrava(() -> {
                con.execute("UPDATE fiscal_recebidas SET estoque_status='aguardando', estoque_enviada_em=? WHERE id=?", F.agora(), rid);
                con.commit();
            });
            FiscalCadastros.evento(con, null, rid, "estoque", "Enviada ao estoque para conferência e entrada.");
        } else {
            Db.comTrava(() -> {
                con.execute("UPDATE fiscal_recebidas SET estoque_status=NULL, estoque_enviada_em=NULL WHERE id=?", rid);
                con.commit();
            });
            FiscalCadastros.evento(con, null, rid, "estoque", "Retirada da fila do estoque.");
        }
        return map("ok", true);
    }

    public static List<Map<String, Object>> filaEstoque(Conexao con) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (Row r : con.execute("SELECT * FROM fiscal_recebidas WHERE estoque_status='aguardando' ORDER BY estoque_enviada_em, id")) {
            Map<String, Object> d = F.jm(r.get("dados"));
            List<Map<String, Object>> its = F.lm(d.get("itens"));
            List<String> p = new ArrayList<>();
            for (Map<String, Object> i : its.subList(0, Math.min(3, its.size()))) p.add(F.corta(Py.s(i.get("descricao")), 40));
            out.add(map("id", r.get("id"), "numero", r.get("numero"), "fornecedor", r.get("emitente"), "emissao", r.get("emissao"), "empresa", r.get("empresa"),
                    "enviada_em", r.get("estoque_enviada_em"), "itens", (long) its.size(), "resumo", String.join(", ", p) + (its.size() > 3 ? "…" : "")));
        }
        return out;
    }

    static String nomeArquivo(Object emissao, Object numero, Object emitente, String ext) {
        String emit = F.corta(Py.s(emitente).replaceAll("[^0-9A-Za-zÀ-ÿ&.\\- ]+", "").strip(), 50).strip();
        if (emit.isEmpty()) emit = "emitente";
        return F.corta(Py.s(emissao), 10) + "_NF " + (Py.truthy(numero) ? Py.str(numero) : "s-n") + "_" + emit + "." + ext;
    }

    /** {bytes, nome do arquivo} */
    public static Object[] pdfRecebida(Conexao con, Object rid) {
        Row r0 = con.execute("SELECT * FROM fiscal_recebidas WHERE id=?", rid).fetchone();
        if (r0 == null) throw new IllegalArgumentException("Nota não encontrada.");
        Map<String, Object> r = new LinkedHashMap<>(r0);
        boolean cancelada = "cancelada".equals(r.get("situacao"));
        byte[] pdf;
        if (F.existe(r.get("xml_path")) && "NFSE".equals(r.get("tipo"))) pdf = Danfse.gerar(F.lerTexto(Path.of(Py.str(r.get("xml_path")))), cancelada);
        else if (F.existe(r.get("xml_path"))) pdf = Danfe.gerar(F.lerTexto(Path.of(Py.str(r.get("xml_path")))), cancelada);
        else pdf = Danfe.gerarResumo(r, cancelada);
        return new Object[]{pdf, nomeArquivo(r.get("emissao"), r.get("numero"), r.get("emitente"), "pdf")};
    }

    public static String xmlRecebida(Conexao con, Object rid) {
        Row r = con.execute("SELECT xml_path FROM fiscal_recebidas WHERE id=?", rid).fetchone();
        if (r == null || !F.existe(r.get("xml_path"))) throw new IllegalArgumentException("XML não encontrado.");
        return F.lerTexto(Path.of(Py.str(r.get("xml_path"))));
    }

    public static void manifestar(Conexao con, Object rid, Object tipo0, Object justificativa) {
        String tipo = Py.str(tipo0);
        if (!FiscalRegras.MANIFESTACOES.containsKey(tipo) || "pendente".equals(tipo)) throw new IllegalArgumentException("Manifestação inválida.");
        if ("nao_realizada".equals(tipo) && Py.s(justificativa).strip().length() < 15)
            throw new IllegalArgumentException("Para 'Operação não realizada' escreva a justificativa (mínimo 15 caracteres).");
        Row r = con.execute("SELECT * FROM fiscal_recebidas WHERE id=?", rid).fetchone();
        if (r == null) throw new IllegalArgumentException("Nota não encontrada.");
        FiscalProvedores.Adaptador ad = FiscalProvedores.adaptador(con, Py.s(Py.or(r.get("empresa"), "ILUMINAR")), "recebimento");
        if (ad != null) ad.manifestar(map("chave", r.get("chave"), "tipo", tipo, "justificativa", justificativa));
        Db.comTrava(() -> {
            con.execute("UPDATE fiscal_recebidas SET manifestacao=? WHERE id=?", tipo, rid);
            con.commit();
        });
        FiscalCadastros.evento(con, null, rid, "manifestacao", FiscalRegras.MANIFESTACOES.get(tipo)
                + (ad != null ? "" : " (registrada aqui; envio à SEFAZ quando a integração estiver ativa)"));
    }

    public static Map<String, Object> gerarContas(Conexao con, Object rid, Object codigoDre) {
        Row r = con.execute("SELECT * FROM fiscal_recebidas WHERE id=?", rid).fetchone();
        if (r == null) throw new IllegalArgumentException("Nota não encontrada.");
        if (Py.truthy(r.get("custo_ids"))) throw new IllegalArgumentException("As contas a pagar desta nota já foram geradas.");
        if (temTabela(con, "estoque_nf")) {
            Row e = con.execute("SELECT custo_ids FROM estoque_nf WHERE chave=? AND COALESCE(custo_ids, '') NOT IN ('', '[]')", r.get("chave")).fetchone();
            if (e != null) throw new IllegalArgumentException("As contas a pagar desta nota já foram criadas na entrada do estoque.");
        }
        Map<String, Object> dados = F.jm(r.get("dados"));
        List<Map<String, Object>> dups = F.lm(dados.get("duplicatas"));
        if (dups.isEmpty()) dups = F.lista(map("vencimento", r.get("emissao"), "valor", r.get("valor")));
        final List<Map<String, Object>> dupsF = dups;
        String c = Py.s(codigoDre);
        Long cod = !c.isEmpty() && c.chars().allMatch(Character::isDigit) ? Long.parseLong(c) : null;
        List<Object> ids = new ArrayList<>();
        Db.transacaoImediata(con, () -> {
            if (con.execute("UPDATE fiscal_recebidas SET custo_ids='gerando' WHERE id=? AND COALESCE(custo_ids, '')=''", rid).rowcount != 1)
                throw new IllegalArgumentException("As contas a pagar desta nota já foram geradas.");
            int i = 0;
            for (Map<String, Object> d : dupsF) {
                i++;
                LocalDate venc = Py.parseDate(d.get("vencimento"));
                if (venc == null) venc = Py.parseDate(r.get("emissao"));
                if (venc == null) venc = LocalDate.now();
                ids.add(con.execute("INSERT INTO custos (ano, mes, codigo, descricao, empresa, valor, status, vencimento, fornecedor, categoria, parcela, observacao) "
                                + "VALUES (?,?,?,?,?,?, 'AGENDADO', ?,?,?,?,?)",
                        (long) venc.getYear(), (long) venc.getMonthValue(), cod, ("NF " + Py.s(r.get("numero")) + " · " + Py.s(r.get("emitente"))).strip(),
                        Py.or(r.get("empresa"), "ILUMINAR"), num(d.get("valor")), venc.toString(), r.get("emitente"), "Compras",
                        dupsF.size() > 1 ? i + "/" + dupsF.size() : null, "Chave " + Py.str(r.get("chave"))).lastrowid);
            }
            List<String> s = new ArrayList<>();
            for (Object x : ids) s.add(String.valueOf(x));
            con.execute("UPDATE fiscal_recebidas SET custo_ids=? WHERE id=?", String.join(",", s), rid);
        });
        FiscalCadastros.evento(con, null, rid, "contas", ids.size() + " conta(s) a pagar criadas em Custos.");
        return map("criadas", (long) ids.size());
    }

    public static Map<String, Object> distribuir(Conexao con, Object emp0) {
        String emp = Py.normEmpresa(emp0, "ILUMINAR");
        FiscalProvedores.Adaptador ad = FiscalProvedores.adaptador(con, emp, "recebimento");
        if (ad == null) throw new IllegalArgumentException("Ative a integração de recebimento desta empresa (Configuração fiscal) para buscar as notas automaticamente. "
                + "Enquanto isso, importe os XML.");
        Map<String, Object> r = Py.asMap(ad.distribuir(null));
        try {
            Map<String, Object> integ = FiscalCadastros.integracao(con, emp, "recebimento");
            Map<String, Object> a = Adn.distribuir(con, emp, Py.s(Py.or(integ == null ? null : integ.get("ambiente"), "producao")), null, 20);
            String m = Py.s(r.get("mensagem"));
            r = F.junta(r, map("nfse_novas", a.get("novas"), "mensagem", m + (Py.truthy(r.get("mensagem")) ? " " : "") + a.get("mensagem")));
        } catch (Exception e) {
            r = F.junta(r, map("aviso_nfse", "NFS-e do Ambiente Nacional não buscadas agora: " + e.getMessage()));
        }
        return r;
    }

    public static Map<String, Object> marcarCredito(Conexao con, Object rid, boolean vedado, Object motivo) {
        Row r = con.execute("SELECT dados FROM fiscal_recebidas WHERE id=?", rid).fetchone();
        if (r == null) throw new IllegalArgumentException("Nota recebida não encontrada.");
        Map<String, Object> d = F.jm(r.get("dados"));
        if (vedado) {
            if (Py.s(motivo).strip().length() < 5)
                throw new IllegalArgumentException("Diga por que esta compra não dá crédito (ex.: presente para funcionário, uso pessoal do sócio).");
            d.put("credito_vedado", Py.str(motivo).strip());
        } else d.remove("credito_vedado");
        Db.comTrava(() -> {
            con.execute("UPDATE fiscal_recebidas SET dados=? WHERE id=?", F.js(d), rid);
            con.commit();
        });
        FiscalCadastros.evento(con, null, rid, "credito", "Crédito de CBS/IBS: " + (vedado ? "SEM direito – " + d.get("credito_vedado") : "com direito") + ".");
        return map("ok", true);
    }

    public static final List<String> SEM_CREDITO = F.lista("desconhecida", "nao_realizada");

    public static boolean daDireitoACredito(Map<String, Object> cfg) {
        return !"1".equals(Py.s(cfg.get("crt"))) || Py.truthy(cfg.get("ibs_cbs_por_fora"));
    }

    public static List<Map<String, Object>> creditosIbsCbs(Conexao con) {
        List<Map<String, Object>> out = new ArrayList<>();
        Map<String, Map<String, Object>> cfgs = new HashMap<>();
        List<Object[]> completar = new ArrayList<>();
        for (Row r : con.execute("SELECT id, empresa, numero, emissao, emitente, situacao, manifestacao, xml_path, dados FROM fiscal_recebidas")) {
            if ("cancelada".equals(r.get("situacao")) || SEM_CREDITO.contains(r.get("manifestacao")) || !Py.truthy(r.get("empresa")) || !Py.truthy(r.get("emissao")))
                continue;
            Map<String, Object> d = F.jm(r.get("dados"));
            if (!Long.valueOf(2).equals(d.get("rev_credito")) && F.existe(r.get("xml_path"))) {
                try {
                    Map<String, Object> n = Nfe.lerXml(F.lerTexto(Path.of(Py.str(r.get("xml_path")))));
                    for (String k : CAMPOS_CREDITO) d.put(k, n.get(k));
                    completar.add(new Object[]{F.js(d), r.get("id")});
                } catch (RuntimeException e) {
                    // corrigido: no Python um XML malformado derrubava a lista de créditos inteira (ParseError escapava)
                    continue;
                }
            }
            if (!Py.truthy(d.get("tem_ibs_cbs"))) continue;
            Map<String, Object> cfg = cfgs.computeIfAbsent(Py.str(r.get("empresa")), e -> FiscalCadastros.empresaCfg(con, e));
            Object vedado = d.get("credito_vedado");
            out.add(map("id", r.get("id"), "empresa", r.get("empresa"), "data", F.corta(Py.str(r.get("emissao")), 10), "numero", r.get("numero"),
                    "fornecedor", r.get("emitente"), "cbs", Py.round(num(d.get("cbs")) + num(d.get("cbs_cred_presumido")), 2),
                    "ibs", Py.round(num(d.get("ibs")) + num(d.get("ibs_cred_presumido")), 2),
                    "credito", daDireitoACredito(cfg) && !Py.truthy(vedado), "vedado", Py.truthy(vedado) ? vedado : null,
                    "fornecedor_simples", Py.truthy(d.get("fornecedor_simples")), "das", Py.truthy(d.get("ibs_cbs_das"))));
        }
        if (!completar.isEmpty()) Db.comTrava(() -> {
            con.executemany("UPDATE fiscal_recebidas SET dados=? WHERE id=?", completar);
            con.commit();
        });
        return out;
    }

    static boolean existeArquivo(Path p) {
        return Files.exists(p);
    }
}
