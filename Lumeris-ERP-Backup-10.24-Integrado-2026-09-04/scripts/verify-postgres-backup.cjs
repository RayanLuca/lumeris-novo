"use strict";
const crypto=require("crypto"),fs=require("fs"),path=require("path"),{spawn}=require("child_process");
const file=path.resolve(process.argv[2]||""),pgRestore=String(process.env.PG_RESTORE_BIN||"pg_restore");
function sha256(target){const hash=crypto.createHash("sha256");hash.update(fs.readFileSync(target));return hash.digest("hex");}
function run(command,args){return new Promise((resolve,reject)=>{const child=spawn(command,args,{stdio:["ignore","pipe","pipe"]});let output="";child.stdout.on("data",chunk=>output+=chunk);child.stderr.on("data",chunk=>output+=chunk);child.on("error",reject);child.on("exit",code=>code===0?resolve(output):reject(new Error(`${command} encerrou com código ${code}: ${output.trim()}`)));});}
async function main(){if(!file||!fs.existsSync(file))throw new Error("Informe o caminho de um arquivo .backup existente.");if(fs.statSync(file).size<512)throw new Error("Arquivo vazio ou pequeno demais.");const listing=await run(pgRestore,["--list",file]);if(!listing.trim())throw new Error("pg_restore não encontrou objetos no backup.");console.log(JSON.stringify({file:path.basename(file),bytes:fs.statSync(file).size,sha256:sha256(file),objects:listing.split(/\r?\n/).filter(Boolean).length,verification:"pg_restore --list aprovado"},null,2));}
main().catch(error=>{console.error(`VERIFICAÇÃO FALHOU: ${error.message}`);process.exitCode=1;});
