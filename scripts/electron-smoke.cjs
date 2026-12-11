"use strict";
/** Run with Electron: electron scripts/electron-smoke.cjs. Never loads QQ. */
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const {app,BrowserWindow}=require("electron");
const profile=fs.mkdtempSync(path.join(os.tmpdir(),"iris-electron-smoke-"));
process.env.IRISLOADER_PROFILE=profile;
app.setPath("userData",path.join(profile,"electron"));
const host=require("../src/host.js");
host.PATHS.logs=path.join(profile,"logs");fs.mkdirSync(host.PATHS.logs,{recursive:true});
const hooks=require("../src/hooks.js");
const {ComponentEngine}=require("../src/engines/component/ComponentEngine.js");
const {LegacyRuntime}=require("../src/engines/legacy/LegacyRuntime.js");
const {LegacyEngine}=require("../src/engines/legacy/LegacyEngine.js");
const {EngineRegistry}=require("../src/kernel/EngineRegistry.js");
const {ReloadCoordinator}=require("../src/kernel/ReloadCoordinator.js");
const {PluginWatcher}=require("../src/kernel/PluginWatcher.js");
const {ManagementApi}=require("../src/kernel/ManagementApi.js");
const root=path.resolve(__dirname,"..");
function put(relative,value){const file=path.join(profile,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,value);}
put("plugins/modern/iris.plugin.json",JSON.stringify({schemaVersion:1,apiVersion:1,id:"smoke-modern",name:"Smoke modern",version:"1",components:[{id:"main",process:"main",entry:"main.cjs",data:{starts:0}},{id:"view",process:"renderer",entry:"view.mjs",data:{label:"real-electron"}}]}));
put("plugins/modern/main.cjs",'module.exports=class {async start(c){const data=await c.storage.get();await c.storage.set({starts:data.starts+1});}}');
put("plugins/modern/view.mjs",'export default class {async start(c){const data=await c.storage.get();const node=document.createElement("div");node.id="smoke-modern";globalThis.__SMOKE_VIEW_STARTS__=(globalThis.__SMOKE_VIEW_STARTS__||0)+1;node.dataset.starts=String(globalThis.__SMOKE_VIEW_STARTS__);node.textContent=data.label;document.body.append(node);c.onDispose(()=>node.remove());}}');
put("plugins/legacy/manifest.json",JSON.stringify({manifest_version:4,type:"extension",slug:"smoke-legacy",name:"Smoke legacy",version:"1",injects:{main:"main.cjs",preload:"preload.cjs",renderer:"renderer.js"}}));
put("plugins/legacy/main.cjs",'module.exports={onReady(){}};');
put("plugins/legacy/preload.cjs",'globalThis.__SMOKE_LEGACY_PRELOAD__=true;');
put("plugins/legacy/renderer.js",'const node=document.createElement("div");node.id="smoke-legacy";node.textContent="legacy-loaded";document.body.append(node);');
put("page.html",'<!doctype html><html><head><meta charset="utf-8"></head><body><h1>IrisLoader Electron acceptance</h1><div class="setting-tab"><div class="nav-bar"><div class="nav-item nav-item-active"><span class="q-icon"></span><span class="name">通用</span></div></div></div><div class="setting-main"><div class="setting-title">通用</div><div class="setting-main__content"><div class="q-scroll-view">原生内容</div></div></div></body></html>');
const components=new ComponentEngine(host),state={plugins:{},pluginModules:new Map()};
const legacy=new LegacyRuntime({host,state,hooks});
state.componentEngine=components;
state.rendererScripts=()=>legacy.rendererScripts();
let window;
const registry=new EngineRegistry();registry.register(new LegacyEngine({state,runtime:legacy}));registry.register(components);
const notify=()=>{if(window && !window.isDestroyed())window.webContents.send("mqga.rerun");};
const coordinator=new ReloadCoordinator({registry,notify});
const watcher=new PluginWatcher({root:host.PATHS.plugins,coordinator});
const management=new ManagementApi({host,registry,components,coordinator,watcher,version:()=>require("../package.json").version,notify});
state.api={...host.createApi(state),info:()=>({plugins:legacy.info(),paths:host.PATHS,versions:{qqnt:"smoke",mqga:"smoke",liteloader:"smoke",...process.versions},preferences:{...host.loaderConfig(),debug_console:false},componentPlan:components.rendererPlan()}),rendererScripts:state.rendererScripts,log:host.log,
 iris:management.publicApi()};
const report={name:"IrisLoader",test:"real-electron",sourceSHA256:process.env.IRIS_SMOKE_SOURCE_SHA256 || null,runId:process.env.IRIS_SMOKE_RUN_ID || require("node:crypto").randomUUID(),startedAt:new Date().toISOString(),versions:process.versions,profile,checks:[],errors:[],passed:false};
const output=path.join(root,"verification","electron-smoke.json");
function check(name,condition){report.checks.push({name,passed:!!condition});if(!condition)throw Error("Acceptance failed: "+name);}
async function until(expression){
 const deadline=Date.now()+15000;
 while(Date.now()<deadline){if(await window.webContents.executeJavaScript(expression))return;await new Promise(resolve=>setTimeout(resolve,100));}
 throw Error("Timed out waiting for renderer: "+expression);
}
const timeout=setTimeout(()=>{report.errors.push("Acceptance timeout");finish(1);},45000);timeout.unref();
let finishing=false;
async function finish(code){
 if(finishing)return;finishing=true;
 clearTimeout(timeout);
 try{management.close();watcher.stop();await coordinator.shutdown();await components.shutdown();}catch(error){report.errors.push(error.stack || String(error));code=1;}
 fs.mkdirSync(path.dirname(output),{recursive:true});report.passed=code===0;report.completedAt=new Date().toISOString();fs.writeFileSync(output,JSON.stringify(report,null,2));
 console.log("ELECTRON_SMOKE_REPORT",output,"PASSED",report.passed);app.exit(code);
}
// Register before ready, exactly as required by Electron's scheme privilege API.
hooks.installElectronHook();hooks.installIpc(require("electron"),state);
app.whenReady().then(async()=>{
 try{
  hooks.registerProtocolOn(require("electron"),require("electron").protocol);
  legacy.load();await components.refresh();
  check("legacy-main-loaded",state.pluginModules.size===1);
  check("component-main-loaded",components.info().plugins["smoke-modern"].mainStatus==="active");
  window=new BrowserWindow({show:false,webPreferences:{preload:host.PATHS.preload,sandbox:true,contextIsolation:true,nodeIntegration:false}});
  window.webContents.on("console-message",(_event,...args)=>{console.log("SMOKE_RENDERER",...args);});
  await window.loadFile(path.join(profile,"page.html"),{hash:"/setting/settings/common"});
  await until('Boolean(document.getElementById("smoke-legacy") && document.getElementById("smoke-modern"))');
  check("real-sandbox-preload-and-both-renderers",true);
  check("component-data-crossed-ipc",await window.webContents.executeJavaScript('document.getElementById("smoke-modern").textContent === "real-electron"'));
  check("page-has-no-node-require",await window.webContents.executeJavaScript('typeof require === "undefined"'));
  await until('Boolean(document.querySelector(".nav-bar.liteloader .nav-item"))');
  check("settings-sidebar-created",await window.webContents.executeJavaScript('document.querySelector(".nav-bar.liteloader").textContent.includes("IrisLoader")'));
  await window.webContents.executeJavaScript('document.querySelector(".nav-bar.liteloader .nav-item").click()');
  await until('Boolean(document.querySelector(".q-scroll-view.liteloader .iris-component-list setting-item"))');
  check("settings-component-list",await window.webContents.executeJavaScript('document.querySelector(".iris-component-list").textContent.includes("Smoke modern")'));
  check("settings-legacy-list",await window.webContents.executeJavaScript('document.querySelector(".plugins").textContent.includes("Smoke legacy")'));
  check("settings-content-visible",await window.webContents.executeJavaScript('document.querySelector(".q-scroll-view.liteloader").style.display === "block"'));
  await window.webContents.executeJavaScript('IrisLoader.setEnabled("component","smoke-modern",false)');
  await until('!document.getElementById("smoke-modern")');check("disable-disposes-dom",true);
  check("legacy-dom-survives-component-disable",await window.webContents.executeJavaScript('Boolean(document.getElementById("smoke-legacy"))'));
  await window.webContents.executeJavaScript('IrisLoader.setEnabled("component","smoke-modern",true)');
  await until('Boolean(document.getElementById("smoke-modern"))');check("reenable-creates-one-dom",await window.webContents.executeJavaScript('document.querySelectorAll("#smoke-modern").length === 1'));
  check("management-hot-reload-enable",(await window.webContents.executeJavaScript('IrisLoader.hotReload(true)')).enabled===true);
  const viewEntry=path.join(profile,"plugins/modern/view.mjs");
  const viewSource=fs.readFileSync(viewEntry,"utf8");
  fs.writeFileSync(viewEntry,viewSource.replace("node.textContent=data.label;","node.textContent=data.label+\"-updated\";"));
  await until('document.getElementById("smoke-modern")?.textContent === "real-electron-updated"');
  check("file-watch-updates-real-renderer",true);
  check("file-watch-does-not-duplicate-dom",await window.webContents.executeJavaScript('document.querySelectorAll("#smoke-modern").length===1'));
  check("management-hot-reload-disable",(await window.webContents.executeJavaScript('IrisLoader.hotReload(false)')).enabled===false);
  const starts=await window.webContents.executeJavaScript('Number(document.getElementById("smoke-modern").dataset.starts)');
  check("management-targeted-reload",(await window.webContents.executeJavaScript('IrisLoader.reloadComponent("smoke-modern")')).ok===true);
  await until('Number(document.getElementById("smoke-modern")?.dataset.starts) > '+starts);
  check("reload-creates-one-dom",await window.webContents.executeJavaScript('document.querySelectorAll("#smoke-modern").length===1'));
  const removed=await window.webContents.executeJavaScript('IrisLoader.uninstallComponent("smoke-modern")');
  check("management-uninstall",removed.ok===true && removed.dataPreserved===true);
  await until('!document.getElementById("smoke-modern")');
  check("uninstall-disposes-dom",true);
  const records=await window.webContents.executeJavaScript('IrisLoader.recoveries()');
  check("management-recovery-listed",records.records.some(item=>item.recoveryId===removed.recoveryId));
  const restored=await window.webContents.executeJavaScript('IrisLoader.restoreComponent('+JSON.stringify(removed.recoveryId)+')');
  check("management-restore-stays-disabled",restored.ok===true && restored.disabled===true);
  check("restored-component-not-executed",await window.webContents.executeJavaScript('!document.getElementById("smoke-modern")'));
  await window.webContents.executeJavaScript('IrisLoader.setEnabled("component","smoke-modern",true)');
  await until('Boolean(document.getElementById("smoke-modern"))');
  check("restored-component-reenable",await window.webContents.executeJavaScript('document.querySelectorAll("#smoke-modern").length===1'));
  check("legacy-survives-management-cycle",await window.webContents.executeJavaScript('Boolean(document.getElementById("smoke-legacy"))'));
  await finish(0);
 }catch(error){report.errors.push(error.stack || String(error));await finish(1);}
}).catch(async error=>{report.errors.push(error.stack || String(error));await finish(1);});
