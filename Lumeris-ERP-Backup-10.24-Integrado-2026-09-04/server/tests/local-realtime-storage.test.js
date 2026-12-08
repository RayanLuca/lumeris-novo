"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
test("v12 preserva fallback local apenas para desenvolvimento",()=>{
 const repo=fs.readFileSync(path.resolve(__dirname,"../repository.js"),"utf8");
 const server=fs.readFileSync(path.resolve(__dirname,"../index.js"),"utf8");
 assert.match(repo,/getStorageMode\(\) !== "postgres"/);
 assert.match(server,/DATABASE_URL obrigatoria em producao/);
});
