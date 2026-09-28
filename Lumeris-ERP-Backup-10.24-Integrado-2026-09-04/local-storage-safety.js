"use strict";

(function exposeLocalStorageSafety(root, factory) {
 const api = factory();
 if (typeof module === "object" && module.exports) module.exports = api;
 if (root) root.LumerisLocalStorageSafety = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function createLocalStorageSafetyApi() {
 function validStateSnapshot(raw) {
  if (!raw) return false;
  try {
   const parsed = JSON.parse(raw);
   return Boolean(parsed && typeof parsed === "object" && !Array.isArray(parsed));
  } catch {
   return false;
  }
 }

 function removeKeys(storage, keys) {
  const removed = [];
  keys.forEach((key) => {
   try {
    if (storage.getItem(key) === null) return;
    storage.removeItem(key);
    removed.push(key);
   } catch {
    // O navegador pode bloquear armazenamento por política de privacidade.
   }
  });
  return removed;
 }

 function removeRedundantLegacyStateCopies(storage, options = {}) {
  const currentKey = String(options.currentKey || "");
  const legacyKeys = Array.isArray(options.legacyKeys) ? options.legacyKeys.filter(Boolean) : [];
  if (!storage || !currentKey || !legacyKeys.length) return { removed: [], currentValid: false };
  try {
   const currentValid = validStateSnapshot(storage.getItem(currentKey));
   return {
    currentValid,
    removed: currentValid ? removeKeys(storage, legacyKeys) : [],
   };
  } catch {
   return { removed: [], currentValid: false };
  }
 }

 function migrateLegacyStateCopies(storage, options = {}) {
  const currentKey = String(options.currentKey || "");
  const legacyKeys = Array.isArray(options.legacyKeys) ? options.legacyKeys.filter(Boolean) : [];
  if (!storage || !currentKey || !legacyKeys.length) return { migrated: false, removed: [], restored: false };

  try {
   const currentRaw = storage.getItem(currentKey);
   if (validStateSnapshot(currentRaw)) {
    return { migrated: false, removed: removeKeys(storage, legacyKeys), restored: false };
   }

   const candidate = legacyKeys
    .map((key) => ({ key, raw: storage.getItem(key) }))
    .find((item) => validStateSnapshot(item.raw));
   if (!candidate) return { migrated: false, removed: [], restored: false };

   // A cópia escolhida permanece em memória durante estas operações síncronas.
   // Assim a cota pode ser liberada antes da nova chave ser escrita.
   const removed = removeKeys(storage, [currentKey, ...legacyKeys]);
   try {
    storage.setItem(currentKey, candidate.raw);
    return { migrated: true, removed, restored: false, sourceKey: candidate.key };
   } catch (error) {
    try {
     storage.setItem(candidate.key, candidate.raw);
     return { migrated: false, removed, restored: true, sourceKey: candidate.key, error };
    } catch (restoreError) {
     return { migrated: false, removed, restored: false, sourceKey: candidate.key, error, restoreError };
    }
   }
  } catch (error) {
   return { migrated: false, removed: [], restored: false, error };
  }
 }

 function createIndexedDbValueStore(indexedDb, options = {}) {
  const databaseName = String(options.databaseName || "financeiro-lumeris-local-v1");
  const storeName = String(options.storeName || "large-values");
  let databasePromise = null;

  function openDatabase() {
   if (!indexedDb || typeof indexedDb.open !== "function") {
    return Promise.reject(new Error("IndexedDB indisponível neste navegador"));
   }
   if (databasePromise) return databasePromise;
   databasePromise = new Promise((resolve, reject) => {
    const request = indexedDb.open(databaseName, 1);
    request.onupgradeneeded = () => {
     const database = request.result;
     if (!database.objectStoreNames.contains(storeName)) database.createObjectStore(storeName);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Falha ao abrir IndexedDB"));
    request.onblocked = () => reject(new Error("Abertura do IndexedDB bloqueada por outra aba"));
   }).catch((error) => {
    databasePromise = null;
    throw error;
   });
   return databasePromise;
  }

  async function getItem(key) {
   const database = await openDatabase();
   return new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName, "readonly");
    const request = transaction.objectStore(storeName).get(String(key));
    request.onsuccess = () => resolve(request.result ?? null);
    request.onerror = () => reject(request.error || transaction.error || new Error("Falha ao ler IndexedDB"));
    transaction.onabort = () => reject(transaction.error || new Error("Leitura do IndexedDB cancelada"));
   });
  }

  async function setItem(key, value) {
   const database = await openDatabase();
   return new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName, "readwrite");
    transaction.objectStore(storeName).put(value, String(key));
    transaction.oncomplete = () => resolve(true);
    transaction.onerror = () => reject(transaction.error || new Error("Falha ao gravar IndexedDB"));
    transaction.onabort = () => reject(transaction.error || new Error("Gravação do IndexedDB cancelada"));
   });
  }

  async function removeItem(key) {
   const database = await openDatabase();
   return new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName, "readwrite");
    transaction.objectStore(storeName).delete(String(key));
    transaction.oncomplete = () => resolve(true);
    transaction.onerror = () => reject(transaction.error || new Error("Falha ao remover item do IndexedDB"));
    transaction.onabort = () => reject(transaction.error || new Error("Remoção do IndexedDB cancelada"));
   });
  }

  return { getItem, setItem, removeItem };
 }

 async function moveLocalStorageValueToAsyncStore(storage, asyncStore, key) {
  const storageKey = String(key || "");
  if (!storage || !asyncStore || !storageKey) return { migrated: false, removed: false };
  const raw = storage.getItem(storageKey);
  if (raw === null) return { migrated: false, removed: false };
  await asyncStore.setItem(storageKey, raw);
  const confirmed = await asyncStore.getItem(storageKey);
  if (confirmed !== raw) throw new Error("A cópia no IndexedDB não pôde ser confirmada");
  storage.removeItem(storageKey);
  return { migrated: true, removed: storage.getItem(storageKey) === null };
 }

 return {
  validStateSnapshot,
  removeRedundantLegacyStateCopies,
  migrateLegacyStateCopies,
  createIndexedDbValueStore,
  moveLocalStorageValueToAsyncStore,
 };
});
