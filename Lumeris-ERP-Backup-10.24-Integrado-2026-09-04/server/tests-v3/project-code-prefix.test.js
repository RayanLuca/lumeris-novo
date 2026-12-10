"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("código de oportunidade usa LMN, LE ou LSS como prefixo", () => {
  const root = path.resolve(__dirname, "../..");
  const app = fs.readFileSync(path.join(root, "public/legacy/app.js"), "utf8");
  const store = fs.readFileSync(path.join(root, "server/core/state-store.js"), "utf8");
  const overlay = fs.readFileSync(path.join(root, "src/components/overlays/LegacyOverlays.jsx"), "utf8");

  assert.match(app, /return `\$\{type\}-1-\$\{String\(state\.opportunities\.length \+ 1\)/);
  assert.match(app, /allocateNextProposalNumber\(initialProposalType\)/);
  assert.match(app, /rePrefixProjectNumber/);
  assert.match(store, /const prefix=typeMap/);
  assert.match(store, /const number = `\$\{prefix\}-1-\$\{String\(next\)/);
  assert.match(store, /const proposalCode = number/);
  assert.match(overlay, /LE-1-0001-10-26/);
  assert.doesNotMatch(overlay, /OP-/);
});
