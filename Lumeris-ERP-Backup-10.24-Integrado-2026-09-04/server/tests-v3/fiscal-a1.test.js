"use strict";
// Fase 2 — Certificado A1 + cliente SEFAZ/NFS-e (homologação).
// Só certificado SINTÉTICO autoassinado (openssl, em tmp) e transporte
// mockado: nenhum teste faz rede, usa segredo real ou emite nota.
process.env.LUMERIS_CHAVE = Buffer.alloc(32, 7).toString("base64"); // chave sintética de teste
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const https = require("node:https");
const { execFileSync } = require("node:child_process");

const A1 = require("../v2/api/fiscal-a1");
const SEFAZ = require("../v2/api/fiscal-sefaz");

const SENHA = "senha-sintetica-teste";
const CNPJ = "11222333000181"; // CNPJ fictício com DV válido, só p/ o subject
let dir, pfxValido, pfxVencido, pfxSemChave;

function openssl(args) {
  execFileSync("openssl", args, { cwd: dir, stdio: "pipe" });
}
test.before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lumeris-a1-teste-"));
  openssl(["req", "-x509", "-newkey", "rsa:2048", "-keyout", "k.pem", "-out", "c.pem",
    "-days", "365", "-nodes",
    "-subj", `/C=BR/O=Empresa Teste LTDA/CN=EMPRESA TESTE LTDA:${CNPJ}`,
    "-addext", `subjectAltName=otherName:2.16.76.1.3.3;UTF8:${CNPJ}`]);
  openssl(["pkcs12", "-export", "-out", "valido.pfx", "-inkey", "k.pem", "-in", "c.pem",
    "-passout", `pass:${SENHA}`]);
  // Só certificado público (sem chave privada): simula A3/arquivo incompleto.
  openssl(["pkcs12", "-export", "-nokeys", "-out", "sem-chave.pfx", "-in", "c.pem",
    "-passout", `pass:${SENHA}`]);
  // Vencido de verdade: openssl ca com datas passadas.
  fs.mkdirSync(path.join(dir, "cadata"));
  fs.writeFileSync(path.join(dir, "cadata/index.txt"), "");
  fs.writeFileSync(path.join(dir, "cadata/serial"), "1000\n");
  fs.writeFileSync(path.join(dir, "ca.cnf"), [
    "[ca]", "default_ca=CA_default", "[CA_default]", "dir=./cadata",
    "database=$dir/index.txt", "new_certs_dir=$dir", "serial=$dir/serial",
    "private_key=./k.pem", "certificate=./c.pem", "default_md=sha256",
    "policy=policy_any", "[policy_any]", "commonName=supplied",
    "countryName=optional", "organizationName=optional",
    "[req]", "distinguished_name=dn", "[dn]", "",
  ].join("\n"));
  openssl(["req", "-new", "-key", "k.pem", "-out", "req.csr",
    "-subj", `/C=BR/O=Empresa Teste LTDA/CN=EMPRESA TESTE LTDA:${CNPJ}`]);
  openssl(["ca", "-batch", "-config", "ca.cnf", "-in", "req.csr", "-out", "vencido.pem",
    "-startdate", "20200101000000Z", "-enddate", "20210101000000Z"]);
  openssl(["pkcs12", "-export", "-out", "vencido.pfx", "-inkey", "k.pem", "-in", "vencido.pem",
    "-passout", `pass:${SENHA}`]);
  pfxValido = fs.readFileSync(path.join(dir, "valido.pfx"));
  pfxVencido = fs.readFileSync(path.join(dir, "vencido.pfx"));
  pfxSemChave = fs.readFileSync(path.join(dir, "sem-chave.pfx"));
});
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

// ------------------------------------------------------------------ leitura A1
test("lê .pfx sintético válido e extrai metadados (titular/CNPJ/emissor/validade)", () => {
  const lido = A1.lerCertificadoA1(pfxValido, SENHA);
  assert.match(lido.titular, /EMPRESA TESTE LTDA/);
  assert.equal(lido.cnpj, CNPJ);
  assert.match(lido.emissor, /EMPRESA TESTE LTDA/); // autoassinado
  assert.match(lido.valido_de, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(lido.valido_ate > lido.valido_de);
  assert.equal(lido.vencido, false);
  assert.match(lido.certificadoPem, /BEGIN CERTIFICATE/);
  assert.match(lido.chavePem, /PRIVATE KEY/);
});

test("CNPJ é o do titular, não o da certificadora que vem antes no OU", () => {
  const TITULAR = "11444777000161", AR = CNPJ;
  const cert = (cn, san) => ({
    subject: { attributes: [
      { shortName: "C", value: "BR" }, { shortName: "O", value: "ICP-Brasil" },
      { shortName: "OU", value: AR }, { shortName: "CN", value: cn }] },
    getExtension: () => san,
  });
  assert.equal(A1.extrairCnpj(cert(`EMPRESA TESTE LTDA:${TITULAR}`)), TITULAR);
  // Sem CNPJ no CN, vale o do SAN.
  assert.equal(A1.extrairCnpj(cert("EMPRESA TESTE LTDA", { altNames: [{ value: TITULAR }] })), TITULAR);
  // e-CPF: o CNPJ do OU continua devolvido, para a comparação barrar o arquivo.
  assert.equal(A1.extrairCnpj(cert("PESSOA TESTE:12345678909")), AR);
});

test("mTLS confia nas raízes públicas e na ICP-Brasil, e a cadeia do .pfx não troca essa lista", () => {
  const tls = require("node:tls"), { X509Certificate } = require("node:crypto");
  const { RAIZES_ICP, INTERMEDIARIAS } = require("../v2/api/fiscal-icp");
  const cadeia = "-----BEGIN CERTIFICATE-----\nCADEIA\n-----END CERTIFICATE-----\n";
  const o = A1.opcoesTls({ certificadoPem: "TITULAR", chavePem: "CHAVE", cadeiaPem: [cadeia] });
  assert.ok([...tls.rootCertificates, ...RAIZES_ICP].every((c) => o.ca.includes(c)));
  assert.ok(!o.ca.includes(cadeia));
  assert.ok(o.cert.startsWith("TITULAR") && o.cert.includes(cadeia));
  assert.equal(o.rejectUnauthorized, undefined); // a conferência do site nunca é desligada
  for (const r of RAIZES_ICP.map((c) => new X509Certificate(c))) {
    assert.match(r.subject, /O=ICP-Brasil/);
    assert.ok(r.verify(r.publicKey)); // autoassinada: é raiz
  }
  const publicas = tls.rootCertificates.map((c) => new X509Certificate(c));
  for (const i of INTERMEDIARIAS.map((c) => new X509Certificate(c)))
    assert.ok(publicas.some((r) => r.subject === i.issuer && i.verify(r.publicKey)));
});

test("senha errada: erro claro em português, nada guardado", () => {
  assert.throws(() => A1.lerCertificadoA1(pfxValido, "senha-errada"), /Senha do certificado incorreta/);
  assert.throws(() => A1.prepararParaGuardar(pfxValido, "senha-errada", "cert.pfx"), /incorreta/);
});

test("arquivo inválido, extensão errada, sem senha e grande demais são recusados", () => {
  assert.throws(() => A1.lerCertificadoA1(Buffer.alloc(600, 65), SENHA), /inválido/);
  assert.throws(() => A1.lerCertificadoA1(Buffer.from("não é pfx"), SENHA), /vazio ou inválido/);
  assert.throws(() => A1.prepararParaGuardar(pfxValido, SENHA, "cert.cer"), /\.pfx ou \.p12/);
  assert.throws(() => A1.lerCertificadoA1(pfxValido, ""), /Informe a senha/);
  assert.throws(() => A1.lerCertificadoA1(Buffer.alloc(A1.TAMANHO_MAX_BYTES + 1, 1), SENHA), /grande demais/);
});

test("arquivo sem chave privada (A3/só público) é recusado com explicação", () => {
  assert.throws(() => A1.lerCertificadoA1(pfxSemChave, SENHA), /não contém a chave privada/);
});

test("certificado vencido: guarda sinalizado como vencido, mas bloqueia uso mTLS", () => {
  const lido = A1.lerCertificadoA1(pfxVencido, SENHA);
  assert.equal(lido.valido_ate, "2021-01-01");
  assert.equal(lido.vencido, true);
  const linha = A1.prepararParaGuardar(pfxVencido, SENHA, "vencido.p12"); // guardar é permitido
  const publico = A1.sanitizarCertificado({ empresa: "ILUMINAR", ...linha });
  assert.equal(publico.situacao, "vencido");
  assert.ok(publico.dias_para_vencer < 0);
  assert.throws(
    () => SEFAZ.montarOpcoesMtls({ pfx: pfxVencido, senha: SENHA }), /vencido/);
});

// ------------------------------------------------------------------ guarda cifrada
test("guarda cifrada: pfx_cifrado/senha_cifrada com proteger(), abertura em memória", () => {
  const linha = A1.prepararParaGuardar(pfxValido, SENHA, "certificado.pfx");
  assert.equal(linha.arquivo, "postgres-cifrado");
  assert.ok(linha.pfx_cifrado.startsWith("v1:"));
  assert.ok(linha.senha_cifrada.startsWith("v1:"));
  assert.ok(!linha.pfx_cifrado.includes(pfxValido.toString("base64").slice(0, 40)));
  assert.ok(!linha.senha_cifrada.includes(SENHA));
  const aberto = A1.abrirGuardado(linha);
  assert.deepEqual(aberto.pfx, pfxValido);
  assert.equal(aberto.senha, SENHA);
  assert.throws(() => A1.abrirGuardado({ empresa: "ILUMINAR" }), /não guardado/);
});

test("certificado() sanitizado nunca devolve segredo cifrado", () => {
  const linha = A1.prepararParaGuardar(pfxValido, SENHA, "certificado.pfx");
  const publico = A1.sanitizarCertificado({ empresa: "LUMERIS", enviado_em: "2026-12-18 10:00:00", ...linha });
  assert.equal("pfx_cifrado" in publico, false);
  assert.equal("senha_cifrada" in publico, false);
  assert.equal(publico.guardado_cifrado, true);
  assert.equal(publico.arquivo, "postgres-cifrado"); // truthy p/ as telas
  assert.equal(publico.situacao, "ok");
  assert.ok(publico.dias_para_vencer > 300);
  assert.equal(A1.sanitizarCertificado(null), null);
});

// ------------------------------------------------------------------ assinatura XML
test("assinatura XML enveloped confere com a chave pública; adulteração quebra o digest", () => {
  const lido = A1.lerCertificadoA1(pfxValido, SENHA);
  const xml = `<NFe xmlns="http://www.portalfiscal.inf.br/nfe"><infNFe Id="NFe35261211222333000181550010000000011000000010" versao="4.00">` +
    `<ide><cUF>35</cUF><tpAmb>2</tpAmb></ide><emit><CNPJ>${CNPJ}</CNPJ></emit></infNFe></NFe>`;
  const assinado = A1.assinarXmlEnveloped(xml, lido);
  assert.match(assinado, /<Signature xmlns="http:\/\/www\.w3\.org\/2000\/09\/xmldsig#">/);
  assert.match(assinado, /<Reference URI="#NFe3526/);
  assert.match(assinado, /rsa-sha1/);
  const confere = A1.verificarAssinaturaXml(assinado, lido.certificadoPem);
  assert.deepEqual(
    { ok: confere.ok, digestOk: confere.digestOk, assinaturaOk: confere.assinaturaOk },
    { ok: true, digestOk: true, assinaturaOk: true });
  const adulterado = assinado.replace("<cUF>35</cUF>", "<cUF>33</cUF>");
  const naoConfere = A1.verificarAssinaturaXml(adulterado, lido.certificadoPem);
  assert.equal(naoConfere.ok, false);
  assert.equal(naoConfere.digestOk, false);
});

// ------------------------------------------------------------------ SEFAZ (mock, sem rede)
function transporteMock(respostaXml, registro) {
  return async (pedido) => {
    registro.push(pedido);
    return { status: 200, corpo: respostaXml };
  };
}
const SOAP_STATUS_OK = `<?xml version="1.0"?><soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope">` +
  `<soap:Body><nfeStatusServicoNFResponse><nfeResultMsg>` +
  `<retConsStatServ xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">` +
  `<tpAmb>2</tpAmb><cStat>107</cStat><xMotivo>Servico em Operacao</xMotivo>` +
  `<dhRecbto>2026-12-18T10:00:00-03:00</dhRecbto></retConsStatServ>` +
  `</nfeResultMsg></nfeStatusServicoNFResponse></soap:Body></soap:Envelope>`;

test("status do serviço NF-e em homologação com transporte mockado (mTLS montado)", async () => {
  const chamadas = [];
  const r = await SEFAZ.statusServicoNfe({
    certificado: { pfx: pfxValido, senha: SENHA }, ambiente: "homologacao", uf: "SP",
    transporte: transporteMock(SOAP_STATUS_OK, chamadas),
  });
  assert.equal(r.ok, true);
  assert.equal(r.cStat, "107");
  assert.equal(r.xMotivo, "Servico em Operacao");
  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0].url, SEFAZ.ENDPOINTS_HOMOLOGACAO.statusServico);
  assert.match(chamadas[0].url, /homologacao/);
  assert.match(chamadas[0].corpo, /<consStatServ[^>]*><tpAmb>2<\/tpAmb><cUF>35<\/cUF><xServ>STATUS<\/xServ>/);
  assert.ok(chamadas[0].agente instanceof https.Agent);
  assert.match(String(chamadas[0].agente.options.cert), /BEGIN CERTIFICATE/);
  assert.match(String(chamadas[0].agente.options.key), /PRIVATE KEY/);
});

test("Distribuição DF-e parseia cStat/NSU/documentos e monta distDFeInt", async () => {
  const resposta = `<retDistDFeInt xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01">` +
    `<tpAmb>2</tpAmb><cStat>138</cStat><xMotivo>Documento(s) localizado(s)</xMotivo>` +
    `<ultNSU>000000000000123</ultNSU><maxNSU>000000000000130</maxNSU><loteDistDFeInt>` +
    `<docZip NSU="000000000000123" schema="resNFe_v1.01.xsd">H4sIAAAAAAAA</docZip>` +
    `</loteDistDFeInt></retDistDFeInt>`;
  const chamadas = [];
  const r = await SEFAZ.distribuicaoDfe({
    certificado: { pfx: pfxValido, senha: SENHA }, ambiente: "homologacao",
    cnpj: CNPJ, ultNsu: "120", uf: "SP",
    transporte: transporteMock(resposta, chamadas),
  });
  assert.equal(r.ok, true);
  assert.equal(r.cStat, "138");
  assert.equal(r.ultNSU, "000000000000123");
  assert.equal(r.maxNSU, "000000000000130");
  assert.equal(r.documentos.length, 1);
  assert.equal(r.documentos[0].schema, "resNFe_v1.01.xsd");
  assert.match(chamadas[0].corpo, new RegExp(`<CNPJ>${CNPJ}</CNPJ><distNSU><ultNSU>000000000000120</ultNSU>`));
  assert.match(chamadas[0].url, /homologacao\.nfe\.fazenda\.gov\.br/);
});

test("consulta NF-e por chave parseia cStat; chave inválida nem chama o transporte", async () => {
  const chamadas = [];
  const resposta = `<retConsSitNFe><tpAmb>2</tpAmb><cStat>100</cStat>` +
    `<xMotivo>Autorizado o uso da NF-e</xMotivo></retConsSitNFe>`;
  const r = await SEFAZ.consultarNfe({
    certificado: { pfx: pfxValido, senha: SENHA }, ambiente: "homologacao",
    chave: "35261211222333000181550010000000011000000010",
    transporte: transporteMock(resposta, chamadas),
  });
  assert.equal(r.ok, true);
  assert.equal(r.cStat, "100");
  await assert.rejects(
    SEFAZ.consultarNfe({
      certificado: { pfx: pfxValido, senha: SENHA }, ambiente: "homologacao", chave: "123",
      transporte: transporteMock(resposta, chamadas),
    }), /44 dígitos/);
  assert.equal(chamadas.length, 1);
});

test("produção é recusada nesta fase sem chamar o transporte", async () => {
  const chamadas = [];
  await assert.rejects(
    SEFAZ.statusServicoNfe({
      certificado: { pfx: pfxValido, senha: SENHA }, ambiente: "producao", uf: "SP",
      transporte: transporteMock(SOAP_STATUS_OK, chamadas),
    }), /só roda em homologação/);
  assert.equal(chamadas.length, 0);
});

// ------------------------------------------------------------------ flag de emissão + NFS-e
test("flag FISCAL_EMISSAO_ATIVA desligada bloqueia emissão; ligada também não emite nesta fase", () => {
  assert.equal(SEFAZ.emissaoAtiva({}), false);
  assert.equal(SEFAZ.emissaoAtiva({ FISCAL_EMISSAO_ATIVA: "0" }), false);
  assert.equal(SEFAZ.emissaoAtiva({ FISCAL_EMISSAO_ATIVA: "1" }), true);
  assert.throws(() => SEFAZ.emitirNfe({}), /Emissão automática desligada/);
  assert.throws(() => SEFAZ.emitirNfse({}), /Emissão automática desligada/);
  assert.throws(() => SEFAZ.emitirNfe({ FISCAL_EMISSAO_ATIVA: "1" }), /ainda não foi implementada/);
});

test("NFS-e: sem url_base de homologação não inventa endpoint; com url_base testa mTLS (mock)", async () => {
  await assert.rejects(
    SEFAZ.testarNfseHomologacao({
      provedor: "sorocaba", ambiente: "homologacao",
      certificado: { pfx: pfxValido, senha: SENHA },
      transporte: async () => { throw new Error("não deveria chamar"); },
    }), /URL de homologação da NFS-e não configurada/);
  await assert.rejects(
    SEFAZ.testarNfseHomologacao({ provedor: "focus", ambiente: "homologacao" }),
    /sem cliente nesta fase/);
  const chamadas = [];
  const r = await SEFAZ.testarNfseHomologacao({
    provedor: "nacional", ambiente: "homologacao",
    urlBase: "https://homologacao.exemplo.invalid/nfse",
    certificado: { pfx: pfxValido, senha: SENHA },
    transporte: async (pedido) => { chamadas.push(pedido); return { status: 200, corpo: "ok" }; },
  });
  assert.equal(r.ok, true);
  assert.equal(chamadas[0].metodo, "GET");
  assert.ok(chamadas[0].agente instanceof https.Agent);
  assert.match(r.motivo, /ainda não implementadas/);
});
