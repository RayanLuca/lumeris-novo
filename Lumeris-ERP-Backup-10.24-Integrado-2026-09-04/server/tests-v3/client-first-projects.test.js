"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const identity = require("../person-identity");

const root = path.resolve(__dirname, "../..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("clientes têm tela própria acima do CRM e ID somente leitura", () => {
  const clientPage = read("src/pages/Clientes.jsx");
  const supplierPage = read("src/pages/Pessoas.jsx");
  const sidebar = read("src/components/layout/Sidebar.jsx");
  const layout = read("src/components/layout/AppLayout.jsx");
  const app = read("public/legacy/app.js");

  assert.match(clientPage, /id=\{"clientPublicId"\} readOnly/);
  for (const field of ["clientName", "clientPhone", "clientCpf", "clientCnpj"]) {
    assert.match(clientPage, new RegExp(`id=\\{"${field}"\\}`));
  }
  assert.match(supplierPage, /id=\{"personType"\} value=\{"fornecedor"\}/);
  assert.doesNotMatch(supplierPage, /<option value=\{"cliente"\}/);
  assert.ok(sidebar.indexOf('data-view={"clientes"}') < sidebar.indexOf('data-view={"crm"}'));
  assert.match(layout, /<ClientesPage \/>/);
  assert.match(app, /id: editingId \|\| crypto\.randomUUID\(\)/);
  assert.match(app, /fields\.publicId\.value = person\.id/);
});

test("projetos exigem cliente cadastrado e a visão geral filtra pelo cliente selecionado", () => {
  const projectsPage = read("src/pages/Projetos.jsx");
  const overviewPage = read("src/pages/VisualizacaoProjeto.jsx");
  const app = read("public/legacy/app.js");

  assert.match(projectsPage, /id=\{"projectCustomer"\} required/);
  assert.match(app, /Selecione um cliente cadastrado antes de salvar o projeto/);
  assert.match(overviewPage, /<label>Cliente <select id="projectOverviewSelect"/);
  assert.match(app, /String\(project\.customerId \|\| ""\) === selectedCustomerId/);
  assert.match(app, /Projetos antigos sem cliente cadastrado/);
});

test("mesclagem de cadastros mantém telefone, CPF e CNPJ", () => {
  const merged = identity.mergePersonRecords(
    { id: "cliente-1", phone: "11999990000", cpf: "12345678901" },
    { id: "cliente-2", cnpj: "12345678000199" }
  );

  assert.equal(merged.id, "cliente-1");
  assert.equal(merged.phone, "11999990000");
  assert.equal(merged.cpf, "12345678901");
  assert.equal(merged.cnpj, "12345678000199");
});
