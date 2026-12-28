"use strict";
/* Troca de sigla comercial (28/12/2026, pedido do Rayan): IE vira LE, MN
 * vira LMN e ISS vira LSS na exibição e na numeração nova; busca aceita as
 * duas formas; ISS de imposto, IE de inscrição estadual e MN dentro de
 * palavra não viram código. LEV continua LEV. Dados fictícios. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { extrairCodigoProjeto, converterCodigoComercial } = require("../v2/api/projeto-codigo");
const { casaBusca } = require("../core/busca");

test("exibição: código antigo gravado aparece convertido", () => {
  assert.equal(converterCodigoComercial("IE 1424-12-26"), "LE 1424-12-26");
  assert.equal(converterCodigoComercial("MN 356-11-26"), "LMN 356-11-26");
  assert.equal(converterCodigoComercial("ISS-062-07-2026"), "LSS 062-07-2026");
  assert.equal(converterCodigoComercial("LE 1426-12-26"), "LE 1426-12-26");
  assert.equal(converterCodigoComercial("LMN 0376-12-26"), "LMN 0376-12-26");
  assert.equal(converterCodigoComercial("LEV 0141-10-26"), "LEV 0141-10-26");
  assert.equal(extrairCodigoProjeto("APP1-C07BF5", "MN 356-11-26 Laercio").codigo, "LMN 356-11-26");
  assert.equal(extrairCodigoProjeto("", "ISS 076-12-26 Ana").codigo, "LSS 076-12-26");
});

test("falsos positivos: imposto, inscrição estadual e palavra comum intactos", () => {
  assert.equal(converterCodigoComercial("ISS 5%"), "ISS 5%");
  assert.equal(converterCodigoComercial("Maria MN Silva"), "Maria MN Silva");
  assert.equal(extrairCodigoProjeto("APP1-123456", "Casa MN Maria").codigo, "");
  assert.equal(casaBusca("LSS 5", ["ISS 5% sobre serviços"]), false);
  assert.equal(casaBusca("LE 123456789", ["IE 123456789"]), false);
});

test("busca aceita sigla antiga e nova para o mesmo código", () => {
  assert.equal(casaBusca("MN 356", ["LMN 356-11-26 Laercio"]), true);
  assert.equal(casaBusca("LMN356", ["MN 356-11-26 Laercio"]), true);
  assert.equal(casaBusca("IE 1424", ["LE 1424-12-26"]), true);
  assert.equal(casaBusca("LE1424", ["IE 1424-12-26"]), true);
  assert.equal(casaBusca("ISS 062", ["LSS 062-07-2026"]), true);
  assert.equal(casaBusca("LSS062", ["ISS-062-07-2026"]), true);
});

test("numeração nova nasce LE/LMN/LSS e contador antigo é aproveitado", () => {
  const raiz = path.join(__dirname, "..", "..");
  const crm = fs.readFileSync(path.join(raiz, "server/v2/api/crm.js"), "utf8");
  assert.match(crm, /SIGLA = \{ instalacao: "LE", manutencao: "LMN", preventiva: "MP", seguro: "LSS"/);
  assert.match(crm, /SIGLAS_PROJETO = \["LE", "LMN", "MP", "MAT", "LSS", "IMS"\]/);
  assert.match(crm, /lido\[SIGLA_ANTIGA\[x\]\]/);
  assert.match(crm, /reservarNumero\(tx, "LE"\)/);
  const schemas = fs.readFileSync(path.join(raiz, "src/v2/schemas.js"), "utf8");
  assert.match(schemas, /\['seguro', 'Seguro', 'seguro', 'LSS', \['LSS', 'ISS'\]/);
  // busca igual nos dois lados (servidor e tela), fora cabeçalho/export
  const corpo = (p) => fs.readFileSync(path.join(raiz, p), "utf8")
    .replace(/^"use strict";\n/, "").replace(/module\.exports.*$/s, "").replace(/export \{.*$/s, "");
  assert.equal(corpo("server/core/busca.js"), corpo("src/v2/lib/busca.js"));
});
