"use strict";
/* Lumerinho — correções de 21/12/2026: estoque na mesma fonte/critério
 * do Dashboard e contas separadas em vencidas x próximos 7 dias. */
const test = require("node:test");
const assert = require("node:assert");
const { agruparContas, textoContasVencendo, classificarEstoque } =
  require("../v2/api/lumerinho");

test("estoque: abaixo do mínimo e zerado aparecem (critério do Dashboard)", () => {
  const { abaixo, zerados } = classificarEstoque([
    { nome: "Cabo solar 6mm", saldo: 40, minimo: 100, ativo: true },
    { nome: "Conector MC4", saldo: 0, minimo: 50, ativo: true },
    { nome: "Painel 550W", saldo: 30, minimo: 10, ativo: true },
    { nome: "Item inativo zerado", saldo: 0, minimo: 5, ativo: false },
    { nome: "Sem mínimo definido", saldo: 3, minimo: 0, ativo: true },
  ]);
  assert.deepEqual(abaixo.map((i) => i.nome), ["Cabo solar 6mm"]);
  assert.deepEqual(zerados.map((i) => i.nome), ["Conector MC4"]);
});

test("contas: vencida antiga fora dos próximos 7 dias, dentro de vencidas", () => {
  const linhas = [
    { data: "2026-01-26", valor: 29400, rotulo: "Pagar R$ 29.400,00 — antiga" },
    { data: "2026-12-24", valor: 450, rotulo: "Pagar R$ 450,00 — energia" },
    { data: "2026-12-21", valor: 100, rotulo: "Receber R$ 100,00 — hoje" },
  ];
  const { vencidas, proximos, totalVencidas, totalProximos } =
    agruparContas(linhas, "2026-12-21");
  assert.equal(vencidas.length, 1);
  assert.equal(totalVencidas, 29400);
  assert.equal(proximos.length, 2);
  assert.equal(totalProximos, 550);

  const texto = textoContasVencendo(linhas, "2026-12-21");
  assert.match(texto, /Vencidas: 1 conta\(s\)/);
  assert.match(texto, /Vencendo nos próximos 7 dias \(até 28\/12\/2026\): 2 conta\(s\)/);
  assert.ok(texto.indexOf("26/01/2026") < texto.indexOf("Vencendo nos próximos"));
});

test("contas: nada vencido nem vencendo", () => {
  assert.match(textoContasVencendo([], "2026-12-21"), /Nenhuma conta vencida/);
});
