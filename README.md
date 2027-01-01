# 🐦 dsh-perch

**换了模型，还要从头认识吗？**

<p align="center"><a href="https://github.com/bychance6600/dsh-perch"><img src="https://raw.githubusercontent.com/bychance6600/dsh-perch/main/docs/promo/social-card.webp" width="100%" alt="dsh-perch 分享海报：换什么模型，她还是她" /></a></p>

<p align="center"><img src="https://img.shields.io/github/stars/bychance6600/dsh-perch?style=flat" alt="GitHub stars" /> <img src="https://img.shields.io/npm/v/dsh-perch" alt="npm version" /> <img src="https://img.shields.io/badge/release-v1.4.2-6a5acd" alt="release" /> <img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license" /></p>

<p align="center"><strong>只追加账本</strong>　·　<strong>换模型不换她</strong>　·　<strong>权限与出处可审</strong></p>

<p align="center"><a href="README.en.md">English</a>　·　<a href="https://github.com/bychance6600/dsh-perch">进入仓库</a>　·　<a href="https://raw.githack.com/bychance6600/dsh-perch/main/docs/promo/interactive-demo.html">打开交互导览</a></p>

**dsh-perch 是给 DeepSeek Harness（DSH）用的零第三方依赖插件**：没有性格滑条、好感度数字或人格提示词；她的经历留在本地一个只追加的事件流里，模型换了、房间换了，发生过的事仍在，她只能从经历里长出来。适合想让 AI 记得彼此发生过什么、并且能查出处的人。

## 快速开始

**前置条件**：DSH `>=0.2.0-rc.1` 与 Node `>=22`；npm 包名 `dsh-perch`。数据默认放在 `~/.dsh-perch`（Windows：`C:\Users\<你>\.dsh-perch`，可用环境变量 `DSH_PERCH_HOME` 改），账本是 `<数据目录>/ledger/events.jsonl`。默认入口是 DSH 会话；QQ、看世界、B 站/抖音登录和语音是按宿主与本机资产启用的可选入口。

**安装**（选一种，装完重启宿主）：

1. **Windows 一键脚本**：在仓库目录运行
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\install.ps1
   ```
   它会找 DSH profile（默认 `desktop`，可加 `-Profile`）、用 pnpm 把插件装进 profile，并把 `"dsh-perch"` 写进该 profile `package.json` 的 `dsh.profile.bundles`。可选参数：`-LocalPath <仓库目录>` 装本地源码，`-FfmpegZip <ffmpeg.zip>` 顺带装 ffmpeg，`-DryRun` 只预览不改。
2. **手动装进 profile**：进入 DSH 的 profile 目录（默认 `~/.dsh/profiles/desktop`），安装包，再把 `"dsh-perch"` 加进该目录 `package.json` 的 `dsh.profile.bundles` 数组：
   ```bash
   cd ~/.dsh/profiles/desktop
   pnpm add dsh-perch   # 用 npm 的换成：npm install dsh-perch
   ```
3. **重启 DSH**（运行中的包文件不会热替换）。第一次启动会在数据目录默认建屋，入口页会提示当前还没绑定会话；按宿主提示进入「跟她说话」或继续 DSH 会话，说一句话即可。

**ffmpeg（可选，只有「看画面」要用）**：npm 包会带上打包机已有的 `bin/` ffmpeg（1.4.2 含 `bin/win32-x64/ffmpeg.exe`）；缺 ffmpeg 时可在仓库或安装目录运行 `node tools/setup-ffmpeg.mjs <ffmpeg.zip>`，或用 `install.ps1 -FfmpegZip <ffmpeg.zip>`。缺它时插件照常可用，只是「看画面」降级。

## 她不是一段提示词

她不是助手，也不是角色扮演。很多 AI 产品把“她是谁”藏在一段提示词里。dsh-perch 把经历留在本地的只追加事件流里。她说过什么、看见什么、什么时候改了主意，都有出处可追。模型可以换，房间可以换，已经发生过的事仍然在这里。

人格不设配置菜单。这不是把聊天记录换个名字。事实层只追加，记忆与关系是可重建的派生物。没有「你是一个温柔的…」可以填，也没有性格滑条、好感度数字或人设输入框。她的样子只能从经历里长出来。

## 看见她正在长大

主视觉用星图承接“她带着过去继续往前走”。图中的日期、事件、人物和实体是匿名合成数据。

<p align="center"><img src="https://raw.githubusercontent.com/bychance6600/dsh-perch/main/docs/promo/screenshots/star-map.webp" width="100%" alt="合成数据下的星图工作台" /></p>

下面四张来自同一份合成导览，展示能被打开、追问、检查的界面密度。

<p align="center"><img src="https://raw.githubusercontent.com/bychance6600/dsh-perch/main/docs/promo/screenshots/today.webp" width="49%" alt="今天页面中的带时间与证据标签的事件" /><img src="https://raw.githubusercontent.com/bychance6600/dsh-perch/main/docs/promo/screenshots/entities.webp" width="49%" alt="实体页面中的人物、印象与她自己的记录" /><img src="https://raw.githubusercontent.com/bychance6600/dsh-perch/main/docs/promo/screenshots/settings.webp" width="49%" alt="设置页面中的环境参数和权限标记" /><img src="https://raw.githubusercontent.com/bychance6600/dsh-perch/main/docs/promo/screenshots/home.webp" width="49%" alt="Perch 首页的夜色工作台" /></p>

想自己点一遍？[在线 / 本地打开交互导览](https://raw.githack.com/bychance6600/dsh-perch/main/docs/promo/interactive-demo.html)。顶部可切换首页、今天、实体、设置和星图，所有内容都是合成数据。

## 她怎么长

她不是每轮从账本里全量读一遍，也不是只靠眼前关键词撞旧事。一次很小的改口也够说明问题：她先记下“入冬后看不见水鸟”的猜测，下午在木桥边看见了水鸟，晚上说“我改了主意”。这三件事不被压成一句漂亮总结，而是作为事件留下；记忆、关系线索和星图都从它们重放出来。你可以从判断回到原文，也能看见哪条经历让她改了口。

现在，每轮会固定带回一小段「要紧旧话」：近 14 天里关系、承诺、身份、边界相关的原话，不用等关键词命中；按当前话题还会带上她自己近 7 天的原话与判断/自述。QQ 唤醒另带最多 16 条前情。被问“还记得吗 / 以前的事”时，提示会先让她用 `perch_recall` 翻账（`kind=review` 可看经验与关系回看），查到了再答。要紧的旧事不再只靠截图才认得出来。

![她怎么想起以前的事：事件到账本、每轮自动带回、被问时翻账](https://raw.githubusercontent.com/bychance6600/dsh-perch/main/docs/promo/diagrams/growth.svg)

事件先进入 `ledger/events.jsonl`，账本只追加。派生结果可以丢掉再算，账本不会成为第二份可疑的真相；要紧旧话与眼下用得上的，都是这份账本每轮重新送到她眼前的一小段。

## 权限先于漂亮的图

记忆图谱和星图只展示当前授权能看的内容。来源信任级别与目标分区共同决定能否落账。不可信文本不能直接改人格或规则，出站内容还要过出口检查。

![九层与权限边界](https://raw.githubusercontent.com/bychance6600/dsh-perch/main/docs/promo/diagrams/boundaries.svg)

这里不把安全写成角落里的徽章。它是从入站、账本、派生到展示的整条路径。原理图只在本文出现一次，完整 SVG 与交互 HTML 保留在 `docs/promo/diagrams/`。

## 设置与默认值

设置页只放环境参数：**没有性格、人格、好感度设置**；每个开关只改「在哪、何时、多频繁」，不改她是谁。八组设置：她的一天、说话·群、看世界、QQ 渠道、表情库、数据、运行资产、其它；除固定 / 只读项外，改完要手点该组「保存」。默认值以 `src/settingsschema.js` 为准：

- **她的一天**：醒来时段 08:00–23:00，每天最多醒 4 次，两次最少间隔 45 分钟，晚间总结开；成长复盘与经验回看默认 `day`（每天最多 1 张、每张最多 2 条、600 字）。
- **说话·群**：群里随机搭话默认关（只接点名）；陌生人私聊默认关（不理）；主动联系熟人默认关；静默时段 23:00–08:00；群白名单默认空（非白名单群即使 @ 也不回）；「永不主动陌生人」「每轮最多一条」固定生效。
- **看世界**：上网总闸默认开，上网时段 08:00–23:00，每天刷几次默认 6，黑名单为空。
- **QQ 渠道**：启用 QQ 桥默认关；填桥 WS 地址、令牌、主人 QQ 号（机器人 QQ 号可选）并保存后才生效；令牌加密保存、不回显。
- **其它**：额外工具授权默认空；危险工具始终不放行。

默认安全：她只看见允许名单里的工具，额外工具要主人手动勾选；不可信文本不能直接改人格或规则，出站内容要过出口检查；重置后旧 epoch 默认不可见；仓库不内置任何个人 token。完整说明见 [使用指南](https://github.com/bychance6600/dsh-perch/blob/main/docs/使用指南.md)。

## 数据、备份与卸载

- **数据在哪**：默认 `~/.dsh-perch`（Windows：`C:\Users\<你>\.dsh-perch`）；账本 `<数据目录>/ledger/events.jsonl` 只追加，她的全部经历只在本地；日志在 `<数据目录>/logs/perch.log`。
- **备份与换机器**：设置 → 数据 → 现在备份，把当前账本复制到数据目录 `backups/` 下并滚动保留最近 3 份（不复制令牌）；也可以直接拷走整个 `~/.dsh-perch`。换机器时整目录带走，再按上面的安装步骤重装插件。
- **重置与完全删除**：设置 → 数据。两者都先看范围预览、二次确认（重置要填原因，完全删除要输入「完全删除」）；重置后旧 epoch 默认不可见；完全删除只保留根级 `deletion-audit.json`，删掉不能恢复；中断时重启 DSH 会继续收尾，期间不启动叫醒与 QQ。
- **回退**：迁移旧版数据时，新账本写入新事件之前可以退回旧账；写过之后只能向前。
- **卸载**：先备份，再从 DSH profile 移除 `dsh-perch`（`pnpm remove dsh-perch` 或 `npm uninstall dsh-perch`，并把 `dsh.profile.bundles` 里的 `"dsh-perch"` 删掉），重启 DSH；数据目录 `~/.dsh-perch` 留不留由你决定。完整步骤见 [卸载](https://github.com/bychance6600/dsh-perch/blob/main/docs/卸载.md)。
- **隐私**：零第三方依赖，数据只在本地；凭据不搬明文，仓库不内置 token。

## 常见问题

- **她不理我？** 先看「今天」页有没有新事件；再看日志 `<数据目录>/logs/perch.log` 末尾。常见原因：会话没绑定、agent 正忙（QQ 入站已排队等空闲）、或宿主没给消息工厂。
- **她不记得说过的事？** 确认是不是刚重置过（旧 epoch 默认不可见）；再看那条记录是否在当前 epoch、权限是否允许。翻不到不等于删了。
- **群里 @ 了也不回？** 检查群号是否在白名单、桥是否连上（设置 → QQ 渠道看状态）、群规则是否放行。
- **重置或完全删除失败？** 按页面提示处理；删除中断时重启 DSH 会继续清理，期间服务保持停用。不要手删 `deletion-audit.json` / `deletion-in-progress.json` 来绕过恢复。
- **报问题请带三样**：版本（设置 → 其它）、日志 `<数据目录>/logs/perch.log`、她当时的原话和你上一句。更多见 [使用指南](https://github.com/bychance6600/dsh-perch/blob/main/docs/使用指南.md) 第九节。

## 关于旧数据迁移

旧版 0.6.x 数据可以在设置 → 数据里迁移：先看预览和本机核对结果；坏行会逐条列出（第几行、为什么），要你确认丢弃后才继续；旧账只读不改，新账另写到 `<数据目录>/ledger/events.jsonl`。旧系统流水（`meta`）不进新账；旧派生看法放进只读的「旧版看法」参考件（标明可能不准、附原话和编号，只有主人会话能看，她可以用 `perch_recall` 的 `kind=legacy` 重新核对）；旧日记按日期成为日记事件，旧世界书启用条目成为知识事件。凭据不搬明文；旧令牌不搬明文（只计数，设置 → QQ 渠道里需重新填令牌）；旧 `channels.qq` 的桥地址/主人号/机器人号只在设置页作为旧配置初值显示，保存 QQ 组后才写入新设置。新账本写入新事件之前可以退回旧账，写过之后只能向前。

迁移完成后，想让她自己把旧判断重新判断一遍：按 [使用指南](https://github.com/bychance6600/dsh-perch/blob/main/docs/使用指南.md) 的步骤，在她本人的绑定会话（「跟她说话」）里发提示词，或在 设置 → 数据 的「旧判断复核」点「开始自动续批」，只把标准提示词送进绑定会话；她只用 `perch_recall(kind=legacy, category=judgment, offset, limit)` 翻旧判断、`perch_remember(kind=judgment, ...)` 自己写。只有她本人在绑定会话里写的新 `judgment`（工具自动带 `legacy-review:self` 标记）计入复核进度；别的会话代写引用旧判断出处的 `judgment` 会被拒绝。

也可以直接调用 owner-only 接口 `/perch/api/migrate`（GET 预览；POST `preview` / `migrate` / `rollback`）。迁移口径见 [迁移指南](https://github.com/bychance6600/dsh-perch/blob/main/docs/迁移指南.md)。

## 恢复预检（离线只读）

发布包根入口也导出 `preflightRecovery`（与 `src/recoverycheck.js` 同一实现）：`import { preflightRecovery } from 'dsh-perch'`。它只读取你显式传入的 `currentFile`（原账 `events.jsonl`）与 `backupFile`（备份 `events.jsonl`），可选 `expectedInstanceId` 和 `anchorFile`；不自动搜索备份，不写入或改动任何文件，也不执行切换或回滚。返回的报告只含计数、序号、哈希、类型统计与拒绝码，不含事件原文；`switchEligible` 只是预检建议，是否真正切换或恢复仍由主人另行决定。

## 怎么核对这份交付

- 公开仓库只放使用与改代码需要的文档：文档地图与更多说明文档见 [docs/INDEX.md](https://github.com/bychance6600/dsh-perch/blob/main/docs/INDEX.md)，改代码的硬约束见 [AGENTS.md](https://github.com/bychance6600/dsh-perch/blob/main/AGENTS.md)。
- 发版前在仓库运行 `node tools/release-check.mjs --strict --run-tests`（查零依赖、发布面、版本一致、CHANGELOG、README 测试数并与全量测试对比）；逐版本变更见 [CHANGELOG.md](https://github.com/bychance6600/dsh-perch/blob/main/CHANGELOG.md)。
- 零第三方依赖、MIT；分发时请保留许可证与版权声明。

## 边界与已知限制

- ASR 只有准备、取消和状态，宿主暂无卸载接口，也暂无声纹安装接口。
- 真实群聊、超过 5 分钟的 QQ 待回发目标只由单测覆盖，未在真实群聊长期验证。
- 看视频 / 看画面依赖本机 ffmpeg；抖音、B 站、语音依赖宿主能力与本机资产，失败时看 设置 → 运行资产 与日志。
- Windows 上 1 条符号链接相关测试因权限跳过（1 skip）。测试基线：全量 `node --test` 2676 条（2675 过 / 0 红 / 1 skip）；当前 `node tools/test-rewrite.mjs` 2675 条（2674 过 / 0 红 / 1 skip）。
- 当前版本 `1.4.2`（2026-12-31）：完成心智层 P1–P5、X1–X2 的技术实现与验收：计划/事件关联、现行认识、情绪与自主行动、反馈成长与关系修复、初识文化背景、离线恢复预检和证据来源复核；X3 共同相册暂缓。`1.4.1` 兼容 DSH 0.4.0-rc.1 工作区环境、修复 B 站/抖音主动搜索并更新 README/流程图。更早版本与细节见 [CHANGELOG.md](https://github.com/bychance6600/dsh-perch/blob/main/CHANGELOG.md)。
- 隔离走查只覆盖 Windows；真实 DSH 宿主自动安装、macOS / Linux 未在本次实测。

## 推广与分享

- [长文](https://github.com/bychance6600/dsh-perch/blob/main/docs/promo/promo-long.md) 适合发布说明和产品文章。
- [短文](https://github.com/bychance6600/dsh-perch/blob/main/docs/promo/promo-short.md) 适合动态、论坛和视频简介。
- [交互导览](https://raw.githack.com/bychance6600/dsh-perch/main/docs/promo/interactive-demo.html) 适合现场演示，默认只喂合成数据。
- `docs/promo/platform/` 留着 B 站、知乎、小红书和 GitHub 的平台投放图。
- `docs/promo/social-card.svg` 与 `social-card.png` 是不支持 WebP 的备用源稿。

## 加入交流群

**perch栖木交流群：1063840839**。有问题、想法或想认识同好，欢迎扫码进来聊。

<p align="center"><a href="https://qm.qq.com/q/6oaKwUtwis"><img src="https://raw.githubusercontent.com/bychance6600/dsh-perch/main/docs/promo/qq-group-1063840839.png" width="260" alt="perch栖木交流群二维码" /></a></p>

邀请短链：https://qm.qq.com/q/6oaKwUtwis

## 文档与许可

深入说明见 [使用指南](https://github.com/bychance6600/dsh-perch/blob/main/docs/使用指南.md)、[文档地图](https://github.com/bychance6600/dsh-perch/blob/main/docs/INDEX.md)、[迁移指南](https://github.com/bychance6600/dsh-perch/blob/main/docs/迁移指南.md)、[卸载](https://github.com/bychance6600/dsh-perch/blob/main/docs/卸载.md)；改代码的硬约束见 [AGENTS.md](https://github.com/bychance6600/dsh-perch/blob/main/AGENTS.md)。MIT。分发时请保留许可证与版权声明。

<p align="center"><em>给她一间屋子，剩下的，让经历自己说话。</em></p>
