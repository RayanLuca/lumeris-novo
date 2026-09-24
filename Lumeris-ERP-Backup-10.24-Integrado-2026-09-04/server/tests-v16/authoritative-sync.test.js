"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const repo = require("../repository");

test("merge escopado persiste exclusao sem apagar criacao concorrente", () => {
  const current = { people:[{id:"a",name:"A"},{id:"b",name:"B"},{id:"c",name:"C remoto"}], sales:[] };
  const base = { people:[{id:"a",name:"A"},{id:"b",name:"B"}], sales:[] };
  const local = { people:[{id:"a",name:"A"}], sales:[] };
  const result = repo.mergeScopedState(current, base, local, ["crm"]);
  assert.deepEqual(result.nextData.people.map(x=>x.id).sort(), ["a","c"]);
  assert.ok(result.touched.some(x=>x.field==="people" && x.id==="b" && x.type==="delete"));
});

test("merge escopado preserva venda criada por outro navegador", () => {
  const current = { people:[], sales:[{id:"s1",value:10},{id:"s2",value:20}] };
  const base = { people:[], sales:[{id:"s1",value:10}] };
  const local = { people:[], sales:[{id:"s1",value:15}] };
  const result = repo.mergeScopedState(current, base, local, ["crm"]);
  assert.equal(result.nextData.sales.find(x=>x.id==="s1").value,15);
  assert.equal(result.nextData.sales.find(x=>x.id==="s2").value,20);
});

test("frontend usa protocolo 20 e nao carrega o segundo loader de dados", () => {
  const root = path.resolve(__dirname,"../..");
  const app = fs.readFileSync(path.join(root,"public/legacy/app.js"),"utf8");
  const react = fs.readFileSync(path.join(root,"src/App.jsx"),"utf8");
  const sync = fs.readFileSync(path.join(root,"server/api/sync.js"),"utf8");
  assert.match(app,/SYNC_PROTOCOL_VERSION = 20/);
  assert.match(sync,/SYNC_PROTOCOL_VERSION = 20/);
  assert.match(app,/credentials: "same-origin"/);
  assert.doesNotMatch(app,/Authorization[^\n]*Bearer/);
  assert.doesNotMatch(react,/load-backend-data\.js/);
});

test("backend autoritativo usa apenas sync_state como estado comercial", () => {
  const root = path.resolve(__dirname,"../..");
  const source = fs.readFileSync(path.join(root,"server/repository.js"),"utf8");
  assert.match(source,/select revision,version,updated_at,data from sync_state where id=1 for update/);
  assert.match(source,/update sync_state set revision=\$1,version=\$2,updated_at=\$3,data=\$4 where id=1/);
  assert.match(source,/publishRealtimeEvent/);
  assert.doesNotMatch(source,/(insert into|update|delete from) app_records/i);
});
