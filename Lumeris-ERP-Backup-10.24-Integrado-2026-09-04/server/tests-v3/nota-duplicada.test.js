"use strict";
// Duplicar nota fiscal: a cópia é um rascunho novo e não leva nada do envio da original. Dados fictícios.
// Só roda com LUMERIS_TESTE_PG (PostgreSQL de TESTE vazio; PG_SSL=false se local).
const test = require("node:test"), assert = require("node:assert/strict");
if (process.env.LUMERIS_TESTE_PG) process.env.DATABASE_URL = process.env.LUMERIS_TESTE_PG;
test("a cópia nasce sem número, chave, reserva, baixa de estoque nem nota referenciada", { skip: process.env.LUMERIS_TESTE_PG ? false : "sem LUMERIS_TESTE_PG" }, async (t) => {
  const v2 = require("../v2/core/database"), { rotaFiscal } = require("../v2/api/fiscal");
  t.after(() => v2.db().end());
  await v2.migrate();
  const servico = { descricao: "Serviço de teste", valor: 100, numero_reservado: 5, serie_reservada: "1", tentativa: { chave: "9".repeat(44) }, saidas_estoque: [7], ref_chave: "8".repeat(44) };
  for (const [id, tipo] of [[1, "NFSE"], [2, "NFE"]]) {
    await v2.query(`INSERT INTO fiscal_notas (id, empresa, tipo, padrao, status, numero, serie, chave, protocolo, data_emissao, tomador, servico, itens, valores, vinc_tab, vinc_ref, criado_em)
      VALUES ($1,'ILUMINAR',$2,'nacional','autorizada','295','1','${"7".repeat(44)}','123','2026-12-01',$3,$4,'[]','{}','manutencao',9,'2026-12-01')`,
    [id, tipo, JSON.stringify({ nome: "Cliente Teste" }), JSON.stringify(servico)]);
  }
  await v2.query("SELECT setval(pg_get_serial_sequence('fiscal_notas','id'), 10)");
  for (const id of [1, 2]) {
    const r = await rotaFiscal("POST", `fiscal/notas/${id}/duplicar`, {}, {});
    const novo = (r.valor || r).id;
    assert.ok(novo > 10);
    const c = await v2.one("SELECT * FROM fiscal_notas WHERE id=$1", [novo]), s = typeof c.servico === "string" ? JSON.parse(c.servico) : c.servico;
    assert.equal(c.status, "rascunho");
    for (const k of ["numero", "serie", "chave", "protocolo", "data_emissao", "vinc_ref"]) assert.equal(c[k], null, k);
    for (const k of ["numero_reservado", "serie_reservada", "tentativa", "saidas_estoque", "ref_chave"]) assert.equal(s[k], undefined, k);
    assert.equal(s.descricao, "Serviço de teste");
    assert.equal((await v2.one("SELECT numero FROM fiscal_notas WHERE id=$1", [id])).numero, "295", "a original não muda");
  }
});
