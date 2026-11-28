"use strict";
const fs = require("node:fs");
const path = require("node:path");

/** Routes plugin formats without executing either format's entry point. */
class PluginRouter {
    static classify(root) {
        const legacy = fs.existsSync(path.join(root, "manifest.json"));
        const component = fs.existsSync(path.join(root, "iris.plugin.json"));
        if (legacy && component) throw new Error("插件同时包含旧版和组件清单，请明确选择一种加载体系: " + root);
        return component ? "component" : legacy ? "legacy" : null;
    }
    static key(engine, id) {
        if (!["legacy", "component"].includes(engine) || typeof id !== "string" || !id || id.includes(":")) throw new Error("Invalid engine or plugin ID");
        return engine + ":" + id;
    }
}
module.exports = { PluginRouter };
