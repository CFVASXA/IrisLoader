"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm"), { EventEmitter } = require("node:events");
const { hostFixture, loaderRoot } = require("./helpers.cjs");

test("one host entry starts Legacy and Component examples and exposes engine-qualified management", async () => {
    const fixture = hostFixture(), host = fixture.host;
    fs.cpSync(path.join(loaderRoot,"examples/legacy/hello"),path.join(host.PATHS.plugins,"legacy-hello"),{recursive:true});
    fs.cpSync(path.join(loaderRoot,"examples/component/welcome"),path.join(host.PATHS.plugins,"welcome"),{recursive:true});
    const originalLoad=host.loadPlugins;
    host.loadPlugins=()=>{const plugins=originalLoad();for(const plugin of Object.values(plugins))plugin.incompatible=false;return plugins;};
    let state, nativeStarts=0;
    const app=new EventEmitter();app.isReady=()=>false;app.commandLine={getSwitchValue:()=>"",appendSwitch(){}};app.quit=()=>{};
    const electron={app,protocol:{},webContents:{getAllWebContents:()=>[]}};
    const hooks={installElectronHook:()=>electron,installIpc:(e,s)=>{state=s;},registerProtocol(){},registerProtocolOn(){},injectPreloadIntoSession(){},readUtf8:()=>null};
    const req=name=>{
        if(name==="./host.js")return host;
        if(name==="./hooks.js")return hooks;
        if(name==="electron")return electron;
        if(name.startsWith("./"))return require(path.join(loaderRoot,"src",name));
        if(name===path.join(host.PATHS.root,"package.json"))return {name:"irisloader",version:"test"};
        if(name.includes("application.asar")){nativeStarts++;return {};}
        return require(name);
    };
    req.cache=require.cache;req.resolve=require.resolve;const module={exports:{}};
    vm.runInNewContext(fs.readFileSync(path.join(loaderRoot,"src/main.js"),"utf8"),{require:req,module,exports:module.exports,process:{pid:process.pid,versions:process.versions,platform:process.platform,resourcesPath:path.join(fixture.root,"resources")},global:{},console,setImmediate:()=>{}},{filename:"iris-host-fixture.js"});
    assert.equal(module.exports.ready,true);assert.equal(nativeStarts,1);
    await state.componentsReady;
    const info=state.api.iris.info();assert.equal(info.name,"IrisLoader");
    assert.ok(info.engines.legacy.plugins["legacy-hello"]);assert.equal(state.pluginModules.size,1);
    assert.equal(info.engines.component.plugins["iris-welcome"].components.find(c=>c.id==="status").status,"active");
    assert.equal(info.engines.component.plugins["iris-welcome"].components.find(c=>c.id==="toolbar").status,"awaiting-renderer");
    await state.api.iris.setEnabled("component","iris-welcome",false);
    assert.equal(state.api.iris.info().engines.component.plugins["iris-welcome"].status,"disabled");
    assert.equal(state.pluginModules.size,1);assert.ok(state.api.pluginsInfo()["legacy-hello"]);
    try {
        assert.equal(state.api.iris.hotReload(true).enabled,true);
        assert.equal(host.loaderConfig().hot_reload,true);
        assert.equal(state.api.iris.hotReload(false).enabled,false);
        host.saveLoaderConfig({...host.loaderConfig(),safe_mode:true});
        assert.throws(()=>state.api.iris.hotReload(true),/安全模式/);
    } finally { state.pluginWatcher.stop(); }
    const removed=await state.api.iris.uninstallComponent("iris-welcome");
    assert.equal(removed.ok,true);assert.equal(removed.dataPreserved,true);
    assert.equal(state.api.iris.info().engines.component.plugins["iris-welcome"],undefined);
    const recoveryList=state.api.iris.recoveries();assert.equal(recoveryList.records[0].recoveryId,removed.recoveryId);
    const restored=await state.api.iris.restoreComponent(removed.recoveryId);assert.equal(restored.ok,true);
    assert.equal(state.api.iris.info().engines.component.plugins["iris-welcome"].disabled,true);
    assert.equal(state.api.iris.recoveries().records.length,0);
    assert.equal(state.pluginModules.size,1);
    await state.reloadCoordinator.shutdown();
    await state.componentEngine.shutdown();state.shutdown.dispose();
});

test("invalid or destroyed renderer reports do not register lingering window cleanup",async()=>{
    const {hooksFixture}=require("./helpers.cjs");const fixture=hooksFixture(),removed=[];let accepted=false,received=0;
    fixture.hooks.installIpc(fixture.electron,{api:{},rendererScripts:()=>[],componentEngine:{reportRenderer:()=>{received++;return accepted;},removeRenderer:id=>removed.push(id)}});
    const sender=new EventEmitter();sender.id=99;sender.isDestroyed=()=>false;const handle=fixture.handlers.get("iris.components.status");
    assert.equal(await handle({sender},null),false);assert.equal(sender.listenerCount("destroyed"),0);
    sender.isDestroyed=()=>true;assert.equal(await handle({sender},{}),false);assert.equal(received,1);
    sender.isDestroyed=()=>false;accepted=true;
    await handle({sender,senderFrame:{routingId:1}},{});await handle({sender,senderFrame:{routingId:2}},{});await handle({sender,senderFrame:{routingId:1}},{});
    assert.equal(sender.listenerCount("destroyed"),1);sender.emit("destroyed");assert.deepEqual(removed,["99:1","99:2"]);
});
test("a state collector exception becomes a rejected report rather than an IPC failure",async()=>{
    const {hooksFixture}=require("./helpers.cjs");const fixture=hooksFixture();
    fixture.hooks.installIpc(fixture.electron,{api:{},rendererScripts:()=>[],componentEngine:{reportRenderer:()=>{throw Error("bad state");}}});
    const sender=new EventEmitter();sender.id=77;assert.equal(await fixture.handlers.get("iris.components.status")({sender},{}),false);
    assert.equal(sender.listenerCount("destroyed"),0);assert.ok(fixture.messages.some(args=>String(args[0]).includes("状态回报")));
});

test("renderer status IPC binds frame identity to its sender and removes closed windows", async () => {
    const { hooksFixture }=require("./helpers.cjs");const fixture=hooksFixture(),calls=[],removed=[];
    fixture.hooks.installIpc(fixture.electron,{api:{},rendererScripts:()=>[],componentEngine:{reportRenderer:(...args)=>{calls.push(args);return true;},removeRenderer:id=>removed.push(id)}});
    const sender=new EventEmitter();sender.id=42;
    const report={generation:1,plugins:{}};
    assert.equal(await fixture.handlers.get("iris.components.status")({sender,senderFrame:{routingId:7}},report),true);
    assert.equal(calls[0][0],"42:7");sender.emit("destroyed");assert.deepEqual(removed,["42:7"]);
});
