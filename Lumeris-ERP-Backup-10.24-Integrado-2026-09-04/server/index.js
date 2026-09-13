"use strict";
const fs=require("fs"), path=require("path"), http=require("http"), express=require("express"), cors=require("cors");
const {Server}=require("socket.io");
function loadEnv(){const p=path.resolve(process.cwd(),".env"); if(!fs.existsSync(p))return; for(const line of fs.readFileSync(p,"utf8").split(/\r?\n/)){const m=line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/); if(!m||process.env[m[1]]!==undefined)continue; let v=m[2]; if((v.startsWith('"')&&v.endsWith('"'))||(v.startsWith("'")&&v.endsWith("'")))v=v.slice(1,-1); process.env[m[1]]=v;}}
loadEnv();
const {db,migrate,createListener,DB_SCHEMA}=require("./core/database");
const store=require("./core/state-store");
const auth=require("./core/auth");
const contaAzul=require("./integrations/conta-azul");
const {createCollaborationManager}=require("./enterprise/collaboration");
const app=express(), server=http.createServer(app); const PORT=Number(process.env.PORT||8787);
const origins=new Set(String(process.env.WEB_ORIGIN||"http://localhost:5173").split(",").map(x=>x.trim()).filter(Boolean));
const allow=(origin,cb)=>cb(null,!origin||origins.has(origin));
app.disable("x-powered-by");
app.use((req,res,next)=>{res.setHeader("X-Content-Type-Options","nosniff");res.setHeader("X-Frame-Options","DENY");res.setHeader("Referrer-Policy","strict-origin-when-cross-origin");res.setHeader("Permissions-Policy","camera=(), microphone=(), geolocation=(self)");next();});
app.use(cors({origin:allow,credentials:true})); app.use(express.json({limit:"8mb"})); app.use(express.text({type:["text/plain","application/*+json"],limit:"8mb"}));
const io=new Server(server,{path:"/realtime",cors:{origin:allow,credentials:true},transports:["websocket","polling"]});
io.use(async(socket,next)=>{try{const u=await auth.validate(socket.handshake.auth?.token||""); if(!u)return next(new Error("authentication_required")); socket.data.auth=u; next();}catch{next(new Error("authentication_required"));}});
const collaboration=createCollaborationManager(io);
io.on("connection",async socket=>{collaboration.registerSocket(socket); const m=await store.meta().catch(()=>({revision:0,version:"0:",updatedAt:""})); const actorId=String(socket.data.auth?.sub||""); if(actorId) socket.join(`user:${actorId}`); if(socket.data.auth?.role === "administrador") socket.join("role:administrador"); socket.emit("realtime:ready",m); socket.emit("state:heartbeat",m);});
setInterval(async()=>{try{io.emit("state:heartbeat",await store.meta());}catch{}},30000).unref();

app.get("/health",async(_req,res)=>{try{await db().query("select 1");res.json({ok:true,service:"lumeris-erp-realtime-v2",storage:"postgresql",dbSchema:DB_SCHEMA,realtime:"postgres-listen-notify",...(await store.meta())});}catch(e){res.status(503).json({ok:false,error:e.message});}});
app.get("/api/health",async(req,res)=>{try{await db().query("select 1");res.json({ok:true,service:"lumeris-erp-realtime-v2",storage:"postgresql",dbSchema:DB_SCHEMA,protocolVersion:store.PROTOCOL_VERSION,...(await store.meta())});}catch(e){res.status(503).json({ok:false,error:e.message});}});
app.post("/api/auth/login",auth.login);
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

function readableFields(identity){
 if(identity?.role==="administrador")return null;
 const scopes=["crm","vendas","financeiro","protocolo","estoque","projetos"].filter(scope=>auth.canScope(identity,scope));
 return [...new Set(["users","maintenance",...store.fieldsForScopes(scopes)])];
}
function requestedReadableFields(identity,requested=null){
 const allowed=readableFields(identity);
 if(!allowed)return requested;
 if(!Array.isArray(requested)||!requested.length)return allowed;
 const set=new Set(allowed); return requested.filter(field=>set.has(field));
}

app.get("/api/sync",async(req,res,next)=>{try{const actorId=String(req.auth?.sub||""); const role=String(req.auth?.role||""); const m=await store.meta(); const maintenance=(await store.getStateForActor(["maintenance"],actorId,false,db(),role)).maintenance||{enabled:false,message:""}; const known=Number(req.query.knownRevision??-1); if(known===m.revision)return res.json({ok:true,notModified:true,maintenance,protocolVersion:store.PROTOCOL_VERSION,...m}); if(String(req.query.maintenance||"")==="1")return res.json({ok:true,maintenance,protocolVersion:store.PROTOCOL_VERSION,...m}); if(known>=0&&String(req.query.partial||"")==="fields-v1"){const changed=await store.changedFieldsSince(known,actorId,role); const fields=requestedReadableFields(req.auth,changed); if(fields.length)return res.json({ok:true,initialized:true,partial:"fields-v1",changedFields:fields,data:await store.getStateForActor(fields,actorId,false,db(),role),maintenance,protocolVersion:store.PROTOCOL_VERSION,...m}); return res.json({ok:true,notModified:true,maintenance,protocolVersion:store.PROTOCOL_VERSION,...m});} const fields=requestedReadableFields(req.auth); res.json({ok:true,initialized:m.revision>0,data:await store.getStateForActor(fields,actorId,false,db(),role),maintenance,protocolVersion:store.PROTOCOL_VERSION,...m});}catch(e){next(e);}});
app.post("/api/sync",async(req,res,next)=>{try{const body=typeof req.body==="string"?JSON.parse(req.body||"{}"):req.body||{}; if(Number(body.protocolVersion||0)!==store.PROTOCOL_VERSION)return res.status(409).json({ok:false,error:"client_update_required",protocolVersion:store.PROTOCOL_VERSION}); const scopes=Array.isArray(body.scopes)?body.scopes:[body.scopes].filter(Boolean); if(body.action==="sync.bootstrap"&&req.auth?.role!=="administrador")return res.status(403).json({ok:false,error:"admin_required"}); if(body.action!=="sync.bootstrap"&&!scopes.length)return res.status(400).json({ok:false,error:"scope_required"}); if(body.action!=="sync.bootstrap"&&!scopes.every(s=>auth.canScope(req.auth,s)))return res.status(403).json({ok:false,error:"scope_forbidden"}); const actor={...body,actorId:req.auth.sub,actorName:req.auth.name,actorUsername:req.auth.username,actorRole:req.auth.role}; let result; if(body.action==="sync.bootstrap")result=await store.bootstrap(body.data||{},actor); else if(body.action==="sync.merge")result=await store.merge(actor); else if(body.action==="sync.patch")result=await store.applyPatch(actor); else return res.status(400).json({ok:false,error:"unsupported_action"}); res.json({...result,protocolVersion:store.PROTOCOL_VERSION});}catch(e){next(e);}});

app.get("/api/conta-azul/status",auth.requireScope("financeiro"),async(req,res,next)=>{try{res.json({ok:true,...(await contaAzul.status())});}catch(e){next(e);}});
app.post("/api/conta-azul/connect",async(req,res,next)=>{try{if(String(req.auth?.role||"")!=="administrador")return res.status(403).json({ok:false,error:"forbidden"});res.json({ok:true,authorizationUrl:await contaAzul.createAuthorization({actorId:req.auth.sub})});}catch(e){next(e);}});
app.post("/api/conta-azul/sync",async(req,res,next)=>{try{if(String(req.auth?.role||"")!=="administrador"&&!auth.canScope(req.auth,"financeiro"))return res.status(403).json({ok:false,error:"scope_forbidden"});res.json({ok:true,snapshot:await contaAzul.syncFinancial()});}catch(e){next(e);}});
app.get("/api/conta-azul/financial",auth.requireScope("financeiro"),async(req,res,next)=>{try{res.json({ok:true,snapshot:await contaAzul.cachedFinancial()});}catch(e){next(e);}});
app.post("/api/conta-azul/disconnect",async(req,res,next)=>{try{if(String(req.auth?.role||"")!=="administrador")return res.status(403).json({ok:false,error:"forbidden"});await contaAzul.disconnect();res.json({ok:true});}catch(e){next(e);}});

app.get("/api/data",async(req,res,next)=>{try{res.json({ok:true,data:await store.getStateForActor(requestedReadableFields(req.auth),String(req.auth?.sub||""),false,db(),String(req.auth?.role||"")),...(await store.meta())});}catch(e){next(e);}});
app.get("/api/proposal-settings",async(req,res,next)=>{try{const data=await store.getStateForActor(["proposalPricingConfig"],String(req.auth?.sub||""),false,db(),String(req.auth?.role||"")); res.json({ok:true,proposalPricingConfig:data.proposalPricingConfig||{},...(await store.meta())});}catch(e){next(e);}});
app.post("/api/proposal-settings",async(req,res,next)=>{try{if(String(req.auth?.role||"")!=="administrador")return res.status(403).json({ok:false,error:"forbidden"}); const body=typeof req.body==="string"?JSON.parse(req.body||"{}"):req.body||{}; const result=await store.setProposalPricingConfig(body.proposalPricingConfig||body.value||{}, {mutationId:String(body.mutationId||""),clientId:String(body.clientId||""),actorId:String(req.auth?.sub||""),actorName:String(req.auth?.name||""),actorUsername:String(req.auth?.username||"")}); res.json({...result,protocolVersion:store.PROTOCOL_VERSION});}catch(e){next(e);}});

app.post("/api/sales/commit-flow",auth.requireScope("vendas"),async(req,res,next)=>{try{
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

app.post("/api/people/upsert",auth.requireScope("financeiro","protocolo","projetos","crm"),async(req,res,next)=>{try{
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

const dataRoutes={people:["people",["financeiro","protocolo","projetos","crm"]],stockItems:["stockItems",["estoque"]],stock:["stockItems",["estoque"]],transactions:["transactions",["financeiro"]],sales:["sales",["vendas"]],opportunities:["opportunities",["crm"]],users:["users",[]],projects:["projects",["projetos","financeiro"]],invoices:["invoices",["financeiro"]],protocols:["protocols",["protocolo"]],pipelines:["crmPipelines",["crm"]]};
for(const [route,[field,scopes]] of Object.entries(dataRoutes)) app.get(`/api/data/${route}`,async(req,res,next)=>{try{if(scopes.length&&!scopes.some(scope=>auth.canScope(req.auth,scope)))return res.status(403).json({ok:false,error:"scope_forbidden"});const d=await store.getStateForActor([field],String(req.auth?.sub||""),false,db(),String(req.auth?.role||""));res.json({ok:true,data:d[field]||[],[field]:d[field]||[]});}catch(e){next(e);}});

function mount(route,handler,guard=null){app.all(route,...(guard?[guard]:[]),async(req,res,next)=>{try{await handler(req,res);}catch(e){next(e);}});}
const proposalGuard=auth.requireScope("crm","vendas");
mount("/api/proposals/generate",require("./api/proposal-generate"),proposalGuard); mount("/api/proposal-generate",require("./api/proposal-generate"),proposalGuard); mount("/api/proposal/generate",require("./api/proposal-generate"),proposalGuard);
app.get("/api/proposals",(_req,res)=>res.json({ok:true,generate:"/api/proposals/generate",types:["IE","IEP","IEV","MN"]}));
for(const name of ["health","inter","receita","santander"]){try{mount(`/api/bank/${name}`,require(`./api/bank/${name}`),auth.requireScope("financeiro"));}catch{}}

app.post("/api/admin/backups",async(req,res,next)=>{try{if(req.auth.role!=="administrador")return res.status(403).json({ok:false,error:"forbidden"}); const b=await store.backup();res.json({ok:true,backup:b});}catch(e){next(e);}});

const dist=path.resolve(process.cwd(),"dist"); app.use(express.static(dist,{index:false,maxAge:"1h"})); app.get("*",(req,res,next)=>{if(req.path.startsWith("/api/")||req.path==="/health")return next(); const index=path.join(dist,"index.html"); if(fs.existsSync(index))return res.sendFile(index); next();});
app.use((err,req,res,_next)=>{const requestId=cryptoRandomId(); console.error(`[${requestId}] ${req.method} ${req.originalUrl}`, {message:err?.message,code:err?.code,detail:err?.detail,constraint:err?.constraint,stack:err?.stack}); res.status(500).json({ok:false,error:"server_error",requestId,message:process.env.NODE_ENV==="production"?"Falha interna no servidor.":String(err.message||err)});});
function cryptoRandomId(){try{return require("crypto").randomUUID();}catch{return String(Date.now());}}

async function start(){await migrate(); const seeded=await store.seedIfEmpty(); if(seeded)console.log("Banco inicializado com os dados preservados do backup atual."); const crmMigration=await store.migratePrivateCrmToShared(); if(crmMigration?.applied)console.log(`CRM corporativo consolidado: ${crmMigration.changed} campos.`); const financeMigration=await store.migrateFinancePayablesV23(); if(financeMigration?.applied) console.log(`Migração financeira v2.3 aplicada: ${financeMigration.transactionsAdded} contas a pagar e ${financeMigration.peopleAdded} fornecedores adicionados.`); const backupMigration=await store.migrateBackupSnapshotV243(); if(backupMigration?.applied) console.log(`Backup 2026-09-08 aplicado: ${backupMigration.restoredFields} campos restaurados na revisão ${backupMigration.appliedRevision}.`); await createListener("lumeris_state_changed",payload=>{ if(payload?.privateUserId){ let target=io.to(`user:${payload.privateUserId}`); if(payload.adminVisible) target=target.to("role:administrador"); target.emit("state:changed",payload); } else io.emit("state:changed",payload); }); server.listen(PORT,"0.0.0.0",()=>console.log(`Lumeris ERP online na porta ${PORT} - PostgreSQL autoritativo + realtime.`));}
start().catch(e=>{console.error("Falha ao iniciar:",e.message);process.exit(1);});
