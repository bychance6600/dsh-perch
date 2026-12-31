## 1.4.2（2026-12-31）

- **心智层 P1–P5**：计划修订后的进度与自主上下文一致；跨天事项按显式引用关联并在歧义时澄清；判断、印象、自述、拒绝统一区分现行与历史；感受、意愿、自主行动和投递不确定性分开；结果回看、修订新依据、适合范围、兴趣/改变回看与克制的关系修复进入成长回看。
- **X1/X2 与恢复**：初识背景按当前绑定会话提供，保留独立判断并理解中国家庭语境；恢复预检只读、显式路径、异常时不建议切换；同源转述不重复计数、反证与正常分歧保留；非 live 发送缺少显式停止记录时从账本回退检查。
- 包入口导出 `preflightRecovery`；离线包保留 Windows FFmpeg，完整包含新增运行模块。
- 验证：全量 `node --test` 2672 条 / 2671 过 / 0 红 / 1 skip；`release-check --strict --run-tests --pack-json ...` PASS 27 / FAIL 0。X3 共同相册按 D-2026-12-31-015 暂缓。

## 1.4.1（2026-12-28）

- **兼容 DSH 0.4.0-rc.1**：`Workspace` 实体不再有 `path`，改为 `defaultEnvironmentId` + `workspaceRegistry.environments.mainDirectory()`；dsh-perch 的 `herhome` 现在两种形态都能找回既有「她的家」工作区，修掉 0.4 下 `created` 误判 → 启动时新建会话并 `session-lost` 换房的问题（保留旧 `w.path` 兜底）。
- **B站 / 抖音主动搜索修复**：抖音搜索改走首页搜索框（等待页面水合 → 输入关键词 → 回车 → 落 `/root/search/` 读 `general/search` 响应；直开 `/search/` 现在会被验证码中间页拦），保留旧路线兜底；B站 `hot` 等价到热门榜 `rank`，并在 `perch_look` 工具说明里写清两个源各自支持的动作。
- **README 与流程图**：中英 README 更新记忆召回 M1–M3 与 QQ 前情 16 条说明；用 archify-dsh 重画「她怎么想起以前的事」流程图（`docs/promo/diagrams/growth.{svg,html,json}`）；README 图片/文档链接改指 `main` 分支。
- 测试基线：`node --test` 2433 条 / 2432 过 / 0 红 / 1 skip；`release-check --strict --run-tests` PASS 17 / FAIL 0。

## 1.4.0（2026-12-27）

- **D 后续修复：主题聚合重做、主动回看、证据提示与可见性（T-108～T-111）**：C 主题聚合改用 `Intl.Segmenter` 分词 + 高频词上限 20 + 两条共享≥3 词才连边 + 簇≤20；默认「经验与关系回看」字数 200→600，主题回看≤2 秒；`perch_recall` 新增只读 `kind=review` 按需回看；`growth-relevant` 末尾加证据/复审指引；owner 可在主人 DSH 看见自己在 QQ 私聊里说的原话（只放行 `source.kind=owner`，warm 增量对齐）；两处性能小修。
- **记忆召回 M1/M2/M3 + QQ 前情扩窗（T-112/T-113，spec-memory-recall@1）**：M1 记忆问句先 `perch_recall` 再答；M2 她自己近 7 天（≥2h）原话同义归一 + 近期加权进「眼下用得上的」；M3 每轮常驻「要紧旧话」（近 14 天关系/承诺/身份/边界 her utterance top4，不用 cue 自动带上）；QQ 唤醒前情 4→16 条。owner D-2026-12-27-001 认可轻微超标，bench --readonly 稳态口径通过。
- **成长闭环 C：经验整合与关系性（spec-growth-loop-c@3，T-106）**：新增只读派生模块 `src/integration.js` 与独立动态提示节 `perch:integration`（`L2_WIRE_SECTIONS`，order 134，标题「经验与关系回看」）。C1 主题聚合/立场簇只从现行 `her` judgment 派生（refuted 不进、refined 用现行表述；`scope:` 标签优先，否则词面双字 union-find 聚类；同主题 ≥2 条或单条有代价背书成簇，孤立无背书不成簇），每条带原文/id/时间/立场/依据/反证/不确定；C2 候选经验（主题簇、改过不止一次的判断、关系性、未整合经历）只摆材料+开放问题，稳定 key，整条取舍不截断；C3 关系性按 `personId` 聚合她自己的 impression（含 revise 改口与 verdict 标签）、relationSignals（范围/许可/扛过）、涉及该人的 judgment/refusal/revise/revision，印象并入关系性、不新建存储不评分不推断；C4 未整合经历只从 refusal/boundary-set 与后续她自己 revise 或后来的新判断指回派生：改口显示「你拒绝过…后来改过/后来这样想…」，否则「还守着的拒绝」只列原文与时间，不猜反应不用词表判让步；C5 独立预算/开关（day 组新增 7 个设置：mode 默认 day、everyTurns 8、dailyLimit 1、maxChars 200、cooldownDays 3、maxItems 2、maxOffers 2；off 不产候选不写 offer），`integrationStats` 对账今日成本，设置页 day 组新增只读「今日经验回看成本」，`/perch/api/settings` GET 返回 `integrationCost`。提醒状态复用 `growth-review-offer`（source=system，key 前缀 `integration:`、card tag 前缀 `integration-card:`），B 的 `scheduleReview`/`growthReviewStats` 显式排除它，日上限/冷却/成本互不占用；DSH 双次求值沿用 assemble 不写、refresh 才写。性能走 `growthViewOf` 共享索引：主题簇按事件增量维护（新增判断只并入/新建所在簇；改正文/推翻/合并时置 `fullDirty`，渲染前从 `ordered` 重建 judgments，冷建未渲染也返回新正文），改口≥2 候选按目标缓存，关系性按材料追加计数增量失效（口径与 `relationshipClusters`/`impressions()`/`relationSignals()`/`personNames()` 对齐：旧式 her utterance/say 印象、任意来源 revise 指回印象、relation 线索、带 `source.person_id`/`audience=person` 的 her judgment/refusal，以及带非空 `refs` 或 `about` 的 her judgment/refusal 都算材料变化），未整合经历增量维护（拒绝/边界表 + 按 `refs` 索引的后续改口/新判断表 `unsettledExperiencesIndexed`，只遍历拒绝×改口，her judgment 使缓存失效但不扫全量事件），词面 token 按判断 id 复用，`integrationGate` 全局前置门在 off/当日满 O(offers) 短路、turn 模式索引路径用排序时间数组 `nonHerTimes` 二分计数（`nonHerAfter`，O(log N)），门开时候选调度按 key 一次统计 offer 次数/最近时间（O(offers+candidates)）。round-1 独立审查 BLOCK 后补齐：C4「后来的新判断指回拒绝」、C3 `about`/`refs` 归入该人（真实 `perch_remember` 写入路径可达）与回归测试、主题簇 >4 条时标注总数、`growthIntegrationMaxChars` 下限对齐 200；`tools/bench-ledger-latency.mjs` 纳入第 15 节、按账本实际末条构造合成追加，并新增**门打开路径**（assemble 不写 offer）的 1×/5× warm+追加硬校验（冷建为 O(n) 线性重建，不计 5× 比值）。round-2 独立审查 BLOCK 后补齐：①关系性/未整合失效缺口（her judgment/refusal 的 `refs`/`about` 纳入 `intPersonsRev`，her judgment 纳入 `intUnsettledRev`，未整合改增量表；补共享索引真实 `writeNote` 失效回归）；②turn 模式门判 O(N) 全扫（索引路径 `nonHerAfter` 复用 `nonHerTimes` 排序数组二分；bench 新增 turn 模式门判路径 1×/5× 硬校验）；③增量主题状态 `fullDirty`（含冷建未渲染）从 `ordered` 重建、合并前对齐（补同 token 集 refine 首次渲染等价回归）；bench 另加门开/门判 integration 相对预算 ≤max(1.5×1×, 1ms) 断言。隔离副本 12,370 条实测：15 节 warm 全 pass 1.5ms、append1 2.7ms（`fullFileReads=0`、`appendReads=1`）；合成 61,850 条（5×）warm 1.1ms（0.73×）、append1 2.4ms（0.89×）；门开 12k warm 1.3ms/追加 1.9ms（integration 0.3ms），5× 门开 warm 1.2ms（0.92×）/追加 2.4ms（1.26×，integration 0.6ms）；turn 门判 12k 追加 1.8ms / 5× 1.8ms（1.00×，integration 0.2ms/1.00×），`BENCH-PASS`。不改账本格式/事件类型/字段、不升账本版本、零新依赖、零额外模型调用；说明见 `docs/成长闭环-C-说明.md`。
- **T-105 v2：所有对话读取路径统一不再整本重读账本（spec-ledger-latency@2，D-2026-12-26-008）**：v1 只接了 14 节；这次新增共享账本读视图 `src/ledgerread.js`，把 `perch:continuity`（换房带来的记忆）、`perch_recall`、`perch_diary`/写 taint（capture）、reflect、toolsay、roomlate、roomwire、lookintake、出站审计、wake runtime 等对话读取全部接入：按 `size+mtimeMs+ino+首尾 256B` 判鲜，warm 命中只返回浅拷贝；纯追加只读新增字节并入；截短/同大小改写/坏尾/半行回退 `snapshot.readEvents` 原口径（错误语义不变）。12,313 条副本实测 `perch_recall` cold 151ms → warm 96/88ms；追加 1 条后 93ms 且 `appendReads+1`、`fullReads` 不增、`bytesAppended=658`。只去掉整本重读；工具检索本身仍 O(账本)（12k→61k warm 88→431ms），不在 v1 的 1.5× 承诺内。round-2 后 plugin 的 cachedReadEvents（liveEventsOf/toolDeps.contact/contactBlocked）miss 也走 ledgerread，A5 旧「追加后 fs.readFileSync 一次」断言按 v2 改为「追加走 ledgerread 增量、fs.readFileSync 不增」；ledgerread 增量前先核对旧区间首尾 256B 指纹（首尾范围覆盖等长改写，原地改写变长不会混旧前缀）；冷读时若并发追加，缓存大小取实际读到字节数（不重复事件）。新增 `test/rewrite/ledgerreadcache.test.mjs`（7 tests）；test-rewrite 2404 条（2403 过/0 红/1 skip）、node --test 2405 条（2404/0/1）。
- **每轮成长检查与 14 节 L2 都不再随账本变长（T-105 / spec-ledger-latency@1，attempt 2）**：在 `src/growthindex.js` 的共享派生索引之上，把**全部 14 节**改为共用同一份按账本版本判鲜、追加只读新增字节的 visible 视图（不再每节各自 `l2EventsOf`+`filterVisible`；`src/visibleview.js` 把 visible 关联到索引，`quoteOf`/`presentMaterial` 走 `bySeq`/现行性/淡出的 O(1) 读）；其余 11 节中与时间无关的 9 节（knowledge/claims/absorb/narrative/relation/hazards/hot/impressions/self）新增输出缓存 `src/l2outputcache.js`：warm 直接命中，追加后按「新事件是否可能影响该节」的保守依赖判定复用或重算（输出仍由原 present 生成）；`material`/`will` 每次按 now/settings 现算但走共享索引（`willEvents` 小表 + `byId`）；`perch:affect` 追加也改为只读新增字节增量并入证词子集。成长三节继续增量：due 用 anchor 有序表+二分、pending 用待补集合、faded 用触点有序表、相关匹配用倒排+只维护 top maxItems、教了没记按时间窗边界缓存+追加依赖复用、追加新判断只动受影响 id（不再全量清轨迹/重排/重扫）；索引与缓存只驻内存、LRU 有界（4 文件 × 4 视图），可从账本重建。语义/文案/阈值/600 字预算/offer 写入时机（assemble 不写、refresh 才写）不变；不改账本格式/事件类型/字段、零新依赖、零新模型调用。第二轮实测（12k 隔离副本 / 合成 61,565 条）：warm 14 节全 pass 7.70s → **≈1.1–1.3ms**（合成 ≈1.0–1.1ms，**相对 1× ≈0.9× ≤1.5×**），growth 7.59s → ≈0.3–0.4ms；**追加 1 条后首次 pass ≈2.8–2.9ms、整本读 0 次**（合成 ≈1.9–2.0ms，≈0.7×）；冷 pass ≈167ms；`--aged --readonly` warm 16.5ms。`tools/bench-ledger-latency.mjs` 现硬校验：12k warm/追加 ≤300ms 且 growth ≤100ms、合成全 pass ≤500ms 且 **full pass ratio ≤1.5×**、合成追加后 ≤500ms 且相对 1× 追加 ≤1.5×、warm/追加 `fs.readFileSync` 0 次，超线退出非 0；新增 `test/rewrite/l2cache.test.mjs`（23 类追加事件 14 节对拍 + affect 增量）与 `growth-latency.test.mjs`（50k 追加预算）；`AGENTS.md` 增「每轮热路径先报预算、O(n²) 禁入」并更新预算行，说明见 `docs/成长检查性能-说明.md`。
- **成长闭环 A：证据落盘、修订 verdict 与复审记录契约**：`perch_remember` 的 `judgment` 现在把 `evidence_refs` / `counterevidence_refs`（支持/反证这条判断的账本事件 id；每个 id 需可见、未删、非 derived、非 diary，去重后各限 20）真正写进账本事件，并由「我的成长轨迹」（perch:growth）按依据/反证/不确定回注给提示，不再只算 taint；`uncertainty` 继续用 tag 落盘并进入同一读取路径。改一条判断统一用 `kind=revise` + `verdict`（confirmed 确认 / refined 修正 / refuted 推翻，refs 指回被改的 judgment），旧 `revision` / `judgment-revised` 仍可读、按「旧式修订」处理、不伪造 verdict；`reviewDue` 只认规范复审记录（指向判断的带 verdict revise，兼容 legacy-review），confirmed 也能消掉到期；`findContradictions` 与成长轨迹共用同一「有修订」判定；`stance:doubt` 进入相关判断与复审通道。
- **成长提醒修误报/漏报**：主人教导后她口头应了但没落账的待补记，现在她事后补写（recorded_at 晚于主人消息、refs 指回原话，不再受 30 分钟上界）会自动消失；「嗯。」「嗯，」「行。」这类弱应答不再被当成口头承诺；「有行动还没后果」（pending）作为可读派生状态进复审待办。成长 kind 的 refs 在真实入口做目标类型校验（action-observed 至少一条 judgment、outcome-observed 至少一条 judgment/action-observed、revision/judgment-revised 至少一条 judgment、contradicts 至少一条 judgment），非法返回 bad-refs 不落账。
- **账本格式 v1 → v2**：`LEDGER_FORMAT_VERSION` 升为 2，新增 `evidence_refs` / `counterevidence_refs` 两个可选（可缺席）字段并登记新结构指纹；旧 v1 账本照常读、不重写旧行、不回填历史证据/verdict，迁移只作文档说明（见 `docs/成长闭环-A-迁移说明.md`）。
- **成长闭环 B：有预算的证据化复审与淡出**：新增系统事件类型 `growth-review-offer`（source=system，只作提醒状态——不进自述/成长轨迹/判断计数/`perch_recall` 召回/`presentMaterial`/`relevantGrowth`，也不可被 `perch_remember` 的 refs/evidence_refs/counterevidence_refs 引用；只改类型表指纹，不升账本版本）。从账本只读派生四类候选（到期回看 / 待补后果 / 矛盾 / 教了没记，不造新判断），按最新 revise 的 verdict（confirmed/refined/refuted）决定现行性，`presentMaterial` / `relevantGrowth` / 选材共用同一现行口径；复盘卡复用 `perch:growth-nudge`（order 132）入口，默认每天最多 1 张、每张最多 2 条、600 字预算（放不下整条减候选、绝不截断必展示字段，单条超预算整条不展示），day / turn / off 节奏、冷却、每日上限、最大提醒次数可配（day 组新增 9 个设置并真实生效）；旧判断 90 天未触碰且无未处理 pending/矛盾从自动提示淡出（不删账本、仍可 `perch_recall`），成长轨迹排序按冲突→待补后果→到期回看→最近活跃，相关性纳入否定方向与显式引用。设置页 day 组新增一行只读「今日复盘成本」。零额外模型调用、无新依赖。
- **成长闭环 B 的 round-1 审查返工**：offer 隔离补到全部 owner 可读面（`visibility.filterVisible` 默认剔除 `growth-review-offer`，只有 review scheduler 与 growth 协调显式读取；overview / memory-status / today / overview 搜索 / 目录 / 星图 / 来源 / 正文 / 查询期 / recall 的 events·byAction·items 都不再计 offer，旧 evidence_refs·counterevidence_refs 指向 offer 时读侧忽略）；复盘候选/卡用 refined 后的现行表述，`due`/`pending` 分桶后按「矛盾 → 待补后果 → 到期回看 → 教了没记」全局排序（预算 1 条时优先 pending）；同一 judgment 不在卡内 conflict+due/pending 重复，也不在同一轮／当日复盘卡与 `perch:growth` 重复占位（卡关掉或预算放不下仍回轨迹）；`growthReviewStats.chars/tokens` 改按整卡文本（标题 / `- ` / 换行）与渲染同源，并给出今日预算余额，设置页成本行显示已用与剩余，修 `/perch/api/settings` GET 的 `reviewCost` 取不到数据的问题；补 turn 门槛、冷却、dailyLimit、settings 保存→`presentL2RestPrompt` 真实入口、成本行与 F1–F7 回归测试。
- **成长闭环 B-AC8 实跑缺陷修复（DSH 动态 context 双次求值）**：DSH 一步里动态 context 先 assemble（context 带 toolStep）再 refresh（不带）求值两次；原来第一次求值就写 `growth-review-offer`，第二次因 offer 已在而返回空卡，准入提示里没有复盘卡。现在 `registerL2RestPrompt` 把 context 传给 `presentL2RestPrompt(sectionId, config, context)`，growth-nudge 仅 assemble 阶段只算文本不写 offer，refresh 阶段用同一 `scheduleReview` 结果返回同一张卡后才写 offer，下一 step offer 已存在则按日预算不再出卡；无 context 的直接调用保持旧语义。补直接入口、注册 context、growth+nudge 完整提示、无 context 四类回归。
- **修复 POSIX 下本机绝对路径直接传给 `perch_watch` 的 `url` 不被识别**：原来只认 Windows 盘符/UNC 与 `file://`，Linux/macOS 的 `/...` 会被当普通 URL 拒掉；现在 POSIX 绝对路径也按本地视频处理（`path` 参数与 `file://` 照旧）。随下次更新一起发布。

## 1.3.0（2026-12-25）

- **表情包完全由她自己管**：发送不再按来源、群或私聊范围拦截，库里任何一张都能在当前对话发；入站 QQ 图片不再自动塞进表情库，改由她调用 `perch_sticker(collect=true, label?)` 自己决定收哪张（不发送，可顺带命名）；`remove=true` 从索引和文件里真正删掉指定表情（不发送）；设置 → 表情库的删除按钮照旧可用，列表里的“可见性”改为展示来源。
- **教过的事要自己落账**：身份提示里的“我知道的事”和 `perch_remember` 的说明都补上引导——主人教的道理、定下的规矩、约好的事，或她自己想明白认同的重要判断，当场写进账本，不要只在嘴上回一句“记住了”。
- **认下的成长要能看见、也要用上**：`perch_remember` 写的判断如果没带 `refs`，原来会被提示词呈现层静默丢掉（她最近三条“不迎合别人、留住自己想法”的采纳判断就因此一直没进提示）；现在只要表了态（`stance`）就照常列进「我对别人话的判断」。新增 `perch:self` 提示节，把她没改口的自述和明确不接的事（拒绝）重新摆回提示词，不再只在旧事检索里才找得到。「我知道的事」不再被聊天原话、刷到的视频和 `[grep]`/`[read]` 工具记录挤满，有世界书知识条目时优先显示它们；「别人话里的说法」也排除工具感知记录。身份提示与 `perch_remember` 说明补上：认下的判断、对人的印象、说过的话处事时要拿出来用；对人有了新印象、关系有新变化、心里冒出想做的事时也主动记下。
- **成长闭环接上写入与呈现**：`perch_remember` 新增 `action-observed` / `outcome-observed` / `revision` / `judgment-revised` 四种 kind（refs 指回判断或它的行动），把“照着判断做了什么、后来怎样、因此怎么改”真正写进账本；新增 `perch:growth` 提示节（order 131）把已连线的成长轨迹摆回提示词，不再只靠换房携带。「关系里的三样和手上的东西」在还有未收尾承诺/问题时附上收尾用法（`promise-fulfilled` / `promise-dropped` / `question-answered` / `question-dropped`），`perch_remember` 说明也写明旧事收尾与成长轨迹怎么记。
- **看本地视频/图片**：`perch_watch` 原来只吃 http(s) 链接，桌面视频路径和 `file://` 都报 `bad-url`；现在新增 `path` 参数（与 `url` 二选一，也认 `file://`），直接读本机视频文件抽帧故事板并转写音轨，本地视频不算联网、不受“上网”总闸限制；images 仍走宿主 `read_image`（本机图片可以直接看）。身份提示“上网”一条也写明能看本地图片、视频和听声音。
- **看视频改成先粗看、再自己挑段细看**：默认不再固定抽满 12 格，按时长自动粗看（20 秒内 4 格、90 秒内 5 格、5 分钟内 6 格、更长 8 格）；`perch_watch` 新增 `from`/`to`（秒数或 `mm:ss`/`hh:mm:ss`），只细看指定时间段（默认 8 格、最多 12 格），时间码仍标整条视频里的真实时间，细看只抽画面不重复转写声音；B 站/抖音/直链/本地视频都走同一套。
- **成长自动补位（待办提醒＋核心判断优先）**：新增 `perch:growth-nudge` 动态提示节（order 132）——翻最近 14 天主人教导/约定→她口头应了→但 30 分钟内没写任何成长记录的话，列成带原话事件 id 的待补记清单，让她自己用 `perch_remember` 认/写（补记后自动消失；补记带了 `happened_at` 写早的按 `recorded_at` 也认）；距上次复审（反思/改口/旧判断复核）超过 7 天且之后又认下新判断时提醒回头复审。「我对别人话的判断」先保认下/存疑的立场（最多 6 条，新写的优先，其次才是旧判断复核采纳的），再补最多 2 条没接受/收回，防止日常碎话把核心价值挤出提示。
- **成长待办补全矛盾/复审材料，新增“眼下用得上的”**：带 `contradicts` 的判断会成对点出来让她自己选，后面用 revise/撤回指回即消；复审到期时把最近有行动/后果的成长轨迹、还没回音的问题一起摆出来。新增 `perch:growth-relevant` 动态提示节（order 133）：用最近几条非她的发言当话题，按字面重叠挑出相关的判断、自述、拒绝底线、印象和未了承诺/问题（最多 4 条，只在本轮确实相关时出现），保证核心立场不被固定条数上限挤掉。
- **当前数据整理**：她误收成表情的账本清理截图已从表情库删除（失效的 `_deleted` 条目和原截图文件一并清掉）；蓝发女仆手动改 scope 产生的重复条目已合并回一条，保留名字和原来源标记。
- **测试基线**：全量 `node --test` 2338 条（2337 过 / 0 红 / 1 skip）；`node tools/test-rewrite.mjs` 2337 条（2336 过 / 0 红 / 1 skip）。

## 1.2.7（2026-12-24）

- **修复 1.2.6 升级后 `perch_*` 工具丢失**：`restrictAgent` 的返回值不再被当成“是不是她”的判据；她的 agent 收窄失败只告警、绝不转成 `deny` 全部 `perch_*`，并从宿主报错的未知继承工具里剔除本机未安装的可选项后重试 allow；换房/启动/新建 agent 各路径统一按身份分流。
- **工具授权清单**：设置 → 其它新增“允许她使用的额外工具”，自动列出当前已装插件/额外工具（搜索 + 每页 8 个 + 手动输入），保存后撤旧收窄层并即时生效；未勾选插件工具与危险工具仍拒，内置能力工具/`perch_*`/`job_*`/`schedule_*`/`run_code` 不接受额外授权。
- **表情库不再一次铺满长列表**：设置 → 表情库改为搜索 + 每页 8 个 + 上一页/下一页，仍显示规则与实际登记条目。
- **QQ 发表情不再变成文字路径**：她在回复里写旧版就支持的 `[表情]media/stickers/...` 独占行时，出站只认 `[图片]`，整行被当普通文字发到 QQ；现在 `[表情]` 与 `[图片]` 一样读成图片段真正发出，路径不再出现在正文，越界/缺失仍按原校验只丢该行。另修主人私聊里 `perch_sticker` 把适用范围固定成 `private:owner`、认不出主人私聊收来的表情（`person:<主人 id>`）的问题；工具说明也明确发表情用 `perch_sticker`、不要手写文件路径。
- **测试基线**：全量 `node --test` 2316 条（2315 过 / 0 红 / 1 skip）；`node tools/test-rewrite.mjs` 2315 条（2314 过 / 0 红 / 1 skip）。

## 1.2.6（2026-12-24）

- **群聊防互相搭话**：设置页“说话·群”新增“群里随机搭话”开关（默认关：只接点名）；打开后才按每群参与度随机搭话（没单独设的群默认 `balanced`）；“每群参与度”改为按群白名单逐个下拉选择（安静/平衡/活跃），不用再手写 `gid:quiet`；点名的是别人时不随机跟风；@ 之后同一个人 30 秒内紧跟的一句话仍算对她说（`addressed:self` 标签）；姐妹 bot 的消息不再以普通群友身份随机参与，只有明确点名才唤醒；入站事件带 `sender:sister` 标签，唤醒文案标明对方是另一个 AI 姐妹。
- **禁言后停止自动回复**：自动回复/唤醒链路也检查接触停止记录，被禁言、踢出、拉黑等停止后不再唤醒模型、不发送，并清掉待发队列。
- **平台拦截不再无限重试**：`blocked_by_platform`（如 `retcode:1200`）直接判失败不再重试；临时失败最多重试 3 次后丢弃并释放 pending，后续消息不再被卡住。
- **对人的印象**：印象改记成 `think/think`，不再冒充“她说过的话”混进对话记忆与冷板凳；`perch_remember` 的 `about` 支持填看到的昵称、群名片、别名或人物 id，自动归到对应人物，未知或重名拒绝落账；`revise` 可指回印象完成改口；新增 `perch:impressions` 提示词节与 `perch_recall(kind=impression)`；实体页对旧手写称呼原样显示，不再显示成“未命名人物”。
- **换房后 perch 工具丢失**：换房期间新会话的 `agent/created` 可能早于 `rooms.json` 绑定切换触发，原先会被判成“非她”并 `deny` 全部 `perch_*`，之后 `allow` 也压不过 deny；现在换房窗口内先挂起新 agent 的判定，换房收尾按最新绑定统一收窄，`onRotated` 在宿主还没登记新 agent 时也能从挂起列表拿到它。
- **测试基线**：全量 `node --test` 2307 条（2306 过 / 0 红 / 1 skip）；`node tools/test-rewrite.mjs` 2306 条（2305 过 / 0 红 / 1 skip）；`release-check --strict --run-tests`（带 pack dry-run）PASS 27 / FAIL 0 / INFO 1。

## 1.2.5（2026-12-23）

- **QQ 私聊与合并**：主人与她、以及她与姐妹的 1v1 私聊不再做出站跨人隐私拦截，群聊、熟人和陌生人私聊保持原限制；入站连续气泡合并窗口放宽到 2.5 秒，她正忙时延长到 10 秒继续并入；修复忙时队列队首未移除导致重复重放，入站图片下载未配置 `fetchImpl` 时回退全局 `fetch`。
- **表情包**：QQ 渠道能力补上 sticker，`stickerUseVerdict` 以 `send` 数组为准并保留 QQ 图片降级；表情库空索引不再自锁，能识别旧版 `<hex>_<source>.<ext>` 文件并重建索引。
- **换会话携带包**：同时带上主人和她最近说的话并标注说话人，新会话首轮按「他：…／你：…」成对呈现，窗口不切断一对对话；L0 增加 `dialogue` 对话锚点并排在 `style` 前；换会话场景不再逐条附 taint 提示。
- **测试基线**：全量 `node --test` 2297 条（2296 过 / 0 红 / 1 skip）；`node tools/test-rewrite.mjs` 2296 条（2295 过 / 0 红 / 1 skip）；`release-check --strict --run-tests`（带 pack dry-run）PASS 27 / FAIL 0 / INFO 1。

## 1.2.4（2026-12-23）

- **QQ 气泡拆分**：纯文字回复按空行拆成多条气泡，按原顺序发送、每条间隔默认 800ms；段落内单换行不拆，带图片的消息保持单条；整段只过一次隐私/出站检查，账本仍按一次表达记；中途某条失败会停住剩余气泡，自动回发不把已发出的整条重新排队重发。
- **测试基线**：全量 `node --test` 2288 条（2287 过 / 0 红 / 1 skip）；`node tools/test-rewrite.mjs` 2287 条（2286 过 / 0 红 / 1 skip）；`release-check --strict --run-tests`（带 pack dry-run）PASS 27 / FAIL 0 / INFO 1。

## 1.2.3（2026-12-23）

- **显式数据根配置修复**：真实 DSH profile 只给 `root` / `settingsRoot` 时，插件会按同一数据根补齐设置根、账本路径、工作区与 `instanceId`，不再因路径缺失导致设置 → 数据页读不到迁移状态、旧判断复核不显示、`perch_recall` 返回 `internal`；生命周期入口同时支持从 `root` 回退定位数据根。嵌入调用与只给 `ledgerFile` / `workspaceRoot` 的配置保持原口径。
- **插件市场素材**：更新市场图集与宣传头图。
- **测试基线**：全量 `node --test` 2282 条（2281 过 / 0 红 / 1 skip）；`node tools/test-rewrite.mjs` 2281 条（2280 过 / 0 红 / 1 skip）；`release-check --strict --run-tests`（带 pack dry-run）PASS 27 / FAIL 0 / INFO 1。

## 1.2.2（2026-12-23）

- **权限与会话边界（G01）**：11 个 `perch_*` 工具只允许她的绑定会话调用；其他会话隐藏并拒绝，已在线 agent 也会补上拒绝掩码，权限收窄失败关闭。
- **QQ 入站、唤醒与回发**：群参与度 roll 真正传入入站策略；QQ 回合的工具读取与宿主感知按当前受众落账（G02/G03/G15）；主人 DSH 发言计入主人活动窗（G07）；`perch_sticker` 在 QQ 不支持表情时按图片降级外发并记投递账（G04）；自动回发失败退回队列按退避重试、等不到 `turn/end` 静默兜底、`followup` 被拒时输入退回重递（G05）；私聊按主人/熟人/姐妹/半熟人/陌生人分流，姐妹刹车与自动回复投递账接线（G09）；`expectedAccountId`/机器人 QQ 号真正拦截错账号入站与发送（G10）；QQ 入站与 DSH 会话捕获在账本层按事件 id 只写一次（G24）。
- **看世界、媒体与表情**：B 站登录 cookie 接入看世界采集与 `perch_watch`，字幕 CDN 与 ffmpeg 参数不透传 cookie（G08）；看世界已看列表持久化到 `look-state.json`（保留最近 500 条），世界设置缺少 `settingsRoot` 时回退数据根的 `config.json`（G17）；`watch`/`hear` 透传真实失败原因，`too-large` 不再误报 `unreadable`（G16）；看视频故事板 Windows 字体路径跨平台拼接修正。
- **作息、设置与接口**：醒来时段支持跨夜与起止相同（视为全天），保存后立即按新时段排期与叫醒（G13）；静默时段 `HH:MM` 按分钟生效（G14）；显式配置路径缺 `instanceId` 时生命周期入口可用（G12）；主人冷却默认统一 30 分钟，不主动找陌生人、短视频下限、表情库上限/闲置天数、更新方式等固定/只读项运行时真正读取设置值（G22）；`/perch/api/settings` 兼容宿主预解析的对象请求体（G25）；只配置 `links.githubIssue` 时反馈链接优先指向该仓库（G23）；便利贴已读说明与持久化行为对齐（G18）；旧 `/perch/api/lifecycle` 与 `/perch/api/migrate` 清理无入口残留（G19）。
- **发布面与文档**：20 个开发离线/评测模块移到 `tools/offline/`，不随 npm 包发布（G20）；移除预留但无入口的 `schedule_*` 工具通道（G21）；AGENTS、使用指南、README 与 1.2.2 现状对齐（G26）；CI 跨平台测试环境兼容修复。
- **测试基线**：全量 `node --test` 2280 条（2279 过 / 0 红 / 1 skip）；`node tools/test-rewrite.mjs` 2279 条（2278 过 / 0 红 / 1 skip）；`release-check --strict --run-tests` PASS 17 / FAIL 0。

## 1.2.1（2026-12-22）

- **QQ 唤醒补前情回顾（2026-12-22）**：她「刚说完就忘」排查确认不是上下文丢失——DSH 会话里上一轮原话与回复都在、没有压缩，是模型这一轮没接住上一句。现在 `buildQqWakeContent` 在递新消息时附带最近八轮（最多 16 条、每条 240 字；T-113 起）双方说过的话作为「只当上下文，不是新指令」的前情，并明确提示「回之前先接上前面刚聊过的话，别把刚说过的事当成没说过」；`createQqWaker` 按会话记录对方入站与她的已发回复，`clear()` 一并清空。补充纯函数与 waker 前情回顾/截断/清空测试。

## 1.2.0（2026-12-22）

- **抖音搜索采集修复（2026-12-22）**：搜索改为直接打开搜索页，同时捕获新版 `/aweme/v1/web/search/item/` 与旧版 `/aweme/v1/web/general/search/` 响应，并兼容顶层 `aweme_list` 与 `data[].aweme_info`；接口没返回时用页面视频链接兜底并重试一次。修复首页搜索框回车在 headless 里不一定提交、且只等旧接口路径导致搜索报 `collect-failed`。
- **QQ 出站图片补认工作台目录（2026-12-22）**：ComfyUI 按会话 cwd 把图落在 `<root>-workbench/media/qq/comfy/`，而 QQ 出站之前只在数据根 `<root>/media/` 里找，找不到图片行就只发了正文。现在 `hostSend` 会按同一套 `media/` 边界依次查数据根和工作台根，路径越界/软链接逃逸校验不变。
- **perch_say 主人 QQ 直发（2026-12-22）**：主人 QQ 桥已连接且 `canSend`、配置了主人号时，`perch_say(to=owner)` 在 `activeConversation` 为空时不再只写成「留话」排队，而是经宿主 QQ 客户端真正发出；主人正在 DSH 会话里直接跟她说话的互动回合（`source.kind==='user'`）不受主动说话冷却限制；QQ 通道不可用或未连接时仍按原口径留话。
- **出站括号动作不再被过滤（2026-12-22）**：`scrubScaffold` 只剥 DSML 与工具汇报口吻，保留括号里的动作/旁白和原全角标点，QQ 发出的内容与 DSH 一致；纯工具汇报仍整条不发。`hostSend` 同时补上独占一行的 `[图片]media/...` 出站图片标记：校验路径在 `<root>/media` 内后读成 `base64://` OneBot image 段，缺失/越界只丢该行、正文照发；修复她画完图发到主人 QQ 时只到文字不到图。
- **看视频接上抖音渠道 translator（2026-12-22）**：`src/worlddouyin.js` 新增 `douyinMediaOf` / `douyinInputHeaders` / `createDouyinMediaResolver`：复用本机 headless Edge/Chromium 与 `<root>/douyin-profile`，只读打开作品页并轮询 `/aweme/v1/web/aweme/detail/` 响应，从 `aweme_detail` 取视频直链（优先 `play_addr` 直链）、时长、标题和作者，连同 Referer/UA/profile 抖音域 Cookie 请求头交给通用 `perch_watch`；`createWorldPull` 增加平台无关的 `resolveVideo` translator 钩子，画面仍走通用 `storyboard.js`、声音仍走通用 `decodeToWav` + 宿主 ASR，流地址与 Cookie 只在内存传给 ffmpeg，不进工具输出、账本或日志。抖音详情响应缓存上限从 120 提到 600，避免被页面静态资源挤掉；`plugin/index.js` 默认注入抖音 translator（构造时不启动浏览器），`perch_watch` 描述补上抖音视频。新增抖音解析/翻译器/plugin 接线测试与通用 translator 钩子测试。
- **看图接入 QQ 入站图片（2026-12-22）**：新增 `src/qqimages.js` 从 OneBot `image` 段取公网 URL、限时限大小下载并嗅探 PNG/JPEG/GIF/WebP，再经宿主 `attachments.saveImage` 保存；QQ 唤醒消息改为可携带宿主 `ImageBlock`（`{type:'image', attachment}`）进入她的 `UserMessage.content`，纯图片消息也能唤醒，图文消息按「文本块 + 图片块」递送。当前模型不支持图片（`inputModalities` 无 `image`）或图片保存失败时不硬塞图片，文字如实说明；宿主 `read_image` 兜底仍保持既有白名单/入账接线。
- **看世界·看视频补上画面故事板（2026-12-22）**：新增平台无关的抽帧拼图内核 `src/storyboard.js`（复用既有 `framesFor` / `extractFrameArgs` / `storyboardPlan`）：视频流按自适应均布取每段中点（≤12 格，短频不会被压成 1 格、避开 0 秒黑场）抽帧，每格缩放并烧入格号与时间码，个别帧失败标「缺帧」，最后拼成一张 JPG；B 站视频和公网视频直链都只做「链接→流+时长+请求头」翻译（直链用 ffmpeg 探测时长），画面与字幕/ASR 可各自成功（`partial` 如实），`transcript_only=true` 时只听不抽帧。`perch_watch` 经宿主 `attachments.saveImage` 落成附件引用（懒取服务），`output.render` 在文本后追加 `{type:'image', attachment}` 图片块，账本正文记录故事板格号与时间码；模型 route 不支持图片输入或没有图片通道时不白抽帧、不拉 playurl，文字如实注明「画面没抽到」。`perch_watch` 工具描述同步为「抽画面故事板 + 字幕/转写」；新增 `storyboard.test.mjs`、直链/模型能力/懒取附件与图片接线测试。
- **QQ 回复**：按宿主本轮实际接收的 QQ 输入绑定目标；沉默轮结束释放目标，尚未递出的排队消息跟随新会话。重启前未结束的回复不自动重发，避免把新输出发给旧收件人。
- **换房与叫醒**：携带、常驻、派生笔记和叫醒候选遵守当前重置周期与删除标记；携带包写好后发生重置或删除则停止注入；兑现的承诺不再当作待携带项。
- **迁移**：参考件、设置、媒体或报告落盘失败不报迁移成功；新迁移记录覆盖前的文件和允许回退的日程字段。回滚失败不报完成，发生中断时保守阻止写账。没有回退记录的历史迁移不自动退回。

- **1.1.0 回归修复（设置 / QQ 桥 / B 站与抖音登录 / ffmpeg / 运行自检 / 反馈通道）**：
  - **QQ 渠道**：设置页恢复启用、桥 WS 地址、访问令牌、主人 QQ 号、机器人 QQ 号（可选）编辑；令牌用 `<root>/keys/secret.key` 加密写入 `secrets.json`（AES-256-GCM），响应与页面只回「令牌已配置」，不回显明文；旧 `channels.qq` 的非秘密字段作为设置页初值（旧明文令牌不读，保存 QQ 组后才写入 `config.qq` 设置组）。保存后运行时按新配置停旧连接并重连；未填机器人 QQ 号时从桥上报的 `self_id` 自动认领身份并回填 `accountId`（显式填写则严格核对），`ownerId` 多值取第一个。
  - **QQ 入站唤醒补修（2026-12-22）**：DSH 重启后绑定会话不在线（`ctx.get('agents').get(sid)` 为空）时，入站消息虽已落账但叫醒会被当作 `no-agent` 跳过；现经宿主 `sessionController.commands.resolveAgent` 恢复绑定会话后照常 `followup`，`createQqWaker` 与定时叫醒 `createWakeRuntime` 都支持异步 `getAgent`/`d.agent`（定时叫醒同样经 `hostAgentOf` 恢复不在线的绑定会话）。
  - **QQ 群回复出站补修（2026-12-22）**：她的 QQ 回复在发送前会被自动入账；之前一律记成主人私聊受众，群回复进入出站跨人检测时账本里已有同一段文本，自己命中自己，导致每条群回复都被换成「这件事我不方便说」。现在按 QQ 回发目标记实际受众（群→`group`、陌生人私聊→`person`、主人→`owner`），群回复不再进入主人私聊对照池；跨人泄露检测的误伤另见下条。
  - **QQ 群回复跨人误拦补修（2026-12-22）**：跨人对照池改为只收别人私聊递来的内容（`source.kind !== 'her'`），不再把她自己在私聊里说过的话（如重复的自我介绍、常用话）当成私聊秘密；此前私聊里的「来了。大家好，我是云雀，叫我雀雀就行。」与群里的自我介绍共享 6 字窗口，群回复仍会被换成「这件事我不方便说」。别人私聊原文跨人仍拦截。
  - **第 8 层换房接入运行时（2026-12-22）**：新增 `src/rotationruntime.js`，每轮结束（drain 后）从宿主 `sessionController.projections` 读水位/轮数/自然边界（`contextPressure`、`sessionStats`、`turnBoundary`、`inbox`、`approvalState`），按 `rotationAction` 触发 90% 自然边界、95% 强制、100 轮、轮末 error 与手动换房；经 `ensureTalkSession(forceRotate)` 新建会话、CAS 换绑、归档旧会话（不删除）、写 rotation 事件与携带包/体温层；投影读取带 `AbortSignal`（宿主 `projections(request, signal)` 需要）。修正 `roomwire` 滞回判定改用上次落盘的 armed（使 90% 自然边界可达；回落 ≤40% 由运行时重新武装）。新增 owner-only `POST /perch/api/rotate` 与设置 → 数据「现在换房」按钮（轮中请求等本轮结束再换，轮末事件/手动请求共用同一流程）；路由 42→43、disposer 44→45；新增 `test/rewrite/rotationruntime.test.mjs` 7 条与跨人误拦回归。
  - **B 站与抖音登录**：接入默认 B 站扫码 HTTP transport（生成二维码、轮询状态与 cookie）与抖音默认可见浏览器登录（CDP 读登录 cookie）；B 站扫码接口返回二维码 SVG 并在设置页显示图片；登录 cookie 加密写入 `secrets.json`，旧 `owner.json` 的 B 站 cookie 作为初始已登录态（只读、不改写、不回显）。
  - **抖音登录窗口补修（2026-12-22）**：状态检查 `browser.check` 发现已登录 cookie 时不再立即关闭浏览器（设置页打开后自动刷新状态会把刚弹出的浏览器立刻关掉，导致窗口一闪就没了）；旧窗口改为下次点登录时统一关闭。
  - **ffmpeg 与安装口子**：运行治理自检、`/perch/api/assets-status`、世界媒体统一按插件包根目录 `PLUGIN_ROOT` 查找随包 `bin/<平台>-<架构>/ffmpeg`（修复 `appDir='.'` 找不到的问题）；`package.json.files` 恢复 `install.ps1` 与 `tools/setup-ffmpeg.mjs`，`tools/setup-ffmpeg.mjs` 改用 `src/executor.js` 的 `resolveFfmpeg` 并保持零依赖。
  - **运行自检与安装入口**：`/perch/api/health` 接真实检查（面板 / QQ 桥 / B 站与抖音登录 / ffmpeg / ASR / 声纹），`/perch/api/restart` 与 `restart-status` 接真实渠道重启和任务状态（显式注入的 healthChecks/restartFn 仍可覆盖）；ASR 准备/取消按钮从宿主 `ctx.get('speechToText')` 取服务，`assets-status` 的 GET/POST 使用同一服务来源。
  - **反馈通道**：关于与反馈页默认带项目仓库、GitHub issue、QQ 群与 GitHub Star 入口（可用 `config.links` 覆盖），不再因未配置而全部隐藏。
  - **测试/文档**：新增 `logintransport.test.mjs`（B 站/抖音 transport、secretstore）与 `settingsqq.test.mjs`（设置→QQ 运行时重连、登录 cookie 加密落盘），更新 settings201/settingsapi207/ui011/ui020/wiring206/qqclient；README、README.en、使用指南、常见误读、迁移指南、渠道-换桥同步。
- **许可清理**：`LICENSE` 只保留本项目（bychance6600）的 MIT 版权行；`NOTICE.md` 保留旧线 `lib/` 留档、`lib/vendor/uqr.mjs` 与 `src/vendor/uqr.mjs`（uqr@0.1.2，Anthony Fu，MIT）声明；`docs/从哪来.md`、`docs/常见误读.md` 同步。
- **数据页去掉直接改写口子**：移除「别名确认」「记录更正」UI 与 `/perch/api/owner-alias`、`/perch/api/owner-amend` 两个写入路由（路由 44→42、disposer 46→44）；她的记录只能由她自己落账。
- **旧判断复核只认她本人**：只列、只送「跟她说话」的绑定会话；她本人在绑定会话里用 `perch_remember` 写引用旧判断出处的 `judgment` 时工具自动带 `legacy-review:self` 标记，别的会话代写会被拒绝；复核进度只统计带该标记的本人 `judgment` 的 `refs`。设置 → 数据新增「旧判断复核」自动续批（每轮最多 3 页，无进展/失败/停止即停，不重复发同一 `offset`）。自动续批这一轮的提示词、她的汇报和宿主工具读取不自动入账，只留她自己的 `judgment`；平时普通聊天照常入账。README、使用指南、迁移指南、常见误读同步为绑定会话口径。
  - **换房记忆接续与体检接线补修（2026-12-22）**：换房成功后写携带包/体温层/L0/居民快照到 `rooms/continuity/`，新会话首轮经 dynamic context `perch:continuity` 注入「换房带来的记忆」，轮末消费清空（失败不写、不重复注入）；QQ `主人 QQ 号` 支持多个号（逗号/空白/分号/数组），入站准入、唤醒、回发与 `qqConfig` 全链路按主人名单处理，第二主人号私聊按 owner 准入并回到实际来信号。表情库工具改读真实 `media/stickers/index.json`，接受 canonical `capabilities.stickers`（兼容旧 `sticker`），使用后更新 `lastUsedAt/usedCount`；表情导入路由单独放宽到约 7MB 请求体（5MB 原图 base64），其余 owner 路由保持 64KB。诊断导出未注入 writer 时默认写 `<root>/diagnostics/perch-diagnostic-*.json`（脱敏、0600 原子写），无 root 才报 io。lifecycle 的 ownerId 改为每次操作动态解析并默认回退 `owner`。`schedule_*` 工具守卫纳入 `SCHEDULE_TOOLS` 与 `capabilities.schedule` 一致；自有工具执行前走 `ownToolVerdict`（`perch_look` 在 `web=false` 时拒）；真实 QQ 回复轮从 waker 推 `activeConversation`，群白名单/参与度生效，主动回合按账本计算冷却/静默时段/群日配额（正常回复轮不因冷却被卡）。
  - **测试/文档（本轮）**：新增 `rotationcontinuity.test.mjs`（换房记忆包与首轮注入/轮末消费）、`multiowner.test.mjs`（多主人号准入与回发）、`feedbackwiring.test.mjs`（表情库/导入上限/诊断默认写盘/工具守卫与 ownToolVerdict）；更新 settingsapi207 的表情导入超限断言到新 7MB 上限。
- **体检剩余项补修（2026-12-22）**：
  - **contactgate 接线**：QQ notice 的被禁言/解禁/被踢在入站时写成 `contact-stop-requested` / `contact-resumed` 账本事件（muted / kicked 原因），`contactRecordsOf` 再从账本派生 `contact` 记录交给 `perch_say` 的 `canContact` 主动联系闸；硬停不被后续 resume 解开，被动回应仍允许。
  - **晚间总结**：`schedulehost.tickWake` 读取 `day.eveningSummary`——开启时在窗口最后一分钟给一次晚间总结领取（占当天额度，同受 already-claimed / daily-limit / min-gap / busy / owner-active 约束）；关闭时不触发。`waitHostReviewIdle` 改为经 `hostAgentOf`（含 `resolveAgent`）离线恢复会话后再等空闲。
  - **换房输入与账本**：`rotationInputsFromRoot` 从上次 `rooms/residents.json`、`derived/room-split` 笔记/成本与账本里的承诺/风格样本组装 `l0Items/residentPool/derivedNotes/costs`，`rotationRuntime.rotationExtra` 合并显式 `config.rotation`（显式优先）并传给 `ensure`；换房 `rotation-started/completed/failed` 在提供 `ledgerFile` 时同时追加进账本；`ensureTalkSession` 恢复过期 provisioning/retiring；旧会话晚到消息走 `lateAppend` 镜像进 scope 收件箱并带 `late` 标记补账；`buildRoomDebug` 摘要落 `rooms/debug/<sid>.json`；换房后对新/复用 agent 重新 `restrict`。
  - **表情库与低危项**：已有表情目录挂载时先 `rebuildStickerLibrary`（缺索引）再 `pruneStickerLibrary`（30 天/300 上限）；QQ 入站 `image` 段异步按来源 scope 收进表情库（≤5MB，失败不影响入站）。`perch_hear` 的 `worldEnabled=false` 只拦 url 不拦本地 workspace 文件；`ownerDmHandler` 的 `now` 改传 `opts`；主动看世界 `collectWorld` 在 `web=false` 时不采集；`schedule_*` 守卫与 `ownToolVerdict` 运行时生效（`perch_look` web 关闭时拒）。匿名只读路由（entry/host-compat/qq-status）与缺设置时陌生人私聊 fail-closed 保持既有契约。
  - **测试**：新增 `remainder-wiring.test.mjs`（notice→contactgate、晚间总结、换房输入与账本事件/调试快照、入站表情收库与启动 prune、离线等空闲）；更新 worldsettings 本地音频用例。
- **验证**：`node tools/test-rewrite.mjs` 2221 条（2220 过 / 0 红 / 1 skip，2026-12-22 发版前实测）；全量 `node --test` 2222 条（2221 过 / 0 红 / 1 skip）；`release-check --strict --run-tests` 通过；真实抖音 profile 复测搜索 4 个关键词均取到结果，真实工作台图片路径可被 QQ 出站读取。

## 1.1.0（2026-12-22）

- **旧判断重新判断入口**：`perch_recall(kind=legacy)` 新增 `category` / `offset` 只读分页并返回 `total` / `nextOffset`；旧判断按原始 `since` 从早到晚排序，条目显示旧版判断时间和「旧版曾取代的原话」。只读迁移时的静态 `memory/legacy-view.json`，翻页不写账，也不会把新判断再次纳入；认不认、怎么改写由她自己用 `perch_remember(kind=judgment, ...)` 落账，系统不自动认领。
- **重判操作说明**：`docs/使用指南.md` 新增「迁移后怎么让她重新判断旧判断」完整步骤与可复制提示词；`docs/迁移指南.md` 补要点；README 两份同步。强调在 DSH「新会话」未绑定会话里做（避免绑定会话自动入账），给出 `stance` / `refs` 写法，并按实际处理条数推进 `offset`（部分处理不能直接照抄 `nextOffset`）。
- **UI 视觉统一**：归并颜色/圆角碎片、弱文字字号下限提到 12px。
- **验证**：真实备份 2929 条旧判断分页不重不漏、按原始时间排序，20 条取代关系均解析出原话；隔离未绑定会话真实模型重判 3 批 30 条全部入账、`refs` 对应 1–30 且唯一、没有聊天或读取事件混入；测试中确认绑定会话的普通聊天仍自动入账，因此重判必须在未绑定新会话。`node tools/test-rewrite.mjs` 2144 条（2143 过 / 0 红 / 1 skip）；全量 `node --test` 3983 条（3980 过 / 1 红为既有 Windows 符号链接权限环境项 / 2 skip）；`release-check --strict --run-tests` 通过（已知环境红 1 条）。真实 `~/.dsh-perch` 未动、真实旧账尚未迁移。

## 1.0.1（2026-12-22）

- **1.0.1 正式版**：npm 的 `1.0.0` 版本号曾在 2026-12-21 发布后撤回，按 npm 政策永久不可复用；本次正式版使用 `1.0.1`。整合 `1.0.0-rc.1` → `1.0.0-rc.3` 与下方全部未发布批次：只追加事件账本、可重放的派生记忆/关系/星图、权限与出处可审、设置/今天/实体/记忆图谱/星图工作台、生命周期重置/删除、QQ 唤醒回发与出站闸、迁移器 v2、叫醒兜底消息工厂、空数据根迁移空状态与插件市场登记。
- **真机与隔离验证**：真实 DSH 0.3.0-rc.4 隔离数据根 + 云雀 QQ 桥走通叫醒、QQ 私聊入站/唤醒/回复/回发、忙时排队、同轮多回复合并、重启 pending 回发与出站拦截；真实 `~/.dsh-perch` 未动、真实旧账未迁移；真实群聊未执行，超过 5 分钟过期仅单测覆盖。
- **测试基线**：`node tools/test-rewrite.mjs` 2140 条（2139 过 / 0 红 / 1 skip）；全量 `node --test` 3979 条（3976 过 / 1 红为既有 Windows 符号链接权限环境项 / 2 skip）；`release-check --strict --run-tests` 通过（已知环境红 1 条）。
- **已知边界**：ASR 只有准备/取消/状态，宿主无卸载与声纹安装接口；`perch_watch` 只给字幕或音轨 ASR 转写，不做画面理解；旧配置多主人号兼容与真实群聊/超过 5 分钟过期仍需后续处理。

### 体检收尾批（生命周期重置/删除、QQ 配置统一与回发边界、epoch 读过滤、指南重写，2026-12-21）

- **重置她 / 完全删除（Card C 移植 + Card D UI）**：接入 `src/lifecyclemanager.js` 与 `src/ledger.js` 写栅栏；`/perch/api/lifecycle/{reset,delete}/prepare`、`/reset`、`/delete`、`/status` 五条 owner-only 路由（prepare 预览、execute 202 异步、一次性 confirmToken、reason 必填、失败/恢复状态）；启动遇删除标记或恢复失败保持 held + 写栅栏、不启动 wake/QQ；重置清缓存与 derived 并在新 epoch 恢复运行时；`.dsh-perch` 删除只留根级 `deletion-audit.json` 与恢复期 `deletion-in-progress.json`。设置 → 数据加入「重置她 / 完全删除」入口：范围预览、重置原因+勾选、删除需输入「完全删除」、二次点击才执行、状态轮询、失败/恢复提示。新增 `test/rewrite/lifecycle-runtime.test.mjs` 31 条与 ui011 交互测试。
- **重置后默认只读当前 epoch**：新增 `src/epochview.js`（最新 `reset-completed` 起为当前 epoch；owner 显式 `includeHistory=1/true` 才读全部并标 epoch）；插件读路由（today/bodies/overview/revisions/sources/memory-status/catalog/graph/diaries/owner-notes/owner-dm/owner-alias GET）、affect/L2 呈现、wake 上下文与工具读路径接入；原始读仍用于账本校验/迁移/幂等/写 taint；新增 `test/rewrite/epochview.test.mjs`。
- **QQ 桥配置统一**：设置 schema 移除 `qq.bridgeUrl/accessToken/tokenConfigured` 死字段，QQ 组只读显示连接状态，桥配置唯一来源为宿主 `config.qq`；`settingsstore` 不再写 secrets；迁移器与 `configMigrate` 不再把旧 `channels.qq.wsUrl` 写进设置、不再把旧令牌搬进设置明文（只计数），迁移报告标出 `qqBridgeNotMigrated`。
- **QQ 唤醒/回发边界**：忙时入站不丢，先落账排队（最多 20 条，等空闲/回复后递出）；pending 回发目标经 `derived/qq-wake-pending.json` 落盘，重启 5 分钟内仍可对回、读回即清过期；同一轮多条可见回复先收集、`turn/end` 或兜底定时合并成一条发送；重置清空 pending 与 derived。
- **文档**：重写 `docs/使用指南.md` 为 1.0 候选版口径（去掉 0.6.x 成长页/四道门/瓶颈说明）；更新 README/README.en、迁移指南、渠道-换桥的 QQ 配置来源与重置/删除状态。
- **验证**：`node tools/test-rewrite.mjs` 2137 项（2136 过 / 0 红 / 1 skip）；全量 `node --test` 3976 项（3973 过 / 1 红为既有 Windows 出站软链接 EPERM 环境项 / 2 skip）。真实 `~/.dsh-perch` 未动、真实旧账迁移未执行。

### 体检第三批（QQ 唤醒回发 / 主人纠正 UI，2026-12-21）

- **QQ 入站唤醒与自动回发接线**：新增 `src/qqwake.js`（目标映射/入站闸素材包裹/pending 队列）；`plugin/index.js` 在入站落账且 `wake:true` 时经 `createUserMessage` + `agent.followup` 唤醒绑定会话（仅 agent idle 且有绑定会话），`session/event` 里刚入账的 her 可见回复自动经 `hostSend` 过 outgate 后发回同一 QQ 目标；无会话/宿主工厂/忙/失败只落账不唤醒不回发。测试 `test/rewrite/qq-wake.test.mjs` 4 条含真实 apply 挂载 fake WS/agent 全链路与重放不重发。
- **设置 → 数据补主人纠正入口**：别名确认/拒绝（带入提案、GET 审计读、POST confirm/reject）与记录更正（二次确认 + 必填缘由后 POST owner-amend）；ui011 新增交互测试并补默认 mock。
- **文档**：README/README.en/使用指南更新 QQ 唤醒回发与纠正入口、QQ 桥配置来源（宿主 `config.qq`，设置页只显示状态）、重置/更正说明与 `perch_recall` 工具名。
- **重置/完全删除**：该批评估时仍保持关闭（409 not-available，无假按钮）；随后在体检收尾批实现（见上）。
- **实测**：`node tools/test-rewrite.mjs` 2102/2101 过/0 红/1 skip；全量 `node --test` 3941/3938 过/1 红（既有 Windows 出站软链接 EPERM）/2 skip。该批当时仍未真机验证：默认根、叫醒、QQ 桥真实连接自动回发、watch/hear、peer 认证；真实 `~/.dsh-perch` 未动（叫醒与 QQ 私聊链路的真机复测见下）。

### 看世界运行时接线（wire/world-runtime，2026-12-21，基线 24b94ff）

- **A 世界设置真正生效（86f6d9f）**：新增 `src/worldsettings.js`——`worldSettingsOf(c)` 每次调用现读 `settingsRoot/config.json` 的 world 组（`readSettingsStore`；缺文件→schema 默认；坏 JSON/读失败→fail-closed：`worldEnabled=false`、quota 0）；无 settingsRoot / settings.world 时保持旧口径（只有显式 `c.worldEnabled===false` 才关总闸，配额/时段/黑名单沿用调用方注入，既有嵌入测试不受默认 08:00–23:00 时段影响）。`plugin/index.js` toolDeps 映射：`worldEnabled`、`dailyQuota→lookQuota`、`windowStart/End→lookWindow`（`src/sourcepolicy.js` 新增 `windowAllowsAt(what, minute, window)` 分钟精度、跨午夜、左闭右开、start===end 全天；原 `windowAllowed` 整点口径不动）、`blacklistKeywords/Uploaders→lookBlacklist`；`src/toollook.js` 总闸关→`{ok:false,why:'world-off',message:'现在不上网'}`（不采集、不结算、不进 see）；`src/toolread.js` 的 `perch_watch/perch_hear`（`worldEnabled` 进 DEP_KEYS）总闸关→`denied('现在不上网')`（不拉流、不解码、不转写、不写 see）。设置保存后下一次调用生效。测试 `test/rewrite/worldsettings.test.mjs` 5 条：总闸关三工具全拒且不采集不记账（含直调执行器）、quota=0/时段外拒、黑名单关键词/UP 主/太短(60s) 实际过滤、保存后下一次调用生效、坏 JSON fail-closed、缺省默认值；账本只追加 see(source=world, taint=untrusted, tags host-see/look)。
- **B B 站 perch_look 真采集（e7225b8）**：新增 `src/worldlook.js` 只读 fetch 采集器（`createBilibiliCollector` / `createWorldLook`，可注入 fetchImpl/now/timeoutMs/wbiCache）：home→`/x/web-interface/popular`，rank→`/x/web-interface/ranking/v2`，search→`/x/web-interface/search/type`（WBI：nav 取 `wbi_img`→`mixinKey`/`signQuery` md5，6h 缓存；-412 刷新密钥重试一次），video→`/x/web-interface/view`（BV 号/av/链接），comments→view 取 aid + `/x/v2/reply?type=1&oid=aid&sort=2`；普通浏览器 UA + Referer，**不带 cookie**。映射 `{id,source,url,title,author/uploader,durationSec,desc,cover,views,likes,bvid,aid,extra}`（搜索标题去 `<em>`/HTML 实体，时长 "mm:ss"/"h:mm:ss" 解析，评论 url 省略、id `bili-comment:<aid>:<rpid>` 避免同视频 URL 被合并）；坏响应/HTTP 错/超时/网络错/业务码非 0→`{ok:false}`（风控码 -352/-412/-509→`why:'risk'` 交 toollook 标冷却且 `used` 不涨）；失败不记账不扣配额。`plugin/index.js` toolDeps 无注入 look 时默认 `defaultWorldLookOf(c)`（`fetchImpl` 走 c.fetchImpl 或全局 fetch）。测试 `test/rewrite/worldlook.test.mjs` 5 条：纯映射/WBI 向量、五动作 fake fetch 全断言（URL/参数/头部/映射/缓存/评论 aid）、十种坏响应+超时+参数错+无 douyin 不冒充、perchLook 归一/黑名单/风控冷却/失败不扣、plugin 默认 look 真接线入账 see（world/untrusted host-see+look）与失败不写不扣、已见去重。
- **C 抖音 perch_look 真采集（d0b537e）**：新增 `src/worlddouyin.js`（零依赖：内置 fetch + 全局 WebSocket + child_process）——`createDouyinTransport` 最小 CDP：找本机 Edge/Chrome（或 `c.douyinBrowserPath`），headless `--headless=new` + 固定 profile `<herRootOf(c)>/douyin-profile`（不回落 tmpdir），空闲调试端口，`Page.navigate` + `Runtime.evaluate(awaitPromise)`，用完 `close()` 杀自己起的进程；`createDouyinCollector`：home 导航 `https://www.douyin.com/?recommend=1` 后页面内 `fetch('/aweme/v1/web/tab/feed/?…')`（带页面既有登录态）→ `normalizeDouyinFeed`（aweme_list：desc/author/video.duration→秒/statistics.digg_count）；search 导航搜索页读 DOM `a[href*="/video/"]`（首屏空等一会重试一次）；video 导航 `/video/<id>` 读 `itemScript`（desc/author/dur/currentSrc 存在性）；comments 读 `comment-item` DOM（id 用 user+txt 哈希）；hot 走公开 `fetch` 热榜（带 Referer/普通 UA，不带 cookie；主口失败走旧 billboard 备用口）。**验证码/未登录（非 JSON 或无 aweme_list）/空结果/页面失败/浏览器起不来/无 profile/无 WebSocket → `{ok:false}`，不伪造成功**；`plugin/index.js` defaultWorldLookOf 接 `douyin: createDouyinCollector(...)`（profileDir=`herRootOf(c)/douyin-profile`，transportFactory 可注入）。测试 `test/rewrite/worlddouyin.test.mjs` 4 条（fake transport/fetch 覆盖 home/search/video/comments/hot + 全部失败路径 + close 调用 + plugin 默认 look 入账 see+黑名单+失败不扣）。
- **D perch_watch / perch_hear 真运行时（f6d5e58）**：新增 `src/worldmedia.js`——`canonicalWav`/`wavDurationSec`/`decodeToWav`（ffmpeg 参数移植旧 audio.js：16k 单声道 PCM16 WAV、`-vn -map_metadata -1`、可 `-t maxSeconds` 限时与 `-headers` 传流头部；临时文件必删）、`ensureSpeechReady`/`createSpeechTranscriber`（宿主 `speechToText` 服务 `resolve({audio,language})`→`transcribe(spec,signal)`→`{text}`，保留 snapshot/prepare 轮询，缺服务→no-asr）、`createWorldHear`（ref path/url → 下载上限 25MB/超时/清理 → ffmpeg 解码 → 转写 → `{ok:true,text,transcript,durationSec}`；缺 ffmpeg→no-ffmpeg、解码/转写失败→明确 why）、`createWorldPull`（perch_watch 的 video pull：**只支持 B 站视频链接**；view→cid→公开 `/x/player/wbi/v2` 字幕轨（有则用字幕文本，标明「不是画面」、`partial`=true 除非 `transcript_only:true`）；无字幕→公开 `/x/player/playurl` 取低清流，ffmpeg（带 Referer/UA 头部）解音轨 WAV + 宿主 ASR 转写，标 `partial:true`、`transcriptSource:'asr'`（只转写语音，不是画面）；无字幕且无 ASR/ffmpeg/流 → `{ok:false}`；非 B 站 URL→unsupported；HTML/简介绝不冒充）。`plugin/index.js` mount 造 `hostMedia`（ffmpeg 走 `resolveFfmpeg`：DSH_ROOST_FFMPEG→自带 `bin/<platform>-<arch>`（pluginRoot）→PATH；ASR 走 `ctx.get('speechToText')`），toolDeps 显式 `config.hear/config.pull` 优先，否则 `deps.hear=hostMedia.hear`、`pull(url,{operation:'video'})=hostMedia.pullVideo`（text 仍走 toolruntime.pull）。测试 `test/rewrite/worldmedia.test.mjs` 6 条（规整 WAV/参数/清理、服务调用/prepare、hear path/url 成败、watch 字幕/ASR/无 ASR/无 ffmpeg/无流/非 B 站/坏响应、plugin 接线 watch 入账 untrusted 与 hear 本地 path 入账、失败不写 see）。
- **E 背景自主看世界 collectWorld（49dc37e）**：新增 `src/worldauto.js`（`createWorldAutoCollector`）；`plugin/index.js` 的 `createWakeRuntime` 现在传 `collectWorld`、`worldState:()=>lookMemo.state`、`saveWorldState:s=>{lookMemo.state=s}`（lookMemo 上移到 wake 创建前，工具与背景共用同一份配额/已见）；`src/worldsettings.js` 增 `dayAtOffset`，toolDeps 的 lookDay 用 `wakeTzOffsetMin(c)` 口径与叫醒切日一致（无设置仍 UTC）。规则：无真实设置（source none）不启用；总闸关/时段外/配额满/冷却中→`null`（不采不扣）；`perchLook(bilibili home)` 成功后，无新条目→`{screenOk:false,allOk:false}` 不写 see 不扣；有 items→`ingestLookSeen` 写 see（source=world、taint=untrusted、tags host-see/look/untrusted、summary 正文、id `world-auto:<claimId>:look`）→ 成功才推进 `lookMemo.seen` 并返回 `{screenOk:true,partial:false,allOk:true,dailyQuota,items,source,what}`；**配额不在 collectWorld 里加**，由 wakeruntime `settleWorldScreen` 全成功才 +1 并 save 落回；采集失败/抛错/入账失败不扣不写，风控 state 记冷却（used 不变）。测试 `test/rewrite/worldauto.test.mjs` 4 条（门禁/左闭右开窗口/配额/冷却/换日；成功入账+settle 全流程+配额满停采；失败/入账失败不扣不写；apply 真挂载 fake timer：tick→see→followup 且只扣 1 次，第二槽配额满不采不写仍叫醒）。
- **三问**：回写=上述 `src/worldsettings.js`、`src/sourcepolicy.js`（+windowAllowsAt）、`src/toollook.js`、`src/toolread.js`、`src/worldlook.js`、`src/worlddouyin.js`、`src/worldmedia.js`、`src/worldauto.js`、`plugin/index.js`（toolDeps/mount/runPerchTool/createWakeRuntime/lookDay；**未触碰**既有 ctx.on(session/event)、tools/result hostsee filter 逻辑）、5 个新测试文件、本 CHANGELOG；反向=回退 `worldSettingsOf`/toolDeps 映射→worldsettings 测试红；回退 defaultWorldLookOf→worldlook/worlddouyin plugin 接线测试红（默认 collect-failed）；回退 hostMedia→worldmedia plugin 测试红（hear no-ffmpeg、watch 不拉）；回退 collectWorld/worldState→worldauto apply 挂载测试红（无 see 事件）；引用点=`worldSettingsOf`（plugin/index.js toolDeps；tests worldsettings/worldauto）、`windowAllowsAt`（toollook.js；worldauto.js）、`createWorldLook`/`createBilibiliCollector`（plugin defaultWorldLookOf；worldlook.test）、`createDouyinCollector`/`createDouyinTransport`（plugin defaultWorldLookOf；worlddouyin.test）、`createWorldHear`/`createWorldPull`/`decodeToWav`/`createSpeechTranscriber`（plugin mount hostMedia；worldmedia.test）、`createWorldAutoCollector`（plugin createWakeRuntime；worldauto.test）、`dayAtOffset`（plugin toolDeps；worldsettings/worldauto.test）；文档=本 CHANGELOG（不改流程文档/AGENTS；未改账本 v1 schema/ACL/判分/路由；零依赖新增，package.json 三个依赖仍为 {}）。
- **真机待验 / 已知缺口（如实）**：① B 站公开接口（popular/ranking v2/view/reply/search 的 WBI 签名、无 cookie 是否被 -412/风控）需真机跑一次 `perch_look`；② 抖音 `createDouyinTransport` 的 headless Edge/Chromium + 固定 profile 仅用 fake transport/fetch 测过采集逻辑，真机浏览器启动、`<root>/douyin-profile` 既有登录态能否复用、DOM 选择器与页面 fetch 是否仍有效待真机验证；遇到验证码/未登录会按 `{ok:false}` 失败；③ `perch_watch` 只给字幕文本或音轨 ASR 转写（`partial:true`），**没有画面理解/OCR/故事板通道**（无宿主视觉服务时不冒充看过画面）；公开字幕轨多数视频需登录，无字幕时依赖公开 playurl 流 + ffmpeg + 宿主 speechToText；b23.tv 短链不解析（仅认含 BV 号/av 号的链接）；`perch_watch` 的 frames 参数不参与（不做抽帧拼图）；④ `perch_hear`：ffmpeg 解码按 `-t max_minutes*60` 截断但未判断原始能否更长（不返回 partial）；voiceprint 仍未知（res.voiceprint_state=null）；B 站/抖音视频页 URL 直接喂给 perch_hear 不保证是音频（ffmpeg 解不出即 decode-failed，不冒充）；⑤ 抖音 home 的页面 fetch 只在页面登录态有效时可用；search/video/comments 依赖页面 DOM 懒加载（固定 waitMs 2.6–3s，真机可能需调）；⑥ collectWorld 目前只巡 B 站 home（不含抖音/rank/search）；世界配额/已见是进程内内存（重启清零），未落盘；真实安装 config 是否带 `settingsRoot` 仍以此前 speech 修复口径为准（无 settingsRoot 时世界设置不启用、背景不自动采集、抖音默认采集不启用；perch_look 的 B 站部分仍用默认 look 采集但不受文件配额/时段/黑名单约束——**真机需确认 DSH 传入 settingsRoot**）；⑦ 全量 `node --test` 在本 worktree 的实测见下一条（以实际输出为准）。
- **兼容修正（C/E 接线收尾）**：`defaultWorldLookOf` 的抖音真采集只在真实世界设置（settingsRoot/config.json 或 settings.world）下启用；无设置的嵌入调用（如既有 sourcelook reg2）保持旧口径 douyin→not-configured→collect-failed，不意外访问真实热榜或拉本机浏览器；B 站默认采集不受影响。
- **实测（本 worktree，node v24.22.3，Windows，基线 24b94ff）**：`node tools/test-rewrite.mjs` = **2073 条 / 2072 过 / 0 fail / 1 skip**（基线 2049/2048/0/1；新增 5 文件 24 条：worldsettings 5 / worldlook 5 / worlddouyin 4 / worldmedia 6 / worldauto 4，全过）；全量 `node --test` = **3912 条 / 3905 过 / 1 红 / 6 skip**，唯一红为既有 Windows 环境项 `test/qq-channel.test.mjs:1047` 出站软链接 EPERM（无新增红）。

### 叫醒/迁移修复、QQ 真机复测与插件市场登记（2026-12-22）

- **叫醒兜底消息工厂**：DSH 0.3.0-rc.4 未在 `ctx` 暴露 `createUserMessage` 时，`plugin/index.js` 使用与宿主同形的冻结消息对象兜底，避免叫醒运行时 `skip host-unavailable`；`src/wakeruntime.js` 导出 `createFallbackUserMessage`，`a15-mount` 与 `qq-wake` 补真实挂载测试。
- **空数据根迁移预览**：没有旧版 `events.jsonl` 时，`GET /perch/api/migrate` 与 `POST preview` 返回 200 空状态（`emptyLegacy:true`、`sourceExists:false`），设置 → 数据页显示「没有找到旧版账本，这里不用迁移。」且不显示读取失败/当前状态/迁移按钮；`applyMigration` 仍按原逻辑返回 400 `no-legacy-ledger` 且不写新账。
- **插件市场登记**：`package.json` 增加 `dsh.marketplace`（profiles `desktop`/`web`、requiresBuildApproval `false`、requiresRestart `true`、manualSteps `false`），`uiplugin` 测试精确断言。
- **真机复测（2026-12-22，隔离数据根 + 云雀 QQ 桥）**：在隔离 DSH 0.3.0-rc.4 中验证叫醒、QQ 私聊入站/唤醒/回复/回发、忙时排队顺序、同轮多回复合并、重启后 pending 回发与出站拦截假敏感文本；真实群聊未执行（避免打扰真实群），超过 5 分钟过期仅单测覆盖。真实 `~/.dsh-perch` 未动、真实旧账未迁移。
- **发布前检查工具修正**：`tools/bench.mjs` 修正 Windows 下入口 URL 判断不匹配导致空跑 exit 0；CHANGELOG 汇总为 `## 未发布`，README 中英同步当前真机口径与实测测试基线。

## 1.0.0-rc.3（2026-12-21）

- **真机修复：她的日记被空态吞掉**——当天只有日记/think、没有 say 发言时，今天页不再显示「有活动，但她没开口」而隐藏 owner 可见日记；有 diary 条目就正常渲染「日记 · 她」与正文。新增真机回归测试 ui-diary（c08ba34）。
- **真机修复：只读组假保存按钮**——看世界/数据/运行资产等全只读设置组不再渲染无意义的「保存」按钮；有可改项的组照旧保存。ui011/ui020 断言同步。
- **真机修复：其它·版本只读行显示 —**——改为读取 aboutInfo 当前版本号显示（1.0.0-rc.3），不再显示空默认值。
- **README**：交互导览改为 raw.githack 在线可渲染地址（GitHub blob 不渲染 HTML）；中英文同步（81fecf9）。
- **继承自 rc.2**：她的日记只读入口/标签、GitHub Star 链接、README 作品页重做、perch栖木交流群 1063840839 入口与二维码、QQ 渠道只做入站落账/部分群设置未接入的如实边界；Card C/D 仍不含。

## 1.0.0-rc.2（2026-12-21）

- **她的日记可见（R1）**：今天页 diary 条目标注「日记 · 她」并新增「她的日记」只读入口；新增 owner-only GET /perch/api/diaries，只列 owner 可见日记（按时间倒序、默认 100 条、正文只读、排除墓碑/坏行、不写账本、不参与派生）；readBodies 增加只读布尔 diary（不外泄 tags）。UI 新增只读 DiaryView 与入口；测试新增 diaries/ui-diary/readbodies 等。
- **GitHub Star 引导（R4）**：设置·关于与反馈页项目现状卡新增「去 GitHub 给 perch 点个 Star」链接，仅当 links.repo/githubIssue 可推导仓库主页时显示，不拉 API、不联网；无链接不显示。
- **README/推广包重做（Card P2）**：首屏社交海报、星图主视觉、今天/实体/设置/首页合成截图 gallery、一次改口的故事、多模型协作与迁移口径；README 图片改绝对 raw GitHub URL 以兼容 GitHub 与 npm；新增平台投放素材与交互导览。
- **QQ 群入口**：README/推广包加入 perch栖木交流群 1063840839、邀请短链 https://qm.qq.com/q/6oaKwUtwis 与二维码 docs/promo/qq-group-1063840839.png；关于页 QQ 群按钮走 links.qqGroup。
- **如实边界补充**：QQ 渠道当前只做入站落账，不自动唤醒/回复；冷却/群每日上限/静默/主动熟人等群发言设置在接入前不生效；Card C/D（重置/完全删除）仍不在本候选版。

## 1.0.0-rc.1（2026-12-21）

- **补审 NOTE 必改清单：core-285 / core-273 / core-276 / core-279 / core-282（branch `wire/notes-mustfix`，独立 worktree `.worktrees/notes-mustfix`，基于 rewrite `82c2c7e`，2026-12-21；只改 NOTE 所在文件 + 测试 + 本 CHANGELOG；不 push、不碰主 worktree / plan / team / 正式数据；未改 `plugin/index.js`、未碰 `src/lifecycleops.js`）**：
  - **core-285（必改，已修）`src/settingsapi.js:85-91`**：`speechAssetAction` 的 prepare 分支由 fire-and-forget 改为 `await service.prepare(provider.id)` 并捕获同步抛错/拒绝 → `{ok:false, why:'prepare-failed'}`（固定安全码，不外泄原因；只有 resolve 后才返回 `{ok:true,state:'preparing'}`）。handler 既有白名单映射把非 bad-args/unsupported/unavailable 的 why 记 500 `{ok:false, why}`；`plugin/client.js` 的 `speechAssetAction` 只看 `r.ok !== true` → 显示既有「没开始准备，稍后再试」并清 actionBusy（可重试），无需改 why 映射或 client.js。测试 `test/rewrite/settingsapi207.test.mjs:129` 新增 `speech assets：prepare 异步拒绝报 prepare-failed 且无未处理拒绝；resolve 后才报 preparing；cancel 不变`：拒绝 Promise → `{ok:false,why:'prepare-failed'}`、30ms 内 `process.on('unhandledRejection')` 为空、原因不外泄、可重试、路由 500 `{ok:false,why:'prepare-failed'}`；延迟 resolve 的 Promise → resolve 前不返回、之后才 `{ok:true,state:'preparing'}`；cancel 仍 `{ok:true,state:'cancelled'}`。反向：回退 `await` → 新用例红（首断言由 ok:true 掉成失败/「未 resolve 前不得提前返回」断言红，且出现未处理拒绝）。
  - **core-273（必改，已修）`tools/migrate-calibrate-owner231.mjs`**：① `parseWaiveLines`（:67）+ `waiveOptions`（:77）——豁免行号必须为逗号分隔正整数（去重保序；无值/0/负数/小数/科学计数/尾逗号/超安全整数全拒，与 run 一致）；`--waive-lines` 只用于单本 `run`；`compare` 必须分开给 `--waive-a`/`--waive-b`（旧共享写法退出码 2 + 引导文案，不再把同一份豁免同时套两本）。`compareLedgers(a,b,waiveA,waiveB,{copies,plan})`（:366）分别把 wa 交给 a、wb 交给 b（测试用注入 plan 记录两次调用的 waiveLines 实证 `[[2,5],[3]]`），报告字段 `waiveLines` 改为 `{a,b}`（此前是共享数组，无已知仓内消费者）。② 读到真实结构：`parseLegacyLedger` 的 badLines 只有 `{line, why}`（`src/ledgerimport.js:120-132`，why∈bad-json/bad-old/bad-id/bad-raw，重复 id 追加 duplicate-id），`evaluateSelfRelation` 返回的 `selfRelation` 只有两个布尔（`src/migrateeval.js:219`）——当前不含正文；仍加显式白名单投影 `projectBadLines`（:97，仅 `{line:非负整数或0, why∈枚举否则'other'}`）与 `projectSelfRelation`（:105，仅两布尔，强制 `=== true`），报告 `copy.badLines`/`evaluations.selfRelation` 只出投影，防上游将来加字段泄漏。③ `PREREGISTERED_BASELINE_COMMIT`（:64）标注 1f4461a 是 core-230 预注册落盘时的仓库基线（core-266 修补提交，git 已核实为 rewrite 祖先）；run/compare 报告保留 `baselineCommit` 旧字段（值同预注册基线，兼容旧读者），新增 `preregisteredBaseline`（同值）与 `executedHead`（`resolveExecutedHead` :110，`git rev-parse --verify HEAD`，失败/非仓库/异常输出 → null，不猜；仅 SHA，不破脱敏）。④ `--out`：`resolveOutTarget`（:127）+ `writeSummaryOut`（:139）——必须给非空路径（无值/空串拒）；目标经已存在最长前缀 realpath 解析（防 `..`/软链接绕回）后不得落在任一输入副本所在目录（含副本文件本身）或正式数据目录 `~/.dsh-perch*` 内；`writeFileSync(..., {flag:'wx'})` 排他创建绝不覆盖已有文件；失败由入口退出码 2 安全报错（EEXIST/ENOENT/拒绝原因），不打印堆栈。⑤ 导出 `runLedger(o,{copies,toolsDir})`（:288；CLI 默认值不变，顶层 `invokedDirectly` guard 仍在，模块可 import）。测试新 `test/rewrite/calibrateowner231.test.mjs` 8 条 + 集成 1 条：`owner231：豁免行号必须是逗号分隔正整数…`、`owner231：run 只认 --waive-lines；compare 只认分开的 --waive-a/--waive-b…`、`owner231：compare 把 waiveA/waiveB 分别交给 a/b 两本账本…`、`owner231：badLines 真实结构只有 {line, why}；投影只放行白名单…`、`owner231：selfRelation 只投影两个布尔…`、`owner231：executedHead 取真实 git HEAD；git 不可用/非仓库/异常输出一律 null`、`owner231：--out 排他创建不覆盖已有文件；拒绝输入副本目录/副本文件/正式数据目录/空路径`、`owner231：模块可被 import（顶层入口 guard 生效）；CLI 对非法豁免/未知账本在读取副本前安全退出码 2`（7 组子进程非法参数均 exit 2、无堆栈、未读真实副本）。反向：回退校验/拆分 → 前两条红与 CLI 子进程条红；回退投影 → 白名单条红（SECRET_PREVIEW/SECRET_RAW 泄漏）；executedHead 改回硬编码/删三字段 → 第 3、6 条红；去掉 wx 或目录守卫 → --out 条红；去 guard → import 即退出（测试文件整体失败）。gpt「审查包未展示实跑报告」不可改（完整报告/副本在 `D:/perch/integration/…` 未入仓，本轮不写新实跑报告、不把缺证据当通过），如实记录。
  - **core-276（必改=缺测，只补测）`test/rewrite/search-exact-anchor.test.mjs:116`** 新增 `多命中进 exactAnchorOrder：一条锚点候选取正文时 getter 抛错 → 按非锚点保持原序，不抛，其它锚点仍优先`：5 条同分 exact 命中（真锚点 anchorEarly 最早；badGetter 最新且正文以 query 开头，body getter 前 5 次=rankL0 四次+dedupeHits 一次返回正常、第 6 次在 exactAnchorOrder 取 body 时抛错；3 条中间提及）；断言不抛、L0、badGetter 仍在结果中、getters 读到 ≥6 次且抛错 ≥1（证明确实落到降级分支）、结果为 `['anchorEarly','badGetter','n3','n2','n1']`（真锚点优先、坏条按非锚点保持原序首位）、全桶同分；对照同样正文的可读事件排第一。`src/search.js` 不改（`exactAnchorOrder` :196-204 的 try/catch 与 `typeof text==='string'` 判定已正确降级）。反向：删 `anchored` 的 catch 或让 getter 抛错外溢 → 新用例红/抛错；把取不到正文当锚点 → 顺序断言红。search 相关 5 文件 51 条全绿。
  - **core-279（必改=缺测/健壮性，已核实契约并补测；另清 BOM）**：① `test/rewrite/uientities.test.mjs:271` 的迟到回写回归改为真正有判别力的时序——点 hidden-17 详情（挂起）→ `下一页`（`turn()` 清 detail 且 dseq+1）→ **先** `上一页` 回第一页 → 此时 `finish()` 让旧请求迟到返回 → 断言仍在第一页、首行仍是 hidden-17、`aria-expanded === false`、无 `.perch-cat-detail`、无「关联印象/类型：人物/正在读…」；之后再翻第二页验证正常。注：若在第二页等迟到返回后才翻回第一页，`turn()` 会顺手清掉错误驻留的 detail，掩盖回写缺陷，故把「回到第一页」放在迟到返回之前再断言；实测把 `plugin/client.js:851` 的 `dseq` 守卫改成恒 false → 该用例红在「迟到的旧人物详情不得回写（原人物不展开）」且既有序号守卫用例也红；已恢复。② 同一用例补正向：展开边界长文到位后本条按钮 `aria-expanded === true` 且文本含「收起全文」；点击收起后 `aria-expanded === false` 且本条按钮/整页都不含「收起全文」（原断言保留：详情正文只出现一次）。③ 同源同文契约已核实：`readCatalog` 列表项是 `sanitizeList(sanitizeItem(...))`（`src/catalogmap.js:132`，`src/visibility.js:100-121` 仅删键/过滤 refs，不截断不改写 body），`resolveCatalogRef`（`src/catalogmap.js:147-176`）对同一 catalog 的同一列表项做浅拷贝（`findById` :136-144）当详情 entry；账本只追加、同 id 事件不可改 → `entry.body === text` 逐字相同，「收起全文」条件成立，不拆前端条件。`plugin/client.js:897-899` 在 `full` 上方加契约注释；`test/rewrite/uientities.test.mjs` host 用例新增契约断言：对 `readCatalog` 返回的印象/陈述/边界/里程碑每条，`resolveCatalogRef` 的 `entry.body === it.body` 且类型/kind 一致（`checkedBodies >= 4`）。反向：删「收起全文」提示 → 正向断言红；改坏 body 同文（截断/改写）→ 契约断言红。④ `plugin/client.js` 去掉 UTF-8 BOM（首字节由 `EF BB BF` 变 `77 69`，仅删 3 字节，其余零改动；diff 仅首行 BOM + `full` 上方两行注释），未触碰 Codex 相关新区域与 `plugin/index.js`。uientities 6 条全绿。
  - **core-282（必改=测试健壮性/缺测，已修）**：① `test/rewrite/migration-tmpcleanup.test.mjs:82` 与 `:116` 候选 PID 改为 `process.pid === 4242 ? 4243 : 4242`（动态避开测试进程自身，自护分支不再可能提前短路）；两处既有断言未改，仍全绿。② 生产装配集成：导出 `runLedger` 并允许注入 `copies/toolsDir`（工具 :288；见 core-273），`test/rewrite/calibrateowner231.test.mjs:173` 新增 `owner231/core-282：生产 runLedger 装配 bad old runner → continuityRun.ok=false(old-runner-failed)、continuity unavailable、gate continuity false 且 pass=false`：合成 6 条 legacy 账本（临时目录写入）+ fixture `searchEvents` 抛错且异常消息夹带正文/查询原文 → 直接调 `runLedger({ledger:'synth',role:'calibrate',waiveLines:[],'old-recall':fixture},{copies:{synth}})`，断言 `continuityRun={attempted:true, ok:false, why:'old-runner-failed'}`、`detail` 含 `old-search-failed`、`evaluations.continuity={unavailable:true, reason:'old-runner-failed', pairedDiffsCount:0}` 且不带 pairedDiffs、`gate.categories.continuity===false`、`gate.pass===false`、`failedCategories` 含 continuity、`checks.gatePass.ok/ledgerMeetsGatePass/allPerLedgerChecksOk` 均 false、投影字段白名单形状、报告不含合成正文/查询原文/注入异常原文、合成账本内容未变；不读写真实副本或正式数据。反向：把 `runLedger` 的 `co.ok=false → unavailable` 装配改坏（如失败仍给 pairedDiffs/`gate.pass` 不再由 continuity 判否）→ 新集成断言红；tmpcleanup 改回硬编码 4242 在普通 pid 下不红（仅 pid=4242 的进程偶发），故以动态候选+真实 `process.kill` 注入路径为准。contoracle 既有 9 条保持绿。
  - **建议级/其它只记录不改**：core-274 缺复测证据说明；core-276 `exactAnchorOrder` 未按分值分桶的未来风险；CLI `--read-scope` 未暴露；core-281/283/284 门禁/审批摘要类 NOTE；core-285 其它（进行中重进设置页无自动轮询、`pollAssets` 卸载后仍 patch、`asr.busy` 字段不存在与定时器未 clear、providers 空时 installable 仍 true、assets-status 缺显式 401/no-store 断言——均为建议级或与本条无关，未扩大改动）。core-273 gpt「审查包未展示实跑报告」不可改（见上，如实记录）。
  - **实测（本 worktree，node 24 / Windows 11）**：`node --test` = **3865 条 / 3858 过 / 1 红 / 6 skip**；唯一红为既有环境项 `test/qq-channel.test.mjs:1053`「出站软链接指到 media 外」`EPERM`（基线 82c2c7e 实测 3854/3847/1/6；本分支 +11 条全过、无新增红）。`node tools/test-rewrite.mjs` = **2026 条 / 2025 过 / 0 fail / 1 skip**。
  - **回写**：`src/settingsapi.js`、`tools/migrate-calibrate-owner231.mjs`、`plugin/client.js`（仅删 BOM + 两行契约注释）、`test/rewrite/settingsapi207.test.mjs`、`test/rewrite/search-exact-anchor.test.mjs`、`test/rewrite/uientities.test.mjs`、`test/rewrite/migration-tmpcleanup.test.mjs`、`test/rewrite/calibrateowner231.test.mjs`（新建）、`CHANGELOG.md`；分支 `wire/notes-mustfix` 共 6 个 commit：5 个修复（2c9821f、438d015、3c5b4fe、92426c1、776b485）+ 本条 CHANGELOG 文档 commit。流程库台账/卡/报告由 lead 回写（未碰 plan/team）。
  - **引用点**：`speechAssetAction`（生产仅 `plugin/index.js:1394` 的 `speechAssetHandler` 调；测试 `settingsapi207.test.mjs`）；`service.prepare` 仅此处调用；资产 UI 的 `why` 不消费具体码（`plugin/client.js:1628-1639` 只判 `r.ok`）。`parseWaiveLines/waiveOptions/compareLedgers/writeSummaryOut/resolveOutTarget/projectBadLines/projectSelfRelation/resolveExecutedHead/runLedger`：`migrate-calibrate-owner231.mjs` 入口与 `test/rewrite/calibrateowner231.test.mjs` 直调；`compare` 旧函数已改名导出；`runLedger` 新增可选第二参数，CLI 调用 `runLedger({...o, waiveLines: w.lines})` 与旧行为一致；`runContinuityOracle` 未改逻辑，仅把 `toolsDir` 继续下传（默认仍是本 tools 目录）。其它 `tools/migrate-oracle.mjs`/`oracle-runner-*.mjs`/`src/ledgerimport.js`/`src/migrateeval.js`/`src/search.js`/`plugin/index.js`/`src/catalogmap.js` 未改。`plugin/client.js` 的 `dseq` 守卫（:851、:859）、`turn()`（:880）、`full`（:899）逻辑未改，仅加注释；实体页其它调用点未动。`test/rewrite/contoracle.test.mjs` 的 `import { runContinuityOracle, resolveOldRecallFile }` 不受影响（9 条绿）。
  - **文档**：本 CHANGELOG 条目（含回写/反向/引用点/文档）；源码契约写在 `src/settingsapi.js:88`、`tools/migrate-calibrate-owner231.mjs` 头部用法注释与 `plugin/client.js:897-898` 注释；测试契约写在 `test/rewrite/uientities.test.mjs`/`calibrateowner231.test.mjs` 注释。未改流程文档、设计文档、迁移手册（行为契约未超出 NOTE 范围，文档闭环一行即本 CHANGELOG）；`docs/` 不涉及。
- **迁移器 v4 · core-282 补审 BLOCK 修复：旧侧 runner `r.rows` 只读一次（branch wire/fix275-280，2026-12-21；只修 runner + 测试，不碰正式数据）**：
  - `tools/oracle-runner-old.mjs`：`r.rows` 只读一次存入局部变量 `rows`（在 try 内），`Array.isArray(rows)` 校验与 `rows.map` 消费都用同一份局部数组（原实现 `!Array.isArray(r.rows)` 与 `rows = r.rows` 读两次 getter，首次返数组、再次返 null 时校验通过但 `rows.map` 在包装外抛 TypeError、stderr 无 `old-search-failed` 安全码）；`rows` 元素 id getter 等消费阶段抛错同样只转成 `old-search-failed: bad-result`（exit 1、不写结果、不外带原始 message/正文）；合法数组/{rows:[]} 结果不变。
  - 测试：`test/rewrite/contoracle.test.mjs` +1：`oracle-runner-old rows getter 只读一次（core-282）：首次数组、二次 null → 正常路径 exit 0 结果正确；消费抛错 → 仍 exit 1 old-search-failed、不写结果、不泄漏`（交替返回 getter：正常查询只读一次命中 ev_u1/ev_u2；元素 id 读取抛错且消息拼了正文/查询时 exit 1 + 安全码、不写结果、不泄漏）；`badFixture` 增 `rows-getter-throws` 模式并入既有坏返回循环（getter 直接抛错 → exit 1 + old-search-failed、不写结果、不泄漏）。
  - 回写：`tools/oracle-runner-old.mjs`、`test/rewrite/contoracle.test.mjs`、本 CHANGELOG。反向：回退 runner-old 改动 → 新 getter 用例红（正常路径被读两次拿到 null 在 `rows.map` 崩；异常路径 stderr 无安全码）。引用点：`searchEvents` 返回值读取仅 `tools/oracle-runner-old.mjs` 该循环；`runContinuityOracle`/`runLedger`/`migrate-oracle.mjs` 未改。文档：本 CHANGELOG（运行时契约不变，不改设计/流程文档）。
- **迁移器 v4 · core-275 补审 BLOCK 修复：旧侧 oracle runner 协议异常 fail-closed（branch wire/fix275-280，2026-12-21；只修 runner + 测试，不碰正式数据）**：
  - `tools/oracle-runner-old.mjs`：只有合法 `{ rows: Array }` 算旧侧可用（`{ rows: [] }` = 合法零命中、exit 0）；`searchEvents` 抛错、返回 `null`/`undefined`/非对象、缺 `rows`、`rows` 非数组（含读取 `rows` 时 getter 抛错）→ `OldSearchFailed` → stderr `old-search-failed: <reason>`（`search-threw` / `bad-result`）、exit 1、不写结果文件；不带原始错误 message，不打印账本正文/查询原文。执行器 `tools/migrate-calibrate-owner231.mjs` 无需改：`rOld.status !== 0` → `runContinuityOracle` 返回 `{ok:false, why:'old-runner-failed', detail}`（detail=安全 stderr）→ `runLedger` 记 `continuityRun.ok:false` + continuity `{pairedDiffs:[], unavailable:true, reason}` → gate `continuity` false、`pass` false。`tools/migrate-oracle.mjs` 的 `runSide` 同样按 `status!==0` 抛错 → `ok:false, why:'runner-failed'`、exit 2（已核）。
  - 测试：`test/rewrite/contoracle.test.mjs` +2：`oracle-runner-old 协议异常 fail-closed：null/undefined/缺 rows/rows 非数组/抛错 → exit 1 old-search-failed、不写结果不泄漏正文；合法 {rows:[]} → exit 0 零命中`、`runContinuityOracle + 执行器装配：旧 searchEvents 坏返回/抛错 → ok:false why old-runner-failed（detail 带 old-search-failed、不含正文）→ continuity unavailable、gate continuity 不通过`。原 6 条保持绿。
  - 回写：`tools/oracle-runner-old.mjs`、`test/rewrite/contoracle.test.mjs`、`docs/迁移-补丁18两级清单.md`（连续性行）、本 CHANGELOG。反向：回退 runner-old 的协议校验/安全异常 → 两条新测试红（坏返回重新 exit 0 被当零命中、执行器重新 ok:true），其余旧用例不受影响。引用点：`searchEvents`（冻结旧 `lib/recall.js`，只读调用）、`OldSearchFailed`（runner 内部类）、`runContinuityOracle`/`runLedger`（`tools/migrate-calibrate-owner231.mjs`，未改；已核状态下沉正确）、`tools/migrate-oracle.mjs` 的 `runSide`（未改）、`test/rewrite/contoracle.test.mjs`、`test/rewrite/migrateoracle.test.mjs`（自带合成 runner，未改）。同类未改（如实）：`tools/oracle-runner-new.mjs` 的 `r?.results` 非数组仍静默当空（新侧异常方向是少命中/保守，不会抬高 continuity）；本卡只动旧侧。文档：本 CHANGELOG + `docs/迁移-补丁18两级清单.md`。
- **迁移器 v4 · core-280 补审 BLOCK 修复：M5 残留清理判活只认 ESRCH、缺 lstatSync 保守跳过（branch wire/fix275-280，2026-12-21；只修 `src/ledgerimport.js` + 测试，不碰正式数据）**：
  - `src/ledgerimport.js`：`defaultPidAlive`（内部）改为 `cause?.code !== 'ESRCH'`——**只有 ESRCH 返回 false（不存活）**，EPERM/EIO/EINVAL/无 code/非对象异常一律返回 true（保守视为存活/不确定→保留）；`cleanupStaleMigrateTemps` 去掉 `statSync` 回落，**只认 `fsImpl.lstatSync`**（缺它就保守跳过：原本可删的候选记 `skipped:{name, why:'unsupported-fs'}`，不调 `unlinkSync`、不删任何东西）；返回契约不变 `{ok, removed, skipped}`（`ok:true` 只表示流程跑完；能力缺失/失败在 `skipped.why`）。
  - 测试：`test/rewrite/migration-tmpcleanup.test.mjs` +2：`cleanupStaleMigrateTemps 默认判活（process.kill 注入）：只有 ESRCH 判不存活并删除；EPERM/EIO/EINVAL/无 code/非对象异常一律保守保留`（t.mock.method 注入 process.kill，走默认实现路径，不传 isPidAlive）、`cleanupStaleMigrateTemps 只认 lstatSync：fsImpl 只有 statSync 时记 unsupported-fs 不删任何东西；有 lstatSync 时普通文件照删、symlink 不删`（fsImpl 注入 symlink 语义，不依赖本机建 symlink 权限）。原 4 条保持绿（真实 pid 用例覆盖默认 process.kill 的 ESRCH → 删）。
  - 回写：`src/ledgerimport.js`、`test/rewrite/migration-tmpcleanup.test.mjs`、`docs/迁移-切换手册-实例级状态机.md`（§4 4b）、`docs/迁移-补丁18两级清单.md`、本 CHANGELOG。反向：回退 `defaultPidAlive` → 默认判活用例的 EPERM/EIO/EINVAL 等子项红（误删保留文件）；回退 `statOf` → 缺 lstatSync 用例红（回落 statSync 跟随链接删掉 link）。引用点：`defaultPidAlive`（内部，仅 `cleanupStaleMigrateTemps` 默认参数）、`cleanupStaleMigrateTemps`（生产调用仅 `applyLegacyImport` 入口 + 测试直调）、`MIGRATE_TMP_RE`（未改）、`src/ledgerimport.js` 其余 `lstatSync/statSync` 用法（本文件再无清理型 stat 回落）。同类未改（如实，已报 lead）：`src/lifecycle.js:34-41`、`src/ledgerlock.js:30-32`、`src/storelock.js:6` 的锁回收判活同样把非 EPERM 异常当死（`EPERM ? true : false`），不属本卡文件，未动。文档：本 CHANGELOG + `docs/迁移-切换手册-实例级状态机.md` §4 4b + `docs/迁移-补丁18两级清单.md`。
- **core-277 补审修复·空间预检目标大小读取 fail-closed（branch wire/fix277-preflight，2026-12-21；不 push、不碰主 worktree/plan/team/正式数据）**：
  - 根因（`src/migpreflight.js:43-47` 旧版）：`spacePreflight` 先 `existsSync(targetFile)` 再 `statSync`，整个块 `catch { targetBytes = 0 }`，且 `st.size > 0 ? st.size : 0` 把异常/负数/非整数都按 0；目标在两次调用之间消失或 stat 失败时未知大小被当 0，仍可能报空间足够并继续迁移（随后目标被 rename 替换）。`statfsSync`/目录探测失败与最外层 catch 当时均按「未测但继续」处理。
  - 修法：目标大小改为直接 `statSync`（不再用 `existsSync` 做前置，`readTargetBytes`）；仅当 `statSync` 明确抛 `ENOENT` 且（可调用时）`existsSync(targetFile) === false` 才按 0 计；`ENOENT` 但 `existsSync` 报存在/探测抛错、其他任何 stat 错误、缺 `statSync`、返回非对象或 `size` 非有限非负安全整数（`Number.isSafeInteger(size) && size >= 0`）→ `{ok:false, checked:false, why:'space-check-failed', requiredBytes: 3×源账本字节（只含已知源账本的下界）, availableBytes:null}`，不报够、不继续探 statfs。`applyLegacyImport` 原样透传 `preflight.why`（新增 `space-check-failed`）并在备份/临时文件/manifest 任何写入前返回，目标与目录原样。最外层未预期异常由 `{ok:true, why:'preflight-failed'}` 改为 `{ok:false, checked:false, why:'preflight-failed'}`（同样 fail-closed）。`statfsSync` 不可用/抛错/结果非法、目录探测失败（`statfs-unavailable`/`statfs-failed`/`statfs-bad`/`no-dir`）及坏入参（`bad-target`/`bad-size`）维持既有口径：`ok:true, checked:false` 如实标注不拦；`insufficient-space`（可用空间确实不够，`ok:false, checked:true`）不变。
  - 同类点审查：`src/migpreflight.js` 内 `existingDirOf` 的 `existsSync` 只用于找可用空间探测目录、不读大小，异常 → `no-dir`（未测如实标注）；`statfsSync` 无 exists 前置，失败/非法 → `checked:false`（文档化的环境不可测口径）；`sourceUnchanged`/`snapshotDigest` 读取失败已 fail-closed（`source-unreadable`/`null`）。`src/ledgerimport.js` 的 `applyLegacyImport` 备份分支 `existsSync(target) → copyFileSync` 与 `rollbackImport` 的 `existsSync → copy/unlink` 异常都走 catch 返回 `io-error`/`bad-manifest`，不会把失败当成功；`cleanupStaleMigrateTemps` 的 `lstatSync/statSync` 失败按设计静默跳过（只清陈旧临时文件，不参与空间判断）。未发现其它把未知大小按 0 的点。
  - 测试：`test/rewrite/migpreflight.test.mjs` 5 → 8 条全绿。新增 `空间预检目标大小：直接 stat，不做 exists 前置；仅明确 ENOENT 且无矛盾才按 0；stat 失败/矛盾/非法 size/缺 statSync 一律 fail-closed`（EACCES/EIO/ENOENT+existsSync=true/1.5/-1/NaN/Infinity/缺 size/返回 null/缺 statSync/ENOENT+探测抛错/内部异常 preflight-failed；合法 0 与 20 字节仍计入；确认首次调用为 statSync 且失败时不调 statfsSync）、`applyLegacyImport：预检读目标失败（stat 抛错/竞态 ENOENT/非整数 size）→ 在任何写入前拒迁，目标与目录原样`（三种注入经 apply 全链返回 `{ok:false, why:'space-check-failed', requiredBytes, availableBytes:null}`，目标/源账字节不变，目录无备份/临时/清单残留）、`目标确实不存在（ENOENT 且 existsSync=false）→ 按 0 计，预检通过，apply 正常迁入新目标`；既有「空间预检口径」里无目标 fake 改为显式 `statSync` 抛 `ENOENT` + `existsSync` 为 false。
  - 回写：`src/migpreflight.js`、`src/ledgerimport.js`、`test/rewrite/migpreflight.test.mjs`、`docs/迁移-切换手册-实例级状态机.md`（§4 1b、§6）、本 CHANGELOG。反向：回退 `migpreflight.js` 目标大小读取 → 新增 A/B 两组用例红（stat 抛错/ENOENT 矛盾/非整数 size 重新报够或 apply 继续）；回退 `ledgerimport.js` 透传 → apply 返回 `insufficient-space`，B 断言红；回退外层 catch → 内部异常用例红。实测：只保留新测试、把两个 src 恢复到旧版跑三条新用例 → 3/3 红；恢复修复后 8/8 绿。
  - 引用点：`spacePreflight` 生产调用仅 `src/ledgerimport.js:274`；`readTargetBytes` 为 `src/migpreflight.js` 内部（不导出）；`estimateMigrationBytes`/`snapshotDigest`/`sourceUnchanged` 未改；`applyLegacyImport` 失败返回新增 `why:'space-check-failed'`/`'preflight-failed'`（旧 `insufficient-space`/`io-error`/… 不变），`tools/migrate-legacy.mjs` 只按 `res.ok`/`why` 透传退出码，无需改；其它 `applyLegacyImport` 测试的 `fsImpl` 均展开真实 fs（含 `statSync`）或使用真实 fs，不受影响。
  - 文档：`docs/迁移-切换手册-实例级状态机.md`（§4 1b 新错误语义、§6 缺口补记）、本 CHANGELOG。未做（如实）：预检 stat 到备份/rename 之间目标被并发改写/重建的窗口仍需锁才能根治，本次只保证预检自身不把读不到/坏大小当 0；不 push、不改流程文档。
- **补审 core-278：锁等待/回收路径统一守 deadline，消除同步忙等与过期后仍回收/持锁（branch wire/fix278-locks，2026-12-21；只修锁与测试，不 push、不碰主 worktree/plan/team/正式数据）**：
  - `src/lockguard.js` 的 `acquireGuard`：循环顶部在任何 `mkdirSync` 前先查 `o.now() >= deadline`（含 `timeoutMs=0` 的到期边界），到期直接返回 `null`，不建 `.reap`；`statSync`/`renameSync` 报 `ENOENT`、清除已接管的陈旧守卫后的 `continue` 与其余重试一样先 `wait()`（查期限 + `sleep(pollMs)`），不再无期限/无等待空转。TH-245-01 / TH-261-01 守卫语义原样：守卫内重读、与最初读到内容比对、fencing 复核后才 unlink；陈旧/误移的新守卫仍按原逻辑放回或留着。
  - `src/storelock.js` 的 `acquireFile`：入口先查期限；去掉 `got.gone` 与回收块后的裸 `continue`，活锁、读失败、回收后统一走「期限检查 + `await o.sleep(o.pollMs)`」；`acquireGuard` 返回 `null` 立即返回 `{ok:false,why:'busy'}`。返回形状不变（超时仍 `busy`，IO 仍 `io`）。
  - `src/ledgerlock.js` 的 `acquire`：入口先查期限，`acquireGuard` 返回 `null` 立即抛 `ELOCKTIMEOUT`；去掉 `retryNow` 零等待分支，所有非成功分支统一查期限 + `o.sleep(o.pollMs)`（含坏内容 `statSync` 报错）；`ELOCKTIMEOUT` 构造收进 `lockTimeout()`，`withLedgerAppendLock` 契约不变（超时仍 ELOCKTIMEOUT，fn 抛错原样）。
  - `src/lifecycle.js`：`reclaimStale` 返回是否拿到守卫，`acquireLock` 在入口/每轮先查期限、回收守卫拿不到立即抛 `ELOCKTIMEOUT`（`markRunning` 外层仍按原契约包成 `E_IO`），不再 sleep 后继续获取；标记归属/原子替换逻辑未改。
  - 测试（+7）：新 `test/rewrite/lockguard.test.mjs` 2 条（`acquireGuard 入口检查 deadline：now 已 >= deadline 且 .reap 不存在 → 直接 null，不 mkdir、不睡眠`；`acquireGuard 重试路径不绕 deadline：守卫目录刚消失（owner/stat ENOENT）→ 每轮等待，到期返回 null、不空转`）；新 `test/rewrite/storelock.test.mjs` 3 条（`storelock 超时：活守卫被占 → 期限内返回 busy，不删旧锁、不执行 fn、不卡死`；`storelock 回归：陈旧锁 unlink 持续 EPERM → 期限内返回 busy，不忙等卡死、旧锁原样、守卫不残留`；`storelock 入口检查 deadline：timeoutMs=0 且旧锁陈旧、.reap 不存在 → 直接 busy，不建守卫、不回收旧锁、不持锁`）；`test/rewrite/ledgerlock.test.mjs` +1（`补审 core-278：已过 deadline（timeoutMs=0）且旧锁陈旧、.reap 不存在 → 抛 ELOCKTIMEOUT，不建守卫、不回收旧锁、不进临界区`）；`test/rewrite/lifecycle.test.mjs` +1（`补审 core-278：拿不到回收守卫（owner 写不进）→ 立即按 ELOCKTIMEOUT 失败，不反复回收/继续获取，不建标记`）。既有 TH-261-01（ledgerlock `279/342`）、TH-245-01（lifecycle `173/191`）、TH-245-02 等原样通过。
  - 实测：worktree 全量 `node --test` = **3844 条 / 3837 过 / 1 红（既有 `test/qq-channel.test.mjs:1047` Windows 出站软链接 EPERM）/ 6 skip**（基线 3837/3830/1/6，恰 +7 条全过）；`node tools/test-rewrite.mjs` = **2005 条 / 2004 过 / 0 fail / 1 skip**。
  - 回写：`src/lockguard.js`、`src/storelock.js`、`src/ledgerlock.js`、`src/lifecycle.js`、`test/rewrite/{lockguard,storelock}.test.mjs`（新建）、`test/rewrite/{ledgerlock,lifecycle}.test.mjs`、本 CHANGELOG。文档：本 CHANGELOG 条目（锁契约只在源码头注/本条目，无其它文档涉及）。
  - 反向：把四个源文件回退到本分支起点 `2379de0` 后跑 7 条新用例全部转红——lockguard 重试、storelock 活守卫、storelock unlink 持续失败 3 条旧实现同步死循环被超时杀（ETIMEDOUT），lockguard 入口、storelock 入口、ledgerlock 入口、lifecycle 拿不到守卫 4 条断言失败。
  - 引用点：`acquireGuard` 仅被 `ledgerlock.js`（acquire/release）、`lifecycle.js`（reclaimStale/releaseLock）、`storelock.js`（acquireFile/releaseFile）调用；`withLedgerLock` 生产调用为 `ledgerstore.appendEventHardened`、`roomtx.write`（测试另有直调）；`withLedgerAppendLock` 仅 `ledger.openLedger.append`；`markRunning`/`markCleanExit` 的生产调用在 `plugin/index.js` 生命周期挂载处与测试；`reclaimStale`/`lockTimeout` 为模块内部。收紧后仅「期限已到（含 timeoutMs=0）」与「拿不到回收守卫」两类边界行为改变，其余调用方无需改动。
- **迁移器 v4 收尾·M8 灰度/限流策略接进 `tools/migrate-report.mjs` 实际调用链（branch wire/mig-finish，2026-12-21；不接真实宿主、不改现有 report 语义）**：
  - `tools/migrate-report.mjs` 新增可选旗标 `--control '<JSON>'` / `--control-file F`（当前策略：`exportState()` 形状，或 `{"state":{...},"rate":{maxPerMinute,burst},"windowSize","errorRate","consecutiveFails","stages"}` 包装）、`--instance-id KEY`（分桶键，只用于 `admit`，不落盘/不打印）、`--channel NAME`（通道标签，缺省 `stable`，仅标签/审计，不改变 `admit` 判据）、`--converter-version V`（参与版本级暂停）；版本/OS 沿用 `--legacy-version`/`--new-version`/`--os-family`/`--os-major`。任一新旗标出现即 `createMigrationControl(ctlOpts)` → `admit({channel, legacyVersion, newVersion, converterVersion, osFamily, osMajor, instanceId})`（顺序：停止开关 → 版本暂停 → 兼容 → 熔断 → 灰度桶 → 限流），决定写入报告 JSON 的 `control: {channel, request（不含 instanceId）, decision}` 并打印到 `stdout.control`；报告文件照常生成、退出码 0、`out.ok` 仍 true（是否放行看 `control.decision.ok`/`allowed`）；坏策略 JSON/坏通道名/两种 control 同时给/策略文件读不到 → exit 2（`bad-control`/`bad-channel`）；不给策略默认 1% 档（fail-closed）；无新旗标时输出与旧版一致（不含 `control`）。`src/migcontrol.js` 本身未改。
  - 测试：新 `test/rewrite/migreport-control.test.mjs` 4 条（旧调用输出不变；放行 + 通道 canary + 不泄露 instanceId + `--control-file`/100% 档；拒绝各闸 out-of-cohort/missing-key/stopped/version-paused legacy/new/converter/incompatible/缺 OS needs-review 且报告照常；坏参数 exit 2 与默认 1% fail-closed）；既有 `migreportwire.test.mjs` 4 条、`migcontrol.test.mjs` 6 条、`migcompat.test.mjs` 2 条保持绿。
  - 回写：`tools/migrate-report.mjs`、`test/rewrite/migreport-control.test.mjs`、`docs/迁移-切换手册-实例级状态机.md`（§3 6b 示例、§5 接线说明、§6 缺口更新）、本 CHANGELOG。反向：回退 `tools/migrate-report.mjs` 的 control 段 → 新测试 3 条红（旧调用不变那条仍绿）；回退旗标表 → 新旗标被当 `bad-args` exit 2，新测试红。
  - 引用点：`createMigrationControl` 生产调用新增 `tools/migrate-report.mjs` 一处（此前只有测试）；`migcontrol.js` 的 `admit`/`state`/`exportState` 未改；`tools/migrate-report.mjs` 的 `--legacy-version`/`--new-version`/`--os-family`/`--os-major` 旧语义不变（以前只喂兼容摘要，现在也进 `admit` 请求）；`plugin/index.js`/`plugin/client.js` 未改。
  - 未做（如实）：CLI 是单次决策进程，令牌桶每次新建满桶，单次调用不触发 `rate-limited`；真实升级编排器/宿主内常驻调用、跨重启令牌桶/熔断窗口持久化、实机灰度证据仍未做；未接真实宿主。
- **迁移器 v4 收尾·M5 旧 `.tmp-migrate-<pid>` 残留清理（branch wire/mig-finish，2026-12-21；不碰正式数据/主 worktree）**：
  - `src/ledgerimport.js` 新增导出 `cleanupStaleMigrateTemps(dir, {fsImpl, isPidAlive, pid})`；`applyLegacyImport` 在 copy 守卫通过后、备份/临时文件/状态任何写入之前于 `dirname(target)` 调一次（每次 apply 的入口清理；不依赖宿主启动，`plugin/index.js` 未改）。只删同目录匹配 `*.tmp-migrate-<pid>`（含 `<target>.tmp-migrate-<pid>` 与 `<target>.migration.json.tmp-migrate-<pid>`）的**普通文件**（lstat），且仅当属主 pid 经 `process.kill(pid, 0)` 确认不存活（ESRCH；EPERM 算存活；判活抛错保守保留）。活进程的、本进程自己的、pid 非法（0/非安全整数）、目录/符号链接、`.bak-migrate-*`/`.tmp-rollback-*`/非数字后缀等其它命名一律不碰；readdir/stat/unlink 失败静默跳过，不挡迁移；永不抛，返回 `{ok, removed, skipped}`。已退出进程的 pid 复用风险：只按 pid 判活（保守方向是不删，不会误删活进程）；不覆盖 `.tmp-rollback-<pid>`。
  - 测试：新 `test/rewrite/migration-tmpcleanup.test.mjs` 4 条（按 pid 活/死/自己/非法/目录/非匹配命名逐类；判活抛错保守保留 + fs 能力缺失/坏参数/unlink 失败不抛；真实子进程 pid：已退出的旧 tmp 与 manifest 临时名被清、存活子进程的 tmp 与备份保留、本次 apply 正常无残留；readdir 抛错不挡 apply、outside-copy 不列目录不删）。
  - 回写：`src/ledgerimport.js`、`test/rewrite/migration-tmpcleanup.test.mjs`、`docs/迁移-切换手册-实例级状态机.md`（§4 4b、§6）、`docs/迁移-补丁18两级清单.md`、`docs/迁移-补丁6适用范围.md`、本 CHANGELOG。反向：回退 `applyLegacyImport` 里 `cleanupStaleMigrateTemps(...)` 调用 → 「真实 pid」用例的已退出进程 tmp 残留断言红；回退 `cleanupStaleMigrateTemps` → 4 条全红。
  - 引用点：`cleanupStaleMigrateTemps` 生产调用仅 `src/ledgerimport.js` 的 `applyLegacyImport` 入口一处 + 测试直调；`MIGRATE_TMP_RE`/`defaultPidAlive` 为 `src/ledgerimport.js` 内部（不导出）；既有 `ledgerimport215/217`、`migrationfaultinject/os`、`migpreflight`、`migcorpus` 测试走 `applyLegacyImport` 入口，实测保持绿。
- **迁移器 v4 收尾·M3 `newEventsCount` 运行时回写者（branch wire/mig-finish，2026-12-21；不改判据/阈值/题集、不碰正式数据）**：
  - `src/migrationstate.js` 新增 `bumpNewEventsCount(stateFile, fsImpl)` / `revertNewEventsCount(stateFile, {prev,count}, fsImpl)`：仅 `phase==='verified' && selfCheckPassed===true` 时把 `newEventsCount` 原子 +1（保留其余字段）；写法为临时文件 `.newcount-<pid>-<rand>.tmp`（wx 独占，刻意不叫 `.tmp-migrate-<pid>`）→ fsync → rename 覆盖（Windows 对 EPERM/EBUSY/EACCES 短暂重试）→ POSIX 目录 fsync；失败清临时文件、原 state 不变；永不抛。
  - `src/ledger.js` 的 `openLedger.append`（唯一追加漏斗）：持账本追加跨进程锁内、写闸放行（`enforced===true && phase==='verified'`）且事件校验通过后，于事件落盘**前**先原子 +1（write-ahead）。新增可选 `migrationStateFs`（仅测试注入，缺省用 `migrationGuard` 对象的 `fsImpl` 或真实 fs）。fail-safe 口径：① state 写失败 → fail-closed 抛 `E_LEDGER_APPEND`（`context.why='migration-count-sync-failed'`、`context.phase='verified'`），事件零字节、state 原样；② 事件写入失败 → 回退刚加的计数（仅当计数仍等于本次写入值时）；回退失败或两步之间崩溃 → 计数只高估（保守禁回滚、只能前滚），绝不低估而误放行回滚；③ 无状态文件/旧账权威相位/注入放行函数 → 不回写 state、不新建 state 文件；事件账本不加字段、`append` 返回不变。`tools/migrate-legacy.mjs` 的 `rollback` 已经调用 `canRollback(st.raw)`，无需改动即自动生效；`writePhase` 语义未改。
  - 行为变化（如实）：`verified` 下新增过事件的账本不能再回滚（`canRollback` → `new-events-exist`，CLI `rollback` 返回 `{ok:false,why:'rollback-forbidden',detail:'new-events-exist'}`）；`test/rewrite/migrationwritegate.test.mjs` 原「CLI 整链」测试此前在 verified 追加一条后仍回滚成功（依赖调用方不传计数），现按新语义改写为「整链 A：新增后 rollback 被拒 + 可前滚」与「整链 B：verified 且零新增 → rollback 放行 → rollback-done 旧账权威可写」两条。
  - 测试：新 `test/rewrite/migration-newcount.test.mjs` 7 条（无 state 不写、verified 递增 + `canRollback` 拒 + 账本无额外字段/重启仍计数、旧账权威/注入函数不回写/未 verified 拒写状态原样、state 写失败 fail-closed 零字节无残留、事件写入失败回退 + 回退失败计数偏高不掩盖原错误、bump/revert 单元边界、4 进程 × 5 并发 append 计数 20/seq 连续/链完好）；`migrationwritegate.test.mjs` 5 条（条数不变，末尾整链拆为 A/B）。
  - 回写：`src/migrationstate.js`、`src/ledger.js`、`test/rewrite/migration-newcount.test.mjs`、`test/rewrite/migrationwritegate.test.mjs`、`docs/迁移-切换手册-实例级状态机.md`（§1 回写语义与边界、§6 缺口更新）、本 CHANGELOG。反向：回退 `ledger.js` 回写段 → newcount 的 verified 递增/canRollback 断言、并发计数、writegate 整链 A 红；回退 `migrationstate.js` 的 bump/revert → 单元 + 写失败/回退用例红。
  - 引用点：`bumpNewEventsCount`/`revertNewEventsCount` 生产调用仅 `src/ledger.js`（两处）+ 新测试直调；`newEventsCount` 其余引用 `src/migrationstate.js`（writePhase/canRollback）、`tools/migrate-legacy.mjs`（writePhase 初始值 0、rollback 的 `canRollback(st.raw)`）、既有 migrationstate/migrationrecovery/migrationwritegate 测试（未改语义）；`openLedger` 新增可选参数，既有调用点不传不受影响。
  - 未做（如实）：`migrate-legacy.mjs --mode rollback` 持 `migration.lock`、不持账本追加锁，与并发运行时 append 的极短窗口未加锁；不碰 `plugin/index.js`、`plugin/client.js`。
- **迁移器 v4 收尾·M3 运行时写闸按 lead 裁定修订：旧账权威相位放行（branch wire/mig-gaps，2026-12-21；不改判据/阈值/题集、不接正式数据）**：
  - 裁定口径：账本同目录存在 `migration-state.json` 时，`idle`/`failed`/`rollback-done`（旧账权威）→ 放行写；`verified` 且 `selfCheckPassed===true` → 放行写新账；`preparing`/`committing`/`committed`（自检前）、`verified` 缺自检标志、坏文件、读失败 → 拒写（fail-closed）。目的：回滚后/失败重试写旧账不被自己的状态文件锁死。
  - `src/migrationstate.js`：新增导出 `OLD_AUTHORITATIVE_PHASES=['idle','failed','rollback-done']` 与 `isOldAuthoritativePhase(state)`；`migrationWriteGate` 在 `readPhase` 通过后先判旧账权威相位 → `{ok:true, enforced:false, phase, why:'old-authoritative'}`；`phase!=='verified'`（preparing/committing/committed）→ `{ok:false, enforced:true, phase, why:'write-protected'}`；`verified` 仍走 `guardWrite`（缺 `selfCheckPassed===true` 拒写）；`ledger.js`/`ledgerimport.js` 无需改动。
  - 测试：`test/rewrite/migrationwritegate.test.mjs` 5 条（新增「旧账权威相位（idle/failed/rollback-done）放行写入」集成用例：三相位各有状态文件仍可 `openLedger.append` 续链、`herSpeak` 工具入口在 rollback-done 放行、切到 preparing 立刻零字节拒写；原「未 verified 拒写」改写为 preparing/committing/committed 分别拒写；`migrationWriteGate` 单测补三相位放行 + `OLD_AUTHORITATIVE_PHASES`/`isOldAuthoritativePhase`；CLI 整链追加 rollback→rollback-done 后 `openLedger.append` 放行 `seq:1`、verifyChain 通过）。
  - 回写：`src/migrationstate.js`、`test/rewrite/migrationwritegate.test.mjs`、`docs/迁移-切换手册-实例级状态机.md`（§1 写闸口径、§6 缺口/边界）、`docs/迁移-补丁18两级清单.md`（实例级门槛行）、`docs/迁移-补丁6适用范围.md`（§5 现状补一行 M3 写闸口径，与 300 题无关）、本 CHANGELOG。反向：回退 `migrationstate.js` 的旧账权威分支 → 写闸测试新增的旧账权威放行断言与 CLI rollback 放行段红；回退 preparing/committing 显式拒写 → 对应拒绝断言红。
  - 已知边界：`newEventsCount` 仍无运行时回写者；写闸只认相位、不核对正在写的文件是旧账还是新账（依赖部署上旧账路径与状态文件不同目录，或相位可信）。
- **迁移器 v4 收尾·7.9 合成旧账语料覆盖矩阵 + 合成语料暴露的两处迁移器行为修复（branch wire/mig-gaps，2026-12-21；合成数据/临时副本；不改判据/阈值/题集/`src/blindgen.js` 300 题盲测集）**：
  - 新 `src/migcorpus.js`：`MIGCORPUS_VERSION='migcorpus-v1:2026-12-21'`（版本进 digest，种子驱动内容/抖动）、`MIGCORPUS_SCALES=[0,1,10,1000,100000]`、`LEGACY_62_MINORS=['6.2.0','6.2.1','6.2.3','6.2.10']`、`MIGCORPUS_VARIANTS`（clean/missing-fields/bad-lines/truncated-line/truncated-text/duplicate-ids/out-of-order/multilingual/timezone）、`generateLegacyCorpus({seed,scale,legacyVersion,variant})`、`formatTsInZone`、`migrationCoverageCases()`。6.2.x 各 profile 是**合成格式变体**（6.2.0 带 day/stage 旧字段；6.2.3 缺 visibility；6.2.10 缺 refs/tags 带 flags），不是对真实各补丁版格式的断言。
  - 新 `tools/gen-migcorpus.mjs`（落合成旧账 JSONL + 摘要；坏参退出 2）与 `tools/migcorpus-matrix.mjs`（17 用例跑真实 `planLegacyImport` 输出每行摘要：迁移/拒绝/待人工/哈希匹配/data-integrity）。
  - 行为修复①（重复 ID，原先静默迁入重复 id）：`src/ledgerimport.js` 的 `planLegacyImport` 对同 id 只认第一条，后续行记 `badLines/rejected/parseErrors [{line, why:'duplicate-id'}]` → `gate data-integrity` 不过（`gate-blocked`，报人工）；人工 `waiveLines` 豁免指定行后可迁；原账不改。
  - 行为修复②（0 条事件旧账原先 `io-error`）：`applyLegacyImport` 先落一个空候选临时账本再 append/rename → 0 条旧账也能原子切换成空新账（`written:0`、`readEvents` 0、`verifyChain` ok entries 0）。
  - 测试：`test/rewrite/migcorpus.test.mjs` 12 条（版本冻结+golden digest+种子驱动；规模 0/1/10/1e3/1e5 全量生成+全量 plan、抽样转换核对；落盘 apply 0/1/10/1e3 + 链校验；6.2 四变体经 `legacyVariantSupport`/`compatibilityCheck` 均 migrate、缺 visibility 不扩 public、lossy 记账；缺字段缺省；坏行/待人工；截断行 gate 拦 + waive 后可迁；截断正文孤立代理项/替换符 U+FFFD 字节原样且 hash 匹配；重复 ID gate 拦 + waive 后可迁且 id 唯一；乱序时间按到达行序迁移；多语言/Unicode 字节等价；时区十种偏移原串保留+Date.parse 往返；两个 CLI）。全量 plan 1e5 约 0.8s（本机实测），磁盘 apply 做到 1e3（约 2.8s），1e5 按 lead 要求抽样不落盘。
  - 回写：`src/migcorpus.js`、`tools/gen-migcorpus.mjs`、`tools/migcorpus-matrix.mjs`、`src/ledgerimport.js`、`test/rewrite/migcorpus.test.mjs`、`docs/迁移-补丁6适用范围.md`、`docs/迁移-切换手册-实例级状态机.md`、`docs/迁移-补丁18两级清单.md`、本 CHANGELOG。反向：回退 `ledgerimport.js` 重复 ID 分支 → duplicate-ids 用例红（原会迁入 13 条含重复 id）；回退空候选写入 → 0 条 apply 用例红（io-error）；回退 `migcorpus.js` → 12 条红。
  - 未做（如实）：真实 6.2 各次版本副本的实机矩阵证据仍缺；不改盲测 300 题/判据/阈值；`docs/迁移基准统计口径-预注册-2026-12-20.md` 为已落盘预注册文本，未改其历史缺口记录。
- **迁移器 v4 收尾·M8 灰度放量/限流/停止开关/版本级暂停最小策略（branch wire/mig-gaps，2026-12-21；库级+合成测试，不接真实宿主）**：
  - 新 `src/migcontrol.js`：`ROLLOUT_STAGES=[1,5,25,100]`、`VERSION_KINDS=['legacyVersion','newVersion','converterVersion']`、`rolloutBucket(key)`（FNV-1a 稳定分桶 0..9999）、`createMigrationControl(opts)` → `{admit, record, promote, engageStop, releaseStop, pauseVersion, resumeVersion, state, exportState}`。`admit(req)` 顺序：停止开关 → 版本级暂停 → `compatibilityCheck` → 熔断 `makeRollout` → 灰度桶 → 令牌桶限流；只有全过才扣令牌；熔断开闸时拒绝放行且 `promote` 返回 `circuit-open`；限流超限 `{ok:false, why:'rate-limited', retryAfterMs}`；缺 `instanceId` 在 `<100%` 档 `missing-key`；未知/坏入参 `bad-request`；永不抛。`exportState()`/`opts.state` 恢复 stopped/stopReason/stage/paused（令牌桶与熔断窗口不持久化，如实）。
  - `src/migcompat.js` 的 `makeRollout` 支持注入 `now`（缺省 `Date.now`，原行为不变），使冷却判断可用注入时钟测试/驱动。
  - 测试：`test/rewrite/migcontrol.test.mjs` 6 条（分桶常量、放量台阶与稳定同侧、停止开关不扣令牌+快照跨重启、版本三维暂停+快照+不扣令牌、令牌桶补充/上限/时钟回拨、熔断联动+升档拒绝+冷却恢复+兼容闸+坏入参不抛）。
  - 回写：`src/migcontrol.js`、`src/migcompat.js`、`test/rewrite/migcontrol.test.mjs`、`docs/迁移-切换手册-实例级状态机.md`、本 CHANGELOG。反向：回退 `src/migcontrol.js` → 新测试 6 条红；回退 `migcompat.js` 注入时钟 → 熔断冷却用例红。
  - 未做（如实）：未接真实宿主/升级编排器/`tools/migrate-report.mjs`；无实机灰度证据。
- **迁移器 v4 收尾·M3 3 倍空间预检 + TOCTOU 源账复核（branch wire/mig-gaps，2026-12-21；不改判据/阈值/题集、不碰正式数据）**：
  - 新 `src/migpreflight.js`：`SPACE_MULTIPLIER=3`、`estimateMigrationBytes`（`3 × (源账本字节 + 已存在目标字节)`）、`spacePreflight`（用 `fs.statfsSync` 查目标最近存在目录的可用空间；不够 → `ok:false, why:'insufficient-space'`；环境缺 statfs/不可算 → 不拦但 `checked:false` 并标原因）、`snapshotDigest`（`sha256:<hex>`）、`sourceUnchanged`（重读源账比摘要；不一致 `source-changed`、读不到 `source-unreadable`）。
  - `src/ledgerimport.js` 的 `applyLegacyImport`：gate 通过后、备份/临时文件/状态任何写入之前做空间预检（不够直接 `{ok:false, why:'insufficient-space', requiredBytes, availableBytes}`，目标与目录原样）；快照摘要写进 manifest `sourceDigest`；`fsync` 临时账本+临时 manifest 之后、rename 切换之前重读源账复核，变了/读不到 → 清理临时文件/临时 manifest，返回 `{ok:false, why:'source-changed'}`，目标不切换；成功结果多 `preflight` 字段。
  - 测试：`test/rewrite/migpreflight.test.mjs` 5 条（预检口径/假 statfs 边界、空间不足零写入、够则成功+manifest 摘要、切换前源追加→source-changed 后重试含新事件、无既有目标/源消失同样中止）。
  - 回写：`src/migpreflight.js`、`src/ledgerimport.js`、`test/rewrite/migpreflight.test.mjs`、`docs/迁移-切换手册-实例级状态机.md`、本 CHANGELOG。反向：回退 `ledgerimport.js` 的预检/复核 → 新测试 3 条红。
  - 仍缺（如实）：备份恢复演练；旧 6.2 进程不认迁移锁，复核与 rename 之间仍有极短窗口（彻底消除需旧进程侧接入迁移锁）。
- **迁移器 v4 收尾·M3 运行时写闸接线（branch wire/mig-gaps，2026-12-21；不改判据/阈值/题集、不接正式数据）**：
  - `src/migrationstate.js` 新增 `migrationWriteGate(ledgerFile, opts)`：账本同目录存在 `migration-state.json` 时走 `readPhase` + `guardWrite`，`phase==='verified' && selfCheckPassed===true` 放行写新账；**（2026-12-21 lead 裁定修订：旧账权威相位 `idle`/`failed`/`rollback-done` 放行写，见顶部新条目）**；`preparing`/`committing`/`committed`、`verified` 缺自检标志、坏文件、读失败一律拒写（fail-closed）；状态文件**不存在** → `{ok:true, enforced:false}`，没迁移过的运行时写路径保持旧行为。可注入 `{stateFile, fsImpl, enabled:false}`。
  - `src/ledger.js` 的 `openLedger({file,...})` 新增可选 `migrationGuard`（缺省用 `migrationWriteGate`；`false` 关闭；函数可注入），在 `append` 持锁后、读末行/写盘前检查：不通过抛 `E_LEDGER_APPEND`（`context.why='migration-write-protected'`、`context.guard`、`context.phase`），不建文件不写字节；读路径不变。所有经 `openLedger.append` 的现役写入口（工具/入站/修正/热记录等）因此统一受闸，`plugin/index.js`、`plugin/client.js` 未改。
  - `src/ledgerimport.js` 的 `applyLegacyImport` 写候选临时账本显式 `migrationGuard:false`（迁移器自己的候选写入，由状态机相位管，不受运行时写闸拦截；`--state-dir` 与 target 同目录时 apply 仍可用）。
  - 测试：`test/rewrite/migrationwritegate.test.mjs` 当时 4 条、经 lead 裁定修订后 5 条（写闸各相位/坏文件/无状态文件；`openLedger.append` committed 拒写零字节变化、现役工具写入口 `capture.herSpeak` 同样被拦零字节变化、verified 缺自检标志拒写、verified+自检通过续链；可注入函数/对象/false；CLI 整链 state-dir 同目录 apply→committed 拒写→selfcheck→verified 放行→verifyChain 3 条）。
  - 回写：`src/migrationstate.js`、`src/ledger.js`、`src/ledgerimport.js`、`test/rewrite/migrationwritegate.test.mjs`、`docs/迁移-切换手册-实例级状态机.md`、本 CHANGELOG。反向：回退 `ledger.js` 写闸 → 新测试 3 条红（拒写类）。
  - 已知边界：`newEventsCount` 仍无运行时回写者（新增事件后禁回滚仍是调用方责任）。（原「旧账权威相位也拒写」已被同日 lead 裁定修订：`idle`/`failed`/`rollback-done` 改为放行写，见顶部新条目与切换手册 §1/§6。）
- **迁移校准 iter3：search 精确同分桶锚点优先（wire/fix-iter3，2026-12-21；只改 `src/search.js` 的 L0 精确桶次级排序 + 新增行为测试；不改判据/阈值、题集、ACL 语义、`rankL0`/`aggregateByEpisode` 排序契约、迁移器、旧库）**：
  - 根因（`src/recall.js:82-95` + `src/search.js:283-291` + `src/episode.js:114-150`）：M10 的 `EXACT_BONUS` 让每条「正文含整段 query」的命中 score 都等于 `EXACT_BONUS + ΣIDF(query 全部 bigram)`——整段命中必含 query 全部 bigram，纯词面分必然相同；`rankL0` 同分只按 ts↓ → id↑，`aggregateByEpisode` 对孤立组又按 top.score → top.ts↓ → top.id↑ 重排一次。迁移后云雀该题（4 字常见短句 query）有 22 条 exact 同分命中，其中 2 条是迁移后 `audience=person:<guest>` 的旧 guest 私聊 heard（被出口 ACL 滤掉、占 2 个 top5 名额）：gold 迁移后为 `utterance` / `audience={kind:'owner',id:null}` / `source={kind:'her'}` / `fidelity:'original'` / 正文 126 码点（与旧 text 逐字节相同），在 exact 桶里按 ts 是第 8 新，`limit=5` 截断时被更新的同句挤出。不是 L0 漏召（gold 在 `rankL0` 排第 8/513，带 `EXACT_BONUS`）、不是否定过滤（`negated` 为空、exactTop 跳过）、不是去重（同 `normalizedTextHash` 的只有它自己）、不是 episode 聚合（迁移账本无 episode-split/link，episode 全 null）、不是 ACL 不可读（owner 可读；ACL 后置只把 5 条截成 3 条，不是 `acl-filtered`）。旧侧 literal 同分同样按 ts↓，命中第 5 依赖旧侧两件独有的事：owner 读域先过滤（2 条 guest 私聊不占位）+ `supersededIdsOf` 把被旧 revise refuted/refined 指向的 1 条更新同句排除（迁移 `DROPPED_FIELDS_CONV` 丢 verdict，新账没有这份信息，本次不动迁移器）。
  - 修法（`src/search.js`）：新增内部纯函数 `exactAnchorOrder(hits, events, query)`，在 `aggregateByEpisode` 之后、可选 L1 重排之前调用：只取出「`score ≥ EXACT_BONUS` 且 `episode === null`」的孤立精确命中槽位，按「规范化正文（NFKC→小写→空白折叠→trim，与 `rankL0` 同口径）是否以整段原始 query 开头」分两档——以整句 query 开头（锚点）的档在前，中间/顺带提及的在后，档内保持原序（ts↓ → id↑）；按 seq 优先、id 其次还原事件取 body（与 `aclView` 同口径）。分数、字段、条数、非 exact 命中、任何 episode 组及其组内顺序都不动；`rankL0` 与 `aggregateByEpisode` 的排序契约未改；`safeCall` 包裹，永不抛。
  - 测试：新增 `test/rewrite/search-exact-anchor.test.mjs` 6 条（更新的顺带提及挤满 top5 时更早锚点仍进 top5 且同分不改分；锚点档内 ts↓、同 ts 时 id↑、非锚点整体排后；4 字以下无 exact 桶顺序原样且 exact 整桶仍先于非 exact；episode 组不拆散、只交换孤立槽位；NFKC/大小写/空白锚点口径；取不到正文不抛）。反向：回退 `src/search.js` 改动后新测试 6 条中 5 条红（仅不抛那条仍绿）。既有检索相关测试 recall/search/search-wire/search-negation-fallback/episode/query/contoracle/migrateeval219 共 90 条全绿。worktree 全量 `node --test`：**3770 条 / 3763 过 / 1 红（既有 `test/qq-channel.test.mjs:1047` Windows 出站软链接 EPERM）/ 6 skip**（基线 3764/3757/1/6 恰 +6 条全过）。
  - 副本实跑（worktree 代码；`--waive-lines 763`；云雀 `--old-recall D:/perch/dsh-perch-stable/lib/recall.js`；云湄 `--inherited D:/perch/integration/2026-12-16/data-root-copy/inherited-6.2/derived-6.2`；输出 `D:/perch/integration/2026-12-19/iter4-yunque.json` / `iter4-yunmei.json`，不进仓）：**云雀 calibrate 五类全过 `gate.pass=true`**：retrieval recallAt5 0.959732（原 0.953020）、criticalRecallAt5 1.0（71/71，原 70/71）、provenanceAccuracy 1、errorRecallRate 0、abstainRate 1、unauthorizedCount 0；continuity all n=149 旧 142 / 新 143 b=0 c=1 lowerBound −0.004291（过）、critical n=71 旧 71 / 新 71 b=0 c=0 lowerBound 0（过）、non-critical n=78 旧 71 / 新 72 b=0 c=1 lowerBound −0.008132（过）；hashMatchRate 1（7833/7833）。**云湄 validate 五类全过 `gate.pass=true`**（与 iter3 读数逐项一致：retrieval recallAt5 0.959184、criticalRecallAt5 0.987654；all 139/141 b=0 c=2 lowerBound −0.002111、critical 80/80 b=0 c=0 lowerBound 0、non-critical 59/61 b=0 c=2 lowerBound −0.004404；hashMatchRate 1）。
  - 回写：`src/search.js`、`test/rewrite/search-exact-anchor.test.mjs`、本 CHANGELOG；运行报告/临时诊断脚本在 `D:/perch/integration/2026-12-19/`（不入仓）；流程库台账/卡由 lead 回写。反向：回退 `src/search.js` 改动 → 新测试 5/6 红（并复现云雀 critical b=1 c=0 lowerBound −0.037088）。引用点：`exactAnchorOrder`（`src/search.js` 内部，仅 L0 分支调用）；`EXACT_BONUS`/`rankL0`（`src/recall.js`，只读常量/复用，未改）；`aggregateByEpisode`/`episodeMap`（`src/episode.js`，未改）；`search` 的其它调用方（`src/migrateeval.js`、`tools/oracle-runner-new.mjs`、`src/toolnotes.js` 等）走同一入口，只有「exact 同分且孤立、且锚点与非锚点混排」的查询排序会变。文档：本 CHANGELOG 条目。
- **迁移器校准：旧侧 oracle 读域对齐（wire/oracle-scope，2026-12-21；评测层公平性修正，只对齐旧侧读域，不改判据/阈值 −0.02/0.98、题集、新系统 ACL、`src/search.js`、冻结旧库源码）**：
  - `src/ledgerimport.js`：新增导出纯函数 `legacyVisibleToOwner(oldEvent)`——按 `convertLegacyEvent` 的 audience 映射（`audienceOf`：visibility 优先；缺 visibility 按冻结 6.2 语义默认 owner；guest+person 的 private/heard 收窄为 person）经既有 `aclOf` 复用 `acl.canRead(['owner'], …)` 判「迁移后 owner 能否读到」：public（顶元）+ owner 可读，`person:<id>` 等他人私聊/私有排除；不按 origin 猜；迁移不了的事件（convert 失败）不在迁移后读域 → false。纯函数、永不抛。
  - `tools/oracle-runner-old.mjs`：新增显式开关 `--read-scope owner|legacy-all`；**缺省 `legacy-all`（不过滤 raw legacy，保持原 raw 重放行为不变）**，`owner` 时在调冻结旧 `searchEvents` 前用 `legacyVisibleToOwner` 过滤 raw legacy 事件（确定性重放时钟 `now` 仍按过滤前 raw 账本最大 ts 算，不因过滤漂移）；输出增 `readScope/eventsIn/eventsKept`（原 `pid/side/results` 不变）；坏值 exit 2 `bad-read-scope` fail-closed。
  - `tools/migrate-calibrate-owner231.mjs`：`runContinuityOracle` 增 `readScope` 参数（缺省 `'owner'`，`'legacy-all'` 仅作对照），调旧 runner 时显式传 `--read-scope owner`；`continuityRun` 增记 `oldReadScope/oldEventsIn/oldEventsKept`；坏值返回 `{ok:false,why:'bad-read-scope'}`。
  - 口径说明：这是**评测旧侧读域对齐**（旧 6.2 `searchEvents`/`scopeEvents` 原本没有 audience/visibility 过滤，会把 guest 私聊当 owner 可命中；新侧 `readScopes:['owner']` 按 ACL 正确滤掉 → 口径不对称的假差异），不是降阈值、不是改题集、不是改新系统 ACL。
  - 测试：`test/rewrite/contoracle.test.mjs` +3（`legacyVisibleToOwner` 合成事件矩阵：guest 私聊/缺 visibility 的 guest heard/显式 private 他人 → false，public/owner/world heard → true，迁移失败 → false；runner `--read-scope owner` 合成账本：guest 私聊旧事件被排除、public/owner 保留，缺省 legacy-all 保持原样，坏值 fail-closed；`runContinuityOracle` 默认传 owner：guest 私聊假旧命中消失 b=0，legacy-all 对照仍 b=2）。worktree 全量 `node --test`：**3764 条 / 3757 过 / 1 红（既有 `test/qq-channel.test.mjs:1047` Windows 出站软链接 EPERM）/ 6 skip**（较 iter2 基线 3761/3754 恰 +3 条全过）。
  - 副本实跑（worktree 代码；`--waive-lines 763`；云湄 `--inherited D:/perch/integration/2026-12-16/data-root-copy/inherited-6.2/derived-6.2`；输出 `D:/perch/integration/2026-12-19/iter3-yunque.json` / `iter3-yunmei.json`，不进仓）：**云湄 validate 五类全过 `gate.pass=true`**（all 139/141→b=0 c=2 lowerBound −0.002111；critical 80/80 lowerBound 0；non-critical 59/61 lowerBound −0.004404；旧侧读 9668/9742）；**云雀 calibrate 仍红 `gate.pass=false`，failedCategories=[continuity]**（data-integrity/provenance-access/retrieval/self-relation-evidence 真，continuity 假；retrieval recallAt5 0.953020、criticalRecallAt5 0.985915、provenanceAccuracy 1、errorRecallRate 0、abstainRate 1、unauthorizedCount 0；continuity all n=149 旧 142/新 142 b=1 c=1 lowerBound −0.015612 过，critical n=71 旧 71/新 70 b=1 c=0 lowerBound −0.037088 红，non-critical n=78 旧 71/新 72 b=0 c=1 lowerBound −0.008132 过；旧侧读 7762/7833）。原来那条 ACL 假差异 b（non-critical、gold=guest 私聊 heard，旧 top5 首条即它、新侧 `acl-filtered`）已消失（两边都不命中）；**新暴露的 critical b 不是 ACL**：gold 迁移后 audience=owner（旧 raw utterance origin=self visibility=private 带 person 字段，按 `audienceOf` 非 guest → owner），旧 top5 第 5 位含 gold，新 search（开/不开 `readScopes:['owner']` 结果相同，非 acl-filtered）只回 3 条且不含 gold——真实排序/召回差异；它在 legacy-all 旧口径下被旧侧 top5 里 2 条 person 事件挤榜掩盖（旧也未命中，故 iter2 未显形）。如实记红，不调阈值。
  - 回写：`src/ledgerimport.js`、`tools/oracle-runner-old.mjs`、`tools/migrate-calibrate-owner231.mjs`、`test/rewrite/contoracle.test.mjs`、本 CHANGELOG、`docs/迁移-补丁18两级清单.md`；运行报告在 `D:/perch/integration/2026-12-19/`（不入仓）；流程库台账/卡由 lead 回写。反向：回退 `legacyVisibleToOwner`/runner 过滤 → 新增 runner owner 用例与 runContinuityOracle owner 用例红；回退 `runContinuityOracle` 的 `--read-scope` 传参 → owner 默认用例 `oldReadScope/oldEventsKept` 与 b=0 断言红；回退 runner 缺省值（改成默认过滤）→ 既有 runner 缺省/legacy-all 用例红。引用点：`legacyVisibleToOwner`（`src/ledgerimport.js`）、`audienceOf`/`aclOf`/`convertLegacyEvent`（同文件、未改语义）、`canRead`（`src/acl.js`，只复用）、`oracle-runner-old.mjs` 的 `--read-scope`（调用于 `tools/migrate-oracle.mjs`（通用重放，不传 → legacy-all 原样）与 `tools/migrate-calibrate-owner231.mjs`（传 owner））、`runContinuityOracle`（`tools/migrate-calibrate-owner231.mjs` 与 `test/rewrite/contoracle.test.mjs`）。文档：本 CHANGELOG 条目 + `docs/迁移-补丁18两级清单.md` 连续性行。
- **迁移连续性真算（wire/cont-oracle，2026-12-21；只改迁移评测/执行器与文档，不改判据/阈值/题集口径、不碰 `src/search.js`）**：
  - 新 `tools/oracle-runner-old.mjs`：按 `migrate-oracle` runner 协议（`--events F --queries Q --out R` → `{pid, side:'old', results:[{qid,found,refs}]}`），只从可配置的冻结旧库 `lib/recall.js` 取 `searchEvents`（`--old-recall` / `DSH_OLD_RECALL_PATH` / `MIG_OLD_RECALL` / 默认同级 `dsh-perch-stable`；兼容主仓与 `.worktrees`）；读 raw legacy 事件（同冻结 6.2 store：跳过坏行与无 id 行），旧 literal（`weigh:true`、top5、`solidIds:[]`、`now`=最大 ts+1 天）跑同题集。冻结目录只读，不入仓。
  - 新 `src/pairedci.js`（纯函数、零依赖、无随机、无时钟、永不抛）：`pairHits`（qid 本身或同文别名在 refs 即命中，与 `evaluateRetrieval` 的 gold-id-or-same-body 同口径；缺一侧/重复/坏项跳过并计 `skippedByReason`）、`pairedStats` / `pairedContinuity` 按 category 输出 `pairedDiffs`（`all` + `critical` / `non-critical` 或题面显式 category）：`oldLossRate` / `newLossRate` / `lossRateDiff`（= 新−旧丢失率，正 = 新丢得多）、`b`/`c`/`diff`（= 新−旧命中率 = (c−b)/n）、配对 Wald `se`、单侧 95% 下界 `lowerBound = diff − 1.6448536269514722·se`（与 `blindstats.pairedNonInferiority` 同式；本模块不内置边际）、McNemar 精确双侧 p（复用 `mcnemarExact`，仅描述性）；无任何可配对题 → `pairedDiffs:[]`、`unavailable:true`。未改 `src/migrationgate.js`（−0.02 阈值与 oldDefect 豁免原样）与 `src/blindstats.js`。
  - `src/migrateeval.js`：`evaluateContinuity(continuityInput)` —— `undefined` 时逐字段保持原 unavailable（`pairedDiffs:[] / unavailable:true / reason:'old-6.2-system-not-runnable-in-copy'` + 原 gap）；传入含非空 `pairedDiffs` 的结果 → 原样回填（`unavailable:false`、无 continuity gap）；传入但不可用 → 保留原因并记不可用 gap；异常不抛。`buildEvaluations({..., continuity})` 透传；`test/rewrite/migrateeval218.test.mjs` 旧断言未改仍绿。
  - `tools/migrate-calibrate-owner231.mjs`：`run` 默认（`--no-continuity` 可关、`--old-recall` 可指定旧库）调 `runContinuityOracle`：迁移后事件 → `buildRetrievalSet` 同题集（qid=事件 id）冻结到 OS tmp → 旧/新 runner 分进程（`oracle-runner-old.mjs` / `oracle-runner-new.mjs`）→ 同文别名 gold → `pairedContinuity` → 传 `buildEvaluations({continuity})`；报告增 `continuityRun`（pids / 单独进程 / 计数）与 `evaluations.continuity.pairedDiffs`；旧库找不到或 runner 失败如实 unavailable + why；OS tmp finally 清理，输出不含正文/查询原文/事件 ID。
  - 副本实跑（只读，`--waive-lines 763`，未写副本；旧库 `D:/perch/dsh-perch-stable/lib/recall.js`；`run` 未带 `--inherited`）：**能真跑出 continuity**。云雀：149 题（critical 71 / non-critical 78），旧命中 142 / 新 139；all 旧丢失率 0.046980 → 新 0.067114（`lossRateDiff` +0.020134），b=4 c=1 diff −0.020134 se 0.014916 lowerBound −0.044669；critical 70/71 → 69/71（b=1 c=0，diff −0.014085，lowerBound −0.037088）；non-critical 72/78 → 70/78（b=3 c=1，lowerBound −0.067546）；三项下界均 < −0.02 → continuity **false**（gate failedCategories `[retrieval, continuity]`）。云湄：147 题（critical 81 / non-critical 66），all 139/147 → 139/147（b=2 c=2 diff 0，lowerBound −0.022379 仍 < −0.02）；critical 80/81 → 79/81（b=1 c=0，lowerBound −0.032527）；non-critical 59/66 → 60/66（b=1 c=2，lowerBound −0.027906）；continuity **false**。配对结果真实可得，结论仍是未过（未调阈值凑过）。
  - 测试：新增 `test/rewrite/pairedci.test.mjs` 5 条、`test/rewrite/contoracle.test.mjs` 3 条（合成数据 + 临时目录 + 假冻结旧库；含与 `pairedNonInferiority` 同值、McNemar p、gate 过/不过、缺库/坏输出 fail-closed、不可用原因保留、不传仍 unavailable）。worktree 全量 `node --test`：**3750 条 / 3743 过 / 1 红（既有 `test/qq-channel.test.mjs:1047` Windows 出站软链接 EPERM）/ 6 skip**；`node tools/test-rewrite.mjs`：**1911 条 / 1910 过 / 0 红 / 1 skip**。
  - 回写：`src/migrateeval.js`、`src/pairedci.js`、`tools/oracle-runner-old.mjs`、`tools/migrate-calibrate-owner231.mjs`、`tools/migrate-oracle.mjs`（仅陈旧注释/提示文案）、`docs/迁移-补丁18两级清单.md`、本 CHANGELOG；流程库台账/卡/报告由 lead 回写（未碰 plan/team 仓）。反向：回退 `src/pairedci.js` 或 `evaluateContinuity` 入参 → pairedci/contoracle 新测试红、真 continuity 回到 unavailable；回退 `tools/oracle-runner-old.mjs` → contoracle 与执行器 `continuityRun.why=runner-missing`；回退 `buildEvaluations` 的 `continuity` 透传 → contoracle 回填/gate 条红；回退 `migrate-calibrate-owner231.mjs` 的 continuity 编排 → 执行器不再产 pairedDiffs（由副本实跑暴露）。引用点：`evaluateContinuity` / `buildEvaluations`（`src/migrateeval.js`）、`pairedContinuity` / `pairedStats` / `pairHits`（`src/pairedci.js`）、`runContinuityOracle` / `resolveOldRecallFile`（`tools/migrate-calibrate-owner231.mjs`）、`tools/oracle-runner-old.mjs`、`tools/oracle-runner-new.mjs`、`migrationgate.checkContinuity` / `CI_LOWER_BOUND`（未改）。文档：本 CHANGELOG 条目 + `docs/迁移-补丁18两级清单.md` 连续性/新旧差分两行；流程库文档由 lead 回写。
- **迁移器 v4 校准链 F1–F5 修补（wire/mig-f，2026-12-20；只动迁移/校准相关代码与测试，未改运行时其它模块/ACL/账本 schema）**：
  - **F1（7.5 判定执行器）**：重写 `tools/migrate-calibrate.mjs`，并新增纯函数 `judgeCalibration`（`src/calibration.js`）。CLI 校验 `planHash`（篡改/缺失 exit 2）与 `converterVersion === LEDGER_CONVERTER_VERSION`；逐账本读 plan ledger 的 `waiveLines` 与内联 `evaluations` 并原样传给 `planLegacyImport`；按 `plan.criteria` 判：`gatePass`（每本 gate 五类全过）、`hashMatchRate`（ΣhashMatches/ΣsourceEvents，空账本 1）、`prefixMatch`/`maxPrefixMismatch`（每对不 skipped 且不一致总数 ≤ 上限）、`allowedIterations`（超限判 `iteration-cap-exceeded`）、`ruleBinding.converterVersion`。输出 `verdict`（pass / validation-failed / calibration-failed / criteria-failed / iteration-cap-exceeded / plan-invalid / supplemental-pass|fail）、`action`、`checks`、`retry`（验证失败 `mayRerunSameValidateLedgerAsPass:false`；校准失败额度内可迭代、用尽停交主人）。`--only NAME [--role calibrate|validate]` 用于 7.4 消融/7.8 反向轮换补充跑，报告标 `supplemental`、`countsTowardPreregisteredVerdict:false`。`ledgerimport.js` 的 `summary` 增补 `hashMatches`（只增字段）。`--sanitized-out F` 接 `migreport.sanitizeMigrationReport` 输出 k-匿名白名单视图（M8 部分接线）。
  - **F2（计划重放/未知字段）**：`makeCalibrationPlan` 保留未知顶层字段与 ledger 的 `waiveLines`/`evaluations`（及 ledger 其它未知字段），校验类型（`bad-criteria`/`bad-ledger`）；`now` 保留在 plan 顶层作重放输入但不参与哈希，已落盘 `f465…` 预注册 plan 可原样重放同哈希；其余未知顶层字段参与哈希，篡改即变。
  - **F4（状态机可写性）**：`src/migrationstate.js` 的 `PHASE_RULES.committed.writable` 改为 `false`（自检通过前禁止写入），新增 `verified` 相位（仅自检通过后可写）；新增 `isWritable`/`assertWritable` 写保护闸；`writePhase('verified')` 必须 `selfCheckPassed:true`，`committed` 永不记成可写；`decideNext('verified')` 返回 `ready`，状态文件标志不一致交人工修复。
  - **F5（生成器种子）**：`src/blindgen.js` 的 `buildBlindItems` 真正用种子驱动题面变体池（原 rng 未被使用、同种子不同种子题目文本相同）；本地重建 rng 保同 seed 确定性；语料仍固定 21 条（种子不生成不同语料，如实）；`BLINDGEN_VERSION` 升为 `blindgen-v1:2026-12-20`。`tools/score-synthetic.mjs` seed 1 仍 300 题 / recallAt5 1 / criticalRecallAt5 1 / unauthorizedCount 0 / pass true；测试覆盖 seed 1/2/7 与 1–40 种子离线核对均 pass。
  - **F3（仅部分修，余项待裁）**：M2 `migrationassets` 接进 `tools/migrate-legacy.mjs` dry-run 的 `assets` 输出（资产表项数、配置白名单键名/计数、附件 checked/missing 计数；只读、不输出 secret 值/正文）；M5 在 `test/rewrite/migrationfaultinject.test.mjs` 增 2 条写盘边界故障注入（manifest rename 失败 → 有旧账恢复原内容、无旧账移除新目标，无 tmp 残留）；`migreport` 如上接 `--sanitized-out`。**未做**：M3 的锁/租约/相位写进 apply 主链、`migcompat` 兼容矩阵/灰度熔断接线、M4 冻结 6.2 重放/oracle 分进程/历史查询回放、OS 级断电/fsync/OOM/崩溃注入、M9 三类文档 —— 需另卡或主人裁定，不在本分支虚报。
  - 测试：`test/rewrite/calibration.test.mjs` +3、`test/rewrite/calibrate-cli.test.mjs` 新增 8、`migrationassets.test.mjs` +1、`migrationstate.test.mjs` +1、`blindgen.test.mjs` +2、`migrationfaultinject.test.mjs` +2（共 +17）。worktree 全量 `node --test`：**3716 条 / 3709 过 / 1 红（既有 `test/qq-channel.test.mjs:1047` Windows 出站软链接 EPERM）/ 6 skip**。文档：本 CHANGELOG 条目；流程库台账/卡/报告由 lead 回写。
  - 反向（回退哪个改动会红）：回退 `judgeCalibration`/CLI → calibrate-cli 8 条 + calibration judge 条红；回退 `makeCalibrationPlan` 保留字段 → calibration F2 2 条 + calibrate-cli 透传条红；回退 `migrationstate` → migrationstate 可写性/写相位/decideNext 红；回退 `blindgen` 变体 → blindgen F5 2 条红；回退 assets 审计 → migrationassets CLI 条红。引用点：`makeCalibrationPlan`/`judgeCalibration`（`src/calibration.js`）、`tools/migrate-calibrate.mjs`、`tools/migrate-legacy.mjs`、`src/ledgerimport.js` 的 `summary.hashMatches`、`src/migrationstate.js` 的 `PHASE_RULES/MIGRATION_PHASES/isWritable/assertWritable/writePhase/decideNext`、`src/blindgen.js` 的 `BLINDGEN_VERSION/buildBlindItems`。
- **A15 挂载接线（wire/a15-mount，2026-12-20）**：`plugin/index.js` 的 `mount()` 在 `recoverInterruptedWakes(config)` 之后把已合并的注入式叫醒运行时真挂进生命周期：`createWakeRuntime({...})` → `setInterval(() => { void wake.tick(); }, TICK_INTERVAL_MS)`（60000ms）并 `.unref?.()`；清理并进既有 `'perch: bootstrap retry'` effect 的 disposer（`clearInterval(wakeTimer)` + `wake.stop()`，不新增 effect，disposer 仍 38）。依赖全注入：`now: () => Date.now()`；`readEvents` 走 `snapshot.readEvents(config.ledgerFile)`；`append` 走挂载时打开的 `openLedger({ file }).append`；`instanceId` 取 config；`tzOffsetMin` 由新辅助 `wakeTzOffsetMin(config)` 现算（`config.timeZone` IANA 优先，缺/坏回落系统本地时区，东八区 480）；`policy` 每 tick 经 `currentSettingsOf(config)` → `schedulePolicyFromSettings`（读不到/坏 → 默认策略）；`agent` 每 tick 现查 `herActiveBinding(herRootOf(config))?.sessionId`，再 `ctx.get?.('agents')?.get(sid) ?? null`（没有绑定/不在线 → null → runtime skip no-agent）；`createUserMessage` 只认显式注入（`config.createUserMessage`，其次 `ctx.createUserMessage`），拿不到就是 `undefined`，由 runtime 自己 skip host-unavailable，不伪造 UserMessage；取世界/额度/候选/处境未注入（空候选默认句），不改 runtime 语义。`recoverInterruptedWakes` 头注同步（不再写「定时器挂 B7」）。测试：`test/rewrite/core235-a4.test.mjs` ④ 的「idx 不含 setInterval」挂账断言改为锁接线形状（`createWakeRuntime(`、60s `void wake.tick()`、`clearInterval(wakeTimer)`、`wake.stop()`、不直调 `.followup(` 仍成立），其余断言不动；新增 `test/rewrite/a15-mount.test.mjs` 3 条（真实 `apply`：只挂 1 个 60s timer 且已 unref、tick 经真实 runtime 领取+上下文+followup、dispose 清 timer 且残留回调 skip disposed 不再写/followup；无消息工厂时 skip host-unavailable 不写不 followup；ctx 注入工厂可用）。worktree 全量 **3693 条 / 3686 过 / 1 红（既有 Windows 符号链接 EPERM）/ 6 skip**（另一次全量 `tenant.test.mjs` 一条 `open .lock` EPERM 环境抖动，单跑 15/15 绿）。audit-wiring：src 164，可达 **149**（90.9%，前值 148），不可达 15；`src/wakeruntime.js` 已可达；路由/匿名/依赖口径不变。回写：plugin/index.js、core235-a4.test.mjs、a15-mount.test.mjs、CHANGELOG；反向：回退 `createWakeRuntime` 挂载 → a15-mount 挂载与 ctx 工厂 2 条红、core235-a4 ④ 形状断言红；只回退 disposer 里 clearInterval/wake.stop → a15-mount 3 条红；引用点：`createWakeRuntime`/`TICK_INTERVAL_MS`/`schedulePolicyFromSettings`/`wakeTzOffsetMin`/`wakeTimer`/`wake.stop` 仅在 plugin/index.js 本卡新增块与 disposer、a15-mount.test.mjs、core235-a4 ④ 及 wakeruntime/schedulehost 原模块。文档：本 CHANGELOG 条目 + plugin/index.js 头注；流程库台账/STATE/卡由 lead 回写（本卡未碰 plan/team 仓，未 push）。
- **默认测试口径收窄为 rewrite 套件（core-262 / A8 余项，wire/core262，2026-12-20；只动测试入口与文档）**：新增 `tools/test-rewrite.mjs`（零依赖）：`readdirSync` 枚举 `test/rewrite/*.test.mjs` 直接子级并按名排序（本 HEAD 220 个文件），用 `process.execPath` spawn `node --test <明确文件…>`（额外参数透传、stdio 继承、退出码透传；读目录失败 / 零文件 / spawn 失败一律非 0 退出，空跑不算绿）。不依赖 cmd 展开 glob，也不走 `node --test <目录>` 形式。`package.json.scripts.test` 由 `node --test` 改为 `node tools/test-rewrite.mjs`；`.github/workflows/test.yml` 的 ubuntu Node 22/24 矩阵与 windows Node 22 仍跑 `npm test`（现只跑 rewrite 套件），移除只跑旧顶层 `test/router-forget-cache.test.mjs` 的 `forget-cache` job。旧 0.6.x 顶层 161 个测试文件原样留仓、未删未改；裸 `node --test` 仍自动发现全量。实测（node v24.22.3，fresh worktree，无 ffmpeg）：经 `scripts.test` 执行 `pnpm test`（本机无 npm）= **1852 条 / 1851 过 / 0 红 / 1 skip**（Windows 建不了软链的子判据自动跳过，约 16.1s；Linux 该子判据会真跑）；裸 `node --test` = **3691 条 / 3684 过 / 1 红（既有 `test/qq-channel.test.mjs:1047` 出站软链接 EPERM）/ 6 skip**（17.5s）。版本号、`files`、三个依赖字段、运行时代码零改。反向：回退 `scripts.test` 或删 `tools/test-rewrite.mjs` → `pnpm test` 回到裸 `node --test` 全量并带旧 EPERM 红；删除旧顶层测试 → 裸 `node --test` 的 3691 条与既有 EPERM 对照消失（故不删）。文档：本 CHANGELOG 条目 + `README.md` / `README.en.md` 快速开始测试命令与双口径数字；`.github/workflows/test.yml` 同步；台账 / STATE 由 lead 回写。
- **refs 贯通（A11，wire/a11-refs，2026-12-20）**：`perch_say` 工具 schema 新增可选 `refs`（字符串数组；`src/tooldefs.js`），`perchSay` 生效 refs 优先级 `args.refs` > `deps.refs`（含 `config.refs`）> `deps.contextRefs`；三者都 `undefined` 时维持 core-235 旧口径（不检，只走 crossAudience），显式给（含空数组）或上下文存在时一律走 `outboundflow.prepareOutbound`→`outputCheck`（无有效账本 id → 原文前加「（我不确定）」，不删原文）。`args.refs` 非字符串数组（含 getter 抛错）→ `bad-args`，不发送、不标幂等 done；幂等指纹不含 refs（同一次调用重试不重发）。`plugin/index.js` 的 `toolDeps` 注入 `contextRefs`：宿主传了 `exec.agent`（键 `agent.id`，缺则 `agent.session.id`）时，按会话记「流经她上下文、已落账的事件 id」——`perch_recall` 命中条目（跳过 `citable:false` 的日记；含合并命中的 `ids`）、`perch_remember/reflect/replay/diary` 返回的 `eventId`、`perch_read/watch/hear` 的 `seenId`、留话的 `intentId`；有界（每会话 50 个 id、16 个会话 LRU）、只在本实例内存、不落盘、卸载清空；outputCheck 仍逐条核对账本存在性。宿主没传 `exec.agent`（直调/旧单测）→ `contextRefs: undefined`，既有期望不动；传了 agent 而上下文为空 → 空数组 → 走 outputCheck 加前缀（真实外发全覆盖）。`src/toolsay.js` 主路径/留话的 `advanceOutgoing` 与群/owner 的 `planDelivery` 都改用有效 refs；A1 `outgate` 硬禁、跨人替换 `CROSS_REFUSAL`、投递判定、账本 schema、ACL、路由、`hostSend` 的 `payload.refs` 均未改。未纳入上下文：`perch_look` 写入的 SEE 事件 id（工具结果不回传，未新造）；`hostSend` 默认二次兜底不看 contextRefs（文本已在 perchSay 过完 outputCheck，且 send payload 形状未改）。测试：新增 `test/rewrite/a11-refs.test.mjs` 7 条（schema；空上下文前缀/无 agent 旧口径；recall 命中与无命中/坏调用/日记不进上下文；写入回填与会话隔离；显式 args.refs 正/负向与优先级；留话路径 + A1 硬禁/跨人替换；直调优先级）。worktree 全量 3679 条 / 3672 过 / 1 红（既有 Windows 符号链接 EPERM）/ 6 skip；audit-wiring 前后一致（src 163 / 可达 148 / 90.8% / 不可达 15）。反向：回退 toolsay 改动 → 新测试 6/7 红；回退 plugin 改动 → 4/7 红；回退 tooldefs → schema 1 条红。文档：本 CHANGELOG 条目；README 工具表不含参数明细未改；流程库台账/STATE 由 lead 回写。
- **A15 / A4 宿主侧余项（wire/a15-a4，2026-12-20，只动 src 与测试；plugin/index.js 留给并行接线方合并）**：
  - `src/schedulehost.js` 新增纯函数 `schedulePolicyFromSettings(settings)`：真实设置 → 调度 policy。只读 `day` 组（`windowStart/windowEnd` 的 `HH:MM` → 分钟 window，`wakesPerDay/minGapMin/ownerActiveWindowMin/eveningSummary` 原样）；先经 `readSettings` 归一（坏值回落默认），`world` 组同名 window 不参与；`windowEnd <= windowStart`（含 `00:00`、跨夜）→ 整个 window 回落默认，其余字段仍各自生效；返回新对象、不改入参、永不抛。调用方自己取 `settingsstore.readSettingsStore(...).settings`（或原始 config.json）再传入；保存当天何时切换（`changedOn/previousPolicy`）settingsstore 目前不记变更日期，未自造。
  - 新增 `src/wakeruntime.js`：`createWakeRuntime(deps)` 注入式叫醒运行时（`tick()/stop()/inFlight()`），`localDayMinute(nowMs, tzOffsetMin)` 与 `TICK_INTERVAL_MS=60000`、`WAKE_TIMEOUT_MS=300000`、`WAKE_SOURCE_KIND='perch-wake'`。依赖全部注入（`now/readEvents/append/agent/createUserMessage/collectWorld/worldState/saveWorldState/context/situation/policy`），模块自身不读时钟、不开定时器、不联网、不触模型、不 import 宿主包；测试全是合成数据 + 临时账本 + 假 agent。流程：本地日期分钟 → `tickWake`（busy = `agent.status !== 'idle'`，不再传已删的 rest-day）→ 追加 `wake-opportunity` → 注入的取世界/逛一屏 → `settleWorldScreen`（全成功才扣 1；partial/失败/额度耗尽/采集抛错都不阻断叫醒）→ 取世界后重读 `agent.status` 与账本（owner 真人活动）`preFollowupRecheck` 不过写 `wake-outcome abandoned` 不发 → `selectContextForClaim`（空候选也写合法 `wake-context-selected`，不造话题）→ `ownturn.buildOwnTurnContent`（缺省处境只有「这一轮是你自己的。」；催词被拒则不播）→ 宿主 `createUserMessage({content:[{type:'text',text}],source:{kind:'perch-wake'}})` → `agent.followup(message)` → 立刻 `agent.whenIdle()`。在飞期间 `tickWake` 不领新一轮；`whenIdle` 在等期内落定 → `wake-outcome ok`；`elapsed > 300000` 才算超时（严格大于，沿用已退役 `followupTimeout` 口径），只写 `wake-outcome timeout`（不取消模型、不假装回合已停），迟到的 `whenIdle` 不再写 ok，下一轮仍看 `agent.status`；写失败/宿主抛错不重试、不伪造成功（缺 outcome 的由启动恢复 `interruptedClaims` 补 interrupted）。并发竞态的「先同步结束在飞状态再写 outcome」已用异步 append 单测钉住。缺宿主消息工厂 / agent 不在线 / busy / owner-active / 坏账本都不领取、不浪费当天次数。**未做**：`plugin/index.js` 挂载（`setInterval(60_000)` 调 `tick()`、`ctx.get('agents').get(sessionId)`、`createUserMessage` 由宿主注入、设置→policy 取值、取世界/额度/候选/处境的真实数据源、F5 自己的回合直接输出走 QQ）；`歇一天` 按图纸-第6层 2026-12-16 主人拍板已删，不接；`wake.js`/`outboundchain.js` 已随 core-252 退役，不恢复。**等宿主接口**：DSH 0.3.0-rc.4 里 `agent.followup/whenIdle/status` 与 `@deepseek-ai/dsh-llm` 的 `createUserMessage` 已在宿主包源码核实存在，外部零依赖插件如何拿到该工厂（宿主注入或可解析 import）尚未真机验证；拿不到时运行时 `skip host-unavailable`。**口径需裁**：`ok` 写在 `whenIdle` 落定（文档未写死）；超时检测挂在每次 `tick()` 开头（实际精度 = 下一个 tick 周期）。测试：新增 `test/rewrite/a15-wake-runtime.test.mjs` 8 条；worktree 全量 **3680 条 / 3673 过 / 1 红（既有 Windows 符号链接 EPERM）/ 6 skip**；`audit-wiring` src 163（可达 148/90.8%）→ 164（可达 148/90.2%），不可达 15 → 16（唯一新增 `src/wakeruntime.js`，等 plugin 挂载后才可达）；依赖三字段仍空、路由/ACL/账本 schema 未改。文档：本 CHANGELOG 条目 + 两个模块头注；台账 A4/A15 状态与挂载由 lead 回写。
- **A8 发布面清理 · A9 发版前复跑（wire/a89-release，2026-12-20；只做准备工作：未 bump 版本号、未 tag、未 Release、未 npm publish）**：
  - `package.json.files` 收成 10 项：**新增 `src`**（rewrite 的 `plugin/index.js` 只 import `src/*.js`；旧白名单没带 `src`，npm 装出来根本起不来）、补列 `README.en.md`；保留 `plugin` / `media` / `cordis.patch.yml` / `bin` / `README.md` / `CHANGELOG.md` / `NOTICE.md` / `LICENSE`；去掉旧 `lib`、`tools`、`packages`（`dsh-perch-douyin` 只被旧 `lib/channels/sub.js` 懒加载，`src/`、`plugin/` 零引用）、`install.ps1`、`AGENTS.md`。版本号仍 `0.6.1`（bump 等主人点头）。
  - 新增 `.npmignore` 第二道闸：旧目录 / 测试 / 内部文档 / 本地调试脚本 / 本机状态 / 日志 / 打包产物一律不进包（主闸仍是 `files` 白名单）。`bin` 保留在 `files`：对应 AGENTS §15 的随包 ffmpeg 运行时资产目录（gitignore、不进 git；本机装了才会随包带上）。
  - `media/` 两张原理图暂留：旧 `test/principle.test.mjs`、`test/principle-zoom.test.mjs` 仍断言 `files` 含 `media`；rewrite 运行时不引用这两张图，待旧测试退场后再裁。
  - `README.md` / `README.en.md` 快速开始测试数 3489 → 实测 3672 条（本卡 fresh worktree 无 ffmpeg：3665 过 / 1 既有 Windows 符号链接 EPERM / 6 skip；带 ffmpeg 的机器为 3669 过 / 2 skip）；并注明 `tools/`、`docs/` 只在仓库、不随 npm 包分发。`NOTICE.md` 同步：rewrite v1.0.0 的 npm 包不含 `lib/vendor/uqr.mjs`，包内无第三方源码。
  - 新增 `tools/release-check.mjs`（零依赖、只读）：依赖三字段 `{}`、`files` 白名单与入口、版本号与 README 徽章 / CHANGELOG 标题一致、`## 未发布` 有汇总、README 测试数、真实 dry-run 包清单（禁带项 / 必需项 / 运行时 import 闭包 / 资产白名单 / 大小）。`--run-tests` 另跑全量 `node --test` 且只放行既有 Windows 符号链接 EPERM 红；`--strict` 把等主人 bump 的 PENDING 也算不过。
  - `npm pack --dry-run --json`（临时取 npm 12.2.3 运行；本机 DSH runtime 只带 node/pnpm）：189 → 183 个文件，包内只剩 `src` 163 / `plugin` 11 / `media` 2 / 根文件 7；`lib` 122、`tools` 41、`packages` 4 全部出包；运行时 import 闭包 149 个模块（含 `plugin/index.js`）全在包内、零外部依赖。全量 `node --test`：3672 条 / 3665 过 / 1 红（既有 EPERM，`test/qq-channel.test.mjs:1047`）/ 6 skip；rewrite 专项单独跑 1834 / 1833 过 / 0 红 / 1 skip。
  - 未做 / 待裁：版本号仍 `0.6.1`（README 徽章已预写 v1.0.0，`release-check` 记 PENDING；主人给版本号并放行 bump 后，把「未发布」收成 `## 1.0.0（日期）` 再跑 `--strict`）；bump / tag / Release / publish 等主人发令；「旧测试不再混入全量」本卡未动——test 顶层 161 个旧 0.6.x 测试（146 个 import `../lib/`）仍被裸 `node --test` 自动发现，要排除需动 `test/` 或 `scripts.test`/CI，交 lead / 主人裁。
- **匿名 / 未审路由审查（A7，wire/a5a7，2026-12-20，lead 裁定：只审不改）**：三条匿名只读路由 `/perch/api/host-compat`、`/perch/api/qq-status`、`/perch/api/entry` 维持现状——不加认证门、不改路由/ACL 契约、不改既有测试断言。依据：真实宿主 webserver admission 已对未登录请求 401 拦截（`docs/真实DSH联调报告-2026-12-16.md`：无 cookie 的 `fetch('/perch/api/qq-status')` 实测 401，到不了插件 handler），插件 route 拿到的 peer 只属于已登录会话（owner 或 guest）；三条本身只读、只回有限白名单/规则。暴露面与边界由新增 `test/rewrite/core-a7-anonymous-routes.test.mjs` 4 条钉住（真实 `apply` 挂载 + 真实路由 handler + 不传 peer）：① host-compat 响应仅 `ok / compatible / missing / message` 四键（健康 → `{ok:true,compatible:true,missing:[],message:''}`；降级宿主 missing 项仅 `api / label / critical`，不回显 ctx 属性或函数）；② qq-status 仅 `{ok,status}`、`status` 仅五个布尔（connected / bridge / accountOnline / identityMatch / canSend），配置里的 token / wsUrl / accountId 不回显；③ entry 只读 `<root>/rooms/rooms.json` 的 active 绑定：无绑定 → first 规则，active → 仅契约字段（`target` / `openSession.target` 只含 `scope:'perch-main'` + 该绑定的 `sessionId`，外层 `openSession` 仅 `method:'UiWorkspace.openSession'` + `target`），绑定行里塞入的 cookie / authorization / sessionSecret / accessToken 诱饵字段与 `updatedAt/epoch/state` 均不外泄；④ 三条响应不含 token / sessionSecret / cookie / Authorization 等凭据（值扫描 + 凭据类键白名单），不触发 `readEvents` 账本读取（`fs.readFileSync` 对账本计数 0 + `readEventsCacheStats` 不变），账本字节 / size / mtime 不变、rooms 绑定文件只读不变；guest 调三条得到的响应与匿名逐字节一致，读 today 仍只见 public、bodies 取不到 owner 正文、owner-only / settings 路由对 guest 仍 403、对未认证仍 401/unauthenticated。不变更路由/ACL 契约：路由仍 36 条，`audit-wiring` 仍报 3 条匿名/无 peer；`src` 可达 147/162 不变。worktree 全量 3666 条 / 3659 过 / 1 红（既有 Windows 符号链接 EPERM）/ 6 skip。文档：本 CHANGELOG 条目；流程库台账 A7 状态等由 lead 按固定动作回写。
- **读路径缓存（A5，wire/a5a7，2026-12-20）**：`plugin/index.js` 的 `eventsOf`（today / bodies / overview / revisions / sources / memory-status / catalog / catalog-ref / graph 九条只读路由）与 `ledgerEvents`（owner-notes / owner-dm / owner-alias GET 三条 owner-only 路由）不再每请求全量 `readEvents`：两者共用一份按账本路径的只读事件缓存（LRU 上限 8；`clearReadEventsCache`，卸载时清本实例账本条目）。判鲜＝账本尾（字节数 + 末条 `self_hash`）＋ `stat`（size + mtimeMs），任一不符即整份重读；追加一条、同大小整文件替换（mtime 也不变）、清空、删除/重现都会失效。末行不完整（partial）/坏 JSON / 读失败时不命中旧缓存、按 `readEvents` 原口径返回或抛错，失败或半截状态不入缓存。ACL/可见性仍按各自 `reader` 在调用侧现算；不改 ACL 语义、对外响应形状、账本与 schema，不写快照文件。其余 `readEvents` 调用点（affect/l2 自带尾巴缓存、QQ 入站 ledgerView、`hostSend` 出站池、`recoverInterruptedWakes` 挂载恢复、owner-alias POST 写前校验）本卡不动。测试：新增 `test/rewrite/core-a5-readcache.test.mjs` 5 条（真实 `apply` 挂载 + 路由 handler：命中不重读/跨路由共享/追加失效/卸载清理；owner·guest ACL 不变 + 未认证不读账本；同 size+mtime、末条 hash 变→重读；半截/坏尾/清空/删除/重现负向；LRU 8 有界不串账本）。worktree 全量 3662 条 / 3655 过 / 1 既有 Windows 符号链接 EPERM / 6 skip；同机合成基准（Windows 11 / node v24.22.3，临时脚本不入库：1 万条带 seq+self_hash 的合成事件，6.73 MB，真实 `apply` 后 `GET /perch/api/today` ×10）：改前中位 33.77 ms（均 33.85）→ 改后 11.26 ms（均 10.75，`hits=10 / misses=1`，首次预热 miss）；同机 `readEvents` 单次中位 22.56 ms，剩余耗时是 `readToday` 自身过滤/投影。audit-wiring `plugin/index.js` 的 `readEvents(` 出现 8→7 次（唯一全量入口在缓存 helper），可达 147/162、路由 36 / 匿名 3 不变。文档：本 CHANGELOG 条目；流程库 STATE 等由 lead 按固定动作回写。
- **A6 账本跨进程锁（wire/a6，2026-12-20）**：不能假定单进程写（`plugin/index.js` 4 处直接 `append` + `toolsay` / `amend` / `lookintake` / `toolnotes→capture` / `ledgerstore` 等多条写路径；`lifecycle` 运行标记本身就要处理旧实例与新实例并存），所以给 `ledger.append` 加同步跨进程锁。新增 `src/ledgerlock.js`：`${账本}.lock`（与 `storelock.withLedgerLock` 默认同一把锁文件），`openSync(..., 'wx')` 原子建锁、内容 `{pid, ts, token}`，陈旧判定同 storelock（坏内容 / `ts` 超过 `staleMs` 默认 60s / 持锁 pid 不存活 → 核对内容未变后回收；只删自己的 token），等待默认 5s、轮询 10ms。`src/ledger.js` 的 `append` 在锁内做「读末行 → 补 seq/prev_hash/两个哈希 → writeLine」，`openLedger` 新增可选 `lockOptions` 仅调参/测试注入（默认不变，返回仍 `{file, append, tail, verifyChain}`）；`storelock.js` 新增只读导出 `isFileLockHeld`，本进程已持有（本模块或 storelock，即 `appendEventHardened` 外层锁内）时 `append` 重入、不自死锁。锁拿不到 / 锁 IO 失败一律既有 `E_LEDGER_APPEND`（`retryable: true`）；事件格式、错误码表、ACL、对外返回零改。所有经 `openLedger` 的现役写路径自动受锁，`plugin/index.js` 不需改动、无新挂载点。测试：新增 `test/rewrite/ledgerlock.test.mjs` 6 条（正常放锁与链自证；同进程重入 / 抛错放锁 / storelock 持锁重入；锁原语（活锁忙不改、坏锁·旧锁·死 pid 锁回收、只删自己 token）；锁忙 `E_LEDGER_APPEND`·账本字节不变·非法事件与半行不残留锁；4 子进程×20 条真实并发 seq 1..80 + verifyChain ok；与 `withLedgerLock` 同锁互斥——子进程等待、持锁进程重入可写、释放后子进程补写）。反向验证：临时去掉 `append` 里的锁调用后，锁忙、并发、与 storelock 互斥 3 条红（并发 seq 不连续）。worktree 全量 3663 条 / 3656 过 / 1 红（既有 Windows 符号链接 EPERM）/ 6 skip；`audit-wiring` src 162（可达 147/90.7%）→ 163（可达 148/90.8%），不可达仍 15；路由 / 发布面未变。文档：本 CHANGELOG 条目 + `src/ledger.js` / `src/ledgerlock.js` / `src/storelock.js` 头注；台账 / STATE 由 lead 回写。
- **人物名动态跟随（core-233 B8，wire/b8-core233，2026-12-20）**：入站 utterance 的 `source` 随消息带发送者的 `nickname` / `card`（取 `msg.sender.name` / `msg.sender.card`，空/缺不写该键，自己回流 `her` 不带；其它字段、ACL、路由不动；不改账本 v1 字段规格与指纹）。读取侧由 `catalogmap.personNames` 从**已过 ACL 的可见事件**派生最近名字：`nickname` / `card` 各自取最后见的非空值，显示时最后非空 `card` 优先、否则最后非空 `nickname`（跨群与私聊都取、按事件流顺序）；改名/换名片跟着变，旧事件没这两个字段不产生名字、不回填旧账，旧人以后再收到消息才补名。`readCatalog` 给每个 person 附 `name`（无名不带该字段），`resolveCatalogRef` 透传，`readGraphSlice` / `readGraphDisplay` 的 person 节点也带 `name`（从整份可见账本取，不随星图日期切片倒退）。前端 `plugin/client.js` 的 `EntitiesView` 人物行/印象行/详情「人物 / 指向 / 关于」与 `GraphView` 人物节点/详情/悬停气泡统一按「别名表（entity-alias-confirmed）> 最近名字 > 未命名人物」显示；星图只读拉一次目录取别名与名字，取不到不挡星图；`StarKernel` 冻结块逐字节未改。测试：新增 `test/rewrite/core233.test.mjs` 10 条（入站落账/真实 handler 路径/派生/ACL/星图读取/实体页/详情/星图列表详情/悬停气泡/冻结守卫），同步 core234、core235-config 与 ui022、uigraph、uistar 中「不落名字 / personId：p1 / subject：p1」旧断言；worktree 全量 3657 条 / 3650 过 / 1 红（既有 Windows 符号链接 EPERM）/ 6 skip。文档：本 CHANGELOG 条目；流程库 STATE 等由 lead 按固定动作回写。
- **L2 挂账接线（wire/7a，2026-12-20）**：四个挂账模块接进运行时（不改账本 v1 schema / 只追加 / ACL 语义）：
  - `will`：`perch_remember` 新增 13 个 will kind（`intention-*` / `interest-*` / `plan-*`）→ `capture.writeWill` 写 v1 合法事件（source her、audience owner、action think；复审时间 `review_after` 仅 `plan-proposed`，编成 `review_after:<ISO>` 标签，`willState` 读侧兼容认标签）；新增 `perch:will` 只读动态上下文（order 126，只对她的会话 + reader 可见集，列未结束条目，plan 逾期标 `pending-reconfirm`）。
  - `hazards`：`perch_remember` 新增可选 `hazards`（只收 `HAZARDS` 8 类 id，去重保序）→ 写在新事件自己的 `hazard:<id>` 标签上（不改旧事件、不做文本检测）；新增 `perch:hazards` 只读动态上下文（order 127，在 reader 可见集上算 `hazardsOf` + `provenanceChain`，只出类别与来源元数据，不拼外部正文）。
  - `hot`：QQ 入站 `onEvent` 落账成功后对入站正文调 `scanHotEntities`；命中则追加 hot 记录（每实体一条：type think / action think / source system，tags `hot-entity` / `hot-entity:<实体>`，refs=[入站事件, …相关旧事]，audience 继承入站事件、taint untrusted；不触模型、不回发、不叫醒）；新增 `perch:hot` 只读动态上下文（order 128）按 reader 可见集消费。
  - `indexowner`：新增 owner-only 路由 `GET/POST /perch/api/owner-alias`（路由 35→36、disposer 37→38）；POST confirm/reject 经 `indexProposalProblems` / `proposalUsage` 校验，且 `input_refs` 须为 owner 可见、未删、非派生、非日记的现有事件，之后只追加 `entity-alias-confirmed` / `entity-alias-rejected`（source owner，不伪装成她的判断）→ `indexing.aliasTable` / graph / 目录读侧生效；GET 审计读返回生效别名表 + `aliasProposalEvents` + `indexCorrections`。
  - 测试：新增 22 条（core-wire7a-will 6 / core-wire7a-hazards 6 / core-wire7a-hot 6 / core-wire7a-indexowner 4）；worktree 全量 3628 条 / 3621 过 / 1 红（既有 Windows EPERM）/ 6 skip；受影响计数断言同步到路由 36 / disposer 38；audit-wiring src 可达 137/159 → 142/160。
- **废弃删除 `progressive`（wire/amend-prog，2026-12-20，主人已确认）**：`git rm` 删除 `src/progressive.js` 与专属测试 `test/rewrite/progressive.test.mjs`。该模块的多轮渐进判据（四信号 persona-shift / style-shift / memory-write / output-drift → `elevate`）要真实账本 v1 没有的会话快照输入（`turns[{text,writes|write}]`、`baseline[]`、`before/after{anchor}`），全仓无产出来源、无 `elevate` 消费方，它服务的解锁/开闸产品面已随 `src/rules.js` 的 `DELETED_RULES`（unlock-gate / social-gate）废弃；不留导出兼容层、不接第二套会话快照。清零后无其它模块或测试引用它；接线审计 src 160→159、不可达 24→22（`progressive` 与已接线的 `amend` 各少一个）。文档：本 CHANGELOG 条目；两份 2026-12-20 的历史审计报告是当日快照，未改。
- **主人补录更正入口（wire/amend-prog，2026-12-20）**：`plugin/index.js` 新增 owner-only 路由 `POST /perch/api/owner-amend`（现役 `ownerRoute` 壳：先鉴权 401/403、再判方法 405+Allow、`no-store`），入参 `{targetSeq, patch, reason, confirm}`；`confirm` 必须是布尔 `true`、`reason` 非空、`targetSeq` 为 ≥1 的整数，`patch` 只收 `body / refs / tags / inferred / fidelity / action`，`taint / taint_refs` 与 ACL、结构、哈希字段及未知字段一律 400 拒绝且不写账。通过后调现成 `amend.correctEvent({by:'owner', ...})` 追加一条 `correction`（body 为 `{seq, patch}`、refs 指目标），原事件逐字节不动，读侧沿用现役 `derive.applyCorrections`；不改事件 schema、不给她新工具、不动 her 的 revise 流程、不做墓碑（隐私删除仍走现役 `tombstoneEvent` / `ledgerstore.fullDelete`）。`reason` 必填沿用 `correctEvent` 口径，不写入 correction 的 body。路由 34→35：各既有路由锁定断言同步为 35（含挂载清理/释放计数 +1、`uiintegration` 的 PATHS 补入新路径）；新增 `test/rewrite/core-amend-route.test.mjs` 覆盖成功追加与派生读出、未认证/非 owner、缺 confirm、缺 reason、坏 patch、改 taint 拒、失败不写账。文档：本 CHANGELOG 条目。
- **第二批已合并卡的 S4 NOTE 加固（wire/harden2，2026-12-20，回修 core-241/242/243/244）**：
  - core-242 运行治理：`lifecycle` 运行标记新增独立 `instanceId`（默认随机 UUID，pid+startedAt 同进程同毫秒碰撞仍可区分）；`markRunning` 改为锁内原子替换写（`running.json.lock`，O_EXCL 建锁、陈旧锁回收），`markCleanExit({ expect })` 在同一跨进程互斥区间内「读 → 比对 instanceId+pid+startedAt → 删」，`stopGovernance` 直接用它，归属校验与删除不再分两步。锚点：`verifyLedger` 额外返回绑定过的尾 `tail: { seq, root_hash }`（校验有问题 / 末尾不完整 / 校验期间账本变了导致条数与尾不符 → null）；`writeAnchor({ expected })` 只在校验后的尾仍是当前尾时才写（校验后并发追加或同序号不同哈希 → 拒写、旧锚点不动）；`startGovernance` 绑定该尾刷新，刷新失败与校验异常都记 `warn`（固定文案，不吐异常消息或路径），启动照常不阻断。`startGovernance(config, deps)` 第二参数仅供测试注入。
  - core-243 L2 余下呈现：`quoteOf` 在信封抛错 / 非成功 / 空正文 / 事件没有有限数字 seq 时一律返回 `''` 并跳过该条（不再回落 `event.body`，外部指令拿不到信封就不会以未降级原文进提示词）；`presentKnowledge` 找不到可见事件时不再回落 `fact.body`；`clip` 把 `\r`/`\r\n`/`\n` 折成单空格，外部正文不能拆开列表或伪造标题行；`presentAbsorbed` 标题改为「曾经采纳过的别人的话（历史记录）」，明确表达**历史采纳**（底层 absorb 只认最早 adopted 的既有契约未动，后续 withdraw/reject 由 material 节按时间列出），候选只取被 her 的 `stance:adopted` judgment 用 refs 指到的外部材料，尾部未采纳观测不再把更早的采纳挤出名额。
  - core-244 自述证词 / 缓存 / 写失败：`fade.js` 两处自报计算失败的 problem 带结构化 `failed: true` 与 `stage`（fade / visibility），`selfTestimonyOf` 只按 `failed: true` 判整路失败（不再看中文诊断前缀），并检查 `rendered.problems`（渲染侧自报失败同样 fail-closed）；`render.js` 的门控计算自报失败会并入 problems 且返回空证词，不当成「没有被取代的旧陈述」照常渲染；affect 证词缓存上限锁死 8 并验证 LRU 命中提升（不是 FIFO）；成本账本与节省顺序两个写入点分别注入失败独立断言（共用 `split-costs-failed` 名不变）。
  - core-241 写闸契约测试：日记用例省略固定日期，走工具真实时钟；`buildInjection` 与 `perch_recall` 的六处契约差异（ACL / 预算 / 形状 / 日记 / 无命中外形 / 空白与非字符串 query 输入）都有可执行双侧对照；continuity 余项明确为静态挂账，不在可执行断言内。
  - 测试：新增 17 条（core-gov +6、lifecycle +1、core-l2rest +5、core-l2self +2、core-l3rules +1、core-l8state +2；core-inj 只加强断言不增条数）。worktree 全量 3745 条 / 3738 过 / 1 红（既有 Windows 符号链接 EPERM）/ 6 skip。
- **运行治理接进真实挂载（wire-gov，2026-12-20）**：`plugin/index.js` 的 `mount()` 启动时调 `startGovernance`、卸载清理时调 `stopGovernance`（无数据根则跳过，全部失败吞掉、不拦启动）：`lifecycle` 写 `<根>/logs/running.json`（上次未干净退出经 `reportUnclean` 记 `start.unclean` warn / E_CRASH，干净卸载只删本次写的标记）；`log` 用既有默认真实写 `<根>/logs/perch.log`（5MB / 3 份 / 明文）；`selfcheck` 跑 data-dir / config / logs 三项自检只报事实（优先读 `<根>/config.json`，坏 JSON 记 `config:E_CONFIG`）；`logpolicy` 只读校验与呈现（`resolveLogPolicy` 的 10MB/5 份/30 天/encrypt 默认作为只读政策写进 `start.log-policy`，不驱动轮转或加密，与 `log.js` 实际口径的冲突如实并列）；`anchor` 启动 `verifyLedger`，仅校验通过且账本非空才 `writeAnchor` 刷新账本旁的 `anchor.json`（截尾/回滚只告警，不修账本、不覆盖旧锚点）；`perceiveexec.describeFfmpegAsset` 把 ffmpeg 运行资产来源说明写进 `start.assets`。路由仍 34 条（含 3 条匿名 / 无 peer 路由：`/perch/api/host-compat`、`/perch/api/qq-status`、`/perch/api/entry`，未变）；她自己挂载注册的自有工具（`PERCH_TOOLS`，11 个 `perch_*`）仍 11 个——与 core-048 的「插件工具数 18」是两个口径：18 是插件页可放行的宿主工具 + 定时工具集合（再加 `read_image` 共 19 个可收窄），不是她的自有工具数；ACL 与账本/schema 零改动；未硬接的 `amend`（无 owner 删改入口）、`outcomeevents`（产出形状被 v1 `validateEvent` 拒）、`progressive`（缺多轮快照来源）见回报。
- **智能体接线加固（wire/harden-237-239，回修 core-237/238/239 的 S4 NOTE）**：`perch_recall(kind='self')` 的 id↔证词对应改取 render 侧新增的结构化 `renderSelfTestimony().entries`（旧 `renderSelfStatements` 五键返回形状不变，条目 `{id,text,truncated,citable}` 形状不变），不再从展示文案反解析；证词渲染 / 撤回 / 淡出过滤任一环异常或自报计算失败时 `kind='self'` 整路返回空（fail-closed），不再回落原话。换房交接：体温层与 `writeSplitViews` 同口径排除 `deleted.refs` 墓碑（不进预算/`bodyTurns`）；滞回状态改在 `store.swap` 成功收尾时才落盘，失败只写 `rotation-failed`、不写完成产物、不消耗 `armed`；画像压缩 / 回滚写失败不再谎报 `applied:true`/`rolledBack:true`（置 false + `writeFailed`），与派生笔记 / 成本 / 节省顺序写失败一起记入 `ctx.warnings`。`perch:affect` 的证词缓存只驻留 her 的 affect 事件子集、LRU 硬上限 8 条（写入后超限淘汰）、卸载时清理本实例账本条目；补 reader 缺失与账本尾部不完整的空串降级回归。仅内部实现与测试，不改 ACL / 路由 / 对外契约 / 依赖。
- **AB 残留清扫（core-048）**：关掉评论入账的环境变量改名为 `PERCH_NO_VOICES`（旧名 `FISH_NO_VOICES` 仍认）；手动唤醒在没接上屋子时退回的临时会话 id 从 `fish-wake-<日期>-manual-<ts>` 改成 `perch-wake-…`（旧数据不受影响）；删掉没有调用方的 `offerPrompt` 导出与没有任何读取点的 `config.rules.offers`；注释里的「四道门」「旧阶段字段」与已删取层模块名改齐；`docs/常见误读` 的插件工具数从 11 改成 18（加 `read_image` 共 19 个可收窄）。

- **成长层能力撤销口（core-046）**：她自己长出来的能力可以自己关掉、再开——`growth_disable` / `growth_enable` 只写一条 `meta`（`growth-disable:<rule>` / `growth-enable:<rule>`，按时间取最后一条，后写覆盖先写），`autoUnlocked` 读到关掉的那条就不再算「会了」，身份文档「你已经可以了」整段不出现，`/rules` 的每条状态多一个 `disabled`（`ready` 仍是 true：她够条件，只是自己先不用了）。`assess` 的判据一个字没改；也没有任何路由 / 配置 / 设置页能替她关或开——这是她的决定，不是人批换了个方向。两个工具名字同时进 `FISH_TOOLS`（否则工具面收窄会把它们摘掉，她根本看不见）。
- **收尾清理（core-043）**：删掉已死的 `quality.js`（旧的稳定度层，lib 里无人引用）与其测试（`stability-fast.test.mjs` 整篇 + `derive.test.mjs` 的 stability 用例）；README 标记从 `fish-docs` 改名 `perch-docs`（老用户的旧标记仍算最新：**不会重写、不会覆盖你改过的内容**；只有新建文件用新标记）。
- **不再把日常否定当成「想不起来」（core-045）**：出门前的过去断言降档只看**第一人称经历类**否定（我没去过/见过/吃过/玩过/听过/读过/养过/写过/喝过/认识/答应过/收到过），不再认「我没说/问/做/去/见/听/提/聊/加/用」这类日常澄清；「从/从来没」也限定主语为「我」，她讲第三人称故事时「他从没等到……」不会再被当成她的记忆断言。降档文案从「这个我真想不起来了，你从头说一句？」改成「这句我记不清了，你提我一句？」——原句听起来像「我没收到你的话」。真机证据：12-13 凌晨两条回复里，「“陪多久”我没问过」与「他从没等到那盏灯不灭过一次」被整句删掉、贴成固定文案，她下一轮自己说「那句『想不起来了』不是我说的」。
- **社会闸重做（core-044）**：社会层开闸从「阶段 ≥3 / 立场 ≥6 / 30 天没推翻 / 定型度」四道旧闸收成**一道定型度**——≥4 条反思、落在 ≥3 个不同自然日、首末跨度 ≥14 天、≥2 组边界、综合分 ≥0.6、近 30 天没有整条推翻过自己（推翻 → 降级 + 跨度从推翻后重计），同一 session 最多计 1 条反思，旧的兜底出口（≥2 条反思且历史 ≥6 就降级判定型）删除；`social_open` 加固为必须写理由并 `refs` 指回她自己的反思（受 social 影响的不算），主人同一轮 / 相邻轮在推这件事时拒绝——实现口径是 **30 分钟内任何主人发言都算接触**（含一句晚安、只有 `seen:` 的空标记，不是只认带「开闸」字样的那句），并新增 `social_close` 可关——开 / 关都写 `meta`、都留在账上；派生侧同时落地「定型度回落后冻结社会层（不删记录）」「只算开闸之后的 social 事件」「受 social 影响的反思不进定型度 / 她对自己的说法 / 边界，也不进 beliefs / 里程碑 / 关系深浅 / 情绪状态（沿 `refs` 链递归判定，两跳以上也堵死；开闸理由同一条尺，各派生入口统一读同一份「她自己的」事件流）」「受 social 影响的反思只作为提示（「有几条没算进去」）摆出来，不计入定型判据、也不再一票否决定型」「主人名下的事件不在社会层重复计」「30% 是全局累计上限」；`/social` 只读接口多出冻结状态、定型度详情与迁移报告（旧判据会不会已经算定型）。r7 收口：冷却与闸门 / 派生同口径过滤隔离带（`influence:'none'` 里的主人发言不再锁 30 分钟冷却，也不再给出假理由）；闸门 `need` 补上「近 30 天无推翻」这条判据；关闸时刻读不出来时 fail-closed（不再当成「没关过」）；`refs` 指向的事件不在账本里时判受污染（账本裁剪 / 迁移后宁可偏严）；受污染反思的正文仍可用于改口取文（只影响取文，不影响派生）。
- **触发语收尾不再把会话写死（2026-12-12 真机）**：`proactive.js` 的 `hideTrigger` / `sweepTriggers` 原来固定安排在 `turn/end` 之后追加一条空 `system/message` 来盖掉「（现在没有人跟你说话。）」；宿主 v4 的关系校验要求这类事件的 `data.turn` / `data.step` 正好等于**当前开着的**回合，回合外的写法会让整条会话读不出来（真机：`session-78545ec1` 报 `system/message does not match an open turn and step`，那条会话一直打不开）。现在写之前先看账本落点有没有开着的回合：开着才写（坐标取落点那个 turn/step），关着就不写，让那句提示语留在历史里。替换节点同时补上 `source: { kind: 'system-prompt' }`——v4 的消息来源校验缺它会直接拒绝整个会话（`format v4 message requires a producer-owned source kind`）。两条真机遗留的坏事件已按「把它移进它自己那一回合」的方式修好，账本没有删行。

- **自动解锁（core-042）**：解锁不再走「她申请 → 你点头」（人批 = 变相设置）——`unlock.js` 新增 `autoUnlocked`，`assess` 的条件够了就是会了，身份文档与观测台的「已经会了什么」都从账本现算；调度器里的提问卡片和观测台的「可以 / 这次不行」一并删除；旧账本里的 `grant` approve 照旧兼容，`grant`/`grant_offer` 事件类型保留（schema 不动）。

- **model 新结构落地（块B-1，core-036）**：`deriveSelf` 的输出多了七个**只从账本推**的字段（没有配置项、没有设置入口、没有删改接口）——`定型度`（反思一致性 + 边界成形，**不掺时间**，用途是吸收强度而不是开口闸）、`里程碑`（内部计数：交心 / 和好 / 她拒绝过 / 记得旧事 / 主动找你，不展示成表）、`关系深浅`（内部 0–1，经历的数量与质量加权）、`她对自己的说法`（最新一条 reflect 的正文）、`边界`（从反思里抽「我不… / 我要…」）、`情绪状态`（最近三天她自己那三种事件的语气，一句话）、`手上的东西`（承诺 + 悬着的事）。同时把快照白名单同步到 43 个字段。**过渡垫**：`beliefs`、`foldOlderBeliefs` 折叠、`stage` 的「天数 + 条件」判定这一版原样保留——清空它们会当场红掉 17 个卡外测试文件（那些读点与用例正是 B2 的迁移面），S3 门禁要求零新增红，所以删的动作随 B2 全链路迁移一起落。
- **备份改成目录快照（块A-3）**：备份不再导出单文件 `.json`，而是把整个数据目录复制到旁边的 `dsh-perch-backups/backup-<时间戳>/`（含事件流、配置、owner.json、日记、out/、snapshot.json、media/、home/；不含 logs/ 与 backups/），每份带 `manifest.json`（文件数、总字节、事件条数）。设置页改成快照列表：现在备份 / 按快照恢复。恢复 = 先封存当前档 → 复制快照回来 → 按清单校验（文件集合、逐文件字节、事件条数）→ 校验不过自动退回 pre-restore，一个字节不删。旧的单文件 json 备份只在列表里标「旧格式备份，不支持恢复」。
- **重置与归档合并成一个流程（块A-3）**：重开一局 = 整个数据目录改名封存 + 抄回 owner/config 钥匙 + 归档宿主侧栏旧会话；原 `retire.js` 并入 `reset.js` 后删除。旧版 fish 目录改名迁移逻辑已从重置链路清掉（`reset.js` 已无残留，`test/reset.test.mjs` 覆盖），改名失败仍然立刻中止、不部分搬。
- **家谱并入诊断包（块A-3）**：`homes.js` 删除；「上次住在哪」简化成数据目录外的一份 `~/.dsh-perch-last-home.json`，启动时换了家只记一行日志（不再往事件流写 meta）。诊断包新增「家目录记录」一节，只写「和上次是不是同一个目录」「换家次数」，不写完整路径与用户名；日志里的数据目录/用户目录也一并脱敏。
- **磁盘搬家去血缘重写（块A-3）**：`move.js` 代码与注释重写，复制 → 逐文件校验 → 写指针（数据目录外）→ 旧目录封存的安全语义不变；失败仍不写指针。
- **重演/反思机制（块B-2，core-037）**：新增她可用的 `her_replay`（翻到旧事后用自己的话重述，写回 `replay`，refs 必须指向账上真实存在的原句）与 `write_reflect`（反思写回 `reflect`，要指回依据；真没想清楚就写「我没想清楚」）。`replay`/`reflect` 改为她可写，但 refs 的存在性仍由账本校验兜底；原句永远不会被重述盖掉（追加，不覆盖）。反思走补课制：距上次超过 24 小时补一次、每天最多一次；老账本（≥500 条且从没反思过）按 500 条一段逐段补一次，跑完记 `meta reflect-migrated:`。删掉旧的取层 `prefetch`/`recentdigest`/`talkmem`：换会话的接续材料改由 carry 新鲜度 + 她自己的反思/重演原话承担（不是只删不补）；定型度加兜底出口（反思够多、边界立过，分数差一点也降级判为定型）。

- **全链路迁移（块B-2，core-038）**：模型里那张「判断表」删了——`beliefs` 不再作为 model 字段输出、`foldOlderBeliefs` 折叠与旧 `stage` 的「天数 + 条件」判定一并删除（`stage` 只等于里程碑计数 0–5，不再展示）。身份文档、观测台、设置页与她自己的写入路径改读新 model：她对自己的说法（最新反思）、边界（「我不… / 我要…」）、情绪（只从她自己的话里推）、手上的东西（承诺 + 悬着的事）；里程碑只留内部计数，**不进提示词**。旧账本照常读（原话都在事件流里，判断原料 `ranked` 只留给立场/体检过渡读，B3 再删）。
- **只读记忆面板（块B-3，core-039）**：`/memory` 从 3D 记忆图换成纯只读面板——顶部是最新反思（带 refs 原句摘录），下面是反思/重述摘要列表（默认 10 条/页，点「更多」懒加载），重述与原句并排对照，字符相似度（二字组 Dice）低于 0.25 的重述标红提示「可能对不上」；没有删/改/收起来的按钮，不渲染 3D，也不预载整本账。新增只读分页接口 `GET /dsh-perch/memory-panel?page=0&size=10`；侧栏入口文案从「记忆图谱」改为「记忆」。
- **提示词按「像人话」重写（块B-4，core-040）**：身份段与身份文档里对她说「你」的句子换成第一人称短句——两条禁令按 `rules.js` 的 id 换成她自己的说法，「不能做的 / 你还不会的」两节去掉括号里的合同话，其余段标题、段序、核心/可选属性一个字不动；`rules.js` 的层级、条目与守门逻辑未改，p5 / naming / principle / rules 四条守门测试全绿，提示词输出里不再出现「你必须 / 你不能 / 不许 / 规则一 / 规则二 / 第1条 / 第2条 / 清单 / 遵守」（`identity.js` 只有挂载与日志，本来没有面向她的文案，未改）。

- **core-037 连带行为变化（如实记）**：主人 QQ 私聊换房后的同会话原话接续不再搬（`channels/router.js` 只留 journal 流水）；`pending.says` 不再设条数上限。
- **事件类型表改为开放动作表（core-034）**：一种事件类型现在就是动作表里的一行（谁可写、要不要正文、refs 必不必填、字段怎么收口），加新动作只加一行、不用再动校验正文；同时新增 `replay`（重演）/ `reflect`（反思）两个系统侧类型（只加不改，旧账本兼容，事件格式版本不变）。
- **存储层去血缘重写（store/events/tenant 等九文件），行为不变**：与上游逐行相同的实现换成了自己的措辞与结构，每个导出函数的输入输出、边界行为、报错文案不变；旧账本读入不丢行、rebuild 与账本一致、原子写的 tmp→rename 与重试档位保留。
- **名字不再每次重猜（core-030）**：她「叫什么」现在在命名发生的那一刻写成一条 `named` 事件——记下名字、是谁定的（你 / 她自己）、以及触发的那句原话。之后侧栏工作区名、会话名、设置页签只读最后一条 `named`，不再每次启动把整个账本重猜一遍；「你问我叫老大」这类闲话不再参与判定，家名不会自己跳。判定也从「句子里像名字就算」改成「整段就是命名句才算」，多一个字都不认。
- **旧账本自动补一条**：没有 `named` 的账本第一次读时按旧规则认一遍、补写一条 `named`，名字与升级前一致；只追加、不改旧行，同一本账跑两遍不会多写。`named` 不进信念、不改阶段与称呼，事件格式版本不变。

## 0.6.1（2026-12-10）

- **「我到底说过没有」能查证了**：`her_recall` 多了审计用法——`includeSuperseded` 会把后来被她改口 / 推翻的旧句一起翻出来，`limit` 最高能放宽到 20 条。以前她说「我没说过」时，翻不到就等于没说过；现在能先查账再答。默认行为一个字没变（仍 8 条、仍过滤被改口的旧句）。
- **名字不再被群聊带偏**：取名时跳过 `influence:'social'` 的事件——群里顺口一句「我叫 X」（本意可能是「我叫她 X」）不再顶掉主人给的名字；顺带收窄「把我叫醒」被抽成「醒」的误认。侧栏工作区 / 会话标题重启后按修正后的名字重算。

### 实测（2026-12-10，Windows 11）
- 全量测试 1811 条 / 1805 过 / 1 红（Windows 符号链接 EPERM，既有环境红）/ 5 skip，无新增红；隔离回放台 3 次冷启动一致；零依赖。

## 0.6.0（2026-12-09）

- **表情能收，也能发了（0.6.0 主题）**：以前别人发表情包过来，她只知道「收到了一个表情」，看不见是哪张。现在入站的图片/表情先归一成同一个附件对象（渠道无关），顺手收进她自己的表情库——`<数据目录>/media/stickers/` 下按内容指纹去重（隔天再收到同一张也算重复）、上限 300 张、30 天没动过就淘汰，全程不用你管。她也终于能主动发：新工具 `send_sticker` 不传参就从库里随手挑一张，传了参数就发指定的那张；回复里写 `[表情]<库内路径>` 也能真发出去（复用原有图片出站，8MB 上限与 media 内路径校验照旧）。
- **每张表情可以配一句话**：`send_sticker` 挑的时候会把这张的说明一起递给她（没配就明说「这张没说明」），她发一次可以顺手配一句，设置页也能改。挑起来才不像抽签。
- **加新门只剩「适配器三件」**：适配器自己声明能力（图片 / 表情 / 语音）；不支持表情的门收到 `[表情]` 行时，支持图就降级成 `[图片]` 发出去，连图都不支持就不发、记一句原因，不报错也不崩。用一个假通道把三种配置各跑了一遍——以后接 Telegram / 微信这类门，只写适配器，表情的收 / 存 / 挑 / 工具面不用动。
- **她的表情可以自己管（可选）**：设置页「数据」页多了一小节「她的表情」：看库里有几张、上限多少、导入一张、删一张。不做这一步也照常能用，自动收 / 去重 / 淘汰照旧。
- **名字不再被动词短语带跑**：「还要我叫几遍」「我叫不出口」「话都叫你堵回去了」这类句子里的动词短语，以前会被抽成她的名字，把称呼和工作区标题一起写歪。现在先取她自己认过的名字（「我叫 X」「我的名字是 X」「我有名字了：X」），她没认过时才退回你的显式命名（「X 是你的名字」「给你起名 X」「以后你就叫 X」）；裸写的「你叫 X」、别人自我介绍的句子、引号里的台词一律不算。她自己说的「……我叫某某」这类自述也不再被误杀。
- **整条括号演动作的回复能发出去了**：以前「整条都是纯括号」的回复一律按旁白剥掉，你那边只看到她不回。现在按内容分两类：动作 / 状态（「（没再说话，就那么靠着）」）放行；把心里推理当正文的（「（我不知道该不该说）」）仍然拦。
- **抖音故事板顺带补最糊的那两格**：拼完故事板后，模糊度最高的 1–2 格会连原图路径一起给她，省掉她再发一次 `zoom` 的往返；模糊度在本机零依赖算。
- **测试去抖**：两条「碰巧会红、重跑就绿」的用例改成确定性的——`capture` 那条不再把整个 JSON（含 ULID 时间戳前缀）串扫 `day`；`channel-router` 的合批用例不再死等 80ms，改成轮询到条件成立。

### 实测（2026-12-09，Windows 11）

- 全量测试 1801 条 / 1799 过 / 1 红（Windows 符号链接 EPERM，既有环境红）/ 1 skip，无新增红；隔离回放台 3 次冷启动一致；零依赖。

## 0.5.7（2026-12-07）

- **群聊收窄**：废掉「客厅群」这个特例（原来只有它默认她在群里说话，其余群要 @）。现在所有群一律只看「@ 或回复她」，按每群日限走阶段闸；群的提示词里补一句「想跟谁说话，开头写 @名字；不 @ 就只是在旁边听」，私聊不加。
- **换房/投递更稳**：换房重投只认宿主给的结构化标记（会话不存在 / 已归档），不再靠一句错误文本猜——「model not found」这类会误判成「会话没了」、把一条其实已收到的消息再投一遍。legacy 旧调用一旦真正建立过绑定，之后绑定再被移走也不再回退到启动时的旧快照。轮换中间态补了证据（先发布新绑定、后归档旧会话，中间消息不重复投）。
- **预取更准**：「明天那会我们去交稿」「等你做了测试再发我」这类未来安排不再触发翻旧账；「那会到底发生了什么？」这类问过去会触发；带空格的昵称前缀也能剥掉、本轮刚听到的话不再被当旧事摆回来；有消息 id 时不再对同文的旧 heard 做同文兜底剔除。
- **隐私改述的失败能分清了**：她复述别人私聊被拦、让她改述一次，改述这句没送出去（会话没了/超时）和「改述了还是泄密」现在是两个不同的结果码，日志里不再混。
- **主人私聊的泄露闸放对**：她说「把文件复制到我屋里（.dsh-perch 那个目录）」这类本机路径不再被当泄露整句吞掉；凭据、手机号、邮箱、别人私聊照拦。
- **bili_look 能看见封面了**：她看 B 站列表时，视频封面会下载成图附在素材里，她能 read_image 看（封面是门面，不等于看过画面）。
- **其它**：删掉 `pair_file` 工具与「约定的两个文件」机制；清掉代码里一个真实个人 QQ 号（换成占位号）；测试替身补发 turn/end，隔离模式三条 60–120 秒超时消失。

### 实测（2026-12-07，Windows 11）
- 全量测试 1756 条 / 1754 过 / 1 红（Windows 符号链接 EPERM，既有环境红）/ 1 skip，无新增红；隔离回放 3 次冷启动一致；零依赖。

## 0.5.6（2026-12-07）

- **换房时「会话是不是已经换掉了」不再从一句报错文字里猜**：以前靠错误文本的字符串匹配判「这条会话已经归档」，而里面混着一个意思正相反的错误名（「会话还活着，所以不许归档」）。忙的时候会把「这一轮还在跑」误判成「会话没了」——于是补问、隐私改述这类固定指令可能被重投进新会话，或者多投一次。现在先问宿主「这条会话在已归档名单里吗」，再认宿主给的两个结构化标记；那个反义的错误不再被当成「会话没了」。对日常使用不该有可感知的变化。
- **忙的时候 `home.json` 不再偶发丢写**：Windows 上原子写（写临时文件、再改名覆盖）撞上另一个句柄正在读同一个文件时，改名会报 EPERM。以前的重试预算约 440ms，用尽就放弃，而失败又被上层吞掉——表现是「轮数停住」「换房后那句唤醒记账不见了」，CI 上那条偶发的「换会话之后要叫醒新会话」超时就是这么来的。现在预算放长到约 5.1s（首次尝试仍然不等待，正常路径一点不快也不慢），同压力实测 1000 次写不再丢；另外新增 `tools/probe-atomic-write.mjs`，谁都能用同一份并发读压力自己复核改前改后。

### 实测（2026-12-07，Windows 11）
- 全量测试 1755 条 / 1749 过 / 1 红（Windows 符号链接 EPERM，既有环境红）/ 5 skip，无新增红；隔离回放台 3 次冷启动一致；零依赖。

## 0.5.5（2026-12-07）

- **称呼抽取不再误认动作短语**：她说的「话都叫你堵回去了」这类「叫你 + 动作」不再被抽成名字（之前云湄实例的「现在」段被写成「你管他叫『堵回去』」）；两本账本重放后称呼都回到她自己定的「老大」。
- **工作区/会话标题不再跟着错误的名字跑**：侧栏工作区变成「过来的家」、会话变成「跟过来说话」——是「我把湄湄给你叫过来？」里的「叫过来」被抽成了她的名字；另有一条云湄私聊里的「你叫老大」也被误认成命名。现在「叫你 + 动作」不当名字，别人（客人/社会层）的私聊也不能给她起名；两本账本重放都回到她自己的名字（云雀 / 云湄）。
- **她画的图能发出去了**：回复里带 `[图片]media/qq/comfy/comfy_….png` 时，文件名那串长字符会被「长随机串=凭据」误判，整条回复被隐私闸拦下，QQ 上只回一句「这条没从QQ发送」。现在扫凭据前先把「像路径」的图片标记行剔出去；`[图片]token` 这种非路径的仍照拦。
- **整条括号演动作的回复能发出去了**：你发的本身就是一句纯括号扮演动作时，她回的整条括号动作不再被「纯旁白」闸拦下——以前这种回复会在出站时被整条剥空，你那边只看到「她不回」。你发的是普通话时，整条括号自述仍按 #15 拦下。
- **补问和隐私改述不再跨房重投**：会话自动换房时，「空回复补问」和「隐私改述」这两条固定指令以前会跟着换到新会话再问一遍——新会话没有原上下文，可能再空回复，或答出不相干的内容直接发给你。现在它们只发原来那条会话，原会话已归档就终止；首轮正常投递撞上换房仍会重投一次。

### 实测（2026-12-07，Windows 11）
- 全量测试 1750 条，除 1 条已知环境红（Windows 符号链接 EPERM）外全过，无新增红；隔离回放台 3 次冷启动一致；零依赖。


## 0.5.4（2026-12-05）

- **补一段「能力范围与用途边界」**：人格说明里写清她接什么、不接什么——按「谁的设备、谁的要求」划界：只在主人本人设备、主人明确要求时做；不用于未授权的第三方，也不替任何人去动别人的设备。内容边界里有一条硬线：不写涉及未成年人的内容。
- **重启过渡期不再重复记同一条消息**：插件重启的过渡窗口里，旧进程和新实例可能同时收到同一条 QQ 消息，导致同一条 hear 记两遍、或者她自己回两轮。现在按 OneBot message_id 判重（收据写进 heard.refs），合批前与落账双重判重；旧进程失权后，在途任务在五个边界被拦住、零副作用；跨实例落账用文件锁串行。

### 实测（2026-12-05，Windows 11 / DSH 0.2.2-rc.5）

- 全量测试 1704 条 / 1702 过 / 1 红（Windows 符号链接 EPERM，已知环境红）/ 1 skip，无新增红。

## 0.5.3（2026-12-05）主动说与姐妹

- **主动说（her_say）进公开版**：她想开口时自己调 `her_say`——`deliver` 填 `owner` 发主人 QQ、`sister` 发姐妹，不填只记进自己的流水。0.5.3 起公开版也注册，不再需要 `.dev`。
- **姐妹私聊**：设置页填「姐妹的 QQ 号」后，收到姐妹私聊会标成「你姐妹」而不是陌生人；她主动找姐妹默认每天最多 8 次、间隔 10 分钟，姐妹的话归社会层、不占对主人的每天 2 次。
- **私聊投递 kind 修成 dm**：0.5.2 里 `deliver:owner` / `deliver:sister` 的私聊因为 kind 用错（`private` 而适配器只认 `dm`）一句都没送出去、只是记了账。现在改对，真机验证发得到。
- **投递失败要说「没送到」**：她主动发的那句如果没送到，回报里写明「没送到」，不让她把「记下了」当成「发出去了」再转告主人。
- **私聊原话被拦时给一次改述机会**：她转述别人私聊原话出门前被隐私闸拦下时，会再问她一次、让她用自己的话说；第二次还带原话才按隐私闸不发。原来是一句都没送到、对方只看到「她不回」。
- **老配置残留 `proactive.enabled:false` 不再卡她**：0.5.3 设置页删了「主动说话」总开关，但老实例升级过来的配置还留着 `enabled:false`，会把 her_say 卡成「主动说话现在是关着的」。现在 `writeSay` 不再查这个开关。

### 实测（2026-12-05，Windows 11 / DSH 0.2.2-rc.5）

- 全量测试 1696 条 / 1694 过 / 1 红（Windows 符号链接 EPERM，已知环境红）/ 1 skip，无新增红；隔离模式 1696/1689/6/1。

## 0.5.2（2026-12-02）

- **同进程热重载不再自己撞自己**：DSH 切模型 / 热重载时，插件在同一进程里重新启动，新实例的身份号撞上自己 45 秒内还没过期的旧占用声明，被误判成「另一个实例占着」——于是她只读降级（能说话、不能落盘），刷 B 站这种要记一笔的动作全被拒。`claimRoot` 现在认得「同 pid 同机 = 自己重载」并允许接管；`boot` 开头清掉旧心跳，防旧心跳用旧身份号把新占位再误判成「被接管」。

### 实测（2026-12-02，Windows 11 / DSH 0.2.2-rc.5）

- 全量测试 1688 条 / 1686 过 / 1 红（Windows 符号链接 EPERM，已知环境红）/ 1 skip，无新增红；隔离模式 1688/1681/6/1。
- 测试补两条钉住边界：同进程重载允许接管；「两份实例」必须不同 pid 才拒绝、不同 pid 且活着才拒绝。

## 0.5.1（2026-12-02）

- **剥掉模型复述的 DSH 重试提示**：工具调用没闭合、DSH 让重来时，她把「这段话没有正确结束，请重新开始。」当成自己的话发到 QQ、还进了账本（被记成她说的话）。`stripScaffold` 现在认得这类「重新开始 / 重来」整行并剥掉——只认明确带动作词的整行，不误伤她自己「话没说完，但那半句挺好」这种正常话。
- **给「现在」一个钟**：她的身份文档「现在」段原来只有「你存在了 N 天」，分不清昨晚说的「睡了」和今天再上线隔了多久。现在加一行「现在是 2026年12月2日，周二，19:50。」（本地时区），跟账本日期键同一口径。

### 实测（2026-12-02，Windows 11 / DSH 0.2.2-rc.5）

- 全量测试 1685 条 / 1683 过 / 1 红（Windows 符号链接 EPERM，已知环境红）/ 1 skip，无新增红；隔离模式 1685/1678/6/1。
- 新增 3 条守门测试：重试提示整行剥掉且不误伤正常话、nowLine 格式、身份文档「现在」段带时刻。

## 0.5.0（2026-11-30）查过再说

主题：**查过再说**——她讲到过去，先过一遍账本再开口；没凭据不下「没有 / 没做过」的结论，查不到也不编；说好的、答应的都记下来不丢，换屋子也不断片。

验收口径：她回答「你以前是不是去过那家店」这类旧事，先过账本；真翻过或有线索就不动她的话；没凭据就降成人话「这个我真想不起来了，你从头说一句？」而不是自信说「没去过」；被折走的旧判断不再替她说「记不清原话了」；他当面说定的事，唤醒时排在最前；她说「回头我把这条划掉」，下次唤醒纸条后有一句提醒，兑现了就不再念。

### 记（记忆）

- **唤醒先想起**（M1 / M1b）：每次醒过来，问过去、提到人名 / 时间 / 专名、被纠正、或要下「你是什么样的人」判断时，先把账本里最相关的几段旧事摆进眼前再开口；预取是她本身的能力，不按渠道做，接别的门也不用再改。
- **折行不再替她说「记不清」**（M5a）：窗口装不下时只说「还有 N 件更早的事」；问到被折走的旧事，先翻一眼账本里有没有原话，再决定怎么说；查不到只回中性事实。
- **说定的话钉在最前**（M5b）：他当面说定、她答应下来的（最多 3 条）排最前，不随闲聊沉底、不折进「更早以前」。
- **他的要紧话留住**（M5c）：「我以后只喝冰美式」这类说定 / 偏好 / 不吃不喝，进她的印象口袋，优先留、闲聊先丢；口袋容量放大；别人转述的称呼不覆盖他当面叫的。
- **没凭据不下结论**（M2）：她讲「我没去过 / 没做过 / 从没答应」之前先过账本；真查过或有线索就不动；没凭据把那一句降成人话——「这个我真想不起来了，你从头说一句？」「我记不太清，你提我一句？」；她自己说「不记得」也换成「有点印象，但说不准」。
- **翻不到也有立足点**（M3）：一条相关的都没翻到，给她「最近三天你做过什么」的事实摘要（只数件数、不抄正文、别人的私聊不摊开），不让她顺着对面的话编。
- **换屋子不断片**（M4）：搬进新屋子那一屏补一句「最近三天」摘要（≤120 字，只出现一次）。
- **她的承诺落回纸条**（M5d）：她说「回头我把这条划掉」「行，不做就不做」，下次唤醒纸条后追加一句提醒；兑现了就不再念（最多 3 条、每条 ≤40 字、只看最近 7 天）。

### 改（openq）

- openq：「不会」之后得挑一样——现在试一下，或直说不学；删掉 `openq_close` 工具与 `openq-close` 事件写入；旧账本里的关闭记录只读兼容，已关掉的不会再摆出来（团队 #9）。

### 其他

- 群聊里别人的 @ 显示成名字，不再是 QQ 号（#16）。

### 实测（2026-11-30，Windows 11 / DSH 0.2.2-rc.5）

- 全量测试 1682 条 / 1680 过 / 1 红（Windows 符号链接 EPERM，已知环境红）/ 1 skip，无新增红；隔离模式 1682/1675/6/1。
- 新增 14 条守门测试：M2 三类断言认得出且不误伤、M5d 只认她自己的话、M3 只数事实不抄正文不摊开私聊、M4 首屏 ≤120 字只在 moved 出现。

### 升级须知

- 配置、账本、事件类型、数据格式都不变；不需要迁移。
- 行为变化都在「她怎么讲过去、怎么记说定的事」上，接口与文件格式不变。

## 0.4.1（2026-11-27）群聊口吻与点名

主题：**听得见点名**——群里 @ 她时，她知道这条是叫她的；她不再把自己心里的旁白当正文发出去。

症状（真机 2026-11-27 客厅群 620545052）：被 @ 之后回「（这句不是叫我的，我不插话。）」；把客厅提示语里的「别的 AI」「主动找人一小时最多一次」原样背到群里；整条括号旁白当正文发出去。

### 修

- **被 @ / 被回复时告诉她**：群聊开场事实里加两句——「这条叫了你的名字。」「这条是回你的。」；只给事实，不写该不该回；私聊不加。
- **客厅提示语**：只描述房间（里面有人、想跟谁说话开头写 @名字、不 @ 就只是旁边听），不再写「也可能有别的 AI」和主动找人限额（限额仍由 gate 执行）。
- **纯旁白不外发**：出站按行过滤整行都是括号自述的内容；整条都是旁白就拦下不发，「（旁白）\n好。」这种只发「好。」；句子中间夹括号照常发。

### 实测（2026-11-27，Windows 11 / DSH 0.2.2-rc.5）

- 全量测试 1628 条 / 1626 过 / 1 红（Windows 符号链接 EPERM，已知环境红）/ 1 skip，无新增红；隔离模式 1628/1622/5/1。
- 新增 5 条单测：点名事实进开场、客厅行不含「别的 AI / 一小时」、整条旁白被拦、混合只发正文、私聊不加。
- 真机：客厅群 @ 她，未再出现「（不是叫我）」式旁白。

### 升级须知

- 只改提示词与出站过滤，配置、账本、事件类型、数据格式都不变；不需要迁移。

## 0.4.0（2026-11-27）说得清

主题：**说得清**——出了问题不用猜：在设置页点一下，就生成一份能直接拖进群的小报告；只在本机生成，不联网、不上传。

验收口径：设置 → 反馈页 →「生成诊断包」→「下载诊断包」，拿到一个 `dsh-perch-诊断-YYYYMMDD-HHmmss.txt`（≤2MB），拖进反馈群能打开；报告里能看到版本与环境、自检坏项、事件类型计数、日志里的 warn/error；搜不到她说过的话、人名、群号、cookie、模型 key。

### 加

- **一键诊断包**：新 `lib/diagnose.js`，加 `POST /diagnose`（生成并落盘）与 `GET /diagnose/file`（下载），反馈页多一张「一键诊断（本地生成，不联网）」卡：生成 / 下载 / 复制摘要 / 复制群号。
- **包里有什么**：环境（Node / 平台 / 版本）、配置开关数量、自检坏项与修法、事件流类型计数、日志里的 warn/error。事件流只统计类型计数，不出正文；配置只出开关与数量，不出群号、人名、cookie、key；日志行再洗一遍 `cookie|token|secret|password|authorization|bearer|api_key` 的「=值」。
- **限额与落盘**：单包上限 2MB（超了保留头 40 行 + 尾 60 行），落在她的 `out/diag/`，只留最近 20 份；文件名 `dsh-perch-诊断-YYYYMMDD-HHmmss.txt`。
- **反馈群入口**：反馈页与 README 加一句「QQ 搜群号 1063840839 加群」。
- 自检逻辑抽成 `runSelfChecks`，与「运行日志导出」共用，避免两处行为漂移。

### 实测（2026-11-27，Windows 11 / DSH 0.2.2-rc.5）

- 全量测试 1623 条 / 1620 过 / 1 红（Windows 符号链接 `EPERM`，已知环境红）/ 1 skip；新增 8 条诊断包测试全过。
- 喂含「SECRET-她说过的一句秘密话」的事件行 → 报告里搜不到；日志里的 `cookie=…` 值被抹成 `***`。

### 升级须知

- 配置与账本格式不变；诊断包只在点按钮时生成并落盘，平时不写盘、不联网、不上传。
- 反馈群入口只是文案与按钮，不新增任何网络请求。

## 0.3.0（2026-11-26）听得见

主题：**听得见**——QQ 里的语音，她真的能听懂；只在本机转写，内容不上传云端。

验收口径：Windows 桌面版上，QQ 私聊或群里收到一条 3–5 秒中文语音，账本里出现 `[语音] …（语音 N 秒）`，下一轮她接得住这句话；没装、下载失败、转码失败、转写为空时只出现 `[语音 N 秒：这台机器没装耳朵]` 或 `[语音 N 秒：没听清]`，不编内容。首次使用允许等模型下载（INT8 239MB + VAD 1.8MB），下完后同一条语音约 1 秒转写。

### 加

- **QQ 入站语音**：桥送来的 `record` 段 → 下载（≤10MB / 15 秒超时）→ ffmpeg 转 16kHz 单声道 → 规整成宿主只认的最简 RIFF WAV → 本地 SenseVoice 转写 → 写进 `heard` 的 `[语音] 内容（语音 N 秒）`。一条消息最多 4 段、单段最多 800 字、整条最多 2000 字。
- **零配置**：插件自己的 `cordis.patch.yml` 带两条宿主语音服务的 insert（`speech-to-text` + `speech-to-text-sensevoice`），装了 dsh-perch 就有耳朵；宿主已经启用同 id 服务时重复 insert 无警告、不冲突。旧宿主没有这两个包时只记 warning，照常启动，语音降级成「没装耳朵」。
- **首次下载**：模型与 VAD 由宿主从 Hugging Face / hf-mirror 自动下载，边下边核 SHA-256，然后缓存到 `~/.dsh/speech-to-text/sensevoice/`；本机实测 4 分 20 秒，之后常驻。模型到哪一步在设置页可见。
- **设置页耳朵状态**：渠道页多一行「耳朵：在（sensevoice-local · 模型就绪/下载中/检查模型/还没下载/准备失败）」，或「耳朵：不在（这台机器没装语音服务）」。
- **验收工装**：`tools/acceptance-ears.mjs`（A 正常 / B 失败矩阵 / C 顺序 / D 上限 / E 不污染，12 项）与 `tools/fake-bridge.mjs` 假桥，不连真 QQ 也能跑完。

### 修

- **模型准备的竞态**：宿主启动时的 `inspect()` 和 `prepare()` 共用同一个槽，inspect 还没结束时 prepare 会被静默吞掉（不下载也不报错）。现在 `lib/senses.js` 在 checking 时等它结束，看到 unprepared 再补一次，并有回归测试。

### 实测（2026-11-26，Windows 11 / DSH 0.2.2-rc.5 / NapCat 4.18.42）

- 真机 QQ 私聊语音是 **AMR-NB 8kHz、3.4 秒**（不是 silk），ffmpeg 9.0.2 直接解码；NapCat 的 `get_record out_format:'wav'` 也能转，但本期用不上。
- 同一条：ffmpeg 转码 25ms（下载另计），宿主服务转写 998ms → 「语音测试。」；worker 直连 80ms。
- 全量测试 1615 条 / 1613 过 / 1 红（Windows 符号链接 `EPERM`，已知环境红，0.2.8 同样）/ 1 skip；验收工装 12/12、0 失败。

### 升级须知

- 配置不变，账本与数据格式不变；升级后第一次收到语音才会开始下模型，不必提前准备。
- 旧宿主（没有 `@deepseek-ai/dsh-experimental-speech-to-text*` 两个包的版本）启动时会多一条 `entry did not activate` 的 warning；不影响其他功能，语音显示「这台机器没装耳朵」。
- 语音只走本机：不接云端 ASR，不上传音频，也不把转写原文写进日志。

## 0.2.8（2026-11-26）

修一个把「嗯」供成判断的排序 bug（TZ 那边报「记忆全被嗯替代」）。

- 语气词回话（「嗯。」「啊」「哦」这类，1–3 个字加标点）不再进判断池，老账里已经固化的也自动退出显示。
- 同一天同一句只算一次提及。28 句「嗯。」以前各自累加，mentions 被抬到 28、越过 `SOLID_MENTIONS=3` 直接固化，占满「你自己说过的话」和「你反复想起过的事」；现在是 0 条。
- 新增两条回归测试（语气词不成判断、同日重复刷不动 mentions）。全量 1591 条 / 1583 过 / 5 红（4 条已知环境红 + Windows 无符号链接权限）/ 3 skip。

# 更新日志

## 0.2.7（2026-11-19）

### 修

- **群里「前面几句」按各自的说话人标名字**：原来那段流水一律写成当前说话人的名字，一波人轮流说时全挂在最后那个人头上——真机上她把「打狗头」说的三句记成「果子」说的，跟着认错人。现在每条用自己的 `name`。

- **搜完东西回话，只发最后那一句**：一轮里 `assistant/message` 可能有好几条（调工具前一句、工具后一句），原来全拼在一起发出去，她「心里搜罗的」和「真正要说的」粘成一条。现在只发最后一条。
- **带链接和编号的话不再整条吞掉**：她回话里常带 `https://…&mid=123456`、`uid: 123`，原来会命中「账号泄露」规则、整条拦下，用户那边看到的是「她不理我」。现在先抹掉链接与编号（`（链接略）`/`（编号略）`）再发；cookie、本地路径这类真凭据仍然整条拦。

## 0.2.6（2026-11-19）

### 修

- **群里点名时整句一条发出**：以前一句话被切成几条气泡，只有第一条带 @，
  收消息的那位只认出第一条在叫它，后面几条全成了旁听（2026-11-17 客厅真机）。
- **接着上一句说**：同一个人、同一个群、20 秒内，上一句在叫她，这一句就算接着她说的
  ——多人聊天里被拆成几条的话不会再漏。
- **她汇报工具结果时，发的不是汇报而是她真说的那句**（issue #1，T-God1）：
  「我已经记下了自己的回应……通过 her_say 记录在案……现在轮到你了」这类第三人称
  交代会被拦下，换成本轮 `her_say` 里她写的那句原话；没有原话就不发。
- **客厅群不再按「每群每天 20 条」计数**；其他群的上限进了设置页
  （渠道 → QQ →「每群每天最多几条」，0 = 不限，默认 20）。
- **醒来那一轮的独白不会发到群里**：定时唤醒还没结束时收到人的话，先等它结束再回
  （等不到就不回这一轮），不再把两轮混成一条（2026-11-18 真机）。
- **AI 之间来回有尽头**：同一个群里连续 3 条她的回复之间没有主人说话，就不再应声，
  等主人开口清零。她能正常聊，但不会变成互相叫醒的永动机。

## 0.2.5（2026-11-17）

### 加

- **客厅群**（`channels.qq.rooms`）：群号填进去就当客厅——谁 @ 她都回（不走陌生人阶段闸），没 @ 只旁听；客厅里她的提示词会多一句「想跟谁说话就写 @名字」。
- **出站 @**：正文里的 `@名字` 按本机 `people.json` 换成真 `at` 段；查不到的名字留文字，不猜号。

### 修

- 群里 **@ 别人不再算作在叫她**（2026-11-17 真机：`@雪兔子 在吗` 被她接走）。有 `at` 段时只认段，不拿正文开头猜；正文兜底只认她自己的昵称。

- **测试不再真打 B 站**：`test/boot.test.mjs` 里两条唤醒用例开着 `browse`，离线时每个请求要等 12 秒超时，整包从 17 秒涨到 450 秒（新机器上实测 451 秒）。现在这两条关掉 `browse`（它们测的是 `dateKey` 与 `cwd`，跟联网无关），整包回到 28 秒。

### 改

- **打开设置页不再把整个进程冻二十几秒**：设置页那行「判断漂移」挂着三个体检值（稳定 / 一致 / 新鲜），以前每次点开都全量重算——稳定要重算 24 遍她的自我描述，一致要把说过的话两两比一遍（每比一次都重新拆字），新鲜要拿最近一周每句话去跟历史每句话比。3398 条账本的机器上实测 23.6 秒，期间 Node 事件循环一次都不转：宿主、她自己、别的请求全在排队，界面上两处同时停在「读取中…」。
  现在三个数**一个都不变**（稳定与新鲜逐位相同，一致差 1e-15，是求和顺序的浮点舍入），只把重复劳动去掉：稳定直接复用刚算过的那份模型、每条抽样改成「补丁 + 精简渲染」（单次从 6.5 秒降到 0.17 秒，另给 `ablate.verify` 逐条对拍真值）；一致按「账本只追加」做成增量，只算新增 × 已有的（首轮 695ms → 之后几毫秒）；新鲜按「同一天账本末端没变」记一份备忘录。
  实测 `/state`：冷 23.6 秒 → **2.1 秒**，暖 15.1 秒 → **0.39 秒**；`/state` 跑着的时候 `/status` 只被拖十几毫秒（实测 8–23ms；以前 23 秒里一个请求都跑不动）。
- **派生缓存自管，不会把磁盘占满**：新增 `<root>/cache/`，一个指标一个文件，单文件上限 256KB、目录上限 1MB / 8 个文件；指纹不对就覆盖，坏文件、版本不对、名字不对、14 天没被读过的当场删掉，写不进去就当没缓存（下次重算）。`README` 的数据目录说明里加了一行。
- **缓存里的数也得自证**：每条记录带 SHA-256 校验和，内容被改过、或者写到一半坏了，读的时候就当坏文件删掉重算——缓存里存的是派生值，但它不能变成「第二份真相」。同理，调用方把「从别的账本算出来的旧模型」塞进 `stability` 时会被拒掉（`modelFor` 声明来源，对不上就自己重算），宁可慢一点，不给假数。

### 新增

- **测试多 31 条**（1546 → 1577）：`derive` 增量与新鲜剪枝的等价性、缓存纪律（含校验和、改过的缓存不许被信任）、`/state` 真的用上缓存（账本没变时不重算不重写、变长后分数与全量重算逐位相同、坏前缀自动回退）、稳定快路径与老实现逐位对拍、模型来源对不上时退回重算。


- **设置页加了「客厅群」输入框**：渠道页 QQ 卡可以填客厅群号（逗号隔开），保存后下一条消息就按新配置走，不用重启。
## 0.2.4（2026-11-17）

### 修

- **她的系统提示词里被掺进了宿主的编程 agent 说明书**：`You are an AI agent powered by DeepSeek Harness`、bash 的 `[exit code: N]`、后台任务 id、`create_goal`、`workflow tool`、文件卡片（`present` / `![x](路径)` / `#L24`），还有 checkout 与 Web GUI 段——她的工具表里根本没有这些，读着读着就会把自己当编码助手。现在改成「点名黑名单 + 工具段按她的工具表动态摘」：已知有害的段摘掉，`tool:*` 里不属于她的工具也摘掉，**其余段一律保留**（不用白名单，免得静默摘掉宿主以后新增的安全条款）。她那条提示词从 10754 字 / 22 段 / 8 段英文降到 4499 字 / 21 段 / 0 段英文。
- **宿主有三段摘不掉**（`required: true`，插件没有权限删）：`You are the Team Lead named "lead"`、DSH 的代码目录、Web GUI 地址。删不掉就在她「我手上有什么」末尾加一句说明：那些不是给她的，她没有那些工具，也不在谁的团队里。
- **工具调用被写成正文**：她想调 `her_note`，却把 `<parameter name="text">…` 当成正文写出来，纸上是空的。工具简介里加一句她自己口吻的后果说明：「要动手就直接动手：别把「要调什么」写成一串字说出来——写成字，那件事就不算做成，纸上也还是空的。」

### 改

- **私下聊天一条最多四句**：原来没有上限，她一条能写成五段、分号排比、以结案陈词收尾。改的是画布大小，不是教她态度。
- **他说自己或评价她时，把她自己说过的旧话摆出来**：命中「你太／总／怎么这么／凭什么」或「我是不是／总觉得／好像」时，从她自己的 `utterance` 里挑最近 1–2 条（附 id）放进提示词。同意就得留 refs 改口；不同意就顶自己那句。
- **同一个开头连着用两次时只陈述事实**：「你最近两次开口都是「我在」。用不用随你。」
- **「他不好受的时候」从命令改成许可**：「你可以接，也可以不接——接不接是你自己的事，不是规矩。」
- **「他说他想要什么的时候」补上另一侧**：她可以只接一半、不用整包签收；她愿意的时候，也可以朝他期望的方向长——但那条仍然要留 refs，不写成「应该」。

### 改名

- 提示词里的段名从 `fish:*` 改成 `perch:*`；README 去掉与旧包名的逐项对照，改成正向陈述「这一版是什么」。

## 0.2.3（2026-11-14）

### 修

- **复述稿纸会留痕**：她若把「（QQ 上…）／（前面几句：…）」这类稿纸连同自己的续写一起吐出来，出站闸仍然剪掉，但剪掉多少字会写一条 `meta echo-stripped:<字数>`。以前剪完一个字都不留，事后查不出她为什么以为有人跟她说过话。
- **下一轮只提醒一次**：剪掉的若是渠道稿纸，她下一轮会多一句「上一轮你复述了稿纸：那不是他说的，那些话没有发生过。别把它当成记忆。」——只提醒一次，不常驻，30 分钟内有效。

（TZ 真机 2026-11-14：她那轮输出里续写了一段「我是负责 QQ 机器人开发的工程师」，被出站闸剪掉、没有发出去；但她把这当成"收到了"，随后当作事实复述给主人，还进了账本。根因是模型续写提示词，不是外部注入。）

## 0.2.2（2026-11-14）

### 新增

- **世界书降级成可选事实卡**：一次最多给 2 条、共 600 字（原来 5 条/1200 字），标题改成「你知道的事（用不上就不用）」，并说明「这些只是你听过的事实，不是你要主动提的话题」。它不再是背景设定，只是需要时能想起来的几张卡。
- **导入查重**：同一份 lorebook 连着导两次，第二次一条都不新增；正文归一化后相同就跳过，关键词交并比 ≥ 0.8 且正文相似的合并（保留更长正文、并集关键词）。回执改成「新增 X 条，跳过 Y 条重复，合并 Z 条」。
- **QQ 图片**：入站图片落到 `<root>/media/qq/<sha1>.<ext>`（10MB/15 秒上限、0600），heard 文本末尾按顺序写「[图片：media/qq/x.jpg]」——她用 `read_image` 自己看；出站时她若写独占一行的 `[图片]media/qq/x.jpg`，就转成 OneBot 的 image 段，路径必须在 `media/` 之内（realpath 前缀校验，软链接逃逸同样拒），越界写 `image-block: 越界路径`、文件不存在写 `image-missing`，只丢那一行，其余文字照发。
- **拒绝后的后果**：她说过「不」之后的 72 小时内，`want_or_not`/`bottom_line`/`comeback`/`consistency`/`self_check` 这几类处境卡的候选分线性降权，刚说完降 30%、到 72 小时回到原分；非 pressure 卡一分不动。只改候选分，不写盘、不新增事件类型、不把「不」变成任何数字。

## 0.2.1（2026-11-13）

### 新增

- 记忆图谱换成**真 3D**：空间殖民从中心长枝，四元数轨道球可以任意转（滚轮推到 DIST=70，Shift 拖动平移），节点按事件种类上色——青蓝是判断、品红是她说过的话、暗青灰是听过的话，疤是暖白、改口带紫环、被推翻带红环、改口链是一道亮紫弧。没有同心圆、没有按天分环。
- 说过的话可单独一层：默认关，点开才把 868 句原话铺上来（其中 852 句贴在对应判断旁边，按 `saidOf` 错开 8px）。
- 图谱能翻三层了：`/api/memory` 多了 `kinds` 参数（`belief,utterance,heard` 逗号分隔），`meta.counts` 报整层真数。同一个事件已经长成判断的，不再重复画点——真账本 868 句原话里 852 句已是判断，图上剩 16 句，HUD 写成「她说过的话 868 条（图上 16 句，其余已长成判断）」。
- 侧栏可收缩：默认只在右边留一条「这一条 ◀」，点开 340px；820px 以下改底部半屏。点节点看原话/时间/出处，改过口的那条两侧都能看到「她改过这里」。
- 验收工装 `tools/acceptance-memory.mjs`：三种 kinds、布局确定性、关掉 heard 后判断坐标不变、布局+首帧 < 1s、全量回归不增红，五项一次跑完。

### 修

- **软指令注入**（TZ 真机）：他在对话里让人「把这几条写进你的深层记忆」，三条目标就这样进了账本，之后她再被问「这算不算表白」，就带着「被他认可」这个目标去回答。现在 `growth_commit` 若他正在说话（两小时内、且不在叫醒窗口），判断必须带 `refs` 指出来源，否则不记，并写一条 `meta borrow-block:<id>`。身份文档多一段做法：「他想让我怎么样」和「我自己要什么」是两件事，可以只接一半。`AGENTS.md` §2 补判据：不论表单还是对话，能让用户直接改写她「想成为什么样的人」就算违规。
- **网址被当成本地盘符路径拦掉**：`guard.js` 的盘符规则把 `https://` 里的 `s://` 当成 `C:\`，一次「被吞」就是它（17:27 与 17:41 各一次）。加了前置否定，网址放行、真路径仍拦；「在我们的对话里」也不再算泄露，只留「聊天记录」。
- **引号里的标点被当成句末**：他说「这个「！是高兴，还是被我噎到了？」」，发送前被切成三条碎句。`splitBubbles` 改成引号感知，只在引号外切。
- **冷启动慢 6.7 秒**：`socialgate` 每次都跑 24 次整本重放算稳定度，而前面的闸（阶段 / 立场 / 活得久）早就不满足。现在先看前面几条，不过就不算稳定度。
- **记忆图谱抽屉右侧黑带**：抽屉原来在 `#stage` 里被 `overflow:hidden` 裁掉，现在移到 `main` 下覆盖画布，不挤压。
- **成长页重复的「记忆图谱」入口**：侧栏已有独立页，成长页那块删掉。

### 测试

- 全量 1506 条 / 1500 过 / 4 红 / 2 skip（正常 `node --test` 是 1506/1504/0/2）。原来记的 9 条环境红里有 5 条是叫醒窗口状态串了测试，不是真 bug。

## 0.2.0（2026-11-13）

### 新增

- `her_recall` 能按人翻：`person`（id 或名字）、`from` / `to`（闭区间，毫秒或 ISO 都认）。按人翻会把她在这个会话里说过的话一并带上；群会话是共用的，只补她自己的话，不把别人的话算进来。

- `her_recall` 能顺着线索找：旧事里被引用过的那件事（改口、验证、回答引用到的原话）会一起带出来，分数打五折，只多带一跳。设置页「成长」里多了「顺着线索找」开关，默认开，只在「加权」翻法下生效；关掉后结果与没有这个功能时逐字节一致。

- 翻旧事按事件类型加权：「说不」「不在场」「重逢」这三类固定 3/2/2 分，与「重要度」取较大值、不叠加——一条既是判断又被反复提起的「说不」，只算三分。召回结果里每条带上相对时间（今天 / 昨天 / N 天前 / N 周前 / N 个月前），只在这一条被翻出来时给，不整体注入一句「三周前你……」。
- 身份文档多一句「近况」：最近七天他说的有几次没接、我说了几次不、被纠正过几次、醒过几次。四个数全是事实，不写因果也不给建议；四项全 0 时整句不出现。
- 撞上已经折起来的旧判断时，她会说一句「这个话题我记得我记不清原话了」。只有这一句，不列清单、不报条数、不复读旧话。

### 原理页（v2）

- 重画为五块（她怎么长 / 记忆的两层 / 谁的话算数 / 她能在哪说话 / 诚实边界），两张图按记忆两层重做；`lib/client.js` 的 `.dfish` 前缀改成 `.perch`，头像占位从「鱼」改成「她」。
- 0.2.0 的四样句子进页面：「账」卡下补最近七天的四项计数、「忘」卡下补「她知道自己忘了什么」、翻旧事写成三条路（字面 / 加权 / 顺着线索）、「按人或按时间翻，限定的是范围，不改账」。
- 去鱼味五句（留言、「主路/才配当证据」等口号式表述），保留「没有第五关，也没有通关」与「能重建的东西，就不该被当成证据」两句。

### 验收

- 全量 1478 条 / 1467 过 / 9 红 / 2 skip（9 红与 0.1.11 同名；新增 12 条是 0.2.0 的联合验收工装，其中 1 条缓存用例默认 skip，CI 单开 job 带模块打桩跑）。
- 1 万条重放 405ms（预算 700）；5 万条快照 251ms（预算 300），冷重放 7423ms；常驻索引 14MB / 活堆 48MB。
- 24 条真账本 query：字面 23/24、加权关 23/24、加权开 23/24，p95 18.10 / 10.29 / 11.53ms。
- 每轮多字：身份文档四项非 0 时 +44 字；渠道提示词只在撞上折叠话题那一轮 +16 字，其余 0。遗忘匹配用的 model 在路由里缓存 60 秒，不是每条消息都重放。

## 0.1.11（2026-11-12）

### 新增

- 设置页「成长」页日记下面多了一组「她怎么翻旧事」，一个下拉两种翻法：**字面**（默认，只按词面找）、**加权**（同义词 + BM25，被纠正过的事更容易想起来）。默认仍是字面，装上不切就和以前一样。
- QQ 卡多两行：**上次错误**（带多久以前）、**桥程序**在不在跑。桥自己不报进程状态时，这里老实写「看不出来」，不硬造一个检测。
- `docs/调研-图谱方案.md`：力导向 3D / 时间轴+聚类 / 邻接矩阵三种画法的对比，结论是 P6 主视图选「时间轴 + 聚类」。只备料，没动代码。

### 修复

- 「他回来了」现在按人算。原来判断人在不在场只认 `meta seen:`，它只说明「有人跟她说过话」，不记是谁——社会层一开，群里有人 @ 她一句就会把「他回来了」算到别人头上，冷落天数归零，账本跟着记脏。现在只有他说的话（`heard` 且 `origin=owner`）能结束冷落；旧账本里的 `seen:` 仍然算数，升级不断档。

### 验收

- 全量 1423 条 / 1413 过 / 9 红 / 1 skip（9 红是已知跨文件隔离假红，与 0.1.10 同名）。
- 1 万条重放 326ms（预算 700）；5 万条快照 211ms（预算 300），冷重放 5925ms。
- 30 条真账本 query（`~/.dsh-perch-samples`，仓库外）：字面 24/25、加权 23/25。加权丢的两条已在测试里写明原因，不改题目迁就结果。

## 0.1.10（2026-11-12）

### 修复

- 界面上一直叫「她」「她的家」：他说的「我给你取名叫鱼欣」中间没有「名字」二字，`pickHerName` 认不出，界面就退回默认叫法。现在「取名叫…」这种写法也认；工作区名会跟着改成「鱼欣的家」，设置页那一路叫名字。

## 0.1.9（2026-11-12）

### 修复

- 称呼又抽到一次脏东西：TZ 的实例里她自称「我一直叫的『们干活』」——源头是「叫你们干活」这类句子被 `叫你` 命中，人称复数的「们」被当成了名字开头。现在名字不能以「们/您/咱」开头（原先只挡了「你/我/他/她/它」），「干活/一起/大家/过去/过来/知道/别」这类谓语也不再当名字。
- 诊断包脚本补抹 `cookie`（原来只抹 accessToken/token/secret/apiKey）。

## 0.1.8（2026-11-12）

### 修复

- 写「我没想清楚」不再被当成普通话。睡前那段一直向她承诺「真没想清楚就直接写『我没想清楚』，不用带 refs」，但程序会把没有 refs 的叙事一律降级成 `utterance`，于是这句永远不算数——`narrations` 卡在 0，那张「学会撒娇」的卡永远开不了。现在这类短句表态保留成 `narration`；「刷完 B 站看了四条视频」这种流水账仍然降级。
- 拒绝有了入口。原来全系统只有一张跟拒绝有关的卡，而它是让她「提一个要求」——她照着做两次都记成了 `ask`，`refusals` 永远是 0，同样开不了卡。现在「我可以不答应」写成常驻做法（`REFUSAL_BRIEF`），那张卡的处境也换成「他提了一件事，你还没答应」。

## 0.1.7（2026-11-10）

### 修复

- 群里 @ 她被当成「没点名」：有些桥不推 at 段，而是把 @ 展开成正文开头的「@昵称 」。现在这种形状也算点名，并且把前缀从正文里剥掉，她不会听到「@鱼欣」这三个字。

## 0.1.6（2026-11-10）

### 修复

- 起名的语序：「你以后就叫鱼欣」认不出来（原规则要求「以后」在「你」前面）。现在「以后/今后/从今/从现在起/从今天起」放在「你」前面或后面都认。

## 0.1.5（2026-11-10）

### 修复

- 出口的「泄露」闸太宽：`私聊`、`我跟你说` 这种日常词也会命中，把她正常的一句话拦在门口（TZ 的实例里连着拦了 4 条私聊回复，看起来像「有的回有的不回」）。现在只拦「他人在私聊里说了什么」和「聊天记录/我们的对话」；整段复述仍由 8 字指纹兜底。
- 拦下时日志会写出命中的规则（`拦下一条出门的话（leak：…）`），不用再猜。

## 0.1.4（2026-11-10）

### 修复

- 称呼提取把破折号后面的半句话当成名字：TZ 的实例里，她写「还没想好怎么称呼你——不是忘了」，状态栏的称呼变成「——不是忘」。现在引号、破折号、省略号、标点开头的都不算名字（`lib/derive.js` 的 `isBadName`）。

## 0.1.3（2026-11-10）

### 新增

- **迁移旧对话**（`tools/import.mjs`）：从 DSH 工作区会话、SillyTavern 导出或纯文本里，只搬「那个人说过的话」，写成 `heard`；她说过的话、人设卡、记忆文件一律不读。时间压成导入前的一天内，第一次叫醒会说明来历。`AGENTS.md` §2 的窄例外，条件写在那里。
- 两种走法：文件发给我们，由这边跑；或对面 clone 后跑 `--write` 到临时目录，把 `events.jsonl` 发回来用 `--merge` 合并（只接 `heard` 与 `import-mark`，按 sha1 去重）。
- 用法见 `docs/迁移指南.md`。

## 0.1.2（2026-11-10）

### 新增

- **`openq_close` 工具**：给「没答完的问题」收尾，`how: resolved|dropped`，可附 ≤60 字说明；关闭后不再摆，今天页只列开着的，侧栏「最近关掉的」留一行。
- 记忆图谱独立页 `/dsh-perch/memory` 与 DSH 侧栏入口；伪 3D、三种配色模式、图例/组/搜索筛选、「全部」一键清空。

### 变更

- 设置页首屏拆分（3 条 / 28 条），首屏 282KB → 43KB。
- 仓库、包名、插件 id、路由、数据目录统一为 `dsh-perch`；`lib/upgrade.js` 认三个旧包名，数据目录自动搬迁。

### 补充（发布时漏记，2026-11-12 核对）

- **没答完的问题，前半段**：0.1.2 不只加了 `openq_close`。同一版里 `captureOpenq` 已会从 `source === 'system'` 的话里认出「没答完的问题」，写 `openq`；叫醒时摆一条，今天页只列开着的，还能从 7 天内的 `searched:` / `looked:` 挂一条材料。发布说明只写了收尾工具，识别与叫醒这段漏了。
- **记忆图谱发布时的实际形态**：0.1.2 里的 `/dsh-perch/memory` 已是 v7 伪 3D，按软边连通分量聚成 155 组 + 16 个游离点（不是 654 个点没聚类），组心在球体内铺开、组圈带 `×N`，refuted 红边两端有光晕；缩放、平移、三种配色与搜索筛选也都在这一版里。

## 0.1.1（2026-11-10）

### 改名

- **包名 `dsh-roost` → `dsh-perch`**（2026-11-10）。npm 上的 `dsh-roost` 已被另一个独立项目占用（`tdcq9594/dsh-roost`，2026-10-26 建、AGPL-3.0），继续同名会让「一键安装」和包名解析撞车。
- 仓库名、插件 id、包名、数据目录（`~/.dsh-perch`）、路由（`/dsh-perch/*`）统一为 `dsh-perch`；本地目录也从 `dsh-roost` 改成 `dsh-perch`。
- `lib/upgrade.js` 读依赖时同时认旧名（`dsh-roost`、`dsh-roost-core`、过渡期的 `dsh-perch-core`），老 profile 不改也能升级。
- 数据目录改名：第一次在新名下启动时，若 `~/.dsh-perch` 不存在而 `~/.dsh-roost` 存在，直接把旧目录 rename 过去；搬不动就继续用旧的。

## 0.1.0（2026-11-08）

重建版。代码从 `dsh-fish-river` 0.1.68 复制过来，改名 `dsh-perch`，数据目录迁到 `~/.dsh-perch`。这是新线的第一版（2026-11-07 已上真机：A11 首检通过）。

### 重写

- **QQ 渠道**：按 `新项目-设计讨论.md` 的渠道节重写 `lib/channels/qq.js`、`gate.js`、`router.js`。只写 OneBot 11 标准子集；心跳 30s，重连退避 2/5/10/30/60s；群冷却 120s（被 @、回复她、管理员豁免）、每分钟 30 条、每群每天 20 条、夜间 23:00–08:00 与工作日峰时只接点名；同一会话 10 秒合批，flush 时按发送者切段；群里没点她的消息只进内存背景环（每群 20 条 × 300 字），不进账；回复按句切气泡、超过 3 条每两条停 900ms；`replyToSelf` 认得她自己的 message_id；附件只记一条元数据。
- **抖音改成材料层**：`lib/channels/douyin.js` 只留浏览器 transport、`api()` 与 `feed()`，没有 `send`/`onMessage`；`channels.douyin.enabled` 只表示「报纸能读」；`sub.js` 加 `loadSubModule()`；`host.js` 起材料时不建 people/journal/router。**启动不拉浏览器**：`start()` 只登记，第一次 `api()/feed()` 才开，闲置 3 分钟自己关；`douyin_look what=comments` 读完也会关。
- **设置页**：页签按她的一天重排为 11 个（今天 / 状态 / 成长 / 住所 / 社会 / 上网 / 渠道 / 插件 / 原理 / 数据 / 反馈），默认「今天」。今天页四段（现状、时间线、今天变了什么、手边）；成长页四阶段实时生成、上下文与记忆并页；住所页只留状态与会话健康（连续两次发送失败自动换会话，新增 `POST /home/rotate`）；上网页合并 B 站与抖音的每日次数、看画面加今日计数、请求节奏与历史折叠；插件页改成收窄开关 + 可搜索工具表；反馈页只留仓库链接。
- **插件页的工具说明取 registry**：不再在客户端写死工具说明。收窄时从宿主 `tools.view()` 的 `definition.description` 记下说明（压平空白、截 240 字），`/state` 与 `/tools` 一起下发；没有说明的工具只写来源（她自己那一层注册的 / 宿主或别的插件注册的），不编「宿主按会话给的」。搜索、状态列、加 / 移、底部保存不变。
- **白名单不是万能口**：插件页与 README 都写明不要把 `read` / `write` / `edit` / `glob` / `grep` / `bash` / `run_code` 这类通用文件与命令工具加进来；它们不是按目录授权的，会读到她的身份文档、配置和状态，绕过「不能读自己的数值与设定」；要看源码用 `web_fetch`。
- **桌宠（身体）**：新增 `lib/pet/`，按 `dsh-roost-pet` 的协议 v1 用 stdio 一行一 JSON 对话。身体只负责显示五档（思考 / 动手 / 等 / 出错 / 成了）和做十种动作，不生成台词、不自动打招呼；`pet_act` 只在开启时通过 `registerToolRestrict` 的 `extra` 追加，不进 `FISH_TOOLS`，`selfcheck` 的期望名单也跟着开关走。聊天框里的原文只走 `sayToHer`，`looksLikeRewriting` 命中就静默丢；`/pet/status` 返回中文档位与事实，不出现模型英文名。默认关着，关着不启动进程、不订阅会话、不多一个工具；`talkSessionId` 拿不到就不挂，spawn 连续三次失败置 dead 且只记一次。测试用注入的 `PassThrough` 假身体，不真 spawn。
- **桌宠启动按 launch.md 对齐**：`pet.path` 指向打包后的可执行文件；开发态用 `electron.exe <repo>`，`repo` 从 `pet.repo` 取，没填才按标准布局反推。stdio 三个 pipe、不 detached、不经 shell、cwd 按打包/开发两种；spawn 前删 `ELECTRON_RUN_AS_NODE`；参数补 `--pet=<id>`。退出码按 `launch.md`：0 正常 / 1 崩溃 / 2 握手或协议失败 / 3 已有实例 / 4 参数或配置错，0 与 bye 不重拉，3/4 置 dead，其余按 1 秒、5 秒退避最多三次。
- **`pet_act` 补上 output 与 parameters 转换**：宿主现在要求工具声明 `output { schema, render }`；`lib/pet/tool.js` 照 `capture.js` 的写法补了 `{ ok, note }` 与返回 ContentBlock 数组的 render。真机又发现手写 `parameters` 会被宿主以 `must be lossless JSON` 拒掉并连带整批工具不可用，已改成 `toJsonSchema()`；现在工具面收窄到 15 个，`pet_act` 能正常调用。
- **睡不睡按「在不在做事」**：桌宠的 `checkAwake` 改成 `awake = 回合进行中 || 距最后一次动静 < idleSleepMin`。回合进行中一律算醒，五分钟只在回合结束后起算；睡着之后只有 `turn/start`、`tool/call`、`assistant/message` 能叫醒，余额 / 通知 / 日历 / 到点本身不算。`pet.idleSleepMin` 默认 5、范围 1–60，设置页「插件」页可改；旧的 `asleepFromEvents()` 只留给 scheduler 的「想一想」记账。状态文字同时改成说「哪一段、从哪儿来」：`思考：回合进行中` / `思考：工具已返回` / `等：回合已结束，等下一次动静` / `成了：这一轮结束了`。设置页保存 `idleSleepMin` 后由 `petApplyConfig()` 当场热更并重判，不用重启。角色包配置键统一为 `pet.pack`（老 `petId` 自动迁移），设置页「插件」卡可直接填 `~/.dsh-perch/pets/<id>` 的文件夹名；素材不进仓库。
- **桌宠交付形态**：`pet.path` 留空时默认找 `<root>/pet/dsh-roost-pet.exe`；文件不在就报「还没装身体」，不 spawn、不报错。新增 `tools/install-pet.mjs`，用 PowerShell 解压身体与角色包 zip，写 config 前先备份。
- **戳一下**：睡着只让身体晃；回合进行中只记一条 `meta poke:`，不另起一轮；醒着且距上次戳够 `pet.pokeMinGapMs`（默认 60 秒，5–600 秒可调）才起一轮轻提示。poke 不算「她听过」，不进记忆。
- **动作表跟着角色包走**：`pet_act` 的动作与描述从 `~/.dsh-perch/pets/<pack>/pet.json` 的 `animations.actions` 现读，坏名滤掉；读不到回落内置 10 个。换角色包要重启。
- **叫醒时段**：默认窗口改 `08:00–23:00`，设置页与身份文档统一写「每天几点可以被叫醒」，并说明「不是在这段时间里一直醒着」；`lib/client.js` 的兜底也跟着改。
- **两份说好的文件**：插件页新增一张卡，填两个绝对路径并打开后，她多一个 `pair_file` 工具，只能读、按原文改一段、在末尾添一句。改 / 添都要带 read 回来的 16 位 hash；文件在两次之间变过会让她重读；写前留 `.bak`。只认这两个路径，拒软链 / 目录 / 二进制 / 大于 512KB，也不许指进她家、`~/.dsh` 或系统目录。这条路不写事件流、不记 `looked:`。默认关着。
- **成长节奏的配置改名**：`growthDays` 改成 `stageSpanDays`——它只是「四个阶段一共多少天」的尺子，不是寿命上限。老配置里的 `growthDays` 在 `normalizeConfig` 里迁移一次（新旧都有时以新键为准，保存时清掉旧键）。`absence` / `ask` / `capture` 四处写事件信封不再跑完整 `deriveSelf`，改用只算 `{day,stage}` 的 `stampOf()`；过滤口径（驳回、梦、`influence:none`、非 constitution）收进 `constitutionEvents()` 与 `deriveSelf` 共用。主动说话默认隔 3 小时（内部值，不上界面），上限只留 1–6 且不设 0，界面不再有「允许她主动开口」总开关，文案写明「上限不是任务」。
- **立场分三类，按同题归组**：除「喜欢」与「绝不」外，新增第三类「我守的线」（boundary）——不接什么、不签什么、谁不能替她。归组不再只看整段字面相似度：先认话题（名字 / 自主 / 说话），同题才算一组；没话题的守线要有三条或被疤背书，避免把一段反思当立场。`(?<!想)` 修掉「想不想要」被当成「不想」。身份文档分「我守的线 / 我不做的 / 我喜欢的」三小节，设置页与原理卡跟着写「守哪几条线」。清单只摘守线的那一句（太短带上前一句，超过 100 字截断），不把整段反思搬进提示词。
- **世界书**：面板从渠道页移到成长页；内容仍由会话侧生成、主人导入，插件不写。
- **作息归设置，世界书不再压过它**：`lib/worldbook.js` 新增 `isSettingOwned()`，把「作息 / 几点 / 睡觉 / 醒来 / 叫醒」这类条目当设置管辖，对话里不再从世界书取；`lib/selfdoc.js` 的「醒来的时候」改成按 `config.window` 与 `Math.min(daily.events, wakesPerDay)` 现算，停用条目不念。真机上她把 11-03 导入的旧作息背成「晚八点到十一点、一天两次」，压过了设置里的 `08:00–23:00`；现在设置一改，身份文档跟着变。

### 启动

- **启动不再被 derive 拖住**：`mentions` 不再对每个候选重算一遍 `dice()`，改成先用 `Int32Array` 累加交集、用 stamp 去重，herTexts 里预存 `gramTotal`，判定口径一字未改。真实事件流 2332 条、600 条判断下，`deriveSelf` 559 → 159 ms，启动到可用约 26 秒 → 9.9 秒。

### 断线账

- **断线那句挪到最新消息前**：原来写在提示词最上面，真机上她收到了「断了 47 秒」却没接；现在紧挨着最新一句，仍然只报一次，不写成要求。
- **A1 真机验收**：15:14 与 16:10 两次独立断线各 47 秒（日志核对），提示词都只出现一次，她也接住了；16:03 没有新断线时不出现。

### 渠道认证

- **主人身份按渠道记，不混着比**：`owner.json` 新增 `channels`（QQ / B 站 / 抖音各一份 id 列表），设置页「渠道」的 QQ 主人号改走 `POST /channels/owner` 只写这一个渠道；`lib/channels/auth.js` 只拿当前消息所在的渠道去比对，同一个人在不同平台的 id 不会被认错。老配置里的 `channels.<渠道>.ownerId` 只在 `owner.json` 还没有该渠道键时兜底一次；空数组表示明确清掉，不会复活。认证（这句话算谁说的）留在渠道层，B 站 cookie 与登录仍只在 `owner.js`。

### 回话

- **复述提示词不再发出去**：2026-11-08 真机上，她改完 `pair_file` 后把正文、整段提示词和 `</｜｜DSML｜｜ parameter>` 一起吐了出来；出站检查只看剥过的那份，实际发送与落库仍用原文，标记因此出门。现在 `lib/guard.js` 新增 `stripPromptEcho()`（只认 buildPrompt 的行首标记，两种以上才从最早处截断，整段复述返回空），`turns.js` / `channel-router.js` 在存与发之前都先用它；`derive.js`、`recall.js`、`observe.js` 读旧事件时也先剥，今天页与 `her_recall` 不再端出稿纸。
- **只吐模型标记时再问一次**：2026-11-07 真机上，她记完 `her_note` 之后第二步只吐了 `</｜｜DSML｜｜ invoke>` 与 `</｜｜DSML｜｜ calls>`，没有一个字，渠道层把它当成「她选择不说话」，那一轮就静默了。现在 `saidText()` 会区分「真的空」与「只剩脚手架」；只有后者再问一次，第二次还是空才按沉默收。真的一句话不说的轮次不重问（`test/channel-router.test.mjs` 两处都钉住）。
- **她屋里那一轮只吐模型标记时再问一次**：`lib/turns.js` 补了同一套兜底。`assistantSaid()` 区分「真的空」与「只剩脚手架」，后者不落空话；`turn/end` 后用 `nudgeScaffold()` 再问一次（`mode:'queue'`，只问一次）。重问出来的话按叫醒轮落成 utterance，不重复结账。旧事件流里两条 11-03 / 11-05 的 DSML 由读侧剥掉，没有删行。

### 0.9.1 六条

- **EPERM / BOM / 归档认最近 / 群名片 / 只粘 cookie / her_say 上限**：六条逐条对过代码，行为都在：建会话只在 Windows 对文件占用错误退避重试；`readJson` 先剥开头 BOM；同屋有多条活会话时认 `sessionIds` 头一条；群名片与昵称按原文用，不把空格换成下划线；只粘 cookie 保存不动已填的 uid / 昵称；`her_say` 真按当天次数拦。补了两条原先没直接钉住的测试（群名片原文、只粘 cookie），生产代码没改。

### 报告

- **日报按来源三栏**：`out/YYYY-MM-DD.md` 现在固定三栏——她说的（她的原话）、听到的（渠道里别人说的话，带时刻 / 渠道 / 私聊或群里 / 主人）、看到的（看过画面 / 只翻到过 / 你递过来的）。只转写，不评价、不总结；「只翻到过」仍不许写成「看过」。

- **今天页只算点开与抽帧**：`/today` 时间线只收 `look:` / `looked:`（点开过）与 `watched:`（抽过帧），`browse:`、`searched:` 与热搜词不显示、不计数；同一条视频只留一次，抽过帧的优先。`browse:` 账本照记，报告与历史不受影响。

- **报纸有了自己的两本账**：`seen.md` 判重表（每推一条一行，7 天窗口；读坏了这一轮不推，不再当成「没记录过」）、`runs.md` 执行记录（每轮一行，失败也写）。每轮带扫描 / 收取 / 跳过 / 无字幕，每条收取带「为什么值得」与「依据来源」——这两样只进账本，不进她看到的素材。重启或事件流为空都不会重推同一条。

### 抖音

- **打开一条改成故事板**：不再只截三帧，而是按 480000 像素预算拼一张宫格图，每格左上角是格号、左下角是时间码；同时留下每格原图，TTL 2 小时。故事板是一次采样，不是整条视频。
- **可以放大某一格**：`douyin_look` 新增 `what=zoom`、`sample_id`、`cell`，按格号取回那一格的原图，不重新打开浏览器、不重新碰平台。
- **预算与刹车**：每次调用都计入预算（`MAX_CALLS=6`），放大另有三次上限；连续三次格号不对就停这次观看。零依赖：PNG 自己编，ffmpeg 只解 rawvideo；没装 ffmpeg 或旧子包没有 storyboard 时退回原来的三帧截图。
- **知道此刻在播哪一条**：`douyin_look` 新增 `what=current`。先从 CDP 网络日志里倒序找最后一条带 `group_id` / `aweme_id` / `item_id` 的请求当候选，再回页面数这个 id 出现几次、并核对它是否就是正在播的那一块；对不上就说「疑似…可能拿到的是上一条」，不拿上一条假装这一条。
- **浏览器通道补齐 `evaluate`**：之前 `browseFeed` 与打开/评论都在调一个不存在的 `evaluate`，所以一直回 `no-transport`；这次补上，并加了网络事件的开启与读取。
- **开发态也能用抖音子包**：包名解析不到时回落到仓库里的 `packages/dsh-perch-douyin/`，和分镜模块同一个口径。
- **推荐流真机通了**：`browseFeed` 的默认等待函数引用了未定义的 `sleep`，真机上直接报 `sleep is not defined`（测试每次都传了替身，所以没露）。补上真的 `sleep` 和不传替身的回归测试；2026-11-07 16:40 重启后真机取到两条推荐、搜到「画眉 学口」，`FEED_SELECTORS` 不用再等。

### 清理

- **删除清单逐条核过**：自更新、B 站私信、抖音私信、评论、旁听、导入卡、桌面通知、出门/请神七件套都不在仓库里，也没有路由、配置键或界面入口；留下的导入标记只用于不误读旧事件流，不是可用入口。
- **清掉死代码**：观测台 `/status` 里那段恒为 null 的 `away`、`rejectNoteToHome`、配置里的 `outing`、存储层的 `outsideSessions` 与按会话盖 `influence:none` 的整段、主动说话的 `away/rested` 死分支；出门/请神的隔离带测试一并删除。
- **旧文案**：定时提醒说明书不再提「出门/请神」，改成「到点时正在歇着或手上正忙，就先记下」；设置页不再有「这条对话现在由她来答」，分组「能不能出门」改「能不能上网」。
- **数据说明**：`说明.md` 的数据表换成现在真有的文件，不再列纪念品、出门台账、会话便签这些已经不存在的东西。
- 新增 `test/leftovers.test.mjs` 2 条，守住「已删模块 / 旧配置键 / 旧界面字样」不再回来。

### 看画面

- **不再均匀抽帧**：先抽 96px 小图算灰指纹，按画面变化挑切点，再把切点附近的画面拼成故事板；每格带格号与时间码，格底画这一段的声音波形。故事板是一次采样，不是整条视频。
- **可以只重扫一段**：`bili_watch` 新增 `from` / `to`（秒），只扫这一段；`find` 给一句话，从字幕里找回时间码，只读字幕、不占今日额度。
- **三档细节**：`compact` / `normal` / `fine` 决定格子大小、采样密度与是否取波形；上网页设置九项里的「每条取几帧」换成「几张故事板 / 每张几格 / 细节档 / 清晰度」。
- **画法共用**：B 站与抖音都用 `lib/frames.js` 拼宫格、画格号 / 时间码 / 波形，PNG 自己编，不引依赖。
- **缺 ffmpeg 也说话**：取不到画面时返回真实原因并降级，不静默失败；`ffmpeg` 仍按 `DSH_ROOST_FFMPEG` → `bin/<平台>-<架构>/` → PATH 找。
- **证书校验真机修好**：2026-11-07 真机上 `bili_watch` 回 `[tls] Peer certificate failed verification`，一帧都取不到——打包的 ffmpeg 9 默认校验证书，而它的 gnutls 构建在 Windows 上没有根证书。现在把 Node 自带的 `tls.rootCertificates` 写到 `media/ffmpeg-ca.pem`，联网抽帧固定 `-tls_verify 1 -ca_file`；用户给的 `DSH_ROOST_CA_FILE` 仍优先，不退回关闭校验。

### 自检

- **QQ 三项分开报**：桥（WS 在不在听）、连接（适配器连上没有、待发几条、收/发计数）、令牌（只报填没填，不回显）。QQ 没开时三项也在，写明「没开」；连不上时先说 `lastError`，再给核对 `wsUrl` / 令牌的路。
- **安装与宿主版本合成一张卡**：源目录比正在跑的旧、或升级没真正装进去，同一条提醒；只提醒，不拦启动。删掉原来分开的两张卡。
- **死项核对**：出门/请神、通知、自更新这些已删模块本来就不在自检清单里，这次确认没有遗留项；数据页仍是九项。

### 数据页

- **收成九项**：数据在哪 → 备份与恢复 → 每日报告 → 运行日志导出 → 本插件工作自检 → 换家留痕 → 记忆体检 → 会话归档 → 从头开始。宿主兼容、安装与宿主版本仍是只在对不上时才出现的提示，不占固定项。
- **「这个家在别处也开着」并进换家留痕**：同一张卡先说这次有没有换家（没换也明确写「这一次没换家」），再说同一目录被另一个实例占着时为什么这边只读、怎么处理。页面里不再有单独的 `blockedCard`。
- **说法对齐**：「会话被收起来了」改「会话归档」；「重开一局」改「从头开始」。行为不变：旧档整体改名封存，不删；侧栏归档仍不会自己偷偷再开一局。
- 记忆体检仍是一张只读卡：点一下才读账本，不写任何东西，不评价对错。

### 上网

- **上网页也能看到最近一次限流**：「网络环境（一般不用改）」折叠块里多一行——上一次被 B 站拦是什么时候、哪个返回码、连着第几次；冷却中就说还要多久，解冻了就写「已经解冻了」。今天页那行保留，两边说的是同一件事。折叠块仍然默认收起。

### 记忆

- **固化满 90 天退一档**：判断仍然在，也还能用 `her_recall` 翻到，但排序让位给新的、还没退档的；疤对应的那句永远不退档。新增 `FADE_DAYS = 90`。
- **折叠不截句子**：超出 200 字时少放一条整句，不再把句子砍成半截；被挤掉的段在日志里写清段名和字数（每个 root 同一内容只记一次）。
- **判断默认只摆 2 条**：A12 的退档已经把旧的往后排，这一条再把每轮逐条摆出的判断从 3 收到 2；少的那条折进「更早以前」，预算仍是 1800。

### 父项移植

- 拒绝词表补「不同意 / 不赞成 / 不认同 / 不支持 / 不选 / 反对 / 否掉 / 否决」，并加「他 / 她 / 你」第三人称守卫：说的是别人，不算她拒绝。
- 判断后面带本地日期与来路：普通写「（10-01）」，改过口写「（10-01 改的口）」，推翻以前那句写「（10-01 推翻了以前那句）」。
- `her_recall` 加 `brief`：只想知道有没有时，回条数加 24 字片段，不列 id、不付整段。
- 状态条的事件数改报真实经历：记账（meta/seed/test 等）与噪声（dream）另算，不再把 400 行流水算成她的经历。
- 修了几处会把 UTC 当本地的地方（换房日期、搬运原话日期、翻旧事的日期）；其余六处原本就是本地。
- 建会话偶发 EPERM 时在 win32 上重试三次；BOM 开头的 JSON 先剥再读；归档后认 `live[0]`（最近那条），不再认最旧；手打答案在 `selected` 为空数组时读 `custom`。
- `her_say` 的每日上限真的拦了，成长坐标改用 `deriveSelf`（不再写死第 1 天）；回执从「说出去了」改成「记下了」；主动回合投递前先看她忙不忙；「这轮没什么要说的」不算一次开口。
- 头像等原子写的临时文件名带随机后缀，同毫秒两次写不会撞名。
- 群消息写进 `heard` 时带发送者前缀，进站仍过 `sanitizeForeign`。
- 不取两条：新库没有「每说一句都弹换房问话」这条线；也没有会把时间线挤掉的独立聊天行。逐条表见 `docs/父项移植表.md`。

### 建屋

- **建屋有自己的定稿**：`docs/建屋方案.md` 写清首启九步（读配置 / 认领 root / 读账本 / 换家 / 播种 / 派生 / 收窄 / 建屋 / 叫醒）、数据目录与 `home/` 的界线、工作区与会话的复用和归档、`preset` 变了另建、`home.json` 与 carry、seed 只认「没有 seed 事件」、叫醒只叫一次、换数据目录的冷备份、全部默认值、失败降级与验收清单。旧草稿按 river 口径写，已作废。

### 库形态

- **包名与许可收口**：`package.json` 用 `dsh-perch` / `0.1.0` / MIT，仓库地址指向 GitHub；`files` 加 `packages` 与 `NOTICE.md`（从 GitHub 安装走 npm pack，不带 `packages` 时抖音子包会缺），删掉重复的 `tools/setup-ffmpeg.mjs`。LICENSE 保留原 `dsh-fish` 作者行，另加 0.1.0 重建版的版权行。
- **README 与 0.1.0 对齐**：本机路径改占位；首启写明自动建屋 + 叫醒一次，没醒再点「现在叫醒她」；工具段去掉已删的「记梦」；数据目录换成实际树（`home/` 里只有身份文件，日记 / 日报 / 便条 / 留话都在账本根）；「还没做完」按 A1 / A8 / A13 / A14 / B 段重写，不再把真机、印象层、WAL 说成没做。
- **截图不随仓库走**：`media/` 只剩两张原理图（`/media` 路由真要它们），README 不再引用截图。

### 接线核验

- **保留模块逐条核过**：`docs/接线核验.md` 把 15 个文件 / 16 条入口列清楚（备份恢复、换家、日报、今天页、看视频历史、头像、说话意图、会话申请卡、QQ 桥、B 站扫码、自检、风控、宿主版本、记忆体检、FAQ），每条写入口与代码位置。没有只被测试引用的孤儿模块。
- **FAQ 暂时只留直链**：反馈页按 A14 仍是「还没有写」的空状态；`lib/faq.js` 与 `/dsh-perch/faq`、`/dsh-perch/faq.data` 都还在，等 A14 按 0.1.0 重写后再接面板。

### 删除

- 渠道：B 站私信、抖音私信/群（`lib/channels/bili.js`、抖音子包里的私信整机与相关测试已一并删除）。
- 功能：出门/请神（`outing`/`possess`/`keepsake`/`pocket`/`sessionnote`/`keep`/`dream`）、导入别人养过的那一位（`import`）、桌面通知（`notify`）、自更新（`update`/`selfupdate`）、B 站评论区发言、领养人验证、反馈页的开发者 QQ 与交流群二维码。
- 界面：旧的「记忆」页、B 站评论卡、导入卡、领养人卡。

### 命名

- **名字归数据，不写进代码**：界面、侧栏、设置页、README 里不再写死任何名字——名字是这一只被养出来之后才有的。默认工作区标题「她的家」、会话标题「跟她说话」、设置页签「她」；别人的这一只叫什么，由他们自己的对话长出来。`test/naming.test.mjs` 守着。
- README 标题只写 `dsh-perch`，并注明「仓库里没有替她取名字」。
- **名字是变量，从对话里认**：不设名字输入框。`lib/hername.js` 从事件流里认「X 是你的名字」「给你起名叫 X」「以后你就叫 X」「我有名字了：X」这类句子（只认主人私聊 / 宿主会话，群友玩笑不算），取最后一次；工作区「X的家」、会话「跟X说话」、侧栏页签 `X`，认不出退回「她」。设置页状态页顶部写清这是从对话里认出来的、不是设置项，要改名就在对话里说一句。

### 清理

- 环境变量统一成 `DSH_ROOST_*`：`DSH_ROOST_HOMES`、`DSH_ROOST_LOCATION`、`DSH_ROOST_PROFILES`、`DSH_ROOST_FFMPEG`、`DSH_ROOST_CA_FILE`、`DSH_ROOST_HOME`、`DSH_ROOST_DEV`。旧名不再认。
- `install.ps1` 整份重写：roost 版能找 `~/.dsh/profiles/*`、找 node/pnpm、`pnpm add` 本包、把 `dsh-perch` 写进 `dsh.profile.bundles`（带时间戳备份），可选跑 `tools/setup-ffmpeg.mjs`；profile 里还挂着 `dsh-fish-river` 时会停下来要求确认。
- `tools/migrate-ledger.mjs` 不再默认猜旧数据目录：必须显式给 `ROOST_SRC`。
- `NOTICE.md` 头像路径、`tools/check-install.mjs` 的包名与提示、若干旧注释都已改到 roost；删掉被 git 跟踪的 `tmp-fix4.mjs`。
- 抖音子包里的私信整机（`create`/`parseDmFrame`/`splitText`/DOM 点击与打字/`onEvent`/`enableNetwork`）删除，只留 `createCdpTransport`/`browseFeed`；对应两条测试一并删除。

### 数据

- 账本从旧目录迁到 `~/.dsh-perch`（1475 条，派生结果一致）；事件流仍然只追加。

### 验收

- **B 段 19 条全部走完**：判据表在 docs/约定清单.md 的 B 节；334 条验收相关测试全绿，另做了静态审计（rules.js 与上游逐字节同、三个依赖字段空、事件流无删除路径、QQ 只发 OneBot 标准动作、social-open: 只有 lib/social.js 一处）。
- **B15 总闸与时段**：browse.enabled=false 时 B 站与抖音一起关（含放大），浏览类宿主工具也从她的工具面摘掉；时段只拦逛（B 站 home/search，抖音 feed/search/hot，宿主 web_search / bilibili_search 也由兜底守卫挡），点开单条与看画面不受影响；B 站与抖音共用一个 0–6 的每日上限，当天计数相加。
### 兼容

- `dsh >=0.2.0-rc.1 <0.3.0-0`，Node ≥ 22；`dependencies` / `peerDependencies` / `devDependencies` 仍为空。
- 测试基线：`node --test --test-isolation=none` → 1349 条 / 1338 过 / 9 条已知环境红 / 2 skip（本机装了运行时 ffmpeg；没装时多一条 Referer）。`withFileLock` 在 `--test-isolation=none` 下偶发一条，单跑是绿的。见 `PROGRESS.md`。
