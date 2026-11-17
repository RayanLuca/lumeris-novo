const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const app = read("public/legacy/app.js");
const crmPage = read("src/pages/Crm.jsx");
const overlays = read("src/components/overlays/LegacyOverlays.jsx");
const store = read("server/core/state-store.js");
const server = read("server/index.js");

test("numeração de propostas usa prefixos independentes MN, LE e LSS", () => {
  const prefixFunction = app.match(/function proposalNumberPrefix\(type\) \{[\s\S]*?\n\}/)?.[0];
  assert.ok(prefixFunction, "função de prefixo não encontrada");
  const normalizeFunction = app.match(/function normalizedProposalType\(value\)\{[^\n]*\}/)?.[0];
  assert.ok(normalizeFunction);
  const context = {};
  vm.runInNewContext(`${normalizeFunction}\n${prefixFunction}\nthis.result = ["MN","LMN","LE","LSS"].map(proposalNumberPrefix);`, context);
  assert.deepEqual(Array.from(context.result), ["MN", "MN", "LE", "LSS"]);
});

test("backend recebe o tipo escolhido e gera códigos sem OP", () => {
  assert.match(app, /allocateNextProposalNumber\(selectedProposalTemplate\)/);
  assert.match(app, /JSON\.stringify\(\{ type: normalizedType \}\)/);
  assert.match(server, /store\.allocateProposalNumber\(body\.type \|\| "LE"\)/);
  assert.match(store, /const number = `\$\{prefix\}-1-/);
  assert.match(store, /const proposalCode = number/);
  assert.doesNotMatch(app, /OP-1-/);
  assert.doesNotMatch(overlays, /LE-OP-/);
});

test("cada tipo possui sequência própria e migra a numeração antiga", () => {
  assert.match(store, /proposalNumberSequences/);
  assert.match(store, /proposalSequenceFromOpportunity/);
  assert.match(store, /actualPrefix === "OP" \? expectedPrefix/);
  assert.match(store, /proposalNumberSequence/);
});

test("CRM começa pelo cliente e limita os projetos ao cliente selecionado", () => {
  assert.match(crmPage, /id=\{"crmClientFilter"\}/);
  assert.match(app, /function filterOpportunityProjectsByCustomer/);
  assert.match(app, /String\(selectedProject\.customerId \|\| ""\) !== selectedCustomerId/);
  assert.match(app, /String\(selectedProject\.customerId \|\| ""\) !== selectedCustomerId/);
  assert.match(app, /customerId: selectedCustomerId/);
  assert.match(app, /function filterCrmProjectsByCustomer/);
});

test("busca de projeto exibe e indexa código e nome do cliente", () => {
  assert.match(app, /function projectOptionLabel\(project\)/);
  assert.match(app, /customerRecord\?\.clientCode/);
  assert.match(app, /Buscar projeto do cliente/);
});

test("seletor comercial apresenta MN como tipo de manutenção", () => {
  assert.match(overlays, /data-create-opportunity-type=\{"MN"\}><strong>MN<\/strong>/);
  assert.match(app, /type === "LMN" \? "MN" : type/);
});
