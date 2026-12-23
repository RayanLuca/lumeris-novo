"use strict";
// O mesmo serviço no Financeiro do notebook e na Aplicação 1 conta uma vez só (server/v2/mesmo-projeto.js). Dados
// fictícios. A parte de banco só roda com LUMERIS_TESTE_PG (PostgreSQL de TESTE vazio; PG_SSL=false se local).
const test = require("node:test");
const assert = require("node:assert/strict");
process.env.DATABASE_URL = process.env.LUMERIS_TESTE_PG || "postgres://teste:teste@localhost:5432/teste";
const { semelhanca, codigoDe } = require("../v2/mesmo-projeto");
const semBanco = process.env.LUMERIS_TESTE_PG ? false : "sem LUMERIS_TESTE_PG";

test("reconhece pelo código e pelo valor, sem confundir vizinhos", () => {
  assert.deepEqual(codigoDe("OP-1-0166-11-26"), { serie: "OP", numero: 166, mes: "11/26" });
  assert.deepEqual(codigoDe("MN 295-07-26 .2"), { serie: "MN", numero: 295, mes: "07/26" });
  const ve = (tab, id_projeto, cliente, valor, espelho, projeto) => semelhanca(tab, { id_projeto, cliente, venda_valor: valor, data: "2026-10-01" }, 0, espelho, projeto) > 0;
  assert.ok(ve("instalacao", "LEV 0166-11-26", "Gil Tavares", 30900, { cliente: "Outra Pessoa" }, { name: "LEV 0166-11-26 - Gil Tavares" }));
  assert.ok(ve("manutencao", "MN 350-11-26", "Edu Prado", 769.3, { cliente: "EDU PRADO", venda_valor: 769.3 }, { name: "OP-1-0198-11-26", createdAt: "2026-11-01" }));
  assert.ok(!ve("instalacao", "LEV 0042-09-26", "Vagner Lima", 100, { cliente: "Wagner Souza" }, { name: "LEV-0042-09-26 - Wagner Souza" }), "mesmo código, outra pessoa");
  assert.ok(!ve("manutencao", "MN 092-10-26", "Rui Sá Moreira", 100, { cliente: "Rui Sá Moreira", venda_valor: 500 }, { name: "OP-0092-10-26" }), "OP não é a mesma numeração de MN");
  assert.ok(!ve("manutencao", "MN 312-08-26", "Rui Sá Moreira", 500, { cliente: "Rui Sá Moreira", venda_valor: 500 }, { name: "MN-320-09-26" }), "outro código, mesmo valor");
  assert.ok(!ve("manutencao", "MN 312-08-26", "Rui Sá Moreira", 500, { cliente: "Rui Sá Moreira", venda_valor: 500 }, { name: "OP-0001-01-26", createdAt: "2026-01-02" }), "longe no tempo");
  assert.ok(ve("manutencao", "MN 350-11-26", "Edu Prado", 3076, { cliente: "Edu Prado", venda_valor: 3076.16 }, { name: "OP-1-0198-11-26" }), "centavos de diferença");
  assert.ok(!ve("manutencao", "MN 350-11-26", "Edu Prado", 3076, { cliente: "Edu Prado", venda_valor: 3300 }, { name: "OP-1-0198-11-26" }), "outro valor");
  const apelido = (a) => semelhanca("instalacao", { id_projeto: "LE 1323-10-26", cliente: "Lia Cruz", venda_valor: 67000 }, 0, { cliente: "Pastelaria X", venda_valor: 67000 }, { name: "OP-1-0100-10-26" }, a);
  assert.ok(!apelido(null) && apelido(new Set(["PASTELARIAX"])), "cliente com outro nome, conhecido por outro par");
});

test("vira um só, e a ponte não cria de novo", { skip: semBanco }, async (t) => {
  const v2 = require("../v2/core/database"), app1 = require("../core/database"), store = require("../core/state-store");
  const P = require("../v2/pontes"), J = require("../v2/juntar");
  t.after(async () => { await v2.db().end(); await app1.db().end(); });
  await app1.migrate(); await v2.migrate();
  const admin = { actorId: "a", actorName: "a", actorUsername: "a", actorRole: "administrador" };
  const estado = {
    users: [{ id: "a", username: "a", name: "A", role: "administrador", active: true }],
    people: [{ id: "c1", name: "Edu Prado", type: "cliente" }, { id: "c2", name: "Gil Tavares", type: "cliente" }],
    projects: [{ id: "p1", name: "OP-1-0198-11-26", customerId: "c1", contractValue: 700, status: "ativo" },
      { id: "p2", name: "LEV 0166-11-26 - Gil Tavares", customerId: "c2", contractValue: 900, status: "ativo" },
      { id: "p3", name: "LEV 0166-11-26 - Gil Tavares", customerId: "c2", status: "ativo" },
      { id: "p4", name: "LEV 0999-11-26 - Só do site", customerId: "c2", contractValue: 50, status: "ativo" }],
    transactions: [{ id: "t1", type: "receber", projectId: "p1", amount: 700, dueDate: "2026-11-10" },
      { id: "t2", type: "receber", projectId: "p2", amount: 300, dueDate: "2026-11-10" }, { id: "t3", type: "receber", projectId: "p2", amount: 600, dueDate: "2026-12-10" }],
  };
  const conta = async (sql) => Number((await v2.one(sql)).n);

  // se as tabelas do Financeiro falham, nada do backup fica gravado
  await assert.rejects(store.importFullBackup(estado, { ...admin, mutationId: "m0", antesDeConfirmar: async () => { throw new Error("falhou"); } }), /falhou/);
  assert.equal((await store.getStateForActor(["projects"], "", false, app1.db(), "administrador")).projects?.length || 0, 0);
  await store.importFullBackup(estado, { ...admin, mutationId: "m1" });
  await P.sincronizar({});
  assert.equal(await conta("SELECT COUNT(*) n FROM instalacao"), 4);

  const tabelas = {
    instalacao: [{ id: 1, id_projeto: "LEV 0166-11-26", cliente: "Gil Tavares", venda_valor: 900 }],
    manutencao: [{ id: 1, id_projeto: "MN 350-11-26", cliente: "Edu Prado", venda_valor: 700, data: "2026-11-05" }],
    contas_parcelas: [{ origem: "instalacao", ref: "1", n: 1, valor: 900 }, { origem: "manutencao", ref: "1", n: 1, valor: 700 }],
  };
  const arq = { lumerisV2: { versao: 1, origem: J.ORIGEM, tabelas, contagens: { instalacao: 1, manutencao: 1, contas_parcelas: 2 } } };
  const opc = { quem: "t", ip: "l", aplicar: true };
  const previa = await J.juntar(arq, { ...opc, aplicar: false });
  assert.equal(await conta("SELECT COUNT(*) n FROM instalacao"), 4, "prévia não retira nada");
  const r = await J.juntar(arq, opc);
  assert.deepEqual([previa.religados.length, r.religados.length], [3, 3]);
  const confere = async (quando) => {
    assert.deepEqual((await v2.all("SELECT cliente, venda_valor FROM instalacao ORDER BY venda_valor")).map((l) => l.venda_valor), [50, 900], quando);
    assert.equal(await conta("SELECT COUNT(*) n FROM manutencao"), 1, quando);
    assert.equal(await conta("SELECT SUM(valor) n FROM contas_parcelas"), 1600, `${quando}: cada venda uma vez`);
  };
  await confere("depois de juntar");
  estado.projects[0].contractValue = 777; estado.projects[1].notes = "mudou";
  await store.importFullBackup(estado, { ...admin, mutationId: "m2" });
  await P.sincronizar({});
  await confere("depois de mexer no projeto e sincronizar");
  assert.equal((await J.juntar(arq, opc)).total.novas, 0);
  await confere("depois de repetir");

  // apareceu outro projeto do mesmo serviço e a equipe lançou a obra nele: o andamento vai para o que fica
  estado.projects.push({ id: "p5", name: "LEV 0166-11-26 - Gil Tavares", customerId: "c2", contractValue: 900, status: "ativo" });
  await store.importFullBackup(estado, { ...admin, mutationId: "m3" });
  await P.sincronizar({});
  const novo = (await v2.one("SELECT id_v2 FROM ligacao_app1 WHERE tipo='projeto' AND id_app1='p5'")).id_v2;
  const fica = (await v2.one("SELECT id_v2 FROM ligacao_app1 WHERE tipo='projeto' AND id_app1='p2'")).id_v2;
  await v2.query("UPDATE projeto_detalhes SET kit_entrega='2026-11-30', atualizado_por='Equipe' WHERE vinc_ref=$1", [novo]);
  await v2.query("INSERT INTO obra_status (vinc_tab, vinc_ref, setor, etapa, por) VALUES ('instalacao',$1,'projeto','KIT ENTREGUE','Equipe')", [novo]);
  // com lançamento da equipe também no que fica, ninguém é sobrescrito: os dois ficam
  await v2.query("INSERT INTO obra_status (vinc_tab, vinc_ref, setor, etapa, por) VALUES ('instalacao',$1,'projeto','OUTRA','Equipe')", [fica]);
  assert.equal((await J.juntar(arq, opc)).pendencias.filter((p) => p.codigo === "projeto_preso").length, 1);
  await v2.query("DELETE FROM obra_status WHERE vinc_ref=$1", [fica]);
  assert.equal((await J.juntar(arq, opc)).pendencias.filter((p) => p.codigo === "projeto_preso").length, 0);
  await P.sincronizar({});
  await confere("depois de unir o repetido com obra");
  assert.equal((await v2.one("SELECT kit_entrega FROM projeto_detalhes WHERE vinc_ref=$1", [fica])).kit_entrega, "2026-11-30");
  assert.equal((await v2.one("SELECT etapa FROM obra_status WHERE vinc_ref=$1", [fica])).etapa, "KIT ENTREGUE");
  const c = await P.projetoConsolidado("p1");
  assert.equal(c.financeiro.parcelas_total, 700);
  // apagado no Financeiro daqui: o projeto volta a ser espelhado
  await v2.query("DELETE FROM contas_parcelas WHERE origem='manutencao'"); await v2.query("DELETE FROM manutencao");
  await P.sincronizar({});
  assert.equal(await conta("SELECT COUNT(*) n FROM instalacao"), 3);
});
