"use strict";

/** Coordinates public management without exposing internal host services through IPC paths. */
class ManagementApi {
    constructor({host,registry,components,coordinator,watcher,version,notify=()=>{}}){
        this.host=host;this.registry=registry;this.components=components;this.coordinator=coordinator;
        this.watcher=watcher;this.version=version;this.notify=notify;this.closing=false;
    }
    assertOpen(){if(this.closing)throw new Error("宿主正在关闭，不接受新的管理操作");}
    close(){this.closing=true;}
    info(){return {name:"IrisLoader",version:this.version(),engines:this.registry.info(),hotReload:this.watcher.info(),reload:this.coordinator.info(),closing:this.closing};}
    async refresh(){
        this.assertOpen();const report=await this.coordinator.request(["legacy","component"],"manual");return {...report,...report.engines};
    }
    hotReload(enabled){
        this.assertOpen();
        if(typeof enabled!=="boolean")throw new TypeError("hotReload expects a boolean");
        const config=this.host.loaderConfig();
        if(enabled && config.safe_mode)throw new Error("安全模式不能开启自动热加载");
        const previous=this.watcher.info().enabled;
        try{
            if(enabled)this.watcher.start();else this.watcher.stop();
            this.host.saveLoaderConfig({...config,hot_reload:enabled});
        }catch(error){
            if(!previous)this.watcher.stop();
            else if(!this.watcher.info().enabled)this.watcher.start();
            throw error;
        }
        return this.watcher.info();
    }
    async complete(operation){
        const result=await operation;
        if(!this.closing){
            try{await this.notify();}
            catch(error){
                try{this.host.log?.("管理操作已完成，但窗口通知失败",error);}catch(_){}
            }
        }
        return result;
    }
    async setEnabled(engine,id,enabled){this.assertOpen();return this.complete(this.registry.get(engine).setEnabled(id,enabled));}
    async reloadComponent(id){this.assertOpen();return this.complete(this.components.reload(id));}
    async uninstallComponent(id){this.assertOpen();return this.complete(this.components.uninstall(id));}
    async restoreComponent(recoveryId){this.assertOpen();return this.complete(this.components.restore(recoveryId));}
    recoveries(){return this.components.recoveries();}
    rendererPlan(){return this.components.rendererPlan();}
    componentState(id,component,operation,value){return this.components.componentState(id,component,operation,value);}
    componentFile(id,component,operation,name,value,options){
        this.assertOpen();
        return this.components.componentFile(id,component,operation,name,value,options);
    }
    publicApi(){
        const methods=["info","refresh","hotReload","setEnabled","reloadComponent","uninstallComponent","restoreComponent","recoveries","rendererPlan","componentState","componentFile"];
        return Object.freeze(Object.fromEntries(methods.map(method=>[method,this[method].bind(this)])));
    }
}
module.exports={ManagementApi};
