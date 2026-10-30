"use strict";

const express = require("express");
const crypto = require("crypto");
const { db, transaction, DB_SCHEMA } = require("../core/database");

function clean(value, max = 160) {
  return String(value == null ? "" : value).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}
function projectName(project = {}) {
  return clean(project.name || project.clientName || project.client || project.title || project.code || project.id || "Projeto", 180);
}
function publicUser(user = {}) {
  return { id: String(user.id || ""), name: clean(user.name || user.username || "Usuário", 120), username: clean(user.username || "", 80), role: clean(user.role || "usuario", 50), sectors: Array.isArray(user.sectors) ? user.sectors : [] };
}
function stripPrivate(value, access = {}) {
  if (Array.isArray(value)) return value.map((entry) => stripPrivate(entry, access));
  if (!value || typeof value !== "object") return value;
  const out = {};
  const financeKeys = /finance|invest|cost|custo|expense|despesa|receiv|payable|pagamento|payment|parcela|installment|bank|banco|invoice|nota.?fiscal|revenue|receita|margin|margem|profit|lucro|discount|desconto|comiss|valor|pre[cç]o|amount|price|budget|or[cç]amento/i;
  const stockKeys = /stock|estoque|inventory|averagecost|unitcost|materialcost/i;
  for (const [key, entry] of Object.entries(value)) {
    const normalized = key.toLowerCase();
    if (normalized.includes("password") || normalized === "salt" || normalized.includes("token") || normalized.includes("base64") || normalized.includes("dataurl") || normalized.includes("binary")) continue;
    if (!access.finance && financeKeys.test(normalized)) continue;
    if (!access.stock && stockKeys.test(normalized)) continue;
    out[key] = stripPrivate(entry, access);
  }
  return out;
}
function responseNotification(row) {
  return { id: row.id, title: row.title, message: row.message, sector: row.sector, eventType: row.event_type, entityType: row.entity_type, entityId: row.entity_id, projectId: row.project_id, projectName: row.project_name, targetView: row.target_view, details: row.details || {}, actorId: row.actor_id, actorName: row.actor_name, createdAt: row.created_at, readAt: row.read_at, read: Boolean(row.read_at) };
}
function responseMessage(row) {
  return { id: row.id, conversationId: row.conversation_id, senderId: row.sender_id, senderName: row.sender_name, body: row.body, sharedProjectId: row.shared_project_id || "", sharedProjectName: row.shared_project_name || "", sharedProject: row.shared_project || null, createdAt: row.created_at, editedAt: row.edited_at };
}
function asyncRoute(fn) { return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next); }

function createCollaborationRouter({ store, auth }) {
  const router = express.Router();

  async function usersFor(_req) {
    // Lê o cadastro global para que a lista de participantes não dependa dos
    // dados de tela/sincronização carregados no navegador. O resultado abaixo
    // contém somente campos públicos; hashes e segredos nunca são retornados.
    const result = await db().query(`select data from ${DB_SCHEMA}.app_state_fields where field='users' limit 1`);
    const users = Array.isArray(result.rows[0]?.data) ? result.rows[0].data : [];
    return users
      .filter((user) => user && user.id != null && user.active !== false && user.active !== 0 && String(user.active).trim().toLowerCase() !== "false" && String(user.active).trim() !== "0")
      .map((user) => ({
        id: String(user.id),
        name: clean(user.name || user.username || "Usuário", 120),
        username: clean(user.username || "", 80),
        role: clean(user.role || "usuario", 50),
        sectors: Array.isArray(user.sectors) ? user.sectors.filter((sector) => typeof sector === "string") : [],
        active: true,
      }));
  }
  async function memberCheck(conversationId, userId, client = db()) {
    const result = await client.query(`select 1 from ${DB_SCHEMA}.chat_conversation_members where conversation_id=$1 and user_id=$2 limit 1`, [conversationId, userId]);
    return result.rowCount > 0;
  }
  async function shareableProject(req, projectId, participantProfiles = []) {
    const actorId = String(req.auth?.sub || "");
    const actorRole = String(req.auth?.role || "");
    const fields = ["projects", "projectSectorStatuses", "installations", "protocols", "protocolHistory"];
    const activeUsers = await usersFor(req);
    const currentProfile = activeUsers.find((user) => String(user.id) === actorId) || req.auth;
    const profiles = [currentProfile, ...participantProfiles];
    const mayFinance = profiles.every((profile) => auth.canScope(profile, "financeiro"));
    const mayStock = profiles.every((profile) => auth.canScope(profile, "estoque"));
    const mayProjectMaterials = profiles.every((profile) => auth.canScope(profile, "projetos") || auth.canScope(profile, "estoque"));
    const mayTechnicalInspections = profiles.every((profile) => auth.canScope(profile, "projetos"));
    const access = { finance: mayFinance, stock: mayStock };
    if (mayFinance) fields.push("transactions", "bankMovements", "invoices");
    if (mayProjectMaterials) fields.push("materialRequests", "projectMaterialChecklists");
    if (mayStock) fields.push("stockMovements");
    const state = await store.getStateForActor(fields, actorId, false, db(), actorRole);
    const projects = Array.isArray(state.projects) ? state.projects : [];
    const project = projects.find((item) => String(item?.id || "") === projectId);
    if (!project) {
      const error = new Error("project_not_found"); error.statusCode = 404; error.code = "project_not_found"; throw error;
    }
    const projectInstallations = (state.installations || []).filter((item) => String(item?.projectId || "") === projectId);
    const projectProtocols = (state.protocols || []).filter((item) => String(item?.projectId || "") === projectId);
    const protocolIds = new Set(projectProtocols.map((item) => String(item?.id || "")));
    const snapshot = {
      project: stripPrivate(project, access),
      projectSectorStatuses: stripPrivate((state.projectSectorStatuses || []).filter((item) => String(item?.projectId || "") === projectId), access),
      installations: stripPrivate(projectInstallations, access),
      protocols: stripPrivate(projectProtocols, access),
      protocolHistory: stripPrivate((state.protocolHistory || []).filter((item) => protocolIds.has(String(item?.protocolId || ""))), access),
      ...(mayProjectMaterials ? { materialRequests: stripPrivate((state.materialRequests || []).filter((item) => String(item?.projectId || "") === projectId), access) } : {}),
    };
    // Inspeções técnicas e evidências ficam em tabela própria; inclua o histórico
    // quando essa tabela já tiver sido inicializada, sem quebrar projetos antigos.
    const inspectionsTable = mayTechnicalInspections
      ? await db().query(`select to_regclass($1) as table_name`, [`${DB_SCHEMA}.technical_inspections`])
      : { rows: [] };
    if (inspectionsTable.rows[0]?.table_name) {
      const inspections = await db().query(`
        select id,template,status,form_data,attachments,created_by_name,created_at,updated_at,last_saved_at,submitted_at
        from ${DB_SCHEMA}.technical_inspections
        where project_id=$1 and status <> 'revoked'
        order by created_at desc limit 40
      `, [projectId]);
      snapshot.technicalInspections = inspections.rows.map((row) => ({
        id: row.id, template: row.template, status: row.status, data: stripPrivate(row.form_data || {}, access),
        attachments: (Array.isArray(row.attachments) ? row.attachments : []).map((file) => ({
          id: file.id, fileId: file.fileId, fieldKey: file.fieldKey, fileName: file.fileName, mimeType: file.mimeType, size: file.size, createdAt: file.createdAt,
        })),
        createdBy: row.created_by_name, createdAt: row.created_at, updatedAt: row.updated_at, lastSavedAt: row.last_saved_at, submittedAt: row.submitted_at,
      }));
    }
    if (mayFinance) {
      snapshot.transactions = stripPrivate((state.transactions || []).filter((item) => String(item?.projectId || "") === projectId || (Array.isArray(item?.allocations) && item.allocations.some((allocation) => String(allocation?.projectId || "") === projectId))), access);
      snapshot.invoices = stripPrivate((state.invoices || []).filter((item) => String(item?.projectId || "") === projectId), access);
      snapshot.bankMovements = stripPrivate((state.bankMovements || []).filter((item) => String(item?.projectId || "") === projectId), access);
    }
    if (mayStock) {
      snapshot.stockMovements = stripPrivate((state.stockMovements || []).filter((item) => String(item?.projectId || "") === projectId), access);
    }
    if (mayProjectMaterials) {
      snapshot.projectMaterialChecklists = stripPrivate((state.projectMaterialChecklists || []).filter((item) => String(item?.projectId || "") === projectId), access);
    }
    const packed = JSON.stringify(snapshot);
    if (packed.length > 1_500_000) {
      snapshot.protocolHistory = snapshot.protocolHistory.slice(-50);
      snapshot.stockMovements = (snapshot.stockMovements || []).slice(-100);
      snapshot.transactions = (snapshot.transactions || []).slice(-100);
      snapshot.bankMovements = (snapshot.bankMovements || []).slice(-100);
    }
    return { id: projectId, name: projectName(project), snapshot };
  }

  router.get("/summary", asyncRoute(async (req, res) => {
    const userId = String(req.auth.sub);
    const [notifications, conversations] = await Promise.all([
      db().query(`select count(*)::int as count from ${DB_SCHEMA}.app_notifications where recipient_id=$1 and actor_id is distinct from recipient_id and read_at is null`, [userId]),
      db().query(`select count(*)::int as count from ${DB_SCHEMA}.chat_conversation_members m where m.user_id=$1 and exists (select 1 from ${DB_SCHEMA}.chat_messages msg where msg.conversation_id=m.conversation_id and msg.sender_id<>$1 and msg.created_at>m.last_read_at and msg.deleted_at is null)`, [userId]),
    ]);
    res.json({ ok: true, unreadNotifications: Number(notifications.rows[0]?.count || 0), unreadConversations: Number(conversations.rows[0]?.count || 0) });
  }));

  router.get("/notifications", asyncRoute(async (req, res) => {
    const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 100));
    const unreadOnly = String(req.query.unread || "") === "1";
    const params = [String(req.auth.sub)];
    let where = "recipient_id=$1 and actor_id is distinct from recipient_id";
    if (unreadOnly) where += " and read_at is null";
    params.push(limit);
    const result = await db().query(`select * from ${DB_SCHEMA}.app_notifications where ${where} order by created_at desc limit $2`, params);
    res.json({ ok: true, notifications: result.rows.map(responseNotification) });
  }));

  router.post("/notifications/read-all", asyncRoute(async (req, res) => {
    const result = await db().query(`update ${DB_SCHEMA}.app_notifications set read_at=now() where recipient_id=$1 and actor_id is distinct from recipient_id and read_at is null`, [String(req.auth.sub)]);
    res.json({ ok: true, updated: result.rowCount });
  }));

  router.post("/notifications/:id/read", asyncRoute(async (req, res) => {
    const result = await db().query(`update ${DB_SCHEMA}.app_notifications set read_at=coalesce(read_at,now()) where id=$1 and recipient_id=$2 and actor_id is distinct from recipient_id returning id,read_at`, [clean(req.params.id, 100), String(req.auth.sub)]);
    if (!result.rowCount) return res.status(404).json({ ok: false, error: "notification_not_found" });
    res.json({ ok: true, id: result.rows[0].id, readAt: result.rows[0].read_at });
  }));

  router.get("/people", asyncRoute(async (req, res) => {
    const current = String(req.auth.sub);
    const users = await usersFor(req);
    res.json({ ok: true, users: users.filter((user) => String(user.id) !== current).map(publicUser).sort((a, b) => a.name.localeCompare(b.name, "pt-BR")) });
  }));

  router.get("/projects", asyncRoute(async (req, res) => {
    const state = await store.getStateForActor(["projects"], String(req.auth.sub), false, db(), String(req.auth.role || ""));
    const projects = (Array.isArray(state.projects) ? state.projects : []).map((item) => ({ id: String(item.id || ""), name: projectName(item), code: clean(item.code || item.projectCode || "", 90), client: clean(item.clientName || item.client || item.name || "", 140), status: clean(item.status || item.stage || "", 70) })).filter((item) => item.id);
    projects.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
    res.json({ ok: true, projects });
  }));

  router.get("/conversations", asyncRoute(async (req, res) => {
    const userId = String(req.auth.sub);
    const result = await db().query(`
      select c.id,c.type,c.title,c.project_id,c.project_name,c.created_by,c.created_at,c.updated_at,
        coalesce(unread.count,0)::int as unread_count,
        last_message.id as last_message_id,last_message.body as last_message_body,
        last_message.sender_name as last_message_sender,last_message.created_at as last_message_at,
        coalesce(members.items,'[]'::jsonb) as members
      from ${DB_SCHEMA}.chat_conversations c
      join ${DB_SCHEMA}.chat_conversation_members mine on mine.conversation_id=c.id and mine.user_id=$1
      left join lateral (
        select count(*) as count from ${DB_SCHEMA}.chat_messages m
        where m.conversation_id=c.id and m.sender_id<>$1 and m.created_at>mine.last_read_at and m.deleted_at is null
      ) unread on true
      left join lateral (
        select m.id,m.body,m.sender_name,m.created_at from ${DB_SCHEMA}.chat_messages m
        where m.conversation_id=c.id and m.deleted_at is null order by m.created_at desc limit 1
      ) last_message on true
      left join lateral (
        select jsonb_agg(jsonb_build_object('id',cm.user_id,'name',cm.user_name) order by cm.user_name) as items
        from ${DB_SCHEMA}.chat_conversation_members cm where cm.conversation_id=c.id
      ) members on true
      order by coalesce(last_message.created_at,c.updated_at) desc
      limit 200
    `, [userId]);
    const conversations = result.rows.map((row) => ({
      id: row.id, type: row.type, title: row.title, projectId: row.project_id, projectName: row.project_name,
      createdBy: row.created_by, createdAt: row.created_at, updatedAt: row.updated_at,
      unreadCount: Number(row.unread_count || 0),
      lastMessage: row.last_message_id ? { id: row.last_message_id, body: row.last_message_body, senderName: row.last_message_sender, createdAt: row.last_message_at } : null,
      members: row.members || [],
    }));
    res.json({ ok: true, conversations });
  }));

  router.post("/conversations", asyncRoute(async (req, res) => {
    const creatorId = String(req.auth.sub);
    const users = await usersFor(req);
    const userById = new Map(users.map((user) => [String(user.id), user]));
    const requestedIds = [...new Set((Array.isArray(req.body?.participantIds) ? req.body.participantIds : []).map((id) => clean(id, 100)).filter((id) => id && id !== creatorId))];
    if (!requestedIds.length) return res.status(400).json({ ok: false, error: "participants_required" });
    const missing = requestedIds.filter((id) => !userById.has(id));
    if (missing.length) return res.status(400).json({ ok: false, error: "invalid_participant" });
    const projectId = clean(req.body?.projectId || "", 100);
    let project = null;
    if (projectId) {
      const projectState = await store.getStateForActor(["projects"], creatorId, false, db(), String(req.auth.role || ""));
      project = (projectState.projects || []).find((item) => String(item?.id || "") === projectId);
      if (!project) return res.status(404).json({ ok: false, error: "project_not_found" });
    }
    const allIds = [creatorId, ...requestedIds].sort();
    if (!projectId && requestedIds.length === 1) {
      const existing = await db().query(`
        select c.id from ${DB_SCHEMA}.chat_conversations c
        where c.type='direct'
          and (select count(*) from ${DB_SCHEMA}.chat_conversation_members m where m.conversation_id=c.id)=2
          and exists(select 1 from ${DB_SCHEMA}.chat_conversation_members m where m.conversation_id=c.id and m.user_id=$1)
          and exists(select 1 from ${DB_SCHEMA}.chat_conversation_members m where m.conversation_id=c.id and m.user_id=$2)
        limit 1
      `, [creatorId, requestedIds[0]]);
      if (existing.rowCount) return res.json({ ok: true, conversationId: existing.rows[0].id, reused: true });
    }
    const conversationId = crypto.randomUUID();
    const title = clean(req.body?.title || (project ? projectName(project) : requestedIds.length === 1 ? (userById.get(requestedIds[0])?.name || "Conversa") : "Conversa em grupo"), 180);
    const type = project ? "project" : requestedIds.length === 1 ? "direct" : "group";
    await transaction(async (client) => {
      await client.query(`insert into ${DB_SCHEMA}.chat_conversations(id,type,title,project_id,project_name,created_by,created_at,updated_at) values($1,$2,$3,$4,$5,$6,now(),now())`, [conversationId, type, title, projectId, project ? projectName(project) : "", creatorId]);
      for (const userId of allIds) {
        const user = userId === creatorId ? req.auth : userById.get(userId);
        await client.query(`insert into ${DB_SCHEMA}.chat_conversation_members(conversation_id,user_id,user_name,joined_at,last_read_at) values($1,$2,$3,now(),now())`, [conversationId, userId, clean(user?.name || user?.username || "Usuário", 120)]);
      }
    });
    res.status(201).json({ ok: true, conversationId, reused: false });
  }));

  router.get("/conversations/:id/messages", asyncRoute(async (req, res) => {
    const conversationId = clean(req.params.id, 100);
    const userId = String(req.auth.sub);
    if (!await memberCheck(conversationId, userId)) return res.status(404).json({ ok: false, error: "conversation_not_found" });
    const messages = await transaction(async (client) => {
      const readClock = await client.query(`select now() as read_at`);
      const readAt = readClock.rows[0].read_at;
      const result = await client.query(`select * from ${DB_SCHEMA}.chat_messages where conversation_id=$1 and deleted_at is null and created_at <= $2 order by created_at desc limit 100`, [conversationId, readAt]);
      await client.query(`update ${DB_SCHEMA}.chat_conversation_members set last_read_at=$3 where conversation_id=$1 and user_id=$2`, [conversationId, userId, readAt]);
      return result.rows.reverse().map(responseMessage);
    });
    res.json({ ok: true, messages });
  }));

  router.post("/conversations/:id/messages", asyncRoute(async (req, res) => {
    const conversationId = clean(req.params.id, 100);
    const senderId = String(req.auth.sub);
    if (!await memberCheck(conversationId, senderId)) return res.status(404).json({ ok: false, error: "conversation_not_found" });
    const body = clean(req.body?.body || "", 8000);
    const shareProjectId = clean(req.body?.shareProjectId || "", 100);
    if (!body && !shareProjectId) return res.status(400).json({ ok: false, error: "message_required" });
    let shared = null;
    if (shareProjectId) {
      const memberRows = await db().query(`select user_id from ${DB_SCHEMA}.chat_conversation_members where conversation_id=$1`, [conversationId]);
      const profiles = await usersFor(req);
      const byId = new Map(profiles.map((user) => [String(user.id), user]));
      const participantProfiles = memberRows.rows
        .filter((row) => String(row.user_id) !== senderId)
        .map((row) => byId.get(String(row.user_id)) || { role: "usuario", sectors: [] });
      shared = await shareableProject(req, shareProjectId, participantProfiles);
    }
    const messageId = crypto.randomUUID();
    const senderName = clean(req.auth.name || req.auth.username || "Usuário", 120);
    const result = await transaction(async (client) => {
      const member = await client.query(`select 1 from ${DB_SCHEMA}.chat_conversation_members where conversation_id=$1 and user_id=$2 for update`, [conversationId, senderId]);
      if (!member.rowCount) { const error = new Error("conversation_not_found"); error.statusCode = 404; throw error; }
      const inserted = await client.query(`
        insert into ${DB_SCHEMA}.chat_messages(id,conversation_id,sender_id,sender_name,body,shared_project_id,shared_project_name,shared_project,created_at)
        values($1,$2,$3,$4,$5,$6,$7,$8::jsonb,now()) returning *
      `, [messageId, conversationId, senderId, senderName, body, shared?.id || "", shared?.name || "", shared ? JSON.stringify(shared.snapshot) : null]);
      await client.query(`update ${DB_SCHEMA}.chat_conversations set updated_at=now() where id=$1`, [conversationId]);
      await client.query(`update ${DB_SCHEMA}.chat_conversation_members set last_read_at=now() where conversation_id=$1 and user_id=$2`, [conversationId, senderId]);
      const members = await client.query(`select user_id,user_name from ${DB_SCHEMA}.chat_conversation_members where conversation_id=$1 and user_id<>$2`, [conversationId, senderId]);
      for (const memberRow of members.rows) {
        await client.query(`
          insert into ${DB_SCHEMA}.app_notifications(id,event_key,recipient_id,actor_id,actor_name,title,message,sector,event_type,entity_type,entity_id,project_id,project_name,target_view,details,created_at)
          values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,now())
          on conflict(event_key,recipient_id) do nothing
        `, [crypto.randomUUID(), `chat:${messageId}`, String(memberRow.user_id), senderId, senderName, "Nova mensagem", `${senderName} enviou uma mensagem${shared ? ` sobre ${shared.name}` : ""}.`, "Conversas", "message", "chat_messages", messageId, shared?.id || "", shared?.name || "", "conversas", JSON.stringify({ conversationId }),]);
      }
      return inserted.rows[0];
    });
    res.status(201).json({ ok: true, message: responseMessage(result) });
  }));

  return router;
}

module.exports = { createCollaborationRouter };
