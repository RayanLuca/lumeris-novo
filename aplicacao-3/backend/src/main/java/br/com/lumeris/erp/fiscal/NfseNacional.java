package br.com.lumeris.erp.fiscal;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Json;
import br.com.lumeris.erp.base.Py;

import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static br.com.lumeris.erp.base.Py.map;
import static br.com.lumeris.erp.base.Py.num;
import static br.com.lumeris.erp.fiscal.NfeEmissao.esc;
import static br.com.lumeris.erp.fiscal.NfeEmissao.tag;
import static br.com.lumeris.erp.fiscal.NfeEmissao.v2;

/** nfse_nacional.py: NFS-e no Sistema Nacional (Sefin) e em Sorocaba (DSF, mesma API). `rest` simula nos testes. */
public final class NfseNacional {
    private NfseNacional() {}

    public static final String NS = "http://www.sped.fazenda.gov.br/nfse";
    public static final String VERSAO = "1.01";
    public static final Map<String, String> BASE = Map.of("producao", "https://sefin.nfse.gov.br/SefinNacional",
            "homologacao", "https://sefin.producaorestrita.nfse.gov.br/SefinNacional");
    public static final Map<String, Map<String, Object>> DESTINOS = new LinkedHashMap<>();
    static final DateTimeFormatter ISO = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ssXXX");

    static {
        DESTINOS.put("nacional", map("base", BASE, "dps", "/dps/{id}", "leiaute", map("producao", "2026-02", "homologacao", "atual"),
                "nome", "Sistema Nacional"));
        DESTINOS.put("sorocaba", map("base", map("producao", "https://nfseapi.sorocaba.sp.gov.br/notafiscal-ws",
                        "homologacao", "https://nfse2-sod.dsfweb.com.br/notafiscal-ws"),
                "dps", "/nfse/dps/{id}", "leiaute", "2026-02", "nome", "Prefeitura de Sorocaba", "alg", "sha1", "serie_min", 10001L));
    }

    static String dig(Object v) {
        return F.dig(v);
    }

    public static Map<String, Object> destino(Conexao con, String emp) {
        Map<String, Object> i = FiscalCadastros.integracao(con, emp, "nfse");
        if (i == null) i = map();
        String chave = DESTINOS.containsKey(Py.s(i.get("provedor"))) ? Py.s(i.get("provedor")) : "nacional";
        Map<String, Object> d = DESTINOS.get(chave);
        String amb = Py.s(Py.or(i.get("ambiente"), "homologacao"));
        Object lei = d.get("leiaute") instanceof Map<?, ?> m ? m.get(amb) : d.get("leiaute");
        String url = F.rstripBarra(Py.s(i.get("url_base")));
        Map<String, Object> out = F.copia(d);
        out.put("leiaute", lei);
        out.put("nacional", chave.equals("nacional"));
        out.put("amb", amb);
        out.put("url", url.isEmpty() ? Py.asMap(d.get("base")).get(amb) : url);
        return out;
    }

    static String codRetPisCofins(Map<String, Object> ret) {
        boolean p = num(ret.get("pis")) > 0, c = num(ret.get("cofins")) > 0, l = num(ret.get("csll")) > 0;
        String k = (p ? "1" : "0") + (c ? "1" : "0") + (l ? "1" : "0");
        return switch (k) {
            case "000" -> "0";
            case "110" -> "4";
            case "111" -> "3";
            case "001" -> "8";
            case "100" -> "5";
            case "010" -> "6";
            case "011" -> "7";
            default -> "9";
        };
    }

    public static String idDps(Object codMun, Object cnpjCpf, Object serie, Object numero) {
        String d = dig(cnpjCpf);
        String s = dig(serie);
        return "DPS" + F.zeros(dig(codMun), 7) + (d.length() == 14 ? "2" : "1") + F.zeros(d, 14)
                + String.format("%05d", s.isEmpty() ? 0 : Long.parseLong(s)) + String.format("%015d", Py.toInt(numero));
    }

    static String[] codTrib(Object cod) {
        String d = dig(cod);
        String m = F.fatia(d, 6, 9);
        return new String[]{F.corta(d, 6), m.isEmpty() ? null : m};
    }

    /** {Id, XML <DPS> sem assinatura}. */
    public static String[] montar(Conexao con, Map<String, Object> n, Map<String, Object> cfg, Object numero, Object serie, String ambiente,
                                  OffsetDateTime agora, String leiaute) {
        boolean novo = "atual".equals(leiaute);
        if (agora == null) agora = OffsetDateTime.now().minusMinutes(2).withNano(0);
        Map<String, Object> s = F.m(n, "servico"), t = F.m(n, "tomador"), fz = F.m(s, "fiscal");
        String codMun = dig(cfg.get("cod_municipio"));
        if (codMun.isEmpty()) codMun = "3552205";
        String ident = idDps(codMun, cfg.get("cnpj"), serie, numero);
        String[] ct = codTrib(Py.or(Py.or(s.get("cod_trib_nacional"), fz.get("cod_trib")), cfg.get("nfse_cod_trib_nacional")));
        if (ct[0].length() != 6) throw new IllegalArgumentException("Informe o código de tributação nacional do serviço (ex.: 14.01.01) no modelo da nota.");
        boolean simples = "1".equals(cfg.get("crt"));
        String regtrib = "<regTrib><opSimpNac>" + (simples ? "3" : "1") + "</opSimpNac>" + (simples ? "<regApTribSN>1</regApTribSN>" : "")
                + "<regEspTrib>0</regEspTrib></regTrib>";
        String prest = "<prest>" + tag("CNPJ", dig(cfg.get("cnpj")), true, null) + tag("IM", dig(cfg.get("im")), false, null)
                + tag("fone", dig(cfg.get("telefone")), false, null) + tag("email", cfg.get("email"), false, 80) + regtrib + "</prest>";
        String doc = dig(t.get("cpf_cnpj"));
        String end = "";
        if (Py.truthy(t.get("logradouro")) && !dig(t.get("cod_municipio")).isEmpty())
            end = "<end><endNac>" + tag("cMun", dig(t.get("cod_municipio")), true, null) + tag("CEP", dig(t.get("cep")), true, null) + "</endNac>"
                    + tag("xLgr", t.get("logradouro"), true, 255) + tag("nro", Py.or(t.get("numero"), "SN"), true, 60)
                    + tag("xCpl", t.get("complemento"), false, 156) + tag("xBairro", t.get("bairro"), true, 60) + "</end>";
        String toma = "<toma>" + (doc.length() == 14 ? tag("CNPJ", doc, true, null) : tag("CPF", doc, true, null)) + tag("IM", dig(t.get("im")), false, null)
                + tag("xNome", t.get("nome"), true, 300) + end + tag("fone", dig(t.get("telefone")), false, null)
                + tag("email", t.get("email"), false, 80) + "</toma>";
        Object lp = fz.containsKey("local_prestacao") ? fz.get("local_prestacao") : "tomador";
        String loc = "tomador".equals(lp) ? dig(t.get("cod_municipio")) : codMun;
        String nbs = tag("cNBS", dig(fz.get("nbs")), false, null);
        String serv = "<serv><locPrest>" + tag("cLocPrestacao", loc.isEmpty() ? codMun : loc, true, null) + "</locPrest><cServ>" + tag("cTribNac", ct[0], true, null)
                + tag("cTribMun", ct[1], false, null) + (novo ? nbs : "")
                + tag("xDescServ", s.get("descricao"), true, 2000) + (novo ? "" : nbs) + "</cServ></serv>";
        double valor = num(s.get("valor"));
        Object retido = s.get("iss_retido") != null ? s.get("iss_retido") : fz.get("iss_retido");
        double aliq = !F.vazio(s.get("aliq_iss")) ? num(s.get("aliq_iss")) : num(fz.get("aliq_iss"));
        String tribMun = "<tribMun><tribISSQN>1</tribISSQN><tpRetISSQN>" + (Py.truthy(retido) ? "2" : "1") + "</tpRetISSQN>"
                + (aliq != 0 && !simples ? "<pAliq>" + Py.fmt(aliq, 2) + "</pAliq>" : "") + "</tribMun>";
        String totTrib;
        if (simples) {
            double pSn = num(cfg.get("nfse_p_tot_trib_sn"));
            if (pSn <= 0) throw new IllegalArgumentException("Simples Nacional: preencha o “% total de tributos do Simples” em Configuração fiscal › NFS-e.");
            totTrib = "<totTrib><pTotTribSN>" + Py.fmt(pSn, 2) + "</pTotTribSN></totTrib>";
        } else totTrib = "<totTrib><indTotTrib>0</indTotTrib></totTrib>";
        String tribFed = "";
        if (!simples) {
            Map<String, Object> v = FiscalRegras.calcular(n, cfg, agora.toLocalDate());
            double basePc = Py.round(valor - num(s.get("desconto")), 2);
            boolean pcVale = Py.truthy(FiscalRegras.aliquotasIbsCbs(cfg, agora.toLocalDate()).get("pis_cofins"));
            double pp = pcVale ? num(fz.get("pis_pct")) : 0, pc = pcVale ? num(fz.get("cofins_pct")) : 0;
            Map<String, Object> ret = F.m(v, "retencoes");
            if (pp != 0 || pc != 0 || !ret.isEmpty())
                tribFed = "<tribFed>" + (pcVale ? "<piscofins><CST>01</CST><vBCPisCofins>" + v2(basePc) + "</vBCPisCofins>"
                        + "<pAliqPis>" + Py.fmt(pp, 2) + "</pAliqPis><pAliqCofins>" + Py.fmt(pc, 2) + "</pAliqCofins>"
                        + "<vPis>" + v2(basePc * pp / 100) + "</vPis><vCofins>" + v2(basePc * pc / 100) + "</vCofins>"
                        + "<tpRetPisCofins>" + codRetPisCofins(ret) + "</tpRetPisCofins></piscofins>" : "")
                        + (num(ret.get("inss")) != 0 ? "<vRetCP>" + v2(ret.get("inss")) + "</vRetCP>" : "")
                        + (num(ret.get("irrf")) != 0 ? "<vRetIRRF>" + v2(ret.get("irrf")) + "</vRetIRRF>" : "")
                        + (num(ret.get("csll")) != 0 ? "<vRetCSLL>" + v2(ret.get("csll")) + "</vRetCSLL>" : "") + "</tribFed>";
        }
        String valores = "<valores><vServPrest><vServ>" + v2(valor) + "</vServ></vServPrest>"
                + (num(s.get("desconto")) != 0 ? "<vDescCondIncond><vDescIncond>" + v2(s.get("desconto")) + "</vDescIncond></vDescCondIncond>" : "")
                + "<trib>" + tribMun + tribFed + totTrib + "</trib></valores>";
        String ibscbs = "";
        if (Py.truthy(fz.get("ibs_cst"))) {
            String cst = tag("CST", dig(fz.get("ibs_cst")), true, null) + tag("cClassTrib", dig(fz.get("cclasstrib")), true, null);
            String indFinal = doc.length() == 14 ? "0" : "1";
            String io = dig(fz.get("ind_operacao"));
            ibscbs = "<IBSCBS>" + (novo ? "" : "<finNFSe>0</finNFSe>") + "<indFinal>" + indFinal + "</indFinal>"
                    + tag("cIndOp", io.isEmpty() ? "050102" : io, true, null) + "<indDest>0</indDest><valores><trib>"
                    + (novo ? cst : "<gIBSCBS>" + cst + "</gIBSCBS>") + "</trib></valores></IBSCBS>";
        }
        String sr = dig(serie);
        String compet = F.corta(Py.s(Py.or(n.get("competencia"), agora.toLocalDate().toString())), 10);
        String xml = "<DPS xmlns=\"" + NS + "\" versao=\"" + VERSAO + "\"><infDPS Id=\"" + ident + "\"><tpAmb>" + Sefaz.tpAmb(ambiente) + "</tpAmb>"
                + "<dhEmi>" + agora.format(ISO) + "</dhEmi><verAplic>Lumeris-ERP</verAplic><serie>" + (sr.isEmpty() ? 0 : Long.parseLong(sr)) + "</serie>"
                + "<nDPS>" + Py.toInt(numero) + "</nDPS><dCompet>" + compet + "</dCompet>"
                + "<tpEmit>1</tpEmit>" + (novo ? "<finNFSe>0</finNFSe>" : "") + "<cLocEmi>" + codMun + "</cLocEmi>" + prest + toma + serv + valores + ibscbs + "</infDPS></DPS>";
        return new String[]{ident, xml};
    }

    public static String gz64(String texto) {
        texto = F.lstrip(texto, "﻿").replaceFirst("^\\s*<\\?xml[^>]*\\?>\\s*", "");
        texto = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>" + texto;
        return Base64.getEncoder().encodeToString(F.gzip(texto.getBytes(StandardCharsets.UTF_8)));
    }

    public static String deGz64(String b64) {
        return new String(F.gunzip(Base64.getMimeDecoder().decode(b64)), StandardCharsets.UTF_8);
    }

    static Object campo(Object d, String... nomes) {
        return Adn.campo(d, nomes);
    }

    static String erros(String corpo) {
        Object d;
        try {
            d = Json.ler(corpo);
        } catch (RuntimeException e) {
            return F.corta(corpo, 400);
        }
        Object l = Py.or(campo(d, "erros", "erro", "mensagens"), new ArrayList<>());
        List<Object> lst = l instanceof Map ? F.lista(l) : Py.asList(l);
        List<String> partes = new ArrayList<>();
        for (Object e : lst)
            if (e instanceof Map) {
                String p = (Py.s(campo(e, "codigo")) + " " + Py.s(campo(e, "descricao", "mensagem"))).strip();
                if (!p.isEmpty()) partes.add(p);
            }
        String r = String.join("; ", partes);
        return r.isEmpty() ? F.corta(corpo, 400) : r;
    }

    static Sefaz.Rest real(Conexao con, Map<String, Object> n) {
        Object[] c = Sefaz.credenciais(con, Py.str(n.get("empresa")));
        return (m, u, b) -> Sefaz.chamarRest((String) c[2], (String) c[3], m, u, b);
    }

    public static Map<String, Object> emitir(Conexao con, Map<String, Object> n, Sefaz.Rest rest) {
        Object[] c = Sefaz.credenciais(con, Py.str(n.get("empresa")));
        Map<String, Object> cfg = FiscalCadastros.empresaCfg(con, n.get("empresa"));
        Map<String, Object> dest = destino(con, Py.str(n.get("empresa")));
        String amb = Py.str(dest.get("amb"));
        Object[] ns = NfeEmissao.reservarNumero(con, n, "nfse_proximo", "nfse_serie");
        Object numero = ns[0];
        String serie = Py.str(ns[1]);
        String sMod = dig(F.m(F.m(n, "servico"), "fiscal").get("serie"));
        if (!sMod.isEmpty() && Long.parseLong(sMod) < 50000) serie = sMod;
        long minimo = dest.containsKey("serie_min") ? Py.toInt(dest.get("serie_min")) : 1;
        String sd = dig(serie);
        long sv = sd.isEmpty() ? 0 : Long.parseLong(sd);
        if (!(minimo <= sv && sv < 50000)) serie = String.valueOf(minimo);
        Sefaz.Rest chamar = rest != null ? rest : (Sefaz.simuladorRest != null ? Sefaz.simuladorRest : (m, u, b) -> Sefaz.chamarRest((String) c[2], (String) c[3], m, u, b));
        Map<String, Object> rec = recuperar(con, n, chamar);
        if (rec != null) return rec;
        String[] mt = montar(con, n, cfg, numero, serie, amb, null, Py.str(dest.get("leiaute")));
        String ident = mt[0], dps = mt[1];
        String assinado = rest != null || Sefaz.simuladorRest != null ? dps
                : Sefaz.assinarDocumento((String) c[2], (String) c[3], dps, "infDPS", Py.s(Py.or(dest.get("alg"), "sha256")));
        String corpo = Json.dumps(map("dpsXmlGZipB64", gz64(assinado)));
        NfeEmissao.guardarTentativa(con, n, map("dps", ident, "numero", numero));
        Object[] r = chamar.chamar("POST", dest.get("url") + "/nfse", corpo);
        NfeEmissao.guardarTentativa(con, n, null);
        long codigo = Py.toInt(r[0]);
        Map<String, Object> base = map("data_emissao", LocalDate.now().toString(), "retorno", "DPS " + ident);
        if (codigo != 200 && codigo != 201) return F.junta(base, map("status", "rejeitada", "retorno", "HTTP " + codigo + ": " + erros(Py.s(r[1]))));
        return autorizada(n, Json.ler(Py.s(r[1])), numero, base, "", Py.truthy(dest.get("nacional")));
    }

    static Map<String, Object> autorizada(Map<String, Object> n, Object d, Object numero, Map<String, Object> base, String notaExtra, boolean nacional) {
        String ch = Py.s(campo(d, "chaveAcesso", "chave")).replaceFirst("^NFS", "");
        String chave = ch.isEmpty() ? null : ch;
        Object xmlB64 = campo(d, "nfseXmlGZipB64", "nfseXml");
        String numeroNfse = null;
        Path caminho = null;
        if (Py.truthy(xmlB64)) {
            String xml = deGz64(Py.str(xmlB64));
            Matcher m = Pattern.compile("<nNFSe>(\\d+)</nNFSe>").matcher(xml);
            numeroNfse = m.find() ? m.group(1) : null;
            caminho = FiscalCadastros.dir("emitidas", Py.str(n.get("empresa")).toLowerCase())
                    .resolve(F.corta(LocalDate.now().toString(), 7) + "_nfse_" + (numeroNfse != null ? numeroNfse : Py.str(numero)) + "_" + chave + ".xml");
            F.gravarTexto(caminho, xml);
        }
        List<Object> alertas = Py.asList(campo(d, "alertas"));
        return F.junta(base, map("status", "autorizada", "numero", numeroNfse != null ? numeroNfse : Py.str(numero), "chave", chave,
                "xml_path", caminho != null ? caminho.toString() : null,
                "link", chave != null ? (nacional ? "https://www.nfse.gov.br/consultapublica?chave=" + chave
                        : "https://notafiscal.sorocaba.sp.gov.br/notafiscal/paginas/portal/#/") : null,
                "retorno", "NFS-e gerada" + (!alertas.isEmpty() ? " (" + alertas.size() + " alerta(s))" : "") + notaExtra));
    }

    public static Map<String, Object> recuperar(Conexao con, Map<String, Object> n, Sefaz.Rest chamar) {
        Map<String, Object> t = F.m(F.m(n, "servico"), "tentativa");
        if (t.isEmpty() || !Py.truthy(t.get("dps"))) return null;
        if (chamar == null) chamar = Sefaz.simuladorRest != null ? Sefaz.simuladorRest : real(con, n);
        Map<String, Object> dest = destino(con, Py.str(n.get("empresa")));
        String baseUrl = Py.str(dest.get("url"));
        Object[] r = chamar.chamar("GET", baseUrl + Py.str(dest.get("dps")).replace("{id}", Py.str(t.get("dps"))), null);
        long codigo = Py.toInt(r[0]);
        if (codigo == 404) {
            NfeEmissao.guardarTentativa(con, n, null);
            return null;
        }
        if (codigo != 200) throw new IllegalArgumentException("Não consegui conferir no(a) " + dest.get("nome") + " se a nota anterior saiu (HTTP " + codigo + "). Tente de novo "
                + "em alguns minutos — não emita pelo site enquanto isso.");
        String chave = Py.s(campo(Json.ler(Py.s(r[1])), "chaveAcesso", "chave")).replaceFirst("^NFS", "");
        r = chamar.chamar("GET", baseUrl + "/nfse/" + chave, null);
        codigo = Py.toInt(r[0]);
        if (codigo != 200) throw new IllegalArgumentException("A NFS-e saiu (chave " + chave + "), mas não consegui baixar o XML agora (HTTP " + codigo + "). Clique em "
                + "“Consultar situação” de novo em alguns minutos.");
        NfeEmissao.guardarTentativa(con, n, null);
        return autorizada(n, Json.ler(Py.s(r[1])), t.get("numero"), map("data_emissao", LocalDate.now().toString()),
                " (recuperada: o envio anterior ficou sem resposta)", Py.truthy(dest.get("nacional")));
    }

    public static Map<String, Object> consultar(Conexao con, Map<String, Object> n, Sefaz.Rest rest) {
        Sefaz.credenciais(con, Py.str(n.get("empresa")));
        Map<String, Object> dest = destino(con, Py.str(n.get("empresa")));
        Sefaz.Rest chamar = rest != null ? rest : (Sefaz.simuladorRest != null ? Sefaz.simuladorRest : real(con, n));
        Object[] r = chamar.chamar("GET", dest.get("url") + "/nfse/" + dig(n.get("chave")), null);
        long codigo = Py.toInt(r[0]);
        return map("http", codigo, "ok", codigo == 200, "retorno", codigo == 200 ? "NFS-e encontrada" : erros(Py.s(r[1])));
    }

    public static Map<String, Object> cancelar(Conexao con, Map<String, Object> n, String motivo, Sefaz.Rest rest) {
        Object[] c = Sefaz.credenciais(con, Py.str(n.get("empresa")));
        Map<String, Object> dest = destino(con, Py.str(n.get("empresa")));
        String amb = Py.str(dest.get("amb"));
        String ch = dig(n.get("chave"));
        if (ch.isEmpty()) throw new IllegalArgumentException("Esta NFS-e não tem chave de acesso: cancele no site onde ela foi emitida e registre o cancelamento.");
        String ident = "PRE" + ch + "101101";
        String ped = "<pedRegEvento xmlns=\"" + NS + "\" versao=\"" + VERSAO + "\"><infPedReg Id=\"" + ident + "\"><tpAmb>" + Sefaz.tpAmb(amb) + "</tpAmb>"
                + "<verAplic>Lumeris-ERP</verAplic><dhEvento>" + OffsetDateTime.now().minusMinutes(2).withNano(0).format(ISO) + "</dhEvento>"
                + "<CNPJAutor>" + c[1] + "</CNPJAutor><chNFSe>" + ch + "</chNFSe>"
                + "<e101101><xDesc>Cancelamento de NFS-e</xDesc><cMotivo>1</cMotivo><xMotivo>" + F.corta(esc(motivo), 255) + "</xMotivo></e101101>"
                + "</infPedReg></pedRegEvento>";
        boolean sim = rest != null || Sefaz.simuladorRest != null;
        String assinado = sim ? ped : Sefaz.assinarDocumento((String) c[2], (String) c[3], ped, "infPedReg", Py.s(Py.or(dest.get("alg"), "sha256")));
        Sefaz.Rest chamar = rest != null ? rest : (Sefaz.simuladorRest != null ? Sefaz.simuladorRest : (m, u, b) -> Sefaz.chamarRest((String) c[2], (String) c[3], m, u, b));
        Object[] r = chamar.chamar("POST", dest.get("url") + "/nfse/" + ch + "/eventos", Json.dumps(map("pedidoRegistroEventoXmlGZipB64", gz64(assinado))));
        long codigo = Py.toInt(r[0]);
        if (codigo != 200 && codigo != 201)
            throw new IllegalArgumentException("O(A) " + dest.get("nome") + " não cancelou: HTTP " + codigo + ": " + erros(Py.s(r[1])) + ". Se a mensagem pedir o aceite do "
                    + "tomador, peça ao cliente que aceite o cancelamento no portal da nota e tente de novo.");
        String eventoXml = "";
        try {
            Object b64 = campo(Json.ler(Py.s(r[1])), "eventoXmlGZipB64", "eventoXml");
            eventoXml = Py.truthy(b64) ? deGz64(Py.str(b64)) : "";
        } catch (RuntimeException ignored) {
            // como o Python: resposta sem o evento
        }
        if (!eventoXml.isEmpty() && !eventoXml.contains("<e101101>")) {
            Matcher m = Pattern.compile("<(e\\d{6})>").matcher(eventoXml);
            String tipo = m.find() ? m.group(1) : "?";
            throw new IllegalArgumentException("O(A) " + dest.get("nome") + " registrou o evento " + tipo + ", que NÃO é o cancelamento: a nota continua valendo. "
                    + "Provavelmente o cancelamento depende de aceite do tomador ou de análise da prefeitura — acompanhe no portal da nota.");
        }
        if (!eventoXml.isEmpty())
            F.gravarTexto(FiscalCadastros.dir("emitidas", Py.str(n.get("empresa")).toLowerCase())
                    .resolve(F.corta(LocalDate.now().toString(), 7) + "_nfse_cancelamento_" + ch + ".xml"), eventoXml);
        return map("ok", true);
    }

    /** Provedor 'nacional' / 'sorocaba'. */
    public static class Adaptador extends FiscalProvedores.Adaptador {
        public Adaptador(Conexao con, String empresa, Map<String, Object> integracao) {
            super(con, empresa, integracao);
        }

        @Override
        public Map<String, Object> emitir(Map<String, Object> nota) {
            return NfseNacional.emitir(con, nota, null);
        }

        @Override
        public Map<String, Object> consultar(Map<String, Object> nota) {
            return NfseNacional.consultar(con, nota, null);
        }

        @Override
        public Map<String, Object> recuperar(Map<String, Object> nota) {
            return NfseNacional.recuperar(con, nota, null);
        }

        @Override
        public Object cancelar(Map<String, Object> nota) {
            return NfseNacional.cancelar(con, nota, Py.s(nota.get("motivo")), null);
        }

        @Override
        public Object distribuir(Object x) {
            throw new IllegalArgumentException("Recebimento pelo Sistema Nacional (ADN): use a integração de recebimento da SEFAZ para NF-e.");
        }

        @Override
        public Object manifestar(Object x) {
            return distribuir(x);
        }
    }
}
