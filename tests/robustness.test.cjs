"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const {hostFixture,loaderRoot}=require("./helpers.cjs");
function pluginAt(f,dir,slug,extra={}){
 const target=path.join(f.root,"plugins",dir);fs.mkdirSync(target,{recursive:true});
 fs.writeFileSync(path.join(target,"manifest.json"),JSON.stringify({manifest_version:4,type:"extension",slug,name:dir,version:"1",...extra}));return target;
}
function preloadFixture({href="app://local/index.html#/chat",preferences={},plugins={}}={}){
 const listeners=new Map(),timers=[],exposed=[],files=new Map(),messages=[],executed=[];
 let current={plugins,paths:{root:"C:\\MQGA"},versions:{},preferences};
 const main=vm.createContext({console:{log(){},error(){},warn(){}},registrations:[]});
 vm.runInContext('window=globalThis; __MQGA_LQ_REGISTER__=(slug,exports)=>registrations.push({slug,exports});',main);
 const electron={
  ipcRenderer:{sendSync(channel,key,args){
   if(channel==="mqga.readText")return files.get(key)??null;
   if(channel==="mqga.exists")return files.has(key);
   if(channel==="mqga.sync"){
    if(key[0]==="info")return current;
    if(key[0]==="rendererScripts")return [];
    if(key[0]==="log")messages.push(args);
   }return true;
  },invoke:async()=>({ok:true}),on:(event,fn)=>listeners.set(event,fn)},
  contextBridge:{exposeInMainWorld:(key,value)=>{exposed.push(key);main[key]=value;}},
  webFrame:{executeJavaScript:(src)=>{executed.push(src);return Promise.resolve(vm.runInContext(src,main));}}
 };
 const source=fs.readFileSync(path.join(loaderRoot,"src/preload.js"),"utf8").replace(/\n\}\)\(\);\s*$/, '\nglobalThis.fixtureHooks={loadPluginPreloads,runInMainWorld,runRendererSegment,rerunPlugins};\n})();');
 const context=vm.createContext({require:(name)=>{assert.equal(name,"electron");return electron;},location:{href},process:{pid:1,type:"renderer",argv:[]},document:{readyState:"loading"},window:{addEventListener(){}},setTimeout:(fn)=>{timers.push(fn);},console:{log(){},error(){},warn(){}}});
 const run=()=>vm.runInContext(source,context,{filename:"preload-fixture.js"});run();
 return {context,main,listeners,timers,exposed,files,messages,executed,electron,hooks:context.fixtureHooks,run,setInfo:(info)=>{current=info;},getInfo:()=>current};
}

test("safe mode exposes no plugin entry points while retaining installed files",()=>{
 const f=hostFixture();const dir=pluginAt(f,"demo","demo");f.host.writeJson(path.join(f.root,"data/loader.json"),{safe_mode:true});
 assert.equal(Object.keys(f.host.loadPlugins()).length,0);assert.ok(fs.existsSync(path.join(dir,"manifest.json")));
});
test("malformed optional config cannot crash plugin scanning or leak mutable defaults",()=>{
 const f=hostFixture();pluginAt(f,"valid","valid");f.host.writeJson(path.join(f.root,"data/loader.json"),{disabled_plugins:123,protected_plugins:null});
 assert.equal(Object.keys(f.host.loadPlugins()).length,1);
 const a=f.host.loaderConfig();a.disabled_plugins.push("valid");assert.equal(f.host.loaderConfig().disabled_plugins.length,0);
});
test("one invalid manifest does not stop valid plugins from loading",()=>{
 const f=hostFixture();pluginAt(f,"bad","bad",{injects:{main:12}});pluginAt(f,"good","good");
 assert.deepEqual(Object.keys(f.host.loadPlugins()),["good"]);
});
test("scan rejects traversal and reserved slugs without writing outside data",()=>{
 const f=hostFixture();pluginAt(f,"outside","../../escaped");pluginAt(f,"reserved","__proto__");
 assert.equal(Object.keys(f.host.loadPlugins()).length,0);assert.equal(fs.existsSync(path.join(f.root,"escaped")),false);
});
test("entry paths outside a plugin are isolated and duplicate slugs do not override",()=>{
 const f=hostFixture();pluginAt(f,"escape","escape",{injects:{main:"../other.js"}});pluginAt(f,"a","same");pluginAt(f,"b","same");
 assert.deepEqual(Object.keys(f.host.loadPlugins()),["same"]);
});
test("manifest cache failure does not abort discovery",()=>{
 const f=hostFixture();pluginAt(f,"good","good");const original=fs.writeFileSync;
 try{fs.writeFileSync=(file,...args)=>{if(String(file).includes("manifest.cache.json"))throw new Error("locked cache");return original(file,...args);};assert.ok(f.host.loadPlugins().good);}
 finally{fs.writeFileSync=original;}
});
test("dependency names inherited from Object.prototype cannot crash sorting",()=>{
 const f=hostFixture();pluginAt(f,"good","good",{dependencies:["toString","constructor"]});assert.ok(f.host.loadPlugins().good);
});
test("deferred deletion preserves files until the next startup and supports cancellation",()=>{
 const f=hostFixture();const dir=pluginAt(f,"good","good");const cfg=path.join(f.root,"data/LiteLoader/config.json");
 assert.equal(f.host.uninstallPlugin("good",{mode:"all",now:false}).pending,true);assert.ok(fs.existsSync(dir));
 assert.equal(JSON.parse(fs.readFileSync(cfg)).deleting_plugins.good.self,true);
 assert.equal(f.host.uninstallPlugin("good",{mode:"none",now:false}).pending,false);assert.ok(fs.existsSync(dir));
 assert.equal(f.host.applyPendingPluginDeletions().length,0);
 f.host.uninstallPlugin("good",{mode:"plugin",now:false});assert.equal(f.host.applyPendingPluginDeletions()[0].result.ok,true);assert.equal(fs.existsSync(dir),false);
});
test("rejected async host listeners are contained and recorded",async()=>{
 const f=hostFixture();f.host.on("sample",async()=>{throw new Error("async hook fixture");});
 assert.equal(f.host.emit("sample"),true);await new Promise(resolve=>setImmediate(resolve));
});
test("login protection exposes no globals, listeners or timers",()=>{
 for(const href of ["app://local/login.html","https://passport.qq.com/","app://local/index.html#/login"]){
  const f=preloadFixture({href});assert.equal(f.exposed.length,0);assert.equal(f.listeners.size,0);assert.equal(f.timers.length,0);
 }
});
test("preload is idempotent within the same isolated frame",()=>{
 const f=preloadFixture();const count=f.timers.length;f.run();assert.deepEqual(f.exposed,["IrisLoader","MQGA","LiteLoader"]);assert.equal(f.timers.length,count);assert.equal(f.listeners.size,1);
});
test("preload refresh does not repeat existing listeners and discovers newly installed plugins",async()=>{
 const a={manifest:{slug:"a"},path:{injects:{preload:"C:\\a.js"}}};const b={manifest:{slug:"b"},path:{injects:{preload:"C:\\b.js"}}};
 const f=preloadFixture({plugins:{a}});f.files.set("C:\\a.js","globalThis.aRuns=(globalThis.aRuns||0)+1;");f.files.set("C:\\b.js","globalThis.bRuns=(globalThis.bRuns||0)+1;");
 f.hooks.loadPluginPreloads();f.hooks.loadPluginPreloads();assert.equal(f.context.aRuns,1);
 f.setInfo({...f.getInfo(),plugins:{a,b}});await f.hooks.rerunPlugins();assert.equal(f.context.aRuns,1);assert.equal(f.context.bRuns,1);
});
test("a refresh arriving during an active refresh is processed afterwards",async()=>{
 const f=preloadFixture();let release,entered;const waiting=new Promise(resolve=>{entered=resolve;});const original=f.electron.webFrame.executeJavaScript;let first=true;
 f.electron.webFrame.executeJavaScript=(src)=>{if(first){first=false;entered();return new Promise(resolve=>{release=resolve;});}return original(src);};
 const handler=f.listeners.get("mqga.rerun"),job=handler();await waiting;
 const b={manifest:{slug:"b"},path:{injects:{preload:"C:\\b.js"}}};f.files.set("C:\\b.js","globalThis.bRuns=(globalThis.bRuns||0)+1;");
 f.setInfo({...f.getInfo(),plugins:{b}});handler();release();await job;assert.equal(f.context.bRuns,1);
});
test("refresh skips plugin work when a frame has navigated to login",async()=>{
 const f=preloadFixture();f.context.location.href="app://local/login.html";await f.hooks.rerunPlugins();assert.equal(f.executed.length,0);
});
test("inline ESM exports are registered in the main world with quoted filenames",async()=>{
 const f=preloadFixture();const result=await f.hooks.runInMainWorld("export const onSettingWindowCreated = () => 7;","C:\\plugin's folder\\renderer.js","demo");
 assert.equal(result.ok,true);assert.equal(f.main.registrations[0].slug,"demo");assert.equal(f.main.registrations[0].exports.onSettingWindowCreated(),7);
});
test("renderer module bundle exports reach the outer registry and await completion",async()=>{
 const f=preloadFixture();f.files.set("C:\\plugin\\entry.js","import { value } from './helper.js'; export const answer = value;");f.files.set("C:\\plugin\\helper.js","export const value = 42;");
 const result=await f.hooks.runInMainWorld(f.files.get("C:\\plugin\\entry.js"),"C:\\plugin\\entry.js","demo");
 assert.equal(result.ok,true);assert.equal(f.main.registrations[0].exports.answer,42);
});
test("renderer execute preference still runs and registers a complete module",async()=>{
 const f=preloadFixture({preferences:{renderer_inject:"execute"}});const result=await f.hooks.runInMainWorld("module.exports={value:9};","test.js","demo");assert.equal(result.ok,true);assert.equal(f.main.registrations[0].exports.value,9);
});
test("runtime replaces exports by slug, contains async hook errors and removes disabled hooks",async()=>{
 const errors=[];const source=fs.readFileSync(path.join(loaderRoot,"src/renderer/runtime.js"),"utf8").replace("export class Runtime","class Runtime");
 const Runtime=vm.runInNewContext(source+"\nRuntime",{console:{error:(...args)=>errors.push(args)}});let hits=0;
 Runtime.registerPlugin({manifest:{slug:"same"}},{onLogin:()=>{hits+=10;}});Runtime.registerPlugin({manifest:{slug:"same"}},{onLogin:async()=>{hits++;throw Error("async fixture");}});
 Runtime.triggerHooks("onLogin",[]);await new Promise(resolve=>setImmediate(resolve));assert.equal(hits,1);assert.equal(errors.length,1);
 Runtime.retainPlugins([]);Runtime.triggerHooks("onLogin",[]);assert.equal(hits,1);
});
test("legacy disable(slug,false) re-enables a plugin",()=>{
 const source=fs.readFileSync(path.join(loaderRoot,"src/main.js"),"utf8");
 const start=source.indexOf("const state ="),end=source.indexOf("/* ------------------------------ API",start);let config={disabled_plugins:[]};
 const state=vm.runInNewContext(source.slice(start,end)+"\nstate",{host:{loaderConfig:()=>config,saveLoaderConfig:(value)=>{config=value;}}});
 state.disablePlugin("sample",true);assert.equal(config.disabled_plugins.includes("sample"),true);
 state.disablePlugin("sample",false);assert.equal(config.disabled_plugins.includes("sample"),false);
});
test("late settings registration initializes the new page",()=>{
 const source=fs.readFileSync(path.join(loaderRoot,"src/lq-entry.js"),"utf8").replace(/^import .*;?\s*$/gm,"");let initialized=0;
 const view={},context={installHook(){},Runtime:{registerPlugin(){}},initView(){},appropriateIcon(){},addPluginTab:()=>view,document:{querySelector:()=>({}),querySelectorAll:()=>[]},setInterval:()=>1,clearInterval(){},setTimeout(){}};
 vm.runInNewContext(source,context);context.__MQGA_LQ__.registerPlugin("test.theme",{onSettingWindowCreated:(received)=>{assert.equal(received,view);initialized++;}});assert.equal(initialized,1);
});
test("settings entry can run to completion without undefined reconcile",()=>{
 const source=fs.readFileSync(path.join(loaderRoot,"src/lq-entry.js"),"utf8").replace(/^import .*;?\s*$/gm,"");
 const context={installHook(){},Runtime:{registerPlugin(){}},initView(){},appropriateIcon(){},addPluginTab(){},document:{querySelector:()=>null},setInterval:()=>1,clearInterval(){},setTimeout(){}};
 vm.runInNewContext(source,context);assert.equal(typeof context.__MQGA_LQ__.reconcile,"function");
});
