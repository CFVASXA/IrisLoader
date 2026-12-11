"use strict";
(() => {
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __commonJS = (cb, mod) => function __require() {
    return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
  };

  // src/engines/component/ComponentGraph.js
  var require_ComponentGraph = __commonJS({
    "src/engines/component/ComponentGraph.js"(exports, module) {
      "use strict";
      var ComponentGraph = class _ComponentGraph {
        static plan(components, process = "main") {
          const all = Array.isArray(components) ? components : [];
          const groups = /* @__PURE__ */ new Map();
          for (const component of all) {
            const group = groups.get(component.id) || [];
            group.push(component);
            groups.set(component.id, group);
          }
          const selected = all.filter((component) => component.process === process);
          const nodes = new Map(selected.map((component) => [component.id, component]));
          const errors = /* @__PURE__ */ new Map();
          for (const component of selected) {
            if (groups.get(component.id).length > 1) {
              errors.set(component.id, `Duplicate component id: ${component.id}`);
              continue;
            }
            for (const dependency of component.dependsOn || []) {
              const group = groups.get(dependency);
              if (!group) errors.set(component.id, `Missing dependency: ${dependency}`);
              else if (group.length > 1) errors.set(component.id, `Duplicate dependency: ${dependency}`);
              else if (group[0].process !== process) errors.set(component.id, `Cross-process dependency: ${dependency}`);
            }
          }
          const visited = /* @__PURE__ */ new Set();
          const active = /* @__PURE__ */ new Map();
          const stack = [];
          const visit = (id) => {
            if (active.has(id)) {
              const cycle = stack.slice(active.get(id));
              for (const member of cycle) errors.set(member, `Dependency cycle: ${cycle.concat(id).join(" -> ")}`);
              return;
            }
            if (visited.has(id)) return;
            active.set(id, stack.length);
            stack.push(id);
            for (const dependency of nodes.get(id).dependsOn || []) {
              if (nodes.has(dependency)) visit(dependency);
            }
            stack.pop();
            active.delete(id);
            visited.add(id);
          };
          for (const id of nodes.keys()) visit(id);
          let changed;
          do {
            changed = false;
            for (const [id, component] of nodes) {
              if (errors.has(id)) continue;
              const dependency = (component.dependsOn || []).find((value) => errors.has(value));
              if (dependency !== void 0) {
                errors.set(id, `Blocked by dependency: ${dependency}`);
                changed = true;
              }
            }
          } while (changed);
          const ordered = [];
          const emitted = /* @__PURE__ */ new Set();
          const emit = (id) => {
            if (errors.has(id) || emitted.has(id)) return;
            emitted.add(id);
            const component = nodes.get(id);
            for (const dependency of component.dependsOn || []) emit(dependency);
            ordered.push(component);
          };
          for (const id of nodes.keys()) emit(id);
          return { ordered, issues: [...errors].map(([id, error]) => ({ id, error })) };
        }
        static validate(components) {
          return ["main", "renderer"].flatMap((process) => _ComponentGraph.plan(components, process).issues.map((issue) => ({ ...issue, process })));
        }
        plan(components, process) {
          return _ComponentGraph.plan(components, process);
        }
      };
      module.exports = { ComponentGraph };
    }
  });

  // src/engines/component/ComponentContext.js
  var require_ComponentContext = __commonJS({
    "src/engines/component/ComponentContext.js"(exports, module) {
      "use strict";
      var ComponentContext = class {
        constructor({ plugin, component, scope, services, storage, files, logger, events }) {
          const clone = (value, seen = /* @__PURE__ */ new Map()) => {
            if (!value || typeof value !== "object") return value;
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
            formats: Object.freeze([...component.formats || []]),
            dependsOn: Object.freeze([...component.dependsOn || []]),
            data: clone(component.data || {})
          });
          const scopedServices = Object.freeze({
            provide: (name, value) => services.provide(name, value, scope),
            use: (name) => services.use(name)
          });
          const scopedEvents = Object.freeze({
            on: (name, callback) => {
              if (scope.closed) throw new Error("Cannot subscribe from a closed scope");
              if (typeof callback !== "function") throw new TypeError("Event listener must be a function");
              if (!events || typeof events.on !== "function") throw new Error("Event adapter is unavailable");
              const result = events.on(name, callback);
              const unsubscribe = typeof result === "function" ? result : typeof events.off === "function" ? () => events.off(name, callback) : typeof events.removeListener === "function" ? () => events.removeListener(name, callback) : null;
              if (!unsubscribe) throw new TypeError("Event adapter must return an unsubscribe function or expose off/removeListener");
              return scope.add(unsubscribe);
            },
            emit: (...args) => {
              if (!events || typeof events.emit !== "function") throw new Error("Event adapter cannot emit");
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
              read: async () => {
                throw new Error("Component file adapter is unavailable");
              },
              write: async () => {
                throw new Error("Component file adapter is unavailable");
              },
              list: async () => {
                throw new Error("Component file adapter is unavailable");
              },
              remove: async () => {
                throw new Error("Component file adapter is unavailable");
              }
            }), enumerable: true },
            logger: { value: logger, enumerable: true },
            events: { value: scopedEvents, enumerable: true }
          });
        }
        onDispose(fn) {
          return this.scope.add(fn);
        }
      };
      module.exports = { ComponentContext };
    }
  });

  // src/engines/component/ResourceScope.js
  var require_ResourceScope = __commonJS({
    "src/engines/component/ResourceScope.js"(exports, module) {
      "use strict";
      var ResourceScope = class {
        constructor() {
          this.closed = false;
          this.errors = [];
          this._resources = /* @__PURE__ */ new Set();
          this._pending = /* @__PURE__ */ new Set();
          this._disposal = null;
        }
        add(disposeFunction) {
          if (typeof disposeFunction !== "function") throw new TypeError("Resource disposer must be a function");
          let result;
          let called = false;
          const dispose = () => {
            if (called) return result;
            called = true;
            this._resources.delete(dispose);
            const cleanup = disposeFunction;
            disposeFunction = null;
            result = Promise.resolve().then(cleanup).catch((error) => {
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
        get size() {
          return this._resources.size;
        }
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
      };
      module.exports = { ResourceScope };
    }
  });

  // src/engines/component/ServiceRegistry.js
  var require_ServiceRegistry = __commonJS({
    "src/engines/component/ServiceRegistry.js"(exports, module) {
      "use strict";
      var ServiceRegistry = class {
        constructor() {
          this._services = /* @__PURE__ */ new Map();
        }
        provide(name, value, scope) {
          if (typeof name !== "string" || !name) throw new TypeError("Service name must be a non-empty string");
          if (!scope || typeof scope.add !== "function") throw new TypeError("Service provider requires a resource scope");
          if (scope.closed) throw new Error("Cannot provide a service from a closed scope");
          if (this._services.has(name)) throw new Error(`Duplicate service: ${name}`);
          const entry = { value };
          this._services.set(name, entry);
          const unbind = () => {
            if (this._services.get(name) === entry) this._services.delete(name);
          };
          try {
            const release = scope.add(unbind);
            return () => {
              unbind();
              return release();
            };
          } catch (error) {
            unbind();
            throw error;
          }
        }
        use(name) {
          if (!this._services.has(name)) throw new Error(`Unknown service: ${name}`);
          return this._services.get(name).value;
        }
      };
      module.exports = { ServiceRegistry };
    }
  });

  // src/engines/component/ComponentRuntime.js
  var require_ComponentRuntime = __commonJS({
    "src/engines/component/ComponentRuntime.js"(exports, module) {
      "use strict";
      var { ComponentGraph } = require_ComponentGraph();
      var { ComponentContext } = require_ComponentContext();
      var { ResourceScope } = require_ResourceScope();
      var { ServiceRegistry } = require_ServiceRegistry();
      var ComponentRuntime = class {
        constructor({ process = "main", loadModule, createStorage, createFiles, logger = console, events } = {}) {
          if (typeof loadModule !== "function") throw new TypeError("A module loader is required");
          this.process = process;
          this.loadModule = loadModule;
          this.createStorage = createStorage;
          this.createFiles = createFiles;
          this.logger = logger;
          this.events = events;
          this.records = /* @__PURE__ */ new Map();
          this.disposals = /* @__PURE__ */ new Map();
          this.queue = Promise.resolve();
          this.closed = false;
        }
        enqueue(operation) {
          const job = this.queue.then(operation);
          this.queue = job.catch(() => {
          });
          return job;
        }
        load(plugin) {
          return this.enqueue(async () => {
            if (this.closed) throw new Error("Component runtime is closed");
            await this.unloadNow(plugin.id);
            const disposal = this.disposalInfo(plugin.id);
            if (disposal.errors.length) {
              const error = new Error("\u7EC4\u4EF6\u8D44\u6E90\u6E05\u7406\u5931\u8D25\uFF0C\u9700\u8981\u91CD\u542F\u5BBF\u4E3B\uFF1A" + disposal.errors.map((item) => item.error).join("; "));
              error.restartRequired = true;
              error.cleanupErrors = disposal.errors;
              throw error;
            }
            const plan = ComponentGraph.plan(plugin.components, this.process);
            const record = { plugin, services: new ServiceRegistry(), components: /* @__PURE__ */ new Map(), order: [] };
            this.records.set(plugin.id, record);
            for (const component of plugin.components.filter((c) => c.process === this.process)) {
              record.components.set(component.id, { definition: component, status: "pending", error: null, scope: new ResourceScope(), instance: null });
            }
            for (const issue of plan.issues) {
              const component = record.components.get(issue.id);
              if (component) {
                component.status = "blocked";
                component.error = issue.error;
              }
            }
            for (const definition of plan.ordered) {
              const component = record.components.get(definition.id);
              const failed = (definition.dependsOn || []).find((id) => record.components.get(id)?.status !== "active");
              if (failed) {
                component.status = "blocked";
                component.error = "Dependency failed: " + failed;
                continue;
              }
              try {
                component.status = "starting";
                const module2 = await this.loadModule(plugin, definition);
                const Constructor = module2?.default || module2;
                if (typeof Constructor !== "function") throw new TypeError("Component entry must export a class");
                const storage = this.createStorage ? this.createStorage(plugin, definition) : Object.freeze({ get: async (defaults) => ({ ...definition.data, ...defaults }), set: async () => {
                  throw new Error("Storage adapter unavailable");
                } });
                const files = this.createFiles ? this.createFiles(plugin, definition) : void 0;
                component.context = new ComponentContext({ plugin, component: definition, scope: component.scope, services: record.services, storage, files, logger: this.scopedLogger(plugin.id, definition.id), events: this.events });
                component.instance = new Constructor();
                if (typeof component.instance.start !== "function") throw new TypeError("Component must implement start(context)");
                await component.instance.start(component.context);
                component.status = "active";
                record.order.push(component);
              } catch (error) {
                component.status = "error";
                component.error = error?.message || String(error);
                await this.cleanup(component);
                this.log("error", "Component failed: " + plugin.id + "/" + definition.id, error);
              }
            }
            return this.info()[plugin.id];
          });
        }
        log(level, ...args) {
          try {
            const method = this.logger?.[level];
            if (typeof method === "function") Promise.resolve(method.apply(this.logger, args)).catch(() => {
            });
          } catch (_) {
          }
        }
        scopedLogger(plugin, component) {
          return Object.freeze(Object.fromEntries(["info", "warn", "error", "debug"].map((level) => [level, (...args) => this.log(level, "[" + plugin + "/" + component + "]", ...args)])));
        }
        async cleanup(component) {
          const errors = [];
          try {
            if (typeof component.instance?.stop === "function") await component.instance.stop();
          } catch (error) {
            errors.push(error);
          }
          errors.push(...await component.scope.dispose());
          component.instance = null;
          component.context = null;
          if (errors.length) {
            component.cleanupErrors = errors.map((error) => error?.message || String(error));
            for (const error of errors) this.log("error", "Component cleanup failed", error);
          }
        }
        unload(id) {
          return this.enqueue(() => this.unloadNow(id));
        }
        async unloadNow(id) {
          const record = this.records.get(id);
          if (!record) return false;
          for (const component of [...record.order].reverse()) {
            component.status = "stopping";
            await this.cleanup(component);
            component.status = "disposed";
          }
          const errors = [...record.components.values()].flatMap((component) => (component.cleanupErrors || []).map((error) => ({ id: component.definition.id, error })));
          this.disposals.set(id, { id, errors });
          this.records.delete(id);
          return true;
        }
        disposalInfo(id) {
          const report = this.disposals.get(id);
          return { id, errors: (report?.errors || []).map((error) => ({ ...error })) };
        }
        info() {
          const result = /* @__PURE__ */ Object.create(null);
          for (const [id, record] of this.records) {
            const components = [...record.components.values()].map((c) => ({ id: c.definition.id, type: c.definition.type || "service", formats: (c.definition.formats || []).slice(), process: c.definition.process, status: c.status, error: c.error, ...c.cleanupErrors ? { cleanupErrors: c.cleanupErrors.slice() } : {} }));
            result[id] = { id, name: record.plugin.name, version: record.plugin.version, status: components.some((c) => ["error", "blocked"].includes(c.status)) ? "degraded" : "active", components };
          }
          return result;
        }
        shutdown() {
          return this.enqueue(async () => {
            this.closed = true;
            for (const id of [...this.records.keys()].reverse()) await this.unloadNow(id);
          });
        }
      };
      module.exports = { ComponentRuntime };
    }
  });

  // src/kernel/EventBus.js
  var require_EventBus = __commonJS({
    "src/kernel/EventBus.js"(exports, module) {
      "use strict";
      var EventBus = class {
        constructor(onError = () => {
        }) {
          this.handlers = /* @__PURE__ */ new Map();
          this.onError = onError;
        }
        on(name, handler) {
          if (typeof name !== "string" || typeof handler !== "function") throw new TypeError("Invalid event subscription");
          if (!this.handlers.has(name)) this.handlers.set(name, /* @__PURE__ */ new Set());
          const listeners = this.handlers.get(name), subscription = { handler };
          listeners.add(subscription);
          return () => {
            listeners.delete(subscription);
            if (!listeners.size && this.handlers.get(name) === listeners) this.handlers.delete(name);
          };
        }
        report(error) {
          try {
            Promise.resolve(this.onError(error)).catch(() => {
            });
          } catch (_) {
          }
        }
        emit(name, ...args) {
          for (const subscription of [...this.handlers.get(name) || []]) {
            const handler = subscription.handler;
            try {
              Promise.resolve(handler(...args)).catch((error) => this.report(error));
            } catch (error) {
              this.report(error);
            }
          }
        }
      };
      module.exports = { EventBus };
    }
  });

  // src/renderer/ComponentRenderer.js
  var require_ComponentRenderer = __commonJS({
    "src/renderer/ComponentRenderer.js"(exports, module) {
      "use strict";
      var { ComponentRuntime } = require_ComponentRuntime();
      var { EventBus } = require_EventBus();
      var ComponentRenderer2 = class {
        constructor({ bridge, importModule = (url) => import(url), events = new EventBus(), logger = console }) {
          this.bridge = bridge;
          this.importModule = importModule;
          this.applied = -1;
          this.runtime = new ComponentRuntime({
            process: "renderer",
            loadModule: (plugin, component) => this.importModule(component.url),
            createStorage: (plugin, component) => Object.freeze({
              get: (defaults) => bridge.componentState(plugin.id, component.id, "get", defaults || {}),
              set: (value) => bridge.componentState(plugin.id, component.id, "set", value)
            }),
            createFiles: (plugin, component) => Object.freeze({
              read: async (name, options = {}) => {
                const value = await bridge.componentFile(plugin.id, component.id, "read", name, void 0, options);
                return value && typeof value === "object" && typeof value.__irisloaderBinary === "string" ? Uint8Array.from(atob(value.__irisloaderBinary), (character) => character.charCodeAt(0)) : value;
              },
              write: async (name, value, options = {}) => {
                if ((options.format === "binary" || component.formats?.includes("binary") || /\\.(?:bin|dat|blob|png|jpe?g|gif|webp|svg|mp3|wav|ogg|mp4|webm|zip|gz|pdf)$/i.test(name)) && value instanceof Uint8Array) {
                  let binary = "";
                  for (let index = 0; index < value.length; index += 32768) binary += String.fromCharCode(...value.subarray(index, index + 32768));
                  value = "base64:" + btoa(binary);
                  options = { ...options, format: "binary" };
                }
                return (await bridge.componentFile(plugin.id, component.id, "write", name, value, options)).ok;
              },
              list: () => bridge.componentFile(plugin.id, component.id, "list"),
              remove: async (name) => (await bridge.componentFile(plugin.id, component.id, "remove", name)).ok
            }),
            logger,
            events
          });
          this.queue = Promise.resolve();
          this.closed = false;
          this.revisions = /* @__PURE__ */ new Map();
          this.failures = /* @__PURE__ */ new Map();
        }
        refresh(plan) {
          const job = this.queue.then(async () => {
            const current = this.info();
            if (this.closed || plan.generation < this.applied) return current;
            const active = new Set(plan.plugins.map((plugin) => plugin.id));
            for (const id of Object.keys(current)) {
              if (active.has(id)) continue;
              await this.runtime.unload(id);
              this.revisions.delete(id);
              this.failures.delete(id);
            }
            for (const plugin of plan.plugins) {
              const revision = plugin.revision ?? JSON.stringify(plugin);
              if (this.revisions.get(plugin.id) === revision && current[plugin.id]?.status === "active") continue;
              try {
                await this.runtime.load(plugin);
                this.revisions.set(plugin.id, revision);
                this.failures.delete(plugin.id);
              } catch (error) {
                const message = error?.message || String(error);
                this.failures.set(plugin.id, {
                  id: plugin.id,
                  name: plugin.name,
                  version: plugin.version,
                  status: error.restartRequired ? "restart-required" : "error",
                  restartRequired: !!error.restartRequired,
                  error: message,
                  components: plugin.components.filter((component) => component.process === "renderer").map((component) => ({ id: component.id, process: "renderer", status: "blocked", error: message }))
                });
              }
            }
            this.applied = plan.generation;
            return this.info();
          });
          this.queue = job.catch(() => {
          });
          return job;
        }
        info() {
          return { ...this.runtime.info(), ...Object.fromEntries(this.failures) };
        }
        shutdown() {
          this.closed = true;
          return this.queue.then(async () => {
            await this.runtime.shutdown();
            this.failures.clear();
            this.revisions.clear();
          });
        }
      };
      module.exports = { ComponentRenderer: ComponentRenderer2 };
    }
  });

  // src/component-entry.js
  var { ComponentRenderer } = require_ComponentRenderer();
  if (!globalThis.__IRIS_COMPONENT_RUNTIME__ && globalThis.IrisLoader) {
    globalThis.__IRIS_COMPONENT_RUNTIME__ = new ComponentRenderer({ bridge: globalThis.IrisLoader });
    window.addEventListener("pagehide", () => globalThis.__IRIS_COMPONENT_RUNTIME__.shutdown().catch(console.error), { once: true });
  }
})();
