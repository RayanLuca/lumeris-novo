"use strict";
// Agenda (30/12/2026): horário do compromisso chega à tela e ao aviso; reagendar pela janela. Dados fictícios.
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("fs"), path = require("path"), os = require("os");
process.env.DATABASE_URL = process.env.LUMERIS_TESTE_PG || "postgres://teste:teste@localhost:5432/teste";
process.env.LUMERIS_DADOS = fs.mkdtempSync(path.join(os.tmpdir(), "agenda-"));
const semBanco = process.env.LUMERIS_TESTE_PG ? false : "sem LUMERIS_TESTE_PG";
test("aviso com hora, concluir e reagendar", { skip: semBanco }, async (t) => {
  const v2 = require("../v2/core/database"), crm = require("../v2/api/crm"), { rotaAgenda } = require("../v2/api/agenda"), { usuarioDe } = require("../v2/permissoes"), { usuarioPode } = require("../v2/core/auth-util"), { hojeIso, somarDias } = require("../v2/api/./_util");
  t.after(() => v2.db().end());
  await v2.migrate();
  const pessoa = (n, nome) => usuarioDe({ sub: String(n), username: `u${n}`, name: nome, role: "usuario", views: ["v2-crm"] }), ana = pessoa(2, "Ana Teste"), beto = pessoa(3, "Beto Teste");
  for (const u of [ana, beto]) await v2.query("INSERT INTO acesso_usuarios (id, usuario, nome, tipo, abas, senha_hash, criado) VALUES ($1,$2,$3,$4,$5,'x','2026-12-01')", [u.id, u.usuario, u.nome, u.tipo, JSON.stringify(u.abas)]);
  const ag = async (m, sub, corpo, u = ana, q = {}) => { assert.ok(await usuarioPode(u, m, sub, corpo || {}, q)); return (await rotaAgenda(m, sub, corpo || {}, q, u.nome, "local", u)).valor; };
  const hoje = hojeIso(), amanha = somarDias(hoje, 1);
  const { id } = await ag("POST", "agenda/itens", { titulo: "Reunião de teste", rec: "unica", data: hoje, hora_ini: "10:00", hora_fim: "11:30" });
  let a = await ag("GET", "agenda/avisos");
  assert.deepEqual([a.total, a.tarefas[0].hora_ini, a.tarefas[0].hora_fim, a.tarefas[0].rec], [1, "10:00", "11:30", "unica"]);
  assert.equal((await ag("GET", "agenda/avisos", null, beto)).total, 0, "cada um só vê o seu");
  const muda = (corpo, u) => ag("PUT", "agenda/reagendar", corpo, u);
  await assert.rejects(muda({ tipo: "cal", ref: id, data: amanha }, beto), /dono deste compromisso|equipe/);
  await assert.rejects(muda({ tipo: "cal", ref: id, data: somarDias(hoje, -1) }), /já passou/);
  await muda({ tipo: "cal", ref: id, data: amanha, hora: "14:00" });
  const it = await v2.one("SELECT data, hora_ini, hora_fim, titulo, dono_id FROM agenda_itens WHERE id=$1", [id]);
  assert.deepEqual([it.data, it.hora_ini, it.hora_fim, it.titulo, Number(it.dono_id)], [amanha, "14:00", "15:30", "Reunião de teste", 2]);
  assert.equal((await ag("GET", "agenda/avisos")).total, 0);
  const rep = await ag("POST", "agenda/itens", { titulo: "Todo mês", rec: "mensal", modo: "dia", dia: 5 });
  await assert.rejects(muda({ tipo: "cal", ref: rep.id, data: amanha }), /se repete/);
  // tarefa do CRM
  const op = (await crm.rotaCrm("POST", "crm/oportunidades", { cliente_nome: "Carlos Exemplo", tipo: "instalacao" }, {}, ana.nome, "local", ana)).valor;
  await crm.rotaCrm("POST", `crm/oportunidades/${op.id}/atividades`, { tipo: "Tarefa", tarefa: true, data: hoje, hora: "09:00", descricao: "Ligar" }, {}, ana.nome, "local", ana);
  a = await ag("GET", "agenda/avisos"); const c = a.tarefas.find((x) => x.tipo === "crm");
  assert.equal(c.op_id, op.id);
  await assert.rejects(muda({ tipo: "crm", ref: c.ref, data: amanha }, beto), /outra pessoa/);
  await muda({ tipo: "crm", ref: c.ref, data: amanha, hora: "" });
  assert.equal((await ag("GET", "agenda/avisos")).total, 0);
  await ag("POST", "agenda/feito", { tipo: "crm", ref: c.ref, data: amanha, feito: true });
  await assert.rejects(muda({ tipo: "crm", ref: c.ref, data: amanha }), /já foi concluída/);
});
