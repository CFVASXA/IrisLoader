"use strict";
const { PluginSnapshot } = require("./PluginSnapshot.js");

/** Opt-in stable-file polling; a partially written plugin must settle before refresh. */
class PluginWatcher {
    constructor({ root, coordinator, snapshot = new PluginSnapshot(root), onError = () => {}, interval = 1000, engines = ["component"] }) {
        this.coordinator = coordinator; this.snapshot = snapshot; this.onError = onError;
        this.interval = interval; this.engines = engines; this.timer = null;
        this.baseline = null; this.candidate = null; this.busy = false; this.epoch = 0; this.lastError = null;
    }
    start() {
        if (this.timer) return this.info();
        this.baseline = this.snapshot.read(); this.candidate = null; this.epoch++;
        this.timer = setInterval(() => { this.poll().catch(error => this.onError(error)); }, this.interval);
        this.timer.unref?.(); return this.info();
    }
    async poll() {
        if (this.busy || !this.timer) return;
        this.busy = true; const epoch = this.epoch;
        try {
            const next = this.snapshot.read();
            const changes = PluginSnapshot.changed(this.baseline, next);
            if (!changes.length) { this.candidate = null; this.lastError = null; return; }
            if (!this.candidate || PluginSnapshot.changed(this.candidate, next).length) { this.candidate = next; return; }
            const engines = changes.filter(id => this.engines.includes(id));
            if (engines.length) {
                const report = await this.coordinator.request(engines, "files-changed");
                if (epoch !== this.epoch) return;
                if (report.errors?.length) throw new Error(report.errors.map(item => item.error).join("; "));
            }
            if (epoch === this.epoch) { this.baseline = next; this.candidate = null; this.lastError = null; }
        } catch (error) {
            const message = error?.message || String(error), changed = this.lastError !== message;
            this.lastError = message; this.candidate = null;
            if (changed) this.onError(error);
        } finally { this.busy = false; }
    }
    stop() { if (this.timer) clearInterval(this.timer); this.timer = null; this.candidate = null; this.epoch++; }
    info() { return { enabled: !!this.timer, engines: this.engines.slice(), interval: this.interval, busy: this.busy, error: this.lastError }; }
}
module.exports = { PluginWatcher };
