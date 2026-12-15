# perch-host-probe

只读 DSH 宿主能力验证探针（tool-003）。不读账本、不写盘、不联网、不发消息；只渲染一个 `main` 面板。

## 安装 / 卸载

- 安装：`plugin_manager` `action: install_bundle`，`target: D:\perch\.worktrees\tool-003\tools\host-probe`（或 DSH **Plugins → Add plugin** 选该目录）。
- 卸载：`plugin_manager` `action: remove_bundle`，`target: perch-host-probe`。
- 临时探针，验证后卸载并确认 profile 恢复；装/跑/截图由 lead 做。

## 打开面板

左侧栏面板列表点探针图标「perch host probe」→ 主区显示面板。注册 `main` keyed 槽位 `perch-host-probe`，不占用 `conversation`。

## 面板 6 块（读法与验证点）

1. **主面板**：应显示「已显示」+ `main` key `perch-host-probe` + 未占用 `conversation`。
2. **尺寸与缩放**：读 `window.innerWidth/innerHeight`、`devicePixelRatio`、面板根 `getBoundingClientRect()` 宽高、刷新次数、与 1440×900 的宽高缩放比；拖窗口应实时变。
3. **会话跳转**：点「尝试会话跳转」→ 显示 `UiWorkspace.openSession` 是否可用、当前会话 id（无则「无目标」）、调用结果/错误；不代发消息；返回 = 再点左侧栏探针图标（浏览器后退不保证切回）。
4. **Canvas**：应看到旋转立方体 + 帧计数递增；切走页签应显示「已停（页签隐藏）」；`getContext("2d")` 为 null 时显示降级文案。
5. **本地资源**：`probe.svg` / `probe.webp` 应显示成功 + 像素尺寸 + 毫秒；CSS 变量应显示 host token（`--dsw-alias-label-primary` / `--dsw-alias-bg-layer-1`）与本地 `--perch-probe-accent` 的值。
6. **移动端（窄窗）**：把窗口缩到 ≤420px，看「是」、横向溢出「否」、flex 换行；手机真机/原生未验证。

## 结构

`package.json` / `cordis.patch.yml` / `index.js`（host 空 `apply`）/ `client.js`（`__ModuleLoader__.load` lazy factory，id=`perch-host-probe`）/ `locale/{en,zh}.json` / `icon.svg` / `assets/probe.{svg,webp}` / `REPORT.md`。

验证结果见 [REPORT.md](REPORT.md)（S2 为「待实跑」骨架，lead 实跑后回填）。
