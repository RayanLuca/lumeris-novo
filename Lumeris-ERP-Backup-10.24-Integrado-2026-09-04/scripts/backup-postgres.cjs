"use strict";
const crypto=require("crypto"),fs=require("fs"),path=require("path"),{spawn}=require("child_process");
const projectRoot=path.resolve(__dirname,".."),databaseUrl=String(process.env.DATABASE_URL||"").trim();
const environment=String(process.env.BACKUP_ENVIRONMENT||process.env.NODE_ENV||"production").replace(/[^a-z0-9_-]/gi,"_").toLowerCase();
const backupDir=path.resolve(String(process.env.BACKUP_DIR||"")),pgDump=String(process.env.PG_DUMP_BIN||"pg_dump"),pgRestore=String(process.env.PG_RESTORE_BIN||"pg_restore");
function run(command,args){return new Promise((resolve,reject)=>{const child=spawn(command,args,{stdio:["ignore","pipe","pipe"],env:process.env});let output="";child.stdout.on("data",chunk=>output+=chunk);child.stderr.on("data",chunk=>output+=chunk);child.on("error",reject);child.on("exit",code=>code===0?resolve(output):reject(new Error(`${command} encerrou com código ${code}: ${output.trim()}`)));});}
function sha256(file){const hash=crypto.createHash("sha256");hash.update(fs.readFileSync(file));return hash.digest("hex");}
function isInsideProject(target){const relative=path.relative(projectRoot,target);return relative===""||(!relative.startsWith("..")&&!path.isAbsolute(relative));}
async function main(){
 if(!/^postgres(ql)?:\/\//i.test(databaseUrl))throw new Error("DATABASE_URL obrigatória e inválida.");
 if(!process.env.BACKUP_DIR)throw new Error("BACKUP_DIR obrigatório; use um diretório externo ao repositório e ao diretório público.");
 if(isInsideProject(backupDir)||/(^|[\\/])(public|dist)([\\/]|$)/i.test(backupDir))throw new Error("BACKUP_DIR deve ser externo ao repositório e não público.");
 fs.mkdirSync(backupDir,{recursive:true});
 const base=`lumeris_${environment}_${new Date().toISOString().replace(/[:.]/g,"-")}`;
 const partial=path.join(backupDir,`${base}.backup.partial`),output=path.join(backupDir,`${base}.backup`),manifest=path.join(backupDir,`${base}.backup.manifest.json`);
 try{
  await run(pgDump,["--format=custom","--no-owner","--no-privileges","--file",partial,databaseUrl]);
  const bytes=fs.statSync(partial).size;if(bytes<512)throw new Error("arquivo gerado está vazio ou pequeno demais.");
  const listing=await run(pgRestore,["--list",partial]);if(!listing.trim())throw new Error("pg_restore não encontrou objetos no backup.");
  fs.renameSync(partial,output);
  const metadata={createdAt:new Date().toISOString(),environment,format:"pg_dump custom",file:path.basename(output),bytes,sha256:sha256(output),verification:"pg_restore --list aprovado"};
  fs.writeFileSync(manifest,`${JSON.stringify(metadata,null,2)}\n`,{encoding:"utf8",mode:0o600});
  console.log(`Backup validado: ${output}`);console.log(`Manifesto: ${manifest}`);console.log(`SHA-256: ${metadata.sha256}`);
 }catch(error){try{fs.rmSync(partial,{force:true});}catch(_){}throw error;}
}
main().catch(error=>{console.error(`BACKUP FALHOU: ${error.message}`);process.exitCode=1;});
