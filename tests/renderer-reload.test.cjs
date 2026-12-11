"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {ComponentRenderer}=require("../src/renderer/ComponentRenderer.js");
const plugin=(id,revision)=>({id,name:id,version:"1",revision,components:[{id:"view",entry:"view.mjs",process:"renderer",url:id,dependsOn:[]}]});
test("renderer component file bridge round-trips JSON and Uint8Array values",async()=>{
    const calls=[];let context;
    const bridge={
        componentState:async()=>({}),
        componentFile:async(...args)=>{
            calls.push(args);
            const [, , operation, name, value, options] = args;
            if(operation==="read" && name==="payload.bin")return {__irisloaderBinary:"AAH/"};
            if(operation==="read" && name==="records.json")return [{id:7}];
            if(operation==="write")return {ok:true};
            if(operation==="remove")return {ok:true};
            if(operation==="list")return [{name:"payload.bin",bytes:3}];
            return {operation,name,value,options};
        }
    };
    const renderer=new ComponentRenderer({bridge,importModule:async()=>({default:class {start(value){context=value;}}})});
    const p={...plugin("file-bridge","1"),components:[{...plugin("file-bridge","1").components[0],formats:["json","binary"]}]};
    try{
        await renderer.refresh({generation:1,plugins:[p]});
        assert.deepEqual(await context.files.read("records.json"),[{id:7}]);
        assert.deepEqual([...await context.files.read("payload.bin")],[0,1,255]);
        assert.equal(await context.files.write("records.json",[{id:8}],{format:"json"}),true);
        const binary=Uint8Array.from([0,1,255]);
        assert.equal(await context.files.write("payload.bin",binary,{format:"binary"}),true);
        assert.equal(calls.find(call=>call[2]==="write" && call[3]==="payload.bin")[4],"base64:AAH/");
        assert.deepEqual(await context.files.list(),[{name:"payload.bin",bytes:3}]);
        assert.equal(await context.files.remove("payload.bin"),true);
    }finally{await renderer.shutdown();}
});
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
