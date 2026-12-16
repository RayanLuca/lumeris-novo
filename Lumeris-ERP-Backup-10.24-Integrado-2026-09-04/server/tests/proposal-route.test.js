"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const handler = require("../api/proposal-generate");
const PDFLib = require("../../public/assets/vendor/pdf-lib.min.js");
function fakeRes() { return { statusCode:200, headers:{}, body:null, status(code){this.statusCode=code;return this;}, setHeader(name,value){this.headers[String(name).toLowerCase()]=value;}, json(value){this.body=Buffer.from(JSON.stringify(value));return this;}, send(value){this.body=Buffer.isBuffer(value)?value:Buffer.from(String(value));return this;} }; }
const base={opportunityNumber:"OP-0099",clientName:"CLIENTE TESTE",document:"123.456.789-00",phone:"15 99999-9999",sellerName:"VENDEDOR TESTE",value:32100,proposal:{code:"OP-0099",date:"2026-10-06",validity:"3 dias",clientDocument:"123.456.789-00",sellerContact:"15 98888-7777",installationAddress:"RUA TESTE 123",cityState:"SOROCABA-SP",electricalStandard:"2X63A",latitude:"-23.50",powerKwp:8.8,moduleQuantity:16,moduleBrand:"MODULO TESTE",modulePowerWp:550,inverterBrand:"INV TESTE",inverterQuantity:2,inverterPowerKw:4.4,roofType:"telha_colonial",investment:32100,monthlyConsumption:Array(12).fill(750),paymentTerms:"50% + 50%",deliveryDeadline:"20 dias úteis",installationScope:"MANUTENCAO TESTE",notIncluded:"Obras civis não inclusas",tariff:0.95,pricing:{kitProvider:"KIT TESTE",kitValue:15000},lss:{price1Year:1000,price2Years:1800,price3Years:2500},lmn:{services:[{description:"MANUTENCAO TESTE",quantity:1,value:500}],distanceKm:10,tollQuantity:0,tollValue:0,payment1:254.90,payment1Label:"No aceite",payment2:254.90,payment2Label:"Após finalizar"}}};
for (const [type,extra] of [["IE",{}],["IEP",{}],["IEV",{}],["MN",{}],["LSS",{}],["LMN",{}]]) {
 test(`rota de proposta ${type} devolve XLSX`,async()=>{const req={method:"POST",body:{...base,...extra,type}};const res=fakeRes();await handler(req,res);assert.equal(res.statusCode,200);assert.match(res.headers["content-type"],/spreadsheetml/);assert.ok(Buffer.isBuffer(res.body));assert.ok(res.body.length>10000);assert.equal(res.body.readUInt32LE(0),0x04034b50);});
}
test("rota recusa LMN com pagamentos divergentes do total",async()=>{const req={method:"POST",body:{...base,type:"LMN",proposal:{...base.proposal,lmn:{...base.proposal.lmn,payment1:300,payment2:300}}}};const res=fakeRes();await handler(req,res);assert.equal(res.statusCode,400);const body=JSON.parse(res.body.toString());assert.equal(body.error,"proposal_validation_failed");assert.ok(body.details.some((item)=>item.label==="Conferência dos pagamentos"));});
test("rota bloqueia proposta incompleta e devolve detalhes",async()=>{const req={method:"POST",body:{type:"LE",clientName:"CLIENTE TESTE"}};const res=fakeRes();await handler(req,res);assert.equal(res.statusCode,400);const body=JSON.parse(res.body.toString());assert.equal(body.error,"proposal_validation_failed");assert.ok(Array.isArray(body.details)&&body.details.length>0);});

test("rota entrega LE como PDF oficial A4, sem planilha para edição",async()=>{
 const req={method:"POST",body:{...base,type:"LE",output:"pdf"}};
 const res=fakeRes();
 await handler(req,res);
 assert.equal(res.statusCode,200);
 assert.match(res.headers["content-type"],/application\/pdf/);
 assert.match(res.headers["content-disposition"],/inline/);
 assert.equal(res.body.subarray(0,5).toString("ascii"),"%PDF-");
 const pdf=await PDFLib.PDFDocument.load(res.body);
 assert.equal(pdf.getPageCount(),8);
 for(const page of pdf.getPages()){
  const size=page.getSize();
  assert.ok(Math.abs(size.width-595.28)<0.1);
  assert.ok(Math.abs(size.height-841.89)<0.1);
 }
});

for (const type of ["LMN", "LSS"]) {
 test(`rota entrega ${type} como PDF direto A4, sem conversor`,async()=>{
  const req={method:"POST",body:{...base,type,output:"pdf"}};
  const res=fakeRes();
  await handler(req,res);
  assert.equal(res.statusCode,200);
  assert.match(res.headers["content-type"],/application\/pdf/);
  assert.match(res.headers["content-disposition"],/inline/);
  assert.equal(res.body.subarray(0,5).toString("ascii"),"%PDF-");
  const pdf=await PDFLib.PDFDocument.load(res.body);
  assert.ok(pdf.getPageCount()>=1);
  for(const page of pdf.getPages()){
   const size=page.getSize();
   assert.ok(Math.abs(size.width-595.28)<0.1);
   assert.ok(Math.abs(size.height-841.89)<0.1);
  }
 });
}
