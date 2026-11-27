"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {ComponentRenderer}=require("../src/renderer/ComponentRenderer.js");
const plugin=(id,revision)=>({id,name:id,version:"1",revision,components:[{id:"view",entry:"view.mjs",process:"renderer",url:id,dependsOn:[]}]});
test("a renderer disposal failure is reported without preventing unrelated plugin updates",async()=>{
    const counts={bad:0,good:0};
    const renderer=new ComponentRenderer({bridge:{},logger:{error(){}},importModule:async id=>({default:class {
        start(){counts[id]++;}
        stop(){if(id==="bad")throw Error("renderer disposal failed");}
    }})});
    try {
        await renderer.refresh({generation:1,plugins:[plugin("bad","1"),plugin("good","1")]});
        const result=await renderer.refresh({generation:2,plugins:[plugin("bad","2"),plugin("good","2")]});
        assert.equal(result.bad.status,"restart-required");assert.equal(result.bad.components[0].status,"blocked");assert.match(result.bad.error,/renderer disposal failed/);
        assert.equal(result.good.status,"active");assert.deepEqual(counts,{bad:1,good:2});
        await renderer.refresh({generation:3,plugins:[plugin("bad","2"),plugin("good","2")]});assert.deepEqual(counts,{bad:1,good:2});
        const removed=await renderer.refresh({generation:4,plugins:[plugin("good","2")]});assert.equal(removed.bad,undefined);
    }finally{await renderer.shutdown();}
});
test("renderer replacement waits for asynchronous resource release before creating another instance",async()=>{
    const order=[];let release,entered,secondEntered,cleanups=0;
    const waiting=new Promise(resolve=>entered=resolve),secondWaiting=new Promise(resolve=>secondEntered=resolve);
    const renderer=new ComponentRenderer({bridge:{},importModule:async()=>({default:class {
        start(context){order.push("start");context.onDispose(async()=>{order.push("clean-start");cleanups++;if(cleanups===1)entered();else secondEntered();await new Promise(resolve=>release=resolve);order.push("clean-end");});}
    }})});
    await renderer.refresh({generation:1,plugins:[plugin("async","1")]});
    const reloading=renderer.refresh({generation:2,plugins:[plugin("async","2")]});await waiting;
    assert.deepEqual(order,["start","clean-start"]);release();await reloading;
    assert.deepEqual(order,["start","clean-start","clean-end","start"]);
    const shutdown=renderer.shutdown();
    // The new instance has its own asynchronous disposer.
    await secondWaiting;release();await shutdown;
    assert.deepEqual(order,["start","clean-start","clean-end","start","clean-start","clean-end"]);
});
