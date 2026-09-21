"use strict";
const {spawn}=require("child_process"),fs=require("fs"),path=require("path");
if(!process.env.DATABASE_URL)throw new Error("DATABASE_URL obrigatória");
const dir=path.resolve(process.env.BACKUP_DIR||"backups");fs.mkdirSync(dir,{recursive:true});
const stamp=new Date().toISOString().replace(/[:.]/g,"-"); const out=path.join(dir,`lumeris-${stamp}.dump`);
const child=spawn(process.env.PG_DUMP_BIN||"pg_dump",["--format=custom","--no-owner","--no-privileges","--file",out,process.env.DATABASE_URL],{stdio:"inherit"});
child.on("exit",code=>{if(code){try{fs.unlinkSync(out)}catch{}process.exit(code);}console.log(`Backup criado: ${out}`);});
