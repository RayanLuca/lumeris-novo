"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { generateProposalWorkbook, readZip, findSheetPath } = require("../services/proposal-generator");
function xmlFor(result, sheetName) {
 const entries = readZip(result.buffer); const target = findSheetPath(entries, sheetName); return { entries, xml: entries.find(e=>e.name===target).data.toString("utf8") };
}
const data={opportunityNumber:"OP-0099",clientName:"CLIENTE TESTE",document:"123.456.789-00",phone:"15 99999-9999",sellerName:"VENDEDOR TESTE",value:32100,proposal:{clientDocument:"123.456.789-00",sellerContact:"15 98888-7777",installationAddress:"RUA TESTE 123",cityState:"SOROCABA-SP",electricalStandard:"2X63A",tariff:0.95,powerKwp:8.8,moduleQuantity:16,moduleBrand:"MODULO TESTE",modulePowerWp:550,generationKwh:880,inverterBrand:"INV TESTE",inverterQuantity:2,inverterPowerKw:4.4,roofType:"telha_colonial",investment:32100,monthlyConsumption:Array(12).fill(750),monthlyGeneration:Array(12).fill(880),paymentTerms:"50% + 50%",serviceDescription:"MANUTENCAO TESTE",materialDescription:"MODULO 550W",materialQuantity:2}};
for (const type of ["IE","IEP","IEV"]) test(`gera ${type} preservando midias e preenchendo cliente`,()=>{const result=generateProposalWorkbook(type,data); assert.ok(result.buffer.length>100000); const {entries,xml}=xmlFor(result,"Dados"); assert.match(xml,/CLIENTE TESTE/); assert.match(xml,/VENDEDOR TESTE/); assert.ok(entries.some(e=>e.name.startsWith("xl/media/")),"imagens do template devem ser preservadas"); assert.ok(entries.some(e=>e.name.startsWith("xl/charts/")),"graficos do template devem ser preservados");});
test("gera MN preservando layout e preenchendo serviço",()=>{const result=generateProposalWorkbook("MN",data); const {entries,xml}=xmlFor(result,"ORÇAMENTO"); assert.match(xml,/CLIENTE TESTE/); assert.match(xml,/MANUTENCAO TESTE/); assert.ok(entries.some(e=>e.name.startsWith("xl/media/")));});
