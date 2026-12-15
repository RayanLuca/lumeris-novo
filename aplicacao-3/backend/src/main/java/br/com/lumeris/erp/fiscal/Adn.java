package br.com.lumeris.erp.fiscal;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Json;
import br.com.lumeris.erp.base.Params;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;

import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static br.com.lumeris.erp.base.Py.map;
import static br.com.lumeris.erp.base.Py.num;

/** adn.py: NFS-e recebidas (serviços tomados) pelo Ambiente de Dados Nacional. `rest` simula nos testes. */
public final class Adn {
    private Adn() {}

    public static final Map<String, String> BASE = Map.of("producao", "https://adn.nfse.gov.br/contribuintes",
            "homologacao", "https://adn.producaorestrita.nfse.gov.br/contribuintes");

    static String chaveNsu(String emp) {
        return "adn_ultimo_nsu_" + emp;
    }

    static String chaveEmitidas(String emp) {
        return "adn_emitidas_desde_inicio_" + emp;
    }

    static Object campo(Object d0, String... nomes) {
        if (!(d0 instanceof Map<?, ?> d)) return null;
        Map<String, Object> baixo = new LinkedHashMap<>();
        for (Map.Entry<?, ?> e : d.entrySet()) baixo.put(String.valueOf(e.getKey()).toLowerCase(), e.getValue());
        for (String n : nomes) if (baixo.containsKey(n.toLowerCase())) return baixo.get(n.toLowerCase());
        return null;
    }

    static String xml(String b64) {
        byte[] raw = Base64.getMimeDecoder().decode(b64);
        try {
            raw = F.gunzip(raw);
        } catch (IllegalArgumentException ignored) {
            // não é gzip
        }
        return new String(raw, StandardCharsets.UTF_8);
    }

    public static Map<String, Object> lerNfse(String xml) {
        Map<String, Object> d = Danfse.lerXml(xml);
        Map<String, Object> e = Danfe.mm(d, "emit"), t = Danfe.mm(d, "toma");
        return map("chave", d.get("chave"), "numero", d.get("numero"),
                "emissao", F.corta(Py.s(Py.or(Py.or(d.get("dh_emi"), d.get("dh_proc")), "")), 10),
                "prestador", e.get("nome"), "prestador_doc", F.dig(e.get("doc")), "tomador_doc", F.dig(t.get("doc")), "valor", num(d.get("v_serv")),
                "descricao", d.get("descricao"), "ibs", num(d.get("ibs")), "cbs", num(d.get("cbs")), "simples", d.get("simples"));
    }

    public static Map<String, Object> salvar(Conexao con, String emp, String cnpj, String xml, String origem) {
        Map<String, Object> n = lerNfse(xml);
        if (Py.truthy(n.get("chave")) && cnpj.equals(n.get("prestador_doc"))) {
            Map<String, Object> r = FiscalEmitidasImport.registrarXml(con, xml, "adn");
            Map<String, Object> out = map("id", r.get("id"), "emitida", true, "nova", F.lista("nova", "anexada").contains(r.get("acao")));
            out.putAll(n);
            return out;
        }
        if (!Py.truthy(n.get("chave")) || !cnpj.equals(n.get("tomador_doc"))) return null;
        if (con.execute("SELECT 1 FROM fiscal_recebidas WHERE chave=?", n.get("chave")).fetchone() != null) return null;
        Path p = FiscalCadastros.dir("recebidas", emp.toLowerCase()).resolve("nfse_" + n.get("chave") + ".xml");
        F.gravarTexto(p, xml);
        Map<String, Object> dados = map("descricao", n.get("descricao"), "ibs", n.get("ibs"), "cbs", n.get("cbs"), "ibs_cred_presumido", 0.0,
                "cbs_cred_presumido", 0.0, "tem_ibs_cbs", num(n.get("ibs")) != 0 || num(n.get("cbs")) != 0,
                "fornecedor_simples", Py.truthy(n.get("simples")), "rev_credito", 2L);
        Object rid = Db.comTrava(() -> {
            Object id = con.execute("INSERT INTO fiscal_recebidas (empresa, numero, serie, emissao, emitente, emitente_cnpj, valor, xml_path, dados, "
                            + "tipo, chave, situacao, manifestacao, origem, criado_em) VALUES (?,?,?,?,?,?,?,?,?, 'NFSE', ?, 'completa', 'pendente', ?, ?)",
                    emp, n.get("numero"), null, n.get("emissao"), n.get("prestador"), n.get("prestador_doc"), n.get("valor"), p.toString(), F.js(dados),
                    n.get("chave"), origem, F.agora()).lastrowid;
            con.commit();
            return id;
        });
        FiscalCadastros.evento(con, null, rid, "xml", "NFS-e de serviço tomado recebida do Ambiente Nacional (ADN).");
        Ganchos.fornecedoresSincronizar.accept(con);
        Map<String, Object> out = map("id", rid);
        out.putAll(n);
        return out;
    }

    public static Map<String, Object> distribuir(Conexao con, String emp, String ambiente, Sefaz.Rest rest, int maxLotes) {
        Object[] c = Sefaz.credenciais(con, emp);
        String cnpj = (String) c[1], arq = (String) c[2], senha = (String) c[3];
        Sefaz.Rest chamar = rest != null ? rest : (m, u, b) -> Sefaz.chamarRest(arq, senha, m, u, b);
        String chNsu = chaveNsu(emp);
        Row r = con.execute("SELECT valor FROM params WHERE chave=?", chNsu).fetchone();
        long nsu = r != null && Py.truthy(r.get("valor")) ? (long) num(r.get("valor")) : 0;
        Row re = con.execute("SELECT valor FROM params WHERE chave=?", chaveEmitidas(emp)).fetchone();
        boolean refeito = re != null && Py.truthy(re.get(0));
        if (!refeito) nsu = 0;
        List<Object> novas = new ArrayList<>(), emitidas = new ArrayList<>();
        long lidos = 0;
        String base = ambiente == null ? null : BASE.get(ambiente);
        for (int l = 0; l < maxLotes; l++) {
            Object[] resp = chamar.chamar("GET", base + "/DFe/" + nsu + "?cnpjConsulta=" + cnpj + "&lote=true", null);
            long codigo = Py.toInt(resp[0]);
            String corpo = Py.s(resp[1]);
            Object d;
            try {
                d = Json.ler(corpo.isEmpty() ? "{}" : corpo);
            } catch (RuntimeException e) {
                d = map();
            }
            String status = Py.s(campo(d, "StatusProcessamento")).toUpperCase();
            if (codigo == 404 || status.contains("NENHUM")) break;
            if (codigo != 200) {
                List<String> erros = new ArrayList<>();
                for (Object e : Py.asList(campo(d, "Erros"))) {
                    Object x = campo(e, "Descricao", "Mensagem");
                    erros.add(Py.str(Py.truthy(x) ? x : e));
                }
                String er = String.join("; ", erros);
                throw new IllegalArgumentException("O Ambiente Nacional (ADN) recusou a consulta (HTTP " + codigo + (status.isEmpty() ? "" : ", " + status)
                        + (er.isEmpty() ? "" : ": " + er) + "). Tente mais tarde.");
            }
            List<Object> lote = Py.asList(Py.or(campo(d, "LoteDFe", "loteDFe", "documentos"), new ArrayList<>()));
            if (lote.isEmpty()) break;
            for (Object doc : lote) {
                lidos++;
                nsu = Math.max(nsu, (long) num(campo(doc, "NSU")));
                String tipo = Py.s(Py.or(campo(doc, "TipoDocumento"), "NFSE")).toUpperCase();
                Object b64 = campo(doc, "ArquivoXml", "arquivoXml");
                if (!Py.truthy(b64) || tipo.contains("EVENTO")) continue;
                Map<String, Object> x;
                try {
                    x = salvar(con, emp, cnpj, xml(Py.str(b64)), "adn");
                } catch (RuntimeException e) {
                    continue;
                }
                if (x != null && Py.truthy(x.get("emitida"))) {
                    if (Py.truthy(x.get("nova"))) emitidas.add(x.get("id"));
                } else if (x != null) novas.add(x.get("id"));
            }
            Params.set(con, map(chNsu, String.valueOf(nsu)));
            if (lote.size() < 50) break;
        }
        if (!refeito) Params.set(con, map(chNsu, String.valueOf(nsu), chaveEmitidas(emp), "1"));
        return map("novas", (long) novas.size(), "emitidas", (long) emitidas.size(), "lidos", lidos, "ultimo_nsu", nsu,
                "quando", Py.agoraIso(), "mensagem", "Ambiente Nacional: " + novas.size() + " NFS-e de serviço tomado nova(s)"
                        + (!emitidas.isEmpty() ? " e " + emitidas.size() + " NFS-e emitida(s) pela empresa trazida(s) para Notas emitidas." : "."));
    }
}
