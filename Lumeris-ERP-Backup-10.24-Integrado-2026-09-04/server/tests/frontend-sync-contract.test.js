"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const source = fs.readFileSync(path.resolve(__dirname, "../../public/legacy/app.js"), "utf8");

test("frontend envia protocolo 19 no sync.merge", () => {
  assert.match(source, /const SYNC_PROTOCOL_VERSION = 19;/);
  assert.match(source, /action: "sync\.merge"/);
  assert.match(source, /protocolVersion: SYNC_PROTOCOL_VERSION/);
});

test("pushToSheets grava direto no backend e nao depende do lote legado", () => {
  const start = source.indexOf("async function pushToSheets(options = {})");
  const end = source.indexOf("async function pushAtomicPatch", start);
  const fn = source.slice(start, end);
  assert.match(fn, /await fetchWithTimeout\(SHEETS_ENDPOINT/);
  assert.match(fn, /baseData/);
  assert.match(fn, /localData/);
  assert.doesNotMatch(fn, /await pushAtomicPatch\(/);
});
