# Component 插件开发

Component 是 IrisLoader 内的新加载体系。每个组件是一个普通 JavaScript 类；不需要继承宿主的业务基类，插件可自行携带工具和框架。

## 清单与目录

```json
{
  "schemaVersion": 1,
  "apiVersion": 1,
  "id": "sample",
  "name": "Sample",
  "version": "1.0.0",
  "components": [
    { "id": "preferences", "process": "main", "entry": "components/Preferences.cjs", "data": { "label": "Hello" } },
    { "id": "feature", "process": "main", "entry": "components/Feature.cjs", "dependsOn": ["preferences"] },
    { "id": "view", "process": "renderer", "entry": "components/View.mjs", "data": { "visible": true } }
  ]
}
```

清单名为 `iris.plugin.json`。插件/组件 ID 使用小写字母开头，后续可用小写字母、数字、点、下划线和连字符，最长 100 字符；不接受 Windows 保留文件名。组件 ID 在同一插件内唯一。

`entry` 相对插件根目录，不能越界。主进程支持 CommonJS 和原生 ESM；renderer 使用打包后的 `.mjs` ESM。两种引擎清单不放在同一根目录。

main 的 `.mjs` 明确走原生异步 `import()`，`.cjs` 明确走 `require()`；`.js` 按入口真实路径向上查找最近的 `package.json`，`type: "module"` 使用 ESM，其余类型走 CommonJS 加载路径。子目录自己的包定义可以覆盖父目录类型；`node_modules` 是包作用域边界。最近包定义无效时直接报错，不在执行失败后改格式重试。无显式类型时的后续语法检测取决于 Node 运行时，建议插件作者明确设置 type 或使用 `.mjs` / `.cjs`，避免依赖版本差异。

插件目录内的入口别名先解析真实路径并检查仍位于插件范围，再按实际目标包作用域加载。文件指纹不会跟随联接，因此此类别名目标必须同时以插件内的普通文件存在才纳入自动更新检测。已通过原生 import 加载的主进程模块仍需要重启才能可靠更新。

`dependsOn` 描述同插件、同进程的组件依赖。缺少依赖、跨进程依赖、循环及其传递依赖会阻止相关组件启动；无关组件继续启动。当前不支持跨插件或跨进程的组件依赖，插件作者不能将它们声明为已经可用的功能。

## 独立类和数据

`components/Preferences.cjs`：

```javascript
module.exports = class Preferences {
    async start(context) {
        const data = await context.storage.get();
        context.services.provide("preferences", { label: data.label });
    }
};
```

`components/Feature.cjs`：

```javascript
const { decorate } = require("../tools/decorate.cjs");
module.exports = class Feature {
    start(context) {
        const preferences = context.services.use("preferences");
        const timer = setInterval(() => context.logger.info(decorate(preferences.label)), 1000);
        context.onDispose(() => clearInterval(timer));
    }
};
```

`tools/decorate.cjs`：

```javascript
exports.decorate = value => "[Sample] " + value;
```

构造函数仅建立实例状态；订阅、计时器、文件打开和 DOM 等副作用放在 `start`。卸载时按依赖逆序先执行可选的 `stop()`，再逆序等待资源清理函数。启动失败也会尝试 `stop` 并释放已登记资源。

`storage.get(defaults)` 合并组件清单中的初始 `data`、调用方默认值与已保存数据；`storage.set(object)` 原子替换该组件的数据文件。`await` 两种调用，使代码同时适用于主进程本地存储和 renderer 异步桥。损坏的 JSON 返回错误并保留原字节。

合并按顶层字段覆盖，优先级为已保存数据 > 调用方默认值 > 清单初始数据，不执行递归深合并。读取返回独立的 JSON 快照；修改返回对象的嵌套字段不会污染清单或下一次读取。默认值和写入根必须是非数组对象，序列化后的根也必须保持对象，`toJSON` 不能将整个状态改成数组、字符串或 null。循环引用、BigInt 等不可 JSON 序列化内容会在替换文件前报错；嵌套字段沿用 JSON.stringify 的常规转换规则。写入失败保留旧文件并清理本次暂存文件。

数据路径：`data/.irisloader/components/<plugin-id>/<process>/<component-id>.json`。组件类实例本身不序列化。

## context

| 接口 | 语义 |
| --- | --- |
| `plugin` / `metadata` | 只读插件身份：id、name、version、root |
| `component` | 当前组件身份、进程、依赖和初始数据副本 |
| `storage.get/set` | 当前组件的独立持久化数据 |
| `services.provide/use` | 同插件、同进程组件之间共享显式服务；注册随 scope 自动注销 |
| `events.on/emit` | 当前引擎和进程中的事件；on 返回注销函数并自动纳入 scope |
| `logger.info/warn/error/debug` | 带插件和组件标识的日志接口 |
| `onDispose(fn)` | 登记同步或异步清理函数；逆序执行一次 |
| `scope.size` | 尚未开始清理的资源登记数量，不包含已经开始但仍在等待的异步清理 |

`onDispose` 和事件订阅返回的释放函数可以提前调用并 `await`。调用时立即移除 scope 中对应登记，清理异步执行并只执行一次；作用域最终关闭仍等待已经手动开始的异步清理。长期运行的组件应及时释放临时订阅，不必等到重载时集中清理。`scope.size` 是诊断数量，不代表内存占用或异步工作全部完成。

`services.provide` 返回的注销函数同步移除当前服务绑定，并返回 scope 清理完成 Promise，支持 `await unregister()`。旧注销函数重复调用不会移除后来注册的同名服务或事件监听组。scope 已关闭后的晚登记立即安排清理，不会重新打开作用域。

每次 `events.on` 都创建独立订阅，即便传入同一个函数也会分别调用；释放一个组件的 scope 不会取消另一组件对同一回调的登记。一次 emit 使用调用开始时的订阅快照：分发中新增监听从下次事件生效，已进入本次快照的监听仍按本次顺序执行。监听器抛错或返回拒绝的 Promise 会交给错误报告器，报告器自身失败也被隔离，不影响其他订阅者。emit 不等待异步监听完成，重要事务不要仅依赖事件广播的返回。

组件上下文日志与运行时异常报告共用一个隔离出口。日志方法同步抛错、属性访问器失败或返回拒绝 Promise 时，不中断其他组件启动与资源清理，真实组件错误仍保存在状态里。日志调用保留适配器接收者，缺少可选日志级别时静默跳过；日志输出是尽力而为的诊断，不可作为数据持久化或事务提交保证。

宿主 main 事件包含 `app:ready`、`window:created`、`account:login`。renderer 组件在页面 DOM 就绪后启动，可以使用所在页面的 DOM；它们的事件总线与主进程分别运行。当前没有自动跨进程共享服务或类实例。

同进程插件可以直接使用运行环境和自带依赖；上下文管理生命周期，不提供进程级强隔离。插件自行创建的外部副作用必须登记对应清理函数。

## renderer 与重载

renderer 组件 `export default class`，使用原生 `import()` 执行，不经过旧引擎的 ESM-to-CJS 转译。将所需工具打包进组件入口；例如使用自己的构建工具产出 `.mjs`。

新引擎的 `ComponentRenderer` 与 Legacy renderer 注册表独立。停用组件时会调用 `stop` / scope 清理。页面关闭时也触发清理；浏览器进程强制结束无法保证完成任意异步操作，应及时保存必要状态。

主进程 CommonJS 本地代码变更支持刷新。ESM / 原生模块无法安全清除全部运行时缓存时显示 `restart-required`。更新 renderer 的完整打包入口可通过新实例加载；若保留未打包的共享 ESM 依赖，缓存的依赖更新需重新打开窗口。

main 状态与 renderer 状态分别显示。`awaiting-renderer` 表示没有收到当前代次的窗口执行回报；不能把 main 成功当成界面已加载。

## 管理接口

页面中的 `IrisLoader.info()`、`refresh()`、`setEnabled(engine,id,enabled)` 均为异步方法。旧插件 API 继续通过 `MQGA` / `LiteLoader` 提供。

```javascript
await IrisLoader.setEnabled("component", "sample", false);
const status = await IrisLoader.info();
```

旧引擎的标识为 `legacy`，新引擎为 `component`。两个生态可存在同名插件；管理接口和数据目录不会把它们混为一个。

新组件的启停即时执行 scope 清理；旧插件保留原钩子契约，不能自动撤销插件自行建立的任意 Node/Electron 副作用，因此需要重启的情况继续明确反馈。
