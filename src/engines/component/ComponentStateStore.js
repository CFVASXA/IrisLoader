"use strict";
const fs = require("node:fs");
const path = require("node:path");
const safe = require("../../paths-safe.js");
const { ComponentManifest } = require("./ComponentManifest.js");
const { ComponentFileStore } = require("./ComponentFileStore.js");

/** New-format state has its own namespace; old plugin data paths never change. */
class ComponentStateStore {
    constructor(dataPath) { this.dataRoot = path.resolve(dataPath); this.root = path.join(this.dataRoot, ".irisloader"); this.sequence = 0; this.fileStore = new ComponentFileStore(dataPath); }
    assertPath(file) { safe.assertAllowed(this.root, [this.dataRoot]); safe.assertAllowed(file, [this.root]); }
    object(value) {
        if(!value || typeof value!=="object" || Array.isArray(value))throw new TypeError("组件数据必须为对象");
        return value;
    }
    serialize(value) {
        this.object(value);
        const serialized=JSON.stringify(value,null,2);
        this.object(serialized===undefined ? undefined : JSON.parse(serialized));
        return serialized;
    }
    snapshot(value) {return JSON.parse(this.serialize(value));}
    read(file, defaults) {
        const fallback=this.snapshot(defaults);
        this.assertPath(file);
        try {
            const value = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
            this.object(value);
            return { ...fallback, ...value };
        } catch (error) { if (error.code === "ENOENT") return fallback; throw error; }
    }
    write(file, value) {
        const serialized = this.serialize(value);
        this.assertPath(file);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const temp = file + ".tmp-" + process.pid + "-" + (++this.sequence);
        try { fs.writeFileSync(temp, serialized, { flag: "wx", encoding: "utf8" }); fs.renameSync(temp, file); }
        finally { try { fs.unlinkSync(temp); } catch (error) { if (error.code !== "ENOENT") throw error; } }
        return true;
    }
    forComponent(plugin, component) {
        const id = typeof plugin === "string" ? plugin : plugin.id;
        if (!ComponentManifest.isId(id) || !ComponentManifest.isId(component.id) || !["main", "renderer"].includes(component.process)) throw new Error("无效的组件数据命名空间");
        const file = path.join(this.root, "components", id, component.process, component.id + ".json");
        return Object.freeze({
            get: (defaults = {}) => this.read(file, { ...this.object(component.data ?? {}), ...this.object(defaults) }),
            set: value => this.write(file, value)
        });
    }
    forFiles(plugin, component) { return this.fileStore.api(plugin, component); }
    preferences() { return this.read(path.join(this.root, "engines.json"), { enableComponents: true, disabled: [] }); }
    setEnabled(id, enabled) {
        if (!ComponentManifest.isId(id) || typeof enabled !== "boolean") throw new Error("无效的组件插件启停参数");
        const previous = this.preferences();
        if (!Array.isArray(previous.disabled) || previous.disabled.some(value => !ComponentManifest.isId(value))) throw new Error("组件启停配置已损坏，未覆盖");
        const disabled = previous.disabled.filter(value => value !== id);
        if (!enabled) disabled.push(id);
        this.write(path.join(this.root, "engines.json"), { ...previous, disabled });
    }
}
module.exports = { ComponentStateStore };
