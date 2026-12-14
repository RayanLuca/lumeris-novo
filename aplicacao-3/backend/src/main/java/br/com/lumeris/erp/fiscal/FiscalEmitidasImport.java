package br.com.lumeris.erp.fiscal;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;

import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static br.com.lumeris.erp.base.Py.map;
import static br.com.lumeris.erp.base.Py.num;

/** fiscal_emitidas_import.py: notas emitidas fora do sistema trazidas pelo XML (importação ou ADN). */
public final class FiscalEmitidasImport {
    private FiscalEmitidasImport() {}

    static String empresaDoCnpj(Conexao con, Object cnpj0) {
        String cnpj = FiscalRegras.soDigitos(cnpj0);
        for (String emp : FiscalRegras.EMPRESAS)
            if (!cnpj.isEmpty() && FiscalRegras.soDigitos(FiscalCadastros.empresaCfg(con, emp).get("cnpj")).equals(cnpj)) return emp;
        return null;
    }

    static Object tot(String xml, String campo) {
        Matcher m = Pattern.compile("<ICMSTot>.*?<" + campo + ">([\\d.]+)</" + campo + ">", Pattern.DOTALL).matcher(xml);
        return m.find() ? m.group(1) : (Object) 0L;
    }

    static Map<String, Object> ler(String xml) {
        if (xml.contains("infNFSe")) {
            Map<String, Object> d = Danfse.lerXml(xml);
            Map<String, Object> t = Danfe.mm(d, "toma");
            double liq = num(d.get("v_liq"));
            return map("tipo", "NFSE", "chave", d.get("chave"), "numero", d.get("numero"), "serie", null,
                    "emissao", F.corta(Py.s(Py.or(Py.or(d.get("dh_emi"), d.get("dh_proc")), "")), 10), "emit_doc", Danfe.mm(d, "emit").get("doc"),
                    "tomador", map("nome", Py.or(t.get("nome"), ""), "cpf_cnpj", FiscalRegras.soDigitos(t.get("doc"))),
                    "total", num(d.get("v_serv")), "amb", d.get("amb"),
                    "valores", map("iss", Py.round(num(d.get("v_iss")), 2), "total_retencoes", Py.round(num(d.get("v_ret")), 2),
                            "liquido", Py.round(liq != 0 ? liq : num(d.get("v_serv")), 2)));
        }
        if (xml.contains("procEventoNFe") || (xml.contains("<evento") && xml.contains("infEvento"))) {
            Xml.El raiz = Nfe.xmlSeguro(xml.getBytes(StandardCharsets.UTF_8));
            String tp = Py.s(raiz.findtext(".//infEvento/tpEvento"));
            String chave = Py.s(raiz.findtext(".//infEvento/chNFe"));
            String cstat = Py.s(raiz.findtext(".//retEvento//cStat"));
            if (cstat.isEmpty()) cstat = Py.s(raiz.findtext(".//infEvento/cStat"));
            return map("tipo", "EVENTO", "evento", tp, "chave", chave, "cstat", cstat, "emit_doc", chave.length() == 44 ? chave.substring(6, 20) : "");
        }
        if (xml.contains("infNFe")) {
            Map<String, Object> n = Nfe.lerXml(xml);
            Matcher amb = Pattern.compile("<tpAmb>(\\d)</tpAmb>").matcher(xml);
            return map("tipo", "NFE", "chave", n.get("chave"), "numero", n.get("numero"), "serie", n.get("serie"),
                    "emissao", n.get("emissao"), "emit_doc", n.get("cnpj"),
                    "tomador", map("nome", Py.or(n.get("dest_nome"), ""), "cpf_cnpj", FiscalRegras.soDigitos(n.get("dest_cnpj"))),
                    "total", num(n.get("total_nota")), "amb", amb.find() ? amb.group(1) : null,
                    "autorizada", xml.contains("<protNFe"), "valores", map("icms", Py.round(num(tot(xml, "vICMS")), 2)));
        }
        throw new IllegalArgumentException("Arquivo não reconhecido como NF-e ou NFS-e.");
    }

    public static Map<String, Object> registrarXml(Conexao con, String xml, String origem) {
        Map<String, Object> n = ler(xml);
        String emp = empresaDoCnpj(con, n.get("emit_doc"));
        if (emp == null) throw new IllegalArgumentException("Esta nota não foi emitida pela Iluminar nem pela Lumeris (confira o CNPJ do emitente). "
                + "Nota de fornecedor entra em Notas recebidas.");
        if (!Py.truthy(n.get("chave"))) throw new IllegalArgumentException("XML sem chave de acesso.");
        if ("EVENTO".equals(n.get("tipo"))) return cancelamento(con, emp, n, xml);
        if ("2".equals(n.get("amb"))) throw new IllegalArgumentException("Nota de homologação (teste, sem valor fiscal): não entra em Notas emitidas.");
        if ("NFE".equals(n.get("tipo")) && !Py.truthy(n.get("autorizada")))
            throw new IllegalArgumentException("XML da NF-e sem a autorização da SEFAZ (protNFe): importe o XML autorizado.");
        Row ja = con.execute("SELECT id FROM fiscal_notas WHERE chave=?", n.get("chave")).fetchone();
        if (ja != null) return map("id", ja.get("id"), "acao", "repetida", "numero", n.get("numero"), "empresa", emp);
        String nome = F.corta(Py.s(n.get("emissao")), 7) + "_" + Py.str(n.get("tipo")).toLowerCase() + "_"
                + Py.s(n.get("numero")).replaceAll("[^0-9A-Za-z]", "") + "_" + n.get("chave") + ".xml";
        Path p = FiscalCadastros.dir("emitidas", emp.toLowerCase()).resolve(nome);
        F.gravarTexto(p, xml);
        Object[] res = Db.comTrava(() -> {
            Row manual = con.execute("SELECT id FROM fiscal_notas WHERE empresa=? AND tipo=? AND status='emitida_fora' AND ltrim(numero,'0')=? "
                            + "AND (chave IS NULL OR chave='') AND (xml_path IS NULL OR xml_path='')",
                    emp, n.get("tipo"), F.lstrip(Py.s(n.get("numero")), "0")).fetchone();
            if (manual != null) {
                con.execute("UPDATE fiscal_notas SET chave=?, xml_path=?, serie=COALESCE(serie, ?), atualizado_em=? WHERE id=?",
                        n.get("chave"), p.toString(), n.get("serie"), F.agora(), manual.get("id"));
                con.commit();
                return new Object[]{manual.get("id"), "anexada"};
            }
            Map<String, Object> cfg = FiscalCadastros.empresaCfg(con, emp);
            String padrao = "NFE".equals(n.get("tipo")) ? "sefaz" : Py.s(Py.or(cfg.get("nfse_padrao"), "nacional"));
            Map<String, Object> valores = map("total", Py.round(num(n.get("total")), 2));
            valores.putAll(F.m(n, "valores"));
            Object em = F.vazio(n.get("emissao")) ? null : n.get("emissao");
            Object nid = con.execute("INSERT INTO fiscal_notas (empresa, tipo, padrao, status, numero, serie, chave, data_emissao, competencia, "
                            + "tomador, servico, itens, valores, xml_path, criado_em, atualizado_em) "
                            + "VALUES (?,?,?,'emitida_fora',?,?,?,?,?,?,?,?,?,?,?,?)",
                    emp, n.get("tipo"), padrao, n.get("numero"), n.get("serie"), n.get("chave"), em, em,
                    F.js(n.get("tomador")), F.js(map()), F.js(new ArrayList<>()), F.js(valores), p.toString(), F.agora(), F.agora()).lastrowid;
            con.commit();
            return new Object[]{nid, "nova"};
        });
        String quem = "adn".equals(origem) ? "Ambiente Nacional (ADN)" : "importação de XML";
        FiscalCadastros.evento(con, res[0], null, "importada", "Nota emitida fora do sistema trazida pela " + quem + ": nº " + Py.str(n.get("numero")) + ".");
        return map("id", res[0], "acao", res[1], "numero", n.get("numero"), "empresa", emp);
    }

    static Map<String, Object> cancelamento(Conexao con, String emp, Map<String, Object> n, String xml) {
        if (!"110111".equals(n.get("evento"))) throw new IllegalArgumentException("Evento da NF-e que não é cancelamento (ex.: carta de correção): nada a importar.");
        if (!F.lista("135", "155").contains(n.get("cstat")))
            throw new IllegalArgumentException("Cancelamento sem o registro da SEFAZ (cStat 135): importe o XML do evento homologado.");
        Row r = con.execute("SELECT id, numero, status FROM fiscal_notas WHERE chave=?", n.get("chave")).fetchone();
        if (r == null) throw new IllegalArgumentException("Cancelamento de uma NF-e que ainda não está no sistema: importe primeiro o XML da nota.");
        if ("cancelada".equals(r.get("status"))) return map("id", r.get("id"), "acao", "repetida", "numero", r.get("numero"), "empresa", emp);
        F.gravarTexto(FiscalCadastros.dir("emitidas", emp.toLowerCase()).resolve("nfe_cancelamento_" + n.get("chave") + ".xml"), xml);
        Db.comTrava(() -> {
            con.execute("UPDATE fiscal_notas SET status='cancelada', atualizado_em=? WHERE id=?", F.agora(), r.get("id"));
            con.commit();
        });
        FiscalCadastros.evento(con, r.get("id"), null, "cancelada", "Cancelamento homologado pela SEFAZ, trazido pela importação do XML do evento.");
        return map("id", r.get("id"), "acao", "cancelada", "numero", r.get("numero"), "empresa", emp);
    }

    public static Map<String, Object> importarLote(Conexao con, Object arquivos) {
        List<Map<String, Object>> res = new ArrayList<>(), erros = new ArrayList<>();
        for (Map<String, Object> a : F.lm(arquivos)) {
            String nome = F.corta(Py.s(Py.or(a.get("nome"), "arquivo")), 120);
            try {
                String b = Py.s(a.get("base64"));
                int vg = b.indexOf(',');
                byte[] raw = Base64.getMimeDecoder().decode(vg >= 0 ? b.substring(vg + 1) : b);
                String xml;
                if (raw.length >= 3 && (raw[0] & 0xff) == 0x1f && (raw[1] & 0xff) == 0x8b && raw[2] == 8) xml = new String(F.gunzip(raw), StandardCharsets.UTF_8);
                else {
                    try {
                        xml = StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
                                .decode(java.nio.ByteBuffer.wrap(raw)).toString();
                    } catch (CharacterCodingException e) {
                        throw new IllegalArgumentException("'utf-8' codec can't decode bytes");
                    }
                    if (xml.startsWith("﻿")) xml = xml.substring(1);
                }
                Map<String, Object> r = new LinkedHashMap<>(map("arquivo", nome));
                r.putAll(registrarXml(con, xml, "importacao"));
                res.add(r);
            } catch (IllegalArgumentException | Xml.ParseError e) {
                String m = e.getMessage();
                erros.add(map("arquivo", nome, "erro", m == null || m.isEmpty() ? "Arquivo inválido." : m));
            }
        }
        Map<String, Object> conta = new LinkedHashMap<>();
        for (String k : F.lista("nova", "anexada", "repetida", "cancelada")) {
            long c = 0;
            for (Map<String, Object> r : res) if (k.equals(r.get("acao"))) c++;
            conta.put(k, c);
        }
        List<String> partes = new ArrayList<>(F.lista(conta.get("nova") + " nova(s)"));
        Object[][] o = {{"anexada", conta.get("anexada")}, {"cancelada", conta.get("cancelada")}, {"já existia", conta.get("repetida")}};
        for (Object[] x : o) if ((long) x[1] != 0) partes.add(x[1] + " " + x[0] + "(s)");
        Map<String, Object> out = map("itens", res, "erros", erros);
        out.putAll(conta);
        out.put("mensagem", "Notas emitidas importadas: " + String.join(", ", partes) + (!erros.isEmpty() ? "; " + erros.size() + " com problema." : "."));
        return out;
    }
}
