"use strict";

const crypto = require("crypto");
const { DB_SCHEMA } = require("../core/database");

const FIELD_META = Object.freeze({
  projects: { sector: "Projetos", entity: "Projeto", view: "projetos", eventType: "project" },
  projectSectorStatuses: { sector: "Setores do projeto", entity: "Status do projeto", view: "visualizacaoprojeto", eventType: "status" },
  installations: { sector: "Instalações", entity: "Instalação", view: "instalacoes", eventType: "date" },
  installationWorkers: { sector: "Instalações", entity: "Equipe de instalação", view: "instalacoes", eventType: "update" },
  protocols: { sector: "Protocolos", entity: "Protocolo", view: "protocolos", eventType: "update" },
  protocolHistory: { sector: "Protocolos", entity: "Movimentação de protocolo", view: "protocolos", eventType: "update" },
  materialRequests: { sector: "Estoque", entity: "Solicitação de material", view: "estoque", eventType: "update" },
  stockMovements: { sector: "Estoque", entity: "Movimentação de estoque", view: "estoque", eventType: "update" },
  stockItems: { sector: "Estoque", entity: "Item de estoque", view: "estoque", eventType: "update" },
  stockLocations: { sector: "Estoque", entity: "Local de estoque", view: "estoque", eventType: "update" },
  transactions: { sector: "Financeiro", entity: "Lançamento financeiro", view: "financeirogeral", eventType: "update" },
  costCenters: { sector: "Financeiro", entity: "Centro de custo", view: "financeirogeral", eventType: "update" },
  bankAccounts: { sector: "Financeiro", entity: "Conta bancária", view: "banco", eventType: "update" },
  bankMovements: { sector: "Financeiro", entity: "Movimentação bancária", view: "banco", eventType: "update" },
  invoices: { sector: "Financeiro", entity: "Nota fiscal", view: "notasfiscais", eventType: "update" },
  sales: { sector: "Vendas", entity: "Venda", view: "vendas", eventType: "update" },
  people: { sector: "Cadastros", entity: "Cadastro", view: "pessoas", eventType: "update" },
  opportunities: { sector: "Comercial", entity: "Oportunidade", view: "crm", eventType: "status" },
  projectMaterialChecklists: { sector: "Estoque", entity: "Checklist de materiais", view: "estoque", eventType: "update" },
  technicalInspections: { sector: "Instalações", entity: "Inspeção técnica", view: "instalacoes", eventType: "update" },
  crmUnits: { sector: "Comercial", entity: "Unidade comercial", view: "crm", eventType: "update" },
  crmPipelines: { sector: "Comercial", entity: "Pipeline comercial", view: "crm", eventType: "update" },
  opportunityStages: { sector: "Comercial", entity: "Etapa comercial", view: "crm", eventType: "update" },
  opportunityHistory: { sector: "Comercial", entity: "Histórico comercial", view: "crm", eventType: "update" },
  interactions: { sector: "Comercial", entity: "Interação comercial", view: "crm", eventType: "update" },
  tasks: { sector: "Comercial", entity: "Tarefa comercial", view: "crm", eventType: "update" },
  salesRankingEntries: { sector: "Vendas", entity: "Registro de ranking", view: "rankvendas", eventType: "update" },
  salesTargets: { sector: "Vendas", entity: "Meta de vendas", view: "vendas", eventType: "update" },
  sellers: { sector: "Vendas", entity: "Vendedor", view: "vendas", eventType: "update" },
  bankApiConfigs: { sector: "Financeiro", entity: "Configuração bancária", view: "apisbancarias", eventType: "update" },
  utilityCompanies: { sector: "Protocolos", entity: "Concessionária", view: "protocolos", eventType: "update" },
  protocolActivityTypes: { sector: "Protocolos", entity: "Tipo de atividade de protocolo", view: "protocolos", eventType: "update" },
  users: { sector: "Configurações", entity: "Usuário", view: "usuarios", eventType: "update" },
  maintenance: { sector: "Configurações", entity: "Modo de manutenção", view: "dashboard", eventType: "update" },
  proposalPricingConfig: { sector: "Comercial", entity: "Configuração de propostas", view: "configpropostas", eventType: "update" },
});

const FIELD_LABELS = Object.freeze({
  name: "Nome", client: "Cliente", clientName: "Cliente", status: "Status", stage: "Etapa",
  stageId: "Etapa", expectedDate: "Data prevista", actualDate: "Data realizada", date: "Data",
  scheduledDate: "Data agendada", scheduledDates: "Datas agendadas", installationDate: "Data de instalação", startDate: "Início",
  endDate: "Término", notes: "Observações", scheduleObservations: "Observações do agendamento", scheduleCertainty: "Confirmação do agendamento", description: "Descrição",
  team: "Equipe", teamType: "Tipo de equipe", serviceType: "Tipo de serviço", proposalReference: "Proposta",
  quantity: "Quantidade", amount: "Valor", businessUnit: "Empresa", sector: "Setor",
  active: "Ativo", role: "Perfil", username: "Usuário", template: "Modelo de inspeção",
  inspectionDate: "Data da inspeção", responsible: "Responsável técnico", dueDate: "Prazo",
  priority: "Prioridade", pipelineId: "Pipeline", source: "Origem", period: "Período",
});
const TRACKED_KEYS = Object.keys(FIELD_LABELS);
const MAX_FIELD_CHANGES = 4;
const FINANCE_RESTRICTED_FIELDS = new Set(["transactions", "costCenters", "bankAccounts", "bankMovements", "invoices", "bankApiConfigs"]);
const CRM_RESTRICTED_FIELDS = new Set(["crmUnits", "crmPipelines", "opportunityStages", "opportunities", "opportunityHistory", "interactions", "tasks"]);
const SALES_RESTRICTED_FIELDS = new Set(["sales", "salesRankingEntries", "salesTargets", "sellers"]);
const STOCK_RESTRICTED_FIELDS = new Set(["materialRequests", "stockMovements", "stockItems", "stockLocations", "projectMaterialChecklists"]);
const ADMIN_RESTRICTED_FIELDS = new Set(["users", "maintenance", "proposalPricingConfig"]);
const FINANCE_DETAIL_KEYS = /finance|invest|cost|custo|expense|despesa|receiv|payable|pagamento|payment|parcela|installment|bank|banco|invoice|nota.?fiscal|revenue|receita|margin|margem|profit|lucro|discount|desconto|comiss|valor|pre[cç]o|amount|price|budget|or[cç]amento/i;
function recipientCanSeeFinance(user = {}) {
  return String(user.role || "") === "administrador" || (Array.isArray(user.sectors) && user.sectors.some((sector) => ["financeiro", "diretoria"].includes(String(sector))));
}
function recipientHasSector(user = {}, sectors = []) {
  return String(user.role || "") === "administrador" || (Array.isArray(user.sectors) && user.sectors.some((sector) => sectors.includes(String(sector))));
}
function recipientCanSeeCRM(user = {}) { return recipientHasSector(user, ["comercial", "vendas", "diretoria"]); }
function recipientCanSeeSales(user = {}) { return recipientHasSector(user, ["comercial", "vendas", "diretoria"]); }
function recipientCanSeeStock(user = {}) { return recipientHasSector(user, ["estoque", "projetos", "engenharia", "diretoria"]); }
function recipientCanSeeProjects(user = {}) { return recipientHasSector(user, ["projetos", "engenharia", "instaladores", "diretoria"]); }
function recipientCanSeeProtocols(user = {}) { return recipientHasSector(user, ["protocolos", "projetos", "engenharia", "diretoria"]); }
function recipientCanManageUsers(user = {}) { return String(user.role || "") === "administrador"; }

function text(value, max = 180) {
  if (value == null) return "";
  if (typeof value === "object") return "";
  return String(value).replace(/\s+/g, " ").trim().slice(0, max);
}
function recordName(record = {}) {
  return text(record.name || record.clientName || record.client || record.title || record.code || record.number || record.itemName || record.description || record.templateLabel || record.template || record.id || "registro", 120);
}
function displayValue(value) {
  if (value == null || value === "") return "vazio";
  if (typeof value === "boolean") return value ? "Sim" : "Não";
  if (Array.isArray(value)) return value.map((item) => text(item, 35)).filter(Boolean).join(", ").slice(0, 90) || "vazio";
  return text(value, 90);
}
function getChangedDetails(before, after) {
  if (!before || !after || typeof before !== "object" || typeof after !== "object") return [];
  const out = [];
  for (const key of TRACKED_KEYS) {
    if (JSON.stringify(before[key] ?? null) === JSON.stringify(after[key] ?? null)) continue;
    out.push({ field: key, label: FIELD_LABELS[key], from: displayValue(before[key]), to: displayValue(after[key]) });
    if (out.length >= MAX_FIELD_CHANGES) break;
  }
  return out;
}
function projectIdFor(field, record) {
  if (!record || typeof record !== "object") return "";
  return String(field === "projects" ? (record.id || "") : (record.projectId || record.project_id || record.relatedProjectId || ""));
}
function createActivityEvent(change, index = 0) {
  const field = String(change?.field || "");
  const meta = FIELD_META[field];
  if (!meta) return null;
  const action = String(change.action || "updated");
  const before = change.before && typeof change.before === "object" ? change.before : null;
  const after = change.after && typeof change.after === "object" ? change.after : null;
  const record = after || before || {};
  const projectId = projectIdFor(field, record);
  const entityId = String(change.entityId || record.id || record.uuid || "");
  const name = recordName(record);
  let title = `${meta.entity} ${action === "created" ? "criado" : action === "deleted" ? "removido" : "atualizado"}`;
  let message = `${meta.entity}: ${name}.`;
  let eventType = meta.eventType;
  const details = getChangedDetails(before, after);
  if (field === "projects") {
    title = action === "created" ? "Novo projeto cadastrado" : action === "deleted" ? "Projeto removido" : "Projeto atualizado";
    message = `${name}${action === "created" ? " foi cadastrado" : action === "deleted" ? " foi removido" : " recebeu uma atualização"}.`;
  } else if (field === "projectSectorStatuses") {
    const sector = text(after?.sector || before?.sector || "setor", 50);
    const oldStage = text(before?.stage, 70);
    const nextStage = text(after?.stage, 70);
    title = "Status do projeto atualizado";
    message = `${name}: ${sector}${oldStage && nextStage && oldStage !== nextStage ? ` — ${oldStage} → ${nextStage}` : nextStage ? ` — ${nextStage}` : " recebeu uma atualização"}.`;
    eventType = "status";
  } else if (field === "installations") {
    const oldDates = Array.isArray(before?.scheduledDates) ? before.scheduledDates.map(String) : [before?.scheduledDate || before?.installationDate || before?.date || before?.startDate].filter(Boolean).map(String);
    const nextDates = Array.isArray(after?.scheduledDates) ? after.scheduledDates.map(String) : [after?.scheduledDate || after?.installationDate || after?.date || after?.startDate].filter(Boolean).map(String);
    const addedDates = nextDates.filter((date) => !oldDates.includes(date));
    const removedDates = oldDates.filter((date) => !nextDates.includes(date));
    const hasDateChange = addedDates.length > 0 || removedDates.length > 0 || (!before && nextDates.length > 0);
    const certaintyChanged = before && after && before.scheduleCertainty !== after.scheduleCertainty;
    const observationsChanged = before && after && before.scheduleObservations !== after.scheduleObservations;
    title = action === "created" ? "Nova instalação cadastrada" : hasDateChange ? "Data de instalação alterada" : certaintyChanged ? "Confirmação do agendamento atualizada" : "Instalação atualizada";
    const dateSummary = [addedDates.length ? `datas adicionadas: ${addedDates.join(", ")}` : "", removedDates.length ? `datas removidas: ${removedDates.join(", ")}` : ""].filter(Boolean).join("; ");
    message = `${name}${hasDateChange ? ` — ${dateSummary || `data: ${nextDates.join(", ")}`}` : certaintyChanged ? ` — agendamento ${text(after.scheduleCertainty, 40)}` : observationsChanged ? " — observações do agendamento atualizadas" : " recebeu uma atualização"}.`;
    eventType = hasDateChange ? "date" : "update";
  } else if (field === "opportunities") {
    const oldStage = text(before?.stage || before?.stageId, 70);
    const nextStage = text(after?.stage || after?.stageId, 70);
    title = "Etapa comercial atualizada";
    message = `Uma oportunidade foi movida${oldStage && nextStage ? ` de ${oldStage} para ${nextStage}` : nextStage ? ` para ${nextStage}` : ""}.`;
    eventType = "status";
  } else if (field === "materialRequests") {
    title = action === "created" ? "Nova solicitação de material" : "Solicitação de material atualizada";
    message = `${name}${after?.status ? ` — ${text(after.status, 50)}` : " recebeu uma atualização"}.`;
  } else if (field === "technicalInspections") {
    const submitted = after?.status === "submitted" && before?.status !== "submitted";
    const evidenceAdded = Boolean(change.details?.evidence);
    title = evidenceAdded ? "Nova evidência na inspeção técnica" : action === "created" ? "Nova inspeção técnica criada" : submitted ? "Inspeção técnica enviada" : "Inspeção técnica atualizada";
    message = evidenceAdded ? `${name} recebeu uma nova evidência${change.details?.fileName ? `: ${text(change.details.fileName, 100)}` : ""}.` : `${name}${submitted ? " foi enviada para revisão" : action === "created" ? " foi criada" : " recebeu uma atualização"}.`;
    eventType = submitted ? "status" : "update";
  } else if (field === "stockMovements") {
    const movement = text(after?.type || before?.type || "movimentação", 40);
    title = `Estoque: ${movement === "saida" ? "saída" : movement === "entrada" ? "entrada" : movement}`;
    message = `${name}${after?.quantity != null ? ` — quantidade ${text(after.quantity, 30)}` : ""}${projectId ? " vinculada a um projeto" : ""}.`;
  } else if (details.length) {
    const first = details[0];
    message = `${name} — ${first.label}: ${first.from} → ${first.to}.`;
  }
  if (details.length && field !== "projectSectorStatuses" && field !== "installations") {
    message = `${message} ${details.map((entry) => `${entry.label}: ${entry.from} → ${entry.to}`).join("; ")}`.slice(0, 360);
  }
  return {
    eventKeySuffix: String(change.eventKeySuffix || index),
    title: title.slice(0, 140), message: message.slice(0, 420),
    sector: meta.sector, eventType, entityType: field, entityId, projectId,
    projectName: field === "projects" ? name : text(change.projectName || "", 120),
    targetView: meta.view,
    details: { action, changed: details, ...(change.details && typeof change.details === "object" ? change.details : {}) },
  };
}

async function insertNotifications(client, { mutationId = "", actor = {}, events = [] } = {}) {
  const normalized = (Array.isArray(events) ? events : []).map(createActivityEvent).filter(Boolean);
  if (!normalized.length) return 0;
  const usersResult = await client.query(`select data from ${DB_SCHEMA}.app_state_fields where field='users' limit 1`);
  const users = Array.isArray(usersResult.rows[0]?.data) ? usersResult.rows[0].data : [];
  const actorId = String(actor.actorId || "");
  const recipients = users.filter((user) => user && user.id != null && user.active !== false && String(user.id) !== actorId);
  if (!recipients.length) return 0;
  const actorName = text(actor.actorName || actor.actorUsername || "Usuário", 120);
  const projectIds = [...new Set(normalized.map((event) => event.projectId).filter(Boolean))];
  let projects = [];
  if (projectIds.length) {
    const projectRows = await client.query(`select data from ${DB_SCHEMA}.app_state_fields where field='projects' limit 1`);
    projects = Array.isArray(projectRows.rows[0]?.data) ? projectRows.rows[0].data : [];
  }
  let inserted = 0;
  const linhas = [];
  for (const event of normalized) {
    const eventKey = `${String(mutationId || crypto.randomUUID())}:${event.eventKeySuffix}`;
    let projectName = event.projectName;
    if (!projectName && event.projectId) {
      const project = projects.find((item) => String(item?.id || "") === event.projectId);
      projectName = project ? recordName(project) : "";
    }
    // Status por setor precisa identificar o projeto pelo nome, não pelo ID interno.
    if (projectName && event.entityType === "projectSectorStatuses") {
      const separator = event.message.indexOf(": ");
      event.message = separator >= 0 ? `${projectName}${event.message.slice(separator)}` : `${projectName}: ${event.message}`;
    } else if (projectName && event.entityType !== "projects" && !event.message.includes(projectName)) {
      event.message = `${projectName} — ${event.message}`;
    }
    for (const recipient of recipients) {
      const changedDetails = Array.isArray(event.details?.changed) ? event.details.changed : [];
      const financialDetailChanged = changedDetails.some((entry) => FINANCE_DETAIL_KEYS.test(String(entry?.field || "")));
      const financeRestricted = FINANCE_RESTRICTED_FIELDS.has(event.entityType) || financialDetailChanged;
      const hideFinancialDetails = financeRestricted && !recipientCanSeeFinance(recipient);
      const hideCrmDetails = CRM_RESTRICTED_FIELDS.has(event.entityType) && !recipientCanSeeCRM(recipient);
      const hideSalesDetails = SALES_RESTRICTED_FIELDS.has(event.entityType) && !recipientCanSeeSales(recipient);
      const hideStockDetails = STOCK_RESTRICTED_FIELDS.has(event.entityType) && !recipientCanSeeStock(recipient);
      const hideInspectionDetails = event.entityType === "technicalInspections" && !recipientCanSeeProjects(recipient);
      const hideAdminDetails = ADMIN_RESTRICTED_FIELDS.has(event.entityType) && !recipientCanManageUsers(recipient);
      const hideProposalConfig = event.entityType === "proposalPricingConfig" && !recipientCanManageUsers(recipient);
      const hideDetails = hideFinancialDetails || hideCrmDetails || hideSalesDetails || hideStockDetails || hideInspectionDetails || hideAdminDetails || hideProposalConfig;
      let notificationTitle = event.title;
      let notificationMessage = event.message;
      if (hideFinancialDetails) {
        notificationTitle = event.entityType === "projects" ? "Projeto atualizado" : "Atualização no financeiro";
        notificationMessage = `${projectName ? `Projeto ${projectName}: ` : ""}Uma atualização financeira foi registrada.`;
      } else if (hideCrmDetails) {
        notificationTitle = "Atualização no CRM";
        notificationMessage = "Uma atualização do setor comercial foi registrada.";
      } else if (hideSalesDetails) {
        notificationTitle = "Atualização em vendas";
        notificationMessage = "Uma atualização do setor de vendas foi registrada.";
      } else if (hideStockDetails) {
        notificationTitle = "Atualização no estoque";
        notificationMessage = `${projectName ? `Projeto ${projectName}: ` : ""}Uma movimentação ou atualização de estoque foi registrada.`;
      } else if (hideInspectionDetails) {
        notificationTitle = "Atualização em projeto";
        notificationMessage = `${projectName ? `Projeto ${projectName}: ` : ""}Uma inspeção técnica foi atualizada.`;
      } else if (hideAdminDetails || hideProposalConfig) {
        notificationTitle = "Atualização administrativa";
        notificationMessage = "Uma alteração em usuários ou configurações do sistema foi registrada.";
      }
      const notificationDetails = hideDetails ? { action: event.details?.action || "updated", restricted: true } : (event.details || {});
      let targetView = hideDetails ? (event.projectId ? "visualizacaoprojeto" : "") : event.targetView;
      if (event.projectId && !hideDetails) {
        if (["projetos", "instalacoes"].includes(targetView) && !recipientCanSeeProjects(recipient)) targetView = "visualizacaoprojeto";
        if (targetView === "estoque" && !recipientCanSeeStock(recipient)) targetView = "visualizacaoprojeto";
        if (targetView === "protocolos" && !recipientCanSeeProtocols(recipient)) targetView = "visualizacaoprojeto";
      }
      linhas.push([crypto.randomUUID(), eventKey, String(recipient.id), actorId, actorName, notificationTitle, notificationMessage, event.sector, event.eventType, event.entityType, event.entityId, event.projectId, projectName || "", targetView, JSON.stringify(notificationDetails)]);
    }
  }
  // Um INSERT em lote (era 1 por destinatario dentro da trava global de
  // escrita: 19 inserts por evento com 20 usuarios).
  // Fatias de 400 linhas: o Postgres limita 65.535 parametros por query.
  for (let inicio = 0; inicio < linhas.length; inicio += 400) {
    const fatia = linhas.slice(inicio, inicio + 400);
    const cols = 15;
    const valores = fatia.map((_, i) =>
      `(${Array.from({ length: cols }, (_, j) => `$${i * cols + j + 1}${j === 14 ? "::jsonb" : ""}`).join(",")},now())`).join(",");
    const result = await client.query(`
      insert into ${DB_SCHEMA}.app_notifications
        (id,event_key,recipient_id,actor_id,actor_name,title,message,sector,event_type,entity_type,entity_id,project_id,project_name,target_view,details,created_at)
      values ${valores}
      on conflict(event_key,recipient_id) do nothing
    `, fatia.flat());
    inserted += result.rowCount;
  }
  if (inserted) {
    await client.query("select pg_notify('lumeris_notifications_changed',$1)", [JSON.stringify({ type: "notifications:changed", actorId, mutationId: String(mutationId || ""), inserted })]);
  }
  return inserted;
}

function diffActivityChanges(field, before, after) {
  if (!FIELD_META[field]) return [];
  if (!Array.isArray(before) || !Array.isArray(after)) {
    return JSON.stringify(before ?? null) === JSON.stringify(after ?? null) ? [] : [{ field, action: "updated", before: before || null, after: after || null, eventKeySuffix: `${field}:replace` }];
  }
  const keyOf = (item, index) => String(item?.id ?? item?.uuid ?? item?.code ?? `@${index}`);
  const oldMap = new Map(before.map((item, index) => [keyOf(item, index), item]));
  const newMap = new Map(after.map((item, index) => [keyOf(item, index), item]));
  const changes = [];
  for (const [id, item] of newMap) {
    const old = oldMap.get(id);
    if (JSON.stringify(old ?? null) === JSON.stringify(item ?? null)) continue;
    changes.push({ field, action: old ? "updated" : "created", before: old || null, after: item, entityId: id, eventKeySuffix: `${field}:${id}` });
  }
  for (const [id, item] of oldMap) {
    if (newMap.has(id)) continue;
    changes.push({ field, action: "deleted", before: item, after: null, entityId: id, eventKeySuffix: `${field}:${id}` });
  }
  if (changes.length > 20) {
    const count = changes.length;
    return [{ field, action: "updated", before: { name: `${count} registros` }, after: { name: `${count} registros` }, eventKeySuffix: `${field}:batch`, details: { batch: true, count } }];
  }
  return changes;
}

module.exports = { insertNotifications, diffActivityChanges, createActivityEvent, FIELD_META };
