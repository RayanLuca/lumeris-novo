"use strict";
const crypto=require("crypto");
const express=require("express");
const cors=require("cors");
const auth=require("./auth");
const store=require("./state-store");
const {db,ensureSchema}=require("../api/_lib/db");

const app=express();
const origins=new Set(String(process.env.WEB_ORIGIN||"http://localhost:5173").split(",").map(x=>x.trim()).filter(Boolean));
app.disable("x-powered-by"); app.set("trust proxy",1);
app.use((req,res,next)=>{res.setHeader("X-Content-Type-Options","nosniff");res.setHeader("X-Frame-Options","DENY");res.setHeader("Referrer-Policy","strict-origin-when-cross-origin");res.setHeader("Permissions-Policy","camera=(), microphone=(), geolocation=()");next();});
app.use(cors({origin:(origin,cb)=>cb(null,!origin||origins.has(origin)),credentials:true}));
app.use(express.json({limit:"35mb"}));

const attempts=new Map();
function rateLimit(req,res,next){const key=String(req.ip||"unknown"),now=Date.now(),item=attempts.get(key)||{count:0,reset:now+900000};if(now>item.reset){item.count=0;item.reset=now+900000;}item.count++;attempts.set(key,item);if(item.count>10)return res.status(429).json({ok:false,error:"too_many_attempts"});next();}
app.get(["/health","/api/health"],async(_req,res)=>{try{await ensureSchema();await db().query("select 1");res.json({ok:true,service:"lumeris-erp-v3",storage:"postgresql-single-state",protocolVersion:store.PROTOCOL_VERSION,...(await store.readRow())});}catch(error){res.status(503).json({ok:false,error:"database_unavailable"});}});
app.post("/api/auth/login",rateLimit,auth.login);
app.use("/api",auth.middleware);

app.get("/api/sync",async(req,res,next)=>{try{const row=await store.readRow();const data=store.sanitizeForActor(row.data,req.auth);const known=Number(req.query.knownRevision??-1);if(known===row.revision)return res.json({ok:true,notModified:true,maintenance:data.maintenance||{},protocolVersion:store.PROTOCOL_VERSION,...row,data:undefined});res.json({ok:true,initialized:row.revision>0,data,maintenance:data.maintenance||{},protocolVersion:store.PROTOCOL_VERSION,...row});}catch(error){next(error);}});
app.post("/api/sync",async(req,res,next)=>{try{const body=req.body||{};if(Number(body.protocolVersion)!==store.PROTOCOL_VERSION)return res.status(409).json({ok:false,error:"client_update_required",protocolVersion:store.PROTOCOL_VERSION});const scopes=(Array.isArray(body.scopes)?body.scopes:[body.scopes]).filter(Boolean);if(!scopes.every(scope=>auth.canScope(req.auth,scope)))return res.status(403).json({ok:false,error:"scope_forbidden"});if(body.action!=="sync.patch")return res.status(400).json({ok:false,error:"unsupported_action"});const result=await store.syncPatch(body,req.auth);res.status(result.ok?200:409).json({...result,protocolVersion:store.PROTOCOL_VERSION});}catch(error){next(error);}});

app.get("/api/proposal-settings",async(req,res,next)=>{try{const state=store.sanitizeForActor(await store.readState(),req.auth);res.json({ok:true,proposalPricingConfig:state.proposalPricingConfig||{},...(await store.readRow())});}catch(error){next(error);}});
app.post("/api/proposal-settings",async(req,res,next)=>{try{if(req.auth.role!=="administrador")return res.status(403).json({ok:false,error:"forbidden"});const value=req.body?.proposalPricingConfig||req.body?.value||{};const id=String(req.body?.mutationId||crypto.randomUUID());res.json(await store.atomicUpdate(req.auth,id,data=>{data.proposalPricingConfig=value;return["proposalPricingConfig"];}));}catch(error){next(error);}});
app.get("/api/sales/crm-won-opportunities",async(req,res,next)=>{try{if(!auth.canScope(req.auth,"vendas"))return res.status(403).json({ok:false,error:"scope_forbidden"});const state=store.sanitizeForActor(await store.readState(),req.auth);res.json({ok:true,opportunities:(state.opportunities||[]).filter(x=>["ganho","won","aprovado"].includes(String(x.stage||x.status||"").toLowerCase()))});}catch(error){next(error);}});
app.post("/api/sales/commit-flow",async(req,res,next)=>{try{if(!auth.canScope(req.auth,"vendas"))return res.status(403).json({ok:false,error:"scope_forbidden"});const body=req.body||{},id=String(body.mutationId||crypto.randomUUID());res.json(await store.atomicUpdate(req.auth,id,data=>{const changed=[];for(const field of ["sales","salesRankingEntries","projects","transactions"]){if(!Array.isArray(body[field]))continue;data[field]=body[field];changed.push(field);}return changed;}));}catch(error){next(error);}});
app.post("/api/people/upsert",async(req,res,next)=>{try{const person=req.body?.person||req.body?.value;if(!person?.id||!String(person.name||"").trim())return res.status(400).json({ok:false,error:"invalid_person"});const id=String(req.body?.mutationId||crypto.randomUUID());res.json(await store.atomicUpdate(req.auth,id,data=>{data.people=Array.isArray(data.people)?data.people:[];const i=data.people.findIndex(x=>String(x.id)===String(person.id));if(i>=0)data.people[i]=person;else data.people.push(person);return["people"];}));}catch(error){next(error);}});
app.post("/api/crm/opportunities/:id/stage",async(req,res,next)=>{try{if(!auth.canScope(req.auth,"crm"))return res.status(403).json({ok:false,error:"scope_forbidden"});const id=String(req.body?.mutationId||crypto.randomUUID());res.json(await store.atomicUpdate(req.auth,id,data=>{const item=(data.opportunities||[]).find(x=>String(x.id)===String(req.params.id));if(!item)return[];if(!["administrador","gerente_comercial"].includes(req.auth.role)&&String(item.ownerUserId)!==String(req.auth.sub))throw Object.assign(new Error("private_record_forbidden"),{statusCode:403});item.stage=req.body?.stage;item.updatedAt=new Date().toISOString();return["opportunities"];}));}catch(error){next(error);}});
app.post("/api/crm/opportunities/:id/proposal-generation",(_req,res)=>res.json({ok:true,recorded:true}));
app.get("/api/crm/proposal-stats",(_req,res)=>res.json({ok:true,total:0,byType:{},byUser:[]}));
app.get("/api/conta-azul/status",(_req,res)=>res.json({ok:true,connected:false,configured:false}));
app.get("/api/conta-azul/financial",(_req,res)=>res.json({ok:true,snapshot:null}));
app.post("/api/conta-azul/:action",(_req,res)=>res.status(501).json({ok:false,error:"integration_not_configured"}));
for(const [route,field] of Object.entries({people:"people",stockItems:"stockItems",transactions:"transactions",sales:"sales",opportunities:"opportunities",users:"users",projects:"projects",invoices:"invoices",protocols:"protocols",pipelines:"crmPipelines"}))app.get(`/api/data/${route}`,async(req,res,next)=>{try{const state=store.sanitizeForActor(await store.readState(),req.auth);res.json({ok:true,data:state[field]||[],[field]:state[field]||[]});}catch(error){next(error);}});

const proposalHandler=require("./proposal-route");
app.post(["/api/proposals/generate","/api/proposal-generate","/api/proposal/generate"],proposalHandler);
app.get("/api/proposals",(_req,res)=>res.json({ok:true,types:["LE","LSS","LMN"]}));
app.use((error,req,res,_next)=>{const requestId=crypto.randomUUID();console.error(requestId,req.method,req.originalUrl,error.message);const status=Number(error.statusCode||500);res.status(status).json({ok:false,error:status<500?error.message:"server_error",requestId});});
module.exports={app};
