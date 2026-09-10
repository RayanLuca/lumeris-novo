"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const engine = require("../api/_lib/syncEngine");

test("backend and frontend contract use protocol 20", () => {
  assert.equal(engine.SYNC_PROTOCOL_VERSION, 20);
});

test("sync.patch with current protocol is accepted by the engine", () => {
  const stored = {
    revision: 1,
    version: "1:test",
    updatedAt: "2026-08-27T12:00:00.000Z",
    data: { maintenance: { enabled: false }, users: [] },
  };
  const body = {
    protocolVersion: 20,
    mutationId: "test-mutation",
    scopes: ["config"],
    actorUsername: "adm",
    actorRole: "administrador",
    operations: [{
      field: "users",
      type: "replace",
      value: [{ id: "1", username: "adm" }],
      baseChecksum: engine.syncChecksum([]),
    }],
  };
  const result = engine.computeSyncPatch(body, stored);
  assert.equal(result.ok, true);
  assert.equal(result.protocolVersion, 20);
});

test("administrators other than adm can save while maintenance is active", () => {
  const result = engine.computeSyncPatch({
    protocolVersion: 20,
    mutationId: "admin-maintenance-mutation",
    scopes: ["config"],
    actorUsername: "supervisor-admin",
    actorRole: "administrador",
    operations: [],
  }, {
    revision: 1,
    version: "1:test",
    updatedAt: "2026-08-27T12:00:00.000Z",
    data: { maintenance: { enabled: true } },
  });
  assert.equal(result.ok, true);
});

test("old clients are rejected by the server, not by a guessed browser value", () => {
  const result = engine.computeSyncPatch({
    protocolVersion: 9,
    mutationId: "old-client",
    scopes: ["config"],
    operations: [],
  }, { revision: 0, version: "0:", updatedAt: "", data: {} });
  assert.equal(result.ok, false);
  assert.equal(result.error, "client_update_required");
  assert.equal(result.protocolVersion, 20);
});
