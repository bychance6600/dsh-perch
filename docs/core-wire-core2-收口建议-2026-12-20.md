# core-wire-core2 收口建议（2026-12-20）

> 状态：待审 ｜ 读者：lead / Claude S4 / 主人 ｜ 归属：wire/core2（基线 rewrite b7876f6）｜ 形态：只读核查 + 契约钉住测试，**不改运行时**
> 一句话：13 个模块逐个核过，**不改契约就能真实接上的：0 个**。建议 5 个不做（已由真实链覆盖，或与现行产品定义相抵）、8 个挂账并写明解除条件；需要主人拍板的产品级决定见 §3。

## 1. 逐模块结论

| 模块 | 结论 | 一行理由 + 依据 |
|---|---|---|
| `injection.js` | **不做**（建议归档；不再挂后批） | `buildInjection` 按 reader 默认范围过滤、500 字/条 + 1000 字/轮预算、返回 `text/blocks`；真实 `perch_recall` 按会话 `allowedScopes` 白名单、4000 字预算、返回 `items` 四键、默认排日记且 query 非空才查（`injection.js:68-110` vs `toolnotes.js:21/81-88/281-318`、`injectbudget.js:3`）。六处契约冲突已由 `test/rewrite/core-inj.test.mjs:101` 钉住；信封语义已由 core-235 G3 经 `continuity.envelopeView` 接进真实 recall。 |
| `perceptgate.js` | **不做**（不挂工具参数出口；留作参考） | `gateToolArgs` 把合法路径降级成「本地的路径」（`perceptgate.js:84-87/125-143`；`test/rewrite/perceptgate.test.mjs:108-123` 已钉住），挂到真实工具参数即改写执行语义；只加 block 会触 `TOOL_WHY` 枚举（`core235` 验收记录:16）。`gatePerception` 需 OCR/转写/`imageFindings` 真源，且文字侧 intake 已由 `textperceive → materialunit` 覆盖（`textperceive.js:7`、`materialunit.js:8`）。 |
| `progressive.js` | **挂账**（等明确的多轮快照源与消费方；不建议进主链路） | 输入要 `turns[{text,writes/write}]`、`baseline[]`、`before/after{anchor}`（`progressive.js:105-135`）；真实账本 v1 事件没有这些字段（`event.js:46-55`），src/plugin 无产出来源、无 `elevate` 消费方；`src/anchor.js` 是账本哈希锚，不是人格 anchor。 |
| `outcomeevents.js` | **不做**（不改 schema 无法落账；真实 speech 链已由 toolsay 承担） | 产出 `{kind,target,channel,rule,policyVersion,turn,outcome,receipt,privacy}` 被 v1 `validateEvent` 拒：9 个未知字段 + 缺必填，投影到 v1 已知字段只剩 `type`（`outcomeevents.js:65-68` vs `event.js:46-55/161-190`）。五态词表与 `speechpolicy.js:22-28` 相同，真实 `toolsay.js:137-148/314-322` 已写四类 speech 事件；contact 六类与 policy record 均无生产者。钉住：`core-core2.test.mjs`、`core-gov.test.mjs:277`。 |
| `amend.js` | **挂账·待裁**（更正入口）／**不做**（墓碑入口） | `correctEvent` 追加 `correction`、原行不动（`amend.js:89-109`），但没有 owner/system 入口；`tombstoneEvent` 用 `writeAtomic` 重写整本账、清空原行 body（`amend.js:112-146`，133-135），与 `AGENTS.md` §5 只追加铁律相抵；34 条路由无入口（`plugin/index.js:1333-1378`；`core-gov.test.mjs:86`）。读侧已支持 `deleted/derived-invalidated`，且既有测试拿 `tombstoneEvent` 造墓碑夹具（`toolnotes.test.mjs:43`、`uiintegration.test.mjs:187`）→ 不能删模块。 |
| `wake.js` | **挂账·等宿主**（A15/B7） | `buildWakeMessage` / `followupCall` 只产出描述对象（`wake.js:39-91`）；运行时无 `agent.followup` / `createUserMessage` 调用，mount 只有 bootstrap 重试 timer（`plugin/index.js:520`、1251-1287）；`schedulehost.js:3-4` 明示 timer/followup 归宿主集成，`tickWake` 未被运行时调用。 |
| `outboundchain.js` | **挂账·等宿主**（`buildFollowup`/`followupTimeout`，A4/A15/B7）／**不做**（`deliverOutbound` 主体） | `buildFollowup` 依赖 wake + `selectContextForClaim`（`outboundchain.js:17-44`）；`deliverOutbound` 自造 `makeEvent` + `append`（:79-92），不走去重/账号隔离/幂等/taint（`toolsay.js:137-148`、155-167、305-322），接两套会重复写 intent/attempt/result；`core235` 验收记录:13/26 已裁不整条接。 |
| `authorityops.js` | **挂账·待裁**（要做即产品面扩展） | `switchMode` 依赖 grantProxy/isProxyActive（`authorityops.js:43-59`；`writeguard.js:92-132`），真实写闸只用 `writeVerdict(viewer,'memory')`（`toolnotes.js:62-65`、149/168/186/362）；`resetPrecheck` 只产 steps 不执行（:90-112）；`deletionAuditCall` 接受两套 scope 并集、与 deletionmap 不互认（:120-147；新测试钉住）；无 owner-only 路由/二次确认入口（`ownerRoute` 鉴权在 `plugin/index.js:967-997`，但 34 条路由里没有这些功能）。 |
| `deletionmap.js` | **不做**（建议归档为设计稿；与 v1 schema/只追加相抵） | `makeLifecycleEvent` 产出 `{kind,operator,scopes,epoch,auditRefs}` 被 v1 拒，v1 无 epoch 字段（`deletionmap.js:52-81` vs `event.js:46-55`）；`DELETION_COVERAGE_TABLE` 的 `ledger:'clear'`（:12-15）与只追加相抵；6 个生命周期事件无生产者；与 identitygate/authorityops 词表、审计形状错位（`channels` vs `channel-residue`，新测试钉住）。 |
| `identitygate.js` | **不做**（与现行身份定义相抵；建议归档） | `validateInitialConfig` 收 name/gender 的「身份初配」（`identitygate.js:21-39`）在运行时无入口（`settingsschema.js:8-22` 只有环境参数），且 `AGENTS.md` §2 定人格只能从事件长出、没有设置入口；`planReset/validateDeletion/epochReadable` 无路由与执行器、epoch 无存储字段（`event.js:46-55`）。 |
| `imageperceive.js` | **挂账·等真源**（B3/C2） | 需要图像 description/mediaRef/OCR 结果（`imageperceive.js:38-93`）；除自身与测试外 0 引用；`read_image` 由宿主执行，插件只经 hostsee 记文本结果（`hostsee.js:43-107`、`plugin/index.js:1407-1411`）。 |
| `messageassembly.js` | **挂账·等真源**（B3/多模态） | `assembleMessage` 要 `parts[{kind,text|ref,description}]`（`messageassembly.js:27-70`）；运行时无 parts 源：插件不组装宿主消息、上下文是纯 string，QQ 出站 `hostSend` 只发 text 段（`plugin/index.js:597`）。 |
| `sourcehttp.js` | **挂账·等调用方**（C2/B7；若无采集规划则不做） | `createBilibiliTransport`/`createDouyinTransport` 需注入 fetchImpl/browserCall（`sourcehttp.js:89-108`、158-183）；`sourcecollect.createCollector` 无调用者（sourcecollect 只被 plugin 引 `redactUrl`：`plugin/index.js:35`）；真实 `perch_look` 的 look 默认空实现（`plugin/index.js:667`），`perch_read/watch/hear` 走宿主 toolruntime（`plugin/index.js:642-645`）。 |

## 2. 已评估、明确不能作为接线的「疑似接点」

- **outcomeevents 做 v1 映射适配**：不可能等价——`rule/policyVersion/receipt/privacy/outcome` 等在 v1 无字段；只留 v1 认识字段只剩 `type`；补齐必填后仍因未知字段被拒（`core-core2.test.mjs` 第 1 条）。
- **复用 `outcomeevents.isSpeechOutcome` 替换 `SPEECH_OUTCOMES.includes`**：五态词表与 `speechpolicy` 完全相同，只是同义替换、不增加能力（属凑可达）→ 不做。
- **`authorityops.isOwnerHost/confirmOk` 套到现有 `ownerRoute`**：`ownerRoute` 已有等价 owner 判定（`plugin/index.js:971-973`），套 `confirmOk` 会改既有写路由契约与测试 → 不做。
- **`deletionmap.crossEpochAccess` 挪用 roomstate 的 session-binding epoch**：那是房间/会话绑定版本（`continueentry.js:49-52`、`herhome.js:56-61`），不是账本事件 epoch，v1 事件也没字段存 → 不可挪用。

## 3. 请主人拍板（三组，可逐组答）

1. **维持收口（推荐）**：本批 13 个不接进运行时、不改 schema/路由/ACL；5 个「不做」、8 个挂账按上表解除条件。之后另开小卡决定是否归档/标注退役（牵动既有纯函数测试与设计文档，本批不动）。
2. **若坚持要接**：先裁三组契约并另开卡、改流程文档——
   ① 账本 v1 升版（给 outcomeevents/deletionmap 生命周期事件留字段，或确认用 body/tags 编码的新语义 + 迁移）；
   ② 新增 owner-only 管理路由（更正/墓碑/重置/删除/署理）+ 二次确认 UI，并授权改 34 路由锁定测试/ACL；其中墓碑/完全删除还要先改 `AGENTS.md` §5「只追加」铁律；
   ③ 等宿主给出 `createUserMessage`/`agent.followup`/调度 tick 正式 API（A15/B7）与真实图像/OCR/图文消息/采集调用方（B3/C2）。
3. **身份初配与完全删除**：`identitygate`/`deletionmap` 与现行「人格只能从事件长出」「只追加不删」相抵；要恢复这两个产品面，先改 `AGENTS.md` §2/§5 与流程文档再排期；否则建议标废弃。

## 4. 验证与三问

- 改动：只加本报告 + `test/rewrite/core-core2.test.mjs`（5 条契约钉住测试），**未改任何运行时/既有测试/契约**。
- 专项：`node --test test/rewrite/core-core2.test.mjs` → 5/5 过。
- 全量（worktree `node --test`）：**3733 tests / 3726 pass / 1 fail / 6 skip**；唯一红为既有 Windows 符号链接 EPERM（`test/qq-channel.test.mjs:1047`）。与 core244 记录的 3728/3721/1/6 相比 +5 条即本文件新增的 5 条。
- 接线审计（`audit-wiring.mjs --repo D:\perch\.worktrees\wire-core2`）：src **173** / 可达 **136**（78.6%）/ 不可达 **37**；本批 13 个全部仍在不可达清单（基线 b7876f6，未改运行时）。
- **文档**：本报告 + 新增测试文件头注释；运行时行为未变，不改 CHANGELOG / AGENTS / 流程文档（plan 侧挂账由 lead 回写）。
- 三问：
  - 回写：报告、测试；不改源码/CHANGELOG/AGENTS/流程文档。
  - 反向：回退本提交 → 报告与 `core-core2.test.mjs` 消失，无运行时回退（本批不改运行时代码，故无回归红）；钉住有效性可验：改 `event.js` 的 `EVENT_FIELDS`/校验或动 `identitygate/deletionmap` 的 scope 词表，`core-core2.test.mjs` 会红。
  - 引用点：新测试 import `event.js`、`outcomeevents.js`、`speechpolicy.js`、`deletionmap.js`、`authorityops.js`、`identitygate.js`；生产代码引用零变更；报告行号逐条列于 §1/§2。
