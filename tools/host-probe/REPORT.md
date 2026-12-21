# host-probe 验证报告（tool-003）

> 状态：**已实跑**（lead，2026-12-15）。宿主读数、截图、结论见下；未实测项照实标「未验证」。

## 环境

- DSH 版本：0.3.0-rc.2（`@deepseek-ai/dsh/package.json`）
- 宿主：desktop profile（`C:\Users\by_ch\.dsh\profiles\desktop`）；桌面 App 窗口（进程 `DeepSeek Harness`，窗口 1296×828 时 `innerWidth×innerHeight`=1280×820、DPR 1）
- 取证方式：OS 窗口截图（Win32 `PrintWindow`）——本会话无浏览器控制工具；Web GUI 直接 HTTP GET 为 401，未用其截屏
- 安装路径：`D:\perch\.worktrees\tool-003\tools\host-probe`
- 安装结果（`plugin_manager install_bundle`）：`application: "applied"`、`warnings: []`、`enabled: true`
- 实跑时间：2026-12-15 14:0x（+08:00）；截图：`docs/visual/host-probe-2026-12-15.png`（1–4 块）、`host-probe-2026-12-15-sections5-6.png`（5–6 块）、`host-probe-2026-12-15-narrow.png`（窄窗 536×820）

## 6 项结论

| # | 项 | 结论 | 证据 | 限制 |
|---|---|---|---|---|
| 1 | 主面板 | **可用** | `main` key=`perch-host-probe` 已挂载；侧栏自动出现探针条目（`sidebar.panellist`），点击后主区显示探针面板；未占 `conversation`（切回会话后对话正常） | 只实测 desktop App 窗口，未测 Web 浏览器直连 |
| 2 | 尺寸与缩放 | **可用** | 1280×820 / DPR 1 / 面板 rect 1000×780 / 缩放比 宽 0.694 高 0.867（面板内容区 1000×780 相对 1440×900 设计坐标）；拖窗后 `ResizeObserver` 更新 2→11 次 | 缩放比是面板 rect ÷ 设计坐标（非 innerWidth 口径、非 CSS 缩放） |
| 3 | 会话跳转 | **可用** | `ctx.uiWorkspace.openSession` 可用；目标 `session-f7cc8dde-18e7-4c24-b407-9745c7380ae7`；点「尝试会话跳转」后主区切到该会话（截图 `tmp-dsh-jump`）；**返回**=再点左侧栏探针图标（验证：回到探针，状态重置为「未调用」） | 跳转即切页，按钮的「结果」文本未在切换前截到（页面重进后状态重置）；未代发消息 |
| 4 | Canvas | **可用（隐藏即停未取得实跑静态证据）** | Canvas 2D 手写 3D 投影正常绘制；帧计数递增（207 → 2654 → 7474）；`getContext('2d')` 失败降级路径已写 | 面板文案里的「隐藏即停」是代码路径（`visibilitychange`）+ S2 冒烟模拟；宿主实机最小化未截到停帧瞬间（未验证） |
| 5 | 本地资源 | **可用（Web 页本地路由）** | `probe.svg` 成功 120×88 约 15ms；`probe.webp` 成功 96×72 约 14ms；CSS 变量可读：host label=`#0f1115`、host bg=`#fff`、本地 accent=`#0f1115`；路径 `require.asset('plugins/<pkg>/assets/...')` → `/plugins/.../assets/...` | 仅测 desktop 内嵌 Web 页；CSP/离线壳/子路径部署未验证 |
| 6 | 移动端 | **未验证（窄窗受限）** | 窄窗实测：窗口最小宽 536（`inner` 520×812、面板 rect 520×772、DPR 1、缩放比 0.361/0.858）；520px 下无横向溢出、`flex-wrap` 生效、侧栏收为图标，面板可读 | 窗口最小宽 536，缩不到 ≤420px，故「≤420px」分支未验证；手机真机/原生未测、未验证 |

## 实际尺寸、缩放、导航

- 宽窗：窗口 1296×828 → inner 1280×820；面板 1000×780；相对 1440×900 缩放 0.694 / 0.867。
- 窄窗：窗口 536×820 → inner 520×812；面板 520×772；相对 1440×900 缩放 0.361 / 0.858；最小窗宽 536。
- 导航返回：再点左侧栏「perch host probe」图标（回到 `main` 面板）；**浏览器后退不保证切回**；跳转 API `ctx.uiWorkspace.openSession(target)` 实测可用。
- 当前会话 id 来源：`useSessions` 里 `retainedBy.mainView > 0` 的会话。

## 资源加载限制

- 本地资源走 `require.asset('plugins/perch-host-probe/assets/probe.svg')`（host route `/plugins/<pkg>/assets/...`；需 `package.json` exports `"./assets/*": "./assets/*"`），桌面内嵌 Web 页可加载 SVG 与 WebP。
- 未验证：部署 CSP、离线壳、子路径部署、跨域/外链资源（探针不联网）。

## 清理 / 还原

- 已执行 `plugin_manager action=remove_bundle target=perch-host-probe`（`application: applied`）。
- 还原核对：`package.json` sha256 与安装前一致（`A454AD0B…C07C0F`）、`cordis.patch.yml` sha256 一致（`599B53A8…14BEE0`）、`node_modules` 目录清单与安装前一致、`node_modules\perch-host-probe` 不存在、`package.json` 无 `perch-host-probe` 字样；侧栏条目与面板消失（主区回到会话）。**无残留**。

## 静态自检（S2 已做）

- `package.json` / `locale/*.json` 经 Node `JSON.parse` 合法；`client.js` / `index.js` 通过 `node --check`。
- 轻量 smoke：模拟 `__ModuleLoader__` / React 跑 factory、两个槽位注册、Canvas 帧计数与隐藏停渲染、会话按钮事件（不替代宿主实跑）。
- `node --test`：仅已知 EPERM 1 红，无新增红。
