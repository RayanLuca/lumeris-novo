#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");

const force = process.argv.includes("--force");
const dryRun = process.argv.includes("--dry-run");
const sourceArg = process.argv.find((arg) => arg.startsWith("--source="));
const source = sourceArg
  ? path.resolve(process.cwd(), sourceArg.slice("--source=".length))
  : path.resolve(__dirname, "../server/data/realtime-store.json");

if (!fs.existsSync(source)) {
  console.error(`ERRO: arquivo de origem nao encontrado: ${source}`);
  process.exit(1);
}

const store = JSON.parse(fs.readFileSync(source, "utf8"));
const snapshot = store?.sync_state || {};
const data = snapshot.data && typeof snapshot.data === "object" ? snapshot.data : {};
const revision = Number(snapshot.revision || 0);
const version = String(snapshot.version || `${revision}:import`);
const updatedAt = snapshot.updated_at || new Date().toISOString();
const total = Object.values(data).reduce((sum, value) => sum + (Array.isArray(value) ? value.length : (value == null ? 0 : 1)), 0);

console.log(`Origem: ${source}`);
console.log(`Revisao: ${revision}`);
console.log(`Campos: ${Object.keys(data).length}`);
console.log(`Registros/valores: ${total}`);
if (dryRun) {
  console.log("DRY RUN: nenhuma gravacao realizada.");
  process.exit(0);
}

if (!process.env.DATABASE_URL && !process.env.POSTGRES_URL && !process.env.POSTGRES_PRISMA_URL) {
  console.error("ERRO: defina DATABASE_URL antes da importacao.");
  process.exit(1);
}

const db = require("../server/api/_lib/db");
const repository = require("../server/repository");

(async () => {
  await db.ensureSchema();
  const pool = db.getPool();
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query(`
      create table if not exists app_meta (
        id integer primary key default 1 check (id = 1),
        revision bigint not null default 0,
        version text not null default '0:',
        updated_at timestamptz not null default now()
      );
      create table if not exists app_records (
        entity_type text not null,
        record_id text not null,
        data jsonb not null,
        sort_order bigint not null default 0,
        row_version bigint not null default 0,
        updated_at timestamptz not null default now(),
        primary key (entity_type, record_id)
      );
      create table if not exists app_singletons (
        key text primary key,
        data jsonb,
        row_version bigint not null default 0,
        updated_at timestamptz not null default now()
      );
    `);
    const current = await client.query(`select
      (select count(*)::int from app_records) as records,
      (select count(*)::int from app_singletons) as singletons`);
    const hasData = Number(current.rows[0]?.records || 0) + Number(current.rows[0]?.singletons || 0) > 0;
    if (hasData && !force) {
      throw new Error("O banco ja possui dados. Para substituir conscientemente, execute novamente com --force.");
    }
    if (force) {
      await client.query("delete from app_records");
      await client.query("delete from app_singletons");
      await client.query("delete from app_mutations");
      await client.query("delete from app_revision_fields");
      await client.query("delete from realtime_events");
      await client.query("delete from app_meta where id=1");
    }
    await client.query(
      `insert into sync_state(id,revision,version,updated_at,data) values(1,$1,$2,$3,$4)
       on conflict(id) do update set revision=excluded.revision,version=excluded.version,updated_at=excluded.updated_at,data=excluded.data`,
      [revision, version, updatedAt, JSON.stringify(data)]
    );
    await client.query("commit");
  } catch (error) {
    try { await client.query("rollback"); } catch (_) {}
    throw error;
  } finally {
    client.release();
  }

  await repository.ensureRepositorySchema();
  const meta = await repository.getMeta();
  const imported = await repository.getState();
  const importedTotal = Object.values(imported).reduce((sum, value) => sum + (Array.isArray(value) ? value.length : (value == null ? 0 : 1)), 0);
  console.log(`Importacao concluida. Revisao ${meta.revision}; ${importedTotal} registros/valores disponiveis no PostgreSQL.`);
  await db.getPool().end();
})().catch((error) => {
  console.error("Falha na importacao:", error.message || error);
  process.exit(1);
});
