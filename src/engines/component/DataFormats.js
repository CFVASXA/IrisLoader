"use strict";

const FORMATS = Object.freeze({
    json: Object.freeze({ extensions: [".json"], mime: ["application/json", "text/json"] }),
    jsonl: Object.freeze({ extensions: [".jsonl", ".ndjson"], mime: ["application/x-ndjson", "application/jsonl"] }),
    csv: Object.freeze({ extensions: [".csv"], mime: ["text/csv"] }),
    tsv: Object.freeze({ extensions: [".tsv"], mime: ["text/tab-separated-values"] }),
    text: Object.freeze({ extensions: [".txt", ".text", ".md", ".log"], mime: ["text/plain", "text/markdown"] }),
    binary: Object.freeze({ extensions: [".bin", ".dat", ".blob", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".mp3", ".wav", ".ogg", ".mp4", ".webm", ".zip", ".gz", ".pdf"], mime: ["application/octet-stream", "application/zip", "application/gzip", "application/pdf", "image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml", "audio/mpeg", "audio/wav", "audio/ogg", "video/mp4", "video/webm"] })
});
const ALIASES = new Map();
for (const [name, descriptor] of Object.entries(FORMATS)) {
    ALIASES.set(name, name);
    for (const alias of [...descriptor.extensions, ...descriptor.mime]) ALIASES.set(alias.toLowerCase(), name);
}

class DataFormats {
    static names() { return Object.keys(FORMATS); }
    static resolve(value) {
        if (typeof value !== "string") return null;
        const normalized = value.trim().toLowerCase();
        return ALIASES.get(normalized) || ALIASES.get(normalized.split(";", 1)[0].trim()) || null;
    }
    static forPath(file) {
        const extension = require("node:path").extname(file).toLowerCase();
        for (const [name, descriptor] of Object.entries(FORMATS)) if (descriptor.extensions.includes(extension)) return name;
        return null;
    }
    static accepts(declared, format, name) {
        if (!Array.isArray(declared) || !declared.length) return true;
        const target = this.resolve(format);
        const aliases = new Set([String(format).toLowerCase(), String(name || "").toLowerCase(), require("node:path").extname(String(name || "")).toLowerCase()]);
        return declared.some(item => this.resolve(item) === target || aliases.has(item.toLowerCase()));
    }
    static encode(format, value) {
        switch (format) {
            case "json": {
                const encoded = JSON.stringify(value, null, 2);
                if (typeof encoded !== "string") throw new TypeError("JSON 数据不能序列化");
                return Buffer.from(encoded + "\n", "utf8");
            }
            case "jsonl": {
                if (!Array.isArray(value)) throw new TypeError("JSONL 数据必须为数组");
                const lines = value.map(item => {
                    const encoded = JSON.stringify(item);
                    if (typeof encoded !== "string") throw new TypeError("JSONL 记录不能序列化");
                    return encoded;
                });
                return Buffer.from(lines.join("\n") + (lines.length ? "\n" : ""), "utf8");
            }
            case "csv": return Buffer.from(this.encodeDelimited(value, ","), "utf8");
            case "tsv": return Buffer.from(this.encodeDelimited(value, "\t"), "utf8");
            case "text":
                if (typeof value !== "string") throw new TypeError("文本数据必须为字符串");
                return Buffer.from(value, "utf8");
            case "binary":
                if (!(value instanceof Uint8Array) && !Buffer.isBuffer(value)) throw new TypeError("二进制数据必须为 Uint8Array 或 Buffer");
                return Buffer.from(value);
            default: throw new TypeError("未知数据格式: " + format);
        }
    }
    static decodeUtf8(bytes) {
        try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
        catch (error) { throw new TypeError("文本文件不是有效的 UTF-8: " + error.message); }
    }
    static decode(format, bytes) {
        switch (format) {
            case "json": return JSON.parse(this.decodeUtf8(bytes).replace(/^\uFEFF/, ""));
            case "jsonl": {
                const text = this.decodeUtf8(bytes).replace(/^\uFEFF/, "");
                return text.split(/\r?\n/).filter(line => line.trim() !== "").map((line, index) => {
                    try { return JSON.parse(line); }
                    catch (error) { throw new Error("JSONL 第 " + (index + 1) + " 行无效: " + error.message); }
                });
            }
            case "csv": return this.decodeDelimited(this.decodeUtf8(bytes), ",");
            case "tsv": return this.decodeDelimited(this.decodeUtf8(bytes), "\t");
            case "text": return this.decodeUtf8(bytes).replace(/^\uFEFF/, "");
            case "binary": return new Uint8Array(bytes);
            default: throw new TypeError("未知数据格式: " + format);
        }
    }
    static encodeDelimited(value, delimiter) {
        if (!Array.isArray(value)) throw new TypeError("CSV/TSV 数据必须为记录数组");
        if (!value.length) return "";
        const headers = [];
        for (const record of value) {
            if (!record || typeof record !== "object" || Array.isArray(record)) throw new TypeError("CSV/TSV 每条记录必须为对象");
            for (const key of Object.keys(record)) if (!headers.includes(key)) headers.push(key);
        }
        if (headers.some(key => !key || /[\r\n\0]/.test(key))) throw new TypeError("CSV/TSV 列名不能为空或包含换行");
        const cell = input => {
            const text = input === null || input === undefined ? "" : String(input);
            return text.includes(delimiter) || /[\r\n"]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
        };
        return [headers, ...value.map(record => headers.map(key => record[key]))].map(row => row.map(cell).join(delimiter)).join("\r\n") + "\r\n";
    }
    static decodeDelimited(text, delimiter) {
        const input = text.replace(/^\uFEFF/, "");
        if (!input) return [];
        const rows = [];
        let row = [], cell = "", quoted = false;
        for (let index = 0; index < input.length; index++) {
            const character = input[index];
            if (quoted) {
                if (character === '"' && input[index + 1] === '"') { cell += '"'; index++; }
                else if (character === '"') quoted = false;
                else cell += character;
                continue;
            }
            if (character === '"' && cell === "") quoted = true;
            else if (character === delimiter) { row.push(cell); cell = ""; }
            else if (character === "\n" || character === "\r") {
                if (character === "\r" && input[index + 1] === "\n") index++;
                row.push(cell); rows.push(row); row = []; cell = "";
            } else cell += character;
        }
        if (quoted) throw new Error("CSV/TSV 存在未闭合引号");
        if (cell !== "" || row.length || !/[\r\n]$/.test(input)) { row.push(cell); rows.push(row); }
        if (!rows.length) return [];
        const headers = rows.shift();
        if (headers.some(header => !header) || new Set(headers).size !== headers.length) throw new Error("CSV/TSV 表头为空或重复");
        return rows.filter(record => !(record.length === 1 && record[0] === "")).map((record, index) => {
            if (record.length !== headers.length) throw new Error("CSV/TSV 第 " + (index + 2) + " 行列数与表头不一致");
            return Object.fromEntries(headers.map((header, column) => [header, record[column]]));
        });
    }
}

module.exports = { DataFormats, FORMATS };
