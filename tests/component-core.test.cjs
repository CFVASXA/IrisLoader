"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { ComponentRuntime } = require("../src/engines/component/ComponentRuntime.js");
const { ComponentGraph } = require("../src/engines/component/ComponentGraph.js");
const { ResourceScope } = require("../src/engines/component/ResourceScope.js");
const { EventBus } = require("../src/kernel/EventBus.js");
const component = (id, dependsOn = [], process = "main") => ({ id, process, entry: id + ".cjs", dependsOn, data: {} });
const plugin = (components, id = "sample") => ({ id, name: id, version: "1", components });
function fixture(classes) {
    const order = [], storage = new Map(), events = new EventBus();
    const runtime = new ComponentRuntime({ loadModule: (p, c) => classes[c.id], events, logger: { error() {} }, createStorage: (p,c) => ({ get: () => storage.get(p.id + ":" + c.id) || {}, set: value => storage.set(p.id + ":" + c.id, value) }) });
    return { order, storage, events, runtime };
}
test("components start in dependency order, share scoped services and stop in reverse", async () => {
    const order = [];
    const f = fixture({
        data: class { start(ctx) { order.push("data"); ctx.services.provide("count", 7); ctx.onDispose(() => order.push("clean-data")); } stop() { order.push("stop-data"); } },
        feature: class { start(ctx) { order.push("feature-" + ctx.services.use("count")); ctx.onDispose(() => order.push("clean-feature")); } stop() { order.push("stop-feature"); } }
    });
    const state = await f.runtime.load(plugin([component("feature", ["data"]), component("data")]));
    assert.equal(state.status, "active"); assert.deepEqual(order, ["data", "feature-7"]);
    await f.runtime.unload("sample");
    assert.deepEqual(order, ["data", "feature-7", "stop-feature", "clean-feature", "stop-data", "clean-data"]);
});
test("cycles, missing and cross-process dependencies block their transitive consumers", () => {
    const plan = ComponentGraph.plan([component("a", ["b"]), component("b", ["a"]), component("child", ["a"]), component("missing", ["none"]), component("cross", ["view"]), component("view", [], "renderer"), component("good")]);
    assert.deepEqual(plan.ordered.map(c => c.id), ["good"]); assert.equal(plan.issues.length, 5);
});
test("duplicate component IDs are not executed", () => {
    const plan = ComponentGraph.plan([component("a"), component("a"), component("child", ["a"]), component("good")]);
    assert.deepEqual(plan.ordered.map(c => c.id), ["good"]);
});
test("start failures run stop and scope cleanup, while independent components still start", async () => {
    const hits = [];
    const f = fixture({ bad: class { start(ctx) { ctx.onDispose(() => hits.push("cleanup")); throw Error("failed"); } stop() { hits.push("stop"); } }, dependent: class { start() { hits.push("wrong"); } }, good: class { start() { hits.push("good"); } } });
    const info = await f.runtime.load(plugin([component("bad"), component("dependent", ["bad"]), component("good")]));
    assert.deepEqual(hits, ["stop", "cleanup", "good"]); assert.equal(info.status, "degraded"); assert.equal(info.components.find(c => c.id === "dependent").status, "blocked");
});
test("plugin services, component data and subscriptions remain isolated and release on unload", async () => {
    const seen = [], f = fixture({ same: class { async start(ctx) { ctx.services.provide("identity", ctx.plugin.id); await ctx.storage.set({ owner: ctx.plugin.id }); ctx.events.on("ping", () => seen.push(ctx.services.use("identity"))); } } });
    await f.runtime.load(plugin([component("same")], "first")); await f.runtime.load(plugin([component("same")], "second"));
    assert.equal(f.storage.get("first:same").owner, "first"); f.events.emit("ping"); assert.deepEqual(seen, ["first", "second"]);
    await f.runtime.unload("first"); f.events.emit("ping"); assert.deepEqual(seen, ["first", "second", "second"]);
});
test("concurrent reload and unload serialize without leaking component instances", async () => {
    let active = 0, maximum = 0;
    const f = fixture({ one: class { async start() { active++; maximum = Math.max(maximum, active); await Promise.resolve(); } stop() { active--; } } });
    await Promise.all([f.runtime.load(plugin([component("one")])), f.runtime.load(plugin([component("one")])), f.runtime.unload("sample")]);
    assert.equal(active, 0); assert.equal(maximum, 1);
    await f.runtime.shutdown(); await assert.rejects(f.runtime.load(plugin([component("one")])), /closed/);
});
test("resource scope awaits async cleanup once and contains late disposer failures", async () => {
    const scope = new ResourceScope(), hits = [];
    const off = scope.add(async () => { hits.push("first"); }); scope.add(async () => { hits.push("last"); throw Error("cleanup-error"); });
    const errors = await scope.dispose(); await off(); await scope.dispose();
    assert.deepEqual(hits, ["last", "first"]); assert.equal(errors.length, 1);
    const late = scope.add(async () => { throw Error("late-error"); }); await late();
    assert.equal(scope.errors.length, 2);
});
