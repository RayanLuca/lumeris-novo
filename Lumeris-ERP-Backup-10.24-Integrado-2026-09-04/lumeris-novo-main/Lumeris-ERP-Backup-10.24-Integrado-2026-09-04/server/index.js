"use strict";
const fs=require("fs"), path=require("path"), http=require("http"), express=require("express"), cors=require("cors");
const {Server}=require("socket.io");
function loadEnv(){const p=path.resolve(process.cwd(),".env"); if(!fs.existsSync(p))return; for(const line of fs.readFileSync(p,"utf8").split(/\r?\n/)){const m=line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/); if(!m||process.env[m[1]]!==undefined)continue; let v=m[2]; if((v.startsWith('"')&&v.endsWith('"'))||(v.startsWith("'")&&v.endsWith("'")))v=v.slice(1,-1); process.env[m[1]]=v;}}
loadEnv();
const {db,migrate,createListener,DB_SCHEMA}=require("./core/database");
const store=require("./core/state-store");
const auth=require("./core/auth");
const contaAzul=require("./integrations/conta-azul");
const app=express(), server=http.createServer(app); const PORT=Number(process.env.PORT||8787);
const origins=new Set(String(process.env.WEB_ORIGIN||"http://localhost:5173").split(",").map(x=>x.trim()).filter(Boolean));
const allow=(origin,cb)=>cb(null,!origin||origins.has(origin));
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use((req,res,next)=>{
 res.setHeader("X-Content-Type-Options","nosniff");
 res.setHeader("X-Frame-Options","DENY");
 res.setHeader("Referrer-Policy","strict-origin-when-cross-origin");
 res.setHeader("Permissions-Policy","camera=(), microphone=(), geolocation=()");
 if(process.env.NODE_ENV === "production") res.setHeader("Strict-Transport-Security","max-age=31536000; includeSubDomains");
 next();
});
app.use(cors({origin:allow,credentials:true})); app.use(express.json({limit:"35mb"})); app.use(express.text({type:["text/plain","application/*+json"],limit:"35mb"}));

// Proteção simples contra brute force no login, sem depender de estado externo.
const loginAttempts=new Map();
function loginRateLimit(req,res,next){
 const now=Date.now(), windowMs=15*60*1000, max=10;
 const key=String(req.ip||req.socket?.remoteAddress||"unknown");
 const item=loginAttempts.get(key)||{count:0,resetAt:now+windowMs};
 if(now>=item.resetAt){item.count=0;item.resetAt=now+windowMs;}
 item.count++; loginAttempts.set(key,item);
 res.setHeader("X-RateLimit-Limit",String(max));
 res.setHeader("X-RateLimit-Remaining",String(Math.max(0,max-item.count)));
 if(item.count>max) return res.status(429).json({ok:false,error:"too_many_login_attempts",retryAfterSeconds:Math.ceil((item.resetAt-now)/1000)});
 next();
}
setInterval(()=>{const now=Date.now();for(const [k,v] of loginAttempts)if(now>=v.resetAt)loginAttempts.delete(k);},15*60*1000).unref();
const io=new Server(server,{path:"/realtime",cors:{origin:allow,credentials:true},transports:["websocket","polling"]});
io.use(async(socket,next)=>{try{const u=await auth.validate(socket.handshake.auth?.token||""); if(!u)return next(new Error("authentication_required")); socket.data.auth=u; next();}catch{next(new Error("authentication_required"));}});
io.on("connection",async socket=>{const m=await store.meta().catch(()=>({revision:0,version:"0:",updatedAt:""})); const actorId=String(socket.data.auth?.sub||""); if(actorId) socket.join(`user:${actorId}`); if(socket.data.auth?.role === "administrador") socket.join("role:administrador"); socket.emit("realtime:ready",m); socket.emit("state:heartbeat",m);});
setInterval(async()=>{try{io.emit("state:heartbeat",await store.meta());}catch{}},30000).unref();

app.get("/health",async(_req,res)=>{try{await db().query("select 1");res.json({ok:true,service:"lumeris-erp-realtime-v2",storage:"postgresql",dbSchema:DB_SCHEMA,realtime:"postgres-listen-notify",...(await store.meta())});}catch(e){res.status(503).json({ok:false,error:e.message});}});
app.get("/api/health",async(req,res)=>{try{await db().query("select 1");res.json({ok:true,service:"lumeris-erp-realtime-v2",storage:"postgresql",dbSchema:DB_SCHEMA,protocolVersion:store.PROTOCOL_VERSION,...(await store.meta())});}catch(e){res.status(503).json({ok:false,error:e.message});}});
app.get("/ready",async(_req,res)=>{try{const started=Date.now();await db().query("select 1");const meta=await store.meta();res.json({ok:true,ready:true,database:"ok",realtime:"ok",latencyMs:Date.now()-started,...meta});}catch(e){res.status(503).json({ok:false,ready:false,error:"dependency_unavailable"});}});

app.get("/api/auth/status",(_req,res)=>{
 const initialPassword=String(process.env.INITIAL_ADMIN_PASSWORD||process.env.ADMIN_PASSWORD||"");
 const initialUsername=String(process.env.INITIAL_ADMIN_USERNAME||process.env.ADMIN_USERNAME||"adm").trim();
 const recoveryFlag=String(process.env.ADMIN_RECOVERY_ENABLED||"").trim().toLowerCase()==="true";
 res.json({ok:true,environment:process.env.VERCEL?"vercel":"node",databaseConfigured:Boolean(String(process.env.DATABASE_URL||process.env.POSTGRES_URL||"").trim()),authSecretConfigured:Boolean(String(process.env.AUTH_SECRET||"").trim()),adminUsernameConfigured:Boolean(initialUsername),adminPasswordConfigured:Boolean(initialPassword),adminRecoveryEnabled:recoveryFlag||(Boolean(process.env.VERCEL)&&Boolean(initialPassword))});
});
app.post("/api/auth/login",loginRateLimit,auth.login);
app.get("/api/conta-azul/callback",async(req,res)=>{
 try{
  await contaAzul.handleCallback({code:req.query.code,state:req.query.state});
  const target=String(process.env.WEB_ORIGIN||"http://localhost:5173").split(",")[0].trim();
  res.redirect(`${target}/?contaAzul=connected`);
 }catch(error){
  console.error("Conta Azul callback:",error.message);
  const target=String(process.env.WEB_ORIGIN||"http://localhost:5173").split(",")[0].trim();
  res.redirect(`${target}/?contaAzul=error&message=${encodeURIComponent(error.message)}`);
 }
});
app.use("/api",auth.middleware);

app.get("/api/sync",async(req,res,next)=>{try{const actorId=String(req.auth?.sub||""); const m=await store.meta(); const maintenance=(await store.getStateForActor(["maintenance"],actorId,false,db(),String(req.auth?.role||""))).maintenance||{enabled:false,message:""}; const known=Number(req.query.knownRevision??-1); if(known===m.revision)return res.json({ok:true,notModified:true,maintenance,protocolVersion:store.PROTOCOL_VERSION,...m}); if(String(req.query.maintenance||"")==="1")return res.json({ok:true,maintenance,protocolVersion:store.PROTOCOL_VERSION,...m}); if(known>=0&&String(req.query.partial||"")==="fields-v1"){const fields=await store.changedFieldsSince(known,actorId,String(req.auth?.role||"")); if(fields.length)return res.json({ok:true,initialized:true,partial:"fields-v1",changedFields:fields,data:await store.getStateForActor(fields,actorId,false,db(),String(req.auth?.role||"")),maintenance,protocolVersion:store.PROTOCOL_VERSION,...m}); return res.json({ok:true,notModified:true,maintenance,protocolVersion:store.PROTOCOL_VERSION,...m});} res.json({ok:true,initialized:m.revision>0,data:await store.getStateForActor(null,actorId,false,db(),String(req.auth?.role||"")),maintenance,protocolVersion:store.PROTOCOL_VERSION,...m});}catch(e){next(e);}});
app.post("/api/sync",async(req,res,next)=>{try{const body=typeof req.body==="string"?JSON.parse(req.body||"{}"):req.body||{}; if(Number(body.protocolVersion||0)!==store.PROTOCOL_VERSION)return res.status(409).json({ok:false,error:"client_update_required",protocolVersion:store.PROTOCOL_VERSION}); const scopes=Array.isArray(body.scopes)?body.scopes:[body.scopes].filter(Boolean); if(body.action!=="sync.bootstrap"&&!scopes.every(s=>auth.canScope(req.auth,s)))return res.status(403).json({ok:false,error:"scope_forbidden"}); const actor={...body,actorId:req.auth.sub,actorName:req.auth.name,actorUsername:req.auth.username,actorRole:req.auth.role}; let result; if(body.action==="sync.bootstrap")result=await store.bootstrap(body.data||{},actor); else if(body.action==="sync.merge")result=await store.merge(actor); else if(body.action==="sync.patch")result=await store.applyPatch(actor); else return res.status(400).json({ok:false,error:"unsupported_action"}); res.json({...result,protocolVersion:store.PROTOCOL_VERSION});}catch(e){next(e);}});

app.get("/api/conta-azul/status",async(req,res,next)=>{try{res.json({ok:true,...(await contaAzul.status())});}catch(e){next(e);}});
app.post("/api/conta-azul/connect",async(req,res,next)=>{try{if(String(req.auth?.role||"")!=="administrador")return res.status(403).json({ok:false,error:"forbidden"});res.json({ok:true,authorizationUrl:await contaAzul.createAuthorization({actorId:req.auth.sub})});}catch(e){next(e);}});
app.post("/api/conta-azul/sync",async(req,res,next)=>{try{if(String(req.auth?.role||"")!=="administrador"&&!auth.canScope(req.auth,"financeiro"))return res.status(403).json({ok:false,error:"scope_forbidden"});res.json({ok:true,snapshot:await contaAzul.syncFinancial()});}catch(e){next(e);}});
app.get("/api/conta-azul/financial",async(req,res,next)=>{try{res.json({ok:true,snapshot:await contaAzul.cachedFinancial()});}catch(e){next(e);}});
app.post("/api/conta-azul/disconnect",async(req,res,next)=>{try{if(String(req.auth?.role||"")!=="administrador")return res.status(403).json({ok:false,error:"forbidden"});await contaAzul.disconnect();res.json({ok:true});}catch(e){next(e);}});

app.get("/api/data",async(req,res,next)=>{try{res.json({ok:true,data:await store.getStateForActor(null,String(req.auth?.sub||""),false,db(),String(req.auth?.role||"")),...(await store.meta())});}catch(e){next(e);}});
app.post("/api/crm/opportunities/:id/stage",async(req,res,next)=>{try{
 if(!auth.canScope(req.auth,"crm")) return res.status(403).json({ok:false,error:"scope_forbidden"});
 const body=typeof req.body==="string"?JSON.parse(req.body||"{}"):req.body||{};
 const result=await store.setOpportunityStageAtomic(req.params.id,body.stage,{
  mutationId:String(body.mutationId||""),clientId:String(body.clientId||""),actorId:String(req.auth?.sub||""),actorName:String(req.auth?.name||""),actorUsername:String(req.auth?.username||""),actorRole:String(req.auth?.role||"")
 });
 res.json({...result,protocolVersion:store.PROTOCOL_VERSION});
}catch(e){if(e?.statusCode)return res.status(e.statusCode).json({ok:false,error:e.message});next(e);}});

app.post("/api/crm/opportunities/:id/proposal-generation",async(req,res,next)=>{try{
 if(!auth.canScope(req.auth,"crm")) return res.status(403).json({ok:false,error:"scope_forbidden"});
 const body=typeof req.body==="string"?JSON.parse(req.body||"{}"):req.body||{};
 const result=await store.appendProposalGenerationEvent(req.params.id,body,{actorId:String(req.auth?.sub||""),actorName:String(req.auth?.name||""),actorUsername:String(req.auth?.username||""),actorRole:String(req.auth?.role||""),mutationId:String(body.id||body.mutationId||"")});
 res.json({...result,protocolVersion:store.PROTOCOL_VERSION});
}catch(e){if(e?.statusCode)return res.status(e.statusCode).json({ok:false,error:e.message});next(e);}});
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
app.post("/api/proposal-settings",async(req,res,next)=>{try{if(String(req.auth?.role||"")!=="administrador")return res.status(403).json({ok:false,error:"forbidden"}); const body=typeof req.body==="string"?JSON.parse(req.body||"{}"):req.body||{}; const result=await store.setProposalPricingConfig(body.proposalPricingConfig||body.value||{}, {mutationId:String(body.mutationId||""),clientId:String(body.clientId||""),actorId:String(req.auth?.sub||""),actorName:String(req.auth?.name||""),actorUsername:String(req.auth?.username||"")}); res.json({...result,protocolVersion:store.PROTOCOL_VERSION});}catch(e){next(e);}});

app.post("/api/sales/commit-flow",async(req,res,next)=>{try{
 const body=typeof req.body==="string"?JSON.parse(req.body||"{}"):req.body||{};
 const result=await store.commitRegisteredSaleFlow(body,{
  mutationId:String(body.mutationId||""),
  clientId:String(body.clientId||""),
  actorId:String(req.auth?.sub||""),
  actorName:String(req.auth?.name||""),
  actorUsername:String(req.auth?.username||"")
 });
 res.json({...result,protocolVersion:store.PROTOCOL_VERSION});
}catch(e){next(e);}});

app.post("/api/people/upsert",async(req,res,next)=>{try{
 const body=typeof req.body==="string"?JSON.parse(req.body||"{}"):req.body||{};
 const person=body.person||body.value||{};
 if(!person || !String(person.name||"").trim()) return res.status(400).json({ok:false,error:"person_name_required"});
 const result=await store.upsertSharedPerson(person,{
  mutationId:String(body.mutationId||""),
  clientId:String(body.clientId||""),
  actorId:String(req.auth?.sub||""),
  actorName:String(req.auth?.name||""),
  actorUsername:String(req.auth?.username||"")
 });
 res.json({...result,protocolVersion:store.PROTOCOL_VERSION});
}catch(e){next(e);}});

for(const [route,field] of Object.entries({people:"people",stockItems:"stockItems",stock:"stockItems",transactions:"transactions",sales:"sales",opportunities:"opportunities",users:"users",projects:"projects",invoices:"invoices",protocols:"protocols",pipelines:"crmPipelines"})) app.get(`/api/data/${route}`,async(req,res,next)=>{try{const d=await store.getStateForActor([field],String(req.auth?.sub||""),false,db(),String(req.auth?.role||""));res.json({ok:true,data:d[field]||[],[field]:d[field]||[]});}catch(e){next(e);}});

function mount(route,handler){app.all(route,async(req,res,next)=>{try{await handler(req,res);}catch(e){next(e);}});}
mount("/api/proposals/generate",require("./api/proposal-generate")); mount("/api/proposal-generate",require("./api/proposal-generate")); mount("/api/proposal/generate",require("./api/proposal-generate"));
app.get("/api/proposals",(_req,res)=>res.json({ok:true,generate:"/api/proposals/generate",types:["LE","LSS","LMN"]}));
for(const name of ["health","inter","receita","santander"]){try{mount(`/api/bank/${name}`,require(`./api/bank/${name}`));}catch{}}

app.post("/api/admin/backups",async(req,res,next)=>{try{if(req.auth.role!=="administrador")return res.status(403).json({ok:false,error:"forbidden"}); const b=await store.backup();res.json({ok:true,backup:b});}catch(e){next(e);}});

const dist=path.resolve(process.cwd(),"dist");
app.use(express.static(dist,{index:false,maxAge:0,setHeaders:(res,filePath)=>{
 if(/\.(?:html|js|css)$/i.test(filePath)) res.setHeader("Cache-Control","no-store, no-cache, must-revalidate");
}}));
app.get("*",(req,res,next)=>{if(req.path.startsWith("/api/")||req.path==="/health")return next(); const index=path.join(dist,"index.html"); if(fs.existsSync(index)){res.setHeader("Cache-Control","no-store, no-cache, must-revalidate");return res.sendFile(index);} next();});
app.use((err,req,res,_next)=>{const requestId=cryptoRandomId(); console.error(`[${requestId}] ${req.method} ${req.originalUrl}`, {message:err?.message,code:err?.code,detail:err?.detail,constraint:err?.constraint,stack:err?.stack}); const status=Number(err?.statusCode||500); const publicCode=status<500?String(err?.code||err?.message||"request_failed"):"server_error"; res.status(status).json({ok:false,error:publicCode,requestId,message:status<500?String(err?.message||publicCode):(process.env.NODE_ENV==="production"?"Falha interna no servidor.":String(err.message||err))});});
function cryptoRandomId(){try{return require("crypto").randomUUID();}catch{return String(Date.now());}}

let initializePromise = null;
async function initialize(){
 if (!initializePromise) initializePromise = (async()=>{
  await migrate();
  // Em funcoes serverless da Vercel cada cold start pode criar uma nova instancia.
  // Migracoes de dados/backup sao pesadas e nao devem bloquear login ou /api/sync.
  // Elas continuam no servidor Node local; na Vercel fazemos somente o schema idempotente.
  if (!process.env.VERCEL) {
   const seeded=await store.seedIfEmpty(); if(seeded)console.log("Banco inicializado com os dados preservados do backup atual.");
   const financeMigration=await store.migrateFinancePayablesV23(); if(financeMigration?.applied) console.log(`Migração financeira v2.3 aplicada: ${financeMigration.transactionsAdded} contas a pagar e ${financeMigration.peopleAdded} fornecedores adicionados.`);
   const backupMigration=await store.migrateBackupSnapshotV243(); if(backupMigration?.applied) console.log(`Backup 2026-09-08 aplicado: ${backupMigration.restoredFields} campos restaurados na revisão ${backupMigration.appliedRevision}.`);
  }
  return true;
 })().catch(e=>{ initializePromise=null; throw e; });
 return initializePromise;
}
async function start(){ await initialize(); await createListener("lumeris_state_changed",payload=>{ if(payload?.privateUserId){ let target=io.to(`user:${payload.privateUserId}`); if(payload.adminVisible) target=target.to("role:administrador"); target.emit("state:changed",payload); } else io.emit("state:changed",payload); }); server.listen(PORT,"0.0.0.0",()=>console.log(`Lumeris ERP online na porta ${PORT} - PostgreSQL autoritativo + realtime.`));}
async function shutdown(signal){console.log(`${signal}: encerrando servidor com segurança...`);server.close(async()=>{try{await db().end();}catch{}process.exit(0);});setTimeout(()=>process.exit(1),10000).unref();}
process.on("SIGTERM",()=>shutdown("SIGTERM"));
process.on("SIGINT",()=>shutdown("SIGINT"));
if (require.main === module) start().catch(e=>{console.error("Falha ao iniciar:",e.message);process.exit(1);});
module.exports = { app, initialize };
