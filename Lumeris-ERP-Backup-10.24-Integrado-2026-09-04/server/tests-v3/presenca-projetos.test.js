"use strict";
// Controle de presença: todos os projetos aparecem, sem repetir, e dia marcado nunca fica sem nome. Dados fictícios.
// A parte de banco só roda com LUMERIS_TESTE_PG (PostgreSQL de TESTE vazio; PG_SSL=false se local).
const test = require("node:test"), assert = require("node:assert/strict");
process.env.DATABASE_URL = process.env.LUMERIS_TESTE_PG || "postgres://teste:teste@localhost:5432/teste";
const { semRepetir } = require("../v2/projetos-iguais");
const semBanco = process.env.LUMERIS_TESTE_PG ? false : "sem LUMERIS_TESTE_PG";
const p = (valor, codigo, cliente, valor_venda = 0, mais = {}) => ({ valor, tab: valor.split(":")[0], id: Number(valor.split(":")[1]), codigo, cliente, valor_venda, usos: 0, ...mais });
const ver = (lista) => semRepetir(lista).filter((x) => !x.oculto).map((x) => x.valor);

test("a mesma obra aparece uma vez; obras parecidas continuam separadas", () => {
  // cópias do site de um contrato, uma parcela com o mesmo código, e o contrato
  assert.deepEqual(ver([p("instalacao:1", "APP1-AAAA01", "00 MN 901-1-24 Hospital Aurora"), p("instalacao:2", "APP1-AAAA02", "00 MN 901-1-24 Hospital Aurora"),
    p("instalacao:3", "MN 901-01-24", "Hospital Aurora 01", 400), p("preventiva:1", "MN 901-01-24", "Hospital Aurora", 5000)]), ["preventiva:1"]);
  // mesmo valor e nome parecido: cópia do site; outro valor ou outro nome: não
  assert.deepEqual(ver([p("instalacao:1", "APP1-AAAA01", "Ana Souza Prado", 12345), p("instalacao:2", "LE 9051-11-26", "Ana Prado", 12345)]), ["instalacao:2"]);
  assert.equal(ver([p("instalacao:1", "APP1-AAAA01", "Ana Souza Prado", 12345), p("instalacao:2", "LE 9051-11-26", "Ana Prado", 15000)]).length, 2);
  assert.equal(ver([p("instalacao:1", "APP1-AAAA01", "Rui Lima", 15000), p("instalacao:2", "LE 9051-11-26", "Ana Prado", 15000)]).length, 2);
  // sem ser cópia: só o mesmo código com o mesmo cliente
  assert.equal(ver([p("manutencao:1", "MN 902-10-26", "Rui Lima (placas)", 100), p("manutencao:2", "MN 902-10-26", "Rui Lima (placas)", 100)]).length, 1);
  assert.equal(ver([p("manutencao:1", "MN 903-08-26 B", "Rui Lima", 100), p("manutencao:2", "MN 903-08-26", "Ana Prado", 100)]).length, 2);
  assert.equal(ver([p("instalacao:1", "IE 10-01-26", "Jack Bar", 500), p("instalacao:2", "IE 11-01-26", "Jack Bar", 500)]).length, 2);
});
test("fica o que já tem dia marcado, o outro nome serve na busca e a renovação mostra o período", () => {
  const r = semRepetir([p("manutencao:2", "MN 1-10-26", "Rui Lima"), p("manutencao:1", "MN 1-10-26", "Rui Lima (telhado)", 0, { usos: 4 })]);
  assert.deepEqual(r.map((x) => [x.valor, x.igual_a, x.outros_nomes]), [["manutencao:2", "manutencao:1", undefined], ["manutencao:1", undefined, ["Rui Lima"]]]);
  const c = semRepetir([p("preventiva:5", "MP 7-10-24", "Bar", 1, { vig_inicio: "2027-01-16", vig_fim: "2027-12-31" }), p("preventiva:2", "MP 7-10-24", "Bar", 1, { vig_inicio: "2026-01-15", vig_fim: "2027-01-15" })]);
  assert.deepEqual(c.map((x) => x.rotulo), ["MP 7-10-24 Bar (16/01/2027 a 31/12/2027)", "MP 7-10-24 Bar (15/01/2026 a 15/01/2027)"]);
  assert.equal(semRepetir([p("instalacao:1", "APP1-AAAA01", "Bar do Zé")])[0].rotulo, "Bar do Zé", "código interno não aparece");
});

test("grade: preventiva, seguro e obra concluída podem ser escolhidos e o custo vai para o contrato", { skip: semBanco }, async (t) => {
  const v2 = require("../v2/core/database"), { rotaPessoas } = require("../v2/api/pessoas"), { maoObraProjetos } = require("../v2/api/rh-folha");
  t.after(() => v2.db().end());
  await v2.migrate();
  await v2.query("INSERT INTO funcionarios (id, nome, tipo, area, ativo, salario, empresa, admissao, desligamento) VALUES (1,'Ana Teste','CLT','OBRA',1,2200,'ILUMINAR','2026-01-01',NULL), (2,'Rui Saiu','CLT','OBRA',0,2200,'ILUMINAR','2026-01-01','2026-11-20'), (3,'Leo Antigo','CLT','OBRA',0,2200,'ILUMINAR','2026-01-01','2026-11-20')");
  await v2.query("INSERT INTO preventiva (id, id_contrato, cliente, venda_valor, status_fin) VALUES (1,'MN 901-01-24','Hospital Aurora',5000,'VIGENTE')");
  await v2.query("INSERT INTO instalacao (id, id_projeto, cliente, venda_valor, status_projeto) VALUES (1,'IE 1-01-26','Bar Azul',10,'FINALIZADO'), (2,'APP1-AAAA01','00 MN 901-1-24 Hospital Aurora',0,'EM ANDAMENTO')");
  await v2.query("INSERT INTO seguros (id, numero, cliente, valor) VALUES (1,'IMS 904-12-26','Bar Azul',10)");
  await v2.query("INSERT INTO presenca (func_id, data, situacao) VALUES (2,'2026-11-10','P'), (1,'2026-11-11','P')");
  await v2.query("INSERT INTO presenca_locais (func_id, data, destino) VALUES (2,'2026-11-10','preventiva:1'), (1,'2026-11-11','instalacao:2')");
  const chama = async (m, corpo) => (await rotaPessoas(m, "pessoas/presenca", corpo || {}, { ano: "2026", mes: "11" })).valor;
  let g = await chama("GET");
  const d = Object.fromEntries(g.destinos.map((x) => [x.valor, x]));
  assert.deepEqual([d["preventiva:1"].oculto, d["instalacao:1"].status, d["seguros:1"].tipo], [undefined, "FINALIZADO", "Monitoramento"]);
  assert.equal(d["instalacao:2"].igual_a, "preventiva:1");
  for (const m of Object.values(g.marcacoes)) for (const l of m.locais) assert.ok(d[l] && d[l].rotulo, `dia marcado sem nome: ${l}`);
  assert.deepEqual(g.funcionarios.map((f) => f.nome).sort(), ["Ana Teste", "Rui Saiu"], "quem saiu aparece só se tem dia no mês");
  g = await chama("PUT", { marcacoes: ["preventiva:1", "instalacao:1", "seguros:1"].map((x, i) => ({ func_id: 1, data: `2026-11-1${2 + i}`.replace("14", "16"), situacao: "P", locais: [x] })) });
  assert.deepEqual([g.marcacoes["1:2026-11-12"].locais, g.marcacoes["1:2026-11-16"].locais], [["preventiva:1"], ["seguros:1"]]);
  const mo = await maoObraProjetos();
  assert.ok(mo["preventiva:1"].total > 0 && mo["seguros:1"].total > 0);
});
