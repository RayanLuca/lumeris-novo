"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const root=path.resolve(__dirname,"../..");
const read=(file)=>fs.readFileSync(path.join(root,file),"utf8");

test("Conta Azul e rota separada de custos saem do menu e do layout",()=>{
 const sidebar=read("src/components/layout/Sidebar.jsx");
 const layout=read("src/components/layout/AppLayout.jsx");
 assert.doesNotMatch(sidebar,/data-view=\{"contaazul"\}/);
 assert.doesNotMatch(sidebar,/data-view=\{"custosprojetos"\}/);
 assert.match(sidebar,/data-view=\{"visualizarcustosprojeto"\}/);
 assert.match(sidebar,/Controle Financeiro e Custos/);
 assert.doesNotMatch(layout,/ContaAzulPage|CustosProjetosPage/);
});

test("Controle Financeiro incorpora cadastro e detalhamento de custos",()=>{
 const finance=read("src/pages/FinanceiroGeral.jsx");
 const source=read("public/legacy/app.js");
 assert.match(finance,/id="financeControlKpis"/);
 assert.match(finance,/id="projectCostExpenseForm"/);
 assert.match(finance,/id="projectCostFinanceCards"/);
 assert.match(source,/function renderFinancialControl\(\)[\s\S]*?renderProjectCostsFinance\(\);\n\}/);
 assert.match(source,/if \(view === "custosprojetos" \|\| view === "contaazul"\) view = "financeirogeral"/);
});

test("Visao Geral e somente leitura, ampla e agrega todos os setores",()=>{
 const page=read("src/pages/VisualizarCustosProjeto.jsx");
 const source=read("public/legacy/app.js");
 for(const id of ["projectOverviewProcesses","projectOverviewSchedule","projectOverviewFiles","projectOverviewFinancial","projectOverviewProtocols","projectOverviewInstallations","projectOverviewMaterials","projectOverviewNotes"]){
  assert.match(page,new RegExp(`id="${id}"`));
 }
 assert.match(source,/baseView === "visualizarcustosprojeto"/);
 assert.match(source,/projectOverviewRelatedRecords\(project\)/);
 assert.match(source,/Prazo de entrega dos materiais/);
 assert.match(source,/Vistoria \/ visita técnica/);
 assert.match(source,/Instalação/);
 assert.match(source,/state\.stockMovements/);
 assert.match(source,/opportunity\?\.attachments/);
 // A visão geral não persiste dados; apenas navega para o cadastro do projeto quando solicitado.
 const start=source.indexOf("function renderProjectCostViewer(){");
 const end=source.indexOf("\nfunction financialControlCashEvents",start);
 const block=source.slice(start,end);
 assert.doesNotMatch(block,/persistAndConfirm|\bpersist\s*\(/);
});

test("protocolo de sincronizacao convergente permanece v23",()=>{
 const client=read("public/legacy/app.js");
 const server=read("server/core/state-store.js");
 assert.match(client,/SYNC_PROTOCOL_VERSION = 23/);
 assert.match(server,/PROTOCOL_VERSION\s*=\s*23/);
 assert.match(client,/reconcileDirectSyncConfirmation/);
});
