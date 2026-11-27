"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
function fixture(invoke,auth=false){
 const source=fs.readFileSync(path.join(__dirname,"../src/preload.js"),"utf8");
 const start=source.indexOf("async function irisInvoke("),end=source.indexOf("\nfunction reportError(",start);
 assert.ok(start>=0 && end>start);const exposed=new Map();
 vm.runInNewContext(source.slice(start,end),{invoke,MQGA_AUTH_PAGE:auth,mqgaObject:{},apiMethods:{},expose:(name,value)=>exposed.set(name,value)});
 return {api:exposed.get("IrisLoader"),exposed};
}
test("page management methods await the public namespace and keep engine-qualified arguments",async()=>{
 const calls=[];const f=fixture(async(method,args)=>{calls.push({method:Array.from(method),args:Array.from(args || [])});return {ok:true};});
 await f.api.setEnabled("component","demo",true);await f.api.reloadComponent("demo");await f.api.hotReload(false);await f.api.uninstallComponent("demo");await f.api.restoreComponent("recovery-id");
 assert.deepEqual(calls,[
  {method:["iris","setEnabled"],args:["component","demo",true]},
  {method:["iris","reloadComponent"],args:["demo"]},
  {method:["iris","hotReload"],args:[false]},
  {method:["iris","uninstallComponent"],args:["demo"]},
  {method:["iris","restoreComponent"],args:["recovery-id"]}
 ]);
 assert.equal(f.api.name,"IrisLoader");assert.equal("api" in f.api,false);
});
test("page bridge rejects transport errors while retaining structured unsuccessful operation results",async()=>{
 let fail=true;const f=fixture(async()=>fail?{mqga_error:"restore identity mismatch"}:{ok:false,error:"locked",stopped:true});
 await assert.rejects(f.api.restoreComponent("record"),/restore identity mismatch/);
 fail=false;const result=await f.api.uninstallComponent("demo");assert.equal(result.ok,false);assert.equal(result.stopped,true);assert.equal(result.error,"locked");
});
test("public reads and component state are asynchronous and preserve result values",async()=>{
 const f=fixture(async(method,args)=>method[1]==="componentState" ? args[2]==="set" ? true : {visible:true} : {method:method[1]});
 for(const method of ["info","refresh","recoveries","rendererPlan"]){const pending=f.api[method]();assert.equal(typeof pending.then,"function");assert.equal((await pending).method,method);}
 assert.equal((await f.api.componentState("demo","view","get",{})).visible,true);
 assert.equal(await f.api.componentState("demo","view","set",{visible:true}),true);
});
test("authentication frames do not expose the new management bridge",()=>{
 const f=fixture(async()=>{throw Error("must not be called");},true);assert.equal(f.api,undefined);assert.equal(f.exposed.size,0);
});
