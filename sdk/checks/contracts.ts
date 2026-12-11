import type {
    Component, ComponentContext, ComponentPluginManifest, IrisRendererApi,
    IrisHostGlobal, ComponentEngineInfo, LegacyRefreshReport, ComponentUninstallResult,
    ComponentDataFormat, ComponentDefinition
} from "../irisloader.js";

interface Preferences { greeting: string; count: number; }
export class Greeting implements Component<Preferences> {
    async start(context: ComponentContext<Preferences>): Promise<void> {
        const state = await context.storage.get({count: 0});
        await context.storage.set({greeting: state.greeting, count: state.count + 1});
        context.services.provide("greeting", {text: state.greeting});
        const greeting = context.services.use<{text: string}>("greeting");
        context.logger.info(greeting.text);
        context.events.on("account:login", (account: {uid: string}) => context.logger.info(account.uid));
        const timer = setInterval(() => context.logger.debug("tick"), 1000);
        context.onDispose(() => clearInterval(timer));
        await context.files.write("state.json", state);
        const fileState = await context.files.read<Preferences>("state.json");
        const files = await context.files.list();
        await context.files.remove(files[0]?.name || "unused.txt");
        context.component.type satisfies string;
        context.component.formats satisfies readonly string[];
        void fileState;
        // @ts-expect-error identity metadata must not be reassigned
        context.plugin.id = "changed";
        // @ts-expect-error persistent data must match this component's type
        await context.storage.set({greeting: 123, count: "wrong"});
    }
}
export const manifest: ComponentPluginManifest = {
    schemaVersion: 1, apiVersion: 1, id: "greeting", name: "Greeting", version: "1.0.0",
    components: [{id: "data", type: "config", process: "main", entry: "Greeting.cjs", formats: ["json"], data: {count: 0}}],
};
// @ts-expect-error unsupported component process
export const invalidProcess: ComponentPluginManifest = {...manifest, components: [{id: "bad", process: "preload", entry: "bad.js"}]};
// @ts-expect-error unsupported taxonomy value
export const invalidType: ComponentDefinition = {id: "bad", process: "main", entry: "bad.cjs", type: "made-up"};

export async function pageExample(api: IrisRendererApi): Promise<void> {
    const info = await api.info();
    info.engines.component.plugins.greeting.components.forEach(component => {
        component.frames?.forEach(frame => console.log(frame.frameId, frame.status));
    });
    const modern: ComponentEngineInfo = await api.setEnabled("component", "greeting", true);
    const legacy: LegacyRefreshReport = await api.setEnabled("legacy", "old", false);
    console.log(modern.generation, legacy.restartRequired);
    const reload = await api.reloadComponent("greeting");
    if (!reload.ok) console.log(reload.plugin.error, reload.restartRequired);
    await api.hotReload(true);
    const removed: ComponentUninstallResult = await api.uninstallComponent("greeting");
    if (removed.ok) {
        console.log(removed.recoveryPath);
        const restored = await api.restoreComponent(removed.recoveryId);
        const disabled: true = restored.disabled;
        console.log(disabled);
    } else {
        console.log(removed.error);
        // @ts-expect-error failed uninstall has no guaranteed recovery path
        console.log(removed.recoveryPath);
    }
    const recoveries = await api.recoveries();
    recoveries.records.forEach(record => console.log(record.id));
    const state = await api.componentState("greeting", "view", "get", {visible: true});
    const saved: boolean = await api.componentState("greeting", "view", "set", state);
    const plan = await api.rendererPlan();
    plan.plugins.forEach(plugin => plugin.components.forEach(component => console.log(component.type, component.formats, component.url)));
    const rows = await api.componentFile<Array<{ id: string }>>("greeting", "view", "read", "rows.csv", undefined, {format: "csv"});
    const fileSaved = await api.componentFile("greeting", "view", "write", "rows.json", rows);
    const fileList = await api.componentFile("greeting", "view", "list");
    const fileRemoved = await api.componentFile("greeting", "view", "remove", "rows.json");
    const format: ComponentDataFormat = fileList[0]?.format || "json";
    console.log(saved, fileSaved.ok, fileRemoved.ok, format);
    // @ts-expect-error renderer info is asynchronous
    api.info().engines;
    // @ts-expect-error unknown engine cannot be routed
    await api.setEnabled("unknown", "greeting", true);
    // @ts-expect-error unknown operation is not accepted by the data bridge
    await api.componentState("greeting", "view", "delete");
    // @ts-expect-error unknown file action is rejected
    await api.componentFile("greeting", "view", "unknown", "rows.json");
    // @ts-expect-error page bridge has no main-process api property
    api.api.info();
}

export async function mainExample(global: IrisHostGlobal): Promise<void> {
    const info = global.api.info();
    console.log(info.engines.legacy.plugins);
    const status = global.api.hotReload(false);
    const active: boolean = status.enabled;
    await global.api.reloadComponent("greeting");
    console.log(active);
    // @ts-expect-error host global exposes management under .api
    global.info();
}
