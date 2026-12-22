"use strict";
/* Conversa guiada do Lumerinho: comandos pelados dos botões iniciam as
 * perguntas; comando completo segue direto. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { interpretar, FLUXOS_GUIADOS } = require("../v2/api/lumerinho");

test("botões iniciam conversa guiada", () => {
  const casos = [
    ["gerar proposta", "gerar_proposta"],
    ["agendar serviço", "criar_compromisso"],
    ["lançar custo", "custo_projeto"],
    ["entrada de material", "entrada_estoque"],
    ["saída de material", "saida_estoque"],
    ["registra presença", "marcar_presenca"],
    ["ver um projeto", "projeto_resumo"],
  ];
  for (const [texto, intencao] of casos) {
    const r = interpretar(texto);
    assert.equal(r.intencao, intencao, texto);
    assert.equal(r.params._guiado, true, texto);
  }
});

test("fluxos guiados cobrem as criações pedidas", () => {
  for (const intencao of ["criar_lead", "gerar_proposta", "criar_compromisso",
    "custo_projeto", "entrada_estoque", "saida_estoque", "criar_conta",
    "marcar_presenca", "projeto_resumo"]) {
    assert.ok(Array.isArray(FLUXOS_GUIADOS[intencao]), intencao);
    assert.ok(FLUXOS_GUIADOS[intencao].length >= 1, intencao);
  }
});

test("comando completo não marca guiado", () => {
  const r = interpretar("proposta para Maria Silva, 10 módulos, kit de R$ 12000");
  assert.equal(r.intencao, "gerar_proposta");
  assert.equal(r.params._guiado, undefined);
  assert.equal(r.params.modulos, 10);
});
