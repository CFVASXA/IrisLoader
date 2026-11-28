# IrisLoader（鸢载）

**一个 QQNT / Electron 插件宿主，内置两套插件加载体系。** 保留 MQGA / LiteLoader 旧插件接口，同时为新插件提供按组件组织的独立运行时。

> **仓库迁移中**：仓库已由 `MQGA-Modular-Loader` 更名为 `IrisLoader`。当前 `main` 仍是旧版源码；新版 alpha.3 源码已在本地提交，但 GitHub 账号暂停导致 Git 推送返回 403。下面介绍的是已构建并验证的新版，不能据此认定 `main` 已包含全部功能。完整包已上传至未发布的 Release 草稿，源码同步完成前不正式发布。

## 两套加载体系

| | Legacy · 旧插件兼容 | Component · 新组件体系 |
| --- | --- | --- |
| 插件清单 | `manifest.json` | `iris.plugin.json` |
| 代码组织 | 保留原有 `main`、`preload`、`renderer` 入口 | 一组件一类文件，插件自行携带工具与依赖 |
| 接口 | MQGA / LiteLoader 兼容 API 与旧钩子 | 显式组件上下文、服务、事件与独立数据 |
| 生命周期 | 沿用旧契约，不能通用撤销旧插件副作用 | `start(context)`、可选 `stop()`、资源范围逆序清理 |
| 重载 | 同步刷新，明确报告需要重启的模块 | 指定插件重载、renderer 增量更新、可选自动热加载 |

两套引擎在**同一个项目、同一个宿主**中运行。管理接口通过引擎标识区分插件，同名 ID 的运行登记、数据与启停设置分开维护，不强迫旧插件改成新格式。

## alpha.3 新版能力

- **结构拆分**：LegacyRuntime、ComponentRuntime、ManagementApi 和 ComponentSettings 各自承担明确职责，共用依赖校验、文件指纹和刷新调度。
- **自动热加载**：默认关闭；开启后监听 Component 插件，文件连续两轮稳定后刷新，不自动重跑旧插件的初始化。
- **单插件重载**：只重建目标插件，其他插件保留实例；旧实例停止和清理完成后才切换模块缓存。
- **坏更新保护**：清单损坏、入口暂缺、依赖错误或目录读取失败时，保留旧运行实例，分别显示已安装版本与实际运行版本。
- **安装事务**：来源与暂存副本完整复验，检查目录归属；替换失败尝试恢复旧目录。
- **卸载与恢复**：保留组件数据、回收副本及收据；恢复后保持停用，由用户明确启用。
- **资源管理**：提前释放资源去登记，独立事件订阅，关闭阶段阻止迟到管理修改。
- **失败隔离**：日志、错误报告器、窗口通知或单个窗口失效，不应阻断无关组件与窗口。
- **开发支持**：TypeScript SDK、清单 Schema、新旧插件示例、开发文档和带验证门禁的完整包构建。

主进程 ESM 和原生模块不能可靠热替换时仍需重启，不通过反复清缓存冒充热重载。当前新体系支持 main / renderer 组件，未提供跨插件依赖、自动跨进程服务代理或新模型 preload 组件。

## 下载与版本状态

当前准备发布的完整宿主版本：**`0.3.0-alpha.3`**。

[查看版本发布页](https://github.com/CFVASXA/IrisLoader/releases)

完整包已上传至 **Release 草稿**，草稿尚未公开，普通访问者暂时无法下载。待新版源码成功推送并核对发布目标后再发布，避免附件版本与 GitHub 自动生成的 Source code 不一致。

完整包包含源码、运行构建产物、SDK、示例和文档；不含 QQ 客户端、已安装插件、账号数据、运行配置、node_modules 或部署备份。**它不是一键安装 EXE**，运行仍需已有 QQNT / Electron 宿主启动接入。

## 新版组件示例

```json
{
  "schemaVersion": 1,
  "apiVersion": 1,
  "id": "hello",
  "name": "Hello",
  "version": "1.0.0",
  "components": [
    {
      "id": "greeting",
      "process": "main",
      "entry": "components/Greeting.cjs",
      "data": { "message": "Hello, IrisLoader" }
    }
  ]
}
```

`components/Greeting.cjs`：

```javascript
module.exports = class Greeting {
    async start(context) {
        const state = await context.storage.get();
        context.logger.info(state.message);
        const timer = setInterval(() => context.logger.debug("tick"), 1000);
        context.onDispose(() => clearInterval(timer));
    }
};
```

组件可以拆成数据、服务、行为和界面等独立类。服务通过上下文显式注册，工具随插件提供；宿主不在启动过程中临时下载依赖。

## 新版开发验证

以下命令对应完整新版源码，**当前旧 main 迁移完成前不保证具备全部命令**。

```powershell
npm ci --ignore-scripts --no-audit --no-fund
npm run test:sdk
npm run build
npm test
npm run test:release
npm run release
```

开发验证需要 Node.js 22+；SDK 编译使用固定 TypeScript 5.9.3。打包器测试和完整发布需要 Python 3.10+。运行插件宿主本身不需要 TypeScript 或 Python。

## 已验证范围

最新版同步副本已在 Windows / Node.js 26 环境通过：

- **286 项 Node 运行时测试**。
- **8 项打包器隔离测试**。
- SDK 严格编译及双 renderer 构建。
- 发布归档逐文件 SHA256 检查。

测试包括模拟 Electron / DOM、临时目录和真实 CommonJS / ESM 文件，不等于真实 QQ 全版本兼容认证。alpha.3 尚未完成真实 QQ 设置页和全部第三方插件实机验收；早期版本曾启动成功的记录不作为新版验收结果。

## 项目与来源

本项目延续原模块化加载器的 Git 历史，品牌统一为 **IrisLoader（鸢载）**。MQGA / LiteLoader 名称保留在兼容接口和来源声明中。安装器、启动归档构建器与插件运行时分别承担不同职责。

MIT License。旧兼容实现与设置组件来源包含 MakeQQGreatAgain / LiteLoaderQQNT，具体声明见仓库许可证和源码注释。历史重写源码仍可通过 Git 历史查看。
