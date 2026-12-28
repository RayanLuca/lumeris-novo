"use strict";
// Custos da proposta LE: instalação = instalador + material (A, B ou C) + ART + deslocamento pela cidade. Dados fictícios.
// Só roda com LUMERIS_TESTE_PG (PostgreSQL de TESTE vazio; PG_SSL=false se local).
const test = require("node:test");
const assert = require("node:assert/strict");
process.env.DATABASE_URL = process.env.LUMERIS_TESTE_PG || "postgres://teste:teste@localhost:5432/teste";
const semBanco = process.env.LUMERIS_TESTE_PG ? false : "sem LUMERIS_TESTE_PG";

test("instalação soma as parcelas, e cada uma pode ser trocada à mão", { skip: semBanco }, async (t) => {
  const v2 = require("../v2/core/database");
  const { calcular, rotaPrecificacao } = require("../v2/api/precificacao");
  t.after(() => v2.db().end());
  await v2.migrate();
  // configuração antiga, com o fixo de R$ 80 que não vale mais
  await v2.query("INSERT INTO params (chave,valor) VALUES ('proposta_config',$1) ON CONFLICT (chave) DO UPDATE SET valor=excluded.valor",
    [JSON.stringify({ desloc_fixo: 80, desloc_km: 0.95 })]);
  const base = { cliente: "CLIENTE X", empresa: "LUMERIS", equipe: "Terceirizada", modulos: 10, wp: 600, inversor_kw: 6, kit: 10000, cidade: "Sorocaba" };
  const c = async (x) => calcular({ ...base, ...x });

  let r = await c({});
  assert.deepEqual(r.custos, { kit: 10000, instalacao: 1200, material: 550, art: 109, deslocamento: 47.5 });
  assert.equal(r.instalacao_total, 1906.5);
  assert.equal(r.custo_direto, 11906.5);
  for (const [cidade, km] of [["SOROCABA - SP", 50], ["Sorocaba/SP", 50], ["Votorantim", 100], ["Itu", 100], ["Iperó", 100], ["ipero", 100],
    ["Salto de Pirapora", 100], ["Salto", 200], ["Ibiúna", 200], ["Piedade", 200], ["Campinas", 200]])
    assert.equal((await c({ cidade })).deslocamento.km, km, cidade);
  assert.equal((await c({ cidade: "Ibiúna" })).custos.deslocamento, 190);
  for (const [kw, tipo, valor] of [[7.9, "A", 550], [8, "B", 1455], [25, "B", 1455], [26, "C", 6100]]) {
    r = await c({ inversor_kw: kw });
    assert.deepEqual([r.material_faixa, r.custos.material], [tipo, valor], String(kw));
  }
  // material externo não entra mais; o que for digitado vale, inclusive zero
  assert.equal((await c({ material_externo: 5000 })).custo_direto, 11906.5);
  r = await c({ instalacao: 1500, material: 700, art: 0, km: 10 });
  assert.deepEqual(r.custos, { kit: 10000, instalacao: 1500, material: 700, art: 0, deslocamento: 9.5 });
  assert.equal(r.deslocamento.auto, false);

  // sem cidade avisa; com o cliente cadastrado, usa a cidade do cadastro
  r = await c({ cidade: "" });
  assert.deepEqual([r.deslocamento.sem_cidade, r.custos.deslocamento], [true, 0]);
  assert.equal((await c({ cidade: "18075000" })).deslocamento.sem_cidade, true);
  await v2.query("INSERT INTO fiscal_tomadores (nome, dados) VALUES ('Cliente X', $1)", [JSON.stringify({ municipio: "Votorantim" })]);
  r = await c({ cidade: "" });
  assert.deepEqual([r.deslocamento.cidade, r.deslocamento.km, r.deslocamento.sem_cidade], ["Votorantim", 100, false]);

  // configuração: os valores novos valem e o fixo antigo some
  const cfg = (await rotaPrecificacao("GET", "precificacao/config", {}, {}, "", "", { papel: "admin" })).valor;
  assert.equal("desloc_fixo" in cfg.valores, false);
  assert.deepEqual([cfg.valores.art, cfg.valores.km_sorocaba, cfg.valores.km_perto, cfg.valores.km_longe], [109, 50, 100, 200]);

  // comissão: vendedor não muda; gerente comercial e administrador mudam
  const vendedor = { tipo: "usuario", _app1: { role: "usuario" } }, gerente = { tipo: "usuario", _app1: { role: "gerente_comercial" } }, admin = { tipo: "admin" };
  const salvar = (usuario, comissao_pct, id) => rotaPrecificacao(id ? "PUT" : "POST", "precificacao/orcamentos" + (id ? "/" + id : ""),
    { entrada: { ...base, ...(comissao_pct === undefined ? {} : { comissao_pct }) } }, {}, "teste", null, usuario);
  await assert.rejects(salvar(vendedor, 0.01), /gerente comercial/);
  const prop = (await salvar(vendedor, null)).valor.id;
  await assert.rejects(salvar(vendedor, 0, prop), /gerente comercial/);
  await salvar(gerente, 0.05, prop);
  await salvar(vendedor, 0.05, prop);
  await assert.rejects(salvar(vendedor, null, prop), /gerente comercial/);
  await salvar(admin, 0.03, prop);
  for (const [u, pode] of [[vendedor, false], [gerente, true], [admin, true]])
    assert.equal((await rotaPrecificacao("GET", "precificacao", {}, {}, "teste", null, u)).valor.pode_comissao, pode);
});
