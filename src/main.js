/**
 * IrisLoader（鸢载）主进程入口：Legacy 与 Component 两套引擎。
 * 由现有宿主启动入口调用，保留旧生态入口和配置契约。
 * 本文件负责：建立 API -> 挂钩 Electron -> 加载插件（主进程段）-> 交还控制权给 QQ 本体入口。
 */
const path = require("path");
const host = require("./host.js");
const hooks = require("./hooks.js");
const moduleCache = require("./module-cache.js");

const ORIGINAL_ENTRY = "./application.asar/app_launcher/index.js";

const state = {
    plugins: {},
    pluginModules: new Map(),
    reloadRequested: false,
    installPlugin: (source, options) => {
        try {
            state.management?.assertOpen();
            const result = pluginPackages ? pluginPackages.install(source, options || {}) : host.installPlugin(source, options || {});
            host.log("安装插件请求 " + source + ": " + JSON.stringify(result));
            if (result && result.ok) {
                // 装完立刻重扫插件目录 + 重载主进程段 + 通知所有渲染进程重新注入，
                // 这样不用重启 QQ 就能让新插件（含主题的 CSS）生效。
                try {
                    if (result.engine === "component" && componentEngine) {
                        reloadCoordinator.request(["component"], "installed").catch(error => host.log("组件安装后刷新失败", error));
                    } else if (typeof state.requestReload === "function") state.requestReload();
                    else state.reloadRequested = true;
                } catch (e) { /* 忽略 */ }
            }
            return result;
        } catch (e) {
            host.log("安装插件失败 " + source + ": " + ((e && e.message) || e));
            return { ok: false, error: (e && e.message) || String(e) };
        }
    },
    deletePlugin: (slug, options) => {
        try {
            state.management?.assertOpen();
            const result = host.uninstallPlugin(slug, options || {});
            host.log("卸载插件请求 " + slug + ": " + JSON.stringify(result));
            return result;
        } catch (e) {
            host.log("卸载插件失败 " + slug + ": " + ((e && e.message) || e));
            return { ok: false, error: (e && e.message) || String(e) };
        }
    },
    disablePlugin: (slug, disabled = true) => {
        state.management?.assertOpen();
        if (disabled === false) return state.enablePlugin(slug);
        const config = host.loaderConfig();
        if (!config.disabled_plugins.includes(slug)) config.disabled_plugins.push(slug);
        host.saveLoaderConfig(config);
        return true;
    },
    enablePlugin: (slug) => {
        state.management?.assertOpen();
        const config = host.loaderConfig();
        config.disabled_plugins = config.disabled_plugins.filter((item) => item !== slug);
        host.saveLoaderConfig(config);
        return true;
    },
    rendererScripts: () => legacyRuntime ? legacyRuntime.rendererScripts() : [],
};

let legacyRuntime = null;
let componentEngine = null;
let engineRegistry = null;
let pluginPackages = null;
let reloadCoordinator = null;
let pluginWatcher = null;

/* ------------------------------ API 与兼容层 ------------------------------ */

function buildApi() {
    const api = host.createApi(state);
    api.rendererScripts = () => state.rendererScripts();
    // 安装插件：弹系统对话框选 zip / 文件夹，然后装进 plugins\<slug>
    api.pickAndInstallPlugin = async (mode) => {
        try {
            const electron = require("electron");
            const isFolder = mode === "folder";
            host.log("面板安装: 打开选择对话框 mode=" + (mode || "zip"));
            const picked = await electron.dialog.showOpenDialog({
                title: isFolder ? "选择插件文件夹（含 manifest.json 或 iris.plugin.json）" : "选择插件压缩包（zip）",
                properties: isFolder ? ["openDirectory"] : ["openFile"],
                filters: isFolder ? [] : [{ name: "插件压缩包", extensions: ["zip"] }],
            });
            if (picked.canceled || !picked.filePaths || !picked.filePaths.length) {
                host.log("面板安装: 用户取消");
                return { ok: false, canceled: true };
            }
            const source = picked.filePaths[0];
            const result = state.installPlugin(source, {});
            host.log("面板安装: source=" + source + " result=" + JSON.stringify(result));
            return Object.assign({ path: source }, result || {});
        } catch (e) {
            host.log("安装插件失败:", e);
            return { ok: false, error: (e && e.message) || String(e) };
        }
    };
    api.installPluginFromPath = (source, options) => state.installPlugin(source, options || {});
    // 面板用的 loader.json 开关（例如"插件加载器"总开关）
    api.setLoaderConfig = (patch) => {
        try {
            state.management?.assertOpen();
            const cfg = host.loaderConfig();
            Object.assign(cfg, patch || {});
            host.saveLoaderConfig(cfg);
            host.log("loader.json 已更新: " + JSON.stringify(patch));
            return { ok: true, config: cfg };
        } catch (e) {
            host.log("更新 loader.json 失败:", e);
            return { ok: false, error: (e && e.message) || String(e) };
        }
    };
    // 刷新：重扫插件目录、重载主进程段（清 require 缓存），并让所有渲染进程重新注入 preload/renderer 段
    // 安装/卸载后自动调用（等价于点面板上的「刷新」，但不需要用户操作）
    state.requestReload = () => reloadCoordinator.request(["legacy"], "installed").catch(error => host.log("安装后自动重载失败:", error));
    api.reloadPlugins = (options = {}) => {state.management?.assertOpen();return legacyRuntime.refresh(options);};
    const {ManagementApi}=require("./kernel/ManagementApi.js");
    state.management=new ManagementApi({host,registry:engineRegistry,components:componentEngine,coordinator:reloadCoordinator,watcher:pluginWatcher,
        version:()=>require(path.join(host.PATHS.root,"package.json")).version,notify:notifyFrames});
    api.iris=state.management.publicApi();
    api.pluginsInfo = () => publicPlugins();
    api.info = () => ({
        plugins: publicPlugins(),
        brand: "IrisLoader",
        componentPlan: componentEngine ? componentEngine.rendererPlan() : {generation:0,plugins:[]},
        paths: host.PATHS,
        versions: globals.versions,
        preferences: host.loaderConfig(),
    });
    try {
        const cfg = host.loaderConfig();
        host.log("loader.json 生效配置: " + JSON.stringify({
            enable_plugins: cfg.enable_plugins,
            debug_console: cfg.debug_console === true,
            protect_login: cfg.protect_login !== false,
            renderer_inject: cfg.renderer_inject,
        }));
    } catch (e) { host.log("打印 loader 配置失败:", e); }
    api.loader = {
        version: require(path.join(host.PATHS.root, "package.json")).version,
        paths: host.PATHS,
        versions: {
            qqnt: readQqVersion(),
            electron: process.versions.electron,
            node: process.versions.node,
            chrome: process.versions.chrome,
        },
        plugins: () => publicPlugins(),
        log: host.log,
    };
    return api;
}

function notifyFrames() {
    const report = (message,error) => { try { host.log(message,error); } catch (_) {} };
    let windows;
    try { windows=require("electron").webContents.getAllWebContents(); }
    catch(error){report("刷新窗口枚举失败",error);return;}
    for(const wc of windows){
        try{
            if(!wc || wc.isDestroyed?.())continue;
            wc.send("mqga.rerun");
        }catch(error){report("单个窗口刷新通知失败",error);}
    }
}

function readQqVersion() {
    try {
        return require(path.join(process.resourcesPath, "app", "package.json")).version;
    } catch (e) {
        return "unknown";
    }
}

function publicPlugins() { return legacyRuntime ? legacyRuntime.info() : {}; }

function installGlobals() {
    const descriptor = {
        configurable: true,
        get() {
            const stack = new Error().stack || "";
            const allowed = [host.PATHS.root, host.PATHS.profile];
            return allowed.some((item) => stack.includes(item)) ? globals : null;
        },
    };
    Object.defineProperty(globalThis, "MQGA", descriptor);
    Object.defineProperty(globalThis, "LiteLoader", descriptor);
    Object.defineProperty(globalThis, "IrisLoader", {configurable:true,value:Object.freeze({name:"IrisLoader",api:globals.api.iris})});
}

const globals = {
    api: null,
    plugins: {},
    path: host.PATHS,
    paths: host.PATHS,
    versions: {
        qqnt: null,
        electron: process.versions.electron,
        node: process.versions.node,
        chrome: process.versions.chrome,
        liteloader: null,
        mqga: null,
    },
    package: {},
    os: { platform: process.platform },
};

/* --------------------------------- 启动流程 -------------------------------- */

/* 主进程 console -> logs\main-console.log（便于抓插件主进程段的输出，如轻量工具箱的调试日志） */
function installConsoleTee() {
    try {
        if (!host.loaderConfig().debug_console) return;
        const fs = require("fs");
        const pathMod = require("path");
        const file = pathMod.join(host.PATHS.logs, "main-console.log");
        for (const level of ["log", "warn", "error", "info"]) {
            const orig = console[level] ? console[level].bind(console) : null;
            console[level] = (...args) => {
                try {
                    const text = args.map((a) => {
                        if (typeof a === "string") return a;
                        try { return JSON.stringify(a); } catch (e) { return String(a); }
                    }).join(" ");
                    fs.appendFileSync(file, `[${new Date().toISOString()}] [${level}] ${text}\r\n`);
                } catch (e) { /* 忽略 */ }
                if (orig) orig(...args);
            };
        }
        host.log("主进程 console 已接入 logs\\main-console.log");
    } catch (e) {
        host.log("安装 console tee 失败:", e);
    }
}
function bootstrap() {
    host.log("================ IrisLoader 启动 (pid " + process.pid + ") ================");
    host.log("宿主目录:", host.PATHS.root);
    host.log("数据目录:", host.PATHS.profile);

    const electron = hooks.installElectronHook();
    const { ComponentEngine } = require("./engines/component/ComponentEngine.js");
    const { LegacyEngine } = require("./engines/legacy/LegacyEngine.js");
    const { LegacyRuntime } = require("./engines/legacy/LegacyRuntime.js");
    const { EngineRegistry } = require("./kernel/EngineRegistry.js");
    const { PluginPackages } = require("./kernel/PluginPackages.js");
    pluginPackages = new PluginPackages(host);
    componentEngine = new ComponentEngine(host);
    state.componentEngine = componentEngine;
    engineRegistry = new EngineRegistry();
    legacyRuntime = new LegacyRuntime({host,state,hooks,requireModule:require,moduleCache,onChanged:plugins=>{globals.plugins=plugins;},notify:notifyFrames});
    state.legacyRuntime = legacyRuntime;
    engineRegistry.register(new LegacyEngine({state,runtime:legacyRuntime}));
    engineRegistry.register(componentEngine);
    const { ReloadCoordinator } = require("./kernel/ReloadCoordinator.js");
    const { PluginWatcher } = require("./kernel/PluginWatcher.js");
    reloadCoordinator = new ReloadCoordinator({registry:engineRegistry,notify:notifyFrames,onError:error=>host.log("重载调度失败",error)});
    pluginWatcher = new PluginWatcher({root:host.PATHS.plugins,coordinator:reloadCoordinator,onError:error=>host.log("自动热加载失败",error)});
    state.reloadCoordinator = reloadCoordinator;
    state.pluginWatcher = pluginWatcher;

    // 两套引擎共享宿主入口；旧兼容 API 和新组件上下文分别维护。
    host.log("宿主已就绪，即将加载插件");

    state.api = buildApi();
    globals.api = state.api;
    globals.plugins = publicPlugins();
    globals.package = {
        mqga: require(path.join(host.PATHS.root, "package.json")),
        qqnt: (() => { try { return require(path.join(process.resourcesPath, "app", "package.json")); } catch (e) { return {}; } })(),
    };
    globals.versions.mqga = globals.package.mqga.version;
    globals.versions.liteloader = globals.package.mqga.version;
    globals.versions.qqnt = globals.package.qqnt.version;
    installGlobals();

    hooks.installIpc(electron, state);

    hooks.registerProtocol(electron, electron.protocol);

    // 让渲染进程的 fetch() 能用 local:// 与 mqga://（QQ 自己只允许 app/appimg/cacheimg）。
    // LiteLoaderQQNT 插件（如 lite-tools）常用 fetch("local:///<绝对路径>") 读取自身资源，
    // 不追加 fetch-schemes 会直接得到 “TypeError: Failed to fetch”。
    const enableFetchSchemes = () => {
        try {
            const extra = ["local", "mqga"];
            const current = String(electron.app.commandLine.getSwitchValue("fetch-schemes") || "");
            const list = current.split(",").map((s) => s.trim()).filter(Boolean);
            for (const scheme of extra) if (!list.includes(scheme)) list.push(scheme);
            electron.app.commandLine.appendSwitch("fetch-schemes", list.join(","));
            host.log("fetch-schemes 已扩展: " + list.join(","));
        } catch (e) {
            host.log("扩展 fetch-schemes 失败:", e);
        }
    };
    enableFetchSchemes();
    try { electron.app.on("ready", enableFetchSchemes); } catch (e) { /* 忽略 */ }

    const setupSession = (session) => {
        try {
            hooks.injectPreloadIntoSession(session);
            hooks.registerProtocolOn(electron, session.protocol);
        } catch (e) {
            host.log("会话初始化失败:", e);
        }
    };

    try {
        electron.app.on("session-created", setupSession);
        if (electron.app.isReady()) {
            setupSession(electron.session.defaultSession);
            hooks.registerProtocolOn(electron, electron.protocol);
        } else {
            electron.app.once("ready", () => {
                try { setupSession(electron.session.defaultSession); } catch (e) { host.log("默认会话初始化失败:", e); }
                hooks.registerProtocolOn(electron, electron.protocol);
            });
        }
    } catch (e) {
        host.log("会话挂钩失败:", e);
    }

    // LiteLoaderQQNT 面板里排队的"删除插件数据/本体"在下次启动时执行
    try { host.applyPendingPluginDeletions(); } catch (e) { host.log("执行排队删除失败:", e); }
    legacyRuntime.load();
    state.componentsReady = componentEngine.refresh().then(result => {
        startupStatus.componentsReady = true;
        host.writeJson(path.join(host.PATHS.logs, "startup-status.json"), startupStatus);
        host.log("IrisLoader 组件引擎已就绪", result); notifyFrames();
        return result;
    }).catch(error => { host.log("组件引擎初始化失败，旧版继续工作", error); return {error:error.message}; });
    const { RuntimeShutdown } = require("./kernel/RuntimeShutdown.js");
    state.shutdown = new RuntimeShutdown(electron.app, async () => {
        pluginWatcher.stop();
        await reloadCoordinator.shutdown();
        return engineRegistry.shutdown();
    }, error => host.log("组件关闭失败", error), () => {state.management.close();pluginWatcher.stop();});
    state.componentsReady.then(() => {
        const cfg = host.loaderConfig();
        if (cfg.hot_reload === true && !cfg.safe_mode && !state.management.closing) {
            try { pluginWatcher.start(); } catch (error) { host.log("自动热加载启动失败",error); }
        }
    });

    host.on("window-created", win => componentEngine.events.emit("window:created", win));
    host.on("login", (uid, session) => componentEngine.events.emit("account:login", {uid, session}));
    if (electron.app.isReady()) state.componentsReady.then(() => componentEngine.events.emit("app:ready"));
    else electron.app.once("ready", () => state.componentsReady.then(() => componentEngine.events.emit("app:ready")));

    host.on("window-created", (win) => legacyRuntime.dispatch("onBrowserWindowCreated", (plugin) => [win, plugin]));
    host.on("login", (uid) => legacyRuntime.dispatch("onLogin", (plugin) => [uid, plugin]));
    host.on("login", (uid, storage) => host.log("检测到登录事件: uid=" + uid + " " + (storage || "")));

    try {
        if (electron.app.isReady()) setImmediate(() => legacyRuntime.dispatch("onReady", () => []));
        else electron.app.once("ready", () => legacyRuntime.dispatch("onReady", () => []));
    } catch (e) {
        host.log("监听 app ready 失败:", e);
    }
}

installConsoleTee();

const startupStatus = { name: "IrisLoader", componentsReady: false, version: require(path.join(host.PATHS.root, "package.json")).version, pid: process.pid, root: host.PATHS.root, ready: false, qqStarted: false, error: null };
function startQq() {
    const target = path.join(process.resourcesPath, "app", ORIGINAL_ENTRY);
    require(target);
    startupStatus.qqStarted = true;
    host.log("QQ 本体入口已加载:", target);
    setImmediate(() => {
        try { if (global.launcher?.installPathPkgJson) global.launcher.installPathPkgJson.main = ORIGINAL_ENTRY; }
        catch (e) { host.log("还原内存态入口失败:", e); }
    });
}

try {
    bootstrap();
    startupStatus.ready = true;
} catch (error) {
    startupStatus.error = error?.stack || String(error);
    host.log("加载器启动失败（仍尝试原生 QQ）:", error);
} finally {
    try { startQq(); }
    catch (error) { startupStatus.error = (startupStatus.error || "") + "\nQQ entry: " + (error?.stack || String(error)); host.log("QQ 本体入口失败:", error); }
    try { host.writeJson(path.join(host.PATHS.logs, "startup-status.json"), startupStatus); }
    catch (error) { host.log("写入启动状态失败:", error); }
}
module.exports = startupStatus;
host.log("IrisLoader 启动状态:", startupStatus);
