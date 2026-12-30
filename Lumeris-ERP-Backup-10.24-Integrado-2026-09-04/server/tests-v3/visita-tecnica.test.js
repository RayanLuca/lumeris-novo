"use strict";
// CRM: novas colunas e visita técnica tratada pela Instalação (30/12/2026). Dados fictícios; só roda com
// LUMERIS_TESTE_PG (PostgreSQL de TESTE vazio; PG_SSL=false se local).
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("fs"), path = require("path"), os = require("os");
process.env.DATABASE_URL = process.env.LUMERIS_TESTE_PG || "postgres://teste:teste@localhost:5432/teste";
process.env.LUMERIS_DADOS = fs.mkdtempSync(path.join(os.tmpdir(), "visita-"));
const semBanco = process.env.LUMERIS_TESTE_PG ? false : "sem LUMERIS_TESTE_PG";

test("menu, acessos e ordem das colunas", () => {
  const { ETAPAS } = require("../v2/api/crm"), A = require("../../src/acessos"), { rotaLiberada } = require("../v2/acessos-rotas");
  assert.deepEqual(ETAPAS, ["LEAD", "PROPOSTA", "VISITA", "NEGOCIACAO", "NEGOCIACAO_FUTURA", "GANHO", "PERDIDO"]);
  assert.ok(A.MODULOS.find((m) => m[0] === "Instalação")[1].some((f) => f[0] === "v2-visitas"));
  assert.ok(rotaLiberada(["v2-visitas"], "PUT", "visitas/3") && !rotaLiberada(["v2-visitas"], "GET", "crm/oportunidades"));
  assert.ok(!rotaLiberada(["v2-crm"], "GET", "visitas"));
  // a conversão da etapa fica fora do hash: dentro dele, a ponte regravaria o CRM inteiro
  const ponte = fs.readFileSync(path.join(__dirname, "../v2/pontes.js"), "utf8");
  assert.ok(ponte.indexOf("const hash = hashDe(conteudo)") < ponte.indexOf('["CONTATO", "VISITA"].includes(campos.etapa)'));
  assert.match(ponte, /contato: "CONTATO", diagnostico: "VISITA"/);
});

test("visita técnica do pedido à negociação", { skip: semBanco }, async (t) => {
  const v2 = require("../v2/core/database"), crm = require("../v2/api/crm"), { usuarioDe } = require("../v2/permissoes"), { usuarioPode } = require("../v2/core/auth-util"), { hojeIso, somarDias } = require("../v2/api/_util");
  t.after(() => v2.db().end());
  await v2.migrate();
  const pessoa = (n, nome, views, role = "usuario") => usuarioDe({ sub: String(n), username: `u${n}`, name: nome, role, views });
  const admin = pessoa(1, "Chefe Teste", undefined, "administrador"), ana = pessoa(2, "Ana Vendedora", ["v2-crm"]), beto = pessoa(3, "Beto Vendedor", ["v2-crm"]), ivo = pessoa(4, "Ivo Instalador", ["v2-visitas"]);
  for (const u of [admin, ana, beto, ivo]) await v2.query("INSERT INTO acesso_usuarios (id, usuario, nome, tipo, abas, senha_hash, criado) VALUES ($1,$2,$3,$4,$5,'x','2026-12-01')", [u.id, u.usuario, u.nome, u.tipo, JSON.stringify(u.abas)]);
  const chama = async (m, rota, corpo, u) => { if (u.tipo !== "admin" && !(await usuarioPode(u, m, rota, corpo || {}, {}))) throw new Error("403"); const r = await crm.rotaCrm(m, rota, corpo || {}, {}, u.nome, "local", u); return r.arquivo || r.valor; };
  const abre = (nome, u = ana) => chama("POST", "crm/oportunidades", { cliente_nome: nome, tipo: "instalacao", cidade: "Sorocaba", valor_estimado: 20000, etapa: "PROPOSTA" }, u);
  const muda = (o, corpo, u = ana) => chama("PUT", `crm/oportunidades/${o.id}`, corpo, u);
  const pedido = { pedido: "Ver telhado e quadro", endereco: "Rua Exemplo, 1, Sorocaba", data_desejada: somarDias(hojeIso(), 3) };

  // sem descrição ou endereço, não avança
  const a = await abre("Cliente Um");
  await assert.rejects(chama("POST", "crm/oportunidades", { cliente_nome: "X", etapa: "VISITA" }, ana), /peça a visita/);
  await assert.rejects(muda(a, { etapa: "VISITA" }), /Descreva o que precisa ser visto/);
  await assert.rejects(muda(a, { etapa: "VISITA", visita: { pedido: "Ver" } }), /endereço/);
  await assert.rejects(muda(a, { etapa: "CONTATO" }), /Etapa inválida/);
  assert.equal((await chama("GET", `crm/oportunidades/${a.id}`, null, ana)).etapa, "PROPOSTA");
  let r = await muda(a, { etapa: "VISITA", visita: pedido });
  assert.equal(r.etapa, "VISITA"); assert.equal(r.visita.situacao, "NOVA"); assert.equal(r.checklist.proposta, true);

  // quem vê o quê
  const doIvo = (await chama("GET", "visitas/avisos", null, ivo)).instalacao;
  assert.equal(doIvo.length, 1); assert.equal(doIvo[0].pedido, pedido.pedido);
  assert.equal((await chama("GET", "visitas/avisos", null, admin)).instalacao.length, 1);
  assert.deepEqual(await chama("GET", "visitas/avisos", null, ana), { instalacao: [], vendedor: [] });
  await assert.rejects(chama("GET", "visitas", null, ana), /403/);
  await assert.rejects(chama("GET", "crm/oportunidades", null, ivo), /403/);
  const lista = await chama("GET", "visitas", null, ivo), id = lista.abertas[0].id;
  assert.ok(!/valor|preco|margem|cpf/.test(Object.keys({ ...lista.abertas[0], ...(await chama("GET", `visitas/${id}`, null, ivo)) }).join()), "a Instalação não recebe valor nem CPF");

  // enquanto está com a instalação
  await assert.rejects(muda(a, { etapa: "NEGOCIACAO" }), /está com a instalação/);
  await assert.rejects(chama("POST", `crm/oportunidades/${a.id}/vender`, { valor: 10 }, ana), /visita técnica em aberto/);
  assert.equal((await muda(a, { ...r, obs: "salvar os dados não mexe na visita" })).visita.situacao, "NOVA");

  // tratar e concluir
  await assert.rejects(chama("PUT", `visitas/${id}`, { concluir: true }, ivo), /data da visita/);
  await assert.rejects(chama("PUT", `visitas/${id}`, { concluir: true, data_visita: somarDias(hojeIso(), 2), equipe: "Ivo", resultado: "ok" }, ivo), /ainda não chegou/);
  assert.equal((await chama("PUT", `visitas/${id}`, { data_visita: hojeIso(), hora: "9:30", equipe: "Ivo" }, ivo)).situacao, "MARCADA");
  assert.equal((await chama("GET", "visitas/avisos", null, ivo)).instalacao.length, 0);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.from("teste")]);
  await chama("POST", `visitas/${id}/fotos`, { nome: "telhado.png", base64: png.toString("base64") }, ivo);
  const [foto] = (await chama("GET", `visitas/${id}`, null, ivo)).arquivos;
  assert.deepEqual((await chama("GET", `visitas/${id}/fotos/${foto.id}`, null, ivo)).buffer, png);
  assert.equal((await chama("GET", `crm/oportunidades/${a.id}/anexos`, null, ana)).length, 1);
  await assert.rejects(chama("PUT", `visitas/${id}`, { concluir: true, data_visita: hojeIso(), equipe: "Ivo" }, ivo), /resultado/);
  const duas = await Promise.allSettled([1, 2].map(() => chama("PUT", `visitas/${id}`, { concluir: true, data_visita: hojeIso(), equipe: "Ivo", resultado: "Trocar o quadro" }, ivo)));
  assert.equal(duas.filter((x) => x.status === "fulfilled").length, 1, "dois cliques concluem uma vez só");
  r = await chama("GET", `crm/oportunidades/${a.id}`, null, ana);
  assert.equal(r.etapa, "NEGOCIACAO"); assert.equal(r.proxima_acao, "Visita técnica concluída: falar com o cliente"); assert.equal(r.tarefas_abertas, 1);
  assert.ok((await chama("GET", "crm/oportunidades", null, ana)).some((x) => x.id === a.id));

  // só o vendedor responsável recebe o aviso, até abrir
  assert.equal((await chama("GET", "visitas/avisos", null, beto)).vendedor.length, 0);
  assert.equal((await chama("GET", "visitas/avisos", null, admin)).vendedor.length, 0);
  const av = (await chama("GET", "visitas/avisos", null, ana)).vendedor;
  assert.equal(av.length, 1); assert.equal(av[0].resultado, "Trocar o quadro");
  await assert.rejects(chama("PUT", `visitas/${id}/visto`, {}, beto), /não é seu/);
  await chama("PUT", `visitas/${id}/visto`, {}, ana);
  assert.equal((await chama("GET", "visitas/avisos", null, ana)).vendedor.length, 0);

  // cancelar com motivo, perder e excluir encerram a visita
  const b = await abre("Cliente Dois"), c = await abre("Cliente Tres"), d = await abre("Cliente Quatro");
  for (const o of [b, c, d]) await muda(o, { etapa: "VISITA", visita: pedido });
  assert.equal((await muda(b, { etapa: "PROPOSTA", cancelar_visita: "Cliente viajou" })).etapa, "PROPOSTA");
  assert.equal((await muda(c, { etapa: "PERDIDO", motivo_perda: "Desistiu" })).visita.motivo_cancelamento, "Desistiu");
  await chama("DELETE", `crm/oportunidades/${d.id}`, null, ana);
  assert.equal((await chama("GET", "visitas", null, ivo)).abertas.length, 0);
  assert.equal((await muda(b, { etapa: "VISITA", visita: pedido })).visita.situacao, "NOVA", "pode pedir de novo");

  // a migração leva Contato feito e Visita técnica antigos para Lead, com o histórico
  for (const [n, e] of [["Antigo Um", "CONTATO"], ["Antigo Dois", "VISITA"], ["Antigo Tres", "NEGOCIACAO"]]) await v2.query("INSERT INTO crm_oportunidades (cliente_nome, etapa, atualizado_em, obs) VALUES ($1,$2,'2026-11-01T08:00:00','guardar')", [n, e]);
  await v2.query("DELETE FROM crm_visitas"); await v2.query("DELETE FROM crm_oportunidades WHERE id=$1", [b.id]);
  await v2.query(fs.readFileSync(path.join(__dirname, "../v2/migrations/021_visita_tecnica.sql"), "utf8"));
  const antigos = await v2.all("SELECT o.cliente_nome n, o.etapa e, o.atualizado_em q, o.obs, (SELECT string_agg(descricao, '|') FROM crm_atividades x WHERE x.oportunidade_id=o.id) h FROM crm_oportunidades o WHERE cliente_nome LIKE 'Antigo%' ORDER BY id");
  assert.deepEqual(antigos.map((x) => [x.e, x.q, x.obs, x.h]), [["LEAD", "2026-11-01T08:00:00", "guardar", "Contato feito → Lead (novas colunas do CRM)"], ["LEAD", "2026-11-01T08:00:00", "guardar", "Visita técnica → Lead (novas colunas do CRM)"], ["NEGOCIACAO", "2026-11-01T08:00:00", "guardar", null]]);
});
