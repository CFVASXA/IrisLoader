"use strict";
const path = require("node:path");

/** Reconciles catalog failures without confusing a bad update with plugin removal. */
class ComponentCatalogState {
    static reconcile(previous, discovery) {
        const entries = new Map(discovery.plugins.map(plugin => [plugin.id,plugin]));
        const held = new Map();
        const observations = new Map((discovery.observations || []).map(item => [path.resolve(item.root),item.engine]));
        for (const [id,plugin] of previous) {
            if (entries.has(id)) continue;
            const root = path.resolve(plugin.root);
            if (observations.get(root) === "legacy") continue;
            const issue = discovery.issues.find(item => {
                if (path.resolve(item.root) === root) return true;
                if (item.scope !== "directory") return false;
                const relative = path.relative(path.resolve(item.root),root);
                return relative !== ".." && !relative.startsWith(".."+path.sep) && !path.isAbsolute(relative);
            });
            if (issue || observations.has(root)) {
                entries.set(id,plugin);
                held.set(id,issue?.error || "组件目录仍存在，但清单暂缺；保留运行实例，等待有效更新");
            }
        }
        return {entries,held};
    }
}
module.exports = {ComponentCatalogState};
