"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const app = fs.readFileSync(path.resolve(__dirname, "../../public/legacy/app.js"), "utf8");
const repo = fs.readFileSync(path.resolve(__dirname, "../repository.js"), "utf8");

test("v14 nao restaura conflitos/lotes antigos do navegador", () => {
  assert.match(app, /function restorePendingSyncScopes\(\)/);
  assert.match(app, /localStorage\.removeItem\(SYNC_OUTBOX_STORAGE_KEY\)/);
  assert.match(app, /localStorage\.removeItem\(SYNC_BATCH_STORAGE_KEY\)/);
  assert.match(app, /activeSyncBatch = null/);
});

test("v14 mescla alteracoes por registro no servidor sem bloqueio global", () => {
  assert.match(repo, /async function applyScopedMerge/);
  assert.match(repo, /mergeRecordChanges\(currentItem, baseItem, localItem/);
  assert.match(repo, /for \(const \[id, localItem\] of localMap\)/);
  assert.doesNotMatch(repo, /syncConflictBlocked/);
});

test("v14 verifica revisao periodicamente mesmo com websocket", () => {
  assert.match(app, /startRealtimeConsistencyHeartbeat/);
  assert.match(app, /consistencyHeartbeat: true/);
  assert.match(app, /}, 4000\);/);
});
