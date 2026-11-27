# AppAsar Builder 与 IrisLoader 的职责边界

用户提供的参考仓库：
https://github.com/Error1015/LiteLoaderQQNT-AppAsar-Builder

本轮只读核对的提交：`e3480d1e3dc315cf5b45bdfae81c4a601bece7e2`。

## 核对结果

该项目是启动归档构建和部署工具，包名 `create_asar`，版本 `1.0.1`；不提供 IrisLoader 的新旧插件引擎、生命周期或热加载实现。

它的启动模板先解析宿主目录，再调用 `require(loader)`。随后通过 `require.resolve` / `require.cache` 判断原生入口是否需要兜底加载。背景入口模板使用 `process.resourcesPath` 拼接目标，未硬编码本机 QQ 的具体版本目录。

IrisLoader 当前包入口仍为 `src/main.js`，同步建立基础桥并交还 QQ 本体；组件初始化通过单独 Promise 完成。因此与该模板在调用约定上相容，但这里没有运行该构建器，也没有用它替换本机已部署的归档，不能称为该组合已经完成实机验收。

## 需要区分的状态

- 模板打印“宿主已加载”仅代表 `require(loader)` 返回，不等于宿主内部 `ready`、组件运行时、preload、renderer 和设置面板都成功。
- IrisLoader 的启动状态与组件状态应分别读取；界面是否出现仍需要窗口证据。
- 此提交的 README 存在路径优先级描述不一致：一处将常见位置排在构建路径前。源码实际顺序为 `LQ_LOADER` 环境变量 → 构建时路径 → 常见安装位置。
- 该模板的 `resolveLoader()` 只检查候选路径是否存在，未证明该路径就是期望的宿主及版本。部署管理必须另外核对目标包和实际启动状态。

## 本项目的组织方式

保持启动构建器、宿主运行时和插件引擎三个层次分别管理。它可以作为后续启动适配参考，但不将第三方部署脚本放入热加载内核、不在 npm 生命周期中自动修改 QQ，也不为引入它而删除当前备份和已验证入口。

本轮未安装该仓库依赖，未执行其构建/部署/恢复脚本，未修改真实 QQ 入口。

## 源码依据

- README：https://github.com/Error1015/LiteLoaderQQNT-AppAsar-Builder/blob/e3480d1e3dc315cf5b45bdfae81c4a601bece7e2/README.md
- 启动模板：https://github.com/Error1015/LiteLoaderQQNT-AppAsar-Builder/blob/e3480d1e3dc315cf5b45bdfae81c4a601bece7e2/src/app_launcher/index.js
- 背景模板：https://github.com/Error1015/LiteLoaderQQNT-AppAsar-Builder/blob/e3480d1e3dc315cf5b45bdfae81c4a601bece7e2/src/application/background.js
