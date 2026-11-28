# IrisLoader 双引擎实现

当前品牌和包名为 IrisLoader / irisloader；两个插件引擎在同一个宿主入口内组合。安装器和介绍网站不属于本轮实现。

```mermaid
flowchart TD
    A[src/main.js 宿主入口] --> R[EngineRegistry]
    R --> L[LegacyEngine]
    R --> C[ComponentEngine]
    L --> LR[LegacyRuntime]
    LR --> O[旧三段入口和钩子]
    C --> D[ComponentCatalog / ComponentManifest]
    C --> T[ComponentRuntime main]
    C --> S[ComponentStateStore]
    C --> P[renderer 执行计划]
    P --> V[ComponentRenderer]
    V --> W[ComponentRuntime renderer]
    W --> F[按窗口回报组件状态]
    F --> C
```

## 已落地的模块

| 目录/类 | 负责的事情 |
| --- | --- |
| `kernel/EngineRegistry` | 统一登记两套引擎及查询状态、关闭 |
| `kernel/PluginRouter` | 根据清单确定插件体系，拒绝双清单冲突 |
| `kernel/PluginPackages` | 将目录或 ZIP 安装请求分派给对应安装事务 |
| `kernel/EventBus` | 取消订阅、异步异常隔离 |
| `kernel/RuntimeShutdown` | 正常退出同步关闭管理入口，再等待组件异步清理 |
| `kernel/ManagementApi` | 白名单公开方法、管理修改关闭保护与热加载配置回滚 |
| `kernel/ReloadCoordinator` | 合并待执行刷新、串行调度两套引擎并统一通知窗口 |
| `kernel/PluginSnapshot` | 生成插件文件快照，排除数据、日志和暂存写入 |
| `kernel/PluginFiles` | 监听与引擎共用分块内容指纹和文件排除规则 |
| `kernel/RefreshResult` | 新旧刷新结果的错误与重启警告归一化 |
| `kernel/PluginWatcher` | 可启停轮询、稳定文件判定及刷新失败重试 |
| `engines/legacy/LegacyEngine` | 旧插件管理接口与引擎生命周期边界 |
| `engines/legacy/LegacyRuntime` | 同步扫描加载、重载、旧钩子分发、renderer 列表与状态 |
| `engines/component/ComponentManifest` | 校验新格式、ID、入口和进程字段 |
| `engines/component/ComponentCatalog` | 目录发现、异常隔离、重复 ID 报告 |
| `engines/component/ComponentCatalogState` | 对账失败扫描与已运行定义，保留坏更新前的实例 |
| `engines/component/ComponentGraph` | 依赖排序、循环和缺失依赖传播 |
| `engines/component/ComponentRuntime` | 一组件一实例，按顺序启动与逆序停止 |
| `engines/component/ComponentContext` | 当前组件的数据、服务、事件和清理接口 |
| `engines/component/ResourceScope` | 逆序等待清理函数，异常隔离，避免重复执行 |
| `engines/component/ServiceRegistry` | 同插件同进程的服务注册和注销 |
| `engines/component/ComponentStateStore` | 新命名空间下的原子数据写入和独立启停 |
| `engines/component/MainModuleLoader` | 使用原生 CommonJS / ESM 加载 main 模块 |
| `engines/component/ModuleFormat` | 最近包作用域与显式扩展名的模块类型解析 |
| `engines/component/ComponentPackages` | 新插件校验、原子替换、失败恢复 |
| `engines/component/ComponentRemoval` | 校验目录归属，停止后回收到隐藏目录并留收据 |
| `engines/component/ComponentRecovery` | 校验回收记录，恢复原路径且保持停用 |
| `engines/component/RendererStatusStore` | 当前代次每个窗口的 renderer 状态 |
| `renderer/ComponentRenderer` | renderer 的独立组件运行时和数据桥 |
| `renderer/settings/ComponentSettings` | 最新快照提交、组件管理操作锁与恢复列表错误隔离 |

组件设置面板先获取状态和回收列表，再构建完整 DOM 快照；只有最后发起的有效请求可以提交，迟到结果和迟到错误不会覆盖当前界面。插件级操作锁由面板实例持有，不依附于重绘后销毁的按钮；同一插件的启停、重载和卸载互斥。重新挂载同一视图会销毁旧面板监听并使待完成请求失效，不影响后端已执行的操作。

每个主要类独立文件。旧模块执行和钩子分发集中在 `LegacyRuntime`，`LegacyEngine` 直接持有它；主入口只保留组装和 API 桥接，不再内嵌同一套执行逻辑。配置和安装事务仍位于 `host.js`，Electron / IPC 与旧渲染兼容分别由 `hooks.js`、`preload.js` 和旧 renderer 承担。旧插件没有被自动转换为新组件，旧同步 API 不被改成 Promise。

## 共享与隔离

两个引擎共享宿主入口、日志、安装入口和管理面板。模块登记、组件实例、启停状态与数据命名空间分别维护。

Legacy 保留 `MQGA` / `LiteLoader` 全局、旧 IPC 和资源协议、现有清单、数据路径及钩子。Component 使用 `iris.plugin.json` 和独立 context；renderer 不经过 Legacy 的模块语法模拟器。

组件初始化失败时释放该实例的资源并阻止依赖它的组件；无关组件继续。正常停用组件会按依赖逆序等待 stop 和 scope 清理。旧插件无法通用撤销的外部副作用仍需重启，不冒充完全热卸载。

窗口状态只接受当前代次的对象信封和已知 renderer 组件身份。空插件、空组件、未知 ID 和错误进程项跳过；同一组件 ID 只接受第一条有效记录，未知状态归一为 `unknown`，错误文本限制为 500 字符。无效信封返回 false，不覆盖已接受快照；有效空报告可以清空该帧状态。返回的帧快照是独立副本，调用方修改不会写回内部状态。

IPC 在引擎接受报告后才登记发送窗口的销毁清理，拒绝已销毁窗口；过期或异常回报不留下清理监听。状态收集异常返回拒绝结果，其他窗口和管理查询继续工作。窗口 ID 来自发送方对象，不采用回报内容中的自报身份。这些检查保障状态一致性，不将 renderer 自报状态视为独立的界面验收证据。

## 管理入口与关闭

主入口通过 `ManagementApi.publicApi()` 取得仅包含绑定方法的冻结对象，供原有 IPC 路由使用。内部 host、引擎、监听器和 close 方法不会作为可遍历的 API 属性暴露。

`before-quit` 在同一同步调用栈发出关闭信号并停止文件监听，随后才异步等待排队刷新和引擎清理。管理状态 `closing` 为 true 后，新的热加载设置、启停、刷新、重载、卸载和恢复被拒绝；旧接口的安装、卸载、启停和配置更新也检查关闭状态。已经接受的组件操作可以在队列中完成，但不会在关闭阶段再次通知页面激活。只读查询和组件数据接口仍可用于清理与保存，因此关闭标记不是强制断开所有 IPC。

退出任务在调用同步关闭钩子前就登记，因此钩子内重入 `before-quit` 也只会执行一次清理。关闭钩子的同步异常或异步拒绝、错误报告器自身失败均不会取消已安排的清理。最终 `app.quit()` 抛错只作为诊断记录，不重新执行 stop；此时不能据任务完成推断系统进程一定已退出。关闭信号设计为同步更新状态，若适配器返回 Promise，其拒绝会被观察，但不会等待它才开始引擎清理。

内部组件引擎的启停同样在写配置前检查 closed，防止绕过管理类后出现“配置已改但刷新失败”。

管理操作返回的事务结果与后置窗口通知分别处理。启停、重载、卸载或恢复已完成后，通知同步抛错或异步拒绝只写诊断，不改变原成功/失败结果，也不要求调用方重复执行。后台操作自身拒绝仍原样向上传播，不发送成功通知。日志写入失败同样不能取代已提交的结果；这不表示窗口已经刷新，界面加载状态仍须单独确认。

刷新广播先获取窗口列表，再逐窗口检查销毁状态并发送。空窗口项和已销毁窗口跳过；某个窗口发送失败只记录该失败，继续通知其余窗口。窗口枚举失败和诊断输出失败不会改变管理事务的已完成结果。发送完成不保证页面已经执行重载，仍须根据当前代次状态回报或界面验收判断。

## 当前边界

main 和 renderer 组件分别执行，同插件同进程服务互通。未实现跨插件组件依赖、自动跨进程服务代理、新模型 preload 组件或运行时下载工具。插件自带工具和依赖，renderer 应产出完整的 `.mjs` bundle。

现有宿主与新引擎已通过模拟 Electron、临时目录和原生模块示例验证。真实 QQ 设置窗口、不同 QQ 版本及第三方插件兼容性仍需实机验收。
