# 宿主代码升级和回滚

工具只更新已安装宿主的 `package.json` 和 `src/` 内代码，不修改 QQ 入口、QQ 原生文件、插件目录、运行数据或日志。不自动结束进程，也不自动启动或登录 QQ。

## 从发布 ZIP 升级

推荐使用下载的完整宿主包，而不是复制可能继续变化的开发目录：

```powershell
python -I scripts/install-release.py --archive "release/具体版本-electron-host.zip" --target "D:\LiteLoaderQQNT" --sha256 "发布页记录的完整SHA256"
```

默认只读预览。确认并正常退出 QQ 后，在相同命令末尾加 `--apply`。工具捕获 ZIP 副本，先验证预期下载哈希、条目集合、逐文件哈希、版本及包内测试汇总，再只提取 package.json / src 到临时目录，交给同一升级事务。它不会运行附件中的 Python 或 Node 脚本，不会从包中复制插件和数据。正常升级和回滚仍要求 QQ 已退出。

不安全的 ZIP 路径、驱动器路径、重复条目和特殊文件/联接条目拒绝。包内哈希不是签名认证，`--sha256` 应取自可信发布记录；自行重写清单不能证明包来源。`realElectronValidated` 与 `liveQQValidated` 仅反映附带证据，不代表目标客户端已验收。

成功写入后返回本地收据路径，按下面回滚流程使用。当前实际部署只做了包预览，未执行 apply。

## 预览

```powershell
python -I scripts/host-upgrade.py upgrade --target "D:\LiteLoaderQQNT"
```

默认只读列出计划、当前/目标版本、文件哈希与 QQ 是否运行，不产生备份或安装收据。来源必须为名为 irisloader 的包，目标必须为已识别的 irisloader 或 mqga 宿主；目录不能互相嵌套或重定向。

## 应用

先正常退出全部 QQ 进程，包括托盘实例，再执行：

```powershell
python -I scripts/host-upgrade.py upgrade --target "D:\LiteLoaderQQNT" --apply
```

可用 `--source` 指定解包后的源码根，用 `--backup-root` 指定备份目录。备份必须放在活动宿主目录之外。默认备份位于调用脚本所属项目的 `deployment-backups/`，成功后打印 `receipt.json` 路径。

工具在写入前和备份后检查 QQ 进程，阻止活动宿主文件被替换。它不具备阻止其他程序在操作期间启动 QQ 的系统锁，执行过程中不要手动启动 QQ。

## 事务和数据保留

- 只接受 package.json 与 src 下非私有的普通代码路径；联接或越界路径拒绝。
- 必需的 main、preload 和两套 renderer bundle 必须存在且非空。
- 每个现存文件先完整备份并核对哈希；来源和目标在计划后发生变化则中止。
- 每次替换先将意图写入收据，再经同目录临时文件原子替换；完成后核对目标哈希。
- 部分失败按逆序恢复已尝试写入的代码；后续编辑过的目标不被静默覆盖，回滚失败路径写入收据。
- 不删除旧宿主额外文件。插件和数据原路径保留；升级不等于旧包文件的精确镜像清理。

收据状态 `installed-awaiting-restart` 表示文件更新完成，尚未证明新进程启动成功；需要重新启动宿主并读取当前版本及真实页面状态。

## 回滚

先预览：

```powershell
python -I scripts/host-upgrade.py rollback --receipt "D:\备份目录\receipt.json"
```

确认后正常退出 QQ，再执行：

```powershell
python -I scripts/host-upgrade.py rollback --receipt "D:\备份目录\receipt.json" --apply
```

回滚核对收据格式、事务状态、绝对目标路径、规范代码路径、每项完整哈希以及 applied 列表；重复记录或缺失/异常字段在恢复前拒绝。随后核对备份哈希和所有目标文件；有后续编辑时在开始恢复前拒绝，不覆盖新修改。仅移除本次新增且哈希仍为本次安装值的代码文件，不删除用户数据。部分恢复中断可按同一收据再次运行；已恢复的文件根据旧哈希识别，不重复覆盖。不要手动改写收据路径或备份文件。

收据是本地恢复记录，不是签名证书。工具用于受信任的本地备份；恶意篡改的配置文件不能凭借哈希字段获得可信身份。

## 验证结果

`npm run test:upgrade` 运行临时目录测试，覆盖默认预览、活动 QQ 阻断、成功升级、精确恢复、部分失败回滚、后续编辑保护、备份篡改、路径边界和恢复重试。

当前正式版开发已通过 13 项隔离事务测试。真实部署目录仅做过预览，确认从 alpha.1 升级到开发源码将更新 69 个代码文件，未修改插件、数据和实际宿主代码。真实写入和启动验收仍未完成。
