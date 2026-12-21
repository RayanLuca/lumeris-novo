"use strict";
/* Lumerinho cobertura total: interpretação dos comandos novos. */
const test = require("node:test");
const assert = require("node:assert");
const { interpretar } = require("../v2/api/lumerinho");

const casos = [
  ["busca João Silva", "busca_universal"],
  ["ficha do cliente Maria", "busca_universal"],
  ["ranking de vendas", "ranking_vendas"],
  ["DRE do mês", "dre_mes"],
  ["fluxo de caixa", "fluxo_caixa"],
  ["dashboard", "dashboard_resumo"],
  ["notas emitidas", "notas_fiscais"],
  ["extrato", "extrato_resumo"],
  ["contas fixas", "contas_fixas"],
  ["protocolos", "protocolos"],
  ["move a oportunidade do João para proposta", "mover_etapa"],
  ["fecha a venda do João por R$ 30000 em 3x", "fechar_venda"],
  ["gera proposta para o João com 10 módulos", "gerar_proposta"],
  ["concilia o extrato", "conciliacao_assistida"],
  ["prepara a entrega técnica do João", "preparar_entrega"],
  ["saída de 10 de cabo solar para o projeto IE-1", "saida_estoque"],
  ["remarca o compromisso reunião para amanhã às 10h", "remarcar_compromisso"],
  ["edita a conta de energia para R$ 500", "editar_conta"],
  ["projeto 360 do João", "projeto360"],
  ["agenda da semana", "agenda_periodo"],
  ["fechamento do mês", "fechamento_mes"],
  ["projetos concluídos com conta aberta", "cruzada_pendencias"],
  ["emite a nota", "bloqueado"],
  ["alertas do dia", "alertas"],
];
for (const [cmd, esperado] of casos) {
  test(`interpreta: ${cmd}`, () => {
    assert.equal(interpretar(cmd).intencao, esperado);
  });
}
test("XML de NF-e vira documento_nf com número e emitente", () => {
  const r = interpretar('<nfeProc><infNFe Id="NFe12345678901234567890123456789012345678901234">' +
    "<ide><nNF>9537</nNF></ide><emit><xNome>Reicon</xNome></emit>" +
    "<total><vNF>5770.00</vNF></total></infNFe></nfeProc>");
  assert.equal(r.intencao, "documento_nf");
  assert.equal(r.params.numero, "9537");
  assert.equal(r.params.emitente, "Reicon");
});
