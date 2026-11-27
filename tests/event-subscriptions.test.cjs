"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {EventBus}=require("../src/kernel/EventBus.js");
const {ResourceScope}=require("../src/engines/component/ResourceScope.js");
const {ComponentContext}=require("../src/engines/component/ComponentContext.js");
function context(events,id){const scope=new ResourceScope();return {scope,context:new ComponentContext({plugin:{id:"plugin",name:"Plugin",version:"1"},component:{id,entry:"entry.cjs",process:"main"},scope,services:{},storage:{},logger:{},events})};}
test("the same callback can be subscribed independently more than once",()=>{
 const bus=new EventBus();let count=0;const handler=()=>count++;const first=bus.on("event",handler),second=bus.on("event",handler);
 bus.emit("event");assert.equal(count,2);first();bus.emit("event");assert.equal(count,3);first();bus.emit("event");assert.equal(count,4);second();assert.equal(bus.handlers.size,0);
});
test("disposing one component scope does not cancel another component's shared callback",async()=>{
 const bus=new EventBus(),first=context(bus,"first"),second=context(bus,"second");let count=0;const handler=()=>count++;
 first.context.events.on("event",handler);second.context.events.on("event",handler);bus.emit("event");assert.equal(count,2);
 await first.scope.dispose();bus.emit("event");assert.equal(count,3);assert.equal(second.scope.size,1);await second.scope.dispose();assert.equal(bus.handlers.size,0);
});
test("a throwing error reporter cannot stop synchronous sibling listeners",()=>{
 const errors=[],bus=new EventBus(error=>{errors.push(error.message);throw Error("reporter failed");});let count=0;
 bus.on("event",()=>{throw Error("listener failed");});bus.on("event",()=>count++);
 assert.doesNotThrow(()=>bus.emit("event"));assert.equal(count,1);assert.deepEqual(errors,["listener failed"]);
});
test("reporter promise rejection is contained after an asynchronous listener failure",async()=>{
 const reported=[],bus=new EventBus(async error=>{reported.push(error.message);throw Error("async reporter failed");});let count=0;
 bus.on("event",async()=>{throw Error("async listener failed");});bus.on("event",()=>count++);bus.emit("event");
 await new Promise(resolve=>setImmediate(resolve));assert.equal(count,1);assert.deepEqual(reported,["async listener failed"]);
});
test("callback arguments and unbound invocation are preserved",()=>{
 const bus=new EventBus(),value={message:"hello"};let observedThis,observedArgs;
 bus.on("event",function(...args){observedThis=this;observedArgs=args;});bus.emit("event",value,7);
 assert.equal(observedThis,undefined);assert.deepEqual(observedArgs,[value,7]);
});

test("listener additions apply on the next event while current dispatch keeps its snapshot",()=>{
 const bus=new EventBus(),calls=[];let removeSecond,added=false;
 bus.on("event",()=>{calls.push("first");removeSecond();if(!added){added=true;bus.on("event",()=>calls.push("third"));}});
 removeSecond=bus.on("event",()=>calls.push("second"));bus.emit("event");assert.deepEqual(calls,["first","second"]);
 bus.emit("event");assert.deepEqual(calls,["first","second","first","third"]);
});
