"use strict";
const { Pool, Client } = require("pg");

function connectionString() {
  const value = String(process.env.DATABASE_URL || process.env.POSTGRES_URL || "").trim();
  if (!/^postgres(ql)?:\/\//i.test(value)) {
    throw new Error("DATABASE_URL obrigatoria. Configure um PostgreSQL compartilhado (ex.: Neon) antes de iniciar a aplicacao.");
  }
  return value;
}

let pool;
function db() {
  if (!pool) {
    pool = new Pool({
      connectionString: connectionString(),
      ssl: String(process.env.PG_SSL || "true").toLowerCase() === "false" ? false : { rejectUnauthorized: false },
      max: Math.max(2, Number(process.env.PG_POOL_MAX || 10)),
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 15000,
    });
    pool.on("error", (err) => console.error("PostgreSQL pool error:", err.message));
  }
  return pool;
}

async function migrate() {
  await db().query(`
    create table if not exists app_meta (
      id integer primary key,
      revision bigint not null default 0,
      updated_at timestamptz not null default now()
    );
    insert into app_meta(id, revision) values(1,0) on conflict(id) do nothing;

    create table if not exists app_state_fields (
      field text primary key,
      data jsonb not null default 'null'::jsonb,
      revision bigint not null default 0,
      updated_at timestamptz not null default now()
    );

    create table if not exists app_mutations (
      mutation_id text primary key,
      revision bigint not null,
      client_id text,
      actor_id text,
      actor_name text,
      actor_username text,
      scopes jsonb not null default '[]'::jsonb,
      changed_fields jsonb not null default '[]'::jsonb,
      created_at timestamptz not null default now()
    );
    create index if not exists app_mutations_created_at_idx on app_mutations(created_at desc);

    create table if not exists app_field_changes (
      revision bigint not null,
      field text not null,
      created_at timestamptz not null default now(),
      primary key(revision, field)
    );
    create index if not exists app_field_changes_revision_idx on app_field_changes(revision);

    create table if not exists app_backups (
      id bigserial primary key,
      revision bigint not null,
      data jsonb not null,
      created_at timestamptz not null default now()
    );
  `);
}

async function transaction(fn) {
  const client = await db().connect();
  try {
    await client.query("begin");
    const result = await fn(client);
    await client.query("commit");
    return result;
  } catch (error) {
    try { await client.query("rollback"); } catch (_) {}
    throw error;
  } finally { client.release(); }
}

async function createListener(channel, onPayload) {
  const client = new Client({
    connectionString: connectionString(),
    ssl: String(process.env.PG_SSL || "true").toLowerCase() === "false" ? false : { rejectUnauthorized: false },
  });
  await client.connect();
  await client.query(`listen ${channel}`);
  client.on("notification", (msg) => {
    try { onPayload(JSON.parse(msg.payload || "{}")); }
    catch (e) { console.error("Realtime notification invalida:", e.message); }
  });
  client.on("error", (e) => console.error("Realtime LISTEN error:", e.message));
  return client;
}

module.exports = { db, migrate, transaction, createListener, connectionString };
