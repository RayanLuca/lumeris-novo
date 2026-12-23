"use strict";
const crypto = require("crypto");
const store = require("./state-store");
const acessos = require("../../src/acessos");
// Acesso por funcionalidade (campo views): os setores passam a ser só um reflexo dela.
function acessoDe(u){const telas=acessos.telasDe(u);return telas?{views:telas,sectors:acessos.setoresDasTelas(telas)}:{sectors:Array.isArray(u?.sectors)?u.sectors:[]};}
const TTL = Number(process.env.AUTH_TOKEN_TTL_SECONDS || 8*60*60);
const ISSUER = "lumeris-erp";
const AUDIENCE = "lumeris-web";
const SCRYPT_N = 16384, SCRYPT_R = 8, SCRYPT_P = 1, SCRYPT_KEYLEN = 32;
const SESSION_COOKIE = "lumeris_session";
function cookieValue(req,name){
 const raw=String(req?.headers?.cookie||"");
 for(const part of raw.split(";")){
  const index=part.indexOf("=");
  if(index<0) continue;
  const key=part.slice(0,index).trim();
  if(key!==name) continue;
  try{return decodeURIComponent(part.slice(index+1).trim());}catch{return part.slice(index+1).trim();}
 }
 return "";
}
function sessionCookie(token,{clear=false}={}){
 const secure=String(process.env.NODE_ENV||"").toLowerCase()==="production";
 const parts=[`${SESSION_COOKIE}=${clear?"":encodeURIComponent(String(token||""))}`,"Path=/","HttpOnly","SameSite=Lax"];
 if(secure) parts.push("Secure");
 if(clear) parts.push("Max-Age=0");
 return parts.join("; ");
}
function setSessionCookie(res,token){res.setHeader("Set-Cookie",sessionCookie(token));}
function clearSessionCookie(res){res.setHeader("Set-Cookie",sessionCookie("",{clear:true}));}
function secret(){ const s=String(process.env.AUTH_SECRET||"").trim(); if(!s) throw new Error("AUTH_SECRET obrigatorio."); return s; }
function b64(v){return Buffer.from(JSON.stringify(v)).toString("base64url");}
function sign(v){return crypto.createHmac("sha256",secret()).update(v).digest("base64url");}
function issue(user){const now=Math.floor(Date.now()/1000); const payload={sub:String(user.id||""),username:String(user.username||"").toLowerCase(),name:String(user.name||user.username||""),role:String(user.role||"usuario"),...acessoDe(user),iss:ISSUER,aud:AUDIENCE,jti:crypto.randomUUID(),iat:now,exp:now+TTL}; const body=`${b64({alg:"HS256",typ:"JWT"})}.${b64(payload)}`; return `${body}.${sign(body)}`;}
function verify(token){try{const p=String(token||"").split("."); if(p.length!==3)return null; const header=JSON.parse(Buffer.from(p[0],"base64url").toString("utf8")); if(header?.alg!=="HS256"||header?.typ!=="JWT")return null; const expected=sign(`${p[0]}.${p[1]}`); if(expected.length!==p[2].length||!crypto.timingSafeEqual(Buffer.from(expected),Buffer.from(p[2])))return null; const payload=JSON.parse(Buffer.from(p[1],"base64url").toString("utf8")); if(payload?.iss!==ISSUER||payload?.aud!==AUDIENCE||Number(payload.exp||0)<=Math.floor(Date.now()/1000))return null; return payload;}catch{return null;}}
function legacyHash(password,salt){return crypto.createHash("sha256").update(`${salt}:${password}`,"utf8").digest("hex");}
function scryptHash(value,salt){const derived=crypto.scryptSync(String(value||""),String(salt||""),SCRYPT_KEYLEN,{N:SCRYPT_N,r:SCRYPT_R,p:SCRYPT_P,maxmem:64*1024*1024});return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${Buffer.from(salt).toString("base64url")}$${derived.toString("base64url")}`;}
function verifyScrypt(value,encoded){try{const parts=String(encoded||"").split("$");if(parts.length!==6||parts[0]!=="scrypt")return false;const [,n,r,p,salt64,hash64]=parts;const salt=Buffer.from(salt64,"base64url");const expected=Buffer.from(hash64,"base64url");const derived=crypto.scryptSync(String(value||""),salt,expected.length,{N:Number(n),r:Number(r),p:Number(p),maxmem:64*1024*1024});return derived.length===expected.length&&crypto.timingSafeEqual(derived,expected);}catch{return false;}}
function verifyPassword(password,user){try{const legacy=legacyHash(password,user?.salt||"");const stored=String(user?.passwordHash||"");if(stored.startsWith("scrypt$"))return verifyScrypt(legacy,stored);const expected=Buffer.from(stored);const actual=Buffer.from(legacy);return Boolean(stored)&&actual.length===expected.length&&crypto.timingSafeEqual(actual,expected);}catch{return false;}}
function needsPasswordUpgrade(user){return !String(user?.passwordHash||"").startsWith("scrypt$");}
let usersCache={expiresAt:0,value:[]};
async function allUsers(){
 const now=Date.now();
 if(now<usersCache.expiresAt)return usersCache.value;
 const s=await store.getState(["users"],true);
 const value=Array.isArray(s.users)?s.users:[];
 usersCache={expiresAt:now+5000,value};
 return value;
}
async function validate(token){const p=verify(token); if(!p)return null; const users=await allUsers(); if(!users.length)return p; const u=users.find(x=>String(x.id||"")===String(p.sub||"")); if(!u||!u.active)return null; return {...p,views:undefined,username:String(u.username||p.username||"").toLowerCase(),name:String(u.name||p.name||""),role:String(u.role||p.role||"usuario"),...acessoDe(u)};}
async function login(req,res){
 res.setHeader("Cache-Control","no-store");
 const username=String(req.body?.username||"").trim().toLowerCase(), password=String(req.body?.password||"");
 if(!username||!password)return res.status(400).json({ok:false,error:"credentials_required"});
 const users=await allUsers();
 const u=users.find(x=>String(x.username||"").trim().toLowerCase()===username||String(x.name||"").trim().toLowerCase()===username);
 if(u&&u.active&&u.salt&&u.passwordHash&&verifyPassword(password,u)){
  if(needsPasswordUpgrade(u)) await store.upgradeUserPasswordHash(u.id,scryptHash(legacyHash(password,u.salt),u.salt));
  const token=issue(u); setSessionCookie(res,token); return res.json({ok:true,session:true,expiresIn:TTL,user:{id:u.id,username:u.username,name:u.name,role:u.role,...acessoDe(u),active:true}});
 }

 // Recuperação administrativa explícita. Não altera hash/senha persistidos.
 // Requer ADMIN_RECOVERY_ENABLED=true + INITIAL_ADMIN_PASSWORD no ambiente.
 const recoveryEnabled=String(process.env.ADMIN_RECOVERY_ENABLED||"").trim().toLowerCase()==="true";
 const iu=String(process.env.INITIAL_ADMIN_USERNAME||"adm").trim().toLowerCase();
 const ip=String(process.env.INITIAL_ADMIN_PASSWORD||"");
 if(recoveryEnabled&&ip&&username===iu&&password===ip){
  const existingAdmin=users.find(x=>String(x.username||"").trim().toLowerCase()===iu&&String(x.role||"")==="administrador"&&x.active!==false);
  const admin=existingAdmin||{id:"master-adm",username:iu,name:"Administrador",role:"administrador",sectors:["financeiro","comercial","vendas","projetos","instaladores","engenharia","diretoria"],active:true};
  const token=issue(admin); setSessionCookie(res,token); return res.json({ok:true,session:true,expiresIn:TTL,user:{id:admin.id,username:admin.username,name:admin.name,role:admin.role,sectors:admin.sectors||[],active:true},recovery:true,bootstrap:!existingAdmin});
 }

 // Bootstrap inicial somente quando ainda não há usuários.
 if(!users.length&&ip&&username===iu&&password===ip){
  const admin={id:"master-adm",username:iu,name:"Administrador",role:"administrador",sectors:["financeiro","comercial","vendas","projetos","instaladores","engenharia","diretoria"],active:true};
  const token=issue(admin); setSessionCookie(res,token); return res.json({ok:true,session:true,expiresIn:TTL,user:admin,bootstrap:true});
 }
 return res.status(401).json({ok:false,error:"invalid_credentials"});
}
async function middleware(req,res,next){try{
 const h=String(req.headers.authorization||"");
 const bearer=h.startsWith("Bearer ")?h.slice(7):"";
 const token=bearer||cookieValue(req,SESSION_COOKIE);
 const a=await validate(token);
 if(!a){clearSessionCookie(res);return res.status(401).json({ok:false,error:"authentication_required"});}
 req.auth=a; next();
}catch(e){next(e);}}
function logout(_req,res){res.setHeader("Cache-Control","no-store");clearSessionCookie(res);return res.json({ok:true});}
function session(req,res){res.setHeader("Cache-Control","no-store");const a=req.auth||{};return res.json({ok:true,user:{id:a.sub,username:a.username,name:a.name,role:a.role,...acessoDe(a),active:true},expiresAt:Number(a.exp||0)*1000});}
function canScope(auth,scope){if(auth?.role==="administrador")return true; const telas=acessos.telasDe(auth); if(telas)return acessos.podeEscopo(telas,scope); const s=new Set(auth?.sectors||[]); if(scope==="crm"||scope==="vendas")return ["comercial","vendas","diretoria"].some(x=>s.has(x)); if(scope==="financeiro")return ["financeiro","diretoria"].some(x=>s.has(x)); if(scope==="protocolo")return ["protocolos","projetos","engenharia","diretoria"].some(x=>s.has(x)); if(scope==="estoque")return ["estoque","projetos","engenharia","diretoria"].some(x=>s.has(x)); if(scope==="projetos")return ["projetos","engenharia","instaladores","diretoria"].some(x=>s.has(x)); if(scope==="lss")return ["financeiro","comercial","vendas","projetos","engenharia","diretoria"].some(x=>s.has(x)); if(scope==="presencas")return s.has("presencas"); if(scope==="config")return false; return false;}
module.exports={issue,verify,validate,login,logout,session,middleware,canScope,legacyHash,scryptHash,verifyPassword,SESSION_COOKIE};
