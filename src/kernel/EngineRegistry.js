"use strict";
class EngineRegistry {
    constructor() { this.engines = new Map(); }
    register(engine) {
        if (!engine || !["legacy", "component"].includes(engine.id) || this.engines.has(engine.id)) throw new Error("Invalid or duplicate engine");
        this.engines.set(engine.id, engine); return engine;
    }
    get(id) { if (!this.engines.has(id)) throw new Error("Unknown plugin engine: " + id); return this.engines.get(id); }
    info() { return Object.fromEntries([...this.engines].map(([id, engine]) => [id, engine.info()])); }
    async shutdown() {
        const results = await Promise.allSettled([...this.engines.values()].reverse().map(engine => Promise.resolve().then(() => engine.shutdown())));
        return results.map((result, index) => ({ index, status: result.status, error: result.reason?.message }));
    }
}
module.exports = { EngineRegistry };
