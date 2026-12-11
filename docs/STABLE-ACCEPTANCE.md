# 正式版验收进度

当前工作分支以 alpha.3 为开发基线。正式版必须由验收结果决定，不能只删除版本后缀。

## 已建立的真实 Electron 验收

```powershell
python -I scripts/test-electron.py --electron "完整路径\electron.exe"
```

使用独立安装的 Electron，不将 QQ.exe 作为这个命令的运行时。脚本不下载程序，不修改 QQ 安装，不读取账号或聊天数据。测试在临时 profile 中生成两个无业务行为的插件和最小设置页 DOM 骨架，调用项目真实的 host、hooks、preload、LegacyRuntime、ComponentEngine 和两套 bundle。

真实窗口开启 sandbox、contextIsolation，关闭 nodeIntegration，验证：

1. 旧插件 main 加载。
2. 新组件 main 加载。
3. 真实沙箱 preload 下两套 renderer 执行。
4. 组件数据跨 IPC 读写。
5. 页面没有 Node require。
6. IrisLoader 设置侧栏建立。
7. 正式组件设置列表加载。
8. 正式旧插件设置列表加载。
9. 点击侧栏后内容可见。
10. 停用新组件后 DOM 被清理。
11. 旧插件界面不受停用新组件影响。
12. 重新启用后只存在一个组件 DOM。

13. 页面 API 开启自动热加载。
14. 页面 API 关闭自动热加载。
15. 页面 API 定向重载返回成功。
16. 重载后 renderer DOM 唯一。
17. 页面 API 卸载并保留数据。
18. 卸载后 DOM 被清理。
19. 页面 API 可列举回收记录。
20. 页面 API 恢复后保持停用。
21. 恢复不执行 renderer。
22. 明确重新启用后 DOM 唯一。
23. 旧插件 DOM 在完整管理周期后仍存在。
24. 临时插件文件修改经自动监听更新真实 renderer。
25. 文件自动热加载不重复创建 DOM。

本机 Electron 35.7.5 / Node 22.16.0 已使用当前 GitHub 副本的源码指纹实测通过上述 25 项，退出码为 0；报告 runId 为 `2cbd2d29-22e3-456e-ad7e-8d723ab8a316`，源码 SHA256 为 `24b86239e14ea581746ade76087938c68bd6f4e423778c181ae830172d991379`。页面管理操作调用正式的 ManagementApi、EngineRegistry、ReloadCoordinator 和 PluginWatcher，通过实际 preload 异步桥传输，不是主进程直接调用来代替页面 API。报告保存在 `verification/electron-smoke.json`，控制台日志分别保存；每次运行使用唯一 runId，校验退出码和必需检查，防止复用旧报告。运行器会移除继承的 ELECTRON_RUN_AS_NODE，避免将 GUI 验收误运行为 Node 脚本。

运行器在开始前计算 package.json、全部 src 文件和 Electron 验收脚本的 SHA256 清单指纹，写入本次环境并由 Electron 报告返回。运行结束后重新计算源码指纹，只有前后相同、报告指纹匹配且 runId 为本次运行才通过。修改代码或构建产物后必须重新验收，不能沿用旧报告。6 项报告门禁隔离测试覆盖旧身份、缺项、重复、失败标记、运行时与时间字段、输入联接以及指纹变化，已接入发布流程。

这使用真实 Chromium/Electron，但设置容器骨架由测试提供，不代表真实 QQ 的 DOM 版本兼容。Electron 44 的结果也不能直接证明 QQ 所用 Electron 版本通过。临时 profile 保留用于排查；其中仅包含生成的测试插件和测试数据。

## 已建立的宿主升级与回滚

`scripts/host-upgrade.py` 默认只读预览，实际更新要求正常退出 QQ；只更新 package.json 和 src，完整备份、逐文件哈希校验及原子替换，不移动插件/数据目录或修改 QQ 入口。失败恢复、后续编辑保护、收据边界与恢复重试已通过 **13 项隔离测试**，发布门禁已接入；另有 **8 项打包器测试**通过。使用说明见 `docs/HOST-UPGRADE.md`。

从发布 ZIP 升级已提供 `scripts/install-release.py`，先捕获下载副本并验证预期 SHA256、全部条目哈希、版本与测试汇总，再仅提取代码交给同一升级事务，不执行附件脚本。8 项归档安装测试和 9 项打包器测试已通过并接入发布门禁。真实目标仅做过来自 Electron 验证包的只读预览，报告 `realElectronValidated:true`、`liveQQValidated:false`，QQ 仍在运行，未执行 apply。

实际 `D:\LiteLoaderQQNT` 仅完成只读计划预览：alpha.1 → alpha.3 开发源码，69 个代码文件，用户数据变更为零。当时 QQ 正在运行，未执行 apply。该预览不是实际升级或回滚验收。

当前目标机已更新并运行 QQ `9.9.38-55173`（主进程启动参数指向 `versions/9.9.38-55173/resources/app/application.asar/background.js`）。该安装布局没有旧构建器预期的 `resources/app.asar`，当前版本 `application.asar` SHA256 为 `76caeae06d8a55d243351ac7a394a8d49648bf1ffc333dab7c73f587e6bdec05`。版本专用注入器仍锁定 QQ `9.9.37-54395` 及其归档哈希，本次没有将旧注入器套用到新版本。新版本实际 QQ 设置页、引擎启停/重载及原生后台转发尚未验证，`liveQQValidated` 必须保持 false。

## 正式发布前剩余门禁

- 在 QQ 正常退出后，完成新宿主升级/备份/回滚验收，不在旧进程中覆盖代码后冒称新版本已运行。
- 检查真实 QQ 设置侧栏、Legacy 列表、Component 列表和实际窗口状态。
- 使用可回滚的无业务测试组件验证真实 QQ 中的启停与重载，记录版本、执行代次及清理结果。
- 主分支与实际打包源码一致，SDK、完整 Node 回归、打包器测试和独立解包验收全部通过。
- 明确本次验证的 QQ / Electron 版本范围。未测试的平台与插件不声称通用兼容。

已有 alpha.1 曾在真实 QQ 启动成功，但不作为本版设置页或完整功能验收。当前真实 QQ 仍运行旧部署，不能把本报告当作新正式版已完成部署。
