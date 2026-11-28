"use strict";
const {collectRefreshIssues}=require("./RefreshResult.js");

/** Serializes engine refresh requests and coalesces requests waiting in the same turn. */
class ReloadCoordinator {
    constructor({ registry, notify = () => {}, onError = () => {} }) {
        this.registry = registry; this.notify = notify; this.onError = onError;
        this.pending = []; this.scheduled = false; this.running = false; this.closed = false;
        this.idleWaiters = []; this.lastReport = null;
    }
    request(engines = ["legacy", "component"], reason = "manual") {
        if (this.closed) return Promise.reject(new Error("Reload coordinator is closed"));
        if (!Array.isArray(engines) || !engines.length || engines.some(id => !["legacy", "component"].includes(id))) return Promise.reject(new Error("Invalid refresh engines"));
        return new Promise((resolve, reject) => {
            this.pending.push({ engines, reason, resolve, reject });
            this.schedule();
        });
    }
    schedule() {
        if (this.scheduled || this.running) return;
        this.scheduled = true;
        queueMicrotask(() => { this.scheduled = false; this.drain().catch(error => this.onError(error)); });
    }
    async drain() {
        if (this.running) return;
        this.running = true;
        try {
            while (this.pending.length) {
                const batch = this.pending.splice(0), ids = [...new Set(batch.flatMap(item => item.engines))];
                const report = { reasons: [...new Set(batch.map(item => item.reason))], engines: {}, errors: [], warnings: [] };
                for (const id of ids) {
                    try {
                        report.engines[id] = await this.registry.get(id).refresh();
                        const issues=collectRefreshIssues(id,report.engines[id]);
                        report.errors.push(...issues.errors);report.warnings.push(...issues.warnings);
                    }
                    catch (error) { report.errors.push({ engine: id, error: error?.message || String(error) }); }
                }
                try { await this.notify(report); }
                catch (error) { report.errors.push({ stage: "notify", error: error?.message || String(error) }); }
                this.lastReport = report;
                for (const request of batch) request.resolve(report);
            }
        } finally {
            this.running = false;
            if (this.pending.length) this.schedule();
            else for (const resolve of this.idleWaiters.splice(0)) resolve();
        }
    }
    async shutdown() {
        this.closed = true;
        if (this.running || this.pending.length) await new Promise(resolve => this.idleWaiters.push(resolve));
    }
    info() { return { running: this.running, pending: this.pending.length, closed: this.closed, lastReport: this.lastReport }; }
}
module.exports = { ReloadCoordinator };
