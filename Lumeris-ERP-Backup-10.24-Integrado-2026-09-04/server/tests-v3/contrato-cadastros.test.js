"use strict";
// Contrato puxando cliente, representante e fornecedores do que já está no sistema. Dados fictícios.
// Só roda com LUMERIS_TESTE_PG (PostgreSQL de TESTE vazio; PG_SSL=false se local).
const test = require("node:test");
const assert = require("node:assert/strict");
process.env.DATABASE_URL = process.env.LUMERIS_TESTE_PG || "postgres://teste:teste@localhost:5432/teste";
const semBanco = process.env.LUMERIS_TESTE_PG ? false : "sem LUMERIS_TESTE_PG";

test("contrato completa pelos cadastros, sem misturar pessoas", { skip: semBanco }, async (t) => {
  const v2 = require("../v2/core/database");
  const c = require("../v2/api/contrato");
  const fiscal = require("../v2/api/fiscal");
  t.after(() => v2.db().end());
  await v2.migrate();
  const cad = async (nome, doc, dados) => (await v2.one(
    "INSERT INTO fiscal_tomadores (nome, cpf_cnpj, dados) VALUES ($1,$2,$3) RETURNING id", [nome, doc, JSON.stringify(dados)])).id;
  const end = { cep: "18000000", logradouro: "Rua Exemplo", numero: "10", bairro: "Centro", municipio: "Sorocaba", uf: "SP" };
  const proposta = async (nome, cid, fone) => {
    const op = await v2.one("INSERT INTO crm_oportunidades (cliente_nome, cliente_id, telefone, empresa) VALUES ($1,$2,$3,'LUMERIS') RETURNING id", [nome, cid, fone || null]);
    return (await v2.one("INSERT INTO precificacoes (cliente, empresa, oportunidade_id, preco, entrada, resultado, criado_em) VALUES ($1,'LUMERIS',$2,10000,$3,$4,'2026-12-28') RETURNING id",
      [nome, op.id, JSON.stringify({ modulos: 8, wp: 600, forma: "avista" }), JSON.stringify({ forma: "avista" })])).id;
  };

  // nome completo igual, com e sem acento: traz documento e endereço do outro cadastro
  const a = await cad("Cliente Fictício Um", null, { codigo_cliente: "C9", id_app1: "77" });
  await cad("CLIENTE FICTICIO UM", "11144477735", end);
  const pa = await proposta("Cliente Fictício Um", a);
  let p = await c.previaContrato(pa);
  assert.equal(p.dados.contratante_documento, "111.444.777-35");
  assert.equal(p.dados.contratante_endereco, "Rua Exemplo 10, Centro");
  assert.equal(p.dados.instalacao_uf, "SP");
  assert.match(p.fonte_cliente, /outro cadastro/);
  assert.equal(p.cliente.cpf_cnpj, "", "documento de outro cadastro não vai para o formulário deste");

  // nome curto só vale com o mesmo telefone
  const b = await cad("Ana Exemplo", null, {});
  await cad("ANA EXEMPLO", "52998224725", { ...end, telefone: "(15) 99999-1234" });
  assert.equal((await c.previaContrato(await proposta("Ana Exemplo", b))).dados.contratante_documento, "");
  assert.equal((await c.previaContrato(await proposta("Ana Exemplo", b, "15999991234"))).dados.contratante_documento, "529.982.247-25");

  // dois documentos com o mesmo nome completo: não escolhe
  const d = await cad("Beltrano Fictício Dois", null, {});
  await cad("BELTRANO FICTICIO DOIS", "39053344705", end);
  await v2.query("INSERT INTO fiscal_notas (empresa, tipo, status, tomador) VALUES ('LUMERIS','NFSE','rascunho',$1)",
    [JSON.stringify({ nome: "Beltrano Fictício Dois", cpf_cnpj: "15350946056", ...end })]);
  assert.equal((await c.previaContrato(await proposta("Beltrano Fictício Dois", d))).dados.contratante_documento, "");

  // endereço do CEP sem o número continua faltando
  p = await c.previaContrato(pa, { contratante_endereco: "Rua Exemplo, nº ___, Centro" });
  assert.ok(p.faltantes.some((f) => f.campo === "contratante_endereco"));

  // o representante digitado uma vez vale para os próximos contratos da mesma empresa
  const rep = { representante_nome: "Pessoa Representante", representante_rg: "1", representante_documento: "39053344705", representante_endereco: "Rua R 1",
    representante_cep: "18000001", representante_cidade: "Sorocaba", representante_uf: "SP" };
  await c.salvarContrato(pa, { ...rep, fornecedor_nome: "F", fornecedor_documento: "11222333000181", fornecedor_endereco: "Rua F 1",
    contratada_nome: "E", contratada_documento: "11222333000181", contratada_endereco: "Rua E 1", contratada_cep: "18000002", contratada_cidade: "Sorocaba", contratada_uf: "SP" }, "teste");
  p = await c.previaContrato(await proposta("Beltrano Fictício Dois", d));
  assert.equal(p.dados.representante_nome, "Pessoa Representante");
  assert.equal(p.dados.representante_documento, "390.533.447-05");
  assert.equal(p.dados.fornecedor_nome, "", "fornecedora muda a cada contrato: não é repetida sozinha");

  // PDF para imprimir abre na aba e chama a impressão; o de baixar não
  const imp = await c.arquivoContrato(pa, "pdf", true), baixa = await c.arquivoContrato(pa, "pdf");
  assert.deepEqual([imp.abrir, baixa.abrir], [true, false]);

  // o contrato leva o ID do projeto e acompanha quando o ID é corrigido
  const opA = (await v2.one("SELECT oportunidade_id AS o FROM precificacoes WHERE id=$1", [pa])).o;
  await v2.query("UPDATE crm_oportunidades SET numero='LE 1439-12-26' WHERE id=$1", [opA]);
  assert.match((await c.arquivoContrato(pa, "pdf")).nome, /^Contrato LE 1439-12-26 - /);
  await v2.query("UPDATE crm_oportunidades SET numero='LE 1424-12-26' WHERE id=$1", [opA]);
  assert.equal((await c.previaContrato(pa)).contrato.numero, "LE 1424-12-26");
  const salvo = (await v2.one("SELECT dados FROM contratos WHERE precificacao_id=$1", [pa])).dados;
  assert.equal((await c.salvarContrato(pa, JSON.parse(salvo), "teste")).numero, "LE 1424-12-26");
  assert.equal((await v2.one("SELECT numero FROM contratos WHERE precificacao_id=$1", [pa])).numero, "LE 1424-12-26");
  // segunda proposta do mesmo projeto não repete o número
  const pa2 = (await v2.one("INSERT INTO precificacoes (cliente, empresa, entrada, resultado, opcao, preco, margem, status, oportunidade_id) SELECT cliente, empresa, entrada, resultado, opcao, preco, margem, status, oportunidade_id FROM precificacoes WHERE id=$1 RETURNING id", [pa])).id;
  assert.equal((await c.salvarContrato(pa2, JSON.parse(salvo), "teste")).numero, "LE 1424-12-26 (2)");

  // editar o cliente não apaga o código da Aplicação 1
  await fiscal._internos.salvarCliente({ id: a, nome: "Cliente Fictício Um", ...end }, "teste", null);
  const dados = JSON.parse((await v2.one("SELECT dados FROM fiscal_tomadores WHERE id=$1", [a])).dados);
  assert.deepEqual([dados.codigo_cliente, dados.id_app1, dados.logradouro], ["C9", "77", "Rua Exemplo"]);

  await v2.query("INSERT INTO estoque_fornecedores (nome, cnpj, ativo) VALUES ('B','11222333000181',1),('A',NULL,1),('C','11444777000161',0)");
  assert.deepEqual((await c.fornecedoresContrato()).map((f) => f.nome), ["B"]);
});
