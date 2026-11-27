"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const {hostFixture}=require("./helpers.cjs");
const {ComponentEngine}=require("../src/engines/component/ComponentEngine.js");
function fixture() {
    const {host}=hostFixture();
    for(const id of ["first","second"]) {
        const root=path.join(host.PATHS.plugins,id);fs.mkdirSync(root,{recursive:true});
        fs.writeFileSync(path.join(root,"iris.plugin.json"),JSON.stringify({schemaVersion:1,apiVersion:1,id,name:id,version:"1",components:[{id:"main",process:"main",entry:"main.cjs",data:{starts:0}},{id:"view",process:"renderer",entry:"view.mjs"}]}));
        fs.writeFileSync(path.join(root,"main.cjs"),'module.exports=class {async start(c){this.c=c;const d=await c.storage.get();await c.storage.set({...d,starts:d.starts+1});}async stop(){const d=await this.c.storage.get();await this.c.storage.set({...d,stops:(d.stops||0)+1});}}');
        fs.writeFileSync(path.join(root,"view.mjs"),'export default class {start(){}}');
    }
    const engine=new ComponentEngine(host);
    return {host,engine,state:id=>engine.storage.forComponent(id,{id:"main",process:"main"}).get()};
}
test("targeted reload recreates one plugin and updates only its renderer revision",async()=>{
    const f=fixture();try {
        await f.engine.refresh();const before=f.engine.rendererPlan();
        const result=await f.engine.reload("first");assert.equal(result.ok,true);
        assert.deepEqual(f.state("first"),{starts:2,stops:1});assert.deepEqual(f.state("second"),{starts:1});
        const after=f.engine.rendererPlan();
        assert.notEqual(after.plugins.find(p=>p.id==="first").revision,before.plugins.find(p=>p.id==="first").revision);
        assert.equal(after.plugins.find(p=>p.id==="second").revision,before.plugins.find(p=>p.id==="second").revision);
    }finally{await f.engine.shutdown();}
});
test("old stop hooks finish with the old dependency cache before fresh modules are loaded",async()=>{
    const f=fixture();const root=path.join(f.host.PATHS.plugins,"first"),helper=path.join(root,"helper.cjs");
    fs.writeFileSync(helper,'exports.version=1;');
    fs.writeFileSync(path.join(root,"main.cjs"),'module.exports=class {async start(c){this.c=c;const d=await c.storage.get();await c.storage.set({...d,events:[...(d.events||[]),"start:"+require("./helper.cjs").version]});}async stop(){const d=await this.c.storage.get();await this.c.storage.set({...d,events:[...(d.events||[]),"stop:"+require("./helper.cjs").version]});}}');
    try {
        await f.engine.refresh();fs.writeFileSync(helper,'exports.version=2;');
        const result=await f.engine.reload("first");assert.equal(result.ok,true);
        assert.deepEqual(f.state("first").events,["start:1","stop:1","start:2"]);
    }finally{await f.engine.shutdown();}
});

test("reload does not enable a disabled plugin",async()=>{
    const f=fixture();try {
        await f.engine.refresh();await f.engine.setEnabled("first",false);const before=f.state("first");
        const result=await f.engine.reload("first");assert.equal(result.ok,false);assert.equal(result.plugin.status,"disabled");
        assert.deepEqual(f.state("first"),before);assert.equal(f.engine.rendererPlan().plugins.some(p=>p.id==="first"),false);
    }finally{await f.engine.shutdown();}
});
test("failed disposal blocks fresh instances and remains restart-required on retry",async()=>{
    const f=fixture();const root=path.join(f.host.PATHS.plugins,"first");
    fs.writeFileSync(path.join(root,"main.cjs"),'module.exports=class {async start(c){const d=await c.storage.get();await c.storage.set({...d,starts:d.starts+1});}async stop(){throw Error("stop fixture failed");}}');
    try {
        await f.engine.refresh();const result=await f.engine.reload("first");
        assert.equal(result.ok,false);assert.equal(result.restartRequired,true);
        assert.deepEqual(result.plugin.cleanupErrors,[{id:"main",error:"stop fixture failed"}]);
        assert.equal(f.state("first").starts,1);assert.equal(f.state("second").starts,1);
        const again=await f.engine.reload("first");assert.equal(again.restartRequired,true);assert.equal(f.state("first").starts,1);
    }finally{await f.engine.shutdown();}
});

test("invalid identities and renamed manifests cannot reload the wrong plugin",async()=>{
    const f=fixture();try {
        await f.engine.refresh();await assert.rejects(f.engine.reload("missing"),/未知/);
        const file=path.join(f.host.PATHS.plugins,"first","iris.plugin.json"),manifest=JSON.parse(fs.readFileSync(file));
        manifest.id="renamed";fs.writeFileSync(file,JSON.stringify(manifest));
        await assert.rejects(f.engine.reload("first"),/ID 已变化/);assert.equal(f.state("first").starts,1);
    }finally{await f.engine.shutdown();}
});
test("invalid updated entry leaves the previously active plugin in place",async()=>{
    const f=fixture();try {
        await f.engine.refresh();const file=path.join(f.host.PATHS.plugins,"first","iris.plugin.json"),manifest=JSON.parse(fs.readFileSync(file));
        manifest.components[0].entry="missing.cjs";fs.writeFileSync(file,JSON.stringify(manifest));
        await assert.rejects(f.engine.reload("first"));assert.equal(f.engine.info().plugins.first.status,"active");assert.deepEqual(f.state("first"),{starts:1});
    }finally{await f.engine.shutdown();}
});
test("ESM manual reload reports restart and retains the running main instance",async()=>{
    const f=fixture();try {
        const file=path.join(f.host.PATHS.plugins,"first","iris.plugin.json"),manifest=JSON.parse(fs.readFileSync(file));
        manifest.components[0].entry="main.mjs";fs.writeFileSync(file,JSON.stringify(manifest));
        fs.writeFileSync(path.join(f.host.PATHS.plugins,"first","main.mjs"),'export default class {async start(c){await c.storage.set({starts:1});}}');
        await f.engine.refresh();const before=f.engine.rendererPlan().plugins.find(p=>p.id==="first");const result=await f.engine.reload("first");
        assert.equal(result.ok,false);assert.equal(result.restartRequired,true);assert.equal(result.plugin.mainStatus,"active");assert.equal(f.state("first").starts,1);
        const after=f.engine.rendererPlan().plugins.find(p=>p.id==="first");assert.ok(after);assert.equal(after.revision,before.revision);
        assert.deepEqual(after.components.map(c=>c.entry),before.components.map(c=>c.entry));
    }finally{await f.engine.shutdown();}
});
test("a failed component start is returned as a degraded reload, never success",async()=>{
    const f=fixture();try {
        await f.engine.refresh();fs.writeFileSync(path.join(f.host.PATHS.plugins,"first","main.cjs"),'module.exports=class {start(){throw Error("start failed");}}');
        const result=await f.engine.reload("first");assert.equal(result.ok,false);assert.equal(result.plugin.status,"degraded");assert.match(result.plugin.components[0].error,/start failed/);
        assert.equal(f.state("second").starts,1);
    }finally{await f.engine.shutdown();}
});
