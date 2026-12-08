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
  const sidebar = fs.readFileSync(path.join(root, "src/components/layout/Sidebar.jsx"), "utf8");

  assert.match(sidebar, /data-view=\{"lss"\}/);
  assert.match(page, /id="lssPolicyPerson"/);
  assert.match(page, /id="lssPolicyProject"/);
  assert.match(page, /id="lssPolicyOpportunity"/);
  assert.match(page, /id="lssPolicyStartDate"/);
  assert.match(page, /id="lssPolicyEndDate"/);
  assert.match(app, /LumerisLssInsurance\.getPolicyStatus/);
  assert.match(app, /function saveLssPolicy/);
  assert.match(app, /persist\("lss"\)/);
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
