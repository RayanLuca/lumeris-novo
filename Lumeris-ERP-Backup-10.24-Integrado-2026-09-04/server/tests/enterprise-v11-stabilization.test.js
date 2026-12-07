"use strict";
const test=require("node:test"), assert=require("node:assert/strict"), fs=require("node:fs"), path=require("node:path");
const root=path.resolve(__dirname,"../..");
const app=fs.readFileSync(path.join(root,"public/legacy/app.js"),"utf8");
const server=fs.readFileSync(path.join(root,"server/index.js"),"utf8");
const sync=fs.readFileSync(path.join(root,"server/api/sync.js"),"utf8");
const sidebar=fs.readFileSync(path.join(root,"src/components/layout/Sidebar.jsx"),"utf8");

test("v14 autentica todas as chamadas same-origin de API",()=>{assert.match(app,/credentials: "same-origin"/);assert.doesNotMatch(app,/Authorization[^\n]*Bearer/);assert.match(server,/app\.use\("\/api",auth\.middleware\)/);});
test("v14 envia base e estado local para merge transacional no backend",()=>{assert.match(app,/action: "sync\.merge"/);assert.match(app,/baseData,/);assert.match(app,/data: localData/);});
test("v14 nao depende de localStorage para identidade",()=>{assert.match(app,/memorySyncClientId = crypto\.randomUUID\(\)/);});
test("frontend, backend e socket anunciam protocolo 19",()=>{assert.match(app,/SYNC_PROTOCOL_VERSION = 19/);assert.match(sync,/SYNC_PROTOCOL_VERSION = 19/);assert.match(server,/syncHandlerModule\.SYNC_PROTOCOL_VERSION/);});
test("build visivel identifica v14",()=>{assert.match(sidebar,/Enterprise Reliable Sync v14\.0/);});
