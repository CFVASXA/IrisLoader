"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {ComponentRuntime}=require("../src/engines/component/ComponentRuntime.js");
const component=id=>({id,process:"main",entry:id+".cjs",dependsOn:[]});
const plugin=(id,ids)=>({id,name:id,version:"1",components:ids.map(component)});
function runtime(classes,logger){return new ComponentRuntime({logger,loadModule:async(p,c)=>classes[c.id]});}
test("diagnostic failure while reporting a broken component does not suppress its healthy sibling",async()=>{
 let started=0;const loader=runtime({bad:class {start(){throw Error("real start error");}},good:class {start(){started++;}}},{error(){throw Error("logger unavailable");}});
 try{const info=await loader.load(plugin("one",["bad","good"]));assert.equal(started,1);assert.equal(info.status,"degraded");assert.equal(info.components[0].error,"real start error");}finally{await loader.shutdown();}
});
test("logger failure during disposal cannot prevent remaining components or plugins from stopping",async()=>{
 const stops=[];const loader=runtime({bad:class {start(){} stop(){stops.push("bad");throw Error("real stop error");}},good:class {start(){} stop(){stops.push("good");}}},{error(){throw Error("log failed");}});
 await loader.load(plugin("first",["good"]));await loader.load(plugin("second",["good","bad"]));await loader.shutdown();
 assert.deepEqual(stops,["bad","good","good"]);assert.deepEqual(Object.keys(loader.info()),[]);assert.deepEqual(loader.disposalInfo("second").errors,[{id:"bad",error:"real stop error"}]);
});
test("component context logging contains rejected adapter promises and preserves method receiver",async()=>{
 const logger={prefix:"adapter",calls:[],async info(...args){assert.equal(this.prefix,"adapter");this.calls.push(args);throw Error("async log failed");}};
 const loader=runtime({good:class {start(c){c.logger.info("hello");c.logger.warn("optional missing");}}},logger);
 try{const result=await loader.load(plugin("one",["good"]));await new Promise(resolve=>setImmediate(resolve));assert.equal(result.status,"active");assert.equal(logger.calls[0][0],"[one/good]");assert.equal(logger.calls[0][1],"hello");}finally{await loader.shutdown();}
});
test("a throwing logging property accessor remains a diagnostic failure only",async()=>{
 const logger={get error(){throw Error("getter failed");}};const loader=runtime({bad:class {start(){throw Error("original failure");}}},logger);
 try{const result=await loader.load(plugin("one",["bad"]));assert.equal(result.components[0].error,"original failure");}finally{await loader.shutdown();}
});
