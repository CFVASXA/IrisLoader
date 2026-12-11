"use strict";
const fs = require("node:fs");
const path = require("node:path");
const safe = require("../../paths-safe.js");

const { DataFormats } = require("./DataFormats.js");
const FORMAT_DECLARATION = /^(?:\.[a-z0-9][a-z0-9._+-]*|[a-z0-9][a-z0-9._+-]*|[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*(?:\s*;\s*[a-z0-9!#$&^_.+-]+=(?:[a-z0-9!#$&^_.+-]+|"[^"\r\n]*"))*)$/i;
const COMPONENT_TYPES = Object.freeze([
    "data", "config", "schema", "migration", "import", "export", "adapter", "provider", "service",
    "event", "command", "task", "watcher", "renderer", "integration", "validator", "cache", "index",
    "pipeline", "notification", "bridge", "resource", "query", "projection", "serializer", "codec",
    "repository", "model", "catalog", "policy", "scheduler", "formatter", "transformer", "snapshot", "report"
]);

/** Validates the new format independently from LiteLoader manifest semantics. */
class ComponentManifest {
    static isId(value) {
        return typeof value === "string" && value.length <= 100 && /^[a-z][a-z0-9._-]*$/.test(value) &&
            !/[.]$/.test(value) && !["constructor", "prototype", "__proto__"].includes(value) &&
            !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(value);
    }
    static generatedId(name) {
        const original = typeof name === "string" ? name.trim() : "";
        if (!original) return "plugin";
        const source = original.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
        let slug = source.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80).replace(/-+$/g, "");
        if (!slug) {
            const codepoints = Array.from(original, character => character.codePointAt(0).toString(16)).join("-");
            slug = "plugin-" + codepoints.slice(0, 72).replace(/-+$/g, "");
        }
        if (!/^[a-z]/.test(slug) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(slug) ||
            ["constructor", "prototype", "__proto__"].includes(slug)) slug = "plugin-" + slug;
        return slug.slice(0, 100).replace(/-+$/g, "");
    }
    static read(root) {
        return this.validate(JSON.parse(fs.readFileSync(path.join(root, "iris.plugin.json"), "utf8").replace(/^\uFEFF/, "")), root);
    }
    static validate(raw, root) {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("iris.plugin.json 必须是对象");
        if (raw.schemaVersion !== 1 || raw.apiVersion !== 1) throw new Error("不支持的组件 schemaVersion/apiVersion（当前均为 1）");
        if (!this.isId(raw.id)) throw new Error("无效的组件插件 ID");
        for (const field of ["name", "version"]) if (typeof raw[field] !== "string" || !raw[field].trim()) throw new Error("缺少有效字段: " + field);
        if (!Array.isArray(raw.components) || !raw.components.length) throw new Error("组件列表不能为空");
        const seen = new Set();
        const components = raw.components.map(item => {
            if (!item || !this.isId(item.id) || seen.has(item.id)) throw new Error("无效或重复的组件 ID: " + item?.id);
            seen.add(item.id);
            if (!["main", "renderer"].includes(item.process)) throw new Error("组件 process 必须为 main 或 renderer: " + item.id);
            const type = item.type ?? "service";
            if (typeof type !== "string" || !COMPONENT_TYPES.includes(type)) throw new Error("无效的组件 type: " + item.id);
            let formats;
            if (item.formats !== undefined) {
                if (!Array.isArray(item.formats) || item.formats.length > 64 || item.formats.some(format => typeof format !== "string" || format.length > 127 || !(DataFormats.resolve(format) || FORMAT_DECLARATION.test(format))) || new Set(item.formats.map(format => format.toLowerCase())).size !== item.formats.length) throw new Error("无效的组件 formats: " + item.id);
                formats = item.formats.slice();
            }
            if (typeof item.entry !== "string" || !item.entry || item.entry.includes("\0") || path.isAbsolute(item.entry) || /^[a-z]:/i.test(item.entry)) throw new Error("无效的组件入口: " + item.id);
            const entry = path.resolve(root, item.entry);
            if (!safe.isWithin(entry, root)) throw new Error("组件入口位于插件目录外: " + item.id);
            if (!fs.statSync(entry).isFile()) throw new Error("组件入口不是文件: " + item.id);
            if (!/\.(c?js|mjs)$/.test(entry)) throw new Error("组件入口必须为 JavaScript 模块: " + item.id);
            if (item.process === "renderer" && !/\.mjs$/.test(entry)) throw new Error("renderer 组件须提供打包后的 .mjs ESM 入口: " + item.id);
            const dependsOn = item.dependsOn ?? [];
            if (!Array.isArray(dependsOn) || dependsOn.some(id => !this.isId(id)) || new Set(dependsOn).size !== dependsOn.length) throw new Error("无效的组件依赖: " + item.id);
            const data = item.data ?? {};
            if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("组件 data 必须为对象: " + item.id);
            return { id: item.id, type, ...(formats === undefined ? {} : { formats }), process: item.process, entry: item.entry.replace(/\\/g, "/"), dependsOn: dependsOn.slice(), data: JSON.parse(JSON.stringify(data)) };
        });
        const platforms = raw.platform ?? ["win32", "linux", "darwin"];
        if (!Array.isArray(platforms) || platforms.some(p => !["win32", "linux", "darwin"].includes(p))) throw new Error("无效的平台列表");
        return { schemaVersion: 1, apiVersion: 1, id: raw.id, name: raw.name, version: raw.version, description: typeof raw.description === "string" ? raw.description : "", platform: platforms.slice(), root: path.resolve(root), components };
    }
}
module.exports = { ComponentManifest, COMPONENT_TYPES };
