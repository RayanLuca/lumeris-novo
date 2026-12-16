"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const root=path.resolve(__dirname,"../..");
const read=(file)=>fs.readFileSync(path.join(root,file),"utf8");

test("Conta Azul foi removida da navegacao e do backend ativo",()=>{
 const sidebar=read("src/components/layout/Sidebar.jsx");
 const layout=read("src/components/layout/AppLayout.jsx");
 const server=read("server/index.js");
 assert.doesNotMatch(sidebar,/data-view=\{"contaazul"\}/i);
 assert.doesNotMatch(layout,/ContaAzulPage/);
 assert.doesNotMatch(server,/\/api\/conta-azul/i);
 assert.equal(fs.existsSync(path.join(root,"server/integrations/conta-azul.js")),false);
});

test("financeiro unificado mantem resumo geral e abre o detalhe completo do projeto",()=>{
 const page=read("src/pages/FinanceiroGeral.jsx");
 const detail=read("src/pages/DetalheCustosProjeto.jsx");
 for(const id of ["financeControlKpis","financeControlCashSummary","financeControlCashMonths","financeControlAlerts","projectCostFinanceKpis","projectCostFinanceCards"]){
  assert.match(page,new RegExp(`id=[\"']${id}[\"']`));
 }
 for(const id of ["projectCostExpenseForm","projectCostFullReceivables","projectCostFullPayables","projectCostFullList","projectCostFullInvoices"]){
  assert.match(detail,new RegExp(`id=[\"']${id}[\"']`));
 }
 assert.doesNotMatch(page,/financeControlProjectCards/);
 assert.doesNotMatch(page,/Conta Azul/i);
});

test("anexos do CRM passam pelo gateway autenticado do backend",()=>{
 const client=read("public/legacy/app.js");
 const server=read("server/index.js");
 const integration=read("server/integrations/google-drive-script.js");
 const script=read("AppsScript_Code.gs");
 assert.match(client,/ATTACHMENTS_ENDPOINT[^\n]*\/api\/crm\/drive/);
 assert.match(server,/\/api\/crm\/drive/);
 assert.match(integration,/APPS_SCRIPT_SHARED_SECRET/);
 assert.match(script,/LUMERIS_API_SHARED_SECRET/);
 assert.match(script,/isAuthorizedRequest_/);
 assert.doesNotMatch(script,/sync\.patch/);
 assert.doesNotMatch(script,/readDataFile/);
 assert.match(script,/MAX_UPLOAD_BYTES/);
});

test("anexos do CRM usam exclusivamente a pasta Oportunidades configurada",()=>{
 const client=read("public/legacy/app.js");
 const server=read("server/index.js");
 const script=read("AppsScript_Code.gs");
 assert.match(script,/LUMERIS_CRM_OPPORTUNITIES_FOLDER_ID/);
 assert.match(script,/crm_attachments_root_not_configured/);
 assert.match(script,/isFolderInsideRoot_/);
 assert.doesNotMatch(script,/function getTargetFolder\(/);
 assert.doesNotMatch(script,/CRM_ATTACHMENTS_ROOT_NAME/);
 assert.match(client,/result\.folderUrl\) els\.opportunityDriveFolder\.value/);
 assert.match(server,/crm_attachments_root_not_accessible/);
});

test("sessao web nao grava JWT no navegador",()=>{
 const client=read("public/legacy/app.js");
 const app=read("src/App.jsx");
 const auth=read("server/core/auth.js");
 assert.doesNotMatch(client,/Authorization[^\n]*Bearer/);
 assert.doesNotMatch(app,/Authorization[^\n]*Bearer/);
 assert.match(auth,/HttpOnly/);
 assert.match(auth,/SameSite=Lax/);
 assert.match(auth,/setSessionCookie/);
});

test("restauracao de backup exige administrador e so aplica o estado depois do COMMIT autoritativo",()=>{
 const client=read("public/legacy/app.js");
 const block=client.slice(client.indexOf("function importBackup(event)"),client.indexOf("function exportCsv(type)"));
 assert.match(block,/if \(!isAdmin\(\)\)/);
 assert.match(block,/pre-restauracao/);
 assert.match(block,/fetchWithTimeout\("\/api\/admin\/import-backup"/);
 assert.match(block,/result\.committed !== true/);
 assert.match(block,/const authoritative = normalizeState\(result\.data \|\| normalizedData\)/);
 assert.match(block,/A restauração é atômica no Neon/);
 assert.doesNotMatch(block,/Object\.assign\(state, previousState\)/);
});

test("rotas de fluxo usam o Mediator",()=>{
 const server=read("server/index.js");
 assert.match(server,/businessMediator\.send\("sales\.commit-flow"/);
 assert.match(server,/businessMediator\.send\("crm\.change-stage"/);
 assert.match(server,/businessMediator\.send\("people\.upsert"/);
});
