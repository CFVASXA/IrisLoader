"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {ResourceScope}=require("../src/engines/component/ResourceScope.js");
const {ServiceRegistry}=require("../src/engines/component/ServiceRegistry.js");
const {EventBus}=require("../src/kernel/EventBus.js");
test("manual resource disposal removes its registration immediately and runs once",async()=>{
 const scope=new ResourceScope();let calls=0;const release=scope.add(()=>calls++);
 assert.equal(scope.size,1);const pending=release();assert.equal(scope.size,0);await pending;await release();await scope.dispose();assert.equal(calls,1);
});
test("many temporary resources do not accumulate closed registrations",async()=>{
 const scope=new ResourceScope();for(let i=0;i<1000;i++){const release=scope.add(()=>{});await release();}assert.equal(scope.size,0);await scope.dispose();
});
test("early service unregistration frees its scope slot and cannot unregister a replacement",async()=>{
 const scope=new ResourceScope(),services=new ServiceRegistry();const remove=services.provide("current",1,scope);
 assert.equal(scope.size,1);const pending=remove();assert.throws(()=>services.use("current"),/Unknown/);assert.equal(scope.size,0);await pending;
 const removeNext=services.provide("current",2,scope);await remove();assert.equal(services.use("current"),2);await removeNext();assert.equal(scope.size,0);await scope.dispose();
});
test("calling an old event disposer twice does not erase a newer listener group",()=>{
 const bus=new EventBus();let first=0,second=0;const remove=bus.on("change",()=>first++);remove();
 const removeNext=bus.on("change",()=>second++);remove();bus.emit("change");assert.equal(first,0);assert.equal(second,1);removeNext();assert.equal(bus.handlers.size,0);
});
test("registration after close executes once without reopening the scope",async()=>{
 const scope=new ResourceScope();await scope.dispose();let calls=0;const release=scope.add(async()=>{calls++;throw Error("late cleanup");});
 assert.equal(scope.size,0);await release();await release();assert.equal(calls,1);assert.equal(scope.closed,true);assert.equal(scope.errors.length,1);
});
test("a disposer may release another resource without duplicate cleanup",async()=>{
 const scope=new ResourceScope(),order=[];const first=scope.add(()=>order.push("first"));
 scope.add(async()=>{order.push("second");await first();});scope.add(()=>order.push("third"));
 await scope.dispose();assert.deepEqual(order,["third","second","first"]);assert.equal(scope.size,0);
});

test("scope shutdown waits for a manually started async cleanup as well as active resources",async()=>{
 const scope=new ResourceScope(),order=[];let release;
 const early=scope.add(async()=>{order.push("early-start");await new Promise(resolve=>release=resolve);order.push("early-end");});
 const running=early();await Promise.resolve();scope.add(()=>order.push("active"));let finished=false;const shutdown=scope.dispose().then(()=>{finished=true;});
 await Promise.resolve();await Promise.resolve();assert.equal(finished,false);assert.equal(scope.size,0);release();await Promise.all([running,shutdown]);assert.deepEqual(order,["early-start","active","early-end"]);
});
