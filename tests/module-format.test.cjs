"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const {MainModuleLoader}=require("../src/engines/component/MainModuleLoader.js");
const temporary=fs.mkdtempSync(path.join(os.tmpdir(),"iris-format-"));process.on("exit",()=>fs.rmSync(temporary,{recursive:true,force:true}));
function fixture(){const root=fs.mkdtempSync(path.join(temporary,"plugin-"));return {root,plugin:{root},component:{entry:"nested/main.js"}};}
function write(root,name,content){const file=path.join(root,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,content);}
test("a nested module package uses native async import and is remembered as restart-required",async()=>{
 const f=fixture();write(f.root,"package.json",'{"type":"commonjs"}');write(f.root,"nested/package.json",'{"type":"module"}');
 write(f.root,"nested/main.js",'await Promise.resolve(); export default class {start(){return "esm";}}');
 const loader=new MainModuleLoader();const exports=await loader.load(f.plugin,f.component);assert.equal(new exports.default().start(),"esm");assert.equal(loader.inspect(f.plugin).restartRequired,true);
});
test("nested commonjs overrides a module parent and remains cache-reloadable",async()=>{
 const f=fixture();write(f.root,"package.json",'{"type":"module"}');write(f.root,"nested/package.json",'{"type":"commonjs"}');
 write(f.root,"nested/main.js",'module.exports=class {start(){return 1;}}');
 const loader=new MainModuleLoader();const Constructor=await loader.load(f.plugin,f.component);assert.equal(new Constructor().start(),1);
 assert.equal(loader.inspect(f.plugin).restartRequired,false);assert.equal(loader.prepare(f.plugin).restartRequired,false);
 write(f.root,"nested/main.js",'module.exports=class {start(){return 2;}}');const Updated=await loader.load(f.plugin,f.component);assert.equal(new Updated().start(),2);
});
test("a closest package without type establishes a commonjs scope",async()=>{
 const f=fixture();write(f.root,"package.json",'{"type":"module"}');write(f.root,"nested/package.json",'{"name":"nested"}');
 write(f.root,"nested/main.js",'module.exports={value:7};');const loader=new MainModuleLoader();
 assert.equal((await loader.load(f.plugin,f.component)).value,7);assert.equal(loader.inspect(f.plugin).restartRequired,false);
});
test("module type inherited from an ancestor outside the plugin is honored",async()=>{
 const f=fixture();write(f.root,"package.json",'{"type":"module"}');const root=path.join(f.root,"nested-plugin");
 write(root,"nested/main.js",'await Promise.resolve();export const value=9;');const loader=new MainModuleLoader();
 assert.equal((await loader.load({root},f.component)).value,9);assert.equal(loader.inspect({root}).restartRequired,true);
});
test("explicit extensions keep their format despite malformed package metadata",async()=>{
 const f=fixture();write(f.root,"package.json",'{"type":');
 write(f.root,"module.mjs",'export const value=3;');write(f.root,"common.cjs",'module.exports={value:4};');
 const calls=[];const loader=new MainModuleLoader({requireModule:file=>{calls.push(["require",file]);return {value:4};},importModule:url=>{calls.push(["import",url]);return {value:3};}});
 assert.equal((await loader.load(f.plugin,{entry:"module.mjs"})).value,3);assert.equal((await loader.load(f.plugin,{entry:"common.cjs"})).value,4);assert.deepEqual(calls.map(c=>c[0]),["import","require"]);
});
test("an in-plugin file alias uses the target package scope rather than the alias folder",async()=>{
 const f=fixture();write(f.root,"package.json",'{"type":"commonjs"}');write(f.root,"actual/package.json",'{"type":"module"}');
 write(f.root,"actual/main.js",'await Promise.resolve();export const value=11;');fs.mkdirSync(path.join(f.root,"nested"));
 fs.symlinkSync(path.join(f.root,"actual/main.js"),path.join(f.root,"nested/main.js"),"file");
 const loader=new MainModuleLoader();assert.equal((await loader.load(f.plugin,f.component)).value,11);assert.equal(loader.inspect(f.plugin).restartRequired,true);
});
test("package scopes do not inherit a module type through a node_modules boundary",()=>{
 const {ModuleFormat}=require("../src/engines/component/ModuleFormat.js");
 const f=fixture();write(f.root,"package.json",'{"type":"module"}');write(f.root,"node_modules/untyped/main.js","module.exports={};");
 assert.equal(ModuleFormat.resolve(path.join(f.root,"node_modules/untyped/main.js")),"commonjs");
});

test("invalid nearest package json fails without trying a different module format",async()=>{
 const f=fixture();write(f.root,"package.json",'{"type":"module"}');write(f.root,"nested/package.json","invalid");write(f.root,"nested/main.js","module.exports={};");
 let executed=0;const loader=new MainModuleLoader({requireModule:()=>executed++,importModule:()=>executed++});
 await assert.rejects(loader.load(f.plugin,f.component));assert.equal(executed,0);
});
