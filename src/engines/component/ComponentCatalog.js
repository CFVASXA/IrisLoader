"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { PluginRouter } = require("../../kernel/PluginRouter.js");
const { ComponentManifest } = require("./ComponentManifest.js");
const safe = require("../../paths-safe.js");

class ComponentCatalog {
    constructor(pluginsPath) { this.root = path.resolve(pluginsPath); }
    discover() {
        const plugins = [], issues = [], observations = [];
        for (const base of [this.root, path.join(this.root, ".iris-components")]) {
            let entries;
            try { entries = fs.readdirSync(base, { withFileTypes: true }); }
            catch (error) {
                if (error.code !== "ENOENT") issues.push({ root: base, scope: "directory", error: error.message });
                continue;
            }
            for (const item of entries) {
                if (!item.isDirectory() || item.name.startsWith(".")) continue;
                const root = path.join(base, item.name), observed = {root,engine:null};
                observations.push(observed);
                try {
                    safe.assertAllowed(root, [this.root]);
                    observed.engine = PluginRouter.classify(root);
                    if (observed.engine !== "component") continue;
                    plugins.push(ComponentManifest.read(root));
                } catch (error) { issues.push({ root, scope: "plugin", error: error.message }); }
            }
        }
        const groups = new Map();
        for (const plugin of plugins) {
            if (!groups.has(plugin.id)) groups.set(plugin.id, []);
            groups.get(plugin.id).push(plugin);
        }
        const duplicates = new Set();
        for (const [id,group] of groups) if (group.length > 1) {
            duplicates.add(id);
            for (const plugin of group) issues.push({root:plugin.root,scope:"plugin",id,error:"多个目录使用同一个组件插件 ID: " + id});
        }
        return { plugins: plugins.filter(plugin => !duplicates.has(plugin.id)), issues, observations };
    }
}
module.exports = { ComponentCatalog };
