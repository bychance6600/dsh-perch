/**
 * identity.js —— 把「此刻的她」送进 **system 角色**，而不是送进对话
 *
 * 为什么换掉 AGENTS.md（2026-10-25）：
 *   原来身份写在 `<她的屋子>/home/AGENTS.md`，靠宿主的「工作区指令」注入。
 *   那条链路（内核 0.2.1-rc.3 已核实）注入的是**普通的 user 消息**，
 *   带 `<system-reminder>` 外壳、会留在对话历史里——用户一眼就看见
 *   「规则约束/人格设定」，等于把她每一轮都在读的东西摊开给人看。
 *
 *   宿主还有另一条路：`agent.ctx.systemPrompt.section({ name, order, text })`。
 *   它渲染成 **system 角色消息**（surface 节点 0），**不进对话历史**，
 *   面板与对话框里都看不到；`text` 允许传函数，每次组装提示词时才求值，
 *   所以内容变了下一轮就生效，不需要重建会话。
 *
 * 为什么不直接每次读文件：
 *   `text()` 是同步求值，不能 await。这里用 mtime 缓存：
 *   文件没变就直接返回上次的字符串，变了才 `readFileSync`。
 *   文件很小（几 KB），一次 stat 的成本可以忽略。
 *
 * 边界：
 *   - 拿不到 `systemPrompt`（宿主版本不同）→ 返回 `{ ok:false }`，记一条日志，不崩。
 *     这种情况下身份会**完全不可见**（因为不再写 AGENTS.md）——宁可让她少一段，
 *     也不要把设定重新塞回对话里。缺了会由 `/selfcheck` 的 `identity` 项报出来。
 *   - 只挂在她那个 agent 上（判据 herDir == 会话 cwd），不影响用户自己的会话。
 */

import { existsSync, readFileSync, statSync } from 'node:fs'
import { getExternalHeard, isExternalTurn } from './extturn.js'
import { logLine } from './log.js'
import { prefetchFor } from './prefetch.js'
import { PROACTIVE_TRIGGER } from './proactive.js'
import { selfDocPath } from './selfdoc.js'
import { nowLine } from './persona.js'
import { HER_TOOLS, cwdOf, isHerHome, toolSurfaceFor } from './restrict.js'

/** 段名与顺序：放在宿主自己的段之后、`complete` 段之前（order 越大越靠后）。 */
export const IDENTITY_SECTION = 'perch:identity'
export const IDENTITY_ORDER = 8500

/** 「手边有什么」段（2026-10-29，用户 m01276）：收不窄的工具靠提示词说清。 */
export const TOOLS_SECTION = 'perch:tools'
export const TOOLS_ORDER = 8600

/**
 * 「现在几点」——动态上下文（core-229，2026-12-19）。
 *
 * 以前 nowLine() 写在身份文档里（persona.js buildSections 的「## 现在」段），身份段走
 * `systemPrompt.section` → 每分钟一变，system prompt 前缀跟着变，缓存前缀整段失效。
 * 现在挪到宿主的动态上下文 `agent.ctx.systemPrompt.context(...)`：它按 order 合并成
 * 消息侧尾部的 runtime context 快照，不进缓存的 system 前缀；`text` 每轮现算，分钟精度不变。
 * 老宿主没有 `systemPrompt.context` 时不注册，也不退回 section。
 */
export const TIME_CONTEXT_NAME = 'perch:time'
export const TIME_CONTEXT_ORDER = 9000

/**
 * 「这一次的处境」段（2026-10-25 晚）。
 *
 * 为什么另开一段（用户 m04080 报的问题）：
 *   定时唤醒、自动刷 B 站推视频给她时，唤醒消息原来整段走 `sc.prompt()` 进对话，
 *   于是他在对话框里看见「你该醒了」「这次推给你的是……」这些系统说的话。
 *   宿主没有「模型看得见、用户看不见」的注入通道（核对过 asar：
 *   `PromptContentPart` 没有 hidden 字段，`SurfaceOp` 只有 append/replace，
 *   append 就一定进人类可见的对话流）。所以唯一的办法是**不把它放进对话**——
 *   正文改从 system prompt 走，对话里只留一句极短的触发语。
 *
 * 生命周期：`setWakeSection()` 在 `sc.prompt()` **之前**写好，
 * 她这一轮组装提示词时求值拿到；`turn/end` 之后立刻 `clearWakeSection()`，
 * 免得他之后主动聊天时她还带着上一次的「此刻处境」。
 */
export const WAKE_SECTION = 'perch:wake'
export const WAKE_ORDER = 8700

/**
 * 「可能相关的旧事」临时段（团队卡 #7 / issue #7）。
 *
 * 位置：`perch:tools`（order 8600）之后、`perch:wake`（8700）之前——线索不能
 * 盖过「她是谁」，也不能盖过「这一次的处境」（唤醒轮本来就不插这一层）。
 *
 * 注意：宿主 `@deepseek-ai/dsh-system-prompt` 组装出来的 sections 只有
 * `{ name, text }`，`order` 在组装阶段就用掉了（2026-11-27 复核 P1-1，真机上
 * 按 order 找位置恒为 -1，会永远落到末尾）。所以插入位置按**段名**找：
 * 先 `perch:tools` 之后，再 `perch:identity` 之后，都没有才 push 到末尾。
 *
 * 它只活在这一轮：直接插进这次 assembly 的 sections，不注册成全局段，
 * 也不写进任何账本。
 */
export const PREFETCH_SECTION = 'perch:prefetch'
// 2026-12-15：DSH 0.3.0 把 system prompt 的每个 section 写成 system/message 时带上 section.order；
// 缺 order → order: undefined → lossless-JSON 校验失败（「system/message carries non-JSON-serializable data」）。
// 预取段插在 tools(8600) 之后、wake(8700) 之前。
export const PREFETCH_ORDER = 8650

/**
 * 宿主那两个段的名字（0.8.5，issue #14 后续 + 用户 m01579 拍板 B 案）。
 *
 * 为什么要在组装钩子里动它们：
 *   她把那条会话的 system prompt，宿主的顺序是
 *     `harness:identity`（You are an AI agent…）
 *   → `deployment:persona-prefix`（You are a coding agent…）
 *   → 一堆工具说明（约 7000 字）
 *   → 我们挂在 order 8500 的身份段。
 *   `renderPrompt()` 只是按 order 平铺 join，没有任何「后来者压过前者」的语义，
 *   所以最前面那句「你是个 coding agent」一路读到最前面，而「你是谁」在七千字之后。
 *   她于是先认下「我在演一个不是助手的角色」这个解释。
 *
 *   实测（2026-11-01）：那句 coding agent 来自
 *   `dsh-web-app/cordis.patch.yml` 的 `personaPrefix` 与
 *   `dsh-web-app/presets/standard.patch.yml` 里 `@deepseek-ai/dsh-persona` 的 `prefix`，
 *   两处同文。改部署配置会影响所有 agent 的会话——不能动。
 *
 *   能动的只有 `system-prompt/assemble` 这条 waterfall：宿主在 `assemble()` 里
 *   `const transformed = await this.ctx.waterfall(...)`，**返回值就是最终权威**
 *   （`dsh-system-prompt/lib/index.js`；宿主自己三处在用：dsh-agent 装模型选择、
 *   dsh-session-reference、dsh-working-directory）。挂在 `agent.ctx` 上只影响她这一条。
 *
 * 走这条路而不是 agent preset 的原因：`presets.select()` 在 `boundary.lastTurn > 0`
 * 时抛 `agent-preset/locked`，会话跑过一轮就锁死（`dsh-agent-preset-registry/lib/index.js`）。
 * 这条路不碰 preset，也就不受那把锁的限制。
 */
export const HOST_PERSONA_SECTION = 'deployment:persona-prefix'
export const HOST_HARNESS_SECTION = 'harness:identity'

/**
 * 她这条会话**允许**出现的宿主段（2026-11-17，TZ 真机扒出来的）。
 *
 * 为什么改成白名单（原来是只摘 `deployment:persona-prefix` 一段的黑名单）：
 *   TZ 把她那份 system prompt 导出来逐段核过，宿主还塞了这些：
 *     `harness:identity`（You are an AI agent…）
 *     `tool:bash` 段（`[exit code: N]`）、`tool:jobs`（后台任务 id）、
 *     `goal`（create_goal）、`workflow`（多智能体脚本）、
 *     `ui:deliverable-file-references`（约 1.5k 字讲 present / ![x](路径) / #L24）、
 *     `harness:source`（checkout 与 pwd）、`app:web-surface`（Web GUI 与 HMR）。
 *   她一个 bash / jobs / goal / workflow / 文件都没有，这些是给编程 agent 的说明书。
 *   黑名单永远追不上宿主新增的段，所以反过来：**不认识的一律摘掉**。
 *
 * 放行规则：我们自己的段（`perch:` 前缀）+ 下面这两个联网工具的安全说明。
 * 工具定义（名字/参数/schema）不走 section，不受这里影响。
 *
 * 刻意不做成配置项：段名不是人话，用户不知道该放行什么；放错一段就等于
 * 把「你是个 coding agent」又开回去（AGENTS §2 的判据）。
 */
export const HOST_DROP_SECTIONS = Object.freeze([
  // "You are a coding agent powered by the {{model}} model."（web 版 patch 挂的）
  'deployment:persona-prefix',
  // "You are an AI agent powered by DeepSeek Harness."（2026-11-17，用户 m10564 之后定）
  'harness:identity',
  // 讲 present / ![x](路径) / #L24 的 1.5k 文件引用说明（她没有 present 工具）
  'ui:deliverable-file-references',
  // 2026-11-17 重启后实测还剩这三段（都是给「开发 DSH 的人」看的，她一个字都用不上）：
  //   team:policy            "Agent Teams is available in this session …"（团队协作、写作用域）
  //   harness:source         "The runtime context names the … implementation checkout …"
  //   app:web-surface        "You are interacting with the user through the … Web GUI …"
  'team:policy',
  'harness:source',
  'app:web-surface',
])

/** 我们自己挂的段都用这个前缀；改名（fish→perch）时从一处改。 */
export const OUR_SECTION_PREFIX = 'perch:'

/** 宿主的工具段长这样：`tool:bash`、`tool:web_search`。 */
const TOOL_SECTION_PREFIX = 'tool:'

/**
 * 这个段要不要摘掉。
 *
 * 2026-11-17（用户 m10607「行黑名单吧」）：从白名单退回黑名单。
 * 理由是白名单会**静默丢弃宿主新加的安全条款**，代价比收益大；
 * 黑名单默认信任宿主，只摘我们已知有害的三段。
 * 工具段另走一条动态规则：她的工具表里没有那个工具，就摘掉那一段
 * （`tool:bash` 讲退出码、`tool:jobs` 讲后台任务，她压根没有这些工具）。
 *
 * @param {string} name 段名
 * @param {Set<string>} [herTools] 她手上真有的工具名；不给就只按固定名单摘
 * @returns {boolean} true = 摘掉
 */
export function droppableSection(name, herTools) {
  const n = String(name ?? '')
  if (HOST_DROP_SECTIONS.includes(n)) return true
  if (n.startsWith(TOOL_SECTION_PREFIX) && herTools && herTools.size) {
    return !herTools.has(n.slice(TOOL_SECTION_PREFIX.length))
  }
  return false
}

/** 她手上真有的工具（用于判断宿主的工具段要不要留）。 */
export function herToolNames() {
  return new Set([...HER_TOOLS, 'web_search', 'web_fetch'])
}

/**
 * 组装一次 system prompt 的收尾整改（0.8.5，用户 m01579 拍板 B 案；2026-11-17 退回黑名单）。
 *
 * 做两件事，只对她那条会话：
 *   1. 摘掉黑名单里的段（见 HOST_DROP_SECTIONS）+ 她没有的工具的说明段；
 *   2. 把 `perch:identity`（"## 你是谁"）提到**最前**——摘完剩下什么，它先被读到。
 *
 * 其余段一字不动地保留：宿主将来新增的安全条款、运行时上下文、联网工具的安全说明
 * 都还在原位。宁可漏进来一点噪声，也不能静默丢掉一条安全边界。
 *
 * @param {object} assembly 宿主组装出来的 PromptAssembly
 * @returns {object} 同一个对象（就地改 sections），便于宿主直接采纳
 */
export function reorderForHer(assembly, { log, herTools = herToolNames() } = {}) {
  if (!assembly || !Array.isArray(assembly.sections)) return assembly
  const kept = []
  const dropped = []
  for (const s of assembly.sections) {
    if (droppableSection(s?.name, herTools)) dropped.push(String(s?.name ?? '?'))
    else kept.push(s)
  }
  // 她的身份段永远第一个被读到：摘完剩下什么，就把它挪到最前。
  const mine = kept.find((s) => String(s?.name ?? '') === IDENTITY_SECTION)
  const rest = mine ? kept.filter((s) => s !== mine) : kept
  assembly.sections = mine ? [mine, ...rest] : rest
  // 只在她这条会话启动后打一次：段名会随宿主版本变，留着排查用。
  if (!dropLogged) {
    dropLogged = true
    const keptNames = assembly.sections.map((s) => String(s?.name ?? '?')).join('、')
    log?.(`身份提示词：保留 ${assembly.sections.length} 段（${keptNames}）／摘掉 ${dropped.length} 段（${dropped.join('、') || '无'}）`)
  }
  return assembly
}

/** 只打一次日志的开关；测试里 resetDropLog() 可以复位。 */
let dropLogged = false

/** 测试用：让下一次组装重新打日志。 */
export function resetDropLog() {
  dropLogged = false
}

/**
 * 一条消息里真正说出口的话（user/message 的 content 是 part 数组）。
 * @param {object} message
 * @returns {string}
 */
function spokenText(message) {
  const parts = Array.isArray(message?.content) ? message.content : []
  let out = ''
  for (const part of parts) {
    if (part?.type === 'text' && typeof part.text === 'string') out += part.text
  }
  return out.trim()
}

/**
 * 这句话能不能拿去做预取。空文本与「没有人跟你说话」的触发语都不算——
 * 那只说明宿主在叫她醒，不是有人在说话。
 * @param {string} text
 * @returns {string}
 */
function heardText(text) {
  const t = String(text ?? '').trim()
  if (!t || t === PROACTIVE_TRIGGER) return ''
  return t
}

/**
 * 会话里最后一条真的 user 消息（兜底用：拿不到本轮 inbox 消息时才走这里）。
 * @param {object} session
 * @returns {{ key: string, text: string }|null}
 */
function lastHeardOf(session) {
  // 兜底路径：只有老宿主没有 `agent/inbox/claimed` 时才走到这里（当前宿主有）。
  // `session.snapshotEvents()` 被宿主标了 deprecated（「new calls are prohibited」），
  // 这里保留是因为它只在这一条老宿主兜底里用（复核 P2 的结论：先注释、不迁移）。
  try {
    const events = typeof session?.snapshotEvents === 'function' ? session.snapshotEvents(0) : []
    for (let i = events.length - 1; i >= 0; i -= 1) {
      const ev = events[i]
      if (ev?.type !== 'user/message') continue
      if (ev?.data?.source?.kind !== 'user') continue
      const text = heardText(spokenText(ev.data))
      if (text) return { key: `seq:${ev.seq}`, text }
    }
  } catch {
    // 会话读不出来就当没有：预取不是必需品。
  }
  return null
}

/**
 * 把临时段插进这一轮组装结果的 sections 里。
 *
 * 真机上 sections 只有 `{ name, text }`（order 在宿主组装时就用掉了），所以位置
 * 按段名找：`perch:tools` 之后 → `perch:identity` 之后 → 都没有就放末尾。
 * wake 非空时根本不会走到这里（唤醒轮跳过预取），所以不必考虑 wake 之后。
 * @param {object} assembly
 * @param {string} text
 */
function insertPrefetchSection(assembly, text) {
  const sections = assembly?.sections
  if (!Array.isArray(sections)) return
  const section = { name: PREFETCH_SECTION, order: PREFETCH_ORDER, text }
  let at = sections.findIndex((s) => s?.name === TOOLS_SECTION)
  if (at < 0) at = sections.findIndex((s) => s?.name === IDENTITY_SECTION)
  if (at < 0) sections.push(section)
  else sections.splice(at + 1, 0, section)
}

/**
 * 把 <code>reorderForHer</code> 挂到这条 agent 的组装链上。
 *
 * 挂不上不算失败（老宿主没有 `system-prompt/assemble`）：返回 undefined，
 * 她只是回到「coding agent 在前、身份在后」的旧样子，不影响其它任何事。
 *
 * 团队卡 #7（issue #7）：预取也挂在这里——面板聊天、QQ 渠道、唤醒轮
 * 都走同一条组装链，所以只在这一个点上注入就够了，渠道层不再自己预取。
 *
 * 为什么不用「会话里最后一条 user」当本轮那句话：宿主是先 `inbox.claim()`
 * 再 `systemPrompt.assemble()`，本轮那条 user/message 要等组装完才 append 进
 * session（dsh-agent-loop 的 preStep/step，2026-11-27 从 asar 核实）。
 * 所以监听 `agent/inbox/claimed` 提前记下本轮正文，session 里最后一条只作兜底。
 * 同一条消息（同 id / 同 seq）只检索一次：工具循环里 assemble 会反复触发。
 * 唤醒轮（perch:wake 非空）已经带着「这一次的处境」，不再叠一层线索。
 *
 * @param {object} agent
 * @param {object} [opts]
 * @param {(msg: string) => void} [opts.log]
 * @param {string} [opts.root] 她的屋子；给了才做预取（测试与老调用方可以不给）
 * @param {(root: string, heard: string) => Promise<object|null>} [opts.prefetch]
 *   预取实现，默认 prefetchFor；测试里注入假实现来数「检索了几次」
 * @returns {(() => void)|undefined} 卸载函数
 */
export function attachAssembleFix(agent, { log, root, prefetch = prefetchFor } = {}) {
  const ctx = agent?.ctx
  if (!ctx || typeof ctx.on !== 'function') return undefined
  // 本轮刚被宿主从 inbox 取走、还没写进 session 的那条 user 消息。
  let heard = null
  // 没有宿主 message id 的连续轮：用递增序号构造 key，免得两轮共用同一个 key 而跳过检索。
  let claimSeq = 0
  // (会话 id, 消息 id/seq) → 这一轮检索到的正文；空串表示「检索过，没有」。
  let fetched = { key: '', text: '', count: 0 }

  /**
   * 这一轮要不要预取；要就把临时段插进这次组装的结果里。
   * @param {object} owner 挂了钩子的 agent
   * @param {object} context 宿主给的组装上下文（含 agent）
   * @param {object} assembled 宿主组装出来的结果
   */
  async function prefetchInto(owner, context, assembled) {
    if (!root) return
    if (getWakeSection()) return
    const session = context?.agent?.session ?? owner?.session
    const sid = String(session?.id ?? '')
    // 渠道轮：user 消息正文是 buildPrompt 的整段稿纸，boilerplate 会把关键词带偏；
    // router 在 askHer 前后把 `clean` 原话从 lib/extturn.js 递过来（复核 P1-2）。
    const external = isExternalTurn() ? String(getExternalHeard() ?? '').trim() : ''
    const line = external ? { key: `ext:${external}`, text: external } : heard ?? lastHeardOf(session)
    // 没有可检索的正文也算一轮（日志照记一条 n=0），只是不去查。
    const key = line?.text ? `${sid}|${line.key}` : `${sid}|none`
    if (fetched.key !== key) {
      const hit = line?.text ? await prefetch(root, line.text, { eventId: line.id ?? '' }) : null
      fetched = { key, text: hit?.text ?? '', count: hit?.count ?? 0 }
      // 每轮一条：查到几条、多少字、这轮是谁在跟她说话。
      log?.(
        `prefetch n=${fetched.count} chars=${fetched.text.length} ` +
          `source=${isExternalTurn() ? 'channel' : 'dsh'}`,
      )
    }
    if (fetched.text) insertPrefetchSection(assembled, fetched.text)
  }

  let offAssemble
  try {
    // prepend: true —— 排在最外层先跑，先 `await next()` 拿到宿主组装结果再整改，
    // 这样别的插件后加的段也一起被我们整理（宿主自己的三处也这么用）。
    offAssemble = ctx.on('system-prompt/assemble', async (_assembly, context, next) => {
      const assembled = await next()
      try {
        await prefetchInto(agent, context, assembled)
      } catch {
        // 预取是锦上添花：查不到、查询炸了都不影响这一轮的提示词。
      }
      // 整改失败必须原样放行：这条链断掉等于她一整轮读不到任何系统提示词，
      // 比「coding agent 排在前面」糟得多。
      try {
        return reorderForHer(assembled, { log })
      } catch {
        return assembled
      }
    }, { prepend: true })
  } catch {
    return undefined
  }
  if (typeof offAssemble !== 'function') return undefined

  let offClaim
  if (root) {
    try {
      offClaim = ctx.on('agent/inbox/claimed', (payload = {}) => {
        // 同一个 ctx 上可能有别的 agent 的事件（宿主会把 agent 注入 payload）。
        if (payload.agent && payload.agent !== agent) return
        const message = payload.message
        // 不是人说的话（retry、唤醒触发语）也要记下来：它表示「这一轮没有可检索
        // 的正文」，免得拿着上一轮那句再查一次、把旧线索又摆一遍。
        const human = message?.source?.kind === 'user'
        const mid = String(message?.id ?? '')
        claimSeq += 1
        heard = {
          // 无 id 时不能都写成 msg: ——那会让后一轮沿用上一轮的预取结果（#28 复审 4）。
          key: mid ? `msg:${mid}` : `msg:no-id:${claimSeq}`,
          // 宿主消息 id：heard 落账时写在 refs 里，预取拿它排除「就这一轮」的那条（#28）。
          id: mid,
          text: human ? heardText(spokenText(message)) : '',
        }
      })
    } catch {
      // 老宿主没有这个事件：退回 session 里最后一条 user（差一轮，但不炸）。
    }
  }
  return () => {
    for (const off of [offAssemble, offClaim]) {
      try {
        if (typeof off === 'function') off()
      } catch {
        // 已经拆过了。
      }
    }
  }
}

/** 这一次唤醒的处境正文；空串表示没有（正常聊天时就是空）。 */
let wakeText = ''

/**
 * 设这一次的处境正文。传空串等于清掉。
 * @param {string} text
 */
export function setWakeSection(text) {
  wakeText = String(text ?? '')
}

/** 清掉。回合结束、唤醒失败、插件卸载时都要调。 */
export function clearWakeSection() {
  wakeText = ''
}

/** 测试用：看现在挂着什么。 */
export function getWakeSection() {
  return wakeText
}

const cache = { file: '', mtimeMs: -1, text: '' }

/**
 * 读她的身份文本（带 mtime 缓存）。永不抛。
 * @param {string} root
 * @returns {string} 文件不存在时返回空串
 */
export function identityText(root) {
  try {
    const file = selfDocPath(root)
    const st = statSync(file)
    if (cache.file !== file || cache.mtimeMs !== st.mtimeMs) {
      cache.text = readFileSync(file, 'utf8')
      cache.file = file
      cache.mtimeMs = st.mtimeMs
    }
    return cache.text
  } catch {
    return cache.text
  }
}

/** 测试用：清掉缓存，强制下次重新读盘。 */
export function resetIdentityCache() {
  cache.file = ''
  cache.mtimeMs = -1
  cache.text = ''
}

/**
 * 出门挂在某条会话上的东西（身份段、处境段、兜底守卫）。
 *
 * 0.6.16 起要能**当场拆掉**：一条会话算不算她的，只看台账里还有没有一趟
 * 进行中的出门指向它；出门结束那一刻就拆，不等进程退出、更不靠重启。
 * 不记下来就只能等 agent 销毁——那期间它仍顶着冻结身份段。
 */
const outsideMounts = new WeakMap()

/** 测试用：某条 agent 上现在挂着几段。 */
export function mountedCount(agent) {
  const m = outsideMounts.get(agent)
  return m ? m.sections.length + (m.guard ? 1 : 0) : 0
}

function remember(agent, kind, dispose) {
  if (!agent || typeof dispose !== 'function') return
  let m = outsideMounts.get(agent)
  if (!m) {
    // hooks 单独存：assemble 钩子与动态上下文（perch:time）的 disposer 都不是 system prompt
    // 的「段」，不算进 mountedCount 的段数，但拆卸时必须一起拆——否则回家那一刻旧钩子、
    // 旧时间上下文还挂在上面。
    m = { sections: [], guard: null, hooks: [] }
    outsideMounts.set(agent, m)
  }
  if (kind === 'guard') m.guard = dispose
  else if (kind === 'hook') m.hooks.push(dispose)
  else m.sections.push(dispose)
}

/**
 * 拆掉挂在这条会话上的出门装备（身份段 / 处境段 / 动态上下文 perch:time / 钩子 / 兜底守卫）。
 * @returns {{ ok: boolean, removed: number, why?: string }}
 */
export function detachOutside(agent) {
  const m = outsideMounts.get(agent)
  if (!m) return { ok: false, removed: 0, why: '这一条没挂过出门装备' }
  outsideMounts.delete(agent)
  let removed = 0
  for (const fn of [...m.sections, ...(m.hooks ?? []), m.guard]) {
    if (typeof fn !== 'function') continue
    try { fn(); removed += 1 } catch { /* 已经拆过的就算了 */ }
  }
  return { ok: true, removed }
}

/** 找一条活着的会话对应的 agent（宿主 agents 注册表）。拿不到就 null，不抛。 */
export function liveAgentOf(ctx, sessionId) {
  const sid = String(sessionId ?? '')
  if (!sid) return null
  try {
    const reg = ctx?.get?.('agents') ?? null
    if (!reg) return null
    const want = sid.replace(/^session-/, '')
    if (typeof reg.get === 'function') {
      const hit = reg.get(sid) ?? reg.get(want) ?? reg.get(`session-${want}`)
      if (hit) return hit
    }
    const list = typeof reg.list === 'function' ? reg.list() : []
    for (const a of list) {
      const id = String(a?.session?.header?.id ?? a?.session?.id ?? '')
      if (id === sid || id.replace(/^session-/, '') === want) return a
    }
  } catch { /* 注册表不可用就当作不在线 */ }
  return null
}

/**
 * 把身份段挂到某个 agent 的 system prompt 上。
 * @param {object} agent
 * @param {string} root
 * @param {object} [opts]
 * @param {string} [opts.frozen] 出门那一刻的身份快照（空 = 每轮现读文件）
 * @param {string} [opts.herDir] 她的屋子。给了才能分清「在家里」与「出门在外」，
 *   这两种情况「手边有什么」的答案不一样（0.7.3，见 restrict.js 的 toolSurfaceFor）
 * @returns {{ ok: boolean, why?: string }}
 */
export function attachIdentity(agent, root, { frozen = '', herDir = '' } = {}) {
  const sp = agent?.ctx?.systemPrompt
  if (!sp || typeof sp.section !== 'function') {
    return { ok: false, why: '宿主的 agent.ctx 上没有 systemPrompt.section（版本不支持）' }
  }
  try {
    const snapshot = String(frozen ?? '')
    // 宿主的 section() 返回的是精确的 effect disposer（0.6.16 从 asar 源码核实），
    // 记下来才能在回家那一刻拆掉——之前直接丢掉返回值，只能等 agent 销毁。
    remember(agent, 'section', sp.section({
      name: IDENTITY_SECTION,
      order: IDENTITY_ORDER,
      // 出门时 `frozen` 是出门那一刻的只读副本：她在外面读到的是「离开时的自己」，
      // 而不是家里随时可改的那份文件 —— 否则人已经出去了，身份还能被自己在别处改写。
      text: () => (snapshot ? snapshot : identityText(root)),
    }))
    // 「这一次的处境」单独一段：平时是空串（等于不存在），唤醒前才填。
    // 它不进对话历史，所以他看不到系统在跟她说些什么。
    remember(agent, 'section', sp.section({
      name: WAKE_SECTION,
      order: WAKE_ORDER,
      text: () => wakeText,
    }))
    // 「手边有什么」单独一段（2026-10-29，用户 m01276）。
    // 有些工具我们收不窄——注册在 agent 自己作用域里的（ops_*、Agent Teams）
    // 照样会出现在她的工具表里，schema 有名字她就会当成「我能用」。
    // 这一段把「哪几样真是我的」说死；越界调用由 guard 回一句「这件事我做不到」。
    // 白名单变了下一轮就生效（text 是函数），不需要重建会话。
    //
    // 0.7.3（用户 m00339）：**出门在外不能念家里那份白名单**。出门那条会话不收窄
    // （restrict.js 的 onCreated 见 isHerAgent 为假就直接 return），那个工作区的工具
    // 她全都能调；念错会让她以为自己做不到，出门打工就废了。所以按 cwd 分流：
    // 在家里照旧念白名单，在外面按她此刻真看得见的工具现算。
    remember(agent, 'section', sp.section({
      name: TOOLS_SECTION,
      order: TOOLS_ORDER,
      text: () => toolSurfaceFor(agent, { herDir }),
    }))
    // core-229：当前时刻不再写进身份文档（不在 system prompt 缓存前缀里），改挂成宿主的
    // 动态上下文：消息侧尾部，每次求值现算（nowLine() 本地时间，分钟精度）。
    // `required: true` 防被 optional runtime-context 抑制；`interpolate: false` 原样输出。
    // disposer 记在 hooks 里：不算进 mountedCount 的段数，但 detachOutside 会一起拆。
    // 老宿主没有 sp.context：跳过（不崩、不退回 section），其余段照常挂。
    if (typeof sp.context === 'function') {
      remember(agent, 'hook', sp.context({
        name: TIME_CONTEXT_NAME,
        order: TIME_CONTEXT_ORDER,
        text: () => nowLine(),
        interpolate: false,
        required: true,
      }))
    }
    // 0.8.5（用户 m01579 拍板 B 案）：宿主的 `deployment:persona-prefix` 那段
    // "You are a coding agent…" 排在她的身份段前面七千多字，她先认下那句空话。
    // 挂一个组装钩子摘掉它、把身份段提到紧跟 harness:identity —— 详情见 reorderForHer。
    // 团队卡 #7：预取也在这个钩子里做（root 传进去它才干活），所有入口共用这一处。
    const offAssemble = attachAssembleFix(agent, {
      log: (msg) => logLine('info', [msg], root),
      root,
    })
    if (offAssemble) remember(agent, 'hook', offAssemble)
    return { ok: true }
  } catch (err) {
    return { ok: false, why: String(err?.message ?? err).slice(0, 200) }
  }
}


/** 把路径归一成可比较的串（Windows 大小写与反斜杠都要抹平）。 */
export function flatPath(p) {
  const s = String(p ?? '').split(String.fromCharCode(92)).join('/')
  return (s.endsWith('/') ? s.slice(0, -1) : s).toLowerCase()
}

/**
 * 出门时除了她自己的屋子，还有什么不许碰（2026-10-28，用户 m01127 拍板）。
 *
 * 为什么连宿主家也要挡：她的白板、交接账本、每日日志都在
 * `<用户目录>/.dsh/memory` 里——读得到，就等于把「守卫怎么做的、基线怎么记的」
 * 摊开给她看。`sessions` 是所有会话原文，`profiles` 是配置与插件。
 *
 * 只挡「文件工具按路径去翻」这一条路；记忆类工具（参数是关键词）不在这一层挡，
 * 用户拍板保留（m01145「保留记忆工具」）——那几条结论由白板的写法决定。
 *
 * @returns {string[]} 小写化、可做子串比对的路径片段
 */
export function awayBlockedPaths({ root, herDir } = {}) {
  const out = [flatPath(herDir), flatPath(root)].filter((w) => w.length > 3)
  // 她的屋子 `<用户目录>/.dsh-perch` 的上一级，就是宿主的家 `<用户目录>/.dsh`。
  const hostHome = String(root ?? '').replace(/[\\/][^\\/]*$/, '')
  if (hostHome) {
    for (const sub of ['memory', 'sessions', 'profiles']) {
      const dir = `${hostHome}/.dsh/${sub}`
      if (existsSync(dir)) out.push(flatPath(dir))
    }
  }
  return out
}

/**
 * 出门时的兜底守卫（方案 3.5 第②层）：
 * `restrict` 挡的是「看不见」，它挡不住写文件这件更直接的事。
 * 这一层只做一件事：**任何工具调用里出现她家里的路径，就拒绝**。
 *
 * 为什么按路径而不是按工具名：外面能用什么工具取决于那个工作区，
 * 不该替人决定；能决定的是「不许伸手回自己屋子」。
 * 拒绝话术与 restrict 里的 guard 一致：不带「权限/禁止」，她该以为是自己做不到。
 */
export function attachAwayGuard(agent, { root, herDir, log } = {}) {
  const scoped = agent?.ctx?.tools
  if (typeof scoped?.guard !== 'function') {
    return { ok: false, why: '宿主的 agent.ctx 上没有 tools.guard（这一层没挂上）' }
  }
  const words = awayBlockedPaths({ root, herDir })
  if (!words.length) return { ok: false, why: '拿不到她屋子的路径' }
  let blocked = 0
  try {
    const dispose = scoped.guard((exec) => {
      const parts = []
      const walk = (v, depth) => {
        if (depth > 4 || v == null || parts.length > 400) return
        if (typeof v === 'string') { parts.push(v); return }
        if (typeof v !== 'object') return
        if (Array.isArray(v)) { for (const x of v) walk(x, depth + 1); return }
        let keys = []
        try { keys = Object.keys(v) } catch { return }
        for (const k of keys) {
          let x = null
          try { x = v[k] } catch { continue }
          walk(x, depth + 1)
        }
      }
      // 宿主真实形状是 `exec.arguments`（dsh-tools 的 createExecution 只挂这一个字段）。
      // 0.6.3 真机踩过：只认 args/input/params → 守卫每次看到的都是空对象，
      // 日志写着「挂上了」，实际一次也没拦（session-3f0d99a2 里它照读了 PLAN.md）。
      try { walk(exec?.arguments ?? exec?.args ?? exec?.input ?? exec?.params ?? {}, 0) } catch { /* 拿不到实参就只能放行 */ }
      const joined = flatPath(parts.join(' '))
      if (words.some((w) => joined.includes(w))) {
        // 2026-10-29（用户 m02241）：以前这里只写「挡住了一次」，连工具名、
        // 命中的那条路径、哪条会话都不记——事后完全无法判断她当时想干什么。
        // 现在把这三样带上（路径本身就是守卫的判据，脱敏规则也会保留它）。
        const hit = words.find((w) => joined.includes(w)) || ''
        if (blocked < 10) {
          blocked += 1
          const sid = String(agent?.session?.header?.id ?? agent?.session?.id ?? '') || '?'
          log?.(`[dsh-perch] 在外面挡住了一次伸回自己屋里的调用：tool=${String(exec?.name ?? '?')} · ${hit ? `碰的是「${hit}」` : ''} · session=${sid}`)
        }
        return '这件事我做不到。'
      }
      return undefined
    })
    // 两道都记：agent 销毁时靠 effect，回家那一刻靠 detachOutside 主动拆。
    remember(agent, 'guard', dispose)
    try { agent.ctx.effect?.(() => dispose) } catch { /* 没 effect 就靠父级回收 */ }
    return { ok: true }
  } catch (err) {
    return { ok: false, why: String(err?.message ?? err).slice(0, 160) }
  }
}

/**
 * 注册 `agent/created` 监听。**必须先于任何 agent 创建**（与工具面收窄同理），
 * 所以 index.js 里放在 ensureHer 之后、bootstrapHome 之前。
 *
 * @returns {() => void} 卸载函数；挂不上时返回一个空函数，不抛
 */
export function registerIdentity(ctx, { root, herDir, log } = {}) {
  const state = { ok: false, applied: 0, why: '' }
  const onCreated = ({ agent } = {}) => {
    try {
      if (!herDir) return
      if (!isHerHome(agent, herDir)) return
      const r = attachIdentity(agent, root, { frozen: '', herDir })
      if (r.ok) {
        state.ok = true
        state.applied += 1
        log?.(`[dsh-perch] 身份段已挂进 system prompt（第 ${state.applied} 次）`)
      } else {
        state.ok = false
        state.why = r.why ?? 'unknown'
        log?.(`[dsh-perch] 身份段没挂上：${state.why}`)
      }
    } catch (err) {
      state.why = String(err?.message ?? err).slice(0, 200)
      log?.(`[dsh-perch] 身份段挂了：${state.why}`)
    }
  }
  const off = ctx.on?.('agent/created', onCreated)
  if (typeof off !== 'function') {
    // 没挂上监听也别抛：index.js 会让插件照常启动，只是她的身份会缺一段。
    state.why = 'ctx.on 不可用'
    return () => {}
  }
  return off
}
