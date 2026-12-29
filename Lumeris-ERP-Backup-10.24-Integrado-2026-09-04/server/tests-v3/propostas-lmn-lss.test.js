"use strict";
/* Propostas LMN/LSS pelo CRM e pelo Lumerinho (28/12/2026, pedido do Rayan):
 * manutenção/preventiva -> LMN, seguro -> LSS, instalação -> LE. Cálculos
 * fiéis às planilhas MN/LSS enviadas, com valores fictícios. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const { modeloDoTipo, normalizarModelo, prepararLmn, prepararLss } =
  require("../v2/api/proposta-modelos");
const { interpretar } = require("../v2/api/lumerinho");
const raiz = path.join(__dirname, "..", "..");
const ler = (p) => fs.readFileSync(path.join(raiz, p), "utf8");

test("modelo pelo tipo de negócio do CRM", () => {
  assert.equal(modeloDoTipo("instalacao"), "LE");
  assert.equal(modeloDoTipo("manutencao"), "LMN");
  assert.equal(modeloDoTipo("preventiva"), "LMN");
  assert.equal(modeloDoTipo("seguro"), "LSS");
  assert.equal(modeloDoTipo("monitoramento"), null);
  assert.equal(modeloDoTipo("material"), null);
  assert.equal(normalizarModelo("mn"), "LMN");
  assert.equal(normalizarModelo("ISS"), "LSS");
  assert.equal(normalizarModelo("IE"), "LE");
});

test("LMN: serviços + materiais + deslocamento (km x 0,98 + pedágios) - desconto", () => {
  const { dados, resultado } = prepararLmn({
    services: [
      { description: "Substituição de módulo", quantity: 2, value: 160 },
      { description: "Descarte de módulos", quantity: 2, value: 94 },
    ],
    materials: [{ description: "Módulo fotovoltaico 550W", quantity: 2, value: 714 }],
    distanceKm: 100, tollQuantity: 2, tollValue: 10, discount: 0,
  });
  assert.equal(resultado.servicos, 508);
  assert.equal(resultado.materiais, 1428);
  assert.equal(resultado.deslocamento, 118);
  assert.equal(resultado.total, 2054);
  // pagamento padrão da planilha: metade no aceite, metade após finalizar
  assert.equal(dados.payment1, 1027);
  assert.equal(dados.payment2, 1027);
  assert.match(dados.payment1Label, /ACEITE/);
});

test("LMN: desconto e validações", () => {
  const { resultado } = prepararLmn({
    services: [{ description: "Preventiva completa", quantity: 1, value: 1000 }],
    discount: 100,
  });
  assert.equal(resultado.total, 900);
  assert.throws(() => prepararLmn({ services: [] }), /pelo menos um serviço/);
  assert.throws(() => prepararLmn({
    services: [{ description: "X", quantity: 1, value: 100 }], discount: 100,
  }), /desconto deve ser menor/);
  assert.throws(() => prepararLmn({
    services: [{ description: "X", quantity: 0, value: 100 }],
  }), /quantidade/);
});

test("LSS: planos de 1/2/3 anos e plano escolhido", () => {
  const { dados, resultado } = prepararLss({
    price1Year: 900, price2Years: 1600, price3Years: 2100, anos: 2,
  });
  assert.equal(resultado.total, 1600);
  assert.equal(dados.anos, 2);
  assert.throws(() => prepararLss({ price1Year: 900 }), /2 anos/);
});

test("Lumerinho entende gerar e imprimir LMN/LSS/LE", () => {
  let r = interpretar("proposta LMN para Maria Silva, manutenção preventiva de R$ 1500");
  assert.equal(r.intencao, "gerar_proposta");
  assert.equal(r.params.modelo, "LMN");
  assert.equal(r.params.cliente, "Maria Silva");
  assert.equal(r.params.valor, 1500);

  r = interpretar("gera proposta LSS para João Souza, 1 ano R$ 900, 2 anos R$ 1600, 3 anos R$ 2100");
  assert.equal(r.intencao, "gerar_proposta");
  assert.equal(r.params.modelo, "LSS");
  assert.equal(r.params.preco_1_ano, 900);
  assert.equal(r.params.preco_2_anos, 1600);
  assert.equal(r.params.preco_3_anos, 2100);

  r = interpretar("imprime a proposta LMN da Maria");
  assert.equal(r.intencao, "proposta_impressao");
  assert.equal(r.params.modelo, "LMN");
  assert.equal(r.params.termo, "Maria");

  r = interpretar("imprime a proposta LSS 076-12-26");
  assert.equal(r.intencao, "proposta_impressao");
  assert.equal(r.params.modelo, "LSS");
  assert.equal(r.params.codigo, "LSS 076-12-26");

  r = interpretar("proposta para Maria Silva, 10 módulos, kit de R$ 12000");
  assert.equal(r.intencao, "gerar_proposta");
  assert.equal(r.params.modelo, null);
});

test("CRM etapa 3 e PDF despacham pelo modelo", () => {
  const crm = ler("src/v2/pages/Crm.jsx");
  assert.match(crm, /MODELO_DO_TIPO = \{ instalacao: 'LE', manutencao: 'LMN', preventiva: 'LMN', seguro: 'LSS' \}/);
  assert.match(crm, /<PropostaModelo key=\{versao\} oportunidade=\{o\} modelo=\{MODELO_DO_TIPO\[o\.tipo\]\} /);
  const prec = ler("server/v2/api/precificacao.js");
  assert.match(prec, /generateLmnProposalPdf/);
  assert.match(prec, /generateLssProposalPdf/);
  assert.match(prec, /numeroPropostaModelo/);
  const lum = ler("server/v2/api/lumerinho.js");
  assert.match(lum, /p\.modelo === "LMN"/);
  assert.match(lum, /acaoImpressaoProposta\(v\.id, payload\.modelo\)/);
});
