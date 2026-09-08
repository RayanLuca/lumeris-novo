"use strict";
const fs=require("fs"), path=require("path");
const root=path.resolve(__dirname,"..");
const checks=[
 ["frontend",fs.existsSync(path.join(root,"public/legacy/app.js"))],
 ["templates",["IE","IEP","IEV","MN"].every(n=>fs.existsSync(path.join(root,"server/templates/proposals",n+".xlsx")))],
 ["backup",fs.existsSync(path.join(root,"server/data/realtime-store.json"))],
 ["repository",fs.existsSync(path.join(root,"server/repository.js"))],
];
const app=fs.readFileSync(path.join(root,"public/legacy/app.js"),"utf8");
checks.push(["protocol17",app.includes("SYNC_PROTOCOL_VERSION = 17")]);
for(const [name,ok] of checks) console.log(`${ok?"OK":"FALHA"} - ${name}`);
if(checks.some(([,ok])=>!ok)) process.exit(1);
console.log("Arquitetura v12 pronta para PostgreSQL normalizado + realtime.");
