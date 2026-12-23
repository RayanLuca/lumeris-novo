"use strict";
// Junção do backup geral do Financeiro do notebook (server/v2/juntar.js), com dados fictícios.
// A parte que grava só roda com LUMERIS_TESTE_PG apontando para um PostgreSQL de TESTE vazio (PG_SSL=false se local).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const vm = require("vm");

process.env.DATABASE_URL = process.env.LUMERIS_TESTE_PG || "postgres://teste:teste@localhost:5432/teste";
const J = require("../v2/juntar");
const semBanco = process.env.LUMERIS_TESTE_PG ? false : "sem LUMERIS_TESTE_PG";

const arquivo = (tabelas) => ({ lumerisV2: { versao: 1, origem: J.ORIGEM, exportadoEm: "2026-12-23T09:00:00-03:00", tabelas,
  contagens: Object.fromEntries(Object.entries(tabelas).map(([t, l]) => [t, l.length])) } });

test("toda coluna que aponta para outra tabela está em REFS", () => {
  const sql = fs.readFileSync(path.join(__dirname, "../v2/migrations/001_esquema.sql"), "utf8");
  // não são referência a outra tabela do Financeiro: código do contrato, login, Aplicação 1 e controle do próprio banco
  const livres = new Set(["continua.contrato_id", "contas_plano.conta_id_externa", "agenda_itens.dono_id", "agenda_rotinas.dono_id",
    "banco_boletos.id_boleto", "precificacoes.oportunidade_id"]);
  const soDaqui = /^(crm_|vendas|servicos|obra_|projeto_|protocolo|ranking_|avisos|acesso_|ligacao|orcamento|planejamento)/;
  for (const m of sql.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?(?:lumeris_v2\.)?(\w+) \(([\s\S]*?)\n\);/g)) {
    if (J.FORA[m[1]] || soDaqui.test(m[1])) continue;
    for (const c of m[2].matchAll(/^\s*(\w+_ids?|vinc_ref|ref)\s/gm)) {
      if (!livres.has(`${m[1]}.${c[1]}`)) assert.ok(J.REFS[m[1]]?.[c[1]], `${m[1]}.${c[1]} sem referência`);
    }
  }
});

test("só aceita o backup geral do notebook, inteiro", () => {
  assert.throws(() => J.abrir({ people: [] }), /não é o backup geral/);
  assert.throws(() => J.abrir({ gz: "xxxx" }), /abrir o arquivo/);
  const a = arquivo({ feriados: [{ data: "2026-01-01", nome: "x" }] });
  assert.equal(J.abrir({ gz: zlib.gzipSync(JSON.stringify(a)).toString("base64") }).tabelas.feriados.length, 1);
  a.lumerisV2.contagens.feriados = 2;
  assert.throws(() => J.abrir(a), /incompleto/);
});

test("junta sem apagar, religa as referências, repete sem duplicar", { skip: semBanco }, async (t) => {
  const { migrate, one, all, query, db } = require("../v2/core/database");
  t.after(() => db().end());
  await migrate();
  await query("INSERT INTO instalacao (id, id_projeto, cliente, equipe) VALUES (1,'DAQUI-1','Só daqui','E'), (2,'IE - 0007-01-26 -','Ana','Equipe daqui')");
  await query("INSERT INTO contas_parcelas (origem, ref, n, valor) VALUES ('instalacao','1',1,500)");
  const conta = (await one("SELECT id FROM contas_fin WHERE nome='Santander Lumeris'")).id;
  const pc = {
    contas_fin: [{ id: 99, nome: "SANTANDER LUMERIS", saldo_inicial: null }],
    instalacao: [{ id: 1, id_projeto: "IE 007-01-26", cliente: "Ana", equipe: "", venda_valor: 1000 }, { id: 2, id_projeto: "LE 0008-01-26", cliente: "Beto", equipe: "X", venda_valor: 2000 }],
    contas_parcelas: [{ origem: "instalacao", ref: "1", n: 1, valor: 1000, conta_id: 99 }, { origem: "instalacao", ref: "2", n: 1, valor: 2000, conta_id: null },
      { origem: "instalacao", ref: "77", n: 1, valor: 9, conta_id: null }],
    extrato_mov: [{ id: 1, conta_id: 99, data: "2026-12-01", descricao: "PIX", valor: 5, doc: null }, { id: 2, conta_id: 99, data: "2026-12-01", descricao: "PIX", valor: 5, doc: null }],
    conc_link: [{ id: 1, mov_id: 2, origem: "instalacao", ref: "2", n: 1, valor: 5 }],
    acesso_usuarios: [{ id: 1, usuario: "invasor", tipo: "admin" }],
  };
  const quem = { quem: "teste", ip: "local" };
  const previa = await J.juntar(arquivo(pc), { ...quem, aplicar: false });
  assert.equal((await one("SELECT COUNT(*)::int n FROM instalacao")).n, 2, "prévia não grava");
  const r = await J.juntar(arquivo(pc), { ...quem, aplicar: true });
  assert.deepEqual(r.total, previa.total);
  assert.deepEqual(await one("SELECT id_projeto, venda_valor FROM instalacao WHERE id=1"), { id_projeto: "DAQUI-1", venda_valor: null });
  const ana = await one("SELECT id, equipe, venda_valor FROM instalacao WHERE cliente='Ana'");
  assert.deepEqual([Number(ana.id), ana.equipe, ana.venda_valor], [2, "Equipe daqui", 1000], "junta e não apaga o que só daqui tem");
  const beto = await one("SELECT id FROM instalacao WHERE cliente='Beto'");
  assert.ok(Number(beto.id) > 2);
  const parcelas = await all("SELECT ref, valor, conta_id FROM contas_parcelas ORDER BY valor");
  assert.deepEqual(parcelas.map((p) => [p.ref, p.valor, p.conta_id === null ? null : Number(p.conta_id)]),
    [["1", 500, null], ["2", 1000, Number(conta)], [String(beto.id), 2000, null]], "parcela sem dono não gruda em outro projeto");
  assert.equal((await one("SELECT COUNT(*)::int n FROM extrato_mov")).n, 2, "dois lançamentos iguais no mesmo dia são dois");
  assert.equal((await one("SELECT ref FROM conc_link")).ref, String(beto.id));
  assert.equal(await one("SELECT 1 FROM acesso_usuarios WHERE usuario='invasor'"), null);

  // repete: nada em dobro; a edição daqui fica se o notebook não mudou, e o que mudou lá vem
  await query("UPDATE instalacao SET equipe='Editada aqui' WHERE cliente='Beto'");
  pc.contas_parcelas[0].valor = 1100;
  const de = await J.juntar(arquivo(pc), { ...quem, aplicar: true });
  assert.deepEqual([de.total.novas, de.total.atualizadas], [0, 1]);
  assert.equal((await one("SELECT equipe FROM instalacao WHERE cliente='Beto'")).equipe, "Editada aqui");
  assert.equal((await one("SELECT valor FROM contas_parcelas WHERE ref='2'")).valor, 1100);
  // apagado no notebook: continua aqui, com aviso
  pc.instalacao.pop(); pc.contas_parcelas.splice(1, 1); pc.conc_link = [];
  const fim = await J.juntar(arquivo(pc), { ...quem, aplicar: true });
  assert.ok(fim.pendencias.some((p) => p.codigo === "apagado_no_notebook" && p.tabela === "instalacao"));
  assert.ok(await one("SELECT 1 FROM instalacao WHERE cliente='Beto'"));

  // a rota: só administrador, e gravar exige a confirmação
  const { rotaPontes } = require("../v2/pontes");
  const chamar = (corpo, tipo) => rotaPontes("POST", "backup/juntar", corpo, {}, "teste", "local", { tipo });
  await assert.rejects(chamar(arquivo(pc), "operacional"), /administrador/);
  await assert.rejects(chamar({ ...arquivo(pc), aplicar: true }, "admin"), /Confirme/);

  // o botão da tela: prévia, pergunta e só grava com o OK
  const fonte = fs.readFileSync(path.join(__dirname, "../../public/legacy/app.js"), "utf8");
  const fn = fonte.slice(fonte.indexOf("async function juntarFinanceiroNotebook"), fonte.indexOf("async function importBackup"));
  const pedidos = [], baixados = [], avisos = [];
  const tela = (sim) => vm.runInNewContext(`${fn}; juntarFinanceiroNotebook`, {
    Response, Blob, CompressionStream, Uint8Array, String, JSON, Object, Error, btoa, todayIso: "2026-12-23",
    toast: (m) => avisos.push(m), download: (...a) => baixados.push(a), window: { confirm: () => sim },
    fetchWithTimeout: async (url, o) => { const c = JSON.parse(o.body); pedidos.push([url, c.aplicar]); return { ok: true, json: async () => (await chamar(c, "admin")).valor }; },
  });
  await tela(false)(JSON.stringify(arquivo(pc)));
  assert.deepEqual(pedidos, [["/api/v2/backup/juntar", false]]);
  assert.match(baixados[0][1], /PRÉVIA DA JUNÇÃO[\s\S]*continuam aqui/);
  await tela(true)(JSON.stringify(arquivo(pc)));
  assert.deepEqual(pedidos.slice(1).map((p) => p[1]), [false, true]);
  assert.match(avisos.at(-1), /juntado/);
});
