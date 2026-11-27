"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),{EventEmitter}=require("node:events");
const {RuntimeShutdown}=require("../src/kernel/RuntimeShutdown.js");
function appFixture(){const app=new EventEmitter();let quits=0;app.quit=()=>{quits++;};return {app,quits:()=>quits,request:()=>app.emit("before-quit",{preventDefault(){}})};}
test("closing hook failure plus broken diagnostics still runs cleanup and quits",async()=>{
 const f=appFixture();let cleaned=0;
 const runtime=new RuntimeShutdown(f.app,()=>cleaned++,()=>{throw Error("reporter failed");},()=>{throw Error("close hook failed");});
 assert.doesNotThrow(f.request);assert.ok(runtime.job);await runtime.job;assert.equal(cleaned,1);assert.equal(f.quits(),1);runtime.dispose();
});
test("rejected cleanup and async diagnostic failure do not create a rejected shutdown job",async()=>{
 const f=appFixture(),reported=[];
 const runtime=new RuntimeShutdown(f.app,async()=>{throw Error("cleanup failed");},async error=>{reported.push(error.message);throw Error("async report failed");});
 f.request();await runtime.job;await new Promise(resolve=>setImmediate(resolve));assert.deepEqual(reported,["cleanup failed"]);assert.equal(f.quits(),1);runtime.dispose();
});
test("a reentrant quit request from the synchronous closing hook starts cleanup only once",async()=>{
 const f=appFixture();let hooks=0,cleanups=0;
 const runtime=new RuntimeShutdown(f.app,()=>cleanups++,()=>{},()=>{hooks++;if(hooks===1)f.request();});
 f.request();await runtime.job;assert.equal(hooks,1);assert.equal(cleanups,1);assert.equal(f.quits(),1);runtime.dispose();
});
test("a thrown final quit is diagnosed without rerunning component cleanup",async()=>{
 const f=appFixture(),errors=[];let cleaned=0;f.app.quit=()=>{throw Error("quit failed");};
 const runtime=new RuntimeShutdown(f.app,()=>cleaned++,error=>errors.push(error.message));f.request();await runtime.job;
 assert.equal(cleaned,1);assert.equal(runtime.finished,true);assert.deepEqual(errors,["quit failed"]);f.request();assert.equal(cleaned,1);runtime.dispose();
});
test("an asynchronously rejected closing signal is observed without cancelling cleanup",async()=>{
 const f=appFixture(),errors=[];let cleaned=false;
 const runtime=new RuntimeShutdown(f.app,()=>{cleaned=true;},error=>errors.push(error.message),async()=>{throw Error("close rejected");});
 f.request();await runtime.job;await new Promise(resolve=>setImmediate(resolve));assert.equal(cleaned,true);assert.deepEqual(errors,["close rejected"]);assert.equal(f.quits(),1);runtime.dispose();
});
