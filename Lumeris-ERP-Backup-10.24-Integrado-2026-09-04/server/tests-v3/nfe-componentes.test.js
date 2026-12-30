"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
test("componentes do kit: texto da nota vira linhas e volta igual", async () => {
  const { linhasDoTexto, textoDasLinhas } = await import("../../src/v2/lib/componentes.mjs");
  const texto = "1 INVERSOR SOLAR HIBRIDO 7,5KW;\n2 BATERIAS DE LITIO;";
  assert.deepEqual(linhasDoTexto(texto), [{ qtd: "1", descricao: "INVERSOR SOLAR HIBRIDO 7,5KW" }, { qtd: "2", descricao: "BATERIAS DE LITIO" }]);
  assert.equal(textoDasLinhas(linhasDoTexto(texto)), texto);
  assert.deepEqual(linhasDoTexto("Cabos e conectores\r\n\r\n12,5 METROS DE CABO"), [{ qtd: "", descricao: "Cabos e conectores" }, { qtd: "12,5", descricao: "METROS DE CABO" }]);
  assert.equal(textoDasLinhas([{ qtd: "3", descricao: " " }, { qtd: "", descricao: "ESTRUTURA;" }]), "ESTRUTURA;");
  assert.deepEqual(linhasDoTexto(null), []); assert.equal(textoDasLinhas([]), "");
});
