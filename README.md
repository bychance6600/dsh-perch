# 🐦 dsh-perch

**换了模型，还要从头认识吗？**

<p align="center"><a href="https://github.com/bychance6600/dsh-perch"><img src="https://raw.githubusercontent.com/bychance6600/dsh-perch/main/docs/promo/social-card.webp" width="100%" alt="dsh-perch 分享海报：换什么模型，她还是她" /></a></p>

<p align="center"><img src="https://img.shields.io/github/stars/bychance6600/dsh-perch?style=flat" alt="GitHub stars" /> <img src="https://img.shields.io/npm/v/dsh-perch" alt="npm version" /> <img src="https://img.shields.io/badge/release-v1.4.2-6a5acd" alt="release" /> <img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license" /></p>

<p align="center"><strong>只追加账本</strong>　·　<strong>换模型不换她</strong>　·　<strong>权限与出处可审</strong></p>

<p align="center"><a href="README.en.md">English</a>　·　<a href="https://github.com/bychance6600/dsh-perch">进入仓库</a>　·　<a href="https://raw.githack.com/bychance6600/dsh-perch/main/docs/promo/interactive-demo.html">打开交互导览</a></p>

```bash
npm install dsh-perch
```

准备 DSH `>=0.2.0-rc.1` 与 Node `>=22`，安装后重启宿主。默认从 DSH 会话开始，QQ、看世界、B 站/抖音登录和语音是按宿主与本机资产启用的可选入口。npm 包会带上打包机已有的 `bin/` ffmpeg；缺 ffmpeg 时可在仓库运行 `node tools/setup-ffmpeg.mjs <ffmpeg.zip>`，或用 `install.ps1` 把插件装进 DSH profile 并顺带装 ffmpeg（`-LocalPath` / `-FfmpegZip` 可选）。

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

事件先进入 `events.jsonl`，账本只追加。派生结果可以丢掉再算，账本不会成为第二份可疑的真相；要紧旧话与眼下用得上的，都是这份账本每轮重新送到她眼前的一小段。

## 权限先于漂亮的图

记忆图谱和星图只展示当前授权能看的内容。来源信任级别与目标分区共同决定能否落账。不可信文本不能直接改人格或规则，出站内容还要过出口检查。

![九层与权限边界](https://raw.githubusercontent.com/bychance6600/dsh-perch/main/docs/promo/diagrams/boundaries.svg)

这里不把安全写成角落里的徽章。它是从入站、账本、派生到展示的整条路径。原理图只在本文出现一次，完整 SVG 与交互 HTML 保留在 `docs/promo/diagrams/`。

## 怎么造出来的

这不是一个模型单独写完的展示页。Codex / astra 6.3 负责 UI、视觉和文案，图纸主负责会话定契约、验收和合并，S4 用 gpt-6.3-astra 与 gemini-4-neon 双模型独立出票。迁移器的五类 gate 只用于迁移校准，在两本匿名副本上演练，互不抵销。

![多模型协作与验收](https://raw.githubusercontent.com/bychance6600/dsh-perch/main/docs/promo/diagrams/collaboration.svg)

这说明交付怎样被反复验收，不表示宿主现在支持更多模型，也不把未完成能力写成已可用。

## 关于旧数据迁移

旧版 0.6.x 数据可以在设置 → 数据里迁移：先看预览和本机核对结果；坏行会逐条列出（第几行、为什么），要你确认丢弃后才继续；旧账只读不改，新账另写到 `<数据目录>/ledger/events.jsonl`。旧系统流水（`meta`）不进新账；旧派生看法放进只读的「旧版看法」参考件（标明可能不准、附原话和编号，只有主人会话能看，她可以用 `perch_recall` 的 `kind=legacy` 重新核对）；旧日记按日期成为日记事件，旧世界书启用条目成为知识事件。凭据不搬明文；旧令牌不搬明文（只计数，设置 → QQ 渠道里需重新填令牌）；旧 `channels.qq` 的桥地址/主人号/机器人号只在设置页作为旧配置初值显示，保存 QQ 组后才写入新设置。新账本写入新事件之前可以退回旧账，写过之后只能向前。

迁移完成后，想让她自己把旧判断重新判断一遍：按 [使用指南](https://github.com/bychance6600/dsh-perch/blob/main/docs/使用指南.md) 的步骤，在她本人的绑定会话（「跟她说话」）里发提示词，或在 设置 → 数据 的「旧判断复核」点「开始自动续批」，只把标准提示词送进绑定会话；她只用 `perch_recall(kind=legacy, category=judgment, offset, limit)` 翻旧判断、`perch_remember(kind=judgment, ...)` 自己写。只有她本人在绑定会话里写的新 `judgment`（工具自动带 `legacy-review:self` 标记）计入复核进度；别的会话代写引用旧判断出处的 `judgment` 会被拒绝。

也可以直接调用 owner-only 接口 `/perch/api/migrate`（GET 预览；POST `preview` / `migrate` / `rollback`）。迁移口径见 [`https://github.com/bychance6600/dsh-perch/blob/main/docs/迁移指南.md`](https://github.com/bychance6600/dsh-perch/blob/main/docs/迁移指南.md)。

## 恢复预检（离线只读）

发布包根入口也导出 `preflightRecovery`（与 `src/recoverycheck.js` 同一实现）：`import { preflightRecovery } from 'dsh-perch'`。它只读取你显式传入的 `currentFile`（原账 `events.jsonl`）与 `backupFile`（备份 `events.jsonl`），可选 `expectedInstanceId` 和 `anchorFile`；不自动搜索备份，不写入或改动任何文件，也不执行切换或回滚。返回的报告只含计数、序号、哈希、类型统计与拒绝码，不含事件原文；`switchEligible` 只是预检建议，是否真正切换或恢复仍由主人另行决定。

## 最近更新与边界

- **记忆召回 M1–M3 与 QQ 前情 16 条（1.4.0）**：每轮常驻「要紧旧话」；她自己近 7 天的原话进「眼下用得上的」；记忆问句先让 `perch_recall` 翻账再答；QQ 前情由 4 条扩到 16 条。详见上文「她怎么长」。
- **成长闭环 C：经验整合与关系性（1.4.0 · T-106）**：新增只读派生模块 `src/integration.js` 与独立提示节 `perch:integration`（order 134，标题「经验与关系回看」，独立字数/条数/开关，默认开启、零额外模型调用、不新增存储与账本格式）：从现行判断派生同主题簇与改过不止一次的判断（材料+开放问题，无结论无分数），按 `personId` 聚合她的印象/改口、关系线索与涉及该人的判断/拒绝/改口（印象并入关系性，改口可追溯），并显示「还守着的拒绝」这一最小未整合线索（只列原文与时间，不猜反应不判让步）。默认每天最多 1 张卡、每张最多 2 条、600 字预算、同候选冷却 3 天、最多提醒 2 次；day 组新增 7 个设置并真实生效，设置页新增只读「今日经验回看成本」，`/perch/api/settings` 返回 `integrationCost`。提醒状态复用 `growth-review-offer`（key 前缀 `integration:`），与 B 的日上限/冷却/成本互不占用。走共享增量索引：12k 隔离副本 15 节 warm 全 pass ≈1.5ms、追加 1 条首次 pass ≈2.7ms（整本读 0 次）；合成 61,850 条（5×）warm ≈1.1ms（0.73×）、追加首次 pass ≈2.4ms（0.89×）；门打开路径（assemble 不写 offer）12k warm ≈1.3ms/追加 ≈1.9ms，5× warm ≈1.2ms（0.92×）/追加 ≈2.4ms（1.26×）；turn 模式门判（旧 offer、追加后轮次未到）12k 追加 ≈1.8ms，5× ≈1.8ms（1.00×），不扫全量事件。说明见 [`docs/成长闭环-C-说明.md`](https://github.com/bychance6600/dsh-perch/blob/main/docs/成长闭环-C-说明.md)。
- **每轮成长检查与 14 节 L2 都不再随账本变长（1.4.0 · T-105）**：`perch:growth` / `perch:growth-nudge` / `perch:growth-relevant` 共用一份「按账本版本判鲜、追加只读新增字节并增量吸收」的派生索引；其余 11 节共用同一账本视图（不再各自整本读 + `filterVisible`），与时间无关的 9 节输出缓存按追加事件依赖判定失效，`material`/`will` 走索引 O(1)/O(will) 读，`perch:affect` 追加也走新增字节；语义、文案、600 字预算与 offer 写入时机不变。12k 隔离副本实测：warm 14 节全 pass 7.70s → **≈1.1–1.3ms**、growth 三节 7.59s → ≈0.3–0.4ms；**追加 1 条后首次 pass ≈2.9ms，整本读 0 次**；合成 61,565 条 **warm 全 pass ≈1.0–1.1ms（相对 1× ≈0.9× ≤1.5×）**、追加后 ≈1.9–2.0ms（≈0.7×）。预算、失效矩阵与复跑方法见 [`docs/成长检查性能-说明.md`](https://github.com/bychance6600/dsh-perch/blob/main/docs/成长检查性能-说明.md)。
- **T-105 v2：所有对话读取路径不再整本重读账本**：v1 的 14 节之外，把 `perch:continuity` 换房提示、`perch_recall`、`perch_diary`/写 taint、reflect、toolsay、roomlate、roomwire、lookintake、出站审计、wake runtime 等也接到共享账本读视图 `src/ledgerread.js`（按账本版本判鲜；warm 命中；纯追加只读新增字节；失配回退原整本 readEvents 口径；返回浅拷贝）。12k 副本实测 `perch_recall` warm ~88ms（cold 151ms）；追加 1 条后 ~93ms 只读新增字节、不整本读。工具检索本身仍随账本线性（12k ~88ms → 61k ~431ms）；v2 只承诺不再整本重读，不承诺检索 1.5×。

- `1.4.2`：完成心智层 P1–P5、X1–X2 的技术实现与验收：计划/事件关联、现行认识、情绪与自主行动、反馈成长与关系修复、初识文化背景、离线恢复预检和证据来源复核；X3 共同相册暂缓。全量 2672 项测试，2671 通过、1 跳过；严格发布检查 PASS 27。
- `1.4.1`：兼容 DSH 0.4.0-rc.1 的工作区环境模型（启动不再误换房）、修复 B站/抖音主动搜索、更新 README 与新记忆召回流程图。
- `1.4.0` 汇总 D 后续修复与记忆召回：主题聚合重做（见「经验与关系回看」）、`perch_recall kind=review`、证据/复审指引、owner 可见自己私聊原话、记忆召回 M1–M3 与 QQ 前情 16 条。
- `1.3.0` 汇总成长闭环与呈现：`perch_remember` 新增行动/结果/修订等 kind，补上 `perch:growth`、`perch:self`、成长补位与“眼下用得上”等提示节，教过的事没落账会提醒补记，认下的判断/自述/拒绝更容易回到提示词；表情包改由她自己管（入站图片不再自动入库，`perch_sticker` 可收藏和真正删除）；`perch_watch` 支持本地视频、默认粗看和按时间段细看。`1.2.7` 修复 1.2.6 升级后 `perch_*` 工具丢失；设置 → 其它新增“额外工具授权”清单（搜索、分页、手动输入，保存即生效），设置 → 表情库改为搜索 + 每页 8 个翻页；修复 QQ 发出表情变成文字路径（恢复旧版 `[表情]media/...` 图片段外发），以及主人私聊下 `perch_sticker` 认不出主人私聊表情的问题。`1.2.6` 汇总群聊防互相搭话、禁言后停止自动回复与平台拦截不再无限重试；设置页新增“群里随机搭话”开关（默认关，只接点名），每群参与度改为按群白名单逐个下拉选择；修复对人的印象的写入、改口与展示，并让印象进入提示词和 `perch_recall`；修复换房后新会话丢失全部 `perch_*` 工具。`1.2.5` 汇总 QQ 私聊放宽（主人与姐妹 1v1 不拦、群聊和熟人陌生人照旧）、入站气泡合并放宽与忙时并入、QQ 表情包发送修复（含旧表情库重建），以及换会话时把主人的话和刚才在聊的话题一起带过去。`1.2.4` 新增 QQ 气泡拆分：纯文字回复按空行拆成多条消息依次发送，每条间隔约 0.8 秒；段落内单换行不拆，带图片的消息保持单条；账本仍按一次表达记。`1.2.3` 修复真实 DSH 只配 `root` 时的路径推导：设置 → 数据页的迁移状态、旧判断复核按钮和 `perch_recall` 恢复正常，生命周期入口也能从 `root` 回退定位数据根；同时更新插件市场图集与宣传头图。`1.2.2` 的集中修复、`1.2.1` 的 QQ 唤醒前情与 `1.2.0` 的看视频/看图/抖音/QQ 发图继续保留。
- `1.2.2` 集中修复：`perch_*` 只允许她的绑定会话调用；QQ 群参与度、主人活动窗、私聊分流、身份校验、失败重试与自动回复投递账；看世界已看列表持久化与 B 站登录 cookie；作息跨夜/全天立即生效；设置默认一致且固定项真正生效、保存接口兼容宿主预解析请求体；账本按事件 id 去重（QQ 入站与 DSH 捕获）；反馈链接与接口清理、开发代码隔离和文档对齐。`1.2.1` 的 QQ 唤醒前情与 `1.2.0` 的看视频/看图/抖音/QQ 发图继续保留。
- 设置 → 数据已开放「重置她」与「完全删除」：先看范围预览、重置需填原因、删除需输入「完全删除」，均需二次点击，执行后轮询状态；重置后旧 epoch 默认不可见（owner 接口可显式 `includeHistory`），完全删除后数据根只保留根级 `deletion-audit.json`，中断会留恢复标记并在重启后续删，期间不启动叫醒与 QQ。
- ASR 只有准备、取消和状态，宿主暂无卸载接口，也暂无声纹安装接口。
- 作息时间：醒来时段支持跨夜（如 22:00–08:00）和起止相同（视为全天）；保存后立即按新时段排期与叫醒，不再等次日生效。
- 看世界：已看过的条目记在数据根 `look-state.json`（保留最近 500 条），重启后 `perch_look` 和自动看世界都不会重复推同一条；世界设置也会从 `root` / `ledgerFile` 所在目录的 `config.json` 读取，不再因没传 `settingsRoot` 而整组失效。
- 便利贴：「读过了」的已读状态保存在数据根 `notes-read.json`，关闭页面或重启后仍然保留；不写账本、不删留言，页面说明已与行为对齐。
- 接口清理：旧 `/perch/api/lifecycle` 只如实报告备份可用（重置/删除走新的 `/perch/api/lifecycle/{reset,delete}/prepare` 与同路径执行、状态查询）；`/perch/api/migrate` 移除无人使用的 `apply` 别名，保留现已公开的预览、迁移与退回。
- 开发代码隔离：20 个只用于开发期迁移校验、统计与测试语料的模块已从 `src/` 移到 `tools/offline/`，仓库内脚本和测试照常使用，但不再随 npm 安装包发给用户。
- 工具面清理：预留但默认关闭、设置页也没有入口的 `schedule_*` 宿主工具通道已收起（不再在允许名单/工具面里），内部作息与叫醒不受影响。
- 设置一致性：主人冷却默认统一为 30 分钟（设置页与运行时兜底一致）；不主动找陌生人、短视频下限、表情库上限/闲置天数、更新方式等固定/只读项运行时改为真正读取设置值，不再各自另写常量，并补一致性测试防漂移。
- 反馈链接：只配置 `links.githubIssue` 时，生成新建 issue 的预填链接会优先指向该仓库（解析 owner/repo），不再被默认 `links.repo` 抢走；无效链接才回落 `links.repo`。
- 入站幂等：QQ 入站与 DSH 会话捕获在账本层按事件 id 只写一次（与追加共用跨进程锁，增量核对已有 id）；重复投递、重启补收或多个进程同时收到同一条消息时只落一条，不重复唤醒、不动迁移计数。
- 设置保存：`/perch/api/settings` 与其它 POST 接口共用请求体读取逻辑，同时接受宿主预解析好的对象请求体、字符串、Buffer 与可读流；对象请求体同样受 64KB 限长与坏值校验约束。
- QQ 渠道：入站消息落账后会唤醒她；重启后绑定会话不在线时会先经宿主恢复该会话再唤醒；她忙碌时先排队等空闲，同一轮多条可见回复会合并后经出站闸发回同一个 QQ 目标；纯文字按空行拆成多条气泡、每条间隔约 0.8 秒顺序发送，带图片的消息保持单条，整段只过一次隐私/出站检查（跨人泄露检测只豁免主人私聊与设置里的姐妹私聊，熟人和陌生人私聊、群聊仍照常检测；秘密硬禁、脱敏、提示词回声打码对所有渠道保留），账本仍按一次表达记；接收侧会把同一人 2.5 秒内连续发来的纯文字消息（比如拆分后的气泡）合并成一次唤醒；她正忙、上一条还在队列里没递出时，同一人 10 秒内继续来的消息也并进同一条，不同发送人和带图片的消息不合并。整条还没发出时失败会退回队列重试，气泡发到一半失败会停住剩余气泡、不整条重发；等不到轮结束会静默兜底发送。待回发目标在本次进程内保留 5 分钟；落盘文件只作诊断快照，重启前未结束的回复不自动重发。无绑定会话、无宿主消息工厂或超时只落账不回发。群聊仍按群规则决定是否唤醒（默认只接点名）；真实群聊与超过 5 分钟过期仅单测覆盖。私聊按人分流：主人随时必回并落账；名单内熟人和姐妹只在醒着时段自动回，静默时段只落账，姐妹连续约 5 轮（10 条机器人消息）后刹车 30 分钟；账本有历史但不在名单的半熟人只在醒着时段低频回（同一人 10 分钟最多一次、每天最多 20 条）；完全不认识的陌生私聊默认不理（设置里可显式开启）。非白名单群即使主人在群里 @ 也不回；自动回复同样写投递账（speech-intent / delivery-attempt / delivery-result）。配置了 `expectedAccountId` 或机器人 QQ 号时，桥错连到别的账号的入站 message/notice 会直接丢弃，身份未确认/不符或信封账号对不上时自动发送也会拒绝。
- 关于与反馈页默认显示项目仓库、GitHub 反馈、QQ 群与 GitHub Star 入口；可用插件配置 `links`（repo / githubIssue / qqGroup）覆盖；仓库不内置任何个人 token。
- 测试基线：最近一次全量 `node --test` 2672 条（2671 过 / 0 红 / 1 skip）；当前 `node tools/test-rewrite.mjs` 2671 条（2670 过 / 0 红 / 1 skip）。

## 推广与分享

这张海报适合 GitHub Social Preview、文章开头和产品介绍页。

<p align="center"><img src="https://raw.githubusercontent.com/bychance6600/dsh-perch/main/docs/promo/social-card.webp" width="100%" alt="用于分享的 dsh-perch 海报" /></p>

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

深入说明见 [`https://github.com/bychance6600/dsh-perch/blob/main/docs/使用指南.md`](https://github.com/bychance6600/dsh-perch/blob/main/docs/使用指南.md)、[`https://github.com/bychance6600/dsh-perch/blob/main/docs/INDEX.md`](https://github.com/bychance6600/dsh-perch/blob/main/docs/INDEX.md) 和 [`https://github.com/bychance6600/dsh-perch/blob/main/docs/迁移指南.md`](https://github.com/bychance6600/dsh-perch/blob/main/docs/迁移指南.md)。MIT。分发时请保留许可证与版权声明。

<p align="center"><em>给她一间屋子，剩下的，让经历自己说话。</em></p>


> 可见性补充：owner 在主人 DSH 可见主人在私聊/群聊里自己说的原话（D-2026-12-26-026）；其他人的消息仍按受众判。


> 记忆问句补充：主人最近的话在问「还记得/以前的事/忘了…吗」时，`growth-relevant` 会附一句「先用 perch_recall 翻一翻再答」；无相关条目时出「## 从前的事」+该提示（T-112）。


> 记忆召回 M2+M3：她近 7 天的原话（≥2h、同义归一、近期加权）进「眼下用得上的」；每轮常驻「要紧旧话」自动带上关系/承诺/身份类旧话（T-113）。
