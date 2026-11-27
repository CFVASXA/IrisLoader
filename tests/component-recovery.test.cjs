"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const {hostFixture}=require("./helpers.cjs");const {ComponentEngine}=require("../src/engines/component/ComponentEngine.js");
async function fixture(managed=false){
 const {host}=hostFixture(),root=path.join(host.PATHS.plugins,...(managed?[".iris-components","custom"]:["old-folder"]));fs.mkdirSync(root,{recursive:true});
 const component={id:"main",process:"main",entry:"main.cjs",data:{starts:0}};
 fs.writeFileSync(path.join(root,"iris.plugin.json"),JSON.stringify({schemaVersion:1,apiVersion:1,id:"demo",name:"Demo",version:"1",components:[component]}));
 fs.writeFileSync(path.join(root,"main.cjs"),'module.exports=class {async start(c){const d=await c.storage.get();await c.storage.set({starts:d.starts+1});}}');
 const engine=new ComponentEngine(host);await engine.refresh();const removed=await engine.uninstall("demo");
 return {host,root,engine,removed,component,data:()=>engine.storage.forComponent("demo",component).get()};
}
for(const managed of [false,true])test(`recover ${managed?"managed":"custom"} directory without executing it or losing data`,async()=>{
 const f=await fixture(managed);try{
  const listed=f.engine.recoveries();assert.equal(listed.records.length,1);assert.equal(listed.records[0].recoveryId,f.removed.recoveryId);
  const result=await f.engine.restore(f.removed.recoveryId);assert.equal(result.ok,true);assert.equal(result.disabled,true);assert.equal(result.root,f.root);
  assert.equal(f.engine.info().plugins.demo.disabled,true);assert.equal(f.engine.rendererPlan().plugins.length,0);assert.equal(f.data().starts,1);
  assert.equal(f.engine.recoveries().records.length,0);assert.equal(JSON.parse(fs.readFileSync(f.removed.receipt)).status,"restored");
  await f.engine.setEnabled("demo",true);assert.equal(f.data().starts,2);
 }finally{await f.engine.shutdown();}
});
test("occupied original path is never overwritten and leaves the recovery copy intact",async()=>{
 const f=await fixture();try{
  fs.mkdirSync(f.root);fs.writeFileSync(path.join(f.root,"keep.txt"),"new owner");
  await assert.rejects(f.engine.restore(f.removed.recoveryId),/占用/);assert.equal(fs.readFileSync(path.join(f.root,"keep.txt"),"utf8"),"new owner");assert.ok(fs.existsSync(f.removed.recoveryPath));
 }finally{await f.engine.shutdown();}
});
test("a same-ID component at another directory prevents ambiguous recovery",async()=>{
 const f=await fixture();try{
  const duplicate=path.join(f.host.PATHS.plugins,"duplicate");fs.cpSync(f.removed.recoveryPath,duplicate,{recursive:true});
  await assert.rejects(f.engine.restore(f.removed.recoveryId),/相同组件 ID/);assert.equal(fs.existsSync(f.root),false);assert.ok(fs.existsSync(duplicate));
 }finally{await f.engine.shutdown();}
});
for(const field of ["originalRoot","recoveryRoot","id"])test(`tampered ${field} cannot redirect recovery`,async()=>{
 const f=await fixture();try{
  const receipt=JSON.parse(fs.readFileSync(f.removed.receipt));receipt[field]=field==="id"?"other":f.host.PATHS.profile;
  fs.writeFileSync(f.removed.receipt,JSON.stringify(receipt));await assert.rejects(f.engine.restore(f.removed.recoveryId));
  assert.ok(fs.existsSync(f.removed.recoveryPath));assert.equal(fs.existsSync(f.root),false);
 }finally{await f.engine.shutdown();}
});
test("invalid recovery IDs and linked records are rejected",async()=>{
 const f=await fixture();try{
  for(const id of ["..",f.removed.receipt,"invalid",null])await assert.rejects(f.engine.restore(id),/记录 ID/);
  const real=f.removed.recoveryPath+"-saved";fs.renameSync(f.removed.recoveryPath,real);fs.symlinkSync(real,f.removed.recoveryPath,process.platform==="win32"?"junction":"dir");
  await assert.rejects(f.engine.restore(f.removed.recoveryId),/联接/);assert.ok(fs.existsSync(real));
 }finally{await f.engine.shutdown();}
});
test("restore move failure is retryable and remains disabled",async()=>{
 const f=await fixture(),original=fs.renameSync;try{
  fs.renameSync=(source,target)=>{if(source===f.removed.recoveryPath)throw Error("restore locked");return original(source,target);};
  await assert.rejects(f.engine.restore(f.removed.recoveryId),/restore locked/);assert.ok(fs.existsSync(f.removed.recoveryPath));
  fs.renameSync=original;assert.equal((await f.engine.restore(f.removed.recoveryId)).ok,true);assert.equal(f.data().starts,1);
 }finally{fs.renameSync=original;await f.engine.shutdown();}
});
test("a prepared receipt with an actually moved valid copy can still be recovered",async()=>{
 const f=await fixture();try{
  const receipt=JSON.parse(fs.readFileSync(f.removed.receipt));receipt.status="prepared";fs.writeFileSync(f.removed.receipt,JSON.stringify(receipt));
  assert.equal((await f.engine.restore(f.removed.recoveryId)).ok,true);assert.equal(f.data().starts,1);
 }finally{await f.engine.shutdown();}
});
test("preference write failure leaves the recycled copy unmoved",async()=>{
 const f=await fixture();try{
  f.engine.storage.setEnabled=()=>{throw Error("preferences locked");};
  await assert.rejects(f.engine.restore(f.removed.recoveryId),/preferences locked/);assert.ok(fs.existsSync(f.removed.recoveryPath));assert.equal(fs.existsSync(f.root),false);
 }finally{await f.engine.shutdown();}
});
test("receipt update failure reports successful disabled recovery without a second move",async()=>{
 const f=await fixture(),original=fs.writeFileSync;try{
  fs.writeFileSync=(file,...args)=>{if(file===f.removed.receipt)throw Error("receipt locked");return original(file,...args);};
  const result=await f.engine.restore(f.removed.recoveryId);assert.equal(result.ok,true);assert.match(result.warning,/收据更新失败/);
  assert.equal(f.engine.info().plugins.demo.disabled,true);assert.equal(f.data().starts,1);assert.ok(fs.existsSync(f.root));assert.equal(fs.existsSync(f.removed.recoveryPath),false);
  await assert.rejects(f.engine.restore(f.removed.recoveryId));assert.ok(fs.existsSync(f.root));
 }finally{fs.writeFileSync=original;await f.engine.shutdown();}
});

test("invalid copied dependencies block recovery until the copy is corrected",async()=>{
 const f=await fixture();try{
  const file=path.join(f.removed.recoveryPath,"iris.plugin.json"),manifest=JSON.parse(fs.readFileSync(file));manifest.components[0].dependsOn=["missing"];fs.writeFileSync(file,JSON.stringify(manifest));
  await assert.rejects(f.engine.restore(f.removed.recoveryId),/依赖无效/);assert.equal(fs.existsSync(f.root),false);assert.equal(f.engine.recoveries().issues.length,1);
  manifest.components[0].dependsOn=[];fs.writeFileSync(file,JSON.stringify(manifest));assert.equal((await f.engine.restore(f.removed.recoveryId)).ok,true);
 }finally{await f.engine.shutdown();}
});
