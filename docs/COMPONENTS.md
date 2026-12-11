# Component 插件开发

Component 是 IrisLoader 的现代组件体系：每项能力对应一个普通 JavaScript 类，组件按依赖启动、独立存储、独立资源清理。`Legacy` 继续保留原有 `manifest.json` 和 API；两套体系拥有各自的数据目录与生命周期。

## 清单与目录

```json
{
  "schemaVersion": 1,
  "apiVersion": 1,
  "id": "sample",
  "name": "Sample",
  "version": "1.0.0",
  "components": [
    { "id": "preferences", "type": "config", "process": "main", "entry": "components/Preferences.cjs", "formats": ["json"], "data": { "label": "Hello" } },
    { "id": "importer", "type": "import", "process": "main", "entry": "components/Importer.cjs", "dependsOn": ["preferences"], "formats": ["csv", "jsonl"] },
    { "id": "toolbar", "type": "renderer", "process": "renderer", "entry": "components/Toolbar.mjs", "data": { "visible": true } }
  ]
}
```

清单名为 `iris.plugin.json`。ID 以小写字母开头，后续可用小写字母、数字、点、下划线和连字符，最长 100 字符；不接受 Windows 保留文件名。组件 ID 在同一插件内唯一。`entry` 必须在插件根目录范围内；main 支持 CommonJS / ESM，renderer 使用打包后的 `.mjs`。

### 组件角色

`type` 可选，旧清单默认按 `service` 角色加载，不改变旧有生命周期。角色以数据能力为中心覆盖：

| 分组 | 角色 | 常见用途 |
| --- | --- | --- |
| 数据定义 | `data`、`model`、`schema`、`config`、`catalog` | 状态、记录模型、结构定义、配置、字典目录 |
| 数据流转 | `import`、`export`、`migration`、`transformer`、`pipeline` | 导入导出、版本升级、转换和批处理 |
| 数据接口 | `repository`、`query`、`projection`、`index`、`cache` | 数据访问、查询、视图模型、索引和缓存 |
| 编解码与校验 | `serializer`、`codec`、`formatter`、`validator` | 表示形式、转换、格式化与校验 |
| 运行服务 | `service`、`provider`、`adapter`、`integration`、`bridge` | 组件协作、外部系统适配与接口桥接 |
| 事件与动作 | `event`、`command`、`task`、`scheduler`、`watcher`、`notification` | 事件、操作、任务、调度、监听与通知 |
| 扩展资源 | `resource`、`policy`、`snapshot`、`report`、`renderer` | 资源、规则、快照、报告和 UI |

`type` 是组件语义标签，不会创建额外进程或引擎；任一角色仍是同样的 class + `start(context)` / `stop()`。依赖只支持同一插件、同一进程。

## 支持的数据格式与文件 API

`formats` 是可选的声明白名单。宿主提供真实读写编解码器：

| 格式 | 扩展名 / MIME | 读取与写入值 |
| --- | --- | --- |
| `json` | `.json` / `application/json` | JSON 值 |
| `jsonl` | `.jsonl`、`.ndjson` | JSON 值数组，每行一条 |
| `csv` | `.csv` / `text/csv` | 对象数组；表头为对象字段 |
| `tsv` | `.tsv` / `text/tab-separated-values` | 对象数组；制表符分列 |
| `text` | `.txt`、`.text`、`.md`、`.log` / `text/plain` | UTF-8 字符串 |
| `binary` | `.bin`、`.dat`、`.blob`、图片/音视频/归档/ PDF 常见扩展名 | `Uint8Array` / `Buffer` |

XML、YAML、TOML、INI 等允许作为角色标签或外部适配器元数据声明的格式不会自动被上述内置编码器解析；需要对应插件自带解析器，并由 `formats` 兼容声明与运行时插件实现保持一致。目前 `formats` 对文件 API 是宿主能力白名单，不等同于对二进制内容做媒体解码。

文件读写经 `context.files`，路径限制在该组件自己的数据子目录：

```javascript
module.exports = class Archive {
    async start(context) {
        await context.files.write("records.jsonl", [{ id: 1 }, { id: 2 }]);
        const records = await context.files.read("records.jsonl");
        context.logger.info("记录数", records.length);
    }
};
```

```typescript
await context.files.write("members.csv", [{ id: "u1", name: "鸢载" }]);
const rows = await context.files.read<Array<{ id: string; name: string }>>("members.csv");
const inventory = await context.files.list();
await context.files.remove("members.csv");
```

`read(name, {format?})` 与 `write(name, value, {format?})` 按扩展名识别，也可显式指定六种内置 codec。`list()` 返回当前组件目录的文件摘要；`remove(name)` 只移除其中一个普通文件。读写限制为 16 MiB/文件，目录列表最多 1000 项；文件名必须为组件目录内的相对路径，禁止越界路径、Windows 保留名与符号链接越权。写入以同目录临时文件替换；组件卸载只清运行资源，不删除文件或 JSON 状态。

Renderer 端 `context.files` 通过宿主异步桥执行同一文件 API，仍按组件命名空间隔离；二进制值通过 Base64 桥传递并还原成 `Uint8Array`。大量媒体不适合频繁走 renderer IPC，应由 main 侧组件处理文件，再提供小型数据服务。

## 生命周期、JSON 状态和上下文

`components/Preferences.cjs`：

```javascript
module.exports = class Preferences {
    async start(context) {
        const state = await context.storage.get();
        context.services.provide("preferences", { label: state.label });
    }
};
```

构造函数仅建立实例状态；计时器、订阅、文件、DOM 等副作用放在 `start`。停用时按依赖逆序调用可选 `stop()`，随后逆序等待登记的资源清理函数。启动失败会尝试 `stop()` 并释放已登记资源。

`context.storage` 是轻量 JSON 对象状态接口；它适合偏好设置与小型状态，不承担任意文本/CSV/二进制文件。`storage.get(defaults)` 按顶层字段合并，优先级为“已保存数据 > 调用方默认值 > 清单初始 data”；`storage.set(object)` 原子替换本组件 JSON 状态文件。损坏 JSON 保留原始字节并返回错误，JSON 无法序列化的根对象在覆盖文件前失败。

数据位置：

- JSON 状态：`data/.irisloader/components/<plugin-id>/<process>/<component-id>.json`
- 独立文件：`data/.irisloader/component-files/<plugin-id>/<process>/<component-id>/`

| 上下文 | 说明 |
| --- | --- |
| `plugin` / `metadata` | 插件 ID、名称、版本、根路径，只读 |
| `component` | 当前组件 id、entry、process、type、formats、依赖与初始 data 副本 |
| `storage.get/set` | 小型 JSON 对象状态 |
| `files.read/write/list/remove` | 有范围限制和大小限制的组件文件适配器 |
| `services.provide/use` | 同插件同进程组件共享服务；注册随 scope 注销 |
| `events.on/emit` | 当前进程事件；监听器自动纳入 scope |
| `logger.info/warn/error/debug` | 带插件和组件标识的日志 |
| `onDispose(fn)` | 登记同步或异步清理函数，逆序执行 |

main 事件包含 `app:ready`、`window:created`、`account:login`。renderer 与 main 各自拥有事件总线和组件实例；不自动跨进程共享服务。

## renderer、刷新与安装

renderer 组件 `export default class`，使用原生 `import()` 执行。把组件需要的依赖构建到 `.mjs` 入口。刷新时旧版本先执行清理；CommonJS 可安全重建的 main 入口可重载，原生 ESM / 原生模块必要时提示重启。窗口关闭会触发 renderer 清理；进程被强制结束时无法等待任意异步工作，重要文件应在操作中及时写入。

旧引擎继续使用 `manifest.json`、MQGA / LiteLoader 接口与原数据路径。一个插件目录不能同时放两种清单。详情见 `ARCHITECTURE.md`、`PACKAGE-TRANSACTIONS.md`、`HOT-RELOAD.md`。
