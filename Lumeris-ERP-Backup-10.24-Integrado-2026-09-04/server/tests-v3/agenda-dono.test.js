"use strict";
// Agenda (30/12/2026): cada um abre a própria; administrador e gerente comercial escolhem quem ver. Dados fictícios.
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("fs"), path = require("path"), os = require("os");
process.env.DATABASE_URL = process.env.LUMERIS_TESTE_PG || "postgres://teste:teste@localhost:5432/teste";
process.env.LUMERIS_DADOS = fs.mkdtempSync(path.join(os.tmpdir(), "agdono-"));
const { usuarioDe } = require("../v2/permissoes");
const pessoa = (n, username, nome, role = "usuario", extra = { views: ["v2-agenda"] }) => usuarioDe({ sub: String(n), username, name: nome, role, ...extra });

test("quem escolhe a agenda de outra pessoa", () => {
  const ve = (u) => u.tipo === "admin" || u.funcoes.includes("ver_agenda_todos");
  assert.equal(ve(pessoa(1, "a", "A", "administrador")), true);
  assert.equal(ve(pessoa(2, "b", "B", "gerente_comercial", { sectors: ["vendas"] })), true);
  assert.equal(ve(pessoa(3, "c", "C", "usuario", { sectors: ["projetos", "engenharia", "diretoria"] })), false);
  assert.equal(ve(pessoa(4, "d", "D", "usuario", { views: ["v2-agenda", "f-agenda-todos"] })), true);
});

test("dono pelo nome, minha agenda e escolha", { skip: process.env.LUMERIS_TESTE_PG ? false : "sem LUMERIS_TESTE_PG" }, async (t) => {
  const v2 = require("../v2/core/database"), { rotaAgenda } = require("../v2/api/agenda"), { hojeIso } = require("../v2/api/_util");
  t.after(() => v2.db().end());
  await v2.migrate();
  await v2.query("DELETE FROM agenda_itens"); // o banco novo já vem com dois avisos de regra comercial
  const adm = pessoa(1, "chefia", "Chefe Teste", "administrador"), ze = pessoa(2, "zeca", "José Zeca"), bia = pessoa(3, "bia", "Bia Costa"), gc = pessoa(4, "gerente", "Gerente Costa", "gerente_comercial");
  for (const u of [adm, ze, bia, gc]) await v2.query("INSERT INTO acesso_usuarios (id, usuario, nome, tipo, abas, senha_hash, criado) VALUES ($1,$2,$3,$4,'[]','x','2026-12-01')", [u.id, u.usuario, u.nome, u.tipo]);
  const hoje = hojeIso();
  const poe = async (titulo, responsavel, dono) => Number((await v2.one("INSERT INTO agenda_itens (titulo, rec, modo, ajuste, data, ativo, bloqueio, responsavel, dono_id, criado_em) VALUES ($1,'unica','dia','manter',$2,1,0,$3,$4,'2026-12-01') RETURNING id", [titulo, hoje, responsavel, dono])).id);
  await poe("do chefe", "Chefe Teste", 1); const antigo = await poe("antigo do Zeca", " ZECA ", null); await poe("ambíguo", "Costa", null); await poe("sem nome", null, null); await poe("da Bia", "Bia Costa", 3);
  const ag = async (m, sub, corpo, u, q = {}) => (await rotaAgenda(m, sub, corpo || {}, q, u.nome, "local", u)).valor;
  const ve = async (u, ver) => (await ag("GET", "agenda", null, u, { de: hoje, ate: hoje, ver })).ocorrencias.map((o) => o.titulo).sort();
  assert.deepEqual(await ve(adm, ""), ["do chefe"]);
  assert.deepEqual((await ag("GET", "agenda/avisos", null, adm)).tarefas.map((x) => x.titulo), ["do chefe"]);
  assert.deepEqual(await ve(adm, "2"), ["antigo do Zeca"]);
  assert.deepEqual(await ve(adm, "sem"), ["ambíguo", "sem nome"]);
  assert.equal((await ve(adm, "todos")).length, 5);
  assert.equal((await ag("GET", "agenda", null, adm, { de: hoje, ate: hoje })).sem_dono, 2);
  assert.deepEqual(await ve(gc, ""), []); assert.deepEqual(await ve(gc, "3"), ["da Bia"]);
  // quem não é chefe vê só a própria, mesmo pedindo outra
  for (const ver of ["", "todos", "3", "sem"]) assert.deepEqual(await ve(ze, ver), ["antigo do Zeca"], ver);
  assert.equal((await ag("GET", "agenda", null, ze, { de: hoje, ate: hoje })).pessoas.length, 0);
  await ag("POST", "agenda/feito", { tipo: "cal", ref: antigo, data: hoje, feito: true }, ze);
  await assert.rejects(ag("POST", "agenda/feito", { tipo: "cal", ref: antigo, data: hoje, feito: true }, bia), /dono/);
  await assert.rejects(ag("DELETE", `agenda/itens/${antigo}`, null, gc), /dono/, "gerente comercial vê, sem mexer");
  assert.equal((await v2.one("SELECT dono_id FROM agenda_itens WHERE id=$1", [antigo])).dono_id, null, "nada muda no banco");
  // passar os sem dono de uma vez: só o administrador, e nunca tira de quem já tem dono
  const lista = (await ag("GET", "agenda", null, adm, { de: hoje, ate: hoje, ver: "sem" })).sem_dono_lista, ids = lista.map((x) => x.id);
  assert.equal(ids.length, 2);
  await assert.rejects(ag("PUT", "agenda/passar", { dono_id: 4, itens: ids }, gc), /administrador/);
  await assert.rejects(ag("PUT", "agenda/passar", { dono_id: 1, itens: [] }, adm), /Marque/);
  const daBia = (await v2.one("SELECT id FROM agenda_itens WHERE dono_id=3")).id;
  assert.equal((await ag("PUT", "agenda/passar", { dono_id: 1, itens: [ids[0], daBia] }, adm)).total, 1);
  assert.equal(Number((await v2.one("SELECT dono_id FROM agenda_itens WHERE id=$1", [daBia])).dono_id), 3);
  assert.equal((await ve(adm, "")).length, 2); assert.equal((await ve(adm, "sem")).length, 1);
  assert.equal(Number((await v2.one("SELECT COUNT(*) AS n FROM trilha WHERE acao='definir dono da agenda'")).n), 1, "fica no histórico");
  for (const [cat, tela] of [["Projetos", null], ["Instalação", null], ["Gestão", "comercial"], ["Folha e RH", "pagar"]])
    await v2.query("INSERT INTO agenda_itens (titulo, categoria, tela, rec, modo, ajuste, data, ativo, bloqueio, criado_em) VALUES ($1,$2,$3,'unica','dia','manter',$4,1,0,'2026-12-01')", ["origem " + cat, cat, tela, hoje]);
  const origem = (await ag("GET", "agenda", null, adm, { de: hoje, ate: hoje, ver: "sem" })).sem_dono_lista.filter((x) => x.titulo.startsWith("origem"));
  assert.deepEqual(Object.fromEntries(origem.map((x) => [x.categoria, x.outro])), { Projetos: true, "Instalação": true, "Gestão": true, "Folha e RH": false });
});
