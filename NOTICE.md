# 来源与致谢

## 代码

1.x 的 `plugin/`、`src/` 按九层重写，`LICENSE` 只保留本项目（bychance6600）的 MIT 版权行。仓库里的 `lib/` 是旧 0.6.x 线源码留档，**不进 1.x 的 npm 包**；旧线的来源记录在 `CHANGELOG.md`，旧线源码与早期参考过的同人项目版权归原作者，按 MIT 许可保留。`install.ps1` 与 `tools/setup-ffmpeg.mjs` 保留为本项目的安装/资产脚本并随 npm 包分发。

第三方源码为 **uqr@0.1.2**（MIT，Anthony Fu）：

- `lib/vendor/uqr.mjs`：旧 0.6.x 线留档，只在仓库里，不进 npm 包。
- `src/vendor/uqr.mjs`：rewrite 用的同一版本副本，只用于在本地把 B 站扫码登录链接渲染成 SVG 二维码；随 npm 包分发，不联网，不构成运行时依赖——`package.json` 的三个依赖字段永远是 `{}`。

rewrite npm 包不含 `lib/`、旧 0.6.x 源码或旧工具链。

## 理论引用

原理页引用了 Kolb / Piaget / Bowlby / Erikson / Festinger / Bartlett / Dewey / Schön 的理论，属思想引用，页底标注了作者与年份；不含他人代码或原文。

## 美术资源

界面里的示意图为本项目自绘，随本仓库以同一许可授权。头像由用户自行上传（存在 `~/.dsh-perch/avatar.<ext>`），不入库。
