"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const {hostFixture}=require("./helpers.cjs"),{ComponentStateStore}=require("../src/engines/component/ComponentStateStore.js");
function fixture(){const {root}=hostFixture(),store=new ComponentStateStore(path.join(root,"data")),component={id:"main",process:"main",data:{options:{color:"blue"},list:[1]}};return {store,component,api:store.forComponent("demo",component),file:path.join(store.root,"components/demo/main/main.json")};}
test("stored data merging never exposes nested manifest or caller default references",()=>{
 const f=fixture();f.api.set({saved:true});const defaults={nested:{enabled:true}},first=f.api.get(defaults);
 first.options.color="changed";first.list.push(2);first.nested.enabled=false;
 assert.equal(f.component.data.options.color,"blue");assert.deepEqual(f.component.data.list,[1]);assert.equal(defaults.nested.enabled,true);
 const next=f.api.get(defaults);assert.equal(next.options.color,"blue");assert.equal(next.nested.enabled,true);
});
test("default objects must remain objects before merge for missing and existing files",()=>{
 const f=fixture();for(const existing of [false,true]){if(existing)f.api.set({saved:true});for(const defaults of [null,[],"text",7,true])assert.throws(()=>f.api.get(defaults),/对象/);}
});
test("a custom serializer cannot replace persisted state with a non-object value",()=>{
 const f=fixture();f.api.set({keep:true});const before=fs.readFileSync(f.file);
 for(const value of [{toJSON(){return null;}},{toJSON(){return []; }},{toJSON(){return "text";}}]){assert.throws(()=>f.api.set(value),/对象/);assert.deepEqual(fs.readFileSync(f.file),before);}
});
test("invalid circular or BigInt values fail before replacing existing state",()=>{
 const f=fixture();f.api.set({keep:true});const before=fs.readFileSync(f.file),cycle={};cycle.self=cycle;
 for(const value of [cycle,{count:1n}]){assert.throws(()=>f.api.set(value));assert.deepEqual(fs.readFileSync(f.file),before);}
});
test("failed atomic replacement leaves original bytes and removes its own temporary file",()=>{
 const f=fixture();f.api.set({keep:true});const before=fs.readFileSync(f.file),rename=fs.renameSync;
 try{fs.renameSync=(from,to)=>{if(to===f.file)throw Error("locked state");return rename(from,to);};assert.throws(()=>f.api.set({keep:false}),/locked state/);}finally{fs.renameSync=rename;}
 assert.deepEqual(fs.readFileSync(f.file),before);assert.deepEqual(fs.readdirSync(path.dirname(f.file)),["main.json"]);
});
test("corrupt stored JSON remains byte-identical and default read never silently rewrites it",()=>{
 const f=fixture();fs.mkdirSync(path.dirname(f.file),{recursive:true});const bytes=Buffer.from('\uFEFF{"broken":');fs.writeFileSync(f.file,bytes);
 assert.throws(()=>f.api.get({fallback:true}));assert.deepEqual(fs.readFileSync(f.file),bytes);
});
