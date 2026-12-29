"use strict";
const fs=require("fs"), path=require("path"), http=require("http"), express=require("express"), cors=require("cors");
function loadEnv(){const p=path.resolve(process.cwd(),".env"); if(!fs.existsSync(p))return; for(const line of fs.readFileSync(p,"utf8").split(/\r?\n/)){const m=line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/); if(!m||process.env[m[1]]!==undefined)continue; let v=m[2]; if((v.startsWith('"')&&v.endsWith('"'))||(v.startsWith("'")&&v.endsWith("'")))v=v.slice(1,-1); process.env[m[1]]=v;}}
loadEnv();
const {db,migrate,DB_SCHEMA}=require("./core/database");
const store=require("./core/state-store");
const auth=require("./core/auth");
const {createBusinessMediator}=require("./services/business-mediator");
const driveScript=require("./integrations/google-drive-script");
const technicalInspections=require("./api/technical-inspections").createRouters({store,driveScript});
const collaborationRouter=require("./api/collaboration").createCollaborationRouter({store,auth});
const v2=require("./v2"); // módulos relacionais da Aplicação 2 (schema lumeris_v2)
const pontes=require("./v2/pontes"); // fase 4: pontes App 1<->v2 + backup unificado
const app=express(), server=http.createServer(app); const PORT=Number(process.env.PORT||8787);
const businessMediator=createBusinessMediator({store,auth});
const origins=new Set(String(process.env.WEB_ORIGIN||"http://localhost:5173").split(",").map(x=>x.trim()).filter(Boolean));
const allow=(origin,cb)=>cb(null,!origin||origins.has(origin));
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use((req,res,next)=>{
 res.setHeader("X-Content-Type-Options","nosniff");
 res.setHeader("X-Frame-Options","DENY");
 res.setHeader("Referrer-Policy","strict-origin-when-cross-origin");
 res.setHeader("Permissions-Policy","camera=(), microphone=(), geolocation=()");
 res.setHeader("Content-Security-Policy","default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self'");
 if(process.env.NODE_ENV === "production") res.setHeader("Strict-Transport-Security","max-age=31536000; includeSubDomains");
 next();
});
app.use(cors({origin:allow,credentials:true})); app.use(express.json({limit:"35mb"})); app.use(express.text({type:["text/plain","application/*+json"],limit:"35mb"}));

// Proteção simples contra brute force no login, sem depender de estado externo.
const loginAttempts=new Map();
function loginRateLimit(req,res,next){
 // Limite por IP+usuario (brute force numa conta) + teto alto por IP:
 // 20 usuarios atras do mesmo NAT do escritorio nao podem se bloquear
 // entre si (antes: 10 logins/15min por IP contando sucesso = 11o usuario 429).
 const now=Date.now(), windowMs=15*60*1000, max=10, maxIp=120;
 const ip=String(req.ip||req.socket?.remoteAddress||"unknown");
 const usuario=String(req.body?.username||req.body?.usuario||"").trim().toLowerCase();
 const checa=(key,limite)=>{
  const item=loginAttempts.get(key)||{count:0,resetAt:now+windowMs};
  if(now>=item.resetAt){item.count=0;item.resetAt=now+windowMs;}
  item.count++; loginAttempts.set(key,item);
  return item.count>limite ? Math.ceil((item.resetAt-now)/1000) : 0;
 };
 const esperaConta=checa(`${ip}:${usuario}`,max);
 const esperaIp=checa(`ip:${ip}`,maxIp);
 res.setHeader("X-RateLimit-Limit",String(max));
 const espera=Math.max(esperaConta,esperaIp);
 if(espera) return res.status(429).json({ok:false,error:"too_many_login_attempts",retryAfterSeconds:espera});
 next();
}
setInterval(()=>{const now=Date.now();for(const [k,v] of loginAttempts)if(now>=v.resetAt)loginAttempts.delete(k);},15*60*1000).unref();
const apiRequests=new Map();
function apiRateLimit(req,res,next){
 const now=Date.now(),windowMs=15*60*1000;
 const actor=String(req.auth?.sub||req.ip||req.socket?.remoteAddress||"unknown");
 // O cliente consulta /api/sync a cada 3 segundos e o detalhe do projeto usa
 // /api/project-overview/:id no mesmo intervalo. Separar essas leituras de polling
 // do balde de escrita evita 429 quando existem várias abas/dispositivos ativos.
 const normalizedPath=String(req.originalUrl||req.url||"").split("?")[0];
 const syncHeartbeat=req.method==="GET"&&(normalizedPath==="/api/sync"||normalizedPath.startsWith("/api/project-overview/"));
 const configuredApiLimit=Number(process.env.API_RATE_LIMIT||600);
 const configuredSyncReadLimit=Number(process.env.SYNC_READ_RATE_LIMIT||3600);
 const max=syncHeartbeat
  ? Math.max(1800,Number.isFinite(configuredSyncReadLimit)?configuredSyncReadLimit:3600)
  : Math.max(60,Number.isFinite(configuredApiLimit)?configuredApiLimit:600);
 const key=`${actor}:${syncHeartbeat?"sync-read":"api"}`;
 const item=apiRequests.get(key)||{count:0,resetAt:now+windowMs};
 if(now>=item.resetAt){item.count=0;item.resetAt=now+windowMs;}
 item.count++;apiRequests.set(key,item);
 res.setHeader("X-RateLimit-Limit",String(max));res.setHeader("X-RateLimit-Remaining",String(Math.max(0,max-item.count)));
 if(item.count>max)return res.status(429).json({ok:false,error:"too_many_requests",retryAfterSeconds:Math.ceil((item.resetAt-now)/1000)});
 next();
}
setInterval(()=>{const now=Date.now();for(const [k,v] of apiRequests)if(now>=v.resetAt)apiRequests.delete(k);},15*60*1000).unref();
app.get("/health",async(_req,res)=>{try{await db().query("select 1");res.json({ok:true,service:"lumeris-erp-stable-v3",storage:"postgresql",dbSchema:DB_SCHEMA,realtime:"adaptive-polling",...(await store.meta())});}catch(e){res.status(503).json({ok:false,error:e.message});}});
app.get("/api/health",async(req,res)=>{try{await db().query("select 1");res.json({ok:true,service:"lumeris-erp-realtime-v2",storage:"postgresql",dbSchema:DB_SCHEMA,protocolVersion:store.PROTOCOL_VERSION,...(await store.meta())});}catch(e){res.status(503).json({ok:false,error:e.message});}});
app.get("/ready",async(_req,res)=>{try{const started=Date.now();await db().query("select 1");const meta=await store.meta();res.json({ok:true,ready:true,database:"ok",realtime:"ok",latencyMs:Date.now()-started,...meta});}catch(e){res.status(503).json({ok:false,ready:false,error:"dependency_unavailable"});}});

app.use("/api",(_req,res,next)=>{res.setHeader("Cache-Control","no-store, no-cache, must-revalidate, max-age=0");next();});
// Formulário público da entrega técnica é autorizado exclusivamente pelo token aleatório de uso limitado.
app.use("/api/public/technical-inspections",technicalInspections.publicRouter);
app.post("/api/auth/login",loginRateLimit,auth.login);
app.post("/api/auth/logout",auth.logout);
app.use("/api",auth.middleware);
app.use("/api",async(_req,_res,next)=>{
 try{await store.ensureClientCodes();await store.ensureProjectCustomerLinks();next();}
 catch(error){next(error);}
});
app.get("/api/auth/session",auth.session);
app.use("/api",apiRateLimit);
app.use("/api/collaboration",collaborationRouter);
app.use("/api/technical-inspections",technicalInspections.privateRouter);
app.use("/api/v2",v2.middlewareV2); // depois de auth.middleware + apiRateLimit, antes do static; erros {erro}

function forbidden(res){ return res.status(403).json({ok:false,error:"scope_forbidden"}); }
function requireScope(req,res,scope){ return auth.canScope(req.auth,scope) ? true : (forbidden(res),false); }
function requireAnyScope(req,res,scopes){ return scopes.some((scope)=>auth.canScope(req.auth,scope)) ? true : (forbidden(res),false); }
const GLOBAL_PROJECT_OVERVIEW_FIELDS = ["projects","people","projectSectorStatuses","materialRequests","protocols","protocolHistory","installations"];
const acessos = require("../src/acessos");
function visibleFields(authRecord){
 if(String(authRecord?.role||"")==="administrador") return null;
 const scopes=Object.keys(store.SCOPE_FIELDS).filter((scope)=>auth.canScope(authRecord,scope));
 // Usuários são necessários como referências de responsável/vendedor em vários módulos.
 // A lista é somente leitura fora do módulo Configurações; as gravações continuam protegidas por escopo.
 const telas=acessos.telasDe(authRecord);
 const readOnlyExtras=[...(!telas||acessos.usaProjetos(telas)?GLOBAL_PROJECT_OVERVIEW_FIELDS:[]),"users"];
 // Instalação precisa consultar o catálogo para solicitar materiais, mas a escrita continua protegida pelo escopo Estoque.
 if(auth.canScope(authRecord,"projetos")) readOnlyExtras.push("stockItems");
 return [...new Set([...(store.fieldsForScopes(scopes)||[]),...readOnlyExtras])];
}
function filterVisibleFields(authRecord,fields){
 const visible=visibleFields(authRecord);
 if(visible===null) return fields;
 const allowed=new Set(visible);
 return (Array.isArray(fields)?fields:[]).filter((field)=>allowed.has(field));
}
function actorState(req,fields){
 const requested=fields===undefined ? visibleFields(req.auth) : filterVisibleFields(req.auth,fields);
 if(Array.isArray(requested)&&requested.length===0) return Promise.resolve({});
 return store.getStateForActor(requested,String(req.auth?.sub||""),false,db(),String(req.auth?.role||""));
}

app.get("/api/sync",async(req,res,next)=>{try{
 const actorId=String(req.auth?.sub||""); const m=await store.meta();
 const maintenance=(await store.getStateForActor(["maintenance"],actorId,false,db(),String(req.auth?.role||""))).maintenance||{enabled:false,message:""};
 const known=Number(req.query.knownRevision??-1);
 if(known===m.revision)return res.json({ok:true,notModified:true,maintenance,protocolVersion:store.PROTOCOL_VERSION,...m});
 if(String(req.query.maintenance||"")==="1")return res.json({ok:true,maintenance,protocolVersion:store.PROTOCOL_VERSION,...m});
 if(known>=0&&String(req.query.partial||"")==="fields-v1"){
  const changed=await store.changedFieldsSince(known,actorId,String(req.auth?.role||""));
  const fields=filterVisibleFields(req.auth,changed);
  if(fields.length)return res.json({ok:true,initialized:true,partial:"fields-v1",changedFields:fields,data:await actorState(req,fields),maintenance,protocolVersion:store.PROTOCOL_VERSION,...m});
  return res.json({ok:true,notModified:true,maintenance,protocolVersion:store.PROTOCOL_VERSION,...m});
 }
 res.json({ok:true,initialized:m.revision>0,data:await actorState(req),maintenance,protocolVersion:store.PROTOCOL_VERSION,...m});
}catch(e){next(e);}});
app.post("/api/sync",async(req,res,next)=>{try{
 const body=typeof req.body==="string"?JSON.parse(req.body||"{}"):req.body||{};
 if(Number(body.protocolVersion||0)!==store.PROTOCOL_VERSION)return res.status(409).json({ok:false,error:"client_update_required",protocolVersion:store.PROTOCOL_VERSION});
 const scopes=Array.isArray(body.scopes)?body.scopes:[body.scopes].filter(Boolean);
 if(!scopes.length)return res.status(400).json({ok:false,error:"scopes_required"});
 if(body.action==="sync.bootstrap"&&String(req.auth?.role||"")!=="administrador")return forbidden(res);
 if(!scopes.every((scope)=>auth.canScope(req.auth,scope)))return forbidden(res);
 const actor={...body,actorId:req.auth.sub,actorName:req.auth.name,actorUsername:req.auth.username,actorRole:req.auth.role};
 let result;
 if(body.action==="sync.bootstrap")result=await store.bootstrap(body.data||{},actor);
 else if(body.action==="sync.merge")result=await store.merge(actor);
 else if(body.action==="sync.patch")result=await store.applyPatch(actor);
 else return res.status(400).json({ok:false,error:"unsupported_action"});
 res.json({...result,protocolVersion:store.PROTOCOL_VERSION});
}catch(e){next(e);}});

app.post("/api/stock/import",async(req,res,next)=>{try{
 if(!requireScope(req,res,"estoque")) return;
 const body=typeof req.body==="string"?JSON.parse(req.body||"{}"):req.body||{};
 const result=await store.replaceStockCatalog(body,{mutationId:String(body.mutationId||""),clientId:String(body.clientId||""),actorId:String(req.auth?.sub||""),actorName:String(req.auth?.name||""),actorUsername:String(req.auth?.username||""),actorRole:String(req.auth?.role||"")});
 res.json({...result,protocolVersion:store.PROTOCOL_VERSION});
}catch(e){next(e);}});
app.get("/api/data",async(req,res,next)=>{try{res.json({ok:true,data:await actorState(req),...(await store.meta())});}catch(e){next(e);}});
app.get("/api/project-overview/:projectId",async(req,res,next)=>{try{
 const projectId=String(req.params.projectId||"");
 const m=await store.meta();
 // O detalhe do projeto e pequeno e precisa priorizar consistencia. Sempre devolva
 // o recorte autoritativo atual em vez de confiar em revisao/cache do navegador.
 res.setHeader("Cache-Control","no-store, no-cache, must-revalidate, max-age=0");
 const data=await store.getProjectOverviewSnapshot(projectId);
 if(!data?.project)return res.status(404).json({ok:false,error:"project_not_found"});
 res.json({ok:true,data,protocolVersion:store.PROTOCOL_VERSION,...m});
}catch(e){next(e);}});
app.delete("/api/projects/:projectId",async(req,res,next)=>{try{
 if(String(req.auth?.role||"")!=="administrador")return res.status(403).json({ok:false,error:"forbidden"});
 const mutationId=String(req.get("X-Mutation-Id")||req.body?.mutationId||"");
 const result=await store.deleteProject(req.params.projectId,{mutationId,clientId:String(req.auth?.clientId||""),actorId:String(req.auth?.sub||""),actorName:String(req.auth?.name||""),actorUsername:String(req.auth?.username||""),actorRole:String(req.auth?.role||"")});
 res.json({...result,protocolVersion:store.PROTOCOL_VERSION});
}catch(e){if(e?.statusCode)return res.status(e.statusCode).json({ok:false,error:e.code||e.message});next(e);}});
app.get("/api/crm/opportunities/:id",async(req,res,next)=>{try{
 if(!auth.canScope(req.auth,"crm")) return res.status(403).json({ok:false,error:"scope_forbidden"});
 const opportunity=await store.getOpportunityByIdForActor(req.params.id,{actorId:String(req.auth?.sub||""),actorRole:String(req.auth?.role||"")});
 res.json({ok:true,opportunity,...(await store.meta()),protocolVersion:store.PROTOCOL_VERSION});
}catch(e){if(e?.statusCode)return res.status(e.statusCode).json({ok:false,error:e.message});next(e);}});

app.post("/api/crm/opportunities/:id/stage",async(req,res,next)=>{try{
 const body=typeof req.body==="string"?JSON.parse(req.body||"{}"):req.body||{};
 const result=await businessMediator.send("crm.change-stage",{...body,opportunityId:req.params.id},{auth:req.auth});
 res.json({...result,protocolVersion:store.PROTOCOL_VERSION});
}catch(e){if(e?.statusCode)return res.status(e.statusCode).json({ok:false,error:e.code||e.message});next(e);}});


app.post("/api/project-status/:sector/:projectId",async(req,res,next)=>{try{
 const body=typeof req.body==="string"?JSON.parse(req.body||"{}"):req.body||{};
 const result=await businessMediator.send("project-status.update",{...body,sector:req.params.sector,projectId:req.params.projectId},{auth:req.auth});
 res.json({...result,protocolVersion:store.PROTOCOL_VERSION});
}catch(e){if(e?.statusCode)return res.status(e.statusCode).json({ok:false,error:e.code||e.message,details:e.details});next(e);}});
app.post("/api/stock/entry",async(req,res,next)=>{try{
 if(!requireScope(req,res,"estoque")) return;
 const body=typeof req.body==="string"?JSON.parse(req.body||"{}"):req.body||{};
 const result=await store.recordStockEntry(body,{clientId:String(req.auth?.clientId||body.clientId||""),actorId:String(req.auth?.sub||""),actorName:String(req.auth?.name||""),actorUsername:String(req.auth?.username||""),actorRole:String(req.auth?.role||""),view:String(body.view||"")});
 res.json({...result,protocolVersion:store.PROTOCOL_VERSION});
}catch(e){if(e?.statusCode)return res.status(e.statusCode).json({ok:false,error:e.code||e.message,details:e.details});next(e);}});
app.post("/api/stock/purchase-policy",async(req,res,next)=>{try{
 if(!requireScope(req,res,"estoque")||String(req.auth?.role||"")!=="administrador")return res.status(403).json({ok:false,error:"forbidden"});
 const body=typeof req.body==="string"?JSON.parse(req.body||"{}"):req.body||{};
 const result=await store.setStockPurchasePolicy(body,{clientId:String(req.auth?.clientId||""),actorId:String(req.auth?.sub||""),actorName:String(req.auth?.name||""),actorUsername:String(req.auth?.username||""),actorRole:String(req.auth?.role||"")});
 res.json({...result,protocolVersion:store.PROTOCOL_VERSION});
}catch(e){if(e?.statusCode)return res.status(e.statusCode).json({ok:false,error:e.code||e.message,details:e.details});next(e);}});
app.post("/api/stock/purchase-requests",async(req,res,next)=>{try{
 if(!requireScope(req,res,"estoque")) return;
 const body=typeof req.body==="string"?JSON.parse(req.body||"{}"):req.body||{};
 const result=await store.createStockPurchaseRequest(body,{clientId:String(req.auth?.clientId||body.clientId||""),actorId:String(req.auth?.sub||""),actorName:String(req.auth?.name||""),actorUsername:String(req.auth?.username||""),actorRole:String(req.auth?.role||"")});
 res.json({...result,protocolVersion:store.PROTOCOL_VERSION});
}catch(e){if(e?.statusCode)return res.status(e.statusCode).json({ok:false,error:e.code||e.message,details:e.details});next(e);}});
app.post("/api/stock/purchase-requests/:id/decision",async(req,res,next)=>{try{
 if(!requireScope(req,res,"estoque")||String(req.auth?.role||"")!=="administrador")return res.status(403).json({ok:false,error:"forbidden"});
 const body=typeof req.body==="string"?JSON.parse(req.body||"{}"):req.body||{};
 const result=await store.decideStockPurchaseRequest({...body,requestId:req.params.id},{clientId:String(req.auth?.clientId||""),actorId:String(req.auth?.sub||""),actorName:String(req.auth?.name||""),actorUsername:String(req.auth?.username||""),actorRole:String(req.auth?.role||"")});
 res.json({...result,protocolVersion:store.PROTOCOL_VERSION});
}catch(e){if(e?.statusCode)return res.status(e.statusCode).json({ok:false,error:e.code||e.message,details:e.details});next(e);}});
app.post("/api/stock/exit",async(req,res,next)=>{try{
 if(!requireScope(req,res,"estoque")) return;
 const body=typeof req.body==="string"?JSON.parse(req.body||"{}") : req.body||{};
 const result=await store.recordStockExit(body,{clientId:String(req.auth?.clientId||body.clientId||""),actorId:String(req.auth?.sub||""),actorName:String(req.auth?.name||""),actorUsername:String(req.auth?.username||""),actorRole:String(req.auth?.role||""),view:String(body.view||"")});
 res.json({...result,protocolVersion:store.PROTOCOL_VERSION});
}catch(e){if(e?.statusCode)return res.status(e.statusCode).json({ok:false,error:e.code||e.message,details:e.details});next(e);}});
app.get("/api/material-requests",async(req,res,next)=>{try{
 if(!requireAnyScope(req,res,["estoque","projetos"])) return;
 const fields=["materialRequests","projects","installations","stockItems"];
 const data=await store.getStateForActor(fields,String(req.auth?.sub||""),false,db(),String(req.auth?.role||""));
 res.setHeader("Cache-Control","no-store, no-cache, must-revalidate, max-age=0");
 res.json({ok:true,data,protocolVersion:store.PROTOCOL_VERSION,...(await store.meta())});
}catch(e){next(e);}});
app.post("/api/material-requests",async(req,res,next)=>{try{
 const body=typeof req.body==="string"?JSON.parse(req.body||"{}"):req.body||{};
 const result=await businessMediator.send("materials.request",body,{auth:req.auth});
 res.json({...result,protocolVersion:store.PROTOCOL_VERSION});
}catch(e){if(e?.statusCode)return res.status(e.statusCode).json({ok:false,error:e.code||e.message,details:e.details});next(e);}});
app.post("/api/material-requests/:id/fulfill",async(req,res,next)=>{try{
 const body=typeof req.body==="string"?JSON.parse(req.body||"{}"):req.body||{};
 const result=await businessMediator.send("materials.fulfill",{...body,requestId:req.params.id},{auth:req.auth});
 res.json({...result,protocolVersion:store.PROTOCOL_VERSION});
}catch(e){if(e?.statusCode)return res.status(e.statusCode).json({ok:false,error:e.code||e.message,details:e.details});next(e);}});

app.post("/api/crm/opportunities/:id/proposal-generation",async(req,res,next)=>{try{
 if(!auth.canScope(req.auth,"crm")) return res.status(403).json({ok:false,error:"scope_forbidden"});
 const body=typeof req.body==="string"?JSON.parse(req.body||"{}"):req.body||{};
 const result=await store.appendProposalGenerationEvent(req.params.id,body,{actorId:String(req.auth?.sub||""),actorName:String(req.auth?.name||""),actorUsername:String(req.auth?.username||""),actorRole:String(req.auth?.role||""),mutationId:String(body.id||body.mutationId||"")});
 res.json({...result,protocolVersion:store.PROTOCOL_VERSION});
}catch(e){if(e?.statusCode)return res.status(e.statusCode).json({ok:false,error:e.message});next(e);}});
app.post("/api/crm/proposal-number",async(req,res,next)=>{try{
 if(!auth.canScope(req.auth,"crm")) return res.status(403).json({ok:false,error:"scope_forbidden"});
 const body=typeof req.body==="string"?JSON.parse(req.body||"{}"):req.body||{};
 res.json({...await store.allocateProposalNumber(body),protocolVersion:store.PROTOCOL_VERSION});
}catch(e){if(e?.statusCode)return res.status(e.statusCode).json({ok:false,error:e.code||e.message});next(e);}});
app.get("/api/crm/proposal-stats",async(req,res,next)=>{try{
 if(!auth.canScope(req.auth,"crm")) return res.status(403).json({ok:false,error:"scope_forbidden"});
 res.json({...await store.proposalGenerationStats({actorId:String(req.auth?.sub||""),actorName:String(req.auth?.name||""),actorRole:String(req.auth?.role||"")}),protocolVersion:store.PROTOCOL_VERSION});
}catch(e){next(e);}});

app.get("/api/sales/crm-won-opportunities",async(req,res,next)=>{try{
 if(!auth.canScope(req.auth,"vendas")) return res.status(403).json({ok:false,error:"scope_forbidden"});
 const opportunities=await store.getWonOpportunitiesForSales(db());
 res.json({ok:true,opportunities,...(await store.meta())});
}catch(e){next(e);}});

app.get("/api/proposal-settings",async(req,res,next)=>{try{const data=await store.getStateForActor(["proposalPricingConfig"],String(req.auth?.sub||""),false,db(),String(req.auth?.role||"")); res.json({ok:true,proposalPricingConfig:data.proposalPricingConfig||{},...(await store.meta())});}catch(e){next(e);}});
app.post("/api/proposal-settings",async(req,res,next)=>{try{if(String(req.auth?.role||"")!=="administrador")return res.status(403).json({ok:false,error:"forbidden"}); const body=typeof req.body==="string"?JSON.parse(req.body||"{}"):req.body||{}; const result=await store.setProposalPricingConfig(body.proposalPricingConfig||body.value||{}, {mutationId:String(body.mutationId||""),clientId:String(body.clientId||""),actorId:String(req.auth?.sub||""),actorName:String(req.auth?.name||""),actorUsername:String(req.auth?.username||""),actorRole:String(req.auth?.role||""),baseRevision:body.baseRevision}); res.json({...result,protocolVersion:store.PROTOCOL_VERSION});}catch(e){next(e);}});

app.post("/api/sales/commit-flow",async(req,res,next)=>{try{
 const body=typeof req.body==="string"?JSON.parse(req.body||"{}"):req.body||{};
 const result=await businessMediator.send("sales.commit-flow",body,{auth:req.auth});
 // Ponte fase 4: venda fechada gera projeto + contas a receber na v2
 // (idempotente). Falha da ponte não desfaz a venda: vai no recibo.
 let ponte;
 try{await v2.garantirBanco();ponte={ok:true,...await pontes.sincronizar({motivo:"venda-fechada"})}; }
 catch(e){console.error("Ponte v2 após venda fechada falhou (venda mantida):",e.message);ponte={ok:false,erro:e.message};}
 res.json({...result,ponte,protocolVersion:store.PROTOCOL_VERSION});
}catch(e){if(e?.statusCode)return res.status(e.statusCode).json({ok:false,error:e.code||e.message});next(e);}});

app.post("/api/people/upsert",async(req,res,next)=>{try{
 const body=typeof req.body==="string"?JSON.parse(req.body||"{}"):req.body||{};
 const result=await businessMediator.send("people.upsert",body,{auth:req.auth});
 res.json({...result,protocolVersion:store.PROTOCOL_VERSION});
}catch(e){if(e?.statusCode)return res.status(e.statusCode).json({ok:false,error:e.code||e.message});next(e);}});

const driveConfigurationMessages={
 apps_script_url_not_configured:"Configure APPS_SCRIPT_URL nas variáveis de ambiente do backend.",
 apps_script_secret_not_configured:"Configure APPS_SCRIPT_SHARED_SECRET nas variáveis de ambiente do backend. Para usar intencionalmente o Apps Script antigo da aplicação Financeiro, configure APPS_SCRIPT_LEGACY_DRIVE=true.",
 crm_attachments_root_not_configured:"Configure a pasta Oportunidades do Google Drive no Apps Script antes de enviar arquivos.",
 crm_attachments_root_not_accessible:"A pasta Oportunidades configurada não está acessível para a conta que executa o Apps Script.",
 unauthorized:"A chave do servidor não corresponde à propriedade LUMERIS_API_SHARED_SECRET do Apps Script.",
 client_update_required:"O Apps Script conectado é da aplicação Financeiro antiga. Configure APPS_SCRIPT_LEGACY_DRIVE=true no backend ou publique o AppsScript_Code.gs atual.",
 unsupported_action:"A integração do Apps Script precisa ser conferida e, se necessário, publicada novamente.",
 method_not_allowed:"A integração do Apps Script precisa ser conferida e, se necessário, publicada novamente."
};

app.get("/api/crm/drive/file/:fileId",async(req,res,next)=>{try{
 const fileId=String(req.params.fileId||"");
 if(!/^[a-zA-Z0-9_-]{10,}$/.test(fileId))return res.status(400).json({ok:false,error:"invalid_file_id"});
 const result=await driveScript.post("crm.readLeadFile",{fileId},30000);
 const bytes=Buffer.from(String(result.base64||""),"base64");
 if(!bytes.length)return res.status(502).json({ok:false,error:"empty_drive_file"});
 const fileName=String(result.fileName||"anexo").replace(/[\\r\\n\\\"]/g,"_");
 const disposition=String(req.query.download||"")==="1"?"attachment":"inline";
 res.setHeader("Content-Type",String(result.mimeType||"application/octet-stream"));
 res.setHeader("Content-Disposition",`${disposition}; filename="${fileName}"`);
 res.setHeader("Cache-Control","private, no-store");
 res.send(bytes);
}catch(e){const code=String(e?.code||e?.message||"");if(driveConfigurationMessages[code])return res.status(503).json({ok:false,error:code,message:driveConfigurationMessages[code]});next(e);}});

app.post("/api/crm/drive",async(req,res,next)=>{try{
 if(!requireScope(req,res,"crm"))return;
 const body=typeof req.body==="string"?JSON.parse(req.body||"{}"):req.body||{};
 const action=String(body.action||"");
 const allowed=new Set(["crm.capabilities","crm.createLeadFolder","crm.uploadLeadFile","crm.listAttachmentFolders","technical.createInspectionFolder","technical.uploadInspectionFile"]);
 if(!allowed.has(action))return res.status(400).json({ok:false,error:"unsupported_drive_action"});
 const payload={...body}; delete payload.action; delete payload.authToken;
 // Pastas por cliente/projeto (29/12/2026): anexo do CRM vai para
 // 06- Sistema ERP > L#### - Cliente > LE/LMN/LSS ... > 03/04, quando dá
 // para identificar cliente (ID L###) e projeto pelo número da
 // oportunidade. Sem identificação, segue o caminho antigo.
 if(action==="crm.createLeadFolder"||action==="crm.uploadLeadFile"){
  try{
   const dp=require("./v2/api/drive-pastas");
   const ctx=await dp.contextoPorOportunidadeNumero(payload.opportunityNumber,payload.clientName);
   if(ctx&&dp.codigoClienteValido(ctx.cliente.codigo)){
    if(action==="crm.createLeadFolder"){
     const r=await dp.garantirArvore(ctx);
     await dp.gravarPastas(ctx,r);
     return res.json({ok:true,folderId:r.projetoPastaId,folderUrl:r.projetoPastaUrl,folderName:r.projetoPastaNome,clienteFolderUrl:r.clientePastaUrl});
    }
    const r=await dp.enviarArquivo(ctx,{nome:payload.fileName,mimeType:payload.mimeType,base64:payload.base64,categoria:payload.categoria});
    await dp.gravarPastas(ctx,r);
    return res.json({ok:true,fileId:r.arquivoId,fileUrl:r.arquivoUrl,fileName:r.arquivoNome,folderId:r.projetoPastaId,folderUrl:r.projetoPastaUrl,subpasta:r.subpasta});
   }
  }catch(e){const code=String(e?.code||e?.message||"");if(driveConfigurationMessages[code])return res.status(503).json({ok:false,error:code,message:driveConfigurationMessages[code]});throw e;}
 }
 const result=action==="crm.capabilities"?await driveScript.capabilities():await driveScript.post(action,payload);
 res.json(result);
}catch(e){const code=String(e?.code||e?.message||"");if(driveConfigurationMessages[code])return res.status(503).json({ok:false,error:code,message:driveConfigurationMessages[code]});next(e);}});

for(const [route,{field,scopes}] of Object.entries({people:{field:"people",scopes:["crm","financeiro","protocolo","projetos"]},stockItems:{field:"stockItems",scopes:["estoque"]},stock:{field:"stockItems",scopes:["estoque"]},transactions:{field:"transactions",scopes:["financeiro"]},sales:{field:"sales",scopes:["vendas"]},opportunities:{field:"opportunities",scopes:["crm"]},users:{field:"users",scopes:["config"]},projects:{field:"projects",scopes:["projetos"]},invoices:{field:"invoices",scopes:["financeiro"]},protocols:{field:"protocols",scopes:["protocolo"]},pipelines:{field:"crmPipelines",scopes:["crm"]}})) app.get(`/api/data/${route}`,async(req,res,next)=>{try{if(!requireAnyScope(req,res,scopes))return;const d=await actorState(req,[field]);res.json({ok:true,data:d[field]||[],[field]:d[field]||[]});}catch(e){next(e);}});

function mount(route,handler){app.all(route,async(req,res,next)=>{try{await handler(req,res);}catch(e){next(e);}});}
const proposalHandler=require("./api/proposal-generate");
for(const route of ["/api/proposals/generate","/api/proposal-generate","/api/proposal/generate"]) mount(route,async(req,res)=>{if(!requireScope(req,res,"crm"))return;await proposalHandler(req,res);});
app.get("/api/proposals",(req,res)=>{if(!requireScope(req,res,"crm"))return;res.json({ok:true,generate:"/api/proposals/generate",types:["LE","LSS","LMN"]});});
const reconcileAttachments=require("./api/admin/reconcile-attachments");
mount("/api/admin/reconcile-attachments",async(req,res)=>{if(String(req.auth?.role||"")!=="administrador")return forbidden(res);await reconcileAttachments(req,res);});
for(const name of ["health","inter","receita","santander"]){try{const handler=require(`./api/bank/${name}`);mount(`/api/bank/${name}`,async(req,res)=>{if(!requireScope(req,res,"financeiro"))return;await handler(req,res);});}catch{}}

app.post("/api/admin/backups",async(req,res,next)=>{try{
 if(req.auth.role!=="administrador")return res.status(403).json({ok:false,error:"forbidden"});
 const b=await store.backup();
 // Backup unificado (fase 4): `dados` é o arquivo completo — estado da
 // App 1 no formato atual + chave extra lumerisV2 com as tabelas
 // relacionais. A App 1 antiga importa esse arquivo ignorando a chave.
 await v2.garantirBanco();
 const dados=await pontes.arquivoBackupUnificado();
 res.json({ok:true,backup:b,dados});
}catch(e){next(e);}});
app.post("/api/admin/import-backup",async(req,res,next)=>{try{
 if(String(req.auth?.role||"")!=="administrador")return res.status(403).json({ok:false,error:"forbidden"});
 let body=typeof req.body==="string"?JSON.parse(req.body||"{}"):req.body||{};
 // A tela envia o arquivo compactado (gz): aberto passa do limite de envio da Vercel (4,5 MB).
 if(typeof body.gz==="string"){
  const {gz,...resto}=body;
  try{body={...require("./v2/juntar").descompactar(gz),...resto};}
  catch(e){return res.status(400).json({ok:false,error:"invalid_backup_gz",message:e.message});}
 }
 const bruto=body.data&&typeof body.data==="object"&&!Array.isArray(body.data)?body.data:(body.state&&typeof body.state==="object"&&!Array.isArray(body.state)?body.state:body);
 // Backup unificado: lumerisV2 pode vir no corpo, em data/state ou na
 // raiz do arquivo. Sai do payload antes do importFullBackup para não
 // virar campo de estado; formato é validado ANTES de restaurar algo.
 const lumerisV2=body.lumerisV2||bruto.lumerisV2||null;
 const payload={...bruto}; delete payload.lumerisV2;
 if(lumerisV2){await v2.garantirBanco();pontes.validarBackupV2(lumerisV2);}
 const mutationId=String(body.mutationId||require("crypto").randomUUID());
 let backupV2={restaurado:false,motivo:"backup antigo da Aplicação 1 (sem lumerisV2); tabelas v2 mantidas"};
 const result=await store.importFullBackup(payload,{antesDeConfirmar:lumerisV2?async()=>{backupV2=await pontes.importarBackupV2(lumerisV2);}:null,mutationId,clientId:String(body.clientId||""),actorId:req.auth.sub,actorName:req.auth.name,actorUsername:req.auth.username,actorRole:req.auth.role});
 if(lumerisV2&&result.duplicate)backupV2={restaurado:true,motivo:"este envio já tinha sido gravado"};
 else if(lumerisV2&&backupV2.restaurado){
  // Religa App 1 <-> v2 já restaurados (hashes/status); falha aqui não
  // desfaz a restauração, só adia para a próxima leitura/sincronização.
  try{backupV2.ponte=await pontes.sincronizar({motivo:"pos-import-backup"});}
  catch(e){console.error("Ponte v2 pós-import falhou (restauração mantida):",e.message);backupV2.ponte={ok:false,erro:e.message};}
 }
 res.json({protocolVersion:store.PROTOCOL_VERSION,...result,backupV2});
}catch(e){next(e);}});

const dist=path.resolve(process.cwd(),"dist");
app.use(express.static(dist,{index:false,maxAge:0,setHeaders:(res,filePath)=>{
 if(/\.(?:html|js|css)$/i.test(filePath)) res.setHeader("Cache-Control","no-store, no-cache, must-revalidate");
}}));
app.get("*",(req,res,next)=>{if(req.path.startsWith("/api/")||req.path==="/health")return next(); const index=path.join(dist,"index.html"); if(fs.existsSync(index)){res.setHeader("Cache-Control","no-store, no-cache, must-revalidate");return res.sendFile(index);} next();});
app.use((err,req,res,_next)=>{const requestId=cryptoRandomId();const details={message:String(err?.message||""),code:String(err?.code||""),constraint:String(err?.constraint||"")};if(process.env.NODE_ENV==="production")console.error(`[${requestId}] ${req.method} ${req.path}`,details);else console.error(`[${requestId}] ${req.method} ${req.path}`,{...details,stack:err?.stack});const status=Number(err?.statusCode||500);const publicCode=status<500?String(err?.code||err?.message||"request_failed"):"server_error";res.status(status).json({ok:false,error:publicCode,requestId,message:status<500?String(err?.message||publicCode):(process.env.NODE_ENV==="production"?"Falha interna no servidor.":String(err.message||err))});});
function cryptoRandomId(){try{return require("crypto").randomUUID();}catch{return String(Date.now());}}

let initializePromise = null;
async function initialize(){
 if (!initializePromise) initializePromise = (async()=>{
  await migrate();
  v2.garantirBanco(); // migração v2 na subida, sem derrubar o servidor se falhar (rotas v2 = 503 {erro} até o banco estar pronto)
  await store.ensureClientCodes();
  await store.ensureProjectCustomerLinks();
  // Restauracoes exigem procedimento operacional explicito e backup externo.
  // A inicializacao nunca pode importar um snapshot embarcado no repositório.
  return true;
 })().catch(e=>{ initializePromise=null; throw e; });
 return initializePromise;
}
async function start(){ await initialize(); require("./v2/api/fiscal").iniciarBuscaAutomatica(); server.listen(PORT,"0.0.0.0",()=>console.log(`Lumeris ERP online na porta ${PORT} - PostgreSQL autoritativo + polling adaptativo.`));}
async function shutdown(signal){console.log(`${signal}: encerrando servidor com segurança...`);server.close(async()=>{try{await db().end();}catch{}process.exit(0);});setTimeout(()=>process.exit(1),10000).unref();}
process.on("SIGTERM",()=>shutdown("SIGTERM"));
process.on("SIGINT",()=>shutdown("SIGINT"));
if (require.main === module) start().catch(e=>{console.error("Falha ao iniciar:",e.message);process.exit(1);});
module.exports = { app, initialize };
