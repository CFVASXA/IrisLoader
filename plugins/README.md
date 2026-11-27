将实际使用的插件放在这里；源码仓库不发布用户插件和配置。

- Legacy 示例：`examples/legacy/hello`，使用 `manifest.json`。
- Component 示例：`examples/component/welcome`，使用 `iris.plugin.json`。
- 通过管理接口安装的新组件会写入 `plugins/.iris-components/<id>`。

不要把两个清单放在同一个插件根。卸载的组件在本地 `.iris-trash` 中保留副本与收据，这些内容不提交到 Git。
