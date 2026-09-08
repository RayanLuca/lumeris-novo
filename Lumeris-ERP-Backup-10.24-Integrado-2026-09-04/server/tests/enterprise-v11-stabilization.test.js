"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const app = fs.readFileSync(path.join(root, "public/legacy/app.js"), "utf8");
const server = fs.readFileSync(path.join(root, "server/index.js"), "utf8");
const engine = fs.readFileSync(path.join(root, "server/api/_lib/syncEngine.js"), "utf8");
const sidebar = fs.readFileSync(path.join(root, "src/components/layout/Sidebar.jsx"), "utf8");

test("v11 autentica todas as chamadas same-origin do motor de sincronizacao", () => {
  assert.match(app, /headers\.set\("Authorization", `Bearer \$\{token\}`\)/);
  assert.match(app, /requestUrl\.pathname\.startsWith\("\/api\/"\)/);
  assert.match(server, /app\.use\("\/api", auth\.authenticate\)/);
});

test("v11 reconcilia salto de revisao apos commit concorrente", () => {
  assert.match(app, /revisionBeforePush/);
  assert.match(app, /Number\(result\.revision \|\| 0\) > revisionBeforePush \+ 1/);
  assert.match(app, /latestAfterConcurrentCommit = await fetchRemoteState\(\)/);
});

test("v11 nao depende de localStorage para identidade de sincronizacao", () => {
  assert.match(app, /let memorySyncClientId = ""/);
  assert.match(app, /memorySyncClientId = crypto\.randomUUID\(\)/);
});

test("frontend, backend e socket anunciam o mesmo protocolo 16", () => {
  assert.match(app, /SYNC_PROTOCOL_VERSION = 16/);
  assert.match(engine, /SYNC_PROTOCOL_VERSION = 16/);
  assert.match(server, /protocolVersion: syncEngine\.SYNC_PROTOCOL_VERSION/);
});

test("build visivel identifica inequivocamente a versao 11", () => {
  assert.match(sidebar, /Enterprise Stable v11\.0/);
});
