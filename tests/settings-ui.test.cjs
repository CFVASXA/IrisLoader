"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { loaderRoot } = require("./helpers.cjs");

function element() {
    const classes = new Set(), listeners = new Map();
    return {
        children: [], style: {}, dataset: {}, childNodes: [], textContent: "", active: false,
        classList: {
            add: (...names) => names.forEach(name => classes.add(name)),
            remove: (...names) => names.forEach(name => classes.delete(name)),
            contains: name => classes.has(name),
            toggle(name, force) {
                const enabled = force === undefined ? !classes.has(name) : !!force;
                if (enabled) classes.add(name); else classes.delete(name);
                return enabled;
            }
        },
        listeners,
        addEventListener(name, fn) {
            if (!listeners.has(name)) listeners.set(name, []);
            listeners.get(name).push(fn);
        },
        fire(name, event = {}) {
            return Promise.all((listeners.get(name) || []).map(fn => fn({ target: this, currentTarget: this, ...event })));
        },
        setActive(value) { this.active = !!value; },
        getActive() { return this.active; },
        setTitle(value) { this.title = value; },
        setValue(value) { this.value = value; },
        setAttribute(name, value) { if (name === "data-slug") this.dataset.slug = value; },
        append(...children) {
            for (const child of children) { if (child && typeof child === "object") child.parentElement = this; this.children.push(child); }
        },
        closest() { return this; },
        querySelector() { return null; }
    };
}
function panelFixture(config = {}) {
    const settings = { enable_plugins: true, disabled_plugins: [], deleting_plugins: {}, ...config };
    const fields = Object.fromEntries([".icon", ".name", ".description", ".version", ".authors", ".repo", ".manager", ".manager-modal"].map(name => [name, element()]));
    const controls = Object.fromEntries([".switch", ".data", ".self"].map(name => [name, element()]));
    fields[".manager-modal"].querySelector = name => controls[name];
    const item = element(); item.querySelector = name => fields[name];
    const sections = Object.fromEntries(["extension", "theme", "framework"].map(name => [name, element()]));
    const totalSwitch = element(), install = element(), installFolder = element();
    const selectors = {
        "#plugin-item": { content: {} }, ".plugins .plugin .install setting-button": install,
        ".plugins .plugin .install-folder setting-button": installFolder,
        ".plugins .plugin .loader setting-switch": totalSwitch,
        ...Object.fromEntries(Object.entries(sections).map(([name, section]) => [`.plugins .${name}`, section]))
    };
    const calls = [];
    const LiteLoader = {
        plugins: { demo: { manifest: { slug: "demo", name: "Demo", type: "extension", version: "1" }, path: { plugin: "C:/plugins/demo" } } },
        api: {
            config: { get: async () => settings, set: () => true },
            plugin: {
                disable(slug, disabled) { calls.push({ operation: "disable", slug, disabled }); return true; },
                delete(slug, flags, now) { calls.push({ operation: "delete", slug, flags, now }); return { ok: true }; }
            }
        }
    };
    const source = fs.readFileSync(path.join(loaderRoot, "src/renderer/settings/renderer.js"), "utf8")
        .replace(/^import .*\r?\n/gm, "").replace(/\bexport (?=(?:async )?function)/g, "");
    const context = vm.createContext({ LiteLoader, default_config: {}, document: { createElement: element, importNode: () => ({ querySelector: () => item }) }, console });
    vm.runInContext(source, context);
    return { initialize: () => context.initPluginList({ querySelector: name => selectors[name] }), item, controls, calls };
}

test("turning an enabled plugin off sends disabled=true and marks the item disabled", async () => {
    const f = panelFixture(); await f.initialize();
    await f.controls[".switch"].fire("click");
    assert.equal(f.controls[".switch"].getActive(), false);
    assert.equal(f.calls[0].disabled, true);
    assert.equal(f.item.classList.contains("disabled"), true);
});

test("turning a disabled plugin on sends disabled=false and clears its disabled state", async () => {
    const f = panelFixture({ disabled_plugins: ["demo"] }); await f.initialize();
    await f.controls[".switch"].fire("click");
    assert.equal(f.controls[".switch"].getActive(), true);
    assert.equal(f.calls[0].disabled, false);
    assert.equal(f.item.classList.contains("disabled"), false);
});

test("a data-only queued deletion leaves the plugin removal checkbox clear", async () => {
    const f = panelFixture({ deleting_plugins: { demo: { self: false, data: true } } }); await f.initialize();
    assert.equal(f.controls[".data"].getActive(), true);
    assert.equal(f.controls[".self"].getActive(), false);
    assert.equal(f.item.classList.contains("deleted"), true);
});

test("clearing one queued deletion option retains the other option and its pending marker", async () => {
    const f = panelFixture({ deleting_plugins: { demo: { self: true, data: true } } }); await f.initialize();
    await f.controls[".data"].fire("click");
    assert.deepEqual(Array.from(f.calls[0].flags), [true, false]);
    assert.equal(f.item.classList.contains("deleted"), true);
    await f.controls[".self"].fire("click");
    assert.deepEqual(Array.from(f.calls[1].flags), [false, false]);
    assert.equal(f.item.classList.contains("deleted"), false);
});

function settingsFixture(missing) {
    const navHost = element(), content = element(), viewport = element(), title = element(), head = element();
    const nav = () => {
        const item = element(), icon = element(), name = element();
        item.querySelector = selector => selector === ".q-icon" ? icon : selector === ".name" ? name : null;
        item.cloneNode = nav;
        return item;
    };
    const template = nav();
    const selectors = {
        ".setting-tab": navHost, ".setting-main .setting-main__content": content,
        ".setting-main .q-scroll-view": viewport, ".setting-main .setting-title": title,
        ".setting-tab .nav-item": template
    };
    const absent = selectors[missing]; selectors[missing] = null;
    const created = [], intervals = [], fetched = [];
    const document = {
        head, createElement: () => { const node = element(); created.push(node); return node; },
        querySelector: selector => selectors[selector] || null,
        querySelectorAll: () => [], createTextNode: text => ({ textContent: text })
    };
    const source = fs.readFileSync(path.join(loaderRoot, "src/renderer/triggers/selector/setting.js"), "utf8")
        .replace(/^import .*\r?\n/gm, "").replace("export default", "globalThis.settingTrigger =").replace("export function", "function");
    const context = vm.createContext({
        document, LiteLoader: { path: { root: "C:/host" } }, Runtime: { triggerHooks() {} },
        initView() {}, appropriateIcon: async () => "<svg/>", fetch: async url => { fetched.push(url); return { text: async () => "panel" }; },
        setInterval: fn => { intervals.push(fn); return intervals.length; }, console
    });
    vm.runInContext(source, context);
    return { trigger: context.settingTrigger, navHost, content, viewport, head, intervals, fetched, created, ready: () => { selectors[missing] = absent; } };
}
for (const missing of [".setting-main .q-scroll-view", ".setting-main .setting-main__content", ".setting-tab .nav-item"]) {
    test(`settings waits for ${missing} without partially installing its panel`, async () => {
        const f = settingsFixture(missing);
        assert.equal(f.trigger.action(), false);
        assert.equal(f.navHost.children.length, 0);
        assert.equal(f.intervals.length, 0);
        assert.equal(f.head.children.length, 0);
        f.ready(); assert.notEqual(f.trigger.action(), false);
        assert.equal(f.navHost.children.length, 1);
        assert.equal(f.head.children.length, 1);
        assert.equal(f.fetched.length, 1);
        const customNav = f.navHost.children[0].children[0];
        await f.navHost.fire("click", { target: customNav });
        assert.equal(f.viewport.style.display, "none");
    });
}

test("a deferred settings action keeps its observer until the DOM is ready", () => {
    let ready = false, attempts = 0;
    const observers = [];
    class Observer {
        constructor(callback) { this.callback = callback; observers.push(this); }
        observe() {}
        disconnect() { this.disconnected = true; }
    }
    const source = fs.readFileSync(path.join(loaderRoot, "src/renderer/triggers/renderer.js"), "utf8").replace(/^import .*\r?\n/gm, "");
    vm.runInNewContext(source, {
        setting: { hash: "#/setting", selector: ".setting-tab .nav-bar", action() { attempts++; return ready; } },
        document: { querySelector: () => ({}) }, location: { hash: "#/setting" }, MutationObserver: Observer,
        window: { addEventListener() {}, removeEventListener() {} }, setInterval: () => 1, clearInterval() {}, console
    });
    assert.equal(observers.length, 1);
    ready = true; observers[0].callback();
    assert.equal(attempts, 2); assert.equal(observers[0].disconnected, true);
});
