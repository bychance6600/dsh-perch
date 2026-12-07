/**
 * prefetch.js —— 聊天轮里先把「可能相关的旧事」摆到她手边（0.5.0 M1，issue #20）
 *
 * 2026-11-27 真机：被问「那你愿意叫姐姐吗」先答「现在还没有」，被指出后才 her_recall。
 * 她不是没记忆，也不是检索坏了——是开口前没先看一眼。
 *
 * 三条边界（规格 docs/记忆-落地-规格.md §3 M1）：只在四种「要用到过去」的轮次预取；
 * 纸条优先（纸上有相关的就带纸，不翻账本）；只给线索——≤3 条、≤300 tokens、每条带 id、
 * 最多标一条「可能相关」。不落账本、不改配置、零依赖；检索复用 recall.js 的 searchEvents。
 */

import { createPeople } from './people.js'
import { readNotes } from './notes.js'
import { readEventsCached, searchEvents } from './recall.js'
import { recentDigestText } from './recentdigest.js'

export const PREFETCH_MAX = 3
export const PREFETCH_TOKENS = 300
export const PREFETCH_CHARS = 400
export const PREFETCH_LIMIT = 9
export const PREFETCH_QUERY_MAX = 80

/**
 * 参与预取的类型：她说过/听过的、日记、她答过的、改口。
 * 比规格 §3 多带 refusal / reunion / narration——触发 4 要「她自己的判断与承诺」；
 * meta 不是经历，永远不进来。
 */
const PREFETCH_TYPES = new Set(['utterance', 'heard', 'diary', 'answer', 'revise', 'refusal', 'reunion', 'narration'])
const HER_OWN_TYPES = new Set(['utterance', 'revise', 'refusal', 'reunion', 'narration'])

// 问句：问号、疑问词（什么/多少），或句尾语气词后跟一串标点（「…吗。。」）。
// 「为什么」不在这里：它常出现在陈述句（「我忘了为什么要保存文件」），只跟事件回指组合。
// 「你还记得什么」以「什么」结尾，也要算问句（#28 第 5 轮）；裸「么」只认句尾。
const QUESTION_RE = /[?？]|(?:(?<!为)什么|多少)|(?:(?<![什怎这那多])么|吗|呢|嘛)[。！？…\s]*$/
// 「问句 + 过去参照」才算问过去；「发生 / 不记得」不单列，要有过去语境才算。
// 「为什么」「那会」不单列：前者要配明确事件回指，后者要配人 + 事件动词（见 STRONG_PAST_RE）。
// 问句里的「为什么」也不再单认（「我忘了为什么要保存文件」是陈述句）。
// 「做了」单列成弱信号：它是将来完成的常见形态（「等你做了测试再发我」），
// 要没有未来词才跟问句一起算过去；强过去词（记得/上次/那次…）不受未来词影响。
const PAST_STRONG_RE = /((?<!不)记得|那次|之前|上次|以前|曾经|当时|那时候|那天|做过|忘记|忘了)/
const PAST_DID_RE = /做了/
// 强回指（#28）：必须是「时间词 + 事件」的组合；裸「那天」不算（那可能是未来安排）。
// 「那会」「那天晚上」后面必须跟人 + 事件动词，否则「那会发生什么」「我们定在那天晚上交稿」
// 这种未来假设/安排会被当成旧事；「那会的事」单独算事件回指（#28 第 6 轮）。
const STRONG_PAST_RE = /(那会的事|那会(?:到底|究竟)?发生了什么|那会(?:我们|咱俩|你|我|咋俩)(?:做|说|聊|发生|约|见|去|吵)|那天晚上(?:我们|咱俩|你|我|咋俩)?(?:做|说|聊|发生|约|见|去|吵)|那天(?:我们|咱俩|你|我|咋俩)(?:做|说|聊|发生|约|见)|咱俩做过|咋俩做过|就咋俩做了|就咱俩做了|我们做过|做过一次|做过的事|做了的事|我记得我们)/
const TIME_RE = /(昨天|前天|上周|上个月|去年|那年|小时候|\d{1,2}月\d{1,2}|\d{4}年|\d+号)/
const QUOTE_RE = /[「」“”"]/
const CORRECTION_RE = /(你不是|你上次说|你之前说|你明明|你忘了|你说过|你答应过)/
const GROWTH_RE = /(答应|愿意|拒绝|保证|承诺|决定|选择|要不要|会不会|能不能|你觉得自己|你是什么样|认错|道歉)/
// 未来词分两套，各管各的（#30 / core-012 r1 C1 + r2 C2）：
// - 强回指 STRONG_PAST 只认「明确指向未来」的时间词；多义词（以后=之后、等我=wait me）不进来，
//   否则「那会我们吵了以后你就不理我了」「那会你说等我回来」这种讲过去的话会被误杀。
// - 弱信号「做了」只认「等你/等我…」这类将来完成（「等你做了测试再发我」）。
const FUTURE_TIME_RE = /(明天|后天|下周|下个月|明年|下次|改天|将来)/
const FUTURE_COND_RE = /(等你|等我)/
// 「今天」不算：今天天气不错不是问过去。只认真正指向过去的时间词。

const HEADER = '## 可能相关的旧事（只是线索，不是结论）'
const FOOTER = '线索已经在上面，够用就别说没找到。'

/** 去掉 @ 段与多余空白：群里「@10000 你还记得吗」按「你还记得吗」检索。 */
function cleanHeard(text) {
  return String(text ?? '').replace(/@\S+/g, ' ').replace(/\s+/g, ' ').trim()
}

/** 两句话去掉空白与句末标点后是不是同一句：用来排除这一轮刚记进去的听到的话。 */
function sameLine(a, b) {
  // 账本里的 heard 带着说话人前缀（「Lily：…」）；比对时先剥掉，
  // 否则她这一轮听到的那句会被当成一条「旧事」线索摆回她面前。
  const norm = (s) =>
    String(s ?? '')
      .replace(/^[^：:]{1,32}[：:]\s*/, '')
      .replace(/\s+/g, '')
      .replace(/[。！？!?…]+$/g, '')
  return norm(a) === norm(b)
}

function shorten(text, max) {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

function monthDay(at) {
  const d = new Date(Number(at) || 0)
  if (!Number.isFinite(d.getTime())) return ''
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** 这一轮要不要预取、因为哪条触发。纯函数，测试直接调。 */
export function prefetchTriggers(heard, o = {}) {
  const text = cleanHeard(heard)
  if (!text) return []
  const hit = []
  const q = QUESTION_RE.test(text)
  // 强过去词 + 问句：无论有没有未来词，都是在问过去（「你还记得吗，我们明天去吗」）。
  // 弱信号「做了」与强回指 STRONG_PAST：各用各的未来词守卫（见上），别一刀切。
  const past =
    (q && PAST_STRONG_RE.test(text)) ||
    (q && PAST_DID_RE.test(text) && !FUTURE_COND_RE.test(text)) ||
    (STRONG_PAST_RE.test(text) && !FUTURE_TIME_RE.test(text))
  if (past) hit.push('past')
  const names = Array.isArray(o.names) ? o.names : []
  const named = names.some((n) => {
    const k = String(n ?? '').trim()
    return k.length >= 2 && text.includes(k)
  })
  if (TIME_RE.test(text) || QUOTE_RE.test(text) || named) hit.push('entity')
  if (CORRECTION_RE.test(text)) hit.push('correction')
  if (GROWTH_RE.test(text)) hit.push('growth')
  return hit
}

/** 粗估 token：CJK 一字 ≈1，ASCII 4 字符 ≈1，其余标点/全角 ≈2 字符 1。只为预算。 */
export function estimateTokens(text) {
  let cjk = 0
  let ascii = 0
  let other = 0
  for (const ch of String(text ?? '')) {
    const code = ch.codePointAt(0) ?? 0
    if (code >= 0x2e80 && code <= 0x9fff) cjk += 1
    else if (code < 128) ascii += 1
    else other += 1
  }
  return Math.ceil(cjk + ascii / 4 + other / 2)
}

/** 汉字二元组：只判断纸条和这句话有没有共同词，不做分词。 */
function bigrams(text) {
  const chars = [...String(text ?? '')].filter((ch) => /[\u3400-\u9fff]/.test(ch))
  const set = new Set()
  for (let i = 0; i + 1 < chars.length; i += 1) set.add(chars[i] + chars[i + 1])
  return set
}

/**
 * 纸条和这句话至少有两个汉字二元组重合，才算「纸上写着这件事」。
 * 2026-11-27 真机（issue #20 回放）：她说「我们说的那句『看了才算数』」，纸条里一条
 * 「他说的」只跟这句话共一个「说的」，就被当成相关、于是没翻账本——真正那晚的记录
 * 没递到她手边，她只好自己 her_recall。常见的两个字重合不算写着这件事。
 */
function relatedNotes(notes, heard) {
  const grams = bigrams(heard)
  if (!grams.size) return []
  const out = []
  for (const n of notes ?? []) {
    let hits = 0
    for (const g of bigrams(n.text)) if (grams.has(g)) hits += 1
    if (hits >= 2) out.push(n)
  }
  return out
}

/** 拼成她读的那一段。超预算就从最后一条开始丢——宁可少带，不许带不完。 */
function assemble(lines, items, source, maxTokens) {
  const keptLines = [...lines]
  const keptItems = [...items]
  const fit = () => {
    const text = [HEADER, ...keptLines, FOOTER].join('\n')
    return { text, tokens: estimateTokens(text) }
  }
  let out = fit()
  while (keptLines.length && (out.tokens > maxTokens || out.text.length > PREFETCH_CHARS)) {
    keptLines.pop()
    keptItems.pop()
    out = fit()
  }
  if (!keptLines.length) return null
  return { text: out.text, count: keptLines.length, tokens: out.tokens, chars: out.text.length, source, items: keptItems }
}

function speakerOf(type) {
  return ({
    heard: '他说', diary: '她那天写', answer: '她答过', revise: '她改口',
    refusal: '她拒绝过', reunion: '重逢时她说过', narration: '她自述过',
  })[type] ?? '她说过'
}

/** 纸条优先：纸上有相关项就直接带纸，不查账本。新的优先，最多两条。 */
async function fromNotes(root, heard, maxTokens) {
  const notes = await readNotes(root).catch(() => [])
  const related = relatedNotes(notes, heard).slice(-2).reverse()
  if (!related.length) return null
  const lines = related.map((n) => {
    const when = n.at ? `${monthDay(n.at)} ` : ''
    const id = n.id ? `（${n.id}）` : ''
    return `- ${when}纸上记着：${shorten(n.text, 60)}${id}`
  })
  return assemble(lines, related.map((n, i) => ({ id: n.id, at: n.at, line: lines[i] })), 'notes', maxTokens)
}

/** 账本检索。参数固定（ranked / 固定 limit / 同一 now），同一 query 结果稳定。 */
async function fromLedger(root, heard, o) {
  const full = cleanHeard(heard)
  const query = full.slice(0, PREFETCH_QUERY_MAX)
  if (!query) return null
  const { events } = await readEventsCached(root)
  // 排除当前这句要放在候选限额**之前**（#28）：先按事件 ID / refs / 同句把账本里的
  // 这一条剔掉，再做 9 条候选截断——否则同句占满候选时，真正的旧事连候选都进不来。
  // 有 ID 按 ID（或其 refs）；没有 ID、或历史里出现过同一句（带说话人前缀）时，用
  // sameLine 兜底（账本 row 文本会截到 200 字，这里拿原始 text 比）。
  const eventId = String(o.eventId ?? '')
  const isCurrent = (e) => {
    if (eventId) {
      // 有宿主消息 id 就只按 id / heard 的 refs 排除，不再同文兜底——
      // 同文的旧 heard（不同 id、不指这条 host 消息）是独立经历，不能一起剔（#30 ⑤）。
      if (String(e?.id) === eventId) return true
      if (String(e?.type ?? '') === 'heard' && (e?.refs ?? []).map(String).includes(eventId)) return true
      return false
    }
    // 同句去重只限 heard：不同 id 的旧 utterance 即便同文也是独立经历（#28 第 6 轮）。
    return String(e?.type ?? '') === 'heard' && sameLine(e?.text, full)
  }
  const pool = events.filter((e) => !isCurrent(e))
  const { rows } = searchEvents(pool, query, { limit: PREFETCH_LIMIT, mode: 'ranked', now: o.now })
  let picked = (rows ?? []).filter((r) => r?.id && PREFETCH_TYPES.has(String(r.type ?? '')))
  if (!picked.length) return null
  // 触发 4：她要做与成长有关的判断，先摆她自己的判断与承诺。
  if (o.triggers?.includes('growth')) {
    picked = [...picked.filter((r) => HER_OWN_TYPES.has(String(r.type ?? ''))), ...picked.filter((r) => !HER_OWN_TYPES.has(String(r.type ?? '')))]
  }
  picked = picked.slice(0, PREFETCH_MAX)
  const lines = picked.map((r, i) => `- ${r.date.slice(5)}${i === 0 ? '（可能相关）' : ''} ${speakerOf(r.type)}：${shorten(r.text, 52)}（${r.id}）`)
  const items = picked.map((r, i) => {
    const at = Date.parse(`${r.date}T00:00:00`)
    return { id: r.id, at: Number.isFinite(at) ? at : 0, line: lines[i] }
  })
  return assemble(lines, items, 'ledger', o.maxTokens)
}

/**
 * 0.5.0 M3 兜底：这一轮确实在问过去，但一条相关的也没翻到。
 * 那就把「最近三天你做过什么」摆给她——**只数事实与时间，不抄正文**，
 * 也绝不把「没找到」说成「没有这回事」（那正是 M2 要拦的）。
 * 一行都不给的话，她只能顺着对面的话编。
 */
async function recentBlock(root, now, maxTokens) {
  const { events } = await readEventsCached(root).catch(() => ({ events: [] }))
  const body = recentDigestText(events, { now })
  const text = ['## 最近三天（没翻到相关的旧事）', body].join('\n')
  if (text.length > PREFETCH_CHARS) return null
  const tokens = estimateTokens(text)
  if (tokens > maxTokens) return null
  return { text, count: 0, tokens, chars: text.length, source: 'recent', items: [] }
}

/**
 * 折叠话题命中后，替她先在账本里看一眼有没有原话（0.5.0 M5a / issue #8）。
 *
 * 「先查再说」：命中折叠话题的那一轮，用听到的这句去检索一次——
 * literal 优先（问的那几个词就在原话里时最准），没有再退 ranked（换过说法也找得到）。
 * 查到只回一句线索（引用原话，不写结论）；查不到回空串，由调用方给中性事实。
 * 复用 M1 的 readEventsCached / searchEvents，不调模型、不落账本；永不抛。
 *
 * @param {string} root 数据目录
 * @param {string} heard 这一轮听到的话
 * @param {{now?:number}} o
 * @returns {Promise<string>} 一句线索或空串
 */
export async function clueFor(root, heard, o = {}) {
  try {
    const query = cleanHeard(heard).slice(0, PREFETCH_QUERY_MAX)
    if (!query) return ''
    const { events } = await readEventsCached(root)
    for (const mode of ['literal', 'ranked']) {
      const { rows } = searchEvents(events, query, { limit: PREFETCH_LIMIT, mode, now: o.now })
      const hit = (rows ?? []).find((r) => (
        r?.id
        && PREFETCH_TYPES.has(String(r.type ?? ''))
        && String(r.text ?? '').trim()
        && !sameLine(r.text, query)
      ))
      if (hit) return `（这件事有一句原话：「${shorten(hit.text, 60)}」）`
    }
    return ''
  } catch {
    return ''
  }
}

/**
 * 这一轮要不要预取；要就返回渲染好的一段，不要就 null。永不抛：
 * 预取失败只是少一段线索，不能耽误她回话。
 */
export async function prefetchFor(root, heard, o = {}) {
  try {
    const maxTokens = Number(o.maxTokens) > 0 ? Number(o.maxTokens) : PREFETCH_TOKENS
    const text = cleanHeard(heard)
    if (!text) return null
    let names = Array.isArray(o.names) ? o.names : null
    if (!names) names = (await createPeople(root).list().catch(() => [])).map((p) => p?.name).filter(Boolean)
    const triggers = prefetchTriggers(text, { names })
    if (!triggers.length) return null
    const now = Number(o.now) || Date.now()
    return (
      (await fromNotes(root, text, maxTokens)) ??
      (await fromLedger(root, text, { now, maxTokens, triggers, eventId: o.eventId })) ??
      (await recentBlock(root, now, maxTokens))
    )
  } catch {
    return null
  }
}
