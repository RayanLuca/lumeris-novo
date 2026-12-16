"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const auth = require("../core/auth");
const store = require("../core/state-store");
const lssInsurance = require("../../public/legacy/lss-insurance");

test("apólices LSS usam um escopo compartilhado com acesso limitado às equipes responsáveis", () => {
  assert.ok(store.SCOPE_FIELDS.lss.includes("lssPolicies"));
  assert.ok(store.fieldsForScopes(["lss"]).includes("lssPolicies"));
  for (const sector of ["comercial", "vendas", "financeiro", "projetos", "engenharia", "diretoria"]) {
    assert.equal(auth.canScope({ role: "usuario", sectors: [sector] }, "lss"), true);
  }
  assert.equal(auth.canScope({ role: "usuario", sectors: ["estoque"] }, "lss"), false);
  assert.equal(auth.canScope({ role: "administrador", sectors: [] }, "lss"), true);
});

test("tela LSS cobre vínculo, vigência, status e ações de acompanhamento", () => {
  const root = path.resolve(__dirname, "../..");
  const page = fs.readFileSync(path.join(root, "src/pages/LssInsurance.jsx"), "utf8");
  const app = fs.readFileSync(path.join(root, "public/legacy/app.js"), "utf8");
  const bootstrap = fs.readFileSync(path.join(root, "src/App.jsx"), "utf8");
  const sidebar = fs.readFileSync(path.join(root, "src/components/layout/Sidebar.jsx"), "utf8");

  // Menu unificado (fase 1): item ["lss", "Seguro LSS", ...] em MENU_UNIFICADO.
  assert.match(sidebar, /\["lss", "Seguro LSS"/);
  assert.match(page, /id="lssPolicyPerson"/);
  assert.match(page, /id="lssPolicyProject"/);
  assert.match(page, /id="lssPolicyOpportunity"/);
  assert.match(page, /id="lssPolicyStartDate"/);
  assert.match(page, /id="lssPolicyEndDate"/);
  assert.match(app, /LumerisLssInsurance\.getPolicyStatus/);
  assert.match(app, /function saveLssPolicy/);
  assert.match(app, /persist\("lss"\)/);
  assert.match(bootstrap, /import \{ readSheet \} from 'read-excel-file\/browser'/);
  assert.match(bootstrap, /readSheet\(file, sheet, readOptions\)/);
});

test("status da apólice respeita início, vencimento, janela de 30 dias e cancelamento", () => {
  const status = (dates) => lssInsurance.getPolicyStatus(dates, "2026-12-08");

  assert.deepEqual(status({ startDate: "2026-01-01", endDate: "2027-01-08" }), { key: "active", label: "Ativa", days: 31 });
  assert.deepEqual(status({ startDate: "2026-01-01", endDate: "2027-01-07" }), { key: "expiring", label: "Vence em 30 dias", days: 30 });
  assert.deepEqual(status({ startDate: "2026-12-09", endDate: "2027-12-09" }), { key: "scheduled", label: "Aguardando início", days: 1 });
  assert.deepEqual(status({ startDate: "2026-01-01", endDate: "2026-12-07" }), { key: "expired", label: "Vencida", days: null });
  assert.deepEqual(status({ startDate: "2026-01-01", endDate: "2027-01-01", cancelledAt: "2026-12-01" }), { key: "cancelled", label: "Cancelada", days: null });
  assert.deepEqual(status({ startDate: "2026-02-31", endDate: "2027-01-01" }), { key: "incomplete", label: "Vigência incompleta", days: null });
});

test("importação da aba Seguros reconhece cabeçalhos, converte datas e valores e ignora linhas vazias/inválidas", () => {
  const parsed = lssInsurance.parseInsuranceRows([
    ["Relatório de apólices"],
    ["Nº OS", "Cliente", "Cidade", "Nº Apólice", "Data Início", "Data Venc.", "Corretora", "Valor do Seguro Old", "Valor do Seguro New", "Valor Venda", "Lucro", "OBS"],
    ["OS-001", "Cliente Exemplo", "São Paulo", "POL-01", "01/02/2026", "01/02/2027", "Corretora A", "R$ 1.234,50", "2.000,00", "3.500,00", "500,00", "Renovar em janeiro"],
    ["OS-003", "Cliente sem vigência", "Rio de Janeiro", "POL-03", "", "", "", "", "", "", "", ""],
    ["", "", "", "", "", "", "", "", "", "", "", ""],
    ["OS-002", "", "", "", "", "", "", "", "", "", "", ""],
  ]);

  assert.equal(parsed.nonEmptyRows, 3);
  assert.equal(parsed.ignoredRows, 1);
  assert.equal(parsed.records.length, 2);
  assert.equal(parsed.records[0].startDate, "2026-02-01");
  assert.equal(parsed.records[0].endDate, "2027-02-01");
  assert.equal(parsed.records[0].insuranceValueOld, 1234.5);
  assert.equal(parsed.records[0].insuranceValueNew, 2000);
  assert.equal(parsed.records[0].spreadsheetNotes, "Renovar em janeiro");
  assert.equal(lssInsurance.getPolicyStatus(parsed.records[0], "2026-12-08").key, "active");
  assert.equal(parsed.records[1].startDate, "");
  assert.equal(lssInsurance.getPolicyStatus(parsed.records[1], "2026-12-08").key, "incomplete");
});

test("importação localiza cabeçalhos abaixo das primeiras linhas e reconhece variações de nome", () => {
  const rows = Array.from({ length: 24 }, () => ["Título"]);
  rows[22] = ["Nº da OS", "Cliente/Segurado", "Nº da Apólice"];
  rows[23] = ["OS-101", "Cliente Exemplo", "POL-101"];

  const parsed = lssInsurance.parseInsuranceRows(rows);

  assert.equal(parsed.records.length, 1);
  assert.equal(parsed.records[0].serviceOrder, "OS-101");
  assert.equal(parsed.records[0].policyNumber, "POL-101");
});

test("mesclagem repetível diferencia apólices de OS distintas e preserva vínculo e observações existentes", () => {
  const existing = [{
    id: "legacy",
    personId: "crm-client",
    personName: "Cliente Exemplo",
    policyNumber: "POL-01",
    notes: "Nota registrada no ERP",
  }];
  const records = [
    { personName: "Cliente Exemplo", serviceOrder: "OS-001", policyNumber: "POL-01", endDate: "2027-01-01", spreadsheetNotes: "Planilha A" },
    { personName: "Cliente Exemplo", serviceOrder: "OS-002", policyNumber: "POL-01", endDate: "2027-02-01", spreadsheetNotes: "Planilha B" },
  ];
  let nextId = 0;
  const people = [{ id: "crm-client", name: "Cliente Exemplo" }];
  const first = lssInsurance.mergeImportedPolicies(existing, records, people, () => `new-${++nextId}`, "2026-12-08T12:00:00.000Z");
  const second = lssInsurance.mergeImportedPolicies(first.policies, records, people, () => `new-${++nextId}`, "2026-12-09T12:00:00.000Z");

  assert.equal(first.added, 1);
  assert.equal(first.updated, 1);
  assert.equal(second.added, 0);
  assert.equal(second.updated, 2);
  assert.equal(second.policies.length, 2);
  assert.equal(second.policies.find((policy) => policy.serviceOrder === "OS-001").personId, "crm-client");
  assert.equal(second.policies.find((policy) => policy.serviceOrder === "OS-001").notes, "Nota registrada no ERP");
});
