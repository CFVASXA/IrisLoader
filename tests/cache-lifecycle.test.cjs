"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),path=require("node:path");
const {inspectPluginCache,clearPluginCache}=require("../src/module-cache.js");
const {MainModuleLoader}=require("../src/engines/component/MainModuleLoader.js");
test("cache inspection never removes old modules and scoped clearing retains unrelated entries",()=>{
    const root=path.resolve("cache-fixture"),entry=path.join(root,"main.cjs"),other=path.resolve("other/main.cjs");
    const original={filename:entry,loaded:true,exports:{old:true}},unrelated={filename:other,loaded:true,exports:{}};
    const cache={[entry]:original,[other]:unrelated};
    const inspected=inspectPluginCache(root,cache);assert.deepEqual(inspected.owned,[entry]);assert.equal(cache[entry],original);
    assert.deepEqual(clearPluginCache(root,cache).cleared,[entry]);assert.equal(cache[other],unrelated);assert.equal(cache[entry],undefined);
});
test("loader preflight and prepare use the same injected cache and retain native entries",()=>{
    const root=path.resolve("cache-injected"),entry=path.join(root,"main.cjs"),addon=path.join(root,"binding.node");
    const req=()=>{};req.cache={[entry]:{filename:entry,loaded:true,exports:{}},[addon]:{filename:addon,loaded:true,exports:{}}};
    const loader=new MainModuleLoader({requireModule:req});
    assert.equal(loader.inspect({root}).restartRequired,true);assert.equal(loader.prepare({root}).restartRequired,true);
    assert.equal(Object.keys(req.cache).length,2);
    delete req.cache[addon];assert.equal(loader.inspect({root}).restartRequired,false);assert.ok(req.cache[entry]);
    assert.equal(loader.prepare({root}).restartRequired,false);assert.deepEqual(Object.keys(req.cache),[]);
});
