"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { createCollaborationManager } = require("../enterprise/collaboration");
class FakeIo { constructor(){this.events=[];} emit(name,payload){this.events.push([name,payload]);} }
class FakeSocket extends EventEmitter { constructor(id, auth){super();this.id=id;this.data={auth};} }
function call(socket,event,payload){return new Promise((resolve)=>socket.emit(event,payload,resolve));}
test("lock colaborativo impede dois usuarios de editar a mesma oportunidade", async()=>{
 const io=new FakeIo(); const manager=createCollaborationManager(io,{ttlMs:60000});
 const a=new FakeSocket("a",{sub:"user-a",name:"Ana",role:"usuario"}), b=new FakeSocket("b",{sub:"user-b",name:"Bruno",role:"usuario"}); manager.registerSocket(a); manager.registerSocket(b);
 const first=await call(a,"lock:acquire",{resourceType:"crm-opportunity",resourceId:"opp-1",actorName:"Ana"});
 const second=await call(b,"lock:acquire",{resourceType:"crm-opportunity",resourceId:"opp-1",actorName:"Bruno"});
 assert.equal(first.ok,true); assert.equal(second.ok,false); assert.equal(second.lock.actorName,"Ana");
 const released=await call(a,"lock:release",{resourceType:"crm-opportunity",resourceId:"opp-1"}); assert.equal(released.ok,true);
 const after=await call(b,"lock:acquire",{resourceType:"crm-opportunity",resourceId:"opp-1",actorName:"Bruno"}); assert.equal(after.ok,true);
 manager.stop();
});
