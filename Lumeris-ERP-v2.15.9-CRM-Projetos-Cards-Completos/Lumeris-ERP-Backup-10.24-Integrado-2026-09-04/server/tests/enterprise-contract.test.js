"use strict";
const test=require("node:test"), assert=require("node:assert/strict"), fs=require("node:fs"), path=require("node:path");
const root=path.resolve(__dirname,"../..");
test("Enterprise v12 inclui auditoria, backup normalizado e lock colaborativo",()=>{
  const repo=fs.readFileSync(path.join(root,"server/repository.js"),"utf8");
  const backup=fs.readFileSync(path.join(root,"server/api/admin/backups.js"),"utf8");
  const server=fs.readFileSync(path.join(root,"server/index.js"),"utf8");
  assert.match(repo,/audit\.recordMutation/);
  assert.match(repo,/app_backups/);
  assert.match(backup,/repo\.restoreBackup/);
  assert.match(server,/createCollaborationManager/);
});
test("React continua separado por paginas e propostas permanecem",()=>{
 const files=fs.readdirSync(path.join(root,"src/pages"));
 assert.ok(files.some(x=>x.endsWith(".jsx")));
 ["IE.xlsx","LSS.xlsx","IEV.xlsx","MN.xlsx"].forEach(f=>assert.ok(fs.existsSync(path.join(root,"server/templates/proposals",f))));
});
