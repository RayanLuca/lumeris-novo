"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");

test("stock receipt commits inventory movement atomically and is idempotent", async () => {
  const fields = new Map([
    ["stockItems", [{ id: "item-1", quantity: 10, averageCost: 5, active: true }]],
    ["stockMovements", []],
  ]);
  const mutations = new Set();
  let revision = 4;
  const updatedAt = () => new Date("2026-12-07T12:00:00.000Z");
  const client = {
    async query(sql, values = []) {
      if (sql.includes("select revision,updated_at")) {
        return { rows: [{ revision, updated_at: updatedAt() }], rowCount: 1 };
      }
      if (sql.includes("select revision from test.app_meta")) {
        return { rows: [{ revision }], rowCount: 1 };
      }
      if (sql.includes("select revision from test.app_mutations")) {
        const found = mutations.has(values[0]);
        return { rows: found ? [{ revision }] : [], rowCount: found ? 1 : 0 };
      }
      if (sql.includes("select data from test.app_state_fields")) {
        const value = fields.get(values[0]);
        return { rows: value === undefined ? [] : [{ data: structuredClone(value) }], rowCount: value === undefined ? 0 : 1 };
      }
      if (sql.includes("insert into test.app_state_fields")) {
        fields.set(values[0], JSON.parse(values[1]));
        revision = Number(values[2]);
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes("update test.app_meta")) {
        revision = Number(values[0]);
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes("insert into test.app_mutations")) {
        mutations.add(values[0]);
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    },
  };
  const databasePath = require.resolve("../core/database");
  const notificationsPath = require.resolve("../enterprise/notifications");
  const storePath = require.resolve("../core/state-store");
  require.cache[databasePath] = {
    id: databasePath,
    filename: databasePath,
    loaded: true,
    exports: {
      db: () => client,
      migrate: async () => true,
      transaction: async (run) => run(client),
      T: {
        meta: "test.app_meta",
        fields: "test.app_state_fields",
        mutations: "test.app_mutations",
        changes: "test.app_field_changes",
        backups: "test.app_backups",
      },
      DB_SCHEMA: "test",
    },
  };
  require.cache[notificationsPath] = {
    id: notificationsPath,
    filename: notificationsPath,
    loaded: true,
    exports: { insertNotifications: async () => {}, diffActivityChanges: () => [] },
  };
  delete require.cache[storePath];
  const store = require(storePath);

  const payload = {
    mutationId: "receipt-1",
    date: "2026-12-07",
    batchId: "batch-1",
    supplierId: "supplier-1",
    invoiceId: "invoice-1",
    invoiceNumber: "NF-123",
    transactionId: "payable-1",
    projectId: "project-1",
    items: [
      { itemId: "item-1", quantity: 2, unitCost: 10 },
      { itemId: "item-1", quantity: 1, unitCost: 20 },
    ],
  };
  const first = await store.recordStockEntry(payload, { actorId: "user-1" });
  assert.equal(first.ok, true);
  assert.equal(first.data.stockItems[0].quantity, 13);
  assert.equal(first.data.stockItems[0].averageCost, 6.92);
  assert.equal(first.data.stockItems[0].lastPurchaseCost, 20);
  assert.equal(first.data.stockMovements.length, 2);
  assert.ok(first.data.stockMovements.every((movement) => movement.batchId === "batch-1"));
  assert.ok(first.data.stockMovements.every((movement) => movement.transactionId === "payable-1"));

  const duplicate = await store.recordStockEntry(payload, { actorId: "user-1" });
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.data.stockItems[0].quantity, 13);
  assert.equal(duplicate.data.stockMovements.length, 2);

  await assert.rejects(
    store.recordStockEntry({ date: "2026-02-30", items: [{ itemId: "item-1", quantity: 1, unitCost: 1 }] }),
    (error) => error.code === "invalid_stock_movement_date",
  );

  delete require.cache[storePath];
  delete require.cache[databasePath];
  delete require.cache[notificationsPath];

  const server = fs.readFileSync(path.join(root, "server/index.js"), "utf8");
  const legacy = fs.readFileSync(path.join(root, "public/legacy/app.js"), "utf8");
  assert.match(server, /app\.post\("\/api\/stock\/entry"[\s\S]*?store\.recordStockEntry/);
  assert.match(legacy, /commitWorkflowApi\("\/api\/stock\/entry"/);
  assert.match(legacy, /stockEntryFingerprint/);
  assert.match(legacy, /stockEntryMutationId/);
});
