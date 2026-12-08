"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { defaultInstallMaterialCost } = require("../../public/legacy/proposal-engine");

test("calcula o custo padrão de material pelas faixas de quantidade de placas", () => {
  assert.equal(defaultInstallMaterialCost(0), 0);
  assert.equal(defaultInstallMaterialCost(1), 550);
  assert.equal(defaultInstallMaterialCost(14), 550);
  assert.equal(defaultInstallMaterialCost(15), 1455);
  assert.equal(defaultInstallMaterialCost(40), 1455);
  assert.equal(defaultInstallMaterialCost(41), 6100);
});

test("permite aplicar os valores configurados nas faixas de material", () => {
  const materials = { materialSmall: 600, materialMedium: 1500, materialLarge: 6200 };
  assert.equal(defaultInstallMaterialCost(14, materials), 600);
  assert.equal(defaultInstallMaterialCost(15, materials), 1500);
  assert.equal(defaultInstallMaterialCost(41, materials), 6200);
});
