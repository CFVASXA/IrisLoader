'use strict';

class ComponentContext {
    constructor({ plugin, component, scope, services, storage, files, logger, events }) {
        const clone = (value, seen = new Map()) => {
            if (!value || typeof value !== 'object') return value;
            if (seen.has(value)) return seen.get(value);
            const copy = Array.isArray(value) ? [] : {};
            seen.set(value, copy);
            for (const key of Object.keys(value)) {
                Object.defineProperty(copy, key, { value: clone(value[key], seen), enumerable: true, writable: true, configurable: true });
            }
            return copy;
        };
        const identity = Object.freeze({ id: plugin.id, name: plugin.name, version: plugin.version, root: plugin.root });
        const componentIdentity = Object.freeze({
            id: component.id,
            entry: component.entry,
            process: component.process,
            type: component.type || "service",
            formats: Object.freeze([...(component.formats || [])]),
            dependsOn: Object.freeze([...(component.dependsOn || [])]),
            data: clone(component.data || {})
        });
        const scopedServices = Object.freeze({
            provide: (name, value) => services.provide(name, value, scope),
            use: name => services.use(name)
        });
        const scopedEvents = Object.freeze({
            on: (name, callback) => {
                if (scope.closed) throw new Error('Cannot subscribe from a closed scope');
                if (typeof callback !== 'function') throw new TypeError('Event listener must be a function');
                if (!events || typeof events.on !== 'function') throw new Error('Event adapter is unavailable');
                const result = events.on(name, callback);
                const unsubscribe = typeof result === 'function' ? result :
                    (typeof events.off === 'function' ? () => events.off(name, callback) :
                        (typeof events.removeListener === 'function' ? () => events.removeListener(name, callback) : null));
                if (!unsubscribe) throw new TypeError('Event adapter must return an unsubscribe function or expose off/removeListener');
                return scope.add(unsubscribe);
            },
            emit: (...args) => {
                if (!events || typeof events.emit !== 'function') throw new Error('Event adapter cannot emit');
                return events.emit(...args);
            }
        });
        Object.defineProperties(this, {
            plugin: { value: identity, enumerable: true },
            metadata: { value: identity, enumerable: true },
            component: { value: componentIdentity, enumerable: true },
            scope: { value: scope, enumerable: true },
            services: { value: scopedServices, enumerable: true },
            storage: { value: storage, enumerable: true },
            files: { value: files || Object.freeze({
                read: async () => { throw new Error('Component file adapter is unavailable'); },
                write: async () => { throw new Error('Component file adapter is unavailable'); },
                list: async () => { throw new Error('Component file adapter is unavailable'); },
                remove: async () => { throw new Error('Component file adapter is unavailable'); }
            }), enumerable: true },
            logger: { value: logger, enumerable: true },
            events: { value: scopedEvents, enumerable: true }
        });
    }

    onDispose(fn) {
        return this.scope.add(fn);
    }
}

module.exports = { ComponentContext };
