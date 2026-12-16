"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { generateProposalWorkbook, validateProposalForGeneration, readZip, findSheetPath } = require("../services/proposal-generator");
function xmlFor(result, sheetName) { const entries=readZip(result.buffer); const target=findSheetPath(entries,sheetName); return {entries, xml:entries.find(e=>e.name===target).data.toString("utf8")}; }
const data={
 opportunityNumber:"OP-0099",clientName:"CLIENTE TESTE",document:"123.456.789-00",phone:"15 99999-9999",sellerName:"VENDEDOR TESTE",value:32100,
 proposal:{code:"OP-0099",date:"2026-10-06",validity:"3 dias",clientDocument:"123.456.789-00",sellerContact:"15 98888-7777",installationAddress:"RUA TESTE 123",cityState:"SOROCABA-SP",electricalStandard:"2X63A",latitude:"-23.50",powerKwp:8.8,moduleQuantity:16,moduleBrand:"MODULO TESTE",modulePowerWp:550,generationKwh:880,inverterBrand:"INV TESTE",inverterQuantity:2,inverterPowerKw:4.4,roofType:"telha_colonial",investment:32100,monthlyConsumption:Array(12).fill(750),monthlyGeneration:Array(12).fill(880),paymentTerms:"50% + 50%",deliveryDeadline:"20 dias úteis",installationScope:"MANUTENCAO TESTE",notIncluded:"Obras civis não inclusas",tariff:0.95,pricing:{kitProvider:"KIT TESTE",kitValue:15000,distanceKm:100,laborPerPanel:80,installMaterialCost:500,taxPercent:5,commissionPercent:5,targetMarginPercent:20,priceAdjustmentPercent:0},lss:{price1Year:1000,price2Years:1800,price3Years:2500},lmn:{services:[{description:"MANUTENCAO TESTE",quantity:1,value:500}],materials:[{description:"MODULO 550W",quantity:2,value:100}],distanceKm:10,tollQuantity:0,tollValue:0,payment1:354.90,payment1Label:"No aceite",payment2:354.90,payment2Label:"Após finalizar",notes:"Obs"}}
};
for (const type of ["IE","IEV"]) test(`gera ${type} preservando midias e preenchendo cliente`,()=>{const result=generateProposalWorkbook(type,data); assert.ok(result.buffer.length>100000); const {entries,xml}=xmlFor(result,"Dados"); assert.match(xml,/CLIENTE TESTE/); assert.match(xml,/VENDEDOR TESTE/); assert.ok(entries.some(e=>e.name.startsWith("xl/media/")),"imagens do template devem ser preservadas");});
for (const type of ["IEP"]) test(`gera ${type} como LSS`,()=>{const result=generateProposalWorkbook(type,data); assert.ok(result.buffer.length>50000); assert.equal(result.type,"LSS"); const drawing=readZip(result.buffer).find(e=>e.name==="xl/drawings/drawing1.xml").data.toString("utf8"); assert.match(drawing,/R\$1000,00/); assert.match(drawing,/R\$1800,00/); assert.match(drawing,/R\$2500,00/); assert.doesNotMatch(drawing,/R\$235,04/);});
test("gera MN preservando layout e preenchendo serviço",()=>{const result=generateProposalWorkbook("MN",data); const {entries,xml}=xmlFor(result,"ORÇAMENTO"); assert.match(xml,/CLIENTE TESTE/); assert.match(xml,/MANUTENCAO TESTE/); assert.ok(entries.some(e=>e.name.startsWith("xl/media/")));});

test("bloqueia LMN quando os pagamentos não fecham com o total",()=>{
 const invalid=structuredClone(data); invalid.proposal.lmn.payment1=300; invalid.proposal.lmn.payment2=300;
 const result=validateProposalForGeneration("LMN",invalid);
 assert.equal(result.ok,false);
 assert.ok(result.errors.some((item)=>item.label==="Conferência dos pagamentos"));
});
test("permite pagamentos menores somente quando há desconto registrado e mostra o total líquido no Excel",()=>{
 const discounted=structuredClone(data); discounted.proposal.lmn.discount=109.80; discounted.proposal.lmn.payment1=300; discounted.proposal.lmn.payment2=300;
 assert.equal(validateProposalForGeneration("LMN",discounted).ok,true);
 const result=generateProposalWorkbook("LMN",discounted); const {xml}=xmlFor(result,"ORÇAMENTO");
 assert.match(xml,/TOTAL FINAL/);
 assert.match(xml,/<c[^>]*r="Y36"[^>]*>[\s\S]*?<v>600<\/v>/);
 assert.match(xml,/DESCONTO APLICADO: R\$109,80/);
});
test("bloqueia desconto maior ou igual ao total da LMN",()=>{
 const invalid=structuredClone(data); invalid.proposal.lmn.discount=709.80; invalid.proposal.lmn.payment1=1; invalid.proposal.lmn.payment2=1;
 const result=validateProposalForGeneration("LMN",invalid);
 assert.equal(result.ok,false);
 assert.ok(result.errors.some((item)=>item.fieldId==="proposalLmnDiscount"));
});

test("não permite gerar proposta incompleta",()=>{assert.throws(()=>generateProposalWorkbook("LE",{clientName:"CLIENTE TESTE"}),/proposal_validation_failed/);});
