"use strict";
const { ComponentGraph } = require("./ComponentGraph.js");
const { ComponentContext } = require("./ComponentContext.js");
const { ResourceScope } = require("./ResourceScope.js");
const { ServiceRegistry } = require("./ServiceRegistry.js");

/** A format-independent execution core: one instance and scope per component. */
class ComponentRuntime {
    constructor({ process = "main", loadModule, createStorage, createFiles, logger = console, events } = {}) {
        if (typeof loadModule !== "function") throw new TypeError("A module loader is required");
        this.process = process; this.loadModule = loadModule; this.createStorage = createStorage; this.createFiles = createFiles;
        this.logger = logger; this.events = events; this.records = new Map(); this.disposals = new Map(); this.queue = Promise.resolve(); this.closed = false;
    }
    enqueue(operation) {
        const job = this.queue.then(operation); this.queue = job.catch(() => {}); return job;
    }
    load(plugin) {
        return this.enqueue(async () => {
            if (this.closed) throw new Error("Component runtime is closed");
            await this.unloadNow(plugin.id);
            const disposal = this.disposalInfo(plugin.id);
            if (disposal.errors.length) {
                const error = new Error("组件资源清理失败，需要重启宿主：" + disposal.errors.map(item => item.error).join("; "));
                error.restartRequired = true; error.cleanupErrors = disposal.errors;
                throw error;
            }
            const plan = ComponentGraph.plan(plugin.components, this.process);
            const record = { plugin, services: new ServiceRegistry(), components: new Map(), order: [] };
            this.records.set(plugin.id, record);
            for (const component of plugin.components.filter(c => c.process === this.process)) {
                record.components.set(component.id, { definition: component, status: "pending", error: null, scope: new ResourceScope(), instance: null });
            }
            for (const issue of plan.issues) {
                const component = record.components.get(issue.id);
                if (component) { component.status = "blocked"; component.error = issue.error; }
            }
            for (const definition of plan.ordered) {
                const component = record.components.get(definition.id);
                const failed = (definition.dependsOn || []).find(id => record.components.get(id)?.status !== "active");
                if (failed) { component.status = "blocked"; component.error = "Dependency failed: " + failed; continue; }
                try {
                    component.status = "starting";
                    const module = await this.loadModule(plugin, definition);
                    const Constructor = module?.default || module;
                    if (typeof Constructor !== "function") throw new TypeError("Component entry must export a class");
                    const storage = this.createStorage ? this.createStorage(plugin, definition) : Object.freeze({ get: async defaults => ({ ...definition.data, ...defaults }), set: async () => { throw new Error("Storage adapter unavailable"); } });
                    const files = this.createFiles ? this.createFiles(plugin, definition) : undefined;
                    component.context = new ComponentContext({ plugin, component: definition, scope: component.scope, services: record.services, storage, files, logger: this.scopedLogger(plugin.id, definition.id), events: this.events });
                    component.instance = new Constructor();
                    if (typeof component.instance.start !== "function") throw new TypeError("Component must implement start(context)");
                    await component.instance.start(component.context);
                    component.status = "active"; record.order.push(component);
                } catch (error) {
                    component.status = "error"; component.error = error?.message || String(error);
                    await this.cleanup(component);
                    this.log("error","Component failed: " + plugin.id + "/" + definition.id, error);
                }
            }
            return this.info()[plugin.id];
        });
    }
    log(level,...args) {
        try {
            const method=this.logger?.[level];
            if(typeof method==="function")Promise.resolve(method.apply(this.logger,args)).catch(()=>{});
        }catch(_){}
    }
    scopedLogger(plugin, component) {
        return Object.freeze(Object.fromEntries(["info", "warn", "error", "debug"].map(level => [level, (...args) => this.log(level,"[" + plugin + "/" + component + "]", ...args)])));
    }
    async cleanup(component) {
        const errors = [];
        try { if (typeof component.instance?.stop === "function") await component.instance.stop(); }
        catch (error) { errors.push(error); }
        errors.push(...await component.scope.dispose());
        component.instance = null; component.context = null;
        if (errors.length) {
            component.cleanupErrors = errors.map(error => error?.message || String(error));
            for (const error of errors) this.log("error","Component cleanup failed", error);
        }
    }
    unload(id) { return this.enqueue(() => this.unloadNow(id)); }
    async unloadNow(id) {
        const record = this.records.get(id); if (!record) return false;
        for (const component of [...record.order].reverse()) { component.status = "stopping"; await this.cleanup(component); component.status = "disposed"; }
        const errors = [...record.components.values()].flatMap(component => (component.cleanupErrors || []).map(error => ({id:component.definition.id,error})));
        this.disposals.set(id,{id,errors});
        this.records.delete(id); return true;
    }
    disposalInfo(id) {
        const report = this.disposals.get(id);
        return {id,errors:(report?.errors || []).map(error => ({...error}))};
    }
    info() {
        const result = Object.create(null);
        for (const [id, record] of this.records) {
            const components = [...record.components.values()].map(c => ({ id: c.definition.id, type: c.definition.type || "service", formats: (c.definition.formats || []).slice(), process: c.definition.process, status: c.status, error: c.error, ...(c.cleanupErrors ? { cleanupErrors: c.cleanupErrors.slice() } : {}) }));
            result[id] = { id, name: record.plugin.name, version: record.plugin.version, status: components.some(c => ["error", "blocked"].includes(c.status)) ? "degraded" : "active", components };
        }
        return result;
    }
    shutdown() {
        return this.enqueue(async () => {
            this.closed = true;
            for (const id of [...this.records.keys()].reverse()) await this.unloadNow(id);
        });
    }
}
module.exports = { ComponentRuntime };
