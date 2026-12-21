"use strict";
// Emissão fiscal igual à do Financeiro do notebook. As referências em
// fixtures/fiscal-paridade-notebook.json saíram do próprio notebook
// (Python + .NET) em 21/12/2026. Nenhum teste aqui acessa a rede: a SEFAZ e
// a prefeitura são simuladas.
const test = require("node:test");
const assert = require("node:assert/strict");
const zlib = require("zlib");
const forge = require("node-forge");
const DSIG = require("../v2/api/fiscal-dsig");
const NFSE = require("../v2/api/fiscal-nfse");
const NFE = require("../v2/api/fiscal-nfe");
const R = require("../v2/api/fiscal-regras");
const REF = require("./fixtures/fiscal-paridade-notebook.json");

let credTeste = null;
function cred() {
  if (credTeste) return credTeste;
  const k = forge.pki.rsa.generateKeyPair(1024);
  const c = forge.pki.createCertificate();
  c.publicKey = k.publicKey; c.serialNumber = "01";
  c.validity.notBefore = new Date(); c.validity.notAfter = new Date(Date.now() + 864e5);
  const a = [{ name: "commonName", value: "TESTE:11222333000181" }];
  c.setSubject(a); c.setIssuer(a); c.sign(k.privateKey, forge.md.sha256.create());
  credTeste = { chavePem: forge.pki.privateKeyToPem(k.privateKey), certPem: forge.pki.certificateToPem(c) };
  return credTeste;
}

test("arredondamento igual ao Python (round e f-string)", () => {
  assert.equal(R.pyRound(8000.005, 2), 8000.01);
  assert.equal(R.pyRound(0.125, 2), 0.12);
  assert.equal(R.pyRound(0.375, 2), 0.38);
  assert.equal(R.pyRound(2.675, 2), 2.67);
  assert.equal(R.pyRound(-1.005, 2), -1);
  assert.equal(R.pyFmt(1234.565, 2), "1234.57");
  assert.equal(R.pyFmt(999.995, 2), "1000.00");
  assert.equal(R.pyFmt(21.333, 10), "21.3330000000");
});

for (const c of REF.dps.cenarios) {
  test(`DPS (NFS-e) idêntica ao notebook: ${c.nome}`, () => {
    const r = NFSE.montar(c.n, c.cfg, c.numero, c.serie, c.amb, c.agora || "2026-12-21T10:15:30-03:00", c.leiaute);
    assert.deepEqual({ id: r.id, xml: r.xml }, REF.dps.python[c.nome]);
  });
}

for (const c of REF.nfe.cenarios) {
  test(`NF-e idêntica ao notebook: ${c.nome}`, () => {
    const r = NFE.montar(c.n, c.cfg, c.numero, c.serie, c.amb,
      { agora: c.agora || "2026-12-21T10:15:30-03:00", cnf: c.cnf, cont: c.cont, stRetido: (i) => i });
    assert.deepEqual({ chave: r.chave, xml: r.xml }, REF.nfe.python[c.nome]);
  });
}

for (const d of REF.dsig) {
  test(`assinatura igual à do .NET do notebook: ${d.tag} ${d.alg}`, () => {
    const assinado = DSIG.assinar(d.documento, d.tag, cred(), d.alg);
    assert.equal(assinado.match(/<DigestValue>([^<]+)<\/DigestValue>/)[1], d.digest_dotnet);
    assert.equal(assinado.replace(/<Signature[\s\S]*<\/Signature>/, ""), d.sem_assinatura_dotnet);
    assert.deepEqual(DSIG.conferir(assinado), { ok: true });
    const adulterado = assinado.replace("<nDPS>123</nDPS>", "<nDPS>124</nDPS>").replace("<natOp>VENDA</natOp>", "<natOp>VENDA2</natOp>")
      .replace("<cOrgao>35</cOrgao>", "<cOrgao>36</cOrgao>");
    assert.equal(DSIG.conferir(adulterado).ok, false);
  });
}

test("NF-e: envio simulado autorizado monta o nfeProc e libera a tentativa", async () => {
  const c = REF.nfe.cenarios[0];
  const n = { ...c.n, servico: { ...c.n.servico } };
  const gravadas = [];
  const ctx = {
    nota: n, cfg: c.cfg, ambiente: "homologacao", stRetido: (i) => i,
    reservarNumero: async () => [77, "1"], liberarNumero: async () => {},
    guardarTentativa: async (t) => { gravadas.push(t); n.servico = { ...n.servico, tentativa: t || undefined }; },
    executar: async (servico, amb, doc) => {
      assert.equal(servico, "autorizacao");
      const ch = doc.match(/Id="NFe(\d{44})"/)[1];
      return `<retEnviNFe><cStat>104</cStat><xMotivo>Lote processado</xMotivo><protNFe versao="4.00"><infProt><cStat>100</cStat>`
        + `<xMotivo>Autorizado o uso da NF-e</xMotivo><chNFe>${ch}</chNFe><nProt>135260000000001</nProt></infProt></protNFe></retEnviNFe>`;
    },
  };
  const r = await NFE.emitir(ctx, 0);
  assert.equal(r.status, "autorizada");
  assert.equal(r.numero, "77");
  assert.equal(r.protocolo, "135260000000001");
  assert.match(r.xml, /^<\?xml version="1.0" encoding="UTF-8"\?><nfeProc[^>]*><NFe [\s\S]*<\/NFe><protNFe/);
  assert.equal(gravadas[0].numero, 77);
  assert.equal(gravadas.at(-1), null);
});

test("NF-e: número já usado (539) pula para o seguinte; rejeição traz o que fazer", async () => {
  const c = REF.nfe.cenarios[1];
  let prox = 10, liberou = 0;
  const n = { ...c.n, servico: { ...c.n.servico } };
  const ctx = {
    nota: n, cfg: c.cfg, ambiente: "homologacao",
    reservarNumero: async () => [prox, "1"], liberarNumero: async () => { liberou += 1; prox += 1; },
    guardarTentativa: async (t) => { n.servico = { ...n.servico, tentativa: t || undefined }; },
    executar: async () => (prox === 10
      ? "<retEnviNFe><cStat>104</cStat><protNFe><infProt><cStat>539</cStat><xMotivo>Duplicidade de NF-e</xMotivo></infProt></protNFe></retEnviNFe>"
      : "<retEnviNFe><cStat>104</cStat><protNFe><infProt><cStat>778</cStat><xMotivo>NCM inexistente</xMotivo></infProt></protNFe></retEnviNFe>"),
  };
  const r = await NFE.emitir(ctx, 0);
  assert.equal(r.status, "rejeitada");
  assert.equal(liberou, 1);
  assert.match(r.retorno, /^778 – NCM inexistente .*→ O que fazer: NCM inexistente: corrija/);
  assert.match(r.retorno, /pulou para o nº 11/);
});

test("NFS-e: envio simulado ao Sistema Nacional e à Prefeitura de Sorocaba", async () => {
  for (const c of REF.dps.cenarios.slice(0, 3)) {
    const prov = c.nome.includes("sorocaba") ? "sorocaba" : "nacional";
    const n = { ...c.n, servico: { ...c.n.servico } };
    let enviada = null;
    const ctx = {
      nota: n, cfg: c.cfg, integ: { provedor: prov, ambiente: c.amb }, agora: "2026-12-21T10:15:30-03:00",
      assinar: (xml, tag, alg) => DSIG.assinar(xml, tag, cred(), alg),
      reservarNumero: async () => [c.numero, c.serie], guardarTentativa: async (t) => { n.servico.tentativa = t || undefined; },
      rest: async (metodo, url, corpo) => {
        assert.equal(metodo, "POST");
        assert.ok(url.endsWith("/nfse"));
        enviada = zlib.gunzipSync(Buffer.from(JSON.parse(corpo).dpsXmlGZipB64, "base64")).toString("utf8");
        const nfse = `<NFSe><infNFSe Id="NFS3552205"><nNFSe>4321</nNFSe></infNFSe></NFSe>`;
        return [201, JSON.stringify({ chaveAcesso: "NFS35522052211222333000181000000000004321", nfseXmlGZipB64: zlib.gzipSync(nfse).toString("base64") })];
      },
    };
    const r = await NFSE.emitir(ctx);
    assert.equal(r.status, "autorizada");
    assert.equal(r.numero, "4321");
    assert.ok(enviada.startsWith('<?xml version="1.0" encoding="UTF-8"?><DPS'));
    assert.match(enviada, prov === "sorocaba" ? /rsa-sha1/ : /rsa-sha256/);
    assert.deepEqual(DSIG.conferir(enviada.replace(/^<\?xml[^>]*\?>/, "")), { ok: true });
    if (prov === "sorocaba") assert.match(enviada, /<serie>10001<\/serie>/);
  }
});
