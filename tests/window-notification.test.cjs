"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
function fixture(windows,log=()=>{}){
 const source=fs.readFileSync(path.join(__dirname,"../src/main.js"),"utf8");
 const start=source.indexOf("function notifyFrames() {"),end=source.indexOf("\nfunction readQqVersion",start);
 assert.ok(start>=0 && end>start);
 return vm.runInNewContext(source.slice(start,end)+"\nnotifyFrames;",{require:name=>{assert.equal(name,"electron");return {webContents:{getAllWebContents:typeof windows==="function"?windows:()=>windows}};},host:{log}});
}
test("one failed window notification does not suppress later healthy windows",()=>{
 const sent=[],errors=[];
 const notify=fixture([{id:1,send(){throw Error("window closing");}},{id:2,send(channel){sent.push(channel);}}],(...args)=>errors.push(args));
 assert.doesNotThrow(notify);assert.deepEqual(sent,["mqga.rerun"]);assert.equal(errors.length,1);
});
test("destroyed windows are skipped and null slots do not abort the broadcast",()=>{
 const sent=[];const notify=fixture([null,{id:1,isDestroyed:()=>true,send(){throw Error("must skip");}},{id:2,isDestroyed:()=>false,send:channel=>sent.push(channel)}]);
 assert.doesNotThrow(notify);assert.deepEqual(sent,["mqga.rerun"]);
});
test("diagnostic output failure cannot stop notification of the remaining windows",()=>{
 let sent=0;const notify=fixture([{send(){throw Error("send failed");}},{send(){sent++;}}],()=>{throw Error("logging failed");});
 assert.doesNotThrow(notify);assert.equal(sent,1);
});
test("enumeration failure remains diagnostic and never replaces a completed operation result",()=>{
 const errors=[];const notify=fixture(()=>{throw Error("webContents unavailable");},(...args)=>errors.push(args));
 assert.doesNotThrow(notify);assert.equal(errors.length,1);assert.match(String(errors[0][1]),/webContents unavailable/);
 const brokenDiagnostics=fixture(()=>{throw Error("enumeration failed");},()=>{throw Error("logger failed");});assert.doesNotThrow(brokenDiagnostics);
});
test("every live webContents is notified once with its correct method receiver",()=>{
 const calls=[];const windows=[1,2,3].map(id=>({id,send(channel){calls.push([this.id,channel]);}}));fixture(windows)();
 assert.deepEqual(calls,[[1,"mqga.rerun"],[2,"mqga.rerun"],[3,"mqga.rerun"]]);
});
