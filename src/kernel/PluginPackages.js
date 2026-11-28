"use strict";
const fs = require("node:fs"), path = require("node:path");
const { PluginRouter } = require("./PluginRouter.js");
const { ComponentPackages } = require("../engines/component/ComponentPackages.js");

class PluginPackages {
    constructor(host) { this.host = host; this.components = new ComponentPackages(host); }
    findRoot(source) {
        if (PluginRouter.classify(source)) return source;
        const candidates = fs.readdirSync(source, { withFileTypes: true }).filter(item => item.isDirectory() && !item.name.startsWith(".") && item.name !== "__MACOSX")
            .map(item => path.join(source, item.name)).filter(root => PluginRouter.classify(root));
        if (candidates.length !== 1) throw new Error("需要恰好一个插件根目录");
        return candidates[0];
    }
    install(source, options) {
        let stage;
        try {
            const stat = fs.statSync(source); let root = source;
            if (stat.isFile()) {
                if (!/\.zip$/i.test(source)) throw new Error("插件文件必须为 zip");
                fs.mkdirSync(this.host.PATHS.plugins, { recursive: true });
                stage = fs.mkdtempSync(path.join(this.host.PATHS.plugins, ".unpacking-"));
                this.host.extractZip(source, stage); root = stage;
            } else if (!stat.isDirectory()) throw new Error("无效的插件来源");
            root = this.findRoot(root);
            return PluginRouter.classify(root) === "component" ? this.components.install(root) : this.host.installPlugin(root, options);
        } finally { if (stage) { try { fs.rmSync(stage, { recursive: true, force: true }); } catch (error) { this.host.log("插件包暂存清理失败", stage, error); } } }
    }
}
module.exports = { PluginPackages };
