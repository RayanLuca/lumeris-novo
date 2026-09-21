"use strict";
const fs = require("fs");
const path = require("path");
const required = ["server/index.js","server/api/sync.js","server/enterprise/audit.js","server/enterprise/collaboration.js","server/api/proposal-generate.js","server/templates/proposals/IE.xlsx","server/templates/proposals/IEP.xlsx","server/templates/proposals/IEV.xlsx","server/templates/proposals/MN.xlsx","src/pages/Crm.jsx","src/pages/Usuarios.jsx"];
let failed=false;
for(const rel of required){ const ok=fs.existsSync(path.resolve(__dirname,"..",rel)); console.log(`${ok?"OK":"ERRO"} - ${rel}`); if(!ok) failed=true; }
const envPath=path.resolve(__dirname,"..",".env");
if(fs.existsSync(envPath)) console.log("OK - .env encontrado"); else console.log("AVISO - .env ausente; local funciona, produção exige DATABASE_URL e ADMIN_TOKEN");
if(failed) process.exitCode=1; else console.log("OK - estrutura Enterprise validada");
