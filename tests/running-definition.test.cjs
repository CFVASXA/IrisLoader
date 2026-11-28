"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const {hostFixture}=require("./helpers.cjs"),{ComponentEngine}=require("../src/engines/component/ComponentEngine.js");
async function fixture(esm=false){
 const {host}=hostFixture(),root=path.join(host.PATHS.plugins,"versions");fs.mkdirSync(root,{recursive:true});
 const manifest={schemaVersion:1,apiVersion:1,id:"versions",name:"Version test",version:"1",components:[{id:"main",process:"main",entry:esm?"main.mjs":"main.cjs"},{id:"old-view",process:"renderer",entry:"old.mjs",data:{label:"old-default"}}]};
 fs.writeFileSync(path.join(root,"iris.plugin.json"),JSON.stringify(manifest));
 fs.writeFileSync(path.join(root,manifest.components[0].entry),esm?'export default class {start(){}}':'module.exports=class {start(){}}');
 fs.writeFileSync(path.join(root,"old.mjs"),'export default class {start(){}}');fs.writeFileSync(path.join(root,"new.mjs"),'export default class {start(){}}');
 const engine=new ComponentEngine(host);await engine.refresh();
 function update(badDependency=false){const changed=JSON.parse(JSON.stringify(manifest));changed.version="2";changed.components[1]={id:"new-view",process:"renderer",entry:"new.mjs",data:{label:"new-default"}};if(badDependency)changed.components[0].dependsOn=["missing"];fs.writeFileSync(path.join(root,"iris.plugin.json"),JSON.stringify(changed));}
 return {engine,root,manifest,update};
}
for(const kind of ["esm","dependency"])test(`a held ${kind} update keeps old renderer data and frame status bound to the running definition`,async()=>{
 const f=await fixture(kind==="esm");try{
  const before=f.engine.rendererPlan().plugins[0];f.update(kind==="dependency");await f.engine.refresh();
  assert.equal(f.engine.info().plugins.versions.status,kind==="esm"?"restart-required":"update-error");
  assert.deepEqual(f.engine.componentState("versions","old-view","get",{}),{label:"old-default"});
  assert.equal(f.engine.componentState("versions","old-view","set",{label:"saved"}),true);
  assert.throws(()=>f.engine.componentState("versions","new-view","set",{label:"wrong"}),/未知/);
  const plan=f.engine.rendererPlan();assert.equal(plan.plugins[0].revision,before.revision);
  f.engine.reportRenderer("window:1",{generation:plan.generation,plugins:{versions:{components:[{id:"old-view",status:"active"},{id:"new-view",status:"active"}]}}});
  const info=f.engine.info().plugins.versions;
  assert.equal(info.version,"2");assert.equal(info.runningVersion,"1");
  assert.equal(info.components.find(c=>c.id==="old-view").status,"active");assert.equal(info.components.some(c=>c.id==="new-view"),false);
  assert.deepEqual(f.engine.componentState("versions","old-view","get",{}),{label:"saved"});
 }finally{await f.engine.shutdown();}
});
test("a successful CommonJS update switches the renderer identity and running version together",async()=>{
 const f=await fixture();try{
  f.update();await f.engine.refresh();const info=f.engine.info().plugins.versions;assert.equal(info.runningVersion,"2");assert.equal(info.version,"2");
  assert.deepEqual(f.engine.componentState("versions","new-view","get",{}),{label:"new-default"});
  assert.throws(()=>f.engine.componentState("versions","old-view","get",{}),/未知/);
  assert.equal(f.engine.rendererPlan().plugins[0].components.some(c=>c.id==="new-view"),true);
 }finally{await f.engine.shutdown();}
});
test("held updates using the same renderer ID preserve the running default data",async()=>{
 const f=await fixture(true);try{
  const updated=JSON.parse(JSON.stringify(f.manifest));updated.version="2";updated.components[1].data.label="changed-default";
  fs.writeFileSync(path.join(f.root,"iris.plugin.json"),JSON.stringify(updated));await f.engine.refresh();
  assert.equal(f.engine.componentState("versions","old-view","get",{}).label,"old-default");
  await f.engine.setEnabled("versions",false);assert.equal(f.engine.info().plugins.versions.runningVersion,null);assert.equal(f.engine.rendererPlan().plugins.length,0);
 }finally{await f.engine.shutdown();}
});
