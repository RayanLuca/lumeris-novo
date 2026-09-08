"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "../..");

test("remote refresh preserves pending creates from the in-memory state/outbox", () => {
  const app = fs.readFileSync(path.join(root, "public/legacy/app.js"), "utf8");
  assert.match(app, /function pendingOperationsForRemoteRefresh\(/);
  assert.match(app, /batch\?\.operations\?\.length/);
  assert.match(app, /buildSyncOperations\(initStartState, currentLocalState, scopes\)/);
  const initStart = app.indexOf("async function initRemoteSync");
  const initEnd = app.indexOf("function normalizeRemoteSyncMetadata", initStart);
  const init = app.slice(initStart, initEnd);
  assert.doesNotMatch(init, /const localState = loadState\(\)/);
});

test("people creation waits for cloud acknowledgement", () => {
  const app = fs.readFileSync(path.join(root, "public/legacy/app.js"), "utf8");
  const start = app.indexOf("async function savePerson");
  const end = app.indexOf("function handlePersonAction", start);
  const body = app.slice(start, end);
  assert.match(body, /await persistAndConfirm\(/);
  assert.match(body, /confirmado na nuvem/);
});

test("client and server share protocol 16 and complete sync scope maps", () => {
  const app = fs.readFileSync(path.join(root, "public/legacy/app.js"), "utf8");
  const engine = fs.readFileSync(path.join(root, "server/api/_lib/syncEngine.js"), "utf8");
  const sync = fs.readFileSync(path.join(root, "server/api/sync.js"), "utf8");
  assert.match(app, /SYNC_PROTOCOL_VERSION = 16/);
  assert.match(engine, /SYNC_PROTOCOL_VERSION = 16/);
  assert.match(engine, /salesTargets/);
  assert.match(engine, /proposalPricingConfig/);
  assert.match(sync, /salesTargets/);
  assert.match(sync, /proposalPricingConfig/);
});
