"use strict";

const assert = require("node:assert/strict");
const {
 validStateSnapshot,
 removeRedundantLegacyStateCopies,
 migrateLegacyStateCopies,
 createIndexedDbValueStore,
 moveLocalStorageValueToAsyncStore,
} = require("../local-storage-safety");

class QuotaStorage {
 constructor(limit = Infinity, initial = {}) {
  this.limit = limit;
  this.values = new Map(Object.entries(initial));
 }

 getItem(key) {
  return this.values.has(key) ? this.values.get(key) : null;
 }

 setItem(key, value) {
  const next = new Map(this.values);
  next.set(String(key), String(value));
  const usage = [...next].reduce((total, [storedKey, storedValue]) => total + storedKey.length + storedValue.length, 0);
  if (usage > this.limit) {
   const error = new Error("QuotaExceededError");
   error.name = "QuotaExceededError";
   throw error;
  }
  this.values = next;
 }

 removeItem(key) {
  this.values.delete(String(key));
 }
}

const currentKey = "financeiro-lumeris-v3";
const legacyKeys = ["financeiro-lumeris-v2", "financeiro-lumeris-v1"];
const currentSnapshot = JSON.stringify({ people: [{ id: "current" }] });
const legacySnapshot = JSON.stringify({ people: [{ id: "legacy" }] });

assert.equal(validStateSnapshot(currentSnapshot), true);
assert.equal(validStateSnapshot("{inválido"), false);

const redundant = new QuotaStorage(Infinity, {
 [currentKey]: currentSnapshot,
 [legacyKeys[0]]: legacySnapshot,
 [legacyKeys[1]]: legacySnapshot,
 "financeiro-lumeris-sync-batch-v1": JSON.stringify({ mutationId: "pending", operations: [{ id: "1" }] }),
});
const cleanup = removeRedundantLegacyStateCopies(redundant, { currentKey, legacyKeys });
assert.deepEqual(cleanup.removed.sort(), legacyKeys.slice().sort());
assert.equal(redundant.getItem(currentKey), currentSnapshot);
assert.ok(redundant.getItem("financeiro-lumeris-sync-batch-v1"), "o lote pendente não pode ser removido");

const quota = currentKey.length + legacySnapshot.length + 10;
const migration = new QuotaStorage(quota, { [legacyKeys[0]]: legacySnapshot });
const migrationResult = migrateLegacyStateCopies(migration, { currentKey, legacyKeys });
assert.equal(migrationResult.migrated, true);
assert.equal(migration.getItem(currentKey), legacySnapshot);
assert.equal(migration.getItem(legacyKeys[0]), null);

const invalidCurrent = new QuotaStorage(Infinity, {
 [currentKey]: "{corrompido",
 [legacyKeys[0]]: legacySnapshot,
});
assert.equal(migrateLegacyStateCopies(invalidCurrent, { currentKey, legacyKeys }).migrated, true);
assert.equal(invalidCurrent.getItem(currentKey), legacySnapshot);

const noValidCopy = new QuotaStorage(Infinity, { [legacyKeys[0]]: "inválido" });
assert.equal(migrateLegacyStateCopies(noValidCopy, { currentKey, legacyKeys }).migrated, false);
assert.equal(noValidCopy.getItem(legacyKeys[0]), "inválido", "uma cópia sem substituta não deve ser apagada");

(async () => {
 const source = new QuotaStorage(Infinity, {
  "financeiro-lumeris-sync-base-v2": legacySnapshot,
  "financeiro-lumeris-sync-batch-v1": JSON.stringify({ mutationId: "pending" }),
 });
 const largeValues = new Map();
 const asyncStore = {
  getItem: async (key) => largeValues.get(key) ?? null,
  setItem: async (key, value) => { largeValues.set(key, value); },
  removeItem: async (key) => { largeValues.delete(key); },
 };
 const largeMigration = await moveLocalStorageValueToAsyncStore(
  source,
  asyncStore,
  "financeiro-lumeris-sync-base-v2",
 );
 assert.equal(largeMigration.migrated, true);
 assert.equal(source.getItem("financeiro-lumeris-sync-base-v2"), null);
 assert.equal(await asyncStore.getItem("financeiro-lumeris-sync-base-v2"), legacySnapshot);
 assert.ok(source.getItem("financeiro-lumeris-sync-batch-v1"), "a migração ampla preserva o lote pendente");

 const protectedSource = new QuotaStorage(Infinity, {
  "financeiro-lumeris-sync-base-v2": legacySnapshot,
 });
 await assert.rejects(() => moveLocalStorageValueToAsyncStore(
  protectedSource,
  { setItem: async () => { throw new Error("falha simulada"); }, getItem: async () => null },
  "financeiro-lumeris-sync-base-v2",
 ));
 assert.equal(
  protectedSource.getItem("financeiro-lumeris-sync-base-v2"),
  legacySnapshot,
  "a origem deve permanecer quando o armazenamento amplo falha",
 );

 const unavailableStore = createIndexedDbValueStore(null);
 await assert.rejects(() => unavailableStore.getItem("teste"), /IndexedDB indisponível/);

 console.log("localStorageSafety: migração, cota, IndexedDB e lote pendente validados");
})().catch((error) => {
 console.error(error);
 process.exitCode = 1;
});
