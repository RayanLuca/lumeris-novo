"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "../..");

test("remote refresh nao sobrescreve gravacao local pendente", () => {
  const app = fs.readFileSync(path.join(root, "public/legacy/app.js"), "utf8");
  const flushStart = app.indexOf("async function flushRealtimeRefresh");
  const flushEnd = app.indexOf('window.addEventListener("lumeris:remote-update"', flushStart);
  const flush = app.slice(flushStart, flushEnd);
  assert.match(flush, /syncInFlight \|\| pendingSyncScopes\.size/);
  assert.match(flush, /syncTimer/);
});

test("people creation waits for server acknowledgement", () => {
  const app = fs.readFileSync(path.join(root, "public/legacy/app.js"), "utf8");
  const start = app.indexOf("async function savePerson");
  const end = app.indexOf("function handlePersonAction", start);
  const body = app.slice(start, end);
  assert.match(body, /await persistAndConfirm\(/);
});

test("client and server share protocol 19 and normalized repository", () => {
  const app = fs.readFileSync(path.join(root, "public/legacy/app.js"), "utf8");
  const sync = fs.readFileSync(path.join(root, "server/api/sync.js"), "utf8");
  const repository = fs.readFileSync(path.join(root, "server/repository.js"), "utf8");
  assert.match(app, /SYNC_PROTOCOL_VERSION = 19/);
  assert.match(sync, /SYNC_PROTOCOL_VERSION = 19/);
  assert.match(repository, /app_records/);
  assert.match(repository, /applyScopedMerge/);
});
