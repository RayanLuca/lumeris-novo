"use strict";
/* Arquivo para impressão da proposta pelo Lumerinho (22/12/2026):
 * comando de impressão acha a proposta salva e devolve o botão do
 * PDF oficial; gerar proposta continua sendo gerar proposta. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { interpretar } = require("../v2/api/lumerinho");

test("comandos de impressão da proposta", () => {
  const casos = [
    ["arquivo para impressão da proposta da Maria", "Maria"],
    ["gera o arquivo para impressão da proposta da Maria Silva", "Maria Silva"],
    ["imprime a proposta da Maria", "Maria"],
    ["imprimir a proposta do João", "João"],
    ["PDF da proposta da Maria", "Maria"],
    ["gera o pdf da proposta para a Maria", "Maria"],
  ];
  for (const [texto, termo] of casos) {
    const r = interpretar(texto);
    assert.equal(r.intencao, "proposta_impressao", texto);
    assert.equal(r.params.termo, termo, texto);
    assert.equal(r.params.proposta_id, null, texto);
  }
});

test("impressão por número da proposta", () => {
  const r = interpretar("imprime a proposta #12");
  assert.equal(r.intencao, "proposta_impressao");
  assert.equal(r.params.proposta_id, 12);
});

test("gerar proposta continua gerando, sem virar impressão", () => {
  const r = interpretar("proposta para Maria Silva, 10 módulos, kit de R$ 12000");
  assert.equal(r.intencao, "gerar_proposta");
  assert.equal(r.params.cliente, "Maria Silva");
  assert.equal(interpretar("gerar proposta").intencao, "gerar_proposta");
  assert.equal(interpretar("quais propostas temos?").intencao, "precificacoes");
});
