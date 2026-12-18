"use strict";
// Bancos pela API (Fase 5) — porte de banco/BancoApi.java (Inter), BancoItau.java
// (extrato/saldo Itaú + boleto registrado com Pix), Certificados.java (mTLS e CSR)
// e BoletoPdf.java (recibo + ficha de compensação), com o mesmo contrato JSON.
//
// SEGURANÇA:
// - Nenhuma chamada real a banco em teste: com LUMERIS_BANCO_SIMULADO=1 toda
//   chamada externa é substituída por resposta local determinística (sem rede);
//   o único ponto de rede (requisitar) recusa rodar em modo simulado. Manter
//   LUMERIS_BANCO_SIMULADO=1 até a homologação com o banco ser aprovada.
// - Fora do simulado, integração só executa com credenciais configuradas no
//   banco (banco_api/banco_cred); segredos e o par PEM (certificado + chave)
//   ficam CIFRADOS no PostgreSQL (segredo_cifrado, cert_cifrado,
//   chave_cifrada — migração 008, AES-256-GCM via auth.proteger, chave
//   LUMERIS_CHAVE do ambiente). Na Vercel, sem LUMERIS_CHAVE válida nada é
//   guardado (erro claro, sem chave efêmera em /tmp) e o disco efêmero não
//   guarda certificado/chave em claro. Fora da Vercel, o par PEM também é
//   gravado em arquivo modo 600 na pasta de dados (fallback local) e
//   credencial antiga só com arquivo continua sendo lida de lá.
// - pfx_path é marcador/metadado compatível: 'postgres-cifrado' quando o
//   material está nas colunas cifradas, ou o caminho do .crt local fora da
//   Vercel. Na Vercel, credencial sem colunas cifradas não é utilizável:
//   erro claro pedindo recadastrar o certificado.
// - Nunca logar nem devolver segredo/certificado/chave em resposta de API
//   (só metadados tem_certificado/certificado_cifrado/titular/valido_ate) e
//   nunca gravar resposta crua do banco em disco (o Java gravava itau_*.json
//   para conferência; aqui isso NÃO é portado, e a coluna
//   banco_boletos.resposta fica nula).
// - Node não cria PFX: certificado fica como par PEM (.crt + .key); PFX
//   antigo (Java) continua aceito na leitura fora da Vercel (https aceita
//   pfx+passphrase decifrada de pfx_senha_cifrada).
const crypto = require("crypto");
const fs = require("fs");
const https = require("https");
const path = require("path");
const QRCode = require("qrcode");
const { query, one, all, transacao } = require("../core/database");
const { ApiError, trilha, proteger, abrirSegredo, exigirChaveSegredos, naVercel } =
  require("../core/auth-util");
const { truthy, ou, s, str, num, toInt, parseDate, hojeIso } = require("./_util");
const { titulosConciliados, baixarInterno, round2, brl, poolDb } = require("./financeiro");

const _simulado = () => process.env.LUMERIS_BANCO_SIMULADO === "1";

const INTER_BASE = {
  producao: "https://cdpj.partners.bancointer.com.br",
  homologacao: "https://cdpj-sandbox.partners.uatinter.co",
};
const ITAU = {
  token: "https://sts.itau.com.br/api/oauth/token",
  certificado: "https://sts.itau.com.br/seguranca/v1/certificado/solicitacao",
  extrato: "https://account-statement.api.itau.com/account-statement/v1",
  boletoEmitir: "https://api.itau.com.br/cash_management/v2/boletos",
  boletoConsultar: "https://secure.api.cloud.itau.com.br/boletoscash/v2/boletos",
  boletoBaixar: "https://api.itau.com.br/cash_management/v2/boletos/{id_boleto}/baixa",
};
const SERVICOS = { extrato: "Extrato e saldo", cobranca: "Cobrança (boleto com Pix)", pix: "Pix" };
const RESERVA = { pix: "cobranca", cobranca: "pix", extrato: null };
const CARTEIRA_PADRAO = "109";
const ESPECIE_PADRAO = "99";
const DIAS_BUSCA = 7;

// Cache de token OAuth em memória: chave -> {token, expiraEm (segundos epoch)}.
const TOKENS = new Map();

// ------------------------------------------------------------------ ajudantes
const corte = (t, n) => (t.length > n ? t.slice(0, n) : t);
const soDig = (v) => s(v).replace(/\D/g, "");
const asMap = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
const asList = (v) => (Array.isArray(v) ? v : []);
const vazio = (v) => v === null || v === undefined || v === "" ||
  (Array.isArray(v) && v.length === 0) ||
  (v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 0);

function agoraIso(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
function somarDiasIso(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const rotuloApi = (banco) => `API ${banco} ${agoraIso().slice(0, 16).replace("T", " ")}`;

function idNum(v, msg) {
  const t = s(v).trim();
  if (!/^[+-]?\d+$/.test(t)) throw new ApiError(msg, 404);
  return Number(t);
}
function jsonSeguro(txt, padrao) {
  try {
    const v = typeof txt === "string" ? JSON.parse(txt || "null") : txt;
    return v === null || v === undefined ? padrao : v;
  } catch { return padrao; }
}

// gravarLinhas vive em banco-contas.js (módulo paralelo): import preguiçoso
// para não criar ciclo nem quebrar a carga deste arquivo.
function obterGravarLinhas() {
  let m;
  try {
    m = require("./banco-contas");
  } catch (e) {
    throw new ApiError(`Módulo de importação do banco indisponível: ${e.message}`);
  }
  if (!m || typeof m.gravarLinhas !== "function") {
    throw new ApiError("Módulo de importação do banco indisponível (gravarLinhas).");
  }
  return m.gravarLinhas;
}

function dirBancos() {
  const pasta = process.env.LUMERIS_DADOS || (process.env.VERCEL ? "/tmp/lumeris-dados" : path.join(process.cwd(), "dados"));
  const dir = path.join(pasta, "bancos");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
function gravarArquivo600(destino, conteudo) {
  fs.writeFileSync(destino, conteudo, { mode: 0o600 });
  try { fs.chmodSync(destino, 0o600); } catch { /* sistema sem chmod */ }
}

// ------------------------------------------------------------------ certificado cifrado no Postgres (migração 008)
// pfx_path = MARCADOR_CIFRADO quando cert/chave estão nas colunas
// cert_cifrado/chave_cifrada; fora da Vercel pfx_path pode ser o caminho
// do .crt local (fallback) mesmo com as colunas cifradas preenchidas.
const MARCADOR_CIFRADO = "postgres-cifrado";
/** proteger() com o erro de chave virando ApiError (mensagem clara p/ tela). */
function protegerBanco(texto) {
  try {
    return proteger(texto);
  } catch (e) {
    throw new ApiError(e.message);
  }
}
function exigirChaveOuErro() {
  try {
    exigirChaveSegredos();
  } catch (e) {
    throw new ApiError(e.message);
  }
}
/** PEM (Buffer ou texto) -> texto cifrado p/ cert_cifrado/chave_cifrada. */
function cifrarPem(pem) {
  const bytes = Buffer.isBuffer(pem) ? pem : Buffer.from(String(pem), "utf8");
  // base64 dentro do cifrado: preserva os bytes exatos do PEM.
  return protegerBanco(bytes.toString("base64"));
}
/** cert_cifrado/chave_cifrada -> PEM em memória (Buffer). Nunca logar. */
function decifrarPem(cifrado) {
  let aberto;
  try {
    aberto = abrirSegredo(s(cifrado));
  } catch (e) {
    throw new ApiError(e.message);
  }
  // Aceita também PEM cifrado direto (sem a camada base64).
  if (aberto.includes("-----BEGIN ")) return Buffer.from(aberto, "utf8");
  return Buffer.from(aberto, "base64");
}
const temParCifrado = (cred) => !!(cred && truthy(cred.cert_cifrado) && truthy(cred.chave_cifrada));
const temArquivoCert = (cred) => !!(cred && truthy(cred.pfx_path) && s(cred.pfx_path) !== MARCADOR_CIFRADO);
/** Certificado utilizável neste ambiente (na Vercel, só o par cifrado). */
function temCertificado(cred, vercel = naVercel()) {
  return temParCifrado(cred) || (!vercel && temArquivoCert(cred));
}

// ------------------------------------------------------------------ conta/banco
function ehItau(banco) {
  const b = s(banco).toLowerCase();
  return b.includes("itau") || b.includes("itaú") || b.trim() === "341";
}
function bancoDerivado(bancoTxt) {
  if (ehItau(bancoTxt)) return "itau";
  const b = s(bancoTxt).toLowerCase();
  return b.includes("inter") ? "inter" : b;
}
async function contaFin(contaId) {
  const id = idNum(contaId, "Conta não encontrada.");
  const r = await one("SELECT * FROM contas_fin WHERE id=$1", [id]);
  if (!r) throw new ApiError("Conta não encontrada.", 404);
  return r;
}

async function cobrancaCfg(contaId) {
  const r = await one("SELECT * FROM banco_cobranca WHERE conta_id=$1", [contaId]);
  const d = r || {};
  return {
    agencia: ou(d.agencia, ""), conta: ou(d.conta, ""),
    carteira: ou(d.carteira, CARTEIRA_PADRAO), chave_pix: ou(d.chave_pix, ""),
    multa_pct: d.multa_pct === undefined ? null : d.multa_pct,
    juros_mes_pct: d.juros_mes_pct === undefined ? null : d.juros_mes_pct,
    especie: ou(d.especie, ESPECIE_PADRAO),
  };
}
/** Resumo público das credenciais Itaú: só metadados, nenhum segredo. */
function resumoCredenciaisItau(rows, vercel = naVercel()) {
  const porServico = new Map((rows || []).map((r) => [r.servico, r]));
  const out = {};
  for (const servico of Object.keys(SERVICOS)) {
    const r = porServico.get(servico) || null;
    // Linhas do banco trazem só booleanos (tem_par_cifrado/tem_arquivo);
    // linhas completas (teste) são resumidas pelos mesmos critérios.
    const cifrado = r ? (r.tem_par_cifrado !== undefined ? truthy(r.tem_par_cifrado) : temParCifrado(r)) : false;
    const arquivo = r ? (r.tem_arquivo !== undefined ? truthy(r.tem_arquivo) : temArquivoCert(r)) : false;
    out[servico] = {
      nome: SERVICOS[servico], ativa: !!r,
      client_id: r ? ou(r.client_id, "") : "",
      tem_certificado: cifrado || (!vercel && arquivo),
      certificado_cifrado: cifrado,
      titular: r ? (r.titular ?? null) : null,
      valido_ate: r ? (r.valido_ate ?? null) : null,
      atualizado_em: r ? (r.atualizado_em ?? null) : null,
    };
  }
  return out;
}
async function credenciaisItau(contaId) {
  // Nunca selecionar segredo_cifrado/cert_cifrado/chave_cifrada/pfx_path
  // para a resposta: só os booleanos de presença.
  const rows = await all(
    "SELECT servico, client_id, titular, valido_ate, atualizado_em, " +
    "(cert_cifrado IS NOT NULL AND chave_cifrada IS NOT NULL) AS tem_par_cifrado, " +
    "(pfx_path IS NOT NULL AND pfx_path <> $2) AS tem_arquivo " +
    "FROM banco_cred WHERE conta_id=$1", [contaId, MARCADOR_CIFRADO]);
  return resumoCredenciaisItau(rows);
}

/** Resumo público da linha banco_api: só metadados, nenhum segredo. */
function resumoIntegracao(d0, derivado, saldo, vercel = naVercel()) {
  const d = d0 || {};
  return {
    conta_id: d.conta_id,
    // Banco derivado de contas_fin.banco; só cai para o gravado se a conta não diz.
    banco: derivado === "inter" || derivado === "itau" ? derivado : (truthy(d.banco) ? d.banco : derivado),
    ambiente: ou(d.ambiente, "producao"),
    client_id: ou(d.client_id, ""),
    tem_segredo: truthy(d.segredo_cifrado),
    tem_certificado: temCertificado(d, vercel),
    certificado_cifrado: temParCifrado(d),
    titular: d.titular ?? null,
    valido_ate: d.valido_ate ?? null,
    conta_corrente: ou(d.conta_corrente, ""),
    ativo: truthy(d.ativo),
    ultimo_sync: d.ultimo_sync ?? null,
    ultimo_erro: d.ultimo_erro ?? null,
    saldo_banco: saldo
      ? { data: saldo.data, saldo: saldo.saldo, bloqueado: saldo.bloqueado, limite: saldo.limite, consultado_em: saldo.consultado_em }
      : null,
  };
}
/** Situação da API da conta, sem nenhum segredo. */
async function integracao(contaId) {
  const conta = await contaFin(contaId);
  const id = conta.id;
  const derivado = bancoDerivado(conta.banco);
  const r = await one("SELECT * FROM banco_api WHERE conta_id=$1", [id]);
  const d = r || { conta_id: id, ativo: 0 };
  const saldo = await one(
    "SELECT data, saldo, bloqueado, limite, consultado_em FROM banco_saldo WHERE conta_id=$1 ORDER BY data DESC LIMIT 1",
    [id]);
  const out = resumoIntegracao(d, derivado, saldo);
  if (derivado === "itau") {
    out.credenciais = await credenciaisItau(id);
    out.cobranca = await cobrancaCfg(id);
    out.servicos = { ...SERVICOS };
  }
  return out;
}

// ------------------------------------------------------------------ CSR (PKCS#10) com DER manual
// Sem lib ASN.1: codificação DER mínima para CertificationRequest
// (RFC 2986) com assinatura SHA256withRSA, equivalente ao gerarCsr do Java
// (BouncyCastle). Assunto: CN=client_id, OU=razão, L=cidade, ST=UF, C=BR.
// === CSR-DER-INICIO ===
function derLen(n) {
  if (n < 128) return Buffer.from([n]);
  const bytes = [];
  let x = n;
  while (x > 0) { bytes.unshift(x & 0xff); x >>= 8; }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}
function derTlv(tag, conteudo) {
  return Buffer.concat([Buffer.from([tag]), derLen(conteudo.length), conteudo]);
}
const derSeq = (partes) => derTlv(0x30, Buffer.concat(partes));
const derSet = (partes) => derTlv(0x31, Buffer.concat(partes));
function derOid(arcos) {
  const bytes = [arcos[0] * 40 + arcos[1]];
  for (const arco of arcos.slice(2)) {
    const pilha = [arco & 0x7f];
    let x = Math.floor(arco / 128);
    while (x > 0) { pilha.unshift(0x80 | (x & 0x7f)); x = Math.floor(x / 128); }
    bytes.push(...pilha);
  }
  return derTlv(0x06, Buffer.from(bytes));
}
const derUtf8 = (t) => derTlv(0x0c, Buffer.from(String(t), "utf8"));
const derPrintable = (t) => derTlv(0x13, Buffer.from(String(t), "ascii"));
const derInteiro = (n) => derTlv(0x02, Buffer.from([n]));
const derNulo = () => Buffer.from([0x05, 0x00]);
const derBitString = (bytes) => derTlv(0x03, Buffer.concat([Buffer.from([0]), bytes]));
const OID_ATRIBUTO = { CN: [2, 5, 4, 3], OU: [2, 5, 4, 11], L: [2, 5, 4, 7], ST: [2, 5, 4, 8], C: [2, 5, 4, 6] };
function derNome(rdns) {
  // RDNSequence: SEQUENCE OF SET OF AttributeTypeAndValue
  return derSeq(rdns.map(([tipo, valor]) => derSet([
    derSeq([derOid(OID_ATRIBUTO[tipo]), tipo === "C" ? derPrintable(valor) : derUtf8(valor)]),
  ])));
}
function pemTexto(rotulo, der) {
  const b64 = der.toString("base64").replace(/(.{64})/g, "$1\n").replace(/\n$/, "");
  return `-----BEGIN ${rotulo}-----\n${b64}\n-----END ${rotulo}-----\n`;
}
/** CSR PEM + chave privada PEM (RSA-2048 nova) para o assunto dado. */
function gerarCsr(rdns) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const spki = publicKey.export({ type: "spki", format: "der" });
  // CertificationRequestInfo: version 0, subject, SPKI, attributes [0] vazio
  const info = derSeq([derInteiro(0), derNome(rdns), spki, derTlv(0xa0, Buffer.alloc(0))]);
  const assinatura = crypto.sign("sha256", info, privateKey); // PKCS#1 v1.5
  const alg = derSeq([derOid([1, 2, 840, 113549, 1, 1, 11]), derNulo()]); // sha256WithRSAEncryption
  const csr = derSeq([info, alg, derBitString(assinatura)]);
  return {
    csrPem: pemTexto("CERTIFICATE REQUEST", csr),
    chavePem: privateKey.export({ type: "pkcs8", format: "pem" }),
  };
}
// === CSR-DER-FIM ===

function infoCertificado(crtPem) {
  let cert;
  try {
    cert = new crypto.X509Certificate(crtPem);
  } catch {
    throw new ApiError("Certificado (.crt) inválido.");
  }
  const valido = new Date(cert.validTo);
  return {
    titular: s(cert.subject).replace(/\n/g, ", "),
    valido_ate: Number.isNaN(valido.getTime()) ? null : valido.toISOString().slice(0, 10),
  };
}
function decodificarBase64(txt, rotulo) {
  const limpo = s(txt).replace(/\s+/g, "");
  if (!limpo || !/^[A-Za-z0-9+/=_-]+$/.test(limpo)) throw new ApiError(`${rotulo} inválido (base64).`);
  return Buffer.from(limpo, "base64");
}

// ------------------------------------------------------------------ salvar integração
async function salvarInter(conta, body) {
  const id = conta.id;
  const atual = (await one("SELECT * FROM banco_api WHERE conta_id=$1", [id])) || {};
  const campos = {
    banco: "inter",
    ambiente: INTER_BASE[s(body.ambiente)] ? s(body.ambiente) : ou(atual.ambiente, "producao"),
    client_id: body.client_id === null || body.client_id === undefined
      ? s(ou(atual.client_id, "")).trim() : s(body.client_id).trim(),
    segredo_cifrado: atual.segredo_cifrado ?? null,
    pfx_path: atual.pfx_path ?? null,
    pfx_senha_cifrada: atual.pfx_senha_cifrada ?? null,
    cert_cifrado: atual.cert_cifrado ?? null,
    chave_cifrada: atual.chave_cifrada ?? null,
    titular: atual.titular ?? null,
    valido_ate: atual.valido_ate ?? null,
    conta_corrente: soDig(body.conta_corrente === null || body.conta_corrente === undefined
      ? ou(atual.conta_corrente, "") : body.conta_corrente).replace(/^0+/, ""),
    ativo: truthy(Object.prototype.hasOwnProperty.call(body, "ativo") ? body.ativo : atual.ativo) ? 1 : 0,
  };
  if (s(body.client_secret).trim() !== "") {
    campos.segredo_cifrado = protegerBanco(s(body.client_secret).trim());
  }
  const temCertNovo = truthy(body.crt_base64) && truthy(body.key_base64);
  let crtPem = null, keyPem = null;
  if (temCertNovo) {
    crtPem = decodificarBase64(body.crt_base64, "Certificado (.crt)");
    keyPem = decodificarBase64(body.key_base64, "Chave (.key)");
    if (!crtPem.toString("utf8").includes("BEGIN CERTIFICATE")) {
      throw new ApiError("Certificado (.crt) inválido: esperado PEM com BEGIN CERTIFICATE.");
    }
    if (!keyPem.toString("utf8").includes("PRIVATE KEY")) {
      throw new ApiError("Chave (.key) inválida: esperado PEM com PRIVATE KEY.");
    }
    const info = infoCertificado(crtPem);
    campos.titular = info.titular;
    campos.valido_ate = info.valido_ate;
  }
  // Ligar exige tudo; se faltar, nada é gravado (nem arquivo, nem banco).
  // Na Vercel, certificado antigo só em arquivo não conta: recadastrar.
  if (campos.ativo === 1 &&
      !(campos.client_id && campos.segredo_cifrado && (temCertNovo || temCertificado(atual)))) {
    throw new ApiError("Para ligar, preencha Client ID, Client Secret e envie o certificado (.crt e .key) do Inter.");
  }
  if (temCertNovo) {
    // Cifra ANTES de gravar qualquer coisa: na Vercel sem LUMERIS_CHAVE
    // válida, o erro claro sai daqui e nenhum segredo é guardado.
    campos.cert_cifrado = cifrarPem(crtPem);
    campos.chave_cifrada = cifrarPem(keyPem);
    campos.pfx_senha_cifrada = null;
    if (naVercel()) {
      // Disco efêmero: nada de PEM em claro em /tmp; só o marcador.
      campos.pfx_path = MARCADOR_CIFRADO;
    } else {
      // Fora da Vercel mantém também o par PEM local (600) como fallback
      // e pfx_path apontando para o .crt, como antes da migração 008.
      const destinoCrt = path.join(dirBancos(), `conta_${id}.crt`);
      const destinoKey = path.join(dirBancos(), `conta_${id}.key`);
      gravarArquivo600(destinoCrt, crtPem);
      gravarArquivo600(destinoKey, keyPem);
      campos.pfx_path = destinoCrt;
    }
  }
  await query(
    "INSERT INTO banco_api (conta_id, banco, ambiente, client_id, segredo_cifrado, pfx_path, pfx_senha_cifrada, " +
    "cert_cifrado, chave_cifrada, conta_corrente, titular, valido_ate, ativo, atualizado_em) " +
    "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) " +
    "ON CONFLICT(conta_id) DO UPDATE SET banco=excluded.banco, ambiente=excluded.ambiente, client_id=excluded.client_id, " +
    "segredo_cifrado=excluded.segredo_cifrado, pfx_path=excluded.pfx_path, pfx_senha_cifrada=excluded.pfx_senha_cifrada, " +
    "cert_cifrado=excluded.cert_cifrado, chave_cifrada=excluded.chave_cifrada, " +
    "conta_corrente=excluded.conta_corrente, titular=excluded.titular, valido_ate=excluded.valido_ate, " +
    "ativo=excluded.ativo, atualizado_em=excluded.atualizado_em",
    [id, campos.banco, campos.ambiente, campos.client_id, campos.segredo_cifrado, campos.pfx_path,
     campos.pfx_senha_cifrada, campos.cert_cifrado, campos.chave_cifrada, campos.conta_corrente,
     campos.titular, campos.valido_ate, campos.ativo, agoraIso()]);
  TOKENS.delete(`inter:${id}`);
  return integracao(id);
}

function pctCobranca(v, nome, teto) {
  if (v === null || v === undefined || s(v).trim() === "") return null;
  const t = typeof v === "number" ? v : Number(s(v).trim().replace(",", "."));
  if (!Number.isFinite(t)) throw new ApiError(`${nome}: informe um percentual entre 0 e ${teto}%.`);
  if (t < 0 || t > teto) throw new ApiError(`${nome}: entre 0 e ${teto}%.`);
  const r = Math.round(t * 10000) / 10000; // round4
  return r === 0 ? null : r;
}
async function salvarCobranca(contaId, d0) {
  const d = asMap(d0);
  const ag = soDig(d.agencia), cc = soDig(d.conta);
  if (ag.length !== 4) throw new ApiError("Agência: 4 números.");
  if (cc.length < 2 || cc.length > 8) throw new ApiError("Conta: número com o dígito (ex.: 99421-6).");
  const carteira = soDig(d.carteira) || CARTEIRA_PADRAO;
  const especie = soDig(d.especie) || ESPECIE_PADRAO;
  const multa = pctCobranca(d.multa_pct, "Multa", 2);
  const juros = pctCobranca(d.juros_mes_pct, "Juros ao mês", 10);
  await query(
    "INSERT INTO banco_cobranca (conta_id, agencia, conta, carteira, chave_pix, multa_pct, juros_mes_pct, especie, atualizado_em) " +
    "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(conta_id) DO UPDATE SET agencia=excluded.agencia, conta=excluded.conta, " +
    "carteira=excluded.carteira, chave_pix=excluded.chave_pix, multa_pct=excluded.multa_pct, " +
    "juros_mes_pct=excluded.juros_mes_pct, especie=excluded.especie, atualizado_em=excluded.atualizado_em",
    [contaId, ag, `${cc.slice(0, -1)}-${cc.slice(-1)}`, carteira, s(d.chave_pix).trim(),
     multa, juros, especie, agoraIso()]);
  return cobrancaCfg(contaId);
}
/** id_beneficiario / statement_id: agência(4) + conta(7, com zeros) + dígito. */
function idsItau(cfg) {
  const ag = soDig(cfg.agencia), cc = soDig(cfg.conta);
  if (ag.length !== 4 || cc.length < 2) {
    throw new ApiError("Preencha agência e conta do Itaú (botão API da conta, na Conciliação).");
  }
  const sem = cc.slice(0, -1);
  return ag + sem.padStart(7, "0") + cc.slice(-1);
}

const limpoAssunto = (v) => corte(s(v).replace(/[^A-Za-z0-9 .-]/g, ""), 60).trim();
async function assuntoItau(conta) {
  const raw = await one("SELECT dados FROM fiscal_empresas WHERE empresa=$1", [conta.empresa]);
  const dados = asMap(jsonSeguro(raw ? raw.dados : null, {}));
  return [
    limpoAssunto(ou(dados.razao, conta.empresa)),
    limpoAssunto(ou(dados.municipio, "Sorocaba")),
    limpoAssunto(ou(dados.uf, "SP")),
  ];
}
/** (client_secret, certificado PEM) da resposta do Itaú — texto "Secret: …" + PEM, ou JSON. */
function lerRespostaCertificado(texto) {
  const d = asMap(jsonSeguro(texto, null));
  const sec = ou(d.client_secret, ou(d.secret, d.clientSecret));
  const crt = s(ou(d.certificate, ou(d.certificado, "")));
  if (truthy(sec) && crt.includes("BEGIN CERTIFICATE")) return [str(sec), crt];
  const m = /secret\s*[:=]\s*"?([A-Za-z0-9._~+/=-]+)/i.exec(s(texto));
  const c = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/.exec(s(texto));
  if (!m || !c) {
    throw new ApiError("A resposta do Itaú não trouxe o certificado e a senha (client secret). Nada foi gravado.");
  }
  return [m[1], c[0]];
}
/** Credencial + token provisório -> chave nova, CSR ao Itaú, client_secret e par PEM protegido. */
async function ativarItau(conta, servico, clientId0, token0) {
  if (!SERVICOS[servico]) throw new ApiError("Escolha qual API do Itaú esta credencial libera.");
  const clientId = s(clientId0).trim(), token = s(token0).trim();
  if (!clientId || !token) throw new ApiError("Cole a CREDENCIAL e o TOKEN que vieram no e-mail do Itaú.");
  // Antes de consumir o token provisório (uso único, 7 dias): se não dá
  // para cifrar/guardar o certificado que o Itaú vai gerar, para aqui.
  exigirChaveOuErro();
  const [razao, cidade, uf] = await assuntoItau(conta);
  const { csrPem, chavePem } = gerarCsr([
    ["CN", clientId], ["OU", razao], ["L", cidade], ["ST", uf], ["C", "BR"],
  ]);
  let segredo, crtPem, titular, validoAte;
  if (_simulado()) {
    // Sem rede: credencial local marcada como simulada (inutilizável fora do teste).
    segredo = "SIMULADO";
    crtPem = "SIMULADO\n";
    titular = "SIMULADO";
    validoAte = somarDiasIso(hojeIso(), 365);
  } else {
    const r = await requisitar({
      metodo: "POST", url: ITAU.certificado, corpo: csrPem,
      headers: { "Content-Type": "text/plain", Authorization: `Bearer ${token}` },
      timeoutMs: 60000,
    });
    if (r.codigo >= 400) {
      if (r.codigo === 401 || r.codigo === 403) {
        throw new ApiError("O Itaú recusou o token provisório: ele vale 7 dias e só pode ser usado uma vez. " +
          "Peça um novo à Implantação Técnica do Itaú.");
      }
      throw new ApiError(`O Itaú não gerou o certificado (HTTP ${r.codigo}): ${corte(r.corpo, 300)}`);
    }
    [segredo, crtPem] = lerRespostaCertificado(r.corpo);
    const info = infoCertificado(crtPem);
    titular = info.titular;
    validoAte = info.valido_ate;
  }
  const crtFinal = crtPem.endsWith("\n") ? crtPem : `${crtPem}\n`;
  // Cifra antes de gravar: segredo, certificado e chave vão cifrados
  // para o Postgres (migração 008); na Vercel nenhum PEM em claro em disco.
  const segredoCifrado = protegerBanco(segredo);
  const certCifrado = cifrarPem(crtFinal);
  const chaveCifrada = cifrarPem(chavePem);
  let pfxPath = MARCADOR_CIFRADO;
  if (!naVercel()) {
    // Fora da Vercel mantém também o par PEM local (600) como fallback.
    const destinoCrt = path.join(dirBancos(), `itau_${conta.id}_${servico}.crt`);
    const destinoKey = path.join(dirBancos(), `itau_${conta.id}_${servico}.key`);
    gravarArquivo600(destinoCrt, crtFinal);
    gravarArquivo600(destinoKey, chavePem);
    pfxPath = destinoCrt;
  }
  await query(
    "INSERT INTO banco_cred (conta_id, servico, client_id, segredo_cifrado, pfx_path, pfx_senha_cifrada, " +
    "cert_cifrado, chave_cifrada, titular, valido_ate, atualizado_em) " +
    "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT(conta_id, servico) DO UPDATE SET client_id=excluded.client_id, " +
    "segredo_cifrado=excluded.segredo_cifrado, pfx_path=excluded.pfx_path, pfx_senha_cifrada=excluded.pfx_senha_cifrada, " +
    "cert_cifrado=excluded.cert_cifrado, chave_cifrada=excluded.chave_cifrada, " +
    "titular=excluded.titular, valido_ate=excluded.valido_ate, atualizado_em=excluded.atualizado_em",
    [conta.id, servico, clientId, segredoCifrado, pfxPath, null, certCifrado, chaveCifrada,
     titular, validoAte, agoraIso()]);
  TOKENS.delete(`itau:${conta.id}|${servico}`);
  return credenciaisItau(conta.id);
}

async function salvarItau(conta, body) {
  const id = conta.id;
  const querAtivar = s(body.token_temporario).trim() !== "";
  if (querAtivar) {
    // Valida antes de gravar a cobrança para não consumir token à toa —
    // inclusive a chave dos segredos (na Vercel, LUMERIS_CHAVE válida).
    if (!SERVICOS[s(body.servico)]) throw new ApiError("Escolha qual API do Itaú esta credencial libera.");
    if (!s(body.client_id).trim()) throw new ApiError("Cole a CREDENCIAL e o TOKEN que vieram no e-mail do Itaú.");
    exigirChaveOuErro();
  }
  if (truthy(body.cobranca)) await salvarCobranca(id, body.cobranca);
  if (querAtivar) await ativarItau(conta, s(body.servico), body.client_id, body.token_temporario);
  let ligar = truthy(body.ativo) ? 1 : 0;
  if (ligar === 1) {
    const cred = await one("SELECT 1 AS ok FROM banco_cred WHERE conta_id=$1 AND servico='extrato'", [id]);
    if (!cred) ligar = 0; // sem credencial de extrato, ligar é ignorado (Java)
  }
  await query(
    "INSERT INTO banco_api (conta_id, banco, ambiente, ativo, atualizado_em) VALUES ($1,$2,$3,$4,$5) " +
    "ON CONFLICT(conta_id) DO UPDATE SET banco=excluded.banco, ambiente=excluded.ambiente, " +
    "ativo=excluded.ativo, atualizado_em=excluded.atualizado_em",
    [id, "itau", "producao", ligar, agoraIso()]);
  return integracao(id);
}

async function salvarIntegracao(contaId, body0, quem, ip) {
  void quem; void ip; // trilha de configuração fica na rota, como no Java
  const conta = await contaFin(contaId);
  const banco = bancoDerivado(conta.banco);
  const body = asMap(body0);
  if (banco === "itau") return salvarItau(conta, body);
  if (banco !== "inter") {
    throw new ApiError("Por enquanto só o Inter e o Itaú têm busca automática pela API.");
  }
  return salvarInter(conta, body);
}

// ------------------------------------------------------------------ rede (mTLS) — único ponto que fala com banco
function abrirSegredoOuErro(cifrado) {
  try {
    return abrirSegredo(s(cifrado));
  } catch (e) {
    throw new ApiError(e.message);
  }
}
/**
 * Opções TLS a partir da credencial, nesta ordem:
 * 1. par PEM cifrado no Postgres (cert_cifrado/chave_cifrada), decifrado
 *    só em memória — caminho normal na Vercel e fora dela;
 * 2. fora da Vercel, arquivo local antigo (par .crt+.key ou PFX + senha
 *    decifrada de pfx_senha_cifrada), para credencial só com arquivo;
 * 3. na Vercel sem colunas cifradas: erro claro pedindo recadastrar
 *    (arquivo em disco efêmero não é fonte confiável de certificado).
 */
function tlsDaCredencial(cred) {
  const c = cred || {};
  if (temParCifrado(c)) {
    return { cert: decifrarPem(c.cert_cifrado), key: decifrarPem(c.chave_cifrada) };
  }
  if (truthy(c.cert_cifrado) || truthy(c.chave_cifrada)) {
    throw new ApiError(
      "Certificado do banco incompleto no servidor (só metade do par cifrado): recadastre o certificado.");
  }
  if (naVercel()) {
    throw new ApiError(
      "Certificado do banco ainda não está guardado cifrado neste servidor (Vercel): " +
      "recadastre o certificado para ele ficar cifrado no banco de dados — no Inter, envie " +
      "o .crt e a .key de novo; no Itaú, gere a credencial de novo com um token provisório novo.");
  }
  const caminho = s(c.pfx_path);
  if (!caminho || caminho === MARCADOR_CIFRADO) {
    throw new ApiError("Certificado do banco não encontrado no servidor: envie o certificado de novo.");
  }
  try {
    if (/\.(crt|pem)$/i.test(caminho)) {
      return { cert: fs.readFileSync(caminho), key: fs.readFileSync(caminho.replace(/\.(crt|pem)$/i, ".key")) };
    }
    const tls = { pfx: fs.readFileSync(caminho) };
    if (truthy(c.pfx_senha_cifrada)) tls.passphrase = abrirSegredoOuErro(c.pfx_senha_cifrada);
    return tls;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError("Certificado do banco não encontrado no servidor: envie o certificado de novo.");
  }
}
/**
 * Chamada HTTPS (com mTLS quando `tls` vem). Devolve {codigo, corpo}.
 * Recusa rodar em modo simulado: simulado nunca toca a rede.
 */
function requisitar({ metodo, url, corpo = null, headers = {}, form = false, tls = null, timeoutMs = 120000 }) {
  if (_simulado()) throw new ApiError("Modo simulado: chamada externa ao banco bloqueada.");
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const cab = { ...headers };
    let dados = null;
    if (corpo !== null && corpo !== undefined) {
      dados = Buffer.from(String(corpo), "utf8");
      if (!cab["Content-Type"]) cab["Content-Type"] = form ? "application/x-www-form-urlencoded" : "application/json";
      cab["Content-Length"] = dados.length;
    }
    const req = https.request({
      method: metodo, hostname: u.hostname, port: u.port || 443,
      path: u.pathname + u.search, headers: cab, ...(tls || {}),
      timeout: timeoutMs,
    }, (res) => {
      const partes = [];
      let total = 0;
      res.on("data", (p) => {
        total += p.length;
        if (total > 20 * 1024 * 1024) { req.destroy(new Error("resposta grande demais")); return; }
        partes.push(p);
      });
      res.on("end", () => resolve({ codigo: res.statusCode, corpo: Buffer.concat(partes).toString("utf8") }));
    });
    req.on("timeout", () => req.destroy(new Error("tempo esgotado")));
    req.on("error", (e) => {
      const m = s(e.message).toLowerCase();
      if (m.includes("password") || m.includes("mac") || m.includes("bad decrypt")) {
        reject(new ApiError("Senha do certificado incorreta: envie o certificado de novo."));
      } else if (m.includes("ssl") || m.includes("tls") || m.includes("certificate") || m.includes("handshake") ||
                 m.includes("alert") || m.includes("epipe") || m.includes("econnreset")) {
        reject(new ApiError("O servidor recusou a conexão com o certificado (verifique se é o certificado certo e se está válido)."));
      } else {
        reject(new ApiError(`Falha na comunicação com o servidor: ${e.message}`));
      }
    });
    if (dados) req.write(dados);
    req.end();
  });
}
const formEncode = (m) => Object.entries(m)
  .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(s(v))}`).join("&");

/** Mensagem de erro do banco (JSON), truncada; nunca inclui segredo nosso. */
function msgBanco(resp) {
  const d = jsonSeguro(resp, null);
  if (d && typeof d === "object" && !Array.isArray(d)) {
    const det = [];
    for (const x of asList(ou(d.campos, ou(d.fields, [])))) {
      const xm = asMap(x);
      det.push(`${str(ou(xm.campo, xm.field))}: ${str(ou(xm.mensagem, xm.message))}`);
    }
    const base = ou(d.mensagem, ou(d.message, ou(d.detail, d.title)));
    const b = truthy(base) ? str(base) : corte(JSON.stringify(d), 200);
    return b + (det.length ? ` (${det.join("; ")})` : "");
  }
  return corte(s(resp), 200);
}

// ------------------------------------------------------------------ credenciais
// Há algum certificado cadastrado (cifrado, arquivo ou marcador)? A
// utilizabilidade/erro específico é de tlsDaCredencial (ex.: na Vercel
// sem colunas cifradas, o erro pede recadastrar em vez de "sem credencial").
const temAlgumCertificado = (cred) => !!(cred &&
  (truthy(cred.cert_cifrado) || truthy(cred.chave_cifrada) || truthy(cred.pfx_path)));
async function credInter(contaId) {
  const r = await one("SELECT * FROM banco_api WHERE conta_id=$1", [contaId]);
  if (!r || !temAlgumCertificado(r) || !truthy(r.segredo_cifrado)) {
    throw new ApiError("Esta conta ainda não tem as credenciais da API do banco.");
  }
  return { ...r, segredo: abrirSegredoOuErro(r.segredo_cifrado) };
}
async function credItau(contaId, servico) {
  for (const serv of [servico, RESERVA[servico]]) {
    if (!serv) continue;
    const r = await one("SELECT * FROM banco_cred WHERE conta_id=$1 AND servico=$2", [contaId, serv]);
    if (r && temAlgumCertificado(r) && truthy(r.segredo_cifrado)) {
      return { ...r, segredo: abrirSegredoOuErro(r.segredo_cifrado), servico };
    }
  }
  const rotulo = servico === "extrato" ? "extrato" : SERVICOS[servico];
  throw new ApiError(`Esta conta ainda não tem a credencial do Itaú para ${rotulo}.`);
}

// ------------------------------------------------------------------ Inter
async function tokenInter(cred) {
  const chave = `inter:${cred.conta_id}`;
  const t = TOKENS.get(chave);
  const agoraS = Date.now() / 1000;
  if (t && t.expiraEm > agoraS + 60) return t.token;
  const base = INTER_BASE[ou(cred.ambiente, "producao")] || INTER_BASE.producao;
  const r = await requisitar({
    metodo: "POST", url: `${base}/oauth/v2/token`, form: true, tls: tlsDaCredencial(cred),
    corpo: formEncode({
      client_id: s(cred.client_id), client_secret: cred.segredo,
      grant_type: "client_credentials", scope: "extrato.read",
    }),
    timeoutMs: 30000,
  });
  if (r.codigo !== 200) {
    throw new ApiError(`O Inter recusou o acesso (HTTP ${r.codigo}): ${msgBanco(r.corpo)} — confira Client ID, ` +
      "Client Secret, o certificado e se a integração tem a permissão de extrato.");
  }
  const d = asMap(jsonSeguro(r.corpo, {}));
  const token = str(d.access_token);
  TOKENS.set(chave, { token, expiraEm: agoraS + toInt(ou(d.expires_in, 3600)) });
  return token;
}
async function getInter(cred, caminho) {
  const base = INTER_BASE[ou(cred.ambiente, "producao")] || INTER_BASE.producao;
  const chamar = async () => {
    const headers = { Authorization: `Bearer ${await tokenInter(cred)}` };
    if (truthy(cred.conta_corrente)) headers["x-conta-corrente"] = str(cred.conta_corrente);
    return requisitar({ metodo: "GET", url: base + caminho, headers, tls: tlsDaCredencial(cred) });
  };
  let r = await chamar();
  if (r.codigo === 401) { // token vencido/revogado: renova uma vez
    TOKENS.delete(`inter:${cred.conta_id}`);
    r = await chamar();
  }
  if (r.codigo !== 200) {
    throw new ApiError(`O Inter não devolveu os dados (HTTP ${r.codigo}): ${msgBanco(r.corpo)}`);
  }
  return asMap(jsonSeguro(r.corpo, {}));
}
/** Transações da API -> linhas do extrato no padrão do CSV do Inter (Título: "descrição"). */
function linhasInter(transacoes) {
  const out = [];
  for (const o of asList(transacoes)) {
    const t = asMap(o);
    let v = num(s(ou(t.valor, "0")).replace(",", "."));
    v = s(t.tipoOperacao).toUpperCase() === "D" ? -Math.abs(v) : Math.abs(v);
    const data = corte(s(ou(t.dataEntrada, ou(t.dataTransacao, ou(t.dataInclusao, "")))), 10);
    if (!data || Math.abs(v) < 0.005) continue;
    const tit = s(t.titulo).trim(), desc = s(t.descricao).trim();
    const d = tit && desc ? `${tit}: "${desc}"` : (tit || desc);
    out.push({ data, descricao: d, valor: round2(v) });
  }
  return out;
}

// ------------------------------------------------------------------ Itaú (chamadas)
async function tokenItau(cred) {
  const chave = `itau:${cred.conta_id}|${cred.servico}`;
  const t = TOKENS.get(chave);
  const agoraS = Date.now() / 1000;
  if (t && t.expiraEm > agoraS + 60) return t.token;
  const r = await requisitar({
    metodo: "POST", url: ITAU.token, form: true, tls: tlsDaCredencial(cred),
    corpo: formEncode({
      grant_type: "client_credentials", client_id: s(cred.client_id), client_secret: cred.segredo,
    }),
    timeoutMs: 30000,
  });
  if (r.codigo !== 200) {
    throw new ApiError(`O Itaú recusou o acesso (HTTP ${r.codigo}): ${msgBanco(r.corpo)} — confira se a credencial ` +
      "está ativa (o Itaú leva até 2 dias úteis para liberar depois de gerar o certificado).");
  }
  const d = asMap(jsonSeguro(r.corpo, {}));
  const token = str(d.access_token);
  TOKENS.set(chave, { token, expiraEm: agoraS + toInt(ou(d.expires_in, 300)) });
  return token;
}
async function apiItau(cred, metodo, url, corpoObj) {
  const chamar = async () => requisitar({
    metodo, url, tls: tlsDaCredencial(cred),
    corpo: corpoObj === null || corpoObj === undefined ? null : JSON.stringify(corpoObj),
    headers: {
      Authorization: `Bearer ${await tokenItau(cred)}`,
      "x-itau-apikey": s(cred.client_id),
      "x-itau-correlationID": crypto.randomUUID(),
      "x-itau-flowID": crypto.randomUUID(),
    },
  });
  let r = await chamar();
  if (r.codigo === 401) {
    TOKENS.delete(`itau:${cred.conta_id}|${cred.servico}`);
    r = await chamar();
  }
  return r;
}

// Interpretação heurística recursiva do extrato/saldo do Itaú (como no Java).
const K_VALOR = ["amount", "value", "valor", "transaction_amount", "event_amount", "valor_lancamento"];
const K_DATA = ["date", "event_date", "transaction_date", "booking_date", "data", "data_lancamento", "accounting_date"];
const K_DESC = ["description", "event_description", "descricao", "title", "history", "historico", "complement", "complemento"];
const K_TIPO = ["credit_debit_type", "credit_debit_indicator", "indicator", "nature", "type", "tipo", "operation_type"];
const K_SALDO = ["available_amount", "available_balance", "availableAmount", "saldo_disponivel", "available", "balance", "amount"];
function primeiro(d, chaves) {
  for (const k of chaves) {
    if (Object.prototype.hasOwnProperty.call(d, k) && !vazio(d[k])) {
      let v = d[k];
      if (v && typeof v === "object" && !Array.isArray(v)) v = "value" in v ? v.value : v.amount;
      return v;
    }
  }
  return null;
}
function andarEventos(x, achados) {
  if (x && typeof x === "object" && !Array.isArray(x)) {
    if (primeiro(x, K_VALOR) !== null && truthy(primeiro(x, K_DATA))) { achados.push(x); return; }
    for (const v of Object.values(x)) andarEventos(v, achados);
  } else if (Array.isArray(x)) {
    for (const v of x) andarEventos(v, achados);
  }
}
const numeroBanco = (v) => (typeof v === "number" ? v : num(str(v).replace(",", ".")));
function linhasItau(resposta) {
  const evs = [];
  andarEventos(resposta, evs);
  const out = [];
  for (const e of evs) {
    let v = numeroBanco(primeiro(e, K_VALOR));
    const tipo = s(primeiro(e, K_TIPO)).trim().toLowerCase();
    if (["d", "debit", "debito", "débito", "saida", "saída"].includes(tipo) || tipo.startsWith("deb")) v = -Math.abs(v);
    else if (["c", "credit", "credito", "crédito", "entrada"].includes(tipo) || tipo.startsWith("cred")) v = Math.abs(v);
    const data = corte(str(primeiro(e, K_DATA)), 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || Math.abs(v) < 0.005) continue;
    out.push({ data, descricao: corte(s(ou(primeiro(e, K_DESC), "Itaú")).trim(), 200), valor: round2(v) });
  }
  return out;
}
function saldoDe(x) {
  if (x && typeof x === "object" && !Array.isArray(x)) {
    for (const k of K_SALDO) {
      if (Object.prototype.hasOwnProperty.call(x, k) && !vazio(x[k])) {
        let v = x[k];
        if (v && typeof v === "object" && !Array.isArray(v)) v = "value" in v ? v.value : v.amount;
        if (!vazio(v) && typeof v !== "object") return numeroBanco(v);
      }
    }
    for (const v of Object.values(x)) {
      const r = saldoDe(v);
      if (r !== null) return r;
    }
  } else if (Array.isArray(x)) {
    for (const v of x) {
      const r = saldoDe(v);
      if (r !== null) return r;
    }
  }
  return null;
}
/** Primeiro valor de qualquer uma das chaves, em qualquer nível da resposta. */
function achar(d, chaves) {
  if (d && typeof d === "object" && !Array.isArray(d)) {
    for (const k of chaves) {
      if (!vazio(d[k])) return d[k];
    }
    for (const v of Object.values(d)) {
      const r = achar(v, chaves);
      if (!vazio(r)) return r;
    }
  } else if (Array.isArray(d)) {
    for (const v of d) {
      const r = achar(v, chaves);
      if (!vazio(r)) return r;
    }
  }
  return null;
}

// ------------------------------------------------------------------ sincronizar
async function gravarSaldo(contaId, data, saldo, bloqueado, limite) {
  await query(
    "INSERT INTO banco_saldo (conta_id, data, saldo, bloqueado, limite, consultado_em) VALUES ($1,$2,$3,$4,$5,$6) " +
    "ON CONFLICT(conta_id, data) DO UPDATE SET saldo=excluded.saldo, " +
    "bloqueado=COALESCE(excluded.bloqueado, banco_saldo.bloqueado), " +
    "limite=COALESCE(excluded.limite, banco_saldo.limite), consultado_em=excluded.consultado_em",
    [contaId, data, round2(saldo), bloqueado ?? null, limite ?? null, agoraIso()]);
}
async function statusSync(contaId, banco, erro) {
  await query(
    "INSERT INTO banco_api (conta_id, banco, ambiente, ativo, ultimo_sync, ultimo_erro, atualizado_em) " +
    "VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(conta_id) DO UPDATE SET ultimo_sync=excluded.ultimo_sync, " +
    "ultimo_erro=excluded.ultimo_erro, atualizado_em=excluded.atualizado_em",
    [contaId, banco, "producao", 0, agoraIso(), erro ? corte(s(erro), 400) : null, agoraIso()]);
}

async function sincronizarSimulado(conta, banco) {
  const hoje = hojeIso();
  const linhas = [
    { data: hoje, descricao: "SIMULADO recebimento", valor: 1000.0 },
    { data: hoje, descricao: "SIMULADO pagamento", valor: -250.5 },
    { data: somarDiasIso(hoje, -1), descricao: "SIMULADO tarifa", valor: -49.9 },
  ];
  const nome = banco === "itau" ? "Itaú" : "Inter";
  const g = await obterGravarLinhas()(conta.id, rotuloApi(nome), linhas, null, false);
  const saldo = 12345.67;
  await gravarSaldo(conta.id, hoje, saldo, null, null);
  await statusSync(conta.id, banco === "itau" ? "itau" : "inter", null);
  return { conta_id: conta.id, lidas: linhas.length, novas: g.novas, repetidas: g.repetidas, saldo };
}

async function sincronizarInter(conta) {
  const hoje = hojeIso();
  const cred = await credInter(conta.id);
  const ini = somarDiasIso(hoje, -Math.min(DIAS_BUSCA, 89));
  const ext = await getInter(cred, `/banking/v2/extrato?dataInicio=${ini}&dataFim=${hoje}`);
  const linhas = linhasInter(ext.transacoes);
  const g = await obterGravarLinhas()(conta.id, rotuloApi("Inter"), linhas, null, false);
  const sal = await getInter(cred, "/banking/v2/saldo");
  let bloqueado = 0;
  for (const k of ["bloqueadoCheque", "bloqueadoJudicialmente", "bloqueadoAdministrativo"]) bloqueado += num(sal[k]);
  await gravarSaldo(conta.id, hoje, num(sal.disponivel), bloqueado, num(sal.limite));
  const ontem = somarDiasIso(hoje, -1);
  const jaTem = await one("SELECT 1 AS ok FROM banco_saldo WHERE conta_id=$1 AND data=$2", [conta.id, ontem]);
  if (!jaTem) {
    const so = await getInter(cred, `/banking/v2/saldo?dataSaldo=${ontem}`);
    await gravarSaldo(conta.id, ontem, num(so.disponivel), null, null);
  }
  await statusSync(conta.id, "inter", null);
  return { conta_id: conta.id, lidas: linhas.length, novas: g.novas, repetidas: g.repetidas, saldo: num(sal.disponivel) };
}

async function sincronizarItau(conta) {
  const hoje = hojeIso();
  const cred = await credItau(conta.id, "extrato");
  const sid = idsItau(await cobrancaCfg(conta.id));
  const ini = somarDiasIso(hoje, -Math.min(DIAS_BUSCA, 89));
  const linhas = [];
  for (let pagina = 1; pagina <= 20; pagina++) {
    const q = formEncode({
      type: "current_account", start_date: ini, end_date: hoje, page_size: 200, page: pagina,
    });
    const r = await apiItau(cred, "GET", `${ITAU.extrato}/statements/${sid}?${q}`, null);
    if (r.codigo !== 200) {
      throw new ApiError(`O Itaú não devolveu o extrato (HTTP ${r.codigo}): ${msgBanco(r.corpo)}`);
    }
    const d = jsonSeguro(r.corpo, {});
    const novas = linhasItau(d);
    linhas.push(...novas);
    const pag = asMap(ou(asMap(d).pagination, ou(asMap(d).paginacao, {})));
    const total = Math.trunc(num(ou(pag.total_pages, ou(pag.totalPages, ou(pag.total_paginas, 1)))));
    if (pagina >= total || novas.length === 0) break;
  }
  const g = await obterGravarLinhas()(conta.id, rotuloApi("Itaú"), linhas, null, false);
  let saldo = null;
  const r = await apiItau(cred, "GET", `${ITAU.extrato}/balances`, null);
  if (r.codigo === 200) {
    saldo = saldoDe(jsonSeguro(r.corpo, {}));
    if (saldo !== null) await gravarSaldo(conta.id, hoje, saldo, null, null);
  }
  await statusSync(conta.id, "itau",
    saldo !== null ? null : "Extrato lido; o saldo não veio no formato esperado (conferir).");
  return { conta_id: conta.id, lidas: linhas.length, novas: g.novas, repetidas: g.repetidas, saldo };
}

/** Busca extrato (7 dias, janela até 89) e saldo; grava só o que é novo. */
async function sincronizar(contaId, quem, ip) {
  void quem; void ip;
  const conta = await contaFin(contaId);
  const banco = bancoDerivado(conta.banco);
  try {
    if (_simulado()) return await sincronizarSimulado(conta, banco);
    if (banco === "itau") return await sincronizarItau(conta);
    return await sincronizarInter(conta); // demais bancos caem no erro de credencial, como no Java
  } catch (e) {
    const erro = e instanceof ApiError ? e : new ApiError(s(e.message) || "Falha ao sincronizar com o banco.");
    try { await statusSync(conta.id, banco === "itau" ? "itau" : "inter", erro.message); } catch { /* status é secundário */ }
    throw erro;
  }
}

// ------------------------------------------------------------------ boleto: pagador
const nomeChave = (v) => s(v).normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
function tomadorDaLinha(r) {
  const m = { ...asMap(jsonSeguro(r.dados, {})) };
  m.nome = r.nome;
  m.cpf_cnpj = r.cpf_cnpj;
  return m;
}
async function tomadorPorNome(cliente) {
  const chave = nomeChave(s(cliente).replace(/\s*\([^)]*\)\s*$/, ""));
  if (!chave) return null;
  for (const t of await all("SELECT * FROM fiscal_tomadores ORDER BY atualizado_em DESC")) {
    if (nomeChave(t.nome) === chave) return tomadorDaLinha(t);
  }
  return null;
}
/** Pagador bruto: cliente ligado ao projeto, última nota do projeto ou mesmo nome em fiscal_tomadores. */
async function tomadorBoleto(origem, ref, cliente) {
  const projetos = ["instalacao", "manutencao", "continua", "seguros"];
  if (projetos.includes(origem) && /^\d+$/.test(s(ref).trim())) {
    const rid = Number(s(ref).trim());
    const proj = await one(`SELECT * FROM ${origem} WHERE id=$1`, [rid]);
    if (proj) {
      const nome = s(proj.cliente).trim().replace(/\s*\([^)]*\)\s*$/, "").trim();
      let cid = proj.cliente_id;
      if (!truthy(cid) && origem === "continua" && truthy(proj.contrato_id)) {
        const c2 = await one("SELECT cliente_id FROM preventiva WHERE id=$1", [proj.contrato_id]);
        cid = c2 ? c2.cliente_id : null;
      }
      if (truthy(cid)) {
        const t = await one("SELECT * FROM fiscal_tomadores WHERE id=$1", [toInt(cid)]);
        if (t) return tomadorDaLinha(t);
      }
      const nota = await one(
        "SELECT tomador FROM fiscal_notas WHERE vinc_tab=$1 AND vinc_ref=$2 AND tomador IS NOT NULL ORDER BY id DESC LIMIT 1",
        [origem, rid]);
      if (nota && truthy(asMap(jsonSeguro(nota.tomador, {})).cpf_cnpj)) {
        return asMap(jsonSeguro(nota.tomador, {}));
      }
      const porNome = await tomadorPorNome(nome);
      if (porNome) return porNome;
      return nome ? { nome } : {};
    }
  }
  const porNome = await tomadorPorNome(cliente);
  if (porNome) return porNome;
  return { nome: cliente };
}
function normalizarPagador(tom, cliente) {
  const doc = soDig(ou(tom.cpf_cnpj, tom.doc));
  return {
    nome: corte(str(ou(tom.nome, cliente)), 50),
    doc,
    logradouro: corte(`${str(tom.logradouro)}, ${str(ou(tom.numero, "SN"))}`, 45),
    bairro: corte(s(tom.bairro), 15),
    cidade: corte(str(ou(tom.municipio, tom.cidade)), 20),
    uf: corte(str(tom.uf).toUpperCase(), 2),
    cep: soDig(tom.cep),
    email: ou(tom.email, ""),
    _bruto: tom,
  };
}
async function pagadorValidado(origem, ref, cliente) {
  const tom = await tomadorBoleto(origem, ref, cliente);
  const pag = normalizarPagador(tom, cliente);
  const falta = [];
  if (pag.doc.length !== 11 && pag.doc.length !== 14) falta.push("CPF/CNPJ");
  if (pag.cep.length !== 8) falta.push("CEP");
  if (!truthy(tom.logradouro)) falta.push("endereço");
  if (!truthy(ou(tom.municipio, tom.cidade))) falta.push("cidade");
  if (!truthy(tom.uf)) falta.push("UF");
  if (falta.length) {
    throw new ApiError(`Cadastro do cliente "${str(ou(tom.nome, cliente))}" incompleto para o boleto: falta ` +
      `${falta.join(", ")}. Complete em Projetos › Clientes e gere de novo.`);
  }
  delete pag._bruto;
  return pag;
}
async function pagadorSimulado(body, origem, ref, cliente) {
  // Simulado não exige pagador completo e não inventa documento: usa o
  // body.pagador se vier, senão o cadastro se existir, senão só o nome.
  let tom = asMap(body.pagador);
  if (!Object.keys(tom).length) {
    try { tom = await tomadorBoleto(origem, ref, cliente); } catch { tom = {}; }
  }
  const pag = normalizarPagador(tom, cliente);
  delete pag._bruto;
  if (!truthy(tom.logradouro)) pag.logradouro = "";
  pag.simulado = true;
  return pag;
}

// ------------------------------------------------------------------ boleto: conta pronta e payload
async function contasProntas(empresa) {
  const rows = await all(
    "SELECT b.conta_id FROM banco_cobranca b JOIN contas_fin c ON c.id=b.conta_id " +
    "WHERE c.ativa=1 AND UPPER(c.empresa)=UPPER($1)", [s(empresa)]);
  const ids = [];
  for (const r of rows) {
    const cred = await one(
      "SELECT 1 AS ok FROM banco_cred WHERE conta_id=$1 AND servico IN ('cobranca','pix')", [r.conta_id]);
    if (cred) ids.push(r.conta_id);
  }
  return ids;
}
async function contaCobranca(empresa, contaId) {
  const ids = await contasProntas(empresa);
  if (!vazio(contaId)) {
    const cid = idNum(contaId, "Conta não encontrada.");
    if (!ids.includes(cid)) {
      throw new ApiError("Esta conta não está pronta para boleto (credencial de Cobrança do Itaú e dados da conta).");
    }
    return cid;
  }
  if (!ids.length) {
    throw new ApiError(`A ${truthy(empresa) ? str(empresa) : "empresa"} ainda não tem conta Itaú pronta para boleto: ` +
      "ative a credencial de Cobrança na Conciliação (botão API da conta Itaú).");
  }
  return ids[0];
}
async function contaSimulada(empresa, contaId) {
  if (!vazio(contaId)) return (await contaFin(contaId)).id;
  const prontas = await contasProntas(empresa).catch(() => []);
  if (prontas.length) return prontas[0];
  const daEmpresa = await one(
    "SELECT id FROM contas_fin WHERE ativa=1 AND UPPER(empresa)=UPPER($1) ORDER BY ordem, id LIMIT 1", [s(empresa)]);
  if (daEmpresa) return daEmpresa.id;
  const qualquer = await one("SELECT id FROM contas_fin WHERE ativa=1 ORDER BY ordem, id LIMIT 1");
  if (qualquer) return qualquer.id;
  throw new ApiError("Nenhuma conta financeira ativa para o boleto simulado.");
}
const valor17 = (v) => String(Math.round(num(v) * 100)).padStart(17, "0");
const pct12 = (p) => String(Math.round(num(p) * 100000)).padStart(12, "0");
/** Corpo do POST /boletos (Cobrança v2, BoleCode): centavos 17 dígitos, percentuais 12 (5 decimais). */
function payloadBoleto(cfg, idBenef, nosso, valor, venc, pag, seuNumero, hoje) {
  const doc = str(pag.doc);
  const tipoPessoa = doc.length === 11
    ? { codigo_tipo_pessoa: "F", numero_cadastro_pessoa_fisica: doc }
    : { codigo_tipo_pessoa: "J", numero_cadastro_nacional_pessoa_juridica: doc };
  const dado = {
    descricao_instrumento_cobranca: truthy(cfg.chave_pix) ? "boleto_pix" : "boleto",
    tipo_boleto: "a vista",
    codigo_carteira: ou(cfg.carteira, CARTEIRA_PADRAO),
    valor_total_titulo: valor17(valor),
    codigo_especie: ou(cfg.especie, ESPECIE_PADRAO),
    data_emissao: hoje,
    pagador: {
      pessoa: { nome_pessoa: pag.nome, tipo_pessoa: tipoPessoa },
      endereco: {
        nome_logradouro: pag.logradouro, nome_bairro: pag.bairro, nome_cidade: pag.cidade,
        sigla_UF: pag.uf, numero_CEP: pag.cep,
      },
    },
    dados_individuais_boleto: [{
      numero_nosso_numero: nosso, data_vencimento: venc, valor_titulo: valor17(valor),
      texto_uso_beneficiario: corte(seuNumero, 25), texto_seu_numero: corte(seuNumero, 10),
    }],
    recebimento_divergente: { codigo_tipo_autorizacao: "03" },
  };
  if (truthy(cfg.multa_pct)) {
    dado.multa = { codigo_tipo_multa: "02", quantidade_dias_multa: 1, percentual_multa: pct12(cfg.multa_pct) };
  }
  if (truthy(cfg.juros_mes_pct)) {
    dado.juros = { codigo_tipo_juros: "90", quantidade_dias_juros: 1, percentual_juros: pct12(cfg.juros_mes_pct) };
  }
  const corpo = {
    etapa_processo_boleto: "efetivacao",
    beneficiario: { id_beneficiario: idBenef },
    dado_boleto: dado,
  };
  if (truthy(cfg.chave_pix)) corpo.dados_qrcode = { chave: cfg.chave_pix };
  return corpo;
}

// ------------------------------------------------------------------ boleto: registro local
function boletoObj(r) {
  const d = { ...r };
  delete d.resposta;
  d.pagador = asMap(jsonSeguro(d.pagador, {}));
  return d;
}
async function boletoLinha(id) {
  const bid = idNum(id, "Boleto não encontrado.");
  const r = await one("SELECT * FROM banco_boletos WHERE id=$1", [bid]);
  if (!r) throw new ApiError("Boleto não encontrado.", 404);
  return r;
}
const ehViolacaoUnica = (e) => e && (e.code === "23505" ||
  /unique|duplicate key|ux_boleto_ativo/i.test(s(e.message)));
/**
 * Insere o boleto pendente com nosso_numero MAX+1 (pad8) em transação.
 * Violação do índice ux_boleto_ativo vira o erro de boleto ativo duplicado;
 * corrida no nosso_numero tenta de novo com o próximo número.
 */
async function inserirBoletoPendente(dados, completar) {
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    try {
      return await transacao(async (ctx) => {
        const mx = await ctx.one(
          "SELECT COALESCE(MAX(CASE WHEN nosso_numero ~ '^[0-9]+$' THEN CAST(nosso_numero AS BIGINT) END), 0) AS mx " +
          "FROM banco_boletos WHERE conta_id=$1", [dados.conta_id]);
        const nosso = String(Math.trunc(num(mx.mx)) + 1).padStart(8, "0");
        const ins = await ctx.one(
          "INSERT INTO banco_boletos (conta_id, origem, ref, n, nosso_numero, valor, vencimento, emissao, pagador, " +
          "descricao, situacao, criado_por, criado_em, atualizado_em) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) " +
          "RETURNING id",
          [dados.conta_id, dados.origem, dados.ref, dados.n, nosso, dados.valor, dados.vencimento, dados.emissao,
           JSON.stringify(dados.pagador), dados.descricao ?? null, "pendente", dados.criado_por ?? null,
           agoraIso(), agoraIso()]);
        const bid = ins.id;
        if (completar) await completar(ctx, bid, nosso);
        return { id: bid, nosso_numero: nosso };
      });
    } catch (e) {
      if (ehViolacaoUnica(e)) {
        if (e.constraint === "ux_boleto_ativo" || /ux_boleto_ativo/.test(s(e.message)) || tentativa === 2) {
          // Sem o nome da constraint não dá para distinguir; após retentar,
          // o que sobra é o boleto ativo duplicado.
          if (e.constraint && e.constraint !== "ux_boleto_ativo" && tentativa < 2) continue;
          throw new ApiError("Esta conta a receber já tem um boleto ativo. Cancele o anterior para gerar outro.");
        }
        continue; // corrida de nosso_numero: recalcula o MAX
      }
      throw e;
    }
  }
  throw new ApiError("Esta conta a receber já tem um boleto ativo. Cancele o anterior para gerar outro.");
}
async function tituloReceber(origem, ref, n) {
  const { titulos } = await titulosConciliados(poolDb);
  const t = titulos.find((x) => x.origem === origem && str(x.ref) === str(ref) &&
    Math.trunc(num(x.n)) === n && x.tipo === "receber");
  if (!t) throw new ApiError("Conta a receber não encontrada.");
  return t;
}
function conferirPertencimento(boleto, body0) {
  const body = asMap(body0);
  const temOrigem = body.origem !== null && body.origem !== undefined && s(body.origem) !== "";
  const temRef = body.ref !== null && body.ref !== undefined && s(body.ref) !== "";
  if ((temOrigem && s(body.origem) !== s(boleto.origem)) ||
      (temRef && str(body.ref) !== str(boleto.ref))) {
    throw new ApiError("Boleto não pertence a esta conta a receber.", 403);
  }
}

/** Registra o boleto (com Pix, se a conta tem chave) de uma conta a receber em aberto. */
async function emitirBoleto(body0, quem, ip) {
  const body = asMap(body0);
  const origem = s(body.origem);
  const ref = body.ref;
  const n = truthy(body.n) ? toInt(body.n) : 0;
  const hoje = hojeIso();
  const t = await tituloReceber(origem, ref, n);
  if (t.status === "Baixado") throw new ApiError("Esta conta já foi recebida.");
  if (num(t.valor) <= 0) throw new ApiError("Conta sem valor.");
  const vencBruto = truthy(body.vencimento) ? body.vencimento : t.data_efetiva;
  if (!truthy(vencBruto)) throw new ApiError("Informe o vencimento do boleto.");
  const venc = parseDate(vencBruto);
  if (!venc) throw new ApiError("Vencimento inválido.");
  if (venc < hoje) throw new ApiError("O vencimento já passou: escolha uma data a partir de hoje.");
  const seu = `${corte(origem, 3).toUpperCase()}${str(ref)}-${str(body.n ?? n)}`;

  if (_simulado()) {
    const cid = await contaSimulada(t.empresa, body.conta_id);
    const pag = await pagadorSimulado(body, origem, ref, t.cliente);
    const { id: bid, nosso_numero: nosso } = await inserirBoletoPendente({
      conta_id: cid, origem, ref: str(ref), n, valor: t.valor, vencimento: venc, emissao: hoje,
      pagador: pag, descricao: t.descricao, criado_por: quem || null,
    }, async (ctx, id, nossoNumero) => {
      const base = `341${nossoNumero}${String(Math.round(num(t.valor) * 100)).padStart(10, "0")}` +
        `${venc.replace(/-/g, "")}${String(cid).padStart(6, "0")}`;
      const digitos = (tam) => (base.repeat(Math.ceil(tam / base.length))).slice(0, tam);
      await ctx.query(
        "UPDATE banco_boletos SET situacao='emitido', id_boleto=$1, linha_digitavel=$2, codigo_barras=$3, " +
        "pix_emv=$4, txid=$5, atualizado_em=$6 WHERE id=$7",
        [`SIM-${id}`, digitos(47), digitos(44), `SIMULADO-PIX-${nossoNumero}`, `SIM${nossoNumero}`,
         agoraIso(), id]);
    });
    await trilha(quem, ip, "boleto emitido", origem, ref, null,
      { n, nosso_numero: nosso, valor: t.valor, vencimento: venc, conta_id: cid, simulado: true });
    return boletoObj(await boletoLinha(bid));
  }

  const cid = await contaCobranca(t.empresa, body.conta_id);
  const cfg = await cobrancaCfg(cid);
  const idBenef = idsItau(cfg);
  const pag = await pagadorValidado(origem, ref, t.cliente);
  const cred = await credItau(cid, "cobranca");
  const { id: bid, nosso_numero: nosso } = await inserirBoletoPendente({
    conta_id: cid, origem, ref: str(ref), n, valor: t.valor, vencimento: venc, emissao: hoje,
    pagador: pag, descricao: t.descricao, criado_por: quem || null,
  }, null);
  let d;
  try {
    const corpo = payloadBoleto(cfg, idBenef, nosso, t.valor, venc, pag, seu, hoje);
    const r = await apiItau(cred, "POST", ITAU.boletoEmitir, corpo);
    if (r.codigo !== 200 && r.codigo !== 201) {
      throw new ApiError(`O Itaú não registrou o boleto (HTTP ${r.codigo}): ${msgBanco(r.corpo)}`);
    }
    d = jsonSeguro(r.corpo, {});
  } catch (e) {
    const erro = e instanceof ApiError ? e : new ApiError(s(e.message));
    await query("UPDATE banco_boletos SET situacao='erro', erro=$1, atualizado_em=$2 WHERE id=$3",
      [corte(erro.message, 400), agoraIso(), bid]).catch(() => {});
    throw erro;
  }
  const campo = (chaves) => {
    const v = achar(d, chaves);
    return v === null || v === undefined ? null : str(v);
  };
  await query(
    "UPDATE banco_boletos SET id_boleto=$1, linha_digitavel=$2, codigo_barras=$3, pix_emv=$4, txid=$5, " +
    "situacao='emitido', resposta=NULL, atualizado_em=$6 WHERE id=$7",
    [campo(["id_boleto", "id_boleto_individual"]), campo(["numero_linha_digitavel", "linha_digitavel"]),
     campo(["codigo_barras"]), campo(["emv", "pix_copia_e_cola", "copia_e_cola"]), campo(["txid"]),
     agoraIso(), bid]);
  await trilha(quem, ip, "boleto emitido", origem, ref, null,
    { n, nosso_numero: nosso, valor: t.valor, vencimento: venc, conta_id: cid });
  return boletoObj(await boletoLinha(bid));
}

async function idBoletoBanco(b) {
  if (truthy(b.id_boleto)) return str(b.id_boleto);
  const cfg = await cobrancaCfg(b.conta_id);
  return idsItau(cfg) + str(cfg.carteira) + str(b.nosso_numero);
}

/** Pergunta ao Itaú a situação do boleto; pago -> baixa a conta a receber. */
async function consultarBoleto(id, body) {
  const b = await boletoLinha(id);
  conferirPertencimento(b, body);
  if (b.situacao !== "emitido" || _simulado()) return boletoObj(b);
  const cfg = await cobrancaCfg(b.conta_id);
  const idBenef = idsItau(cfg);
  const cred = await credItau(b.conta_id, "cobranca");
  const q = formEncode({ id_beneficiario: idBenef, codigo_carteira: cfg.carteira, nosso_numero: b.nosso_numero });
  const r = await apiItau(cred, "GET", `${ITAU.boletoConsultar}?${q}`, null);
  if (r.codigo !== 200) {
    throw new ApiError(`O Itaú não respondeu a consulta do boleto (HTTP ${r.codigo}): ${msgBanco(r.corpo)}`);
  }
  const d = jsonSeguro(r.corpo, {});
  const sit = s(achar(d, ["situacao_geral_boleto", "status_boleto", "situacao"])).toLowerCase();
  if (sit.includes("pag") || sit.includes("liquid")) {
    const pe = achar(d, ["data_inclusao_pagamento", "data_pagamento", "data_credito"]);
    const pagoEm = corte(truthy(pe) ? str(pe) : hojeIso(), 10);
    const v = achar(d, ["valor_pago_total_cobranca", "valor_pago", "valor_total_pago"]);
    let valor;
    if (vazio(v)) valor = num(b.valor);
    else if (typeof v === "string" && /^\d+$/.test(v) && v.length >= 10) valor = num(v) / 100;
    else valor = num(v);
    await query(
      "UPDATE banco_boletos SET situacao='pago', pago_em=$1, valor_pago=$2, atualizado_em=$3 " +
      "WHERE id=$4 AND situacao='emitido'",
      [pagoEm, valor, agoraIso(), b.id]);
    try {
      const t = await tituloReceber(s(b.origem), b.ref, Math.trunc(num(b.n)));
      if (t.status !== "Baixado") await baixarInterno(s(b.origem), b.ref, b.n, pagoEm, valor);
    } catch { /* já recebido/reprogramado: o boleto fica como pago */ }
  } else if (sit.includes("baix") || sit.includes("cancel")) {
    await query("UPDATE banco_boletos SET situacao='baixado', atualizado_em=$1 WHERE id=$2", [agoraIso(), b.id]);
    await trilha(null, null, "boleto baixado no banco", s(b.origem), b.ref, null,
      { nosso_numero: b.nosso_numero });
  }
  return boletoObj(await boletoLinha(b.id));
}

/** Pede a baixa (cancelamento) do boleto no Itaú; o título volta a poder ter boleto novo. */
async function cancelarBoleto(id, body, quem, ip) {
  const b = await boletoLinha(id);
  conferirPertencimento(b, body);
  if (b.situacao === "pago") throw new ApiError("Boleto já pago: não é possível cancelar.");
  if (b.situacao === "emitido" && !_simulado()) {
    const cred = await credItau(b.conta_id, "cobranca");
    const url = ITAU.boletoBaixar.replace("{id_boleto}", encodeURIComponent(await idBoletoBanco(b)));
    const r = await apiItau(cred, "PATCH", url, {});
    if (r.codigo !== 200 && r.codigo !== 204) {
      throw new ApiError(`O Itaú não cancelou o boleto (HTTP ${r.codigo}): ${msgBanco(r.corpo)}`);
    }
  }
  await query("UPDATE banco_boletos SET situacao='baixado', atualizado_em=$1 WHERE id=$2", [agoraIso(), b.id]);
  await trilha(quem, ip, "boleto cancelado", s(b.origem), b.ref, null, { nosso_numero: b.nosso_numero });
  return boletoObj(await boletoLinha(b.id));
}

// ------------------------------------------------------------------ PDF do boleto (à mão, sem lib)
// Uma página A4, Helvetica/Helvetica-Bold (WinAnsi), recibo + ficha de
// compensação, código de barras Intercalado 2 de 5 e QR Pix (matriz do
// pacote qrcode desenhada como retângulos). Os números são os que o Itaú
// devolveu (ou os simulados): aqui só desenha.
const I25 = ["00110", "10001", "01001", "11000", "00101", "10100", "01100", "00011", "10010", "01010"];
/** Barras e espaços alternados (1 = fino, 3 = largo) do I25: início 0000, pares, fim 100. */
function largurasI25(codigo) {
  if (codigo.length % 2 !== 0 || !/^\d+$/.test(codigo)) throw new ApiError("Código de barras inválido.");
  let out = "1111";
  for (let k = 0; k < codigo.length; k += 2) {
    const a = I25[codigo.charCodeAt(k) - 48], b = I25[codigo.charCodeAt(k + 1) - 48];
    for (let i = 0; i < 5; i++) out += (a[i] === "1" ? "3" : "1") + (b[i] === "1" ? "3" : "1");
  }
  return `${out}311`;
}
const dataBr = (iso) => {
  const t = corte(s(iso), 10);
  return t.length === 10 ? `${t.slice(8, 10)}/${t.slice(5, 7)}/${t.slice(0, 4)}` : "";
};
function docFmt(d0) {
  const d = soDig(d0);
  if (d.length === 14) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
  if (d.length === 11) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
  return d;
}
function linhaFmt(ld) {
  const d = soDig(ld);
  if (d.length !== 47) return s(ld);
  return `${d.slice(0, 5)}.${d.slice(5, 10)} ${d.slice(10, 15)}.${d.slice(15, 21)} ` +
    `${d.slice(21, 26)}.${d.slice(26, 32)} ${d[32]} ${d.slice(33)}`;
}
// Largura aproximada Helvetica (unidades de 1000/em) para truncar e alinhar.
function larguraTexto(txt, tam, negrito) {
  let w = 0;
  for (const c of String(txt)) {
    if ("ilj.,:;'|! ".includes(c)) w += c === " " ? 278 : 278;
    else if ("mwMW".includes(c)) w += 889;
    else if (c >= "0" && c <= "9") w += 556;
    else if (c >= "A" && c <= "Z") w += 667;
    else w += 500;
  }
  return (w / 1000) * tam * (negrito ? 1.03 : 1);
}
function cortarTexto(txt, tam, negrito, maxW) {
  let t = s(txt);
  if (!maxW || larguraTexto(t, tam, negrito) <= maxW) return t;
  while (t.length && larguraTexto(`${t}...`, tam, negrito) > maxW) t = t.slice(0, -1);
  return t ? `${t}...` : "";
}
const escaparPdf = (txt) => s(txt)
  .replace(/[^\x20-\x7e\xa0-\xff]/g, "?")
  .replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");

function montarPdfBoleto(b, cfg, beneficiario) {
  const A4 = [595.28, 841.89];
  const X = 30, W = A4[0] - 60;
  const ops = [];
  const Y = (yTop) => (A4[1] - yTop).toFixed(2);
  const num2 = (v) => Number(v).toFixed(2);
  function texto(x, yTop, txt, tam = 9, negrito = false, alinhar = "e", maxW = 0) {
    const t = cortarTexto(txt, tam, negrito, maxW);
    if (!t) return;
    const xx = alinhar === "d" ? x - larguraTexto(t, tam, negrito) : x;
    ops.push(`BT /${negrito ? "F2" : "F1"} ${tam} Tf ${num2(xx)} ${Y(yTop)} Td (${escaparPdf(t)}) Tj ET`);
  }
  function linha(x1, y1, x2, y2, esp = 0.5) {
    ops.push(`${esp} w ${num2(x1)} ${Y(y1)} m ${num2(x2)} ${Y(y2)} l S`);
  }
  function ret(x, yTop, w, h, esp = 0.5) {
    ops.push(`${esp} w ${num2(x)} ${Y(yTop + h)} ${num2(w)} ${num2(h)} re S`);
  }
  function retCheio(x, yTop, w, h) {
    ops.push(`${num2(x)} ${Y(yTop + h)} ${num2(w)} ${num2(h)} re f`);
  }
  function campo(x, y, w, h, rot, val, negrito = false, alinhar = "e", tam = 9) {
    ret(x, y, w, h);
    texto(x + 3, y + 8, rot, 5.5, false, "e", w - 6);
    texto(alinhar === "d" ? x + w - 3 : x + 3, y + h - 5, val, tam, negrito, alinhar, w - 6);
  }
  function cabecalho(y, tituloDir) {
    texto(X, y + 17, "Itaú", 16, true);
    linha(X + 52, y + 2, X + 52, y + 22, 1.2);
    texto(X + 58, y + 17, "341-7", 13, true);
    linha(X + 104, y + 2, X + 104, y + 22, 1.2);
    texto(X + W, y + 17, tituloDir, tituloDir === "Recibo do Pagador" ? 9 : 10.5, true, "d", W - 110);
    linha(X, y + 24, X + W, y + 24, 1.0);
  }
  const pag = asMap(b.pagador);
  const agCc = `${str(cfg.agencia)} / ${str(cfg.conta)}`;
  const nosso = `${str(cfg.carteira)}/${str(b.nosso_numero)}`;
  const ld = linhaFmt(b.linha_digitavel);
  const valorTxt = brl(num(b.valor));

  // ---------------- recibo do pagador
  let y = 30;
  cabecalho(y, "Recibo do Pagador");
  y += 26;
  campo(X, y, W * 0.6, 24, "Beneficiário", beneficiario);
  campo(X + W * 0.6, y, W * 0.2, 24, "Agência / Código do Beneficiário", agCc);
  campo(X + W * 0.8, y, W * 0.2, 24, "Vencimento", dataBr(b.vencimento), true, "d");
  y += 24;
  campo(X, y, W * 0.6, 24, "Pagador", `${s(pag.nome)} - ${docFmt(pag.doc)}`);
  campo(X + W * 0.6, y, W * 0.2, 24, "Nosso Número", nosso);
  campo(X + W * 0.8, y, W * 0.2, 24, "Valor do Documento", valorTxt, true, "d");
  y += 24;
  campo(X, y, W, 24, "Referente a", s(b.descricao));
  y += 30;
  texto(X + W, y, "Autenticação mecânica", 6, false, "d");

  // ---------------- Pix
  y += 14;
  if (truthy(b.pix_emv)) {
    let esq = X;
    try {
      const qr = QRCode.create(str(b.pix_emv), { errorCorrectionLevel: "M" });
      const n = qr.modules.size, dados = qr.modules.data;
      const lado = 92, cel = lado / n;
      for (let i = 0; i < n; i++) {
        let j = 0;
        while (j < n) {
          if (!dados[i * n + j]) { j++; continue; }
          let fim = j;
          while (fim < n && dados[i * n + fim]) fim++;
          retCheio(X + j * cel, y + i * cel, (fim - j) * cel, cel);
          j = fim;
        }
      }
      esq = X + 104;
    } catch { esq = X; /* EMV longo demais para QR: fica só o copia e cola */ }
    texto(esq, y + 12, "Pague com Pix: aponte a câmera do app do banco para o QR Code", 9, true, "e", X + W - esq);
    texto(esq, y + 26, "ou use o Pix Copia e Cola abaixo. O pagamento por Pix quita este boleto.", 7.5, false, "e", X + W - esq);
    let emv = str(b.pix_emv);
    let linhaY = y + 42;
    while (emv && linhaY < y + 92) {
      texto(esq, linhaY, emv.slice(0, 82), 6.5, false, "e", X + W - esq);
      emv = emv.slice(82);
      linhaY += 9;
    }
    y += 100;
  }
  for (let k = 0; k < Math.floor(W / 6); k++) linha(X + k * 6, y, X + k * 6 + 3, y, 0.4);
  texto(X + W, y - 3, "Corte na linha pontilhada", 5.5, false, "d");

  // ---------------- ficha de compensação
  y += 14;
  cabecalho(y, ld || "Linha digitável indisponível");
  y += 26;
  const col = W * 0.74;
  campo(X, y, col, 24, "Local de pagamento", "Pagável em qualquer banco ou por Pix até o vencimento");
  campo(X + col, y, W - col, 24, "Vencimento", dataBr(b.vencimento), true, "d");
  y += 24;
  campo(X, y, col, 24, "Beneficiário", beneficiario);
  campo(X + col, y, W - col, 24, "Agência / Código do Beneficiário", agCc, false, "d");
  y += 24;
  const w5 = col / 5;
  const origem = str(b.origem);
  campo(X, y, w5, 24, "Data do documento", dataBr(b.emissao), false, "e", 8);
  campo(X + w5, y, w5, 24, "Nº do documento",
    `${corte(origem, 3).toUpperCase()}${str(b.ref)}-${str(b.n)}`, false, "e", 8);
  const esp = str(cfg.especie);
  campo(X + 2 * w5, y, w5, 24, "Espécie doc.", esp === "08" ? "DS" : (esp === "01" ? "DM" : "DV"), false, "e", 8);
  campo(X + 3 * w5, y, w5, 24, "Aceite", "N", false, "e", 8);
  campo(X + 4 * w5, y, w5, 24, "Data processamento", dataBr(b.emissao), false, "e", 8);
  campo(X + col, y, W - col, 24, "Nosso Número", nosso, false, "d");
  y += 24;
  campo(X, y, w5, 24, "Uso do banco", "", false, "e", 8);
  campo(X + w5, y, w5, 24, "Carteira", str(cfg.carteira), false, "e", 8);
  campo(X + 2 * w5, y, w5, 24, "Espécie", "R$", false, "e", 8);
  campo(X + 3 * w5, y, w5, 24, "Quantidade", "", false, "e", 8);
  campo(X + 4 * w5, y, w5, 24, "Valor", "", false, "e", 8);
  campo(X + col, y, W - col, 24, "(=) Valor do Documento", valorTxt, true, "d");
  y += 24;
  const instr = [];
  if (truthy(cfg.multa_pct)) instr.push(`Após o vencimento, multa de ${str(cfg.multa_pct).replace(".", ",")}%.`);
  if (truthy(cfg.juros_mes_pct)) instr.push(`Juros de ${str(cfg.juros_mes_pct).replace(".", ",")}% ao mês após o vencimento.`);
  instr.push("Não receber valor diferente do documento.");
  ret(X, y, col, 72);
  texto(X + 3, y + 8, "Instruções (texto de responsabilidade do beneficiário)", 5.5, false, "e", col - 6);
  instr.forEach((t, i) => texto(X + 3, y + 21 + i * 11, t, 8, false, "e", col - 6));
  ["(-) Desconto / Abatimento", "(+) Mora / Multa", "(=) Valor Cobrado"].forEach((rot, i) => {
    campo(X + col, y + i * 24, W - col, 24, rot, "");
  });
  y += 72;
  ret(X, y, W, 40);
  texto(X + 3, y + 8, "Pagador", 5.5);
  texto(X + 40, y + 10, `${s(pag.nome)} - ${docFmt(pag.doc)}`, 8.5, true, "e", W - 50);
  texto(X + 40, y + 21, `${s(pag.logradouro)} - ${s(pag.bairro)}`, 8, false, "e", W - 50);
  const cep = s(pag.cep);
  texto(X + 40, y + 32,
    `${cep.length > 5 ? `${cep.slice(0, 5)}-${cep.slice(5)}` : `${cep}-`} - ${s(pag.cidade)} - ${s(pag.uf)}`,
    8, false, "e", W - 50);
  y += 40;
  texto(X + W, y + 10, "Ficha de Compensação - Autenticação mecânica", 6, false, "d");
  const cb = soDig(b.codigo_barras);
  if (cb.length === 44) {
    const larguras = largurasI25(cb);
    const totalUnidades = [...larguras].reduce((acc, c) => acc + Number(c), 0);
    const unidade = Math.min(0.72, 360 / totalUnidades);
    let bx = X;
    for (let i = 0; i < larguras.length; i++) {
      const w = Number(larguras[i]) * unidade;
      if (i % 2 === 0) retCheio(bx, y + 14, w, 36); // ímpares são espaços
      bx += w;
    }
  }

  // ---------------- objetos PDF + xref (offsets em bytes, latin1/WinAnsi)
  const conteudo = Buffer.from(`0 0 0 rg 0 0 0 RG\n${ops.join("\n")}\n`, "latin1");
  const objetos = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4[0]} ${A4[1]}] ` +
      "/Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
    null, // stream de conteúdo
    `<< /Title (Boleto ${escaparPdf(str(b.nosso_numero))}) >>`,
  ];
  const partes = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  const offsets = [0];
  let pos = partes[0].length;
  objetos.forEach((obj, i) => {
    offsets.push(pos);
    let buf;
    if (obj === null) {
      buf = Buffer.concat([
        Buffer.from(`6 0 obj\n<< /Length ${conteudo.length} >>\nstream\n`, "latin1"),
        conteudo,
        Buffer.from("endstream\nendobj\n", "latin1"),
      ]);
    } else {
      buf = Buffer.from(`${i + 1} 0 obj\n${obj}\nendobj\n`, "latin1");
    }
    partes.push(buf);
    pos += buf.length;
  });
  let xref = `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objetos.length; i++) {
    xref += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R /Info 7 0 R >>\nstartxref\n${pos}\n%%EOF\n`;
  partes.push(Buffer.from(xref, "latin1"));
  return Buffer.concat(partes);
}

async function boletoPdf(id) {
  const b = boletoObj(await boletoLinha(id));
  const cfg = await cobrancaCfg(b.conta_id);
  const conta = await one("SELECT empresa FROM contas_fin WHERE id=$1", [b.conta_id]);
  const raw = conta
    ? await one("SELECT dados FROM fiscal_empresas WHERE empresa=$1", [conta.empresa])
    : null;
  const emp = asMap(jsonSeguro(raw ? raw.dados : null, {}));
  const beneficiario = `${s(ou(emp.razao, conta ? conta.empresa : ""))} - CNPJ ${docFmt(emp.cnpj)}`;
  return {
    buffer: montarPdfBoleto(b, cfg, beneficiario),
    nome: `boleto_${str(b.nosso_numero)}.pdf`,
    contentType: "application/pdf",
  };
}

module.exports = {
  integracao, salvarIntegracao, sincronizar,
  emitirBoleto, consultarBoleto, cancelarBoleto, boletoPdf, _simulado,
  // Só para teste unitário isolado (sem banco/rede): funções puras e o
  // ponto único de rede. Não expor em rota.
  _internos: {
    MARCADOR_CIFRADO, cifrarPem, decifrarPem, temParCifrado, temArquivoCert,
    temCertificado, tlsDaCredencial, requisitar,
    resumoIntegracao, resumoCredenciaisItau,
  },
};
