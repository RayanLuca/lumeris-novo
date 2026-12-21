"use strict";
// Comunicação com a SEFAZ (SOAP 1.2 + mTLS com o A1) — porte do sefaz.py e
// do sefaz_cliente.ps1 do Financeiro do notebook: mesmos endereços, mesmas
// ações, mesmos envelopes; a assinatura é a de fiscal-dsig.js (igual byte a
// byte à do .NET do notebook).
// Só é chamado por fiscal.js quando a empresa tem "Emitir por este sistema"
// ligado (emissão) ou a integração de recebimento da SEFAZ ativa.
const https = require("https");
const zlib = require("zlib");
const A1 = require("./fiscal-a1");
const DSIG = require("./fiscal-dsig");

const NS = "http://www.portalfiscal.inf.br/nfe";
const UF_SP = "35";
const URL_SEFAZ = {
  dist: { producao: "https://www1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx",
    homologacao: "https://hom1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx" },
  evento: { producao: "https://www.nfe.fazenda.gov.br/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx",
    homologacao: "https://hom1.nfe.fazenda.gov.br/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx" },
  status_sp: { producao: "https://nfe.fazenda.sp.gov.br/ws/nfestatusservico4.asmx",
    homologacao: "https://homologacao.nfe.fazenda.sp.gov.br/ws/nfestatusservico4.asmx" },
  autorizacao: { producao: "https://nfe.fazenda.sp.gov.br/ws/nfeautorizacao4.asmx",
    homologacao: "https://homologacao.nfe.fazenda.sp.gov.br/ws/nfeautorizacao4.asmx" },
  ret_autorizacao: { producao: "https://nfe.fazenda.sp.gov.br/ws/nferetautorizacao4.asmx",
    homologacao: "https://homologacao.nfe.fazenda.sp.gov.br/ws/nferetautorizacao4.asmx" },
  consulta: { producao: "https://nfe.fazenda.sp.gov.br/ws/nfeconsultaprotocolo4.asmx",
    homologacao: "https://homologacao.nfe.fazenda.sp.gov.br/ws/nfeconsultaprotocolo4.asmx" },
  evento_sp: { producao: "https://nfe.fazenda.sp.gov.br/ws/nferecepcaoevento4.asmx",
    homologacao: "https://homologacao.nfe.fazenda.sp.gov.br/ws/nferecepcaoevento4.asmx" },
  inutilizacao: { producao: "https://nfe.fazenda.sp.gov.br/ws/nfeinutilizacao4.asmx",
    homologacao: "https://homologacao.nfe.fazenda.sp.gov.br/ws/nfeinutilizacao4.asmx" },
  // contingência SVC-AN (tpEmis 6): só autorização, recibo e consulta
  autorizacao_svc: { producao: "https://www.svc.fazenda.gov.br/NFeAutorizacao4/NFeAutorizacao4.asmx",
    homologacao: "https://hom.svc.fazenda.gov.br/NFeAutorizacao4/NFeAutorizacao4.asmx" },
  ret_autorizacao_svc: { producao: "https://www.svc.fazenda.gov.br/NFeRetAutorizacao4/NFeRetAutorizacao4.asmx",
    homologacao: "https://hom.svc.fazenda.gov.br/NFeRetAutorizacao4/NFeRetAutorizacao4.asmx" },
  consulta_svc: { producao: "https://www.svc.fazenda.gov.br/NFeConsultaProtocolo4/NFeConsultaProtocolo4.asmx",
    homologacao: "https://hom.svc.fazenda.gov.br/NFeConsultaProtocolo4/NFeConsultaProtocolo4.asmx" },
};
const W = "http://www.portalfiscal.inf.br/nfe/wsdl/";
const ACTION = {
  dist: `${W}NFeDistribuicaoDFe/nfeDistDFeInteresse`,
  evento: `${W}NFeRecepcaoEvento4/nfeRecepcaoEvento`,
  status_sp: `${W}NFeStatusServico4/nfeStatusServicoNF`,
  autorizacao: `${W}NFeAutorizacao4/nfeAutorizacaoLote`,
  ret_autorizacao: `${W}NFeRetAutorizacao4/nfeRetAutorizacaoLote`,
  consulta: `${W}NFeConsultaProtocolo4/nfeConsultaNF`,
  evento_sp: `${W}NFeRecepcaoEvento4/nfeRecepcaoEvento`,
  inutilizacao: `${W}NFeInutilizacao4/nfeInutilizacaoNF`,
};
for (const k of ["autorizacao", "ret_autorizacao", "consulta"]) ACTION[`${k}_svc`] = ACTION[k];
const SOAP_INI = '<soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope"><soap12:Body>';
const SOAP_FIM = "</soap12:Body></soap12:Envelope>";
const ENVELOPE = {
  dist: `${SOAP_INI}<nfeDistDFeInteresse xmlns="${W}NFeDistribuicaoDFe"><nfeDadosMsg>@@DOC@@</nfeDadosMsg></nfeDistDFeInteresse>${SOAP_FIM}`,
  evento: `${SOAP_INI}<nfeDadosMsg xmlns="${W}NFeRecepcaoEvento4">@@DOC@@</nfeDadosMsg>${SOAP_FIM}`,
  status_sp: `${SOAP_INI}<nfeDadosMsg xmlns="${W}NFeStatusServico4">@@DOC@@</nfeDadosMsg>${SOAP_FIM}`,
};
for (const [k, w] of [["autorizacao", "NFeAutorizacao4"], ["ret_autorizacao", "NFeRetAutorizacao4"],
  ["consulta", "NFeConsultaProtocolo4"], ["evento_sp", "NFeRecepcaoEvento4"], ["inutilizacao", "NFeInutilizacao4"],
  ["autorizacao_svc", "NFeAutorizacao4"], ["ret_autorizacao_svc", "NFeRetAutorizacao4"], ["consulta_svc", "NFeConsultaProtocolo4"]])
  ENVELOPE[k] = `${SOAP_INI}<nfeDadosMsg xmlns="${W}${w}">@@DOC@@</nfeDadosMsg>${SOAP_FIM}`;
const EVENTOS = {
  ciencia: ["210210", "Ciencia da Operacao"], confirmada: ["210200", "Confirmacao da Operacao"],
  desconhecida: ["210220", "Desconhecimento da Operacao"], nao_realizada: ["210240", "Operacao nao Realizada"],
};

// ------------------------------------------------------------------ credencial
/** {pfx, senha} decifrados -> {tls: opções do https, assinatura: {chavePem, certPem}} */
function credencial(certificado) {
  const lido = A1.lerCertificadoA1(certificado.pfx, certificado.senha);
  if (lido.vencido) throw new Error(`O certificado A1 está vencido (validade até ${lido.valido_ate}): renove e envie o novo.`);
  const tls = { cert: lido.certificadoPem, key: lido.chavePem, minVersion: "TLSv1.2", maxVersion: "TLSv1.2" };
  if (lido.cadeiaPem && lido.cadeiaPem.length) tls.ca = lido.cadeiaPem;
  return { tls, assinatura: { chavePem: lido.chavePem, certPem: lido.certificadoPem }, cnpj: lido.cnpj || null };
}

function post(tls, url, corpo, cabecalhos, timeoutMs = 90000) {
  return new Promise((ok, falha) => {
    const u = new URL(url);
    const req = https.request({
      method: "POST", hostname: u.hostname, port: u.port || 443, path: u.pathname + u.search, ...tls,
      headers: { ...cabecalhos, "Content-Length": Buffer.byteLength(corpo) }, timeout: timeoutMs,
    }, (res) => {
      const partes = [];
      res.on("data", (c) => partes.push(c));
      res.on("end", () => ok([res.statusCode, Buffer.concat(partes).toString("utf8")]));
    });
    req.on("timeout", () => req.destroy(new Error("tempo esgotado")));
    req.on("error", falha);
    req.write(corpo);
    req.end();
  });
}

/**
 * Assina (se pedido) e envia o documento. Devolve {resp, assinado}.
 * opcoes.executar(servico, ambiente, documento, assinar) simula nos testes.
 */
async function chamar(cred, servico, ambiente, documento, assinar, opcoes = {}) {
  if (opcoes.executar) return { resp: await opcoes.executar(servico, ambiente, documento, assinar), assinado: documento };
  const assinado = assinar ? DSIG.assinar(documento, assinar, cred.assinatura, opcoes.alg || "sha1") : DSIG.escrever(DSIG.ler(documento));
  const envelope = ENVELOPE[servico].replace("@@DOC@@", assinado);
  let codigo, corpo;
  try {
    [codigo, corpo] = await post(cred.tls, URL_SEFAZ[servico][ambiente], envelope,
      { "Content-Type": `application/soap+xml; charset=utf-8; action="${ACTION[servico]}"` });
  } catch (e) {
    throw new Error(`A SEFAZ não respondeu (${e.message}). Nada foi autorizado nesta tentativa; use “Consultar situação” antes de reenviar.`);
  }
  if (codigo >= 400 && !/<(?:\w+:)?cStat>/.test(corpo))
    throw new Error(`A SEFAZ respondeu HTTP ${codigo} sem resultado. Tente de novo mais tarde.`);
  return { resp: corpo, assinado };
}

// ------------------------------------------------------------------ leitura das respostas
/** Página de erro HTML no lugar do XML: a SEFAZ está fora do ar. */
function semNs(texto) {
  const t = String(texto || "");
  const ini = t.trimStart().slice(0, 200).toLowerCase();
  if (ini.startsWith("<!doctype html") || ini.startsWith("<html")) {
    const tit = t.match(/<title>([\s\S]*?)<\/title>/i);
    throw new Error(`A SEFAZ não respondeu com XML (${tit ? tit[1].trim() : "página de erro"}): o serviço dela parece fora do ar. `
      + "Nada foi autorizado; tente de novo mais tarde.");
  }
  if (/<!DOCTYPE|<!ENTITY/i.test(t)) throw new Error("Resposta da SEFAZ com DOCTYPE/entidades: recusada.");
  return t;
}
const reEl = (nome, flags = "") => new RegExp(`<(?:[\\w.-]+:)?${nome}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w.-]+:)?${nome}>`, flags);
const desesc = (t) => t.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
/** Conteúdo (XML interno) do primeiro elemento `nome`, ou null. */
function bloco(xml, nome) {
  const m = String(xml || "").match(reEl(nome));
  return m ? m[1] : null;
}
/** Texto do primeiro elemento `nome` (como findtext do Python), ou null. */
function texto(xml, nome) {
  const b = bloco(xml, nome);
  return b === null ? null : desesc(b.replace(/<[^>]+>/g, ""));
}
/** Todos os blocos `nome` (com atributos): [{attrs, inner}] */
function blocos(xml, nome) {
  const re = new RegExp(`<(?:[\\w.-]+:)?${nome}(\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w.-]+:)?${nome}>`, "g");
  const out = [];
  let m;
  while ((m = re.exec(String(xml || ""))) !== null) out.push({ attrs: m[1] || "", inner: m[2] });
  return out;
}
function lerProt(xml) {
  const inf = bloco(xml, "infProt");
  if (inf === null) return null;
  return { cStat: texto(inf, "cStat"), xMotivo: texto(inf, "xMotivo"), nProt: texto(inf, "nProt"),
    chNFe: texto(inf, "chNFe"), dhRecbto: texto(inf, "dhRecbto") };
}
const abrirDocZip = (b64) => zlib.gunzipSync(Buffer.from(String(b64).trim(), "base64")).toString("utf8");

// ------------------------------------------------------------------ distribuição e manifestação
const tpAmb = (ambiente) => (ambiente === "producao" ? "1" : "2");
function docDistribuicao(ambiente, cnpj, ultNsu) {
  return `<distDFeInt xmlns="${NS}" versao="1.01"><tpAmb>${tpAmb(ambiente)}</tpAmb><cUFAutor>${UF_SP}</cUFAutor><CNPJ>${cnpj}</CNPJ>`
    + `<distNSU><ultNSU>${String(parseInt(ultNsu || "0", 10)).padStart(15, "0")}</ultNSU></distNSU></distDFeInt>`;
}
/** Lê um lote da distribuição: {cStat, xMotivo, ultNSU, maxNSU, docs: [{schema, xml}]} */
function lerDistribuicao(resp) {
  const ret = bloco(semNs(resp), "retDistDFeInt");
  if (ret === null) throw new Error("Resposta inesperada da SEFAZ na distribuição.");
  const docs = blocos(ret, "docZip").map((d) => ({
    schema: (d.attrs.match(/schema="([^"]*)"/) || [null, ""])[1], xml: abrirDocZip(d.inner),
  }));
  return { cStat: texto(ret, "cStat"), xMotivo: texto(ret, "xMotivo"), ultNSU: texto(ret, "ultNSU"), maxNSU: texto(ret, "maxNSU"), docs };
}
const escSimples = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
function docManifestacao(tipo, chave, cnpj, ambiente, justificativa, agoraIso, idLote) {
  const [tp, desc] = EVENTOS[tipo];
  const just = tipo === "nao_realizada" ? `<xJust>${escSimples(Array.from(String(justificativa || "").trim()).slice(0, 255).join(""))}</xJust>` : "";
  return `<envEvento xmlns="${NS}" versao="1.00"><idLote>${idLote}</idLote><evento versao="1.00">`
    + `<infEvento Id="ID${tp}${chave}01"><cOrgao>91</cOrgao><tpAmb>${tpAmb(ambiente)}</tpAmb><CNPJ>${cnpj}</CNPJ><chNFe>${chave}</chNFe>`
    + `<dhEvento>${agoraIso}</dhEvento><tpEvento>${tp}</tpEvento><nSeqEvento>1</nSeqEvento><verEvento>1.00</verEvento>`
    + `<detEvento versao="1.00"><descEvento>${desc}</descEvento>${just}</detEvento></infEvento></evento></envEvento>`;
}
function lerRetornoEvento(resp) {
  const t = semNs(resp);
  const ret = bloco(t, "retEvento"), lote = bloco(t, "retEnvEvento");
  return {
    cStat: (ret !== null ? texto(ret, "cStat") : null) || (lote !== null ? texto(lote, "cStat") : null),
    xMotivo: (ret !== null ? texto(ret, "xMotivo") : null) || (lote !== null ? texto(lote, "xMotivo") : "") || "",
    nProt: ret !== null ? texto(ret, "nProt") : null,
  };
}

module.exports = {
  NS, UF_SP, URL_SEFAZ, ACTION, ENVELOPE, EVENTOS, credencial, chamar, post, semNs, bloco, texto, blocos, lerProt,
  abrirDocZip, docDistribuicao, lerDistribuicao, docManifestacao, lerRetornoEvento, tpAmb,
};
