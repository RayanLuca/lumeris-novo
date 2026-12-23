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

const { valorDe, negocioDe, TIPOS_NEGOCIO } = require("../v2/api/lumerinho");

test("lead: negócio dito no comando é reconhecido e não vira cidade/nome", () => {
  const casos = [
    ["novo lead Maria Silva, manutenção", "manutencao", "Maria Silva"],
    ["novo lead João, manutenção preventiva, Itu", "preventiva", "João"],
    ["novo lead Ana monitoramento", "monitoramento", "Ana"],
    ["novo lead Pedro, seguro", "seguro", "Pedro"],
    ["novo lead Luiza, instalação", "instalacao", "Luiza"],
  ];
  for (const [texto, negocio, nome] of casos) {
    const r = interpretar(texto);
    assert.equal(r.intencao, "criar_lead", texto);
    assert.equal(r.params.negocio, negocio, texto);
    assert.equal(r.params.cliente_nome, nome, texto);
    assert.notEqual(r.params.cidade, "manutenção", texto);
  }
  assert.equal(interpretar("novo lead João, manutenção preventiva, Itu").params.cidade, "Itu");
});

test("lead guiado pergunta qual é o negócio com os tipos reais do CRM", async () => {
  const passo = FLUXOS_GUIADOS.criar_lead.find((s) => s.campo === "negocio");
  assert.ok(passo, "passo negocio existe");
  assert.match(passo.pergunta, /Qual é o negócio/);
  assert.equal(passo.opcional, true, "pode pular");
  const opcoes = await passo.opcoes();
  assert.deepEqual(opcoes.map((o) => o.valor),
    ["instalacao", "manutencao", "preventiva", "seguro", "monitoramento", "material"]);
  assert.deepEqual(opcoes.map((o) => o.rotulo), Object.values(TIPOS_NEGOCIO));
  // negócio vem depois do nome, antes da cidade
  const campos = FLUXOS_GUIADOS.criar_lead.map((s) => s.campo);
  assert.deepEqual(campos, ["cliente_nome", "negocio", "cidade", "conta_luz", "telefone"]);
});

test("valor digitado exato não arredonda nem troca pelo botão", () => {
  assert.equal(valorDe("847,35"), 847.35);
  assert.equal(valorDe("R$ 1.234,56"), 1234.56);
  assert.equal(valorDe("17.499,90"), 17499.9);
  assert.equal(valorDe("12000"), 12000);
  assert.equal(valorDe("847.35"), 847.35);
  assert.equal(valorDe("50"), 50);
  assert.equal(negocioDe("manutencao preventiva"), "preventiva");
});
