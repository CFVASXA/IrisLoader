'use strict';

class ResourceScope {
    constructor() {
        this.closed = false;
        this.errors = [];
        this._resources = new Set();
        this._pending = new Set();
        this._disposal = null;
    }

    add(disposeFunction) {
        if (typeof disposeFunction !== 'function') throw new TypeError('Resource disposer must be a function');
        let result;
        let called = false;
        const dispose = () => {
            if (called) return result;
            called = true;
            this._resources.delete(dispose);
            const cleanup=disposeFunction;
            disposeFunction=null;
            result = Promise.resolve().then(cleanup).catch(error => {
                this.errors.push(error);
            });
            this._pending.add(result);
            result.then(() => this._pending.delete(result));
            return result;
        };
        if (this.closed) dispose();
        else this._resources.add(dispose);
        return dispose;
    }

    get size() { return this._resources.size; }

    dispose() {
        if (this._disposal) return this._disposal;
        this.closed = true;
        this._disposal = Promise.resolve().then(async () => {
            for (const release of [...this._resources].reverse()) await release();
            while (this._pending.size) await Promise.all([...this._pending]);
            return this.errors;
        });
        return this._disposal;
    }
}

module.exports = { ResourceScope };
