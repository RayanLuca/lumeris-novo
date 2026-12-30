"use strict";
// Trocar o vendedor depois da venda (30/12/2026). Dados fictícios; só roda com LUMERIS_TESTE_PG (PostgreSQL de TESTE vazio).
const test = require("node:test"), assert = require("node:assert/strict");
process.env.DATABASE_URL = process.env.LUMERIS_TESTE_PG || "postgres://teste:teste@localhost:5432/teste";
const semBanco = process.env.LUMERIS_TESTE_PG ? false : "sem LUMERIS_TESTE_PG";

test("vendedor trocado depois da venda", { skip: semBanco }, async (t) => {
  const v2 = require("../v2/core/database"), crm = require("../v2/api/crm"), com = require("../v2/api/comercial"), { usuarioDe } = require("../v2/permissoes");
  t.after(() => v2.db().end());
  await v2.migrate();
  await v2.query("INSERT INTO acesso_usuarios (id, usuario, nome, tipo, abas, senha_hash, criado) VALUES (2,'ana','Ana Teste','usuario','[\"crm\"]','x','2026-12-01'),(3,'bia','Bia Teste','usuario','[\"crm\"]','x','2026-12-01')");
  const admin = usuarioDe({ sub: "1", username: "chefe", name: "Chefe Teste", role: "administrador" });
  const ana = usuarioDe({ sub: "2", username: "ana", name: "Ana Teste", role: "usuario", sectors: ["vendas"] });
  const chama = async (m, rota, corpo, u = admin) => (await crm.rotaCrm(m, rota, corpo || {}, {}, u.nome, "local", u)).valor;
  const troca = (o, corpo, u) => chama("PUT", `crm/oportunidades/${o.id}/vendedor`, corpo, u);
  const vende = async (tipo, valor) => {
    const o = await chama("POST", "crm/oportunidades", { cliente_nome: `Cliente ${tipo}`, tipo, vendedor: "Ana Teste", valor_estimado: valor });
    const v = await chama("POST", `crm/oportunidades/${o.id}/vender`, { tipo, valor, vendedor: "Ana Teste" });
    return { o, v: await v2.one("SELECT * FROM vendas WHERE id=$1", [v.id]) };
  };
  const nomes = async ({ o, v }) => [
    (await v2.one("SELECT vendedor FROM crm_oportunidades WHERE id=$1", [o.id])).vendedor,
    (await v2.one("SELECT vendedor FROM vendas WHERE id=$1", [v.id])).vendedor,
    (await v2.one(`SELECT vendedor FROM ${v.destino_tab} WHERE id=$1`, [v.destino_ref])).vendedor];

  const aberta = await chama("POST", "crm/oportunidades", { cliente_nome: "Aberta", tipo: "instalacao", vendedor: "Ana Teste" });
  await assert.rejects(troca(aberta, { vendedor: "Bia Teste" }), /Antes da venda/);

  for (const [tipo, valor] of [["instalacao", 20000], ["manutencao", 800], ["material", 500], ["preventiva", 1200], ["seguro", 900], ["monitoramento", 300]]) {
    const x = await vende(tipo, valor);
    const linha = () => v2.one(`SELECT * FROM ${x.v.destino_tab} WHERE id=$1`, [x.v.destino_ref]);
    const antes = await linha();
    await assert.rejects(troca(x.o, { vendedor: "Bia Teste" }, ana), /administrador ou o financeiro/);
    await assert.rejects(troca(x.o, { vendedor: "Ninguém" }), /não está na lista/);
    await assert.rejects(troca(x.o, { vendedor: "" }), /Escolha o vendedor/);
    const p = await troca(x.o, { vendedor: "Bia Teste", simular: true });
    assert.ok(p.mudou.some((m) => m.startsWith("Projeto no Financeiro")) && p.mudou.some((m) => m.startsWith("Comissão")), tipo);
    assert.deepEqual(await nomes(x), ["Ana Teste", "Ana Teste", "Ana Teste"], "a prévia não grava");
    await troca(x.o, { vendedor: "Bia Teste" });
    assert.deepEqual(await nomes(x), ["Bia Teste", "Bia Teste", "Bia Teste"], tipo);
    assert.deepEqual({ ...await linha(), vendedor: 0 }, { ...antes, vendedor: 0 }, "só o vendedor muda no projeto");
    if (tipo === "preventiva") assert.deepEqual((await v2.all("SELECT DISTINCT vendedor FROM continua WHERE contrato_id=$1", [x.v.destino_ref])).map((b) => b.vendedor), ["Bia Teste"]);
    assert.deepEqual((await troca(x.o, { vendedor: "Bia Teste" })).mudou, [], "repetir não muda nada");
    assert.equal(Number((await v2.one("SELECT COUNT(*) n FROM crm_atividades WHERE oportunidade_id=$1 AND tipo='Vendedor'", [x.o.id])).n), 1);
    // continua travado para o resto
    await assert.rejects(chama("PUT", `crm/oportunidades/${x.o.id}`, { vendedor: "Ana Teste" }), /ganha não muda/);
  }
  assert.ok((await com.vendasComercial(null)).every((v) => v.vendedor === "Bia Teste"), "Relatórios › Comercial conta para a nova vendedora");

  // projeto que já estava certo no Financeiro: acerta só o CRM e a venda
  const y = await vende("instalacao", 15000);
  await v2.query("UPDATE instalacao SET vendedor='Bia Teste' WHERE id=$1", [y.v.destino_ref]);
  const r = await troca(y.o, { vendedor: "Bia Teste" });
  assert.equal(r.mudou.length, 2);
  assert.deepEqual(await nomes(y), ["Bia Teste", "Bia Teste", "Bia Teste"]);
});
