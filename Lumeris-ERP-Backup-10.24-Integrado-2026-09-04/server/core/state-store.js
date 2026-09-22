"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { db, migrate, transaction, T, DB_SCHEMA } = require("./database");

const PROTOCOL_VERSION = 22;
const CRM_PRIVATE_FIELDS = new Set(["crmUnits","crmPipelines","opportunityStages","opportunities","opportunityHistory","interactions","tasks"]);
const CRM_ADMIN_AGGREGATE_FIELDS = new Set(["opportunities"]);
const SCOPE_FIELDS = {
  crm: [...CRM_PRIVATE_FIELDS,"salesRankingEntries"],
  vendas: ["sales","salesRankingEntries","salesTargets","sellers"],
  financeiro: ["transactions","bankAccounts","bankMovements","bankApiConfigs","invoices","people"],
  protocolo: ["protocols","protocolHistory","utilityCompanies","protocolActivityTypes","people"],
  estoque: ["stockItems","stockMovements","stockLocations","stockBaselineVersion"],
  projetos: ["projects","costCenters","installations","installationWorkers","people"],
  config: ["users","maintenance","proposalPricingConfig"],
};
const SHARED_FIELDS = new Set(["people"]);
const clone = (v) => v == null ? v : JSON.parse(JSON.stringify(v));
const canon = (v) => JSON.stringify(v === undefined ? null : v);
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
  function canonical(v) {
    if (v === undefined) return "__undefined__";
    if (v === null || typeof v !== "object") return JSON.stringify(v);
    if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
    return `{${Object.keys(v).sort().map((k)=>`${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`;
  }
  const text = canonical(value);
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
function preserveUserSecrets(current, next) {
  if (!current || !next || typeof next !== "object") return next;
  const out = { ...next };
  if (!out.salt && current.salt) out.salt = current.salt;
  if (!out.passwordHash && current.passwordHash) out.passwordHash = current.passwordHash;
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
async function changedFieldsSince(revision, actorId="", actorRole="") {
  const r=await db().query(`select distinct field from ${T.changes} where revision>$1 order by field`,[Number(revision||0)]);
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

function mergeConcurrentRecord(baseValue, localValue, remoteValue) {
  if (!baseValue || !localValue || !remoteValue || [baseValue,localValue,remoteValue].some(Array.isArray)) return null;
  if ([baseValue,localValue,remoteValue].some((value)=>typeof value !== "object")) return null;
  const merged=clone(remoteValue), conflicts=[];
  const keys=new Set([...Object.keys(baseValue),...Object.keys(localValue),...Object.keys(remoteValue)]);
  for(const key of keys){
    if(key==="updatedAt") continue;
    const baseHas=Object.prototype.hasOwnProperty.call(baseValue,key);
    const localHas=Object.prototype.hasOwnProperty.call(localValue,key);
    const remoteHas=Object.prototype.hasOwnProperty.call(remoteValue,key);
    const localChanged=baseHas!==localHas || (localHas&&canon(baseValue[key])!==canon(localValue[key]));
    const remoteChanged=baseHas!==remoteHas || (remoteHas&&canon(baseValue[key])!==canon(remoteValue[key]));
    if(localChanged&&remoteChanged&&canon(localValue[key])!==canon(remoteValue[key])) { conflicts.push(key); continue; }
    if(localChanged){ if(localHas) merged[key]=clone(localValue[key]); else delete merged[key]; }
  }
  if(conflicts.length) return {conflicts};
  merged.updatedAt=[localValue.updatedAt,remoteValue.updatedAt].filter(Boolean).sort().pop()||new Date().toISOString();
  return {value:merged,conflicts:[]};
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
  return transaction(async client=>{
    // Serverless: nunca espere até o timeout da Vercel por um lock. Falhe rápido e
    // deixe o cliente repetir a mesma mutação idempotente.
    await acquireWriteLock(client);
    const dup=await client.query(`select revision from ${T.mutations} where mutation_id=$1`,[mutationId]);
    if(dup.rowCount){ const m=await meta(client); return {ok:true,committed:true,duplicate:true,mutationId,operationCount:operations.length,syncedScopes:scopes,data:await getStateForActor(allowedFields,actorId,false,client,actorRole),...m}; }
    const currentMeta=await meta(client), byPhysical=new Map(), changedLogical=new Set(), changedPhysical=new Set(), conflicts=[];
    for(const op of operations){
      const field=String(op.field||"");
      const resolved=await holderForOperation(op,actorId,actorRole,client);
      if(!byPhysical.has(resolved.key)) byPhysical.set(resolved.key,{...resolved,value:clone(resolved.value)});
      const holder=byPhysical.get(resolved.key);
      if(op.type==="replace"){
        const currentChecksum=syncChecksum(holder.value);
        if(op.baseChecksum&&currentChecksum!==String(op.baseChecksum)) { conflicts.push({field,reason:"changed_after_base"}); continue; }
        if(canon(holder.value)!==canon(op.value)){ holder.value=clone(op.value); changedLogical.add(field); changedPhysical.add(holder.key); }
        continue;
      }
      if(!Array.isArray(holder.value)) holder.value=[];
      const id=String(op.id||"");
      const index=holder.value.findIndex((item,i)=>stableId(item,i)===id || String(item?.id||"")===id);
      const current=index>=0?holder.value[index]:undefined;
      if(op.type==="delete"){
        if(index<0) continue;
        if(op.baseChecksum&&recordChecksum(field,current)!==String(op.baseChecksum)){ conflicts.push({field,id,reason:"changed_after_base"}); continue; }
        holder.value.splice(index,1); changedLogical.add(field); changedPhysical.add(holder.key); continue;
      }
      if(op.type==="upsert"){
        if(op.baseExists){
          if(index<0){ conflicts.push({field,id,reason:"deleted_after_base"}); continue; }
          if(op.baseChecksum&&recordChecksum(field,current)!==String(op.baseChecksum)){
            if(field==="opportunities"){
              const incomingStamp=recordFreshness(op.value), currentStamp=recordFreshness(current);
              if(incomingStamp < currentStamp){ continue; }
            } else {
              const merged=mergeConcurrentRecord(op.baseValue,op.value,current);
              if(merged?.value){ holder.value[index]=field==="users"?preserveUserSecrets(current,merged.value):merged.value; changedLogical.add(field); changedPhysical.add(holder.key); continue; }
              conflicts.push({field,id,reason:"same_fields_changed",conflictingFields:merged?.conflicts||[]}); continue;
            }
          }
        } else if(index>=0){
          const sameValue = field === "users"
            ? canon(userPublicRecord(current)) === canon(userPublicRecord(op.value))
            : canon(current) === canon(op.value);
          if(sameValue) continue;
          conflicts.push({field,id,reason:"created_after_base"}); continue;
        }
        let next=clone(op.value);
        if(field==="users") next=preserveUserSecrets(current,next);
        if(index>=0) holder.value[index]=next; else holder.value.push(next);
        changedLogical.add(field); changedPhysical.add(holder.key);
      }
    }
    if(conflicts.length) return {ok:false,committed:false,error:"record_conflict",conflicts,mutationId,operationCount:operations.length,protocolVersion:PROTOCOL_VERSION,...currentMeta};
    if(!changedLogical.size){ return {ok:true,committed:true,noChanges:true,mutationId,operationCount:operations.length,syncedScopes:scopes,data:await getStateForActor(allowedFields,actorId,false,client,actorRole),...currentMeta}; }
    const revision=currentMeta.revision+1;
    for(const physical of changedPhysical){
      const holder=byPhysical.get(physical);
      await client.query(`insert into ${T.fields}(field,data,revision,updated_at) values($1,$2::jsonb,$3,now()) on conflict(field) do update set data=excluded.data,revision=excluded.revision,updated_at=now()`,[holder.physical,JSON.stringify(holder.value),revision]);
      await client.query(`insert into ${T.changes}(revision,field) values($1,$2) on conflict do nothing`,[revision,holder.physical]);
    }
    await client.query(`update ${T.meta} set revision=$1,updated_at=now() where id=1`,[revision]);
    await client.query(`insert into ${T.mutations}(mutation_id,revision,client_id,actor_id,actor_name,actor_username,scopes,changed_fields) values($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb)`,[mutationId,revision,String(payload.clientId||""),actorId,String(payload.actorName||""),String(payload.actorUsername||""),JSON.stringify(scopes),JSON.stringify([...changedLogical])]);
    const finalMeta=await meta(client);
    const privateOnly=[...changedLogical].length>0 && [...changedLogical].every(f=>CRM_PRIVATE_FIELDS.has(f));
    const event={type:"state:changed",mutationId,scopes,changedFields:[...changedLogical],actorId,actorName:String(payload.actorName||""),actorUsername:String(payload.actorUsername||""),view:String(payload.view||""),operationCount:operations.length,privateUserId:privateOnly?actorId:"",adminVisible:Boolean(privateOnly&&[...changedLogical].some(f=>CRM_ADMIN_AGGREGATE_FIELDS.has(f))),...finalMeta};
    await client.query("select pg_notify('lumeris_state_changed',$1)",[JSON.stringify(event)]);
    const confirmationFields=[...changedLogical];
    const confirmationData=confirmationFields.length ? await getStateForActor(confirmationFields,actorId,false,client,actorRole) : {};
    return {ok:true,committed:true,mutationId,operationCount:operations.length,syncedScopes:scopes,changedFields:confirmationFields,data:confirmationData,...finalMeta};
  });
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
 const opportunity= incoming.opportunity && typeof incoming.opportunity==="object" ? clone(incoming.opportunity) : null;
 return transaction(async(client)=>{
  await acquireWriteLock(client);
  const duplicate=await client.query(`select revision from ${T.mutations} where mutation_id=$1 limit 1`,[mutationId]);
  if(duplicate.rowCount){
   return {ok:true,committed:true,duplicate:true,mutationId,...(await meta(client))};
  }
  const currentMeta=await meta(client);
  const changedPhysical=[];
  for(const [field,value] of Object.entries(fieldValues)){
   // Merge by record id under the same DB lock. A stale browser can no longer
   // replace a whole shared collection and erase another user's recent commit.
   const holder=await readLogicalField(field,String(actor.actorId||""),client);
   const currentRows=Array.isArray(holder.value)?clone(holder.value):[];
   const byId=new Map(currentRows.map((row,index)=>[String(row?.id||`@${index}`),row]));
   for(const row of value){
    const key=String(row?.id||"");
    if(!key) continue;
    byId.set(key,{...(byId.get(key)||{}),...clone(row)});
   }
   const merged=[...byId.values()];
   const physical=holder.physical||field;
   await client.query(`insert into ${T.fields}(field,data,revision,updated_at) values($1,$2::jsonb,$3,now()) on conflict(field) do update set data=excluded.data,revision=excluded.revision,updated_at=now()`,[physical,JSON.stringify(merged),currentMeta.revision+1]);
   changedPhysical.push(physical);
  }
  if(opportunity?.id){
   const holder=await readLogicalField("opportunities",String(actor.actorId||""),client);
   const opportunities=Array.isArray(holder.value)?clone(holder.value):[];
   const index=opportunities.findIndex((item)=>String(item?.id||"")===String(opportunity.id));
   if(index>=0) opportunities[index]={...opportunities[index],...opportunity,id:opportunities[index].id};
   else opportunities.push(opportunity);
   const physical=holder.physical||privateField("opportunities",String(actor.actorId||""));
   await client.query(`insert into ${T.fields}(field,data,revision,updated_at) values($1,$2::jsonb,$3,now()) on conflict(field) do update set data=excluded.data,revision=excluded.revision,updated_at=now()`,[physical,JSON.stringify(opportunities),currentMeta.revision+1]);
   changedPhysical.push(physical);
  }
  const revision=currentMeta.revision+1;
  for(const field of changedPhysical){
   await client.query(`insert into ${T.changes}(revision,field) values($1,$2) on conflict do nothing`,[revision,field]);
  }
  await client.query(`update ${T.meta} set revision=$1,updated_at=now() where id=1`,[revision]);
  const changedFields=["sales","salesRankingEntries","transactions","projects","costCenters","installations","protocols","protocolHistory",...(opportunity?["opportunities"]:[])];
  await client.query(`insert into ${T.mutations}(mutation_id,revision,client_id,actor_id,actor_name,actor_username,scopes,changed_fields) values($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb)`,[
   mutationId,revision,String(actor.clientId||""),String(actor.actorId||""),String(actor.actorName||""),String(actor.actorUsername||""),JSON.stringify(["vendas","financeiro","projetos","protocolo","crm"]),JSON.stringify(changedFields)
  ]);
  const finalMeta=await meta(client);
  const event={type:"state:changed",mutationId,scopes:["vendas","financeiro","projetos","protocolo","crm"],changedFields,actorId:String(actor.actorId||""),actorName:String(actor.actorName||""),actorUsername:String(actor.actorUsername||""),view:"vendas",operationCount:changedFields.length,adminVisible:Boolean(opportunity),...finalMeta};
  await client.query("select pg_notify('lumeris_state_changed',$1)",[JSON.stringify(event)]);
  return {ok:true,committed:true,mutationId,changedFields,...finalMeta};
 });
}

async function upsertSharedPerson(person, actor={}) {
  const mutationId=String(actor.mutationId||`person-${crypto.randomUUID()}`);
  const incoming=clone(person||{});
  if(!incoming.id) incoming.id=crypto.randomUUID();
  return transaction(async(client)=>{
    await acquireWriteLock(client);
    const duplicate=await client.query(`select revision from ${T.mutations} where mutation_id=$1 limit 1`,[mutationId]);
    if(duplicate.rows[0]){
      const current=await readLogicalField("people",String(actor.actorId||""),client);
      return {ok:true,committed:true,noChanges:true,mutationId,person:incoming,people:clone(current.value||[]),...(await meta(client))};
    }
    const currentMeta=await meta(client);
    const current=await readLogicalField("people",String(actor.actorId||""),client);
    const people=Array.isArray(current.value)?clone(current.value):[];
    const index=people.findIndex((item)=>String(item?.id||"")===String(incoming.id));
    if(index>=0) people[index]={...people[index],...incoming,id:people[index].id};
    else people.push(incoming);
    const revision=currentMeta.revision+1;
    await client.query(`insert into ${T.fields}(field,data,revision,updated_at) values($1,$2::jsonb,$3,now()) on conflict(field) do update set data=excluded.data,revision=excluded.revision,updated_at=now()`,["people",JSON.stringify(people),revision]);
    await client.query(`insert into ${T.changes}(revision,field) values($1,$2) on conflict do nothing`,[revision,"people"]);
    await client.query(`update ${T.meta} set revision=$1,updated_at=now() where id=1`,[revision]);
    await client.query(`insert into ${T.mutations}(mutation_id,revision,client_id,actor_id,actor_name,actor_username,scopes,changed_fields) values($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb) on conflict(mutation_id) do nothing`,[
      mutationId,revision,String(actor.clientId||""),String(actor.actorId||""),String(actor.actorName||""),String(actor.actorUsername||""),JSON.stringify(["financeiro"]),JSON.stringify(["people"])
    ]);
    const finalMeta=await meta(client);
    const event={type:"state:changed",mutationId,scopes:["financeiro"],changedFields:["people"],actorId:String(actor.actorId||""),actorName:String(actor.actorName||""),actorUsername:String(actor.actorUsername||""),view:"pessoas",operationCount:1,...finalMeta};
    await client.query("select pg_notify('lumeris_state_changed',$1)",[JSON.stringify(event)]);
    return {ok:true,committed:true,mutationId,person:clone(incoming),people:clone(people),...finalMeta};
  });
}

async function setProposalPricingConfig(value, actor={}) {
  const mutationId = String(actor.mutationId || `proposal-settings-${crypto.randomUUID()}`);
  return transaction(async (client) => {
    await acquireWriteLock(client);
    const currentMeta = await meta(client);
    const current = await readLogicalField("proposalPricingConfig", String(actor.actorId||""), client);
    const nextValue = clone(value || {});
    if (canon(current.value) === canon(nextValue)) {
      return {ok:true,committed:true,noChanges:true,mutationId,proposalPricingConfig:clone(current.value),...(await meta(client))};
    }
    const revision = currentMeta.revision + 1;
    await client.query(`insert into ${T.fields}(field,data,revision,updated_at) values($1,$2::jsonb,$3,now()) on conflict(field) do update set data=excluded.data,revision=excluded.revision,updated_at=now()`,["proposalPricingConfig",JSON.stringify(nextValue),revision]);
    await client.query(`insert into ${T.changes}(revision,field) values($1,$2) on conflict do nothing`,[revision,"proposalPricingConfig"]);
    await client.query(`update ${T.meta} set revision=$1,updated_at=now() where id=1`,[revision]);
    await client.query(`insert into ${T.mutations}(mutation_id,revision,client_id,actor_id,actor_name,actor_username,scopes,changed_fields) values($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb) on conflict(mutation_id) do nothing`,[mutationId,revision,String(actor.clientId||""),String(actor.actorId||""),String(actor.actorName||""),String(actor.actorUsername||""),JSON.stringify(["config"]),JSON.stringify(["proposalPricingConfig"])]);
    const finalMeta = await meta(client);
    const event={type:"state:changed",mutationId,scopes:["config"],changedFields:["proposalPricingConfig"],actorId:String(actor.actorId||""),actorName:String(actor.actorName||""),actorUsername:String(actor.actorUsername||""),view:"configpropostas",operationCount:1,...finalMeta};
    await client.query("select pg_notify('lumeris_state_changed',$1)",[JSON.stringify(event)]);
    return {ok:true,committed:true,mutationId,proposalPricingConfig:clone(nextValue),...finalMeta};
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

async function backup(){return transaction(async client=>{await acquireWriteLock(client);const m=await meta(client),data=await getState(null,true,client);const r=await client.query(`insert into ${T.backups}(revision,data) values($1,$2::jsonb) returning id,revision,created_at`,[m.revision,JSON.stringify(data)]);return r.rows[0];});}


async function setOpportunityStageAtomic(opportunityId,newStage,actor={}) {
  const id=String(opportunityId||"").trim();
  const stage=String(newStage||"").trim();
  if(!id) throw Object.assign(new Error("opportunity_id_required"),{statusCode:400});
  if(!["prospeccao","triagem","contato","diagnostico","qualificacao","proposta","negociacao","ganho","perdido"].includes(stage)) {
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

module.exports={PROTOCOL_VERSION,SCOPE_FIELDS,CRM_PRIVATE_FIELDS,CRM_ADMIN_AGGREGATE_FIELDS,fieldsForScopes,seedIfEmpty,migrateFinancePayablesV23,migrateBackupSnapshotV243,migrateBundledBackupV321,meta,getState,getStateForActor,changedFieldsSince,applyPatch,merge,bootstrap,setProposalPricingConfig,commitRegisteredSaleFlow,upsertSharedPerson,backup,getWonOpportunitiesForSales,getOpportunityByIdForActor,setOpportunityStageAtomic,appendProposalGenerationEvent,proposalGenerationStats,mergeConcurrentRecord};
