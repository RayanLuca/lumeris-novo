"use strict";
const test=require("node:test"); const assert=require("node:assert/strict"); const fs=require("fs"); const path=require("path"); const crypto=require("crypto");
const {generateProposalWorkbook}=require("../services/proposal-generator");
const dir=path.resolve(__dirname,"..","templates","proposals");
const sha=b=>crypto.createHash("sha256").update(b).digest("hex");
for(const type of ["LE","LSS","LMS"]){test(`${type} retorna exatamente o template mestre`,()=>{const r=generateProposalWorkbook(type,{clientName:"Teste",opportunityNumber:"OP-1"}); const master=fs.readFileSync(path.join(dir,`${type}.xlsx`)); assert.equal(sha(r.buffer),sha(master)); assert.equal(r.type,type); assert.match(r.filename,new RegExp(`^${type}-`));});}
test("aliases historicos seguros",()=>{assert.equal(generateProposalWorkbook("IE").type,"LE");assert.equal(generateProposalWorkbook("IEP").type,"LSS");assert.equal(generateProposalWorkbook("MN").type,"LMS");assert.equal(generateProposalWorkbook("LMN").type,"LMS");});
