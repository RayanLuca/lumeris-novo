"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const root = path.resolve(__dirname, "../..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("realtime empresarial usa Postgres LISTEN/NOTIFY com evento transacional duravel", () => {
  const bus = read("server/enterprise/realtime-bus.js");
  const sync = read("server/api/sync.js");
  const db = read("server/api/_lib/db.js");
  assert.match(bus, /pg_notify/);
  assert.match(bus, /listen \$\{CHANNEL\}/);
  assert.match(bus, /insert into realtime_events/);
  assert.match(sync, /publishRealtimeEvent\(client/);
  assert.match(db, /create table if not exists realtime_events/);
});

test("frontend critico nao fica preso em cache antigo apos deploy", () => {
  const server = read("server/index.js");
  assert.match(server, /no-store, no-cache, must-revalidate/);
  assert.match(server, /realtimeBus: realtimeBus\.state\(\)/);
});
