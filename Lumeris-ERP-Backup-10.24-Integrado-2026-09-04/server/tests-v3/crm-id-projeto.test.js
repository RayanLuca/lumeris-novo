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
  // venda registrada: só a gestão troca, e venda, projeto e proposta mudam juntos
  await assert.rejects(id(a, "1500", comum), /administrador/);
  await assert.rejects(id(a, ""), /Escreva o ID/);
  const preco = await v2.one("SELECT i.venda_valor v FROM instalacao i JOIN vendas v ON v.destino_ref=i.id WHERE v.oportunidade_id=$1", [a.id]);
  assert.equal((await id(a, "LE 1405-12-26")).codigo_projeto, "LE 1405-12-26");
  assert.deepEqual({ ...(await v2.one("SELECT v.id_projeto a, i.id_projeto b, i.venda_valor v FROM vendas v JOIN instalacao i ON i.id=v.destino_ref WHERE v.oportunidade_id=$1", [a.id])) },
    { a: "LE 1405-12-26", b: "LE 1405-12-26", v: preco.v });
  assert.equal((await v2.one("SELECT numero_proposta v FROM precificacoes WHERE id=$1", [p])).v, "LE 1405-12-26");
  await assert.rejects(id(a, "1427"), /já é de outro cliente/);
  await v2.query("UPDATE instalacao SET id_projeto='LE 9-12-26' WHERE id_projeto='LE 1405-12-26'");
  await assert.rejects(id(a, "1406"), /alterado no Financeiro/);

  // venda que ficou sem o código (campo vazio ou código interno): recebe o ID do projeto dela
  for (const interno of [null, "APP1-054901"]) {
    await v2.query("UPDATE instalacao SET id_projeto=$1 WHERE id=(SELECT destino_ref FROM vendas WHERE oportunidade_id=$2)", [interno, a.id]);
    await v2.query("UPDATE vendas SET id_projeto=$1 WHERE oportunidade_id=$2", [interno, a.id]);
    assert.equal((await id(a, "IE 1386-12-26")).codigo_projeto, "LE 1386-12-26");
  }
  await v2.query("UPDATE instalacao SET id_projeto='IE 1386-12-26' WHERE id=(SELECT destino_ref FROM vendas WHERE oportunidade_id=$1)", [a.id]);
  await v2.query("UPDATE vendas SET id_projeto=NULL WHERE oportunidade_id=$1", [a.id]);
  assert.equal((await id(a, "LE 1386-12-26")).codigo_projeto, "LE 1386-12-26");
  assert.equal((await v2.one("SELECT i.id_projeto v FROM instalacao i JOIN vendas v ON v.destino_ref=i.id WHERE v.oportunidade_id=$1", [a.id])).v, "IE 1386-12-26");

  await v2.query("UPDATE instalacao SET id_projeto='LEV 0061-09-26' WHERE id=(SELECT destino_ref FROM vendas WHERE oportunidade_id=$1)", [a.id]);
  await v2.query("UPDATE vendas SET id_projeto=NULL WHERE oportunidade_id=$1", [a.id]);
  assert.equal((await id(a, "LEV 0061-09-26")).codigo_projeto, "LEV 0061-09-26");

  // venda antiga sem ligação: mostra o ID do projeto que já existe no Financeiro, sem mexer nele
  const velha = await abre("instalacao", "Venda Antiga");
  await v2.query("UPDATE crm_oportunidades SET etapa='GANHO', numero='OP-1-0001-09-26' WHERE id=$1", [velha.id]);
  await v2.query("INSERT INTO instalacao (id_projeto, cliente) VALUES ('LEV 0042-09-26','Venda Antiga'), ('IE 1274-07-26','Outra')");
  const antes = JSON.stringify(await v2.all("SELECT * FROM instalacao ORDER BY id"));
  await assert.rejects(id(velha, "LE 1999-07-26"), /Não existe projeto/);
  await assert.rejects(id(velha, "LEV 0042-09-26", comum), /administrador/);
  assert.equal((await id(velha, "LE 1274-07-26")).codigo_projeto, "LE 1274-07-26");
  assert.equal((await id(velha, "LEV 0042-09-26")).codigo_projeto, "LEV 0042-09-26");
  const velha2 = await abre("instalacao", "Venda Antiga 2");
  await v2.query("UPDATE crm_oportunidades SET etapa='GANHO', numero=NULL WHERE id=$1", [velha2.id]);
  await assert.rejects(id(velha2, "LEV 42-09-26"), /outra oportunidade/);
  assert.equal(JSON.stringify(await v2.all("SELECT * FROM instalacao ORDER BY id")), antes);
  // venda que aponta para um registro sem ID (ou apagado) e o projeto certo está à parte
  for (const [interno, ref, novo] of [["APP1-8CB2BA", null, "LMN 354-11-26"], [null, 999999, "LMN 354-11-26"]]) {
    await v2.query("INSERT INTO manutencao (id_projeto, cliente) SELECT 'MN 354-11-26','Venda Antiga' WHERE NOT EXISTS (SELECT 1 FROM manutencao WHERE id_projeto='MN 354-11-26')");
    await v2.query("UPDATE crm_oportunidades SET numero=NULL WHERE id=$1", [a.id]);
    if (!ref) await v2.query("UPDATE instalacao SET id_projeto=$1 WHERE id=(SELECT destino_ref FROM vendas WHERE oportunidade_id=$2)", [interno, a.id]);
    await v2.query("UPDATE vendas SET id_projeto=$1, destino_ref=COALESCE($3,destino_ref) WHERE oportunidade_id=$2", [interno, a.id, ref]);
    const fin = JSON.stringify([await v2.all("SELECT * FROM instalacao ORDER BY id"), await v2.all("SELECT * FROM manutencao ORDER BY id"), await v2.all("SELECT * FROM vendas ORDER BY id")]);
    assert.equal((await id(a, "MN 354-11-26")).codigo_projeto, novo);
    assert.equal(JSON.stringify([await v2.all("SELECT * FROM instalacao ORDER BY id"), await v2.all("SELECT * FROM manutencao ORDER BY id"), await v2.all("SELECT * FROM vendas ORDER BY id")]), fin);
  }

  // a lista de propostas e a de homologação mostram o ID antes do PDF e da venda
  const nova = await abre("instalacao", "Sem PDF");
  await prec(nova, "LE");
  const u = require("../v2/api/precificacao");
  const lista = (await u.rotaPrecificacao("GET", "precificacao/orcamentos", {}, {}, admin.nome, "local", admin)).valor;
  assert.equal(lista.find((x) => Number(x.oportunidade_id) === Number(nova.id)).oportunidade_numero, nova.codigo_projeto);
});
