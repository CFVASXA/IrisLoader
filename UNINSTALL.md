# 组件插件卸载与数据保留

Component 插件现在支持独立卸载，不复用 Legacy 的 slug 删除接口。

```javascript
const result = await IrisLoader.uninstallComponent("iris-welcome");
if (result.ok) console.log(result.recoveryPath, result.receipt);
else console.log(result.error, result.restartRequired);
```

设置页的每个组件插件有“卸载（保留数据）”按钮。成功后该组件插件不再出现在活动列表，renderer 收到更新运行计划后按组件生命周期卸载。

## 执行顺序

1. 校验 ID、原目录归属和当前清单中的身份，拒绝联接、越界目录、双清单冲突或同 ID 目录歧义。
2. 等待 main 组件 `stop()` 与资源清理完成。清理失败时保留插件目录并返回需要重启，不继续移动。
3. 保存该组件插件的停用状态，避免移动失败后自动刷新将其重新启用。
4. 再次验证目录归属，将整个插件目录原子改名到 `plugins/.iris-trash/<唯一标识>/plugin`，不递归删除插件内容。
5. 移除运行登记并通知窗口，新运行计划不再包含该插件。

只接受 `plugins/<插件目录>` 或 `plugins/.iris-components/<插件目录>` 的组件包。目录名可以与组件 ID 不同；会检查清单而不是按名字猜测归属。无效入口路径不会阻止读取清单 ID，但清单 JSON 本身无法解析或 ID 已变时不会移动目录。

## 数据与恢复记录

`data/.irisloader/components/<id>` 中的数据保留。旧插件的数据和旧启停配置不修改；同 ID 的 Legacy 插件不会被删除。

回收目录内的 `receipt.json` 记录组件 ID、原目录、回收目录、时间与执行状态。插件副本不会被自动清理。收据初始状态为 `prepared`，移动成功后更新为 `removed`；若最终收据写入失败但目录已移动，返回成功与 warning，避免把已卸载误报为失败。

设置页提供回收记录列表和“恢复为停用”按钮；也可以通过异步 API 恢复：

```javascript
const recoveries = await IrisLoader.recoveries();
const record = recoveries.records.find(item => item.id === "iris-welcome");
if (record) {
    const result = await IrisLoader.restoreComponent(record.recoveryId);
    console.log(result.disabled, result.warning);
}
```

恢复参数只接受回收目录的 UUID 标识，不接受任意路径。恢复前检查收据、回收副本 ID、清单格式和依赖，确认原目录属于当前宿主管理范围、未占用且没有其他同 ID 组件。原目录或回收链路为联接时拒绝操作。准备阶段的收据若实际存在完整副本，也可在校验通过后恢复；已处理或身份不符的记录不移动文件。

恢复前持久化停用状态，再把回收副本整体改名回原路径。不执行组件代码，不修改组件持久化数据，不刷新或重建其他运行插件。恢复后须明确启用。任何文件或目录占用都不会自动覆盖；移动失败保留副本并允许重试。

恢复成功后收据更新为 `restored`。若最终收据写入失败，但文件已恢复，返回成功和警告，列表不再将缺少副本的旧记录当成可恢复项。回收副本损坏时列表报告错误，修正后才允许恢复。

## 失败和窗口边界

- main 清理失败：不移动文件，报告 `restartRequired`。
- 停用配置写入失败：不移动文件；main 已停止，返回错误。
- 插件目录被占用：目录保留，报告 `stopped:true`，已有停用设置继续生效；可以重试卸载。
- renderer 清理通过窗口更新计划异步执行。卸载 API 不等待所有窗口回报，也不能保证浏览器进程被强制结束时的任意异步操作完成。renderer 的 stop 不应在卸载阶段首次读取已移动的磁盘资源；所需资源应在启动时取得，并及时持久化重要数据。
- 文件移动失败时的 prepared / move-failed 收据可供排查，插件内容仍以实际原目录与回收目录为准。

这套卸载没有修改 QQ 入口归档，也没有删除聊天或账号数据。开发源码中的新能力尚未更新到当前真实 QQ 的运行宿主。
