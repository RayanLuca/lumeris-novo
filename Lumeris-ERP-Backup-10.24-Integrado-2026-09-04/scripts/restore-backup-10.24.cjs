#!/usr/bin/env node
"use strict";

/*
  Restauração do backup:
  "Backup completo ERP Lumeris 10.24 - 2026-09-21.zip"
  -> production-sync-full.json
  para o backend atual Lumeris ERP v2.x.

  Uso (Git Bash):
    export DATABASE_URL='postgresql://...'
    node scripts/restore-backup-10.24.cjs "/c/caminho/production-sync-full.json"

  Use --force para substituir completamente os dados atuais do banco pelos dados deste backup.
  Antes da exclusão, o script cria uma cópia de segurança do estado atual em sync_state_backups.
*/

const fs = require("fs");
const path = require("path");
const { db, migrate, transaction, T } = require("../server/core/database");

const sourceArg = process.argv[2];
const force = process.argv.includes("--force");

if (!sourceArg) {
  console.error('Uso: node scripts/restore-backup-10.24.cjs "/c/caminho/production-sync-full.json"');
  process.exit(2);
}
if (!process.env.DATABASE_URL && !process.env.POSTGRES_URL) {
  console.error("ERRO: defina DATABASE_URL do NOVO banco Neon antes de executar.");
  process.exit(2);
}

const source = path.resolve(sourceArg);
if (!fs.existsSync(source)) {
  console.error(`ERRO: arquivo não encontrado: ${source}`);
  process.exit(2);
}

const snapshot = JSON.parse(fs.readFileSync(source, "utf8"));
if (!snapshot || snapshot.ok !== true || !snapshot.data || typeof snapshot.data !== "object") {
  console.error("ERRO: production-sync-full.json inválido.");
  process.exit(2);
}

const data = snapshot.data;
const revision = Number(snapshot.revision || 1);
const users = Array.isArray(data.users) ? data.users : [];
const admin =
  users.find((u) => u.role === "administrador") ||
  users.find((u) => u.id === "master-adm") ||
  users[0] ||
  { id: "master-adm", name: "Administrador", username: "adm" };

const safeActorKey = (id) =>
  String(id || "")
    .replace(/[^a-zA-Z0-9_.@-]/g, "_") || "anonymous";

const privateField = (field, userId) =>
  `crm_user:${safeActorKey(userId)}:${field}`;

function stableId(item, index = 0) {
  if (item && typeof item === "object") {
    for (const key of ["id", "uuid", "code", "key", "username", "name"]) {
      if (item[key] != null && item[key] !== "") return String(item[key]);
    }
  }
  return `@${index}`;
}

function userForOpportunity(opportunity) {
  const explicit = String(opportunity?.ownerUserId || "").trim();
  if (explicit && users.some((u) => String(u.id) === explicit)) return explicit;

  const owner = String(opportunity?.owner || "").trim().toLowerCase();
  if (owner) {
    const match = users.find((u) =>
      [u.name, u.username]
        .filter(Boolean)
        .some((v) => String(v).trim().toLowerCase() === owner)
    );
    if (match) return String(match.id);
  }
  return String(admin.id || "master-adm");
}

const opportunities = Array.isArray(data.opportunities) ? data.opportunities : [];
const opportunityOwner = new Map(
  opportunities.map((op) => [String(op.id), userForOpportunity(op)])
);

function ownerForRelatedRecord(record) {
  const explicit = String(record?.ownerUserId || record?.userId || "").trim();
  if (explicit && users.some((u) => String(u.id) === explicit)) return explicit;
  const opportunityId = String(record?.opportunityId || "");
  return opportunityOwner.get(opportunityId) || String(admin.id || "master-adm");
}

function groupByOwner(items, ownerFn) {
  const out = new Map();
  for (const item of Array.isArray(items) ? items : []) {
    const ownerId = ownerFn(item);
    if (!out.has(ownerId)) out.set(ownerId, []);
    out.get(ownerId).push(item);
  }
  return out;
}

function countSummary(obj) {
  const keys = [
    "people","users","sales","salesRankingEntries","projects","transactions",
    "protocols","installations","stockItems","stockMovements","opportunities",
    "opportunityHistory","interactions","tasks"
  ];
  return Object.fromEntries(
    keys.map((k) => [k, Array.isArray(obj[k]) ? obj[k].length : 0])
  );
}

async function main() {
  console.log("=== Lumeris ERP - restauração do backup 10.24 ===");
  console.log(`Arquivo: ${source}`);
  console.log(`Revisão do backup: ${revision}`);
  console.log("Contagens do backup:", countSummary(data));

  await migrate();

  const existing = await db().query(`select count(*)::int as n from ${T.fields}`);
  const existingCount = Number(existing.rows[0]?.n || 0);

  if (existingCount > 0 && !force) {
    console.error("");
    console.error(`ABORTADO: o banco novo já possui ${existingCount} campo(s) de estado.`);
    console.error("Use um banco vazio. Não use --force sem ter certeza.");
    process.exitCode = 3;
    return;
  }

  await transaction(async (client) => {
    await client.query("select pg_advisory_xact_lock($1)", [74291031]);

    if (force) {
      // Guarda uma cópia do estado atual antes da substituição completa.
      const previousRows = await client.query(`select field,data from ${T.fields} order by field`);
      if (previousRows.rows.length) {
        const previousData = Object.fromEntries(previousRows.rows.map((row) => [row.field, row.data]));
        const previousRevisionRow = await client.query(`select revision from ${T.meta} where id=1`);
        const previousRevision = Number(previousRevisionRow.rows[0]?.revision || 0);
        await client.query(
          `insert into ${T.backups}(revision,data) values($1,$2::jsonb)`,
          [previousRevision, JSON.stringify(previousData)]
        );
      }
      await client.query(`delete from ${T.mutations}`);
      await client.query(`delete from ${T.changes}`);
      // Não apagamos sync_state_backups: ele contém a cópia de segurança anterior.
      await client.query(`delete from ${T.fields}`);
    }

    // Campos globais: tudo, menos os campos privados do CRM, que serão
    // gravados por usuário abaixo.
    const CRM_PRIVATE = new Set([
      "crmUnits","crmPipelines","opportunityStages","opportunities",
      "opportunityHistory","interactions","tasks"
    ]);

    const writes = new Map();

    for (const [field, value] of Object.entries(data)) {
      if (!CRM_PRIVATE.has(field)) writes.set(field, value);
    }

    // Mantemos uma cópia global de configuração do CRM como fallback.
    for (const field of ["crmUnits","crmPipelines","opportunityStages"]) {
      writes.set(field, Array.isArray(data[field]) ? data[field] : []);
    }

    // Replica unidade/pipeline/etapas para cada usuário para que o CRM abra
    // imediatamente com as definições antigas.
    for (const user of users) {
      for (const field of ["crmUnits","crmPipelines","opportunityStages"]) {
        writes.set(privateField(field, user.id), Array.isArray(data[field]) ? data[field] : []);
      }
    }

    // Oportunidades privadas por responsável.
    const groupedOpportunities = groupByOwner(opportunities, userForOpportunity);
    for (const user of users) {
      writes.set(
        privateField("opportunities", user.id),
        groupedOpportunities.get(String(user.id)) || []
      );
    }

    // Histórico, interações e tarefas seguem o dono da oportunidade.
    for (const field of ["opportunityHistory","interactions","tasks"]) {
      const grouped = groupByOwner(data[field], ownerForRelatedRecord);
      for (const user of users) {
        writes.set(
          privateField(field, user.id),
          grouped.get(String(user.id)) || []
        );
      }
    }

    // Configuração global ausente no backup 10.24: não inventa valores.
    // O frontend atual aplicará seus defaults; o administrador deve revisar
    // "Configuração de propostas" depois da restauração.

    for (const [field, value] of writes.entries()) {
      await client.query(
        `insert into ${T.fields}(field,data,revision,updated_at)
         values($1,$2::jsonb,$3,now())
         on conflict(field) do update set
           data=excluded.data,
           revision=excluded.revision,
           updated_at=excluded.updated_at`,
        [field, JSON.stringify(value), revision]
      );
      await client.query(
        `insert into ${T.changes}(revision,field)
         values($1,$2) on conflict do nothing`,
        [revision, field]
      );
    }

    await client.query(
      `update ${T.meta} set revision=$1,updated_at=now() where id=1`,
      [revision]
    );

    await client.query(
      `insert into ${T.backups}(revision,data)
       values($1,$2::jsonb)`,
      [revision, JSON.stringify(data)]
    );
  });

  const check = await db().query(
    `select field,jsonb_array_length(data) as n
     from ${T.fields}
     where jsonb_typeof(data)='array'
       and field in ('people','sales','projects','transactions','protocols','installations','stockItems','salesRankingEntries')
     order by field`
  );

  console.log("");
  console.log("Restauração concluída.");
  console.table(check.rows);

  const privateCheck = await db().query(
    `select field,jsonb_array_length(data) as n
     from ${T.fields}
     where field like 'crm_user:%:opportunities'
     order by field`
  );
  console.log("Oportunidades privadas restauradas:");
  console.table(privateCheck.rows);

  console.log("");
  console.log("IMPORTANTE:");
  console.log("1) Não apague o ZIP original do backup.");
  console.log("2) Revise Configuração de propostas após o primeiro login.");
  console.log("3) Em produção Vercel + Neon, execute este script uma única vez contra a DATABASE_URL correta do Neon.");
  console.log("4) O --force APAGA o estado ativo antigo e grava somente os dados deste backup.");

  await db().end();
}

main().catch(async (error) => {
  console.error("");
  console.error("FALHA NA RESTAURAÇÃO:", error?.message || error);
  try { await db().end(); } catch (_) {}
  process.exit(1);
});
