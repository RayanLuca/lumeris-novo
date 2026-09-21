"use strict";
const crypto=require("crypto");
const {db,DB_SCHEMA}=require("../core/database");
const PROVIDER="conta_azul";
const API_BASE="https://api-v2.contaazul.com";
const TOKEN_URL=`${API_BASE}/oauth/token`;
const AUTHORIZE_URL="https://login.contaazul.com/#/oauth/authorize";

function requiredConfig(){
 const clientId=String(process.env.CONTA_AZUL_CLIENT_ID||"").trim();
 const clientSecret=String(process.env.CONTA_AZUL_CLIENT_SECRET||"").trim();
 const redirectUri=String(process.env.CONTA_AZUL_REDIRECT_URI||"").trim();
 return{clientId,clientSecret,redirectUri,configured:Boolean(clientId&&clientSecret&&redirectUri)};
}
function integrationSecret(){
 const value=String(process.env.CONTA_AZUL_TOKEN_SECRET||process.env.AUTH_SECRET||"").trim();
 if(value.length<24)throw new Error("Configure CONTA_AZUL_TOKEN_SECRET com pelo menos 24 caracteres.");
 return crypto.createHash("sha256").update(value).digest();
}
function encryptJson(value){
 const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv("aes-256-gcm",integrationSecret(),iv);
 const encrypted=Buffer.concat([cipher.update(JSON.stringify(value),"utf8"),cipher.final()]);
 return{v:1,iv:iv.toString("base64"),tag:cipher.getAuthTag().toString("base64"),data:encrypted.toString("base64")};
}
function decryptJson(payload){
 const decipher=crypto.createDecipheriv("aes-256-gcm",integrationSecret(),Buffer.from(payload.iv,"base64"));
 decipher.setAuthTag(Buffer.from(payload.tag,"base64"));
 return JSON.parse(Buffer.concat([decipher.update(Buffer.from(payload.data,"base64")),decipher.final()]).toString("utf8"));
}
async function saveTokens(tokens,actor={}){
 const normalized={access_token:tokens.access_token,refresh_token:tokens.refresh_token,token_type:tokens.token_type||"Bearer",expires_at:new Date(Date.now()+Math.max(60,Number(tokens.expires_in||3600))*1000).toISOString()};
 await db().query(`insert into ${DB_SCHEMA}.integration_connections(provider,encrypted_tokens,metadata,connected_by,connected_at,updated_at)
 values($1,$2::jsonb,$3::jsonb,$4,now(),now())
 on conflict(provider) do update set encrypted_tokens=excluded.encrypted_tokens,metadata=excluded.metadata,
 connected_by=coalesce(excluded.connected_by,${DB_SCHEMA}.integration_connections.connected_by),updated_at=now()`,
 [PROVIDER,JSON.stringify(encryptJson(normalized)),JSON.stringify({tokenType:normalized.token_type}),String(actor.actorId||"")]);
 return normalized;
}
async function loadTokens(){
 const r=await db().query(`select encrypted_tokens from ${DB_SCHEMA}.integration_connections where provider=$1`,[PROVIDER]);
 return r.rows[0]?decryptJson(r.rows[0].encrypted_tokens):null;
}
async function exchangeToken(body){
 const cfg=requiredConfig(); if(!cfg.configured)throw new Error("Credenciais Conta Azul não configuradas.");
 const basic=Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`).toString("base64");
 const response=await fetch(TOKEN_URL,{method:"POST",headers:{Authorization:`Basic ${basic}`,"Content-Type":"application/x-www-form-urlencoded",Accept:"application/json"},body:new URLSearchParams(body)});
 const json=await response.json().catch(()=>({}));
 if(!response.ok)throw new Error(json.error_description||json.message||json.error||`OAuth HTTP ${response.status}`);
 return json;
}
async function validAccessToken(){
 let tokens=await loadTokens(); if(!tokens)throw new Error("Conta Azul ainda não conectada.");
 const expires=Date.parse(tokens.expires_at||"");
 if(Number.isFinite(expires)&&expires>Date.now()+120000)return tokens.access_token;
 if(!tokens.refresh_token)throw new Error("Refresh token ausente. Reconecte a integração.");
 tokens=await saveTokens(await exchangeToken({grant_type:"refresh_token",refresh_token:tokens.refresh_token}));
 return tokens.access_token;
}
async function createAuthorization(actor={}){
 const cfg=requiredConfig(); if(!cfg.configured)throw new Error("Configure CLIENT_ID, CLIENT_SECRET e REDIRECT_URI.");
 const state=crypto.randomBytes(24).toString("hex");
 await db().query(`insert into ${DB_SCHEMA}.integration_oauth_states(state,provider,actor_id,expires_at) values($1,$2,$3,now()+interval '10 minutes')`,[state,PROVIDER,String(actor.actorId||"")]);
 const params=new URLSearchParams({response_type:"code",client_id:cfg.clientId,redirect_uri:cfg.redirectUri,state,scope:"openid profile aws.cognito.signin.user.admin"});
 return `${AUTHORIZE_URL}?${params.toString()}`;
}
async function handleCallback({code,state}){
 if(!code||!state)throw new Error("Callback sem code/state.");
 const found=await db().query(`delete from ${DB_SCHEMA}.integration_oauth_states where state=$1 and provider=$2 and expires_at>now() returning actor_id`,[String(state),PROVIDER]);
 if(!found.rows[0])throw new Error("State OAuth inválido ou expirado.");
 const cfg=requiredConfig();
 await saveTokens(await exchangeToken({code:String(code),grant_type:"authorization_code",redirect_uri:cfg.redirectUri}),{actorId:found.rows[0].actor_id});
}
async function apiGet(pathname,params={}){
 const token=await validAccessToken(),url=new URL(pathname,API_BASE);
 Object.entries(params).forEach(([k,v])=>{if(v===undefined||v===null||v==="")return;if(Array.isArray(v))v.forEach(x=>url.searchParams.append(k,String(x)));else url.searchParams.set(k,String(v));});
 const response=await fetch(url,{headers:{Authorization:`Bearer ${token}`,Accept:"application/json"}});
 const json=await response.json().catch(()=>({}));
 if(!response.ok)throw new Error(`${pathname}: ${json.message||json.error||json.detail||`HTTP ${response.status}`}`);
 return json;
}
async function paged(pathname,baseParams={}){
 const all=[];let page=1;const size=1000;
 for(let guard=0;guard<50;guard+=1){
  const body=await apiGet(pathname,{...baseParams,pagina:page,tamanho_pagina:size});
  const items=Array.isArray(body.itens)?body.itens:Array.isArray(body)?body:[];
  all.push(...items);
  const total=Number(body.itens_totais??body.total??all.length);
  if(!items.length||all.length>=total||items.length<size)break;
  page+=1;
 }
 return all;
}
const dateOnly=d=>d.toISOString().slice(0,10);
function financialRange(){const now=new Date();return{from:dateOnly(new Date(Date.UTC(now.getUTCFullYear()-2,now.getUTCMonth(),1))),to:dateOnly(new Date(Date.UTC(now.getUTCFullYear()+2,now.getUTCMonth()+1,0)))}}
function num(obj,paths){for(const path of paths){let v=obj;for(const p of path.split("."))v=v?.[p];const n=Number(v);if(Number.isFinite(n))return n}return 0}
function str(obj,keys){for(const k of keys){const v=obj?.[k];if(v!==undefined&&v!==null&&String(v).trim())return String(v)}return""}
function normalizeFinancialItem(item,type){
 const amount=num(item,["valor_liquido","valor","valor_bruto","saldo","detalhe_valor.valor_liquido","detalhe_valor.valor_bruto"]);
 const rawStatus=str(item,["status","situacao","estado"]).toUpperCase();
 const paid=["PAGO","RECEBIDO","QUITADO","LIQUIDADO","BAIXADO"].some(k=>rawStatus.includes(k));
 return{externalId:str(item,["id","uuid","id_evento","id_parcela","id_legado"]),type,description:str(item,["descricao","observacao","nome","titulo"])||(type==="receber"?"Conta a receber":"Conta a pagar"),amount,dueDate:str(item,["data_vencimento","vencimento","data_competencia"]),paidDate:str(item,["data_pagamento","data_baixa"]),status:paid?(type==="receber"?"recebido":"pago"):"aberto",raw:item};
}
async function safeGet(label,fn){try{return{ok:true,data:await fn()}}catch(error){return{ok:false,error:`${label}: ${error.message}`,data:[]}}}
async function syncFinancial(){
 const range=financialRange();
 const accountsR=await safeGet("contas financeiras",()=>paged("/v1/conta-financeira",{apenas_ativo:true}));
 const accounts=accountsR.data,balances={};
 for(let i=0;i<accounts.length;i+=5){
  const rows=await Promise.all(accounts.slice(i,i+5).map(async a=>{const id=a.id||a.uuid;if(!id)return null;try{const b=await apiGet(`/v1/conta-financeira/${encodeURIComponent(id)}/saldo-atual`);return[String(id),Number(b.saldo_atual||0)]}catch{return[String(id),0]}}));
  rows.filter(Boolean).forEach(([id,v])=>balances[id]=v);
 }
 const recvR=await safeGet("contas a receber",()=>paged("/v1/financeiro/eventos-financeiros/contas-a-receber/buscar",{data_vencimento_de:range.from,data_vencimento_ate:range.to}));
 const payR=await safeGet("contas a pagar",()=>paged("/v1/financeiro/eventos-financeiros/contas-a-pagar/buscar",{data_vencimento_de:range.from,data_vencimento_ate:range.to}));
 const centerR=await safeGet("centros de custo",()=>paged("/v1/centro-de-custo",{}));
 const catR=await safeGet("categorias",()=>paged("/v1/categorias",{}));
 const receivables=recvR.data.map(x=>normalizeFinancialItem(x,"receber")),payables=payR.data.map(x=>normalizeFinancialItem(x,"pagar"));
 const summary={bankBalance:Object.values(balances).reduce((a,b)=>a+Number(b||0),0),receivableOpen:receivables.filter(x=>x.status==="aberto").reduce((a,x)=>a+x.amount,0),payableOpen:payables.filter(x=>x.status==="aberto").reduce((a,x)=>a+x.amount,0),receivablePaid:receivables.filter(x=>x.status==="recebido").reduce((a,x)=>a+x.amount,0),payablePaid:payables.filter(x=>x.status==="pago").reduce((a,x)=>a+x.amount,0),accounts:accounts.length,receivables:receivables.length,payables:payables.length};
 summary.projectedCash=summary.bankBalance+summary.receivableOpen-summary.payableOpen;
 const snapshot={provider:PROVIDER,syncedAt:new Date().toISOString(),range,summary,accounts,balances,receivables,payables,costCenters:centerR.data,categories:catR.data,warnings:[accountsR,recvR,payR,centerR,catR].filter(x=>!x.ok).map(x=>x.error)};
 await db().query(`insert into ${DB_SCHEMA}.integration_cache(provider,cache_key,data,synced_at) values($1,'financial',$2::jsonb,now()) on conflict(provider,cache_key) do update set data=excluded.data,synced_at=now()`,[PROVIDER,JSON.stringify(snapshot)]);
 return snapshot;
}
async function cachedFinancial(){const r=await db().query(`select data,synced_at from ${DB_SCHEMA}.integration_cache where provider=$1 and cache_key='financial'`,[PROVIDER]);return r.rows[0]?{...r.rows[0].data,syncedAt:r.rows[0].synced_at}:null}
async function status(){const cfg=requiredConfig(),r=await db().query(`select connected_at,updated_at from ${DB_SCHEMA}.integration_connections where provider=$1`,[PROVIDER]),cache=await cachedFinancial();return{configured:cfg.configured,connected:Boolean(r.rows[0]),connectedAt:r.rows[0]?.connected_at||null,tokenUpdatedAt:r.rows[0]?.updated_at||null,lastSyncAt:cache?.syncedAt||null,summary:cache?.summary||null,warnings:cache?.warnings||[]}}
async function disconnect(){await db().query(`delete from ${DB_SCHEMA}.integration_connections where provider=$1`,[PROVIDER]);await db().query(`delete from ${DB_SCHEMA}.integration_cache where provider=$1`,[PROVIDER])}
module.exports={requiredConfig,createAuthorization,handleCallback,syncFinancial,cachedFinancial,status,disconnect};
