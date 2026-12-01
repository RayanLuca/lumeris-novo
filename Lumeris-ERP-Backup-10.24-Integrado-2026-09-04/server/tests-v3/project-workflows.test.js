"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createBusinessMediator } = require("../services/business-mediator");

function authRecord(sectors, role = "usuario") {
  return { sub:"u1", username:"teste", name:"Teste", role, sectors };
}

function mediatorFixture() {
  const calls = [];
  const store = {
    updateProjectSectorStatus: async (payload) => (calls.push(["status", payload]), { ok:true }),
    createMaterialRequest: async (payload) => (calls.push(["request", payload]), { ok:true }),
    fulfillMaterialRequest: async (payload) => (calls.push(["fulfill", payload]), { ok:true }),
    setOpportunityStageAtomic: async () => ({ ok:true }),
    getOpportunityByIdForActor: async () => ({}),
    commitRegisteredSaleFlow: async () => ({ ok:true }),
    upsertSharedPerson: async () => ({ ok:true }),
  };
  const auth = { canScope: () => true };
  return { mediator:createBusinessMediator({ store, auth }), calls };
}

test("status setorial valida etapa e setor", async () => {
  const { mediator, calls } = mediatorFixture();
  await mediator.send("project-status.update", { sector:"vendas", stage:"documentos_enviados", projectId:"p1" }, { auth:authRecord(["vendas"]) });
  assert.equal(calls[0][0], "status");
  await mediator.send("project-status.update", { sector:"instalacao", stage:"compra_kit_feita", projectId:"p1" }, { auth:authRecord(["instaladores"]) });
  assert.equal(calls[1][0], "status");
  await mediator.send("project-status.update", { sector:"vendas", stage:"concluido", projectId:"p1" }, { auth:authRecord(["vendas"]) });
  await mediator.send("project-status.update", { sector:"instalacao", stage:"concluido", projectId:"p1" }, { auth:authRecord(["instaladores"]) });
  assert.equal(calls.length, 4);
  await assert.rejects(
    mediator.send("project-status.update", { sector:"vendas", stage:"etapa_invalida", projectId:"p1" }, { auth:authRecord(["vendas"]) }),
    /invalid_project_status_stage/
  );
  await assert.rejects(
    mediator.send("project-status.update", { sector:"financeiro", stage:"pagamento_recebido", projectId:"p1" }, { auth:authRecord(["vendas"]) }),
    /scope_forbidden/
  );
});

test("instalacao solicita material e apenas estoque atende", async () => {
  const { mediator, calls } = mediatorFixture();
  await mediator.send("materials.request", { projectId:"p1", installationId:"i1", items:[{itemId:"m1",quantity:1}] }, { auth:authRecord(["instaladores"]) });
  assert.equal(calls[0][0], "request");
  await assert.rejects(
    mediator.send("materials.fulfill", { requestId:"r1" }, { auth:authRecord(["instaladores"]) }),
    /scope_forbidden/
  );
  await mediator.send("materials.fulfill", { requestId:"r1" }, { auth:authRecord(["estoque"]) });
  assert.equal(calls.at(-1)[0], "fulfill");
});

test("frontend contem os cinco fluxos solicitados", () => {
  const root = path.resolve(__dirname, "../..");
  const app = fs.readFileSync(path.join(root, "public/legacy/app.js"), "utf8");
  const stock = fs.readFileSync(path.join(root, "src/pages/Estoque.jsx"), "utf8");
  const installations = fs.readFileSync(path.join(root, "src/pages/Instalacoes.jsx"), "utf8");
  const protocols = fs.readFileSync(path.join(root, "src/pages/Protocolos.jsx"), "utf8");
  const protocolStatus = fs.readFileSync(path.join(root, "src/pages/StatusProtocolos.jsx"), "utf8");
  const overview = fs.readFileSync(path.join(root, "src/pages/VisualizacaoProjeto.jsx"), "utf8");

  assert.match(app, /negociacao_futura/);
  assert.match(installations, /Enviar solicitação ao estoque/);
  assert.match(app, /els\.installationScheduledDate\.disabled = false/);
  assert.doesNotMatch(app, /schedulingChanged && !noMaterialRequired && !requestMatchesProject/);
  assert.match(stock, /Verificar solicitações de materiais/);
  assert.doesNotMatch(protocols, /id=\{"protocolKanbanBoard"\}/);
  assert.match(protocolStatus, /id="protocolKanbanBoard"/);
  assert.match(overview, /Visualização Geral do Projeto/);
  assert.match(app, /projectSectorStatuses/);
  assert.match(app, /projectMaterialChecklistHtml\(project, \{ compact: true, readonly: true \}\)/);
  assert.match(app, /async function saveProject\(\)/);
  assert.match(app, /await persistAndConfirm\(scopes\)/);
});
