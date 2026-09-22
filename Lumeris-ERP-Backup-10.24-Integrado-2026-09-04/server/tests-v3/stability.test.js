"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const store=require("../core/state-store");

const root=path.resolve(__dirname,"../..");

test("mescla alteracoes concorrentes em campos diferentes",()=>{
  const base={id:"p1",name:"Projeto",status:"aberto",updatedAt:"2026-01-01T00:00:00Z"};
  const local={...base,name:"Projeto Solar",updatedAt:"2026-01-02T00:00:00Z"};
  const remote={...base,status:"concluido",updatedAt:"2026-01-03T00:00:00Z"};
  const result=store.mergeConcurrentRecord(base,local,remote);
  assert.deepEqual(result.conflicts,[]);
  assert.equal(result.value.name,"Projeto Solar");
  assert.equal(result.value.status,"concluido");
});

test("detecta conflito real no mesmo campo",()=>{
  const base={id:"p1",status:"aberto"};
  const local={id:"p1",status:"cancelado"};
  const remote={id:"p1",status:"concluido"};
  const result=store.mergeConcurrentRecord(base,local,remote);
  assert.deepEqual(result.conflicts,["status"]);
  assert.equal(result.value,undefined);
});

test("frontend mantem lote completo entre recarregamentos",()=>{
  const source=fs.readFileSync(path.join(root,"public/legacy/app.js"),"utf8");
  assert.match(source,/localStorage\.setItem\(SYNC_BATCH_STORAGE_KEY, JSON\.stringify\(nextBatch\)\)/);
  assert.match(source,/const storedBatch = JSON\.parse\(localStorage\.getItem\(SYNC_BATCH_STORAGE_KEY\)/);
  assert.doesNotMatch(source,/function restorePendingSyncScopes\(\)[\s\S]{0,400}localStorage\.removeItem\(SYNC_BATCH_STORAGE_KEY\)/);
});

test("build serverless nao tenta conectar Socket.IO",()=>{
  const app=fs.readFileSync(path.join(root,"src/App.jsx"),"utf8");
  const server=fs.readFileSync(path.join(root,"server/index.js"),"utf8");
  assert.doesNotMatch(app,/socket\.io-client|\bio\(/);
  assert.doesNotMatch(server,/new Server\(|createListener\(/);
});


test("mudanca de etapa CRM e idempotente por mutationId",()=>{
  const source=fs.readFileSync(path.join(root,"server/core/state-store.js"),"utf8");
  const start=source.indexOf("async function setOpportunityStageAtomic");
  const end=source.indexOf("async function getWonOpportunitiesForSales",start);
  const block=source.slice(start,end);
  assert.match(block,/select revision from \$\{T\.mutations\} where mutation_id=\$1/);
  assert.match(block,/duplicate:true/);
});

test("CRM confirma estado autoritativo antes de desfazer etapa apos timeout",()=>{
  const source=fs.readFileSync(path.join(root,"public/legacy/app.js"),"utf8");
  assert.match(source,/fetchOpportunityStageFromServer/);
  assert.match(source,/verifiedAfterTimeout/);
  assert.match(source,/falha ambigua[\s\S]*nao reverta/i);
});
