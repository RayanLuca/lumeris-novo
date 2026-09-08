"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const app = fs.readFileSync(path.resolve(__dirname, "../../public/legacy/app.js"), "utf8");

test("v10 does not restore a persisted blocking conflict", () => {
  assert.match(app, /conflitos de uma sessao\/build anterior nunca podem bloquear/);
  assert.match(app, /if \(embeddedSync\?\.conflict\) \{/);
  assert.match(app, /activeSyncConflict = null;/);
  assert.match(app, /syncConflictBlocked = false;/);
});

test("v10 reconciles record conflicts without freezing other modules", () => {
  assert.match(app, /async function reconcileRecordConflictsAutomatically/);
  assert.match(app, /operationsToKeep = localOperations\.filter/);
  assert.match(app, /Servidor mantido neste registro/);
  assert.doesNotMatch(app, /rebaseAfterRecordConflict\(/);
});

test("v10 checks server revision even while websocket is connected", () => {
  assert.match(app, /startRealtimeConsistencyHeartbeat/);
  assert.match(app, /consistencyHeartbeat: true/);
  assert.match(app, /}, 4000\);/);
});

test("v10 invalidates sync runtime from previous protocol", () => {
  assert.match(app, /SYNC_RUNTIME_VERSION_KEY/);
  assert.match(app, /previous !== SYNC_PROTOCOL_VERSION/);
  assert.match(app, /localStorage\.removeItem\(SYNC_BATCH_STORAGE_KEY\)/);
  assert.match(app, /localStorage\.removeItem\(SYNC_OUTBOX_STORAGE_KEY\)/);
});
