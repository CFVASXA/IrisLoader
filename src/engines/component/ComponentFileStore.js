"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const safe = require("../../paths-safe.js");
const { ComponentManifest } = require("./ComponentManifest.js");
const { DataFormats } = require("./DataFormats.js");

const MAX_FILE_BYTES = 16 * 1024 * 1024;
const MAX_LIST_ENTRIES = 1000;

class ComponentFileStore {
    constructor(dataPath, { maxFileBytes = MAX_FILE_BYTES } = {}) {
        this.dataRoot = path.resolve(dataPath);
        this.root = path.join(this.dataRoot, ".irisloader", "component-files");
        this.maxFileBytes = maxFileBytes;
        this.fileLocks = new Map();
    }
    namespace(plugin, component) {
        const pluginId = typeof plugin === "string" ? plugin : plugin?.id;
        if (!ComponentManifest.isId(pluginId) || !ComponentManifest.isId(component?.id) || !["main", "renderer"].includes(component?.process)) throw new Error("无效的组件文件命名空间");
        const directory = path.join(this.root, pluginId, component.process, component.id);
        safe.assertAllowed(directory, [this.dataRoot]);
        if (path.resolve(safe.canonical(directory)) !== path.resolve(directory)) throw new Error("组件文件命名空间不能经过符号链接");
        return directory;
    }
    file(directory, name) {
        if (typeof name !== "string" || !name.trim() || name.includes("\0") || path.isAbsolute(name) || /^[a-z]:/i.test(name)) throw new TypeError("文件名必须是组件目录内的相对路径");
        const pieces = name.replace(/\\/g, "/").split("/");
        if (pieces.some(piece => !piece || piece === "." || piece === ".." || piece.endsWith(".") || piece.endsWith(" ") || /[<>:\"|?*\x00-\x1f]/.test(piece) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(piece))) throw new TypeError("组件文件路径包含无效目录段");
        const target = path.resolve(directory, ...pieces);
        const relative = path.relative(path.resolve(directory), target);
        if (relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) throw new Error("组件文件路径越界");
        let current = path.resolve(directory);
        for (let index = 0; index < pieces.length; index++) {
            current = path.join(current, pieces[index]);
            try {
                const stat = fs.lstatSync(current);
                if (stat.isSymbolicLink()) throw new Error("组件文件路径不能经过符号链接");
                if (index < pieces.length - 1 && !stat.isDirectory()) throw new Error("组件文件路径中间段必须为目录");
            } catch (error) { if (error.code === "ENOENT") break; throw error; }
        }
        safe.assertAllowed(target, [this.root]);
        return target;
    }
    format(component, name, requested) {
        const format = requested ? DataFormats.resolve(requested) : DataFormats.forPath(name);
        if (requested && !DataFormats.resolve(requested)) throw new TypeError("运行时未提供该数据格式编解码器: " + requested);
        if (!format) throw new TypeError("无法识别数据格式；请明确指定 json、jsonl、csv、tsv、text 或 binary");
        if (!DataFormats.accepts(component.formats, format, name)) throw new TypeError("当前组件未声明该数据格式: " + (requested || name));
        return format;
    }
    api(plugin, component) {
        const directory = this.namespace(plugin, component);
        return Object.freeze({
            read: async (name, options = {}) => this.read(directory, component, name, options),
            write: async (name, value, options = {}) => this.write(directory, component, name, value, options),
            list: async () => this.list(directory),
            remove: async name => this.remove(directory, name)
        });
    }
    async assertNoLinks(target) {
        if (!safe.isWithin(target, this.dataRoot)) throw new Error("组件文件路径越界");
        const relative = path.relative(this.dataRoot, path.resolve(target));
        let current = this.dataRoot;
        const pieces = relative ? relative.split(path.sep) : [];
        for (let index = 0; index < pieces.length; index++) {
            current = path.join(current, pieces[index]);
            try {
                const stat = await fs.promises.lstat(current);
                if (stat.isSymbolicLink()) throw new Error("组件文件路径不能经过符号链接");
                if (index < pieces.length - 1 && !stat.isDirectory()) throw new Error("组件文件路径中间段必须为目录");
            } catch (error) { if (error.code === "ENOENT") return; throw error; }
        }
    }
    async withFileLock(file, operation) {
        const previous = this.fileLocks.get(file);
        let release;
        const current = new Promise(resolve => { release = resolve; });
        this.fileLocks.set(file, current);
        if (previous) await previous;
        try { return await operation(); }
        finally {
            release();
            if (this.fileLocks.get(file) === current) this.fileLocks.delete(file);
        }
    }
    async read(directory, component, name, options = {}) {
        const file = this.file(directory, name);
        const format = this.format(component, name, options.format);
        await this.assertNoLinks(file);
        const safeFile = safe.assertAllowed(file, [this.root]);
        const stat = await fs.promises.lstat(safeFile);
        if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("组件数据路径不是普通文件");
        if (stat.size > this.maxFileBytes) throw new Error("组件文件超过读取上限 " + this.maxFileBytes + " 字节");
        const noFollow = fs.constants.O_NOFOLLOW || 0;
        const handle = await fs.promises.open(safeFile, fs.constants.O_RDONLY | noFollow);
        try {
            const opened = await handle.stat();
            const current = await fs.promises.lstat(safeFile);
            await this.assertNoLinks(file);
            if (!opened.isFile() || current.isSymbolicLink() || opened.dev !== current.dev || opened.ino !== current.ino) throw new Error("组件数据路径在读取期间发生变化");
            if (opened.size > this.maxFileBytes) throw new Error("组件文件超过读取上限 " + this.maxFileBytes + " 字节");
            const bytes = await handle.readFile();
            if (bytes.byteLength > this.maxFileBytes) throw new Error("组件文件超过读取上限 " + this.maxFileBytes + " 字节");
            return DataFormats.decode(format, bytes);
        } finally { await handle.close(); }
    }
    async write(directory, component, name, value, options = {}) {
        const file = this.file(directory, name);
        return this.withFileLock(file, () => this.writeUnlocked(directory, component, name, value, options));
    }
    async writeUnlocked(directory, component, name, value, options = {}) {
        const file = this.file(directory, name);
        const format = this.format(component, name, options.format);
        await this.assertNoLinks(file);
        const bytes = DataFormats.encode(format, value);
        if (bytes.byteLength > this.maxFileBytes) throw new Error("组件文件超过写入上限 " + this.maxFileBytes + " 字节");
        safe.assertAllowed(file, [this.root]);
        await fs.promises.mkdir(path.dirname(file), { recursive: true });
        await this.assertNoLinks(file);
        safe.assertAllowed(file, [this.root]);
        const temp = file + ".tmp-" + randomUUID();
        let created = false;
        let handle;
        try {
            try {
                const existing = await fs.promises.lstat(file);
                if (existing.isSymbolicLink() || !existing.isFile()) throw new Error("只可替换组件目录中的普通文件");
            } catch (error) { if (error.code !== "ENOENT") throw error; }
            await this.assertNoLinks(file);
            handle = await fs.promises.open(temp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW || 0), 0o600);
            created = true;
            await handle.writeFile(bytes);
            await handle.close();
            handle = undefined;
            await this.assertNoLinks(file);
            safe.assertAllowed(temp, [this.root]);
            safe.assertAllowed(file, [this.root]);
            try {
                const existing = await fs.promises.lstat(file);
                if (existing.isSymbolicLink() || !existing.isFile()) throw new Error("组件数据目标在写入期间发生类型变化");
            } catch (error) { if (error.code !== "ENOENT") throw error; }
            await this.assertNoLinks(file);
            await fs.promises.rename(temp, file);
        } finally {
            if (handle) await handle.close();
            if (created) {
                try { await fs.promises.unlink(temp); }
                catch (error) { if (error.code !== "ENOENT") throw error; }
            }
        }
        return true;
    }
    async list(directory) {
        let entries;
        try { await this.assertNoLinks(directory); safe.assertAllowed(directory, [this.root]); entries = await fs.promises.readdir(directory, { withFileTypes: true }); }
        catch (error) { if (error.code === "ENOENT") return []; throw error; }
        if (entries.length > MAX_LIST_ENTRIES) throw new Error("组件文件目录条目超过限制 " + MAX_LIST_ENTRIES);
        const result = [];
        for (const entry of entries) {
            if (!entry.isFile()) continue;
            const file = this.file(directory, entry.name);
            const stat = await fs.promises.lstat(file);
            if (!stat.isFile() || stat.isSymbolicLink()) continue;
            result.push({ name: entry.name, bytes: stat.size, modifiedAt: stat.mtime.toISOString(), format: DataFormats.forPath(entry.name) });
        }
        return result.sort((left, right) => left.name.localeCompare(right.name));
    }
    async remove(directory, name) {
        const file = this.file(directory, name);
        return this.withFileLock(file, async () => {
            try {
                await this.assertNoLinks(file);
                safe.assertAllowed(file, [this.root]);
                const stat = await fs.promises.lstat(file);
                if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("仅可移除普通组件数据文件");
                await fs.promises.unlink(file);
                return true;
            } catch (error) { if (error.code === "ENOENT") return false; throw error; }
        });
    }
}

module.exports = { ComponentFileStore, MAX_FILE_BYTES, MAX_LIST_ENTRIES };
