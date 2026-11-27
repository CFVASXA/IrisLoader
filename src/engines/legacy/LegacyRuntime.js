"use strict";
const defaultCache = require("../../module-cache.js");

/** Owns legacy module execution; retains the original synchronous API contract. */
class LegacyRuntime {
    constructor({host,state,hooks,requireModule=require,moduleCache=defaultCache,onChanged=()=>{},notify=()=>{}}) {
        this.host=host;this.state=state;this.hooks=hooks;this.requireModule=requireModule;
        this.moduleCache=moduleCache;this.onChanged=onChanged;this.notify=notify;
    }
    info() {
        const result={},protectedList=this.host.protectedPlugins();
        for(const [slug,plugin] of Object.entries(this.state.plugins)) {
            result[slug]={manifest:plugin.manifest,disabled:plugin.disabled,incompatible:plugin.incompatible,
                restartRequired:!!plugin.restartRequired,path:plugin.path,stages:this.host.stagesFor(slug),protected:protectedList.includes(slug)};
        }
        return result;
    }
    changed() { const plugins=this.info();this.onChanged(plugins);return plugins; }
    load() {
        this.state.plugins=this.host.loadPlugins();this.changed();
        for(const plugin of Object.values(this.state.plugins)) {
            if(plugin.disabled || plugin.incompatible || !plugin.path.injects.main)continue;
            const slug=plugin.manifest.slug;
            try {
                const exports=this.requireModule(plugin.path.injects.main);
                this.state.pluginModules.set(plugin,exports || {});
                this.host.setStage(slug,"main",true);
                this.host.log("插件已加载（主进程）: "+slug);
            }catch(error) {
                this.host.setStage(slug,"main",false,error?.message || String(error));
                this.host.log("插件主进程脚本加载失败 ["+slug+"]:",error);
            }
        }
        return this.changed();
    }
    refresh(options={}) {
        try {
            const previousModules=new Map(Array.from(this.state.pluginModules,([plugin,exports])=>[plugin.manifest.slug,exports]));
            const report={reloaded:[],errors:[],restartRequired:[]};
            const restart=slug=>{if(!report.restartRequired.includes(slug))report.restartRequired.push(slug);};
            const next=this.host.loadPlugins();
            this.state.pluginModules.clear();this.state.plugins=next;
            for(const plugin of Object.values(next)) {
                const slug=plugin.manifest.slug,previous=previousModules.get(slug);
                if(plugin.disabled || plugin.incompatible || !plugin.path.injects.main) {
                    if(previous){restart(slug);plugin.restartRequired=true;}
                    continue;
                }
                const plan=this.moduleCache.clearPluginCache(plugin.path.plugin,this.requireModule.cache || require.cache);
                if(plan.restartRequired.length) {
                    if(previous)this.state.pluginModules.set(plugin,previous);
                    plugin.restartRequired=true;restart(slug);
                    this.host.setStage(slug,"main",false,"存在原生、ESM 或初始化中的模块，需要重启 QQ");
                    this.host.log("插件无法安全热重载，需重启: "+slug);
                    continue;
                }
                try {
                    const exports=this.requireModule(plugin.path.injects.main);
                    this.state.pluginModules.set(plugin,exports || {});plugin.restartRequired=false;
                    report.reloaded.push(slug);this.host.setStage(slug,"main",true);
                }catch(error) {
                    const message=error?.message || String(error);
                    if(previous){this.state.pluginModules.set(plugin,previous);plugin.restartRequired=true;restart(slug);}
                    report.errors.push({slug,error:message});this.host.setStage(slug,"main",false,message);
                    this.host.log("插件重载失败，旧回调保留: "+slug,error);
                }
            }
            for(const slug of previousModules.keys())if(!Object.prototype.hasOwnProperty.call(next,slug))restart(slug);
            const plugins=this.changed();
            if(options.notify!==false) {
                try{this.notify();}catch(error){this.host.log("通知渲染进程重载失败:",error);}
            }
            this.host.log("插件重载结果:",report);
            return {...report,plugins,at:Date.now()};
        }catch(error) {
            this.host.log("刷新插件失败:",error);
            return {error:error?.message || String(error)};
        }
    }
    rendererScripts() {
        const scripts=[];
        for(const plugin of Object.values(this.state.plugins)) {
            if(plugin.disabled || plugin.incompatible || !plugin.path.injects.renderer)continue;
            const file=plugin.path.injects.renderer,source=this.hooks.readUtf8(file);
            if(source!==null)scripts.push({slug:plugin.manifest.slug,file,source});
        }
        return scripts;
    }
    dispatch(hookName,argsFactory) {
        for(const [plugin,exports] of this.state.pluginModules) {
            const handler=exports?.[hookName];if(typeof handler!=="function")continue;
            try {
                const args=typeof argsFactory==="function"?argsFactory(plugin):argsFactory;
                Promise.resolve(handler(...(Array.isArray(args)?args:[args])))
                    .catch(error=>this.host.log("插件钩子 "+hookName+" 异步异常 ["+plugin.manifest.slug+"]:",error));
            }catch(error){this.host.log("插件钩子 "+hookName+" 异常 ["+plugin.manifest.slug+"]:",error);}
        }
    }
}
module.exports={LegacyRuntime};
