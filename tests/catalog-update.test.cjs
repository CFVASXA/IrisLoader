"use strict";
const fs=require("node:fs"),path=require("node:path"),test=require("node:test"),assert=require("node:assert/strict");
const {hostFixture}=require("./helpers.cjs");
const {ComponentEngine}=require("../src/engines/component/ComponentEngine.js");
function fixture(){
    const {host}=hostFixture(),root=path.join(host.PATHS.plugins,"stable");fs.mkdirSync(root,{recursive:true});
    const manifest={schemaVersion:1,apiVersion:1,id:"stable",name:"Stable",version:"1",components:[{id:"main",process:"main",entry:"main.cjs",data:{starts:0}}]};
    const file=path.join(root,"iris.plugin.json");fs.writeFileSync(file,JSON.stringify(manifest));
    fs.writeFileSync(path.join(root,"main.cjs"),'module.exports=class {async start(c){this.c=c;const d=await c.storage.get();await c.storage.set({...d,starts:d.starts+1});}async stop(){const d=await this.c.storage.get();await this.c.storage.set({...d,stops:(d.stops||0)+1});}}');
    const engine=new ComponentEngine(host);return {host,root,file,manifest,engine,data:()=>engine.storage.forComponent("stable",manifest.components[0]).get()};
}
test("malformed manifest retains the running plugin and recovers after a valid update",async()=>{
    const f=fixture();try{
        await f.engine.refresh();const revision=f.engine.rendererPlan().plugins[0].revision;
        fs.writeFileSync(f.file,'{"schemaVersion":');await f.engine.refresh();
        const state=f.engine.info().plugins.stable;assert.ok(state);assert.equal(state.status,"update-error");assert.equal(state.mainStatus,"active");
        assert.deepEqual(f.data(),{starts:1});assert.equal(f.engine.rendererPlan().plugins[0].revision,revision);
        fs.writeFileSync(f.file,JSON.stringify({...f.manifest,version:"2"}));await f.engine.refresh();
        assert.equal(f.engine.info().plugins.stable.status,"active");assert.equal(f.engine.info().plugins.stable.version,"2");assert.deepEqual(f.data(),{starts:2,stops:1});
    }finally{await f.engine.shutdown();}
});
test("temporarily missing entry or manifest does not dispose the active plugin",async()=>{
    const f=fixture();try{
        await f.engine.refresh();fs.renameSync(path.join(f.root,"main.cjs"),path.join(f.root,"main.saved"));await f.engine.refresh();
        assert.equal(f.engine.info().plugins.stable.mainStatus,"active");assert.equal(f.data().starts,1);assert.equal(f.data().stops,undefined);
        fs.renameSync(path.join(f.root,"main.saved"),path.join(f.root,"main.cjs"));
        fs.renameSync(f.file,path.join(f.root,"manifest.saved"));await f.engine.refresh();
        assert.equal(f.engine.info().plugins.stable.status,"update-error");assert.equal(f.data().stops,undefined);
        fs.renameSync(path.join(f.root,"manifest.saved"),f.file);await f.engine.refresh();assert.equal(f.engine.info().plugins.stable.status,"active");
    }finally{await f.engine.shutdown();}
});
test("catalog directory read failure retains active records and reports its error",async()=>{
    const f=fixture();const original=fs.readdirSync;try{
        await f.engine.refresh();
        fs.readdirSync=(dir,...args)=>{if(String(dir)===f.host.PATHS.plugins){const error=Error("locked plugins directory");error.code="EACCES";throw error;}return original(dir,...args);};
        await f.engine.refresh();assert.equal(f.engine.info().plugins.stable.mainStatus,"active");assert.equal(f.data().stops,undefined);
        assert.match(f.engine.info().plugins.stable.error,/locked plugins directory/);
    }finally{fs.readdirSync=original;await f.engine.shutdown();}
});
test("a genuinely removed plugin directory is unloaded rather than retained",async()=>{
    const f=fixture();try{
        await f.engine.refresh();fs.renameSync(f.root,path.join(f.host.PATHS.profile,"removed-plugin"));await f.engine.refresh();
        assert.equal(f.engine.info().plugins.stable,undefined);assert.equal(f.data().stops,1);assert.equal(f.engine.rendererPlan().plugins.length,0);
    }finally{await f.engine.shutdown();}
});
test("duplicate IDs retain the known running instance but never start either ambiguous update",async()=>{
    const f=fixture();try{
        await f.engine.refresh();fs.cpSync(f.root,path.join(f.host.PATHS.plugins,"duplicate"),{recursive:true});await f.engine.refresh();
        assert.equal(f.engine.info().plugins.stable.status,"update-error");assert.equal(f.data().starts,1);assert.equal(f.data().stops,undefined);
        assert.equal(f.engine.info().issues.filter(issue=>issue.id==="stable").length,2);
    }finally{await f.engine.shutdown();}
});
test("invalid preferences cannot partially commit a newly discovered plugin definition",async()=>{
    const f=fixture();try{
        await f.engine.refresh();fs.writeFileSync(f.file,JSON.stringify({...f.manifest,version:"2"}));
        f.engine.storage.write(path.join(f.engine.storage.root,"engines.json"),{enableComponents:true,disabled:"invalid"});
        await assert.rejects(f.engine.refresh(),/启停配置无效/);
        assert.equal(f.engine.info().plugins.stable.version,"1");assert.equal(f.data().starts,1);assert.equal(f.data().stops,undefined);
    }finally{await f.engine.shutdown();}
});

for (const kind of ["missing", "cycle", "cross-process"]) {
    test(`a ${kind} dependency update retains the running plugin until corrected`,async()=>{
        const f=fixture();try{
            await f.engine.refresh();const oldPlan=f.engine.rendererPlan().plugins[0];
            const updated=JSON.parse(JSON.stringify(f.manifest));updated.version="2";
            if(kind==="missing")updated.components[0].dependsOn=["absent"];
            if(kind==="cycle")updated.components[0].dependsOn=["main"];
            if(kind==="cross-process"){
                updated.components[0].dependsOn=["view"];
                updated.components.push({id:"view",process:"renderer",entry:"view.mjs"});
                fs.writeFileSync(path.join(f.root,"view.mjs"),'export default class {start(){}}');
            }
            fs.writeFileSync(f.file,JSON.stringify(updated));await f.engine.refresh();
            const state=f.engine.info().plugins.stable;
            assert.equal(state.status,"update-error");assert.equal(state.mainStatus,"active");assert.ok(state.dependencyErrors.length);
            assert.deepEqual(f.data(),{starts:1});assert.equal(f.engine.rendererPlan().plugins[0].revision,oldPlan.revision);
            assert.deepEqual(f.engine.rendererPlan().plugins[0].components.map(c=>c.id),oldPlan.components.map(c=>c.id));
            updated.components[0].dependsOn=[];fs.writeFileSync(f.file,JSON.stringify(updated));await f.engine.refresh();
            assert.equal(f.engine.info().plugins.stable.status,"active");assert.deepEqual(f.data(),{starts:2,stops:1});
        }finally{await f.engine.shutdown();}
    });
}

test("renderer-only dependency errors reject an update before stopping main components",async()=>{
    const f=fixture();try{
        await f.engine.refresh();const updated=JSON.parse(JSON.stringify(f.manifest));
        updated.components.push({id:"view",process:"renderer",entry:"view.mjs",dependsOn:["missing-view"]});
        fs.writeFileSync(path.join(f.root,"view.mjs"),'export default class {start(){}}');
        fs.writeFileSync(f.file,JSON.stringify(updated));
        const result=await f.engine.reload("stable");assert.equal(result.ok,false);assert.equal(result.plugin.status,"update-error");
        assert.equal(result.plugin.dependencyErrors[0].process,"renderer");assert.deepEqual(f.data(),{starts:1});
        await f.engine.setEnabled("stable",false);assert.equal(f.data().stops,1);assert.equal(f.engine.info().plugins.stable.disabled,true);
    }finally{await f.engine.shutdown();}
});

test("an invalid dependency package never replaces the existing installed plugin",async()=>{
    const {ComponentPackages}=require("../src/engines/component/ComponentPackages.js");
    const f=fixture();try{
        await f.engine.refresh();const source=path.join(f.host.PATHS.profile,"incoming");fs.cpSync(f.root,source,{recursive:true});
        const updated={...f.manifest,version:"2",components:f.manifest.components.map(c=>({...c,dependsOn:["absent"]}))};
        fs.writeFileSync(path.join(source,"iris.plugin.json"),JSON.stringify(updated));
        assert.throws(()=>new ComponentPackages(f.host).install(source),/Missing dependency/);
        assert.equal(JSON.parse(fs.readFileSync(f.file)).version,"1");assert.deepEqual(f.data(),{starts:1});
        assert.equal(fs.existsSync(path.join(f.host.PATHS.plugins,".iris-components","stable")),false);
    }finally{await f.engine.shutdown();}
});
test("first discovery still isolates a bad component without suppressing unrelated valid components",async()=>{
    const f=fixture();try{
        const updated={...f.manifest,components:[...f.manifest.components,{id:"bad",process:"main",entry:"bad.cjs",dependsOn:["absent"]}]};
        fs.writeFileSync(path.join(f.root,"bad.cjs"),'throw Error("must not execute blocked component");');fs.writeFileSync(f.file,JSON.stringify(updated));
        await f.engine.refresh();const state=f.engine.info().plugins.stable;
        assert.equal(state.status,"degraded");assert.equal(state.components.find(c=>c.id==="main").status,"active");
        assert.equal(state.components.find(c=>c.id==="bad").status,"blocked");assert.deepEqual(f.data(),{starts:1});
    }finally{await f.engine.shutdown();}
});

test("disabled plugins remain disabled even when their on-disk update is invalid",async()=>{
    const f=fixture();try{
        await f.engine.refresh();fs.writeFileSync(f.file,"invalid");await f.engine.refresh();await f.engine.setEnabled("stable",false);
        assert.equal(f.engine.info().plugins.stable.disabled,true);assert.equal(f.data().starts,1);assert.equal(f.data().stops,1);
        await f.engine.setEnabled("stable",true);assert.equal(f.data().starts,1);assert.equal(f.engine.info().plugins.stable.status,"error");
    }finally{await f.engine.shutdown();}
});
