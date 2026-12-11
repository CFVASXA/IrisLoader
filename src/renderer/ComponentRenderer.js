"use strict";
const { ComponentRuntime } = require("../engines/component/ComponentRuntime.js");
const { EventBus } = require("../kernel/EventBus.js");

class ComponentRenderer {
    constructor({ bridge, importModule = url => import(url), events = new EventBus(), logger = console }) {
        this.bridge = bridge; this.importModule = importModule; this.applied = -1;
        this.runtime = new ComponentRuntime({ process: "renderer", loadModule: (plugin, component) => this.importModule(component.url),
            createStorage: (plugin, component) => Object.freeze({
                get: defaults => bridge.componentState(plugin.id, component.id, "get", defaults || {}),
                set: value => bridge.componentState(plugin.id, component.id, "set", value)
            }),
            createFiles: (plugin, component) => Object.freeze({
                read: async (name, options = {}) => {
                    const value = await bridge.componentFile(plugin.id, component.id, "read", name, undefined, options);
                    return value && typeof value === "object" && typeof value.__irisloaderBinary === "string"
                        ? Uint8Array.from(atob(value.__irisloaderBinary), character => character.charCodeAt(0)) : value;
                },
                write: async (name, value, options = {}) => {
                    if ((options.format === "binary" || component.formats?.includes("binary") || /\\.(?:bin|dat|blob|png|jpe?g|gif|webp|svg|mp3|wav|ogg|mp4|webm|zip|gz|pdf)$/i.test(name)) && value instanceof Uint8Array) {
                        let binary = "";
                        for (let index = 0; index < value.length; index += 0x8000) binary += String.fromCharCode(...value.subarray(index, index + 0x8000));
                        value = "base64:" + btoa(binary);
                        options = { ...options, format: "binary" };
                    }
                    return (await bridge.componentFile(plugin.id, component.id, "write", name, value, options)).ok;
                },
                list: () => bridge.componentFile(plugin.id, component.id, "list"),
                remove: async name => (await bridge.componentFile(plugin.id, component.id, "remove", name)).ok
            }), logger, events });
        this.queue = Promise.resolve(); this.closed = false;
        this.revisions = new Map(); this.failures = new Map();
    }
    refresh(plan) {
        const job = this.queue.then(async () => {
            const current = this.info();
            if (this.closed || plan.generation < this.applied) return current;
            const active = new Set(plan.plugins.map(plugin => plugin.id));
            for (const id of Object.keys(current)) {
                if (active.has(id)) continue;
                await this.runtime.unload(id);
                this.revisions.delete(id); this.failures.delete(id);
            }
            for (const plugin of plan.plugins) {
                const revision = plugin.revision ?? JSON.stringify(plugin);
                if (this.revisions.get(plugin.id) === revision && current[plugin.id]?.status === "active") continue;
                try {
                    await this.runtime.load(plugin);
                    this.revisions.set(plugin.id, revision); this.failures.delete(plugin.id);
                } catch (error) {
                    const message = error?.message || String(error);
                    this.failures.set(plugin.id, {id:plugin.id,name:plugin.name,version:plugin.version,status:error.restartRequired ? "restart-required" : "error",restartRequired:!!error.restartRequired,error:message,
                        components:plugin.components.filter(component => component.process === "renderer").map(component => ({id:component.id,process:"renderer",status:"blocked",error:message}))});
                }
            }
            this.applied = plan.generation; return this.info();
        });
        this.queue = job.catch(() => {}); return job;
    }
    info() { return {...this.runtime.info(),...Object.fromEntries(this.failures)}; }
    shutdown() { this.closed = true; return this.queue.then(async () => { await this.runtime.shutdown(); this.failures.clear(); this.revisions.clear(); }); }
}
module.exports = { ComponentRenderer };
