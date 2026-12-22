"use strict";
/* Lumerinho simples (22/12/2026): comandos curtos das 6 coisas que o
 * Rayan pediu — lead, proposta, agendar serviço, custo no projeto,
 * material entrada/saída no projeto e visualizar projetos. */
const test = require("node:test");
const assert = require("node:assert");
const { interpretar } = require("../v2/api/lumerinho");

const casos = [
  ["novo lead Maria Silva, Sorocaba, conta de R$ 800", "criar_lead"],
  ["lead Maria Silva", "criar_lead"],
  ["cria lead", "criar_lead"],
  ["proposta para Maria Silva, 10 módulos, kit de R$ 12000", "gerar_proposta"],
  ["proposta para Maria", "gerar_proposta"],
  ["agenda instalação da Maria sexta às 9h", "criar_compromisso"],
  ["agenda serviço para o cliente João amanhã 10h", "criar_compromisso"],
  ["lança custo de R$ 500 de frete no projeto da Maria", "custo_projeto"],
  ["custo de frete 500 projeto Maria", "custo_projeto"],
  ["entrada de 10 módulos para o projeto da Maria, NF 123, fornecedor Solar", "entrada_estoque"],
  ["chegou 10 de cabo solar para a obra da Maria", "entrada_estoque"],
  ["saiu 10 de cabo solar para a obra da Maria", "saida_estoque"],
  ["ver projetos", "projetos_lista"],
  ["projetos", "projetos_lista"],
  ["como está o projeto da Maria?", "projeto_resumo"],
  ["projeto da Maria", "projeto_resumo"],
  // não pode regredir o que já existia
  ["quais leads estão sem retorno?", "leads_parados"],
  ["move a oportunidade do João para proposta", "mover_etapa"],
  ["propostas da Maria", "precificacoes"],
  ["emite a nota", "bloqueado"],
  ["cadastra o lead João Silva, conta de R$ 800, Sorocaba", "criar_lead"],
  ["gera proposta para o João com 10 módulos e kit de R$ 12000", "gerar_proposta"],
  ["saída de 10 de Cabo solar 6mm para o projeto IE-100", "saida_estoque"],
  ["alertas do dia", "alertas"],
];
for (const [cmd, esperado] of casos) {
  test(`interpreta: ${cmd}`, () => {
    assert.equal(interpretar(cmd).intencao, esperado);
  });
}

test("lead curto traz nome, cidade e conta", () => {
  const p = interpretar("novo lead Maria Silva, Sorocaba, conta de R$ 800").params;
  assert.equal(p.cliente_nome, "Maria Silva");
  assert.equal(p.cidade, "Sorocaba");
  assert.equal(p.conta_luz, 800);
});
test("proposta curta traz cliente, módulos e kit", () => {
  const p = interpretar("proposta para Maria Silva, 10 módulos, kit de R$ 12000").params;
  assert.equal(p.cliente, "Maria Silva");
  assert.equal(p.modulos, 10);
  assert.equal(p.kit, 12000);
});
test("custo traz descrição, valor e projeto", () => {
  const p = interpretar("lança custo de R$ 500 de frete no projeto da Maria").params;
  assert.equal(p.descricao, "frete");
  assert.equal(p.valor, 500);
  assert.equal(p.projeto, "Maria");
});
test("entrada vinculada traz item, qtd e projeto", () => {
  const p = interpretar("chegou 10 de cabo solar para a obra da Maria").params;
  assert.equal(p.qtd, 10);
  assert.equal(p.item, "cabo solar");
  assert.equal(p.projeto, "Maria");
});
test("agendar traz tipo, cliente, dia e hora", () => {
  const p = interpretar("agenda instalação da Maria sexta às 9h").params;
  assert.equal(p.tipo_servico, "instalacao");
  assert.equal(p.cliente_termo, "Maria");
  assert.ok(p.data);
  assert.equal(p.hora_ini, "09:00");
});
