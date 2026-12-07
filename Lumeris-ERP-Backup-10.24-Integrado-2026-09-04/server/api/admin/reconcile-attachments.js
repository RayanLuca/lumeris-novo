"use strict";

// Reconciliacao unica: recupera anexos que existem fisicamente nas pastas do
// Google Drive (Oportunidades) mas que nao estao registrados
// no campo `attachments` das oportunidades no Postgres - caso de arquivos
// colocados manualmente na pasta, ou anexados antes do fluxo automatico
// existir. Idempotente: rodar de novo nao duplica (compara por URL).
//
// GET  /api/admin/reconcile-attachments        -> so mostra o que seria adicionado (dry-run)
// POST /api/admin/reconcile-attachments?apply=1 -> grava de fato
//
// Depende da acao crm.listAttachmentFolders no Apps Script (AppsScript_Code.gs).

const { randomUUID } = require("crypto");
const { sendJson } = require("../_lib/http");
const driveScript = require("../../integrations/google-drive-script");
const { db, migrate, transaction, T } = require("../../core/database");

function sanitizeDriveName(name) {
  return String(name || "Sem nome").replace(/[:*?"<>|#%{}~&]/g, " ").replace(/\s+/g, " ").trim().substring(0, 140);
}

function inferAttachmentType(fileName, mimeType) {
  const name = String(fileName || "").toLowerCase();
  const mime = String(mimeType || "").toLowerCase();
  if (mime.startsWith("image/") || /\.(png|jpe?g|webp|gif|heic)$/i.test(name)) return "foto";
  if (name.includes("conta") || name.includes("energia")) return "conta_energia";
  if (mime.includes("pdf") || /\.pdf$/i.test(name)) return "pdf";
  if (/\.(xlsx|csv)$/i.test(name)) return "planilha";
  if (/\.(docx|txt)$/i.test(name)) return "documento";
  return "outro";
}

function opportunityClientName(opportunity, peopleById) {
  const person = opportunity.personId ? peopleById.get(opportunity.personId) : null;
  const name = (person && person.name) || opportunity.company || "";
  return name.trim() || "Oportunidade sem cliente";
}

function normalizedName(value) {
  return String(value || "").trim().toLocaleLowerCase("pt-BR");
}

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function buildPlan({ opportunityRows, people, foldersByName, folders }) {
  const peopleById = new Map((Array.isArray(people) ? people : []).map((person) => [person.id, person]));
  const detailsByOpportunity = new Map();
  const changedRows = [];

  for (const row of opportunityRows) {
    const nextOpportunities = clone(Array.isArray(row.data) ? row.data : []);
    let rowChanged = false;

    nextOpportunities.forEach((opportunity, index) => {
      const number = String(opportunity?.number || "").trim();
      if (!number || !opportunity?.id) return;
      const clientName = opportunityClientName(opportunity, peopleById);
      const folderName = sanitizeDriveName(`${clientName} - ${number}`);
      let folder = foldersByName.get(folderName);
      if (!folder) folder = folders.find((item) => item.folderName.endsWith(` - ${number}`));
      if (!folder) return;

      const attachments = Array.isArray(opportunity.attachments) ? opportunity.attachments : [];
      const nextAttachments = attachments.map((attachment) => ({ ...attachment }));
      const existingUrls = new Set(nextAttachments.map((attachment) => attachment.url));
      const legacyByName = new Map(
        nextAttachments
          .filter((attachment) => !attachment.driveFileId && normalizedName(attachment.name))
          .map((attachment) => [normalizedName(attachment.name), attachment])
      );
      let added = 0;
      let linked = 0;

      for (const file of folder.files) {
        if (existingUrls.has(file.url)) continue;
        const legacy = legacyByName.get(normalizedName(file.name));
        if (legacy) {
          legacy.url = file.url;
          legacy.driveFileId = file.id;
          legacy.notes = legacy.notes || "Migrado para o Google Drive oficial";
          legacyByName.delete(normalizedName(file.name));
          linked += 1;
          continue;
        }
        nextAttachments.push({
          id: randomUUID(),
          type: inferAttachmentType(file.name, file.mimeType),
          name: file.name,
          url: file.url,
          driveFileId: file.id,
          notes: "Recuperado automaticamente do Google Drive",
          createdAt: file.createdTime || new Date().toISOString(),
        });
        added += 1;
      }

      const folderChanged = String(opportunity.driveFolderUrl || "") !== String(folder.folderUrl || "");
      if (!added && !linked && !folderChanged) return;

      nextOpportunities[index] = { ...opportunity, attachments: nextAttachments, driveFolderUrl: folder.folderUrl };
      rowChanged = true;
      const detail = detailsByOpportunity.get(String(opportunity.id)) || {
        opportunityId: opportunity.id,
        number,
        folderName,
        added: 0,
        linked: 0,
        copies: 0,
        folderUpdated: false,
      };
      detail.added += added;
      detail.linked += linked;
      detail.copies += 1;
      detail.folderUpdated = detail.folderUpdated || folderChanged;
      detailsByOpportunity.set(String(opportunity.id), detail);
    });

    if (rowChanged) changedRows.push({ field: row.field, data: nextOpportunities });
  }

  const details = [...detailsByOpportunity.values()];
  return {
    changedRows,
    details,
    totalAdded: details.reduce((sum, item) => sum + item.added, 0),
    totalLinked: details.reduce((sum, item) => sum + item.linked, 0),
  };
}

function planSummary(plan) {
  return {
    totalAdded: plan.totalAdded,
    totalLinked: plan.totalLinked,
    physicalCopies: plan.changedRows.length,
    details: plan.details,
  };
}

async function loadCrmData(client = db()) {
  const [peopleResult, opportunitiesResult] = await Promise.all([
    client.query(`select data from ${T.fields} where field='people'`),
    client.query(`select field,data from ${T.fields} where field='opportunities' or field like 'crm_user:%:opportunities' order by field`),
  ]);
  return {
    people: Array.isArray(peopleResult.rows[0]?.data) ? peopleResult.rows[0].data : [],
    opportunityRows: opportunitiesResult.rows,
  };
}

module.exports = async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "POST") {
    return sendJson(res, 405, { ok: false, error: "method_not_allowed" });
  }
  const apply = req.method === "POST" && String((req.query || {}).apply || "") === "1";

  try {
    // A listagem percorre arquivos de todas as pastas já migradas. Em bases
    // históricas, 30 segundos não é suficiente para o Apps Script responder.
    const listResult = await driveScript.post("crm.listAttachmentFolders", {}, 120000);
    const foldersByName = new Map(listResult.folders.map((folder) => [folder.folderName, folder]));

    await migrate();
    if (!apply) {
      const plan = buildPlan({ ...(await loadCrmData()), foldersByName, folders: listResult.folders });
      return sendJson(res, 200, { ok: true, applied: false, ...planSummary(plan) });
    }

    // Uma oportunidade pode ter cópias físicas por usuário. Atualizamos todas
    // no mesmo commit para que o anexo apareça a todos que já podem acessar a
    // oportunidade pelo ERP, sem expor a pasta inteira do Drive.
    const result = await transaction(async (client) => {
      await client.query("set local lock_timeout = '8000ms'");
      await client.query("set local statement_timeout = '30000ms'");
      const metaResult = await client.query(`select revision from ${T.meta} where id=1 for update`);
      const plan = buildPlan({ ...(await loadCrmData(client)), foldersByName, folders: listResult.folders });
      if (!plan.changedRows.length) return { applied: false, ...planSummary(plan) };

      const revision = Number(metaResult.rows[0]?.revision || 0) + 1;
      for (const row of plan.changedRows) {
        await client.query(
          `insert into ${T.fields}(field,data,revision,updated_at) values($1,$2::jsonb,$3,now()) on conflict(field) do update set data=excluded.data,revision=excluded.revision,updated_at=now()`,
          [row.field, JSON.stringify(row.data), revision]
        );
        await client.query(`insert into ${T.changes}(revision,field) values($1,$2) on conflict do nothing`, [revision, row.field]);
      }
      await client.query(`update ${T.meta} set revision=$1,updated_at=now() where id=1`, [revision]);
      const mutationId = `drive-reconciliation-${randomUUID()}`;
      await client.query(
        `insert into ${T.mutations}(mutation_id,revision,actor_id,actor_name,actor_username,scopes,changed_fields) values($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb)`,
        [mutationId, revision, String(req.auth?.sub || "drive-reconciliation"), String(req.auth?.name || "Sistema"), String(req.auth?.username || "drive-reconciliation"), JSON.stringify(["crm"]), JSON.stringify(["opportunities"])]
      );
      await client.query("select pg_notify('lumeris_state_changed',$1)", [JSON.stringify({
        type: "state:changed",
        mutationId,
        scopes: ["crm"],
        changedFields: ["opportunities"],
        actorId: String(req.auth?.sub || "drive-reconciliation"),
        actorName: String(req.auth?.name || "Sistema"),
        actorUsername: String(req.auth?.username || "drive-reconciliation"),
        view: "drive-reconciliation",
        operationCount: plan.changedRows.length,
        adminVisible: true,
        revision,
      })]);
      return { applied: true, revision, ...planSummary(plan) };
    });
    return sendJson(res, 200, { ok: true, ...result });
  } catch (error) {
    console.error(error);
    return sendJson(res, 500, { ok: false, error: error.message || "internal_error" });
  }
};
