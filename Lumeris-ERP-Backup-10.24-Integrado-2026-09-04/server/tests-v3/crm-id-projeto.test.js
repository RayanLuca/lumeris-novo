"use strict";
// ID do projeto nasce com a oportunidade e é o mesmo da pasta do cliente (29/12/2026). Dados
// fictícios; só roda com LUMERIS_TESTE_PG (PostgreSQL de TESTE vazio; PG_SSL=false se local).
const test = require("node:test"), assert = require("node:assert/strict");
process.env.DATABASE_URL = process.env.LUMERIS_TESTE_PG || "postgres://teste:teste@localhost:5432/teste";
const semBanco = process.env.LUMERIS_TESTE_PG ? false : "sem LUMERIS_TESTE_PG";

test("ID do projeto na oportunidade", { skip: semBanco }, async (t) => {
  const v2 = require("../v2/core/database"), crm = require("../v2/api/crm"), { usuarioDe } = require("../v2/permissoes");
  t.after(() => v2.db().end());
  await v2.migrate();
  await v2.query("INSERT INTO acesso_usuarios (id, usuario, nome, tipo, abas, senha_hash, criado) VALUES (2,'vend','Vend Teste','usuario','[\"crm\"]','x','2026-12-01')");
  const admin = usuarioDe({ sub: "1", username: "chefe", name: "Chefe Teste", role: "administrador" });
  const comum = usuarioDe({ sub: "2", username: "vend", name: "Vend Teste", role: "usuario", sectors: ["vendas"] });
  const chama = async (m, rota, corpo, u = admin) => (await crm.rotaCrm(m, rota, corpo || {}, {}, u.nome, "local", u)).valor;
  const abre = (tipo, nome = `Cliente ${tipo}`, u = admin) => chama("POST", "crm/oportunidades", { cliente_nome: nome, tipo, vendedor: "Vend Teste" }, u);
  const num = (v) => String(v).replace(/-\d{2}-\d{2}$/, "");
  const id = (o, numero, u) => chama("PUT", `crm/oportunidades/${o.id}/id-projeto`, { numero }, u);
  const prec = async (o, modelo) => (await v2.one("INSERT INTO precificacoes (cliente, oportunidade_id, status, entrada) VALUES ('X',$1,'ENVIADO',$2) RETURNING id", [o.id, JSON.stringify({ modelo })])).id;

  await chama("PUT", "crm/numeracao", { sigla: "LE", proximo: 1438 });
  const a = await abre("instalacao");
  assert.match(a.codigo_projeto, /^LE 1438-\d{2}-\d{2}$/, "nasce na hora, continuando as pastas");
  assert.equal((await chama("GET", "crm/oportunidades")).find((x) => x.id === a.id).codigo_projeto, a.codigo_projeto);

  // a proposta e a venda usam o mesmo ID, sem gastar outro número
  const p = await prec(a, "LE");
  assert.equal(await crm.numeroProposta(p, a.id), a.codigo_projeto);
  await chama("POST", `crm/oportunidades/${a.id}/vender`, { tipo: "instalacao", valor: 10, vendedor: "Vend Teste" });
  assert.equal((await v2.one("SELECT id_projeto v FROM vendas WHERE oportunidade_id=$1", [a.id])).v, a.codigo_projeto);
  const m = await abre("manutencao"), pm = await prec(m, "LMN");
  assert.equal(await crm.numeroPropostaModelo(pm, m.id, "LMN"), m.codigo_projeto);
  for (const tipo of ["material", "monitoramento", "preventiva", "seguro"]) {
    const o = await abre(tipo);
    await chama("POST", `crm/oportunidades/${o.id}/vender`, { tipo, valor: 10, vendedor: "Vend Teste" });
    assert.equal((await v2.one("SELECT id_projeto v FROM vendas WHERE oportunidade_id=$1", [o.id])).v, o.codigo_projeto, tipo);
  }

  // cinco vendedores ao mesmo tempo não repetem número
  const cinco = await Promise.all([1, 2, 3, 4, 5].map((n) => abre("instalacao", `Junto ${n}`)));
  assert.deepEqual(cinco.map((o) => num(o.codigo_projeto)).sort(), ["LE 1439", "LE 1440", "LE 1441", "LE 1442", "LE 1443"]);

  // oportunidade antiga sem ID recebe o número da pasta que já existe; repetido é recusado
  const b = cinco[0], pb = await prec(b, "LE");
  await v2.query("UPDATE crm_oportunidades SET numero='OP-0007', criado_em='2026-12-05T10:00:00' WHERE id=$1", [b.id]);
  assert.equal((await chama("GET", `crm/oportunidades/${b.id}`)).codigo_projeto, null, "número OP antigo não é ID");
  await assert.rejects(id(b, "1438", comum), /já é de outro cliente/);
  await assert.rejects(id(b, "LMN 1400-12-26"), /é LE/);
  await assert.rejects(id(b, "pasta 5"), /Escreva só o número/);
  assert.equal((await id(b, "1426", comum)).codigo_projeto, "LE 1426-12-26");
  assert.equal(await crm.numeroProposta(pb, b.id), "LE 1426-12-26");
  await assert.rejects(id(b, "1427", comum), /administrador/);
  assert.equal((await id(b, "LE 1427-12-26")).codigo_projeto, "LE 1427-12-26");
  assert.equal((await v2.one("SELECT numero_proposta v FROM precificacoes WHERE id=$1", [pb])).v, "LE 1427-12-26", "a proposta acompanha");

  // sem número digitado: o próximo; trocar o tipo troca a sigla
  const c = cinco[1];
  await v2.query("UPDATE crm_oportunidades SET numero=NULL WHERE id=$1", [c.id]);
  assert.equal(num((await id(c, "")).codigo_projeto), "LE 1444");
  assert.match((await chama("PUT", `crm/oportunidades/${c.id}`, { tipo: "manutencao" })).codigo_projeto, /^LMN 0375-/);
  await assert.rejects(id(a, "1500"), /venda já foi registrada/);
});
