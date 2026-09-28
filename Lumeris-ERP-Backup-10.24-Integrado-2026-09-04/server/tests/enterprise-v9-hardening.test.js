"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "../..");
const app = fs.readFileSync(path.join(root, "public/legacy/app.js"), "utf8");
const syncApi = fs.readFileSync(path.join(root, "server/api/sync.js"), "utf8");
const engine = require("../api/_lib/syncEngine");

test("v9 cloud-first: quota local nao impede lote de ser enviado", () => {
  const start = app.indexOf("function createSyncBatch");
  const end = app.indexOf("function snapshotPendingOperations", start);
  const fn = app.slice(start, end);
  assert.match(fn, /activeSyncBatch = nextBatch/);
  assert.doesNotMatch(fn, /throw localSyncPersistenceError/);
  const scheduleStart = app.indexOf("function scheduleRemoteSync");
  const scheduleEnd = app.indexOf("async function pushToSheets", scheduleStart);
  const schedule = app.slice(scheduleStart, scheduleEnd);
  assert.doesNotMatch(schedule, /syncConflictBlocked = true[\s\S]{0,220}fila local/i);
});

test("cadastro rapido usa escopo funcional e aguarda COMMIT", () => {
  const start = app.indexOf("async function saveQuickPersonFromTransaction");
  const end = app.indexOf("function createProjectFromTransactionDialog", start);
  const body = app.slice(start, end);
  assert.match(body, /targetScope/);
  assert.match(body, /await persistAndConfirm\(targetScope\)/);
  assert.doesNotMatch(body, /persist\(result\.consolidated \? "all" : "config"\)/);
});

test("frontend nao contem senhas padrao em texto puro", () => {
  assert.match(app, /const MASTER_INITIAL_PASSWORD = ""/);
  assert.match(app, /const DEFAULT_USER_PASSWORD = ""/);
  assert.doesNotMatch(app, /7695988/);
  assert.doesNotMatch(app, /Lumeris-2026/);
});

test("sync GET remove hash e salt de usuarios", () => {
  const repository = fs.readFileSync(path.join(root, "server/repository.js"), "utf8");
  assert.match(repository, /function sanitizeRecord/);
  assert.match(repository, /delete clean\.passwordHash/);
  assert.match(repository, /delete clean\.salt/);
});

test("backend preserva credencial quando cliente recebeu usuario redigido", () => {
  const stored = { revision: 2, version: "2:x", updatedAt: "x", data: { maintenance:{enabled:false}, users:[{id:"u1",username:"joao",name:"Joao",passwordHash:"secret-hash",salt:"secret-salt",active:true}] } };
  const current = stored.data.users[0];
  const body = { protocolVersion: 19, mutationId:"v9-user", scopes:["config"], actorUsername:"adm", operations:[{field:"users",type:"upsert",id:"u1",baseExists:true,baseChecksum:engine.syncChecksum(current),baseValue:current,value:{id:"u1",username:"joao",name:"Joao Silva",active:true}}] };
  const result = engine.computeSyncPatch(body, stored);
  assert.equal(result.ok, true);
  assert.equal(result.nextData.users[0].passwordHash, "secret-hash");
  assert.equal(result.nextData.users[0].salt, "secret-salt");
});
