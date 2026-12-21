"use strict";
/* Lumerinho Agente — interpretação local de comandos (sem banco, sem chave).
 * As travas de bloqueio valem mesmo para administrador. */
const test = require("node:test");
const assert = require("node:assert");
const { interpretar } = require("../v2/api/lumerinho");

test("consultas da fase 1", () => {
  assert.equal(interpretar("alertas do dia").intencao, "alertas");
  assert.equal(interpretar("quais contas vencem essa semana?").intencao, "contas_vencendo");
  assert.equal(interpretar("quais leads estão sem retorno?").intencao, "leads_parados");
  assert.equal(interpretar("o que está abaixo do mínimo no estoque?").intencao, "estoque_minimo");
  assert.equal(interpretar("quanto tenho de cabo solar?").intencao, "estoque_item");
  assert.equal(interpretar("quem está com ASO vencendo?").intencao, "aso_vencendo");
  assert.equal(interpretar("como fechou o mês?").intencao, "resumo_mes");
});

test("lançamentos da fase 2 com parâmetros", () => {
  const lead = interpretar("cadastra o lead João Silva, conta de R$ 800, Sorocaba");
  assert.equal(lead.intencao, "criar_lead");
  assert.equal(lead.params.cliente_nome, "João Silva");
  assert.equal(lead.params.conta_luz, 800);

  const conta = interpretar("lança conta de energia de R$ 450 vencendo dia 25");
  assert.equal(conta.intencao, "criar_conta");
  assert.equal(conta.params.tipo, "Pagar");
  assert.equal(conta.params.valor, 450);
  assert.match(conta.params.vencimento, /-25$/);

  const entrada = interpretar("entrada de 1000 m de cabo solar, NF 9537, fornecedor Reicon");
  assert.equal(entrada.intencao, "entrada_estoque");
  assert.equal(entrada.params.qtd, 1000);
  assert.equal(entrada.params.nf, "9537");
  assert.equal(entrada.params.fornecedor, "Reicon");

  const compromisso = interpretar("marca instalação do cliente Y quinta às 9h");
  assert.equal(compromisso.intencao, "criar_compromisso");
  assert.equal(compromisso.params.hora_ini, "09:00");
  assert.ok(compromisso.params.data);

  assert.equal(interpretar("registra presença do Eduardo hoje").intencao, "marcar_presenca");
});

test("travas: nunca por comando", () => {
  for (const cmd of [
    "emite a nota fiscal do projeto X",
    "gera boleto para o cliente Y",
    "paga a conta de energia",
    "baixa a parcela 2 do cliente Z",
    "altera o salário do Eduardo na folha",
    "apaga o lead João",
    "faz um pix para o fornecedor",
  ]) {
    assert.equal(interpretar(cmd).intencao, "bloqueado", cmd);
  }
});

test("desconhecido e ajuda", () => {
  assert.equal(interpretar("ajuda").intencao, "ajuda");
  assert.equal(interpretar("xyzzy plover").intencao, "desconhecido");
});
