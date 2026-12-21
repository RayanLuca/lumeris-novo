"use strict";
// Emissão de NFS-e — porte do nfse_nacional.py do Financeiro do notebook.
// Dois destinos com a mesma API (POST /nfse, GET /nfse/{chave}, GET da DPS,
// POST /nfse/{chave}/eventos):
// - nacional: Sistema Nacional (Lumeris, Simples). Produção recusou o
//   leiaute "atual" (E1235, 24/11/2026): produção usa "2026-02",
//   produção restrita (homologação) o "atual".
// - sorocaba: Prefeitura de Sorocaba, sistema DSF (Iluminar). Leiaute
//   "2026-02", assinatura RSA-SHA1 (E0714 com SHA-256), séries 10001–49999
//   (L0022: 1–10000 são do site da prefeitura).
// A montagem da DPS é conferida contra o Python (server/tests-v3/
// fiscal-paridade.test.js guarda as saídas do notebook como referência).
// Nada aqui sai para a rede sozinho: `rest` é passado por quem chama
// (fiscal.js), que só chama quando a empresa tem "Emitir por este sistema"
// ligado em Configuração fiscal.
const https = require("https");
const zlib = require("zlib");
const { pyRound, pyFmt, aliquotasIbsCbs, calcular } = require("./fiscal-regras");
const { num, truthy } = require("./_util");

const NS = "http://www.sped.fazenda.gov.br/nfse";
const VERSAO = "1.01";
const BASE = {
  producao: "https://sefin.nfse.gov.br/SefinNacional",
  homologacao: "https://sefin.producaorestrita.nfse.gov.br/SefinNacional",
};
const DESTINOS = {
  nacional: { base: BASE, dps: "/dps/{id}", leiaute: { producao: "2026-02", homologacao: "atual" }, nome: "Sistema Nacional" },
  sorocaba: {
    base: { producao: "https://nfseapi.sorocaba.sp.gov.br/notafiscal-ws", homologacao: "https://nfse2-sod.dsfweb.com.br/notafiscal-ws" },
    dps: "/nfse/dps/{id}", leiaute: "2026-02", nome: "Prefeitura de Sorocaba", alg: "sha1", serie_min: 10001,
  },
};

// ------------------------------------------------------------------ utilidades (iguais às do Python)
const dig = (v) => String(v === null || v === undefined ? "" : v).replace(/\D/g, "");
const pyStr = (v) => {
  if (v === null || v === undefined || v === false || v === 0 || v === "") return "";
  if (v === true) return "True";
  if (typeof v === "number" && Number.isInteger(v) && !String(v).includes("e")) return String(v);
  return String(v);
};
function esc(t) {
  return pyStr(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
    .replace(/\n/g, " ").trim();
}
// f"{x:.Nf}" do Python (pyFmt de fiscal-regras), com num() na entrada.
const fmt = (x, casas) => pyFmt(num(x), casas);
const v2 = (x) => fmt(x, 2);
function tag(nome, valor, obrig = true, tam = null) {
  if ((valor === null || valor === undefined || valor === "") && !obrig) return "";
  let t = esc(valor);
  if (tam) t = Array.from(t).slice(0, tam).join("");
  return `<${nome}>${t}</${nome}>`;
}
const tpAmb = (ambiente) => (ambiente === "producao" ? "1" : "2");
const get = (o, k, padrao) => (o && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : padrao);
const preenchido = (v) => !(v === null || v === undefined || v === "");

// Data/hora local com fuso, no formato do datetime.isoformat() do Python.
function isoLocal(d) {
  const p = (n) => String(n).padStart(2, "0");
  const off = -d.getTimezoneOffset();
  const sinal = off >= 0 ? "+" : "-";
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
    + `${sinal}${p(Math.floor(Math.abs(off) / 60))}:${p(Math.abs(off) % 60)}`;
}
// dhEmi 2 minutos para trás (24/11/2026): relógio adiantado deu E0008 no Sistema Nacional.
const agoraEmissao = () => isoLocal(new Date(Date.now() - 120000));

// ------------------------------------------------------------------ destino
function destino(integ) {
  const i = integ || {};
  const chave = DESTINOS[i.provedor] ? i.provedor : "nacional";
  const d = DESTINOS[chave];
  const amb = i.ambiente || "homologacao";
  const lei = typeof d.leiaute === "object" ? d.leiaute[amb] : d.leiaute;
  return {
    ...d, leiaute: lei, nacional: chave === "nacional", amb,
    url: String(i.url_base || "").replace(/\/+$/, "") || d.base[amb],
  };
}

function codRetPisCofins(ret) {
  const p = num(ret.pis) > 0, c = num(ret.cofins) > 0, l = num(ret.csll) > 0;
  const tab = { FFF: "0", TTF: "4", TTT: "3", FFT: "8", TFF: "5", FTF: "6", FTT: "7", TFT: "9" };
  return tab[[p, c, l].map((x) => (x ? "T" : "F")).join("")];
}

function idDps(codMun, cnpjCpf, serie, numero) {
  const d = dig(cnpjCpf);
  return `DPS${dig(codMun).padStart(7, "0")}${d.length === 14 ? "2" : "1"}${d.padStart(14, "0")}`
    + `${String(parseInt(dig(serie) || "0", 10)).padStart(5, "0")}${String(parseInt(numero, 10)).padStart(15, "0")}`;
}

function codTrib(cod) {
  const d = dig(cod);
  return [d.slice(0, 6), d.slice(6, 9) || null];
}

/**
 * Monta a DPS (sem assinatura). Igual a nfse_nacional.montar.
 * @param n nota ({servico, tomador, competencia} já como objetos)
 * @param cfg configuração fiscal da empresa
 * @param agora "AAAA-MM-DDTHH:MM:SS-03:00" (padrão: agora - 2 min)
 * @returns {{id: string, xml: string}}
 */
function montar(n, cfg, numero, serie, ambiente, agora, leiaute = "atual") {
  const novo = leiaute === "atual";
  agora = agora || agoraEmissao();
  const hoje = agora.slice(0, 10);
  const s = n.servico || {}, t = n.tomador || {};
  const fz = s.fiscal || {};
  const codMun = dig(cfg.cod_municipio) || "3552205";
  const ident = idDps(codMun, cfg.cnpj, serie, numero);
  const [cTrib, cMun] = codTrib(s.cod_trib_nacional || fz.cod_trib || cfg.nfse_cod_trib_nacional);
  if (cTrib.length !== 6)
    throw new Error("Informe o código de tributação nacional do serviço (ex.: 14.01.01) no modelo da nota.");
  const simples = cfg.crt === "1";
  const regtrib = `<regTrib><opSimpNac>${simples ? "3" : "1"}</opSimpNac>`
    + (simples ? "<regApTribSN>1</regApTribSN>" : "") + "<regEspTrib>0</regEspTrib></regTrib>";
  const prest = "<prest>" + tag("CNPJ", dig(cfg.cnpj)) + tag("IM", dig(cfg.im), false)
    + tag("fone", dig(cfg.telefone), false) + tag("email", cfg.email, false, 80) + regtrib + "</prest>";
  const doc = dig(t.cpf_cnpj);
  let end = "";
  if (truthy(t.logradouro) && dig(t.cod_municipio))
    end = "<end><endNac>" + tag("cMun", dig(t.cod_municipio)) + tag("CEP", dig(t.cep)) + "</endNac>"
      + tag("xLgr", t.logradouro, true, 255) + tag("nro", truthy(t.numero) ? t.numero : "SN", true, 60)
      + tag("xCpl", t.complemento, false, 156) + tag("xBairro", t.bairro, true, 60) + "</end>";
  const toma = "<toma>" + (doc.length === 14 ? tag("CNPJ", doc) : tag("CPF", doc)) + tag("IM", dig(t.im), false)
    + tag("xNome", t.nome, true, 300) + end + tag("fone", dig(t.telefone), false)
    + tag("email", t.email, false, 80) + "</toma>";
  const loc = get(fz, "local_prestacao", "tomador") === "tomador" ? dig(t.cod_municipio) : codMun;
  const nbs = tag("cNBS", dig(fz.nbs), false);
  const serv = "<serv><locPrest>" + tag("cLocPrestacao", loc || codMun) + "</locPrest><cServ>" + tag("cTribNac", cTrib)
    + tag("cTribMun", cMun, false) + (novo ? nbs : "")
    + tag("xDescServ", s.descricao, true, 2000) + (novo ? "" : nbs) + "</cServ></serv>";
  const valor = num(s.valor);
  const retido = s.iss_retido !== null && s.iss_retido !== undefined ? s.iss_retido : fz.iss_retido;
  const aliq = preenchido(s.aliq_iss) ? num(s.aliq_iss) : num(fz.aliq_iss);
  const tribMun = "<tribMun><tribISSQN>1</tribISSQN>" + `<tpRetISSQN>${truthy(retido) ? "2" : "1"}</tpRetISSQN>`
    + (aliq && !simples ? `<pAliq>${fmt(aliq, 2)}</pAliq>` : "") + "</tribMun>";
  let totTrib;
  if (simples) {
    const pSn = num(cfg.nfse_p_tot_trib_sn);
    if (pSn <= 0)
      throw new Error("Simples Nacional: preencha o “% total de tributos do Simples” em Configuração fiscal › NFS-e.");
    totTrib = `<totTrib><pTotTribSN>${fmt(pSn, 2)}</pTotTribSN></totTrib>`;
  } else {
    totTrib = "<totTrib><indTotTrib>0</indTotTrib></totTrib>";
  }
  let tribFed = "";
  if (!simples) {
    const v = calcular(n, cfg, hoje);
    const basePc = pyRound(valor - num(s.desconto), 2);
    const pcVale = aliquotasIbsCbs(cfg, hoje).pis_cofins;
    const [pp, pc] = pcVale ? [num(fz.pis_pct), num(fz.cofins_pct)] : [0, 0];
    const ret = v.retencoes || {};
    if (pp || pc || truthy(ret))
      tribFed = "<tribFed>" + (pcVale ? "<piscofins><CST>01</CST>" + `<vBCPisCofins>${v2(basePc)}</vBCPisCofins>`
        + `<pAliqPis>${fmt(pp, 2)}</pAliqPis><pAliqCofins>${fmt(pc, 2)}</pAliqCofins>`
        + `<vPis>${v2(basePc * pp / 100)}</vPis><vCofins>${v2(basePc * pc / 100)}</vCofins>`
        + `<tpRetPisCofins>${codRetPisCofins(ret)}</tpRetPisCofins></piscofins>` : "")
        + (num(ret.inss) ? `<vRetCP>${v2(ret.inss)}</vRetCP>` : "")
        + (num(ret.irrf) ? `<vRetIRRF>${v2(ret.irrf)}</vRetIRRF>` : "")
        + (num(ret.csll) ? `<vRetCSLL>${v2(ret.csll)}</vRetCSLL>` : "") + "</tribFed>";
  }
  const valores = `<valores><vServPrest><vServ>${v2(valor)}</vServ></vServPrest>`
    + (num(s.desconto) ? `<vDescCondIncond><vDescIncond>${v2(s.desconto)}</vDescIncond></vDescCondIncond>` : "")
    + `<trib>${tribMun}${tribFed}${totTrib}</trib></valores>`;
  let ibscbs = "";
  if (truthy(fz.ibs_cst)) {
    const cst = tag("CST", dig(fz.ibs_cst)) + tag("cClassTrib", dig(fz.cclasstrib));
    const indFinal = doc.length === 14 ? "0" : "1";
    ibscbs = "<IBSCBS>" + (novo ? "" : "<finNFSe>0</finNFSe>") + `<indFinal>${indFinal}</indFinal>`
      + tag("cIndOp", dig(fz.ind_operacao) || "050102") + "<indDest>0</indDest><valores><trib>"
      + (novo ? cst : `<gIBSCBS>${cst}</gIBSCBS>`) + "</trib></valores></IBSCBS>";
  }
  const xml = `<DPS xmlns="${NS}" versao="${VERSAO}"><infDPS Id="${ident}"><tpAmb>${tpAmb(ambiente)}</tpAmb>`
    + `<dhEmi>${agora}</dhEmi><verAplic>Lumeris-ERP</verAplic><serie>${parseInt(dig(serie) || "0", 10)}</serie>`
    + `<nDPS>${parseInt(numero, 10)}</nDPS><dCompet>${String(n.competencia || hoje).slice(0, 10)}</dCompet>`
    + `<tpEmit>1</tpEmit>${novo ? "<finNFSe>0</finNFSe>" : ""}<cLocEmi>${codMun}</cLocEmi>${prest}${toma}${serv}${valores}${ibscbs}</infDPS></DPS>`;
  return { id: ident, xml };
}

/** Pedido de cancelamento (evento e101101), sem assinatura. */
function montarCancelamento(chave, cnpj, motivo, ambiente, agora) {
  const ch = dig(chave);
  const ident = `PRE${ch}101101`;
  const xml = `<pedRegEvento xmlns="${NS}" versao="${VERSAO}"><infPedReg Id="${ident}"><tpAmb>${tpAmb(ambiente)}</tpAmb>`
    + `<verAplic>Lumeris-ERP</verAplic><dhEvento>${agora || agoraEmissao()}</dhEvento>`
    + `<CNPJAutor>${dig(cnpj)}</CNPJAutor><chNFSe>${ch}</chNFSe>`
    + `<e101101><xDesc>Cancelamento de NFS-e</xDesc><cMotivo>1</cMotivo><xMotivo>${Array.from(esc(motivo)).slice(0, 255).join("")}</xMotivo></e101101>`
    + "</infPedReg></pedRegEvento>";
  return { id: ident, xml };
}

// GZip+Base64 sempre com a declaração UTF-8 (E1229 sem ela).
function gz64(texto) {
  let t = String(texto).replace(/^\uFEFF/, "").replace(/^\s*<\?xml[^>]*\?>\s*/, "");
  t = '<?xml version="1.0" encoding="UTF-8"?>' + t;
  return zlib.gzipSync(Buffer.from(t, "utf8")).toString("base64");
}
const deGz64 = (b64) => zlib.gunzipSync(Buffer.from(String(b64), "base64")).toString("utf8");

function campo(d, ...nomes) {
  if (!d || typeof d !== "object" || Array.isArray(d)) return null;
  const low = {};
  for (const [k, v] of Object.entries(d)) low[String(k).toLowerCase()] = v;
  for (const nm of nomes) if (Object.prototype.hasOwnProperty.call(low, nm.toLowerCase())) return low[nm.toLowerCase()];
  return null;
}

function erros(corpo) {
  let d;
  try { d = JSON.parse(corpo); } catch { return String(corpo).slice(0, 400); }
  let lst = campo(d, "erros", "erro", "mensagens") || [];
  if (lst && !Array.isArray(lst) && typeof lst === "object") lst = [lst];
  const partes = (Array.isArray(lst) ? lst : []).filter((e) => e && typeof e === "object")
    .map((e) => `${campo(e, "codigo") || ""} ${campo(e, "descricao", "mensagem") || ""}`.trim());
  return partes.filter(Boolean).join("; ") || String(corpo).slice(0, 400);
}

/** Resposta com a NFS-e (emissão, consulta ou recuperação). */
function autorizada(d, numero, base, notaExtra = "", nacional = true) {
  const chave = String(campo(d, "chaveAcesso", "chave") || "").replace(/^NFS/, "") || null;
  const xmlB64 = campo(d, "nfseXmlGZipB64", "nfseXml");
  let numeroNfse = null, xml = null;
  if (xmlB64) {
    xml = deGz64(xmlB64);
    const m = xml.match(/<nNFSe>(\d+)<\/nNFSe>/);
    numeroNfse = m ? m[1] : null;
  }
  const alertas = campo(d, "alertas") || [];
  return {
    ...base, status: "autorizada", numero: String(numeroNfse || numero), chave, xml,
    link: chave ? (nacional ? `https://www.nfse.gov.br/consultapublica?chave=${chave}`
      : "https://notafiscal.sorocaba.sp.gov.br/notafiscal/paginas/portal/#/") : null,
    retorno: "NFS-e gerada" + (alertas.length ? ` (${alertas.length} alerta(s))` : "") + notaExtra,
  };
}

// ------------------------------------------------------------------ comunicação (mTLS com o A1)
/** Chamada REST com o certificado. tls = opções do https (cert/key em PEM, de fiscal-soap.credencial). Devolve [código, corpo]. */
function restMtls(tls, metodo, url, corpoJson, timeoutMs = 90000) {
  return new Promise((ok, falha) => {
    const u = new URL(url);
    const req = https.request({
      method: metodo, hostname: u.hostname, port: u.port || 443, path: u.pathname + u.search, ...tls,
      headers: corpoJson ? { "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(corpoJson) } : {},
      timeout: timeoutMs,
    }, (res) => {
      const partes = [];
      res.on("data", (c) => partes.push(c));
      res.on("end", () => ok([res.statusCode, Buffer.concat(partes).toString("utf8")]));
    });
    req.on("timeout", () => req.destroy(new Error("Sem resposta do servidor da nota (tempo esgotado).")));
    req.on("error", falha);
    if (corpoJson) req.write(corpoJson);
    req.end();
  });
}

// ------------------------------------------------------------------ fluxos
/**
 * Emite a NFS-e. ctx = {nota, cfg, integ, cred, assinar(xml, tag, alg), rest(m,u,c),
 * reservarNumero() -> [numero, serie], guardarTentativa(obj|null), agora?}
 */
async function emitir(ctx) {
  const { nota: n, cfg, integ } = ctx;
  const dest = destino(integ);
  let [numero, serie] = await ctx.reservarNumero();
  const sMod = dig(((n.servico || {}).fiscal || {}).serie);
  if (sMod && parseInt(sMod, 10) < 50000) serie = sMod;
  const minimo = dest.serie_min || 1;
  const sn = parseInt(dig(serie) || "0", 10);
  if (!(minimo <= sn && sn < 50000)) serie = String(minimo);
  const rec = await recuperar(ctx);
  if (rec) return rec;
  const { id, xml } = montar(n, cfg, numero, serie, dest.amb, ctx.agora, dest.leiaute);
  const assinado = ctx.assinar(xml, "infDPS", dest.alg || "sha256");
  const corpo = JSON.stringify({ dpsXmlGZipB64: gz64(assinado) });
  await ctx.guardarTentativa({ dps: id, numero });
  const [codigo, resp] = await ctx.rest("POST", `${dest.url}/nfse`, corpo);
  await ctx.guardarTentativa(null);
  const base = { data_emissao: new Date().toISOString().slice(0, 10), retorno: `DPS ${id}`, dps_assinada: assinado };
  if (codigo !== 200 && codigo !== 201) return { ...base, status: "rejeitada", retorno: `HTTP ${codigo}: ${erros(resp)}` };
  return autorizada(JSON.parse(resp), numero, base, "", dest.nacional);
}

/** Envio anterior sem resposta: pergunta pela DPS antes de mandar de novo. */
async function recuperar(ctx) {
  const t = ((ctx.nota.servico || {}).tentativa) || null;
  if (!t || !t.dps) return null;
  const dest = destino(ctx.integ);
  let [codigo, resp] = await ctx.rest("GET", dest.url + dest.dps.replace("{id}", t.dps), null);
  if (codigo === 404) { await ctx.guardarTentativa(null); return null; }
  if (codigo !== 200)
    throw new Error(`Não consegui conferir no(a) ${dest.nome} se a nota anterior saiu (HTTP ${codigo}). Tente de novo `
      + "em alguns minutos — não emita pelo site enquanto isso.");
  const chave = String(campo(JSON.parse(resp), "chaveAcesso", "chave") || "").replace(/^NFS/, "");
  [codigo, resp] = await ctx.rest("GET", `${dest.url}/nfse/${chave}`, null);
  if (codigo !== 200)
    throw new Error(`A NFS-e saiu (chave ${chave}), mas não consegui baixar o XML agora (HTTP ${codigo}). Clique em `
      + "“Consultar situação” de novo em alguns minutos.");
  await ctx.guardarTentativa(null);
  return autorizada(JSON.parse(resp), t.numero, { data_emissao: new Date().toISOString().slice(0, 10) },
    " (recuperada: o envio anterior ficou sem resposta)", dest.nacional);
}

async function consultar(ctx) {
  const dest = destino(ctx.integ);
  const [codigo, resp] = await ctx.rest("GET", `${dest.url}/nfse/${dig(ctx.nota.chave)}`, null);
  return { http: codigo, ok: codigo === 200, retorno: codigo === 200 ? "NFS-e encontrada" : erros(resp) };
}

async function cancelar(ctx, motivo) {
  const dest = destino(ctx.integ);
  const ch = dig(ctx.nota.chave);
  if (!ch) throw new Error("Esta NFS-e não tem chave de acesso: cancele no site onde ela foi emitida e registre o cancelamento.");
  const { xml } = montarCancelamento(ch, ctx.cfg.cnpj, motivo, dest.amb, ctx.agora);
  const assinado = ctx.assinar(xml, "infPedReg", dest.alg || "sha256");
  const [codigo, resp] = await ctx.rest("POST", `${dest.url}/nfse/${ch}/eventos`,
    JSON.stringify({ pedidoRegistroEventoXmlGZipB64: gz64(assinado) }));
  if (codigo !== 200 && codigo !== 201)
    throw new Error(`O(A) ${dest.nome} não cancelou: HTTP ${codigo}: ${erros(resp)}. Se a mensagem pedir o aceite do `
      + "tomador, peça ao cliente que aceite o cancelamento no portal da nota e tente de novo.");
  let eventoXml = "";
  try {
    const b64 = campo(JSON.parse(resp), "eventoXmlGZipB64", "eventoXml");
    eventoXml = b64 ? deGz64(b64) : "";
  } catch { /* resposta sem o XML do evento */ }
  if (eventoXml && !eventoXml.includes("<e101101>")) {
    const tipo = (eventoXml.match(/<(e\d{6})>/) || [null, "?"])[1];
    throw new Error(`O(A) ${dest.nome} registrou o evento ${tipo}, que NÃO é o cancelamento: a nota continua valendo. `
      + "Provavelmente o cancelamento depende de aceite do tomador ou de análise da prefeitura — acompanhe no portal da nota.");
  }
  return { ok: true, evento_xml: eventoXml || null };
}

module.exports = {
  NS, VERSAO, DESTINOS, destino, idDps, codTrib, codRetPisCofins, montar, montarCancelamento,
  gz64, deGz64, campo, erros, autorizada, restMtls, emitir, recuperar, consultar, cancelar,
  esc, tag, fmt, v2, dig, isoLocal,
};
