"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const root=path.resolve(__dirname,"../..");
const server=fs.readFileSync(path.join(root,"server/index.js"),"utf8");
const auth=fs.readFileSync(path.join(root,"server/core/auth.js"),"utf8");
const store=fs.readFileSync(path.join(root,"server/core/state-store.js"),"utf8");

test("v3 protege bootstrap e exige escopo nas mutacoes criticas",()=>{
 assert.match(server,/sync\.bootstrap"&&req\.auth\?\.role!=="administrador"/);
 assert.match(server,/sales\/commit-flow",auth\.requireScope\("vendas"\)/);
 assert.match(server,/people\/upsert",auth\.requireScope/);
});
test("v3 filtra campos de leitura pelo setor",()=>{
 assert.match(server,/function readableFields/);
 assert.match(server,/requestedReadableFields\(req\.auth\)/);
});
test("v3 ativa protecoes HTTP e limite de login",()=>{
 assert.match(server,/X-Content-Type-Options/);
 assert.match(server,/app\.disable\("x-powered-by"\)/);
 assert.match(auth,/too_many_login_attempts/);
});
test("v3 conecta presenca e bloqueio colaborativo",()=>{
 assert.match(server,/createCollaborationManager/);
 assert.match(server,/collaboration\.registerSocket/);
});
test("v3 consolida CRM legado em CRM corporativo compartilhado",()=>{
 assert.match(store,/migratePrivateCrmToShared/);
 assert.match(store,/const CRM_PRIVATE_FIELDS = new Set\(\)/);
});
test("v3.1 navega sem bloquear e conclui o fluxo operacional",()=>{
 const app=fs.readFileSync(path.join(root,"public/legacy/app.js"),"utf8");
 assert.match(app,/function scheduleViewRender/);
 assert.match(app,/NAVIGATION_MAINTENANCE_THROTTLE_MS = 15000/);
 assert.match(app,/ensureOperationalWorkflowFromSale/);
 assert.match(app,/protocols:state\.protocols/);
 assert.match(app,/installations:state\.installations/);
 assert.match(store,/protocolHistory:Array\.isArray\(incoming\.protocolHistory\)/);
});
