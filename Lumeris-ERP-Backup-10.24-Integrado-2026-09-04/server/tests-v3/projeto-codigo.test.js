"use strict";
/* Identificação comercial do projeto (23/12/2026, pedido do Rayan): sai o
 * APP1-xxxx interno, fica LMN/LE/LSS/LEV... que já aparece no nome.
 * 28/12/2026: IE->LE, MN->LMN, ISS->LSS na exibição. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { extrairCodigoProjeto, identificacaoProjeto, rotuloProjeto } = require("../v2/api/projeto-codigo");

test("exemplos reais da captura: código comercial sai do nome, APP1 some", () => {
  assert.deepEqual(extrairCodigoProjeto("APP1-C07BF5", "MN 356-11-26 Laercio ( Tomadas )"),
    { codigo: "LMN 356-11-26", nome: "Laercio ( Tomadas )" });
  assert.deepEqual(extrairCodigoProjeto("APP1-80171C", "LEV 0141-10-26 Rogerio Alves"),
    { codigo: "LEV 0141-10-26", nome: "Rogerio Alves" });
  assert.deepEqual(extrairCodigoProjeto("APP1-780757", "LE 1334-07-26 Evandro Carneiro (HIBRIDO)"),
    { codigo: "LE 1334-07-26", nome: "Evandro Carneiro (HIBRIDO)" });
  assert.deepEqual(extrairCodigoProjeto("APP1-6CA169", "00 MN 030-1-24 Santa Casa Porto Feliz"),
    { codigo: "LMN 030-1-24", nome: "Santa Casa Porto Feliz" });
  assert.deepEqual(extrairCodigoProjeto("", "LSS 45-12-26 Ana Souza"),
    { codigo: "LSS 45-12-26", nome: "Ana Souza" });
});

test("código comercial antigo no campo aparece na sigla nova", () => {
  assert.equal(identificacaoProjeto("IE-100", "Maria Silva"), "LE 100");
  assert.equal(identificacaoProjeto("MN 356-11-26", "Laercio"), "LMN 356-11-26");
  assert.equal(rotuloProjeto("ISS 12-1-26", "Ana"), "LSS 12-1-26 — Ana");
  assert.equal(identificacaoProjeto("ISS-062-07-2026", "Ana"), "LSS 062-07-2026");
  assert.equal(identificacaoProjeto("LEV 0141-10-26", "Rogerio"), "LEV 0141-10-26");
});

test("sem código comercial mostra o nome limpo, nunca APP1", () => {
  assert.deepEqual(extrairCodigoProjeto("APP1-ABC123", "Joao Sem Codigo"),
    { codigo: "", nome: "Joao Sem Codigo" });
  assert.equal(identificacaoProjeto("APP1-ABC123", "Joao Sem Codigo"), "Joao Sem Codigo");
  assert.equal(identificacaoProjeto(null, null), "");
  // sigla solta sem número/data não vira código inventado
  assert.equal(extrairCodigoProjeto("APP1-123456", "Casa MN Maria").codigo, "");
});

test("busca pelo código comercial encontra o projeto na tela de clientes", () => {
  process.env.DATABASE_URL = process.env.DATABASE_URL || "postgres://teste:teste@127.0.0.1:1/teste";
  const { agruparClientesServicos } = require("../v2/api/fiscal.js")._internos;
  const ident = extrairCodigoProjeto("APP1-C07BF5", "MN 356-11-26 Laercio ( Tomadas )");
  const projetos = [{ tab: "instalacao", id: 1, codigo: ident.codigo, cliente: ident.nome,
    cliente_id: null, tipo: "Instalação", data: "2026-11-19", valor: 1000, status: "" }];
  for (const q of ["MN 356", "LMN 356", "356-11-26", "Laercio"]) {
    const r = agruparClientesServicos([], projetos, { q });
    assert.equal(r.sem_cliente.length, 1, q);
    assert.equal(r.sem_cliente[0].codigo, "LMN 356-11-26");
  }
  assert.equal(agruparClientesServicos([], projetos, { q: "APP1-C07BF5" }).sem_cliente.length, 0);
});

test("telas usam a identificação comercial, sem fallback APP1/#id", () => {
  const raiz = path.join(__dirname, "..", "..");
  const ler = (p) => fs.readFileSync(path.join(raiz, p), "utf8");
  assert.match(ler("src/v2/pages/Clientes.jsx"), /Sem código/);
  assert.doesNotMatch(ler("src/v2/pages/Clientes.jsx"), /#\$\{p\.id\}/);
  assert.match(ler("src/v2/components/Kanban.jsx"), /extrairCodigoProjeto/);
  assert.match(ler("src/v2/components/CrudPage.jsx"), /identificacaoProjeto/);
  assert.match(ler("src/v2/pages/Projeto360.jsx"), /extrairCodigoProjeto/);
  assert.match(ler("server/v2/api/lumerinho.js"), /rotuloProj/);
  assert.match(ler("server/v2/api/fiscal.js"), /extrairCodigoProjeto/);
  assert.match(ler("server/v2/api/obras.js"), /identProjeto/);
});
