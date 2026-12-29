"use strict";
// Rascunho da proposta (29/12/2026): salvar parcial, retomar, sem PDF/número.
const test = require("node:test");
const assert = require("node:assert/strict");
process.env.DATABASE_URL = process.env.DATABASE_URL || "postgres://teste";
const semBanco = process.env.LUMERIS_TESTE_PG ? false : "sem LUMERIS_TESTE_PG";

test("rascunho LE/LMN: parcial grava, reabre igual, não gera PDF nem duplica", { skip: semBanco }, async (t) => {
  const v2 = require("../v2/core/database");
  const { rotaPrecificacao, pdfProposta } = require("../v2/api/precificacao");
  t.after(() => v2.db().end());
  await v2.migrate();
  const admin = { tipo: "admin" };
  const op = await v2.one("INSERT INTO crm_oportunidades (cliente_nome, tipo, etapa) VALUES ('CLIENTE RASC','instalacao','PROPOSTA') RETURNING id", []);
  const opId = Number(op.id);
  // parcial: só módulos e kit, sem cliente digitado nem cálculo completo
  const r1 = await rotaPrecificacao("POST", "precificacao/orcamentos",
    { rascunho: true, oportunidade_id: opId, entrada: { modulos: 8, wp: 620, kit: 7626.25, kit_id: "", kit_snap: { modulo_marca: "Ronma", estrutura: "Colonial" } } },
    {}, "teste", null, admin);
  assert.equal(r1.valor.rascunho, true);
  // salvar de novo atualiza o mesmo rascunho
  const r2 = await rotaPrecificacao("POST", "precificacao/orcamentos",
    { rascunho: true, oportunidade_id: opId, entrada: { modulos: 8, wp: 620, kit: 7626.25, cidade: "Sorocaba" } },
    {}, "teste", null, admin);
  assert.equal(r2.valor.id, r1.valor.id);
  const lido = (await rotaPrecificacao("GET", `precificacao/orcamentos/${r1.valor.id}`, null, {}, "teste", null, admin)).valor;
  assert.equal(lido.status, "RASCUNHO");
  assert.equal(lido.cliente, "CLIENTE RASC");
  assert.equal(lido.entrada.cidade, "Sorocaba");
  assert.equal(lido.numero_proposta || null, null);
  await assert.rejects(() => pdfProposta(r1.valor.id), /rascunho/);
  // completar e salvar vira proposta normal no mesmo registro
  const ok = await rotaPrecificacao("PUT", `precificacao/orcamentos/${r1.valor.id}`,
    { oportunidade_id: opId, status: "ABERTO", opcao: "completa",
      entrada: { cliente: "CLIENTE RASC", empresa: "LUMERIS", modulos: 8, wp: 620, kit: 7626.25, inversor_kw: 5, cidade: "Sorocaba" } },
    {}, "teste", null, admin);
  assert.equal(ok.valor.id, r1.valor.id);
  const depois = (await rotaPrecificacao("GET", `precificacao/orcamentos/${r1.valor.id}`, null, {}, "teste", null, admin)).valor;
  assert.equal(depois.status, "ABERTO");
  // rascunho LMN parcial
  const lmn = await rotaPrecificacao("POST", "precificacao/orcamentos",
    { rascunho: true, oportunidade_id: opId, entrada: { cliente: "CLIENTE RASC", empresa: "LUMERIS", modelo: "LMN",
      dados: { services: [{ description: "Limpeza", quantity: 1, value: 500 }], materials: [], notes: "parou aqui" } } },
    {}, "teste", null, admin);
  const lidoLmn = (await rotaPrecificacao("GET", `precificacao/orcamentos/${lmn.valor.id}`, null, {}, "teste", null, admin)).valor;
  assert.equal(lidoLmn.status, "RASCUNHO");
  assert.equal(lidoLmn.entrada.dados.notes, "parou aqui");
});
