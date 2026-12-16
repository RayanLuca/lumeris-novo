"use strict";
const fs = require("fs");
const path = require("path");
const { getStorageMode, query } = require("../api/_lib/db");
const LOCAL_AUDIT_FILE = process.env.LOCAL_AUDIT_FILE || path.resolve(__dirname, "../data/audit-log.json");
let queue = Promise.resolve();
function loadLocal() { try { return JSON.parse(fs.readFileSync(LOCAL_AUDIT_FILE, "utf8")); } catch (_) { return []; } }
async function saveLocal(rows) { fs.mkdirSync(path.dirname(LOCAL_AUDIT_FILE), { recursive: true }); const tmp=`${LOCAL_AUDIT_FILE}.tmp`; await fs.promises.writeFile(tmp, JSON.stringify(rows, null, 2)); await fs.promises.rename(tmp, LOCAL_AUDIT_FILE); }
async function recordMutation(event, options = {}) {
  const row = { id: event.mutationId || `${Date.now()}-${Math.random().toString(16).slice(2)}`, createdAt: new Date().toISOString(), actorId: event.actorId || "", actorName: event.actorName || "", actorUsername: event.actorUsername || "", clientId: event.clientId || "", view: event.view || "", scopes: event.scopes || [], baseRevision: Number(event.baseRevision || 0), revision: Number(event.revision || 0), operationCount: Array.isArray(event.operations) ? event.operations.length : 0, operations: event.operations || [] };
  if (getStorageMode() === "postgres") {
    const runner = options.client && typeof options.client.query === "function" ? options.client : { query };
    await runner.query(`insert into audit_events (event_id, created_at, actor_id, actor_name, actor_username, client_id, view, scopes, base_revision, revision, operation_count, operations) values ($1, now(), $2,$3,$4,$5,$6,$7,$8,$9,$10,$11) on conflict (event_id) do nothing`, [row.id,row.actorId,row.actorName,row.actorUsername,row.clientId,row.view,JSON.stringify(row.scopes),row.baseRevision,row.revision,row.operationCount,JSON.stringify(row.operations)]);
    return row;
  }
  const job = async()=>{ const rows=loadLocal(); rows.push(row); const max=Number(process.env.LOCAL_AUDIT_RETENTION || 5000); if(rows.length>max) rows.splice(0, rows.length-max); await saveLocal(rows); };
  const p=queue.then(job,job); queue=p.then(()=>undefined,()=>undefined); await p; return row;
}
async function listAudit({ limit=100, actor="", view="" }={}) {
  limit=Math.max(1,Math.min(500,Number(limit)||100));
  if(getStorageMode()==="postgres") {
    const conditions=[]; const params=[];
    if(actor){params.push(`%${actor}%`);conditions.push(`(actor_name ilike $${params.length} or actor_username ilike $${params.length})`);} if(view){params.push(view);conditions.push(`view = $${params.length}`);} params.push(limit);
    const r=await query(`select event_id, created_at, actor_id, actor_name, actor_username, client_id, view, scopes, base_revision, revision, operation_count, operations from audit_events ${conditions.length?`where ${conditions.join(" and ")}`:""} order by created_at desc limit $${params.length}`,params);
    return r.rows.map(x=>({id:x.event_id,createdAt:x.created_at?.toISOString?.()||x.created_at,...x}));
  }
  let rows=loadLocal(); if(actor){const a=actor.toLowerCase();rows=rows.filter(r=>`${r.actorName} ${r.actorUsername}`.toLowerCase().includes(a));} if(view) rows=rows.filter(r=>r.view===view); return rows.slice(-limit).reverse();
}
module.exports={recordMutation,listAudit,LOCAL_AUDIT_FILE};
