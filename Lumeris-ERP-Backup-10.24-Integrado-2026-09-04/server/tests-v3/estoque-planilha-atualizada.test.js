"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

process.env.DATABASE_URL = process.env.DATABASE_URL || "postgres://u:p@x-pooler.localhost/db";
const core = require("../v2/api/estoque-core.js");
const raiz = path.join(__dirname, "..", "..");
const ler = (p) => fs.readFileSync(path.join(raiz, p), "utf8");

test("planilha atualizada: saldo zero é válido e linha errada é ignorada com motivo", () => {
  const r = core.linhasPlanilhaEstoque({ linhas: [
    { linha: 2, codigo: "IE1", nome: "CABO TESTE METROS", saldo: 0, custo: 0, minimo: 0, maximo: 0 },
    { linha: 3, codigo: "IE2", nome: "SEM SALDO", saldo: "#REF!", custo: 1 },
    { linha: 4, codigo: "IE1", nome: "CABO TESTE METROS", saldo: 1, custo: 1 },
  ] });
  assert.equal(r.linhas.length, 1);
  assert.equal(r.linhas[0].saldo, 0);
  assert.equal(r.ignoradas.length, 2);
  assert.match(r.ignoradas[0].motivo, /SALDO ATUAL/);
  assert.match(r.ignoradas[1].motivo, /duplicada/);
});

test("planilha atualizada: prévia separa novo, ajuste e ausente mantido", () => {
  const existentes = [
    { id: 1, codigo: "IE1", nome: "CABO TESTE METROS", categoria: "ELETRICA", minimo: 0, maximo: 0, saldo: 10, custo_medio: 2, ativo: 1 },
    { id: 2, codigo: "IE9", nome: "FORA DA PLANILHA", categoria: "DIVERSOS", minimo: 0, maximo: 0, saldo: 7, custo_medio: 3, ativo: 1 },
  ];
  const p = core.planoPlanilhaEstoque({ arquivo: "teste.xlsx", linhas: [
    { linha: 2, codigo: "IE1", nome: "CABO TESTE METROS", categoria: "ELETRICA", minimo: 0, maximo: 0, saldo: 12, custo: 2 },
    { linha: 3, codigo: "IE2", nome: "ITEM NOVO", categoria: "DIVERSOS", minimo: 0, maximo: 0, saldo: 3, custo: 5 },
  ] }, existentes);
  assert.equal(p.resumo.novos, 1);
  assert.equal(p.resumo.atualizados, 1);
  assert.equal(p.resumo.ajustes_saldo, 1);
  assert.equal(p.resumo.ausentes, 1);
  assert.equal(p.plano[0].diferenca, 2);
});

test("botão e rotas da planilha atualizada existem com trava de administrador", () => {
  const tela = ler("src/v2/pages/Estoque.jsx");
  const rotas = ler("server/v2/api/estoque.js");
  assert.match(tela, /Adicionar planilha de estoque atualizada/);
  assert.match(tela, /estoque\/importar-planilha\/previa/);
  assert.match(tela, /Confirmar importação/);
  assert.match(rotas, /importar-planilha/);
  assert.match(rotas, /papel !== "admin"/);
});
