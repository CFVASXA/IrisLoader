/** IrisLoader component API v1. Renderer calls are asynchronous; host calls retain their native contract. */
export type EngineId = "legacy" | "component";
export type ComponentProcess = "main" | "renderer";
export type ComponentType = "data" | "config" | "schema" | "migration" | "import" | "export" | "adapter" | "provider" | "service" | "event" | "command" | "task" | "watcher" | "renderer" | "integration" | "validator" | "cache" | "index" | "pipeline" | "notification" | "bridge" | "resource" | "query" | "projection" | "serializer" | "codec" | "repository" | "model" | "catalog" | "policy" | "scheduler" | "formatter" | "transformer" | "snapshot" | "report";
export type ComponentDataFormat = "json" | "jsonl" | "csv" | "tsv" | "text" | "binary";
export type ComponentFormatDeclaration = ComponentDataFormat | `.${string}` | `${string}/${string}`;
export type PluginStatus = "discovered" | "active" | "degraded" | "disabled" | "safe-mode" | "incompatible" | "restart-required" | "error" | "update-error" | "uninstall-error";
export type ComponentStatus = "pending" | "starting" | "active" | "blocked" | "error" | "stopping" | "disposed" | "awaiting-renderer" | "unknown";
export interface PluginIdentity { readonly id: string; readonly name: string; readonly version: string; readonly root: string; }
export interface ComponentIdentity { readonly id: string; readonly entry: string; readonly process: ComponentProcess; readonly type: ComponentType; readonly formats: readonly ComponentFormatDeclaration[]; readonly dependsOn: readonly string[]; readonly data: Record<string, unknown>; }
export interface ComponentFiles {
    read<T = unknown>(name: string, options?: { format?: ComponentDataFormat }): Promise<T | Uint8Array>;
    write(name: string, value: unknown, options?: { format?: ComponentDataFormat }): Promise<boolean>;
    list(): Promise<{ name: string; bytes: number; modifiedAt: string; format: ComponentDataFormat | null }[]>;
    remove(name: string): Promise<boolean>;
}
export interface ComponentStorage<T extends object = Record<string, unknown>> {
    get(defaults?: Partial<T>): T | Promise<T>;
    set(value: T): boolean | Promise<boolean>;
}
export interface ResourceScope {
    readonly closed: boolean;
    readonly size: number;
    readonly errors: unknown[];
    add(dispose: () => void | Promise<void>): () => Promise<void>;
    dispose(): Promise<unknown[]>;
}
export interface ComponentContext<T extends object = Record<string, unknown>> {
    readonly plugin: PluginIdentity;
    readonly metadata: PluginIdentity;
    readonly component: ComponentIdentity;
    readonly scope: ResourceScope;
    readonly storage: ComponentStorage<T>;
    readonly files: ComponentFiles;
    readonly logger: { info(...args: unknown[]): void; warn(...args: unknown[]): void; error(...args: unknown[]): void; debug(...args: unknown[]): void };
    readonly services: { provide<TService>(name: string, value: TService): () => Promise<void>; use<TService = unknown>(name: string): TService };
    readonly events: {
        on<Args extends unknown[]>(name: string, handler: (...args: Args) => unknown): () => Promise<void>;
        emit(name: string, ...args: unknown[]): void;
    };
    onDispose(dispose: () => void | Promise<void>): () => Promise<void>;
}
export interface Component<T extends object = Record<string, unknown>> {
    start(context: ComponentContext<T>): void | Promise<void>;
    stop?(): void | Promise<void>;
}
export interface ComponentDefinition {
    id: string;
    process: ComponentProcess;
    entry: string;
    type?: ComponentType;
    formats?: ComponentFormatDeclaration[];
    dependsOn?: string[];
    data?: Record<string, unknown>;
}
export interface ComponentPluginManifest {
    schemaVersion: 1;
    apiVersion: 1;
    id: string;
    name: string;
    version: string;
    description?: string;
    platform?: ("win32" | "linux" | "darwin")[];
    components: ComponentDefinition[];
}
export interface CleanupIssue { id: string; error: string; }
export interface DependencyIssue { id: string; process: ComponentProcess; error: string; }
export interface RendererFrameStatus {
    frameId: string;
    id: string;
    process: "renderer";
    status: ComponentStatus;
    error: string | null;
}
export interface ComponentInfo {
    id: string;
    process: ComponentProcess;
    status: ComponentStatus;
    error?: string | null;
    cleanupErrors?: string[];
    frames?: RendererFrameStatus[];
}
export interface ComponentPluginInfo {
    id: string;
    key: string;
    engine: "component";
    name: string;
    version: string;
    description: string;
    status: PluginStatus;
    mainStatus: PluginStatus;
    runningVersion: string | null;
    components: ComponentInfo[];
    disabled?: boolean;
    incompatible?: boolean;
    restartRequired?: boolean;
    updatePending?: boolean;
    error?: string;
    cleanupErrors?: CleanupIssue[];
    dependencyErrors?: DependencyIssue[];
}
export interface CatalogIssue { root: string; scope?: "plugin" | "directory"; id?: string; error: string; }
export interface ComponentEngineInfo { engine: "component"; generation: number; plugins: Record<string, ComponentPluginInfo>; issues: CatalogIssue[]; }
export interface LegacyPluginInfo {
    manifest: Record<string, unknown>;
    disabled: boolean;
    incompatible: boolean;
    restartRequired: boolean;
    path: { plugin: string; data?: string; injects: {main?: string | null; preload?: string | null; renderer?: string | null} };
    stages: Record<string, unknown>;
    protected: boolean;
}
export interface LegacyEngineInfo { engine: "legacy"; format: "manifest.json"; lifecycle: "legacy-hooks"; plugins: Record<string, LegacyPluginInfo>; }
export interface LegacyRefreshReport {
    reloaded?: string[];
    errors?: {slug: string; error: string}[];
    restartRequired?: string[];
    plugins?: Record<string, LegacyPluginInfo>;
    at?: number;
    error?: string;
}
export interface RefreshIssue { engine?: EngineId; stage?: string; id?: string; root?: string; error: string; restartRequired?: boolean; }
export interface RefreshReport {
    reasons: string[];
    engines: {legacy?: LegacyRefreshReport; component?: ComponentEngineInfo};
    errors: RefreshIssue[];
    warnings: RefreshIssue[];
    legacy?: LegacyRefreshReport;
    component?: ComponentEngineInfo;
}
export interface HotReloadInfo { enabled: boolean; engines: EngineId[]; interval: number; busy: boolean; error: string | null; }
export interface LoaderInfo {
    name: "IrisLoader";
    version: string;
    closing: boolean;
    engines: {legacy: LegacyEngineInfo; component: ComponentEngineInfo};
    hotReload?: HotReloadInfo;
    reload?: {running: boolean; pending: number; closed: boolean; lastReport: RefreshReport | null};
}
export interface ComponentReloadResult { ok: boolean; id: string; plugin: ComponentPluginInfo; restartRequired: boolean; }
export type ComponentUninstallResult = {
    ok: true; engine: "component"; id: string; dataPreserved: true; recoveryId: string; recoveryPath: string; receipt: string; warning?: string;
} | {
    ok: false; engine: "component"; id: string; dataPreserved: true; error: string; restartRequired?: boolean; stopped?: boolean;
};
export interface RecoveryRecord { recoveryId: string; id: string; name: string; version: string; originalRoot: string; createdAt?: string; }
export interface RecoveryList { records: RecoveryRecord[]; issues: {recoveryId: string; error: string}[]; }
export interface ComponentRestoreResult { ok: true; engine: "component"; id: string; recoveryId: string; root: string; disabled: true; dataPreserved: true; warning?: string; }
export interface RendererPlan {
    generation: number;
    plugins: (Omit<ComponentPluginManifest, "components"> & {root: string; revision: string; components: (ComponentDefinition & {type: ComponentType; formats?: ComponentFormatDeclaration[]; url: string})[]})[];
}
/** The main process exposes IrisLoader.api. It does not expose the renderer wrappers. */
export interface IrisHostApi {
    info(): LoaderInfo;
    refresh(): Promise<RefreshReport>;
    hotReload(enabled: boolean): HotReloadInfo;
    reloadComponent(id: string): Promise<ComponentReloadResult>;
    uninstallComponent(id: string): Promise<ComponentUninstallResult>;
    recoveries(): RecoveryList;
    restoreComponent(recoveryId: string): Promise<ComponentRestoreResult>;
    setEnabled(engine: "legacy", id: string, enabled: boolean): Promise<LegacyRefreshReport>;
    setEnabled(engine: "component", id: string, enabled: boolean): Promise<ComponentEngineInfo>;
    rendererPlan(): RendererPlan;
    componentState(id: string, component: string, operation: "get", defaults?: Record<string, unknown>): Record<string, unknown>;
    componentState(id: string, component: string, operation: "set", value: Record<string, unknown>): boolean;
    componentFile<T = unknown>(id: string, component: string, operation: "read", name: string, value?: never, options?: { format?: ComponentDataFormat }): T | Uint8Array;
    componentFile(id: string, component: string, operation: "write", name: string, value: unknown, options?: { format?: ComponentDataFormat }): { ok: boolean };
    componentFile(id: string, component: string, operation: "list", name?: never, value?: never, options?: never): { name: string; bytes: number; modifiedAt: string; format: ComponentDataFormat | null }[];
    componentFile(id: string, component: string, operation: "remove", name: string, value?: never, options?: never): { ok: boolean };
}
export interface IrisHostGlobal { readonly name: "IrisLoader"; readonly api: IrisHostApi; }
/** The page preload bridge exposes these methods directly on IrisLoader. */
export interface IrisRendererApi {
    readonly name: "IrisLoader";
    info(): Promise<LoaderInfo>;
    refresh(): Promise<RefreshReport>;
    hotReload(enabled: boolean): Promise<HotReloadInfo>;
    reloadComponent(id: string): Promise<ComponentReloadResult>;
    uninstallComponent(id: string): Promise<ComponentUninstallResult>;
    recoveries(): Promise<RecoveryList>;
    restoreComponent(recoveryId: string): Promise<ComponentRestoreResult>;
    setEnabled(engine: "legacy", id: string, enabled: boolean): Promise<LegacyRefreshReport>;
    setEnabled(engine: "component", id: string, enabled: boolean): Promise<ComponentEngineInfo>;
    rendererPlan(): Promise<RendererPlan>;
    componentState(id: string, component: string, operation: "get", defaults?: Record<string, unknown>): Promise<Record<string, unknown>>;
    componentState(id: string, component: string, operation: "set", value: Record<string, unknown>): Promise<boolean>;
    componentFile<T = unknown>(id: string, component: string, operation: "read", name: string, value?: never, options?: { format?: ComponentDataFormat }): Promise<T | Uint8Array>;
    componentFile(id: string, component: string, operation: "write", name: string, value: unknown, options?: { format?: ComponentDataFormat }): Promise<{ ok: boolean }>;
    componentFile(id: string, component: string, operation: "list", name?: never, value?: never, options?: never): Promise<{ name: string; bytes: number; modifiedAt: string; format: ComponentDataFormat | null }[]>;
    componentFile(id: string, component: string, operation: "remove", name: string, value?: never, options?: never): Promise<{ ok: boolean }>;
}
