"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { isIsoDate } = require("../core/state-store");

const root = path.resolve(__dirname, "../..");
const client = fs.readFileSync(path.join(root, "public/legacy/app.js"), "utf8");
const store = fs.readFileSync(path.join(root, "server/core/state-store.js"), "utf8");
const api = fs.readFileSync(path.join(root, "server/index.js"), "utf8");

test("salvamento de usuários não aceita replace nem exclusões em massa", () => {
  assert.match(store, /const userOps = operations\.filter\(\(op\) => String\(op\?\.field \|\| \"\"\) === \"users\"\)/);
  assert.match(store, /if \(replaceOps\.length \|\| deleteOps\.length > 1\) \{\s*throw businessValidationError\("users_bulk_replace_delete_blocked"\)/s);
  assert.match(store, /if \(currentUsers\.length > 0 && remaining \+ newUsers === 0\)/);
});

test("exclusão de projeto é protegida no servidor e não usa snapshot all", () => {
  assert.match(api, /app\.delete\("\/api\/projects\/:projectId"/);
  assert.match(api, /req\.auth\?\.role[\s\S]{0,60}administrador/);
  assert.match(store, /async function deleteProject\(projectId, actor=\{\}\)/);
  assert.match(store, /if\(String\(actor\.actorRole\|\|\"\"\)!=="administrador"\)/);
  assert.match(client, /fetchWithTimeout\(`\/api\/projects\/\$\{encodeURIComponent\(id\)\}`/);
});

test("contas a pagar/receber abrem o extrato conciliado do projeto vinculado", () => {
  assert.match(client, /data-action="reconcile-bank"/);
  assert.match(client, /function openBankReconciliationForTransaction\(transactionId\)/);
  assert.match(client, /renderProjectBankReconciledDialog\(projectId, transaction\.type === "receber" \? "entrada" : "saida"\)/);
  assert.match(client, /button\.dataset\.action === "reconcile-bank"/);
});

test("seletores de projeto usam busca por nome completo, inclusive rateio bancário", () => {
  assert.match(client, /enhanceSearchableSelect\(els\.transactionProject, \{ placeholder: "Digite o nome completo do projeto" \}\)/);
  assert.match(client, /enhanceSearchableSelect\(document\.querySelector\("#projectOverviewSelect"\)/);
  assert.match(client, /enhanceSearchableSelect\(projectSelect, \{ placeholder: "Digite o nome completo do projeto" \}\);/);
  assert.match(client, /enhanceSearchableSelect\(els\.projectReportSelect, \{ placeholder: "Digite o nome completo do projeto" \}\)/);
});

test("mudança de status permite observação vazia e ignora datas opcionais inválidas", () => {
  assert.doesNotMatch(store, /if\(!description\) throw businessValidationError\("status_description_required"\)/);
  assert.match(store, /const expectedDate=isIsoDate\(expectedDateValue\)\?expectedDateValue:"";/);
  assert.match(store, /const actualDate=isIsoDate\(actualDateValue\)\?actualDateValue:"";/);
  assert.match(client, /els\.workflowStatusActualDate\.value = "";/);
  assert.match(client, /const actualDate = els\.workflowStatusActualDate\.value;/);
  assert.equal(isIsoDate("2024-02-29"), true);
  assert.equal(isIsoDate("2026-02-31"), false);
  assert.equal(isIsoDate("2026-13-01"), false);
});

test("confirma etapa setorial pela resposta do commit sem depender da leitura de projeto", () => {
  assert.match(client, /const result = await commitWorkflowApi\(`\/api\/project-status/);
  assert.match(client, /result\.data\?\.projectSectorStatuses/);
  assert.doesNotMatch(client, /const confirmed = await refreshProjectOverviewAuthoritative\(pending\.recordId/);
});
