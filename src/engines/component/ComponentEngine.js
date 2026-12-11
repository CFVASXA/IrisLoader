"use strict";
const path = require("node:path");
const {PluginFiles}=require("../../kernel/PluginFiles.js");
const { ComponentCatalog } = require("./ComponentCatalog.js");
const { ComponentCatalogState } = require("./ComponentCatalogState.js");
const { ComponentStateStore } = require("./ComponentStateStore.js");
const { ComponentRuntime } = require("./ComponentRuntime.js");
const { ComponentGraph } = require("./ComponentGraph.js");
const { MainModuleLoader } = require("./MainModuleLoader.js");
const { ComponentManifest } = require("./ComponentManifest.js");
const { EventBus } = require("../../kernel/EventBus.js");
const { RendererStatusStore } = require("./RendererStatusStore.js");
const { ComponentRemoval } = require("./ComponentRemoval.js");
const { ComponentRecovery } = require("./ComponentRecovery.js");

/** Owns only new-format plugins. It never edits or executes a Legacy manifest. */
class ComponentEngine {
    constructor(host) {
        this.id = "component"; this.host = host;
        this.catalog = new ComponentCatalog(host.PATHS.plugins);
        this.removal = new ComponentRemoval(host.PATHS.plugins);
        this.recovery = new ComponentRecovery(this.removal);
        this.storage = new ComponentStateStore(host.PATHS.data);
        this.modules = new MainModuleLoader();
        this.events = new EventBus(error => host.log("组件事件异常", error));
        this.runtime = new ComponentRuntime({
            process: "main", loadModule: (plugin, component) => this.modules.load(plugin, component),
            createStorage: (plugin, component) => this.storage.forComponent(plugin, component),
            createFiles: (plugin, component) => this.storage.forFiles(plugin, component),
            logger: { info: (...args) => host.log("[IrisLoader]", ...args), error: (...args) => host.log("[IrisLoader]", ...args), warn: (...args) => host.log("[IrisLoader]", ...args) },
            events: this.events
        });
        this.entries = new Map(); this.signatures = new Map(); this.flags = new Map(); this.reloadVersions = new Map(); this.activeEntries = new Map();
        this.rendererStatuses = new RendererStatusStore();
        this.issues = []; this.generation = 0; this.queue = Promise.resolve(); this.closed = false;
    }
    enqueue(operation) {
        const job = this.queue.then(operation); this.queue = job.catch(() => {}); return job;
    }
    fingerprint(plugin) { return PluginFiles.digest(plugin.root,plugin); }
    refresh() { return this.enqueue(() => this.refreshNow()); }
    async refreshNow() {
        if (this.closed) throw new Error("组件引擎已经关闭");
        const prefs = this.storage.preferences();
        if (typeof prefs.enableComponents !== "boolean" || !Array.isArray(prefs.disabled) || prefs.disabled.some(id => !ComponentManifest.isId(id))) throw new Error("组件启停配置无效");
        const legacyPrefs = this.host.loaderConfig();
        const discovered = this.catalog.discover(); this.issues = discovered.issues;
        const previous = this.entries;
        const reconciled = ComponentCatalogState.reconcile(previous,discovered);
        this.entries = reconciled.entries;
        for (const id of [...this.activeEntries.keys()]) if (!this.entries.has(id)) {
            await this.runtime.unload(id);
            this.activeEntries.delete(id); this.signatures.delete(id); this.reloadVersions.delete(id);
        }
        this.flags.clear();
        for (const plugin of this.entries.values()) {
            try {
                const heldError = reconciled.held.get(plugin.id);
                if (heldError && prefs.enableComponents && !legacyPrefs.safe_mode && !prefs.disabled.includes(plugin.id) && plugin.platform.includes(process.platform)) {
                    this.flags.set(plugin.id,{status:this.runtime.info()[plugin.id] ? "update-error" : "error",updatePending:true,error:heldError});
                    continue;
                }
                await this.activate(plugin, previous.get(plugin.id), prefs, legacyPrefs);
            } catch (error) {
                this.flags.set(plugin.id, { status: error.restartRequired ? "restart-required" : "error", restartRequired:!!error.restartRequired, error:error.message, ...(error.cleanupErrors ? {cleanupErrors:error.cleanupErrors} : {}) });
                this.host.log("组件插件加载失败: " + plugin.id, error);
            }
        }
        this.generation++; this.events.emit("plugins:refreshed", this.info());
        return this.info();
    }
    async activate(plugin, previous, prefs, legacyPrefs, force = false) {
        const disabled = !prefs.enableComponents || legacyPrefs.safe_mode || prefs.disabled.includes(plugin.id);
        const incompatible = !plugin.platform.includes(process.platform);
        if (disabled || incompatible) {
            await this.runtime.unload(plugin.id);
            this.flags.set(plugin.id, {status:incompatible ? "incompatible" : legacyPrefs.safe_mode ? "safe-mode" : "disabled",disabled,incompatible});
            return false;
        }
        if (this.runtime.info()[plugin.id]) {
            const dependencyErrors = ComponentGraph.validate(plugin.components);
            if (dependencyErrors.length) {
                this.flags.set(plugin.id,{status:"update-error",updatePending:true,error:dependencyErrors.map(issue=>issue.process+"/"+issue.id+": "+issue.error).join("; "),dependencyErrors});
                return false;
            }
        }
        const signature = this.fingerprint(plugin);
        const changed = this.signatures.has(plugin.id) && this.signatures.get(plugin.id) !== signature;
        const moved = previous && previous.root !== plugin.root;
        if (!force && !changed && !moved && this.runtime.info()[plugin.id]?.status === "active") return false;
        if (force || changed || moved) {
            const origin = previous || plugin;
            const inspection = this.modules.inspect(origin);
            if (inspection.restartRequired) {
                this.flags.set(plugin.id,{status:"restart-required",restartRequired:true,error:inspection.error});
                return false;
            }
            await this.runtime.unload(plugin.id);
            const disposal = this.runtime.disposalInfo(plugin.id);
            if (disposal.errors.length) {
                this.flags.set(plugin.id,{status:"restart-required",restartRequired:true,error:"旧组件资源清理失败，需要重启宿主",cleanupErrors:disposal.errors});
                return false;
            }
            const plan = this.modules.prepare(origin);
            if (plan.restartRequired) {
                this.flags.set(plugin.id,{status:"restart-required",restartRequired:true,error:plan.error});
                return false;
            }
        }
        await this.runtime.load(plugin);
        this.activeEntries.set(plugin.id,plugin);
        this.signatures.set(plugin.id,signature);
        if (force) this.reloadVersions.set(plugin.id,(this.reloadVersions.get(plugin.id) || 0) + 1);
        return true;
    }
    reload(id) {
        return this.enqueue(async () => {
            if (this.closed) throw new Error("组件引擎已经关闭");
            if (!ComponentManifest.isId(id) || !this.entries.has(id)) throw new Error("未知组件插件: " + id);
            const previous = this.entries.get(id);
            const plugin = ComponentManifest.read(previous.root);
            if (plugin.id !== id) throw new Error("组件插件 ID 已变化，请使用全量刷新");
            const prefs = this.storage.preferences();
            if (typeof prefs.enableComponents !== "boolean" || !Array.isArray(prefs.disabled) || prefs.disabled.some(value => !ComponentManifest.isId(value))) throw new Error("组件启停配置无效");
            this.entries.set(id,plugin); this.flags.delete(id);
            try { await this.activate(plugin,previous,prefs,this.host.loaderConfig(),true); }
            catch (error) { this.flags.set(id,{status:error.restartRequired ? "restart-required" : "error",restartRequired:!!error.restartRequired,error:error.message,...(error.cleanupErrors ? {cleanupErrors:error.cleanupErrors} : {})}); }
            this.generation++;
            const pluginInfo = this.info().plugins[id];
            const result = {ok:pluginInfo.status === "active",id,plugin:pluginInfo,restartRequired:!!pluginInfo.restartRequired};
            this.events.emit("plugin:reloaded",result);
            return result;
        });
    }
    uninstall(id) {
        return this.enqueue(async () => {
            if(this.closed)throw new Error("组件引擎已经关闭");
            if(!ComponentManifest.isId(id) || !this.entries.has(id))throw new Error("未知组件插件: "+id);
            const plugin=this.entries.get(id);
            this.removal.inspect(plugin);
            await this.runtime.unload(id);
            const disposal=this.runtime.disposalInfo(id);
            if(disposal.errors.length){
                const error="组件资源释放失败，未移动插件文件，需要重启宿主";
                this.flags.set(id,{status:"restart-required",restartRequired:true,error,cleanupErrors:disposal.errors});
                this.generation++;
                return {ok:false,id,engine:"component",restartRequired:true,error,dataPreserved:true};
            }
            try{
                this.storage.setEnabled(id,false);
                const result=this.removal.remove(plugin);
                this.entries.delete(id);this.activeEntries.delete(id);this.flags.delete(id);this.signatures.delete(id);this.reloadVersions.delete(id);
                this.generation++;this.events.emit("plugin:uninstalled",{id,dataPreserved:true});
                return result;
            }catch(error){
                this.flags.set(id,{status:"uninstall-error",disabled:true,error:error.message});this.generation++;
                return {ok:false,id,engine:"component",error:error.message,dataPreserved:true,stopped:true};
            }
        });
    }
    recoveries() { return this.recovery.available(); }
    restore(recoveryId) {
        return this.enqueue(async () => {
            if(this.closed)throw new Error("组件引擎已经关闭");
            const result=this.recovery.restore(recoveryId,id=>this.storage.setEnabled(id,false));
            try{
                const plugin=ComponentManifest.read(result.root);
                this.entries.set(plugin.id,plugin);this.flags.set(plugin.id,{status:"disabled",disabled:true});
                this.generation++;this.events.emit("plugin:restored",{id:plugin.id,disabled:true});
            }catch(error){result.warning=(result.warning?result.warning+"; ":"")+"文件已恢复，请刷新状态: "+error.message;}
            return result;
        });
    }
    definitionFor(id) {
        const flag=this.flags.get(id);
        return flag?.restartRequired || flag?.updatePending ? this.activeEntries.get(id) || this.entries.get(id) : this.entries.get(id);
    }
    rendererDefinitions() {
        const running=this.runtime.info(),definitions=new Map();
        for(const [id,discovered] of this.entries){
            const flag=this.flags.get(id) || {};
            if(flag.disabled || flag.incompatible || ["error","disabled","safe-mode"].includes(flag.status))continue;
            if((flag.restartRequired || flag.updatePending) && !running[id])continue;
            definitions.set(id,this.definitionFor(id) || discovered);
        }
        return definitions;
    }
    info() {
        const running = this.runtime.info(); const plugins = Object.create(null);
        for (const plugin of this.entries.values()) {
            const flag = this.flags.get(plugin.id) || {};
            const actual = running[plugin.id] ? this.activeEntries.get(plugin.id) || plugin : plugin;
            plugins[plugin.id] = { id: plugin.id, key: "component:" + plugin.id, engine: "component", name: plugin.name, version: plugin.version, description: plugin.description,
                status: running[plugin.id]?.status || "discovered", mainStatus:running[plugin.id]?.status || "discovered", runningVersion:running[plugin.id]?.version || null, components: actual.components.map(c => {
                    const main = running[plugin.id]?.components.find(item => item.id === c.id);
                    if (c.process === "main") return {...c,...(main || {id:c.id,process:c.process,status:"pending"})};
                    const frames = this.rendererStatuses.components(plugin.id, c.id, this.generation);
                    return {...c,id:c.id,process:c.process,status:frames.some(frame => ["error","blocked"].includes(frame.status)) ? "error" : frames.some(frame => frame.status === "active") ? "active" : "awaiting-renderer",frames};
                }),
                ...flag };
        }
        return { engine: "component", generation: this.generation, plugins, issues: this.issues.slice() };
    }
    setEnabled(id, enabled) {
        return this.enqueue(async () => {
            if(this.closed)throw new Error("组件引擎已经关闭");
            if (!this.entries.has(id)) throw new Error("未知组件插件: " + id);
            this.storage.setEnabled(id, enabled); return this.refreshNow();
        });
    }
    rendererPlan() {
        const plugins = [];
        for (const plugin of this.rendererDefinitions().values()) {
            const revision = this.signatures.get(plugin.id) + (this.reloadVersions.has(plugin.id) ? ":reload:" + this.reloadVersions.get(plugin.id) : "");
            const components = plugin.components.map(component => {
                const pathname = path.resolve(plugin.root, component.entry).replace(/\\/g, "/").split("/")
                    .map((part, index) => index === 0 && /^[a-z]:$/i.test(part) ? part : encodeURIComponent(part)).join("/");
                return {...component,url:"local:///" + pathname + "?irisGeneration=" + this.generation};
            });
            plugins.push({...plugin,revision,components});
        }
        return {generation:this.generation,plugins};
    }
    reportRenderer(frameId, report) { return this.rendererStatuses.update(frameId, report, this.generation, this.rendererDefinitions()); }
    removeRenderer(frameId) { this.rendererStatuses.remove(frameId); }
    componentState(id, componentId, operation, value) {
        const plugin = this.definitionFor(id);
        const component = plugin?.components.find(c => c.id === componentId && c.process === "renderer");
        if (!component) throw new Error("未知 renderer 组件数据命名空间");
        const storage = this.storage.forComponent(plugin, component);
        if (operation === "get") return storage.get(value);
        if (operation === "set") return storage.set(value);
        throw new Error("无效的组件数据操作");
    }
    async componentFile(id, componentId, operation, name, value, options = {}) {
        const plugin = this.definitionFor(id);
        const component = plugin?.components.find(item => item.id === componentId && item.process === "renderer");
        if (!component) throw new Error("未知 renderer 组件文件命名空间");
        const files = this.storage.forFiles(plugin, component);
        if (operation === "read") {
            const result = await files.read(name, options);
            return result instanceof Uint8Array ? { __irisloaderBinary: Buffer.from(result).toString("base64") } : result;
        }
        if (operation === "write") {
            const format = options?.format || require("./DataFormats.js").DataFormats.forPath(name);
            if (format === "binary" && typeof value === "string" && value.startsWith("base64:")) value = Uint8Array.from(Buffer.from(value.slice(7), "base64"));
            const result = await files.write(name, value, options);
            return { ok: result };
        }
        if (operation === "list") return files.list();
        if (operation === "remove") return { ok: await files.remove(name) };
        throw new Error("无效的组件文件操作");
    }
    async shutdown() {
        return this.enqueue(async () => { if (!this.closed) { this.closed = true; await this.runtime.shutdown(); } });
    }
}
module.exports = { ComponentEngine };
