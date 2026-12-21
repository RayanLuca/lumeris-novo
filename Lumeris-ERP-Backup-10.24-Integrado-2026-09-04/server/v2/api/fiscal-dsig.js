"use strict";
// Assinatura XMLDSig das notas (NF-e, NFS-e Nacional, NFS-e Sorocaba e
// eventos), igual à do Financeiro do notebook (sefaz_cliente.ps1, .NET
// SignedXml) — conferida byte a byte com o .NET (server/tests-v3/
// fiscal-dsig.test.js usa o resultado do .NET guardado como referência).
//
// Como o .NET faz e aqui se repete:
// - o documento é lido sem os espaços entre tags (PreserveWhitespace=false);
// - cada elemento com o nome pedido (ex.: infDPS, infNFe, infEvento) é
//   assinado pela referência "#Id", com as transformações enveloped +
//   C14N 1.0 (inclusiva, sem comentários), digest SHA-1 (NF-e/eventos/
//   Sorocaba) ou SHA-256 (NFS-e Nacional);
// - a <Signature> entra como último filho do pai do elemento assinado;
// - o resultado é o OuterXml do documento (sem declaração XML), com o
//   mesmo jeito de escrever do .NET (elementos vazios criados pela
//   assinatura saem como <X ... />, texto escapa & < >, atributo escapa
//   & < > ").
// A chave e o certificado chegam em PEM (fiscal-a1 converte o .pfx em
// memória); nada vai para disco.
const crypto = require("crypto");

const NS_DSIG = "http://www.w3.org/2000/09/xmldsig#";
const C14N = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315";
const ENVELOPED = "http://www.w3.org/2000/09/xmldsig#enveloped-signature";
const ALG = {
  sha1: { assinatura: "http://www.w3.org/2000/09/xmldsig#rsa-sha1", digest: "http://www.w3.org/2000/09/xmldsig#sha1", hash: "sha1" },
  sha256: { assinatura: "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256", digest: "http://www.w3.org/2001/04/xmlenc#sha256", hash: "sha256" },
};

// ------------------------------------------------------------------ leitura
// Nó elemento: {nome, attrs: [[nome, valor]], filhos: [nó | {texto}], vazio}
// `vazio` = escrito como <x/> na origem (o .NET guarda isso e reescreve igual).
function desescapar(t) {
  return t.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (m, e) => {
    if (e === "amp") return "&";
    if (e === "lt") return "<";
    if (e === "gt") return ">";
    if (e === "quot") return '"';
    if (e === "apos") return "'";
    const cp = e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return String.fromCodePoint(cp);
  });
}

function ler(xml) {
  const texto = String(xml).replace(/^\uFEFF/, "");
  if (/<!DOCTYPE|<!ENTITY/i.test(texto)) throw new Error("XML com DOCTYPE/entidades não é aceito.");
  const raiz = { nome: "#doc", attrs: [], filhos: [] };
  const pilha = [raiz];
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<\/([^\s>]+)\s*>|<([^\s/>!?]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(texto)) !== null) {
    const topo = pilha[pilha.length - 1];
    if (m[1] !== undefined) { topo.filhos.push({ texto: m[1] }); continue; }
    if (m[2] !== undefined) {
      if (topo.nome !== m[2]) throw new Error(`XML mal formado: </${m[2]}> fecha <${topo.nome}>.`);
      pilha.pop();
      continue;
    }
    if (m[3] !== undefined) {
      const attrs = [];
      const ra = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
      let a;
      while ((a = ra.exec(m[4] || "")) !== null) attrs.push([a[1], desescapar(a[2] !== undefined ? a[2] : a[3])]);
      const el = { nome: m[3], attrs, filhos: [], vazio: m[5] === "/" };
      topo.filhos.push(el);
      if (!el.vazio) pilha.push(el);
      continue;
    }
    if (m[6] !== undefined) {
      if (/^\s*$/.test(m[6])) continue; // PreserveWhitespace=false: espaço entre tags some
      if (pilha.length === 1) continue;
      topo.filhos.push({ texto: desescapar(m[6]) });
    }
    // comentário e declaração: fora (as notas não têm comentário)
  }
  if (pilha.length !== 1) throw new Error("XML mal formado: tag sem fechamento.");
  const els = raiz.filhos.filter((f) => f.nome);
  if (els.length !== 1) throw new Error("XML deve ter um elemento raiz.");
  return els[0];
}

// ------------------------------------------------------------------ escrita (.NET OuterXml)
const escTextoNet = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escAttrNet = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function escrever(el) {
  const attrs = el.attrs.map(([k, v]) => ` ${k}="${escAttrNet(v)}"`).join("");
  if (el.vazio && el.filhos.length === 0) return `<${el.nome}${attrs} />`;
  return `<${el.nome}${attrs}>${el.filhos.map((f) => (f.nome ? escrever(f) : escTextoNet(f.texto))).join("")}</${el.nome}>`;
}

// ------------------------------------------------------------------ C14N 1.0 inclusiva
const escTextoC14n = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\r/g, "&#xD;");
const escAttrC14n = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;")
  .replace(/\t/g, "&#x9;").replace(/\n/g, "&#xA;").replace(/\r/g, "&#xD;");

const ehNs = (k) => k === "xmlns" || k.startsWith("xmlns:");

// `herdados`: namespaces em escopo vindos dos ancestrais (Map prefixo -> uri),
// todos escritos no elemento do topo do recorte; `escritos`: o que o pai do
// recorte já escreveu (para não repetir nos filhos).
function c14n(el, herdados, escritos) {
  const emEscopo = new Map(herdados);
  for (const [k, v] of el.attrs) if (ehNs(k)) emEscopo.set(k, v);
  const nsSaida = [];
  for (const [k, v] of emEscopo) {
    if (escritos.get(k) === v) continue;
    if (k === "xmlns" && v === "" && !escritos.has("xmlns")) continue;
    nsSaida.push([k, v]);
  }
  nsSaida.sort((a, b) => (a[0] === "xmlns" ? -1 : b[0] === "xmlns" ? 1 : a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const comuns = el.attrs.filter(([k]) => !ehNs(k)).slice()
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const abre = `<${el.nome}${nsSaida.map(([k, v]) => ` ${k}="${escAttrC14n(v)}"`).join("")}`
    + `${comuns.map(([k, v]) => ` ${k}="${escAttrC14n(v)}"`).join("")}>`;
  const proxEscritos = new Map(escritos);
  for (const [k, v] of nsSaida) proxEscritos.set(k, v);
  const corpo = el.filhos.map((f) => (f.nome ? c14n(f, emEscopo, proxEscritos) : escTextoC14n(f.texto))).join("");
  return `${abre}${corpo}</${el.nome}>`;
}

// ------------------------------------------------------------------ assinatura
function semCabecalhoPem(pem) {
  return String(pem).replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
}

function elementoVazio(nome, attrs) { return { nome, attrs, filhos: [], vazio: true }; }
function elementoTexto(nome, texto) { return { nome, attrs: [], filhos: [{ texto }], vazio: false }; }

function signedInfo(alg, id, digest) {
  return {
    nome: "SignedInfo", attrs: [], vazio: false, filhos: [
      elementoVazio("CanonicalizationMethod", [["Algorithm", C14N]]),
      elementoVazio("SignatureMethod", [["Algorithm", alg.assinatura]]),
      {
        nome: "Reference", attrs: [["URI", `#${id}`]], vazio: false, filhos: [
          { nome: "Transforms", attrs: [], vazio: false, filhos: [
            elementoVazio("Transform", [["Algorithm", ENVELOPED]]),
            elementoVazio("Transform", [["Algorithm", C14N]]),
          ] },
          elementoVazio("DigestMethod", [["Algorithm", alg.digest]]),
          elementoTexto("DigestValue", digest),
        ],
      },
    ],
  };
}

// Procura (em ordem de documento) os elementos com o nome pedido, guardando
// o pai e os namespaces herdados.
function achar(raiz, nome) {
  const out = [];
  const visitar = (el, pai, herdados) => {
    const escopo = new Map(herdados);
    for (const [k, v] of el.attrs) if (ehNs(k)) escopo.set(k, v);
    if (el.nome === nome) out.push({ el, pai, herdados });
    for (const f of el.filhos) if (f.nome) visitar(f, el, escopo);
  };
  visitar(raiz, null, new Map());
  return out;
}

/**
 * Assina todos os elementos `tag` do documento.
 * @param {string} xml documento
 * @param {string} tag ex.: "infDPS", "infNFe", "infEvento"
 * @param {{chavePem: string, certPem: string}} cred chave privada e certificado (PEM)
 * @param {"sha1"|"sha256"} algoritmo
 * @returns {string} OuterXml do documento assinado
 */
function assinar(xml, tag, cred, algoritmo = "sha1") {
  const alg = ALG[algoritmo === "sha256" ? "sha256" : "sha1"];
  const raiz = ler(xml);
  const alvos = achar(raiz, tag);
  if (!alvos.length) throw new Error(`O documento não tem a tag ${tag} para assinar.`);
  const certB64 = semCabecalhoPem(cred.certPem);
  for (const { el, pai, herdados } of alvos) {
    if (!pai) throw new Error(`A tag ${tag} não pode ser a raiz do documento.`);
    const id = (el.attrs.find(([k]) => k === "Id") || [])[1];
    if (!id) throw new Error(`A tag ${tag} não tem o atributo Id.`);
    const canon = c14n(el, herdados, new Map());
    const digest = crypto.createHash(alg.hash).update(canon, "utf8").digest("base64");
    const si = signedInfo(alg, id, digest);
    const siCanon = c14n({ ...si, attrs: [["xmlns", NS_DSIG]] }, new Map(), new Map());
    const valor = crypto.createSign(alg.hash === "sha1" ? "RSA-SHA1" : "RSA-SHA256")
      .update(siCanon, "utf8").sign(cred.chavePem, "base64");
    pai.filhos.push({
      nome: "Signature", attrs: [["xmlns", NS_DSIG]], vazio: false, filhos: [
        si,
        elementoTexto("SignatureValue", valor),
        { nome: "KeyInfo", attrs: [], vazio: false, filhos: [
          { nome: "X509Data", attrs: [], vazio: false, filhos: [elementoTexto("X509Certificate", certB64)] },
        ] },
      ],
    });
  }
  return escrever(raiz);
}

/** Confere a assinatura de cada <Signature> (digest e valor) com o certificado do próprio XML. */
function conferir(xml) {
  const raiz = ler(xml);
  const assinaturas = achar(raiz, "Signature");
  if (!assinaturas.length) return { ok: false, motivo: "sem assinatura" };
  for (const { el: sig, pai, herdados } of assinaturas) {
    const si = sig.filhos.find((f) => f.nome === "SignedInfo");
    const ref = si.filhos.find((f) => f.nome === "Reference");
    const id = ref.attrs.find(([k]) => k === "URI")[1].slice(1);
    const algDig = si.filhos.find((f) => f.nome === "Reference").filhos.find((f) => f.nome === "DigestMethod").attrs[0][1];
    const hash = algDig === ALG.sha256.digest ? "sha256" : "sha1";
    const alvo = pai.filhos.find((f) => f.nome && (f.attrs.find(([k]) => k === "Id") || [])[1] === id);
    if (!alvo) return { ok: false, motivo: `referência #${id} não encontrada` };
    const escopoPai = new Map(herdados);
    for (const [k, v] of pai.attrs) if (ehNs(k)) escopoPai.set(k, v);
    const digest = crypto.createHash(hash).update(c14n(alvo, escopoPai, new Map()), "utf8").digest("base64");
    const dv = ref.filhos.find((f) => f.nome === "DigestValue").filhos[0].texto;
    if (digest !== dv) return { ok: false, motivo: "digest não confere" };
    const escopoSig = new Map([["xmlns", NS_DSIG]]);
    const siCanon = c14n(si, escopoSig, new Map());
    const valor = sig.filhos.find((f) => f.nome === "SignatureValue").filhos[0].texto;
    const certB64 = sig.filhos.find((f) => f.nome === "KeyInfo").filhos[0].filhos[0].filhos[0].texto;
    const cert = new crypto.X509Certificate(Buffer.from(certB64, "base64"));
    const ok = crypto.createVerify(hash === "sha1" ? "RSA-SHA1" : "RSA-SHA256").update(siCanon, "utf8")
      .verify(cert.publicKey, valor, "base64");
    if (!ok) return { ok: false, motivo: "valor da assinatura não confere" };
  }
  return { ok: true };
}

module.exports = { assinar, conferir, ler, escrever, c14n, NS_DSIG };
