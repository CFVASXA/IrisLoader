# IrisLoader（鸢载）

[源码仓库](https://github.com/CFVASXA/IrisLoader) · [版本下载](https://github.com/CFVASXA/IrisLoader/releases) · [新组件开发](docs/COMPONENTS.md) · [热加载说明](docs/HOT-RELOAD.md) · [完整变更](docs/CHANGELOG.md)

**一个宿主，两套插件体系。** Legacy 延续现有 MQGA / LiteLoader 插件契约；Component 面向新插件，以独立组件类、显式依赖和资源生命周期组织功能。

完整宿主包包含运行所需的构建脚本产物、源码、SDK、示例和文档，不是 QQ 安装程序或独立桌面 EXE。使用前需已有宿主启动接入；普通 Node 不能直接运行 Electron 宿主入口。发布版本与验收结果以附件内的 `release-info.json` 为准。

一个 QQNT / Electron 插件宿主，内置 **Legacy 兼容引擎**和 **Component 组件引擎**。当前版本 `0.3.0-alpha.3`。

| 加载体系 | 插件清单 | 作者写法 | 生命周期 |
| --- | --- | --- | --- |
| Legacy | `manifest.json` | 保留 MQGA / LiteLoader 的 main、preload、renderer 入口和现有 API | 原有钩子；无法通用热卸载的副作用提示重启 |
| Component | `iris.plugin.json` | 一组件一类文件；插件自带工具；显式组件依赖和数据 | 每组件独立 start、stop、数据和资源清理范围 |

两套引擎在同一宿主中运行，统一管理接口使用 `legacy` / `component` 标识。旧插件继续读取原配置目录；新组件的数据存储在 `data/.irisloader`，不会覆盖同 ID 的旧插件数据。

## 开发和验证

需要 Node.js 22 或更新版本。运行已有测试不需要安装第三方包；重建 renderer 使用固定版本 esbuild。

```powershell
npm ci --ignore-scripts --no-audit --no-fund
npm run build
npm test
```

需要打包时另需 Python 3.10 或更新版本，执行 `npm run release`。该命令先运行打包器测试、重建两套 renderer、检查入口语法，再跑完整 Node 回归；全部通过后生成带源码指纹的 ZIP，文件名形如 `IrisLoader-0.3.0-alpha.3-<指纹>-host.zip`。归档包含源码、运行产物、SDK、示例、文档及本次验证输出，不含已安装插件、运行配置、账号数据、node_modules 或部署备份。详情见 `docs/RELEASE.md`。它只生成宿主包，不自动部署到 QQ。

宿主入口为 `src/main.js`；由已配置的 QQNT 宿主启动链调用。直接在普通 Node 中运行该入口不会获得 Electron 环境。

已有数据目录保持不变。新环境变量 `IRISLOADER_PROFILE` 优先于兼容变量 `MQGA_PROFILE`。`IRISLOADER_SAFE_MODE=1` 或旧 `MQGA_SAFE_MODE=1` 跳过两套体系的插件；单独关闭 Legacy 的旧总开关不关闭组件引擎。

## 插件位置和示例

- 旧插件仍放在 `plugins/<旧目录名>/manifest.json`。
- 组件插件可以放在 `plugins/<目录名>/iris.plugin.json`。通过宿主安装功能安装的组件包放入 `plugins/.iris-components/<id>/`。
- 同一个插件根目录存在两种清单时拒绝加载；同一组件 ID 出现在多个目录时报告歧义。
- `examples/legacy/hello` 是旧插件示例。
- `examples/component/welcome` 包含三个类文件：数据组件、服务组件和 renderer 界面组件，另带一个插件自己的工具模块。

设置页侧栏名称为 **IrisLoader 鸢载**，内部将 Legacy 旧插件与 Component 新组件分区展示。新组件列表提供刷新、启停、单插件重载、保留数据卸载和自动热加载开关，并分别列出 main 与各 renderer 的状态。卸载将已识别的插件目录移入回收区而不删除数据，详见 `docs/UNINSTALL.md`。

自动热加载默认关闭，仅监听 Component 插件；连续两轮文件快照稳定后执行刷新。调度器合并同轮请求、串行处理后续变化。详情见 `docs/HOT-RELOAD.md`。

详细接口见 `docs/COMPONENTS.md`，类职责见 `docs/ARCHITECTURE.md`，TypeScript 类型定义见 `sdk/irisloader.d.ts`，清单结构见 `schemas/iris.plugin.schema.json`。

## 已验证范围

测试覆盖旧兼容基线、组件依赖与服务、数据隔离、失败清理、并发启停、包格式分流、主入口双引擎共存、原生 ESM renderer 示例和窗口状态回报。测试使用模拟 Electron / DOM 和临时目录，没有登录 QQ 或读取聊天资料。

当前源码覆盖 **286 项 Node 回归**，并提供 **8 项打包器隔离测试**；SDK 严格编译、双 renderer 构建及入口语法检查均已验证。最终发布流程会重新执行这些门禁，完整输出位于 `verification/release-tests.log`、`verification/release-packaging-tests.log` 与 `verification/release-build.log`，包内结果以 `release-info.json` 为准。

累计变更与已完成范围见 `docs/CHANGELOG.md`。管理状态区分已安装 `version`、实际 `runningVersion` 和 `closing`，不把源码验证或旧版运行记录当成本版真实 QQ 验收。

完整 SDK 区分主进程原生 API 与页面异步桥，覆盖重载、卸载、恢复、窗口状态和结构化失败；`npm run test:sdk` 使用固定 TypeScript 5.9.3 严格编译正反用例并已通过。开发说明见 `docs/SDK.md`；组件包事务见 `docs/PACKAGE-TRANSACTIONS.md`。

Component 回收记录现可在设置页按“恢复为停用”还原；目录占用、身份冲突或坏副本不会被自动覆盖，详见 `docs/UNINSTALL.md`。alpha.1 / alpha.2 历史包保留；alpha.3 是本次固定交付版，各次生成仍通过内容指纹区分，不覆盖历史包。当前包内 `release-info.json` 和 `verification/release-tests.log` 记录本次实际门禁结果，完整发布流程还包含 SDK 严格编译与打包器隔离测试。

旧插件执行、同步刷新和钩子分发已从主入口移入独立的 `LegacyRuntime`，两套引擎各自拥有运行时，主入口主要承担组装和桥接。

Component 列表提供单独“重载”：目标插件重建实例，其他插件保持运行；等待重启的 ESM / 原生插件保留旧界面。接口与边界见 `docs/HOT-RELOAD.md`。用户提供的 AppAsar Builder 已完成源码接口对照，记录在 `docs/STARTUP-COMPATIBILITY.md`，未将其安装脚本并入加载器。

先前版本已部署至真实 QQ 的 `D:\LiteLoaderQQNT`，并确认宿主启动成功。本轮热加载改动尚未更新运行部署；真实 QQ 设置窗口和全部第三方插件的兼容验收仍未完成，继续保留 alpha 标记。

主进程 ESM 或原生模块的代码更新需要重启。renderer 入口应提供打包后的 `.mjs`；依赖库随插件构建产物提供，不在启动时临时下载。

## 工作副本和许可

本仓库沿用模块化加载器的 Git 历史，当前名称为 IrisLoader。旧重复代码已合并到 Legacy 兼容引擎；用户数据、本机迁移清单与部署备份不进入公开仓库。

MIT。旧兼容代码及设置组件保留各自来源，见 `LICENSE` 和 `NOTICE.md`。
