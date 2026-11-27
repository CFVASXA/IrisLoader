"use strict";
const {ModuleFormat}=require("./ModuleFormat.js");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { clearPluginCache, inspectPluginCache } = require("../../module-cache.js");
const safe = require("../../paths-safe.js");

class MainModuleLoader {
    constructor({ requireModule = require, importModule = url => import(url) } = {}) {
        this.require = requireModule;
        this.import = importModule;
        this.seenEsm = new Set();
    }
    inspect(plugin) {
        if (this.seenEsm.has(plugin.root)) return {restartRequired:true,error:"ESM 主进程组件更新需要重启宿主"};
        const result = inspectPluginCache(plugin.root, this.require.cache || require.cache);
        return {restartRequired:result.restartRequired.length > 0,error:"包含原生或初始化中的模块，需要重启宿主"};
    }
    prepare(plugin) {
        const inspection = this.inspect(plugin);
        if (inspection.restartRequired) return inspection;
        const result = clearPluginCache(plugin.root, this.require.cache || require.cache);
        return { restartRequired: result.restartRequired.length > 0, error: "包含原生或初始化中的模块，需要重启宿主" };
    }
    async load(plugin, component) {
        const entry = safe.assertAllowed(path.resolve(plugin.root, component.entry), [plugin.root]);
        const esm = ModuleFormat.resolve(entry) === "module";
        if (esm) { this.seenEsm.add(plugin.root); return this.import(pathToFileURL(entry).href); }
        return this.require(entry);
    }
}
module.exports = { MainModuleLoader };
