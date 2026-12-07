"use strict";

const crypto = require("crypto");
const express = require("express");
const { db, transaction, DB_SCHEMA } = require("../core/database");
const { insertNotifications } = require("../enterprise/notifications");
const defaultDrive = require("../integrations/google-drive-script");

const T = `${DB_SCHEMA}.technical_inspections`;
const TEMPLATES = new Set(["complete", "before-after"]);
const CHECKLIST_ITEMS = ["materials", "installation", "function", "photoRecord", "clientGuidance", "handoverTerm"];
const REQUIRED_PHOTO_FIELDS = {
  complete: ["roofBefore", "supports", "panels", "inverters", "generation", "serialNumbers"],
  "before-after": ["panelsBefore", "panelsAfter", "invertersBefore", "invertersAfter", "mnBefore", "mnAfter"],
};
const TEMPLATE_LABELS = { complete: "Inspeção completa", "before-after": "Antes e depois" };
let schemaPromise;

function ensureSchema() {
  if (!schemaPromise) schemaPromise = db().query(`
    create schema if not exists ${DB_SCHEMA};
    create table if not exists ${T} (
      id text primary key,
      project_id text not null,
      project_name text not null,
      customer_name text not null default '',
      template text not null,
      token_hash text not null unique,
      status text not null default 'draft' check (status in ('draft','submitted','revoked')),
      form_data jsonb not null default '{}'::jsonb,
      attachments jsonb not null default '[]'::jsonb,
      drive_folder_id text not null,
      drive_folder_url text not null,
      created_by text not null default '',
      created_by_name text not null default '',
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      last_saved_at timestamptz,
      submitted_at timestamptz,
      expires_at timestamptz not null
    );
    create index if not exists technical_inspections_project_idx on ${T}(project_id, created_at desc);
    create index if not exists technical_inspections_token_idx on ${T}(token_hash);
  `).catch((error) => { schemaPromise = null; throw error; });
  return schemaPromise;
}

async function notifyInspectionActivity({ mutationId, actorId = "", actorName = "Usuário", action = "updated", before = null, after = null, details = {} }) {
  try {
    await transaction((client) => insertNotifications(client, {
      mutationId,
      actor: { actorId, actorName },
      events: [{ field: "technicalInspections", action, before, after, details, eventKeySuffix: details.evidence ? `evidence:${after?.id || before?.id || "inspection"}:${details.fieldKey || "file"}` : `inspection:${after?.id || before?.id || "record"}` }],
    }));
  } catch (error) {
    // A indisponibilidade momentânea das notificações não deve invalidar uma inspeção já salva no Drive/banco.
    console.error("Falha ao registrar notificação de inspeção técnica:", error.message);
  }
}

function sha256(value) { return crypto.createHash("sha256").update(String(value || "")).digest("hex"); }
function newToken() { return crypto.randomBytes(32).toString("base64url"); }
function cleanText(value, max = 500) { return String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max); }
function publicUrl(req, token) {
  const configured = cleanText(process.env.PUBLIC_APP_URL, 500).replace(/\/$/, "");
  const origin = cleanText(req.get("origin"), 500).replace(/\/$/, "");
  const allowedOrigins = String(process.env.WEB_ORIGIN || "http://localhost:5173").split(",").map((item) => item.trim().replace(/\/$/, "")).filter(Boolean);
  const requestOrigin = origin && allowedOrigins.includes(origin) ? origin : "";
  const base = configured || requestOrigin || `${req.protocol}://${req.get("host")}`;
  return `${base}/entrega-tecnica.html?token=${encodeURIComponent(token)}`;
}
function safePublicInspection(row) {
  const safe = safeInspection(row, true);
  if (!safe) return null;
  delete safe.driveFolderUrl;
  safe.attachments = safe.attachments.map((item) => ({
    id: item.id, fieldKey: item.fieldKey, fileName: item.fileName,
    mimeType: item.mimeType, size: item.size, createdAt: item.createdAt,
  }));
  return safe;
}

function safeInspection(row, includeData = true) {
  if (!row) return null;
  const result = {
    id: row.id, projectId: row.project_id, projectName: row.project_name, customerName: row.customer_name,
    template: row.template, templateLabel: TEMPLATE_LABELS[row.template] || row.template,
    status: row.status, attachments: Array.isArray(row.attachments) ? row.attachments : [],
    driveFolderUrl: row.drive_folder_url, createdBy: row.created_by_name,
    createdAt: row.created_at, updatedAt: row.updated_at, lastSavedAt: row.last_saved_at,
    submittedAt: row.submitted_at, expiresAt: row.expires_at,
  };
  if (includeData) result.data = row.form_data && typeof row.form_data === "object" ? row.form_data : {};
  return result;
}
// O servidor principal do Lumeris pode estar hospedado fora do Vercel.
// A integração CRM já implantada no Apps Script é a compatibilidade de base:
// tentamos primeiro as ações específicas e, quando o script publicado ainda não
// as conhece, reutilizamos crm.createLeadFolder / crm.uploadLeadFile. Isso evita
// exigir uma nova implantação do Apps Script apenas para gerar links técnicos.
function isUnsupportedDriveAction(error) {
  const code = String(error?.code || error?.message || "").toLowerCase();
  return ["unsupported_action", "client_update_required", "method_not_allowed"].includes(code)
    || /a[cç][aã]o n[aã]o permitida neste gateway|n[aã]o reconhece as a[cç][oõ]es de entrega t[eé]cnica/i.test(code);
}

function legacyInspectionFolderName(payload) {
  const label = TEMPLATE_LABELS[payload.template] || "Inspeção completa";
  return cleanText([
    "ENTREGA TÉCNICA",
    payload.projectCode,
    payload.projectName,
    label,
    payload.inspectionId,
  ].filter(Boolean).join(" - "), 140);
}

async function createInspectionDriveFolder(driveScript, payload) {
  try {
    return await driveScript.post("technical.createInspectionFolder", payload, 30000);
  } catch (error) {
    if (!isUnsupportedDriveAction(error)) throw error;
    // A ação CRM existente cria pastas dentro da mesma raiz oficial do Drive.
    // O ID único da inspeção evita misturar arquivos de entregas diferentes.
    const folder = await driveScript.post("crm.createLeadFolder", {
      folderName: legacyInspectionFolderName(payload),
    }, 30000);
    if (!folder?.folderId || !folder?.folderUrl) {
      const folderError = new Error("drive_folder_creation_failed");
      folderError.code = "drive_folder_creation_failed";
      folderError.statusCode = 502;
      throw folderError;
    }
    return { ...folder, compatibilityProtocol: "crm-drive" };
  }
}

async function uploadInspectionEvidence(driveScript, row, file) {
  const payload = {
    folderId: row.drive_folder_id,
    folderUrl: row.drive_folder_url,
    projectId: row.project_id,
    inspectionId: row.id,
    clientName: row.project_name,
    opportunityNumber: `ENTREGA-${row.id}`,
    folderName: legacyInspectionFolderName({
      projectName: row.project_name,
      inspectionId: row.id,
      template: row.template,
    }),
    ...file,
  };
  try {
    return await driveScript.post("technical.uploadInspectionFile", payload, 90000);
  } catch (error) {
    // Instalações antigas podem ainda não ter as ações `technical.*`, ou podem
    // criar a pasta por meio de `crm.createLeadFolder` na raiz oficial de anexos.
    // A ação de upload do CRM aceita a pasta já existente e valida que ela está
    // dentro da raiz autorizada antes de criar o arquivo.
    if (!isUnsupportedDriveAction(error) && String(error?.code || "") !== "inspection_folder_outside_root") throw error;
    return driveScript.post("crm.uploadLeadFile", {
      folderUrl: row.drive_folder_url,
      clientName: row.project_name,
      opportunityNumber: `ENTREGA-${row.id}`,
      folderName: payload.folderName,
      fileName: file.fileName,
      mimeType: file.mimeType,
      base64: file.base64,
    }, 90000);
  }
}

function getToken(req) { return cleanText(req.body?.token || req.query?.token, 256); }
async function getByToken(token) {
  if (!token || !/^[A-Za-z0-9_-]{40,100}$/.test(token)) return null;
  const result = await db().query(`select * from ${T} where token_hash=$1 and status <> 'revoked' and expires_at > now() limit 1`, [sha256(token)]);
  return result.rows[0] || null;
}
function sendError(res, error) {
  const code = String(error?.code || error?.message || "server_error");
  const driveMessages = {
    apps_script_url_not_configured: "A integração com o Google Drive não está configurada no backend.",
    apps_script_secret_not_configured: "Configure a chave compartilhada da integração do Google Drive no backend.",
    crm_attachments_root_not_configured: "Configure a pasta oficial de anexos do CRM no Apps Script.",
    crm_attachments_root_not_accessible: "A pasta oficial de anexos não está acessível à conta do Apps Script.",
    unauthorized: "A autenticação do gateway Google Drive falhou. Confira as chaves compartilhadas.",
    unsupported_action: "O Apps Script não reconhece uma ação necessária. Confira se as ações de anexos do CRM continuam funcionando e se a implantação do Apps Script está atualizada.",
    drive_folder_creation_failed: "O Google Drive não retornou a pasta da entrega técnica. Confira a pasta oficial de anexos do CRM.",
  };
  const status = error?.statusCode && error.statusCode < 500 ? error.statusCode : (driveMessages[code] ? 503 : 500);
  res.status(status).json({ ok: false, error: code, message: driveMessages[code] || (status >= 500 ? "Não foi possível concluir a operação. Tente novamente ou contate o administrador." : code) });
}
function payloadData(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const allowed = {};
  for (const key of ["inspectionDate", "responsible", "checks", "observations", "notes"]) {
    if (key === "checks" || key === "observations") {
      const input = value[key];
      if (input && typeof input === "object" && !Array.isArray(input)) {
        allowed[key] = Object.fromEntries(Object.entries(input).slice(0, 100).map(([k, v]) => [cleanText(k, 80), typeof v === "boolean" ? v : cleanText(v, 2000)]));
      }
    } else allowed[key] = cleanText(value[key], 2000);
  }
  return allowed;
}
function validateForSubmission(row) {
  const data = row.form_data && typeof row.form_data === "object" ? row.form_data : {};
  const attachments = Array.isArray(row.attachments) ? row.attachments : [];
  const missing = [];
  if (!cleanText(data.inspectionDate, 30)) missing.push("Data da inspeção");
  if (!cleanText(data.responsible, 160)) missing.push("Nome do responsável");
  for (const key of CHECKLIST_ITEMS) if (data.checks?.[key] !== true) missing.push(`Checklist: ${key}`);
  for (const field of REQUIRED_PHOTO_FIELDS[row.template] || []) {
    if (!attachments.some((item) => item.fieldKey === field && /^(image\/|video\/)/i.test(String(item.mimeType || "")))) missing.push(`Evidência: ${field}`);
  }
  return missing;
}

function createRouters({ store, driveScript = defaultDrive }) {
  const publicRouter = express.Router();
  const privateRouter = express.Router();
  const publicAttempts = new Map();
  publicRouter.use((req, res, next) => {
    const now = Date.now();
    const ip = String(req.ip || req.socket?.remoteAddress || "unknown");
    const windowMs = 15 * 60 * 1000;
    const limit = 600;
    let record = publicAttempts.get(ip);
    if (!record || now >= record.resetAt) record = { count: 0, resetAt: now + windowMs };
    record.count += 1;
    publicAttempts.set(ip, record);
    if (record.count > limit) return res.status(429).json({ ok: false, error: "technical_inspection_rate_limited", message: "Muitas tentativas neste link. Aguarde alguns minutos e tente novamente." });
    next();
  });
  setInterval(() => { const now = Date.now(); for (const [ip, value] of publicAttempts) if (now >= value.resetAt) publicAttempts.delete(ip); }, 15 * 60 * 1000).unref();

  // Rotas públicas: só o token aleatório do link autoriza visualizar/preencher o formulário.
  publicRouter.post("/access", async (req, res) => {
    try {
      await ensureSchema();
      const token = getToken(req);
      const row = await getByToken(token);
      if (!row) return res.status(404).json({ ok: false, error: "invalid_or_expired_link", message: "Este link é inválido ou expirou. Solicite um novo link à equipe Lumeris." });
      res.json({ ok: true, inspection: safePublicInspection(row), maxUploadBytes: driveScript.uploadLimitBytes() });
    } catch (error) { sendError(res, error); }
  });

  publicRouter.post("/save", async (req, res) => {
    try {
      await ensureSchema();
      const row = await getByToken(getToken(req));
      if (!row) return res.status(404).json({ ok: false, error: "invalid_or_expired_link" });
      if (row.status !== "draft") return res.status(409).json({ ok: false, error: "inspection_not_editable", message: "Esta entrega já foi enviada para revisão e não pode mais ser alterada." });
      const data = payloadData(req.body?.data);
      const result = await db().query(`update ${T} set form_data=$2::jsonb, updated_at=now(), last_saved_at=now() where id=$1 and status='draft' returning updated_at,last_saved_at`, [row.id, JSON.stringify(data)]);
      if (!result.rowCount) return res.status(409).json({ ok: false, error: "inspection_not_editable" });
      res.json({ ok: true, savedAt: result.rows[0].last_saved_at || result.rows[0].updated_at });
    } catch (error) { sendError(res, error); }
  });

  publicRouter.post("/upload", async (req, res) => {
    try {
      await ensureSchema();
      const row = await getByToken(getToken(req));
      if (!row) return res.status(404).json({ ok: false, error: "invalid_or_expired_link" });
      if (row.status !== "draft") return res.status(409).json({ ok: false, error: "inspection_not_editable" });
      const fileName = cleanText(req.body?.fileName, 180) || "evidencia";
      const mimeType = cleanText(req.body?.mimeType, 120).toLowerCase() || "application/octet-stream";
      const fieldKey = cleanText(req.body?.fieldKey, 80);
      const base64 = String(req.body?.base64 || "");
      const bytes = Buffer.byteLength(base64, "base64");
      const currentAttachments = Array.isArray(row.attachments) ? row.attachments : [];
      const totalStoredBytes = currentAttachments.reduce((sum, item) => sum + Number(item?.size || 0), 0);
      const maxBytes = driveScript.uploadLimitBytes();
      if (!/^[A-Za-z0-9_-]{2,80}$/.test(fieldKey)) return res.status(400).json({ ok: false, error: "invalid_evidence_field" });
      if (!/^image\/(jpeg|png|webp|heic|heif|gif)|^video\/(mp4|quicktime|webm|3gpp|x-m4v)|^application\/pdf$/i.test(mimeType)) {
        return res.status(415).json({ ok: false, error: "unsupported_file_type", message: "Envie uma foto, vídeo ou PDF." });
      }
      if (!base64 || !/^[A-Za-z0-9+/=\r\n]+$/.test(base64) || bytes <= 0) return res.status(400).json({ ok: false, error: "invalid_file" });
      if (bytes > maxBytes) return res.status(413).json({ ok: false, error: "file_too_large", maxUploadBytes: maxBytes, message: `Este servidor aceita até ${Math.floor(maxBytes / (1024 * 1024))} MB por arquivo. Comprima o vídeo ou escolha um arquivo menor.` });
      if (currentAttachments.length >= 80 || totalStoredBytes + bytes > 250 * 1024 * 1024) return res.status(413).json({ ok: false, error: "inspection_upload_quota_exceeded", message: "Esta entrega atingiu o limite total de arquivos ou de armazenamento. Envie os arquivos já registrados e fale com a equipe Lumeris se precisar complementar." });
      const uploaded = await uploadInspectionEvidence(driveScript, row, { fileName, mimeType, base64 });
      const attachment = {
        id: crypto.randomUUID(), fieldKey, fileId: String(uploaded.fileId || ""),
        fileUrl: String(uploaded.fileUrl || ""), fileName: String(uploaded.fileName || fileName),
        mimeType, size: bytes, createdAt: new Date().toISOString(),
      };
      if (!attachment.fileId) return res.status(502).json({ ok: false, error: "drive_upload_missing_file_id" });
      const updated = await db().query(`update ${T} set attachments=attachments || $2::jsonb, updated_at=now() where id=$1 and status='draft' returning attachments`, [row.id, JSON.stringify([attachment])]);
      if (!updated.rowCount) return res.status(409).json({ ok: false, error: "inspection_not_editable" });
      await notifyInspectionActivity({
        mutationId: `inspection-evidence-${row.id}`,
        actorName: cleanText(row.form_data?.responsible || "Responsável pelo formulário de entrega técnica", 120),
        action: "updated",
        before: { id: row.id, projectId: row.project_id, name: "Inspeção técnica", status: row.status },
        after: { id: row.id, projectId: row.project_id, name: "Inspeção técnica", status: row.status },
        details: { evidence: true, fieldKey, fileName: attachment.fileName },
      });
      res.status(201).json({ ok: true, attachment: {
        id: attachment.id, fieldKey: attachment.fieldKey, fileName: attachment.fileName,
        mimeType: attachment.mimeType, size: attachment.size, createdAt: attachment.createdAt,
      } });
    } catch (error) { sendError(res, error); }
  });

  publicRouter.post("/submit", async (req, res) => {
    try {
      await ensureSchema();
      const row = await getByToken(getToken(req));
      if (!row) return res.status(404).json({ ok: false, error: "invalid_or_expired_link" });
      if (row.status === "submitted") return res.json({ ok: true, status: "submitted", submittedAt: row.submitted_at });
      if (row.status !== "draft") return res.status(409).json({ ok: false, error: "inspection_not_editable" });
      const data = payloadData(req.body?.data);
      await db().query(`update ${T} set form_data=$2::jsonb, updated_at=now(), last_saved_at=now() where id=$1 and status='draft'`, [row.id, JSON.stringify(data)]);
      const latest = (await db().query(`select * from ${T} where id=$1`, [row.id])).rows[0];
      const missing = validateForSubmission(latest);
      if (missing.length) return res.status(400).json({ ok: false, error: "inspection_incomplete", missing, message: "Complete todos os itens obrigatórios e anexe as evidências indicadas antes de enviar." });
      const submitted = await db().query(`update ${T} set status='submitted', submitted_at=now(), updated_at=now() where id=$1 and status='draft' returning submitted_at`, [row.id]);
      if (submitted.rowCount) {
        const inspectionName = row.template === "before-after" ? "Inspeção antes e depois" : "Inspeção completa";
        await notifyInspectionActivity({
          mutationId: `inspection-submit-${row.id}`,
          actorName: cleanText(data.responsible || "Responsável técnico externo", 120),
          action: "updated",
          before: { id: row.id, projectId: row.project_id, name: inspectionName, status: "draft" },
          after: { id: row.id, projectId: row.project_id, name: inspectionName, status: "submitted", responsible: cleanText(data.responsible, 120) },
        });
      }
      res.json({ ok: true, status: "submitted", submittedAt: submitted.rows[0]?.submitted_at });
    } catch (error) { sendError(res, error); }
  });

  // Rotas privadas: somente usuários autenticados com acesso a projetos podem administrar/ver entregas.
  privateRouter.use(async (req, res, next) => {
    const auth = require("../core/auth");
    if (!auth.canScope(req.auth, "projetos")) return res.status(403).json({ ok: false, error: "scope_forbidden" });
    next();
  });

  privateRouter.get("/", async (req, res) => {
    try {
      await ensureSchema();
      const projectId = cleanText(req.query.projectId, 200);
      if (!projectId) return res.status(400).json({ ok: false, error: "project_id_required" });
      const result = await db().query(`select * from ${T} where project_id=$1 and status <> 'revoked' order by created_at desc`, [projectId]);
      res.json({ ok: true, inspections: result.rows.map((row) => safeInspection(row)), maxUploadBytes: driveScript.uploadLimitBytes() });
    } catch (error) { sendError(res, error); }
  });

  privateRouter.post("/", async (req, res) => {
    try {
      await ensureSchema();
      const projectId = cleanText(req.body?.projectId, 200);
      const template = cleanText(req.body?.template, 40);
      if (!projectId) return res.status(400).json({ ok: false, error: "project_id_required" });
      if (!TEMPLATES.has(template)) return res.status(400).json({ ok: false, error: "invalid_template" });
      const actorId = String(req.auth?.sub || "");
      const actorRole = String(req.auth?.role || "");
      const actorName = cleanText(req.auth?.name || req.auth?.username || "Usuário Lumeris", 160);
      const state = await store.getStateForActor(["projects", "people"], actorId, false, db(), actorRole);
      const project = (Array.isArray(state.projects) ? state.projects : []).find((item) => String(item?.id || "") === projectId);
      if (!project) return res.status(404).json({ ok: false, error: "project_not_found", message: "O projeto não foi encontrado ou você não tem acesso a ele." });
      const customer = (Array.isArray(state.people) ? state.people : []).find((item) => String(item?.id || "") === String(project.customerId || ""));
      const id = crypto.randomUUID();
      const token = newToken();
      const folderPayload = {
        inspectionId: id, projectId, projectName: cleanText(project.name || project.code || `Projeto ${projectId}`, 180),
        projectCode: cleanText(project.code, 80), customerName: cleanText(customer?.name || "", 180), template,
      };
      const folder = await createInspectionDriveFolder(driveScript, folderPayload);
      if (!folder.folderId || !folder.folderUrl) return res.status(502).json({ ok: false, error: "drive_folder_creation_failed" });
      const result = await db().query(`insert into ${T}(id,project_id,project_name,customer_name,template,token_hash,drive_folder_id,drive_folder_url,created_by,created_by_name,expires_at)
        values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now()+interval '90 days') returning *`, [
        id, projectId, cleanText(project.name || project.code || `Projeto ${projectId}`, 180), cleanText(customer?.name || "", 180), template, sha256(token),
        String(folder.folderId), String(folder.folderUrl), actorId, actorName,
      ]);
      const inspectionName = template === "before-after" ? "Inspeção antes e depois" : "Inspeção completa";
      await notifyInspectionActivity({
        mutationId: `inspection-create-${id}`, actorId, actorName, action: "created",
        after: { id, projectId, projectName: folderPayload.projectName, name: inspectionName, status: "draft", template },
      });
      res.status(201).json({ ok: true, inspection: safeInspection(result.rows[0]), publicUrl: publicUrl(req, token), token, driveFolderUrl: String(folder.folderUrl) });
    } catch (error) { sendError(res, error); }
  });

  privateRouter.post("/:id/regenerate-link", async (req, res) => {
    try {
      await ensureSchema();
      const id = cleanText(req.params.id, 100);
      const row = (await db().query(`select * from ${T} where id=$1 and status <> 'revoked'`, [id])).rows[0];
      if (!row) return res.status(404).json({ ok: false, error: "inspection_not_found" });
      if (row.status === "submitted") return res.status(409).json({ ok: false, error: "inspection_already_submitted", message: "A entrega já foi enviada. Crie outra inspeção se precisar de um novo formulário." });
      const token = newToken();
      const updated = await db().query(`update ${T} set token_hash=$2,expires_at=now()+interval '90 days',updated_at=now() where id=$1 returning *`, [id, sha256(token)]);
      res.json({ ok: true, inspection: safeInspection(updated.rows[0]), publicUrl: publicUrl(req, token) });
    } catch (error) { sendError(res, error); }
  });

  privateRouter.get("/:id", async (req, res) => {
    try {
      await ensureSchema();
      const row = (await db().query(`select * from ${T} where id=$1 and status <> 'revoked'`, [cleanText(req.params.id, 100)])).rows[0];
      if (!row) return res.status(404).json({ ok: false, error: "inspection_not_found" });
      res.json({ ok: true, inspection: safeInspection(row) });
    } catch (error) { sendError(res, error); }
  });

  privateRouter.get("/file/:fileId", async (req, res) => {
    try {
      await ensureSchema();
      const fileId = cleanText(req.params.fileId, 200);
      if (!/^[A-Za-z0-9_-]{10,}$/.test(fileId)) return res.status(400).json({ ok: false, error: "invalid_file_id" });
      const matching = await db().query(`select id from ${T} where status <> 'revoked' and attachments @> $1::jsonb limit 1`, [JSON.stringify([{ fileId }])]);
      if (!matching.rowCount) return res.status(404).json({ ok: false, error: "inspection_file_not_found" });
      const result = await driveScript.post("crm.readLeadFile", { fileId }, 30000);
      const bytes = Buffer.from(String(result.base64 || ""), "base64");
      if (!bytes.length) return res.status(502).json({ ok: false, error: "empty_drive_file" });
      const fileName = cleanText(result.fileName || "evidencia", 180).replace(/[\r\n\\"]/g, "_");
      res.setHeader("Content-Type", String(result.mimeType || "application/octet-stream"));
      res.setHeader("Content-Disposition", `${String(req.query.download || "") === "1" ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(fileName)}`);
      res.setHeader("Cache-Control", "private, no-store");
      res.send(bytes);
    } catch (error) { sendError(res, error); }
  });

  return { publicRouter, privateRouter, ensureSchema };
}

module.exports = {
  createRouters, ensureSchema, REQUIRED_PHOTO_FIELDS, CHECKLIST_ITEMS, TEMPLATE_LABELS,
  isUnsupportedDriveAction, legacyInspectionFolderName, createInspectionDriveFolder, uploadInspectionEvidence,
};
