"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { db, migrate, transaction } = require("./database");

const PROTOCOL_VERSION = 20;
const SCOPE_FIELDS = {
  crm: ["crmUnits","crmPipelines","opportunityStages","opportunities","opportunityHistory","sales","salesRankingEntries","salesTargets","sellers","interactions","tasks","people"],
  financeiro: ["transactions","bankAccounts","bankMovements","bankApiConfigs","invoices","people"],
  protocolo: ["protocols","protocolHistory","utilityCompanies","protocolActivityTypes","people"],
  estoque: ["stockItems","stockMovements","stockLocations","stockBaselineVersion"],
  projetos: ["projects","costCenters","installations","installationWorkers","people"],
  config: ["users","maintenance","proposalPricingConfig"],
};

const clone = (v) => v == null ? v : JSON.parse(JSON.stringify(v));
const canon = (v) => JSON.stringify(v === undefined ? null : v);
function fieldsForScopes(scopes) {
  const list = Array.isArray(scopes) ? scopes : [scopes].filter(Boolean);
  if (list.includes("all")) return null;
  return [...new Set(list.flatMap((s) => SCOPE_FIELDS[s] || []))];
}
function stableId(item, index) {
  if (item && typeof item === "object") {
    for (const k of ["id","uuid","code","key","username","name"]) if (item[k] != null && item[k] !== "") return String(item[k]);
  }
  return `@${index}:${canon(item)}`;
}
function mergeObject(current, base, local) {
  if (!base || typeof base !== "object" || Array.isArray(base) || !local || typeof local !== "object" || Array.isArray(local)) return clone(local);
  const out = { ...(current && typeof current === "object" && !Array.isArray(current) ? clone(current) : {}) };
  const keys = new Set([...Object.keys(base), ...Object.keys(local)]);
  for (const key of keys) {
    const b = base[key], l = local[key];
    if (canon(b) === canon(l)) continue;
    if (l === undefined) delete out[key]; else out[key] = clone(l);
  }
  return out;
}
function preserveUserSecrets(current, next) {
  if (!current || !next || typeof next !== "object") return next;
  const out = { ...next };
  if (!out.salt && current.salt) out.salt = current.salt;
  if (!out.passwordHash && current.passwordHash) out.passwordHash = current.passwordHash;
  return out;
}
function mergeArray(currentArr, baseArr, localArr, field) {
  const current = Array.isArray(currentArr) ? currentArr : [];
  const base = Array.isArray(baseArr) ? baseArr : [];
  const local = Array.isArray(localArr) ? localArr : [];
  const c = new Map(current.map((x,i)=>[stableId(x,i),x]));
  const b = new Map(base.map((x,i)=>[stableId(x,i),x]));
  const l = new Map(local.map((x,i)=>[stableId(x,i),x]));
  let changed = false;
  for (const [id, localItem] of l) {
    const baseItem = b.get(id), currentItem = c.get(id);
    if (baseItem !== undefined && canon(baseItem) === canon(localItem)) continue;
    let next = baseItem !== undefined ? mergeObject(currentItem, baseItem, localItem) : clone(localItem);
    if (field === "users") next = preserveUserSecrets(currentItem, next);
    if (canon(currentItem) !== canon(next)) { c.set(id, next); changed = true; }
  }
  for (const [id, baseItem] of b) {
    if (l.has(id) || !c.has(id)) continue;
    const currentItem = c.get(id);
    // Delete only when nobody else changed that same record after our base revision.
    if (canon(currentItem) === canon(baseItem)) { c.delete(id); changed = true; }
  }
  const order = local.map((x,i)=>stableId(x,i));
  const out = []; const seen = new Set();
  for (const id of order) if (c.has(id)) { out.push(c.get(id)); seen.add(id); }
  for (const [id, value] of c) if (!seen.has(id)) out.push(value);
  return { value: out, changed };
}

async function seedIfEmpty() {
  await migrate();
  const count = await db().query("select count(*)::int as n from app_state_fields");
  if (Number(count.rows[0]?.n || 0) > 0) return false;
  const seedFile = path.resolve(__dirname, "../data/seed-state.json");
  if (!fs.existsSync(seedFile)) return false;
  const data = JSON.parse(fs.readFileSync(seedFile, "utf8"));
  if (!data || typeof data !== "object" || !Object.keys(data).length) return false;
  await transaction(async (client) => {
    await client.query("select pg_advisory_xact_lock($1)", [74291031]);
    const again = await client.query("select count(*)::int as n from app_state_fields");
    if (Number(again.rows[0]?.n || 0) > 0) return;
    for (const [field, value] of Object.entries(data)) {
      await client.query("insert into app_state_fields(field,data,revision,updated_at) values($1,$2::jsonb,1,now())", [field, JSON.stringify(value)]);
      await client.query("insert into app_field_changes(revision,field) values(1,$1) on conflict do nothing", [field]);
    }
    await client.query("update app_meta set revision=1,updated_at=now() where id=1");
  });
  return true;
}

async function meta(client = db()) {
  const r = await client.query("select revision,updated_at from app_meta where id=1");
  const revision = Number(r.rows[0]?.revision || 0);
  const updatedAt = r.rows[0]?.updated_at ? new Date(r.rows[0].updated_at).toISOString() : "";
  return { revision, updatedAt, version: `${revision}:${updatedAt}` };
}
async function getState(fields = null, includeSecrets = false, client = db()) {
  let r;
  if (Array.isArray(fields) && fields.length) r = await client.query("select field,data from app_state_fields where field = any($1::text[])", [fields]);
  else r = await client.query("select field,data from app_state_fields");
  const out = {};
  for (const row of r.rows) out[row.field] = row.data;
  if (!includeSecrets && Array.isArray(out.users)) out.users = out.users.map(({salt,passwordHash,...u})=>u);
  return out;
}
async function changedFieldsSince(revision) {
  const r = await db().query("select distinct field from app_field_changes where revision > $1 order by field", [Number(revision || 0)]);
  return r.rows.map((x)=>x.field);
}

async function merge(payload) {
  const mutationId = String(payload.mutationId || crypto.randomUUID());
  const scopes = Array.isArray(payload.scopes) ? payload.scopes : [payload.scopes].filter(Boolean);
  const requestedFields = fieldsForScopes(scopes);
  return transaction(async (client) => {
    await client.query("select pg_advisory_xact_lock($1)", [74291031]);
    const dup = await client.query("select revision from app_mutations where mutation_id=$1", [mutationId]);
    if (dup.rowCount) {
      const m = await meta(client); const data = await getState(requestedFields, false, client);
      return { ok:true, committed:true, duplicate:true, mutationId, operationCount:0, syncedScopes:scopes, data, ...m };
    }
    const currentMeta = await meta(client);
    const fields = requestedFields || [...new Set([...Object.keys(payload.baseData||{}), ...Object.keys(payload.data||{})])];
    const current = await getState(fields, true, client);
    const changed = [];
    for (const field of fields) {
      if (!(field in (payload.data || {}))) continue;
      const baseValue = payload.baseData?.[field];
      const localValue = payload.data?.[field];
      const currentValue = current[field];
      let next = currentValue, didChange = false;
      if (Array.isArray(localValue) || Array.isArray(baseValue) || Array.isArray(currentValue)) {
        const result = mergeArray(currentValue, baseValue, localValue, field); next = result.value; didChange = result.changed;
      } else if (canon(baseValue) !== canon(localValue)) {
        next = clone(localValue); didChange = canon(currentValue) !== canon(next);
      }
      if (!didChange) continue;
      changed.push({ field, value: next });
    }
    if (!changed.length) {
      const data = await getState(fields, false, client);
      return { ok:true, committed:true, noChanges:true, mutationId, operationCount:0, syncedScopes:scopes, data, ...currentMeta };
    }
    const revision = currentMeta.revision + 1;
    for (const item of changed) {
      await client.query(`insert into app_state_fields(field,data,revision,updated_at) values($1,$2::jsonb,$3,now())
        on conflict(field) do update set data=excluded.data,revision=excluded.revision,updated_at=now()`, [item.field, JSON.stringify(item.value), revision]);
      await client.query("insert into app_field_changes(revision,field) values($1,$2) on conflict do nothing", [revision,item.field]);
    }
    await client.query("update app_meta set revision=$1,updated_at=now() where id=1", [revision]);
    await client.query(`insert into app_mutations(mutation_id,revision,client_id,actor_id,actor_name,actor_username,scopes,changed_fields)
      values($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb)`, [mutationId,revision,String(payload.clientId||""),String(payload.actorId||""),String(payload.actorName||""),String(payload.actorUsername||""),JSON.stringify(scopes),JSON.stringify(changed.map(x=>x.field))]);
    await client.query("delete from app_field_changes where revision < $1", [Math.max(0, revision - 10000)]);
    await client.query("delete from app_mutations where created_at < now() - interval '45 days'");
    const finalMeta = await meta(client);
    const data = await getState(fields, false, client);
    const event = { type:"state:changed", mutationId, scopes, changedFields:changed.map(x=>x.field), actorId:String(payload.actorId||""), actorName:String(payload.actorName||""), actorUsername:String(payload.actorUsername||""), view:String(payload.view||""), operationCount:changed.length, ...finalMeta };
    await client.query("select pg_notify('lumeris_state_changed',$1)", [JSON.stringify(event)]);
    return { ok:true, committed:true, mutationId, operationCount:changed.length, syncedScopes:scopes, changedFields:event.changedFields, data, ...finalMeta };
  });
}

async function bootstrap(data, actor={}) {
  const m = await meta();
  if (m.revision > 0) return { ok:true, alreadyInitialized:true, data:await getState(), ...m };
  return merge({ mutationId:String(actor.mutationId||`bootstrap-${crypto.randomUUID()}`), clientId:actor.clientId, actorId:actor.actorId, actorName:actor.actorName, actorUsername:actor.actorUsername, scopes:["all"], baseData:{}, data:data||{} });
}

async function backup() {
  return transaction(async client => {
    await client.query("select pg_advisory_xact_lock($1)",[74291031]);
    const m=await meta(client), data=await getState(null,true,client);
    const r=await client.query("insert into app_backups(revision,data) values($1,$2::jsonb) returning id,revision,created_at",[m.revision,JSON.stringify(data)]);
    await client.query("delete from app_backups where id in (select id from app_backups order by created_at desc offset 30)");
    return r.rows[0];
  });
}

module.exports = { PROTOCOL_VERSION, SCOPE_FIELDS, fieldsForScopes, seedIfEmpty, meta, getState, changedFieldsSince, merge, bootstrap, backup };
