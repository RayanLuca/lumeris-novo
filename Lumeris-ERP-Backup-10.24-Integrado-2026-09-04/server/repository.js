"use strict";

const crypto = require("crypto");
const { getPool, getStorageMode, withTransaction } = require("./api/_lib/db");
const { publishRealtimeEvent } = require("./enterprise/realtime-bus");
const audit = require("./enterprise/audit");

const ARRAY_FIELDS_WITH_IDS = new Set([
  "sales","tasks","users","people","sellers","crmUnits","invoices","projects","protocols","stockItems","costCenters",
  "bankAccounts","crmPipelines","interactions","transactions","bankMovements","installations","opportunities","bankApiConfigs","stockLocations",
  "stockMovements","protocolHistory","utilityCompanies","opportunityStages","opportunityHistory","installationWorkers","salesRankingEntries","salesTargets",
  "protocolActivityTypes"
]);

function stableId(value, index) {
  if (value && typeof value === "object" && value.id !== undefined && value.id !== null && String(value.id) !== "") return String(value.id);
  const text = JSON.stringify(value ?? null);
  return `row-${index}-${crypto.createHash("sha1").update(text).digest("hex").slice(0,12)}`;
}

function canonical(value) {
  if (value === undefined) return "__undefined__";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  return `{${Object.keys(value).sort().map((key)=>`${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
}

function mergeRecordChanges(remoteValue, baseValue, localValue) {
  const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
  const clone = (value) => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  if (!isObject(remoteValue) || !isObject(baseValue) || !isObject(localValue)) return clone(localValue);
  const merged = clone(remoteValue);
  const keys = new Set([...Object.keys(baseValue), ...Object.keys(localValue)]);
  for (const key of keys) {
    const baseHas = Object.prototype.hasOwnProperty.call(baseValue,key);
    const localHas = Object.prototype.hasOwnProperty.call(localValue,key);
    const changed = baseHas !== localHas || (localHas && canonical(baseValue[key]) !== canonical(localValue[key]));
    if (!changed) continue;
    if (!localHas) { delete merged[key]; continue; }
    if (isObject(remoteValue?.[key]) && isObject(baseValue?.[key]) && isObject(localValue?.[key])) {
      merged[key] = mergeRecordChanges(remoteValue[key], baseValue[key], localValue[key]);
    } else {
      merged[key] = clone(localValue[key]);
    }
  }
  return merged;
}

async function ensureRepositorySchema() {
  if (getStorageMode() !== "postgres") return;
  const pool = getPool();
  await pool.query(`
    create table if not exists app_meta (
      id integer primary key default 1 check (id = 1),
      revision bigint not null default 0,
      version text not null default '0:',
      updated_at timestamptz not null default now()
    );
    insert into app_meta (id) values (1) on conflict (id) do nothing;

    create table if not exists app_records (
      entity_type text not null,
      record_id text not null,
      data jsonb not null,
      sort_order bigint not null default 0,
      row_version bigint not null default 0,
      updated_at timestamptz not null default now(),
      primary key (entity_type, record_id)
    );
    create index if not exists app_records_entity_idx on app_records(entity_type, sort_order, record_id);

    create table if not exists app_singletons (
      key text primary key,
      data jsonb,
      row_version bigint not null default 0,
      updated_at timestamptz not null default now()
    );

    create table if not exists app_mutations (
      mutation_id text primary key,
      revision bigint not null,
      created_at timestamptz not null default now(),
      actor_id text,
      scopes jsonb not null default '[]'::jsonb
    );
    create index if not exists app_mutations_created_idx on app_mutations(created_at);

    create table if not exists app_revision_fields (
      revision bigint not null,
      field text not null,
      primary key (revision, field)
    );
    create index if not exists app_revision_fields_revision_idx on app_revision_fields(revision);

    create table if not exists app_backups (
      id bigserial primary key,
      created_at timestamptz not null default now(),
      revision bigint not null,
      version text not null,
      data jsonb not null
    );
    create index if not exists app_backups_created_idx on app_backups(created_at desc);
  `);
  await migrateLegacyStateIfNeeded();
}

async function writeStateToTables(client, state, rowVersion, updatedAt, { clear = false } = {}) {
  if (clear) {
    await client.query(`delete from app_records`);
    await client.query(`delete from app_singletons`);
  }
  for (const [field, value] of Object.entries(state || {})) {
    if (Array.isArray(value)) {
      await client.query(`delete from app_records where entity_type=$1`, [field]);
      if (!value.length) continue;
      await client.query(
        `insert into app_records(entity_type,record_id,data,sort_order,row_version,updated_at)
         select $1,
                coalesce(nullif(elem->>'id',''), 'row-' || ord::text),
                elem,
                ord - 1,
                $3,
                coalesce($4::timestamptz, now())
         from jsonb_array_elements($2::jsonb) with ordinality as t(elem, ord)
         on conflict(entity_type,record_id) do update
           set data=excluded.data, sort_order=excluded.sort_order, row_version=excluded.row_version, updated_at=excluded.updated_at`,
        [field, JSON.stringify(value), Number(rowVersion || 0), updatedAt || null]
      );
    } else {
      await client.query(
        `insert into app_singletons(key,data,row_version,updated_at) values($1,$2,$3,coalesce($4::timestamptz,now()))
         on conflict(key) do update set data=excluded.data,row_version=excluded.row_version,updated_at=excluded.updated_at`,
        [field, JSON.stringify(value ?? null), Number(rowVersion || 0), updatedAt || null]
      );
    }
  }
}

async function migrateLegacyStateIfNeeded() {
  if (getStorageMode() !== "postgres") return;
  const pool = getPool();
  const count = await pool.query(`select count(*)::int as count from app_records`);
  const singles = await pool.query(`select count(*)::int as count from app_singletons`);
  if (Number(count.rows[0]?.count || 0) > 0 || Number(singles.rows[0]?.count || 0) > 0) return;

  const legacy = await pool.query(`select revision, version, updated_at, data from sync_state where id=1`);
  const row = legacy.rows[0];
  if (!row?.data || typeof row.data !== "object") return;

  const client = await pool.connect();
  try {
    await client.query("begin");
    await writeStateToTables(client, row.data, Number(row.revision || 0), row.updated_at || null, { clear: true });
    await client.query(`update app_meta set revision=$1,version=$2,updated_at=coalesce($3,now()) where id=1`, [Number(row.revision||0),String(row.version||"0:"),row.updated_at||null]);
    await client.query("commit");
    console.log("Nova arquitetura: dados legados migrados para app_records/app_singletons.");
  } catch (error) {
    try { await client.query("rollback"); } catch (_) {}
    throw error;
  } finally { client.release(); }
}

async function getMeta(client = null) {
  if (getStorageMode() !== "postgres") {
    const { query } = require("./api/_lib/db");
    const r = await query(`select revision, version, updated_at, data from sync_state where id = 1`);
    const row = r.rows[0] || {};
    return { revision:Number(row.revision||0), version:String(row.version||"0:"), updatedAt:row.updated_at?.toISOString?.() || row.updated_at || "" };
  }
  const db = client || getPool();
  const result = await db.query(`select revision,version,updated_at from app_meta where id=1`);
  const row = result.rows[0] || {};
  return { revision:Number(row.revision||0), version:String(row.version||"0:"), updatedAt: row.updated_at?.toISOString?.() || row.updated_at || "" };
}

function sanitizeRecord(entityType, data) {
  if (entityType !== "users" || !data || typeof data !== "object") return data;
  const clean = { ...data };
  delete clean.passwordHash;
  delete clean.salt;
  delete clean.password;
  return clean;
}

async function getState(fields = null, client = null, options = {}) {
  if (getStorageMode() !== "postgres") {
    const { query } = require("./api/_lib/db");
    const r = await query(`select revision, version, updated_at, data from sync_state where id = 1`);
    const raw = r.rows[0]?.data || {};
    const wanted = Array.isArray(fields) && fields.length ? new Set(fields) : null;
    const out = {};
    for (const [field,value] of Object.entries(raw)) {
      if (wanted && !wanted.has(field)) continue;
      out[field] = Array.isArray(value) ? value.map((x)=>options.includeSecrets ? x : sanitizeRecord(field,x)) : value;
    }
    return out;
  }
  const db = client || getPool();
  const wanted = Array.isArray(fields) && fields.length ? new Set(fields) : null;
  const state = {};
  const recordParams = wanted ? [Array.from(wanted)] : [];
  const recordSql = wanted
    ? `select entity_type,record_id,data,sort_order from app_records where entity_type = any($1::text[]) order by entity_type,sort_order,record_id`
    : `select entity_type,record_id,data,sort_order from app_records order by entity_type,sort_order,record_id`;
  const records = await db.query(recordSql, recordParams);
  for (const row of records.rows) {
    if (!state[row.entity_type]) state[row.entity_type] = [];
    state[row.entity_type].push(options.includeSecrets ? row.data : sanitizeRecord(row.entity_type, row.data));
  }
  const singleParams = wanted ? [Array.from(wanted)] : [];
  const singleSql = wanted ? `select key,data from app_singletons where key = any($1::text[])` : `select key,data from app_singletons`;
  const singles = await db.query(singleSql, singleParams);
  for (const row of singles.rows) state[row.key] = row.data;
  if (wanted) for (const field of wanted) if (!(field in state) && ARRAY_FIELDS_WITH_IDS.has(field)) state[field] = [];
  return state;
}

async function applyLegacyLocalPatch(payload) {
  return withTransaction(async (client) => {
      const mutationId = String(payload.mutationId || crypto.randomUUID());
      const operations = Array.isArray(payload.operations) ? payload.operations : [];
      const scopes = Array.isArray(payload.scopes) ? payload.scopes : [payload.scopes].filter(Boolean);
      const duplicate = await client.query(`select 1 from sync_mutations where mutation_id = $1`, [mutationId]);
      const currentResult = await client.query(`select revision, version, updated_at, data from sync_state where id = 1`);
      const current = currentResult.rows[0] || { revision: 0, version: "0:", data: {} };
      if (duplicate.rowCount) {
        return {
          ok: true, committed: true, duplicate: true, mutationId,
          revision: Number(current.revision || 0), version: String(current.version || "0:"),
          updatedAt: current.updated_at?.toISOString?.() || current.updated_at || "",
          operationCount: operations.length, syncedScopes: scopes,
        };
      }

      const nextData = JSON.parse(JSON.stringify(current.data || {}));
      for (const operation of operations) {
        const field = String(operation.field || "").trim();
        if (!field) continue;
        if (operation.type === "replace") {
          nextData[field] = operation.value ?? null;
          continue;
        }
        if (!Array.isArray(nextData[field])) nextData[field] = [];
        const id = String(operation.id || "").trim();
        if (!id) continue;
        const index = nextData[field].findIndex((item) => item && String(item.id || "") === id);
        if (operation.type === "delete") {
          if (index >= 0) nextData[field].splice(index, 1);
          continue;
        }
        if (operation.type !== "upsert") continue;
        const currentValue = index >= 0 ? nextData[field][index] : null;
        const value = currentValue && operation.baseValue
          ? mergeRecordChanges(currentValue, operation.baseValue, operation.value || {})
          : (operation.value || {});
        if (index >= 0) nextData[field][index] = value;
        else nextData[field].push(value);
      }

      const revision = Number(current.revision || 0) + 1;
      const updatedAt = new Date().toISOString();
      const version = `${revision}:${updatedAt}`;
      await client.query(
        `update sync_state set revision = $1, version = $2, updated_at = $3, data = $4 where id = 1`,
        [revision, version, updatedAt, JSON.stringify(nextData)]
      );
      await client.query(
        `insert into sync_mutations(mutation_id, client_id, actor_id, actor_name, actor_username, view, scopes, operation_count) values($1,$2,$3,$4,$5,$6,$7,$8)`,
        [mutationId, String(payload.clientId || ""), String(payload.actorId || ""), String(payload.actorName || ""), String(payload.actorUsername || ""), String(payload.view || ""), JSON.stringify(scopes), operations.length]
      );
      return { ok: true, committed: true, mutationId, revision, version, updatedAt, operationCount: operations.length, syncedScopes: scopes };
  });
}

async function applyMutation(payload) {
  if (getStorageMode() === "local-json") return applyLegacyLocalPatch(payload);
  const pool = getPool();
  const mutationId = String(payload.mutationId || crypto.randomUUID());
  const operations = Array.isArray(payload.operations) ? payload.operations : [];
  const scopes = Array.isArray(payload.scopes) ? payload.scopes : [payload.scopes].filter(Boolean);
  const client = await pool.connect();
  try {
    await client.query("begin");
    const existing = await client.query(`select revision from app_mutations where mutation_id=$1`, [mutationId]);
    if (existing.rowCount) {
      const meta = await getMeta(client);
      await client.query("rollback");
      return { ...meta, mutationId, committed:true, duplicate:true, operationCount:operations.length, syncedScopes:scopes };
    }
    const metaRow = await client.query(`select revision from app_meta where id=1 for update`);
    const nextRevision = Number(metaRow.rows[0]?.revision||0) + 1;
    const now = new Date().toISOString();
    const touched = [];
    for (const op of operations) {
      const field = String(op.field || "").trim();
      if (!field) continue;
      if (op.type === "replace") {
        await client.query(
          `insert into app_singletons(key,data,row_version,updated_at) values($1,$2,$3,$4)
           on conflict(key) do update set data=excluded.data,row_version=excluded.row_version,updated_at=excluded.updated_at`,
          [field,JSON.stringify(op.value ?? null),nextRevision,now]
        );
        touched.push({field,type:"replace"});
        continue;
      }
      const id = String(op.id || "").trim();
      if (!id) continue;
      if (op.type === "delete") {
        await client.query(`delete from app_records where entity_type=$1 and record_id=$2`, [field,id]);
        touched.push({field,id,type:"delete"});
      } else if (op.type === "upsert") {
        const order = Number.isFinite(Number(op.sortOrder)) ? Number(op.sortOrder) : Date.now();
        const existingRecord = await client.query(`select data from app_records where entity_type=$1 and record_id=$2`, [field,id]);
        const current = existingRecord.rows[0]?.data || null;
        let nextValue = current && op.baseValue
          ? mergeRecordChanges(current, op.baseValue, op.value ?? {})
          : (op.value ?? {});
        // Credenciais nunca voltam ao navegador. Ao editar um usuário pela UI,
        // preserve hash/salt existentes no servidor se o payload sanitizado não os contém.
        if (field === "users") {
          current && (nextValue = { ...current, ...(nextValue || {}) });
          const incomingHash = String((op.value || {}).passwordHash || "").trim();
          const incomingSalt = String((op.value || {}).salt || "").trim();
          // O frontend recebe usuários redigidos e normaliza os campos secretos para "".
          // Vazio significa "não alterar senha"; somente um par hash+salt não vazio troca a credencial.
          if (!incomingHash || !incomingSalt) {
            if (current?.passwordHash) nextValue.passwordHash = current.passwordHash; else delete nextValue.passwordHash;
            if (current?.salt) nextValue.salt = current.salt; else delete nextValue.salt;
          }
        }
        await client.query(
          `insert into app_records(entity_type,record_id,data,sort_order,row_version,updated_at) values($1,$2,$3,$4,$5,$6)
           on conflict(entity_type,record_id) do update set data=excluded.data,row_version=excluded.row_version,updated_at=excluded.updated_at`,
          [field,id,JSON.stringify(nextValue),order,nextRevision,now]
        );
        touched.push({field,id,type:"upsert"});
      }
    }
    const version = `${nextRevision}:${now}`;
    await client.query(`update app_meta set revision=$1,version=$2,updated_at=$3 where id=1`, [nextRevision,version,now]);
    await client.query(`insert into app_mutations(mutation_id,revision,actor_id,scopes) values($1,$2,$3,$4)`, [mutationId,nextRevision,String(payload.actorId||""),JSON.stringify(scopes)]);
    const changedFields = [...new Set(touched.map((item) => item.field).filter(Boolean))];
    for (const field of changedFields) {
      await client.query(`insert into app_revision_fields(revision,field) values($1,$2) on conflict do nothing`, [nextRevision,field]);
    }
    await client.query(`delete from app_revision_fields where revision < $1`, [Math.max(0,nextRevision-5000)]);
    await client.query(`delete from app_mutations where created_at < now() - interval '14 days'`);
    await audit.recordMutation({
      mutationId, actorId:String(payload.actorId||""), actorName:String(payload.actorName||""), actorUsername:String(payload.actorUsername||""),
      clientId:String(payload.clientId||""), view:String(payload.view||""), scopes, baseRevision:nextRevision-1, revision:nextRevision, operations:touched
    }, { client });
    await publishRealtimeEvent(client, {
      type:"state:changed", revision:nextRevision, version, updatedAt:now, mutationId, scopes,
      actorId:String(payload.actorId||""), actorName:String(payload.actorName||""), actorUsername:String(payload.actorUsername||""),
      view:String(payload.view||""), operationCount:touched.length,
    });
    await client.query("commit");
    return { ok:true, committed:true, revision:nextRevision, version, updatedAt:now, mutationId, operationCount:touched.length, syncedScopes:scopes };
  } catch (error) {
    try { await client.query("rollback"); } catch (_) {}
    throw error;
  } finally { client.release(); }
}



async function fieldsChangedSince(revision) {
  if (getStorageMode() !== "postgres") return null;
  const since = Number(revision || 0);
  const meta = await getMeta();
  if (since < 0 || since >= meta.revision) return [];
  const r = await getPool().query(`select distinct field from app_revision_fields where revision > $1 and revision <= $2 order by field`, [since,meta.revision]);
  // Sem histórico suficiente (por exemplo primeira execução depois da migração),
  // force snapshot completo em vez de arriscar uma fotografia parcial incorreta.
  if (!r.rows.length) return null;
  return r.rows.map((row)=>String(row.field));
}

function mergeScopedState(currentData, baseData, localData, scopes) {
  const nextData = JSON.parse(JSON.stringify(currentData || {}));
  const touched = [];
  for (const field of fieldsForScopes(scopes)) {
    const baseValue = baseData?.[field];
    const localValue = localData?.[field];
    if (canonical(baseValue) === canonical(localValue)) continue;

    if (Array.isArray(baseValue) || Array.isArray(localValue) || ARRAY_FIELDS_WITH_IDS.has(field)) {
      const baseMap = mapArrayByStableId(baseValue);
      const localMap = mapArrayByStableId(localValue);
      const currentMap = mapArrayByStableId(nextData[field]);
      const merged = new Map(currentMap);

      for (const [id, localItem] of localMap) {
        const baseItem = baseMap.get(id);
        const currentItem = currentMap.get(id);
        const nextValue = currentItem && baseItem
          ? mergeRecordChanges(currentItem, baseItem, localItem || {})
          : (localItem || {});
        merged.set(id, nextValue);
      }
      for (const [id] of baseMap) {
        if (!localMap.has(id)) merged.delete(id);
      }
      nextData[field] = [...merged.values()];
      touched.push(field);
      continue;
    }

    nextData[field] = localValue ?? null;
    touched.push(field);
  }
  return { nextData, touched: [...new Set(touched)] };
}

const SERVER_SCOPE_FIELDS = {
  crm: ["crmUnits","crmPipelines","opportunityStages","opportunities","opportunityHistory","sales","salesRankingEntries","salesTargets","sellers","interactions","tasks"],
  financeiro: ["transactions","bankAccounts","bankMovements","bankApiConfigs","invoices"],
  protocolo: ["protocols","protocolHistory","utilityCompanies","protocolActivityTypes"],
  estoque: ["stockItems","stockMovements","stockLocations","stockBaselineVersion"],
  projetos: ["projects","costCenters","installations","installationWorkers"],
  config: ["users","maintenance","proposalPricingConfig"],
};
const SERVER_SHARED_FIELDS = ["people"];

function fieldsForScopes(scopes) {
  const list = Array.isArray(scopes) ? scopes : [scopes].filter(Boolean);
  const names = list.includes("all") ? Object.keys(SERVER_SCOPE_FIELDS) : list;
  const fields = new Set(SERVER_SHARED_FIELDS);
  for (const scope of names) for (const field of (SERVER_SCOPE_FIELDS[scope] || [])) fields.add(field);
  return [...fields];
}

function mapArrayByStableId(value) {
  const array = Array.isArray(value) ? value : [];
  return new Map(array.map((item,index)=>[stableId(item,index), item]));
}

async function applyScopedMerge(payload) {
  if (getStorageMode() === "local-json") {
    return withTransaction(async (client) => {
      const mutationId = String(payload.mutationId || crypto.randomUUID());
      const scopes = Array.isArray(payload.scopes) ? payload.scopes : [payload.scopes].filter(Boolean);
      const duplicate = await client.query(`select 1 from sync_mutations where mutation_id = $1`, [mutationId]);
      const currentResult = await client.query(`select revision, version, updated_at, data from sync_state where id = 1`);
      const current = currentResult.rows[0] || { revision: 0, version: "0:", data: {} };
      const currentData = current.data || {};
      if (duplicate.rowCount) {
        return {
          ok: true, committed: true, duplicate: true, mutationId,
          revision: Number(current.revision || 0), version: String(current.version || "0:"),
          updatedAt: current.updated_at?.toISOString?.() || current.updated_at || "",
          operationCount: 0, syncedScopes: scopes, data: currentData,
        };
      }

      const merged = mergeScopedState(currentData, payload.baseData || {}, payload.data || {}, scopes);
      if (!merged.touched.length) {
        return {
          ok: true, committed: true, noChanges: true, mutationId,
          revision: Number(current.revision || 0), version: String(current.version || "0:"),
          updatedAt: current.updated_at?.toISOString?.() || current.updated_at || "",
          operationCount: 0, syncedScopes: scopes, data: currentData,
        };
      }

      const revision = Number(current.revision || 0) + 1;
      const updatedAt = new Date().toISOString();
      const version = `${revision}:${updatedAt}`;
      await client.query(
        `update sync_state set revision = $1, version = $2, updated_at = $3, data = $4 where id = 1`,
        [revision, version, updatedAt, JSON.stringify(merged.nextData)]
      );
      await client.query(
        `insert into sync_mutations(mutation_id, client_id, actor_id, actor_name, actor_username, view, scopes, operation_count) values($1,$2,$3,$4,$5,$6,$7,$8)`,
        [mutationId, String(payload.clientId || ""), String(payload.actorId || ""), String(payload.actorName || ""), String(payload.actorUsername || ""), String(payload.view || ""), JSON.stringify(scopes), merged.touched.length]
      );
      return {
        ok: true, committed: true, mutationId, revision, version, updatedAt,
        operationCount: merged.touched.length, syncedScopes: scopes, changedFields: merged.touched,
        data: merged.nextData,
      };
    });
  }
  const pool = getPool();
  const mutationId = String(payload.mutationId || crypto.randomUUID());
  const scopes = Array.isArray(payload.scopes) ? payload.scopes : [payload.scopes].filter(Boolean);
  const allowedFields = fieldsForScopes(scopes);
  const baseData = payload.baseData && typeof payload.baseData === "object" ? payload.baseData : {};
  const localData = payload.data && typeof payload.data === "object" ? payload.data : {};
  const client = await pool.connect();
  try {
    await client.query("begin");
    const duplicate = await client.query(`select revision from app_mutations where mutation_id=$1`, [mutationId]);
    if (duplicate.rowCount) {
      const meta = await getMeta(client);
      const data = await getState(allowedFields, client);
      await client.query("rollback");
      return { ok:true, committed:true, duplicate:true, mutationId, operationCount:0, syncedScopes:scopes, ...meta, data };
    }

    const metaRow = await client.query(`select revision from app_meta where id=1 for update`);
    const currentRevision = Number(metaRow.rows[0]?.revision || 0);
    const nextRevision = currentRevision + 1;
    const now = new Date().toISOString();
    const touched = [];

    for (const field of allowedFields) {
      const baseValue = baseData[field];
      const localValue = localData[field];
      if (canonical(baseValue) === canonical(localValue)) continue;

      if (Array.isArray(baseValue) || Array.isArray(localValue) || ARRAY_FIELDS_WITH_IDS.has(field)) {
        const baseMap = mapArrayByStableId(baseValue);
        const localMap = mapArrayByStableId(localValue);

        for (const [id, localItem] of localMap) {
          const baseItem = baseMap.get(id);
          if (baseItem && canonical(baseItem) === canonical(localItem)) continue;
          const currentRow = await client.query(`select data,sort_order from app_records where entity_type=$1 and record_id=$2`, [field,id]);
          const currentItem = currentRow.rows[0]?.data || null;
          let nextValue = currentItem && baseItem
            ? mergeRecordChanges(currentItem, baseItem, localItem || {})
            : (localItem || {});
          if (field === "users") {
            if (currentItem) nextValue = { ...currentItem, ...(nextValue || {}) };
            const incomingHash = String((localItem || {}).passwordHash || "").trim();
            const incomingSalt = String((localItem || {}).salt || "").trim();
            if (!incomingHash || !incomingSalt) {
              if (currentItem?.passwordHash) nextValue.passwordHash = currentItem.passwordHash; else delete nextValue.passwordHash;
              if (currentItem?.salt) nextValue.salt = currentItem.salt; else delete nextValue.salt;
            }
          }
          const sortOrder = Number.isFinite(Number(currentRow.rows[0]?.sort_order))
            ? Number(currentRow.rows[0].sort_order)
            : Math.max(0, [...localMap.keys()].indexOf(id));
          await client.query(
            `insert into app_records(entity_type,record_id,data,sort_order,row_version,updated_at) values($1,$2,$3,$4,$5,$6)
             on conflict(entity_type,record_id) do update set data=excluded.data,row_version=excluded.row_version,updated_at=excluded.updated_at`,
            [field,id,JSON.stringify(nextValue),sortOrder,nextRevision,now]
          );
          touched.push({field,id,type:"upsert"});
        }

        for (const [id, baseItem] of baseMap) {
          if (localMap.has(id)) continue;
          // A exclusao e intencional: remove o registro atual mesmo se ele recebeu
          // outra edicao concorrente. A auditoria/revisao preserva rastreabilidade.
          await client.query(`delete from app_records where entity_type=$1 and record_id=$2`, [field,id]);
          touched.push({field,id,type:"delete"});
        }
        continue;
      }

      await client.query(
        `insert into app_singletons(key,data,row_version,updated_at) values($1,$2,$3,$4)
         on conflict(key) do update set data=excluded.data,row_version=excluded.row_version,updated_at=excluded.updated_at`,
        [field, JSON.stringify(localValue ?? null), nextRevision, now]
      );
      touched.push({field,type:"replace"});
    }

    if (!touched.length) {
      const meta = await getMeta(client);
      const data = await getState(allowedFields, client);
      await client.query("rollback");
      return { ok:true, committed:true, noChanges:true, mutationId, operationCount:0, syncedScopes:scopes, ...meta, data };
    }

    const version = `${nextRevision}:${now}`;
    await client.query(`update app_meta set revision=$1,version=$2,updated_at=$3 where id=1`, [nextRevision,version,now]);
    await client.query(`insert into app_mutations(mutation_id,revision,actor_id,scopes) values($1,$2,$3,$4)`, [mutationId,nextRevision,String(payload.actorId||""),JSON.stringify(scopes)]);
    const changedFields = [...new Set(touched.map((item)=>item.field))];
    for (const field of changedFields) await client.query(`insert into app_revision_fields(revision,field) values($1,$2) on conflict do nothing`, [nextRevision,field]);
    await audit.recordMutation({
      mutationId, actorId:String(payload.actorId||""), actorName:String(payload.actorName||""), actorUsername:String(payload.actorUsername||""),
      clientId:String(payload.clientId||""), view:String(payload.view||""), scopes, baseRevision:Number(payload.baseRevision||currentRevision), revision:nextRevision, operations:touched
    }, { client });
    await publishRealtimeEvent(client, {
      type:"state:changed", revision:nextRevision, version, updatedAt:now, mutationId, scopes, changedFields,
      actorId:String(payload.actorId||""), actorName:String(payload.actorName||""), actorUsername:String(payload.actorUsername||""),
      view:String(payload.view||""), operationCount:touched.length,
    });
    const data = await getState(allowedFields, client);
    await client.query("commit");
    return { ok:true, committed:true, revision:nextRevision, version, updatedAt:now, mutationId, operationCount:touched.length, syncedScopes:scopes, changedFields, data };
  } catch (error) {
    try { await client.query("rollback"); } catch (_) {}
    throw error;
  } finally { client.release(); }
}

async function createBackup() {
  if (getStorageMode() !== "postgres") throw new Error("backups_require_postgres");
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query("begin");
    const meta = await getMeta(client);
    const data = await getState(null, client, { includeSecrets: true });
    const result = await client.query(`insert into app_backups(revision,version,data) values($1,$2,$3) returning id,created_at,revision,version`, [meta.revision,meta.version,JSON.stringify(data)]);
    await client.query(`delete from app_backups where id in (select id from app_backups order by created_at desc offset 30)`);
    await client.query("commit");
    return result.rows[0];
  } catch (e) { try { await client.query("rollback"); } catch (_) {} throw e; }
  finally { client.release(); }
}

async function listBackups(limit = 30) {
  if (getStorageMode() !== "postgres") return [];
  const n=Math.max(1,Math.min(100,Number(limit)||30));
  const r=await getPool().query(`select id,created_at,revision,version,octet_length(data::text) as bytes from app_backups order by created_at desc limit $1`,[n]);
  return r.rows;
}

async function restoreBackup(id, actor = {}) {
  if (getStorageMode() !== "postgres") throw new Error("backups_require_postgres");
  const pool=getPool(); const client=await pool.connect();
  try {
    await client.query("begin");
    const b=await client.query(`select id,data from app_backups where id=$1 for update`,[id]);
    if(!b.rowCount) throw new Error("backup_not_found");
    const locked=await client.query(`select revision from app_meta where id=1 for update`);
    const nextRevision=Number(locked.rows[0]?.revision||0)+1; const now=new Date().toISOString(); const version=`${nextRevision}:${now}`;
    await writeStateToTables(client,b.rows[0].data||{},nextRevision,now,{clear:true});
    for (const field of Object.keys(b.rows[0].data || {})) await client.query(`insert into app_revision_fields(revision,field) values($1,$2) on conflict do nothing`,[nextRevision,field]);
    await client.query(`update app_meta set revision=$1,version=$2,updated_at=$3 where id=1`,[nextRevision,version,now]);
    const mutationId=`restore-${id}-${nextRevision}`;
    await client.query(`insert into app_mutations(mutation_id,revision,actor_id,scopes) values($1,$2,$3,$4) on conflict do nothing`,[mutationId,nextRevision,String(actor.actorId||""),JSON.stringify(["all"])]);
    await publishRealtimeEvent(client,{type:"state:changed",revision:nextRevision,version,updatedAt:now,mutationId,scopes:["all"],actorId:String(actor.actorId||""),actorName:String(actor.actorName||"Administrador"),view:"backup.restore",operationCount:1,restored:true});
    await client.query("commit");
    return {revision:nextRevision,version,updatedAt:now};
  } catch(e){try{await client.query("rollback");}catch(_){} throw e;} finally{client.release();}
}


async function bootstrapState(data, actor = {}) {
  if (getStorageMode() !== "postgres") {
    const { query } = require("./api/_lib/db");
    const current = await query(`select revision, version, updated_at, data from sync_state where id = 1`);
    if (Number(current.rows[0]?.revision || 0) > 0 || current.rows[0]?.data) {
      const meta = await getMeta();
      return { ok:true, alreadyInitialized:true, ...meta, data:await getState() };
    }
    const now=new Date().toISOString();
    await query(`update sync_state set revision = $1, version = $2, updated_at = $3, data = $4 where id = 1`, [1,`1:${now}`,now,JSON.stringify(data||{})]);
    return {ok:true,committed:true,revision:1,version:`1:${now}`,updatedAt:now,data:data||{}};
  }
  const pool=getPool(); const client=await pool.connect();
  try {
    await client.query("begin");
    const metaRow=await client.query(`select revision from app_meta where id=1 for update`);
    const counts=await client.query(`select (select count(*) from app_records)::int as records,(select count(*) from app_singletons)::int as singletons`);
    if(Number(metaRow.rows[0]?.revision||0)>0 || Number(counts.rows[0]?.records||0)>0 || Number(counts.rows[0]?.singletons||0)>0){
      const meta=await getMeta(client); const current=await getState(null,client);
      await client.query("rollback");
      return {ok:true,alreadyInitialized:true,...meta,data:current};
    }
    const now=new Date().toISOString(); const revision=1; const version=`1:${now}`;
    await writeStateToTables(client,data||{},revision,now,{clear:true});
    for (const field of Object.keys(data || {})) await client.query(`insert into app_revision_fields(revision,field) values($1,$2) on conflict do nothing`,[revision,field]);
    await client.query(`update app_meta set revision=$1,version=$2,updated_at=$3 where id=1`,[revision,version,now]);
    const mutationId=`bootstrap-${crypto.randomUUID()}`;
    await client.query(`insert into app_mutations(mutation_id,revision,actor_id,scopes) values($1,$2,$3,$4)`,[mutationId,revision,String(actor.actorId||""),JSON.stringify(["all"])]);
    await publishRealtimeEvent(client,{type:"state:changed",revision,version,updatedAt:now,mutationId,scopes:["all"],actorId:String(actor.actorId||""),actorName:String(actor.actorName||""),view:"bootstrap",operationCount:1});
    await client.query("commit");
    return {ok:true,committed:true,revision,version,updatedAt:now,mutationId};
  } catch(e){try{await client.query("rollback");}catch(_){} throw e;} finally{client.release();}
}

module.exports = { ensureRepositorySchema, migrateLegacyStateIfNeeded, getMeta, getState, fieldsChangedSince, applyMutation, applyScopedMerge, bootstrapState, createBackup, listBackups, restoreBackup, mergeRecordChanges };
