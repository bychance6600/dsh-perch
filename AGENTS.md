# 改这个仓库的硬约束

给要动这份代码的人（或 AI）看。**这个文件只讲「不能做什么」与当前事实口径**，不是安装手册，也不是产品介绍——装法看 `README.md`，改了什么看 `CHANGELOG.md`，文档地图看 `docs/INDEX.md`。

> **2027-01-01 对齐 main 1.4.2 现状。**
> - 当前实现是 `src/`（九层重写）+ `plugin/index.js` / `plugin/client.js`；旧 0.6.x 的 `lib/` 口径已作废，不要照旧文档或旧代码写。
> - 渠道是 **QQ（OneBot 11）+ DSH 会话**；B 站/抖音是看世界与材料层，不是私信渠道。
> - 数据目录默认 `~/.dsh-perch`；账本在 `<数据根>/ledger/events.jsonl`；包名 `dsh-perch`。
> - 测试基线以实测为准（**2026-12-31 / 2027-01-01 实测**，Windows 11 / Node 24）：全量 `node --test` **2672 条 / 2671 过 / 0 红 / 1 skip**；`node tools/test-rewrite.mjs` **2671 条 / 2670 过 / 0 红 / 1 skip**；`node tools/release-check.mjs --strict --run-tests` 不带 pack 清单 PASS 17 / FAIL 0 / INFO 2，带 pack 清单 PASS 27 / FAIL 0。
> - 公开仓只留使用与改代码需要的文档；内部规格、决定、任务、审查与验收记录在现行项目流程库 `D:\perch\flow-perch`，通用流程在 `D:\perch\flow-kit`。旧 `dsh-perch-plan` / `dsh-perch-team` 已归档只读，不再作为依据。

违背下面任何一条，即使测试全绿也算改坏了：这几条守的不是代码正确性，是**这个插件还是不是它自己**。

---

## 1. 零依赖是铁律

`package.json` 里 `dependencies` / `peerDependencies` / `devDependencies` **三个必须永远是 `{}`**。

- DSH 插件多挂一个包，就可能把宿主正在用的旧核心包拖进依赖树，装完重启后宿主直接崩。
- 需要 HTTP → 用内置 `fetch`；签名/哈希 → 内置 `crypto`；解压 → 内置 `zlib`；子进程 → 内置 `child_process`。
- 测试只用 `node:test` + `node:assert`，不引测试框架。

## 2. 不许加人格设置界面

**没有**性格滑条、好感度数字、亲密度进度条、人设输入框、情绪标签。

- 设置页只放**环境参数**：几点醒、醒几次、一天几条事件、刷不刷 B 站/抖音、每天刷几次、群里怎么说话、QQ 桥在哪。这些是「生长环境」，不是她本人。
- 人格只能**通过事件长出来**。任何让用户直接写「你是一个温柔的…」的入口，等于把产品变回角色扮演，直接违反立项前提。
- 判据不看入口形态，只看效果：任何能让用户**直接改写她「想成为什么样的人」**的路径都算违规。对话里的话只能作为她看见/听到的外部材料（`see` 等事件）存在；要变成她的判断，必须留下出处（`refs`），否则不记。
- 旧版「导入别人养过的那一位」已删除，不要以任何形式接回来。

## 3. 规则清单是代码级底线，不是提示词

真相在 `src/rules.js`（`RULE_LAYERS` / `RULES` / `DELETED_RULES` / `SILENT_LEAK_TERMS`），不在文档里；守它的测试是 `test/rewrite/rules.test.mjs` 与 `core-l3rules.test.mjs`。

- 四层结构：`physical`（静默）/ `contract`（进提示词）/ `seed`（一次性写入，不设条目）/ `growth`（不设条目）。
- 四条规则：物理层 `no-read-self`、`no-self-modify`（静默，**一个字都不进提示词/界面/文档**）；契约层 `no-numeric-relationship`、`external-not-overwrite-self`（短句由 `CONTRACT_PROMPT_LINES` 给）。
- 已删项不要接回来：`affection-not-yet`（撒娇还不会）、`openq-hanging-words`（欠着的话）、`unlock-gate`（解锁）、`social-gate`（社会开闸）。
- 需要静默的规则写成禁令会变成诱导；`rulePromptLeaks()` 查静默词有没有说漏。

## 4. 工具面只减不加；隐私闸不许绕

真相在 `src/toolsurface.js`、`src/intake.js`、`src/outgate.js`、`src/writeguard.js`。

- 她看得见的工具是 `ALLOWED_HOST_TOOLS` ∪ 设置 `other.extraTools` 显式授权的插件工具 ∪ `PERCH_TOOLS`，由 `plugin/index.js` 用 `restrict({ allow: [...] })` 收窄；额外工具只来自主人勾选，缺省为空，不安装插件时与旧口径一致。
- 能力开关（`web` / `files` / `draw` / `meme` / `present` / `stickers`）只减不加；`visibleHostTools` / `narrowTools` 按 `TOOL_CAPABILITY` 过滤，未知/denied 报错不静默。额外授权不能绕过能力开关（内置能力工具不在可授权范围）。
- `DENIED_HOST_TOOLS` 与 `job_*` 永不放行；`schedule_*`、`run_code`、内置能力工具与 `perch_*` 不接额外授权；不要加回 `pwsh` / `subagent` / `workflow` / `send_message` / `skill` / `plugin_manager` 等宿主危险工具。
- `schedule_*` 已从允许名单与工具面移除（没有设置入口、没有内部依赖），不要再加回。
- 新输入口必须过 `intake`（归一化、剥伪造模板、注入信号打标、失败关闭）；新输出口必须过 `outgate`（秘密硬禁、脱敏、降级替换、永不回显原文）；写入判断与自我陈述走 `writeguard`。
- `perch_*` 只在她绑定的会话可见/可调用（其他会话隐藏并拒绝）；不要开绕过收窄的旁路。

## 5. 文案与命名守门

- 面向用户的字符串里**不出现男字旁的「他」**（`其他/其它` 词素除外），统一用「你」或「她」。
- 不把她的名字写进代码、随包文案与文档；名字来自 `~/.dsh-perch` 的数据。
- 界面文案不要带回已经删掉的旧概念与旧词（`阶段` / `瓶颈` / `立场` / `四道门` / `三道门` / `好感度` 等）；`test/rewrite/ui010.test.mjs`、`hostcompat214.test.mjs` 直接扫 `plugin/client.js`。
- 写「我不能…」这类可背诵禁令通常负优化；约束行为请落到代码逻辑、工具说明或短例子里。

## 6. `events.jsonl` 只能追加

`<数据根>/ledger/events.jsonl` 不能删除记录，是唯一可信源，一行一条。**任何改写/删除/重排都是篡改她的记忆。**

- 追加只走 `openLedger()`（`src/ledger.js`）：`append` 是普通追加；可能重复投递的入站路径（QQ 入站、DSH 捕获）走 `appendUnique`（同一把跨进程锁内按事件 id 只写一次，已存在返回 `null`）。
- 账本格式版本在 `src/event.js` 的 `LEDGER_FORMAT_VERSION`（当前 2）；改字段语义、把可选字段变必填、删字段必须升版本并写迁移。新增 `evidence_refs` / `counterevidence_refs` 两个可选（可缺席）字段，旧 v1 账本照常读，缺字段按空处理。
- 状态/派生/快照是派生物，必须能从账本重算；新机制（索引、链接、指针、缓存）必须能从账本重建，不许成为第二份真相。
- 「让她忘」不是删行，是降低召回或写入新判断；事件原文始终在账本里。
- 重置与完全删除走专门的 `src/lifecyclemanager.js` / 生命周期路由（封存改名、审计、恢复标记），不是普通写路径；改造前先看设计文档与主人裁决。
- 旧数据迁移走 `src/migrator.js` / `src/ledgerimport.js`，旧账只读、新账另写；坏行确认后才丢弃；旧令牌不搬明文。

## 7. QQ 只接 OneBot，不内置 QQ 协议

- 桥（SnowLuma 首选，NapCat / LLOneBot 可换）是独立进程，暴露 OneBot v11 正向 WebSocket；本插件只做 OneBot 客户端：连 WS、发 `send_*`、收 `message`/`notice`。
- 只用 OneBot 11 标准子集，不用任何桥的扩展动作。
- QQ 配置从「设置 → QQ 渠道」可编辑（启用、桥 WS 地址、令牌、主人 QQ 号、机器人 QQ 号）；令牌加密落盘、不回显、不进日志/状态；显式 `config.qq` 嵌入配置优先，旧 `channels.qq` 只作兼容初值。
- 适配器只管送到与收进：入站过 `intake`/策略闸，出站过 `outgate` + `crossAudience`（跨人检测只豁免主人私聊与 speech.sisterIds 里的姐妹私聊；熟人/陌生人私聊和群聊仍检测；outgate 秘密硬禁/脱敏/回声打码对所有渠道保留）；可见性按受众判；私聊事件只对对应人可见（例外：owner 在主人 DSH 可见主人在私聊/群聊里自己说的原话，D-2026-12-26-026）。自动回复也写投递账（speech-intent / delivery-attempt / delivery-result）。
- 配置了 `expectedAccountId` / 机器人 QQ 号时，错账号入站丢弃、身份未确认/不符时自动发送拒绝。
- 群聊默认只接点名；白名单、冷却、每日上限、静默时段、每群参与度都在 `settings.speech` 里生效；非白名单群即使 @ 也不回。
- 待回发目标只在本次进程内保留（`WAKE_TIMEOUT_MS`）；`derived/qq-wake-pending.json` 是诊断快照，重启前未结束的回复不自动重发。

## 8. 设置要真的生效，八组不是摆设

真相在 `src/settingsschema.js`（8 组顺序：`day` / `speech` / `world` / `qq` / `stickers` / `data` / `assets` / `other`）与 `src/settingsstore.js`。

- 设置项必须能显式保存；接口同时接受宿主的对象请求体、字符串、Buffer 与流（见 `readJsonBody`），对象体也受 64KB 限长与校验。
- 固定项（`fixed: true`）不能改，但运行时必须读取设置里的值，不要在别处另写一份常量；`fixed/readOnly` 项与兜底默认要一致（守门：`test/rewrite/g22-settings-wired.test.mjs`）。
- 世界设置从数据根（`settingsRoot` → `root` → `ledgerFile` 所在目录）的 `config.json` 读取；看世界已看列表落盘 `look-state.json`（保留最近 500 条）。
- 便利贴「读过了」落盘 `notes-read.json`，不写账本、不删留言；页面文案与实际行为必须一致。
- 设置页 QQ 组可编辑，旧 `channels.qq` 只作初值；不要把「只读显示」的旧口径写回文档。

## 9. 看世界、媒体与资产

- B 站/抖音是材料层：刷推荐/搜索/详情、看视频抽帧故事板、听音频转写、看图，不是聊天渠道，没有私信。
- `ffmpeg` 是运行时资产，不是依赖，也不进 git；查找顺序：`DSH_ROOST_FFMPEG`（显式只认它）→ 自带 `bin/<平台>-<架构>/ffmpeg.exe` → PATH；缺 ffmpeg 必须降级而不是失败。
- 世界/媒体预算与额度按设置执行；看世界已看条目去重靠 `look-state.json`；网络能力受 `capabilities.web` 与设置里的上网总闸/时段/配额约束。
- 任何外部内容都不直接改她的自我陈述；不可信内容按 `taint` / `refs` / `writeguard` 处理。
- 不把个人 token、API key、cookie、QQ 号、真实配置值写进代码、测试夹具或日志；测试只用临时根，不碰正式 `~/.dsh-perch` / `~/.dsh`。

## 10. 发布面与开发代码隔离

- npm 包只带 `package.json` 的 `files`（`plugin` / `src` / `cordis.patch.yml` / `bin` / `media` / README 等）；`tools/offline/` 与测试不进 npm 包。
- 开发期迁移校验、统计、评测与语料模块放 `tools/offline/`，不要放回 `src/`；`src/` 的模块必须能从真实入口到达。
- README.md / README.en.md 的测试数字必须与实测一致（`release-check` 的 `readme.tests.match`），改测试后同步两份 README。
- 发版、打 tag、合并 `main` 归主人；发版前跑 `node tools/release-check.mjs --strict --run-tests`（需要带上 pack dry-run 时按脚本参数补跑）。

## 11. 改完必须跑全套测试

```bash
node --test
node tools/test-rewrite.mjs
node tools/release-check.mjs --strict --run-tests
```

当前基线（**2026-12-31 / 2027-01-01 实测**，Windows 11 / Node 24）：全量 `node --test` **2672 条 / 2671 过 / 0 红 / 1 skip**；`node tools/test-rewrite.mjs` **2671 条 / 2670 过 / 0 红 / 1 skip**；发布检查 `release-check --strict --run-tests` 不带 pack 清单 PASS 17 / FAIL 0 / INFO 2，带 pack 清单 PASS 27 / FAIL 0。

- 测试都在 `test/rewrite/`，新增回归测试尽量放进对应 `test/rewrite/*.test.mjs`；不要新增红，不要靠删断言变绿。
- 跑完若总数变化，同步 `README.md` / `README.en.md` 的测试基线数字。
- 涉及跨进程锁/账本/设置/路由的改动，补一个真实入口或跨进程回归测试，不只测纯函数。

## 12. 每轮热路径先报预算；`O(n²)` 禁入

- 任何进热路径（每轮/每步都跑的 dynamic context 求值、账本检查、派生呈现）的新计算，**先报预算**：说明它随什么增长、最坏每轮多少；`O(判断数 × 事件数)`、`O(N²)`、每轮全量重扫判断或整本重读账本一律不许进热路径。
- 账本增长不得让每轮变慢：按账本版本（`bytes` + 末条 `self_hash`，必要时 `stat`）判鲜；warm 只读尾部判鲜，不整本读；账本只追加时只读新增字节并增量吸收，失配/截短/替换/换文件/epoch reset 才整份重建；派生索引内存有界、可从账本重建，不是第二份真相。
- 同一版本的多个节/helper 共用一份派生状态，别各自全量重算；due / 淡出 / 冷却 / 时间窗用排序、分桶、堆或按条件缓存取需要的量。新增索引/缓存必须补失效回归（追加、reset、截断/替换、换文件、不同 reader/grants/includeOffers/settings/now 不串）。
- 每轮 L2 的硬预算（owner 2026-12-26 确认；lead 复核口径：warm pass = 完整 14 节）：12k 账本 warm 全 pass ≤300ms、growth 三节 ≤100ms；**追加 1 条后的首次 pass 同线，且所有节都不整本 readEvents**（`fs.readFileSync` 0 次，只读尾部 + 新增字节）；冷建 12k ≤1s；合成 ≥50,000 条 **warm 全 pass ≤500ms 且相对 1×（12k warm 全 pass）≤1.5×**，**追加 1 条后首次 pass ≤500ms 且相对 1× 追加 ≤1.5×**。超预算即回归：`tools/bench-ledger-latency.mjs` 硬校验（退出非 0）；`test/rewrite/growth-latency.test.mjs` 守绝对预算/增量不变量。实现见 `docs/成长检查性能-说明.md`、`src/growthindex.js`、`src/l2outputcache.js`。
- **v2（2026-12-26，spec-ledger-latency@2）**：所有对话读取路径（`perch:continuity` / `perch_recall` / `perch_diary` / 写 taint / reflect / toolsay / roomlate / roomwire / lookintake / 出站审计 / wake runtime）都走 `src/ledgerread.js` 的共享读缓存，不再每次整本 `readEvents`（warm 命中 / 纯追加只读新增字节 / 失配回退原口径；见 `test/rewrite/ledgerreadcache.test.mjs`）。工具检索本身仍是 O(账本)：实测 12k warm ~88ms → 61k ~431ms；若要把检索也压成不随规模增长，需要另做检索索引。
- **成长闭环 C（2026-12-26，spec-growth-loop-c@3，T-106）**：`perch:integration`（order 134，第 15 节）只读派生经验整合/关系性/未整合经历，走同一 `growthViewOf` 共享索引（主题簇按事件增量维护、合并/改正文/冷建未渲染时从 `ordered` 重建；候选按版本缓存；关系性失效口径与 `relationshipClusters`/`impressions()` 对齐，含旧式印象、任意来源 revise、带 `refs` 或 `about` 的 her judgment/refusal；未整合经历增量表 `unsettledExperiencesIndexed` 只遍历拒绝×改口；全局门 `integrationGate` 先判，turn 模式索引路径用 `nonHerTimes` 排序数组二分 `nonHerAfter`，不扫全量事件）；不自动写判断/印象/关系/计数、不评分不推断、不调模型、不新增存储/事件类型/账本格式/依赖；提醒状态复用 `growth-review-offer`（key 前缀 `integration:`），B 的日上限/冷却/成本不被占用；`tools/bench-ledger-latency.mjs` 覆盖 15 节、合成追加以账本实际末条续链，含门打开路径与 turn 模式门判路径的 1×/5× 硬校验。预算沿用上一条：12k 15 节 warm ≤300ms、追加首次 pass ≤300ms 且整本读 0 次；合成 5× warm ≤500ms 且 ≤1.5×、追加 ≤500ms 且相对 1× 追加 ≤1.5×；`integration` 节 ≤100ms 且 5× 追加 ≤max(1.5×1×, 1ms)；实现见 `docs/成长闭环-C-说明.md`、`src/integration.js`、`test/rewrite/integration.test.mjs`。

---

## 提 PR / 提交前自检

- [ ] 三个依赖字段还是 `{}`
- [ ] 没有新增人格设置入口
- [ ] 新输入口都过了 `intake`，新输出口都过了 `outgate`
- [ ] 没有把 `schedule_*` 或 `lib/` 旧口径接回来
- [ ] 界面文案没有「他」「四道门」「三道门」「好感度」「阶段」「瓶颈」「立场」，也没有写死她的名字
- [ ] `events.jsonl` 只追加；重复投递路径走 `appendUnique`
- [ ] 新增设置项在运行时真的被读；固定/只读项与兜底默认一致
- [ ] 全量测试与 `release-check --strict --run-tests` 通过，README 测试数字已同步
- [ ] 热路径新计算已报预算，没有 `O(n²)` / 每轮全量扫描 / warm 整本读账本；跑过 `tools/bench-ledger-latency.mjs`
- [ ] 改了账本格式/字段语义时，已在 CHANGELOG 与迁移文档写清迁移说明
- [ ] 没有打印或提交真实 token/API key/cookie/QQ 号/桥令牌/正式配置值

> 记忆召回（2026-12-27，T-112/T-113）：`growth-relevant` = 要紧旧话（M3 常驻）+ 眼下用得上的（M2 含她近 7 天原话）；记忆问句末尾带 `perch_recall` 提示（M1）。QQ 前情窗口 16 条。性能口径见 D-2026-12-27-001（bench --readonly）。
