"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "../..");

test("realtime global possui broadcast, heartbeat, reconexao e retomada de aba", () => {
  const server = fs.readFileSync(path.join(root, "server/index.js"), "utf8");
  const app = fs.readFileSync(path.join(root, "src/App.jsx"), "utf8");
  const legacy = fs.readFileSync(path.join(root, "public/legacy/app.js"), "utf8");
  assert.match(server, /io\.emit\("state:changed"/);
  assert.match(server, /io\.emit\("state:heartbeat"/);
  assert.match(server, /REALTIME_HEARTBEAT_MS/);
  assert.match(server, /publishRealtimeNotification/);
  assert.match(server, /listen lumeris_realtime/);
  assert.match(server, /Cache-Control.*no-store/);
  assert.match(app, /socket\.on\('state:heartbeat'/);
  assert.match(app, /socket\.on\('realtime:ready'/);
  assert.match(app, /io\(\{autoConnect:false/);
  assert.match(app, /if \(sessionStorage\.getItem\('lumeris-access-token'\)\) socket\.connect\(\)/);
  assert.match(legacy, /realtimeRefreshQueued/);
  assert.match(legacy, /lumeris:realtime-ready/);
  assert.match(legacy, /visibilitychange/);
  assert.match(legacy, /window\.addEventListener\("online"/);
});
