"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const engine = require("../api/_lib/syncEngine");

test("backend and frontend contract use protocol 10", () => {
  assert.equal(engine.SYNC_PROTOCOL_VERSION, 10);
});

test("sync.patch with current protocol is accepted by the engine", () => {
  const stored = {
    revision: 1,
    version: "1:test",
    updatedAt: "2026-08-27T12:00:00.000Z",
    data: { maintenance: { enabled: false }, users: [] },
  };
  const body = {
    protocolVersion: 10,
    mutationId: "test-mutation",
    scopes: ["config"],
    actorUsername: "adm",
    operations: [{
      field: "users",
      type: "replace",
      value: [{ id: "1", username: "adm" }],
      baseChecksum: engine.syncChecksum([]),
    }],
  };
  const result = engine.computeSyncPatch(body, stored);
  assert.equal(result.ok, true);
  assert.equal(result.protocolVersion, 10);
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
  assert.equal(result.protocolVersion, 10);
});

test("all frontend configuration fields are accepted by the shared sync engine", () => {
  const stored = {
    revision: 1,
    version: "1:test",
    updatedAt: "2026-08-27T12:00:00.000Z",
    data: {
      proposalPricingConfig: { generationFactor: 100 },
      salesTargets: [],
    },
  };
  const result = engine.computeSyncPatch({
    protocolVersion: 10,
    mutationId: "all-config-fields",
    scopes: ["config", "crm"],
    operations: [
      {
        field: "proposalPricingConfig",
        type: "replace",
        value: { generationFactor: 110 },
        baseChecksum: engine.syncChecksum(stored.data.proposalPricingConfig),
      },
      {
        field: "salesTargets",
        type: "upsert",
        id: "target-1",
        value: { id: "target-1", amount: 1000 },
        baseExists: false,
        baseChecksum: "",
      },
    ],
  }, stored);
  assert.equal(result.ok, true);
  assert.equal(result.nextData.proposalPricingConfig.generationFactor, 110);
  assert.deepEqual(result.nextData.salesTargets, [{ id: "target-1", amount: 1000 }]);
});
