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
const stateStore = require("../../core/state-store");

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

    // O ERP atual armazena CRM por campos normalizados, inclusive campos
    // privados por usuário. A agregação administrativa é a visão canônica para
    // localizar oportunidades sem depender da estrutura legada `sync_state`.
    const data = await stateStore.getStateForActor(["people", "opportunities"], "drive-reconciliation", false, undefined, "administrador");
    const opportunities = Array.isArray(data.opportunities) ? data.opportunities : [];
    const peopleById = new Map((Array.isArray(data.people) ? data.people : []).map((person) => [person.id, person]));
    const details = [];
    const operations = [];

    opportunities.forEach((opportunity) => {
      const number = String(opportunity.number || "").trim();
      if (!number || !opportunity.id) return;
      const clientName = opportunityClientName(opportunity, peopleById);
      const folderName = sanitizeDriveName(`${clientName} - ${number}`);
      let folder = foldersByName.get(folderName);
      if (!folder) folder = listResult.folders.find((item) => item.folderName.endsWith(` - ${number}`));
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
      if (!added && !linked) return;

      details.push({ opportunityId: opportunity.id, number, folderName, added, linked });
      operations.push({
        field: "opportunities",
        type: "upsert",
        id: String(opportunity.id),
        value: { ...opportunity, attachments: nextAttachments, driveFolderUrl: folder.folderUrl },
        baseValue: opportunity,
        baseExists: true,
        baseChecksum: stateStore.recordChecksum("opportunities", opportunity),
      });
    });

    const totalAdded = details.reduce((sum, item) => sum + item.added, 0);
    const totalLinked = details.reduce((sum, item) => sum + item.linked, 0);
    if (!apply || !operations.length) {
      return sendJson(res, 200, { ok: true, applied: false, totalAdded, totalLinked, details });
    }

    const mutationId = `drive-reconciliation-${randomUUID()}`;
    const result = await stateStore.applyPatch({
      mutationId,
      scopes: ["crm"],
      operations,
      actorId: String(req.auth?.sub || "drive-reconciliation"),
      actorName: String(req.auth?.name || "Sistema"),
      actorUsername: String(req.auth?.username || "drive-reconciliation"),
      actorRole: "administrador",
      view: "drive-reconciliation",
    });
    return sendJson(res, 200, { ok: true, applied: !result.noChanges, revision: result.revision, totalAdded, totalLinked, details });
  } catch (error) {
    console.error(error);
    return sendJson(res, 500, { ok: false, error: error.message || "internal_error" });
  }
};
