"use strict";
const fs = require("node:fs"), path = require("node:path");
const {PluginFiles}=require("./PluginFiles.js");

/** Observes plugin files only. Configuration/log writes do not trigger reload loops. */
class PluginSnapshot {
    constructor(root) { this.root = path.resolve(root); }
    read() {
        const result = new Map();
        for (const base of [this.root, path.join(this.root, ".iris-components")]) {
            let entries;
            try { entries = fs.readdirSync(base, { withFileTypes: true }); }
            catch (error) { if (error.code === "ENOENT") continue; throw error; }
            for (const entry of entries) {
                if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
                const directory = path.join(base, entry.name);
                const modern = fs.existsSync(path.join(directory, "iris.plugin.json"));
                const legacy = fs.existsSync(path.join(directory, "manifest.json"));
                if (!modern && !legacy) continue;
                const value = PluginFiles.digest(directory);
                // Conflict changes refresh both catalogs so stale entries are removed.
                if (modern) result.set("component:" + directory, value);
                if (legacy) result.set("legacy:" + directory, value);
            }
        }
        return result;
    }
    hashDirectory(directory, hash) { PluginFiles.update(directory,hash); }
    static changed(before, after) {
        const engines = new Set();
        for (const key of new Set([...before.keys(), ...after.keys()])) {
            if (before.get(key) !== after.get(key)) engines.add(key.slice(0, key.indexOf(":")));
        }
        return [...engines];
    }
}
module.exports = { PluginSnapshot };
