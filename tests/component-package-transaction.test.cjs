"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const {hostFixture}=require("./helpers.cjs");
const {ComponentPackages}=require("../src/engines/component/ComponentPackages.js");
function fixture(){
 const {host}=hostFixture(),source=path.join(host.PATHS.profile,"incoming"),dest=path.join(host.PATHS.plugins,".iris-components","demo");
 const manifest={schemaVersion:1,apiVersion:1,id:"demo",name:"Demo",version:"1",components:[{id:"main",entry:"main.cjs",process:"main"}]};
 for(const dir of [source,dest]){fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,"iris.plugin.json"),JSON.stringify(manifest));}
 fs.writeFileSync(path.join(dest,"main.cjs"),"old version");fs.writeFileSync(path.join(source,"main.cjs"),"new version");
 return {host,source,dest,manifest,packages:new ComponentPackages(host)};
}
for(const kind of ["dependency","identity","dual-manifest"])test(`a staged ${kind} mutation is rejected before moving the old package`,()=>{
 const f=fixture(),original=fs.cpSync;
 try{
  fs.cpSync=(source,target,options)=>{original(source,target,options);const file=path.join(target,"iris.plugin.json"),manifest=JSON.parse(fs.readFileSync(file));
   if(kind==="dependency")manifest.components[0].dependsOn=["missing"];
   if(kind==="identity")manifest.id="other";
   fs.writeFileSync(file,JSON.stringify(manifest));
   if(kind==="dual-manifest")fs.writeFileSync(path.join(target,"manifest.json"),"{}");
  };
  assert.throws(()=>f.packages.install(f.source));
  assert.equal(fs.readFileSync(path.join(f.dest,"main.cjs"),"utf8"),"old version");
  assert.equal(JSON.parse(fs.readFileSync(path.join(f.dest,"iris.plugin.json"))).id,"demo");
  assert.deepEqual(fs.readdirSync(path.dirname(f.dest)),["demo"]);
 }finally{fs.cpSync=original;}
});
test("a destination owned by a different component ID is never replaced",()=>{
 const f=fixture();fs.writeFileSync(path.join(f.dest,"iris.plugin.json"),JSON.stringify({...f.manifest,id:"other"}));
 assert.throws(()=>f.packages.install(f.source));assert.equal(fs.readFileSync(path.join(f.dest,"main.cjs"),"utf8"),"old version");
});
test("an unrecognized occupied destination is retained rather than treated as the previous package",()=>{
 const f=fixture();fs.renameSync(path.join(f.dest,"iris.plugin.json"),path.join(f.dest,"original-manifest.saved"));
 assert.throws(()=>f.packages.install(f.source));assert.equal(fs.readFileSync(path.join(f.dest,"main.cjs"),"utf8"),"old version");
});
test("post-copy entry validation failure leaves existing package untouched",()=>{
 const f=fixture(),original=fs.cpSync;
 try{
  fs.cpSync=(source,target,options)=>{original(source,target,options);fs.renameSync(path.join(target,"main.cjs"),path.join(target,"main.saved"));};
  assert.throws(()=>f.packages.install(f.source));assert.equal(fs.readFileSync(path.join(f.dest,"main.cjs"),"utf8"),"old version");
 }finally{fs.cpSync=original;}
});
test("installed ownership changed during copying is rechecked before the old directory moves",()=>{
 const f=fixture(),original=fs.cpSync;
 try{
  fs.cpSync=(source,target,options)=>{original(source,target,options);fs.writeFileSync(path.join(f.dest,"iris.plugin.json"),JSON.stringify({...f.manifest,id:"changed-owner"}));};
  assert.throws(()=>f.packages.install(f.source),/归属已改变/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(f.dest,"iris.plugin.json"))).id,"changed-owner");
  assert.equal(fs.readFileSync(path.join(f.dest,"main.cjs"),"utf8"),"old version");
 }finally{fs.cpSync=original;}
});
test("a valid changed staged version is returned from the actual activated package",()=>{
 const f=fixture(),original=fs.cpSync;
 try{
  fs.cpSync=(source,target,options)=>{original(source,target,options);fs.writeFileSync(path.join(target,"iris.plugin.json"),JSON.stringify({...f.manifest,version:"2",name:"Updated"}));};
  const result=f.packages.install(f.source);assert.equal(result.ok,true);assert.equal(result.version,"2");assert.equal(result.name,"Updated");
  assert.equal(JSON.parse(fs.readFileSync(path.join(f.dest,"iris.plugin.json"))).version,"2");
 }finally{fs.cpSync=original;}
});

test("failed activation restores a noncanonical old package to its original folder",()=>{
 const f=fixture(),old=path.join(f.host.PATHS.plugins,"original-folder"),rename=fs.renameSync;fs.renameSync(f.dest,old);
 try{
  fs.renameSync=(source,target)=>{if(String(source).includes(".staging-") && target===f.dest)throw Error("activation locked");return rename(source,target);};
  assert.throws(()=>f.packages.install(f.source),/activation locked/);assert.equal(fs.readFileSync(path.join(old,"main.cjs"),"utf8"),"old version");assert.equal(fs.existsSync(f.dest),false);
 }finally{fs.renameSync=rename;}
});
