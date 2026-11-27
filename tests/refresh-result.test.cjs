"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {ReloadCoordinator}=require("../src/kernel/ReloadCoordinator.js");
const {PluginWatcher}=require("../src/kernel/PluginWatcher.js");
const {collectRefreshIssues}=require("../src/kernel/RefreshResult.js");
test("legacy returned failures and restart lists are separately visible in a refresh report",async()=>{
    const coordinator=new ReloadCoordinator({registry:{get:()=>({refresh:()=>({error:"catalog failed",errors:[{slug:"broken",error:"module failed"}],restartRequired:["native"]})})}});
    try{
        const result=await coordinator.request(["legacy"]);
        assert.equal(result.errors.length,2);assert.ok(result.errors.some(error=>error.id==="broken"));
        assert.equal(result.warnings.length,1);assert.equal(result.warnings[0].id,"native");assert.equal(result.warnings[0].restartRequired,true);
    }finally{await coordinator.shutdown();}
});
test("component update errors and degraded components are not reported as successful refreshes",()=>{
    const result=collectRefreshIssues("component",{issues:[{root:"broken-root",error:"invalid manifest"}],plugins:{old:{status:"update-error",error:"update rejected"},new:{status:"degraded",components:[{id:"main",status:"error",error:"start failed"}]},native:{status:"restart-required",error:"native cache"}}});
    assert.equal(result.errors.length,3);assert.ok(result.errors.some(error=>/main: start failed/.test(error.error)));assert.equal(result.warnings.length,1);
});
test("watcher retries returned engine failures, deduplicates logs, and accepts recovery",async()=>{
    let content="old",broken=false,calls=0;const logged=[];
    const coordinator=new ReloadCoordinator({registry:{get:()=>({refresh:()=>{calls++;return broken?{plugins:{demo:{status:"update-error",error:"bad update"}}}:{plugins:{demo:{status:"active"}}};}})}});
    const watcher=new PluginWatcher({root:"unused",snapshot:{read:()=>new Map([["component:demo",content]])},coordinator,interval:60000,onError:error=>logged.push(error.message)});
    try{
        watcher.start();content="new";broken=true;await watcher.poll();await watcher.poll();assert.equal(calls,1);assert.equal(watcher.info().error,"bad update");
        await watcher.poll();await watcher.poll();assert.equal(calls,2);assert.deepEqual(logged,["bad update"]);
        broken=false;await watcher.poll();await watcher.poll();assert.equal(calls,3);assert.equal(watcher.info().error,null);
        await watcher.poll();assert.equal(calls,3);
    }finally{watcher.stop();await coordinator.shutdown();}
});
test("restart warnings do not cause an endless automatic retry loop",async()=>{
    let content="old",calls=0;
    const coordinator=new ReloadCoordinator({registry:{get:()=>({refresh:()=>{calls++;return {plugins:{demo:{status:"restart-required",error:"restart needed"}}};}})}});
    const watcher=new PluginWatcher({root:"unused",snapshot:{read:()=>new Map([["component:demo",content]])},coordinator,interval:60000});
    try{
        watcher.start();content="new";await watcher.poll();await watcher.poll();await watcher.poll();await watcher.poll();assert.equal(calls,1);assert.equal(watcher.info().error,null);
        assert.equal(coordinator.info().lastReport.warnings.length,1);
    }finally{watcher.stop();await coordinator.shutdown();}
});
