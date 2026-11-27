"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const { ReloadCoordinator } = require("../src/kernel/ReloadCoordinator.js");
const { PluginWatcher } = require("../src/kernel/PluginWatcher.js");
const { PluginSnapshot } = require("../src/kernel/PluginSnapshot.js");

test("same-turn refresh requests coalesce while one engine failure cannot suppress the other", async () => {
    const calls = [], notified = [];
    const registry = { get: id => ({ async refresh() { calls.push(id); if (id === "legacy") throw Error("legacy failure"); return {ok:true}; } }) };
    const coordinator = new ReloadCoordinator({ registry, notify: report => notified.push(report) });
    const [first, second] = await Promise.all([coordinator.request(["component"], "files-changed"), coordinator.request(["legacy","component"], "manual")]);
    assert.equal(first, second); assert.deepEqual(calls,["component","legacy"]); assert.equal(notified.length,1);
    assert.equal(first.engines.component.ok,true); assert.equal(first.errors[0].engine,"legacy");
    await coordinator.shutdown(); await assert.rejects(coordinator.request(),/closed/);
});
test("changes arriving during reload execute after it and shutdown waits for queued work", async () => {
    let release, entered; const started = new Promise(resolve => entered=resolve); const calls=[];
    const coordinator = new ReloadCoordinator({registry:{get:id=>({async refresh(){calls.push(id);if(calls.length===1){entered();await new Promise(resolve=>release=resolve);}return id;}})}});
    const first = coordinator.request(["component"]); await started;
    const next = coordinator.request(["legacy"]); let finished=false;
    const shutdown=coordinator.shutdown().then(()=>{finished=true;});
    await Promise.resolve(); assert.equal(finished,false); release();
    await Promise.all([first,next,shutdown]); assert.deepEqual(calls,["component","legacy"]); assert.equal(finished,true);
});
test("watcher requires two matching observations, merges file saves and excludes legacy by default", async () => {
    let data=new Map([["component:one","a"],["legacy:old","a"]]);const calls=[];
    const watcher=new PluginWatcher({root:"unused",snapshot:{read:()=>new Map(data)},interval:60000,coordinator:{request:async engines=>{calls.push(engines);return {errors:[]};}}});
    try {
        watcher.start(); data.set("component:one","half");await watcher.poll();assert.equal(calls.length,0);
        data.set("component:one","complete");await watcher.poll();assert.equal(calls.length,0);
        await watcher.poll();assert.deepEqual(calls,[["component"]]);await watcher.poll();assert.equal(calls.length,1);
        data.set("legacy:old","updated");await watcher.poll();await watcher.poll();assert.equal(calls.length,1);
        data.delete("component:one");await watcher.poll();await watcher.poll();assert.equal(calls.length,2);
    } finally {watcher.stop();}
    assert.equal(watcher.info().enabled,false);
});
test("a transient snapshot failure preserves the baseline and a failed refresh can retry", async () => {
    let value="old",locked=false,fail=true;const errors=[];let calls=0;
    const watcher=new PluginWatcher({root:"unused",interval:60000,snapshot:{read(){if(locked)throw Error("locked");return new Map([["component:one",value]]);}},onError:error=>errors.push(error.message),coordinator:{async request(){calls++;return {errors:fail?[{error:"reload failed"}]:[]};}}});
    try {
        watcher.start();locked=true;await watcher.poll();assert.equal(watcher.info().error,"locked");locked=false;value="new";
        await watcher.poll();await watcher.poll();assert.equal(calls,1);assert.equal(watcher.info().error,"reload failed");
        fail=false;await watcher.poll();await watcher.poll();assert.equal(calls,2);assert.equal(watcher.info().error,null);
        assert.deepEqual(errors,["locked","reload failed"]);
    } finally {watcher.stop();}
});
test("synchronous engine shutdown errors do not prevent the remaining engine cleanup", async () => {
    const { EngineRegistry } = require("../src/kernel/EngineRegistry.js");
    const registry=new EngineRegistry(); let stopped=false;
    registry.register({id:"legacy",shutdown(){stopped=true;}});
    registry.register({id:"component",shutdown(){throw Error("sync stop failed");}});
    const result=await registry.shutdown();assert.equal(stopped,true);assert.equal(result[0].status,"rejected");assert.equal(result[1].status,"fulfilled");
});
test("stopping a watcher during refresh prevents further reloads", async () => {
    let value="old",release; let calls=0;
    const watcher=new PluginWatcher({root:"unused",interval:60000,snapshot:{read:()=>new Map([["component:one",value]])},coordinator:{request:async()=>{calls++;await new Promise(resolve=>release=resolve);return {errors:[]};}}});
    watcher.start();value="new";await watcher.poll();const active=watcher.poll();watcher.stop();release();await active;
    value="another";await watcher.poll();assert.equal(calls,1);assert.equal(watcher.info().enabled,false);
});

test("stable file saves reload a real CommonJS component through the coordinator", async () => {
    const { hostFixture } = require("./helpers.cjs");
    const { ComponentEngine } = require("../src/engines/component/ComponentEngine.js");
    const fixture=hostFixture(),host=fixture.host;
    const directory=path.join(host.PATHS.plugins,"watched");fs.mkdirSync(directory,{recursive:true});
    const definition={schemaVersion:1,apiVersion:1,id:"watched",name:"Watched",version:"1",components:[{id:"main",entry:"main.cjs",process:"main"}]};
    fs.writeFileSync(path.join(directory,"iris.plugin.json"),JSON.stringify(definition));
    const entry=path.join(directory,"main.cjs");
    fs.writeFileSync(entry,'module.exports=class {async start(c){await c.storage.set({version:1});}}');
    const engine=new ComponentEngine(host);await engine.refresh();
    let notifications=0;
    const coordinator=new ReloadCoordinator({registry:{get:id=>{assert.equal(id,"component");return engine;}},notify:()=>notifications++});
    const watcher=new PluginWatcher({root:host.PATHS.plugins,coordinator,interval:60000});
    try {
        watcher.start();
        fs.writeFileSync(entry,'module.exports=class {async start(c){await c.storage.set({version:2});}}');
        await watcher.poll();assert.equal(notifications,0);await watcher.poll();
        assert.equal(notifications,1);
        assert.equal(engine.storage.forComponent("watched",definition.components[0]).get().version,2);
        assert.equal(engine.info().plugins.watched.status,"active");
    } finally {watcher.stop();await coordinator.shutdown();await engine.shutdown();}
});

test("file snapshots detect installed component edits but ignore data, logs and staging writes", () => {
    const root=fs.mkdtempSync(path.join(os.tmpdir(),"iris-watch-"));
    try {
        const plugin=path.join(root,".iris-components","demo");fs.mkdirSync(plugin,{recursive:true});
        fs.writeFileSync(path.join(plugin,"iris.plugin.json"),"{}");fs.writeFileSync(path.join(plugin,"main.cjs"),"one");
        const reader=new PluginSnapshot(root),first=reader.read();assert.equal(first.size,1);
        fs.mkdirSync(path.join(plugin,"data"));fs.writeFileSync(path.join(plugin,"data","state.json"),"{}");
        fs.mkdirSync(path.join(root,".installing-stage"));fs.writeFileSync(path.join(root,".installing-stage","manifest.json"),"{}");
        assert.deepEqual(PluginSnapshot.changed(first,reader.read()),[]);
        fs.writeFileSync(path.join(plugin,"main.cjs"),"two");assert.deepEqual(PluginSnapshot.changed(first,reader.read()),["component"]);
    } finally {fs.rmSync(root,{recursive:true,force:true});}
});
