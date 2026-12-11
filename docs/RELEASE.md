# 宿主发布包

发布脚本只生成可审阅的宿主包，不修改 QQ、宿主部署目录或任何用户数据。

```powershell
npm run release
```

需要 Node.js、已安装的构建依赖，以及 Python 3.10+。Python 仅用于开发打包，不是插件宿主运行依赖。

直接运行也可指定输出目录：

```powershell
python -I scripts/release.py --out release
```

需要生成附带真实 Electron 证据的包时，指定独立安装的运行时：

```powershell
python -I scripts/release.py --electron "D:\IrisLoader-Electron-Tools\node_modules\electron\dist\electron.exe"
```

该模式在重建与完整回归之后重新启动隔离 Electron 验收，并在打包前复核报告的源码指纹。包内附带 `verification/electron-smoke.json`，`release-info.json` 标记 `realElectronValidated:true` 并记录版本和检查数量；文件名额外包含 `-electron-host.zip`，不会误复用仅模拟测试的包。未指定此参数时不会读取历史 Electron 报告，标记为 false。两种模式都保持 `liveQQValidated:false`，直到另行完成 QQ 实机验收。

## 必须通过的检查

- `package.json` 与 lockfile 的包名、根版本和包版本一致。
- 打包器自身的隔离测试通过。
- 固定 TypeScript 编译器严格检查 SDK 与正确/错误用例（`npm run test:sdk`），失败时不发布。
- 两套 renderer 重新构建成功。
- main、preload、两套 bundle 均通过 `node --check`。
- 完整 Node 回归运行后，TAP 汇总只有一份、至少一项测试、全部通过且没有失败、取消、跳过或 TODO。
- 所有必须的入口与 bundle 文件存在且非空。
- ZIP CRC、条目集合、逐文件字节数与 SHA256 全部一致。

## 包含范围

固定根文件：包定义、lockfile、README、NOTICE 和 LICENSE。

白名单目录：`src`、`examples`、`sdk`、`schemas`、`scripts`、`docs`、`tests`。递归遍历排除隐藏项、node_modules、data、logs、plugins、release、收据、部署备份、修复备份、Python 缓存、临时文件、旧日志和旧 ZIP。遇到链接文件或链接目录直接拒绝，不跟随外部文件。

只附上本次构建和 Node 测试输出，不把积累的历史运行日志打进包。`release-info.json` 包含版本、源码指纹、两套引擎和测试汇总，明确 `liveQQValidated:false`；`SHA256SUMS.json` 列出包内文件字节数和哈希。

## 身份与重复执行

文件名包含包版本及源码清单 SHA256 的前 12 位。源码、文档或测试发生变化时得到新文件名；旧包保留。同一份输入重新打包时，如果同名旧包的完整性和发布身份均一致，复用旧包，不覆盖其验证记录。

ZIP 内固定条目时间以减少无关差异，但测试日志含执行时长等运行数据，因此不承诺不同执行的 ZIP 字节完全相同。SHA256 用于一致性校验，不是发布者签名或来源认证。

## 验证已有包

```powershell
python -I -c "import runpy; from pathlib import Path; m=runpy.run_path('scripts/release.py'); print(m['verify_archive'](Path('release/具体文件名-host.zip')))"
```

验证发现文件缺失、篡改、重复条目或不安全路径时返回错误。该命令不执行包内插件代码。

## 实机范围

包内 Node 测试使用模拟 Electron / DOM、临时目录与原生模块样本，不能证明真实 QQ 全版本兼容。发布包保留 alpha 标识；实际部署、重启、设置面板及具体第三方插件仍需单独验收。
