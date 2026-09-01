"use strict";
const test=require("node:test"); const assert=require("node:assert/strict"); const fs=require("node:fs"); const path=require("node:path");
const root=path.resolve(__dirname,"../..");
test("Enterprise inclui auditoria, backup e lock no CRM",()=>{
 const server=fs.readFileSync(path.join(root,"server/index.js"),"utf8"); const sync=fs.readFileSync(path.join(root,"server/api/sync.js"),"utf8"); const crm=fs.readFileSync(path.join(root,"public/legacy/app.js"),"utf8");
 assert.match(server,/\/api\/admin\/audit/); assert.match(server,/\/api\/admin\/backups/); assert.match(sync,/audit\.recordMutation/); assert.match(crm,/acquireOpportunityEnterpriseLock/); assert.match(crm,/crm-opportunity/);
});
test("React continua separado por paginas e propostas permanecem",()=>{
 for(const file of ["Dashboard.jsx","Crm.jsx","Receber.jsx","Pagar.jsx","Vendas.jsx","Projetos.jsx","Protocolos.jsx","Instalacoes.jsx","Banco.jsx","Apisbancarias.jsx","Notasfiscais.jsx","Estoque.jsx","CrmSupport.jsx","Pessoas.jsx","Usuarios.jsx","Relatorios.jsx"]) assert.equal(fs.existsSync(path.join(root,"src/pages",file)),true,file);
 const overlay=fs.readFileSync(path.join(root,"src/components/overlays/LegacyOverlays.jsx"),"utf8"); for(const text of ["Criar IE","Criar IEP","Criar IEV","Criar MN"]) assert.match(overlay,new RegExp(text));
});
