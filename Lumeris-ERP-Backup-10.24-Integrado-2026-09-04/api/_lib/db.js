"use strict";
const { Pool } = require("pg");

let pool;
let schemaPromise;
function connectionString() {
  const value = String(process.env.DATABASE_URL || process.env.POSTGRES_URL || "").trim();
  if (!/^postgres(ql)?:\/\//i.test(value)) throw new Error("DATABASE_URL obrigatoria.");
  return value;
}
function db() {
  if (!pool) pool = new Pool({
    connectionString: connectionString(),
    ssl: String(process.env.PG_SSL || "true").toLowerCase() === "false" ? false : { rejectUnauthorized: false },
    max: Math.max(1, Number(process.env.PG_POOL_MAX || (process.env.VERCEL ? 2 : 5))),
    connectionTimeoutMillis: 8000,
    idleTimeoutMillis: 30000,
    statement_timeout: 20000,
    application_name: "lumeris-erp-v3"
  });
  return pool;
}
async function ensureSchema() {
  if (!schemaPromise) schemaPromise = db().query(`
    create table if not exists sync_state (
      id integer primary key default 1,
      revision bigint not null default 0,
      version text not null default '0:',
      updated_at timestamptz,
      data jsonb not null default '{}'::jsonb
    );
    insert into sync_state(id,revision,version,data) values(1,0,'0:','{}'::jsonb) on conflict(id) do nothing;
    create table if not exists sync_mutations_v3 (
      mutation_id text primary key,
      revision bigint not null,
      actor_id text,
      scopes jsonb not null default '[]'::jsonb,
      operation_count integer not null default 0,
      created_at timestamptz not null default now()
    );
    create index if not exists sync_mutations_v3_created_at_idx on sync_mutations_v3(created_at desc);
    create table if not exists sync_state_backups (
      id bigserial primary key,
      revision bigint not null,
      version text not null,
      data jsonb not null,
      created_at timestamptz not null default now()
    );
  `).catch(error => { schemaPromise = null; throw error; });
  return schemaPromise;
}
async function transaction(fn) {
  await ensureSchema();
  const client = await db().connect();
  try { await client.query("begin"); const value = await fn(client); await client.query("commit"); return value; }
  catch (error) { try { await client.query("rollback"); } catch {} throw error; }
  finally { client.release(); }
}
module.exports = { db, ensureSchema, transaction, connectionString };
