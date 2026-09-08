"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const app = fs.readFileSync(path.resolve(__dirname,"../../public/legacy/app.js"),"utf8");
const reactApp = fs.readFileSync(path.resolve(__dirname,"../../src/App.jsx"),"utf8");
const sync = fs.readFileSync(path.resolve(__dirname,"../api/sync.js"),"utf8");

test("v15.1 usa protocolo 19 em frontend e backend",()=>{
  assert.match(app,/SYNC_PROTOCOL_VERSION = 19/);
  assert.match(sync,/SYNC_PROTOCOL_VERSION = 19/);
  assert.match(reactApp,/15\.1\.0-render-sync-fix/);
});

test("atualizacao remota aguarda qualquer gravacao local pendente",()=>{
  assert.match(app,/syncInFlight \|\| pendingSyncScopes\.size \|\| activeSyncBatch \|\| syncTimer/);
  assert.match(app,/O POST local tem prioridade/);
});

test("v14 nao depende de lote empresarial no localStorage",()=>{
  const loadStart = app.indexOf("function loadSyncBatch() {");
  const createStart = app.indexOf("function createSyncBatch(");
  const snap = app.slice(loadStart, createStart);
  assert.match(snap,/return activeSyncBatch/);
  assert.doesNotMatch(snap,/JSON\.parse\(localStorage\.getItem\(SYNC_BATCH_STORAGE_KEY/);
  assert.match(app,/activeSyncBatch = null/);
});

test("cache local nao bloqueia COMMIT",()=>{
  const start=app.indexOf("function saveLocalState()");
  const end=app.indexOf("function loadSyncBatch()",start);
  const block=app.slice(start,end);
  assert.match(block,/return true;/);
  assert.match(block,/PostgreSQL e a fonte da verdade/);
});
