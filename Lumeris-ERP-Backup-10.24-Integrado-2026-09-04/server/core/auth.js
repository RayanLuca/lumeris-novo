"use strict";
const crypto = require("crypto");
const store = require("./state-store");
const TTL = Number(process.env.AUTH_TOKEN_TTL_SECONDS || 8*60*60);
const LOGIN_WINDOW_MS = Number(process.env.LOGIN_RATE_WINDOW_MS || 15*60*1000);
const LOGIN_MAX_ATTEMPTS = Number(process.env.LOGIN_RATE_MAX_ATTEMPTS || 10);
const loginAttempts = new Map();
function secret(){ const s=String(process.env.AUTH_SECRET||"").trim(); if(!s) throw new Error("AUTH_SECRET obrigatorio."); return s; }
function b64(v){return Buffer.from(JSON.stringify(v)).toString("base64url");}
function sign(v){return crypto.createHmac("sha256",secret()).update(v).digest("base64url");}
function issue(user){const now=Math.floor(Date.now()/1000); const payload={sub:String(user.id||""),username:String(user.username||"").toLowerCase(),name:String(user.name||user.username||""),role:String(user.role||"usuario"),sectors:Array.isArray(user.sectors)?user.sectors:[],iat:now,exp:now+TTL}; const body=`${b64({alg:"HS256",typ:"JWT"})}.${b64(payload)}`; return `${body}.${sign(body)}`;}
function verify(token){try{const p=String(token||"").split("."); if(p.length!==3)return null; const expected=sign(`${p[0]}.${p[1]}`); if(expected.length!==p[2].length||!crypto.timingSafeEqual(Buffer.from(expected),Buffer.from(p[2])))return null; const payload=JSON.parse(Buffer.from(p[1],"base64url").toString("utf8")); if(Number(payload.exp||0)<=Math.floor(Date.now()/1000))return null; return payload;}catch{return null;}}
function hash(password,salt){return crypto.createHash("sha256").update(`${salt}:${password}`,"utf8").digest("hex");}
async function allUsers(){const s=await store.getState(["users"],true); return Array.isArray(s.users)?s.users:[];}
async function validate(token){const p=verify(token); if(!p)return null; const users=await allUsers(); if(!users.length)return p; const u=users.find(x=>String(x.id||"")===String(p.sub||"")); if(!u||!u.active)return null; return {...p,username:String(u.username||p.username||"").toLowerCase(),name:String(u.name||p.name||""),role:String(u.role||p.role||"usuario"),sectors:Array.isArray(u.sectors)?u.sectors:[]};}
async function login(req,res){
 const username=String(req.body?.username||"").trim().toLowerCase(), password=String(req.body?.password||"");
 if(!username||!password)return res.status(400).json({ok:false,error:"credentials_required"});
 const attemptKey=`${String(req.ip||req.socket?.remoteAddress||"unknown")}:${username}`;
 const now=Date.now();
 const attempt=loginAttempts.get(attemptKey);
 if(attempt&&attempt.resetAt>now&&attempt.count>=LOGIN_MAX_ATTEMPTS){
  res.setHeader("Retry-After",String(Math.ceil((attempt.resetAt-now)/1000)));
  return res.status(429).json({ok:false,error:"too_many_login_attempts"});
 }
 const users=await allUsers();
 const u=users.find(x=>String(x.username||"").trim().toLowerCase()===username||String(x.name||"").trim().toLowerCase()===username);
 if(u&&u.active&&u.salt&&u.passwordHash&&hash(password,u.salt)===String(u.passwordHash)){
  loginAttempts.delete(attemptKey);
  return res.json({ok:true,token:issue(u),expiresIn:TTL,user:{id:u.id,username:u.username,name:u.name,role:u.role,sectors:u.sectors||[],active:true}});
 }

 // Recuperação administrativa explícita. Não altera hash/senha persistidos.
 // Requer ADMIN_RECOVERY_ENABLED=true + INITIAL_ADMIN_PASSWORD no ambiente.
 const recoveryEnabled=String(process.env.ADMIN_RECOVERY_ENABLED||"").trim().toLowerCase()==="true";
 const iu=String(process.env.INITIAL_ADMIN_USERNAME||"adm").trim().toLowerCase();
 const ip=String(process.env.INITIAL_ADMIN_PASSWORD||"");
 if(recoveryEnabled&&ip&&username===iu&&password===ip){
  loginAttempts.delete(attemptKey);
  const existingAdmin=users.find(x=>String(x.username||"").trim().toLowerCase()===iu&&String(x.role||"")==="administrador"&&x.active!==false);
  const admin=existingAdmin||{id:"master-adm",username:iu,name:"Administrador",role:"administrador",sectors:["financeiro","comercial","vendas","projetos","instaladores","engenharia","diretoria"],active:true};
  return res.json({ok:true,token:issue(admin),expiresIn:TTL,user:{id:admin.id,username:admin.username,name:admin.name,role:admin.role,sectors:admin.sectors||[],active:true},recovery:true,bootstrap:!existingAdmin});
 }

 // Bootstrap inicial somente quando ainda não há usuários.
 if(!users.length&&ip&&username===iu&&password===ip){
  loginAttempts.delete(attemptKey);
  const admin={id:"master-adm",username:iu,name:"Administrador",role:"administrador",sectors:["financeiro","comercial","vendas","projetos","instaladores","engenharia","diretoria"],active:true};
  return res.json({ok:true,token:issue(admin),expiresIn:TTL,user:admin,bootstrap:true});
 }
 const next=attempt&&attempt.resetAt>now?{count:attempt.count+1,resetAt:attempt.resetAt}:{count:1,resetAt:now+LOGIN_WINDOW_MS};
 loginAttempts.set(attemptKey,next);
 return res.status(401).json({ok:false,error:"invalid_credentials"});
}
async function middleware(req,res,next){try{const h=String(req.headers.authorization||""); const a=await validate(h.startsWith("Bearer ")?h.slice(7):""); if(!a)return res.status(401).json({ok:false,error:"authentication_required"}); req.auth=a; next();}catch(e){next(e);}}
function canScope(auth,scope){if(auth?.role==="administrador")return true; const s=new Set(auth?.sectors||[]); if(scope==="crm"||scope==="vendas")return ["comercial","vendas","diretoria"].some(x=>s.has(x)); if(scope==="financeiro")return ["financeiro","diretoria"].some(x=>s.has(x)); if(["protocolo","estoque","projetos"].includes(scope))return ["projetos","engenharia","instaladores","diretoria"].some(x=>s.has(x)); if(scope==="config")return false; return false;}
function requireScope(...scopes){return(req,res,next)=>scopes.some(scope=>canScope(req.auth,scope))?next():res.status(403).json({ok:false,error:"scope_forbidden"});}
module.exports={issue,verify,validate,login,middleware,canScope,requireScope};
