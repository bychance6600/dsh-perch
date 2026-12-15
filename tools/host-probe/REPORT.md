# host-probe 验证报告（tool-003）

> 状态：**待实跑**。S2 只完成 bundle 与静态自检；以下宿主读数、截图、结论由 lead 装进 desktop profile 实跑后回填，未实测不填「可用」。

## 环境

- DSH 版本：0.3.0-rc.2（`@deepseek-ai/dsh/package.json`）
- 宿主：desktop profile；Web GUI URL：`[待实跑填写]`
- 安装路径：`D:\perch\.worktrees\tool-003\tools\host-probe`
- 安装结果（`application` / `warnings`）：`[待实跑填写]`
- 实跑时间 / 截图路径：`[待实跑填写，如 docs/visual/host-probe-2026-12-15.png 或「未取到 + 原因」]`

## 6 项结论（逐项：结论 / 证据 / 限制）

| # | 项 | 结论 | 证据 | 限制 |
|---|---|---|---|---|
| 1 | 主面板 | 待实跑 | `[main key=perch-host-probe；面板是否显示；conversation 是否未被占用]` | 待实跑 |
| 2 | 尺寸与缩放 | 待实跑 | `[innerWidth×innerHeight / dpr / rect / RO 次数 / 1440×900 缩放比]` | 待实跑 |
| 3 | 会话跳转 | 待实跑 | `[API 是否可用 / 目标会话 id / 调用结果或错误 / 返回方式实测]` | 待实跑 |
| 4 | Canvas | 待实跑 | `[帧计数是否递增 / 切页签是否显示已停 / 是否有降级]` | 待实跑 |
| 5 | 本地资源 | 待实跑 | `[probe.svg 成功与尺寸耗时 / probe.webp 成功与尺寸耗时 / CSS 变量值]` | 待实跑 |
| 6 | 移动端 | 待实跑 | `[窗口宽是否 ≤420px / 横向溢出与否 / 换行]` | 手机真机未验证 |

## 实际尺寸、缩放、导航

- 实际面板尺寸与缩放比：`[待实跑填写]`
- 导航返回方式：`[点击左侧栏探针图标 re-enter / 浏览器后退是否有效——待实跑确认]`
- 可用 API：`UiWorkspace.openSession(target)`（`@deepseek-ai/dsh-client-ui-workspace/src/client/navigation.ts:47`，client 服务 `ctx.uiWorkspace`，见同文件 157–161 行）
- 当前会话 id 来源：`useSessions` 中 `retainedBy.mainView > 0` 的会话（参照 `dsh-client-ui-workspace/src/client/shortcuts.ts:68` 同法）

## 资源加载限制（待实跑确认）

- 本地资源地址：`require.asset('plugins/perch-host-probe/assets/probe.svg')` 与 `.webp`；宿主 route 为 `/plugins/<package>/assets/<path>`，要求 `package.json` exports `"./assets/*": "./assets/*"`（`@deepseek-ai/dsh-client-modules/src/index.ts:1265` 附近）。
- 限制观测：`[CSP 是否拦截 / 离线壳 / 子路径部署——待实跑填写]`

## 清理 / 还原

- 验证后执行 `plugin_manager action=remove_bundle target=perch-host-probe`；确认侧栏图标与面板消失、无残留。
- profile 状态：`[待实跑填写：已卸载 / 暂留原因与恢复步骤]`

## 静态自检（S2 已做）

- `package.json` / `locale/*.json` 经 Node `JSON.parse` 合法；`client.js` / `index.js` 通过 `node --check`。
- 轻量 smoke：模拟 `__ModuleLoader__` / React 跑 factory、两个槽位注册、Canvas 帧计数与隐藏停渲染、会话按钮事件（不替代宿主实跑）。
- `git diff --numstat rewrite..HEAD` 文本总行数：**350**（新增，≤400）；二进制 `probe.webp` 1182 bytes。
- `node --test`：**2523 tests / 2516 pass / 1 fail（已知 Windows EPERM 符号链接）/ 6 skip**，无新增红。
