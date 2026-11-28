"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), os = require("node:os"), { pathToFileURL } = require("node:url");
const { ComponentEngine } = require("../src/engines/component/ComponentEngine.js");
const { ComponentManifest } = require("../src/engines/component/ComponentManifest.js");
const { ComponentStateStore } = require("../src/engines/component/ComponentStateStore.js");
const { ComponentRenderer } = require("../src/renderer/ComponentRenderer.js");
const { PluginPackages } = require("../src/kernel/PluginPackages.js");
const { PluginRouter } = require("../src/kernel/PluginRouter.js");
const { hostFixture, loaderRoot } = require("./helpers.cjs");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "iris-engine-test-"));
process.on("exit", () => fs.rmSync(root, { recursive: true, force: true }));
function fixture(id = "sample") {
    const dir = fs.mkdtempSync(path.join(root, "host-")), plugin = path.join(dir, "plugins", id);
    fs.mkdirSync(plugin, { recursive: true });
    const host = { PATHS: { plugins: path.join(dir, "plugins"), data: path.join(dir, "data") }, log() {}, loaderConfig: () => ({ enable_plugins: true, safe_mode: false }) };
    const manifest = { schemaVersion: 1, apiVersion: 1, id, name: id, version: "1", components: [{ id: "data", process: "main", entry: "data.cjs", data: { count: 0 } }] };
    const save = () => fs.writeFileSync(path.join(plugin, "iris.plugin.json"), JSON.stringify(manifest)); save();
    fs.writeFileSync(path.join(plugin, "data.cjs"), 'module.exports=class {async start(c){const d=await c.storage.get();await c.storage.set({count:d.count+1});}};');
    return { dir, plugin, host, manifest, save, engine: new ComponentEngine(host) };
}
test("new plugins are discovered separately and disabled components cleanly re-enable", async () => {
    const f = fixture(); await f.engine.refresh();
    assert.equal(f.engine.info().plugins.sample.status, "active");
    assert.equal(f.engine.storage.forComponent("sample", f.manifest.components[0]).get().count, 1);
    await f.engine.setEnabled("sample", false); assert.equal(f.engine.info().plugins.sample.status, "disabled");
    assert.equal(f.engine.rendererPlan().plugins.length, 0);
    await f.engine.setEnabled("sample", true); assert.equal(f.engine.storage.forComponent("sample", f.manifest.components[0]).get().count, 2);
    await f.engine.shutdown();
});
test("closed component engine rejects enable changes without touching preferences",async()=>{
    const f=fixture();await f.engine.refresh();await f.engine.shutdown();
    let writes=0;f.engine.storage.setEnabled=()=>{writes++;};
    await assert.rejects(f.engine.setEnabled("sample",false),/关闭/);assert.equal(writes,0);
});

test("unchanged refresh does not reinitialize main components", async () => {
    const f = fixture(); await f.engine.refresh(); await f.engine.refresh();
    assert.equal(f.engine.storage.forComponent("sample", f.manifest.components[0]).get().count, 1); await f.engine.shutdown();
});
test("main component code updates create a fresh instance and preserve its data", async () => {
    const f = fixture(); await f.engine.refresh();
    fs.writeFileSync(path.join(f.plugin, "data.cjs"), 'module.exports=class {async start(c){const d=await c.storage.get();await c.storage.set({count:d.count+10});}};');
    await f.engine.refresh(); assert.equal(f.engine.storage.forComponent("sample", f.manifest.components[0]).get().count, 11); await f.engine.shutdown();
});
test("legacy and component plugins with the same ID keep data and enable state isolated", async () => {
    const f = hostFixture();
    const folder = path.join(f.root, "plugins", "modern"); fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "iris.plugin.json"), JSON.stringify({ schemaVersion: 1, apiVersion: 1, id: "same", name: "Modern", version: "1", components: [{ id: "main", process: "main", entry: "main.cjs" }] }));
    fs.writeFileSync(path.join(folder, "main.cjs"), 'module.exports=class {async start(c){await c.storage.set({modern:true});}}');
    const legacy = path.join(f.root, "plugins", "same"); fs.mkdirSync(legacy, { recursive: true });
    fs.writeFileSync(path.join(legacy, "manifest.json"), JSON.stringify({ manifest_version: 4, type: "extension", slug: "same", name: "Legacy", version: "1" }));
    f.host.setConfig("same", { legacy: true });
    const engine = new ComponentEngine(f.host); await engine.refresh();
    assert.deepEqual(Object.keys(f.host.loadPlugins()), ["same"]);
    await engine.setEnabled("same", false);
    assert.equal(f.host.loadPlugins().same.disabled, false); assert.equal(f.host.getConfig("same").legacy, true);
    assert.deepEqual(engine.storage.forComponent("same", { id: "main", process: "main" }).get(), { modern: true }); await engine.shutdown();
});
test("dual manifests, invalid paths and duplicate component IDs do not execute", async () => {
    const f = fixture(); fs.writeFileSync(path.join(f.plugin, "manifest.json"), "{}");
    assert.throws(() => PluginRouter.classify(f.plugin), /两种|旧版/); await f.engine.refresh();
    assert.equal(f.engine.info().issues.length, 1); assert.equal(Object.keys(f.engine.info().plugins).length, 0);
    assert.throws(() => ComponentManifest.validate({ ...f.manifest, components: [{ ...f.manifest.components[0], entry: "../other.cjs" }] }, f.plugin), /目录外/);
});
test("corrupt component data is reported and retained without replacing its bytes", async () => {
    const f = fixture(); const file = path.join(f.host.PATHS.data, ".irisloader/components/sample/main/data.json");
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, '{"keep":');
    await f.engine.refresh(); assert.equal(f.engine.info().plugins.sample.status, "degraded"); assert.equal(fs.readFileSync(file, "utf8"), '{"keep":'); await f.engine.shutdown();
});
test("native ESM modules request restart on changes rather than pretending to reload", async () => {
    const f = fixture(); f.manifest.components[0].entry = "data.mjs"; f.save();
    fs.writeFileSync(path.join(f.plugin, "data.mjs"), "export default class { start() {} }");
    await f.engine.refresh(); fs.writeFileSync(path.join(f.plugin, "data.mjs"), "export default class { start() { return 1; } }");
    await f.engine.refresh(); assert.equal(f.engine.info().plugins.sample.restartRequired, true); await f.engine.shutdown();
});
test("renderer dependencies, scoped cleanup and per-process storage work without old loader emulation", async () => {
    const order = [], stored = new Map();
    const view = new ComponentRenderer({ bridge: { componentState(id,c,op,value) { if (op === "set") stored.set(id+":"+c,value); return op === "get" ? stored.get(id+":"+c) || {} : true; } }, logger: { error() {} }, importModule: async url => ({ default: url === "first" ? class { start(c) { c.services.provide("text", "ready"); c.onDispose(() => order.push("first-clean")); } } : class { async start(c) { order.push(c.services.use("text")); await c.storage.set({ seen: true }); c.onDispose(() => order.push("second-clean")); } } }) });
    await view.refresh({ generation: 1, plugins: [{ id: "view", name: "View", version: "1", components: [{ id: "second", process: "renderer", entry: "second.mjs", url: "second", dependsOn: ["first"] }, { id: "first", process: "renderer", entry: "first.mjs", url: "first", dependsOn: [] }] }] });
    assert.deepEqual(order, ["ready"]); assert.equal(stored.get("view:second").seen, true);
    await view.refresh({ generation: 2, plugins: [] }); assert.deepEqual(order, ["ready", "second-clean", "first-clean"]); await view.shutdown();
});
test("package routing installs both examples and preserves the old format", async () => {
    const f = hostFixture(); const packages = new PluginPackages(f.host);
    const legacy = packages.install(path.join(loaderRoot, "examples/legacy/hello"));
    const modern = packages.install(path.join(loaderRoot, "examples/component/welcome"));
    assert.equal(legacy.ok, true); assert.equal(modern.engine, "component");
    assert.ok(f.host.loadPlugins()["legacy-hello"]); assert.equal(f.host.loadPlugins()["iris-welcome"], undefined);
    const engine = new ComponentEngine(f.host); await engine.refresh();
    assert.equal(engine.info().plugins["iris-welcome"].status, "active"); assert.equal(engine.rendererPlan().plugins[0].components.filter(c=>c.process==="renderer").length, 1); await engine.shutdown();
});
test("legacy master switch does not disable the independent component engine", async () => {
    const f = fixture(); f.host.loaderConfig = () => ({enable_plugins:false,safe_mode:false});
    await f.engine.refresh(); assert.equal(f.engine.info().plugins.sample.status, "active"); await f.engine.shutdown();
});
test("normal quit waits for asynchronous disposal and handles repeated quit requests once", async () => {
    const { EventEmitter } = require("node:events");
    const { RuntimeShutdown } = require("../src/kernel/RuntimeShutdown.js");
    const app = new EventEmitter(); let release, calls = 0, quits = 0, prevented = 0;
    app.quit = () => { quits++; app.emit("before-quit", {preventDefault(){ prevented++; }}); };
    const shutdown = new RuntimeShutdown(app, async () => { calls++; await new Promise(resolve => { release = resolve; }); });
    app.emit("before-quit", {preventDefault(){ prevented++; }}); app.emit("before-quit", {preventDefault(){ prevented++; }});
    await Promise.resolve(); assert.equal(calls, 1); assert.equal(quits, 0);
    release(); await shutdown.job; assert.equal(quits, 1); assert.equal(prevented, 2); shutdown.dispose();
});
test("renderer state is frame-scoped, generation-checked and discarded on window close", async () => {
    const f = fixture(); f.manifest.components.push({id:"view",process:"renderer",entry:"view.mjs"}); f.save();
    fs.writeFileSync(path.join(f.plugin,"view.mjs"), "export default class {start(){}}"); await f.engine.refresh();
    const generation = f.engine.generation;
    assert.equal(f.engine.info().plugins.sample.components.find(c=>c.id==="view").status,"awaiting-renderer");
    const report = {generation,plugins:{sample:{components:[{id:"view",process:"renderer",status:"active"}]}}};
    assert.equal(f.engine.reportRenderer("window:1",report),true);
    assert.equal(f.engine.reportRenderer("window:2",{...report,generation:generation-1}),false);
    assert.equal(f.engine.info().plugins.sample.components.find(c=>c.id==="view").status,"active");
    f.engine.removeRenderer("window:1"); assert.equal(f.engine.info().plugins.sample.components.find(c=>c.id==="view").status,"awaiting-renderer"); await f.engine.shutdown();
});
test("renderer failure can retry the same plan once its temporary dependency is available", async () => {
    let ready=false, started=0;
    const renderer=new ComponentRenderer({bridge:{},logger:{error(){}},importModule:async()=>{if(!ready)throw Error("temporarily unavailable");return {default:class {start(){started++;}}};}});
    const plan={generation:1,plugins:[{id:"retry",name:"Retry",version:"1",components:[{id:"view",entry:"view.mjs",process:"renderer",url:"view",dependsOn:[]}]}]};
    assert.equal((await renderer.refresh(plan)).retry.status,"degraded");ready=true;
    assert.equal((await renderer.refresh(plan)).retry.status,"active");assert.equal(started,1);await renderer.shutdown();
});
test("renderer refresh keeps unchanged instances and ignores stale plans after disable", async () => {
    const events = [];
    const renderer = new ComponentRenderer({ bridge: {}, importModule: async url => ({ default: class {
        start() { events.push(`start:${url}`); }
        stop() { events.push(`stop:${url}`); }
    } }) });
    const plugin = (id, revision, generation) => ({ id, name: id, version: "1", revision, components: [
        { id: "view", process: "renderer", entry: "view.mjs", url: `${id}/${generation}`, dependsOn: [] }
    ] });
    const initial = { generation: 1, plugins: [plugin("first", "a", 1), plugin("second", "b", 1)] };
    await renderer.refresh(initial);
    await renderer.refresh({ generation: 2, plugins: [plugin("first", "a", 2), plugin("second", "c", 2)] });
    assert.deepEqual(events, ["start:first/1", "start:second/1", "stop:second/1", "start:second/2"]);
    await renderer.refresh({ generation: 3, plugins: [plugin("second", "c", 3)] });
    const afterStale = await renderer.refresh(initial);
    assert.deepEqual(Object.keys(afterStale), ["second"]);
    assert.equal(events.at(-1), "stop:first/1");
    await renderer.shutdown();
});

test("main renderer plans keep a plugin revision until its files change", async () => {
    const f = fixture();
    f.manifest.components.push({ id: "view", process: "renderer", entry: "view.mjs" });
    f.save();
    const entry = path.join(f.plugin, "view.mjs");
    fs.writeFileSync(entry, "export default class {start(){}}");
    try {
        await f.engine.refresh();
        const first = f.engine.rendererPlan();
        assert.match(first.plugins[0].revision, /^[a-f0-9]{64}$/);
        await f.engine.refresh();
        const unchanged = f.engine.rendererPlan();
        assert.ok(unchanged.generation > first.generation);
        assert.equal(unchanged.plugins[0].revision, first.plugins[0].revision);
        fs.writeFileSync(entry, "export default class {start(){return 1;}}");
        await f.engine.refresh();
        assert.notEqual(f.engine.rendererPlan().plugins[0].revision, first.plugins[0].revision);
    } finally { await f.engine.shutdown(); }
});

test("component namespace junctions cannot redirect data writes outside the profile", () => {
    const f = fixture(); const outside=fs.mkdtempSync(path.join(root,"outside-"));fs.mkdirSync(f.host.PATHS.data,{recursive:true});
    fs.symlinkSync(outside,path.join(f.host.PATHS.data,".irisloader"),process.platform==="win32"?"junction":"dir");
    const storage=new ComponentStateStore(f.host.PATHS.data).forComponent("sample",f.manifest.components[0]);
    assert.throws(()=>storage.set({data:true}),/拒绝/);assert.deepEqual(fs.readdirSync(outside),[]);
});
test("the shipped renderer example loads as native ESM and removes its DOM on stop", async () => {
    const example = path.join(loaderRoot, "examples/component/welcome"); const manifest = ComponentManifest.read(example);
    const appended = [], removed = []; const previous = global.document;
    global.document = { createElement: () => ({ style: {}, remove() { removed.push(this); } }), body: { append: node => appended.push(node) } };
    try {
        const renderer = new ComponentRenderer({ bridge: { componentState: async () => ({ visible: true }) }, importModule: url => import(url) });
        await renderer.refresh({ generation: 1, plugins: [{ ...manifest, components: manifest.components.map(c => ({ ...c, url: pathToFileURL(path.join(example,c.entry)).href })) }] });
        assert.equal(appended.length, 1); assert.equal(renderer.info()[manifest.id].status, "active"); await renderer.shutdown(); assert.equal(removed.length, 1);
    } finally { global.document = previous; }
});
