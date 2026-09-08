"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const app = fs.readFileSync(path.resolve(__dirname, "../../public/legacy/app.js"), "utf8");
const react = fs.readFileSync(path.resolve(__dirname, "../../src/App.jsx"), "utf8");

test("estado completo nao e duplicado no localStorage e quota nao bloqueia realtime", () => {
  const saveStart = app.indexOf("function saveLocalState()");
  const saveEnd = app.indexOf("function loadSyncBatch()", saveStart);
  const saveFn = app.slice(saveStart, saveEnd);
  assert.match(saveFn, /compactLocalBootstrapState/);
  assert.doesNotMatch(saveFn, /JSON\.stringify\(payload\)[\s\S]{0,80}throw/);

  const baseStart = app.indexOf("function storeSyncBase");
  const baseEnd = app.indexOf("function loadStoredSyncBaseMetadata", baseStart);
  const baseFn = app.slice(baseStart, baseEnd);
  assert.match(baseFn, /removeItem\(SYNC_BASE_STORAGE_KEY\)/);
  assert.match(baseFn, /return null/);

  assert.match(app, /snapshotPendingOperations/);
  assert.match(app, /const inMemoryBase = remoteSyncBaseState/);
  assert.match(app, /server-authoritative-v11/);
  assert.match(react, /11\.0\.0-enterprise-stable/);
});
