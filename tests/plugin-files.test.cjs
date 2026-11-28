"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const {hostFixture}=require("./helpers.cjs");
const {ComponentEngine}=require("../src/engines/component/ComponentEngine.js");
const {PluginSnapshot}=require("../src/kernel/PluginSnapshot.js");
const {PluginFiles}=require("../src/kernel/PluginFiles.js");
function filesFixture(t){
    const {host}=hostFixture(),root=path.join(host.PATHS.plugins,"files");fs.mkdirSync(root,{recursive:true});return root;
}
test("file fingerprints include paths, content and metadata even for equal-sized edits",t=>{
    const root=filesFixture(t),file=path.join(root,"entry.cjs");fs.writeFileSync(file,"aaaa");
    const first=PluginFiles.digest(root,{version:1});assert.equal(PluginFiles.digest(root,{version:1}),first);
    assert.notEqual(PluginFiles.digest(root,{version:2}),first);
    fs.writeFileSync(file,"bbbb");assert.notEqual(PluginFiles.digest(root,{version:1}),first);
    const edited=PluginFiles.digest(root,{version:1});fs.renameSync(file,path.join(root,"other.cjs"));assert.notEqual(PluginFiles.digest(root,{version:1}),edited);
});
test("large resources are hashed in bounded chunks and produce content-sensitive results",t=>{
    const root=filesFixture(t),file=path.join(root,"asset.bin"),bytes=Buffer.alloc(256*1024+17,7);fs.writeFileSync(file,bytes);
    const original=fs.readSync;let largest=0,reads=0;
    try{
        fs.readSync=(fd,buffer,offset,length,position)=>{largest=Math.max(largest,length);reads++;return original(fd,buffer,offset,length,position);};
        const first=PluginFiles.digest(root);assert.ok(reads>=5);assert.ok(largest<=64*1024);
        bytes[bytes.length-1]=8;fs.writeFileSync(file,bytes);assert.notEqual(PluginFiles.digest(root),first);
    }finally{fs.readSync=original;}
});
test("plugin directory links are not followed into external files or recursive cycles",t=>{
    const root=filesFixture(t),outside=path.join(path.dirname(root),"outside");fs.mkdirSync(outside);fs.writeFileSync(path.join(root,"code.cjs"),"code");
    fs.writeFileSync(path.join(outside,"state.json"),"old");const before=PluginFiles.digest(root);
    fs.symlinkSync(outside,path.join(root,"linked"),process.platform==="win32"?"junction":"dir");
    fs.symlinkSync(root,path.join(root,"cycle"),process.platform==="win32"?"junction":"dir");
    fs.writeFileSync(path.join(outside,"state.json"),"changed");assert.equal(PluginFiles.digest(root),before);
    assert.throws(()=>PluginFiles.digest(path.join(root,"linked")),/实际目录/);
});
test("a read failure closes its file handle and does not return a partial fingerprint",t=>{
    const root=filesFixture(t);fs.writeFileSync(path.join(root,"entry.cjs"),"code");
    const originalRead=fs.readSync,originalClose=fs.closeSync;let closed=0;
    try{
        fs.readSync=()=>{throw Error("locked file");};fs.closeSync=fd=>{closed++;return originalClose(fd);};
        assert.throws(()=>PluginFiles.digest(root),/locked file/);assert.equal(closed,1);
    }finally{fs.readSync=originalRead;fs.closeSync=originalClose;}
    assert.match(PluginFiles.digest(root),/^[a-f0-9]{64}$/);
});
test("a file changed while hashing is rejected and retried from a fresh snapshot",t=>{
    const root=filesFixture(t),file=path.join(root,"entry.cjs");fs.writeFileSync(file,"original");
    const original=fs.readSync;let mutated=false;
    try{
        fs.readSync=(...args)=>{const count=original(...args);if(count && !mutated){mutated=true;fs.appendFileSync(file,"new");}return count;};
        assert.throws(()=>PluginFiles.digest(root),error=>error.code==="EBUSY");
    }finally{fs.readSync=original;}
    assert.match(PluginFiles.digest(root),/^[a-f0-9]{64}$/);
});

function fixture(){
    const {host}=hostFixture(),root=path.join(host.PATHS.plugins,"fingerprint");fs.mkdirSync(root,{recursive:true});
    const component={id:"main",entry:"main.cjs",process:"main",data:{starts:0}};
    fs.writeFileSync(path.join(root,"iris.plugin.json"),JSON.stringify({schemaVersion:1,apiVersion:1,id:"fingerprint",name:"Fingerprint",version:"1",components:[component]}));
    fs.writeFileSync(path.join(root,"main.cjs"),'module.exports=class {async start(c){const d=await c.storage.get();await c.storage.set({starts:d.starts+1});}}');
    return {root,host,component,engine:new ComponentEngine(host)};
}
test("runtime data and logs do not restart components on manual refresh",async()=>{
    const f=fixture(),reader=new PluginSnapshot(f.host.PATHS.plugins);try{
        await f.engine.refresh();const first=f.engine.rendererPlan().plugins[0].revision,before=reader.read();
        for(const relative of ["data/state.json","logs/runtime.log",".editor-save","backup.tmp","main.cjs~"]){
            const file=path.join(f.root,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,"runtime update");
        }
        assert.deepEqual(PluginSnapshot.changed(before,reader.read()),[]);
        await f.engine.refresh();assert.equal(f.engine.rendererPlan().plugins[0].revision,first);
        assert.equal(f.engine.storage.forComponent("fingerprint",f.component).get().starts,1);
        fs.writeFileSync(path.join(f.root,"main.cjs"),'module.exports=class {async start(c){const d=await c.storage.get();await c.storage.set({starts:d.starts+10});}}');
        assert.deepEqual(PluginSnapshot.changed(before,reader.read()),["component"]);
        await f.engine.refresh();assert.equal(f.engine.storage.forComponent("fingerprint",f.component).get().starts,11);
    }finally{await f.engine.shutdown();}
});
