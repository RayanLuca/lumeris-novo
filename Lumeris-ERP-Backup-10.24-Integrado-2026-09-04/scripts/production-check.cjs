"use strict";
const crypto=require("crypto");
const errors=[],warnings=[];
function req(name){if(!String(process.env[name]||"").trim())errors.push(`${name} não configurada`);}
req("DATABASE_URL"); req("AUTH_SECRET"); req("WEB_ORIGIN");
if(String(process.env.AUTH_SECRET||"").length<32)errors.push("AUTH_SECRET deve ter pelo menos 32 caracteres");
if(String(process.env.NODE_ENV||"")!=="production")warnings.push("NODE_ENV não está como production");
if(String(process.env.ADMIN_RECOVERY_ENABLED||"").toLowerCase()==="true")errors.push("ADMIN_RECOVERY_ENABLED deve ser false em produção");
if(String(process.env.WEB_ORIGIN||"").includes("localhost"))errors.push("WEB_ORIGIN de produção não pode apontar para localhost");
if(!/^postgres(ql)?:\/\//i.test(String(process.env.DATABASE_URL||"")))errors.push("DATABASE_URL inválida");
console.log("Lumeris ERP - verificação de produção"); warnings.forEach(x=>console.warn("AVISO:",x)); errors.forEach(x=>console.error("ERRO:",x));
if(errors.length)process.exit(1); console.log("OK: configuração mínima de produção aprovada.");
