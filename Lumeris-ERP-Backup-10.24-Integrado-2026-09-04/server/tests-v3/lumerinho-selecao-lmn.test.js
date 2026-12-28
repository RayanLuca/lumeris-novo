"use strict";
/* Seleção do tipo LMN que não avançava (28/12/2026, Rayan: "clico para
 * selecionar um tipo de LMN, ameaça ir porém não vai e não acontece
 * nada"). Dois caminhos travavam em espera de rede sem retorno visual:
 * 1) Lumerinho: fetch sem timeout, erro engolido caindo na busca de kit
 *    e botões de resposta rápida desabilitados para sempre na falha;
 *    no servidor, consulta de opções lenta segurava a próxima pergunta
 *    e id de usuário não numérico virava NaN na auditoria/pendência.
 * 2) CRM: selecionar LMN/LE/LSS esperava a reserva de numeração e a
 *    abertura da janela esperava a configuração de preços (timeout de
 *    45s) antes de mostrar qualquer coisa. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const legacy = fs.readFileSync(
  path.join(__dirname, "..", "..", "public", "legacy", "app.js"), "utf8");
const lumerinho = fs.readFileSync(
  path.join(__dirname, "..", "v2", "api", "lumerinho.js"), "utf8");

test("Lumerinho: chamada com timeout e erro claro na conversa", () => {
  assert.match(legacy, /AbortSignal\.timeout\(20000\)/);
  assert.match(legacy, /demorou demais para responder/);
  // erro não cai mais em silêncio/busca de kit: aparece e devolve false
  assert.match(legacy, /appendKitChatBubble\("bot", \(e && e\.message\)/);
  assert.doesNotMatch(legacy, /não conseguiu\/\.test\(e\.message\)/);
});

test("Lumerinho: botão de resposta rápida reativa se o envio falhar", () => {
  assert.match(legacy, /const ok = await enviarTextoLumerinho\(b\.valor\)/);
  assert.match(legacy, /if \(!ok\) div\.querySelectorAll\("button"\)/);
});

test("Lumerinho servidor: opções com timeout e id não numérico sem NaN", () => {
  assert.match(lumerinho, /Promise\.race\(\[\s*Promise\.resolve\(\)\.then\(\(\) => passo\.opcoes/);
  assert.match(lumerinho, /Number\.isFinite\(Number\(usuario\.id\)\)/);
  assert.doesNotMatch(lumerinho, /\[Number\(usuario\.id\)\]\)\.catch/);
});

test("CRM: selecionar tipo avança antes da reserva de numeração", () => {
  const trecho = legacy.match(
    /data-wizard-opportunity-type[\s\S]{0,1600}?navigateOpportunityFlowStep\("2"\);/);
  assert.ok(trecho, "handler do tipo existe");
  assert.doesNotMatch(trecho[0], /await allocateNextProposalNumber/);
  assert.match(legacy, /allocateNextProposalNumber\(type\)\.then/);
});

test("CRM: abrir oportunidade não espera config de preços nem numeração", () => {
  assert.doesNotMatch(legacy, /await refreshGlobalProposalPricingConfig\(\);\s*\n if \(!els\.opportunityDialog/);
  assert.doesNotMatch(legacy, /generatedProposalNumber = await allocateNextProposalNumber/);
  assert.match(legacy, /refreshGlobalProposalPricingConfig\(\)\.then/);
});
