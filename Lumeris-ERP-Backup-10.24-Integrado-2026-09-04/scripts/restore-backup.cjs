"use strict";
const fs=require("fs");
const path=require("path");
const {ensureSchema,transaction,db}=require("../api/_lib/db");

function loadEnv(){const file=path.resolve(process.cwd(),".env");if(!fs.existsSync(file))return;for(const line of fs.readFileSync(file,"utf8").split(/\r?\n/)){const match=line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);if(!match||process.env[match[1]]!==undefined)continue;let value=match[2];if((value.startsWith('"')&&value.endsWith('"'))||(value.startsWith("'")&&value.endsWith("'")))value=value.slice(1,-1);process.env[match[1]]=value;}}
loadEnv();

const force=process.argv.includes("--force");
const sourceArg=process.argv.find(arg=>arg.endsWith(".json"));
const source=path.resolve(process.cwd(),sourceArg||"server/data/initial-state-2026-09-21.json");
if(!fs.existsSync(source))throw new Error(`Backup não encontrado: ${source}`);
const incoming=JSON.parse(fs.readFileSync(source,"utf8"));
for(const field of ["people","users","opportunities","projects","transactions","protocols","stockItems"]){if(!Array.isArray(incoming[field]))throw new Error(`Backup inválido: ${field} ausente.`);}

(async()=>{
 await ensureSchema();
 const result=await transaction(async client=>{
  const currentResult=await client.query("select revision,version,data from sync_state where id=1 for update");
  const current=currentResult.rows[0]||{revision:0,version:"0:",data:{}};
  const hasData=Number(current.revision||0)>0&&Object.keys(current.data||{}).length>0;
  if(hasData&&!force)throw new Error("O banco já possui dados. Execute novamente com --force somente após confirmar a substituição.");
  if(hasData)await client.query("insert into sync_state_backups(revision,version,data) values($1,$2,$3::jsonb)",[Number(current.revision||0),String(current.version||"0:"),JSON.stringify(current.data||{})]);
  const revision=Number(current.revision||0)+1,now=new Date().toISOString(),version=`${revision}:${now}`;
  await client.query("update sync_state set revision=$1,version=$2,updated_at=$3,data=$4::jsonb where id=1",[revision,version,now,JSON.stringify(incoming)]);
  return {revision,version,backupCreated:hasData};
 });
 const counts=Object.fromEntries(Object.entries(incoming).filter(([,value])=>Array.isArray(value)).map(([key,value])=>[key,value.length]));
 console.log(JSON.stringify({ok:true,source,result,counts},null,2));
 await db().end();
})().catch(async error=>{console.error(`Restauração cancelada: ${error.message}`);try{await db().end();}catch{}process.exit(1);});
