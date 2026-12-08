"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "../..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("Negociações Futuras é permitida no CRM e no servidor", () => {
  const app = read("public/legacy/app.js");
  const store = read("server/core/state-store.js");
  const server = read("server/index.js");
  assert.match(app, /key: "negociacao_futura", label: "Negociações Futuras"/);
  assert.match(app, /OPPORTUNITY_STAGE_KEYS\.has\(String\(stageId \|\| ""\)\)/);
  assert.match(app, /function handleStageSelect\(opportunityId, newStage\)/);
  assert.match(app, /postOpportunityStageAtomic\(opportunity\.id, newStage, mutationId\)/);
  assert.match(store, /"negociacao_futura"/);
  assert.match(server, /businessMediator\.send\("crm\.change-stage"/);
});

test("escopos frontend e backend incluem solicitações de material nos módulos Estoque e Projetos", () => {
  const app = read("public/legacy/app.js");
  const store = read("server/core/state-store.js");
  for (const scope of ["estoque", "projetos"]) {
    assert.match(app, new RegExp(`${scope}: \\[\\\\?[^\\]]*materialRequests`));
    assert.match(store, new RegExp(`${scope}: \\[\\\\?[^\\]]*materialRequests`));
  }
});

test("heartbeat de sincronização não consome o mesmo limite das gravações", () => {
  const server = read("server/index.js");
  assert.match(server, /normalizedPath==="\/api\/sync"\|\|normalizedPath\.startsWith\("\/api\/project-overview\/"\)/);
  assert.match(server, /SYNC_READ_RATE_LIMIT/);
  assert.match(server, /SYNC_READ_RATE_LIMIT\|\|3600/);
  assert.match(server, /syncHeartbeat\?"sync-read":"api"/);
});

test("falha ao atualizar solicitações de materiais fica visível sem apagar dados locais", () => {
  const app = read("public/legacy/app.js");
  assert.match(app, /function showStockMaterialRequestSyncNotice\(message\)/);
  assert.match(app, /data-refresh-material-requests/);
  assert.match(app, /Os dados exibidos são locais e podem estar desatualizados/);
  assert.match(app, /fetchWithTimeout\("\/api\/material-requests\?_="/);
});

test("sincronização compartilhada documenta o mecanismo real sem depender de WebSocket", () => {
  const app = read("public/legacy/app.js");
  const server = read("server/index.js");
  assert.match(app, /function startRealtimeConsistencyHeartbeat\(\)/);
  assert.match(app, /PROJECT_OVERVIEW_LIVE_REFRESH_MS = 3000/);
  assert.match(server, /realtime:"adaptive-polling"/);
});

test("importação de estoque repete a mesma mutação após falha ambígua", () => {
  const app = read("public/legacy/app.js");
  const start = app.indexOf("async function saveStockCatalogOnServer(payload)");
  const end = app.indexOf("\nfunction ", start + 20);
  const block = app.slice(start, end);
  assert.match(block, /for \(let attempt = 1; attempt <= 3; attempt \+= 1\)/);
  assert.match(block, /Sempre repetir a mesma mutationId/);
  assert.match(block, /body: requestBody/);
  assert.match(block, /result\?\.committed !== true/);
  assert.match(app, /const STOCK_IMPORT_TIMEOUT_MS = 55000/);
});
