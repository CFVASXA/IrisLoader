"use strict";
/** Keeps the original plugin contract behind an explicit engine boundary. */
class LegacyEngine {
    constructor({ state, runtime }) { this.id = "legacy"; this.state = state; this.runtime = runtime; }
    info() { return { engine: this.id, plugins: this.runtime.info(), format: "manifest.json", lifecycle: "legacy-hooks" }; }
    refresh() { return this.runtime.refresh({notify:false}); }
    setEnabled(id, enabled) {
        if (typeof enabled !== "boolean" || !Object.prototype.hasOwnProperty.call(this.runtime.info(), id)) throw new Error("Unknown legacy plugin or invalid enabled value");
        if (enabled) this.state.enablePlugin(id); else this.state.disablePlugin(id);
        return this.refresh();
    }
    install(source, options) { return this.state.installPlugin(source, options); }
    uninstall(id, options) { return this.state.deletePlugin(id, options); }
    shutdown() { return { restartRequired: Object.keys(this.runtime.info()) }; }
}
module.exports = { LegacyEngine };
