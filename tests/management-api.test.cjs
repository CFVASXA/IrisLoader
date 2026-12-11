"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),{EventEmitter}=require("node:events");
const {ManagementApi}=require("../src/kernel/ManagementApi.js");
const {RuntimeShutdown}=require("../src/kernel/RuntimeShutdown.js");
function fixture(){
 let config={safe_mode:false,hot_reload:false},enabled=false,notified=0;const calls=[];
 const watcher={info:()=>({enabled}),start:()=>{calls.push("start");enabled=true;return {enabled};},stop:()=>{calls.push("stop");enabled=false;}};
 const host={loaderConfig:()=>({...config}),saveLoaderConfig:value=>{calls.push("save");config=value;}};
 const components={reload:async id=>{calls.push("reload:"+id);return {ok:true};},uninstall:async id=>{calls.push("uninstall:"+id);return {ok:true};},restore:async id=>{calls.push("restore:"+id);return {ok:true};},recoveries:()=>({records:[],issues:[]}),rendererPlan:()=>({generation:1,plugins:[]}),componentState:()=>({cleanup:true}),componentFile:async(...args)=>{calls.push(["file",...args]);return {ok:true};}};
 const registry={info:()=>({}),get:id=>({setEnabled:async(plugin,value)=>{calls.push(id+":"+plugin+":"+value);return {};}})};
 const coordinator={info:()=>({closed:false}),request:async()=>{calls.push("refresh");return {engines:{component:{}},errors:[],warnings:[],reasons:[]};}};
 const manager=new ManagementApi({host,registry,components,coordinator,watcher,version:()=>"test",notify:()=>notified++});
 return {manager,host,watcher,components,calls,config:()=>config,notifications:()=>notified};
}
test("public management surface contains methods only and excludes internal shutdown and services",()=>{
 const f=fixture(),api=f.manager.publicApi();assert.equal(Object.isFrozen(api),true);
 assert.deepEqual(Object.keys(api).sort(),["info","refresh","hotReload","setEnabled","reloadComponent","uninstallComponent","restoreComponent","recoveries","rendererPlan","componentState","componentFile"].sort());
 for(const key of ["close","assertOpen","host","registry","components","watcher","coordinator"])assert.equal(api[key],undefined);
 assert.equal(api.info().name,"IrisLoader");assert.equal(api.info().closing,false);
});
test("component file operations delegate with their full scoped arguments",async()=>{
 const f=fixture(),api=f.manager.publicApi(),options={format:"binary"};
 assert.deepEqual(await api.componentFile("demo","assets","write","icon.bin",new Uint8Array([1,2]),options),{ok:true});
 assert.deepEqual(f.calls.find(call=>Array.isArray(call)&&call[0]==="file"),["file","demo","assets","write","icon.bin",new Uint8Array([1,2]),options]);
});
test("closing rejects every administrative write before any backend side effect",async()=>{
 const f=fixture();f.manager.close();const api=f.manager.publicApi();
 assert.throws(()=>api.hotReload(true),/关闭/);
 for(const action of [()=>api.refresh(),()=>api.setEnabled("component","demo",true),()=>api.reloadComponent("demo"),()=>api.uninstallComponent("demo"),()=>api.restoreComponent("record")])await assert.rejects(action(),/关闭/);
 assert.deepEqual(f.calls,[]);assert.equal(f.config().hot_reload,false);assert.equal(f.notifications(),0);
 assert.equal(api.info().closing,true);assert.deepEqual(api.recoveries(),{records:[],issues:[]});assert.deepEqual(api.componentState("demo","view","get",{}),{cleanup:true});
 assert.throws(()=>api.componentFile("demo","view","read","data.json"),/关闭/);
});
test("hot reload preference failure rolls the running watcher back to its previous state",()=>{
 const f=fixture();f.host.saveLoaderConfig=()=>{throw Error("preferences locked");};
 assert.throws(()=>f.manager.hotReload(true),/preferences locked/);assert.equal(f.watcher.info().enabled,false);
 f.watcher.start();assert.throws(()=>f.manager.hotReload(false),/preferences locked/);assert.equal(f.watcher.info().enabled,true);
});
test("watcher startup failure never commits an enabled preference",()=>{
 const f=fixture();f.watcher.start=()=>{throw Error("snapshot unavailable");};
 assert.throws(()=>f.manager.hotReload(true),/snapshot unavailable/);assert.equal(f.config().hot_reload,false);assert.equal(f.calls.includes("save"),false);
});
test("an operation accepted before close can finish without sending a new activation notice",async()=>{
 const f=fixture();let resolve;f.components.reload=()=>new Promise(done=>resolve=done);
 const pending=f.manager.reloadComponent("demo");f.manager.close();resolve({ok:true});assert.equal((await pending).ok,true);assert.equal(f.notifications(),0);
});
test("before-quit closes management synchronously before the asynchronous cleanup starts",async()=>{
 const f=fixture(),app=new EventEmitter();let cleaned=false,signalCalls=0;app.quit=()=>{};
 const shutdown=new RuntimeShutdown(app,async()=>{assert.equal(f.manager.closing,true);cleaned=true;},()=>{},()=>{signalCalls++;f.manager.close();f.watcher.stop();});
 app.emit("before-quit",{preventDefault(){}});assert.equal(f.manager.closing,true);assert.equal(cleaned,false);
 assert.throws(()=>f.manager.hotReload(true),/关闭/);app.emit("before-quit",{preventDefault(){}});
 await shutdown.job;assert.equal(cleaned,true);assert.equal(signalCalls,1);shutdown.dispose();
});
test("a synchronous notification failure cannot turn a completed uninstall into a failed transaction",async()=>{
 const f=fixture();const result={ok:true,id:"demo",recoveryId:"saved"};const logged=[];
 f.components.uninstall=async()=>result;f.manager.notify=()=>{throw Error("window closed");};f.host.log=(...args)=>logged.push(args);
 assert.equal(await f.manager.uninstallComponent("demo"),result);assert.equal(logged.length,1);assert.match(String(logged[0][0]),/通知/);
});
test("a rejected notification is awaited and contained after a completed restore",async()=>{
 const f=fixture();const result={ok:true,id:"demo",disabled:true};const logged=[];
 f.components.restore=async()=>result;f.manager.notify=async()=>{throw Error("renderer disconnected");};f.host.log=(...args)=>logged.push(args);
 assert.equal(await f.manager.restoreComponent("record"),result);assert.equal(logged.length,1);
});
test("backend rejection propagates unchanged and does not attempt notification",async()=>{
 const f=fixture(),failure=Error("actual operation failed");f.components.reload=async()=>{throw failure;};
 await assert.rejects(f.manager.reloadComponent("demo"),error=>error===failure);assert.equal(f.notifications(),0);
});
test("logging failure also cannot replace an already committed operation result",async()=>{
 const f=fixture();f.manager.notify=()=>{throw Error("notify failed");};f.host.log=()=>{throw Error("log unavailable");};
 assert.equal((await f.manager.reloadComponent("demo")).ok,true);
});

test("successful enabled management returns its original result and notifies once",async()=>{
 const f=fixture();const result=await f.manager.reloadComponent("demo");assert.equal(result.ok,true);assert.equal(f.notifications(),1);
 assert.equal(f.manager.hotReload(true).enabled,true);assert.equal(f.config().hot_reload,true);
 const report=await f.manager.refresh();assert.deepEqual(report.component,{});assert.equal(f.calls.includes("refresh"),true);
});
