# 成长闭环 C：经验整合与关系性

> 状态：实现说明（spec-growth-loop-c@3，任务 T-106）。本文件讲 C 阶段改了什么、怎么配、怎么验。
> 前置：A 阶段把证据落盘、修订 verdict、复审记录契约做稳；B 阶段做了有预算的复审与淡出；C 在此基础上补「把经历过的事连起来」和「把关系与对人的印象摆回她面前看」。

## 一句话

从账本只读派生两类回看材料：**经验整合**（同一主题的现行判断 / 改过不止一次的判断）和**关系性**（按人聚合的印象与改口、关系线索、涉及该人的判断/拒绝/改口）外加**还守着的拒绝**这一最小未整合线索；按可配预算放进独立的只读提示节 `perch:integration`（order 134），她自己决定要不要用 `perch_remember` 落账。系统只写一条只追加的提醒状态（复用 `growth-review-offer`，key 以 `integration:` 开头），不替她写任何判断、印象或关系事件，不调模型。

## 改了什么

- **主题聚合 / 立场簇（C1）**：`src/integration.js` 的 `integrationThemes` 只从现行 `her` judgment 派生（refuted 退出；refined 用现行表述）。主题键：`scope:` 标签优先；否则按词面共享双字（CJK 双字去停用字 + 拉丁/数字词）做 union-find 聚类；同主题 ≥2 条现行判断成簇，或单条有代价背书（依据/反证/改过/行动-后果连线/verdict confirmed|refined）单成一条；孤立且无背书的不成簇。每条带原文、id、时间、立场、依据/反证/不确定；**只摆材料与开放问题，无结论、无分数、可复现**。说明：spec C1 提到主题键「优先 about」，但当前真实写入路径 `judgment` 不接受 `about`（只有前向兼容的合成事件可能带），所以主题聚合暂只认 `scope:` 与词面聚类；`about` 只用于 C3 关系性归入该人。
- **候选经验与预算（C2）**：`integrationCandidates` 汇总主题簇、改过不止一次（≥2 次改口）、关系性、未整合经历；每条有稳定 key 与 refs。`renderIntegration` 按独立字数/条数上限整条取舍，**放不下整条丢、绝不截断必展字段**。`scheduleIntegration` 支持 `off / day / turn`、每日卡数上限、同候选冷却、每候选最大提醒次数、当日去重；`integrationGate` 是不依赖候选派生的全局前置门（off / 当日满 / turn 未到即短路）。
- **关系性（C3）**：`relationshipClusters` 按 `personId` 聚合她自己的 `impression`（含后续 revise 改口与 verdict 标签）、`relationSignals`（范围/许可/扛过）、涉及此人的 `judgment / refusal / revise / revision`（`source.person_id`、`audience.kind=person`、显式 `about`（含按 `personLabels` 解析人名），或 `refs` 指回该人的印象/关系线索事件——真实写入路径可用 `perch_remember` 写印象/关系后再写指回它的判断）；人名取 `personNames`，否则显示 personId。**印象并入关系性，不新建存储、不新增事件类型/字段、不评分、不推断、不评价**；别人的话带印象标签不算。
- **未整合经历（最小线索，C4）**：`unsettledExperiences` 只看她自己的 `refusal / boundary-set`：后续被她自己的 revise/revision/judgment-revised **或后来的新判断**指回 → 显示「你拒绝过…后来改过/后来这样想…现在还算数吗？」；否则显示「还守着的拒绝：「原文」（日期，id）」——只列原文与时间，不评价、不催表态。**不猜别人反应、不用词表判断让步**；完整疤机制不做（另立）。
- **独立展示节与成本（C5）**：新增动态只读节 `perch:integration`（`L2_WIRE_SECTIONS`，order 134，标题 `## 经验与关系回看`），与 A/B 共用共享增量索引 `growthViewOf`（`src/growthindex.js` 的 `presentIntegrationIndexed`）：主题簇按事件增量维护（新增判断只并入/新建所在簇；改正文/推翻/合并时置 `fullDirty`，渲染前从 `ordered` 重建 judgments，冷建未渲染也返回新正文）；改口≥2 候选按目标缓存；关系性按材料追加计数增量失效，口径与 `relationshipClusters`/`impressions()`/`relationSignals()`/`personNames()` 对齐：旧式 her utterance/say 印象、任意来源 revise 指回印象、relation 线索、带 `source.person_id`/`audience=person` 的 her judgment/refusal，以及带**非空 `refs` 或 `about`** 的 her judgment/refusal 都算材料变化；未整合经历改为增量维护（拒绝/边界表 + 按 `refs` 索引的后续改口/新判断表 `unsettledExperiencesIndexed`，只遍历拒绝×改口，不扫全量事件），her judgment 使缓存失效；词面 token 按判断 id 复用；warm 同版本/同设置/同日直接复用结果；追加时全局门 `integrationGate` 先判（off/当日满 O(offers) 短路；turn 模式在索引路径用共享索引排序时间数组 `nonHerTimes` 二分计数 `nonHerAfter`，O(log N)，不扫全量事件），门开时也走增量状态而不全量重扫事件。`integrationStats` 对账今日卡数/候选数/字数/估算 token/预算余额；设置页 day 组新增只读行「今日经验回看成本」，`/perch/api/settings` GET 返回 `integrationCost`。
- **隔离与 B 不被占用**：提醒状态复用既有系统事件 `growth-review-offer`（source=system），key 前缀 `integration:`、card tag 前缀 `integration-card:`；不是她的话/判断/证据，不进自述、判断计数、recall、presentMaterial、relatedGrowth；不能被 `perch_remember` 的 refs/evidence_refs/counterevidence_refs 引用。B 的 `scheduleReview` / `growthReviewStats` 显式排除 integration offer，日上限/冷却/成本互不占用。DSH 动态 context 双次求值沿用 B 的处理：仅 `assemble` 阶段只算文本不写 offer，`refresh`/无 context 时才写。
- **格式与依赖**：不新增事件类型、不改账本格式、不升 `LEDGER_FORMAT_VERSION`、零新增依赖、零额外模型调用。

## 新增/变更的设置（day 组）

| 字段 | 默认 | 范围 | 含义 |
|---|---|---|---|
| growthIntegrationMode | day | off / day / turn | 经验回看节奏：off 关闭（不产候选不写 offer）；day 每天最多出到每日上限；turn 每隔若干条新消息再出 |
| growthIntegrationEveryTurns | 8 | 1–50 | turn 模式下距上次 integration offer 至少几条新的非她发言才再触发 |
| growthIntegrationDailyLimit | 1 | 1–5 | 每天最多几张回看卡 |
| growthIntegrationMaxChars | 600 | 200–2000 | 每张回看卡字数上限（含标题与格式） |
| growthIntegrationCooldownDays | 3 | 1–30 | 同一候选至少隔几天再提醒 |
| growthIntegrationMaxItems | 2 | 1–3 | 每张卡最多几条候选 |
| growthIntegrationMaxOffers | 2 | 1–5 | 同一候选最多提醒几次 |

## 硬边界（务必守住）

- 只读派生：不改账本（除系统提醒状态 `growth-review-offer` 外）、不自动写 judgment/revise/impression/relation、不新增存储、不评分/亲密度/结论。
- 回看卡只摆材料 + 开放问题；没落账的永远是候选，不进自述/身份/核心立场。
- 预算放不下只减少候选条数，不截断原文/依据/反证/不确定/开放问题。
- 未整合经历不猜别人反应、不判让步、不评价、不自动写。
- 性能：新节必须走共享增量索引；既有 14 节预算不回退；追加 1 条首次 pass 不整本读账本。

## 怎么验

- 基准（C-AC7）：`node tools/bench-ledger-latency.mjs --ledger <隔离副本.jsonl>`（含 15 节，`integration` 在列）须 `BENCH-PASS`；本任务证据见 `tasks/T-106/evidence/bench-c-ac7.txt` / `.json`（隔离副本 12,370 条，合成 61,850 条 = 5×）。12k 隔离副本 warm 全 pass 1.5ms / growth 0.4ms / integration 0.3ms；追加 1 条首次 pass 2.7ms、整本读 0 次、`appendReads=1`；合成 61,850 条 warm 1.1ms（0.73×），追加首次 pass 2.4ms（vs 1× 追加 2.7ms = 0.89×）。**门打开路径**（assemble 语义不写 offer，覆盖每天首次/换日/无候选可展示后的追加）：12k 冷 total 183ms / integration 7.1ms，warm 1.3ms / 0.2ms，追加后首次 pass 1.9ms（最差 2.1ms）/ integration 0.3ms（最差 0.4ms）；合成 5× 冷 total 848.1ms / integration 28.8ms，warm 1.2ms（0.92×），追加后首次 pass 2.4ms（最差 3.3ms，1.26×）/ integration 0.6ms（最差 1.1ms；相对预算 ≤max(1.5×1×, 1ms)=1ms，绝对预算 ≤100ms）。**turn 模式门判路径**（预置前一天 offer、`growthIntegrationMode=turn`、每次追加 her 判断后轮次未到门仍关闭）：12k 追加后首次 pass 1.8ms / integration 0.2ms，合成 5× 1.8ms（1.00×）/ integration 0.2ms（1.00×），不扫全量事件。冷建索引是 O(n) 线性重建（可从账本重建；12k 全 pass 冷 ≤1s），5× 比值门槛按既有口径只约束 warm 与追加首次 pass；warm/追加 `fullFileReads=0`、`appendReads≥1`。
- 测试：`test/rewrite/integration.test.mjs` 15 条覆盖 C-AC1..C-AC7（主题/候选预算/隔离/B 不被占用/关系性/未整合经历/设置与真实入口/增量失效/增量主题与纯函数等价/冷建未渲染同 token 集改正文/失效口径对齐（旧式印象与任意来源 revise）/真实写入路径可达/新判断指回拒绝/共享索引真实写入失效回归（refs→印象、refs→拒绝、about、refusal refs）/turn 模式索引路径与 nonHerAfter/未整合增量与纯函数等价）；全量结果见 `tasks/T-106/evidence/`（`test-rewrite-c-ac8.txt`、`node-test-full-c-ac8.txt`、`release-check-c-ac8.txt`）。
- **C-AC9（真实会话）由 owner 或 owner 指定的人实跑真实 DSH 隔离会话验收**：实际看到整合/关系性候选（若有可展示的），自己决定是否 `perch_remember`，并确认候选未自动变判断/印象；本实现不模拟、不代验。

## 相关文件

- 实现：`src/integration.js`（新）、`src/growthindex.js`（`presentIntegrationIndexed`/缓存与失效）、`src/growthreview.js`（`isIntegrationOffer`，B 排除 C offer）、`src/l2wirepresent.js`（`presentIntegration` + `perch:integration` 节）、`src/settingsschema.js`（7 个设置）、`plugin/index.js`（注册/双次求值/成本）、`plugin/client.js`（成本只读行）、`tools/bench-ledger-latency.mjs`（15 节 + 追加取实际末条）。
- 测试：`test/rewrite/integration.test.mjs`（新）及既有 A/B/T-105 回归。
