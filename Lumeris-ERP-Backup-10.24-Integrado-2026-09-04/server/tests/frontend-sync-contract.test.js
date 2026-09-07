"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const appPath = path.resolve(__dirname, "../../public/legacy/app.js");
const source = fs.readFileSync(appPath, "utf8");

test("frontend posts protocol 10 to sync.patch", () => {
  assert.match(source, /const SYNC_PROTOCOL_VERSION = 10;/);
  assert.match(source, /action:\s*"sync\.patch"/);
  assert.match(source, /protocolVersion:\s*SYNC_PROTOCOL_VERSION/);
});

test("pushToSheets does not block before contacting the backend", () => {
  const start = source.indexOf("async function pushToSheets(options = {})");
  const end = source.indexOf("async function pushAtomicPatch", start);
  const fn = source.slice(start, end);
  assert.doesNotMatch(fn, /remoteProtocolVersion\s*<\s*SYNC_PROTOCOL_VERSION[\s\S]{0,240}backend_update_required/);
  assert.match(fn, /await pushAtomicPatch\(scopes, localState\)/);
});

test("frontend recovers persisted stock conflicts on the next load", () => {
  assert.match(source, /activeSyncConflict && String\(activeSyncConflict\.detail \|\| ""\)\.includes\("stockItems"\)/);
  assert.match(source, /pendingSyncScopes\.add\("estoque"\)/);
});

test("frontend includes sales targets in CRM synchronization", () => {
  assert.match(source, /crm:\s*\[[^\]]*"salesTargets"/);
});
