"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const store=require("../core/state-store");
const auth=require("../core/auth");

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

test("ultima gravacao vence no mesmo campo sem bloquear a fila",()=>{
  const base={id:"p1",status:"aberto"};
  const local={id:"p1",status:"cancelado"};
  const remote={id:"p1",status:"concluido"};
  const result=store.mergeConcurrentRecord(base,local,remote);
  assert.deepEqual(result.conflicts,[]);
  assert.equal(result.value.status,"cancelado");
});

test("mescla objetos aninhados preservando mudancas remotas",()=>{
  const base={id:"p1",contract:{entry:1000,installments:10},notes:"base"};
  const local={id:"p1",contract:{entry:1500,installments:10},notes:"base"};
  const remote={id:"p1",contract:{entry:1000,installments:12},notes:"remoto"};
  const result=store.mergeConcurrentRecord(base,local,remote);
  assert.equal(result.value.contract.entry,1500);
  assert.equal(result.value.contract.installments,12);
  assert.equal(result.value.notes,"remoto");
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


test("frontend usa confirmacao leve, rebase automatico e mutation id seguro",()=>{
  const source=fs.readFileSync(path.join(root,"public/legacy/app.js"),"utf8");
  assert.match(source,/confirmation:"operations-v1"/);
  assert.match(source,/reconcileRecordConflictsAutomatically\(error\.conflicts\|\|\[\], scopes\)/);
  assert.match(source,/existingSignature === signature/);
  assert.match(source,/duringFlightOperations = buildSyncOperations\(localSnapshot, currentAfterResponse/);
});

test("cliente e servidor usam o mesmo protocolo convergente",()=>{
  const client=fs.readFileSync(path.join(root,"public/legacy/app.js"),"utf8");
  const server=fs.readFileSync(path.join(root,"server/core/state-store.js"),"utf8");
  assert.match(client,/SYNC_PROTOCOL_VERSION = 23/);
  assert.match(server,/PROTOCOL_VERSION\s*=\s*23/);
});


test("POST fecha lacunas de revisao antes de avancar o cursor local",()=>{
  const client=fs.readFileSync(path.join(root,"public/legacy/app.js"),"utf8");
  const server=fs.readFileSync(path.join(root,"server/core/state-store.js"),"utf8");
  assert.match(client,/baseRevision:Number\(remoteRevision\|\|0\)/);
  assert.match(client,/result\.concurrentData/);
  assert.match(client,/function reconcileDirectSyncConfirmation/);
  assert.match(server,/changedFieldsBetween\(clientBaseRevision,currentMeta\.revision/);
  assert.match(server,/response\.concurrentData=await getStateForActor/);
});

test("no-op de sincronizacao tambem recebe recibo idempotente",()=>{
  const server=fs.readFileSync(path.join(root,"server/core/state-store.js"),"utf8");
  const start=server.indexOf("if(!changedLogical.size){");
  const end=server.indexOf("const revision=currentMeta.revision+1",start);
  const block=server.slice(start,end);
  assert.match(block,/insert into \$\{T\.mutations\}/);
  assert.match(block,/noChanges:true/);
});

test("rotas diretas preservam intencao local e pessoa usa base de tres vias",()=>{
  const client=fs.readFileSync(path.join(root,"public/legacy/app.js"),"utf8");
  const server=fs.readFileSync(path.join(root,"server/core/state-store.js"),"utf8");
  assert.match(client,/reconcileDirectSyncConfirmation\(\{/);
  assert.match(client,/basePerson,person/);
  assert.match(server,/mergeConcurrentRecord\(basePerson,incoming,people\[index\]\)/);
});


test("frontend e backend usam identidade estavel para registros legados sem id",()=>{
  const client=fs.readFileSync(path.join(root,"public/legacy/app.js"),"utf8");
  const server=fs.readFileSync(path.join(root,"server/core/state-store.js"),"utf8");
  assert.match(client,/function syncStableId\(item, index = 0\)/);
  assert.match(client,/\["id","uuid","code","key","username","name"\]/);
  assert.match(client,/baseItems\.map\(\(item,index\) => \[syncStableId\(item,index\), item\]\)/);
  assert.match(server,/\["id","uuid","code","key","username","name"\]/);
});

test("backend compara JSON de forma canonica independente da ordem das chaves",()=>{
  const server=fs.readFileSync(path.join(root,"server/core/state-store.js"),"utf8");
  assert.match(server,/function canonicalValue\(v\)/);
  assert.match(server,/Object\.keys\(v\)\.sort\(\)/);
  assert.match(server,/const canon = canonicalValue/);
});

test("API restringe dados e operacoes ao escopo do usuario",()=>{
  const server=fs.readFileSync(path.join(root,"server/index.js"),"utf8");
  const state=fs.readFileSync(path.join(root,"server/core/state-store.js"),"utf8");
  const mediator=fs.readFileSync(path.join(root,"server/services/business-mediator.js"),"utf8");
  assert.match(server,/function visibleFields\(authRecord\)/);
  assert.match(server,/if\(Array\.isArray\(requested\)&&requested\.length===0\) return Promise\.resolve\(\{\}\)/);
  assert.match(server,/filterVisibleFields\(req\.auth,changed\)/);
  assert.match(server,/body\.action==="sync\.bootstrap"&&String\(req\.auth\?\.role\|\|""\)!=="administrador"/);
  assert.match(server,/businessMediator\.send\("sales\.commit-flow"/);
  assert.match(mediator,/auth\.canScope\(context\.auth, "vendas"\)/);
  assert.match(server,/if\(!requireScope\(req,res,"financeiro"\)\)return/);
  assert.match(server,/String\(req\.auth\?\.role\|\|""\)!=="administrador"\)return forbidden\(res\)/);
  assert.doesNotMatch(server,/migrateBundledBackupV321\(\)/);
  assert.match(state,/crm: \[\.\.\.CRM_PRIVATE_FIELDS,"salesRankingEntries","people"\]/);
});

test("senha endurecida e token exigem contrato de emissao atual",()=>{
  const previous=process.env.AUTH_SECRET;
  process.env.AUTH_SECRET="test-secret-only-for-stability";
  try{
    const salt="salt-de-teste";
    const legacy=auth.legacyHash("senha-correta",salt);
    const hardened=auth.scryptHash(legacy,salt);
    assert.match(hardened,/^scrypt\$16384\$8\$1\$/);
    assert.equal(auth.verifyPassword("senha-correta",{salt,passwordHash:hardened}),true);
    assert.equal(auth.verifyPassword("senha-incorreta",{salt,passwordHash:hardened}),false);
    assert.ok(auth.verify(auth.issue({id:"u1",username:"teste"})));
  }finally{if(previous===undefined)delete process.env.AUTH_SECRET;else process.env.AUTH_SECRET=previous;}
});

test("protecao de sessao e transporte limita superficie do navegador",()=>{
  const client=fs.readFileSync(path.join(root,"public/legacy/app.js"),"utf8");
  const server=fs.readFileSync(path.join(root,"server/index.js"),"utf8");
  const authSource=fs.readFileSync(path.join(root,"server/core/auth.js"),"utf8");
  assert.match(client,/COOKIE_SESSION_MARKER = "cookie-session"/);
  assert.doesNotMatch(client,/headers\.set\("Authorization", `Bearer/);
  assert.match(authSource,/HttpOnly/);
  assert.match(authSource,/SameSite=Lax/);
  assert.match(authSource,/SESSION_COOKIE = "lumeris_session"/);
  assert.match(server,/Content-Security-Policy/);
  assert.match(server,/function apiRateLimit\(req,res,next\)/);
  assert.match(server,/app\.use\("\/api",apiRateLimit\)/);
  assert.match(server,/process\.env\.NODE_ENV==="production"\)console\.error/);
});

test("servidor rejeita lancamentos e estoque inconsistentes",()=>{
  const validTransaction={id:"t1",type:"receber",amount:100,dueDate:"2026-09-23",status:"aberto",allocations:[{projectId:"p1",amount:100}]};
  assert.doesNotThrow(()=>store.validateDomainValue("transactions",validTransaction));
  assert.throws(()=>store.validateDomainValue("transactions",{...validTransaction,amount:-1}),/invalid_transaction_amount/);
  assert.throws(()=>store.validateDomainValue("transactions",{...validTransaction,allocations:[{projectId:"p1",amount:90}]}),/transaction_allocation_mismatch/);
  assert.doesNotThrow(()=>store.validateDomainValue("stockItems",{id:"i1",quantity:0,averageCost:0}));
  assert.throws(()=>store.validateDomainValue("stockMovements",{itemId:"i1",type:"saida",quantity:1,date:"2026-09-23",balanceAfter:-1}),/negative_stock_balance/);
});
