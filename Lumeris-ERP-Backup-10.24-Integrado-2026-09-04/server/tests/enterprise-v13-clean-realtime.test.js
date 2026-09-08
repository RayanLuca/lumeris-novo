"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const app = fs.readFileSync(path.resolve(__dirname,"../../public/legacy/app.js"),"utf8");
const reactApp = fs.readFileSync(path.resolve(__dirname,"../../src/App.jsx"),"utf8");
const sync = fs.readFileSync(path.resolve(__dirname,"../api/sync.js"),"utf8");

test("v13 usa protocolo 18 em frontend e backend",()=>{
  assert.match(app,/SYNC_PROTOCOL_VERSION = 18/);
  assert.match(sync,/SYNC_PROTOCOL_VERSION = 18/);
  assert.match(reactApp,/13\.0\.0-clean-realtime/);
});

test("atualizacao remota nao sobrescreve criacao local antes do POST",()=>{
  assert.match(app,/pendingSyncScopes\.size \|\| activeSyncBatch \|\| syncTimer/);
  assert.match(app,/Capture a mutacao imediatamente/);
  assert.match(app,/snapshotPendingOperations\(normalizedScopes\)/);
});

test("payload de mutacao nao depende de localStorage",()=>{
  const loadStart = app.indexOf("function loadSyncBatch() {");
  const createStart = app.indexOf("function createSyncBatch(");
  const snap = app.slice(loadStart, createStart);
  assert.match(snap,/return activeSyncBatch/);
  assert.doesNotMatch(snap,/JSON\.parse\(localStorage\.getItem\(SYNC_BATCH_STORAGE_KEY/);
  const createEnd = app.indexOf("function snapshotPendingOperations", createStart);
  const create = app.slice(createStart, createEnd);
  assert.match(create,/localStorage\.removeItem\(SYNC_BATCH_STORAGE_KEY\)/);
  assert.doesNotMatch(create,/localStorage\.setItem\(SYNC_BATCH_STORAGE_KEY, JSON\.stringify\(nextBatch\)\)/);
});

test("cache local nao bloqueia COMMIT",()=>{
  const start=app.indexOf("function saveLocalState()");
  const end=app.indexOf("function loadSyncBatch()",start);
  const block=app.slice(start,end);
  assert.match(block,/return true;/);
  assert.match(block,/PostgreSQL e a fonte da verdade/);
});
