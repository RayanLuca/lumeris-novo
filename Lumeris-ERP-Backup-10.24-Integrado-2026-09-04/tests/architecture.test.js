"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("fs");
const path=require("path");
const root=path.resolve(__dirname,"..");
const read=file=>fs.readFileSync(path.join(root,file),"utf8");

test("frontend e backend usam o mesmo protocolo",()=>{
 assert.match(read("public/legacy/app.js"),/SYNC_PROTOCOL_VERSION = 21/);
 assert.match(read("server/state-store.js"),/PROTOCOL_VERSION = 21/);
});
test("backend usa estado central PostgreSQL compatível com a primeira aplicação",()=>{
 const db=read("api/_lib/db.js");
 assert.match(db,/create table if not exists sync_state/);
 assert.match(db,/id integer primary key default 1/);
 assert.doesNotMatch(db,/socket\.io/i);
});
test("API exige autenticação e autorização de escopo",()=>{
 const app=read("server/app.js");
 assert.match(app,/app\.use\("\/api",auth\.middleware\)/);
 assert.match(app,/auth\.canScope/);
});
test("produção Vercel usa uma única função serverless",()=>{
 const config=JSON.parse(read("vercel.json"));
 assert.equal(config.functions["api/index.js"].maxDuration,60);
 assert.ok(config.rewrites.some(item=>item.source==="/api/:path*"));
});
test("nenhum segredo é embutido no frontend",()=>{
 const app=read("public/legacy/app.js");
 assert.match(app,/MASTER_INITIAL_PASSWORD = ""/);
 assert.doesNotMatch(app,/DATABASE_URL\s*=/);
});
test("todo recibo de sincronização confirma a quantidade original de operações",()=>{
 const store=read("server/state-store.js");
 assert.match(store,/const operationCount = operations\.length/);
 assert.match(store,/duplicate:true,mutationId,operationCount/);
 assert.match(store,/noChanges:true,mutationId,operationCount/);
 assert.match(store,/mutationId,operationCount,revision/);
 assert.doesNotMatch(store,/operations\).*\.filter\(op => allowed/);
});
test("backup de 21/09/2026 está integrado e possui os totais esperados",()=>{
 const seed=JSON.parse(read("server/data/initial-state-2026-09-21.json"));
 assert.equal(seed.people.length,1027);
 assert.equal(seed.users.length,10);
 assert.equal(seed.opportunities.length,59);
 assert.equal(seed.sales.length,11);
 assert.equal(seed.projects.length,199);
 assert.equal(seed.transactions.length,535);
 assert.equal(seed.protocols.length,181);
 assert.equal(seed.installations.length,48);
 assert.equal(seed.stockItems.length,613);
});
test("estado inicial só é aplicado automaticamente em banco vazio",()=>{
 const store=read("server/state-store.js");
 assert.match(store,/if\(row\.revision>0\|\|Object\.keys\(current\)\.length>0\)return false/);
 assert.match(store,/initial-state-2026-09-21\.json/);
 const restore=read("scripts/restore-backup.cjs");
 assert.match(restore,/hasData&&!force/);
 assert.match(restore,/insert into sync_state_backups/);
});
