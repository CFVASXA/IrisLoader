"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),path=require("node:path");
const {LegacyRuntime}=require("../src/engines/legacy/LegacyRuntime.js");
function fixture() {
    const root=path.resolve("legacy-runtime-fixture"),records={},logs=[],stages=new Map(),changed=[];
    const state={plugins:{},pluginModules:new Map()};let notifications=0;
    const entry=(slug,injects={main:path.join(root,slug,"main.cjs")})=>({manifest:{slug,name:slug},disabled:false,incompatible:false,path:{plugin:path.join(root,slug),injects}});
    let catalog={};
    const host={loadPlugins:()=>catalog,protectedPlugins:()=>["protected"],stagesFor:id=>({main:stages.get(id)}),setStage:(id,stage,ok,error)=>stages.set(id,{ok,error}),log:(...args)=>logs.push(args)};
    const req=file=>{const value=records[file];if(value instanceof Error)throw value;return value;};req.cache={};
    const runtime=new LegacyRuntime({host,state,hooks:{readUtf8:file=>file.endsWith("missing.js")?null:"renderer source"},requireModule:req,moduleCache:{clearPluginCache:()=>({restartRequired:[]})},onChanged:value=>changed.push(value),notify:()=>notifications++});
    return {root,state,host,runtime,entry,records,logs,stages,changed,setCatalog:value=>{catalog=value;},notifications:()=>notifications};
}
test("legacy startup isolates a broken main module and keeps public status current",()=>{
    const f=fixture(),good=f.entry("protected"),bad=f.entry("bad");
    f.records[good.path.injects.main]={value:1};f.records[bad.path.injects.main]=Error("legacy broken entry");f.setCatalog({protected:good,bad});
    const info=f.runtime.load();assert.equal(f.state.pluginModules.size,1);assert.equal(info.protected.protected,true);
    assert.equal(info.protected.stages.main.ok,true);assert.equal(info.bad.stages.main.ok,false);assert.match(info.bad.stages.main.error,/broken entry/);
    assert.equal(f.changed.at(-1).protected.stages.main.ok,true);
});
test("legacy hooks retain their window and plugin arguments and contain rejected promises",async()=>{
    const f=fixture(),good=f.entry("good"),bad=f.entry("bad"),window={id:5},seen=[];
    f.records[good.path.injects.main]={onBrowserWindowCreated:(win,plugin)=>seen.push({win,plugin})};
    f.records[bad.path.injects.main]={onBrowserWindowCreated:async()=>{throw Error("async hook failed");}};
    f.setCatalog({bad,good});f.runtime.load();f.runtime.dispatch("onBrowserWindowCreated",plugin=>[window,plugin]);
    await new Promise(resolve=>setImmediate(resolve));assert.equal(seen.length,1);assert.equal(seen[0].win,window);assert.equal(seen[0].plugin,good);
    assert.ok(f.logs.some(args=>String(args[0]).includes("异步异常")));
});
test("legacy renderer listing excludes disabled, incompatible and unreadable entries",()=>{
    const f=fixture(),good=f.entry("good",{renderer:"good.js"}),disabled=f.entry("disabled",{renderer:"disabled.js"}),incompatible=f.entry("incompatible",{renderer:"incompatible.js"}),missing=f.entry("missing",{renderer:"missing.js"});
    disabled.disabled=true;incompatible.incompatible=true;f.setCatalog({good,disabled,incompatible,missing});f.runtime.load();
    assert.deepEqual(f.runtime.rendererScripts(),[{slug:"good",file:"good.js",source:"renderer source"}]);
});
test("legacy refresh stays synchronous, supports quiet batching and preserves old exports on failure",()=>{
    const f=fixture(),plugin=f.entry("good"),original={value:1};f.setCatalog({good:plugin});f.records[plugin.path.injects.main]=original;f.runtime.load();
    f.records[plugin.path.injects.main]=Error("reload broken");
    const report=f.runtime.refresh({notify:false});assert.equal(typeof report.then,"undefined");assert.equal(f.notifications(),0);
    assert.equal(f.state.pluginModules.get(plugin),original);assert.deepEqual(report.restartRequired,["good"]);assert.match(report.errors[0].error,/reload broken/);
    f.runtime.refresh();assert.equal(f.notifications(),1);
});
test("discovery failure leaves the active legacy module table untouched",()=>{
    const f=fixture(),plugin=f.entry("good"),original={value:1};f.setCatalog({good:plugin});f.records[plugin.path.injects.main]=original;f.runtime.load();
    f.host.loadPlugins=()=>{throw Error("catalog unavailable");};
    const result=f.runtime.refresh();assert.match(result.error,/catalog unavailable/);assert.equal(f.state.pluginModules.get(plugin),original);assert.equal(f.notifications(),0);
});
