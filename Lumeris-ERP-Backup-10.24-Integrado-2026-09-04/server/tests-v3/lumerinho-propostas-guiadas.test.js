"use strict";
/* Perguntas guiadas de cada proposta (28/12/2026, pedido do Rayan):
 * LE kit/instalação, LMN serviços/materiais/deslocamento/desconto,
 * LSS preços/plano — uma pergunta de cada vez, só o que falta. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { FLUXOS_GUIADOS, itemPropostaDe, interpretar } =
  require("../v2/api/lumerinho");

test("item LMN dito numa resposta: descrição, quantidade, valor exato", () => {
  assert.deepEqual(itemPropostaDe("Troca de módulos, 2, 750"),
    { description: "Troca de módulos", quantity: 2, value: 750 });
  assert.deepEqual(itemPropostaDe("Cabo solar 4mm; 100; 6,50"),
    { description: "Cabo solar 4mm", quantity: 100, value: 6.5 });
  assert.deepEqual(itemPropostaDe("Manutenção preventiva R$ 1500"),
    { description: "Manutenção preventiva", quantity: 1, value: 1500 });
  assert.equal(itemPropostaDe("sem valor nenhum"), null);
});

test("fluxo guiado pergunta os campos de cada modelo em ordem", () => {
  const campos = FLUXOS_GUIADOS.gerar_proposta.map((s) => s.campo);
  assert.deepEqual(campos, ["modelo", "cliente", "kit_pronto", "modulos", "kit",
    "wp", "inversor_kw", "forma", "servico_item", "mais_servicos",
    "material_item", "mais_materiais", "km", "pedagio_qtd", "pedagio_valor",
    "desconto", "preco_1_ano", "preco_2_anos", "preco_3_anos", "anos",
    "obs_proposta", "validade_dias"]);
  const passo = (c) => FLUXOS_GUIADOS.gerar_proposta.find((s) => s.campo === c);
  // LMN não pergunta kit/módulos; LE não pergunta serviço/preço LSS
  assert.equal(passo("modulos").preenchido({ modelo: "LMN" }), true);
  assert.equal(passo("servico_item").preenchido({ modelo: "LE" }), true);
  assert.equal(passo("preco_1_ano").preenchido({ modelo: "LMN" }), true);
  assert.equal(passo("servico_item").preenchido({ modelo: "LMN" }), false);
  assert.equal(passo("anos").preenchido({ modelo: "LSS" }), false);
  // opcionais puláveis
  for (const c of ["kit_pronto", "wp", "material_item", "km", "desconto",
    "obs_proposta", "validade_dias"]) assert.equal(passo(c).opcional, true, c);
});

test("comando direto completo não entra no guiado", () => {
  const lmn = interpretar("proposta LMN para Maria, manutenção preventiva de R$ 1500");
  assert.equal(lmn.intencao, "gerar_proposta");
  assert.equal(lmn.params.valor, 1500);
  const le = interpretar("proposta para Maria Silva, 10 módulos, kit de R$ 12000");
  assert.equal(le.params.modulos, 10);
  assert.equal(le.params._guiado, undefined);
});
