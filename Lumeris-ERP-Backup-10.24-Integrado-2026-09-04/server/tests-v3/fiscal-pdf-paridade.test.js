"use strict";
// PDF das notas (DANFE, DANFSe, resumo da recebida) com os mesmos bytes do Financeiro do notebook.
// As referências (fixtures/fiscal-pdf-notebook.json) foram geradas pelo danfe.py/danfse.py do notebook,
// com notas fictícias: NF-e com e sem protocolo e NFS-e da prefeitura e do Sistema Nacional, cada uma
// nos visuais neutro, cancelado e com a marca da Lumeris e da Iluminar.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const PDF = require("../v2/api/fiscal-pdf");
const REF = require("./fixtures/fiscal-pdf-notebook.json");

const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const MODOS = [["neutro", false, null], ["cancelada", true, null], ["lumeris", false, "LUMERIS"], ["iluminar_canc", true, "ILUMINAR"]];

for (const c of REF.casos) {
  test(`PDF igual ao do notebook: ${c.nome}`, () => {
    const gerar = c.tipo === "NFE" ? PDF.gerarDanfe : PDF.gerarDanfse;
    for (const [modo, canc, marca] of MODOS) assert.equal(sha(gerar(c.xml, canc, marca)), c.pdf[modo], modo);
  });
}

test("resumo da NF-e recebida sem XML igual ao do notebook", () => {
  for (const r of REF.resumos) {
    assert.equal(sha(PDF.gerarResumo(r.dados, false)), r.pdf.neutro);
    assert.equal(sha(PDF.gerarResumo(r.dados, true)), r.pdf.cancelada);
  }
});

test("QR Code e código de barras: estrutura válida", () => {
  const m = PDF.qrGerar("https://www.nfse.gov.br/ConsultaPublica/?tpc=1&chave=1");
  assert.equal(m.length, m[0].length);
  assert.equal((m.length - 17) % 4, 0);
  const barras = PDF.code128c("35261111222333000181550010000095371000000001");
  assert.ok(barras.startsWith("211232") && barras.endsWith("2331112"));
});

test("XML com DOCTYPE é recusado", () => {
  assert.throws(() => PDF.gerarDanfe('<!DOCTYPE x [<!ENTITY a "b">]><NFe/>'), /DOCTYPE/);
});
