"use strict";
const test=require("node:test"), assert=require("node:assert/strict");
const fs=require("node:fs"), path=require("node:path"), vm=require("node:vm");
const source=fs.readFileSync(path.resolve(__dirname,"../../public/legacy/app.js"),"utf8");
const receipts=require("../../public/legacy/sync-confirmation");
function section(start,end){return source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));}
const receiptCode=section("let syncReceiptSequence = 0;","function pendingOperationsForRemoteRefresh");
function context(){
 const c={
  console, Map, Set, Promise, Date, Number, String, Boolean, Error,
  state:{opportunities:[{id:"1",name:"new",stage:"triagem"}],transactions:[{id:"draft",amount:5}]},
  remoteSyncBaseState:{opportunities:[{id:"1",name:"old",stage:"triagem"}]},
  remoteRevision:7,remoteVersion:"7:x",syncTimer:null,pendingSyncScopes:new Set(),
  scheduled:[],window:{clearTimeout(){},setTimeout(fn,ms){if(Number(ms)<=1000){fn();return 1;}c.scheduled.push(fn);return c.scheduled.length;}},cloneStateValue:v=>JSON.parse(JSON.stringify(v)),normalizeState:v=>v,
  normalizePersistScopes:s=>Array.isArray(s)?s:[s],
  buildSyncOperations:(a,b)=>JSON.stringify(a.opportunities)===JSON.stringify(b.opportunities)?[]:[{id:"1"}],
  discardNoopPendingSyncScopes(){},setSyncStatus(){},renderAll(){},renderUsers(){},
  hasPendingSyncForScopes:()=>c.pendingSyncScopes.size>0,
  persist:()=>{c.pendingSyncScopes.add("crm");return true;},
  waitForSyncIdle:async()=>{},
  LumerisSyncConfirmation:receipts
 };
 vm.createContext(c);vm.runInContext(receiptCode,c);return c;
}
function ack(extra={}){return {ok:true,committed:true,mutationId:"m1",revision:8,version:"8:x",...extra};}
test("noChanges com COMMIT e aceito como confirmacao",async()=>{
 const c=context();c.pushToSheets=async()=>{c.remoteSyncBaseState=structuredClone(c.state);c.pendingSyncScopes.clear();return ack({noChanges:true});};
 const r=await c.persistAndConfirm("crm");assert.equal(r.committed,true);
});
test("recibo de envio em andamento e compartilhado com quem aguarda",async()=>{
 const c=context();c.waitForSyncIdle=async()=>{c.remoteSyncBaseState=structuredClone(c.state);c.pendingSyncScopes.clear();c.rememberSyncReceipt(ack(),["crm"]);};
 c.pushToSheets=async()=>{throw Error("nao deve reenviar");};
 assert.equal((await c.persistAndConfirm("crm")).revision,8);
});
test("nao inventa sucesso quando nao existe recibo",async()=>{
 const c=context();c.waitForSyncIdle=async()=>{c.remoteSyncBaseState=structuredClone(c.state);c.pendingSyncScopes.clear();};
 await assert.rejects(c.persistAndConfirm("crm"),{code:"remote_confirmation_timeout"});
});
test("recibo de outro modulo nao confirma CRM",async()=>{
 const c=context();c.waitForSyncIdle=async()=>{c.remoteSyncBaseState=structuredClone(c.state);c.pendingSyncScopes.clear();c.rememberSyncReceipt(ack(),["financeiro"]);};
 await assert.rejects(c.persistAndConfirm("crm"),{code:"remote_confirmation_timeout"});
});
test("pendencia real continua gerando erro",async()=>{
 const c=context();c.pushToSheets=async()=>ack();
 await assert.rejects(c.persistAndConfirm("crm"),{code:"remote_confirmation_timeout"});
});
function stageContext(){
 const c=context();Object.assign(c,{
  crypto:{randomUUID:()=>"stage-test"},localStateRevision:2,remoteProtocolVersion:22,
  todayIso:"2026-09-21",syncClientId:()=>"client",saveLocalState(){},
  queueRealtimeRefresh(){},salesWonOpportunitiesCache:[],salesWonOpportunitiesFetchedAt:0,
  opportunityWonRankingValidationMessage:()=>"",
  refreshSalesWonOpportunities:async()=>{throw Error("consulta secundaria offline");},
  fetchRemoteState:async()=>{throw Error("GET nao deve controlar COMMIT");},
  fetchWithTimeout:async()=>({ok:true,json:async()=>ack({mutationId:"crm-stage-stage-test",opportunity:{id:"1",stage:"ganho"}})})
 });
 vm.runInContext(section("const crmStageMutationByOpportunity = new Map();","function openOpportunityLostDialog"),c);
 return c;
}
test("etapa confirmada permanece salva sem GET completo e sem apagar outro rascunho",async()=>{
 const c=stageContext();const result=await c.changeOpportunityStage(c.state.opportunities[0],"ganho");
 assert.equal(result.stage,"ganho");assert.equal(c.state.opportunities[0].stage,"ganho");
 assert.equal(c.state.transactions[0].amount,5);assert.equal(c.remoteRevision,7);
 await new Promise(resolve=>setImmediate(resolve));
});
test("POST rejeitado continua falhando, sem falso sucesso",async()=>{
 const c=stageContext();c.fetchWithTimeout=async()=>({ok:false,status:403,json:async()=>({ok:false,error:"forbidden"})});
 await assert.rejects(c.changeOpportunityStage(c.state.opportunities[0],"ganho"),/forbidden/);
 assert.equal(c.state.opportunities[0].stage,"triagem");
});
test("erro visual posterior nao desfaz etapa confirmada",async()=>{
 const c=stageContext();let renders=0;c.renderAll=()=>{if(++renders>1)throw Error("DOM indisponivel");};
 assert.equal((await c.changeOpportunityStage(c.state.opportunities[0],"diagnostico")).stage,"ganho");
 assert.equal(c.state.opportunities[0].stage,"ganho");
});
test("venda confirmada nao depende de GET posterior",async()=>{
 const c=stageContext();c.state.sales=[{id:"s1",total:20}];
 c.fetchWithTimeout=async()=>({ok:true,json:async()=>ack({mutationId:"stage-test"})});
 c.SYNC_TIMEOUT_MS=25000;c.hydrateProjectOptions=()=>{};
 vm.runInContext(section("async function commitRegisteredSaleBusinessFlow(","async function saveSale("),c);
 assert.equal((await c.commitRegisteredSaleBusinessFlow(c.state.sales[0],null)).committed,true);
 assert.equal(c.state.transactions[0].amount,5);assert.equal(c.remoteRevision,7);
});

test("timeout depois do COMMIT repete a mesma mutationId e nao desfaz o card",async()=>{
 const c=stageContext();let calls=0;const seen=[];
 c.fetchWithTimeout=async(_url,options)=>{
  if(String(_url).includes("/stage")){
   const body=JSON.parse(options.body);seen.push(body.mutationId);calls+=1;
   if(calls===1){const e=Error("aborted");e.name="AbortError";throw e;}
   return {ok:true,status:200,json:async()=>ack({mutationId:body.mutationId,duplicate:true,opportunity:{id:"1",stage:"diagnostico",stageId:"diagnostico"}})};
  }
  throw Error("GET inesperado");
 };
 const result=await c.changeOpportunityStage(c.state.opportunities[0],"diagnostico");
 assert.equal(result.stage,"diagnostico");assert.equal(c.state.opportunities[0].stage,"diagnostico");
 assert.equal(seen.length,2);assert.equal(seen[0],seen[1]);
});

test("GET autoritativo confirma etapa quando respostas POST se perdem",async()=>{
 const c=stageContext();let postCalls=0;
 c.fetchWithTimeout=async(url,options={})=>{
  if(String(url).includes("/stage")){postCalls+=1;throw Error("network timeout");}
  return {ok:true,status:200,json:async()=>({ok:true,revision:9,version:"9:x",opportunity:{id:"1",stage:"proposta",stageId:"proposta"}})};
 };
 const result=await c.changeOpportunityStage(c.state.opportunities[0],"proposta");
 assert.equal(postCalls,2);assert.equal(result.stage,"proposta");assert.equal(c.state.opportunities[0].stage,"proposta");
});

test("falha ambigua mantem etapa otimista em vez de rollback falso",async()=>{
 const c=stageContext();
 c.fetchWithTimeout=async()=>{throw Error("rede indisponivel");};
 const result=await c.changeOpportunityStage(c.state.opportunities[0],"negociacao");
 assert.equal(result._syncPending,true);assert.equal(c.state.opportunities[0].stage,"negociacao");
 assert.equal(c.scheduled.length,1);
});
