"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {mergeRecordChanges}=require("../repository");
test("edicoes simultaneas em campos diferentes sao mescladas",()=>{
 const base={id:"p1",name:"Cliente",contact:"111",city:"Sorocaba"};
 const remote={...base,contact:"222"};
 const local={...base,city:"Jundiai"};
 const merged=mergeRecordChanges(remote,base,local);
 assert.equal(merged.contact,"222");
 assert.equal(merged.city,"Jundiai");
 assert.equal(merged.name,"Cliente");
});
test("no mesmo campo a ultima gravacao vence sem bloquear os demais modulos",()=>{
 const base={id:"p1",name:"A",contact:"1"};
 const remote={...base,name:"B"};
 const local={...base,name:"C"};
 const merged=mergeRecordChanges(remote,base,local);
 assert.equal(merged.name,"C");
 assert.equal(merged.contact,"1");
});
test("edicoes simultaneas em subcampos diferentes tambem sao mescladas",()=>{
 const base={id:"o1",location:{address:"A",latitude:"1",longitude:"2"},proposal:{status:"draft",value:10}};
 const remote={...base,location:{...base.location,latitude:"9"}};
 const local={...base,location:{...base.location,address:"B"}};
 const merged=mergeRecordChanges(remote,base,local);
 assert.equal(merged.location.latitude,"9");
 assert.equal(merged.location.address,"B");
});
