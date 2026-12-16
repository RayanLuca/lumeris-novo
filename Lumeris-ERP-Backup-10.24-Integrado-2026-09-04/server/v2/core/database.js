"use strict";
// Banco da v2 (módulos relacionais da Aplicação 2 portados): MESMO
// PostgreSQL e MESMAS variáveis da Aplicação 1 (DATABASE_URL/POSTGRES_URL,
// PG_SSL), mas schema próprio e aditivo `lumeris_v2` via search_path em
// toda conexão do pool. Nenhuma tabela da App 1 (lumeris_realtime_v2.*)
// é lida, alterada ou apagada aqui; os módulos v2 usam nomes sem schema
// (como no porte) e caem em lumeris_v2 pelo search_path.
// Base: core/database.js do porte Node, com o schema/search_path acima.
const fs = require("fs");
const path = require("path");
const { Pool, types } = require("pg");

// Tipos corretos desde a origem (lição do defeito bigint = varchar do Java):
// int8 e numeric voltam como número JS; parâmetros devem ser passados como
// número (use int()/num() abaixo), nunca como texto contra coluna numérica.
types.setTypeParser(20, (v) => (v === null ? null : Number(v))); // int8
types.setTypeParser(1700, (v) => (v === null ? null : Number(v))); // numeric

const SCHEMA = "lumeris_v2";
// public fica depois só para funções/extensões do Postgres; as tabelas v2
// são criadas e resolvidas em lumeris_v2 (primeiro do search_path).
const SEARCH_PATH = `${SCHEMA},public`;

function connectionString() {
  const value = String(process.env.DATABASE_URL || process.env.POSTGRES_URL || "").trim();
  if (!/^postgres(ql)?:\/\//i.test(value)) {
    throw new Error("DATABASE_URL obrigatória para os módulos v2. Configure o mesmo PostgreSQL da Aplicação 1.");
  }
  return value;
}

let pool = null;
function db() {
  if (!pool) {
    pool = new Pool({
      connectionString: connectionString(),
      // Mesmo critério da App 1 (server/core/database.js): SSL ligado,
      // salvo PG_SSL=false explícito (banco local de teste).
      ssl: String(process.env.PG_SSL || "true").toLowerCase() === "false" ? false : { rejectUnauthorized: false },
      max: Math.max(1, Number(process.env.PG_POOL_MAX_V2 || process.env.PG_POOL_MAX || 10)),
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: Math.max(3000, Number(process.env.PG_CONNECT_TIMEOUT_MS || 8000)),
      statement_timeout: Math.max(5000, Number(process.env.PG_STATEMENT_TIMEOUT_MS || 30000)),
      query_timeout: Math.max(5000, Number(process.env.PG_QUERY_TIMEOUT_MS || 30000)),
      application_name: "lumeris-erp-v2",
      // Sem `options: -c search_path=...`: o pooler do Neon rejeita
      // search_path no pacote de abertura. O search_path é aplicado
      // logo após conectar, abaixo.
    });
    pool.on("connect", (client) => {
      client.query(`SET search_path TO ${SEARCH_PATH}`).catch((err) =>
        console.error("PostgreSQL search_path (v2):", err.message)
      );
    });
    pool.on("error", (err) => console.error("PostgreSQL pool error (v2):", err.message));
  }
  return pool;
}

async function query(text, params) {
  return db().query(text, params);
}
async function one(text, params) {
  const r = await query(text, params);
  return r.rows[0] || null;
}
async function all(text, params) {
  const r = await query(text, params);
  return r.rows;
}

// Transação: fn recebe {query, one, all} presos à mesma conexão; erro desfaz tudo.
async function transacao(fn) {
  const client = await db().connect();
  const q = (text, params) => client.query(text, params);
  const ctx = {
    query: q,
    one: async (text, params) => (await q(text, params)).rows[0] || null,
    all: async (text, params) => (await q(text, params)).rows,
  };
  try {
    await client.query("BEGIN");
    const r = await fn(ctx);
    await client.query("COMMIT");
    return r;
  } catch (e) {
    try { await client.query("ROLLBACK"); } catch { /* conexão caiu */ }
    throw e;
  } finally {
    client.release();
  }
}

// Conversões explícitas para ligar parâmetros com o tipo certo.
function int(v, padrao) {
  const n = Number(v);
  if (!Number.isFinite(n)) return padrao === undefined ? null : padrao;
  return Math.trunc(n);
}
function num(v, padrao) {
  const n = Number(v);
  if (!Number.isFinite(n)) return padrao === undefined ? null : padrao;
  return n;
}

// Migrações: server/v2/migrations/*.sql em ordem, uma vez cada
// (lumeris_v2.schema_migrations), com trava consultiva para duas subidas
// simultâneas não aplicarem em dobro. Idempotente: rodar de novo não
// reaplica nada (001/003 também são IF NOT EXISTS/OR REPLACE; 002 é
// carga inicial aplicada uma única vez pelo registro).
let migrando = null;
async function migrate() {
  if (migrando) return migrando;
  migrando = (async () => {
    const dir = path.join(__dirname, "..", "migrations");
    const arquivos = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
    const client = await db().connect();
    try {
      await client.query("SELECT pg_advisory_lock($1)", [727273]);
      await client.query(`CREATE SCHEMA IF NOT EXISTS ${SCHEMA}`);
      await client.query(`SET search_path TO ${SEARCH_PATH}`);
      await client.query(
        "CREATE TABLE IF NOT EXISTS schema_migrations (nome text PRIMARY KEY, aplicada_em timestamptz NOT NULL DEFAULT now())"
      );
      const feitas = new Set((await client.query("SELECT nome FROM schema_migrations")).rows.map((r) => r.nome));
      for (const nome of arquivos) {
        if (feitas.has(nome)) continue;
        const sql = fs.readFileSync(path.join(dir, nome), "utf8");
        await client.query("BEGIN");
        try {
          await client.query(`SET LOCAL search_path TO ${SEARCH_PATH}`);
          await client.query(sql);
          await client.query("INSERT INTO schema_migrations (nome) VALUES ($1)", [nome]);
          await client.query("COMMIT");
          console.log("Migração v2 aplicada:", nome);
        } catch (e) {
          await client.query("ROLLBACK");
          throw new Error(`Migração v2 ${nome} falhou: ${e.message}`);
        }
      }
    } finally {
      try { await client.query("SELECT pg_advisory_unlock($1)", [727273]); } catch { /* conexão caiu */ }
      client.release();
    }
  })().catch((e) => { migrando = null; throw e; });
  return migrando;
}

module.exports = { db, query, one, all, int, num, migrate, transacao, SCHEMA };
