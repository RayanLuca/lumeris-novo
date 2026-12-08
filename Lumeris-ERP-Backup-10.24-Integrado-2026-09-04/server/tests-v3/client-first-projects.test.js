"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const identity = require("../person-identity");
const { assignClientCode, assignClientCodes, formatClientCode } = require("../core/state-store");

const root = path.resolve(__dirname, "../..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("clientes têm tela própria acima do CRM e ID somente leitura", () => {
  const clientPage = read("src/pages/Clientes.jsx");
  const supplierPage = read("src/pages/Pessoas.jsx");
  const sidebar = read("src/components/layout/Sidebar.jsx");
  const layout = read("src/components/layout/AppLayout.jsx");
  const app = read("public/legacy/app.js");

  assert.match(clientPage, /id=\{"clientPublicId"\} readOnly/);
  assert.match(clientPage, /Código do cliente/);
  for (const field of ["clientName", "clientPhone", "clientCpf", "clientCnpj"]) {
    assert.match(clientPage, new RegExp(`id=\\{"${field}"\\}`));
  }
  assert.match(supplierPage, /id=\{"personType"\} value=\{"fornecedor"\}/);
  assert.doesNotMatch(supplierPage, /<option value=\{"cliente"\}/);
  assert.ok(sidebar.indexOf('data-view={"clientes"}') < sidebar.indexOf('data-view={"crm"}'));
  assert.match(layout, /<ClientesPage \/>/);
  assert.match(app, /id: editingId \|\| crypto\.randomUUID\(\)/);
  assert.match(app, /fields\.publicId\.value = isClient \? person\.clientCode/);
});

test("códigos de cliente seguem L01, L02 e L10 e permanecem imutáveis", async () => {
  const createSequenceClient = () => ({
    value: 0,
    called: false,
    async query(sql, params = []) {
      if (sql.includes("select last_value,is_called")) {
        return { rows: [{ last_value: this.value || 1, is_called: this.called }] };
      }
      if (sql.includes("setval")) {
        this.value = Number(params[1]);
        this.called = true;
        return { rows: [] };
      }
      if (sql.includes("nextval")) {
        this.value = (this.value || 0) + 1;
        this.called = true;
        return { rows: [{ value: this.value }] };
      }
      throw new Error(`Consulta inesperada no teste: ${sql}`);
    },
  });

  assert.equal(formatClientCode(1), "L01");
  assert.equal(formatClientCode(2), "L02");
  assert.equal(formatClientCode(10), "L10");

  const sequenceClient = createSequenceClient();
  const people = await assignClientCodes([
    { id: "client-1", type: "cliente", name: "Cliente 1" },
    { id: "client-2", type: "cliente", name: "Cliente 2" },
  ], [], sequenceClient);
  assert.deepEqual(people.map(({ clientCode }) => clientCode), ["L01", "L02"]);

  const legacyClient = { id: "client-legacy", type: "cliente", clientCode: "L09" };
  const migratedPeople = await assignClientCodes([
    legacyClient,
    { id: "client-new", type: "cliente", name: "Novo cliente" },
  ], [legacyClient], createSequenceClient());
  assert.deepEqual(migratedPeople.map(({ clientCode }) => clientCode), ["L09", "L10"]);

  const sequenceBeforeEdit = sequenceClient.value;
  const unchanged = await assignClientCode(
    { id: "client-1", type: "cliente", clientCode: "L90", name: "Editado" },
    { id: "client-1", type: "cliente", clientCode: "L01" },
    sequenceClient,
  );
  assert.equal(unchanged.clientCode, "L01");
  assert.equal(sequenceClient.value, sequenceBeforeEdit);
});

test("projetos exigem cliente cadastrado e a visão geral filtra pelo cliente selecionado", () => {
  const projectsPage = read("src/pages/Projetos.jsx");
  const overviewPage = read("src/pages/VisualizacaoProjeto.jsx");
  const app = read("public/legacy/app.js");

  assert.match(projectsPage, /id=\{"projectCustomer"\} required/);
  assert.match(app, /Selecione um cliente cadastrado antes de salvar o projeto/);
  assert.match(overviewPage, /<label>Cliente <select id="projectOverviewSelect"/);
  assert.match(app, /String\(project\.customerId \|\| ""\) === selectedCustomerId/);
  assert.match(app, /customer\.clientCode \? `\$\{customer\.clientCode\} · \$\{customer\.name\}`/);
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
