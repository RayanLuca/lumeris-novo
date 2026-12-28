"use strict";
/* Frete e seguro no valor final do kit (28/12/2026, pedido do Rayan): a leitura do
 * PDF puxa produtos, frete e seguro separados, a prévia mostra a soma editável e a
 * Proposta usa o valor final. Valores fictícios; o PDF real não entra no repo. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const raiz = path.join(__dirname, "..", "..");
const ler = (p) => fs.readFileSync(path.join(raiz, p), "utf8");
async function parser() {
  return import("data:text/javascript;base64," + Buffer.from(ler("src/v2/lib/kitPdf.js")).toString("base64"));
}
const base = [
  "Kit solar 4,96 kWp colonial",
  "8 módulos DAH Solar 620Wp",
  "1 inversor Auxsol 5kW",
  "Estrutura colonial, cabo solar 6mm",
];

test("PDF com frete e seguro: valor final é a soma", async () => {
  const { kitDoTexto } = await parser();
  const { kit } = kitDoTexto([...base,
    "+ Total de Produtos: R$ 10.000,00",
    "+ Valor do Frete: R$ 750,50",
    "+ Valor do Seguro: R$ 123,45 Valor total:",
    "R$ 10.873,95",
  ]);
  assert.equal(kit.custo, 10000);
  assert.equal(kit.frete, 750.5);
  assert.equal(kit.seguro, 123.45);
  assert.equal(kit.custo_final, 10873.95);
});

test("valor na linha seguinte ao rótulo e seguro acima de R$ 100 não vira custo", async () => {
  const { kitDoTexto } = await parser();
  const { kit } = kitDoTexto([...base,
    "+ Total de Produtos:",
    "R$ 9.000,00",
    "Frete:",
    "R$ 600,00",
    "Seguro da carga R$ 250,00",
  ]);
  assert.equal(kit.custo, 9000);
  assert.equal(kit.frete, 600);
  assert.equal(kit.seguro, 250);
  assert.equal(kit.custo_final, 9850);
});

test("PDF sem frete/seguro: campos vazios editáveis, final = produtos", async () => {
  const { kitDoTexto } = await parser();
  const { kit } = kitDoTexto([...base, "Custo do kit: R$ 8.500,00"]);
  assert.equal(kit.custo, 8500);
  assert.equal(kit.frete, "");
  assert.equal(kit.seguro, "");
  assert.equal(kit.custo_final, 8500);
});

test("persistência, prévia recalculando e Proposta usando o valor final", () => {
  const mig = ler("server/v2/migrations/012_kits_frete_seguro.sql");
  assert.match(mig, /ADD COLUMN IF NOT EXISTS frete numeric\(14,2\) NOT NULL DEFAULT 0/);
  assert.match(mig, /ADD COLUMN IF NOT EXISTS seguro numeric\(14,2\) NOT NULL DEFAULT 0/);
  const api = ler("server/v2/api/kits-homologacoes.js");
  assert.match(api, /custo_final: r2\(Number\(r\.custo\) \+ Number\(r\.frete \|\| 0\) \+ Number\(r\.seguro \|\| 0\)\)/);
  assert.match(api, /"custo", "frete", "seguro", "preco_promocional"/);
  assert.match(api, /Frete inválido/);
  assert.match(api, /Seguro inválido/);
  const tela = ler("src/v2/pages/KitsProposta.jsx");
  assert.match(tela, /const valorFinal = n\(k\.custo\) \+ n\(k\.frete\) \+ n\(k\.seguro\)/);
  assert.match(tela, /label="Produtos \(compra\) \*"/);
  assert.match(tela, /label="Frete"/);
  assert.match(tela, /label="Seguro"/);
  assert.match(tela, /label="Valor final do kit"/);
  assert.match(tela, /frete: n\(k\.frete\), seguro: n\(k\.seguro\)/);
  assert.match(tela, /brl\(k\.custo_final \?\? k\.custo\)/);
  const prec = ler("src/v2/pages/Precificacao.jsx");
  assert.match(prec, /kit: String\(k\.custo_final \?\? k\.custo\)/);
});
