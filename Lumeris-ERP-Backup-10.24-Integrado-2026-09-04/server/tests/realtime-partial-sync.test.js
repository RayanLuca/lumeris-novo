"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
test("v12 grava apenas os registros alterados em PostgreSQL",()=>{
 const repo=fs.readFileSync(path.resolve(__dirname,"../repository.js"),"utf8");
 assert.match(repo,/primary key \(entity_type, record_id\)/);
 const start=repo.indexOf("async function applyMutation");
 const end=repo.indexOf("async function fieldsChangedSince",start);
 const mutation=repo.slice(start,end);
 assert.match(mutation,/delete from app_records where entity_type=\$1 and record_id=\$2/);
 assert.match(mutation,/on conflict\(entity_type,record_id\) do update/);
 assert.doesNotMatch(mutation,/update sync_state set revision/);
});
