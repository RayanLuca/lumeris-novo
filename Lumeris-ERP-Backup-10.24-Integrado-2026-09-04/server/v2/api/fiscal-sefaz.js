"use strict";
// Fase 2 — Cliente SEFAZ (NF-e) e NFS-e em HOMOLOGAÇÃO, com mTLS do A1.
//
// O que existe aqui (e o que não existe):
// - Status do serviço NF-e (NFeStatusServico4, autorizador SP — as
//   empresas são de Sorocaba/SP) e Distribuição DF-e (Ambiente Nacional,
//   distDFeInt por NSU), com SOAP mínimo e parse de cStat/xMotivo/NSU.
// - Consulta de situação da NF-e por chave (NFeConsultaProtocolo4).
// - NFS-e: fiscal-regras.js prevê dois provedores com certificado —
//   'sorocaba' (municipal) e 'nacional' (Sefin/ADN) — mas NÃO define
//   URL nem layout de nenhum dos dois. Sem inventar prefeitura: o
//   cliente exige a URL de homologação configurada na integração
//   (url_base) e faz a chamada mTLS a ela (teste de alcance com o
//   certificado); a semântica do serviço (DPS/RPS, consulta) só entra
//   quando o layout do provedor for confirmado. LIMITE documentado.
// - EMISSÃO continua bloqueada: flag FISCAL_EMISSAO_ATIVA (env, padrão
//   desligada). Desligada, emitir* lança erro claro. Ligada, também
//   lança — a emissão (autorização/cancelamento) não foi implementada
//   nem validada nesta fase; a flag é a trava, não o interruptor de um
//   emissor pronto. Status/distribuição/consulta só rodam em ambiente
//   'homologacao' com certificado válido (quem chama confere a validade;
//   aqui recusamos ambiente de produção nesta fase).
// - Transporte HTTP injetável (opcoes.transporte) p/ teste com mock:
//   nenhum teste faz rede. O transporte padrão é https com Agent mTLS.
//
// mTLS: o Agent é montado a partir do .pfx decifrado em memória + senha
// decifrada, convertidos para PEM (cert/chave/cadeia) via fiscal-a1.
// Motivo: A1 ICP-Brasil costuma vir com criptografia legada (RC2/3DES)
// que o OpenSSL 3 do Node recusa ao ler pfx direto no TLS; o node-forge
// lê o arquivo e o PEM equivalente entra no Agent sem esse problema.
// Nada é gravado em disco.
const https = require("https");
const { ApiError } = require("../core/auth-util");
const A1 = require("./fiscal-a1");

const erro = (msg, status) => new ApiError(msg, status || 400);

// Endpoints de HOMOLOGAÇÃO (constantes; url_base da integração sobrescreve).
// Não foram exercitados contra a SEFAZ real nesta fase (sem certificado
// real nem autorização de chamada) — conferir na primeira homologação.
const ENDPOINTS_HOMOLOGACAO = {
  statusServico: "https://homologacao.nfe.fazenda.sp.gov.br/ws/nfestatusservico4.asmx",
  consultaProtocolo: "https://homologacao.nfe.fazenda.sp.gov.br/ws/nfeconsultaprotocolo4.asmx",
  distribuicaoDfe: "https://homologacao.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx",
};
const SOAP_ACTIONS = {
  statusServico: "http://www.portalfiscal.inf.br/nfe/wsdl/NFeStatusServico4/nfeStatusServicoNF",
  consultaProtocolo: "http://www.portalfiscal.inf.br/nfe/wsdl/NFeConsultaProtocolo4/nfeConsultaNF",
  distribuicaoDfe: "http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe/nfeDistDFeInteresse",
};
const CUF = {
  RO: 11, AC: 12, AM: 13, RR: 14, PA: 15, AP: 16, TO: 17, MA: 21, PI: 22, CE: 23,
  RN: 24, PB: 25, PE: 26, AL: 27, SE: 28, BA: 29, MG: 31, ES: 32, RJ: 33, SP: 35,
  PR: 41, SC: 42, RS: 43, MS: 50, MT: 51, GO: 52, DF: 53,
};
const TP_AMB_HOMOLOGACAO = 2;

// ------------------------------------------------------------------ flag de emissão
function emissaoAtiva(env) {
  const v = String((env || process.env).FISCAL_EMISSAO_ATIVA || "").trim().toLowerCase();
  return ["1", "true", "sim", "on"].includes(v);
}
function garantirEmissaoAtiva(env) {
  if (!emissaoAtiva(env))
    throw erro("Emissão automática desligada (FISCAL_EMISSAO_ATIVA não está ligada no servidor): " +
      "a nota ficou como estava. Emita no site e use “Registrar emitida”.");
}
function emitirBloqueado(tipo, env) {
  garantirEmissaoAtiva(env);
  throw erro(`A emissão automática de ${tipo} ainda não foi implementada/validada nesta fase ` +
    "(só status, consulta e distribuição em homologação): a nota ficou como estava. " +
    "Emita no site e use “Registrar emitida”.");
}
const emitirNfe = (env) => emitirBloqueado("NF-e", env);
const emitirNfse = (env) => emitirBloqueado("NFS-e", env);

// ------------------------------------------------------------------ mTLS
// certificado = { pfx: Buffer, senha } já decifrados em memória.
function montarOpcoesMtls(certificado) {
  if (!certificado || !certificado.pfx || !certificado.senha)
    throw erro("Sem certificado A1 guardado para a chamada com mTLS (envie o .pfx/.p12 em Configuração fiscal).");
  const lido = A1.lerCertificadoA1(certificado.pfx, certificado.senha);
  if (lido.vencido)
    throw erro(`O certificado A1 está vencido (validade até ${lido.valido_ate}): renove antes de usar a integração.`);
  const opcoes = { cert: lido.certificadoPem, key: lido.chavePem, minVersion: "TLSv1.2" };
  if (lido.cadeiaPem.length) opcoes.ca = lido.cadeiaPem;
  return opcoes;
}
function criarAgenteMtls(certificado) {
  return new https.Agent({ ...montarOpcoesMtls(certificado), keepAlive: false });
}

// Transporte padrão: POST SOAP com o Agent mTLS. Injetável nos testes.
function transportePadrao({ url, soapAction, corpo, agente, metodo }) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = https.request({
      hostname: u.hostname, port: u.port || 443, path: u.pathname + u.search,
      method: metodo || "POST", agent: agente, timeout: 30000,
      headers: {
        "Content-Type": "application/soap+xml; charset=utf-8" +
          (soapAction ? `; action="${soapAction}"` : ""),
        "Content-Length": Buffer.byteLength(corpo || ""),
      },
    }, (res) => {
      const partes = [];
      res.on("data", (c) => partes.push(c));
      res.on("end", () => resolve({ status: res.statusCode, corpo: Buffer.concat(partes).toString("utf8") }));
    });
    req.on("timeout", () => req.destroy(new Error("tempo esgotado")));
    req.on("error", reject);
    if (corpo) req.write(corpo);
    req.end();
  });
}

function exigirHomologacao(ambiente) {
  if (ambiente !== "homologacao")
    throw erro("Nesta fase a integração SEFAZ/NFS-e só roda em homologação " +
      `(ambiente configurado: ${ambiente || "não definido"}). Produção continua manual.`);
}
async function chamarSoap(opcoes, servico, corpoSoap) {
  exigirHomologacao(opcoes.ambiente || "homologacao");
  const url = opcoes.urlBase || ENDPOINTS_HOMOLOGACAO[servico];
  const transporte = opcoes.transporte || transportePadrao;
  const agente = opcoes.agente || criarAgenteMtls(opcoes.certificado);
  let r;
  try {
    r = await transporte({ url, soapAction: SOAP_ACTIONS[servico], corpo: corpoSoap, agente, metodo: "POST" });
  } catch (e) {
    throw erro(`Falha na chamada à SEFAZ (homologação): ${e.message}. Confira certificado, rede e endpoint.`, 502);
  }
  if (!r || typeof r.corpo !== "string" || r.corpo.trim() === "")
    throw erro("A SEFAZ (homologação) não devolveu resposta legível.", 502);
  if (r.status && r.status >= 400 && !/<cStat>/.test(r.corpo))
    throw erro(`A SEFAZ (homologação) respondeu HTTP ${r.status} sem cStat.`, 502);
  return parseRespostaSefaz(r.corpo);
}

// ------------------------------------------------------------------ SOAP/parse
const envelope = (acao, dadosXml) =>
  `<?xml version="1.0" encoding="utf-8"?>` +
  `<soap12:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" ` +
  `xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soap12="http://www.w3.org/2003/05/soap-envelope">` +
  `<soap12:Body><nfeDadosMsg xmlns="${acao.replace(/\/[^/]+$/, "")}">${dadosXml}</nfeDadosMsg></soap12:Body></soap12:Envelope>`;

function montarSoapStatusServico({ uf } = {}) {
  const cuf = CUF[String(uf || "SP").toUpperCase()] || 35;
  const dados = `<consStatServ xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">` +
    `<tpAmb>${TP_AMB_HOMOLOGACAO}</tpAmb><cUF>${cuf}</cUF><xServ>STATUS</xServ></consStatServ>`;
  return envelope(SOAP_ACTIONS.statusServico, dados);
}
function montarSoapConsultaProtocolo({ chave } = {}) {
  const ch = String(chave || "").replace(/\D/g, "");
  if (ch.length !== 44) throw erro("Chave de acesso da NF-e deve ter 44 dígitos para consultar.");
  const dados = `<consSitNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">` +
    `<tpAmb>${TP_AMB_HOMOLOGACAO}</tpAmb><xServ>CONSULTAR</xServ><chNFe>${ch}</chNFe></consSitNFe>`;
  return envelope(SOAP_ACTIONS.consultaProtocolo, dados);
}
function montarSoapDistribuicaoDfe({ cnpj, ultNsu, uf } = {}) {
  const doc = String(cnpj || "").replace(/\D/g, "");
  if (doc.length !== 14) throw erro("CNPJ da empresa é necessário para a Distribuição DF-e.");
  const nsu = String(ultNsu === undefined || ultNsu === null ? "0" : ultNsu).replace(/\D/g, "") || "0";
  const cuf = CUF[String(uf || "SP").toUpperCase()] || 35;
  const dados = `<distDFeInt xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01">` +
    `<tpAmb>${TP_AMB_HOMOLOGACAO}</tpAmb><cUFAutor>${cuf}</cUFAutor><CNPJ>${doc}</CNPJ>` +
    `<distNSU><ultNSU>${nsu.padStart(15, "0")}</ultNSU></distNSU></distDFeInt>`;
  return envelope(SOAP_ACTIONS.distribuicaoDfe, dados);
}
const desescapar = (t) => String(t || "")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
  .replace(/&apos;/g, "'").replace(/&amp;/g, "&").trim();
function tag(xml, nome) {
  const m = String(xml).match(new RegExp(`<(?:[\\w.-]+:)?${nome}[^>]*>([\\s\\S]*?)</(?:[\\w.-]+:)?${nome}>`));
  return m ? desescapar(m[1]) : null;
}
// Parse mínimo da resposta (retConsStatServ / retConsSitNFe / retDistDFeInt).
function parseRespostaSefaz(xml) {
  const texto = String(xml || "");
  const documentos = [];
  for (const m of texto.matchAll(/<docZip\b([^>]*)>([\s\S]*?)<\/docZip>/g)) {
    const attrs = m[1];
    const pega = (n) => {
      const a = attrs.match(new RegExp(`${n}="([^"]*)"`));
      return a ? a[1] : null;
    };
    documentos.push({ nsu: pega("NSU"), schema: pega("schema"), conteudoB64: m[2].trim() });
  }
  return {
    cStat: tag(texto, "cStat"),
    xMotivo: tag(texto, "xMotivo"),
    tpAmb: tag(texto, "tpAmb"),
    dhRecbto: tag(texto, "dhRecbto"),
    ultNSU: tag(texto, "ultNSU"),
    maxNSU: tag(texto, "maxNSU"),
    documentos,
  };
}

// ------------------------------------------------------------------ operações (homologação)
async function statusServicoNfe(opcoes) {
  const r = await chamarSoap(opcoes || {}, "statusServico", montarSoapStatusServico(opcoes || {}));
  return { ...r, ok: r.cStat === "107", ambiente: "homologacao" };
}
async function consultarNfe(opcoes) {
  const r = await chamarSoap(opcoes || {}, "consultaProtocolo", montarSoapConsultaProtocolo(opcoes || {}));
  return { ...r, ok: r.cStat === "100", ambiente: "homologacao" };
}
async function distribuicaoDfe(opcoes) {
  const r = await chamarSoap(opcoes || {}, "distribuicaoDfe", montarSoapDistribuicaoDfe(opcoes || {}));
  // 138 = documentos localizados; 137 = nenhum documento novo.
  return { ...r, ok: ["137", "138"].includes(r.cStat), ambiente: "homologacao" };
}

// NFS-e (provedores 'sorocaba' municipal e 'nacional' de fiscal-regras.js):
// sem URL/layout definidos no código, exigimos url_base de homologação
// configurada e fazemos a chamada mTLS a ela. Não é emissão nem consulta
// de NFS-e — é o teste de alcance com o certificado, até o layout do
// provedor ser confirmado e implementado.
async function testarNfseHomologacao(opcoes) {
  const o = opcoes || {};
  exigirHomologacao(o.ambiente || "homologacao");
  if (!["sorocaba", "nacional"].includes(o.provedor))
    throw erro("Provedor de NFS-e sem cliente nesta fase (só 'sorocaba' municipal e 'nacional' com certificado).");
  if (!o.urlBase)
    throw erro("URL de homologação da NFS-e não configurada na integração (url_base): " +
      "o sistema não define endpoint de prefeitura/Sefin por conta própria. " +
      "Configure a URL de homologação do provedor para testar com o certificado.");
  const transporte = o.transporte || transportePadrao;
  const agente = o.agente || criarAgenteMtls(o.certificado);
  let r;
  try {
    r = await transporte({ url: o.urlBase, soapAction: null, corpo: "", agente, metodo: "GET" });
  } catch (e) {
    throw erro(`Falha na chamada à NFS-e (homologação, ${o.provedor}): ${e.message}.`, 502);
  }
  return {
    ok: Boolean(r && r.status && r.status < 500),
    statusHttp: r ? r.status : null,
    provedor: o.provedor, ambiente: "homologacao",
    motivo: "Alcance mTLS à URL de homologação configurada conferido; " +
      "emissão/consulta de NFS-e ainda não implementadas (layout do provedor a confirmar).",
  };
}

module.exports = {
  ENDPOINTS_HOMOLOGACAO, SOAP_ACTIONS, CUF,
  emissaoAtiva, garantirEmissaoAtiva, emitirNfe, emitirNfse,
  montarOpcoesMtls, criarAgenteMtls, transportePadrao,
  montarSoapStatusServico, montarSoapConsultaProtocolo, montarSoapDistribuicaoDfe,
  parseRespostaSefaz, statusServicoNfe, consultarNfe, distribuicaoDfe,
  testarNfseHomologacao,
};
