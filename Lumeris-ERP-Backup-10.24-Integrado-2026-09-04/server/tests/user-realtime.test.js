"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const engine = require("../api/_lib/syncEngine");

test("novo usuario no escopo config e aplicado ao estado compartilhado", () => {
  const stored = {
    revision: 10,
    version: "10:test",
    updatedAt: "2026-08-27T17:00:00.000Z",
    data: { users: [], maintenance: { enabled: false } },
  };
  const user = {
    id: "user-1",
    name: "Teste",
    username: "teste",
    passwordHash: "hash",
    salt: "salt",
    role: "usuario",
    sectors: ["crm"],
    active: true,
  };
  const body = {
    protocolVersion: engine.SYNC_PROTOCOL_VERSION,
    mutationId: "user-create-1",
    scopes: ["config"],
    actorUsername: "adm",
    operations: [{
      field: "users",
      type: "upsert",
      id: user.id,
      value: user,
      baseExists: false,
      baseChecksum: "",
    }],
  };
  const result = engine.computeSyncPatch(body, stored);
  assert.equal(result.ok, true);
  assert.deepEqual(result.nextData.users, [user]);
});

test("frontend confirma usuario no servidor antes de exibir sucesso", () => {
  const source = fs.readFileSync(path.resolve(__dirname, "../../public/legacy/app.js"), "utf8");
  const saveBlock = source.slice(source.indexOf("async function saveUser(event)"), source.indexOf("async function deleteUser", source.indexOf("async function saveUser(event)")));
  assert.match(saveBlock, /await persistUserUpsertImmediately\(data\)/);
  assert.match(saveBlock, /Usuário salvo e sincronizado/);
  assert.match(saveBlock, /state\.users = previousUsers/);
});

test("login valida no backend e usa sessao HttpOnly antes de carregar o estado", () => {
  const source = fs.readFileSync(path.resolve(__dirname, "../../public/legacy/app.js"), "utf8");
  const loginIndex = source.indexOf('fetch("/api/auth/login"');
  const markerIndex = source.indexOf("storeAccessToken();", loginIndex);
  const syncIndex = source.indexOf("await initRemoteSync();", markerIndex);
  assert.ok(loginIndex >= 0, "credenciais devem ser validadas no backend");
  assert.ok(markerIndex > loginIndex, "a sessao so deve ser marcada depois da resposta do backend");
  assert.ok(syncIndex > markerIndex, "estado remoto deve ser carregado somente depois da autenticacao");
  assert.doesNotMatch(source, /Authorization[^\n]*Bearer/);
});
