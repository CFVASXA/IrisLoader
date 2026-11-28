export class Runtime {
    static #plugins = new Map();
    static registerPlugin(plugin, exports) {
        this.#plugins.set(plugin.manifest.slug, { plugin, exports });
    }
    static retainPlugins(slugs) {
        const active = new Set(slugs);
        for (const slug of this.#plugins.keys()) if (!active.has(slug)) this.#plugins.delete(slug);
    }
    static triggerHooks(name, args) {
        for (const { plugin, exports } of this.#plugins.values()) {
            try {
                const handler = exports?.[name];
                if (typeof handler !== "function") continue;
                Promise.resolve(handler(...(typeof args === "function" ? args(plugin) : args)))
                    .catch((error) => console.error(`[Renderer] [${plugin.manifest.slug}] [${name}]:`, error));
            } catch (error) { console.error(`[Renderer] [${plugin.manifest.slug}] [${name}]:`, error); }
        }
    }
}
