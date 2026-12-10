"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
test("realtime v12 usa LISTEN/NOTIFY apos mutacao transacional",()=>{
 const repo=fs.readFileSync(path.resolve(__dirname,"../repository.js"),"utf8");
 const bus=fs.readFileSync(path.resolve(__dirname,"../enterprise/realtime-bus.js"),"utf8");
 assert.match(repo,/await publishRealtimeEvent\(client/);
 assert.match(repo,/await client\.query\("commit"\)/);
 assert.match(bus,/pg_notify/);
 assert.match(bus,/listen \$\{CHANNEL\}/);
});
