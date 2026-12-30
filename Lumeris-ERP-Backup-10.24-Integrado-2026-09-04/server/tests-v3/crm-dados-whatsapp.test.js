"use strict";
// CRM › Dados (30/12/2026): busca única, repetidos, cadastro completado e mensagem do WhatsApp. Dados fictícios.
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("fs"), path = require("path"), os = require("os");
process.env.DATABASE_URL = process.env.LUMERIS_TESTE_PG || "postgres://teste:teste@localhost:5432/teste";
process.env.LUMERIS_DADOS = fs.mkdtempSync(path.join(os.tmpdir(), "dadoscrm-"));
const semBanco = process.env.LUMERIS_TESTE_PG ? false : "sem LUMERIS_TESTE_PG";

test("o campo único reconhece o que foi digitado", async () => {
  const { reconhecer } = await import("../../src/v2/lib/reconhecer.mjs");
  const r = (x) => { const { nome, ...o } = reconhecer(x); return { ...o, ...(nome ? { nome } : {}) }; };
  assert.deepEqual(r("(15) 90000-1111"), { telefone: "(15) 90000-1111" });
  assert.deepEqual(r("+55 15 90000 1111"), { telefone: "(15) 90000-1111" });
  assert.deepEqual(r("1532320000"), { telefone: "(15) 3232-0000" });
  assert.deepEqual(r("18010-000"), { cep: "18010-000" });
  assert.deepEqual(r("18010000"), { cep: "18010-000" });
  assert.deepEqual(r("529.982.247-25"), { cpf_cnpj: "529.982.247-25" });
  assert.deepEqual(r("11144477735"), { cpf_cnpj: "111.444.777-35" });
  assert.deepEqual(r("11222333000181"), { cpf_cnpj: "11.222.333/0001-81" });
  assert.deepEqual(r("maria silva"), { nome: "maria silva" });
  assert.deepEqual(r("L001"), { nome: "L001" });
  assert.deepEqual(r("Ana Exemplo - Tel: (15) 90000-1111, ana@exemplo.com"), { email: "ana@exemplo.com", telefone: "(15) 90000-1111", nome: "Ana Exemplo" });
  // 11 números que valem como CPF e como celular: a pessoa escolhe
  assert.deepEqual(r("52998224725"), { telefone: "(52) 99822-4725", cpf_cnpj: "529.982.247-25", duvida: true });
  assert.deepEqual(r(""), {});
});

test("mensagem pronta por etapa", () => {
  const { mensagemWhatsapp: m, fone, chaveFone } = require("../v2/api/crm-dados");
  const o = { cliente_nome: "LÉO EXEMPLO", tipo: "instalacao", etapa: "LEAD" };
  assert.match(m(o, "CARLA TESTE"), /^Olá, Léo! Aqui é Carla, da Lumeris Engenharia\. .*conta de luz/);
  assert.doesNotMatch(m({ ...o, checklist: { conta_energia: true } }, "Carla"), /conta de luz/);
  assert.match(m({ ...o, cliente_nome: "PADARIA EXEMPLO LTDA" }, "Carla"), /^Olá! Aqui/);
  assert.match(m({ ...o, etapa: "VISITA", visita: { situacao: "MARCADA", data_visita: "2027-01-05", hora: "09:30" } }, "Carla"), /05\/01 às 09:30/);
  assert.match(m({ ...o, etapa: "NEGOCIACAO", visita: { situacao: "CONCLUIDA" } }, "Carla"), /visita técnica foi feita/);
  assert.match(m({ ...o, tipo: "manutencao" }, ""), /Aqui é da Lumeris Engenharia\. .*manutenção/);
  assert.equal(fone("+55 (15) 90000-1111"), "15900001111"); assert.equal(fone("5532320000"), "5532320000"); assert.equal(fone("123"), "");
  assert.equal(chaveFone("15 90000-1111"), chaveFone("(15) 0000-1111"));
});

test("busca, repetidos e cadastro", { skip: semBanco }, async (t) => {
  const v2 = require("../v2/core/database"), crm = require("../v2/api/crm"), { usuarioDe } = require("../v2/permissoes"), { usuarioPode } = require("../v2/core/auth-util");
  t.after(() => v2.db().end());
  await v2.migrate();
  const pessoa = (n, nome) => usuarioDe({ sub: String(n), username: `u${n}`, name: nome, role: "usuario", views: ["v2-crm"] }), ana = pessoa(2, "Ana Vendedora"), beto = pessoa(3, "Beto Vendedor");
  for (const u of [ana, beto]) await v2.query("INSERT INTO acesso_usuarios (id, usuario, nome, tipo, abas, senha_hash, criado) VALUES ($1,$2,$3,$4,$5,'x','2026-12-01')", [u.id, u.usuario, u.nome, u.tipo, JSON.stringify(u.abas)]);
  const chama = async (m, rota, corpo, u = ana, q = {}) => { if (!(await usuarioPode(u, m, rota, corpo || {}, q))) throw new Error("403"); return (await crm.rotaCrm(m, rota, corpo || {}, q, u.nome, "local", u)).valor; };
  const abre = (d, u) => chama("POST", "crm/oportunidades", { tipo: "instalacao", ...d }, u), procura = (q, u) => chama("GET", "crm/oportunidades/procurar", null, u, { q });
  const cad = async (id) => { const r = await v2.one("SELECT cpf_cnpj, dados FROM fiscal_tomadores WHERE id=$1", [id]); return { cpf: r.cpf_cnpj, ...JSON.parse(r.dados) }; };
  const a = await abre({ cliente_nome: "Carlos Exemplo", telefone: "(15) 90000-1111", cidade: "Sorocaba" });

  for (const q of ["carlos", "exemplo carl", "15 90000-1111", "+55 15 90000-1111", "0000-1111"]) assert.equal((await procura(q)).clientes[0]?.nome, "Carlos Exemplo", q);
  assert.equal((await procura("c")).clientes.length, 0);
  const minha = (await procura("carlos")).clientes[0].negociacoes[0], dela = (await procura("carlos", beto)).clientes[0].negociacoes[0];
  assert.equal(minha.id, a.id); assert.equal(minha.etapa, "Lead");
  assert.deepEqual(dela, { outro: true, vendedor: "Ana Vendedora" }, "de outro vendedor, só o nome");

  const rep = (q, u) => chama("GET", "crm/oportunidades/repetidos", null, u, q);
  assert.equal((await rep({ telefone: "15900001111" })).negociacoes[0].id, a.id);
  assert.equal((await rep({ telefone: "15900001111" })).cadastros[0].nome, "Carlos Exemplo");
  assert.equal((await rep({ cliente_id: String(a.cliente_id), exceto: String(a.id) })).negociacoes.length, 0);
  assert.deepEqual((await rep({ nome: "carlos exemplo" }, beto)).negociacoes, [{ outro: true, vendedor: "Ana Vendedora" }]);
  assert.equal((await rep({ nome: "Carlos" })).negociacoes.length, 0, "só o primeiro nome não acusa repetido");
  await assert.rejects(chama("PUT", `crm/oportunidades/${a.id}`, { obs: "x" }, beto), /outro vendedor/);

  // cada campo salva sozinho e completa só o que falta no cadastro
  let r = await chama("PUT", `crm/oportunidades/${a.id}`, { email: "carlos@exemplo.com" });
  assert.deepEqual(r.completou, ["e-mail"]); assert.equal(r.telefone, "(15) 90000-1111");
  r = await chama("PUT", `crm/oportunidades/${a.id}`, { email: "outro@exemplo.com", telefone: "(15) 90000-2222" });
  assert.deepEqual(r.completou, []); assert.equal((await cad(a.cliente_id)).telefone, "(15) 90000-1111");
  r = await chama("PUT", `crm/oportunidades/${a.id}`, { cep: "18010-000", logradouro: "Rua Exemplo", bairro: "Centro", uf: "SP" });
  assert.deepEqual(r.completou, [], "sem o número, o endereço ainda não vai");
  r = await chama("PUT", `crm/oportunidades/${a.id}`, { endereco_numero: "100" });
  assert.deepEqual(r.completou, ["endereço"]);
  const c = await cad(a.cliente_id); assert.deepEqual([c.cep, c.logradouro, c.numero, c.bairro, c.municipio, c.uf], ["18010000", "Rua Exemplo", "100", "Centro", "Sorocaba", "SP"]);

  // CPF/CNPJ que falta
  const doc = (o, cpf, u) => chama("PUT", `crm/oportunidades/${o.id}/documento`, { cpf_cnpj: cpf }, u);
  await assert.rejects(doc(a, "111.111.111-11"), /inválido/);
  assert.equal((await doc(a, "529.982.247-25")).cpf_cnpj, "52998224725"); assert.equal((await cad(a.cliente_id)).cpf, "52998224725");
  await assert.rejects(doc(a, "11.222.333/0001-81"), /já tem outro/);
  const b = await abre({ cliente_nome: "Dora Exemplo", cep: "18010-000", logradouro: "Rua B", endereco_numero: "2", bairro: "Centro", cidade: "Itu", uf: "SP" }, beto);
  await assert.rejects(doc(b, "52998224725", beto), /cadastro de Carlos Exemplo/);
  assert.equal((await cad(b.cliente_id)).logradouro, "Rua B");
  assert.equal((await procura("529.982.247-25")).clientes[0].id, Number(a.cliente_id));
  assert.match((await chama("GET", `crm/oportunidades/${a.id}`)).mensagem_whatsapp, /Aqui é Ana, da Lumeris/);
});
