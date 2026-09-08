"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

process.env.STORAGE_MODE = "local";
process.env.LOCAL_DATA_FILE = path.join(os.tmpdir(), `lumeris-realtime-${process.pid}.json`);
try { fs.unlinkSync(process.env.LOCAL_DATA_FILE); } catch (_) {}

const syncHandler = require("../api/sync");

function call(method, body = {}, query = {}) {
  return new Promise((resolve, reject) => {
    let statusCode = 200;
    const headers = {};
    const res = {
      status(code) { statusCode = code; return this; },
      setHeader(k, v) { headers[k] = v; return this; },
      end(text) {
        try { resolve({ statusCode, headers, body: JSON.parse(text || "{}") }); }
        catch (error) { reject(error); }
      },
    };
    Promise.resolve(syncHandler({ method, body, query }, res)).catch(reject);
  });
}

test("base local inicializa e compartilha novo usuario entre navegadores", async () => {
  const initial = {
    users: [{ id: "master", name: "Administrador", username: "adm", active: true }],
    maintenance: { enabled: false },
    people: [],
  };
  const boot = await call("POST", {
    action: "sync.bootstrap", protocolVersion: 14, mutationId: "bootstrap-test", clientId: "browser-a", data: initial,
  });
  assert.equal(boot.body.ok, true);
  assert.equal(boot.body.revision, 1);

  const create = await call("POST", {
    action: "sync.patch", protocolVersion: 14, mutationId: "create-user-test", clientId: "browser-a",
    scopes: ["config"],
    operations: [{
      field: "users", type: "upsert", id: "user-2", baseExists: false, baseChecksum: "",
      value: { id: "user-2", name: "Usuario Teste", username: "teste", active: true },
    }],
  });
  assert.equal(create.body.ok, true);
  assert.equal(create.body.committed, true);
  assert.equal(create.body.revision, 2);

  const browserB = await call("GET", {}, {});
  assert.equal(browserB.body.ok, true);
  assert.equal(browserB.body.revision, 2);
  assert.equal(browserB.body.data.users.some((u) => u.username === "teste"), true);
});

test.after(() => { try { fs.unlinkSync(process.env.LOCAL_DATA_FILE); } catch (_) {} });
