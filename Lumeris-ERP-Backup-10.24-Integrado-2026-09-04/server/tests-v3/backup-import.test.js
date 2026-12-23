"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const store = require("../core/state-store");

const root = path.resolve(__dirname, "../..");

test("importacao de backup prepara todos os campos e separa CRM por usuario", () => {
  const payload = {
    users: [
      { id: "adm", name: "Administrador", username: "adm", role: "administrador" },
      { id: "u2", name: "Vendedor", username: "vendedor", role: "usuario" },
    ],
    people: [{ id: "p1" }],
    salesTargets: [{ id: "target-1", period: "2026-09", amount: 1000 }],
    sellers: [{ id: "seller-1", name: "Vendedor" }],
    materialRequests: [{ id: "mr-1", projectId: "p1" }],
    projectSectorStatuses: [{ id: "ps-1", projectId: "p1" }],
    opportunities: [{ id: "op-1", ownerUserId: "u2" }],
    interactions: [{ id: "int-1", opportunityId: "op-1" }],
    tasks: [{ id: "task-1", opportunityId: "op-1" }],
    crmUnits: [{ id: "unit-1" }],
    crmPipelines: [{ id: "pipe-1" }],
    opportunityStages: [{ id: "stage-1" }],
  };
  const prepared = store.prepareImportedPhysicalState(payload, {
    users: [{ id: "adm", passwordHash: "hash", salt: "salt" }],
    obsoleteField: [{ id: "old" }],
  });
  assert.equal(prepared.fields.get("users")[0].passwordHash, "hash");
  assert.equal(prepared.fields.get("salesTargets").length, 1);
  assert.equal(prepared.fields.get("sellers").length, 1);
  assert.equal(prepared.fields.get("materialRequests").length, 1);
  assert.equal(prepared.fields.get("projectSectorStatuses").length, 1);
  assert.equal(prepared.fields.get("crm_user:u2:opportunities")[0].id, "op-1");
  assert.equal(prepared.fields.get("crm_user:u2:interactions")[0].id, "int-1");
  assert.equal(prepared.fields.get("crm_user:u2:tasks")[0].id, "task-1");
  assert.equal(prepared.fields.get("crm_user:u2:crmUnits").length, 1);
  assert.equal(prepared.fields.has("obsoleteField"), false);
});

test("importacao de backup usa endpoint administrativo dedicado e nao o PATCH por operacao", () => {
  const server = fs.readFileSync(path.join(root, "server/index.js"), "utf8");
  const client = fs.readFileSync(path.join(root, "public/legacy/app.js"), "utf8");
  assert.match(server, /app\.post\("\/api\/admin\/import-backup"/);
  assert.match(server, /store\.importFullBackup\(payload/);
  assert.match(client, /fetchWithTimeout\("\/api\/admin\/import-backup"/);
  const start = client.indexOf("async function importBackup(event) {");
  const end = client.indexOf("\nfunction exportCsv(type) {", start);
  const block = client.slice(start, end);
  assert.doesNotMatch(block, /persistAndConfirm\("all"\)/);
  assert.match(block, /Object\.keys\(state\)\.forEach\(\(key\) => delete state\[key\]\)/);
});

test("restauracao completa vai compactada, porque aberta passa do limite de envio da Vercel", () => {
  const zlib = require("node:zlib");
  const { descompactar } = require("../v2/juntar");
  const arquivo = { data: { users: [{ id: "adm", name: "João" }] }, lumerisV2: { versao: 1, tabelas: {} } };
  assert.deepEqual(descompactar(zlib.gzipSync(JSON.stringify(arquivo)).toString("base64")), arquivo);
  for (const ruim of ["xxxx", "", zlib.gzipSync("[1]").toString("base64")]) assert.throws(() => descompactar(ruim), /abrir o arquivo/);
  const client = fs.readFileSync(path.join(root, "public/legacy/app.js"), "utf8");
  const envio = client.slice(client.indexOf('fetchWithTimeout("/api/admin/import-backup"'));
  assert.match(envio.slice(0, 500), /syncClientId\(\),\s+gz,\s+\}\),/);
});
