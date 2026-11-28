"use strict";
const { ComponentRenderer } = require("./renderer/ComponentRenderer.js");
if (!globalThis.__IRIS_COMPONENT_RUNTIME__ && globalThis.IrisLoader) {
    globalThis.__IRIS_COMPONENT_RUNTIME__ = new ComponentRenderer({ bridge: globalThis.IrisLoader });
    window.addEventListener("pagehide", () => globalThis.__IRIS_COMPONENT_RUNTIME__.shutdown().catch(console.error), { once: true });
}
