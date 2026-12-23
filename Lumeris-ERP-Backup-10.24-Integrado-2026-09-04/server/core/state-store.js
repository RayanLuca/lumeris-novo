"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { db, migrate, transaction, T, DB_SCHEMA } = require("./database");
const { insertNotifications, diffActivityChanges } = require("../enterprise/notifications");

const PROTOCOL_VERSION = 24;
let clientCodeMigrationPromise = null;
let projectCustomerMigrationPromise = null;
const CRM_PRIVATE_FIELDS = new Set(["crmUnits","crmPipelines","opportunityStages","opportunities","opportunityHistory","interactions","tasks"]);
const CRM_ADMIN_AGGREGATE_FIELDS = new Set(["opportunities"]);
const SCOPE_FIELDS = {
  crm: [...CRM_PRIVATE_FIELDS,"salesRankingEntries","people"],
  vendas: ["sales","salesRankingEntries","salesTargets","sellers"],
  financeiro: ["transactions","bankAccounts","bankMovements","bankApiConfigs","invoices","people","projectMaterialChecklists"],
  protocolo: ["protocols","protocolHistory","utilityCompanies","protocolActivityTypes","people"],
  estoque: ["stockItems","stockMovements","stockLocations","stockBaselineVersion","stockManualImportAt","stockManualImportSource","stockCatalogMigrationVersion","projectMaterialChecklists","materialRequests"],
  projetos: ["projects","costCenters","installations","installationWorkers","people","projectMaterialChecklists","materialRequests"],
  lss: ["lssPolicies"],
  presencas: ["attendanceEmployees","attendanceRecords","employeeAllocations"],
  config: ["users","maintenance","proposalPricingConfig"],
};
const SHARED_FIELDS = new Set(["people"]);
const clone = (v) => v == null ? v : JSON.parse(JSON.stringify(v));
function canonicalValue(v) {
  if (v === undefined) return "__undefined__";
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonicalValue).join(",")}]`;
  return `{${Object.keys(v).sort().map((key)=>`${JSON.stringify(key)}:${canonicalValue(v[key])}`).join(",")}}`;
}
const canon = canonicalValue;
const actorKey = (actorId) => String(actorId || "").replace(/[^a-zA-Z0-9_.@-]/g, "_") || "anonymous";
const privateField = (field, actorId) => `crm_user:${actorKey(actorId)}:${field}`;
const isPrivatePhysical = (field) => String(field || "").startsWith("crm_user:");
const privateLogical = (field, actorId) => {
  const prefix = `crm_user:${actorKey(actorId)}:`;
  return String(field || "").startsWith(prefix) ? String(field).slice(prefix.length) : null;
};
async function acquireWriteLock(client) {
  await client.query("set local lock_timeout = '8000ms'");
  await client.query("set local statement_timeout = '20000ms'");
  try {
    // Serialize somente o instante de commit pela linha de metadados do ERP.
    // Evita o advisory lock global que gerava sync_busy em rajadas multiusuario.
    await client.query(`select revision from ${T.meta} where id=1 for update`);
  }
  catch (error) {
    if (error?.code === "55P03" || error?.code === "57014") {
      const busy = new Error("sync_busy"); busy.code="sync_busy"; busy.statusCode=409; throw busy;
    }
    throw error;
  }
}
function fieldsForScopes(scopes) {
  const list = Array.isArray(scopes) ? scopes : [scopes].filter(Boolean);
  if (list.includes("all")) return null;
  return [...new Set(list.flatMap((s) => SCOPE_FIELDS[s] || []))];
}
function syncChecksum(value) {
  const text = canonicalValue(value);
  let hash = 2166136261;
  for (let i=0;i<text.length;i+=1) {
    hash ^= text.charCodeAt(i);
    hash = (hash + ((hash<<1)+(hash<<4)+(hash<<7)+(hash<<8)+(hash<<24))) >>> 0;
  }
  return hash.toString(16).padStart(8,"0");
}
function stableId(item, index) {
  if (item && typeof item === "object") for (const k of ["id","uuid","code","key","username","name"]) if (item[k] != null && item[k] !== "") return String(item[k]);
  return `@${index}:${canon(item)}`;
}
function hardenPasswordHash(value,salt) {
  const raw=String(value||"");
  if(!raw||raw.startsWith("scrypt$")) return raw;
  const derived=crypto.scryptSync(raw,String(salt||""),32,{N:16384,r:8,p:1,maxmem:64*1024*1024});
  return `scrypt$16384$8$1$${Buffer.from(String(salt||"")).toString("base64url")}$${derived.toString("base64url")}`;
}
function preserveUserSecrets(current, next) {
  if (!next || typeof next !== "object") return next;
  const out = { ...next };
  if (!out.salt && current?.salt) out.salt = current.salt;
  if (!out.passwordHash && current?.passwordHash) out.passwordHash = current.passwordHash;
  if (out.passwordHash) out.passwordHash=hardenPasswordHash(out.passwordHash,out.salt);
  return out;
}
function userPublicRecord(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const { salt, passwordHash, ...publicValue } = value;
  return publicValue;
}
function recordChecksum(field, value) {
  return syncChecksum(field === "users" ? userPublicRecord(value) : value);
}
async function seedIfEmpty() {
  await migrate();
  const count = await db().query(`select count(*)::int as n from ${T.fields}`);
  if (Number(count.rows[0]?.n || 0) > 0) return false;
  const seedFile = path.resolve(__dirname, "../data/seed-state.json");
  if (!fs.existsSync(seedFile)) return false;
  const data = JSON.parse(fs.readFileSync(seedFile, "utf8"));
  if (!data || typeof data !== "object" || !Object.keys(data).length) return false;
  await transaction(async (client) => {
    await acquireWriteLock(client);
    const again = await client.query(`select count(*)::int as n from ${T.fields}`);
    if (Number(again.rows[0]?.n || 0) > 0) return;
    for (const [field,value] of Object.entries(data)) {
      await client.query(`insert into ${T.fields}(field,data,revision,updated_at) values($1,$2::jsonb,1,now())`,[field,JSON.stringify(value)]);
      await client.query(`insert into ${T.changes}(revision,field) values(1,$1) on conflict do nothing`,[field]);
    }
    await client.query(`update ${T.meta} set revision=1,updated_at=now() where id=1`);
  });
  return true;
}

function isClientPerson(person) {
  return person?.type === "cliente" || person?.type === "ambos";
}

function clientCodeNumber(value) {
  const match = String(value || "").match(/^L(\d+)$/i);
  return match ? Number(match[1]) : 0;
}

function formatClientCode(value) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1) throw new Error("invalid_client_code_sequence");
  return `L${String(number).padStart(2, "0")}`;
}

async function advanceClientCodeSequence(client, people) {
  const maxExistingCode = (Array.isArray(people) ? people : [])
    .reduce((max, person) => Math.max(max, clientCodeNumber(person?.clientCode)), 0);
  if (!maxExistingCode) return;
  const sequence = await client.query(`select last_value,is_called from ${T.clientCodeSequence}`);
  const lastValue = Number(sequence.rows[0]?.last_value || 0);
  if (maxExistingCode > lastValue || (!sequence.rows[0]?.is_called && maxExistingCode === lastValue)) {
    await client.query(`select setval($1::regclass,$2::bigint,true)`, [T.clientCodeSequence, maxExistingCode]);
  }
}

async function nextClientCode(client) {
  const result = await client.query(`select nextval($1::regclass)::bigint as value`, [T.clientCodeSequence]);
  return formatClientCode(result.rows[0]?.value);
}

async function assignClientCode(record, existing, client, { preserveIncomingCode = false, reservedCodes = new Set() } = {}) {
  const next = clone(record || {});
  const immutableCode = String(existing?.clientCode || "").trim().toUpperCase();
  if (immutableCode) {
    next.clientCode = immutableCode;
    return next;
  }
  if (!isClientPerson(next)) {
    delete next.clientCode;
    return next;
  }
  const incomingCode = preserveIncomingCode ? String(next.clientCode || "").trim().toUpperCase() : "";
  if (/^L\d+$/.test(incomingCode) && !reservedCodes.has(incomingCode)) {
    next.clientCode = incomingCode;
    return next;
  }
  next.clientCode = await nextClientCode(client);
  while (reservedCodes.has(next.clientCode)) next.clientCode = await nextClientCode(client);
  return next;
}

async function assignClientCodes(people, existingPeople, client, { preserveIncomingCodes = false } = {}) {
  const current = Array.isArray(existingPeople) ? existingPeople : [];
  const currentById = new Map(current.map((person) => [String(person?.id || ""), person]));
  const reservedCodes = new Set(current.map((person) => String(person?.clientCode || "").trim().toUpperCase()).filter(Boolean));
  const assignedCodes = new Set();
  const incoming = Array.isArray(people) ? people : [];
  await advanceClientCodeSequence(client, preserveIncomingCodes ? [...current, ...incoming] : current);
  const result = [];
  for (const person of incoming) {
    const previous = currentById.get(String(person?.id || ""));
    const code = String(previous?.clientCode || "").trim().toUpperCase();
    const allowedIncoming = preserveIncomingCodes && !reservedCodes.has(String(person?.clientCode || "").trim().toUpperCase());
    const next = await assignClientCode(person, previous, client, {
      preserveIncomingCode: allowedIncoming,
      reservedCodes: assignedCodes,
    });
    const selectedCode = String(next.clientCode || "").trim().toUpperCase();
    if (selectedCode && assignedCodes.has(selectedCode)) {
      next.clientCode = await nextClientCode(client);
      while (assignedCodes.has(next.clientCode) || reservedCodes.has(next.clientCode)) next.clientCode = await nextClientCode(client);
    }
    if (next.clientCode) assignedCodes.add(String(next.clientCode).toUpperCase());
    if (code && next.clientCode !== code) next.clientCode = code;
    result.push(next);
  }
  return result;
}

async function ensureClientCodes() {
  if (!clientCodeMigrationPromise) {
    clientCodeMigrationPromise = (async () => {
      await migrate();
      return transaction(async (client) => {
        await acquireWriteLock(client);
        const currentMeta = await meta(client);
        const row = await client.query(`select data from ${T.fields} where field='people'`);
        const people = Array.isArray(row.rows[0]?.data) ? clone(row.rows[0].data) : [];
        await advanceClientCodeSequence(client, people);
        const updatedPeople = await assignClientCodes(people, people, client);
        if (canon(people) === canon(updatedPeople)) return { ok: true, changed: false, ...currentMeta };
        const revision = currentMeta.revision + 1;
        const mutationId = `client-code-backfill-${crypto.randomUUID()}`;
        const scopes = ["crm", "financeiro", "projetos", "protocolo"];
        await client.query(`insert into ${T.fields}(field,data,revision,updated_at) values($1,$2::jsonb,$3,now()) on conflict(field) do update set data=excluded.data,revision=excluded.revision,updated_at=now()`, ["people", JSON.stringify(updatedPeople), revision]);
        await client.query(`insert into ${T.changes}(revision,field) values($1,$2) on conflict do nothing`, [revision, "people"]);
        await client.query(`update ${T.meta} set revision=$1,updated_at=now() where id=1`, [revision]);
        await client.query(`insert into ${T.mutations}(mutation_id,revision,client_id,actor_id,actor_name,actor_username,scopes,changed_fields) values($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb)`, [
          mutationId, revision, "client-code-migration", "", "Sistema", "", JSON.stringify(scopes), JSON.stringify(["people"]),
        ]);
        const finalMeta = await meta(client);
        await client.query("select pg_notify('lumeris_state_changed',$1)", [JSON.stringify({
          type: "state:changed", mutationId, scopes, changedFields: ["people"], actorId: "", actorName: "Sistema",
          actorUsername: "", view: "clientes", operationCount: updatedPeople.length, ...finalMeta,
        })]);
        return { ok: true, changed: true, ...finalMeta };
      });
    })().catch((error) => {
      clientCodeMigrationPromise = null;
      throw error;
    });
  }
  return clientCodeMigrationPromise;
}

function normalizeCustomerName(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function projectCustomerReferences(record) {
  if (!record || typeof record !== "object") return [];
  const values = [
    record.customerId, record.customer_id, record.customerCode,
    record.clientId, record.client_id, record.clientCode,
    record.personId, record.person_id,
  ];
  for (const key of ["customer", "client", "person"]) {
    const value = record[key];
    if (typeof value === "string") values.push(value);
    else if (value && typeof value === "object") values.push(value.id, value.personId, value.customerId);
  }
  return values.map((value) => String(value || "").trim()).filter(Boolean);
}

function projectCustomerNames(record) {
  if (!record || typeof record !== "object") return [];
  const values = [
    record.customerName, record.customer_name,
    record.clientName, record.client_name,
    record.personName, record.person_name,
  ];
  for (const key of ["customer", "client", "person"]) {
    const value = record[key];
    if (typeof value === "string") values.push(value);
    else if (value && typeof value === "object") values.push(value.name);
  }
  return values.map(normalizeCustomerName).filter(Boolean);
}

function repairProjectCustomerLinks(projects, people, relatedData = {}) {
  const clientById = new Map();
  const clientByCode = new Map();
  const clientByAlias = new Map();
  const clientIdsByName = new Map();
  for (const person of Array.isArray(people) ? people : []) {
    if (!isClientPerson(person) || !person.id) continue;
    const id = String(person.id);
    clientById.set(id, id);
    if (person.clientCode) clientByCode.set(String(person.clientCode).trim().toUpperCase(), id);
    const aliases = [
      ...(Array.isArray(person.mergedFromIds) ? person.mergedFromIds : []),
      ...(Array.isArray(person.mergedRecords) ? person.mergedRecords.map((item) => item?.id) : []),
    ];
    for (const alias of aliases) {
      if (alias) clientByAlias.set(String(alias), id);
    }
    const names = [person.name, ...(Array.isArray(person.mergedRecords) ? person.mergedRecords.map((item) => item?.name) : [])];
    for (const name of names) {
      const normalized = normalizeCustomerName(name);
      if (!normalized) continue;
      if (!clientIdsByName.has(normalized)) clientIdsByName.set(normalized, new Set());
      clientIdsByName.get(normalized).add(id);
    }
  }

  const resolveClientId = (value) => {
    const reference = String(value || "").trim();
    if (!reference) return "";
    return clientById.get(reference)
      || clientByAlias.get(reference)
      || clientByCode.get(reference.toUpperCase())
      || "";
  };
  const collections = {
    opportunities: Array.isArray(relatedData.opportunities) ? relatedData.opportunities : [],
    sales: Array.isArray(relatedData.sales) ? relatedData.sales : [],
    protocols: Array.isArray(relatedData.protocols) ? relatedData.protocols : [],
    installations: Array.isArray(relatedData.installations) ? relatedData.installations : [],
    transactions: Array.isArray(relatedData.transactions) ? relatedData.transactions : [],
    invoices: Array.isArray(relatedData.invoices) ? relatedData.invoices : [],
    salesRankingEntries: Array.isArray(relatedData.salesRankingEntries) ? relatedData.salesRankingEntries : [],
  };
  const source = Array.isArray(projects) ? projects : [];
  let changedCount = 0;
  const repaired = source.map((original) => {
    const project = clone(original || {});
    const existing = resolveClientId(project.customerId);
    if (existing) {
      if (String(project.customerId || "") !== existing) {
        project.customerId = existing;
        changedCount += 1;
      }
      return project;
    }

    const projectId = String(project.id || "");
    const processId = String(project.processId || "");
    const opportunityRows = collections.opportunities.filter((row) =>
      (project.opportunityId && String(row?.id || "") === String(project.opportunityId))
      || (projectId && String(row?.projectId || "") === projectId)
      || (processId && String(row?.processId || "") === processId));
    const opportunityIds = new Set(opportunityRows.map((row) => String(row?.id || "")).filter(Boolean));
    const saleRows = collections.sales.filter((row) =>
      (project.saleId && String(row?.id || "") === String(project.saleId))
      || (projectId && String(row?.projectId || "") === projectId)
      || (row?.opportunityId && opportunityIds.has(String(row.opportunityId)))
      || (processId && String(row?.processId || "") === processId));
    const saleIds = new Set(saleRows.map((row) => String(row?.id || "")).filter(Boolean));
    const relatedRows = [
      ...opportunityRows,
      ...saleRows,
      ...collections.protocols.filter((row) =>
        (project.protocolId && String(row?.id || "") === String(project.protocolId))
        || (projectId && String(row?.projectId || "") === projectId)
        || (row?.opportunityId && opportunityIds.has(String(row.opportunityId)))
        || (row?.saleId && saleIds.has(String(row.saleId)))
        || (processId && String(row?.processId || "") === processId)),
      ...collections.installations.filter((row) =>
        (project.installationId && String(row?.id || "") === String(project.installationId))
        || (projectId && String(row?.projectId || "") === projectId)
        || (row?.opportunityId && opportunityIds.has(String(row.opportunityId)))
        || (row?.saleId && saleIds.has(String(row.saleId)))
        || (processId && String(row?.processId || "") === processId)),
      ...collections.transactions.filter((row) =>
        (projectId && String(row?.projectId || "") === projectId)
        || (Array.isArray(row?.allocations) && row.allocations.some((allocation) => String(allocation?.projectId || "") === projectId))
        || (row?.saleId && saleIds.has(String(row.saleId)))
        || (row?.opportunityId && opportunityIds.has(String(row.opportunityId)))
        || (processId && String(row?.processId || "") === processId)),
      ...collections.invoices.filter((row) =>
        (projectId && String(row?.projectId || "") === projectId)
        || (row?.saleId && saleIds.has(String(row.saleId)))
        || (row?.opportunityId && opportunityIds.has(String(row.opportunityId)))
        || (processId && String(row?.processId || "") === processId)),
      ...collections.salesRankingEntries.filter((row) =>
        (projectId && String(row?.projectId || "") === projectId)
        || (row?.saleId && saleIds.has(String(row.saleId)))
        || (row?.opportunityId && opportunityIds.has(String(row.opportunityId)))),
    ];

    const candidateIds = new Set();
    const candidateNames = new Set(projectCustomerNames(project));
    for (const record of [project, ...relatedRows]) {
      for (const reference of projectCustomerReferences(record)) {
        const clientId = resolveClientId(reference);
        if (clientId) candidateIds.add(clientId);
      }
      projectCustomerNames(record).forEach((name) => candidateNames.add(name));
    }
    for (const name of candidateNames) {
      const matches = clientIdsByName.get(name);
      if (matches) matches.forEach((id) => candidateIds.add(id));
    }
    if (candidateIds.size !== 1) return project;
    project.customerId = [...candidateIds][0];
    changedCount += 1;
    return project;
  });
  return { projects: repaired, changedCount };
}

async function ensureProjectCustomerLinks() {
  if (!projectCustomerMigrationPromise) {
    projectCustomerMigrationPromise = (async () => {
      await migrate();
      return transaction(async (client) => {
        await acquireWriteLock(client);
        const currentMeta = await meta(client);
        const rows = await client.query(
          `select field,data from ${T.fields}
           where field=any($1::text[]) or field like $2`,
          [["people", "projects", "sales", "protocols", "installations", "transactions", "invoices", "salesRankingEntries", "opportunities"], "crm_user:%:opportunities"]
        );
        const currentState = {};
        const opportunityRows = [];
        for (const row of rows.rows) {
          if (row.field === "opportunities" || row.field.endsWith(":opportunities")) {
            if (Array.isArray(row.data)) opportunityRows.push(...row.data);
          } else currentState[row.field] = row.data;
        }
        const currentProjects = Array.isArray(currentState.projects) ? currentState.projects : [];
        const result = repairProjectCustomerLinks(currentProjects, currentState.people, {
          ...currentState,
          opportunities: opportunityRows,
        });
        if (!result.changedCount) return { ok: true, changed: false, ...currentMeta };
        const revision = currentMeta.revision + 1;
        const mutationId = `project-customer-migration-${crypto.randomUUID()}`;
        const scopes = ["projetos"];
        await client.query(
          `insert into ${T.fields}(field,data,revision,updated_at) values($1,$2::jsonb,$3,now())
           on conflict(field) do update set data=excluded.data,revision=excluded.revision,updated_at=now()`,
          ["projects", JSON.stringify(result.projects), revision]
        );
        await client.query(`insert into ${T.changes}(revision,field) values($1,$2) on conflict do nothing`, [revision, "projects"]);
        await client.query(`update ${T.meta} set revision=$1,updated_at=now() where id=1`, [revision]);
        await client.query(
          `insert into ${T.mutations}(mutation_id,revision,client_id,actor_id,actor_name,actor_username,scopes,changed_fields)
           values($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb)`,
          [mutationId, revision, "project-customer-migration", "", "Sistema", "", JSON.stringify(scopes), JSON.stringify(["projects"])]
        );
        const finalMeta = await meta(client);
        await client.query("select pg_notify('lumeris_state_changed',$1)", [JSON.stringify({
          type: "state:changed", mutationId, scopes, changedFields: ["projects"], actorId: "", actorName: "Sistema",
          actorUsername: "", view: "projetos", operationCount: result.changedCount, ...finalMeta,
        })]);
        return { ok: true, changed: true, linkedProjects: result.changedCount, ...finalMeta };
      });
    })().catch((error) => {
      projectCustomerMigrationPromise = null;
      throw error;
    });
  }
  return projectCustomerMigrationPromise;
}

async function migrateFinancePayablesV23() {
  await migrate();
  const markerField = "__migration_v23_finance_payables";
  const alreadyApplied = await db().query(`select 1 from ${T.fields} where field=$1 limit 1`, [markerField]);
  if (alreadyApplied.rowCount) return { applied: false, reason: "already_applied" };
  const seedFile = path.resolve(__dirname, "../data/payables-v23-seed.json");
  if (!fs.existsSync(seedFile)) return { applied: false, reason: "seed_missing" };
  const seed = JSON.parse(fs.readFileSync(seedFile, "utf8"));
  return transaction(async (client) => {
    await acquireWriteLock(client);
    const marker = await client.query(`select data from ${T.fields} where field=$1`, [markerField]);
    if (marker.rowCount) return { applied: false, reason: "already_applied", marker: marker.rows[0].data };

    const currentMeta = await meta(client);
    const revision = currentMeta.revision + 1;
    const peopleRow = await client.query(`select data from ${T.fields} where field='people'`);
    const txRow = await client.query(`select data from ${T.fields} where field='transactions'`);
    const people = Array.isArray(peopleRow.rows[0]?.data) ? clone(peopleRow.rows[0].data) : [];
    const transactions = Array.isArray(txRow.rows[0]?.data) ? clone(txRow.rows[0].data) : [];

    const peopleIds = new Set(people.map((item) => String(item?.id || "")));
    const txIds = new Set(transactions.map((item) => String(item?.id || "")));
    const importKeys = new Set(transactions.map((item) => String(item?.importSourceKey || "")).filter(Boolean));
    let peopleAdded = 0;
    let transactionsAdded = 0;

    for (const person of Array.isArray(seed.people) ? seed.people : []) {
      const id = String(person?.id || "");
      if (!id || peopleIds.has(id)) continue;
      people.push(clone(person)); peopleIds.add(id); peopleAdded += 1;
    }
    for (const item of Array.isArray(seed.transactions) ? seed.transactions : []) {
      const id = String(item?.id || "");
      const key = String(item?.importSourceKey || "");
      if (!id || txIds.has(id) || (key && importKeys.has(key))) continue;
      transactions.push(clone(item)); txIds.add(id); if (key) importKeys.add(key); transactionsAdded += 1;
    }

    if (peopleAdded) {
      await client.query(`insert into ${T.fields}(field,data,revision,updated_at) values('people',$1::jsonb,$2,now()) on conflict(field) do update set data=excluded.data,revision=excluded.revision,updated_at=now()`, [JSON.stringify(people), revision]);
      await client.query(`insert into ${T.changes}(revision,field) values($1,'people') on conflict do nothing`, [revision]);
    }
    if (transactionsAdded) {
      await client.query(`insert into ${T.fields}(field,data,revision,updated_at) values('transactions',$1::jsonb,$2,now()) on conflict(field) do update set data=excluded.data,revision=excluded.revision,updated_at=now()`, [JSON.stringify(transactions), revision]);
      await client.query(`insert into ${T.changes}(revision,field) values($1,'transactions') on conflict do nothing`, [revision]);
    }
    const markerData = { version: String(seed.version || "v2.3"), peopleAdded, transactionsAdded, appliedAt: new Date().toISOString() };
    await client.query(`insert into ${T.fields}(field,data,revision,updated_at) values($1,$2::jsonb,$3,now())`, [markerField, JSON.stringify(markerData), revision]);
    await client.query(`update ${T.meta} set revision=$1,updated_at=now() where id=1`, [revision]);
    return { applied: true, ...markerData };
  });
}


async function migrateBackupSnapshotV243() {
  await migrate();
  const markerField = "__migration_v243_backup_2026_09_08";
  // O snapshot tem varios megabytes. Verifique o marcador antes de ler e
  // converter o arquivo em toda instancia fria da Vercel.
  const alreadyApplied = await db().query(`select 1 from ${T.fields} where field=$1 limit 1`, [markerField]);
  if (alreadyApplied.rowCount) return { applied: false, reason: "already_applied" };
  const snapshotFile = path.resolve(__dirname, "../data/backup-snapshot-v243.json");
  if (!fs.existsSync(snapshotFile)) return { applied: false, reason: "snapshot_missing" };
  const snapshot = JSON.parse(fs.readFileSync(snapshotFile, "utf8"));
  const snapshotData = snapshot?.data && typeof snapshot.data === "object" ? snapshot.data : null;
  if (!snapshotData || !Object.keys(snapshotData).length) return { applied: false, reason: "snapshot_invalid" };

  return transaction(async (client) => {
    await acquireWriteLock(client);
    const marker = await client.query(`select data from ${T.fields} where field=$1`, [markerField]);
    if (marker.rowCount) return { applied: false, reason: "already_applied", marker: marker.rows[0].data };

    const currentMeta = await meta(client);
    const beforeRows = await client.query(`select field,data from ${T.fields}`);
    const before = {};
    for (const row of beforeRows.rows) before[row.field] = row.data;
    await client.query(`insert into ${T.backups}(revision,data) values($1,$2::jsonb)`, [currentMeta.revision, JSON.stringify(before)]);

    const revision = currentMeta.revision + 1;
    const changedFields = [];
    for (const [field, value] of Object.entries(snapshotData)) {
      await client.query(
        `insert into ${T.fields}(field,data,revision,updated_at) values($1,$2::jsonb,$3,now())
         on conflict(field) do update set data=excluded.data,revision=excluded.revision,updated_at=now()`,
        [field, JSON.stringify(value), revision]
      );
      await client.query(`insert into ${T.changes}(revision,field) values($1,$2) on conflict do nothing`, [revision, field]);
      changedFields.push(field);
    }

    const counts = {};
    for (const [field, value] of Object.entries(snapshotData)) {
      if (Array.isArray(value)) counts[field] = value.length;
    }
    const markerData = {
      source: String(snapshot.source || "backup-2026-09-08"),
      sourceRevision: Number(snapshot.sourceRevision || 0),
      sourceUpdatedAt: String(snapshot.sourceUpdatedAt || ""),
      appliedAt: new Date().toISOString(),
      restoredFields: changedFields.length,
      counts,
      previousRevision: currentMeta.revision,
      appliedRevision: revision,
    };
    await client.query(
      `insert into ${T.fields}(field,data,revision,updated_at) values($1,$2::jsonb,$3,now())`,
      [markerField, JSON.stringify(markerData), revision]
    );
    await client.query(`update ${T.meta} set revision=$1,updated_at=now() where id=1`, [revision]);

    const event = {
      type: "state:changed",
      mutationId: `migration-v243-${revision}`,
      scopes: ["all"],
      changedFields,
      actorId: "system",
      actorName: "Migração backup 2026-09-08",
      actorUsername: "system",
      view: "migration",
      operationCount: changedFields.length,
      revision,
    };
    await client.query("select pg_notify('lumeris_state_changed',$1)", [JSON.stringify(event)]);
    return { applied: true, ...markerData };
  });
}

async function migrateBundledBackupV321() {
  await migrate();
  const markerField = "__restore_v321_backup_2026_09_21";
  const alreadyApplied = await db().query(`select data from ${T.fields} where field=$1 limit 1`, [markerField]);
  if (alreadyApplied.rowCount) return { applied:false, reason:"already_applied", marker:alreadyApplied.rows[0].data };

  const snapshotFile = path.resolve(__dirname, "../../migration/backup-producao-10.24-2026-09-21.json");
  if (!fs.existsSync(snapshotFile)) return { applied:false, reason:"snapshot_missing" };
  const snapshot = JSON.parse(fs.readFileSync(snapshotFile, "utf8"));
  const data = snapshot?.data && typeof snapshot.data === "object" ? snapshot.data : null;
  if (!data || !Object.keys(data).length) return { applied:false, reason:"snapshot_invalid" };
  const sourceRevision = Math.max(1, Number(snapshot.revision || 3872));
  const users = Array.isArray(data.users) ? data.users : [];
  const admin = users.find(u=>u?.role==="administrador") || users.find(u=>u?.id==="master-adm") || users[0] || {id:"master-adm"};
  const safe = id => String(id||"").replace(/[^a-zA-Z0-9_.@-]/g,"_") || "anonymous";
  const privateField = (field,userId) => `crm_user:${safe(userId)}:${field}`;
  const userForOpportunity = op => {
    const explicit=String(op?.ownerUserId||"").trim();
    if(explicit && users.some(u=>String(u.id)===explicit)) return explicit;
    const owner=String(op?.owner||"").trim().toLowerCase();
    const match=owner && users.find(u=>[u.name,u.username].filter(Boolean).some(v=>String(v).trim().toLowerCase()===owner));
    return String(match?.id || admin.id || "master-adm");
  };
  const opportunities=Array.isArray(data.opportunities)?data.opportunities:[];
  const ownerMap=new Map(opportunities.map(op=>[String(op?.id||""),userForOpportunity(op)]));
  const ownerForRelated = item => {
    const explicit=String(item?.ownerUserId||item?.userId||"").trim();
    if(explicit && users.some(u=>String(u.id)===explicit)) return explicit;
    return ownerMap.get(String(item?.opportunityId||"")) || String(admin.id||"master-adm");
  };
  const group=(items,fn)=>{ const m=new Map(); for(const item of Array.isArray(items)?items:[]){ const k=fn(item); if(!m.has(k))m.set(k,[]); m.get(k).push(item); } return m; };

  return transaction(async client => {
    await acquireWriteLock(client);
    const markerAgain=await client.query(`select 1 from ${T.fields} where field=$1 limit 1`,[markerField]);
    if(markerAgain.rowCount) return {applied:false,reason:"already_applied"};
    const beforeRows=await client.query(`select field,data from ${T.fields} order by field`);
    if(beforeRows.rowCount){
      const before=Object.fromEntries(beforeRows.rows.map(r=>[r.field,r.data]));
      const m=await meta(client);
      await client.query(`insert into ${T.backups}(revision,data) values($1,$2::jsonb)`,[m.revision,JSON.stringify(before)]);
    }
    // Substituicao real: remove estado, historico de patches e mutacoes antigos.
    await client.query(`delete from ${T.mutations}`);
    await client.query(`delete from ${T.changes}`);
    await client.query(`delete from ${T.fields}`);

    const privateNames=new Set(["crmUnits","crmPipelines","opportunityStages","opportunities","opportunityHistory","interactions","tasks"]);
    const writes=new Map();
    for(const [field,value] of Object.entries(data)) if(!privateNames.has(field)) writes.set(field,value);
    for(const field of ["crmUnits","crmPipelines","opportunityStages"]) writes.set(field,Array.isArray(data[field])?data[field]:[]);
    for(const user of users) for(const field of ["crmUnits","crmPipelines","opportunityStages"]) writes.set(privateField(field,user.id),Array.isArray(data[field])?data[field]:[]);
    const groupedOps=group(opportunities,userForOpportunity);
    for(const user of users) writes.set(privateField("opportunities",user.id),groupedOps.get(String(user.id))||[]);
    for(const field of ["opportunityHistory","interactions","tasks"]){
      const grouped=group(data[field],ownerForRelated);
      for(const user of users) writes.set(privateField(field,user.id),grouped.get(String(user.id))||[]);
    }
    const markerData={source:"Backup completo ERP Lumeris 10.24 - 2026-09-21",sourceRevision,appliedAt:new Date().toISOString(),mode:"replace"};
    writes.set(markerField,markerData);
    for(const [field,value] of writes){
      await client.query(`insert into ${T.fields}(field,data,revision,updated_at) values($1,$2::jsonb,$3,now())`,[field,JSON.stringify(value),sourceRevision]);
      await client.query(`insert into ${T.changes}(revision,field) values($1,$2) on conflict do nothing`,[sourceRevision,field]);
    }
    await client.query(`update ${T.meta} set revision=$1,updated_at=now() where id=1`,[sourceRevision]);
    await client.query(`insert into ${T.backups}(revision,data) values($1,$2::jsonb)`,[sourceRevision,JSON.stringify(data)]);
    return {applied:true,revision:sourceRevision,restoredFields:writes.size};
  });
}

async function meta(client=db()) {
  const r=await client.query(`select revision,updated_at from ${T.meta} where id=1`);
  const revision=Number(r.rows[0]?.revision||0), updatedAt=r.rows[0]?.updated_at?new Date(r.rows[0].updated_at).toISOString():"";
  return {revision,updatedAt,version:`${revision}:${updatedAt}`};
}
async function getRaw(fields=null, client=db()) {
  if (Array.isArray(fields)&&fields.length) return (await client.query(`select field,data from ${T.fields} where field=any($1::text[])`,[fields])).rows;
  return (await client.query(`select field,data from ${T.fields}`)).rows;
}
async function getState(fields=null, includeSecrets=false, client=db()) {
  const rows=await getRaw(fields,client), out={};
  for(const row of rows) if(!isPrivatePhysical(row.field)) out[row.field]=row.data;
  if(!includeSecrets&&Array.isArray(out.users)) out.users=out.users.map(({salt,passwordHash,...u})=>u);
  return out;
}
async function upgradeUserPasswordHash(userId,passwordHash) {
  const id=String(userId||"");
  const nextHash=String(passwordHash||"");
  if(!id||!nextHash.startsWith("scrypt$")) return false;
  return transaction(async(client)=>{
    await acquireWriteLock(client);
    const currentMeta=await meta(client);
    const loaded=await readPhysicalField("users",client);
    const users=Array.isArray(loaded.value)?clone(loaded.value):[];
    const index=users.findIndex((user)=>String(user?.id||"")===id);
    if(index<0||String(users[index]?.passwordHash||"")===nextHash) return false;
    users[index]={...users[index],passwordHash:nextHash,passwordUpgradedAt:new Date().toISOString()};
    const revision=currentMeta.revision+1;
    await client.query(`insert into ${T.fields}(field,data,revision,updated_at) values('users',$1::jsonb,$2,now()) on conflict(field) do update set data=excluded.data,revision=excluded.revision,updated_at=now()`,[JSON.stringify(users),revision]);
    await client.query(`insert into ${T.changes}(revision,field) values($1,'users') on conflict do nothing`,[revision]);
    await client.query(`update ${T.meta} set revision=$1,updated_at=now() where id=1`,[revision]);
    await client.query(`insert into ${T.mutations}(mutation_id,revision,actor_id,actor_name,actor_username,scopes,changed_fields) values($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb) on conflict(mutation_id) do nothing`,[`password-upgrade-${crypto.randomUUID()}`,revision,id,"Sistema","system",JSON.stringify(["config"]),JSON.stringify(["users"])]);
    return true;
  });
}
function recordFreshness(value) {
  if (!value || typeof value !== "object") return 0;
  const candidates = [value.updatedAt,value.stageChangedAt,value.lastMovedAt,value.wonAt,value.createdAt];
  for (const candidate of candidates) {
    const stamp = Date.parse(String(candidate || ""));
    if (Number.isFinite(stamp)) return stamp;
  }
  return 0;
}
function mergeRecordsByStableId(arrays) {
  const merged = new Map();
  for (const list of arrays) {
    if (!Array.isArray(list)) continue;
    list.forEach((item, index) => {
      const id = stableId(item, index);
      const current = merged.get(id);
      if (!current || recordFreshness(item) >= recordFreshness(current)) merged.set(id, clone(item));
    });
  }
  return [...merged.values()];
}
async function adminAggregatePrivateField(field, client=db()) {
  if (!CRM_ADMIN_AGGREGATE_FIELDS.has(field)) return null;
  const pattern = `crm_user:%:${field}`;
  const r = await client.query(`select field,data from ${T.fields} where field=$1 or field like $2 order by field`, [field, pattern]);
  const global = r.rows.find((row) => row.field === field)?.data;
  const privateLists = r.rows.filter((row) => row.field !== field).map((row) => row.data);
  return mergeRecordsByStableId([global, ...privateLists]);
}
async function getStateForActor(fields=null, actorId="", includeSecrets=false, client=db(), actorRole="") {
  const logicalFields = Array.isArray(fields)&&fields.length ? [...new Set(fields)] : null;
  const globalFields = logicalFields ? logicalFields.filter(f=>!CRM_PRIVATE_FIELDS.has(f)) : null;
  const privateFields = logicalFields ? logicalFields.filter(f=>CRM_PRIVATE_FIELDS.has(f)) : [...CRM_PRIVATE_FIELDS];
  const aggregateFields = ["administrador","gerente_comercial"].includes(actorRole) ? privateFields.filter((f) => CRM_ADMIN_AGGREGATE_FIELDS.has(f)) : [];
  const normalPrivateFields = privateFields.filter((f) => !aggregateFields.includes(f));
  const queryFields = logicalFields
    ? [...globalFields, ...normalPrivateFields, ...normalPrivateFields.map(f=>privateField(f,actorId))]
    : null;
  const rows=await getRaw(queryFields,client), out={}, globalFallback={};
  for(const row of rows){
    const logical=privateLogical(row.field,actorId);
    if(logical) out[logical]=row.data;
    else if(!isPrivatePhysical(row.field)) { out[row.field]=row.data; if(CRM_PRIVATE_FIELDS.has(row.field)) globalFallback[row.field]=row.data; }
  }
  for(const field of normalPrivateFields) if(!(field in out)&&field in globalFallback) out[field]=globalFallback[field];
  for (const field of aggregateFields) out[field] = await adminAggregatePrivateField(field, client) || [];
  if(!includeSecrets&&Array.isArray(out.users)) out.users=out.users.map(({salt,passwordHash,...u})=>u);
  return out;
}
async function changedFieldsBetween(revision, maxRevision, actorId="", actorRole="", client=db()) {
  const from=Number(revision||0);
  const to=Number.isFinite(Number(maxRevision))?Number(maxRevision):Number.MAX_SAFE_INTEGER;
  const r=await client.query(`select distinct field from ${T.changes} where revision>$1 and revision<=$2 order by field`,[from,to]);
  const out=new Set();
  for(const row of r.rows){
    if(!isPrivatePhysical(row.field)) out.add(row.field);
    else {
      const logicalOwn=privateLogical(row.field,actorId);
      if(logicalOwn) out.add(logicalOwn);
      else if(["administrador","gerente_comercial"].includes(actorRole)) {
        const logical = String(row.field).split(":").slice(2).join(":");
        if (CRM_ADMIN_AGGREGATE_FIELDS.has(logical)) out.add(logical);
      }
    }
  }
  return [...out];
}
async function changedFieldsSince(revision, actorId="", actorRole="") {
  return changedFieldsBetween(revision,Number.MAX_SAFE_INTEGER,actorId,actorRole,db());
}
async function readLogicalField(field,actorId,client){
  if(CRM_PRIVATE_FIELDS.has(field)){
    const pf=privateField(field,actorId);
    const r=await client.query(`select data from ${T.fields} where field=$1`,[pf]);
    if(r.rowCount) return {physical:pf,value:r.rows[0].data};
    const g=await client.query(`select data from ${T.fields} where field=$1`,[field]);
    return {physical:pf,value:g.rowCount?g.rows[0].data:[]};
  }
  const r=await client.query(`select data from ${T.fields} where field=$1`,[field]);
  return {physical:field,value:r.rowCount?r.rows[0].data:undefined};
}
async function readPhysicalField(physical, client) {
  const r = await client.query(`select data from ${T.fields} where field=$1`, [physical]);
  return { physical, value: r.rowCount ? r.rows[0].data : [] };
}
async function findAdminOpportunityPhysical(id, baseChecksum, client) {
  const rows = await client.query(`select field,data from ${T.fields} where field='opportunities' or field like 'crm_user:%:opportunities' order by field`);
  let fallback = null;
  for (const row of rows.rows) {
    if (!Array.isArray(row.data)) continue;
    const index = row.data.findIndex((item, i) => stableId(item, i) === String(id) || String(item?.id || "") === String(id));
    if (index < 0) continue;
    const found = row.data[index];
    if (!fallback) fallback = row.field;
    if (!baseChecksum || recordChecksum("opportunities", found) === String(baseChecksum)) return row.field;
  }
  return fallback;
}
async function holderForOperation(op, actorId, actorRole, client) {
  const field = String(op.field || "");
  if (["administrador","gerente_comercial"].includes(actorRole) && field === "opportunities") {
    let physical = "";
    if (op.type === "upsert") {
      // Sempre atualize o registro físico já existente quando houver um.
      // Isso elimina oportunidades duplicadas em buckets privados antigos, que
      // faziam a etapa "Ganho" voltar para a etapa anterior após o realtime.
      physical = await findAdminOpportunityPhysical(op.id, op.baseChecksum, client);
      if (!physical) {
        const ownerUserId = String(op.value?.ownerUserId || actorId || "");
        physical = privateField(field, ownerUserId);
      }
    } else if (op.type === "delete") {
      physical = await findAdminOpportunityPhysical(op.id, op.baseChecksum, client);
      if (!physical) physical = privateField(field, actorId);
    } else {
      physical = privateField(field, actorId);
    }
    const loaded = await readPhysicalField(physical, client);
    return { ...loaded, logical: field, key: physical };
  }
  const loaded = await readLogicalField(field, actorId, client);
  return { ...loaded, logical: field, key: loaded.physical };
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

// Mescla somente o que o navegador realmente alterou em relacao a sua base.
// Se outro usuario mudou outro campo, a versao remota e preservada. Quando os
// dois alteram o mesmo campo, vence a gravacao que chegou por ultimo ao servidor
// (last-write-wins por campo), sem bloquear o restante do ERP com record_conflict.
function mergeConcurrentRecord(baseValue, localValue, remoteValue) {
  if (!isPlainObject(localValue)) return { value: clone(localValue), conflicts: [] };
  const base = isPlainObject(baseValue) ? baseValue : {};
  const remote = isPlainObject(remoteValue) ? remoteValue : {};
  const merged = clone(remote);
  const keys = new Set([...Object.keys(base), ...Object.keys(localValue)]);
  for (const key of keys) {
    if (key === "updatedAt") continue;
    const baseHas = Object.prototype.hasOwnProperty.call(base, key);
    const localHas = Object.prototype.hasOwnProperty.call(localValue, key);
    const localChanged = baseHas !== localHas || (localHas && canon(base[key]) !== canon(localValue[key]));
    if (!localChanged) continue;
    if (!localHas) { delete merged[key]; continue; }
    if (isPlainObject(base[key]) && isPlainObject(localValue[key]) && isPlainObject(remote[key])) {
      merged[key] = mergeConcurrentRecord(base[key], localValue[key], remote[key]).value;
    } else {
      merged[key] = clone(localValue[key]);
    }
  }
  if (Object.prototype.hasOwnProperty.call(localValue, "updatedAt") || Object.prototype.hasOwnProperty.call(remote, "updatedAt")) {
    const localStamp = Date.parse(String(localValue.updatedAt || ""));
    const remoteStamp = Date.parse(String(remote.updatedAt || ""));
    if (Number.isFinite(localStamp) && Number.isFinite(remoteStamp)) merged.updatedAt = localStamp >= remoteStamp ? localValue.updatedAt : remote.updatedAt;
    else merged.updatedAt = localValue.updatedAt || remote.updatedAt || new Date().toISOString();
  }
  return { value: merged, conflicts: [] };
}

async function authoritativeOperationsForRequest(operations, actorId, actorRole, client) {
  const requested = Array.isArray(operations) ? operations : [];
  const fields = [...new Set(requested.map((op) => String(op?.field || "")).filter(Boolean))];
  if (!fields.length) return [];
  const currentState = await getStateForActor(fields, actorId, false, client, actorRole);
  const out = [];
  for (const op of requested) {
    const field = String(op?.field || "");
    if (!field) continue;
    if (op.type === "replace") {
      out.push({ field, type: "replace", value: clone(currentState[field]) });
      continue;
    }
    const id = String(op?.id || "");
    if (!id) continue;
    const rows = Array.isArray(currentState[field]) ? currentState[field] : [];
    const index = rows.findIndex((item, rowIndex) => stableId(item, rowIndex) === id || String(item?.id || "") === id);
    if (index >= 0) out.push({ field, type: "upsert", id, value: clone(rows[index]) });
    else out.push({ field, type: "delete", id });
  }
  return out;
}

function businessValidationError(code) {
  return Object.assign(new Error(code),{code,statusCode:400});
}
function isPositiveMoney(value) {
  const number=Number(value);
  return Number.isFinite(number)&&number>0;
}
function isNonNegativeNumber(value) {
  const number=Number(value);
  return Number.isFinite(number)&&number>=0;
}
function isIsoDate(value) {
  const match=String(value||"").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if(!match)return false;
  const year=Number(match[1]);
  const month=Number(match[2]);
  const day=Number(match[3]);
  const leapYear=year%4===0&&(year%100!==0||year%400===0);
  const daysPerMonth=[31,leapYear?29:28,31,30,31,30,31,31,30,31,30,31];
  return month>=1&&month<=12&&day>=1&&day<=daysPerMonth[month-1];
}
function validateTransaction(record) {
  if(!record||typeof record!=="object") throw businessValidationError("invalid_transaction");
  if(!["pagar","receber"].includes(String(record.type||""))) throw businessValidationError("invalid_transaction_type");
  if(!isPositiveMoney(record.amount)) throw businessValidationError("invalid_transaction_amount");
  if(!isIsoDate(record.dueDate)) throw businessValidationError("invalid_transaction_due_date");
  const allowedStatus=new Set(["aberto","pago","paga","recebido","recebida","conciliada","cancelada"]);
  if(!allowedStatus.has(String(record.status||"aberto"))) throw businessValidationError("invalid_transaction_status");
  const allocations=record.allocations;
  if(allocations===undefined||allocations===null||!Array.isArray(allocations)||allocations.length===0)return;
  let total=0;
  for(const allocation of allocations){
    if(!allocation||!String(allocation.projectId||"").trim()||!isPositiveMoney(allocation.amount)) throw businessValidationError("invalid_transaction_allocation");
    total+=Number(allocation.amount);
  }
  if(Math.abs(total-Number(record.amount))>0.02) throw businessValidationError("transaction_allocation_mismatch");
}
function validateStockItem(record,{allowNegativeQuantity=false}={}) {
  if(!record||typeof record!=="object") throw businessValidationError("invalid_stock_item");
  // Backups legados podem conter saldo negativo real (estoque em falta). Preserve-o
  // durante a restauracao; operacoes normais continuam exigindo saldo >= 0.
  const quantity=Number(record.quantity);
  const isImportedStock = String(record.source || "").toLowerCase().includes("controle estoque") || String(record.notes || "").toLowerCase().includes("importado da planilha");
  const validImportedQuantity=(allowNegativeQuantity || isImportedStock) && Number.isFinite(quantity);
  if(!validImportedQuantity&&!isNonNegativeNumber(record.quantity)) throw businessValidationError("invalid_stock_quantity");
  if(record.averageCost!==undefined&&!isNonNegativeNumber(record.averageCost)) throw businessValidationError("invalid_stock_cost");
}
function validateStockMovement(record) {
  if(!record||typeof record!=="object") throw businessValidationError("invalid_stock_movement");
  if(!String(record.itemId||"").trim()) throw businessValidationError("stock_movement_item_required");
  if(!["entrada","saida","ajuste","transferencia"].includes(String(record.type||""))) throw businessValidationError("invalid_stock_movement_type");
  if(!isPositiveMoney(record.quantity)) throw businessValidationError("invalid_stock_movement_quantity");
  if(!isIsoDate(record.date)) throw businessValidationError("invalid_stock_movement_date");
  if(record.balanceAfter!==undefined&&!isNonNegativeNumber(record.balanceAfter)) throw businessValidationError("negative_stock_balance");
  if(record.totalCost!==undefined&&!isNonNegativeNumber(record.totalCost)) throw businessValidationError("invalid_stock_movement_cost");
}
function validateDomainValue(field,value,options={}) {
  const rows=Array.isArray(value)?value:[value];
  if(field==="transactions") rows.forEach(validateTransaction);
  if(field==="stockItems") rows.forEach((record)=>validateStockItem(record,options));
  if(field==="stockMovements") rows.forEach(validateStockMovement);
}

async function applyPatch(payload){
  const mutationId=String(payload.mutationId||crypto.randomUUID());
  const scopes=Array.isArray(payload.scopes)?payload.scopes:[payload.scopes].filter(Boolean);
  const allowedFields=fieldsForScopes(scopes);
  const allowed=new Set(allowedFields||Object.values(SCOPE_FIELDS).flat());
  SHARED_FIELDS.forEach(f=>allowed.add(f));
  const operations=(Array.isArray(payload.operations)?payload.operations:[]).filter(op=>allowed.has(op?.field));
  const actorId=String(payload.actorId||"");
  const actorRole=String(payload.actorRole||"");
  const operationConfirmation=String(payload.confirmation||"")==="operations-v1";
  return transaction(async client=>{
    // Todas as gravacoes passam pelo mesmo lock curto. A leitura e a mescla sao
    // feitas depois do lock, portanto nunca existe janela TOCTOU entre ler e salvar.
    await acquireWriteLock(client);
    const currentMeta=await meta(client);
    const hasBaseRevision=payload.baseRevision!==undefined&&payload.baseRevision!==null&&payload.baseRevision!=="";
    const requestedBaseRevision=hasBaseRevision?Math.max(0,Number(payload.baseRevision||0)):currentMeta.revision;
    const clientBaseRevision=Math.min(currentMeta.revision,Number.isFinite(requestedBaseRevision)?requestedBaseRevision:currentMeta.revision);
    // Se outro usuario gravou entre a base lida por este navegador e o instante em
    // que o lock foi obtido, devolva os campos desse intervalo no mesmo recibo.
    // Assim o cliente pode avancar ate a nova revisao sem pular commits intermediarios.
    const concurrentFields=clientBaseRevision<currentMeta.revision
      ? await changedFieldsBetween(clientBaseRevision,currentMeta.revision,actorId,actorRole,client)
      : [];
    const dup=await client.query(`select revision from ${T.mutations} where mutation_id=$1`,[mutationId]);
    if(dup.rowCount){
      const response={ok:true,committed:true,duplicate:true,mutationId,operationCount:operations.length,syncedScopes:scopes,...currentMeta};
      if(concurrentFields.length) response.concurrentData=await getStateForActor(concurrentFields,actorId,false,client,actorRole);
      if(operationConfirmation) response.authoritativeOperations=await authoritativeOperationsForRequest(operations,actorId,actorRole,client);
      else response.data=await getStateForActor(allowedFields,actorId,false,client,actorRole);
      return response;
    }
    // Proteção crítica: nunca permita que uma sincronização genérica apague
    // todos os usuários. Exclusões continuam sendo individuais e explícitas.
    const userOps = operations.filter((op) => String(op?.field || "") === "users");
    if (userOps.length) {
      const currentUsersState = await getStateForActor(["users"], actorId, false, client, actorRole);
      const currentUsers = Array.isArray(currentUsersState.users) ? currentUsersState.users : [];
      const deleteOps = userOps.filter((op) => op.type === "delete");
      const replaceOps = userOps.filter((op) => op.type === "replace");
      // Usuários são registros administrativos independentes. Uma sincronização
      // normal deve editar/excluir registros individualmente; replace(users) ou
      // vários deletes na mesma requisição é o padrão clássico de uma lista local
      // desatualizada que chegou vazia e tentaria apagar a base inteira.
      if (replaceOps.length || deleteOps.length > 1) {
        throw businessValidationError("users_bulk_replace_delete_blocked");
      }
      const deleteIds = new Set(deleteOps.map((op) => String(op.id || "")));
      const upsertIds = new Set(userOps.filter((op) => op.type === "upsert").map((op) => String(op.id || "")));
      const remaining = currentUsers.filter((item, idx) => !deleteIds.has(String(item?.id || stableId(item, idx)))).length;
      const newUsers = [...upsertIds].filter((id) => !currentUsers.some((item, idx) => String(item?.id || stableId(item, idx)) === id)).length;
      if (currentUsers.length > 0 && remaining + newUsers === 0) {
        throw businessValidationError("users_mass_delete_blocked");
      }
    }
    const byPhysical=new Map(), changedLogical=new Set(), changedPhysical=new Set();
    for(const op of operations){
      const field=String(op.field||"");
      if(op.type==="replace"||op.type==="upsert") validateDomainValue(field,op.value);
      const resolved=await holderForOperation(op,actorId,actorRole,client);
      if(!byPhysical.has(resolved.key)) byPhysical.set(resolved.key,{...resolved,value:clone(resolved.value),originalValue:clone(resolved.value)});
      const holder=byPhysical.get(resolved.key);
      if(op.type==="replace"){
        let next=clone(op.value);
        const currentChecksum=syncChecksum(holder.value);
        if(op.baseChecksum&&currentChecksum!==String(op.baseChecksum)&&isPlainObject(op.value)&&isPlainObject(holder.value)) {
          next=mergeConcurrentRecord(op.baseValue||{},op.value,holder.value).value;
        }
        if(field==="people"&&Array.isArray(next)) next=await assignClientCodes(next,holder.value,client);
        if(canon(holder.value)!==canon(next)){ holder.value=next; changedLogical.add(field); changedPhysical.add(holder.key); }
        continue;
      }
      if(!Array.isArray(holder.value)) holder.value=[];
      const id=String(op.id||"");
      const index=holder.value.findIndex((item,i)=>stableId(item,i)===id || String(item?.id||"")===id);
      const current=index>=0?holder.value[index]:undefined;
      if(op.type==="delete"){
        // Exclusao explicita e uma intencao de escrita. Se outro usuario editou o
        // registro antes, a exclusao mais recente ainda vence; se ja foi removido,
        // a operacao e idempotente.
        if(index<0) continue;
        holder.value.splice(index,1); changedLogical.add(field); changedPhysical.add(holder.key); continue;
      }
      if(op.type==="upsert"){
        let next=clone(op.value);
        if(index>=0){
          const sameValue = field === "users"
            ? canon(userPublicRecord(current)) === canon(userPublicRecord(next))
            : canon(current) === canon(next);
          if(sameValue) continue;
          const baseMatches = !op.baseChecksum || recordChecksum(field,current)===String(op.baseChecksum);
          if(!baseMatches || !op.baseExists) next=mergeConcurrentRecord(op.baseValue||{},next,current).value;
          if(field==="users") next=preserveUserSecrets(current,next);
          if(field==="people") next=await assignClientCode(next,current,client);
          if(canon(current)===canon(next)) continue;
          holder.value[index]=next;
        } else {
          // Se o registro foi removido depois da base local e este navegador o
          // editou explicitamente, a gravacao mais recente o recria. Isso evita
          // bloquear a fila inteira por um conflito delete-vs-edit.
          if(field==="users") next=preserveUserSecrets(current,next);
          if(field==="people") next=await assignClientCode(next,null,client);
          holder.value.push(next);
        }
        changedLogical.add(field); changedPhysical.add(holder.key);
      }
    }
    if(!changedLogical.size){
      // Mesmo um no-op precisa gerar recibo idempotente. Sem isso, se a resposta
      // se perdesse e outro usuario alterasse o registro antes do retry, a mesma
      // mutationId poderia ser executada novamente como uma escrita real.
      await client.query(`insert into ${T.mutations}(mutation_id,revision,client_id,actor_id,actor_name,actor_username,scopes,changed_fields) values($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb) on conflict(mutation_id) do nothing`,[
        mutationId,currentMeta.revision,String(payload.clientId||""),actorId,String(payload.actorName||""),String(payload.actorUsername||""),JSON.stringify(scopes),JSON.stringify([])
      ]);
      const response={ok:true,committed:true,noChanges:true,mutationId,operationCount:operations.length,syncedScopes:scopes,...currentMeta};
      if(concurrentFields.length) response.concurrentData=await getStateForActor(concurrentFields,actorId,false,client,actorRole);
      if(operationConfirmation) response.authoritativeOperations=await authoritativeOperationsForRequest(operations,actorId,actorRole,client);
      else response.data=await getStateForActor(allowedFields,actorId,false,client,actorRole);
      return response;
    }
    const revision=currentMeta.revision+1;
    for(const physical of changedPhysical){
      const holder=byPhysical.get(physical);
      await client.query(`insert into ${T.fields}(field,data,revision,updated_at) values($1,$2::jsonb,$3,now()) on conflict(field) do update set data=excluded.data,revision=excluded.revision,updated_at=now()`,[holder.physical,JSON.stringify(holder.value),revision]);
      await client.query(`insert into ${T.changes}(revision,field) values($1,$2) on conflict do nothing`,[revision,holder.physical]);
    }
    await client.query(`update ${T.meta} set revision=$1,updated_at=now() where id=1`,[revision]);
    await client.query(`insert into ${T.mutations}(mutation_id,revision,client_id,actor_id,actor_name,actor_username,scopes,changed_fields) values($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb)`,[mutationId,revision,String(payload.clientId||""),actorId,String(payload.actorName||""),String(payload.actorUsername||""),JSON.stringify(scopes),JSON.stringify([...changedLogical])]);
    const activityChanges=[];
    for(const holder of byPhysical.values()){
      if(!changedLogical.has(String(holder.logical||""))) continue;
      activityChanges.push(...diffActivityChanges(String(holder.logical||""),holder.originalValue,holder.value));
    }
    await insertNotifications(client,{mutationId,actor:{actorId,actorName:String(payload.actorName||""),actorUsername:String(payload.actorUsername||"")},events:activityChanges});
    const finalMeta=await meta(client);
    const privateOnly=[...changedLogical].length>0 && [...changedLogical].every(f=>CRM_PRIVATE_FIELDS.has(f));
    const event={type:"state:changed",mutationId,scopes,changedFields:[...changedLogical],actorId,actorName:String(payload.actorName||""),actorUsername:String(payload.actorUsername||""),view:String(payload.view||""),operationCount:operations.length,privateUserId:privateOnly?actorId:"",adminVisible:Boolean(privateOnly&&[...changedLogical].some(f=>CRM_ADMIN_AGGREGATE_FIELDS.has(f))),...finalMeta};
    await client.query("select pg_notify('lumeris_state_changed',$1)",[JSON.stringify(event)]);
    const response={ok:true,committed:true,mutationId,operationCount:operations.length,syncedScopes:scopes,changedFields:[...changedLogical],...finalMeta};
    if(concurrentFields.length) response.concurrentData=await getStateForActor(concurrentFields,actorId,false,client,actorRole);
    if(operationConfirmation) response.authoritativeOperations=await authoritativeOperationsForRequest(operations,actorId,actorRole,client);
    else response.data=await getStateForActor([...changedLogical],actorId,false,client,actorRole);
    return response;
  });
}


function normalizeStockImportToken(value) {
  return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim().replace(/\s+/g, " ");
}
function stockImportIdentity(item) {
  return `${normalizeStockImportToken(item?.internalCode)}::${normalizeStockImportToken(item?.name || item?.description)}`;
}

/**
 * Substitui o catálogo de estoque em uma única transação do banco.
 * O navegador envia as linhas validadas da planilha, mas o servidor escolhe IDs
 * definitivos e faz a correspondência com o catálogo que está efetivamente no banco.
 */
async function replaceStockCatalog(payload = {}, actor = {}) {
  const sourceItems = Array.isArray(payload.items) ? payload.items : [];
  const sourceFile = String(payload.sourceFile || "planilha de estoque").trim().slice(0, 180) || "planilha de estoque";
  const baselineVersion = String(payload.baselineVersion || `manual-${sourceFile}-${Date.now()}`).slice(0, 240);
  if (!sourceItems.length) throw businessValidationError("stock_import_empty");
  if (sourceItems.length > 10000) throw businessValidationError("stock_import_too_many_items");

  const cleanItems = [];
  const seenKeys = new Set();
  for (let index = 0; index < sourceItems.length; index += 1) {
    const source = sourceItems[index] || {};
    const internalCode = String(source.internalCode || source.code || "").trim();
    const name = String(source.name || source.description || "").trim();
    if (!internalCode || !name) throw businessValidationError(`stock_import_invalid_item_row_${source.sourceRow || index + 2}`);
    const key = stockImportIdentity({ internalCode, name });
    if (seenKeys.has(key)) throw businessValidationError(`stock_import_duplicate_item_${source.sourceRow || index + 2}`);
    seenKeys.add(key);
    const quantity = Number(source.quantity);
    const minQuantity = Number(source.minQuantity ?? 0);
    const maxQuantity = Number(source.maxQuantity ?? 0);
    const averageCost = Number(source.averageCost ?? source.lastPurchaseCost ?? 0);
    if (!Number.isFinite(quantity)) throw businessValidationError(`stock_import_invalid_quantity_row_${source.sourceRow || index + 2}`);
    if (![minQuantity, maxQuantity, averageCost].every((value) => Number.isFinite(value) && value >= 0)) {
      throw businessValidationError(`stock_import_invalid_numeric_row_${source.sourceRow || index + 2}`);
    }
    cleanItems.push({
      internalCode, name, description: String(source.description || name).trim(),
      category: String(source.category || "SEM CATEGORIA").trim() || "SEM CATEGORIA",
      unit: String(source.unit || "unidade"), quantity, minQuantity, maxQuantity,
      averageCost, lastPurchaseCost: Number(source.lastPurchaseCost ?? averageCost),
      sourceRow: source.sourceRow || index + 2,
    });
  }

  const mutationId = String(payload.mutationId || `stock-import-${crypto.randomUUID()}`);
  return transaction(async (client) => {
    await acquireWriteLock(client);
    const currentMeta = await meta(client);
    const duplicate = await client.query(`select revision from ${T.mutations} where mutation_id=$1 limit 1`, [mutationId]);
    const fieldsToRead = ["stockItems", "stockMovements", "stockLocations", "stockBaselineVersion", "stockManualImportAt", "stockManualImportSource", "stockCatalogMigrationVersion"];
    // A resposta da importação precisa conter apenas os campos necessários para
    // confirmar o catálogo. Devolver a base inteira do ERP aqui aumenta muito a
    // resposta e pode fazer o navegador abortar antes de receber a confirmação.
    const responseFields = fieldsToRead.filter((field) => field !== "stockMovements");
    const rows = await client.query(`select field,data from ${T.fields} where field=any($1::text[])`, [fieldsToRead]);
    const current = Object.fromEntries(rows.rows.map((row) => [row.field, row.data]));
    const previousItems = Array.isArray(current.stockItems) ? clone(current.stockItems) : [];
    const previousLocations = Array.isArray(current.stockLocations) ? clone(current.stockLocations) : [];

    if (duplicate.rowCount) {
      return {
        ok: true, committed: true, duplicate: true, mutationId,
        importedCount: cleanItems.length, updatedCount: 0,
        removedCount: 0, total: previousItems.length,
        preservedMovements: Array.isArray(current.stockMovements) ? current.stockMovements.length : 0,
        data: await getStateForActor(responseFields, String(actor.actorId || ""), false, client, String(actor.actorRole || "")),
        ...currentMeta,
      };
    }

    const now = new Date().toISOString();
    let locations = previousLocations;
    let mainLocation = locations.find((location) => normalizeStockImportToken(location?.name) === "ESTOQUE PRINCIPAL");
    let createdLocation = false;
    if (!mainLocation) {
      mainLocation = { id: crypto.randomUUID(), name: "Estoque principal", description: "Local criado pela importação da planilha de estoque.", active: true, createdAt: now };
      locations = [...locations, mainLocation];
      createdLocation = true;
    }

    const existingByKey = new Map();
    previousItems.forEach((item) => {
      const key = stockImportIdentity(item);
      if (!existingByKey.has(key)) existingByKey.set(key, []);
      existingByKey.get(key).push(item);
    });
    const usedIds = new Set();
    let updatedCount = 0;
    const replacementItems = cleanItems.map((source) => {
      const candidates = existingByKey.get(stockImportIdentity(source)) || [];
      const existing = candidates.find((item) => item?.id && !usedIds.has(String(item.id))) || null;
      const id = String(existing?.id || crypto.randomUUID());
      if (existing) { usedIds.add(id); updatedCount += 1; }
      const record = {
        ...(existing || {}),
        id,
        internalCode: source.internalCode,
        barcode: existing?.barcode || "",
        name: source.name,
        description: source.description,
        category: source.category,
        subcategory: existing?.subcategory || "",
        brand: existing?.brand || "",
        model: existing?.model || "",
        unit: source.unit || existing?.unit || "unidade",
        primarySupplierId: existing?.primarySupplierId || "",
        locationId: existing?.locationId || mainLocation.id,
        quantity: source.quantity,
        minQuantity: source.minQuantity,
        maxQuantity: source.maxQuantity,
        averageCost: source.averageCost,
        lastPurchaseCost: source.lastPurchaseCost,
        active: true,
        notes: `Importado da planilha ${sourceFile}.`,
        source: sourceFile,
        sourceRow: source.sourceRow,
        createdAt: existing?.createdAt || now,
        updatedAt: now,
        inventorySnapshotAt: now,
      };
      validateStockItem(record, { allowNegativeQuantity: true });
      return record;
    });

    const nextValues = new Map([
      ["stockItems", replacementItems],
      ["stockLocations", locations],
      ["stockBaselineVersion", baselineVersion],
      ["stockManualImportAt", now],
      ["stockManualImportSource", sourceFile],
    ]);
    if (payload.migrationVersion) nextValues.set("stockCatalogMigrationVersion", String(payload.migrationVersion).slice(0, 240));
    const changedFields = [];
    for (const [field, value] of nextValues) {
      if (canon(current[field]) !== canon(value)) changedFields.push(field);
    }
    if (!changedFields.length) changedFields.push("stockManualImportAt");
    const revision = currentMeta.revision + 1;
    for (const field of changedFields) {
      const value = nextValues.get(field);
      await client.query(
        `insert into ${T.fields}(field,data,revision,updated_at) values($1,$2::jsonb,$3,now()) on conflict(field) do update set data=excluded.data,revision=excluded.revision,updated_at=now()`,
        [field, JSON.stringify(value), revision]
      );
      await client.query(`insert into ${T.changes}(revision,field) values($1,$2) on conflict do nothing`, [revision, field]);
    }
    await client.query(`update ${T.meta} set revision=$1,updated_at=now() where id=1`, [revision]);
    await client.query(
      `insert into ${T.mutations}(mutation_id,revision,client_id,actor_id,actor_name,actor_username,scopes,changed_fields) values($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb)`,
      [mutationId, revision, String(actor.clientId || ""), String(actor.actorId || ""), String(actor.actorName || ""), String(actor.actorUsername || ""), JSON.stringify(["estoque"]), JSON.stringify(changedFields)]
    );
    await insertNotifications(client,{mutationId,actor,events:diffActivityChanges("stockItems",previousItems,replacementItems)});
    const finalMeta = await meta(client);
    const event = { type: "state:changed", mutationId, scopes: ["estoque"], changedFields, actorId: String(actor.actorId || ""), actorName: String(actor.actorName || ""), actorUsername: String(actor.actorUsername || ""), view: "stock.import", operationCount: replacementItems.length };
    await client.query("select pg_notify('lumeris_state_changed',$1)", [JSON.stringify(event)]);
    return {
      ok: true, committed: true, mutationId,
      importedCount: Math.max(0, replacementItems.length - updatedCount), updatedCount,
      removedCount: Math.max(0, previousItems.length - updatedCount), total: replacementItems.length,
      previousTotal: previousItems.length,
      preservedMovements: Array.isArray(current.stockMovements) ? current.stockMovements.length : 0,
      createdLocation,
      data: await getStateForActor(responseFields, String(actor.actorId || ""), false, client, String(actor.actorRole || "")),
      ...finalMeta,
    };
  });
}

async function commitWorkflowMutation({ mutationId, actor = {}, scopes = [], fields = [], mutate }) {
  const id = String(mutationId || crypto.randomUUID());
  const logicalFields = [...new Set(fields.map((field)=>String(field||"")).filter(Boolean))];
  if (!logicalFields.length) throw businessValidationError("workflow_fields_required");
  return transaction(async (client) => {
    await acquireWriteLock(client);
    const currentMeta = await meta(client);
    const duplicate = await client.query(`select revision from ${T.mutations} where mutation_id=$1 limit 1`, [id]);
    const current = {};
    for (const field of logicalFields) {
      const row = await client.query(`select data from ${T.fields} where field=$1`, [field]);
      current[field] = row.rowCount ? clone(row.rows[0].data) : [];
    }
    if (duplicate.rowCount) {
      return { ok:true, committed:true, duplicate:true, mutationId:id, changedFields:[], data:current, ...currentMeta };
    }
    const next = await mutate(clone(current), client);
    const changedFields = [];
    for (const field of logicalFields) {
      if (canon(current[field]) !== canon(next[field])) changedFields.push(field);
    }
    if (!changedFields.length) {
      await client.query(`insert into ${T.mutations}(mutation_id,revision,client_id,actor_id,actor_name,actor_username,scopes,changed_fields) values($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb) on conflict(mutation_id) do nothing`, [
        id,currentMeta.revision,String(actor.clientId||""),String(actor.actorId||""),String(actor.actorName||""),String(actor.actorUsername||""),JSON.stringify(scopes),JSON.stringify([])
      ]);
      return { ok:true, committed:true, noChanges:true, mutationId:id, changedFields:[], data:next, ...currentMeta };
    }
    const revision = currentMeta.revision + 1;
    for (const field of changedFields) {
      await client.query(`insert into ${T.fields}(field,data,revision,updated_at) values($1,$2::jsonb,$3,now()) on conflict(field) do update set data=excluded.data,revision=excluded.revision,updated_at=now()`, [field, JSON.stringify(next[field]), revision]);
      await client.query(`insert into ${T.changes}(revision,field) values($1,$2) on conflict do nothing`, [revision, field]);
    }
    await client.query(`update ${T.meta} set revision=$1,updated_at=now() where id=1`, [revision]);
    await client.query(`insert into ${T.mutations}(mutation_id,revision,client_id,actor_id,actor_name,actor_username,scopes,changed_fields) values($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb)`, [
      id,revision,String(actor.clientId||""),String(actor.actorId||""),String(actor.actorName||""),String(actor.actorUsername||""),JSON.stringify(scopes),JSON.stringify(changedFields)
    ]);
    const activityChanges=changedFields.flatMap((field)=>diffActivityChanges(field,current[field],next[field]));
    await insertNotifications(client,{mutationId:id,actor,events:activityChanges});
    const finalMeta = await meta(client);
    await client.query("select pg_notify('lumeris_state_changed',$1)", [JSON.stringify({
      type:"state:changed",mutationId:id,scopes,changedFields,actorId:String(actor.actorId||""),actorName:String(actor.actorName||""),actorUsername:String(actor.actorUsername||""),view:String(actor.view||""),operationCount:changedFields.length,...finalMeta
    })]);
    return { ok:true, committed:true, mutationId:id, changedFields, data:Object.fromEntries(logicalFields.map((field)=>[field,next[field]])), ...finalMeta };
  });
}

async function deleteProject(projectId, actor={}) {
  const id=String(projectId||"").trim();
  if(!id) throw businessValidationError("project_required");
  if(String(actor.actorRole||"")!=="administrador") throw Object.assign(new Error("forbidden"),{code:"forbidden",statusCode:403});
  const fields=["projects","costCenters","transactions","bankMovements","invoices","protocols","protocolHistory","installations","stockMovements","materialRequests","projectSectorStatuses"];
  return commitWorkflowMutation({mutationId:String(actor.mutationId||`project-delete-${crypto.randomUUID()}`),actor,scopes:["projetos","financeiro","protocolo","estoque"],fields,mutate:async(current)=>{
    const projects=Array.isArray(current.projects)?current.projects:[];
    if(!projects.some((item)=>String(item?.id||"")===id)) throw Object.assign(new Error("project_not_found"),{code:"project_not_found",statusCode:404});
    const unlink=(items)=>Array.isArray(items)?items.map((item)=>{
      if(!item||typeof item!=="object") return item;
      const next=clone(item);
      if(String(next.projectId||"")===id) next.projectId="";
      if(Array.isArray(next.allocations)) next.allocations=next.allocations.filter((allocation)=>String(allocation?.projectId||"")!==id);
      if(Array.isArray(next.history)) next.history=next.history.filter((entry)=>String(entry?.projectId||"")!==id);
      return next;
    }):[];
    current.projects=projects.filter((item)=>String(item?.id||"")!==id);
    current.costCenters=Array.isArray(current.costCenters)?current.costCenters.filter((item)=>String(item?.projectId||"")!==id):[];
    for(const field of ["transactions","bankMovements","invoices","protocols","protocolHistory","installations","stockMovements","materialRequests","projectSectorStatuses"]) current[field]=unlink(current[field]);
    return current;
  }});
}

async function arrayFieldItemsByKey(field, key, value, client=db()) {
  const r=await client.query(`select item from ${T.fields} f cross join lateral jsonb_array_elements(case when jsonb_typeof(f.data)='array' then f.data else '[]'::jsonb end) item where f.field=$1 and jsonb_extract_path_text(item,$2)=$3`,[String(field||""),String(key||""),String(value||"")]);
  return r.rows.map((row)=>row.item);
}
async function arrayFieldItemsByValues(field, key, values, client=db()) {
  const list=[...new Set((Array.isArray(values)?values:[]).map((value)=>String(value||"")).filter(Boolean))];
  if(!list.length)return [];
  const r=await client.query(`select item from ${T.fields} f cross join lateral jsonb_array_elements(case when jsonb_typeof(f.data)='array' then f.data else '[]'::jsonb end) item where f.field=$1 and jsonb_extract_path_text(item,$2)=any($3::text[])`,[String(field||""),String(key||""),list]);
  return r.rows.map((row)=>row.item);
}
async function getProjectOverviewSnapshot(projectId, client=db()) {
  const id=String(projectId||"").trim();
  if(!id)return null;
  const projects=await arrayFieldItemsByKey("projects","id",id,client);
  const project=projects[0]||null;
  if(!project)return null;
  const [projectSectorStatuses,materialRequests,protocols,installations]=await Promise.all([
    arrayFieldItemsByKey("projectSectorStatuses","projectId",id,client),
    arrayFieldItemsByKey("materialRequests","projectId",id,client),
    arrayFieldItemsByKey("protocols","projectId",id,client),
    arrayFieldItemsByKey("installations","projectId",id,client),
  ]);
  const protocolHistory=await arrayFieldItemsByValues("protocolHistory","protocolId",protocols.map((item)=>item?.id),client);
  return {project,projectSectorStatuses,materialRequests,protocols,protocolHistory,installations};
}

async function updateProjectSectorStatus(payload={}, actor={}) {
  const projectId=String(payload.projectId||"").trim();
  const sector=String(payload.sector||"").trim();
  const stage=String(payload.stage||"").trim();
  const description=String(payload.description||"").trim().slice(0,700);
  if(!projectId) throw businessValidationError("project_required");
  if(!sector||!stage) throw businessValidationError("sector_stage_required");
  const expectedDateValue=String(payload.expectedDate||"").trim();
  const actualDateValue=String(payload.actualDate||"").trim();
  const expectedDate=isIsoDate(expectedDateValue)?expectedDateValue:"";
  const actualDate=isIsoDate(actualDateValue)?actualDateValue:"";
  return commitWorkflowMutation({mutationId:String(payload.mutationId||`project-status-${crypto.randomUUID()}`),actor,scopes:[`status:${sector}`],fields:["projectSectorStatuses"],mutate:async(current,client)=>{
    const projectRow=await client.query(`select data from ${T.fields} where field='projects'`);
    const projects=Array.isArray(projectRow.rows[0]?.data)?projectRow.rows[0].data:[];
    if(!projects.some((item)=>String(item?.id||"")===projectId)) throw Object.assign(new Error("project_not_found"),{code:"project_not_found",statusCode:404});
    const rows=Array.isArray(current.projectSectorStatuses)?current.projectSectorStatuses:[];
    const recordId=`${projectId}:${sector}`;
    const matches=rows.filter((item)=>String(item?.id||"")===recordId || (String(item?.projectId||"")===projectId&&String(item?.sector||"").trim().toLowerCase()===sector));
    const freshness=(item)=>{const history=Array.isArray(item?.history)?item.history:[];const last=history.length?history[history.length-1]:null;const time=new Date(String(item?.updatedAt||last?.changedAt||item?.actualDate||item?.createdAt||"")).getTime();return Number.isFinite(time)?time:0;};
    const previous=matches.slice().sort((a,b)=>freshness(b)-freshness(a))[0]||null;
    const now=new Date().toISOString();
    const history=[...(Array.isArray(previous?.history)?previous.history:[]),{id:crypto.randomUUID(),from:previous?.stage||"",to:stage,description,expectedDate,actualDate,changedAt:now,changedBy:String(actor.actorName||actor.actorUsername||""),changedById:String(actor.actorId||"")}].slice(-100);
    const next={...(previous||{}),id:recordId,projectId,sector,stage,description,expectedDate,actualDate,updatedAt:now,updatedBy:String(actor.actorName||actor.actorUsername||""),updatedById:String(actor.actorId||""),history};
    current.projectSectorStatuses=[...rows.filter((item)=>!(String(item?.id||"")===recordId || (String(item?.projectId||"")===projectId&&String(item?.sector||"").trim().toLowerCase()===sector))),next];
    return current;
  }});
}

async function createMaterialRequest(payload={}, actor={}) {
  const projectId=String(payload.projectId||"").trim();
  const installationId=String(payload.installationId||"").trim();
  const notes=String(payload.notes||"").trim().slice(0,600);
  const requestedItems=(Array.isArray(payload.items)?payload.items:[]).map((item)=>({itemId:String(item?.itemId||"").trim(),quantity:Number(item?.quantity||0)})).filter((item)=>item.itemId&&Number.isFinite(item.quantity)&&item.quantity>0);
  if(!projectId) throw businessValidationError("project_required");
  if(!installationId) throw businessValidationError("installation_required");
  if(!requestedItems.length) throw businessValidationError("material_request_items_required");
  return commitWorkflowMutation({mutationId:String(payload.mutationId||`material-request-${crypto.randomUUID()}`),actor,scopes:["material-request"],fields:["materialRequests"],mutate:async(current,client)=>{
    const projectRow=await client.query(`select data from ${T.fields} where field='projects'`);
    const projects=Array.isArray(projectRow.rows[0]?.data)?projectRow.rows[0].data:[];
    if(!projects.some((item)=>String(item?.id||"")===projectId)) throw Object.assign(new Error("project_not_found"),{code:"project_not_found",statusCode:404});
    const stockRow=await client.query(`select data from ${T.fields} where field='stockItems'`);
    const stockItems=Array.isArray(stockRow.rows[0]?.data)?stockRow.rows[0].data:[];
    const requestItems=requestedItems.map((item)=>{
      const stock=stockItems.find((row)=>String(row?.id||"")===item.itemId);
      if(!stock) throw businessValidationError("material_not_found");
      return {...item,itemName:String(stock.name||stock.description||item.itemId),unit:String(stock.unit||"")};
    });
    const rows=Array.isArray(current.materialRequests)?current.materialRequests:[];
    const existingId=String(payload.id||"").trim();
    const existingIndex=existingId?rows.findIndex((item)=>String(item?.id||"")===existingId):-1;
    const existing=existingIndex>=0?rows[existingIndex]:null;
    if(existing&&String(existing.status||"")==="atendida") throw businessValidationError("material_request_already_fulfilled");
    const now=new Date().toISOString();
    const request={...(existing||{}),id:existingId||crypto.randomUUID(),projectId,installationId,status:"pendente",notes,items:requestItems,requestedAt:existing?.requestedAt||now,updatedAt:now,requestedBy:String(actor.actorName||actor.actorUsername||""),requestedById:String(actor.actorId||""),fulfilledAt:"",fulfilledBy:"",stockMovementIds:[]};
    if(existingIndex>=0) rows[existingIndex]=request; else rows.push(request);
    current.materialRequests=rows;
    return current;
  }});
}

async function fulfillMaterialRequest(payload={}, actor={}) {
  const requestId=String(payload.requestId||"").trim();
  if(!requestId) throw businessValidationError("material_request_required");
  const movementDate=String(payload.date||new Date().toISOString().slice(0,10)).slice(0,10);
  if(!isIsoDate(movementDate)) throw businessValidationError("invalid_stock_movement_date");
  const createdTransactions=[];
  const result=await commitWorkflowMutation({mutationId:String(payload.mutationId||`material-fulfill-${crypto.randomUUID()}`),actor,scopes:["estoque","material-request","financeiro","projetos"],fields:["materialRequests","stockItems","stockMovements","transactions","projects"],mutate:async(current)=>{
    const requests=Array.isArray(current.materialRequests)?current.materialRequests:[];
    const index=requests.findIndex((item)=>String(item?.id||"")===requestId);
    if(index<0) throw Object.assign(new Error("material_request_not_found"),{code:"material_request_not_found",statusCode:404});
    const request=requests[index];
    if(String(request.status||"")==="atendida") return current;
    const projectId=String(request.projectId||"");
    const projects=Array.isArray(current.projects)?current.projects:[];
    const project=projects.find((row)=>String(row?.id||"")===projectId);
    if(!projectId || !project) throw businessValidationError("project_not_found");
    const opportunities=Array.isArray(current.opportunities)?current.opportunities:[];
    const opportunity=opportunities.find((row)=>String(row?.id||"")===String(project.opportunityId||"")||String(row?.projectId||"")===projectId);
    const stockItems=Array.isArray(current.stockItems)?current.stockItems:[];
    const movements=Array.isArray(current.stockMovements)?current.stockMovements:[];
    const transactions=Array.isArray(current.transactions)?current.transactions:[];
    const movementIds=[];
    for(const requested of Array.isArray(request.items)?request.items:[]){
      const item=stockItems.find((row)=>String(row?.id||"")===String(requested?.itemId||""));
      if(!item) throw businessValidationError("material_not_found");
      const qty=Number(requested?.quantity||0);
      if(!(qty>0)) throw businessValidationError("invalid_stock_movement_quantity");
      const before=Number(item.quantity||0);
      if(qty>before+0.000001) throw Object.assign(new Error(`insufficient_stock:${item.name||item.id}`),{code:"insufficient_stock",statusCode:409,details:{itemId:item.id,available:before,requested:qty}});
      const after=Math.round((before-qty)*1000000)/1000000;
      // O custo unitário da planilha pode estar salvo em campos diferentes conforme
      // a versão do cadastro. Use a mesma prioridade do fluxo de saída manual e,
      // se o cadastro não tiver custo médio, recupere a última entrada valorizada.
      const itemCostCandidates=[item.averageCost,item.lastPurchaseCost,item.unitCost,item.cost,item.unitValue,item.value];
      let unitCost=0;
      for(const candidate of itemCostCandidates){
        const numeric=Number(candidate);
        if(Number.isFinite(numeric)&&numeric>0){unitCost=numeric;break;}
      }
      if(!(unitCost>0)){
        const lastPricedMovement=movements.filter((movement)=>String(movement?.itemId||"")===String(item.id||"")&&Number(movement?.unitCost||0)>0).sort((a,b)=>String(b.date||b.createdAt||"").localeCompare(String(a.date||a.createdAt||"")))[0];
        if(lastPricedMovement) unitCost=Number(lastPricedMovement.unitCost||0);
      }
      unitCost=Math.max(0,Number.isFinite(unitCost)?unitCost:0);
      if(!(unitCost>0)) throw businessValidationError("stock_item_cost_missing");
      const totalCost=Math.round(qty*unitCost*100)/100;
      item.quantity=after; item.updatedAt=new Date().toISOString();
      const movementId=crypto.randomUUID(); movementIds.push(movementId);
      let transactionId="";
      // O custo entra no Controle Financeiro do projeto como no fluxo manual de saída.
      // Itens sem custo médio geram movimento de estoque, mas não uma conta financeira de valor zero.
      if(totalCost>0){
        transactionId=crypto.randomUUID();
        const now=new Date().toISOString();
        const transaction={
          id:transactionId,type:"pagar",personId:"",
          description:`Consumo de estoque: ${String(item.name||item.description||item.id)} (${qty} ${String(item.unit||"unidade")})`,
          category:String(item.category||"Material de estoque"),dreGroup:"despesas_operacionais",
          dueDate:movementDate,amount:totalCost,status:"pago",paidDate:"",
          notes:"Gerado automaticamente pela saída de estoque para projeto via solicitação de materiais.",
          source:"stock_exit",directProjectCost:true,stockItemId:String(item.id),stockQuantity:qty,stockUnitCost:unitCost,
          businessUnit:String(project.businessUnit||project.companyBrand||opportunity?.businessUnit||opportunity?.postWinSettings?.businessUnit||"lumeris"),
          projectId,allocations:[{projectId,amount:totalCost}],
          processId:String(project.processId||opportunity?.processId||""),opportunityId:String(opportunity?.id||project.opportunityId||""),
          contractId:String(project.contractId||opportunity?.contractId||""),protocolId:String(project.protocolId||""),
          installationId:String(request.installationId||project.installationId||""),saleId:String(project.saleId||opportunity?.saleId||""),
          installmentNumber:"",installmentTotal:"",bankMovementId:"",invoiceId:"",createdAt:now,updatedAt:now,
        };
        transactions.push(transaction);
        createdTransactions.push(transaction);
      }
      movements.push({id:movementId,itemId:item.id,itemName:String(item.name||item.description||item.id),type:"saida",date:movementDate,quantity:qty,unitCost,totalCost,balanceBefore:before,balanceAfter:after,projectId,installationId:String(request.installationId||""),materialRequestId:requestId,transactionId,exitType:"consumo_projeto",reason:"Atendimento de solicitação de materiais",recipientName:String(payload.recipientName||""),notes:String(payload.notes||"Solicitação atendida pelo estoque.").slice(0,300),createdAt:new Date().toISOString()});
    }
    const fulfilledAt=new Date().toISOString();
    requests[index]={...request,status:"atendida",fulfilledAt,fulfilledBy:String(actor.actorName||actor.actorUsername||""),fulfilledById:String(actor.actorId||""),stockMovementIds:movementIds,updatedAt:fulfilledAt};
    project.stockEnabled=true;
    project.stockCostRealized=Math.round(transactions.filter((entry)=>entry.type==="pagar"&&entry.directProjectCost&&String(entry.projectId||"")===projectId).reduce((total,entry)=>total+Number(entry.amount||0),0)*100)/100;
    project.updatedAt=fulfilledAt;
    current.materialRequests=requests; current.stockItems=stockItems; current.stockMovements=movements; current.transactions=transactions; current.projects=projects;
    return current;
  }});
  // Não retornar a carteira financeira inteira para o usuário do Estoque. A resposta
  // traz somente as novas transações desta baixa; o servidor já grava a carteira completa.
  if(result?.data && typeof result.data==="object") delete result.data.transactions;
  result.createdTransactions=createdTransactions;
  return result;
}


async function setStockPurchasePolicy(payload={}, actor={}) {
  if(String(actor.actorRole||"")!=="administrador") throw Object.assign(new Error("forbidden"),{code:"forbidden",statusCode:403});
  const monthlyLimit=Number(payload.monthlyLimit||0);
  if(!Number.isFinite(monthlyLimit)||monthlyLimit<0) throw businessValidationError("invalid_stock_purchase_limit");
  return commitWorkflowMutation({mutationId:String(payload.mutationId||`stock-policy-${crypto.randomUUID()}`),actor,scopes:["estoque","financeiro"],fields:["stockPurchasePolicy"],mutate:async(current)=>{
    current.stockPurchasePolicy={monthlyLimit:Math.round(monthlyLimit*100)/100,updatedAt:new Date().toISOString(),updatedById:String(actor.actorId||""),updatedBy:String(actor.actorName||actor.actorUsername||"")};
    return current;
  }});
}

async function createStockPurchaseRequest(payload={}, actor={}) {
  const month=String(payload.month||"").match(/^\d{4}-\d{2}$/)?String(payload.month):new Date().toISOString().slice(0,7);
  const itemId=String(payload.itemId||"").trim();
  const quantity=Number(payload.quantity||0);
  const unitCost=Number(payload.unitCost||0);
  const mutationId=String(payload.mutationId||`stock-purchase-${crypto.randomUUID()}`);
  if(!itemId) throw businessValidationError("stock_movement_item_required");
  if(!(quantity>0)) throw businessValidationError("invalid_stock_movement_quantity");
  if(!Number.isFinite(unitCost)||unitCost<0) throw businessValidationError("invalid_stock_cost");
  return commitWorkflowMutation({mutationId,actor,scopes:["estoque","financeiro"],fields:["stockItems","stockPurchasePolicy","stockPurchaseRequests"],mutate:async(current)=>{
    const items=Array.isArray(current.stockItems)?current.stockItems:[];
    if(!items.some((item)=>String(item?.id||"")===itemId)) throw businessValidationError("material_not_found");
    const policy=current.stockPurchasePolicy&&typeof current.stockPurchasePolicy==="object"?current.stockPurchasePolicy:{monthlyLimit:0};
    const limit=Number(policy.monthlyLimit||0);
    const requestedAmount=Math.round(quantity*unitCost*100)/100;
    const requests=Array.isArray(current.stockPurchaseRequests)?current.stockPurchaseRequests:[];
    const monthCommitted=requests.filter((row)=>String(row?.month||"")===month&&["aprovada","parcialmente_recebida","recebida"].includes(String(row?.status||""))).reduce((sum,row)=>sum+Number(row.approvedAmount||row.requestedAmount||0),0);
    const status=limit>0&&monthCommitted+requestedAmount>limit?"pendente_aprovacao":"aprovada";
    const now=new Date().toISOString();
    const request={id:crypto.randomUUID(),mutationId,month,itemId,quantity,unitCost:Math.round(unitCost*100)/100,requestedAmount,approvedAmount:status==="aprovada"?requestedAmount:0,receivedQuantity:0,receivedAmount:0,status,notes:String(payload.notes||"").slice(0,600),createdAt:now,updatedAt:now,requestedById:String(actor.actorId||""),requestedBy:String(actor.actorName||actor.actorUsername||"")};
    requests.push(request); current.stockPurchaseRequests=requests; return current;
  }});
}

async function decideStockPurchaseRequest(payload={}, actor={}) {
  if(String(actor.actorRole||"")!=="administrador") throw Object.assign(new Error("forbidden"),{code:"forbidden",statusCode:403});
  const requestId=String(payload.requestId||"").trim();
  const decision=String(payload.decision||"");
  if(!requestId) throw businessValidationError("stock_purchase_request_required");
  if(!["aprovada","rejeitada","cancelada"].includes(decision)) throw businessValidationError("invalid_stock_purchase_decision");
  return commitWorkflowMutation({mutationId:String(payload.mutationId||`stock-purchase-decision-${crypto.randomUUID()}`),actor,scopes:["estoque","financeiro"],fields:["stockPurchaseRequests"],mutate:async(current)=>{
    const requests=Array.isArray(current.stockPurchaseRequests)?current.stockPurchaseRequests:[];
    const index=requests.findIndex((row)=>String(row?.id||"")===requestId);
    if(index<0) throw Object.assign(new Error("stock_purchase_request_not_found"),{code:"stock_purchase_request_not_found",statusCode:404});
    const row=requests[index];
    const approvedAmount=decision==="aprovada"?Math.round(Number(row.requestedAmount||0)*100)/100:Number(row.approvedAmount||0);
    requests[index]={...row,status:decision,approvedAmount,updatedAt:new Date().toISOString(),decidedById:String(actor.actorId||""),decidedBy:String(actor.actorName||actor.actorUsername||""),decisionNote:String(payload.notes||"").slice(0,300)};
    current.stockPurchaseRequests=requests; return current;
  }});
}

async function recordStockEntry(payload={}, actor={}) {
  const date=String(payload.date||new Date().toISOString().slice(0,10)).slice(0,10);
  if(!isIsoDate(date)) throw businessValidationError("invalid_stock_movement_date");
  const lines=(Array.isArray(payload.items)?payload.items:[]).map((row)=>({itemId:String(row?.itemId||"").trim(),quantity:Number(row?.quantity||0),unitCost:Number(row?.unitCost||0)})).filter((row)=>row.itemId&&Number.isFinite(row.quantity)&&row.quantity>0&&Number.isFinite(row.unitCost)&&row.unitCost>=0);
  if(!lines.length) throw businessValidationError("stock_entry_items_required");
  const purchaseRequestId=String(payload.purchaseRequestId||"").trim();
  return commitWorkflowMutation({mutationId:String(payload.mutationId||`stock-entry-${crypto.randomUUID()}`),actor,scopes:["estoque","financeiro"],fields:["stockItems","stockMovements","stockPurchaseRequests","transactions"],mutate:async(current)=>{
    const stockItems=Array.isArray(current.stockItems)?current.stockItems:[];
    const movements=Array.isArray(current.stockMovements)?current.stockMovements:[];
    const requests=Array.isArray(current.stockPurchaseRequests)?current.stockPurchaseRequests:[];
    const transactions=Array.isArray(current.transactions)?current.transactions:[];
    let purchaseRequest=null;
    if(purchaseRequestId){
      purchaseRequest=requests.find((row)=>String(row?.id||"")===purchaseRequestId);
      if(!purchaseRequest) throw Object.assign(new Error("stock_purchase_request_not_found"),{code:"stock_purchase_request_not_found",statusCode:404});
      if(String(purchaseRequest.status||"")!=="aprovada"&&String(purchaseRequest.status||"")!=="parcialmente_recebida") throw businessValidationError("stock_purchase_request_not_approved");
    }
    const totals=new Map();
    for(const line of lines) totals.set(line.itemId,(totals.get(line.itemId)||0)+line.quantity);
    for(const [itemId,quantity] of totals){
      const item=stockItems.find((row)=>String(row?.id||"")===itemId);
      if(!item) throw businessValidationError("material_not_found");
      if(purchaseRequest){
        const remaining=Number(purchaseRequest.quantity||0)-Number(purchaseRequest.receivedQuantity||0);
        if(quantity>remaining+0.000001) throw businessValidationError("stock_purchase_request_quantity_exceeded");
        const lineCost=lines.filter((row)=>row.itemId===itemId).reduce((sum,row)=>sum+row.quantity*row.unitCost,0);
        if(purchaseRequest.receivedAmount+lineCost>Number(purchaseRequest.approvedAmount||0)+0.01) throw businessValidationError("stock_purchase_request_amount_exceeded");
      }
    }
    const now=new Date().toISOString();
    const batchId=String(payload.batchId||payload.invoiceId||payload.mutationId||crypto.randomUUID());
    let receivedQuantity=0,receivedAmount=0;
    for(const line of lines){
      const item=stockItems.find((row)=>String(row?.id||"")===line.itemId);
      const before=Number(item.quantity||0);
      const quantity=line.quantity;
      const unitCost=Math.round(line.unitCost*100)/100;
      const after=Math.round((before+quantity)*1000000)/1000000;
      const previousCost=before>0?Number(item.averageCost||item.lastPurchaseCost||item.unitCost||0)*before:0;
      const averageCost=after>0?Math.round(((previousCost+quantity*unitCost)/after)*100)/100:unitCost;
      item.quantity=after;
      item.averageCost=averageCost;
      item.lastPurchaseCost=unitCost;
      item.updatedAt=now;
      movements.push({id:crypto.randomUUID(),itemId:item.id,itemName:String(item.name||item.description||item.id),type:"entrada",date,quantity,unitCost,totalCost:Math.round(quantity*unitCost*100)/100,balanceBefore:before,balanceAfter:after,batchId,supplierId:String(payload.supplierId||""),invoiceId:String(payload.invoiceId||""),invoiceNumber:String(payload.invoiceNumber||""),transactionId:String(payload.transactionId||""),purchaseRequestId,notes:String(payload.notes||"").slice(0,300),responsibleUserId:String(actor.actorId||""),createdAt:now});
      receivedQuantity+=quantity;receivedAmount+=Math.round(quantity*unitCost*100)/100;
    }
    if(purchaseRequest){
      const index=requests.findIndex((row)=>String(row?.id||"")===purchaseRequestId);
      const nextReceivedQuantity=Number(purchaseRequest.receivedQuantity||0)+receivedQuantity;
      const nextReceivedAmount=Math.round((Number(purchaseRequest.receivedAmount||0)+receivedAmount)*100)/100;
      const fully=nextReceivedQuantity>=Number(purchaseRequest.quantity||0)-0.000001||nextReceivedAmount>=Number(purchaseRequest.approvedAmount||0)-0.01;
      requests[index]={...purchaseRequest,receivedQuantity:nextReceivedQuantity,receivedAmount:nextReceivedAmount,status:fully?"recebida":"parcialmente_recebida",updatedAt:now};
    }
    current.stockItems=stockItems;current.stockMovements=movements;current.stockPurchaseRequests=requests;current.transactions=transactions;
    return current;
  }});
}

async function recordStockExit(payload={}, actor={}) {
  const lines=(Array.isArray(payload.items)?payload.items:[]).map((row)=>({itemId:String(row?.itemId||'').trim(),quantity:Number(row?.quantity||0)})).filter((row)=>row.itemId&&Number.isFinite(row.quantity)&&row.quantity>0);
  if(!lines.length) throw businessValidationError('stock_exit_items_required');
  const date=String(payload.date||new Date().toISOString().slice(0,10)).slice(0,10);
  if(!isIsoDate(date)) throw businessValidationError('invalid_stock_movement_date');
  const exitType=String(payload.exitType||'consumo_interno');
  const projectId=exitType==='consumo_projeto'?String(payload.projectId||'').trim():'';
  if(exitType==='consumo_projeto'&&!projectId) throw businessValidationError('project_required');
  const costCenterName=exitType==='uso_interno'?String(payload.costCenterName||payload.reason||'').trim(): '';
  if(exitType==='uso_interno'&&!costCenterName) throw businessValidationError('cost_center_required');
  const createdTransactions=[];
  const result=await commitWorkflowMutation({mutationId:String(payload.mutationId||`stock-exit-${crypto.randomUUID()}`),actor,scopes:['estoque','financeiro','projetos'],fields:['stockItems','stockMovements','transactions','projects','costCenters'],mutate:async(current)=>{
    const stockItems=Array.isArray(current.stockItems)?current.stockItems:[];
    const movements=Array.isArray(current.stockMovements)?current.stockMovements:[];
    const transactions=Array.isArray(current.transactions)?current.transactions:[];
    const projects=Array.isArray(current.projects)?current.projects:[];
    const costCenters=Array.isArray(current.costCenters)?current.costCenters:[];
    const project=projectId?projects.find((row)=>String(row?.id||'')===projectId):null;
    if(projectId&&!project) throw Object.assign(new Error('project_not_found'),{code:'project_not_found',statusCode:404});
    let costCenter=null;
    if(costCenterName){
      costCenter=costCenters.find((row)=>String(row?.name||'').trim().toLowerCase()===costCenterName.toLowerCase());
      if(!costCenter){
        costCenter={id:crypto.randomUUID(),name:costCenterName,businessUnit:String(payload.businessUnit||'lumeris'),active:true,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};
        costCenters.push(costCenter);
      }
    }
    const totals=new Map(); for(const line of lines) totals.set(line.itemId,(totals.get(line.itemId)||0)+line.quantity);
    for(const [itemId,qty] of totals){const item=stockItems.find((row)=>String(row?.id||'')===itemId); if(!item) throw businessValidationError('material_not_found'); if(qty>Number(item.quantity||0)+0.000001) throw Object.assign(new Error('insufficient_stock'),{code:'insufficient_stock',statusCode:409,details:{itemId,available:Number(item.quantity||0),requested:qty}});}
    const now=new Date().toISOString();
    for(const line of lines){
      const item=stockItems.find((row)=>String(row?.id||'')===line.itemId);
      const before=Number(item.quantity||0), qty=line.quantity, after=Math.round((before-qty)*1000000)/1000000;
      const candidates=[item.averageCost,item.lastPurchaseCost,item.unitCost,item.cost,item.unitValue,item.value]; let unitCost=0;
      for(const candidate of candidates){const n=Number(candidate);if(Number.isFinite(n)&&n>0){unitCost=n;break;}}
      if(!(unitCost>0)){const last=movements.filter((m)=>String(m?.itemId||'')===String(item.id||'')&&Number(m?.unitCost||0)>0).sort((a,b)=>String(b.date||b.createdAt||'').localeCompare(String(a.date||a.createdAt||'')))[0];if(last)unitCost=Number(last.unitCost||0);}
      unitCost=Math.max(0,Number.isFinite(unitCost)?unitCost:0); const totalCost=Math.round(qty*unitCost*100)/100;
      item.quantity=after; item.updatedAt=now;
      let transactionId='';
      if(project&&totalCost>0){
        transactionId=crypto.randomUUID();
        const tx={id:transactionId,type:'pagar',personId:'',description:`Consumo de estoque: ${String(item.name||item.description||item.id)} (${qty} ${String(item.unit||'unidade')})`,category:String(item.category||'Material de estoque'),dreGroup:'despesas_operacionais',dueDate:date,amount:totalCost,status:'pago',paidDate:'',notes:'Gerado automaticamente pela saída de estoque para projeto.',source:'stock_exit',directProjectCost:true,stockItemId:String(item.id),stockQuantity:qty,stockUnitCost:unitCost,projectId,allocations:[{projectId,amount:totalCost}],processId:String(project.processId||''),opportunityId:String(project.opportunityId||''),contractId:String(project.contractId||''),protocolId:String(project.protocolId||''),installationId:String(project.installationId||''),saleId:String(project.saleId||''),installmentNumber:'',installmentTotal:'',bankMovementId:'',invoiceId:'',createdAt:now,updatedAt:now};
        transactions.push(tx); createdTransactions.push(tx);
      }
      if(costCenter&&totalCost>0){
        transactionId=crypto.randomUUID();
        const tx={id:transactionId,type:'pagar',personId:'',description:`Consumo interno de estoque: ${String(item.name||item.description||item.id)} (${qty} ${String(item.unit||'unidade')})`,category:String(item.category||'Material de estoque'),dreGroup:'despesas_operacionais',dueDate:date,amount:totalCost,status:'pago',paidDate:date,notes:'Gerado automaticamente pela saída de estoque para uso interno.',source:'stock_exit_internal',directProjectCost:false,stockItemId:String(item.id),stockQuantity:qty,stockUnitCost:unitCost,costCenterId:String(costCenter.id),businessUnit:String(payload.businessUnit||costCenter.businessUnit||'lumeris'),allocations:[{costCenterId:String(costCenter.id),amount:totalCost}],installmentNumber:'',installmentTotal:'',bankMovementId:'',invoiceId:'',createdAt:now,updatedAt:now};
        transactions.push(tx); createdTransactions.push(tx);
      }
      movements.push({id:crypto.randomUUID(),itemId:item.id,itemName:String(item.name||item.description||item.id),type:'saida',date,quantity:qty,unitCost,totalCost,balanceBefore:before,balanceAfter:after,projectId,exitType,reason:String(payload.reason||''),recipientName:String(payload.recipientName||''),transactionId,notes:String(payload.notes||'').slice(0,300),batchId:String(payload.batchId||''),responsibleUserId:String(actor.actorId||''),createdAt:now});
    }
    if(project){project.stockEnabled=true;project.stockCostRealized=Math.round(transactions.filter((tx)=>tx.type==='pagar'&&tx.directProjectCost&&String(tx.projectId||'')===projectId).reduce((sum,tx)=>sum+Number(tx.amount||0),0)*100)/100;project.updatedAt=now;}
    current.stockItems=stockItems; current.stockMovements=movements; current.transactions=transactions; current.projects=projects; current.costCenters=costCenters; return current;
  }});
  if(result?.data&&typeof result.data==='object') delete result.data.transactions;
  result.createdTransactions=createdTransactions;
  return result;
}

async function merge(payload){
  // Compatibilidade com clientes antigos: converte estado/base em operações simples.
  const fields=fieldsForScopes(payload.scopes)||[...new Set([...Object.keys(payload.baseData||{}),...Object.keys(payload.data||{})])];
  const operations=[];
  for(const field of fields){
    if(!(field in (payload.data||{}))) continue;
    const base=payload.baseData?.[field], local=payload.data?.[field];
    if(Array.isArray(base)||Array.isArray(local)){
      const b=Array.isArray(base)?base:[], l=Array.isArray(local)?local:[];
      const bm=new Map(b.map((x,i)=>[stableId(x,i),x])), lm=new Map(l.map((x,i)=>[stableId(x,i),x]));
      for(const [id,v] of lm){const bv=bm.get(id); if(bv!==undefined&&canon(bv)===canon(v))continue; operations.push({field,type:"upsert",id,value:v,baseExists:bv!==undefined,baseChecksum:bv!==undefined?syncChecksum(bv):""});}
      for(const [id,v] of bm) if(!lm.has(id)) operations.push({field,type:"delete",id,baseExists:true,baseChecksum:syncChecksum(v)});
    } else if(canon(base)!==canon(local)) operations.push({field,type:"replace",value:local,baseChecksum:syncChecksum(base)});
  }
  return applyPatch({...payload,operations});
}
async function bootstrap(data,actor={}){
  const m=await meta();
  if(m.revision>0)return {ok:true,alreadyInitialized:true,data:await getStateForActor(null,actor.actorId||"",false,db(),actor.actorRole||""),...m};
  return merge({mutationId:String(actor.mutationId||`bootstrap-${crypto.randomUUID()}`),clientId:actor.clientId,actorId:actor.actorId,actorName:actor.actorName,actorUsername:actor.actorUsername,actorRole:actor.actorRole,scopes:["all"],baseData:{},data:data||{}});
}

async function commitRegisteredSaleFlow(payload={}, actor={}) {
 const mutationId=String(actor.mutationId||`sale-flow-${crypto.randomUUID()}`);
 const incoming=payload&&typeof payload==="object"?payload:{};
 const baseKnown=Boolean(incoming.baseKnown);
 const baseData=incoming.baseData&&typeof incoming.baseData==="object"?incoming.baseData:{};
 const fieldValues={
  sales:Array.isArray(incoming.sales)?incoming.sales:[],
  salesRankingEntries:Array.isArray(incoming.salesRankingEntries)?incoming.salesRankingEntries:[],
  transactions:Array.isArray(incoming.transactions)?incoming.transactions:[],
  projects:Array.isArray(incoming.projects)?incoming.projects:[],
  costCenters:Array.isArray(incoming.costCenters)?incoming.costCenters:[],
  installations:Array.isArray(incoming.installations)?incoming.installations:[],
  protocols:Array.isArray(incoming.protocols)?incoming.protocols:[],
  protocolHistory:Array.isArray(incoming.protocolHistory)?incoming.protocolHistory:[],
 };
 const opportunity=incoming.opportunity&&typeof incoming.opportunity==="object"?clone(incoming.opportunity):null;
 const baseOpportunity=incoming.baseOpportunity&&typeof incoming.baseOpportunity==="object"?clone(incoming.baseOpportunity):null;
 const saleId=String(incoming.saleId||fieldValues.sales[0]?.id||"");
 const sale=fieldValues.sales.find((row)=>String(row?.id||"")===saleId)||fieldValues.sales[0]||{};
 const opportunityId=String(opportunity?.id||sale?.opportunityId||"");
 const processId=String(sale?.processId||opportunity?.processId||"");
 const projectIds=new Set([String(sale?.projectId||""),String(opportunity?.projectId||"")].filter(Boolean));
 fieldValues.projects.forEach((row)=>{if(row?.id)projectIds.add(String(row.id));});
 const costCenterIds=new Set(fieldValues.projects.map((row)=>String(row?.costCenterId||"")).filter(Boolean));
 const protocolIds=new Set(fieldValues.protocols.map((row)=>String(row?.id||"")).filter(Boolean));
 const related=(row,{allowProject=true}={})=>Boolean(row&&(
  (saleId&&String(row.saleId||"")===saleId)
  ||(opportunityId&&String(row.opportunityId||"")===opportunityId)
  ||(processId&&String(row.processId||"")===processId)
  ||(allowProject&&String(row.projectId||"")&&projectIds.has(String(row.projectId)))
 ));
 const matchesField=(field,row)=>{
  if(!row||typeof row!=="object") return false;
  if(field==="sales") return Boolean(saleId&&String(row.id||"")===saleId);
  if(field==="projects") return Boolean((row.id&&projectIds.has(String(row.id)))||related(row,{allowProject:false}));
  if(field==="costCenters") return Boolean(costCenterIds.has(String(row.id||""))||(row.projectId&&projectIds.has(String(row.projectId)))||related(row,{allowProject:false}));
  if(field==="protocolHistory") return protocolIds.has(String(row.protocolId||""));
  if(field==="transactions"||field==="salesRankingEntries") return related(row,{allowProject:false});
  return related(row);
 };
 const sanitizeRows=(field,rows)=>(Array.isArray(rows)?rows:[]).filter((row)=>matchesField(field,row)).map(clone);
 Object.keys(fieldValues).forEach((field)=>{fieldValues[field]=sanitizeRows(field,fieldValues[field]);});
 Object.entries(fieldValues).forEach(([field,value])=>validateDomainValue(field,value));
 const baseValues={};
 Object.keys(fieldValues).forEach((field)=>{baseValues[field]=sanitizeRows(field,baseData[field]);});

 return transaction(async(client)=>{
  await acquireWriteLock(client);
  const currentMeta=await meta(client);
  const actorId=String(actor.actorId||"");
  const actorRole=String(actor.actorRole||"");
  const hasBaseRevision=incoming.baseRevision!==undefined&&incoming.baseRevision!==null&&incoming.baseRevision!=="";
  const requestedBaseRevision=hasBaseRevision?Math.max(0,Number(incoming.baseRevision||0)):currentMeta.revision;
  const clientBaseRevision=Math.min(currentMeta.revision,Number.isFinite(requestedBaseRevision)?requestedBaseRevision:currentMeta.revision);
  const concurrentFields=clientBaseRevision<currentMeta.revision
   ? await changedFieldsBetween(clientBaseRevision,currentMeta.revision,actorId,actorRole,client)
   : [];
  const duplicate=await client.query(`select revision from ${T.mutations} where mutation_id=$1 limit 1`,[mutationId]);
  const changedPhysical=[];
  const changedFields=[];
  const authoritativeOperations=[];
  const activityChanges=[];

  // Uma venda/pós-venda só pode alterar os registros ligados ao seu próprio fluxo.
  // Para cada coleção, preserve registros de outros projetos e também registros
  // concorrentes criados depois da base local. Exclusões só são aplicadas quando
  // o item existia na base que o navegador realmente leu.
  for(const [field,incomingRows] of Object.entries(fieldValues)){
   const holder=await readLogicalField(field,String(actor.actorId||""),client);
   const currentRows=Array.isArray(holder.value)?clone(holder.value):[];
   const currentRelevant=currentRows.filter((row)=>matchesField(field,row));
   const baseRows=baseValues[field]||[];
   const currentById=new Map(currentRelevant.map((row,index)=>[String(row?.id||`@${index}`),row]));
   const baseById=new Map(baseRows.map((row,index)=>[String(row?.id||`@${index}`),row]));
   const incomingById=new Map(incomingRows.map((row,index)=>[String(row?.id||`@${index}`),row]));
   let finalRelevant=[];

   if(duplicate.rowCount){
    // Mutation idempotente: o recibo precisa refletir o banco como ele esta agora;
    // nunca simule novamente a intencao antiga sobre dados que mudaram depois.
    finalRelevant=currentRelevant.map(clone);
   } else for(const [id,row] of incomingById){
    const currentRow=currentById.get(id);
    const baseRow=baseById.get(id);
    if(currentRow){
     finalRelevant.push(mergeConcurrentRecord(baseRow||{},row,currentRow).value);
    }else{
     finalRelevant.push(clone(row));
    }
   }
   if(!duplicate.rowCount) for(const [id,currentRow] of currentById){
    if(incomingById.has(id)) continue;
    // Registro que nao estava na base foi criado por outro usuario enquanto este
    // fluxo estava aberto. Preserve-o. Se estava na base e sumiu localmente, a
    // exclusao faz parte da intencao do fluxo (ex.: parcelas recalculadas).
    if(!baseKnown||!baseById.has(id)) finalRelevant.push(clone(currentRow));
   }

   const unrelated=currentRows.filter((row)=>!matchesField(field,row));
   const merged=[...unrelated,...finalRelevant];
   const physical=holder.physical||field;
   const changed=canon(currentRows)!==canon(merged);
   if(changed&&!duplicate.rowCount){
    await client.query(`insert into ${T.fields}(field,data,revision,updated_at) values($1,$2::jsonb,$3,now()) on conflict(field) do update set data=excluded.data,revision=excluded.revision,updated_at=now()`,[physical,JSON.stringify(merged),currentMeta.revision+1]);
    changedPhysical.push(physical);
    changedFields.push(field);
    activityChanges.push(...diffActivityChanges(field,currentRows,merged));
   }
   const finalById=new Map(finalRelevant.map((row,index)=>[String(row?.id||`@${index}`),row]));
   const idsForReceipt=new Set([...incomingById.keys(),...baseById.keys()]);
   idsForReceipt.forEach((id)=>{
    if(finalById.has(id)) authoritativeOperations.push({field,type:"upsert",id,value:clone(finalById.get(id))});
    else authoritativeOperations.push({field,type:"delete",id});
   });
  }

  if(opportunity?.id){
   const holder=await readLogicalField("opportunities",String(actor.actorId||""),client);
   const opportunities=Array.isArray(holder.value)?clone(holder.value):[];
   const index=opportunities.findIndex((item)=>String(item?.id||"")===String(opportunity.id));
   const current=index>=0?opportunities[index]:null;
   const next=duplicate.rowCount
    ? clone(current||opportunity)
    : (current?mergeConcurrentRecord(baseOpportunity||{},opportunity,current).value:clone(opportunity));
   const changed=!current||canon(current)!==canon(next);
   if(changed&&!duplicate.rowCount){
    if(index>=0) opportunities[index]={...next,id:current.id};
    else opportunities.push(next);
    const physical=holder.physical||privateField("opportunities",String(actor.actorId||""));
    await client.query(`insert into ${T.fields}(field,data,revision,updated_at) values($1,$2::jsonb,$3,now()) on conflict(field) do update set data=excluded.data,revision=excluded.revision,updated_at=now()`,[physical,JSON.stringify(opportunities),currentMeta.revision+1]);
    changedPhysical.push(physical);
    changedFields.push("opportunities");
    activityChanges.push(...diffActivityChanges("opportunities",current?[current]:[],[next]));
   }
   authoritativeOperations.push({field:"opportunities",type:"upsert",id:String(opportunity.id),value:clone(next)});
  }

  if(duplicate.rowCount){
   const finalMeta=await meta(client);
   const response={ok:true,committed:true,duplicate:true,mutationId,operationCount:authoritativeOperations.length,authoritativeOperations,...finalMeta};
   if(concurrentFields.length) response.concurrentData=await getStateForActor(concurrentFields,actorId,false,client,actorRole);
   return response;
  }

  if(!changedFields.length){
   await client.query(`insert into ${T.mutations}(mutation_id,revision,client_id,actor_id,actor_name,actor_username,scopes,changed_fields) values($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb) on conflict(mutation_id) do nothing`,[
    mutationId,currentMeta.revision,String(actor.clientId||""),String(actor.actorId||""),String(actor.actorName||""),String(actor.actorUsername||""),JSON.stringify(["vendas","financeiro","projetos","protocolo","crm"]),JSON.stringify([])
   ]);
   const response={ok:true,committed:true,noChanges:true,mutationId,operationCount:authoritativeOperations.length,changedFields:[],authoritativeOperations,...currentMeta};
   if(concurrentFields.length) response.concurrentData=await getStateForActor(concurrentFields,actorId,false,client,actorRole);
   return response;
  }

  const revision=currentMeta.revision+1;
  for(const field of new Set(changedPhysical)){
   await client.query(`insert into ${T.changes}(revision,field) values($1,$2) on conflict do nothing`,[revision,field]);
  }
  await client.query(`update ${T.meta} set revision=$1,updated_at=now() where id=1`,[revision]);
  const uniqueChanged=[...new Set(changedFields)];
  await client.query(`insert into ${T.mutations}(mutation_id,revision,client_id,actor_id,actor_name,actor_username,scopes,changed_fields) values($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb)`,[
   mutationId,revision,String(actor.clientId||""),String(actor.actorId||""),String(actor.actorName||""),String(actor.actorUsername||""),JSON.stringify(["vendas","financeiro","projetos","protocolo","crm"]),JSON.stringify(uniqueChanged)
  ]);
  await insertNotifications(client,{mutationId,actor,events:activityChanges});
  const finalMeta=await meta(client);
  const event={type:"state:changed",mutationId,scopes:["vendas","financeiro","projetos","protocolo","crm"],changedFields:uniqueChanged,actorId:String(actor.actorId||""),actorName:String(actor.actorName||""),actorUsername:String(actor.actorUsername||""),view:"vendas",operationCount:authoritativeOperations.length,adminVisible:Boolean(opportunity),...finalMeta};
  await client.query("select pg_notify('lumeris_state_changed',$1)",[JSON.stringify(event)]);
  const response={ok:true,committed:true,mutationId,operationCount:authoritativeOperations.length,changedFields:uniqueChanged,authoritativeOperations,...finalMeta};
  if(concurrentFields.length) response.concurrentData=await getStateForActor(concurrentFields,actorId,false,client,actorRole);
  return response;
 });
}
async function upsertSharedPerson(person, actor={}) {
  const mutationId=String(actor.mutationId||`person-${crypto.randomUUID()}`);
  const incoming=clone(person||{});
  if(!incoming.id) incoming.id=crypto.randomUUID();
  return transaction(async(client)=>{
    await acquireWriteLock(client);
    const currentMeta=await meta(client);
    const actorId=String(actor.actorId||"");
    const actorRole=String(actor.actorRole||"");
    const hasBaseRevision=actor.baseRevision!==undefined&&actor.baseRevision!==null&&actor.baseRevision!=="";
    const requestedBaseRevision=hasBaseRevision?Math.max(0,Number(actor.baseRevision||0)):currentMeta.revision;
    const clientBaseRevision=Math.min(currentMeta.revision,Number.isFinite(requestedBaseRevision)?requestedBaseRevision:currentMeta.revision);
    const concurrentFields=clientBaseRevision<currentMeta.revision
      ? await changedFieldsBetween(clientBaseRevision,currentMeta.revision,actorId,actorRole,client)
      : [];
    const duplicate=await client.query(`select revision from ${T.mutations} where mutation_id=$1 limit 1`,[mutationId]);
    const current=await readLogicalField("people",actorId,client);
    const people=Array.isArray(current.value)?clone(current.value):[];
    const index=people.findIndex((item)=>String(item?.id||"")===String(incoming.id));
    const previousPerson=index>=0?clone(people[index]):null;
    if(duplicate.rows[0]){
      const confirmed=index>=0?clone(people[index]):clone(incoming);
      const response={ok:true,committed:true,duplicate:true,mutationId,person:confirmed,authoritativeOperations:[{field:"people",type:index>=0?"upsert":"delete",id:String(incoming.id),...(index>=0?{value:confirmed}:{})}],...currentMeta};
      if(concurrentFields.length) response.concurrentData=await getStateForActor(concurrentFields,actorId,false,client,actorRole);
      return response;
    }
    const basePerson=actor.basePerson&&typeof actor.basePerson==="object"?actor.basePerson:{};
    let confirmed=index>=0
      ? {...mergeConcurrentRecord(basePerson,incoming,people[index]).value,id:people[index].id}
      : clone(incoming);
    confirmed=await assignClientCode(confirmed,index>=0?people[index]:null,client);
    const changed=index<0||canon(people[index])!==canon(confirmed);
    if(!changed){
      await client.query(`insert into ${T.mutations}(mutation_id,revision,client_id,actor_id,actor_name,actor_username,scopes,changed_fields) values($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb) on conflict(mutation_id) do nothing`,[
        mutationId,currentMeta.revision,String(actor.clientId||""),actorId,String(actor.actorName||""),String(actor.actorUsername||""),JSON.stringify(["financeiro"]),JSON.stringify([])
      ]);
      const response={ok:true,committed:true,noChanges:true,mutationId,person:clone(confirmed),authoritativeOperations:[{field:"people",type:"upsert",id:String(confirmed.id),value:clone(confirmed)}],...currentMeta};
      if(concurrentFields.length) response.concurrentData=await getStateForActor(concurrentFields,actorId,false,client,actorRole);
      return response;
    }
    if(index>=0) people[index]=confirmed; else people.push(confirmed);
    const revision=currentMeta.revision+1;
    await client.query(`insert into ${T.fields}(field,data,revision,updated_at) values($1,$2::jsonb,$3,now()) on conflict(field) do update set data=excluded.data,revision=excluded.revision,updated_at=now()`,["people",JSON.stringify(people),revision]);
    await client.query(`insert into ${T.changes}(revision,field) values($1,$2) on conflict do nothing`,[revision,"people"]);
    await client.query(`update ${T.meta} set revision=$1,updated_at=now() where id=1`,[revision]);
    await client.query(`insert into ${T.mutations}(mutation_id,revision,client_id,actor_id,actor_name,actor_username,scopes,changed_fields) values($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb) on conflict(mutation_id) do nothing`,[
      mutationId,revision,String(actor.clientId||""),actorId,String(actor.actorName||""),String(actor.actorUsername||""),JSON.stringify(["financeiro"]),JSON.stringify(["people"])
    ]);
    await insertNotifications(client,{mutationId,actor,events:diffActivityChanges("people",previousPerson?[previousPerson]:[],[confirmed])});
    const finalMeta=await meta(client);
    const event={type:"state:changed",mutationId,scopes:["financeiro"],changedFields:["people"],actorId,actorName:String(actor.actorName||""),actorUsername:String(actor.actorUsername||""),view:"pessoas",operationCount:1,...finalMeta};
    await client.query("select pg_notify('lumeris_state_changed',$1)",[JSON.stringify(event)]);
    const response={ok:true,committed:true,mutationId,person:clone(confirmed),authoritativeOperations:[{field:"people",type:"upsert",id:String(confirmed.id),value:clone(confirmed)}],...finalMeta};
    if(concurrentFields.length) response.concurrentData=await getStateForActor(concurrentFields,actorId,false,client,actorRole);
    return response;
  });
}
async function setProposalPricingConfig(value, actor={}) {
  const mutationId = String(actor.mutationId || `proposal-settings-${crypto.randomUUID()}`);
  return transaction(async (client) => {
    await acquireWriteLock(client);
    const currentMeta = await meta(client);
    const actorId=String(actor.actorId||"");
    const actorRole=String(actor.actorRole||"");
    const hasBaseRevision=actor.baseRevision!==undefined&&actor.baseRevision!==null&&actor.baseRevision!=="";
    const requestedBaseRevision=hasBaseRevision?Math.max(0,Number(actor.baseRevision||0)):currentMeta.revision;
    const clientBaseRevision=Math.min(currentMeta.revision,Number.isFinite(requestedBaseRevision)?requestedBaseRevision:currentMeta.revision);
    const concurrentFields=clientBaseRevision<currentMeta.revision
      ? await changedFieldsBetween(clientBaseRevision,currentMeta.revision,actorId,actorRole,client)
      : [];
    const duplicate=await client.query(`select revision from ${T.mutations} where mutation_id=$1 limit 1`,[mutationId]);
    const current = await readLogicalField("proposalPricingConfig", actorId, client);
    if(duplicate.rowCount){
      const response={ok:true,committed:true,duplicate:true,mutationId,proposalPricingConfig:clone(current.value),...currentMeta};
      if(concurrentFields.length) response.concurrentData=await getStateForActor(concurrentFields,actorId,false,client,actorRole);
      return response;
    }
    const nextValue = clone(value || {});
    if (canon(current.value) === canon(nextValue)) {
      await client.query(`insert into ${T.mutations}(mutation_id,revision,client_id,actor_id,actor_name,actor_username,scopes,changed_fields) values($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb) on conflict(mutation_id) do nothing`,[mutationId,currentMeta.revision,String(actor.clientId||""),actorId,String(actor.actorName||""),String(actor.actorUsername||""),JSON.stringify(["config"]),JSON.stringify([])]);
      const response={ok:true,committed:true,noChanges:true,mutationId,proposalPricingConfig:clone(current.value),...currentMeta};
      if(concurrentFields.length) response.concurrentData=await getStateForActor(concurrentFields,actorId,false,client,actorRole);
      return response;
    }
    const revision = currentMeta.revision + 1;
    await client.query(`insert into ${T.fields}(field,data,revision,updated_at) values($1,$2::jsonb,$3,now()) on conflict(field) do update set data=excluded.data,revision=excluded.revision,updated_at=now()`,["proposalPricingConfig",JSON.stringify(nextValue),revision]);
    await client.query(`insert into ${T.changes}(revision,field) values($1,$2) on conflict do nothing`,[revision,"proposalPricingConfig"]);
    await client.query(`update ${T.meta} set revision=$1,updated_at=now() where id=1`,[revision]);
    await client.query(`insert into ${T.mutations}(mutation_id,revision,client_id,actor_id,actor_name,actor_username,scopes,changed_fields) values($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb) on conflict(mutation_id) do nothing`,[mutationId,revision,String(actor.clientId||""),actorId,String(actor.actorName||""),String(actor.actorUsername||""),JSON.stringify(["config"]),JSON.stringify(["proposalPricingConfig"])]);
    await insertNotifications(client,{mutationId,actor,events:diffActivityChanges("proposalPricingConfig",current.value,nextValue)});
    const finalMeta = await meta(client);
    const event={type:"state:changed",mutationId,scopes:["config"],changedFields:["proposalPricingConfig"],actorId,actorName:String(actor.actorName||""),actorUsername:String(actor.actorUsername||""),view:"configpropostas",operationCount:1,...finalMeta};
    await client.query("select pg_notify('lumeris_state_changed',$1)",[JSON.stringify(event)]);
    const response={ok:true,committed:true,mutationId,proposalPricingConfig:clone(nextValue),...finalMeta};
    if(concurrentFields.length) response.concurrentData=await getStateForActor(concurrentFields,actorId,false,client,actorRole);
    return response;
  });
}

async function appendProposalGenerationEvent(opportunityId, value={}, actor={}) {
  const opportunityIdValue=String(opportunityId||"").trim();
  const proposalTypeRaw=String(value.type||"").trim().toUpperCase();
  const proposalType=({LE:"LE",IE:"LE",IEV:"LE",LSS:"LSS",IEP:"LSS",LMN:"LMN",LMS:"LMN",MN:"LMN"})[proposalTypeRaw]||"";
  const outputFormat=String(value.format||"pdf").trim().toLowerCase();
  const eventId=String(value.id||actor.mutationId||`proposal-event-${crypto.randomUUID()}`);
  if(!opportunityIdValue) throw Object.assign(new Error("opportunity_id_required"),{statusCode:400});
  if(!proposalType) throw Object.assign(new Error("invalid_proposal_type"),{statusCode:400});
  return transaction(async(client)=>{
    await acquireWriteLock(client);
    const opportunityRows=await client.query(`select field,data from ${T.fields} where field='opportunities' or field like 'crm_user:%:opportunities' order by field`);
    let found=false;
    for(const row of opportunityRows.rows){
      if(!Array.isArray(row.data)) continue;
      if(row.data.some((item,index)=>stableId(item,index)===opportunityIdValue||String(item?.id||"")===opportunityIdValue)){found=true;break;}
    }
    if(!found) throw Object.assign(new Error("opportunity_not_found"),{statusCode:404});
    const userId=String(actor.actorId||"");
    const userName=String(actor.actorName||actor.actorUsername||"");
    await client.query(`insert into ${DB_SCHEMA}.crm_proposal_generation_events(id,opportunity_id,proposal_type,output_format,user_id,user_name,created_at)
      values($1,$2,$3,$4,$5,$6,now()) on conflict(id) do nothing`,[eventId,opportunityIdValue,proposalType,outputFormat,userId,userName]);
    const currentMeta=await meta(client);
    return {ok:true,committed:true,event:{id:eventId,opportunityId:opportunityIdValue,type:proposalType,format:outputFormat,userId,userName,generatedAt:new Date().toISOString()},...currentMeta};
  });
}

function proposalSequenceFromOpportunity(value) {
  const raw = String(value?.number || value?.title || value?.proposal?.code || "");
  const match = raw.match(/(?:^|[^A-Z0-9])(OP-|LE-|LMN-|LSS-)(?:1-)?(\d{4})(?:-|$)/i);
  return match ? Number(match[2]) : 0;
}

async function allocateProposalNumber(value={}, actor={}) {
  const typeMap={LE:"LE",LMN:"LMN",MN:"LMN",LSS:"LSS",IE:"LE",IEV:"LE",IEP:"LSS",LMS:"LMN"};
  const prefix=typeMap[String(value?.type||value?.proposalType||"LE").trim().toUpperCase()]||"LE";
  return transaction(async(client)=>{
    await acquireWriteLock(client);
    const sequenceRow = await client.query(`select data from ${T.fields} where field='proposalNumberSequence' for update`);
    let next = Number(sequenceRow.rows[0]?.data?.next || 0);
    if (!(next > 0)) {
      const rows = await client.query(`select data from ${T.fields} where field='opportunities' or field like 'crm_user:%:opportunities'`);
      for (const row of rows.rows) for (const opportunity of (Array.isArray(row.data) ? row.data : [])) next = Math.max(next, proposalSequenceFromOpportunity(opportunity));
      next += 1;
    }
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", month: "2-digit", year: "2-digit" }).formatToParts(new Date());
    const month = parts.find((part)=>part.type === "month")?.value || "01";
    const year = parts.find((part)=>part.type === "year")?.value || "00";
    const number = `${prefix}-1-${String(next).padStart(4, "0")}-${month}-${year}`;
    const proposalCode = number;
    const revision = (await meta(client)).revision;
    await client.query(`insert into ${T.fields}(field,data,revision,updated_at) values('proposalNumberSequence',$1::jsonb,$2,now()) on conflict(field) do update set data=excluded.data,revision=excluded.revision,updated_at=now()`, [JSON.stringify({next: next + 1}), revision]);
    return {ok:true,number,proposalCode};
  });
}

async function proposalGenerationStats(actor={}) {
  const role=String(actor.actorRole||"");
  const actorId=String(actor.actorId||"");
  const teamView=["administrador","gerente_comercial"].includes(role);
  const params=[];
  let where="";
  if(!teamView){params.push(actorId);where=`where user_id=$1`;}
  const result=await db().query(`select id,opportunity_id,proposal_type,output_format,user_id,user_name,created_at from ${DB_SCHEMA}.crm_proposal_generation_events ${where} order by created_at desc`,params);
  const counts={LE:0,LSS:0,LMN:0};
  const byUser=new Map();
  for(const row of result.rows){
    const rawType=String(row.proposal_type||"").toUpperCase();
    const type=({LE:"LE",IE:"LE",IEV:"LE",LSS:"LSS",IEP:"LSS",LMN:"LMN",LMS:"LMN",MN:"LMN"})[rawType]||"";
    if(!(type in counts)) continue;
    counts[type]+=1;
    const key=String(row.user_id||"");
    const current=byUser.get(key)||{userId:key,userName:String(row.user_name||""),LE:0,LSS:0,LMN:0,total:0};
    current[type]+=1; current.total+=1; if(!current.userName)current.userName=String(row.user_name||""); byUser.set(key,current);
  }
  return {ok:true,counts,total:Object.values(counts).reduce((a,b)=>a+b,0),byUser:[...byUser.values()].sort((a,b)=>b.total-a.total),events:result.rows.map(row=>({id:row.id,opportunityId:row.opportunity_id,type:row.proposal_type,format:row.output_format,userId:row.user_id,userName:row.user_name,generatedAt:row.created_at}))};
}

function normalizeImportedBackupPayload(payload = {}) {
  let source = payload && typeof payload === "object" ? payload : {};
  if (source.state && typeof source.state === "object" && !Array.isArray(source.state)) source = source.state;
  else if (source.data && typeof source.data === "object" && !Array.isArray(source.data) && (source.version || source.revision || source.metadata || source.exportedAt || ["people","users","projects","sales","transactions","opportunities"].some((key) => Object.prototype.hasOwnProperty.call(source.data, key)))) source = source.data;
  if (!source || typeof source !== "object" || Array.isArray(source) || !Object.keys(source).length) {
    throw Object.assign(new Error("backup_state_empty"), { statusCode: 400 });
  }
  return clone(source);
}

function importedBackupOwnerUserId(item, users, opportunityOwners, fallbackUserId) {
  const explicit = String(item?.ownerUserId || item?.userId || item?.createdByUserId || item?.responsibleUserId || "").trim();
  if (explicit && users.some((user) => String(user?.id || "") === explicit)) return explicit;
  const opportunityId = String(item?.opportunityId || "").trim();
  if (opportunityId && opportunityOwners.has(opportunityId)) return opportunityOwners.get(opportunityId);
  const owner = String(item?.owner || item?.createdBy || item?.responsible || "").trim().toLowerCase();
  if (owner) {
    const match = users.find((user) => [user?.name, user?.username].filter(Boolean).some((value) => String(value).trim().toLowerCase() === owner));
    if (match?.id) return String(match.id);
  }
  return fallbackUserId;
}

function prepareImportedPhysicalState(input, currentPhysical = {}) {
  const source = normalizeImportedBackupPayload(input);
  const currentUsers = Array.isArray(currentPhysical.users) ? currentPhysical.users : [];
  const incomingUsers = Array.isArray(source.users) ? source.users : [];
  const currentById = new Map(currentUsers.map((user) => [String(user?.id || ""), user]));
  const users = incomingUsers.map((user) => {
    const current = currentById.get(String(user?.id || ""));
    const next = { ...(user || {}) };
    // Backups exportados pela interface nao carregam credenciais. Mantenha a senha
    // que ja existe no banco para usuarios que continuam presentes no backup.
    if (current?.passwordHash && !next.passwordHash) next.passwordHash = current.passwordHash;
    if (current?.salt && !next.salt) next.salt = current.salt;
    delete next.password;
    return next;
  });
  if (!users.length) throw Object.assign(new Error("backup_users_required"), { statusCode: 400 });
  if (!users.some((user) => String(user?.role || "") === "administrador")) {
    throw Object.assign(new Error("backup_admin_required"), { statusCode: 400 });
  }

  for (const [field, value] of Object.entries(source)) {
    if (String(field).startsWith("crm_user:")) continue;
    validateDomainValue(field, value, field === "stockItems" ? {allowNegativeQuantity:true} : {});
  }
  validateDomainValue("users", users);

  const fields = new Map();
  const logicalFields = new Set();
  for (const [field, value] of Object.entries(source)) {
    if (CRM_PRIVATE_FIELDS.has(field)) continue;
    if (field === "users") fields.set("users", users);
    else fields.set(field, clone(value));
    logicalFields.add(field);
  }
  fields.set("users", users);
  logicalFields.add("users");

  // Unidades, pipelines e etapas continuam globais para manter o catalogo comum;
  // cada usuario recebe uma copia das mesmas configuracoes do CRM privado.
  for (const field of ["crmUnits", "crmPipelines", "opportunityStages"]) {
    const value = Array.isArray(source[field]) ? clone(source[field]) : [];
    fields.set(field, value);
    logicalFields.add(field);
    for (const user of users) fields.set(privateField(field, user.id), clone(value));
  }

  const adminUser = users.find((user) => String(user?.role || "") === "administrador") || users[0];
  const fallbackUserId = String(adminUser?.id || "master-adm");
  const opportunities = Array.isArray(source.opportunities) ? source.opportunities : [];
  const opportunityOwners = new Map();
  for (const opportunity of opportunities) {
    const ownerId = importedBackupOwnerUserId(opportunity, users, new Map(), fallbackUserId);
    if (opportunity?.id) opportunityOwners.set(String(opportunity.id), ownerId);
  }
  const groupedOpportunities = new Map(users.map((user) => [String(user.id), []]));
  const globalOpportunities = [];
  for (const opportunity of opportunities) {
    const ownerId = importedBackupOwnerUserId(opportunity, users, opportunityOwners, fallbackUserId);
    if (groupedOpportunities.has(ownerId)) groupedOpportunities.get(ownerId).push(clone(opportunity));
    else globalOpportunities.push(clone(opportunity));
  }
  if (users.length) {
    for (const user of users) {
      fields.set(privateField("opportunities", user.id), groupedOpportunities.get(String(user.id)) || []);
    }
  } else fields.set("opportunities", globalOpportunities);
  logicalFields.add("opportunities");

  for (const field of ["opportunityHistory", "interactions", "tasks"]) {
    const grouped = new Map(users.map((user) => [String(user.id), []]));
    for (const item of Array.isArray(source[field]) ? source[field] : []) {
      const ownerId = importedBackupOwnerUserId(item, users, opportunityOwners, fallbackUserId);
      if (!grouped.has(ownerId)) grouped.set(ownerId, []);
      grouped.get(ownerId).push(clone(item));
    }
    for (const user of users) fields.set(privateField(field, user.id), grouped.get(String(user.id)) || []);
    logicalFields.add(field);
  }

  // Se o arquivo ja contiver fisicos privados de uma versao anterior, preserve-os
  // exatamente como vieram, sem duplicar dados nos buckets calculados acima.
  for (const [field, value] of Object.entries(source)) {
    if (String(field).startsWith("crm_user:")) fields.set(field, clone(value));
  }

  return { fields, logicalFields: [...logicalFields], source, users };
}

async function importFullBackup(payload = {}, actor = {}) {
  if (String(actor.actorRole || "") !== "administrador") {
    throw Object.assign(new Error("forbidden"), { statusCode: 403 });
  }
  const mutationId = String(actor.mutationId || crypto.randomUUID());
  return transaction(async (client) => {
    await acquireWriteLock(client);
    const duplicate = await client.query(`select revision from ${T.mutations} where mutation_id=$1 limit 1`, [mutationId]);
    if (duplicate.rowCount) {
      const currentMeta = await meta(client);
      const data = await getStateForActor(null, String(actor.actorId || ""), false, client, "administrador");
      return { ok:true, committed:true, duplicate:true, mutationId, operationCount:0, restoredFields:Object.keys(data).length, data, ...currentMeta };
    }

    const currentRows = await client.query(`select field,data from ${T.fields}`);
    const currentPhysical = Object.fromEntries(currentRows.rows.map((row) => [row.field, row.data]));
    const previousRevision = (await meta(client)).revision;
    await client.query(`insert into ${T.backups}(revision,data) values($1,$2::jsonb)`, [previousRevision, JSON.stringify(currentPhysical)]);

    const prepared = prepareImportedPhysicalState(payload, currentPhysical);
    if (Array.isArray(prepared.fields.get("people"))) {
      const currentPeople = Array.isArray(currentPhysical.people) ? currentPhysical.people : [];
      const importedPeople = prepared.fields.get("people");
      await advanceClientCodeSequence(client, [...currentPeople, ...importedPeople]);
      prepared.fields.set("people", await assignClientCodes(importedPeople, currentPeople, client, { preserveIncomingCodes: true }));
    }
    if (prepared.fields.has("projects")) {
      const importedOpportunities = [...prepared.fields.entries()]
        .filter(([field]) => field === "opportunities" || /:opportunities$/.test(field))
        .flatMap(([, value]) => Array.isArray(value) ? value : []);
      const repaired = repairProjectCustomerLinks(prepared.fields.get("projects"), prepared.fields.get("people"), {
        sales: prepared.fields.get("sales"),
        protocols: prepared.fields.get("protocols"),
        installations: prepared.fields.get("installations"),
        transactions: prepared.fields.get("transactions"),
        invoices: prepared.fields.get("invoices"),
        salesRankingEntries: prepared.fields.get("salesRankingEntries"),
        opportunities: importedOpportunities,
      });
      prepared.fields.set("projects", repaired.projects);
    }
    const nextRevision = previousRevision + 1;
    const physicalFields = [...prepared.fields.keys()];
    await client.query(`delete from ${T.fields}`);
    await client.query(`delete from ${T.changes}`);
    for (const [field, value] of prepared.fields) validateDomainValue(field, value, field === "stockItems" ? {allowNegativeQuantity:true} : {});
    // de uma vez: campo a campo eram centenas de idas ao banco, perto do limite de 60 s da Vercel
    await client.query(
      `insert into ${T.fields}(field,data,revision,updated_at) select f, d::jsonb, $3, now() from unnest($1::text[], $2::text[]) as x(f, d)`,
      [physicalFields, physicalFields.map((field) => JSON.stringify(prepared.fields.get(field))), nextRevision]
    );
    await client.query(`insert into ${T.changes}(revision,field) select $1, f from unnest($2::text[]) as x(f) on conflict do nothing`, [nextRevision, physicalFields]);
    await client.query(`update ${T.meta} set revision=$1,updated_at=now() where id=1`, [nextRevision]);
    await client.query(
      `insert into ${T.mutations}(mutation_id,revision,client_id,actor_id,actor_name,actor_username,scopes,changed_fields)
       values($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb)`,
      [
        mutationId,
        nextRevision,
        String(actor.clientId || ""),
        String(actor.actorId || ""),
        String(actor.actorName || "Administrador"),
        String(actor.actorUsername || ""),
        JSON.stringify(["all"]),
        JSON.stringify(prepared.logicalFields),
      ]
    );
    const finalMeta = await meta(client);
    const event = {
      type:"state:changed", mutationId, scopes:["all"], changedFields:prepared.logicalFields,
      actorId:String(actor.actorId || ""), actorName:String(actor.actorName || "Administrador"),
      actorUsername:String(actor.actorUsername || ""), view:"backup.import", operationCount:physicalFields.length,
      restored:true, ...finalMeta,
    };
    await client.query("select pg_notify('lumeris_state_changed',$1)", [JSON.stringify(event)]);
    const data = await getStateForActor(null, String(actor.actorId || ""), false, client, "administrador");
    // Tabelas do Financeiro do mesmo arquivo: se falharem, nada deste backup fica gravado.
    if (typeof actor.antesDeConfirmar === "function") await actor.antesDeConfirmar();
    return { ok:true, committed:true, mutationId, operationCount:physicalFields.length, restoredFields:physicalFields.length, restoredLogicalFields:prepared.logicalFields.length, backupRevision:previousRevision, data, ...finalMeta };
  });
}

async function backup(){return transaction(async client=>{await acquireWriteLock(client);const m=await meta(client),data=await getState(null,true,client);const r=await client.query(`insert into ${T.backups}(revision,data) values($1,$2::jsonb) returning id,revision,created_at`,[m.revision,JSON.stringify(data)]);return r.rows[0];});}


async function setOpportunityStageAtomic(opportunityId,newStage,actor={}) {
  const id=String(opportunityId||"").trim();
  const stage=String(newStage||"").trim();
  if(!id) throw Object.assign(new Error("opportunity_id_required"),{statusCode:400});
  if(!["prospeccao","triagem","contato","diagnostico","qualificacao","proposta","negociacao","negociacao_futura","ganho","perdido"].includes(stage)) {
    throw Object.assign(new Error("invalid_opportunity_stage"),{statusCode:400});
  }
  const actorId=String(actor.actorId||"");
  const actorRole=String(actor.actorRole||"");
  const mutationId=String(actor.mutationId||`crm-stage-${crypto.randomUUID()}`);
  return transaction(async(client)=>{
    await acquireWriteLock(client);
    // A mesma oportunidade pode existir em buckets privados legados. Localize TODAS
    // as cópias e grave a etapa nova em todas elas na mesma transação. Assim nenhuma
    // cópia antiga pode reaparecer no próximo realtime e desfazer "Ganho".
    const rows=await client.query(`select field,data from ${T.fields} where field='opportunities' or field like 'crm_user:%:opportunities' order by field`);
    const matches=[];
    for(const row of rows.rows){
      if(!Array.isArray(row.data)) continue;
      const indexes=[];
      row.data.forEach((item,index)=>{ if(stableId(item,index)===id || String(item?.id||"")===id) indexes.push(index); });
      if(indexes.length) matches.push({field:row.field,data:clone(row.data),indexes});
    }
    if(!matches.length) throw Object.assign(new Error("opportunity_not_found"),{statusCode:404});
    if(!["administrador","gerente_comercial"].includes(actorRole)) {
      const own=privateField("opportunities",actorId);
      const authorized=matches.some((match)=>match.field===own) || (!matches.some((match)=>isPrivatePhysical(match.field)) && matches.some((match)=>match.field==="opportunities"));
      if(!authorized) throw Object.assign(new Error("opportunity_forbidden"),{statusCode:403});
    }
    let previousCanonical=null;
    for(const match of matches) for(const index of match.indexes){
      const candidate=match.data[index];
      if(!previousCanonical || recordFreshness(candidate)>=recordFreshness(previousCanonical)) previousCanonical=clone(candidate);
    }
    // Retry seguro: se o navegador perdeu apenas a resposta do primeiro POST,
    // devolva o COMMIT já existente sem criar nova revisão.
    const duplicate=await client.query(`select revision from ${T.mutations} where mutation_id=$1 limit 1`,[mutationId]);
    if(duplicate.rowCount){
      let currentCanonical=null;
      for(const match of matches) for(const index of match.indexes){
        const candidate=match.data[index];
        if(!currentCanonical || recordFreshness(candidate)>=recordFreshness(currentCanonical)) currentCanonical=clone(candidate);
      }
      return {ok:true,committed:true,duplicate:true,mutationId,opportunity:currentCanonical,updatedCopies:0,...(await meta(client))};
    }
    const now=new Date().toISOString();
    let canonical=null;
    for(const match of matches){
      for(const index of match.indexes){
        const previous=clone(match.data[index]);
        const next={...previous,stage,stageId:stage,readyForSale:stage==="ganho",updatedAt:now,stageChangedAt:now,lastMovedAt:now};
        next.stageHistory=Array.isArray(previous.stageHistory)?[...previous.stageHistory]:[];
        if(String(previous.stage||previous.stageId||"")!==stage) next.stageHistory.push({stage,at:now});
        if(stage==="ganho") { next.wonAt=previous.wonAt||now; next.closedDate=previous.closedDate||now.slice(0,10); next.lostAt=""; }
        else if(stage==="perdido") { next.lostAt=previous.lostAt||now; next.wonAt=""; next.closedDate=""; next.readyForSale=false; }
        else { next.wonAt=""; next.closedDate=""; next.lostAt=""; }
        match.data[index]=next;
        if(!canonical || recordFreshness(next)>=recordFreshness(canonical)) canonical=clone(next);
      }
    }
    const historyEntry={
      id:`${mutationId}:history`, opportunityId:id, action:"mudança de etapa",
      fromStageId:String(previousCanonical?.stageId||previousCanonical?.stage||""), toStageId:stage,
      user:String(actor.actorName||actor.actorUsername||"Sistema"), createdAt:now,
      notes:"Movimentação automática pelo backlog do CRM",
    };
    const historyFields=[...new Set(matches.map((match)=>match.field==="opportunities"?"opportunityHistory":String(match.field).replace(/:opportunities$/,":opportunityHistory")))];
    const historyWrites=[];
    for(const historyField of historyFields){
      const loaded=await readPhysicalField(historyField,client);
      const entries=Array.isArray(loaded.value)?clone(loaded.value):[];
      if(!entries.some((entry)=>String(entry?.id||"")===historyEntry.id)) entries.push(clone(historyEntry));
      historyWrites.push({field:historyField,data:entries});
    }
    const currentMeta=await meta(client); const revision=currentMeta.revision+1;
    for(const match of matches){
      await client.query(`insert into ${T.fields}(field,data,revision,updated_at) values($1,$2::jsonb,$3,now()) on conflict(field) do update set data=excluded.data,revision=excluded.revision,updated_at=now()`,[match.field,JSON.stringify(match.data),revision]);
      await client.query(`insert into ${T.changes}(revision,field) values($1,$2) on conflict do nothing`,[revision,match.field]);
    }
    for(const historyWrite of historyWrites){
      await client.query(`insert into ${T.fields}(field,data,revision,updated_at) values($1,$2::jsonb,$3,now()) on conflict(field) do update set data=excluded.data,revision=excluded.revision,updated_at=now()`,[historyWrite.field,JSON.stringify(historyWrite.data),revision]);
      await client.query(`insert into ${T.changes}(revision,field) values($1,$2) on conflict do nothing`,[revision,historyWrite.field]);
    }
    await client.query(`update ${T.meta} set revision=$1,updated_at=now() where id=1`,[revision]);
    await client.query(`insert into ${T.mutations}(mutation_id,revision,client_id,actor_id,actor_name,actor_username,scopes,changed_fields) values($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb) on conflict(mutation_id) do nothing`,[
      mutationId,revision,String(actor.clientId||""),actorId,String(actor.actorName||""),String(actor.actorUsername||""),JSON.stringify(["crm"]),JSON.stringify(["opportunities","opportunityHistory"])
    ]);
    await insertNotifications(client,{mutationId,actor,events:[{field:"opportunities",action:"updated",before:previousCanonical,after:canonical,entityId:id,eventKeySuffix:`opportunity-stage:${id}`} ]});
    const finalMeta=await meta(client);
    const event={type:"state:changed",mutationId,scopes:["crm"],changedFields:["opportunities","opportunityHistory"],actorId,actorName:String(actor.actorName||""),actorUsername:String(actor.actorUsername||""),view:"crm",operationCount:matches.reduce((n,m)=>n+m.indexes.length,0)+historyWrites.length,adminVisible:true,...finalMeta};
    await client.query("select pg_notify('lumeris_state_changed',$1)",[JSON.stringify(event)]);
    return {ok:true,committed:true,mutationId,opportunity:canonical,historyEntry,updatedCopies:matches.reduce((n,m)=>n+m.indexes.length,0),...finalMeta};
  });
}


async function getOpportunityByIdForActor(opportunityId,actor={},client=db()) {
  const id=String(opportunityId||"").trim();
  if(!id) throw Object.assign(new Error("opportunity_id_required"),{statusCode:400});
  const actorId=String(actor.actorId||"");
  const actorRole=String(actor.actorRole||"");
  const rows=await client.query(`select field,data from ${T.fields} where field='opportunities' or field like 'crm_user:%:opportunities' order by field`);
  const matches=[];
  for(const row of rows.rows){
    if(!Array.isArray(row.data)) continue;
    for(let index=0; index<row.data.length; index+=1){
      const item=row.data[index];
      if(stableId(item,index)===id || String(item?.id||"")===id) matches.push({field:row.field,item});
    }
  }
  if(!matches.length) throw Object.assign(new Error("opportunity_not_found"),{statusCode:404});
  if(!["administrador","gerente_comercial"].includes(actorRole)) {
    const own=privateField("opportunities",actorId);
    const authorized=matches.some((match)=>match.field===own) || (!matches.some((match)=>isPrivatePhysical(match.field)) && matches.some((match)=>match.field==="opportunities"));
    if(!authorized) throw Object.assign(new Error("opportunity_forbidden"),{statusCode:403});
  }
  let canonical=null;
  for(const match of matches) if(!canonical || recordFreshness(match.item)>=recordFreshness(canonical)) canonical=clone(match.item);
  return canonical;
}

async function getWonOpportunitiesForSales(client=db()) {
  const rows = await adminAggregatePrivateField("opportunities", client) || [];
  return rows
    .filter((item) => item && (item.stage === "ganho" || item.stageId === "ganho"))
    .sort((a,b) => recordFreshness(b) - recordFreshness(a));
}

module.exports={PROTOCOL_VERSION,SCOPE_FIELDS,CRM_PRIVATE_FIELDS,CRM_ADMIN_AGGREGATE_FIELDS,fieldsForScopes,replaceStockCatalog,seedIfEmpty,ensureClientCodes,ensureProjectCustomerLinks,repairProjectCustomerLinks,formatClientCode,assignClientCode,assignClientCodes,migrateFinancePayablesV23,migrateBackupSnapshotV243,migrateBundledBackupV321,meta,getState,getStateForActor,changedFieldsSince,applyPatch,merge,bootstrap,setProposalPricingConfig,commitRegisteredSaleFlow,upsertSharedPerson,upgradeUserPasswordHash,backup,getWonOpportunitiesForSales,getOpportunityByIdForActor,setOpportunityStageAtomic,appendProposalGenerationEvent,allocateProposalNumber,proposalGenerationStats,mergeConcurrentRecord,validateDomainValue,isIsoDate,getProjectOverviewSnapshot,deleteProject,updateProjectSectorStatus,createMaterialRequest,fulfillMaterialRequest,setStockPurchasePolicy,createStockPurchaseRequest,decideStockPurchaseRequest,recordStockEntry,recordStockExit,normalizeImportedBackupPayload,prepareImportedPhysicalState,importFullBackup};
