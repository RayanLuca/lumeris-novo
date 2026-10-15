"use strict";

const fs = require("fs");
const path = require("path");
let Pool = null;

function resolveConnectionString(env = process.env) {
  const isPostgresUrl = (value) =>
    typeof value === "string" && (value.startsWith("postgres://") || value.startsWith("postgresql://"));

  const requiresHomologationDatabase = env.VERCEL_ENV === "preview" || env.APP_ENV === "homologacao";
  if (requiresHomologationDatabase) {
    return isPostgresUrl(env.HOMOLOGATION_DATABASE_URL) ? env.HOMOLOGATION_DATABASE_URL : "";
  }

  const explicit = env.POSTGRES_URL || env.DATABASE_URL || env.POSTGRES_PRISMA_URL;
  if (isPostgresUrl(explicit)) return explicit;

  const keys = Object.keys(env).filter(
    (key) => /(^|_)POSTGRES_URL$|(^|_)DATABASE_URL$/.test(key) && isPostgresUrl(env[key])
  );
  const pooled = keys.find((key) => !/NON_POOLING|UNPOOLED|NO_SSL|PRISMA/.test(key));
  if (pooled) return env[pooled];
  if (keys.length) return env[keys[0]];

  const anyPostgresVar = Object.keys(env).find((key) => isPostgresUrl(env[key]));
  return anyPostgresVar ? env[anyPostgresVar] : "";
}

const CONNECTION_STRING = resolveConnectionString();
const ALLOW_LOCAL = String(process.env.ALLOW_LOCAL_STORAGE || "").toLowerCase() === "true" && process.env.NODE_ENV !== "production";
const STORAGE_MODE = CONNECTION_STRING ? "postgres" : (ALLOW_LOCAL ? "local-json" : "unconfigured");
const LOCAL_FILE = process.env.LOCAL_DATA_FILE || path.resolve(__dirname, "../../data/realtime-store.json");

let pool = null;
let schemaReadyPromise = null;
let localQueue = Promise.resolve();
let localLoaded = null;

function getStorageMode() {
  return STORAGE_MODE;
}

function getPool() {
  if (STORAGE_MODE !== "postgres") {
    throw new Error("PostgreSQL obrigatorio. Configure DATABASE_URL antes de iniciar o backend.");
  }
  if (!pool) {
    if (!Pool) ({ Pool } = require("pg"));
    pool = new Pool({
      connectionString: CONNECTION_STRING,
      // Alguns servidores cPanel usam PostgreSQL sem TLS interno. Seguir a
      // mesma configuração do backend principal evita que rotinas administrativas
      // de reconciliação falhem enquanto a aplicação segue operante.
      ssl: String(process.env.PG_SSL || "true").toLowerCase() === "false" ? false : { rejectUnauthorized: false },
      max: Number(process.env.PG_POOL_MAX || (process.env.VERCEL ? 2 : 10)),
      connectionTimeoutMillis: Number(process.env.PG_CONNECT_TIMEOUT_MS || 8000),
      statement_timeout: Number(process.env.PG_STATEMENT_TIMEOUT_MS || 15000),
      query_timeout: Number(process.env.PG_QUERY_TIMEOUT_MS || 18000),
    });
  }
  return pool;
}

function emptyLocalStore() {
  return {
    sync_state: {
      id: 1,
      revision: 0,
      version: "0:",
      updated_at: null,
      data: null,
    },
    sync_mutations: [],
    sync_state_backups: [],
    next_backup_id: 1,
  };
}

function loadLocalStore() {
  if (localLoaded) return localLoaded;
  fs.mkdirSync(path.dirname(LOCAL_FILE), { recursive: true });
  if (!fs.existsSync(LOCAL_FILE)) {
    localLoaded = emptyLocalStore();
    fs.writeFileSync(LOCAL_FILE, JSON.stringify(localLoaded, null, 2));
    return localLoaded;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(LOCAL_FILE, "utf8"));
    localLoaded = {
      ...emptyLocalStore(),
      ...parsed,
      sync_state: { ...emptyLocalStore().sync_state, ...(parsed.sync_state || {}) },
      sync_mutations: Array.isArray(parsed.sync_mutations) ? parsed.sync_mutations : [],
      sync_state_backups: Array.isArray(parsed.sync_state_backups) ? parsed.sync_state_backups : [],
    };
  } catch (error) {
    const backup = `${LOCAL_FILE}.corrupt-${Date.now()}`;
    try { fs.copyFileSync(LOCAL_FILE, backup); } catch (_) {}
    localLoaded = emptyLocalStore();
    fs.writeFileSync(LOCAL_FILE, JSON.stringify(localLoaded, null, 2));
    console.error("Arquivo local de sincronizacao estava corrompido. Uma copia foi preservada em:", backup, error.message);
  }
  return localLoaded;
}

async function saveLocalStore(store) {
  fs.mkdirSync(path.dirname(LOCAL_FILE), { recursive: true });
  const temp = `${LOCAL_FILE}.tmp`;
  await fs.promises.writeFile(temp, JSON.stringify(store, null, 2));
  await fs.promises.rename(temp, LOCAL_FILE);
  localLoaded = store;
}

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function parseJsonParam(value) {
  if (typeof value !== "string") return clone(value);
  try { return JSON.parse(value); } catch (_) { return value; }
}

function asDate(value) {
  if (!value) return null;
  return value instanceof Date ? value : new Date(value);
}

function localResult(rows = [], rowCount = rows.length) {
  return { rows, rowCount };
}

async function localQuery(store, text, params = []) {
  const sql = String(text || "").replace(/\s+/g, " ").trim().toLowerCase();

  if (sql === "begin" || sql === "commit" || sql === "rollback") return localResult([]);

  if (sql.startsWith("select revision, version, updated_at, data -> 'maintenance' as maintenance from sync_state")) {
    const s = store.sync_state;
    return localResult([{ revision: s.revision, version: s.version, updated_at: asDate(s.updated_at), maintenance: clone(s.data?.maintenance || null) }]);
  }

  if (sql.startsWith("select revision, version, updated_at, data from sync_state")) {
    const s = store.sync_state;
    return localResult([{ revision: s.revision, version: s.version, updated_at: asDate(s.updated_at), data: clone(s.data) }]);
  }

  if (sql.startsWith("select revision, data from sync_state")) {
    const s = store.sync_state;
    return localResult([{ revision: s.revision, data: clone(s.data) }]);
  }

  if (sql.startsWith("select 1 from sync_mutations where mutation_id = $1")) {
    const found = store.sync_mutations.some((x) => x.mutation_id === String(params[0] || ""));
    return localResult(found ? [{ "?column?": 1 }] : []);
  }

  if (sql.startsWith("update sync_state set revision = $1, version = $2, updated_at = $3, data = $4")) {
    store.sync_state = {
      id: 1,
      revision: Number(params[0] || 0),
      version: String(params[1] || ""),
      updated_at: params[2] ? new Date(params[2]).toISOString() : null,
      data: parseJsonParam(params[3]),
    };
    return localResult([], 1);
  }

  if (sql.startsWith("insert into sync_mutations")) {
    const [mutationId, clientId, actorId, actorName, actorUsername, view, scopes, operationCount] = params;
    if (!store.sync_mutations.some((x) => x.mutation_id === String(mutationId))) {
      store.sync_mutations.push({
        mutation_id: String(mutationId), created_at: new Date().toISOString(), client_id: clientId || "",
        actor_id: actorId || "", actor_name: actorName || "", actor_username: actorUsername || "",
        view: view || "", scopes: parseJsonParam(scopes), operation_count: Number(operationCount || 0),
      });
    }
    return localResult([], 1);
  }

  if (sql.startsWith("select created_at from sync_state_backups order by created_at desc limit 1")) {
    const sorted = [...store.sync_state_backups].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    return localResult(sorted.length ? [{ created_at: asDate(sorted[0].created_at) }] : []);
  }

  if (sql.startsWith("insert into sync_state_backups")) {
    const [revision, version, updatedAt, data] = params;
    store.sync_state_backups.push({
      id: Number(store.next_backup_id || 1), created_at: new Date().toISOString(), revision: Number(revision || 0),
      version: String(version || ""), updated_at: updatedAt ? new Date(updatedAt).toISOString() : null, data: parseJsonParam(data),
    });
    store.next_backup_id = Number(store.next_backup_id || 1) + 1;
    return localResult([], 1);
  }

  if (sql.startsWith("delete from sync_state_backups where id in")) {
    const keep = Number(params[0] || 576);
    store.sync_state_backups = [...store.sync_state_backups]
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
      .slice(0, keep);
    return localResult([], 1);
  }

  if (sql.startsWith("delete from sync_mutations where created_at < now() - interval")) {
    const match = sql.match(/interval '(\d+) days'/);
    const days = Number(match?.[1] || 30);
    const cutoff = Date.now() - days * 86400000;
    store.sync_mutations = store.sync_mutations.filter((x) => new Date(x.created_at).getTime() >= cutoff);
    return localResult([], 1);
  }

  throw new Error(`Consulta nao suportada pelo armazenamento local: ${String(text).slice(0, 180)}`);
}

async function ensureSchema() {
  if (STORAGE_MODE === "unconfigured") {
    throw new Error("DATABASE_URL nao configurada. O backend v15 nao inicia sem PostgreSQL para evitar dados isolados por instancia/navegador.");
  }
  if (STORAGE_MODE === "local-json") {
    loadLocalStore();
    return;
  }
  if (!schemaReadyPromise) {
    schemaReadyPromise = getPool().query(`
      create table if not exists sync_state (
        id integer primary key default 1,
        revision bigint not null default 0,
        version text not null default '0:',
        updated_at timestamptz,
        data jsonb
      );
      insert into sync_state (id, revision, version, data)
        values (1, 0, '0:', null)
        on conflict (id) do nothing;

      create table if not exists sync_mutations (
        mutation_id text primary key,
        created_at timestamptz not null default now(),
        client_id text,
        actor_id text,
        actor_name text,
        actor_username text,
        view text,
        scopes jsonb,
        operation_count integer
      );
      create index if not exists sync_mutations_created_at_idx on sync_mutations (created_at);

      create table if not exists sync_state_backups (
        id bigserial primary key,
        created_at timestamptz not null default now(),
        revision bigint,
        version text,
        updated_at timestamptz,
        data jsonb
      );

      create table if not exists realtime_events (
        id bigserial primary key,
        created_at timestamptz not null default now(),
        revision bigint not null default 0,
        event_type text not null default 'state:changed',
        mutation_id text,
        scopes jsonb,
        actor_id text,
        actor_name text,
        actor_username text,
        view text,
        operation_count integer not null default 0,
        payload jsonb not null default '{}'::jsonb
      );
      create index if not exists realtime_events_revision_idx on realtime_events (revision);
      create index if not exists realtime_events_created_at_idx on realtime_events (created_at desc);

      create table if not exists audit_events (
        event_id text primary key,
        created_at timestamptz not null default now(),
        actor_id text,
        actor_name text,
        actor_username text,
        client_id text,
        view text,
        scopes jsonb,
        base_revision bigint,
        revision bigint,
        operation_count integer,
        operations jsonb
      );
      create index if not exists audit_events_created_at_idx on audit_events (created_at desc);
      create index if not exists audit_events_actor_idx on audit_events (actor_username);
    `).catch((error) => {
      schemaReadyPromise = null;
      throw error;
    });
  }
  return schemaReadyPromise;
}

async function withTransaction(fn) {
  await ensureSchema();
  if (STORAGE_MODE === "local-json") {
    const execute = async () => {
      const base = loadLocalStore();
      const draft = clone(base);
      const client = { query: (text, params) => localQuery(draft, text, params) };
      const result = await fn(client);
      await saveLocalStore(draft);
      return result;
    };
    const resultPromise = localQueue.then(execute, execute);
    localQueue = resultPromise.then(() => undefined, () => undefined);
    return resultPromise;
  }

  const client = await getPool().connect();
  try {
    await client.query("begin");
    const result = await fn(client);
    await client.query("commit");
    return result;
  } catch (error) {
    try { await client.query("rollback"); } catch (rollbackError) { console.error("Falha ao reverter transacao: " + rollbackError.message); }
    throw error;
  } finally {
    client.release();
  }
}

async function query(text, params) {
  await ensureSchema();
  if (STORAGE_MODE === "local-json") {
    // Leituras simples aguardam qualquer gravacao em andamento para nunca
    // entregar uma revisao parcialmente persistida a outro navegador.
    await localQueue;
    return localQuery(loadLocalStore(), text, params);
  }
  return getPool().query(text, params);
}

async function listStateBackups(limit = 50) {
  await ensureSchema();
  limit = Math.max(1, Math.min(500, Number(limit) || 50));
  if (STORAGE_MODE === "local-json") {
    const rows = [...loadLocalStore().sync_state_backups].sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at))).slice(0, limit);
    return clone(rows).map(({ data, ...meta }) => ({ ...meta, bytes: Buffer.byteLength(JSON.stringify(data || null)) }));
  }
  const result = await getPool().query(`select id, created_at, revision, version, updated_at, octet_length(data::text) as bytes from sync_state_backups order by created_at desc limit $1`, [limit]);
  return result.rows.map((r)=>({ ...r, created_at: r.created_at?.toISOString?.() || r.created_at, updated_at: r.updated_at?.toISOString?.() || r.updated_at }));
}

async function createStateBackupNow() {
  return withTransaction(async (client) => {
    const current = await client.query(`select revision, version, updated_at, data from sync_state where id = 1 for update`);
    const row = current.rows[0] || {};
    const inserted = STORAGE_MODE === "postgres"
      ? await client.query(`insert into sync_state_backups (revision, version, updated_at, data) values ($1,$2,$3,$4) returning id, created_at, revision, version, updated_at`, [Number(row.revision||0), String(row.version||""), row.updated_at||null, JSON.stringify(row.data||null)])
      : await client.query(`insert into sync_state_backups (revision, version, updated_at, data) values ($1,$2,$3,$4)`, [Number(row.revision||0), String(row.version||""), row.updated_at||null, JSON.stringify(row.data||null)]);
    if (STORAGE_MODE === "postgres") return inserted.rows[0];
    const all = loadLocalStore().sync_state_backups;
    return clone(all[all.length-1] || {});
  });
}

async function restoreStateBackup(id) {
  await ensureSchema();
  if (STORAGE_MODE === "local-json") {
    return withTransaction(async (client) => {
      const store = loadLocalStore();
      const backup = store.sync_state_backups.find((b)=>String(b.id)===String(id));
      if (!backup) throw new Error("Backup nao encontrado.");
      const current = await client.query(`select revision, version, updated_at, data from sync_state where id = 1 for update`);
      const nextRevision = Number(current.rows[0]?.revision || 0) + 1;
      const now = new Date().toISOString();
      const version = `${nextRevision}:${now}`;
      await client.query(`update sync_state set revision = $1, version = $2, updated_at = $3, data = $4 where id = 1`, [nextRevision, version, now, JSON.stringify(backup.data)]);
      return { revision: nextRevision, version, updatedAt: now, restoredBackupId: backup.id };
    });
  }
  return withTransaction(async (client) => {
    const backupResult = await client.query(`select id, data from sync_state_backups where id = $1 for update`, [id]);
    const backup = backupResult.rows[0];
    if (!backup) throw new Error("Backup nao encontrado.");
    const current = await client.query(`select revision from sync_state where id = 1 for update`);
    const nextRevision = Number(current.rows[0]?.revision || 0) + 1;
    const now = new Date().toISOString();
    const version = `${nextRevision}:${now}`;
    await client.query(`update sync_state set revision=$1, version=$2, updated_at=$3, data=$4 where id=1`, [nextRevision, version, now, JSON.stringify(backup.data)]);
    return { revision: nextRevision, version, updatedAt: now, restoredBackupId: backup.id };
  });
}

module.exports = {
  resolveConnectionString, getPool, ensureSchema, withTransaction, query, getStorageMode, LOCAL_FILE,
  listStateBackups, createStateBackupNow, restoreStateBackup,
};
