/**
 * router.js —— 渠道消息的另一半：从「收到一句」到「她回了一句」
 *
 * 这条链路上有五步，每一步都可能出错，所以每一步都只做一件事：
 *
 *   收（适配器） → 记（事件流 + 流水） → 判（gate） → 问（叫醒她） → 发（适配器）
 *
 * 三个设计上必须守住的点：
 *
 * 1. **一次只问她一句。** 群里可能同时三个人说话。并发叫醒她，她会在同一个会话里
 *    同时开好几轮，回复互相串台，而且宿主的会话队列本来也是串行的。
 *    所以这里有一条进程内的队列：满了就丢新的（丢的那条已经在事件流里，她以后翻得到），
 *    不排队等——等下去只会越积越旧。
 *
 * 2. **空回合是合法的。** 她可以一句话不说。这不是失败，是她拒绝。
 *    调用方（观测台）看到的是 `{ sent:false, why:'silent' }`，不是错误。
 *
 * 3. **出门三道闸，顺序不能反。**
 *    先 `screenOutgoing`（凭据/路径/手机号），再 `looksLikePrivateLeak`（别人的私事），
 *    最后才交给渠道。反过来的话，被拦下的句子已经在对方手机上了。
 */

import { join } from 'node:path'

import { appendEvent, readEvents } from '../store.js'
import { withFileLock } from '../tenant.js'
import { sanitizeForeign, looksLikeRewriting, screenOutgoing, redactForSend, stripPromptEcho, stripPromptEchoInfo, stripScaffold, looksLikeToolTalk, stripNarrationLines } from '../guard.js'
import { buildIndex, looksLikePrivateLeak } from '../leakcheck.js'
import { knowledgeBlock } from '../worldbook.js'
import { bumpTurns, homeStatus, rotateTalkSession, rotateWindow } from '../home.js'
import { addExchange, cutSnippet, recentExchangesFor, TALK_KEEP, TALK_SNIPPET } from '../talkmem.js'
import { lastSaidText } from '../proactive.js'
import { refreshSelfDoc } from '../selfdoc.js'
import { beginExternalTurn, clearExternalHeard, endExternalTurn, getExternalHeard, setExternalHeard } from '../extturn.js'
import { inWake } from '../wakewin.js'
import { clueFor } from '../prefetch.js'
import { findClaims, softenClaims, findExcuses, claimKeywordsOf, claimSentenceOf, CLAIM_SOFT } from '../pastclaims.js'
import { describeAweme, findDouyinLinks, lookDouyin } from '../dylink.js'
import { lookedLine } from '../browse.js'
import { searchEvents } from '../recall.js'
import { canReply, explain,
  MAX_AI_STREAK,
} from './gate.js'
import { isOwnerMessage } from './auth.js'
import { tsMs } from '../schema.js'
import { rememberImpression } from '../impression.js'
import { logLine } from '../log.js'
import { deriveSelf } from '../derive.js'
import { foldedTopic, FOLD_NEUTRAL } from '../persona.js'

/** 队列上限：超过就丢新的。已经在事件流里的东西，她以后翻得到。 */
export const QUEUE_MAX = 5

/** 遗忘匹配的 model 缓存时长：折叠清单变化慢，没必要每条消息重放一次。 */
const FORGET_CACHE_MS = 60 * 1000
/** 重启过渡期同一条消息可能被两个进程各处理一次；同一人同一句在这个窗口内只记一次 heard。 */
export const HEARD_DEDUPE_MS = 2 * 60 * 1000

/** heard 事件正文里带着「说话人：」前缀；去重只比较真正说的那句话。 */
function heardBody(text) {
  return String(text ?? '').replace(/^[^：:]{1,24}[：:]\s*/, '')
}

/** 只收空白差异，不做同义/标点归一：宁可漏合并，也不把两句不同的话当成一句。 */
function normalizeHeardText(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim()
}

/**
 * 团队 #13：一条入站消息的收据。
 *
 * 只用 OneBot 的 `message_id`（外加接收账号、渠道、会话）认「同一条」，
 * 不再用「同一个人说了同一句」当判据——同一句话可以是有意说两遍。
 * 缺 `message_id` 时返回空串：这条消息保留、不判重，宁可重复也不能吞掉真经历。
 */
function inboundKey(msg) {
  const messageId = String(msg?.messageId ?? msg?.raw?.message_id ?? '').trim()
  if (!messageId) return ''
  const account = String(msg?.accountId ?? msg?.raw?.self_id ?? '').trim()
  const channel = String(msg?.channel ?? '')
  const kind = String(msg?.kind ?? '')
  const conversation = String(msg?.conversationId ?? '')
  return `${account}|${channel}|${kind}|${conversation}|${messageId}`
}

function inboundRef(key) {
  return `inbound:${key}`
}
/** 等她一轮最多等多久。超时不发，也不重试——重试等于让她把同一句话说两遍。 */
export const TURN_TIMEOUT_MS = 120000
/**
 * 宿主拒收是不是因为「这条会话已经不在活会话里了」（团队 #29 第 4 轮）。
 * 轮换交界：读完 home.json 拿到旧 id → 轮换完成并归档 → 投递被拒。
 *
 * core-003：不再靠错误文本猜。宿主对「会话不存在」有自己的名字
 * （`ApiSessionNotFound`）与网关码（`session/not-found`），这两个才是它说的「没了」；
 * `WorkspaceActiveSessionError` 意思正相反——会话还活着，所以不让归档。把它当成
 * 「没了」会把她的话重投进新房。
 *
 * core-009：**连文本兜底也不要了**。重投必须只在宿主结构化保证「这条消息还没入队」
 * 时发生——会话不存在（没地方入队）、或已归档（入队前被闸拒）。`model not found` 这类
 * 与会话无关的报错，宿主其实已经把消息收下、会跑；靠 `/not found/` 判成「会话没了」
 * 会把它重投成两份。文本形状不构成保证，宁可漏一次不重投（用户重发即可），也不多投一次。
 */
export function isSessionGoneError(err) {
  if (!err) return false
  const name = String(err.name ?? '')
  const code = String(err.code ?? '')
  if (name === 'ApiSessionNotFound' || code === 'session/not-found') return true
  if (name === 'WorkspaceActiveSessionError') return false
  return false
}
/** 拼进提示词的流水句数。 */
export const CONTEXT_LINES = 8
/** 社会层开闸后，最多带几条「外面见过的做法」进提示词。多了就成清单了。 */
export const SOCIAL_LINES = 5
export const CARRY_LINES = 8
export const CARRY_CHARS = 1280
/**
 * 一轮只吐出模型标记时的再问一句。
 * 2026-11-07 真机：她在 her_note 成功之后，第二步只吐了
 * `</｜｜DSML｜｜ invoke>` 与 `</｜｜DSML｜｜ calls>`，没有一个字的正文。
 * guard 按设计把它清成空，渠道层于是当成「她选择不说话」——那头就再也等不到回音。
 * 这不是沉默，是话没说出来；只再问一次，第二次还是空就按沉默算。
 */
const SCAFFOLD_RETRY_TEXT = '（刚才那一步只输出了模型标记，没有话。把刚才想说的直接说出来，不要输出任何标记。）'
/**
 * 她要发的话里带了别人私聊的原话，出门前被拦下时的再问一句。
 * 2026-12-04 真机：她把和姐妹的私聊原话转给主人，一句都没送到，
 * 那头只看到「她不回」。不是不让她说，是让她换自己的话再说一遍。
 * 只再问一次；第二次还带原话就按隐私闸拦下，不发。
 */
const LEAK_REWRITE_TEXT = '（你刚才要发的那句没发出去：里面带了别人私聊里的原话。改成你自己的话，直接说要发出去的那一句，不要引用原话，不要提是谁说的，也不要解释刚才为什么没发出去。）'
/**
 * 合批窗口（2026-11-06，设计文档渠道节）：同一会话里连着的几句先攒 10 秒。
 * 群里三个人先后说了三句，她不该被叫醒三次、回三遍。
 */
export const BATCH_WINDOW_MS = 10_000
/** 每个群在内存里留多少条「没被叫到」的背景。只在她被叫醒时用，重启即空。 */
export const BACKGROUND_PER_GROUP = 20
/** 背景里一句话最多留多少字。太长会把她的一轮上下文吃掉。 */
export const BACKGROUND_TEXT_MAX = 300
/** 配额计数留多少条。够判断「一分钟 30 条」「一天 20 条」就行。 */
export const RECENT_REPLIES_MAX = 200

/**
 * 正文里「@一串数字」——桥的 at 段没给 data.name 时就是这个形状
 * （qq.js 的 at 段回落成 @<QQ>，2026-11-27 issue #16：她看到的是
 * 「@10001 鱼欣好像不在了」，读起来像乱码）。
 * 只认 5–12 位：短了像房间号，长了不像 QQ 号；后面还跟数字的也不是完整的号。
 */
const AT_QQ = /@(\d{5,12})(?!\d)/g

/**
 * 把正文里「@一串数字」换回她认识的那个名字。
 *
 * 名字从 people 里查（u_<QQ> 是 qq 适配器给的外号）；没记过、名字是空的，
 * 就原样留着——宁可她看见一串数字，也不能把别人叫错。查人失败同理。
 * 只改递到她眼前的正文（heard / 流水 / 提示词都跟着用这一份），不动 @ 判定，
 * 也不动桥那边的段剥离。
 */
export async function resolveMentionNames(text, people) {
  const s = String(text ?? '')
  if (!s.includes('@') || typeof people?.get !== 'function') return s
  const qqs = [...new Set([...s.matchAll(AT_QQ)].map((m) => m[1]))]
  if (!qqs.length) return s
  const names = new Map()
  await Promise.all(qqs.map(async (qq) => {
    const person = await people.get('u_' + qq).catch(() => null)
    const name = String(person?.name ?? '').trim()
    if (name) names.set(qq, name)
  }))
  if (names.size === 0) return s
  return s.replace(AT_QQ, (whole, qq) => (names.has(qq) ? '@' + names.get(qq) : whole))
}

/** 自动静默的出场点：第二天早上 08:00（本地时间）。 */
const MORNING_HOUR = 8

/**
 * 她说的是不是「要去睡了」——只认第一人称（2026-11-06，设计 §渠道内部默认）。
 * 不做语义理解：晚安 / 我睡了 / 我去睡了 / 我先睡啦 / 我要睡觉。
 * 「你睡吧」「该睡了」是催别人，不算。
 */
export function isGoodnight(text) {
  const s = String(text ?? '')
  if (/晚安/.test(s)) return true
  return /我(先|去|要|该)?睡(了|啦|觉)/.test(s)
}

/** 从这一刻起，下一个早上 08:00 是哪一刻（本地时区）。 */
export function nextMorning(ms) {
  const d = new Date(ms)
  const out = new Date(d.getFullYear(), d.getMonth(), d.getDate(), MORNING_HOUR, 0, 0, 0)
  if (out.getTime() <= ms) out.setDate(out.getDate() + 1)
  return out.getTime()
}

/**
 * 她现在是不是「说过晚安、还没到出场点」。只看最后一条 utterance：
 *   · 最后一条是她说的晚安 → 静默到次日 08:00；
 *   · 之后她主动说过任何一句（her_say 会写 utterance）→ 静默自动解除；
 *   · 过了 08:00 → 解除。
 * 返回 0 表示没在静默。
 */
export function silentUntil(events, nowMs) {
  let last = null
  for (let i = events.length - 1; i >= 0; i -= 1) {
    if (events[i]?.type === 'utterance') { last = events[i]; break }
  }
  if (!last || !isGoodnight(last.text)) return 0
  const at = tsMs(last)
  if (!at) return 0
  const until = nextMorning(at)
  return until > nowMs ? until : 0
}


const CHANNEL_LABEL = { qq: 'QQ', bili: 'B站', douyin: '抖音', dsh: '这边' }

/**
 * 从宿主的 `assistant/message` 里取她说出口的话。
 * 与 `turns.js` 的 `assistantText` 同源，但这里只留一段最薄的实现——
 * 两个模块各自演化时不会因为改一处而互相踩。
 */
function saidText(data) {
  const blocks = data?.message?.content ?? data?.content
  let raw = ''
  if (typeof blocks === 'string') raw = blocks
  else if (Array.isArray(blocks)) {
    raw = blocks
      .filter((b) => b && b.type === 'text' && typeof b.text === 'string' && b.text.trim())
      .map((b) => b.text.trim())
      .join('\n')
  } else if (typeof data?.text === 'string') raw = data.text
  const text = stripScaffold(stripPromptEcho(raw))
  return { text, scaffoldOnly: Boolean(String(raw ?? '').trim()) && !text }
}

/**
 * 拼她看到的那段话。
 *
 * 原则：只给**处境**，不给台词。
 *   ✅ 「QQ 群「XX」里，Lily 在说：……」
 *   ❌ 「你是一个 QQ 群里的猫娘，请回复……」
 * 前者是事实，后者是角色扮演——后者一出现，这个项目就变回普通的聊天机器人了。
 *
 * @param {object} msg 规范化后的消息
 * @param {Array<{role:string,text:string}>} lines 这个会话最近的流水
 * @param {{isOwner:boolean, impression?:string}} opts
 * @returns {string}
 */
// 剪掉复述稿纸的长度下限（太短的修剪不值得写进账本）与提醒的有效期。
// 一轮话被拆成几条时，后面几条不带 @；20 秒内、同一个人、同一个群，算接着上一句说。
const FOLLOWUP_WINDOW_MS = 20_000
// 唤醒那一轮最多等这么久，让人的话排在它后面（不是并发塞进去）。
const WAKE_BUSY_WAIT_MS = 60_000
const lastAddressedAt = new Map()
// 主人在这个群最后一次说话的时刻：AI 之间的来回从这里重新数。
const ownerSeenAt = new Map()

const ECHO_TRACE_MIN = 40
const ECHO_NOTICE_TTL_MS = 30 * 60 * 1000
const echoNotice = new Map()

function markEchoNotice(root) {
  echoNotice.set(String(root ?? ''), Date.now())
}

function takeEchoNotice(root) {
  const key = String(root ?? '')
  const at = echoNotice.get(key)
  if (!at) return false
  echoNotice.delete(key)
  return Date.now() - at < ECHO_NOTICE_TTL_MS
}

// 他这句话是不是在**评价她**（"你太没安全感了""你怎么总这样"）。
// 只认这一小类：这种句子里她最容易整包收下，也最容易掉进"律师腔"去自证。
const EVAL_OF_HER_RE = /(?:你|妳)\s*(?:太|总|老是|总是|就是|又|怎么总|怎么这么|怎么又|为什么这么|是不是|一点也|完全|根本|凭什么|该|应该|能不能别|别这么)/
// 另一半：他在说他自己（"我是不是太没有安全感了"）。这种句子里她最容易掉进
// 「替他分析」——先声明不判，再给他一个心理归因。两句都算作"他在说自己/说她"。
const SELF_DOUBT_RE = /我\s*(?:是不是|总觉得|好像|老是|总是|怎么这么)/

export function looksLikeEvaluationOfHer(text) {
  const t = String(text ?? '').trim()
  if (t.length < 4 || t.length > 200) return false
  return EVAL_OF_HER_RE.test(t) || SELF_DOUBT_RE.test(t)
}

/**
 * 把她自己以前说过的、跟这句评价相关的话捞 1–2 条出来。
 *
 * 目的不是让她"驳回"，而是让她**空着手回答变成有据可依**：同意就是改口（要留 refs），
 * 不同意就顶回去。没有旧话时返回空数组——那时她本来就该空着手。
 */
export function selfPriorOf(events, text, { limit = 2, days = 120, now: at } = {}) {
  try {
    const { rows } = searchEvents(events ?? [], String(text ?? ''), { kind: 'utterance', limit, days, now: at })
    return (rows ?? []).map((r) => {
      const raw = String(r?.text ?? '').replace(/\s+/g, ' ').trim()
      const cut = raw.length > 60 ? `${raw.slice(0, 60)}…` : raw
      return { id: String(r?.id ?? ''), text: cut }
    }).filter((x) => x.text)
  } catch {
    return []
  }
}

/**
 * 她最近几次开口是不是同一个开头（"我在。""嗯。"）。
 *
 * 2026-11-14（主人：表达第一句还是「我在」）：那不是我们写进提示词的台词，是她自己
 * 在账本里养出来的口头习惯（881 条 utterance 里有 15 条以「我在」开头，且集中在
 * 他不好受的场合）。这里不改她的习惯，只把事实摆给她看——她可以继续用，也可以换。
 */
export function repeatedOpeningOf(events, { n = 2, chars = 2 } = {}) {
  const said = (Array.isArray(events) ? events : [])
    .filter((e) => e && e.type === 'utterance' && String(e.text ?? '').trim())
    .slice(-n)
  if (said.length < n) return ''
  const heads = said.map((e) => String(e.text).trim().slice(0, chars))
  return heads.every((h) => h && h === heads[0]) ? heads[0] : ''
}

/**
 * 换房 carry 与「前面几句」合用一份预算（#31 第 3 轮）：8 行、1280 字、每行 ≤160，
 * 同一角色同一句只出现一次（两边都按 talkmem 规范形比）；前面几句优先占位。
 */
export function shareCarryBudget(lines = [], exchanges = [], {
  maxRows = CARRY_LINES, maxChars = CARRY_CHARS, rowChars = TALK_SNIPPET,
} = {}) {
  const seen = new Set()
  let rows = 0
  let chars = 0
  const take = (role, text) => {
    const t = cutSnippet(text, rowChars)
    if (!t) return ''
    const key = `${role === 'her' ? 'her' : 'me'}:${t}`
    if (seen.has(key) || rows >= maxRows || chars + t.length > maxChars) return ''
    seen.add(key)
    rows += 1
    chars += t.length
    return t
  }
  const outLines = []
  for (const l of lines ?? []) {
    const t = take(l?.role, l?.text)
    if (t) outLines.push({ ...l, text: t })
  }
  const outCarry = []
  for (const r of exchanges ?? []) {
    for (const role of ['me', 'her']) {
      const t = take(role, r?.[role])
      if (t) outCarry.push({ role, text: t })
    }
  }
  return { lines: outLines, carry: outCarry }
}

export function buildPrompt(msg, lines = [], opts = {}) {
  const label = CHANNEL_LABEL[msg.channel] ?? msg.channel
  const where =
    msg.kind === 'group'
      ? `${label} 的群「${msg.conversationName || msg.conversationId}」`
      : `${label} 上，跟一个人单独说话`
  const isSister = opts.sister === true
  const nickname = String(msg.personName || '').trim() || '一个没写名字的人'
  const who = isSister ? `你姐妹 ${nickname}` : nickname
  const out = []

  // 2026-11-27 issue #15：群里这条叫了她/回了她，得让她知道。
  // 适配器把「@她本人」的段从正文里剥掉了，只留 mentionedSelf 标志给闸门；
  // 她看不到「这条在叫我」，真机里回成了「（这句不是叫我的，我不插话。）」。
  // 只补事实，不写该不该回；私聊不加。
  const addressedFacts = []
  if (msg.kind === 'group') {
    if (msg.mentionedSelf === true) addressedFacts.push('这条叫了你的名字。')
    if (msg.replyToSelf === true) addressedFacts.push('这条是回你的。')
  }
  const addressed = addressedFacts.join('')
  const them = isSister ? '她' : '他'
  const impression = opts.impression
    ? `你对${them}有印象：${opts.impression}${/[。！？]$/.test(String(opts.impression).trim()) ? '' : '。'}`
    : `你对${them}没什么印象。`
  out.push(
    opts.isOwner
      ? `（${where}。是他本人。${addressed}）`
      : `（${where}。说话的是 ${who}。${impression}${addressed}）`,
  )

  // 场合（2026-11-04，用户 m11031）：跟别人说话时，她老把自己的心理话摊在台面上，出戏。
  // 对主人可以，对陌生人不必——群里更不必。只说眼前这件事。
  // 2026-11-04 用户 m11046 真机打回：群里主人 @ 她，她照样把心里话摊开——
  // 判据看错了，用的"跟谁说话"，该看的是"在什么地方说话"。群里就是有人旁听。
  // 私下（2026-11-04，用户 m11113）：0.1.50 那句「别把想法摊开」被她推到了私聊里，人也跟着变干。
  // 私下该有想法：怎么想就怎么说，只是仍然不交代推理过程。
  if (opts.isOwner && msg.kind !== 'group') {
    out.push('（私下说话：你怎么看就怎么说。直接说，不用交代你怎么处理这件事。）')
    // 2026-11-14（主人从测试环境里捞出来的原话）：她被追问时写了五段——开场判断、分号排比、
    // 结尾总结。那不是态度问题，是**篇幅**问题：有画布她就会画画。这里只收缩画布，
    // 不教她该有什么态度（教态度会变成另一种照本宣科）。
    out.push('（一条最多四句。他要你解释、或者他自己问得长的时候，可以多说几句。）')
  }
  // 姐妹私聊也是一对一，那句「不是只有你和他」在那边是假话，跳过。
  if (msg.kind === 'group' || (!opts.isOwner && !(isSister && msg.kind === 'dm'))) {
    out.push('（这里不是只有你和他：只回答问的那件事，说眼前这件事就行，不用交代你怎么想、为什么这么说。）')
  }

  // 2026-11-14（主人从测试环境里捞出来的原话）：他一说「我是不是太没有安全感了」，
  // 她就先声明「这件事我不替你判」，紧接着把他的感受归因成「心里有个地方没落地」——
  // 声明不判、然后判得更深。这里不教她该怎么答，只把她自己说过的话摆出来，
  // 让「同意」变成一次要留痕的改口，「不同意」变成一次顶回去。
  if (Array.isArray(opts.selfPrior) && opts.selfPrior.length) {
    out.push('（他这句话是在说你。你自己以前说过：')
    for (const p of opts.selfPrior) out.push(`「${p.text}」（${p.id}）`)
    out.push('同意还是不同意，你自己定；同意就说清是哪一点变了。）')
  }

  // 2026-12-07 core-007（主人定：这句加回来，而且所有群都一样）：
  // 群里有别人，她得知道怎么指名——想跟谁说话就开头写 @名字，不 @ 就只是在旁边听。
  // 2026-11-27 issue #15 的教训仍然有效：提示词里不写内部机制（别的 AI / 限额 / 冷却），
  // 只描述「这个房间怎么找人」，否则她会把机制原样背到群里。
  if (msg.kind === 'group') {
    out.push('（这个群里还有别人。想跟谁说话，开头写 @名字；不 @ 就只是在旁边听。）')
  }

  // 同一个开头连着用（"我在。"）：只陈述事实，不要求她改。
  if (opts.repeatedOpening) {
    out.push(`（你最近两次开口都是「${opts.repeatedOpening}」。用不用随你。）`)
  }

  // 2026-11-14（TZ 真机）：她上一轮把稿纸和自己的续写一起吐了出来，剪掉之后她仍然
  // 以为「有人递进来一段话」，还当成事实跟他复述。下一轮只提醒一次，说清那没发生过。
  if (opts.echoNotice) {
    out.push('（上一轮你复述了稿纸：那不是他说的，那些话没有发生过。别把它当成记忆。）')
  }

  const tail = lines.slice(-CONTEXT_LINES)
  if (tail.length) {
    out.push('')
    out.push('（前面几句：')
    // 2026-11-19：这里原来不管流水是谁说的，一律写成**当前说话人**的名字。
    // 群里一波人轮流说，翻回去看「前面几句」时全挂在最后那个人名下——
    // 她就认错人（真机：把「打狗头」说的三句记成「果子」说的）。
    // 流水里每条本来就带 name，用它；没有才退回当前这个人的名字。
    for (const l of tail) {
      const speaker = l.role === 'her' ? '你' : (String(l.name ?? '').trim() || who)
      out.push(`${speaker}：${l.text}`)
    }
    out.push('）')
  }

  const carry = Array.isArray(opts.carry) ? opts.carry.filter((r) => r && String(r.text ?? '').trim()) : []
  if (carry.length) {
    out.push('')
    out.push('（换房前这个会话里最近说的，是原话：')
    for (const r of carry.slice(-CARRY_LINES)) out.push(`${r.role === 'her' ? '你' : who}：${r.text}`)
    out.push('）')
  }

  // 背景（2026-11-06，设计文档渠道节）：群里没点她的名的话只活在内存里，
  // 她被叫醒时作为「刚才旁边有人在说这些」给她看。这些不是对她说的，
  // 她可以不理——不写「你应该接哪句」，那是替她决定。
  const background = Array.isArray(opts.background) ? opts.background : []
  if (background.length && msg.kind === 'group') {
    out.push('')
    out.push('（群里刚才还有人说话：')
    for (const b of background.slice(-BACKGROUND_PER_GROUP)) {
      const name = String(b?.name ?? '').trim() || '一个人'
      const text = String(b?.text ?? '').trim()
      if (text) out.push(`${name}：${text}`)
    }
    out.push('这些不是对你说的。）')
  }

  // 世界书（2026-11-02）：只加事实，不加要求。
  // 这一节来自 worldbook.json，是「你知道的事」，不是「你是谁」——后者只能长出来。
  const knowledge = knowledgeBlock(opts.knowledge)
  if (knowledge) out.push(knowledge)

  // 社会层（2026-11-02）：开闸之后，她在外面见过的做法也会出现在这里。
  // 写的是「见过的做法」，不是「你应该」——这一层永远不是命令，也不是身份。
  const social = Array.isArray(opts.social) ? opts.social.slice(-SOCIAL_LINES) : []
  if (social.length) {
    out.push('')
    out.push(`（在外面见过的做法：${social.map((b) => String(b?.text ?? b)).join('；')}）`)
  }

  // 她点开看过的东西（2026-11-03）：抖音链接解析出来的真实文案与数据。
  // 只写事实，不写「你应该评价一下」——评价不评价是她的事。
  const video = String(opts.video ?? '').trim()
  if (video) {
    out.push('')
    out.push(video)
  }

  // 断线账（2026-11-06，设计 §三）：放在最后一句正前方，离她最近。
  // 2026-11-07 真机：这句原来在提示词最上面，她收到了「断了 47 秒」却没接——
  // 前面隔着历史与设定，被淹了。仍然只是事实，不写成"你要先说这个"。
  if (opts.offline) out.push(`（${opts.offline}。）`)

  // 遗忘（0.2.0）：撞上折叠话题时才带一句，落在最后一句正前方，离她最近。
  const forget = String(opts.forget ?? '').trim()
  if (forget) out.push(forget)

  out.push('')
  out.push(`${who}：${msg.text || (msg.images?.length ? '（只发了图，没写字）' : '（没有文字）')}`)
  out.push('')
  // 说的是「这里可以不说话」，不是「你要温柔一点」——前者是处境，后者是人格。
  out.push('（回不回、说几句，你自己定。不想接就什么都不用说。）')
  return out.join('\n')
}

/**
 * 按渠道能力降级出站标记（0.6.0 表情包，规格 §四）。
 *
 *   · 适配器没声明 capabilities → 视为「都能」，原样返回（不破坏未知适配器）。
 *   · capabilities.sticker === true → 原样。
 *   · sticker === false 且 image === true → 独占行的 `[表情]<路径>` 换成 `[图片]<路径>`（当图发）。
 *   · sticker === false 且 image !== true → 丢掉那几个独占行，其余文字照发。
 *
 * 只认「独占一行、后面像个路径」的标记——正文里随口提一句 `[表情]` 不算（与 qq 的
 * `looksLikeImagePath` 同口径），否则会把她的话改坏。
 *
 * @returns {{text:string, dropped:number}}
 */
export function degradeMarkers(text, capabilities) {
  const s = String(text ?? '')
  if (!capabilities || capabilities.sticker !== false) return { text: s, dropped: 0 }
  const out = []
  let dropped = 0
  for (const line of s.split('\n')) {
    const m = /^\s*\[表情\]\s*(\S.*?)\s*$/.exec(line)
    if (m === null) { out.push(line); continue }
    const rest = m[1]
    // 不像路径的，是正文里随口提的「[表情]」，别动。
    if (!(/[\\/]/.test(rest) || /\.(?:png|jpe?g|webp|gif)$/i.test(rest))) { out.push(line); continue }
    if (capabilities.image === true) out.push(line.replace('[表情]', '[图片]'))
    else dropped += 1
  }
  return { text: out.join('\n'), dropped }
}

/**
 * 建一个渠道路由器。
 *
 * @param {object} deps
 * @param {object} deps.ctx            宿主 ctx（要有 on 与 sessionController）
 * @param {string} deps.root           数据目录
 * @param {(...a:any[])=>void} [deps.log]
 * @param {object} deps.journal        createJournal 的返回值
 * @param {object} deps.people         createPeople 的返回值
 * @param {Map<string,object>} deps.adapters 渠道名 → 适配器
 * @param {()=>Promise<object>} deps.getConfig 现读配置（别缓存：用户改完要立刻生效）
 * @param {()=>Promise<{sessionId:string, stage:number}>} deps.getState 她住哪、第几阶段
 * @param {()=>Promise<Array<{text:string}>>} [deps.socialBeliefs] 社会层开闸后她在外面学到的做法
 */
export function createRouter(deps = {}) {
  const { ctx, root, journal, people, adapters, worldbook, socialBeliefs } = deps
  /**
   * 每个渠道上「他本人」的账号 id。渠道适配器只给原始 id，认不认得主人是这里的事。
   * 可以给对象（测试里固定一份），也可以给函数（宿主每来一条现读配置，
   * 用户在设置页填完就生效，不用重启）。
   */
  const ownerIdsOf = typeof deps.ownerIds === 'function'
    ? deps.ownerIds
    : async () => deps.ownerIds ?? {}
  const log = deps.log ?? (() => {})
  const getConfig = deps.getConfig ?? (async () => ({}))
  const getState = deps.getState ?? (async () => ({ sessionId: '', stage: 1 }))
  const now = deps.now ?? (() => Date.now())

  /**
   * 团队 #13：这个进程现在还有没有「替她收话」的资格。
   * 先看调用方给的判断（测试/宿主可以直接传），没有就看 tenancy 心跳留下的字段；
   * 两者都没有时按有资格算——旧的单进程用法不该因为缺 tenancy 就全停。
   */
  function leaseOk() {
    if (stopped) return false
    try {
      if (typeof deps.leaseOk === 'function') return deps.leaseOk() !== false
      const t = deps.tenancy?.tenant
      return !t || t.ok !== false
    } catch {
      return false
    }
  }

  /** 本进程已经记过的入站收据：合批前先挡一道，跨进程仍靠账本里的 ref。 */
  const seenInbound = new Set()
  function rememberInbound(key) {
    if (!key) return
    seenInbound.add(key)
    if (seenInbound.size > 2000) {
      const first = seenInbound.values().next().value
      if (first !== undefined) seenInbound.delete(first)
    }
  }

  const queue = []
  let busy = false
  let stopped = false
  let offBus = null
  /** 正在等她的那一轮：{ sessionId, texts:[], sayIds:Set, done:Promise } */
  let pending = null
  /** 每个会话上一条回复的时间（冷却用）。 */
  const lastReplyAt = new Map()
  /** 渠道最近的回复（配额用）：{at, kind, conversationId}。 */
  const recentReplies = []
  /** 合批缓冲：会话 key → { msgs, timer }。 */
  const batches = new Map()
  /** 背景环：群号 → [{name, text}]，只存内存。 */
  const background = new Map()
  /** 每个渠道最近一次念过的断线时间：同一段断线只念一次（2026-11-06）。 */
  const gapSeen = new Map()

  /**
   * 这个渠道刚断过、还没跟她说过吗？说是事实，不带安慰也不带要求。
   * 只念一次：同一次断线，她下一句知道就够了，不用每句都提。
   */
  function offlineNote(channel) {
    const adapter = typeof adapters?.get === 'function' ? adapters.get(channel) : null
    let st = null
    try { st = adapter?.status?.() ?? null } catch { return '' }
    const at = Number(st?.lastGapAt ?? 0)
    const ms = Number(st?.lastGapMs ?? 0)
    if (!(at > 0) || at <= (gapSeen.get(channel) ?? 0)) return ''
    gapSeen.set(channel, at)
    if (!(ms > 0)) return '刚才这边断了一下'
    return `刚才这边断了一下，断了 ${Math.max(1, Math.round(ms / 1000))} 秒`
  }
  const setTimer = deps.setTimeout ?? setTimeout
  const clearTimer = deps.clearTimeout ?? clearTimeout
  // 0 表示不合批。测试里传 0 或自己 tick。
  const batchWindowMs = Math.max(0, Number(deps.batchWindowMs ?? BATCH_WINDOW_MS) || 0)
  /** 私聊指纹索引：只在事件流变了之后重建一次。 */
  let leakIndex = null
  let leakIndexAt = 0
  /** 遗忘匹配用的 model：折叠清单变得慢，60 秒一次就够。 */
  let forgetCache = null
  let forgetCacheAt = 0
  // 跟 forgetCache 同一份重放周期：算「他自己的话 vs 她说过的」时不用再读一遍账本。
  let eventsCache = null

  async function stateOf() {
    try {
      const s = await getState()
      return { sessionId: String(s?.sessionId ?? ''), stage: Number(s?.stage) || 1 }
    } catch {
      return { sessionId: '', stage: 1 }
    }
  }

  async function indexOf(events) {
    // 事件流是追加式的：只要长度没变，索引就还能用。
    if (leakIndex && leakIndexAt === events.length) return leakIndex
    leakIndex = buildIndex(events)
    leakIndexAt = events.length
    return leakIndex
  }

  /** 记一条「她听见了」。这是系统侧写的，她自己写不出来。 */
  /**
   * 他的话里带了抖音链接？替她去看一眼。
   * 返回能拼进提示词的那一行；没链接、或没打开，返回空串。
   * 拿不到就照实写「没拉到」，绝不替那四个字编内容。
   */
  async function lookAtLinks(msg, text, isOwner) {
    const links = findDouyinLinks(text)
    if (!links.length) return ''
    // 借哪个浏览器：登录态在抖音那个渠道里，跟消息从哪个渠道来无关——
    // QQ 群里递来的抖音链接，也得用抖音那个已登录的浏览器去看。
    const pick = (n) => (typeof adapters?.get === 'function' ? adapters.get(n) : null)
    const adapter = typeof pick('douyin')?.api === 'function' ? pick('douyin') : pick(msg.channel)
    const api = typeof adapter?.api === 'function' ? (p) => adapter.api(p) : undefined
    const out = []
    for (const l of links) {
      const r = await lookDouyin(l.url, { api, root }).catch((err) => ({ ok: false, why: String(err?.message ?? err) }))
      if (!r?.ok) {
        log(`router · 抖音链接没打开（${l.url}）：${r?.why ?? '未知'}`)
        // 打不开也要让她知道「他递了一样东西过来，但我没打开」——
        // 装没看见，比说「打不开」更糟。
        out.push('（他递给你一条抖音链接，但这边的浏览器没打开它。别猜里面是什么。）')
        continue
      }
      // 画面抽到了也只是**存成一张图**，这一轮对话里没有图片通道——不能写「你看了三帧」，
      // 那是句假话，她说完就会被问「画面里是什么」，只能说不知道（2026-11-03 真机踩过：
      // 她以为没看到，还去拿 bili_watch 试了一次）。
      // 但图是存在的，她手上有 read_image：把路径给她，让她自己决定看不看、看完说什么。
      out.push(
        `（他递给你一条抖音：${describeAweme(r.item)}${r.frames?.ok
          ? `；画面截了三帧，存在 ${r.frames.path}——想看就自己用 read_image 读它，不想看也可以不看`
          : '；画面没拉到，只看到文字'}）`,
      )
      // 画面没拉到要留一行日志：她自己只会说「画面没进来」，运维得知道是没 ffmpeg、
      // 视频太大，还是 CDN 拒了（2026-11-03 真机就是不带 Referer 被 403）。
      if (!r.frames?.ok) log(`router · 抖音画面没拉到（${r.id}）：${r.frames?.why ?? '未知'}`)
      try {
        const { events } = await readEvents(root)
        const last = events[events.length - 1]
        await appendEvent(
          // 这条是**他从外面递进来**的，不是平台推的：from:hand（A7）。
          { type: 'meta', text: lookedLine(`dy_${r.id}`, 'hand') },
          { day: Number(last?.day ?? 1) || 1, stage: Number(last?.stage ?? 1) || 1, source: 'system' },
          root,
        )
      } catch { /* 记账失败不影响这一轮 */ }
    }
    return out.join('\n')
  }

  async function recordHeard(msg, text, isOwner = false) {
    const person = String(msg.personId ?? '')
    const body = normalizeHeardText(text)
    // 团队 #13：唯一判据是 OneBot 的 message_id（接收账号 + 渠道 + 会话 + id）。
    // 账本里没有新字段可放它，就把收据写进 heard 的 refs——refs 是 schema 已经
    // 认的字符串数组，不升版本、不改语义；派生侧对 heard.refs 没有消费。
    const key = inboundKey(msg)
    const ref = key ? inboundRef(key) : ''

    const appendHeard = async () => {
      if (!leaseOk()) return { status: 'lease-lost', why: 'lease-lost' }
      const { events } = await readEvents(root)
      if (ref) {
        const duplicate = events.some((e) => e?.type === 'heard'
          && Array.isArray(e.refs) && e.refs.includes(ref))
        if (duplicate) {
          rememberInbound(key)
          log('router · 同一条消息已经记过 heard，跳过整条处理')
          return { status: 'duplicate' }
        }
      } else {
        // 没有 message_id（旧 WAL、老桥）：不能判重。同一人同一句只留一行诊断，
        // 方便排查重启重复，但**不**吞掉这条消息。
        const similar = events.some((e) => {
          if (e?.type !== 'heard' || String(e.person ?? '') !== person) return false
          const at = tsMs(e)
          if (!at || now() - at > HEARD_DEDUPE_MS) return false
          return normalizeHeardText(heardBody(e.text)) === body
        })
        if (similar) log('router · 没有 message_id，同人同句只作诊断，不判重')
      }
      const last = events[events.length - 1]
      const event = {
        type: 'heard',
        text: `${msg.personName || msg.personId}：${text}`,
        person: msg.personId,
        visibility: msg.kind === 'group' ? 'public' : 'private',
        channel: msg.channel,
        origin: isOwner ? 'owner' : 'guest',
        // 陌生人说的话一开始只能算「社会层」：它教她怎么处世，不定义她是谁。
        // 主人说的话是立宪层——同一个人在私信里说同一句话，分量不该看渠道。
        influence: isOwner ? 'constitution' : 'social',
      }
      if (ref) event.refs = [ref]
      await appendEvent(
        event,
        { day: Number(last?.day ?? 1) || 1, stage: Number(last?.stage ?? 1) || 1, source: 'system' },
        root,
      )
      rememberInbound(key)
      return { status: 'recorded' }
    }

    try {
      if (!ref) return await appendHeard()
      // 跨实例：两个进程可能同时收到同一条。读账本 + 追加必须在同一把锁里，
      // 否则两边都读到「还没有」，各写一条。锁文件跟着数据目录走。
      const out = await withFileLock(join(root, '.inbound-heard.lock'), appendHeard)
      if (out?.ok === false && out?.locked === false) {
        log(`router · 入站账本锁等待超时：${out.why ?? ''}`)
        return { status: 'error', why: out.why ?? 'lock-timeout' }
      }
      return out
    } catch (err) {
      log('router · 记 heard 失败', err?.message ?? err)
      return { status: 'error', why: String(err?.message ?? err) }
    }
  }

  /** 记一条她自己说出去的。 */
  async function recordSaid(msg, text, isOwner) {
    try {
      const { events } = await readEvents(root)
      const last = events[events.length - 1]
      await appendEvent(
        {
          type: 'utterance',
          text,
          person: msg.personId,
          visibility: msg.kind === 'group' ? 'public' : 'private',
          channel: msg.channel,
          origin: 'self',
          influence: isOwner ? 'constitution' : 'social',
        },
        { day: Number(last?.day ?? 1) || 1, stage: Number(last?.stage ?? 1) || 1, source: 'system' },
        root,
      )
    } catch (err) {
      log('router · 记 utterance 失败', err?.message ?? err)
    }
  }

  /**
   * 结账一轮（2026-11-03，真机撞上下文上限之后补的）。
   *
   * 渠道这边每回完一句就 bumpTurns；到 `chat.rotateAfter` 就换一间会话。
   * 为什么必须有：宿主那条会话是**共享**的——GUI 里说的、QQ 里说的、B 站私信里说的
   * 都堆在同一条上下文里，而宿主只在「新会话」时才清。以前只有 GUI 那条路结账，
   * 渠道一侧永远不涨 turns，于是一条会话可以攒到 47k token、把本地模型的 32k 撑爆。
   *
   * 边界：读配置失败、换会话失败都只记一行，不影响这句已经发出去的话。
   * @returns {Promise<{rotated:boolean, turns:number, after:number}>} 永不抛。
   */
  async function turnOver() {
    const cfg = await getConfig().catch(() => null)
    const after = Number(cfg?.config?.chat?.rotateAfter ?? cfg?.chat?.rotateAfter ?? 0) || 0
    const turns = await bumpTurns(root).catch(() => 0)
    if (!after || turns < after) return { rotated: false, turns, after }
    const st = await homeStatus(root).catch(() => null)
    const wsId = String(st?.wsId ?? '').trim()
    if (!wsId) return { rotated: false, turns, after }
    const r = await rotateTalkSession(ctx, { root, wsId, log }).catch(() => ({ ok: false }))
    if (!r?.ok) {
      log(`轮换没成（第 ${turns} 轮）：${r?.why ?? '未知'}`)
      return { rotated: false, turns, after, why: r?.why ?? '' }
    }
    try {
      const { events } = await readEvents(root)
      const last = events[events.length - 1]
      await appendEvent(
        { type: 'meta', text: `rotate:${new Date().toISOString()} ${r.sessionId}` },
        { day: Number(last?.day ?? 1) || 1, stage: Number(last?.stage ?? 1) || 1, source: 'system' },
        root,
      )
    } catch {
      /* 记账失败不影响换会话这件事本身 */
    }
    await refreshSelfDoc(root).catch(() => {})
    log(`会话攒到 ${turns} 轮，换了一间（${r.sessionId}）`)
    return { rotated: true, turns, after, sessionId: r.sessionId }
  }

  /**
   * 这条会话在不在宿主的「已归档」集合里（团队 core-003）。
   *
   * `workspaceRegistry.archivedSessionIds` 是宿主公开的结构化事实：会话归没归档，
   * 宿主自己知道；错误文本只是它顺手带出来的一句话，形状随版本变。宿主或旧桩没有
   * 这个服务时按「查不到」处理——判定本身绝不能把这一轮回复拖垮。
   */
  function archivedByHost(sessionId) {
    const sid = String(sessionId ?? '')
    if (!sid) return false
    try {
      const registry = ctx?.get?.('workspaceRegistry') ?? ctx?.workspaceRegistry
      const ids = registry?.archivedSessionIds
      return Array.isArray(ids) && ids.some((id) => String(id) === sid)
    } catch {
      return false
    }
  }

  /**
   * 叫醒她，等她把这一轮说完。
   * @returns {Promise<{ok:boolean, text:string, why:string}>}
   */
  async function askHer(sessionId, prompt) {
    const sc = ctx?.get?.('sessionController') ?? ctx?.sessionController
    if (!sc?.prompt) return { ok: false, text: '', why: 'no-session-controller' }
    // 定时唤醒那一轮还没结束时，不要把人的话塞进去（2026-11-18 真机：她把自己
    // 醒来那一轮的独白发到了群里）。等它结束再问；等不到就这轮不回，绝不混着说。
    if (inWake()) {
      const t0 = now()
      while (inWake() && now() - t0 < WAKE_BUSY_WAIT_MS) {
        await new Promise((r) => setTimeout(r, 200))
      }
      if (inWake()) return { ok: false, text: '', why: 'wake-busy' }
    }

    const reached = { sessionId, texts: [], sayIds: new Set(), scaffoldOnly: false, recalled: false }
    pending = reached
    const done = new Promise((resolve) => {
      reached.resolve = resolve
      reached.timer = setTimeout(() => resolve('timeout'), TURN_TIMEOUT_MS)
      reached.timer.unref?.()
    })
    try {
      // signal 必须给：宿主 `prompt()` 第一句就 `signal.throwIfAborted()`（issue #1）。
      await sc
        .prompt(
          {
            requestId: `chan-${now()}-${Math.random().toString(36).slice(2, 8)}`,
            sessionId,
            mode: 'queue',
            content: [{ type: 'text', text: prompt }],
          },
          new AbortController().signal,
        )
        .catch((err) => {
          log('router · 叫醒失败', err?.message ?? err)
          reached.err = err
          reached.resolve('error')
        })
      const why = await done
      const text = reached.texts.join('\n').trim()
      if (why === 'timeout') return { ok: false, text, why: 'timeout', recalled: reached.recalled }
      if (why === 'error') {
        // 结构化事实优先：宿主说这条会话已归档，就不再从错误文本反推；
        // 宿主没给（或旧桩没有这个服务）时，才退回错误形状。
        const archived = archivedByHost(sessionId) || isSessionGoneError(reached.err)
        return {
          ok: false,
          text,
          why: 'prompt-failed',
          archived,
          recalled: reached.recalled,
        }
      }
      if (!text && reached.scaffoldOnly) return { ok: true, text: '', why: 'scaffold', recalled: reached.recalled }
      return { ok: true, text, why: '', recalled: reached.recalled }
    } finally {
      clearTimeout(reached.timer)
      if (pending === reached) pending = null
    }
  }

  /**
   * 用当前绑定叫她一轮；撞上轮换交界就重读绑定再问一次（团队 #29 第 4 轮）：
   * 读到旧 id、投递前它被归档不是「投不进去」，是「读到的还是上一间」。
   * 只重试一次；绑定没变（或读不出来）就照第一次的失败算，不硬闯。
   *
   * core-002：「空回复补问」与「隐私改述」是**固定指令**，新会话没有原上下文，
   * 换个房再问可能又空回复，或者答出无关的话直接发出去。这两条路传
   * `{ rotate: false }`：只发原会话，原会话已归档就按这次失败返回，不换房重投。
   * 首轮正常 prompt 仍走默认的换房重投（#29 的行为）。
   * @param {string} text 递给她的那段话
   * @param {{sessionId:string}} st 这一轮的状态；换会话后当场改成新的
   * @param {{rotate?:boolean}} [opts] rotate=false：不换房重投（固定指令用）
   */
  async function askAtHome(text, st, { rotate = true } = {}) {
    const first = await askHer(st.sessionId, text)
    if (!rotate) return first
    if (first.ok || first.why !== 'prompt-failed' || first.archived !== true) return first
    const again = await stateOf()
    if (!again.sessionId || again.sessionId === st.sessionId) return first
    log(`router · 读到的是轮换前的会话（${st.sessionId}），换成 ${again.sessionId} 再问一次`)
    st.sessionId = again.sessionId
    return askHer(st.sessionId, text)
  }

  /** 背景环：群里没点她的话，只活在内存里。重启即空——那本来就不是她的记忆。 */
  function pushBackground(msg, text) {
    const id = String(msg.conversationId ?? '')
    if (id === '') return
    const list = background.get(id) ?? []
    list.push({
      name: String(msg.personName || msg.personId || '').trim(),
      text: String(text ?? '').slice(0, BACKGROUND_TEXT_MAX),
    })
    if (list.length > BACKGROUND_PER_GROUP) list.splice(0, list.length - BACKGROUND_PER_GROUP)
    background.set(id, list)
  }

  /** 把同一个人连着说的几句合成一条。 */
  function mergeParts(parts) {
    const last = parts[parts.length - 1]
    const texts = parts.map((p) => String(p.text ?? '').trim()).filter(Boolean)
    const images = parts.flatMap((p) => (Array.isArray(p.images) ? p.images : [])).slice(0, 4)
    const attachment = [...parts].reverse().map((p) => p.attachment).find((a) => a && a.type)
    const merged = {
      ...last,
      text: texts.join('\n'),
      images,
      mentionedSelf: parts.some((p) => p.mentionedSelf === true),
      replyToSelf: parts.some((p) => p.replyToSelf === true),
      parts,
    }
    if (attachment) merged.attachment = attachment
    return merged
  }

  /** 窗口到了：按发送者切连续段，每段合成一条，排进队列。 */
  function flushBatch(key) {
    const b = batches.get(key)
    if (!b) return 0
    batches.delete(key)
    if (b.timer) clearTimer(b.timer)
    const merged = []
    let seg = []
    for (const m of b.msgs) {
      if (seg.length && String(m.personId ?? '') !== String(seg[0].personId ?? '')) {
        merged.push(mergeParts(seg))
        seg = []
      }
      seg.push(m)
    }
    if (seg.length) merged.push(mergeParts(seg))
    let n = 0
    for (const m of merged) {
      if (queue.length >= QUEUE_MAX) break
      queue.push(m)
      n++
    }
    if (n) void drain()
    return n
  }

  /** 测试与 stop 用：立刻把所有缓冲倒进队列。 */
  function flushBatches() {
    for (const key of [...batches.keys()]) flushBatch(key)
  }

  /** 处理一条进来的消息。 */
  async function handleOne(msg) {
    const raw = String(msg.text ?? '').trim()
    const images = Array.isArray(msg.images) ? msg.images.slice(0, 4) : []
    if (!raw && !images.length) return { sent: false, why: 'empty' }
    // 团队 #13：停机/失权之后，她已经进了路由的旧任务也要在边界上停住。
    if (!leaseOk()) return { sent: false, why: 'lease-lost' }
    // 同进程里已经处理过的 message_id：合批前就挡掉，不再进队列、不再起一轮。
    const inbound = inboundKey(msg)
    if (inbound && seenInbound.has(inbound)) return { sent: false, why: 'duplicate' }

    // 想改她的人：这句话她**根本没见过**。不是劝她别听，是不递。
    if (raw && looksLikeRewriting(raw).hit) {
      log(`router · 拦下一条重塑尝试（${msg.channel}/${msg.personId}）`)
      return { sent: false, why: 'rewrite-blocked' }
    }
    // issue #16：群里别人被 @ 时，桥只给得出 QQ 号。递给她之前用 people 里记过的
    // 名字换回来（换不到就留着数字）；这一份之后同时进 heard、流水和提示词。
    const clean = raw ? await resolveMentionNames(sanitizeForeign(raw).text, people) : ''

    const config = await getConfig().catch(() => ({}))
    // getConfig 是异步的：等它回来时可能已经停机/失权。这里是第二个边界。
    if (!leaseOk()) return { sent: false, why: 'lease-lost' }
    const owners = await ownerIdsOf().catch(() => ({}))
    const isOwner = isOwnerMessage(msg, owners)
    // 主人私聊里，本机路径 / 状态库 / 家用目录名不算泄露：这些本来就是他自己的机器。
    // 群聊（哪怕是他发的）与姐妹/陌生人私聊仍按原样拦。2026-12-07：她回主人解释
    // 「文件放我屋里（.dsh-perch 里那个 home 目录）」、复述主人给的 D:\perch\...，
    // 整句被当泄露吞掉，QQ 上一直不回。
    const allowHomeInDm = isOwner && msg.kind === 'dm'
    // 0.5.3 团队 #12：姐妹的私聊要在提示词里认出是谁，不然她当成陌生人。
    // 只认 QQ 私聊里 personId=u_<sisterId> 或 conversationId=<sisterId>，
    // 群聊里出现同一个号不算——边界跟「私聊只对那个人可见」一致。
    const sisterId = String(config?.channels?.qq?.sisterId ?? '').trim()
    const isSister = Boolean(sisterId)
      && msg.channel === 'qq'
      && msg.kind === 'dm'
      && (String(msg.personId ?? '') === `u_${sisterId}` || String(msg.conversationId ?? '') === sisterId)
    if (isSister) log(`router · 姐妹私聊（${msg.personId}）`)
    const st = await stateOf()
    const key = `${msg.channel}:${msg.kind}:${msg.conversationId}`
    // 「接着上一句说」：一轮话被拆成几条时，后面几条不带 @（2026-11-17 客厅真机，
    // 鱼欣连发三句只第一句被认出是在叫云湄）。同一个人、同一个群、上一句在叫她、
    // 间隔 20 秒内，算同一轮。
    const pkey = `${key}:${msg.personId}`
    const addressedNow = msg.mentionedSelf === true || msg.replyToSelf === true
    const prevAddressedAt = lastAddressedAt.get(pkey) ?? 0
    // 群里「AI 之间来回了几次」：数她在这个群里最近 5 分钟的回复；
    // 主人一开口就清零（从一条主人消息之后重新数）。
    const skey = `${msg.channel}:${msg.kind}:${msg.conversationId}`
    if (isOwner) ownerSeenAt.set(skey, now())
    const ownerAt = ownerSeenAt.get(skey) ?? 0
    const nextStreak = (Array.isArray(recentReplies) ? recentReplies : []).filter(
      (r) => r?.kind === msg.kind
        && String(r?.conversationId ?? '') === String(msg.conversationId)
        && now() - Number(r?.at ?? 0) < 5 * 60_000
        && Number(r?.at ?? 0) > ownerAt,
    ).length
    const followUp = !addressedNow && msg.kind === 'group' && prevAddressedAt > 0 && now() - prevAddressedAt <= FOLLOWUP_WINDOW_MS
    if (addressedNow) {
      lastAddressedAt.set(pkey, now())
      if (lastAddressedAt.size > 500) lastAddressedAt.clear()
    }
    const verdict = canReply({
      channel: msg.channel,
      kind: msg.kind,
      conversationId: msg.conversationId,
      mentioned: msg.mentionedSelf === true,
      replyToSelf: msg.replyToSelf === true,
      followUp: followUp && nextStreak <= MAX_AI_STREAK,
      aiStreak: nextStreak,
      isAdmin: msg.isAdmin === true,
      isOwner,
      stage: st.stage,
      config,
      lastReplyAt: lastReplyAt.get(key) ?? 0,
      recentReplies,
      now: now(),
    })

    // 名单外的群：她把这句话留在**流水**里（回头能看见那一带在说什么），但不记成「听见」。
    // 没听见的事不能长到她身上——这就是白名单挡的是「长」，不只是「说」。
    if (verdict.why === 'group-not-allowed' || verdict.why === 'channel-off') {
      await journal
        ?.append({ role: 'me', text: clean || '（图）', at: now(), channel: msg.channel, kind: msg.kind, conversationId: msg.conversationId, name: msg.personName })
        .catch(() => {})
      log(`router · 没听（${msg.channel}/${msg.personId}）：${explain(verdict.why) || verdict.why}`)
      return { sent: false, why: verdict.why }
    }

    // 群里没点她的话（没 @、没回复她）：不进 heard，不建「认得的人」，
    // 只放在内存背景环里。她被叫醒时能看到「刚才旁边有人在说这些」，
    // 但那不是对她的，不能长成她的经历（设计文档渠道节 ②③）。
    if (msg.kind === 'group' && msg.mentionedSelf !== true && msg.replyToSelf !== true) {
      pushBackground(msg, clean)
      await journal
        ?.append({ role: 'me', text: clean || '（图）', at: now(), channel: msg.channel, kind: msg.kind, conversationId: msg.conversationId, name: msg.personName })
        .catch(() => {})
      log(`router · 只留背景（${msg.channel}/${msg.personId}）：${explain(verdict.why) || '没有点名'}`)
      return { sent: false, why: 'background' }
    }

    // 自动静默（2026-11-06，设计 §渠道内部默认）：她说过晚安之后，群里不再插话，
    // 直到次日 08:00 或她自己又开口（her_say 会写一条 utterance，这里就解除了）。
    // 私聊不静默：主人还能把她叫起来。没听见的话不记 heard——睡着就是睡着。
    if (verdict.ok && msg.kind === 'group') {
      const { events } = await readEvents(root).catch(() => ({ events: [] }))
      const until = silentUntil(events, now())
      if (until > 0) {
        await journal
          ?.append({ role: 'me', text: clean || '（图）', at: now(), channel: msg.channel, kind: msg.kind, conversationId: msg.conversationId, name: msg.personName })
          .catch(() => {})
        log(`router · 她说过晚安，先不叫（到 ${new Date(until).toLocaleString()}，或她自己开口）`)
        return { sent: false, why: 'auto-silent' }
      }
    }

    // 先记账：不管回不回，她「听见了」这件事都发生过。
    // 团队 #13：重复或失权要结束**整条**处理，不是只跳过这一条 heard——
    // 否则同一句话还会再起一轮、再发一遍。
    if (!leaseOk()) return { sent: false, why: 'lease-lost' }
    const heard = await recordHeard(msg, clean || '（图）', isOwner)
    if (heard?.status === 'duplicate') return { sent: false, why: 'duplicate' }
    if (heard?.status === 'lease-lost') return { sent: false, why: 'lease-lost' }
    await journal
      ?.append({ role: 'me', text: clean || '（图）', at: now(), channel: msg.channel, kind: msg.kind, conversationId: msg.conversationId, name: msg.personName })
      .catch(() => {})
    await people
      ?.upsert(msg.personId, { name: msg.personName, channel: msg.channel, now: now() })
      .catch(() => {})

    if (!verdict.ok) {
      log(`router · 不接（${msg.channel}/${msg.personId}）：${explain(verdict.why) || verdict.why}`)
      return { sent: false, why: verdict.why }
    }
    // A4（2026-11-07）：她接了这个人的话，才重写对他的印象（每 N 句或换一天一次）。
    // 被 gate 挡下的、群里没点她的，都不塑造印象——那些不算「跟她说过话」。
    // 永不抛：印象丢了只是下次重算，不能把这一轮回复拖垮。
    await rememberImpression(people, { ...msg, text: clean || '（图）' }, now()).catch(() => {})
    if (!st.sessionId) return { sent: false, why: 'no-session' }

    // 一条抖音链接递过来时，替她真去看一眼：解析短链 → 问详情 → 能下到视频就抽三帧。
    // 拿不到就照实说拿不到——「分享图文」那四个字不许被补全成想象出来的内容。
    const video = await lookAtLinks(msg, clean, isOwner)

    const lines = (await journal?.recent({ channel: msg.channel, kind: msg.kind, conversationId: msg.conversationId }, CONTEXT_LINES + 1).catch(() => [])) ?? []
    // 最后一行就是刚记进去的这句，别在提示词里说两遍。
    if (lines.length && lines.at(-1).role === 'me' && lines.at(-1).text === (clean || '（图）')) lines.pop()
    // #31：同一个主人 QQ 私聊才接上一房的原话——按会话 id 核对，且只认
    // rotatedFrom 那一房（中间那房没有 QQ 时，更早一房的原话不会被带回来）。
    let promptLines = lines
    let carry = []
    if (msg.channel === 'qq' && msg.kind === 'dm' && isOwner) {
      try {
        const win = await rotateWindow(root)
        if (win.active && win.rotatedFrom) {
          const list = await recentExchangesFor(root, {
            channel: 'qq',
            kind: 'dm',
            conversationId: msg.conversationId,
          }, TALK_KEEP, { room: win.rotatedFrom })
          if (list.length) {
            const budgeted = shareCarryBudget(lines, list)
            // 全被「前面几句」覆盖时不必动原来的行；真带进来才套预算。
            if (budgeted.carry.length) {
              promptLines = budgeted.lines
              carry = budgeted.carry
            }
          }
        }
      } catch {
        promptLines = lines
        carry = []
      }
    }
    const person = await people?.get(msg.personId).catch(() => null)
    // 她手上那本册子里有没有跟这段话对得上的设定：有就带着，没有就不提。
    const knowledge = worldbook
      ? await worldbook.match(`${clean} ${msg.conversationName ?? ''}`).catch(() => [])
      : []
    // 社会层（2026-11-02）：开闸之后，她在外面见过的做法也进提示词。
    // 没开闸时 provider 返回空数组——那时她连"外面的人怎么处世"这件事都不该知道。
    const social = socialBeliefs ? await socialBeliefs().catch(() => []) : []
    // 遗忘（0.2.0 / 0.5.0 M5a，issue #8）：只有真要回的这一轮才现算——gate 挡下的、只留背景的都不花这份钱。
    // 折叠清单变得很慢（只有她写出新判断时才动），所以整个 model 缓存 60 秒：
    // 原来每条消息重放一次，2975 条约 120ms，5 万条会到秒级，直接撞 §19 预算。
    // M5a：命中折叠话题不再预置「我记不清了」，先用这句话在账本里查一次：
    // 查到就把原话当线索递给她，查不到才留一句中性事实。
    let forget = ''
    try {
      if (!forgetCache || Date.now() - forgetCacheAt > FORGET_CACHE_MS) {
        const { events } = await readEvents(root)
        eventsCache = events
        forgetCache = deriveSelf(events, { stageSpanDays: config?.stageSpanDays })
        forgetCacheAt = Date.now()
      }
      const heard = clean || '（图）'
      if (foldedTopic(forgetCache, heard)) {
        forget = (await clueFor(root, heard, { now: now() })) || FOLD_NEUTRAL
      }
    } catch {
      forget = ''
    }
    // 他这句是在评价她时，把她自己以前说过的话捞一两条摆出来（0.2.4）。
    // 只在私下、且 gate 已经放行的那一轮算——群里的评价不该拿她的私房判断去接。
    let selfPrior = []
    const repeatedOpening = Array.isArray(eventsCache) ? repeatedOpeningOf(eventsCache) : ''
    if (isOwner && msg.kind !== 'group' && looksLikeEvaluationOfHer(clean) && Array.isArray(eventsCache)) {
      selfPrior = selfPriorOf(eventsCache, clean, { now: now() })
    }
    const prompt = buildPrompt(
      { ...msg, text: clean },
      promptLines,
      {
        isOwner,
        sister: isSister,
        selfPrior,
        repeatedOpening,
        impression: person?.impression ?? '',
        knowledge,
        social,
        video,
        // 2026-12-07 core-006：客厅群已废除，提示词里不再有「这个群是个客厅」那句。
        background: msg.kind === 'group' ? (background.get(String(msg.conversationId)) ?? []) : [],
        offline: offlineNote(msg.channel),
        forget,
        carry,
      echoNotice: takeEchoNotice(root),
      },
    )
    // 每轮注入的规模（2026-11-12）：只记字符数与流水条数，正文一个字都不进日志。
    // 走 logLine 而不是 host logger：进日志文件、不上屏，也不进她的事件流。
    logLine('info', [`prompt chars=${prompt.length} lines=${lines.length}`], root)

    // 团队卡 #7（issue #7）：渠道层不再自己预取。预取移到了组装层
    // （lib/identity.js 的 `system-prompt/assemble` 钩子）——渠道、面板聊天、
    // 唤醒轮都走同一条组装链，注入一次就全都有了，也省得两边各挂一段。

    // 提交 prompt 之前再确认一次资格：构造 prompt 期间可能已经丢了占用权。
    if (!leaseOk()) return { sent: false, why: 'lease-lost' }
    // 这一轮是渠道在问她：叫醒轮那套记账要让开，否则同一句话会被记两次
    // （一次 channel: dsh、一次 channel: qq/bili/douyin），判断重复进 beliefs。
    let reply
    beginExternalTurn()
    // 团队卡 #7 复核 P1-2：组装层做预取时拿不到这句原话（它的 user 消息正文是整段
    // prompt 稿纸），所以把 `clean` 原话从这条旁路递过去；只在这一轮里有效。
    // 本轮的缓存 key 用这句原文（ext:<原话>），同一轮重问一次也还是它。
    const heardForPrefetch = clean || '（图）'
    setExternalHeard(heardForPrefetch)
    try {
      reply = await askAtHome(prompt, st)
      // 2026-11-07 真机：她记完 her_note 之后只吐了 DSML 的关闭标记，没有一个字的正文。
      // 那不是「她不想说」，是话没出来；只再问一次，第二次还是空就按沉默算。
      if (reply.ok && !reply.text && reply.why === 'scaffold') {
        log(`router · 这一轮只吐了脚手架，再问一次（${msg.channel}/${msg.personId}）`)
        // core-002：补问是固定指令，只发原会话；它不在了就算这轮失败，不换房重投。
        const again = await askAtHome(SCAFFOLD_RETRY_TEXT, st, { rotate: false })
        // 两轮里任一轮真翻过账本，就算这一轮查过（M2 不降级）。
        if (again.text) reply = { ...again, recalled: Boolean(reply.recalled || again.recalled) }
        else if (!again.ok) {
          log(`router · 再问一次没投出去（${again.why}），补问不换房（${msg.channel}/${msg.personId}）`)
          reply = again
        } else {
          log(`router · 再问一次还是只有脚手架（${msg.channel}/${msg.personId}）`)
          reply = { ...again, why: 'scaffold' }
        }
      }
    } finally {
      // 并发渠道轮时别把别人刚设的原话清了：只清自己这一句。
      if (getExternalHeard() === heardForPrefetch) clearExternalHeard()
      endExternalTurn()
    }
    if (!reply.ok && !reply.text) {
      log(`router · 这一轮没拿到话（${reply.why}）`)
      return { sent: false, why: reply.why || 'silent' }
    }
    const text = reply.text
    // 她一句话没说：这是拒绝，不是错误。
    if (!text) return { sent: false, why: reply.why || 'silent' }

    // 先剪掉复述的提示词与模型标记，再过凭据/私事闸：她的话里不能夹着稿纸，
    // 也不能把稿纸里别人的私事带出去（2026-11-08 真机）。
    const echo = stripPromptEchoInfo(text)
    const cleaned = stripScaffold(echo.text)
    if (echo.removed >= ECHO_TRACE_MIN) {
      log(`router · 剪掉复述的稿纸 ${echo.removed} 字（${msg.channel}）`)
      void appendEvent({ type: 'meta', text: `echo-stripped:${echo.removed}` }, { source: 'system' }, root).catch(() => {})
    }
    if (echo.channelMarked) markEchoNotice(root)
    if (!cleaned) {
      log(`router · 拦下一条只有脚手架的话（${msg.channel}）`)
      return { sent: false, why: 'scaffold' }
    }
    // 2026-11-27 issue #15：她把自己心里的旁白当正文发了出去（真机里
    // 「（这句不是叫我的，我不插话。）」直接进了群）。core-017 起，纯括号旁白
    // 按内容分：内心判断（漏脑）仍拦、动作/状态（扮演）照发——规则在 guard.js
    // 的 stripNarrationLines。正文里夹的括号不动；「（旁白）\n好。」只发「好。」。
    const body = stripNarrationLines(cleaned, { inbound: clean })
    if (!body) {
      log(`router · 拦下一条纯旁白（${msg.channel}）`)
      return { sent: false, why: 'narration' }
    }
    // 0.5.0 M2（issue #10）：她这一轮对「过去」下了断言吗？
    // 命中、而且同轮没真翻过账本、也没有一条线索指向过去时——不改她的立场，
    // 只把措辞降一档（「记不太清」而不是「没有这回事」）。只换那一句，不重新
    // 生成整轮；改写不回写账本；出错就照原话说，不为一句校验把人卡住。
    let said = body
    try {
      const claims = findClaims(body)
      // 2026-12-12（issue #78）：肯定式经历也要有出处；拿「断片/上下文没了」当借口同样拦。
      const excuses = findExcuses(body)
      let unbacked = false
      if (!claims.length && !reply.recalled && claimSentenceOf(body)) {
        const kws = claimKeywordsOf(body)
        if (kws.length && Array.isArray(eventsCache)) {
          // 账本里查不到任何一个关键词 → 这段经历没有出处。
          unbacked = kws.every((k) => searchEvents(eventsCache, k, { limit: 3, days: 0 }).rows.length === 0)
        }
      }
      if (claims.length || unbacked || excuses.length) {
        let clue = ''
        if (!reply.recalled) clue = await clueFor(root, heardForPrefetch, { now: now() })
        let soft = softenClaims(body, { support: Boolean(reply.recalled) || Boolean(clue) })
        if (!soft.changed && (unbacked || excuses.length)) {
          // 否定式表没命中，但肯定式无出处 / 拿断片当借口：这一轮换成「记不太清」。
          soft = { text: CLAIM_SOFT, tier: 'soft', changed: true, claims: [] }
        }
        if (soft.changed) {
          said = soft.text
          log(`router · 过去的事没有凭据，措辞放软一档（${msg.channel}／${unbacked ? 'unbacked' : excuses.length ? 'excuse' : soft.tier}）`)
        }
      }
    } catch { /* 照原话发 */ }
    let screen = screenOutgoing(said, { allowHome: allowHomeInDm })
    if (!screen.ok) {
      // 2026-11-19：搜过东西之后，她的话里常带链接和 uid/mid 这类编号，会被
      // 「凭据/账号」规则整条拦掉——用户那边看到的是「她不理我」。
      // 先试着把链接和编号抹掉再发一次；抹完还拦（cookie、本地路径、别人的私事）
      // 就照旧不发。
      const redacted = redactForSend(said)
      const again = redacted && redacted !== said ? screenOutgoing(redacted, { allowHome: allowHomeInDm }) : null
      if (again && again.ok) {
        log(`router · 那条话里有链接或编号，抹掉之后发（${msg.channel}）`)
        screen = again
      } else {
        // 2026-11-10：把命中的规则也记下来。只说「leak」的话，出问题时没法判是
        // 真泄露还是词面误伤（TZ 那边就是因为这条日志太粗，查了一晚上）。
        log(`router · 拦下一条出门的话（${screen.why}${screen.rule ? `：${screen.rule}` : ''}）`)
        return { sent: false, why: screen.why }
      }
    }
    let outgoing = screen.text
    // 2026-11-19 issue #1（T-God1）：她把「我刚用 her_say 记下了什么」当成话说出来，
    // 用户收到的是任务汇报。她真正想说的那句在 her_say 的 text 里——有就用它，
    // 没有就这轮不发（汇报不是她说的话）。
    if (looksLikeToolTalk(outgoing)) {
      const real = lastSaidText(root)
      if (real) {
        log(`router · 她汇报了工具结果，换成她真说的那句（${msg.channel}）`)
        outgoing = real
      } else {
        log(`router · 拦下一条工具汇报（${msg.channel}）`)
        return { sent: false, why: 'tool-talk' }
      }
    }
    const { events } = await readEvents(root).catch(() => ({ events: [] }))
    const idx = await indexOf(events)
    // 主人可能同时在 B 站和抖音说话：两边的 id 算同一个人，不然「跟主人复述主人自己说过的话」会被误拦。
  const sameAs = isOwner ? Object.values(owners ?? {}).flat().map((x) => String(x)).filter(Boolean) : []
  const leak = looksLikePrivateLeak(outgoing, idx, { person: msg.personId, sameAs })
    if (leak.hit) {
      log(`router · 拦下一条私聊内容（来自 ${leak.from}，命中 ${leak.matched} 格）`)
      // 2026-12-04：她不是故意要泄密，是转述时顺手带上了原话。直接吞掉的话，
      // 对方只看到「她不回」。给她一次改成自己的话再说的机会；第二次还带
      // 原话，就按隐私闸拦下——宁可少说一句，也不把别人的私聊发出去。
      log(`router · 让她改述一次（${msg.channel}）`)
      // core-002：改述也是固定指令，只发原会话；原会话已归档就终止，绝不投进新会话。
      const again = await askAtHome(LEAK_REWRITE_TEXT, st, { rotate: false })
      const echo2 = again.ok ? stripPromptEchoInfo(again.text) : { text: '' }
      const clean2 = stripScaffold(echo2.text)
      // core-017：改述后重投这一路也走同一条旁白规则——动作/状态照发、内心判断仍拦。
      const body2 = stripNarrationLines(clean2, { inbound: clean })
      const screen2 = body2 ? screenOutgoing(body2, { allowHome: allowHomeInDm }) : null
      const leak2 = screen2?.ok
        ? looksLikePrivateLeak(screen2.text, idx, { person: msg.personId, sameAs })
        : null
      if (screen2?.ok && !leak2?.hit) {
        outgoing = screen2.text
        log(`router · 改述之后发出去（${msg.channel}）`)
      } else if (!again.ok) {
        // 改述这句没送出去（会话没了 / 超时 / 投递失败），不是「她改了还是泄密」。
        // 分开 why，调用方与日志才能分清「没给机会改」和「给机会了还是泄密」（core-002 r1 N1）。
        log(`router · 改述没送出去（${msg.channel}）：${again.why}`)
        return { sent: false, why: 'rewrite-undelivered' }
      } else {
        log(`router · 改述后仍没发出去（${msg.channel}）`)
        return { sent: false, why: 'private-leak' }
      }
    }

    const adapter = adapters?.get(msg.channel)
    if (!adapter) return { sent: false, why: 'no-adapter' }
    // 只读的材料适配器（抖音）没有 send：别把它当成「发失败了」。
    if (typeof adapter.send !== 'function') return { sent: false, why: 'read-only-channel' }
    // 出站是最后一个副作用边界：失权后就算话已经生成，也不再发。
    if (!leaseOk()) return { sent: false, why: 'lease-lost' }
    // 0.6.0 表情包：按渠道能力降级出站标记（不支持表情→当图发；图也不支持→不发）。
    const degraded = degradeMarkers(outgoing, adapter.capabilities)
    if (degraded.dropped > 0) log(`router · ${msg.channel} 不支持表情，丢了 ${degraded.dropped} 行`)
    if (degraded.text.trim() === '') return { sent: false, why: 'sticker-unsupported' }
    outgoing = degraded.text

    const r = await adapter.send({
      conversation: { kind: msg.kind, id: msg.conversationId, name: msg.conversationName ?? '' },
      text: outgoing,
    })
    if (!r?.ok) {
      log(`router · 发出失败（${msg.channel}）：${r?.why ?? 'unknown'}`)
      return { sent: false, why: 'send-failed' }
    }

    lastReplyAt.set(key, now())
    recentReplies.push({ at: now(), kind: msg.kind, conversationId: msg.conversationId })
    if (recentReplies.length > RECENT_REPLIES_MAX) recentReplies.splice(0, recentReplies.length - RECENT_REPLIES_MAX)
    await journal
      ?.append({ role: 'her', text: outgoing, at: now(), channel: msg.channel, kind: msg.kind, conversationId: msg.conversationId, name: msg.personName })
      .catch(() => {})
    await recordSaid(msg, outgoing, isOwner)
    // #31：主人 QQ 私聊这一轮成功发出去的完整问答，在结账（可能换房）前记。
    if (msg.channel === 'qq' && msg.kind === 'dm' && isOwner && clean && outgoing) {
      await addExchange(root, {
        me: clean,
        her: outgoing,
        where: { channel: 'qq', kind: 'dm', conversationId: msg.conversationId },
        room: st.sessionId,
      }).catch(() => {})
    }
    // 2026-11-03（真机：会话攒到 47k，撞上游上下文上限）：渠道这边也要结账轮数。
    // 以前只有 her 那条会话（turns.js）与 /say 会 bumpTurns，渠道消息永远不涨 turns，
    // 于是 chat.rotateAfter 对渠道对话等于不存在——她的会话可以无限长下去。
    await turnOver().catch(() => {})
    return { sent: true, why: '', text: outgoing }
  }

  /**
   * 代发（2026-11-02）：她不说的时候，主人以自己的名义回一句。
   *
   * 三条边界，改之前先看 `AGENTS.md` §9：
   *   · 不经过她、不过 gate、不过出站筛——这是主人的话，不是她的话；
   *   · **不写事件流**：她的记忆里不该多出一句她没说过的话；
   *   · 只写一行 journal 流水（role:'owner'），面板上看得见"这句是谁说的"。
   *
   * @returns {Promise<{ok:boolean, why:string}>} 永不抛。
   */
  async function sendAs({ channel, kind, conversationId, conversationName = '', text }) {
    const body = String(text ?? '').replace(/\s+$/, '')
    if (!body.trim()) return { ok: false, why: 'empty' }
    if (body.length > 1000) return { ok: false, why: 'too-long' }
    const adapter = adapters.get(channel)
    if (!adapter) return { ok: false, why: 'no-adapter' }
    if (typeof adapter.send !== 'function') return { ok: false, why: 'read-only-channel' }
    const k = kind === 'group' ? 'group' : 'private'
    // 0.6.0 表情包：代发也按能力降级（主人也可能在代发里写 [表情] 行）。
    const deg = degradeMarkers(body, adapter.capabilities)
    if (deg.text.trim() === '') return { ok: false, why: 'sticker-unsupported' }
    const toSend = deg.text
    try {
      const r = await adapter.send({ conversation: { kind: k, id: conversationId, name: conversationName }, text: toSend })
      if (r && r.ok === false) return { ok: false, why: r.why || 'send-failed' }
    } catch (err) {
      log('router · 代发失败', err?.message ?? err)
      return { ok: false, why: 'send-failed' }
    }
    try {
      await journal?.append({ role: 'owner', text: toSend, at: now(), channel, kind: k, conversationId, name: conversationName })
    } catch { /* 发都发出去了，记不上流水不该让她背锅 */ }
    log(`router · 代发（${channel}/${conversationId}）：${toSend.slice(0, 40)}`)
    return { ok: true, why: '' }
  }

  async function drain() {
    if (busy || stopped) return
    busy = true
    try {
      while (queue.length && !stopped) {
        const msg = queue.shift()
        try {
          await handleOne(msg)
        } catch (err) {
          log('router · 处理失败', err?.message ?? err)
        }
      }
    } finally {
      busy = false
    }
  }

  return {
    /** 适配器接上来的入口。同一个 msg 只处理一次，不做去重（去重是适配器的活）。 */
    accept(msg) {
      if (stopped || !msg) return { queued: false, why: 'stopped' }
      // 团队 #13：同一个 message_id 已经处理过就不要再进合批队列。
      const inbound = inboundKey(msg)
      if (inbound && seenInbound.has(inbound)) return { queued: false, why: 'duplicate' }
      // 合批（2026-11-06）：同一个会话里连着的几句先攒着，窗口到了再一起问她。
      // 群里一句话被拆成三四条发，她不该回三四遍。
      if (batchWindowMs > 0) {
        const key = `${msg.channel}:${msg.kind}:${msg.conversationId}`
        let b = batches.get(key)
        if (!b) {
          b = { msgs: [], timer: null }
          batches.set(key, b)
        }
        if (b.msgs.length >= QUEUE_MAX * 4) b.msgs.shift()
        b.msgs.push(msg)
        if (!b.timer) {
          b.timer = setTimer(() => {
            b.timer = null
            flushBatch(key)
          }, batchWindowMs)
          if (typeof b.timer?.unref === 'function') b.timer.unref()
        }
        return { queued: true, batched: true }
      }
      if (queue.length >= QUEUE_MAX) {
        log(`router · 队列满了，丢掉一条（${msg.channel}/${msg.personId}）`)
        return { queued: false, why: 'queue-full' }
      }
      queue.push(msg)
      void drain()
      return { queued: true, why: '' }
    },

    /** 直接处理一条（测试与「补发」用，不进队列）。 */
    handle: handleOne,

    /** 测试与关停用：把合批缓冲立刻倒进队列。 */
    flushBatches,

    /** 代发：主人以自己的名义说一句。见上面 `sendAs` 的三条边界。 */
    sendAs,

    async start() {
      stopped = false
      if (typeof ctx?.on === 'function') {
        offBus = ctx.on('session/event', (session, event) => {
          if (!pending) return
          const sessionId = String(session?.header?.id ?? session?.id ?? '')
          if (sessionId !== pending.sessionId) return
          const type = String(event?.type ?? '')
          if (type === 'assistant/message') {
            const mid = String(event?.data?.message?.id ?? '')
            if (mid && pending.sayIds.has(mid)) return
            if (mid) pending.sayIds.add(mid)
            const said = saidText(event?.data)
            // 2026-11-19：一轮里可能有好几条 assistant/message（调工具前一句、工具后一句）。
            // 原来全拼在一起发，她「心里想的」和「真正要说的」就粘成一条了；只留最后一条。
            if (said.text) pending.texts = [said.text]
            else if (said.scaffoldOnly) pending.scaffoldOnly = true
          } else if (type === 'tool/call') {
            // 0.5.0 M2：这一轮她到底翻没翻账本。只有真调过 her_recall 才算
            // 「有检索结果」——预取塞进上下文不算她查过（她可能没看）。
            const name = String(event?.data?.name ?? event?.data?.tool ?? '')
            if (name === 'her_recall') pending.recalled = true
          } else if (type === 'turn/end') {
            pending.resolve?.('end')
          }
        })
      }
      const results = []
      for (const [name, a] of adapters ?? []) {
        if (stopped) break
        try {
          const off = a.onMessage?.((msg) => this.accept({ ...msg, channel: msg.channel || name }))
          if (typeof off === 'function') a.__off = off
          const r = await a.start?.()
          // 团队 #13：异步 start 期间可能已经停机。停机之后启动成功的渠道
          // 必须马上关掉，不能让它继续收消息。
          if (stopped) {
            try { await a.stop?.() } catch { /* ignore */ }
            break
          }
          results.push({ name, ok: r?.ok !== false, why: r?.why ?? '' })
        } catch (err) {
          results.push({ name, ok: false, why: String(err?.message ?? err).slice(0, 120) })
        }
      }
      return results
    },

    async stop() {
      stopped = true
      queue.length = 0
      for (const [, b] of batches) {
        if (b.timer) clearTimer(b.timer)
      }
      batches.clear()
      pending?.resolve?.('stop')
      try {
        if (typeof offBus === 'function') offBus()
      } catch { /* ignore */ }
      for (const [, a] of adapters ?? []) {
        try { a.__off?.() } catch { /* ignore */ }
        try { await a.stop?.() } catch { /* ignore */ }
      }
    },

    /** 观测台：四个渠道各自活着没有，队列里还有几条（含合批缓冲）。 */
    status() {
      let buffered = 0
      for (const [, b] of batches) buffered += b.msgs.length
      const out = { busy, queued: queue.length + buffered, batching: batches.size, channels: {} }
      for (const [name, a] of adapters ?? []) {
        try {
          out.channels[name] = a.status?.() ?? { ok: false, why: 'no status' }
        } catch {
          out.channels[name] = { ok: false, why: 'status failed' }
        }
      }
      return out
    },
  }
}
