"use strict";
const esbuild = require("esbuild");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
for (const [entry, output] of [["src/lq-entry.js", "src/lq.bundle.js"], ["src/component-entry.js", "src/component.bundle.js"]]) {
    esbuild.buildSync({ absWorkingDir: root, entryPoints: [entry], outfile: output, bundle: true, platform: "browser", format: "iife", target: "chrome120", logLevel: "info" });
}
