const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");

test("estoque e projetos recebem materialRequests no escopo de sincronizacao", () => {
  const stateStore = fs.readFileSync(path.join(root, "server/core/state-store.js"), "utf8");
  const legacy = fs.readFileSync(path.join(root, "public/legacy/app.js"), "utf8");
  assert.match(stateStore, /estoque:\s*\[[^\]]*materialRequests/);
  assert.match(stateStore, /projetos:\s*\[[^\]]*materialRequests/);
  assert.match(legacy, /estoque:\s*\[[^\]]*materialRequests/);
  assert.match(legacy, /projetos:\s*\[[^\]]*materialRequests/);
});

test("fila do estoque consulta endpoint autoritativo e possui estado de erro visivel", () => {
  const app = fs.readFileSync(path.join(root, "public/legacy/app.js"), "utf8");
  const server = fs.readFileSync(path.join(root, "server/index.js"), "utf8");
  assert.match(app, /fetchWithTimeout\("\/api\/material-requests\?_="/);
  assert.match(app, /data-refresh-material-requests/);
  assert.match(server, /app\.get\("\/api\/material-requests"/);
  assert.match(server, /store\.getStateForActor\(fields,String\(req\.auth\?\.sub\|\|""\),false,db\(\),String\(req\.auth\?\.role\|\|""\)\)/);
});
