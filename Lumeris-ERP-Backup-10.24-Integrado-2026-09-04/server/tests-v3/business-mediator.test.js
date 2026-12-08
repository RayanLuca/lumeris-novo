"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {createBusinessMediator}=require("../services/business-mediator");

function fixture(scopes=["vendas","crm","financeiro","protocolo","projetos"]){
 const calls=[];
 const store={
  async commitRegisteredSaleFlow(payload,context){calls.push(["sale",payload,context]);return {ok:true,committed:true};},
  async getOpportunityByIdForActor(id,actor){calls.push(["opportunity",id,actor]);return {id};},
  async upsertSharedPerson(person,context){calls.push(["person",person,context]);return {ok:true,person};},
  async fulfillMaterialRequest(payload,context){calls.push(["fulfill",payload,context]);return {ok:true,fulfilled:true};},
  async setOpportunityStageAtomic(id,stage,context){calls.push(["stage",id,stage,context]);return {ok:true,opportunity:{id,stage}};},
 };
 const auth={canScope(_actor,scope){return scopes.includes(scope);}};
 const mediator=createBusinessMediator({store,auth});
 const context={auth:{sub:"u1",name:"Teste",username:"teste",role:"vendedor"}};
 return {mediator,calls,context};
}

function validSalePayload(){
 return {
  saleId:"s1",
  clientId:"browser-1",
  sales:[{id:"s1",personId:"p1",total:1000,saleDate:"2026-09-24",processId:"proc-1",opportunityId:"o1"}],
  opportunity:{id:"o1",processId:"proc-1"},
  transactions:[{id:"t1",type:"receber",saleId:"s1",processId:"proc-1",amount:1000}],
 };
}

test("Mediator coordena venda integrada apenas com escopo de vendas",async()=>{
 const {mediator,calls,context}=fixture();
 const result=await mediator.send("sales.commit-flow",validSalePayload(),context);
 assert.equal(result.committed,true);
 assert.equal(calls[0][0],"opportunity");
 assert.equal(calls[1][0],"sale");
});

test("Mediator bloqueia commit de venda sem permissao",async()=>{
 const {mediator,context}=fixture(["crm"]);
 await assert.rejects(mediator.send("sales.commit-flow",validSalePayload(),context),(error)=>error.code==="scope_forbidden"&&error.statusCode===403);
});

test("Mediator rejeita parcelas que nao fecham o total da venda",async()=>{
 const {mediator,context}=fixture();
 const payload=validSalePayload();
 payload.transactions[0].amount=999;
 await assert.rejects(mediator.send("sales.commit-flow",payload,context),(error)=>error.code==="sale_receivables_total_mismatch");
});

test("Mediator centraliza mudanca atomica de etapa do CRM",async()=>{
 const {mediator,calls,context}=fixture();
 const result=await mediator.send("crm.change-stage",{opportunityId:"o1",stage:"ganho"},context);
 assert.equal(result.opportunity.stage,"ganho");
 assert.equal(calls[0][0],"stage");
});

test("Mediator permite cadastro compartilhado de pessoa somente por setor habilitado",async()=>{
 const allowed=fixture(["financeiro"]);
 assert.equal((await allowed.mediator.send("people.upsert",{person:{name:"Fornecedor"}},allowed.context)).ok,true);
 const denied=fixture([]);
 await assert.rejects(denied.mediator.send("people.upsert",{person:{name:"Fornecedor"}},denied.context),(error)=>error.code==="scope_forbidden");
});


test("Mediator permite registrar saída de solicitação para qualquer usuário com escopo Estoque",async()=>{
 const allowed=fixture(["estoque"]);
 const result=await allowed.mediator.send("materials.fulfill",{requestId:"mr-1"},allowed.context);
 assert.equal(result.fulfilled,true);
 assert.equal(allowed.calls[0][0],"fulfill");
 const denied=fixture(["crm"]);
 await assert.rejects(denied.mediator.send("materials.fulfill",{requestId:"mr-1"},denied.context),(error)=>error.code==="scope_forbidden"&&error.statusCode===403);
});
