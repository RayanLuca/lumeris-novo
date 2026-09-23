"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const root=path.resolve(__dirname,"../..");
const read=(file)=>fs.readFileSync(path.join(root,file),"utf8");

test("cards financeiros abrem o detalhe financeiro completo do projeto",()=>{
 const source=read("public/legacy/app.js");
 assert.match(source,/data-financial-project="\$\{row\.project\.id\}"[^>]*>Ver financeiro completo<\/button>/);
 assert.match(source,/querySelectorAll\("\[data-financial-project\]"\)[\s\S]*?openProjectCostFullDetail\(button\.dataset\.financialProject\)/);
 assert.doesNotMatch(source,/data-financial-project[\s\S]{0,500}openProjectDrawer\(button\.dataset\.financialProject\)/);
 assert.match(source,/data-cost-project="\$\{row\.project\.id\}"/);
 assert.match(source,/data-cost-project[\s\S]{0,600}openProjectCostFullDetail\(button\.dataset\.costProject\)/);
});

test("cadastro de gasto permanece no Controle Financeiro e Custos",()=>{
 const page=read("src/pages/FinanceiroGeral.jsx");
 const source=read("public/legacy/app.js");
 assert.match(page,/id="projectCostExpenseForm"/);
 assert.match(page,/Cadastrar gasto/);
 assert.match(page,/Registrar gasto do projeto/);
 assert.match(source,/source:"project_cost_manual"/);
 assert.match(source,/await persistAndConfirm\("financeiro"\)/);
});

test("detalhe do projeto mostra receber pagar e todos os vinculos financeiros",()=>{
 const page=read("src/pages/DetalheCustosProjeto.jsx");
 const source=read("public/legacy/app.js");
 assert.match(page,/id="projectCostFullReceivables"/);
 assert.match(page,/id="projectCostFullPayables"/);
 assert.match(page,/Tudo vinculado ao projeto/);
 assert.match(source,/function projectLinkedInvoices\(projectId\)/);
 assert.match(source,/function projectBankLinkedEntries\(projectId\)/);
 assert.match(source,/function projectStockLinkedEntries\(projectId\)/);
 assert.match(source,/\["Recebido",money\(row\.summary\.received\)\]/);
 assert.match(source,/\["A receber",money\(row\.summary\.receivable\)\]/);
 assert.match(source,/\["A pagar",money\(row\.summary\.payable\)\]/);
 assert.match(source,/Vinculada por lançamento financeiro/);
 assert.match(source,/Vinculado pela conta financeira/);
});

test("mudanca de interface nao altera protocolo convergente",()=>{
 const client=read("public/legacy/app.js");
 const server=read("server/core/state-store.js");
 assert.match(client,/SYNC_PROTOCOL_VERSION = 23/);
 assert.match(server,/PROTOCOL_VERSION\s*=\s*23/);
});
