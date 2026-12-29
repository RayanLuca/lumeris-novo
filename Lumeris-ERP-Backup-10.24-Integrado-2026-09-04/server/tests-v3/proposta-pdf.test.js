"use strict";
// PDF das propostas (29/12/2026): a tela LMN/LSS usava rascunho/salvoEm sem
// declarar (quebrava ao renderizar) e salvar rascunho convertia proposta já
// salva em RASCUNHO, com o PDF recusado. Este teste trava as duas regressões.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("PropostaModelo declara os estados do rascunho que usa", () => {
  const src = fs.readFileSync(path.join(__dirname, "../../src/v2/pages/PropostaModelo.jsx"), "utf8");
  for (const nome of ["rascunho", "salvoEm", "salvandoRascunho"]) {
    assert.match(src, new RegExp(`\\[${nome}, set${nome[0].toUpperCase()}${nome.slice(1)}\\] = useState`),
      `${nome} precisa de useState declarado`);
  }
});

process.env.DATABASE_URL = process.env.DATABASE_URL || "postgres://postgres@127.0.0.1:1/postgres";
const semBanco = process.env.LUMERIS_TESTE_PG ? false : "sem LUMERIS_TESTE_PG";

test("salvar rascunho não converte proposta salva e o PDF continua saindo", { skip: semBanco }, async (t) => {
  const v2 = require("../v2/core/database");
  const { rotaPrecificacao, pdfProposta } = require("../v2/api/precificacao");
  t.after(() => v2.db().end());
  await v2.migrate();
  const admin = { tipo: "admin" };
  const op = await v2.one("INSERT INTO crm_oportunidades (cliente_nome, tipo, etapa) VALUES ('CLIENTE PDF','instalacao','PROPOSTA') RETURNING id", []);
  const opId = Number(op.id);
  const entrada = { cliente: "CLIENTE PDF", empresa: "LUMERIS", modulos: 8, wp: 620, kit: 7626.25, inversor_kw: 5, cidade: "Sorocaba" };
  const salva = await rotaPrecificacao("POST", "precificacao/orcamentos",
    { oportunidade_id: opId, status: "ABERTO", opcao: "completa", entrada }, {}, "teste", null, admin);
  await assert.rejects(
    () => rotaPrecificacao("PUT", `precificacao/orcamentos/${salva.valor.id}`,
      { rascunho: true, oportunidade_id: opId, entrada }, {}, "teste", null, admin),
    /já está salva/);
  const depois = (await rotaPrecificacao("GET", `precificacao/orcamentos/${salva.valor.id}`, null, {}, "teste", null, admin)).valor;
  assert.equal(depois.status, "ABERTO");
  const pdf = await pdfProposta(salva.valor.id);
  assert.equal(Buffer.from(pdf.buffer).subarray(0, 4).toString(), "%PDF");
});
