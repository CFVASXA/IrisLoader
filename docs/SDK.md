# IrisLoader SDK 与管理接口

`irisloader.d.ts` 同时描述组件上下文和管理接口。它不安装运行时、不注入全局，也不把 TypeScript 作为 QQ 插件运行依赖。

```powershell
npm ci --ignore-scripts --no-audit --no-fund
npm run test:sdk
```

编译器固定为 TypeScript 5.9.3，严格模式与 noEmit 配置位于 `sdk/tsconfig.json`。`sdk/checks/contracts.ts` 同时包含正确写法与 `@ts-expect-error` 错误示例；错误示例若不再报错，编译门禁也会失败。发布脚本在构建前运行此检查。

## 组件上下文

```typescript
import type { Component, ComponentContext } from "./sdk/irisloader.js";

interface Preferences {
    label: string;
    count: number;
}

export default class Counter implements Component<Preferences> {
    async start(context: ComponentContext<Preferences>): Promise<void> {
        const state = await context.storage.get({ label: "Counter", count: 0 });
        await context.storage.set({ label: state.label, count: state.count + 1 });
        context.services.provide("counter", { current: state.count + 1 });
        const timer = setInterval(() => context.logger.info(state.label), 1000);
        context.onDispose(() => clearInterval(timer));
    }
}
```

普通 interface 可作为组件数据类型，不必人为添加字符串索引签名。类型只描述约定，不替代运行时清单、路径或数据检查；持久化对象仍须为 JSON 可序列化数据。

## 页面与主进程接口不同

页面 preload 暴露 `IrisLoader` 上的直接异步方法；主进程通过 `IrisLoader.api` 暴露宿主原生方法，不能把两者声明成相同全局对象。

页面文件可自行声明其已存在的全局接口：

```typescript
import type { IrisRendererApi } from "./sdk/irisloader.js";
declare const IrisLoader: IrisRendererApi;

const info = await IrisLoader.info();
const modern = await IrisLoader.setEnabled("component", "sample", true);
console.log(info.version, modern.generation);
const result = await IrisLoader.uninstallComponent("sample");
if (result.ok) {
    console.log(result.recoveryPath);
    const restored = await IrisLoader.restoreComponent(result.recoveryId);
    console.log(restored.disabled); // true：需要明确启用
} else {
    console.log(result.error, result.restartRequired);
}
```

主进程文件则使用宿主类型：

```typescript
import type { IrisHostGlobal } from "./sdk/irisloader.js";
declare const IrisLoader: IrisHostGlobal;

const info = IrisLoader.api.info(); // 这个调用同步返回
await IrisLoader.api.reloadComponent("sample");
console.log(info.engines.component.generation);
```

这里的 `declare` 只告诉编译器运行环境提供什么；它不会创建该对象。普通 Node、登录保护页或尚未完成初始化的环境不能因此假定全局接口可用。

## 已覆盖的类型

- 两个引擎的插件信息、组件状态、窗口状态和清单发现错误。
- 自动热加载状态、刷新错误与重启警告。
- 单插件重载结果，以及其 `ok`、组件状态和重启限制。
- 保留数据卸载的成功/失败联合类型；失败分支没有保证存在回收路径。
- 回收记录和恢复后的固定停用状态。
- 带组件 URL 与源码版本标识的 renderer 运行计划。
- `get` / `set` JSON 状态桥与 `componentFile` 文件读写桥的不同类型。
- 组件角色、格式白名单、文件摘要和二进制 `Uint8Array` 返回值。
- 主进程管理 API 与页面 Promise 桥接之间的区别。

类型检查不能证明真实 QQ 兼容，也不保证第三方组件正确登记资源。运行时与界面测试分别验证实际异步路由、结构化错误和生命周期行为。
