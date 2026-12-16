"use strict";
const { Pool, Client } = require("pg");

const DB_SCHEMA = "lumeris_realtime_v2";
const T = Object.freeze({
  meta: `${DB_SCHEMA}.app_meta`,
  fields: `${DB_SCHEMA}.app_state_fields`,
  clientCodeSequence: `${DB_SCHEMA}.client_code_sequence`,
  mutations: `${DB_SCHEMA}.app_mutations`,
  changes: `${DB_SCHEMA}.app_field_changes`,
  backups: `${DB_SCHEMA}.app_backups`,
});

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
      max: Math.max(1, Number(process.env.PG_POOL_MAX || (process.env.VERCEL ? 2 : 10))),
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: Math.max(3000, Number(process.env.PG_CONNECT_TIMEOUT_MS || 8000)),
      statement_timeout: Math.max(5000, Number(process.env.PG_STATEMENT_TIMEOUT_MS || (process.env.VERCEL ? 15000 : 30000))),
      query_timeout: Math.max(5000, Number(process.env.PG_QUERY_TIMEOUT_MS || (process.env.VERCEL ? 18000 : 30000))),
      application_name: "lumeris-erp",
    });
    pool.on("error", (err) => console.error("PostgreSQL pool error:", err.message));
  }
  return pool;
}

async function hasPublicLegacyState(client) {
  const r = await client.query(`
    select
      to_regclass('public.app_state_fields') is not null as has_fields,
      to_regclass('public.app_meta') is not null as has_meta
  `);
  return r.rows[0] || { has_fields:false, has_meta:false };
}

async function migrateLegacyStateIntoV2(client) {
  const count = await client.query(`select count(*)::int as n from ${T.fields}`);
  if (Number(count.rows[0]?.n || 0) > 0) return false;

  const legacy = await hasPublicLegacyState(client);
  if (!legacy.has_fields) return false;

  const columns = await client.query(`
    select column_name from information_schema.columns
    where table_schema='public' and table_name='app_state_fields'
  `);
  const names = new Set(columns.rows.map(r => r.column_name));
  if (!names.has('field') || !names.has('data')) return false;

  const revisionExpr = names.has('revision') ? 'coalesce(revision,0)' : '0';
  const updatedExpr = names.has('updated_at') ? 'coalesce(updated_at,now())' : 'now()';
  await client.query(`
    insert into ${T.fields}(field,data,revision,updated_at)
    select field,data,${revisionExpr},${updatedExpr}
    from public.app_state_fields
    on conflict(field) do update set
      data=excluded.data,
      revision=excluded.revision,
      updated_at=excluded.updated_at
  `);

  let legacyRevision = 0;
  if (legacy.has_meta) {
    const metaCols = await client.query(`
      select column_name from information_schema.columns
      where table_schema='public' and table_name='app_meta'
    `);
    if (metaCols.rows.some(r => r.column_name === 'revision')) {
      const mr = await client.query(`select coalesce(max(revision),0)::bigint as revision from public.app_meta`);
      legacyRevision = Number(mr.rows[0]?.revision || 0);
    }
  }
  const fr = await client.query(`select coalesce(max(revision),0)::bigint as revision from ${T.fields}`);
  const revision = Math.max(legacyRevision, Number(fr.rows[0]?.revision || 0), 1);
  await client.query(`update ${T.meta} set revision=$1,updated_at=now() where id=1`, [revision]);
  await client.query(`
    insert into ${T.changes}(revision,field)
    select $1,field from ${T.fields}
    on conflict do nothing
  `, [revision]);
  console.log(`Migracao automatica: dados do schema public copiados para ${DB_SCHEMA} na revisao ${revision}.`);
  return true;
}

let schemaReady = false;
async function migrate() {
  if (schemaReady) return;
  // Em producao serverless, uma instancia fria deve fazer apenas uma consulta
  // barata. DDL completo fica restrito ao primeiro deploy de um banco novo.
  const ready = await db().query(`
    select
      to_regclass($1) is not null as has_meta,
      to_regclass($2) is not null as has_fields,
      to_regclass($3) is not null as has_mutations,
      to_regclass($4) is not null as has_changes,
      to_regclass($5) is not null as has_notifications,
      to_regclass($6) is not null as has_chat_messages,
      to_regclass($7) is not null as has_client_code_sequence
  `, [T.meta, T.fields, T.mutations, T.changes, `${DB_SCHEMA}.app_notifications`, `${DB_SCHEMA}.chat_messages`, T.clientCodeSequence]);
  if (ready.rows[0]?.has_meta && ready.rows[0]?.has_fields && ready.rows[0]?.has_mutations && ready.rows[0]?.has_changes && ready.rows[0]?.has_notifications && ready.rows[0]?.has_chat_messages) {
    if (!ready.rows[0]?.has_client_code_sequence) {
      await db().query(`create sequence if not exists ${T.clientCodeSequence} start 1`);
    }
    schemaReady = true;
    return;
  }
  const client = await db().connect();
  try {
    await client.query("begin");
    await client.query(`create schema if not exists ${DB_SCHEMA}`);
    await client.query(`
      create table if not exists ${T.meta} (
        id integer primary key,
        revision bigint not null default 0,
        updated_at timestamptz not null default now()
      );
      insert into ${T.meta}(id, revision) values(1,0) on conflict(id) do nothing;

      create table if not exists ${T.fields} (
        field text primary key,
        data jsonb not null default 'null'::jsonb,
        revision bigint not null default 0,
        updated_at timestamptz not null default now()
      );
      create sequence if not exists ${T.clientCodeSequence} start 1;

      create table if not exists ${T.mutations} (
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
      create index if not exists app_mutations_created_at_idx_v2 on ${T.mutations}(created_at desc);

      create table if not exists ${T.changes} (
        revision bigint not null,
        field text not null,
        created_at timestamptz not null default now(),
        primary key(revision, field)
      );
      create index if not exists app_field_changes_revision_idx_v2 on ${T.changes}(revision);

      create table if not exists ${T.backups} (
        id bigserial primary key,
        revision bigint not null,
        data jsonb not null,
        created_at timestamptz not null default now()
      );

      create table if not exists ${DB_SCHEMA}.integration_connections (
        provider text primary key,
        encrypted_tokens jsonb not null,
        metadata jsonb not null default '{}'::jsonb,
        connected_by text,
        connected_at timestamptz not null default now(),
        updated_at timestamptz not null default now()
      );
      create table if not exists ${DB_SCHEMA}.integration_oauth_states (
        state text primary key,
        provider text not null,
        actor_id text,
        expires_at timestamptz not null,
        created_at timestamptz not null default now()
      );
      create index if not exists integration_oauth_states_expires_idx on ${DB_SCHEMA}.integration_oauth_states(expires_at);
      create table if not exists ${DB_SCHEMA}.integration_cache (
        provider text not null,
        cache_key text not null,
        data jsonb not null default '{}'::jsonb,
        synced_at timestamptz not null default now(),
        primary key(provider,cache_key)
      );

      create table if not exists ${DB_SCHEMA}.crm_proposal_generation_events (
        id text primary key,
        opportunity_id text not null,
        proposal_type text not null,
        output_format text not null default 'pdf',
        user_id text not null,
        user_name text not null default '',
        created_at timestamptz not null default now()
      );
      create index if not exists crm_proposal_generation_events_user_idx
        on ${DB_SCHEMA}.crm_proposal_generation_events(user_id,created_at desc);
      create index if not exists crm_proposal_generation_events_opportunity_idx
        on ${DB_SCHEMA}.crm_proposal_generation_events(opportunity_id,created_at desc);

      create table if not exists ${DB_SCHEMA}.app_notifications (
        id text primary key,
        event_key text not null,
        recipient_id text not null,
        actor_id text not null default '',
        actor_name text not null default '',
        title text not null,
        message text not null,
        sector text not null default '',
        event_type text not null default 'update',
        entity_type text not null default '',
        entity_id text not null default '',
        project_id text not null default '',
        project_name text not null default '',
        target_view text not null default '',
        details jsonb not null default '{}'::jsonb,
        created_at timestamptz not null default now(),
        read_at timestamptz,
        unique(event_key,recipient_id)
      );
      create index if not exists app_notifications_recipient_created_idx
        on ${DB_SCHEMA}.app_notifications(recipient_id,created_at desc);
      create index if not exists app_notifications_unread_idx
        on ${DB_SCHEMA}.app_notifications(recipient_id,created_at desc) where read_at is null;

      create table if not exists ${DB_SCHEMA}.chat_conversations (
        id text primary key,
        type text not null default 'direct',
        title text not null default '',
        project_id text not null default '',
        project_name text not null default '',
        created_by text not null,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now()
      );
      create table if not exists ${DB_SCHEMA}.chat_conversation_members (
        conversation_id text not null references ${DB_SCHEMA}.chat_conversations(id) on delete cascade,
        user_id text not null,
        user_name text not null default '',
        joined_at timestamptz not null default now(),
        last_read_at timestamptz not null default now(),
        primary key(conversation_id,user_id)
      );
      create index if not exists chat_members_user_idx
        on ${DB_SCHEMA}.chat_conversation_members(user_id,joined_at desc);

      create table if not exists ${DB_SCHEMA}.chat_messages (
        id text primary key,
        conversation_id text not null references ${DB_SCHEMA}.chat_conversations(id) on delete cascade,
        sender_id text not null,
        sender_name text not null default '',
        body text not null default '',
        shared_project_id text not null default '',
        shared_project_name text not null default '',
        shared_project jsonb,
        created_at timestamptz not null default now(),
        edited_at timestamptz,
        deleted_at timestamptz
      );
      create index if not exists chat_messages_conversation_created_idx
        on ${DB_SCHEMA}.chat_messages(conversation_id,created_at asc);
    `);
    await migrateLegacyStateIntoV2(client);
    await client.query("commit");
    schemaReady = true;
  } catch (error) {
    try { await client.query("rollback"); } catch (_) {}
    throw error;
  } finally { client.release(); }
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

module.exports = { db, migrate, transaction, createListener, connectionString, DB_SCHEMA, T };
