"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {RendererStatusStore}=require("../src/engines/component/RendererStatusStore.js");
function fixture(){return {store:new RendererStatusStore(),definitions:new Map([["demo",{components:[{id:"view",process:"renderer"},{id:"main",process:"main"}]}]])};}
function report(components=[{id:"view",status:"active"}]){return {generation:2,plugins:{demo:{components}}};}
test("malformed report envelopes cannot erase an accepted frame snapshot",()=>{
 const {store,definitions}=fixture();assert.equal(store.update("1:1",report(),2,definitions),true);
 for(const malformed of [null,[],{generation:1,plugins:{}},{generation:2,plugins:[]},{generation:2,plugins:null},{generation:2,plugins:"invalid"}]){
  assert.equal(store.update("1:1",malformed,2,definitions),false);assert.equal(store.components("demo","view",2).length,1);
 }
 for(const id of [null,undefined,"",42])assert.equal(store.update(id,report(),2,definitions),false);
});
test("null plugin records and malformed components are ignored without losing valid neighbors",()=>{
 const {store,definitions}=fixture();const mixed=report([null,undefined,7,[],{}, {id:"main",status:"active"},{id:"absent",status:"active"},{id:"view",status:"active",error:""}]);
 mixed.plugins.broken=null;mixed.plugins.array=[];assert.equal(store.update("1:1",mixed,2,definitions),true);
 assert.deepEqual(store.components("demo","view",2),[{id:"view",process:"renderer",status:"active",error:null,frameId:"1:1"}]);
 assert.equal(store.components("demo","main",2).length,0);
});
test("duplicate component identities use the first accepted record only",()=>{
 const {store,definitions}=fixture();store.update("1:1",report([{id:"view",status:"error",error:"first failure"},{id:"view",status:"active"}]),2,definitions);
 assert.equal(store.components("demo","view",2).length,1);assert.equal(store.components("demo","view",2)[0].status,"error");
});
test("snapshot consumers cannot mutate saved frame status and later caller mutations are isolated",()=>{
 const {store,definitions}=fixture(),input=report();store.update("1:1",input,2,definitions);input.plugins.demo.components[0].status="error";
 const snapshot=store.snapshot(2);snapshot[0].plugins.demo.components[0].status="disposed";delete snapshot[0].plugins.demo;
 assert.equal(store.components("demo","view",2)[0].status,"active");
 const component=store.components("demo","view",2)[0];component.error="changed";assert.equal(store.components("demo","view",2)[0].error,null);
});
test("unknown state is normalized and error strings are bounded without serializing arbitrary objects",()=>{
 const {store,definitions}=fixture();store.update("1:1",report([{id:"view",status:"surprise",error:"x".repeat(1000)}]),2,definitions);
 assert.equal(store.components("demo","view",2)[0].status,"unknown");assert.equal(store.components("demo","view",2)[0].error.length,500);
 store.update("1:1",report([{id:"view",status:"active",error:{nested:"not a string"}}]),2,definitions);
 assert.equal(store.components("demo","view",2)[0].error,null);
});
test("empty valid reports replace the frame snapshot and other frames remain independent",()=>{
 const {store,definitions}=fixture();store.update("1:1",report(),2,definitions);store.update("1:2",report(),2,definitions);
 store.update("1:1",{generation:2,plugins:{}},2,definitions);assert.equal(store.components("demo","view",2).length,1);
 store.remove("1:2");assert.equal(store.components("demo","view",2).length,0);assert.equal(store.snapshot(1).length,0);
});
