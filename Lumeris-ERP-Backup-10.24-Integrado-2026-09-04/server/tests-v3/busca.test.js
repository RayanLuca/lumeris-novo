"use strict";
// Busca inteligente usada em todas as telas (server/core/busca.js = src/v2/lib/busca.js).
const test = require("node:test"), assert = require("node:assert"), fs = require("fs"), path = require("path");
const { casaBusca, filtraBusca } = require("../core/busca");
const L = [
  { nome: "João da Silva Teste", tel: "(15) 90000-1234", doc: "123.456.789-09", cod: "MN 0374-12-26", valor: 1234.5, data: "2026-12-23" },
  { nome: "Eduardo Exemplo", tel: "15 90000-9999", doc: "00.000.000/0001-91", cod: "IE 1279-11-26", valor: 80, data: "2026-11-02" },
  { nome: "Marta Fictícia", tel: "", doc: "", cod: "ISS 067-11-26", valor: 10, data: null },
];
const acha = (q) => filtraBusca(L, q, (x) => [x.nome, x.tel, x.doc, x.cod, x.valor, x.data]).map((x) => x.nome.split(" ")[0]);
test("sem acento, em qualquer ordem e pela metade", () => {
  assert.deepEqual(acha("joao"), ["João"]);
  assert.deepEqual(acha("silva jo"), ["João"]);
  assert.deepEqual(acha("FICTICIA"), ["Marta"]);
});
test("telefone, documento, código, valor e data com ou sem pontuação", () => {
  for (const q of ["15900001234", "90000-1234", "12345678909", "mn374", "MN-0374", "mn 0374-12-26", "1.234,50", "23/12/2026"])
    assert.deepEqual(acha(q), ["João"], q);
  assert.deepEqual(acha("00000000000191"), ["Eduardo"]);
});
test("erro de digitação só quando nada bate exatamente", () => {
  assert.deepEqual(acha("eduado"), ["Eduardo"]);
  assert.deepEqual(acha("slva"), ["João"]);
  assert.deepEqual(acha("marta"), ["Marta"]);
  assert.deepEqual(acha("zzzz"), []);
  assert.deepEqual(acha("mn999"), []);
});
test("termo vazio mostra tudo e letras não casam entre duas palavras", () => {
  assert.equal(acha("  ").length, 3);
  assert.equal(casaBusca("aeduardo", ["Marta Eduardo"]), false);
});
test("a regra da tela e a do servidor são a mesma", () => {
  const corpo = (f) => { const t = fs.readFileSync(path.join(__dirname, f), "utf8").replace(/\r\n/g, "\n"); return t.slice(t.indexOf("// Busca inteligente"), t.indexOf("\nexport ") > 0 ? t.indexOf("\nexport ") : t.indexOf("\nmodule.exports")).trim(); };
  assert.equal(corpo("../core/busca.js"), corpo("../../src/v2/lib/busca.js"));
});
