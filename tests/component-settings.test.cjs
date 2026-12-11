"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {ComponentSettings}=require("../src/renderer/settings/ComponentSettings.js");
class Element {
    constructor(tag="div"){this.tag=tag;this.children=[];this.textContent="";this.listeners=new Map();}
    append(...nodes){this.children.push(...nodes);}
    replaceChildren(...nodes){this.children=nodes;}
    addEventListener(event,handler){if(!this.listeners.has(event))this.listeners.set(event,new Set());this.listeners.get(event).add(handler);}
    removeEventListener(event,handler){this.listeners.get(event)?.delete(handler);}
    setAttribute(name,value){this[name]=String(value);}
    fire(){return Promise.all([...(this.listeners.get("click") || [])].map(handler=>handler()));}
}
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};}
function info(id="demo",enabled=false){return {hotReload:{enabled},engines:{component:{plugins:{[id]:{id,name:id,version:"1",status:"active",components:[],disabled:false}},issues:[]}}};}
function fixture(bridge){
    const elements=Object.fromEntries([".iris-component-list",".iris-recovery-list",".iris-hot-reload",".iris-refresh"].map(key=>[key,new Element()]));
    const document={createElement:tag=>new Element(tag)},view={ownerDocument:document,querySelector:key=>elements[key]};const alerts=[];
    const panel=new ComponentSettings(view,{recoveries:async()=>({records:[],issues:[]}),...bridge},{document,alert:text=>alerts.push(text)});
    return {panel,elements,document,view,alerts};
}
function label(element){return [element.textContent,...element.children.map(label)].join(" ");}
test("only the latest asynchronous view snapshot commits and stale results cannot append duplicates",async()=>{
    const old=deferred(),latest=deferred();let count=0;
    const f=fixture({info:()=>++count===1?old.promise:latest.promise});
    const first=f.panel.render(),second=f.panel.render();latest.resolve(info("new",true));assert.equal(await second,true);
    old.resolve(info("old",false));assert.equal(await first,false);
    const list=f.elements[".iris-component-list"];assert.equal(list.children.length,1);assert.match(label(list),/new/);assert.doesNotMatch(label(list),/old/);
    assert.equal(f.elements[".iris-hot-reload"].textContent,"关闭自动热加载");f.panel.dispose();
});
test("a stale rejected read cannot replace a newer successful plugin list",async()=>{
    const old=deferred();let count=0;const f=fixture({info:()=>++count===1?old.promise:info("current")});
    const first=f.panel.render();await f.panel.render();old.reject(Error("old failed"));await first;
    assert.match(label(f.elements[".iris-component-list"]),/current/);assert.doesNotMatch(label(f.elements[".iris-component-list"]),/读取失败/);f.panel.dispose();
});
test("plugin operation locks survive list redraw and cover reload versus uninstall",async()=>{
    const running=deferred();let reloads=0,uninstalls=0;
    const f=fixture({info:async()=>info(),reloadComponent:()=>{reloads++;return running.promise;},uninstallComponent:()=>{uninstalls++;return {ok:true};}});
    await f.panel.render();    const reload=f.elements[".iris-component-list"].children[0].children.at(-1).children[1];const action=reload.fire();
    await f.panel.render();const row=f.elements[".iris-component-list"].children[0],actions=row.children.at(-1);await actions.children[1].fire();await actions.children[2].fire();
    assert.equal(reloads,1);assert.equal(uninstalls,0);running.resolve({ok:true});await action;f.panel.dispose();
});
test("recovery errors stay in their own panel while live plugin status remains usable",async()=>{
    const f=fixture({info:async()=>info("working"),recoveries:async()=>{throw Error("receipt unreadable");}});await f.panel.render();
    assert.match(label(f.elements[".iris-component-list"]),/working/);assert.match(label(f.elements[".iris-recovery-list"]),/receipt unreadable/);f.panel.dispose();
});
test("disposing a panel invalidates pending results and removes persistent listeners",async()=>{
    const waiting=deferred();let operations=0;
    const f=fixture({info:()=>waiting.promise,refresh:()=>{operations++;}});const rendering=f.panel.mount();f.panel.dispose();waiting.resolve(info());await rendering;
    assert.equal(f.elements[".iris-component-list"].children.length,0);await f.elements[".iris-refresh"].fire();assert.equal(operations,0);
});
test("failed operation releases its lock and reports failure without deleting the existing list",async()=>{
    let calls=0;const f=fixture({info:async()=>info(),setEnabled:async()=>{calls++;throw Error("write locked");}});await f.panel.render();
    const enable=f.elements[".iris-component-list"].children[0].children.at(-1).children[0];await enable.fire();await enable.fire();
    assert.equal(calls,2);assert.equal(f.alerts.length,2);assert.match(f.alerts[0],/write locked/);assert.equal(f.elements[".iris-component-list"].children.length,1);f.panel.dispose();
});
test("mounting the same view replaces old handlers rather than duplicating actions",async()=>{
    let refreshes=0;const f=fixture({});const bridge={info:async()=>info(),recoveries:async()=>({records:[],issues:[]}),refresh:async()=>{refreshes++;return {};}};
    const options={document:f.document,alert:text=>f.alerts.push(text)};
    const first=ComponentSettings.mount(f.view,bridge,options),second=ComponentSettings.mount(f.view,bridge,options);
    await f.elements[".iris-refresh"].fire();assert.equal(first.closed,true);assert.equal(refreshes,1);second.dispose();
});
test("installed and running plugin versions remain distinct in the panel",async()=>{
    const snapshot=info();snapshot.engines.component.plugins.demo.version="2";snapshot.engines.component.plugins.demo.runningVersion="1";snapshot.engines.component.plugins.demo.status="restart-required";
    const f=fixture({info:async()=>snapshot});await f.panel.render();
    assert.match(label(f.elements[".iris-component-list"]),/已安装 2 运行 1/);
    snapshot.engines.component.plugins.demo.runningVersion=null;snapshot.engines.component.plugins.demo.status="disabled";await f.panel.render();
    assert.match(label(f.elements[".iris-component-list"]),/运行 未运行/);f.panel.dispose();
});

test("component cards expose structured identity, version, status and separate controls",async()=>{
    const snapshot=info("clean-plugin",false);snapshot.engines.component.plugins["clean-plugin"]={...snapshot.engines.component.plugins["clean-plugin"],name:"Clean Plugin",mainStatus:"active",runningVersion:"1",components:[{id:"worker",process:"main",status:"active"},{id:"view",process:"renderer",status:"awaiting-renderer"}]};
    const f=fixture({info:async()=>snapshot});await f.panel.render();
    const card=f.elements[".iris-component-list"].children[0];assert.equal(card.className,"iris-plugin-card");assert.equal(card.children.length,2);
    assert.match(label(card),/Clean Plugin/);assert.match(label(card),/clean-plugin/);assert.match(label(card),/已安装 1/);assert.match(label(card),/主进程 · active/);assert.match(label(card),/worker · service · main · active/);assert.match(label(card),/view · service · renderer · awaiting-renderer/);
    assert.deepEqual(card.children[1].children.map(button=>button.textContent),["停用","重载","卸载并保留数据"]);f.panel.dispose();
});

test("empty component and recovery lists show styled guidance states",async()=>{
    const f=fixture({info:async()=>({hotReload:{enabled:false},engines:{component:{plugins:{},issues:[]}}}),recoveries:async()=>({records:[],issues:[]})});await f.panel.render();
    assert.equal(f.elements[".iris-component-list"].children[0].className,"iris-empty-state");assert.match(label(f.elements[".iris-component-list"]),/iris.plugin.json/);
    assert.equal(f.elements[".iris-recovery-list"].children[0].className,"iris-empty-state iris-empty-compact");assert.match(label(f.elements[".iris-recovery-list"]),/暂无可恢复插件/);f.panel.dispose();
});

test("a structured partial refresh failure is shown rather than silently reported as success",async()=>{
    const f=fixture({info:async()=>info(),refresh:async()=>({errors:[{engine:"component",error:"bad dependency"}]})});await f.panel.mount();
    await f.elements[".iris-refresh"].fire();assert.match(f.alerts[0],/bad dependency/);assert.match(label(f.elements[".iris-component-list"]),/demo/);f.panel.dispose();
});
