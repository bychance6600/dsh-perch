# 成长闭环 B：有预算的证据化复审与淡出

> 状态：实现说明（spec-growth-loop-b@1，任务 T-104）。本文件讲 B 阶段改了什么、怎么配、怎么验。
> 前置：A 阶段（spec-growth-loop@3）已把证据落盘、修订 verdict、复审记录契约做稳；B 在此基础上做「会时不时回来看看，并用得上」。

## 一句话

从账本只读派生「现在值得回头看」的候选（到期回看 / 待补后果 / 矛盾 / 教了没记），按可配节奏把复盘卡摆进提示（复用 perch:growth-nudge），她自己决定要不要用 perch_remember 落账；系统只写一条只追加的提醒状态（growth-review-offer），不替她写任何判断。

## 改了什么

- **候选池（B1）**：`src/growthreview.js` 的 `reviewCandidates` 从账本派生四类候选，每条带稳定 key（`due:<judgmentId>` / `pending:<judgmentId>` / `conflict:<bId>:<aId>` / `missed:<ownerEventId>`）、原判断原文、依据/反证/不确定（有则）、之后的新材料（有则）与一个开放的「现在怎么看？」问题；不造新判断、不预设 verdict。**全局优先级：矛盾 → 待补后果 → 到期回看 → 教了没记**（missed 放最低；pending/due 分桶后再合并，预算紧时不会先放 due 挤掉 pending）。
- **现行性（B2）**：`src/growth.js` 新增 `effectiveJudgmentOf` / `effectiveJudgments` / `latestReviewOf`——按最新一条指向判断的规范 revise 读：confirmed 仍成立、refined 用修订后表述、refuted 退出默认现行提示。`presentMaterial`、`relevantGrowth` 与候选选材共用同一口径；**复盘候选/卡里的 due、pending 以及矛盾两侧一律用现行表述（refined → revise 的 body），不再显示修订前旧文**。
- **提醒状态与节奏（B3）**：新增只追加事件类型 `growth-review-offer`（source=system），只由 review scheduler 写；它**不进**自述、成长轨迹、判断计数、perch_recall 召回、presentMaterial / relevantGrowth，也**不能**被 perch_remember 的 refs / evidence_refs / counterevidence_refs 引用。读侧隔离集中在 `visibility.filterVisible`（默认剔除 `growth-review-offer`；只有 review scheduler 的 growth-nudge 与需要轮转/跨节协调的 growth 显式 `includeOffers`）；overview / memory-status / today / overview 搜索 / 目录 / 星图切片与显示 / 来源 / 正文 / 查询期（含 allowedScopes 分支）/ recall 都不计 offer。旧数据里 evidence_refs / counterevidence_refs 指向 offer 的，读侧（presentGrowth 的 bodyOf、growthreview 的 sideOf / reviewCandidates）一律忽略。节奏 day / turn / off 可配，含冷却、每日上限、最大提醒次数、幂等去重。
- **B-AC8 真缺陷修复（DSH 一步双次求值）**：DSH agent loop 在同一步先 `assemble`（动态 context 的 context 带 `toolStep`）再 `refresh`（同一 context 不带 `toolStep`）求值两次；若第一次就写 offer，第二次会因 offer 已存在而返回空卡，准入提示里就没有复盘卡。现在 `registerL2RestPrompt` 的 `text: (context) => ...` 把 context 传给 `presentL2RestPrompt(sectionId, config, context)`；仅 growth-nudge 区分：assemble 阶段只算卡文本、**不写 offer**；refresh/准入阶段用同一 scheduleReview 结果返回**同一张卡**，文本定稿后才写 offer；下一 step 求值时 offer 已存在 → 按日预算不再出卡。无 context 的直接调用保留旧语义（立即返回卡并写 offer）。
- **复盘卡（B4）**：复用 `perch:growth-nudge`（order 132）唯一入口；每轮最多 1 张卡、最多 2 条候选、600 字预算（含标题）。放不下时**整条减候选**、绝不截断必展示字段；单条自身超预算整条不展示；一条都放不下返回空卡、不写 offer。**同一 judgment 不重复**：卡内被矛盾块覆盖的两方不再出 due/pending；同一轮／当日已上复盘卡的 judgment 在 `perch:growth`（轨迹）里让位（用同一 `scheduleReview` 口径预测 + 当日 offer refs 兜底，两节谁先求值都不重复）；卡关掉或预算放不下时仍回到轨迹（B6 不被永久挤出）。
- **配置/预算/成本（B5）**：day 组新增 9 个设置并真实生效（见下）；复盘卡完全由确定性模板生成、零额外模型调用；`growthReviewStats` 只从 offer 事件对账「今日卡数/候选数/字数/估算 token/最近提醒」，**chars / tokens 按整卡文本（含 `## 成长回看` 标题、`- ` 前缀与换行）用 `reviewCardTextOf` 与 `renderReviewCard` 同源**，同 cardId 的多条 offer 合并成一张卡再计；同时返回 `budgetChars / remainingCards / remainingChars / remainingCardChars`。设置页 day 组新增一行只读「今日复盘成本」，显示今日已用与预算余额（今日剩余卡片 / 字数、单卡还可写字数）；`/perch/api/settings` GET 的 `reviewCost` 与 offer 账本对账。
- **淡出/排序/相关性（B6）**：判断 90 天未触碰且无未处理 pending/矛盾即淡出（不进自动提示、不删账本、仍可 perch_recall）；成长轨迹排序按「冲突 → 待补后果 → 到期回看 → 最近活跃」，旧判断不再被最近 4 条永久挤出；相关性用最近 5 条非她发言、显式引用优先、否定方向与正向不同分。
- **兼容/测试/文档（B8）**：旧 v1/v2 账本照读；只改类型表指纹（EVENT_TYPES 77 个，TYPES_FINGERPRINT 更新），不升 LEDGER_FORMAT_VERSION；无新依赖。

## 新增/变更的设置（day 组）

| 字段 | 默认 | 范围 | 含义 |
|---|---|---|---|
| growthReviewMode | day | off / day / turn | 复盘节奏：off 关闭；day 每天最多出一次；turn 每隔若干条新消息再出 |
| growthReviewEveryTurns | 8 | 1–50 | turn 模式下距上次 offer 至少几条新的非她发言才再触发 |
| growthReviewDailyLimit | 1 | 1–5 | 每天最多几张复盘卡 |
| growthReviewMaxChars | 600 | 200–2000 | 每张卡字数上限（含标题） |
| growthReviewAfterDays | 7 | 3–30 | 多久复审一次（到期回看阈值） |
| growthReviewFadeDays | 90 | 30–365 | 旧判断淡出天数 |
| growthReviewCooldownDays | 3 | 1–30 | 同一候选至少隔几天再提醒 |
| growthReviewMaxItems | 2 | 1–3 | 每张卡最多几条候选 |
| growthReviewMaxOffers | 2 | 1–5 | 同一候选最多提醒几次（之后静默直到新证据/修订） |

## 硬边界（务必守住）

- growth-review-offer 只作系统提醒状态，不是她的话/判断/证据；任何读到它的内容路径都必须忽略（见 test/rewrite/growthreview.test.mjs 的 offer 隔离用例）。
- 复盘卡只摆材料与开放问题，不预设 confirmed/refined/refuted 结论、不自动写 judgment / revise / verdict；没落账的候选永远是候选，不进自述/身份/核心立场。
- 600 字预算放不下时只减少候选条数，不截断任何候选的原文、依据/反证、不确定、新材料、开放问题。

## 怎么验

- 确定性/入口/持久化测试：`node tools/test-rewrite.mjs`（2379 条 / 2378 过 / 0 红 / 1 skip）；`node --test`（2380 条 / 2379 过 / 0 红 / 1 skip）；`node tools/release-check.mjs --strict --run-tests`（PASS 17 / FAIL 0 / INFO 2）。
- 新增 `test/rewrite/growthreview.test.mjs` 覆盖 B-AC1..B-AC7、B-AC9、B-AC10（四类候选、现行性、节奏/跨轮、卡预算、淡出/排序/相关性、offer 隔离带独特标记、600 字预算）；round-1 返工补 F1–F7 回归：所有 owner 读面 offer 隔离与计数、旧 evidence/counter→offer 忽略、refined 现行表述、跨节/卡内去重、全局优先级与预算 1 条、turn 门槛 / 冷却 / dailyLimit、settings 保存→`presentL2RestPrompt` 真实入口、整卡成本口径与 `reviewCost` 路由/设置页成本行；round-1 后 B-AC8 实跑缺陷再补 4 条双次求值回归（直接 presentL2RestPrompt 的 assemble→refresh→下一 step、registerL2RestPrompt 注册 text 透传 context、growth+nudge 完整提示两遍求值不重复且 refresh 文本与 assemble 相同、无 context 直接调用旧语义）。
- **B-AC8（真实模型「认了会记、记了会用」）由 owner 或 owner 指定的人实际跑一次真实 DSH 会话验收**，不能只靠单测；本实现不模拟、不代验。

## 相关文件

- 实现：`src/growthreview.js`（新）、`src/growth.js`（现行性/淡出 helper）、`src/capture.js`（writeGrowthReviewOffer）、`src/growthloop.js`、`src/l2wirepresent.js`、`src/l2restpresent.js`、`src/settingsschema.js`、`src/dayread.js`、`src/search.js`、`src/toolnotes.js`、`src/event.js`、`src/visibility.js`（offer 默认隔离 + `includeOffers`）、`src/readquery.js`、`src/catalogmap.js`、`src/queryperiod.js`、`src/readbodies.js`、`src/graph.js`、`src/diaryread.js`、`src/affectpresent.js`、`plugin/index.js`、`plugin/client.js`。
- 测试：`test/rewrite/growthreview.test.mjs`（新）、`growthloop.test.mjs`、`event.test.mjs`、`core-l2rest.test.mjs` 等。
