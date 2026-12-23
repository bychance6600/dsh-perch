# tools/offline

开发期离线评测、迁移校验、统计与测试语料模块（原 `src/`）。

- 不属于插件运行时闭包，`plugin/index.js` 不会加载。
- 只供仓库内 `tools/` 脚本与 `test/rewrite/` 测试使用；保留在此继续给开发/验收用。
- `package.json` 的 `files` 只带 `src/`、`plugin/` 等发布项，`tools/offline/` 不会打进 npm 包。
