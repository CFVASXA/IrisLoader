"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DataFormats } = require("../src/engines/component/DataFormats.js");
const { ComponentFileStore, MAX_FILE_BYTES } = require("../src/engines/component/ComponentFileStore.js");
const { ComponentManifest, COMPONENT_TYPES } = require("../src/engines/component/ComponentManifest.js");
const { ComponentRuntime } = require("../src/engines/component/ComponentRuntime.js");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "iris-component-data-"));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
function fixture(id = "sample", processName = "main", formats = []) {
    const plugin = { id, name: id, version: "1", root };
    const component = { id: "files", process: processName, type: "data", entry: "files.cjs", data: {}, formats };
    return { plugin, component, store: new ComponentFileStore(path.join(root, "data")) };
}
test("format adapters round-trip JSON, JSONL, CSV, TSV, text and binary", () => {
    assert.deepEqual(DataFormats.decode("json", DataFormats.encode("json", { hello: "鸢载" })), { hello: "鸢载" });
    assert.deepEqual(DataFormats.decode("jsonl", DataFormats.encode("jsonl", [{ id: 1 }, { id: 2 }])), [{ id: 1 }, { id: 2 }]);
    const records = [{ name: "Alice", note: "hello, \"world\"" }, { name: "Bob", note: "two\nlines" }];
    assert.deepEqual(DataFormats.decode("csv", DataFormats.encode("csv", records)), records);
    assert.deepEqual(DataFormats.decode("tsv", DataFormats.encode("tsv", [{ value: "tab\tinside" }])), [{ value: "tab\tinside" }]);
    assert.equal(DataFormats.decode("text", DataFormats.encode("text", "鸢载")), "鸢载");
    assert.deepEqual([...DataFormats.decode("binary", DataFormats.encode("binary", Uint8Array.from([0, 1, 255])))], [0, 1, 255]);
    assert.equal(DataFormats.resolve("application/json; charset=utf-8"), "json");
});
test("per-component files stay isolated and support CRUD under a private namespace", async () => {
    const first = fixture("first", "main", ["json", ".csv"]), second = fixture("second", "main", ["json"]);
    const api = first.store.api(first.plugin, first.component);
    await api.write("records.json", [{ id: 1 }]);
    await api.write("table.csv", [{ name: "鸢载" }]);
    assert.deepEqual(await api.read("records.json"), [{ id: 1 }]);
    assert.deepEqual(await api.read("table.csv"), [{ name: "鸢载" }]);
    assert.deepEqual((await api.list()).map(item => item.name), ["records.json", "table.csv"]);
    assert.deepEqual(await second.store.api(second.plugin, second.component).list(), []);
    assert.equal(await api.remove("records.json"), true);
    assert.equal(await api.remove("records.json"), false);
});
test("path traversal, undeclared codecs, malformed CSV and oversized data are rejected", async () => {
    const f = fixture("guard", "main", ["json"]), api = f.store.api(f.plugin, f.component);
    await assert.rejects(api.read("../outside.json"), /无效目录段/);
    await assert.rejects(api.write("data.json", "<x/>", { format: "xml" }), /编解码器/);
    await assert.rejects(api.write("records.csv", [{ id: 1 }]), /未声明/);
    fs.mkdirSync(f.store.namespace(f.plugin, f.component), { recursive: true });
    fs.mkdirSync(path.join(f.store.namespace(f.plugin, f.component), "sub"), { recursive: true });
    await assert.rejects(f.store.api(f.plugin, { ...f.component, formats: ["json"] }).read("sub/../outside.json"), /无效目录段/);
    assert.throws(() => DataFormats.decode("csv", Buffer.from('a,b\n1,"open')), /未闭合/);
    const limited = new ComponentFileStore(path.join(root, "limited"), { maxFileBytes: 8 });
    await assert.rejects(limited.api(f.plugin, { ...f.component, formats: [] }).write("large.txt", "123456789"), /上限/);
    assert.equal(MAX_FILE_BYTES, 16 * 1024 * 1024);
});
test("concurrent writes to the same component file serialize and leave one complete payload", async () => {
    const f = fixture("parallel", "main", ["json"]), api = f.store.api(f.plugin, f.component);
    const records = Array.from({ length: 16 }, (_, index) => ({ index, payload: "x".repeat(2048) }));
    await Promise.all(records.map(record => api.write("parallel.json", record)));
    const stored = await api.read("parallel.json");
    assert.equal(records.some(record => JSON.stringify(record) === JSON.stringify(stored)), true);
    assert.deepEqual((await api.list()).map(item => item.name), ["parallel.json"]);
});
test("renamed regular files remain contained and are accessed as their actual target", async () => {
    const f = fixture("rename-race", "main", ["json"]), api = f.store.api(f.plugin, f.component);
    const directory = f.store.namespace(f.plugin, f.component);
    fs.mkdirSync(directory, { recursive: true });
    const original = path.join(directory, "original.json"), renamed = path.join(directory, "renamed.json");
    fs.writeFileSync(original, JSON.stringify({ safe: true }));
    await fs.promises.rename(original, renamed);
    assert.deepEqual(await api.read("renamed.json"), { safe: true });
    assert.deepEqual((await api.list()).map(item => item.name), ["renamed.json"]);
    assert.equal(await api.remove("renamed.json"), true);
});

test("component file listing rejects more than the documented entry limit", async () => {
    const f = fixture("list-limit"), api = f.store.api(f.plugin, f.component);
    const directory = f.store.namespace(f.plugin, f.component);
    fs.mkdirSync(directory, { recursive: true });
    for (let index = 0; index < 1001; index++) fs.writeFileSync(path.join(directory, `entry-${index}.dat`), "x");
    await assert.rejects(api.list(), /条目超过限制 1000/);
});

test("malformed UTF-8 is rejected instead of silently replaced", async () => {
    const f = fixture("utf8", "main", ["text"]), api = f.store.api(f.plugin, f.component);
    const directory = f.store.namespace(f.plugin, f.component);
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, "broken.txt"), Buffer.from([0xc3, 0x28]));
    await assert.rejects(api.read("broken.txt"), /有效的 UTF-8/);
});
test("symbolic links in component paths are rejected by list and remove", async t => {
    const f = fixture("symlink", "main", ["json"]), api = f.store.api(f.plugin, f.component);
    const directory = f.store.namespace(f.plugin, f.component);
    fs.mkdirSync(directory, { recursive: true });
    const outside = path.join(root, "outside-target.json");
    const outsideValue = JSON.stringify({ preserved: true });
    fs.writeFileSync(outside, outsideValue);
    const link = path.join(directory, "linked.json");
    try { await fs.promises.symlink(outside, link, "file"); }
    catch (error) { if (["EPERM", "EACCES", "ENOTSUP"].includes(error.code)) return t.skip("symbolic links are unavailable on this host"); throw error; }
    await assert.rejects(api.remove("linked.json"), /符号链接/);
    await assert.rejects(api.read("linked.json"), /符号链接/);
    await assert.rejects(api.write("linked.json", { overwritten: true }), /符号链接/);
    assert.deepEqual(await api.list(), []);
    assert.equal(fs.readFileSync(outside, "utf8"), outsideValue);
});
test("manifest accepts optional component taxonomy and validates formats while preserving old manifests", () => {
    const entry = path.join(root, "entry.cjs"); fs.writeFileSync(entry, "module.exports = class {};");
    const original = { schemaVersion: 1, apiVersion: 1, id: "manifest-test", name: "Test", version: "1", components: [{ id: "old", process: "main", entry: "entry.cjs" }] };
    const normalized = ComponentManifest.validate(original, root);
    assert.equal(normalized.components[0].type, "service");
    assert.deepEqual(normalized.components[0].formats, undefined);
    assert.equal(COMPONENT_TYPES.length >= 30, true);
    assert.throws(() => ComponentManifest.validate({ ...original, components: [{ ...original.components[0], type: "unknown" }] }, root), /type/);
    assert.throws(() => ComponentManifest.validate({ ...original, components: [{ ...original.components[0], formats: ["bad format"] }] }, root), /formats/);
    const declaredExternal = ComponentManifest.validate({ ...original, components: [{ ...original.components[0], formats: ["image/custom"] }] }, root);
    assert.deepEqual(declaredExternal.components[0].formats, ["image/custom"]);
    const next = ComponentManifest.validate({ ...original, components: [{ ...original.components[0], type: "import", formats: ["json", ".csv", "application/json; charset=utf-8"] }] }, root);
    assert.equal(next.components[0].type, "import"); assert.equal(next.components[0].formats.length, 3);
});
test("runtime exposes immutable role metadata and the component file API", async () => {
    let captured;
    const runtime = new ComponentRuntime({ process: "main", loadModule: async () => class { start(context) { captured = context; } }, createFiles: () => Object.freeze({ read() {}, write() {}, list() {}, remove() {} }), logger: { error() {} } });
    await runtime.load({ id: "runtime-test", name: "Test", version: "1", components: [{ id: "worker", process: "main", type: "transformer", formats: ["json", ".csv"], entry: "worker.cjs", data: {} }] });
    assert.equal(captured.component.type, "transformer"); assert.deepEqual(captured.component.formats, ["json", ".csv"]);
    assert.equal(typeof captured.files.read, "function");
    assert.equal(runtime.info()["runtime-test"].components[0].type, "transformer");
    await runtime.shutdown();
});
