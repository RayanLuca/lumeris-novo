"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const root = path.resolve(__dirname, "../..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("build legado usa fingerprint automatico e Vercel cacheia /legacy versionado", () => {
  const app = read("src/App.jsx");
  const vite = read("vite.config.js");
  const vercel = JSON.parse(read("vercel.json"));
  assert.match(app, /__LUMERIS_LEGACY_BUILD__/);
  assert.match(vite, /legacyBuildFingerprint/);
  const legacyHeader = vercel.headers.find((row) => row.source === "/legacy/(.*)");
  assert.ok(legacyHeader);
  // URL leva ?v=<fingerprint do conteudo>: cache longo e seguro e evita
  // baixar 1,58 MB de app.js a cada abertura com 20 usuarios.
  assert.match(legacyHeader.headers[0].value, /immutable/);
});

test("detalhe do projeto sempre consulta snapshot autoritativo sem knownRevision", () => {
  const client = read("public/legacy/app.js");
  const server = read("server/index.js");
  assert.doesNotMatch(client, /knownRevision.*projectOverviewAuthoritativeRevision/);
  assert.match(client, /credentials:\"same-origin\"/);
  assert.match(server, /detalhe do projeto e pequeno e precisa priorizar consistencia/);
});
