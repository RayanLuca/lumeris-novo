"use strict";

const crypto = require("crypto");
const { Mediator } = require("../core/mediator");

function businessError(code, statusCode = 400) {
  return Object.assign(new Error(code), { code, statusCode });
}

function ensurePositiveMoney(value, code) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) throw businessError(code);
  return number;
}

function ensureSalePayload(payload = {}) {
  const rows = Array.isArray(payload.sales) ? payload.sales : [];
  const saleId = String(payload.saleId || rows[0]?.id || "");
  const sale = rows.find((row) => String(row?.id || "") === saleId) || rows[0];
  if (!sale || !saleId) throw businessError("sale_required");
  if (!String(sale.personId || "").trim()) throw businessError("sale_customer_required");
  ensurePositiveMoney(sale.total, "invalid_sale_total");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(sale.saleDate || ""))) throw businessError("invalid_sale_date");

  const processId = String(sale.processId || payload.opportunity?.processId || "").trim();
  if (!processId) throw businessError("sale_process_required");

  const receivables = (Array.isArray(payload.transactions) ? payload.transactions : [])
    .filter((row) => row && row.type === "receber" && (String(row.saleId || "") === saleId || String(row.processId || "") === processId));
  if (receivables.length) {
    const total = receivables.reduce((sum, row) => sum + Number(row.amount || 0), 0);
    if (Math.abs(total - Number(sale.total || 0)) > 0.02) throw businessError("sale_receivables_total_mismatch");
  }
  return { sale, saleId, processId };
}

function createBusinessMediator({ store, auth }) {
  const mediator = new Mediator();

  mediator.register("sales.commit-flow", async (payload, context) => {
    if (!auth.canScope(context.auth, "vendas")) throw businessError("scope_forbidden", 403);
    const { sale } = ensureSalePayload(payload);

    // O fluxo multi-módulo parte de uma ação autorizada de Vendas; os módulos a
    // jusante são coordenados pelo Mediator, e não por permissões de escrita
    // arbitrária enviadas pelo navegador.
    const opportunityId = String(payload.opportunity?.id || sale.opportunityId || "");
    if (opportunityId && String(context.auth?.role || "") !== "administrador") {
      await store.getOpportunityByIdForActor(opportunityId, {
        actorId: String(context.auth?.sub || ""),
        actorRole: String(context.auth?.role || ""),
      });
    }

    return store.commitRegisteredSaleFlow(payload, {
      mutationId: String(payload.mutationId || `sale-flow-${crypto.randomUUID()}`),
      clientId: String(payload.clientId || ""),
      actorId: String(context.auth?.sub || ""),
      actorName: String(context.auth?.name || ""),
      actorUsername: String(context.auth?.username || ""),
      actorRole: String(context.auth?.role || ""),
    });
  });

  mediator.register("people.upsert", async (payload, context) => {
    const allowed = ["crm", "financeiro", "protocolo", "projetos", "lss"].some((scope) => auth.canScope(context.auth, scope));
    if (!allowed) throw businessError("scope_forbidden", 403);
    const person = payload.person || payload.value || {};
    if (!person || !String(person.name || "").trim()) throw businessError("person_name_required");
    return store.upsertSharedPerson(person, {
      mutationId: String(payload.mutationId || `person-${crypto.randomUUID()}`),
      clientId: String(payload.clientId || ""),
      actorId: String(context.auth?.sub || ""),
      actorName: String(context.auth?.name || ""),
      actorUsername: String(context.auth?.username || ""),
      actorRole: String(context.auth?.role || ""),
      baseRevision: payload.baseRevision,
      basePerson: payload.basePerson && typeof payload.basePerson === "object" ? payload.basePerson : null,
    });
  });


  const hasSector = (authRecord, allowed) => String(authRecord?.role||"")==="administrador" || allowed.some((sector)=>new Set(authRecord?.sectors||[]).has(sector));
  const statusSectorAccess = {
    vendas:["comercial","vendas","diretoria"],
    financeiro:["financeiro","diretoria"],
    instalacao:["instaladores","projetos","engenharia","diretoria"],
  };
  const statusSectorStages = {
    vendas:new Set(["pendente_envio_documentos","documentos_enviados","aguardando_status_homologacao","concluido"]),
    financeiro:new Set(["aberto","encerrado","novo","status_pagamento","pagamento_pendente","pagamento_recebido","concluido"]),
    instalacao:new Set(["aguardando_compra_kit","compra_kit_feita","aguardando_entrega_kit","entrega_kit_realizada","aguardando_instalacao","instalacao_em_andamento","instalacao_concluida","aguardando_entrega_tecnica","entrega_tecnica_realizada","concluido"]),
  };

  mediator.register("project-status.update", async (payload, context) => {
    const sector=String(payload.sector||"");
    const stage=String(payload.stage||"");
    if(!statusSectorAccess[sector] || !hasSector(context.auth,statusSectorAccess[sector])) throw businessError("scope_forbidden",403);
    if(!statusSectorStages[sector]?.has(stage)) throw businessError("invalid_project_status_stage",400);
    return store.updateProjectSectorStatus(payload,{clientId:String(payload.clientId||""),actorId:String(context.auth?.sub||""),actorName:String(context.auth?.name||""),actorUsername:String(context.auth?.username||""),actorRole:String(context.auth?.role||""),view:String(payload.view||"")});
  });

  mediator.register("materials.request", async (payload, context) => {
    if(!hasSector(context.auth,["instaladores","projetos","engenharia","diretoria"])) throw businessError("scope_forbidden",403);
    return store.createMaterialRequest(payload,{clientId:String(payload.clientId||""),actorId:String(context.auth?.sub||""),actorName:String(context.auth?.name||""),actorUsername:String(context.auth?.username||""),actorRole:String(context.auth?.role||""),view:String(payload.view||"")});
  });

  mediator.register("materials.fulfill", async (payload, context) => {
    // Atendimento é exclusivo do setor Estoque/administrador.
    if(!hasSector(context.auth,["estoque","diretoria"])) throw businessError("scope_forbidden",403);
    return store.fulfillMaterialRequest(payload,{clientId:String(payload.clientId||""),actorId:String(context.auth?.sub||""),actorName:String(context.auth?.name||""),actorUsername:String(context.auth?.username||""),actorRole:String(context.auth?.role||""),view:String(payload.view||"")});
  });

  mediator.register("crm.change-stage", async (payload, context) => {
    if (!auth.canScope(context.auth, "crm")) throw businessError("scope_forbidden", 403);
    if (!String(payload.opportunityId || "").trim()) throw businessError("opportunity_required");
    if (!String(payload.stage || "").trim()) throw businessError("stage_required");
    return store.setOpportunityStageAtomic(payload.opportunityId, payload.stage, {
      mutationId: String(payload.mutationId || `crm-stage-${crypto.randomUUID()}`),
      clientId: String(payload.clientId || ""),
      actorId: String(context.auth?.sub || ""),
      actorName: String(context.auth?.name || ""),
      actorUsername: String(context.auth?.username || ""),
      actorRole: String(context.auth?.role || ""),
    });
  });

  return mediator;
}

module.exports = { createBusinessMediator };
