"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { hostFixture } = require("./helpers.cjs");

function fixture(directory = "demo") {
    const f = hostFixture();
    const slug = "demo";
    const dest = path.join(f.root, "plugins", directory);
    const source = path.join(f.root, "incoming");
    const manifest = { manifest_version: 4, type: "extension", slug, name: "Demo", version: "1.0.0", injects: { main: "main.js" } };
    for (const dir of [dest, source]) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dest, "manifest.json"), JSON.stringify(manifest));
    fs.writeFileSync(path.join(dest, "main.js"), "old version");
    fs.writeFileSync(path.join(source, "manifest.json"), JSON.stringify({ ...manifest, version: "2.0.0" }));
    fs.writeFileSync(path.join(source, "main.js"), "new version");
    return { ...f, slug, dest, source, manifest };
}

for (const field of ["manifest_version", "type", "name", "version"]) {
    test(`an incoming manifest missing ${field} cannot replace a working plugin`, () => {
        const f = fixture();
        const invalid = { ...f.manifest };
        delete invalid[field];
        fs.writeFileSync(path.join(f.source, "manifest.json"), JSON.stringify(invalid));
        const result = f.host.installPlugin(f.source);
        assert.equal(result.ok, false);
        assert.equal(fs.readFileSync(path.join(f.dest, "main.js"), "utf8"), "old version");
        assert.equal(f.host.loadPlugins().demo.manifest.version, "1.0.0");
    });
}

for (const injects of [{ main: 7 }, { renderer: "../outside.js" }]) {
    test(`invalid incoming entry ${JSON.stringify(injects)} preserves the installed version`, () => {
        const f = fixture();
        fs.writeFileSync(path.join(f.source, "manifest.json"), JSON.stringify({ ...f.manifest, injects }));
        assert.equal(f.host.installPlugin(f.source).ok, false);
        assert.equal(fs.readFileSync(path.join(f.dest, "main.js"), "utf8"), "old version");
        assert.ok(f.host.loadPlugins().demo);
    });
}

test("uninstall finds a plugin by manifest slug when its folder has another name", () => {
    const f = fixture("release-folder");
    f.host.saveLoaderConfig({ disabled_plugins: [f.slug] });
    const result = f.host.uninstallPlugin(f.slug, { mode: "plugin" });
    assert.equal(result.ok, true);
    assert.notEqual(result.dirs.plugin, "not-found");
    assert.equal(fs.existsSync(f.dest), false);
    assert.equal(Object.keys(f.host.loadPlugins()).length, 0);
});

test("updating a differently named plugin directory does not leave two copies", () => {
    const f = fixture("release-folder");
    const result = f.host.installPlugin(f.source);
    assert.equal(result.ok, true);
    assert.equal(result.replaced, true);
    assert.equal(fs.existsSync(f.dest), false);
    const installed = f.host.loadPlugins();
    assert.deepEqual(Object.keys(installed), ["demo"]);
    assert.equal(installed.demo.manifest.version, "2.0.0");
});

test("failed replacement restores the original noncanonical directory", () => {
    const f = fixture("release-folder");
    const original = fs.renameSync;
    let result;
    try {
        fs.renameSync = (from, to) => {
            if (path.basename(to) === f.slug && String(from).includes(".installing-")) throw new Error("activation blocked");
            return original(from, to);
        };
        result = f.host.installPlugin(f.source);
    } finally { fs.renameSync = original; }
    assert.equal(result.ok, false);
    assert.equal(result.restored, true);
    assert.equal(fs.readFileSync(path.join(f.dest, "main.js"), "utf8"), "old version");
    assert.equal(fs.existsSync(path.join(f.root, "plugins", f.slug)), false);
});

test("ambiguous duplicate plugin IDs are not silently deleted or replaced", () => {
    const f = fixture("release-folder");
    const duplicate = path.join(f.root, "plugins", "another-copy");
    fs.cpSync(f.dest, duplicate, { recursive: true });
    assert.equal(f.host.uninstallPlugin(f.slug, { mode: "plugin" }).ok, false);
    assert.equal(f.host.installPlugin(f.source).ok, false);
    assert.equal(fs.readFileSync(path.join(f.dest, "main.js"), "utf8"), "old version");
    assert.equal(fs.readFileSync(path.join(duplicate, "main.js"), "utf8"), "old version");
});

test("a directory owned by another manifest cannot be removed through a name collision", () => {
    const f = fixture();
    fs.writeFileSync(path.join(f.dest, "manifest.json"), JSON.stringify({ ...f.manifest, slug: "different-plugin" }));
    assert.equal(f.host.uninstallPlugin(f.slug, { mode: "plugin" }).ok, false);
    assert.equal(f.host.installPlugin(f.source).ok, false);
    assert.equal(fs.readFileSync(path.join(f.dest, "main.js"), "utf8"), "old version");
});

test("data deletion through an internal junction never removes unrelated profiles", () => {
    const f = fixture();
    const dataRoot = path.join(f.root, "data");
    const keep = path.join(dataRoot, "unrelated", "config.json");
    f.host.writeJson(keep, { preserve: true });
    fs.symlinkSync(dataRoot, path.join(dataRoot, f.slug), process.platform === "win32" ? "junction" : "dir");
    f.host.uninstallPlugin(f.slug, { mode: "data" });
    assert.equal(fs.existsSync(keep), true);
    assert.deepEqual(JSON.parse(fs.readFileSync(keep, "utf8")), { preserve: true });
    assert.equal(fs.existsSync(f.dest), true);
});

test("queued deletion rejects malformed existing JSON without overwriting its bytes", () => {
    const f = fixture();
    const file = path.join(f.root, "data", "LiteLoader", "config.json");
    const original = Buffer.from('\uFEFF{ "disabled_plugins": ["demo"], "custom": "keep",');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, original);
    for (const mode of ["plugin", "none"]) {
        const result = f.host.uninstallPlugin(f.slug, { mode, now: false });
        assert.equal(result.ok, false);
        assert.deepEqual(fs.readFileSync(file), original);
        assert.equal(fs.readFileSync(path.join(f.dest, "main.js"), "utf8"), "old version");
    }
});
