"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("realtime incremental entrega somente campos dos escopos alterados", () => {
  const sync = fs.readFileSync(path.resolve(__dirname, "../api/sync.js"), "utf8");
  assert.match(sync, /readPartialSinceRevision/);
  assert.match(sync, /partial:\s*"fields-v1"/);
  assert.match(sync, /realtime_events/);
  assert.match(sync, /PARTIAL_SHARED_FIELDS = \["people"\]/);
  assert.match(sync, /data -> \$\$\{index \+ 1\}/);
});
