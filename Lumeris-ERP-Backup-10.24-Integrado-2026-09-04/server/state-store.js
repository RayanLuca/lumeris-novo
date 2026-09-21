"use strict";
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const fs = require("fs");
const path = require("path");
const { db, ensureSchema, transaction } = require("../api/_lib/db");

const PROTOCOL_VERSION = 21;
const SCOPES = {
  crm:["crmUnits","crmPipelines","opportunityStages","opportunities","opportunityHistory","interactions","tasks","salesRankingEntries"],
  vendas:["sales","salesRankingEntries","salesTargets","sellers"],
  financeiro:["transactions","bankAccounts","bankMovements","bankApiConfigs","invoices"],
  protocolo:["protocols","protocolHistory","utilityCompanies","protocolActivityTypes"],
  estoque:["stockItems","stockMovements","stockLocations","stockBaselineVersion"],
  projetos:["projects","costCenters","installations","installationWorkers"],
  config:["users","maintenance","proposalPricingConfig"]
};
const SHARED = ["people"];
const PRIVATE_CRM = new Set(["opportunities","opportunityHistory","interactions","tasks"]);
const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
function canonical(value) { if (value === undefined) return "__undefined__"; if (value === null || typeof value !== "object") return JSON.stringify(value); if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`; return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(",")}}`; }
function checksum(value) { return crypto.createHash("sha256").update(canonical(value)).digest("hex").slice(0,16); }
function fieldsForScopes(scopes) { const names = scopes.includes("all") ? Object.keys(SCOPES) : scopes; return [...new Set([...SHARED,...names.flatMap(name => SCOPES[name] || [])])]; }
async function readRow(client = db(), lock = false) { await ensureSchema(); const result = await client.query(`select revision,version,updated_at,data from sync_state where id=1${lock ? " for update" : ""}`); const row = result.rows[0]; return {revision:Number(row.revision || 0),version:String(row.version || "0:"),updatedAt:row.updated_at?.toISOString?.() || "",data:row.data || {}}; }
async function readState() { return (await readRow()).data; }
function publicUser(user) { const value = clone(user); delete value.passwordHash; delete value.salt; delete value.password; return value; }
function sanitizeForActor(data, actor) {
  const next = clone(data || {});
  next.users = (next.users || []).map(publicUser);
  if (["administrador","gerente_comercial"].includes(actor?.role)) return next;
  const actorId = String(actor?.sub || "");
  const owned = item => String(item?.ownerUserId || item?.userId || item?.createdByUserId || "") === actorId;
  next.opportunities = (next.opportunities || []).filter(owned);
  const opportunityIds = new Set(next.opportunities.map(item => String(item.id)));
  next.opportunityHistory = (next.opportunityHistory || []).filter(item => opportunityIds.has(String(item.opportunityId)) || owned(item));
  next.interactions = (next.interactions || []).filter(item => !item.opportunityId || opportunityIds.has(String(item.opportunityId)) || owned(item));
  next.tasks = (next.tasks || []).filter(item => !item.opportunityId || opportunityIds.has(String(item.opportunityId)) || owned(item));
  return next;
}
function selectFields(data, fields) { const out={}; for(const field of fields) if(Object.prototype.hasOwnProperty.call(data,field)) out[field]=data[field]; return out; }
async function initializeAdmin() {
  const username = String(process.env.INITIAL_ADMIN_USERNAME || "adm").trim().toLowerCase();
  const password = String(process.env.INITIAL_ADMIN_PASSWORD || "");
  if (!password) return false;
  return transaction(async client => {
    const row = await readRow(client, true); const data = clone(row.data || {}); data.users = Array.isArray(data.users) ? data.users : [];
    if (data.users.length) return false;
    data.users.push({id:"master-adm",username,name:"Administrador",role:"administrador",sectors:["financeiro","comercial","vendas","projetos","instaladores","engenharia","diretoria"],active:true,passwordHash:await bcrypt.hash(password,12),createdAt:new Date().toISOString()});
    const revision = row.revision + 1, now = new Date().toISOString(), version = `${revision}:${now}`;
    await client.query("update sync_state set revision=$1,version=$2,updated_at=$3,data=$4::jsonb where id=1",[revision,version,now,JSON.stringify(data)]); return true;
  });
}
async function initializeData() {
  const seedPath=path.join(__dirname,"data","initial-state-2026-09-21.json");
  if(!fs.existsSync(seedPath))return false;
  return transaction(async client=>{
    const row=await readRow(client,true);
    const current=row.data&&typeof row.data==="object"?row.data:{};
    if(row.revision>0||Object.keys(current).length>0)return false;
    const seed=JSON.parse(fs.readFileSync(seedPath,"utf8"));
    if(!seed||typeof seed!=="object"||!Array.isArray(seed.people)||!Array.isArray(seed.users))throw new Error("initial_state_invalid");
    const now=new Date().toISOString(),revision=1,version=`${revision}:${now}`;
    await client.query("update sync_state set revision=$1,version=$2,updated_at=$3,data=$4::jsonb where id=1",[revision,version,now,JSON.stringify(seed)]);
    return true;
  });
}
function enforcePrivateOperation(operation, current, actor) {
  if (!PRIVATE_CRM.has(operation.field) || ["administrador","gerente_comercial"].includes(actor.role)) return;
  const actorId = String(actor.sub || "");
  const existing = Array.isArray(current[operation.field]) ? current[operation.field].find(item => String(item.id) === String(operation.id)) : null;
  const owner = String(operation.value?.ownerUserId || operation.value?.userId || operation.value?.createdByUserId || existing?.ownerUserId || existing?.userId || existing?.createdByUserId || actorId);
  if (owner !== actorId) { const error = new Error("private_record_forbidden"); error.statusCode = 403; throw error; }
  if (operation.value && operation.field === "opportunities") operation.value.ownerUserId = actorId;
}
function applyOperation(data, operation) {
  const field = String(operation.field || ""), type = String(operation.type || "");
  if (type === "replace") { if (operation.baseChecksum && checksum(data[field]) !== String(operation.baseChecksum)) return {conflict:{field,reason:"changed_after_base"}}; data[field] = clone(operation.value); return {changed:true}; }
  if (!["upsert","delete"].includes(type) || !operation.id) return {invalid:{field,reason:"invalid_operation"}};
  if (!Array.isArray(data[field])) data[field] = [];
  const index = data[field].findIndex(item => String(item?.id || "") === String(operation.id)); const current = index >= 0 ? data[field][index] : undefined;
  if (type === "delete") { if (index < 0) return {}; if (operation.baseChecksum && checksum(current) !== String(operation.baseChecksum)) return {conflict:{field,id:operation.id,reason:"changed_after_base"}}; data[field].splice(index,1); return {changed:true}; }
  if (!operation.value || String(operation.value.id || "") !== String(operation.id)) return {invalid:{field,id:operation.id,reason:"id_mismatch"}};
  if (operation.baseExists && index < 0) return {conflict:{field,id:operation.id,reason:"deleted_after_base"}};
  if (operation.baseChecksum && index >= 0 && checksum(current) !== String(operation.baseChecksum)) return {conflict:{field,id:operation.id,reason:"changed_after_base"}};
  let incoming = clone(operation.value);
  if (field === "users" && index >= 0) {
    if (!incoming.passwordHash && current.passwordHash) incoming.passwordHash = current.passwordHash;
    if (!incoming.salt && current.salt) incoming.salt = current.salt;
  }
  if (index >= 0) data[field][index] = incoming; else data[field].push(incoming); return {changed:true};
}
async function syncPatch(body, actor) {
  const mutationId = String(body.mutationId || "").trim(); if (!mutationId) return {ok:false,error:"missing_mutation_id"};
  const scopes = (Array.isArray(body.scopes) ? body.scopes : [body.scopes]).filter(Boolean); const allowed = new Set(fieldsForScopes(scopes));
  const operations = Array.isArray(body.operations) ? body.operations : [];
  const forbidden = operations.filter(op => !allowed.has(op?.field));
  if (forbidden.length) return {ok:false,error:"invalid_patch",invalid:forbidden.map(op=>({field:String(op?.field||""),reason:"field_not_allowed"}))};
  const operationCount = operations.length;
  return transaction(async client => {
    await client.query("set local lock_timeout='5000ms'"); const row = await readRow(client,true);
    const duplicate = await client.query("select revision from sync_mutations_v3 where mutation_id=$1",[mutationId]);
    if (duplicate.rowCount) return {ok:true,committed:true,duplicate:true,mutationId,operationCount,...row,data:undefined};
    const next = clone(row.data), conflicts=[], invalid=[]; let changed=false;
    for (const operation of operations) { enforcePrivateOperation(operation,next,actor); const result=applyOperation(next,operation); if(result.conflict) conflicts.push(result.conflict); if(result.invalid) invalid.push(result.invalid); changed ||= Boolean(result.changed); }
    if (invalid.length) return {ok:false,error:"invalid_patch",invalid,...row};
    if (conflicts.length) return {ok:false,error:"record_conflict",conflicts,...row};
    if (!changed) return {ok:true,committed:true,noChanges:true,mutationId,operationCount,...row,data:undefined};
    const revision=row.revision+1, now=new Date().toISOString(), version=`${revision}:${now}`;
    if (revision % 25 === 0) await client.query("insert into sync_state_backups(revision,version,data) values($1,$2,$3::jsonb)",[row.revision,row.version,JSON.stringify(row.data)]);
    await client.query("update sync_state set revision=$1,version=$2,updated_at=$3,data=$4::jsonb where id=1",[revision,version,now,JSON.stringify(next)]);
    await client.query("insert into sync_mutations_v3(mutation_id,revision,actor_id,scopes,operation_count) values($1,$2,$3,$4::jsonb,$5)",[mutationId,revision,actor.sub,JSON.stringify(scopes),operationCount]);
    const changedFields=[...new Set(operations.map(item=>String(item.field||"")).filter(Boolean))];
    return {ok:true,committed:true,mutationId,operationCount,revision,version,updatedAt:now,data:selectFields(sanitizeForActor(next,actor),changedFields)};
  });
}
async function atomicUpdate(actor, mutationId, mutator) {
  return transaction(async client => {
    await client.query("set local lock_timeout='5000ms'"); const row=await readRow(client,true);
    const duplicate=await client.query("select revision from sync_mutations_v3 where mutation_id=$1",[mutationId]);
    if(duplicate.rowCount)return {ok:true,committed:true,duplicate:true,...row,data:undefined};
    const next=clone(row.data); const changedFields=await mutator(next);
    if(!Array.isArray(changedFields)||!changedFields.length)return {ok:true,committed:true,noChanges:true,...row,data:undefined};
    const revision=row.revision+1,now=new Date().toISOString(),version=`${revision}:${now}`;
    await client.query("update sync_state set revision=$1,version=$2,updated_at=$3,data=$4::jsonb where id=1",[revision,version,now,JSON.stringify(next)]);
    await client.query("insert into sync_mutations_v3(mutation_id,revision,actor_id,scopes,operation_count) values($1,$2,$3,$4::jsonb,$5)",[mutationId,revision,actor.sub,JSON.stringify(changedFields),changedFields.length]);
    return {ok:true,committed:true,mutationId,changedFields,revision,version,updatedAt:now,data:selectFields(sanitizeForActor(next,actor),changedFields)};
  });
}
module.exports = { PROTOCOL_VERSION, SCOPES, readRow, readState, sanitizeForActor, initializeData, initializeAdmin, syncPatch, fieldsForScopes, atomicUpdate };
