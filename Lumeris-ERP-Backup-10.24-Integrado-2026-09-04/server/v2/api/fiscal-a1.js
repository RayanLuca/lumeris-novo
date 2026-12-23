"use strict";
// Fase 2 — Certificado digital A1 (.pfx/.p12): leitura/validação com
// node-forge, metadados, guarda cifrada e assinatura XML enveloped.
//
// Decisões (documentadas):
// - O arquivo .pfx e a senha NUNCA vão para disco nem para a tela: ficam
//   no Postgres cifrados com proteger() (AES-256-GCM, chave LUMERIS_CHAVE
//   do servidor) nas colunas pfx_cifrado (proteger do base64 do .pfx) e
//   senha_cifrada (proteger da senha). A coluna arquivo guarda só o
//   marcador 'postgres-cifrado' (truthy, compatível com as telas).
// - Certificado VENCIDO é guardado e sinalizado (situacao 'vencido'),
//   mas bloqueado para uso em integração (quem chama confere a situação).
//   Guardar permite ver titular/validade e trocar depois, sem fingir uso.
// - Senha errada, arquivo inválido ou arquivo sem chave privada (A3 /
//   só certificado público) = erro claro e NADA é guardado: a validação
//   acontece inteira antes de qualquer escrita no banco (fiscal.js só
//   grava depois que prepararParaGuardar() devolve sem erro), então o
//   certificado anterior fica preservado.
// - CNPJ: extraído do subject (CN "NOME:CNPJ", padrão ICP-Brasil) ou do
//   SAN (otherName 2.16.76.1.3.3 do e-CNPJ) quando presente e com dígito
//   verificador válido. Se não houver, cnpj fica null — não inventamos.
//
// Assinatura XML (assinarXmlEnveloped): XMLDSig enveloped no perfil da
// NF-e (C14N 20010315, transforms enveloped+C14N, DigestMethod SHA1,
// SignatureMethod RSA-SHA1, KeyInfo/X509Certificate), com digest e
// SignedInfo assinados de verdade e conferíveis por
// verificarAssinaturaXml(). LIMITE HONESTO: a canonicalização aqui é
// mínima (retira a declaração XML e usa o trecho referenciado como está,
// sem reordenar atributos/namespaces nem normalizar espaços como o C14N
// completo). Ou seja: a assinatura fecha para XML já gerado de forma
// compacta e estável (como o gerador fiscal-xml.js produz), mas a
// aceitação pela SEFAZ de um XML qualquer ainda exige um canonicalizador
// C14N completo — não afirmamos conformidade total nesta fase, e a
// emissão real continua bloqueada por flag (fiscal-sefaz.js).
const crypto = require("crypto");
const forge = require("node-forge");
const { ApiError, proteger, abrirSegredo } = require("../core/auth-util");
const tls = require("node:tls");
const { cnpjOk } = require("./fiscal-regras");
const { RAIZES_ICP, INTERMEDIARIAS } = require("./fiscal-icp");

const erro = (msg, status) => new ApiError(msg, status || 400);
const ARQUIVO_MARCADOR = "postgres-cifrado";
const TAMANHO_MAX_BYTES = 1024 * 1024; // A1 real tem poucos KB; 1 MB é teto folgado
const TAMANHO_MIN_BYTES = 100;

function validarNomeArquivo(nomeArquivo) {
  const na = String(nomeArquivo || "").toLowerCase();
  if (!(na.endsWith(".pfx") || na.endsWith(".p12")))
    throw erro("Envie o certificado A1 (arquivo .pfx ou .p12). O A3 (cartão/token) não permite emissão automática.");
}

// ------------------------------------------------------------------ leitura
function atributo(attrs, nome) {
  const a = (attrs || []).find((x) => x.shortName === nome || x.name === nome);
  return a ? String(a.value) : "";
}
function textoDn(attrs) {
  return (attrs || []).map((a) => `${a.shortName || a.name}=${a.value}`).join(", ");
}
// Candidatos a CNPJ (14 dígitos) no subject e no SAN; só aceita com DV
// válido (cnpjOk). SAN do e-CNPJ: otherName OID 2.16.76.1.3.3 com o CNPJ
// em UTF8 — o node-forge expõe a estrutura crua, então varremos os
// valores textuais dela sem depender do formato exato.
function extrairCnpj(cert) {
  // O titular vem no CN ("NOME:CNPJ") ou no SAN. O OU costuma trazer o CNPJ da
  // certificadora/AR e aparece antes do CN: fica por último, só como reserva,
  // para um certificado sem CNPJ do titular continuar barrado na comparação.
  const attrs = cert.subject.attributes || [], ehCn = (a) => a.shortName === "CN" || a.name === "commonName";
  const textos = attrs.filter(ehCn).map((a) => String(a.value));
  try {
    const san = cert.getExtension("subjectAltName");
    if (san) textos.push(JSON.stringify(san.altNames || san.value || ""));
  } catch { /* SAN ilegível: segue só com o subject */ }
  textos.push(...attrs.filter((a) => !ehCn(a)).map((a) => String(a.value)));
  for (const t of textos) {
    for (const m of t.matchAll(/\d{14}/g)) if (cnpjOk(m[0])) return m[0];
    const limpo = t.replace(/\D/g, "");
    if (limpo.length === 14 && cnpjOk(limpo)) return limpo;
  }
  return null;
}
const isoData = (d) => (d instanceof Date && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : null);

// Opções TLS do mTLS. A cadeia do .pfx vai junto do certificado do cliente (é o que se apresenta); ela não pode
// ir em "ca", que substitui toda a lista de confiança e faz recusar os sites do governo.
function opcoesTls(lido) {
  return {
    cert: [lido.certificadoPem, ...(lido.cadeiaPem || [])].join("\n"), key: lido.chavePem,
    ca: [...tls.rootCertificates, ...RAIZES_ICP, ...INTERMEDIARIAS], minVersion: "TLSv1.2",
  };
}

// Abre o PKCS#12 com a senha e devolve metadados + PEMs (uso interno:
// mTLS/assinatura). Nunca devolva certificadoPem/chavePem para a tela.
function lerCertificadoA1(buffer, senha) {
  if (!senha || String(senha) === "") throw erro("Informe a senha do certificado.");
  if (!Buffer.isBuffer(buffer) || buffer.length < TAMANHO_MIN_BYTES)
    throw erro("Arquivo do certificado vazio ou inválido.");
  if (buffer.length > TAMANHO_MAX_BYTES)
    throw erro("Arquivo do certificado grande demais (máximo 1 MB): confira se é o .pfx/.p12 do A1.");
  let asn1;
  try {
    asn1 = forge.asn1.fromDer(forge.util.createBuffer(buffer.toString("binary")));
  } catch {
    throw erro("Arquivo do certificado inválido: não é um .pfx/.p12 legível. Nada foi guardado.");
  }
  let p12;
  try {
    p12 = forge.pkcs12.pkcs12FromAsn1(asn1, String(senha));
  } catch (e) {
    const msg = String((e && e.message) || "");
    if (/MAC|password/i.test(msg))
      throw erro("Senha do certificado incorreta (não abriu o .pfx/.p12). Nada foi guardado.");
    throw erro("Arquivo do certificado inválido ou com criptografia não suportada. Nada foi guardado.");
  }
  const bagsCert = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] || [];
  const certs = bagsCert.map((b) => b.cert).filter(Boolean);
  const bagsChave = [
    ...(p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] || []),
    ...(p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] || []),
  ];
  const chave = bagsChave.map((b) => b.key).filter(Boolean)[0] || null;
  if (!certs.length)
    throw erro("O arquivo não contém certificado. Envie o .pfx/.p12 completo do A1. Nada foi guardado.");
  if (!chave)
    throw erro("O arquivo não contém a chave privada (parece A3 ou só o certificado público): " +
      "sem a chave não há emissão automática. Envie o A1 (.pfx/.p12) completo. Nada foi guardado.");
  // Certificado do titular = o que casa com a chave privada (a cadeia
  // ICP-Brasil vem junto no arquivo e não é o titular).
  const cert = certs.find((c) => c.publicKey && chave.n && c.publicKey.n && c.publicKey.n.equals(chave.n)) || certs[0];
  const cadeia = certs.filter((c) => c !== cert);
  const titular = atributo(cert.subject.attributes, "CN") || atributo(cert.subject.attributes, "O") ||
    textoDn(cert.subject.attributes);
  const emissor = atributo(cert.issuer.attributes, "CN") || atributo(cert.issuer.attributes, "O") ||
    textoDn(cert.issuer.attributes);
  const validoDe = isoData(cert.validity && cert.validity.notBefore);
  const validoAte = isoData(cert.validity && cert.validity.notAfter);
  return {
    titular,
    cnpj: extrairCnpj(cert),
    emissor,
    valido_de: validoDe,
    valido_ate: validoAte,
    vencido: situacaoCertificado(validoAte) === "vencido",
    certificadoPem: forge.pki.certificateToPem(cert),
    chavePem: forge.pki.privateKeyToPem(chave),
    cadeiaPem: cadeia.map((c) => forge.pki.certificateToPem(c)),
  };
}

function situacaoCertificado(validoAte, hoje) {
  if (!validoAte) return "ok";
  const h = hoje || new Date().toISOString().slice(0, 10);
  if (validoAte < h) return "vencido";
  const dias = Math.round((Date.parse(validoAte) - Date.parse(h)) / 86400000);
  return dias <= 30 ? "vence_logo" : "ok";
}

// Valida tudo e devolve a linha pronta p/ gravar (segredos já cifrados).
// Se lançar erro, fiscal.js não grava nada e o anterior fica preservado.
function prepararParaGuardar(buffer, senha, nomeArquivo) {
  validarNomeArquivo(nomeArquivo);
  const lido = lerCertificadoA1(buffer, senha);
  return {
    arquivo: ARQUIVO_MARCADOR,
    titular: lido.titular,
    cnpj: lido.cnpj,
    emissor: lido.emissor,
    valido_de: lido.valido_de,
    valido_ate: lido.valido_ate,
    pfx_cifrado: proteger(buffer.toString("base64")),
    senha_cifrada: proteger(String(senha)),
  };
}

// Decifra o que está guardado (só em memória, p/ mTLS/assinatura).
function abrirGuardado(row) {
  if (!row || !row.pfx_cifrado || !row.senha_cifrada)
    throw erro("Certificado A1 não guardado neste sistema (envie o .pfx/.p12 em Configuração fiscal).");
  let pfxB64, senha;
  try {
    pfxB64 = abrirSegredo(row.pfx_cifrado);
    senha = abrirSegredo(row.senha_cifrada);
  } catch {
    throw erro("Não foi possível abrir o certificado guardado (foi cifrado com outra chave do servidor): " +
      "envie o .pfx/.p12 de novo em Configuração fiscal.");
  }
  return { pfx: Buffer.from(pfxB64, "base64"), senha };
}

// Resposta segura p/ tela: remove QUALQUER segredo cifrado e sinaliza a
// situação. Função pura (testável sem banco).
function sanitizarCertificado(row, hoje) {
  if (!row) return null;
  const d = { ...row };
  delete d.pfx_cifrado;
  delete d.senha_cifrada;
  for (const k of Object.keys(d)) if (/cifrad/i.test(k)) delete d[k];
  const h = hoje || new Date().toISOString().slice(0, 10);
  d.dias_para_vencer = d.valido_ate
    ? Math.round((Date.parse(d.valido_ate) - Date.parse(h)) / 86400000) : null;
  d.situacao = situacaoCertificado(d.valido_ate, h);
  d.guardado_cifrado = Boolean(row.pfx_cifrado);
  return d;
}

// ------------------------------------------------------------------ assinatura XML
const NS_DSIG = "http://www.w3.org/2000/09/xmldsig#";
const ALG_C14N = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315";
const ALG_ENVELOPED = "http://www.w3.org/2000/09/xmldsig#enveloped-signature";
const ALG_SHA1 = "http://www.w3.org/2000/09/xmldsig#sha1";
const ALG_RSA_SHA1 = "http://www.w3.org/2000/09/xmldsig#rsa-sha1";
const sha1B64 = (txt) => crypto.createHash("sha1").update(txt, "utf8").digest("base64");
const semDeclaracao = (xml) => String(xml).replace(/^\s*<\?xml[^>]*\?>\s*/, "");

// Trecho referenciado: elemento com Id="..." (busca ingênua pelo fechamento
// da mesma tag — suficiente p/ infNFe/infDPS sem aninhamento homônimo) ou
// o documento inteiro sem a Signature (transform enveloped).
function trechoReferenciado(xml, uri) {
  const semSig = semDeclaracao(xml).replace(/<Signature[\s>][\s\S]*?<\/Signature>/, "");
  if (!uri || uri === "") return semSig.trim();
  const id = uri.replace(/^#/, "");
  const abre = new RegExp(`<([A-Za-z_][\\w.-]*)[^>]*\\bId="${id}"[^>]*>`);
  const m = semSig.match(abre);
  if (!m) throw erro(`Elemento referenciado (${uri}) não encontrado no XML para assinar.`);
  const inicio = m.index;
  const fecha = `</${m[1]}>`;
  const fim = semSig.indexOf(fecha, inicio);
  if (fim < 0) throw erro("XML malformado para assinar (elemento referenciado sem fechamento).");
  return semSig.slice(inicio, fim + fecha.length);
}
function montarSignedInfo(uri, digestB64) {
  return `<SignedInfo xmlns="${NS_DSIG}">` +
    `<CanonicalizationMethod Algorithm="${ALG_C14N}"/>` +
    `<SignatureMethod Algorithm="${ALG_RSA_SHA1}"/>` +
    `<Reference URI="${uri}"><Transforms>` +
    `<Transform Algorithm="${ALG_ENVELOPED}"/><Transform Algorithm="${ALG_C14N}"/>` +
    `</Transforms><DigestMethod Algorithm="${ALG_SHA1}"/>` +
    `<DigestValue>${digestB64}</DigestValue></Reference></SignedInfo>`;
}
// Assina e devolve o XML com <Signature> enveloped antes do fechamento da
// raiz. `material` = retorno de lerCertificadoA1() (chavePem/certificadoPem).
function assinarXmlEnveloped(xml, material, opcoes) {
  const opts = opcoes || {};
  if (!material || !material.chavePem || !material.certificadoPem)
    throw erro("Sem chave/certificado do A1 para assinar o XML.");
  const corpo = semDeclaracao(xml).trim();
  let uri = opts.uri;
  if (uri === undefined) {
    const m = corpo.match(/\bId="([^"]+)"/);
    uri = m ? `#${m[1]}` : "";
  }
  const digest = sha1B64(trechoReferenciado(corpo, uri));
  const signedInfo = montarSignedInfo(uri, digest);
  const assinador = crypto.createSign("RSA-SHA1");
  assinador.update(signedInfo, "utf8");
  const assinatura = assinador.sign(material.chavePem, "base64");
  const certB64 = material.certificadoPem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const signature = `<Signature xmlns="${NS_DSIG}">${signedInfo}` +
    `<SignatureValue>${assinatura}</SignatureValue>` +
    `<KeyInfo><X509Data><X509Certificate>${certB64}</X509Certificate></X509Data></KeyInfo></Signature>`;
  const fechaRaiz = corpo.match(/<\/([A-Za-z_][\w.-]*)>\s*$/);
  if (!fechaRaiz) throw erro("XML malformado para assinar (raiz sem fechamento).");
  return corpo.slice(0, fechaRaiz.index) + signature + corpo.slice(fechaRaiz.index);
}
// Confere digest + assinatura com a chave pública do certificado dado.
function verificarAssinaturaXml(xmlAssinado, certificadoPem) {
  const xml = String(xmlAssinado || "");
  const mSig = xml.match(/<Signature[\s>][\s\S]*?<\/Signature>/);
  const mInfo = xml.match(/<SignedInfo[\s>][\s\S]*?<\/SignedInfo>/);
  const mVal = xml.match(/<SignatureValue>([^<]+)<\/SignatureValue>/);
  const mDig = xml.match(/<DigestValue>([^<]+)<\/DigestValue>/);
  const mRef = xml.match(/<Reference URI="([^"]*)"/);
  if (!mSig || !mInfo || !mVal || !mDig)
    return { ok: false, digestOk: false, assinaturaOk: false, motivo: "XML sem Signature completa." };
  let digestOk = false;
  try {
    digestOk = sha1B64(trechoReferenciado(xml, mRef ? mRef[1] : "")) === mDig[1].trim();
  } catch { digestOk = false; }
  let assinaturaOk = false;
  try {
    const verificador = crypto.createVerify("RSA-SHA1");
    verificador.update(mInfo[0], "utf8");
    assinaturaOk = verificador.verify(certificadoPem, mVal[1].trim(), "base64");
  } catch { assinaturaOk = false; }
  return {
    ok: digestOk && assinaturaOk, digestOk, assinaturaOk,
    motivo: digestOk && assinaturaOk ? "Assinatura confere (digest + RSA-SHA1)."
      : !digestOk ? "Digest não confere (XML alterado depois de assinar)."
        : "Assinatura não confere com a chave pública do certificado.",
  };
}

module.exports = {
  ARQUIVO_MARCADOR, TAMANHO_MAX_BYTES,
  validarNomeArquivo, lerCertificadoA1, prepararParaGuardar, abrirGuardado,
  sanitizarCertificado, situacaoCertificado, extrairCnpj, opcoesTls,
  assinarXmlEnveloped, verificarAssinaturaXml,
};
