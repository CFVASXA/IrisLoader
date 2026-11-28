'use strict';

class ServiceRegistry {
    constructor() {
        this._services = new Map();
    }

    provide(name, value, scope) {
        if (typeof name !== 'string' || !name) throw new TypeError('Service name must be a non-empty string');
        if (!scope || typeof scope.add !== 'function') throw new TypeError('Service provider requires a resource scope');
        if (scope.closed) throw new Error('Cannot provide a service from a closed scope');
        if (this._services.has(name)) throw new Error(`Duplicate service: ${name}`);
        const entry = { value };
        this._services.set(name, entry);
        const unbind = () => {
            if (this._services.get(name) === entry) this._services.delete(name);
        };
        try {
            const release=scope.add(unbind);
            return () => {unbind();return release();};
        } catch (error) {
            unbind();
            throw error;
        }
    }

    use(name) {
        if (!this._services.has(name)) throw new Error(`Unknown service: ${name}`);
        return this._services.get(name).value;
    }
}

module.exports = { ServiceRegistry };
