"use strict";
const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const { ComponentManifest } = require("./ComponentManifest.js");
const { ComponentCatalog } = require("./ComponentCatalog.js");
const { ComponentGraph } = require("./ComponentGraph.js");
const safe = require("../../paths-safe.js");

/** Transactional on-disk activation, separate from component execution. */
class ComponentPackages {
    constructor(host) { this.host = host; this.root = path.join(host.PATHS.plugins, ".iris-components"); }
    validate(root, expectedId) {
        if(fs.existsSync(path.join(root,"manifest.json")))throw new Error("组件包不能同时包含旧版清单");
        const plugin=ComponentManifest.read(root);
        if(expectedId && plugin.id!==expectedId)throw new Error("复制期间组件插件 ID 已变化");
        const dependencyErrors=ComponentGraph.validate(plugin.components);
        if(dependencyErrors.length)throw new Error(dependencyErrors.map(issue=>issue.process+"/"+issue.id+": "+issue.error).join("; "));
        return plugin;
    }
    install(source) {
        const plugin = this.validate(source);
        safe.assertAllowed(this.root, [this.host.PATHS.plugins]); fs.mkdirSync(this.root, { recursive: true });
        const dest = path.join(this.root, plugin.id);
        safe.assertAllowed(dest, [this.root]);
        const duplicates = new ComponentCatalog(this.host.PATHS.plugins).discover();
        if (duplicates.issues.some(issue => issue.error.includes("ID: " + plugin.id))) throw new Error("组件插件 ID 重复，未替换");
        const installed = duplicates.plugins.find(item => item.id === plugin.id);
        const previousRoot = installed?.root || dest;
        if(fs.existsSync(dest) && (!installed || path.relative(installed.root,dest)!==""))throw new Error("组件目标目录被占用或归属未知，未覆盖");
        if(fs.existsSync(previousRoot)){
            const stat=fs.lstatSync(previousRoot);
            if(stat.isSymbolicLink() || !stat.isDirectory())throw new Error("旧组件目录不能为联接或普通文件");
            safe.assertAllowed(previousRoot,[this.host.PATHS.plugins]);
        }
        const stage = fs.mkdtempSync(path.join(this.root, ".staging-"));
        const previous = path.join(this.root, ".previous-" + crypto.randomUUID());
        let moved = false, committed = false;
        try {
            fs.cpSync(source, stage, { recursive: true, dereference: false });
            const staged = this.validate(stage,plugin.id);
            if (fs.existsSync(previousRoot)) {
                const stat=fs.lstatSync(previousRoot);
                if(stat.isSymbolicLink() || !stat.isDirectory())throw new Error("旧组件目录在复制期间已改变");
                safe.assertAllowed(previousRoot,[this.host.PATHS.plugins]);
                const owner=JSON.parse(fs.readFileSync(path.join(previousRoot,"iris.plugin.json"),"utf8").replace(/^\uFEFF/,""));
                if(owner.id!==plugin.id || fs.existsSync(path.join(previousRoot,"manifest.json")))throw new Error("旧组件目录在复制期间归属已改变，未覆盖");
                fs.renameSync(previousRoot, previous); moved = true;
            }
            fs.renameSync(stage, dest); committed = true;
            if (moved) { try { fs.rmSync(previous, { recursive: true, force: true }); } catch (error) { this.host.log("旧组件副本清理延后", previous, error); } }
            return { ok: true, engine: "component", id: staged.id, slug: staged.id, version:staged.version, name:staged.name, replaced: moved };
        } catch (error) {
            if (moved && !committed) {
                try { fs.renameSync(previous, previousRoot); }
                catch (rollback) { error.message += "; 旧插件保留于 " + previous + ": " + rollback.message; }
            }
            throw error;
        } finally { try { fs.rmSync(stage, { recursive: true, force: true }); } catch (error) { this.host.log("组件暂存清理失败", stage, error); } }
    }
}
module.exports = { ComponentPackages };
