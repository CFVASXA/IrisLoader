"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const {hostFixture}=require("./helpers.cjs");
const {ComponentEngine}=require("../src/engines/component/ComponentEngine.js");
const {ComponentRemoval}=require("../src/engines/component/ComponentRemoval.js");
function fixture(managed=false,stopFails=false){
    const {host}=hostFixture(),root=path.join(host.PATHS.plugins,...(managed?[".iris-components","demo"]:["release-folder"]));fs.mkdirSync(root,{recursive:true});
    const manifest={schemaVersion:1,apiVersion:1,id:"demo",name:"Demo",version:"1",components:[{id:"main",process:"main",entry:"main.cjs",data:{starts:0}}]};
    fs.writeFileSync(path.join(root,"iris.plugin.json"),JSON.stringify(manifest));
    fs.writeFileSync(path.join(root,"main.cjs"),'module.exports=class {async start(c){this.c=c;const d=await c.storage.get();await c.storage.set({...d,starts:d.starts+1});}async stop(){'+(stopFails?'throw Error("stop failed");':'const d=await this.c.storage.get();await this.c.storage.set({...d,stopped:true});')+'}}');
    const engine=new ComponentEngine(host);return {host,root,manifest,engine,data:()=>engine.storage.forComponent("demo",manifest.components[0]).get()};
}
for(const managed of [false,true])test(`component uninstall recycles the ${managed?"managed":"noncanonical"} directory and keeps data`,async()=>{
    const f=fixture(managed);try{
        await f.engine.refresh();const result=await f.engine.uninstall("demo");
        assert.equal(result.ok,true);assert.equal(result.dataPreserved,true);assert.equal(fs.existsSync(f.root),false);
        assert.equal(fs.existsSync(path.join(result.recoveryPath,"main.cjs")),true);assert.deepEqual(f.data(),{starts:1,stopped:true});
        const receipt=JSON.parse(fs.readFileSync(result.receipt));assert.equal(receipt.originalRoot,f.root);assert.equal(receipt.status,"removed");
        assert.equal(f.engine.info().plugins.demo,undefined);assert.equal(f.engine.rendererPlan().plugins.length,0);
        await f.engine.refresh();assert.equal(f.engine.info().plugins.demo,undefined);
    }finally{await f.engine.shutdown();}
});
test("failed main disposal prevents directory movement and returns restart required",async()=>{
    const f=fixture(false,true);try{
        await f.engine.refresh();const result=await f.engine.uninstall("demo");assert.equal(result.ok,false);assert.equal(result.restartRequired,true);
        assert.equal(fs.existsSync(f.root),true);assert.equal(fs.existsSync(path.join(f.host.PATHS.plugins,".iris-trash")),false);
        assert.equal(f.data().starts,1);assert.equal(f.engine.info().plugins.demo.cleanupErrors[0].id,"main");
    }finally{await f.engine.shutdown();}
});
test("locked directory is retained and uninstall can be retried without recreating the plugin",async()=>{
    const f=fixture(),original=fs.renameSync;try{
        await f.engine.refresh();fs.renameSync=(from,to)=>{if(from===f.root)throw Error("locked directory");return original(from,to);};
        const result=await f.engine.uninstall("demo");assert.equal(result.ok,false);assert.equal(result.stopped,true);assert.match(result.error,/locked/);
        assert.equal(fs.existsSync(f.root),true);assert.equal(f.engine.rendererPlan().plugins.length,0);
        await f.engine.refresh();assert.equal(f.engine.info().plugins.demo.disabled,true);assert.equal(f.data().starts,1);
        fs.renameSync=original;const retry=await f.engine.uninstall("demo");assert.equal(retry.ok,true);assert.equal(f.data().starts,1);
    }finally{fs.renameSync=original;await f.engine.shutdown();}
});
test("duplicate IDs and changed manifest ownership are rejected before stopping a plugin",async()=>{
    const f=fixture();try{
        await f.engine.refresh();const duplicate=path.join(f.host.PATHS.plugins,"duplicate");fs.cpSync(f.root,duplicate,{recursive:true});
        await assert.rejects(f.engine.uninstall("demo"),/相同组件 ID/);assert.deepEqual(f.data(),{starts:1});
        fs.renameSync(duplicate,path.join(f.host.PATHS.profile,"duplicate-outside"));
        fs.writeFileSync(path.join(f.root,"iris.plugin.json"),JSON.stringify({...f.manifest,id:"other"}));
        await assert.rejects(f.engine.uninstall("demo"),/ID 已变化/);assert.deepEqual(f.data(),{starts:1});assert.ok(fs.existsSync(f.root));
    }finally{await f.engine.shutdown();}
});
test("uninstall with a same-ID legacy plugin removes only the component directory",async()=>{
    const f=fixture();try{
        const legacy=path.join(f.host.PATHS.plugins,"demo");fs.mkdirSync(legacy);fs.writeFileSync(path.join(legacy,"manifest.json"),JSON.stringify({manifest_version:4,type:"extension",slug:"demo",name:"Legacy",version:"1"}));
        f.host.setConfig("demo",{legacy:true});await f.engine.refresh();const result=await f.engine.uninstall("demo");
        assert.equal(result.ok,true);assert.equal(f.host.getConfig("demo").legacy,true);assert.ok(f.host.loadPlugins().demo);assert.ok(fs.existsSync(legacy));
    }finally{await f.engine.shutdown();}
});
test("unknown ID and out-of-root or linked targets cannot move any files",async()=>{
    const f=fixture();try{
        await f.engine.refresh();await assert.rejects(f.engine.uninstall("missing"),/未知/);
        const removal=new ComponentRemoval(f.host.PATHS.plugins);
        assert.throws(()=>removal.inspect({id:"demo",root:f.host.PATHS.plugins}),/宿主管理/);
        assert.throws(()=>removal.inspect({id:"demo",root:f.host.PATHS.profile}),/宿主管理/);
        const link=path.join(f.host.PATHS.plugins,"linked");fs.symlinkSync(f.root,link,process.platform==="win32"?"junction":"dir");
        assert.throws(()=>removal.inspect({id:"demo",root:link}),/联接/);assert.ok(fs.existsSync(f.root));
    }finally{await f.engine.shutdown();}
});
test("receipt status update failure reports successful movement with a recovery warning",async()=>{
    const f=fixture(),original=fs.writeFileSync;try{
        await f.engine.refresh();fs.writeFileSync=(file,...args)=>{
            if(String(file).endsWith("receipt.json") && !args[1]?.flag)throw Error("receipt update locked");
            return original(file,...args);
        };
        const result=await f.engine.uninstall("demo");assert.equal(result.ok,true);assert.match(result.warning,/收据状态更新失败/);
        assert.ok(fs.existsSync(result.recoveryPath));assert.ok(fs.existsSync(result.receipt));assert.equal(fs.existsSync(f.root),false);
    }finally{fs.writeFileSync=original;await f.engine.shutdown();}
});
test("preference write failure stops before file movement and leaves data available",async()=>{
    const f=fixture();try{
        await f.engine.refresh();f.engine.storage.setEnabled=()=>{throw Error("preferences locked");};
        const result=await f.engine.uninstall("demo");assert.equal(result.ok,false);assert.match(result.error,/preferences locked/);
        assert.equal(fs.existsSync(f.root),true);assert.equal(fs.existsSync(path.join(f.host.PATHS.plugins,".iris-trash")),false);
        assert.deepEqual(f.data(),{starts:1,stopped:true});
    }finally{await f.engine.shutdown();}
});

test("invalid entry paths do not prevent identifying a package for uninstall",async()=>{
    const f=fixture();try{
        await f.engine.refresh();fs.writeFileSync(path.join(f.root,"iris.plugin.json"),JSON.stringify({...f.manifest,components:[{...f.manifest.components[0],entry:"missing.cjs"}]}));
        await f.engine.refresh();assert.equal(f.engine.info().plugins.demo.status,"update-error");
        assert.equal((await f.engine.uninstall("demo")).ok,true);assert.equal(fs.existsSync(f.root),false);
    }finally{await f.engine.shutdown();}
});
