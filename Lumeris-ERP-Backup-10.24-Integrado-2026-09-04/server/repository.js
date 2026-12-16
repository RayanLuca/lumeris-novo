"use strict";

const crypto = require("crypto");
const { getPool, getStorageMode, ensureSchema, withTransaction, query } = require("./api/_lib/db");
const { publishRealtimeEvent } = require("./enterprise/realtime-bus");
const audit = require("./enterprise/audit");

const ARRAY_FIELDS_WITH_IDS = new Set([
  "sales","tasks","users","people","sellers","crmUnits","invoices","projects","protocols","stockItems","costCenters",
  "bankAccounts","crmPipelines","interactions","transactions","bankMovements","installations","opportunities","bankApiConfigs","stockLocations",
  "stockMovements","protocolHistory","utilityCompanies","opportunityStages","opportunityHistory","installationWorkers","salesRankingEntries","salesTargets","lssPolicies",
  "protocolActivityTypes"
]);

const SERVER_SCOPE_FIELDS = {
  crm: ["crmUnits","crmPipelines","opportunityStages","opportunities","opportunityHistory","sales","salesRankingEntries","salesTargets","sellers","interactions","tasks"],
  financeiro: ["transactions","bankAccounts","bankMovements","bankApiConfigs","invoices"],
  protocolo: ["protocols","protocolHistory","utilityCompanies","protocolActivityTypes"],
  estoque: ["stockItems","stockMovements","stockLocations","stockBaselineVersion","stockManualImportAt","stockManualImportSource","stockCatalogMigrationVersion"],
  projetos: ["projects","costCenters","installations","installationWorkers"],
  lss: ["lssPolicies"],
  config: ["users","maintenance","proposalPricingConfig"],
};
const SERVER_SHARED_FIELDS = ["people"];

function clone(value) { return value === undefined ? undefined : JSON.parse(JSON.stringify(value)); }
function canonical(value) {
  if (value === undefined) return "__undefined__";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  return `{${Object.keys(value).sort().map((k)=>`${JSON.stringify(k)}:${canonical(value[k])}`).join(",")}}`;
}
function stableId(value, index) {
  if (value && typeof value === "object" && value.id !== undefined && value.id !== null && String(value.id) !== "") return String(value.id);
  return `row-${index}-${crypto.createHash("sha1").update(JSON.stringify(value ?? null)).digest("hex").slice(0,12)}`;
}
function fieldsForScopes(scopes) {
  const list = Array.isArray(scopes) ? scopes : [scopes].filter(Boolean);
  const names = list.includes("all") ? Object.keys(SERVER_SCOPE_FIELDS) : list;
  const out = new Set(SERVER_SHARED_FIELDS);
  for (const scope of names) for (const field of (SERVER_SCOPE_FIELDS[scope] || [])) out.add(field);
  return [...out];
}
function sanitizeRecord(field, item) {
  if (field !== "users" || !item || typeof item !== "object") return item;
  const clean = { ...item };
  delete clean.passwordHash; delete clean.salt; delete clean.password;
  return clean;
}
function sanitizeState(state, fields = null, includeSecrets = false) {
  const wanted = Array.isArray(fields) && fields.length ? new Set(fields) : null;
  const out = {};
  for (const [field, value] of Object.entries(state || {})) {
    if (wanted && !wanted.has(field)) continue;
    out[field] = Array.isArray(value)
      ? value.map((x)=> includeSecrets ? clone(x) : sanitizeRecord(field, clone(x)))
      : clone(value);
  }
  return out;
}
function mergeRecordChanges(remoteValue, baseValue, localValue) {
  const isObj = (v)=>Boolean(v) && typeof v === "object" && !Array.isArray(v);
  if (!isObj(remoteValue) || !isObj(baseValue) || !isObj(localValue)) return clone(localValue);
  const merged = clone(remoteValue);
  const keys = new Set([...Object.keys(baseValue), ...Object.keys(localValue)]);
  for (const key of keys) {
    const baseHas = Object.prototype.hasOwnProperty.call(baseValue,key);
    const localHas = Object.prototype.hasOwnProperty.call(localValue,key);
    const changed = baseHas !== localHas || (localHas && canonical(baseValue[key]) !== canonical(localValue[key]));
    if (!changed) continue;
    if (!localHas) { delete merged[key]; continue; }
    if (isObj(remoteValue?.[key]) && isObj(baseValue?.[key]) && isObj(localValue?.[key])) merged[key] = mergeRecordChanges(remoteValue[key], baseValue[key], localValue[key]);
    else merged[key] = clone(localValue[key]);
  }
  return merged;
}
function preserveUserSecrets(current, incoming) {
  if (!current) return incoming;
  const next = { ...current, ...(incoming || {}) };
  if (!String(incoming?.passwordHash || "").trim() || !String(incoming?.salt || "").trim()) {
    if (current.passwordHash) next.passwordHash = current.passwordHash; else delete next.passwordHash;
    if (current.salt) next.salt = current.salt; else delete next.salt;
  }
  return next;
}

async function ensureRepositorySchema() {
  await ensureSchema();
  if (getStorageMode() !== "postgres") return;
  await getPool().query(`
    create table if not exists sync_revision_fields (
      revision bigint not null,
      field text not null,
      primary key(revision, field)
    );
    create index if not exists sync_revision_fields_revision_idx on sync_revision_fields(revision);
  `);
  await migrateV15NormalizedStateIfNewer();
}

let v15MigrationChecked = false;
async function migrateV15NormalizedStateIfNewer() {
  if (v15MigrationChecked || getStorageMode() !== "postgres") return;
  v15MigrationChecked = true;
  const pool = getPool();
  try {
    const exists = await pool.query(`select to_regclass('public.app_meta') as meta, to_regclass('public.app_records') as records, to_regclass('public.app_singletons') as singletons`);
    const row = exists.rows[0] || {};
    if (!row.meta || !row.records || !row.singletons) return;
    const legacy = await pool.query(`select revision,version,updated_at,data from sync_state where id=1`);
    const normalizedMeta = await pool.query(`select revision,version,updated_at from app_meta where id=1`);
    const old = legacy.rows[0] || {};
    const meta = normalizedMeta.rows[0] || {};
    if (Number(meta.revision || 0) <= Number(old.revision || 0)) return;

    const records = await pool.query(`select entity_type,data,sort_order,record_id from app_records order by entity_type,sort_order,record_id`);
    const singles = await pool.query(`select key,data from app_singletons`);
    const state = {};
    for (const rec of records.rows) {
      if (!state[rec.entity_type]) state[rec.entity_type] = [];
      state[rec.entity_type].push(rec.data);
    }
    for (const one of singles.rows) state[one.key] = one.data;
    await pool.query(`update sync_state set revision=$1,version=$2,updated_at=$3,data=$4 where id=1`, [Number(meta.revision||0),String(meta.version||`${Number(meta.revision||0)}:`),meta.updated_at||new Date().toISOString(),JSON.stringify(state)]);
    console.log(`Migração v15 -> v16 concluída: revisão ${Number(meta.revision||0)} consolidada em sync_state.`);
  } catch (error) {
    v15MigrationChecked = false;
    throw error;
  }
}
async function migrateLegacyStateIfNeeded() { await ensureRepositorySchema(); }

async function getMeta(client = null) {
  await ensureRepositorySchema();
  const db = client || (getStorageMode() === "postgres" ? getPool() : { query });
  const r = await db.query(`select revision, version, updated_at from sync_state where id=1`);
  const row = r.rows[0] || {};
  return { revision:Number(row.revision||0), version:String(row.version||"0:"), updatedAt:row.updated_at?.toISOString?.() || row.updated_at || "" };
}

async function getState(fields = null, client = null, options = {}) {
  await ensureRepositorySchema();
  const db = client || (getStorageMode() === "postgres" ? getPool() : { query });
  const r = await db.query(`select data from sync_state where id=1`);
  return sanitizeState(r.rows[0]?.data || {}, fields, options.includeSecrets === true);
}

async function fieldsChangedSince(revision) {
  await ensureRepositorySchema();
  if (getStorageMode() !== "postgres") return null;
  const meta = await getMeta();
  const since = Number(revision || 0);
  if (since >= meta.revision) return [];
  const r = await getPool().query(`select distinct field from sync_revision_fields where revision > $1 and revision <= $2 order by field`, [since, meta.revision]);
  return r.rows.length ? r.rows.map((x)=>String(x.field)) : null;
}

function mergeScopedState(currentData, baseData, localData, scopes) {
  const nextData = clone(currentData || {});
  const touched = [];
  for (const field of fieldsForScopes(scopes)) {
    const baseValue = baseData?.[field];
    const localValue = localData?.[field];
    if (canonical(baseValue) === canonical(localValue)) continue;

    if (Array.isArray(baseValue) || Array.isArray(localValue) || ARRAY_FIELDS_WITH_IDS.has(field)) {
      const currentArray = Array.isArray(nextData[field]) ? nextData[field] : [];
      const baseArray = Array.isArray(baseValue) ? baseValue : [];
      const localArray = Array.isArray(localValue) ? localValue : [];
      const currentMap = new Map(currentArray.map((x,i)=>[stableId(x,i),x]));
      const baseMap = new Map(baseArray.map((x,i)=>[stableId(x,i),x]));
      const localMap = new Map(localArray.map((x,i)=>[stableId(x,i),x]));
      const order = localArray.map((x,i)=>stableId(x,i));

      for (const [id, localItem] of localMap) {
        const baseItem = baseMap.get(id);
        const currentItem = currentMap.get(id);
        if (baseItem && canonical(baseItem) === canonical(localItem)) continue;
        let value = currentItem && baseItem ? mergeRecordChanges(currentItem, baseItem, localItem) : clone(localItem);
        if (field === "users") value = preserveUserSecrets(currentItem, value);
        currentMap.set(id, value);
        touched.push({field,id,type:"upsert"});
      }
      for (const [id] of baseMap) {
        if (!localMap.has(id) && currentMap.has(id)) {
          currentMap.delete(id);
          touched.push({field,id,type:"delete"});
        }
      }
      const ordered = [];
      const seen = new Set();
      for (const id of order) if (currentMap.has(id)) { ordered.push(currentMap.get(id)); seen.add(id); }
      for (const [id,val] of currentMap) if (!seen.has(id)) ordered.push(val);
      nextData[field] = ordered;
      continue;
    }

    nextData[field] = clone(localValue ?? null);
    touched.push({field,type:"replace"});
  }
  return { nextData, touched, changedFields:[...new Set(touched.map((x)=>x.field))] };
}

async function applyScopedMerge(payload) {
  await ensureRepositorySchema();
  return withTransaction(async (client) => {
    const mutationId = String(payload.mutationId || crypto.randomUUID());
    const scopes = Array.isArray(payload.scopes) ? payload.scopes : [payload.scopes].filter(Boolean);
    const allowedFields = fieldsForScopes(scopes);
    const duplicate = await client.query(`select 1 from sync_mutations where mutation_id=$1`, [mutationId]);
    const locked = await client.query(`select revision,version,updated_at,data from sync_state where id=1 for update`);
    const row = locked.rows[0] || {revision:0,version:"0:",data:{}};
    const currentData = row.data || {};
    if (duplicate.rowCount) {
      return { ok:true, committed:true, duplicate:true, mutationId, revision:Number(row.revision||0), version:String(row.version||"0:"), updatedAt:row.updated_at?.toISOString?.() || row.updated_at || "", operationCount:0, syncedScopes:scopes, data:sanitizeState(currentData,allowedFields,false) };
    }

    const merged = mergeScopedState(currentData, payload.baseData || {}, payload.data || {}, scopes);
    if (!merged.touched.length) {
      return { ok:true, committed:true, noChanges:true, mutationId, revision:Number(row.revision||0), version:String(row.version||"0:"), updatedAt:row.updated_at?.toISOString?.() || row.updated_at || "", operationCount:0, syncedScopes:scopes, data:sanitizeState(currentData,allowedFields,false) };
    }

    const revision = Number(row.revision||0) + 1;
    const updatedAt = new Date().toISOString();
    const version = `${revision}:${updatedAt}`;
    await client.query(`update sync_state set revision=$1,version=$2,updated_at=$3,data=$4 where id=1`, [revision,version,updatedAt,JSON.stringify(merged.nextData)]);
    await client.query(`insert into sync_mutations(mutation_id,client_id,actor_id,actor_name,actor_username,view,scopes,operation_count) values($1,$2,$3,$4,$5,$6,$7,$8)`, [mutationId,String(payload.clientId||""),String(payload.actorId||""),String(payload.actorName||""),String(payload.actorUsername||""),String(payload.view||""),JSON.stringify(scopes),merged.touched.length]);
    for (const field of merged.changedFields) await client.query(`insert into sync_revision_fields(revision,field) values($1,$2) on conflict do nothing`, [revision,field]);
    await client.query(`delete from sync_revision_fields where revision < $1`, [Math.max(0,revision-5000)]);
    await audit.recordMutation({ mutationId, actorId:String(payload.actorId||""), actorName:String(payload.actorName||""), actorUsername:String(payload.actorUsername||""), clientId:String(payload.clientId||""), view:String(payload.view||""), scopes, baseRevision:Number(payload.baseRevision||row.revision||0), revision, operations:merged.touched }, { client });
    await publishRealtimeEvent(client,{ type:"state:changed", revision,version,updatedAt,mutationId,scopes,changedFields:merged.changedFields,actorId:String(payload.actorId||""),actorName:String(payload.actorName||""),actorUsername:String(payload.actorUsername||""),view:String(payload.view||""),operationCount:merged.touched.length });
    return { ok:true, committed:true, revision,version,updatedAt,mutationId,operationCount:merged.touched.length,syncedScopes:scopes,changedFields:merged.changedFields,data:sanitizeState(merged.nextData,allowedFields,false) };
  });
}

async function applyMutation(payload) {
  // v3.2: aplica o patch dentro da MESMA transação que lê o estado atual.
  // Isso elimina a janela getState -> outra gravação -> lock que transformava
  // alterações independentes em conflito. Upserts fazem merge de campos usando
  // baseValue; campos que só o outro usuário alterou são preservados.
  await ensureRepositorySchema();
  return withTransaction(async (client) => {
    const mutationId = String(payload.mutationId || crypto.randomUUID());
    const scopes = Array.isArray(payload.scopes) ? payload.scopes : [payload.scopes].filter(Boolean);
    const allowed = new Set(fieldsForScopes(scopes));
    const duplicate = await client.query(`select 1 from sync_mutations where mutation_id=$1`, [mutationId]);
    const locked = await client.query(`select revision,version,updated_at,data from sync_state where id=1 for update`);
    const row = locked.rows[0] || { revision:0, version:"0:", data:{} };
    const currentData = clone(row.data || {});
    if (duplicate.rowCount) {
      return { ok:true, committed:true, duplicate:true, mutationId, revision:Number(row.revision||0), version:String(row.version||"0:"), updatedAt:row.updated_at?.toISOString?.() || row.updated_at || "", operationCount:0, syncedScopes:scopes };
    }

    const touched = [];
    for (const op of (Array.isArray(payload.operations) ? payload.operations : [])) {
      const field = String(op.field || "");
      if (!field || !allowed.has(field)) continue;
      if (op.type === "replace") {
        if (canonical(currentData[field]) !== canonical(op.value)) {
          currentData[field] = clone(op.value);
          touched.push({ field, type:"replace" });
        }
        continue;
      }
      if (op.type !== "upsert" && op.type !== "delete") continue;
      if (!Array.isArray(currentData[field])) currentData[field] = [];
      const id = String(op.id || "");
      if (!id) continue;
      const idx = currentData[field].findIndex((x)=>String(x?.id || "") === id);
      if (op.type === "delete") {
        if (idx >= 0) { currentData[field].splice(idx,1); touched.push({field,id,type:"delete"}); }
        continue;
      }
      let incoming = clone(op.value);
      if (!incoming || String(incoming.id || "") !== id) continue;
      const remote = idx >= 0 ? currentData[field][idx] : null;
      if (remote && op.baseValue && typeof op.baseValue === "object") {
        incoming = mergeRecordChanges(remote, op.baseValue, incoming);
      }
      if (field === "users") incoming = preserveUserSecrets(remote, incoming);
      if (idx >= 0) {
        if (canonical(remote) === canonical(incoming)) continue;
        currentData[field][idx] = incoming;
      } else currentData[field].push(incoming);
      touched.push({field,id,type:"upsert"});
    }

    if (!touched.length) {
      return { ok:true, committed:true, noChanges:true, mutationId, revision:Number(row.revision||0), version:String(row.version||"0:"), updatedAt:row.updated_at?.toISOString?.() || row.updated_at || "", operationCount:0, syncedScopes:scopes };
    }
    const revision = Number(row.revision||0) + 1;
    const updatedAt = new Date().toISOString();
    const version = `${revision}:${updatedAt}`;
    const changedFields = [...new Set(touched.map((x)=>x.field))];
    await client.query(`update sync_state set revision=$1,version=$2,updated_at=$3,data=$4 where id=1`, [revision,version,updatedAt,JSON.stringify(currentData)]);
    await client.query(`insert into sync_mutations(mutation_id,client_id,actor_id,actor_name,actor_username,view,scopes,operation_count) values($1,$2,$3,$4,$5,$6,$7,$8)`, [mutationId,String(payload.clientId||""),String(payload.actorId||""),String(payload.actorName||""),String(payload.actorUsername||""),String(payload.view||""),JSON.stringify(scopes),touched.length]);
    for (const field of changedFields) await client.query(`insert into sync_revision_fields(revision,field) values($1,$2) on conflict do nothing`, [revision,field]);
    await client.query(`delete from sync_revision_fields where revision < $1`, [Math.max(0,revision-5000)]);
    await audit.recordMutation({ mutationId, actorId:String(payload.actorId||""), actorName:String(payload.actorName||""), actorUsername:String(payload.actorUsername||""), clientId:String(payload.clientId||""), view:String(payload.view||""), scopes, baseRevision:Number(payload.baseRevision||row.revision||0), revision, operations:touched }, { client });
    await publishRealtimeEvent(client,{ type:"state:changed",revision,version,updatedAt,mutationId,scopes,changedFields,actorId:String(payload.actorId||""),actorName:String(payload.actorName||""),actorUsername:String(payload.actorUsername||""),view:String(payload.view||""),operationCount:touched.length });
    return { ok:true, committed:true, revision,version,updatedAt,mutationId,operationCount:touched.length,syncedScopes:scopes,changedFields };
  });
}

async function bootstrapState(data, actor={}) {
  await ensureRepositorySchema();
  return withTransaction(async (client)=>{
    const r=await client.query(`select revision,data from sync_state where id=1 for update`);
    const row=r.rows[0]||{};
    if(Number(row.revision||0)>0 || row.data) return {ok:true,alreadyInitialized:true,...await getMeta(client),data:await getState(null,client)};
    const revision=1, updatedAt=new Date().toISOString(), version=`1:${updatedAt}`, mutationId=`bootstrap-${crypto.randomUUID()}`;
    await client.query(`update sync_state set revision=$1,version=$2,updated_at=$3,data=$4 where id=1`,[revision,version,updatedAt,JSON.stringify(data||{})]);
    await client.query(`insert into sync_mutations(mutation_id,client_id,actor_id,actor_name,actor_username,view,scopes,operation_count) values($1,$2,$3,$4,$5,$6,$7,$8)`,[mutationId,String(actor.clientId||""),String(actor.actorId||""),String(actor.actorName||""),String(actor.actorUsername||""),"bootstrap",JSON.stringify(["all"]),1]);
    for (const field of Object.keys(data||{})) await client.query(`insert into sync_revision_fields(revision,field) values($1,$2) on conflict do nothing`,[revision,field]);
    await publishRealtimeEvent(client,{type:"state:changed",revision,version,updatedAt,mutationId,scopes:["all"],actorId:String(actor.actorId||""),actorName:String(actor.actorName||""),view:"bootstrap",operationCount:1});
    return {ok:true,committed:true,revision,version,updatedAt,mutationId,data:sanitizeState(data||{},null,false)};
  });
}

async function createBackup() {
  await ensureRepositorySchema();
  return withTransaction(async(client)=>{
    const r=await client.query(`select revision,version,updated_at,data from sync_state where id=1 for update`); const row=r.rows[0]||{};
    const ins=await client.query(`insert into sync_state_backups(revision,version,updated_at,data) values($1,$2,$3,$4) returning id,created_at,revision,version`,[Number(row.revision||0),String(row.version||""),row.updated_at||null,JSON.stringify(row.data||{})]);
    await client.query(`delete from sync_state_backups where id in (select id from sync_state_backups order by created_at desc offset 30)`);
    return ins.rows[0];
  });
}
async function listBackups(limit=30) {
  await ensureRepositorySchema(); const n=Math.max(1,Math.min(100,Number(limit)||30));
  const r=await (getStorageMode()==="postgres"?getPool():{query}).query(`select id,created_at,revision,version,octet_length(data::text) as bytes from sync_state_backups order by created_at desc limit $1`,[n]); return r.rows;
}
async function restoreBackup(id,actor={}) {
  await ensureRepositorySchema();
  return withTransaction(async(client)=>{
    const b=await client.query(`select data from sync_state_backups where id=$1 for update`,[id]); if(!b.rowCount) throw new Error("backup_not_found");
    const cur=await client.query(`select revision from sync_state where id=1 for update`); const revision=Number(cur.rows[0]?.revision||0)+1; const updatedAt=new Date().toISOString(); const version=`${revision}:${updatedAt}`; const mutationId=`restore-${id}-${revision}`;
    await client.query(`update sync_state set revision=$1,version=$2,updated_at=$3,data=$4 where id=1`,[revision,version,updatedAt,JSON.stringify(b.rows[0].data||{})]);
    await client.query(`insert into sync_mutations(mutation_id,client_id,actor_id,actor_name,actor_username,view,scopes,operation_count) values($1,$2,$3,$4,$5,$6,$7,$8) on conflict do nothing`,[mutationId,"",String(actor.actorId||""),String(actor.actorName||"Administrador"),"","backup.restore",JSON.stringify(["all"]),1]);
    for (const field of Object.keys(b.rows[0].data||{})) await client.query(`insert into sync_revision_fields(revision,field) values($1,$2) on conflict do nothing`,[revision,field]);
    await publishRealtimeEvent(client,{type:"state:changed",revision,version,updatedAt,mutationId,scopes:["all"],actorId:String(actor.actorId||""),actorName:String(actor.actorName||"Administrador"),view:"backup.restore",operationCount:1,restored:true});
    return {revision,version,updatedAt};
  });
}

module.exports={ensureRepositorySchema,migrateLegacyStateIfNeeded,getMeta,getState,fieldsChangedSince,applyMutation,applyScopedMerge,bootstrapState,createBackup,listBackups,restoreBackup,mergeRecordChanges,mergeScopedState,fieldsForScopes};
