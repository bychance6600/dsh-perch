/**
 * recall.js —— 让她能翻自己的过去：her_recall 工具
 *
 * 为什么要有这个（2026-10-23）：
 *   在此之前她只看得见「最近八条判断」。她其实**不记得任何具体的"那天"**。
 *   结果是两个坏处：① 她想说"我记得有一次"时只能编；② 越往后她越容易活成
 *   一张当前快照，而不是一个有过往的人。
 *
 * 设计上的硬约束（沿用 B §6 的思路）：
 *   - **只读**。它翻不出、也改不了任何东西。
 *   - **只翻她自己的事件流**，不碰配置、不碰状态文件。她翻不到自己的参数，
 *     因为参数从来就不在事件流里。
 *   - **输出封顶**：一次最多几条、每条截断。翻不到就是翻不到，不给她一整个
 *     事件流——那等于把「回忆」变成「读档」。
 *   - 返回里只有时间、类型、她自己写下的那几句。**条文后面带一个 id**：
 *     2026-10-27（0.5.8）起，她要写「我改口 / 我对自己有个说法」时必须用 refs
 *     指向具体某一条，而 refs 是要被查存在性的。没有 id，这条规则就只是逼她编。
 *     id 不是状态、不是参数——它只是「这句话在账上是第几行」。
 *
 * 2026-10-30（用户 m00112 批准 A）改了四处，都是**排序与入口**，没有动存储：
 *   1. 默认翻了全部时间。原来默认 30 天——一个月前的自己，她翻不到，
 *      这跟「事件流不能删」是矛盾的：记着，却看不见。
 *   2. 条数 5 → 8。太少时她一次只能看见最字面的几条，翻不完一个话题。
 *   3. 显著性加权：derive 里已经算好的 solid（反复提过/被检验过的判断）
 *      以及被 revise/test/answer 引用过的条目，排在同样字面命中的前面。
 *      原来「最重要」和「刚好提到这个字」同分，只按时间新旧排——等于没有排序。
 *   4. `kind` 可以只看一类（比如只听他说过的话）。不加这个参数就是全部。
 */

import { stat } from 'node:fs/promises'

import { toJsonSchema } from './toolschema.js'
import { paths, rootDir, readEvents, appendEvent } from './store.js'
import { deriveSelf, recallFactorsOf } from './derive.js'
import { createPeople } from './people.js'
import { stripPromptEcho, stripScaffold } from './guard.js'
import { buildIndex, scoreQuery } from './search-index.js'
import { eventLinks, spreadRank } from './links.js'
import { loadConfig } from './settings.js'
import { guardWrite } from './tenant.js'

import { defineTool } from './tool.js'

/** 一次最多给几条 */
export const RECALL_LIMIT = 8
/** 每条最多多少字 */
export const RECALL_SNIPPET = 200
/** 默认往回翻多少天；0 = 全部 */
export const RECALL_DAYS = 0

/** 参与排序加权的类型：这些事件引用了某一条，说明那条被检验/修正/回答过 */
const REF_TYPES = new Set(['test', 'answer', 'revise'])

/** 不参与回忆的类型：这些不是「她经历的事」 */
const SKIP_TYPES = new Set(['meta'])

/**
 * 她自己能写的事件类型（写入侧见 `lib/capture.js` 的 growth_commit 与 `lib/herdiary.js`）。
 * 按人收窄时，同会话里只补这几类：群会话是共用的，整段带上会把别人的话算进「按他翻」。
 */
const HER_TYPES = new Set(['utterance', 'revise', 'reunion', 'narration', 'refusal'])

const DAY_MS = 86_400_000

/**
 * 账本读取缓存（0.5.0 M1，issue #20 §4）：进程内只缓存最近读的那一份。
 * 账本只追加，按 mtime + size 判断失效——每轮 stat 一次，文件变了就重读。
 * 只缓存成功读到的结果；文件不存在按空账本返回、不缓存（可能刚建）。
 * 不许跨进程共享：这里是模块级变量，进程退出即失。
 */
let eventsCache = { file: '', mtimeMs: -1, size: -1, value: null }

/** readEvents 的缓存版：给 prefill / her_recall 这类同一进程里反复读账本的地方用。 */
export async function readEventsCached(root = rootDir()) {
  const file = paths(root).events
  try {
    const st = await stat(file)
    if (
      eventsCache.file === file
      && eventsCache.mtimeMs === st.mtimeMs
      && eventsCache.size === st.size
      && eventsCache.value
    ) {
      return { ...eventsCache.value, cached: true }
    }
    const value = await readEvents(root)
    eventsCache = { file, mtimeMs: st.mtimeMs, size: st.size, value }
    return { ...value, cached: false }
  } catch (err) {
    if (err?.code === 'ENOENT') return { events: [], skipped: 0, cached: false }
    throw err
  }
}

/** ranked 的新鲜度：今天最多 +2，之后按 30 天尺度平滑衰减；只做小修正。 */
export const RECALL_FRESH_MAX = 2
export const RECALL_FRESH_DAYS = 30

/**
 * ranked 的类型加成：只按事件 type 给固定常数，和重要度取 max，不相加。
 * 这里不许塞进 recallImportanceOf——重要度那三项的口径不归类型管。
 */
export const RECALL_TYPE_BONUS = Object.freeze({ refusal: 3, absence: 2, reunion: 2 })

/** 本地日（东八区晚上不会写成前一天）。 */
function localDay(ts) {
  const d = new Date(ts)
  if (!Number.isFinite(d.getTime())) return ''
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/**
 * 距今天数的说法。0 今天、1 昨天、2–6 天、7–29 按 7 折成周、30 起按 30 折成月。
 * 只在渲染一条命中时用，不往提示词里塞「三周前你……」这种整句。
 */
export function relativeTimeOf(ago) {
  const n = Number(ago)
  if (!Number.isFinite(n)) return ''
  const days = Math.max(0, Math.floor(n))
  if (days === 0) return '今天'
  if (days === 1) return '昨天'
  if (days < 7) return `${days} 天前`
  if (days < 30) return `${Math.floor(days / 7)} 周前`
  return `${Math.floor(days / 30)} 个月前`
}

/**
 * 把查询切成可匹配的片段。
 * 中文没有空格，整串匹配会全落空——所以补上二字切片。
 */
export function tokensOf(query) {
  const q = String(query ?? '').trim().toLowerCase()
  if (!q) return []
  const out = new Set()
  for (const part of q.split(/[\s,，。、;；:：!！?？"'“”‘’()（）\[\]【】]+/)) {
    const p = part.trim()
    if (!p) continue
    out.add(p)
    // 中文二字切片：只有 >=3 字才切，避免把两字词切成一堆单字
    if (p.length >= 3 && /[\u4e00-\u9fa5]/.test(p)) {
      for (let i = 0; i + 2 <= p.length; i++) out.add(p.slice(i, i + 2))
    }
  }
  return [...out]
}

/**
 * 每条事件被引用了几次（只数 test / answer / revise 的 refs）。
 * 这是「被检验过」的直接证据，不经过任何打分。
 */
export function refCounts(events = []) {
  const m = new Map()
  for (const ev of events ?? []) {
    if (!ev || !REF_TYPES.has(ev.type)) continue
    for (const r of Array.isArray(ev.refs) ? ev.refs : []) {
      m.set(String(r), (m.get(String(r)) ?? 0) + 1)
    }
  }
  return m
}

const EMPTY_FACTORS = { solid: new Set(), scars: new Set(), singles: new Set() }

/**
 * ranked 的三档重要度（solid / 疤 / 单候选）。只读取 deriveSelf 的结果，
 * 失败就当没有，绝不让检索翻不动。事件流越长算得越久，按「条数 + 首条 id +
 * 最后一条 id」缓存一次；stageSpanDays 也进 key。首条 id 是给按人翻用的：
 * 收窄后的数组不再等于全账，只靠长度与末条可能撞到另一份候选集。
 */
let factorCache = { key: '', factors: EMPTY_FACTORS }
export function recallImportanceOf(events = [], stageSpanDays = 30) {
  const first = events.length ? String(events[0]?.id ?? '') : ''
  const last = events.length ? String(events[events.length - 1]?.id ?? '') : ''
  const key = `${stageSpanDays}:${events.length}:${first}:${last}`
  if (factorCache.key === key) return factorCache.factors
  try {
    const m = deriveSelf(events, { stageSpanDays })
    const factors = recallFactorsOf(m)
    factorCache = { key, factors }
    return factors
  } catch {
    return EMPTY_FACTORS
  }
}

/** 兼容旧调用：只要 solid 集合。 */
export function solidIdsOf(events = [], stageSpanDays = 30) {
  return recallImportanceOf(events, stageSpanDays).solid
}

/**
 * 被 revise 取代过的事件 id（纯扫事件，不依赖 derive）。
 *
 * 只认 refuted / refined 两种 verdict：confirmed 是「我确认这句话」，不是改口，
 * 不生成指针；没有 verdict 的旧 revise 也不在这里扩展语义。链式不用递归——
 * U1→R1→R2 时 R1、R2 两条 revise 的 refs 已经分别指向 U1、R1，扫一遍就齐了。
 */
export function supersededIdsOf(events = []) {
  const ids = new Set()
  for (const ev of events ?? []) {
    if (!ev || ev.type !== 'revise') continue
    if (ev.verdict !== 'refuted' && ev.verdict !== 'refined') continue
    for (const r of (Array.isArray(ev.refs) ? ev.refs : [])) {
      if (r) ids.add(String(r))
    }
  }
  return ids
}

/**
 * 把账本按「跟谁有关」和「哪段时间」收窄。
 *
 * 人物：先找 ev.person 命中的事件，再补上**她自己在这些会话里写的事件**——
 * 同一个会话里她自己的话未必带 person，只按 person 过滤会把她那半边弄丢；
 * 但群会话是共用的，不能整段带上（那会把别人的话算进「按他翻」）。
 * 一个人都没命中就返回原账本：认不出人时等于没传，不能把结果清空。
 * 时间：from / to 都是闭区间；毫秒数或 ISO 字符串都行，认不出的那个边忽略。
 */
function scopeEvents(events, o = {}) {
  const list = Array.isArray(events) ? events : []
  let out = list
  const ids = new Set(
    (Array.isArray(o.personIds) ? o.personIds : [])
      .map((x) => String(x ?? '').trim())
      .filter(Boolean),
  )
  if (ids.size) {
    const hit = list.filter((ev) => ev && ids.has(String(ev.person ?? '').trim()))
    if (hit.length) {
      const sessions = new Set(
        hit.map((ev) => String(ev.sessionId ?? '').trim()).filter(Boolean),
      )
      out = list.filter((ev) => {
        if (!ev) return false
        if (ids.has(String(ev.person ?? '').trim())) return true
        const sid = String(ev.sessionId ?? '').trim()
        if (!sid || !sessions.has(sid)) return false
        return HER_TYPES.has(String(ev.type ?? ''))
      })
    }
  }
  const from = instantOf(o.from)
  const to = instantOf(o.to)
  if (from !== null || to !== null) {
    out = out.filter((ev) => {
      const ts = Date.parse(ev?.ts)
      if (!Number.isFinite(ts)) return false
      if (from !== null && ts < from) return false
      if (to !== null && ts > to) return false
      return true
    })
  }
  return out
}

/** 毫秒数或 ISO 字符串 → 毫秒；认不出返回 null，调用方按「这个参数没写」处理。 */
function instantOf(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (v instanceof Date) {
    const t = v.getTime()
    return Number.isFinite(t) ? t : null
  }
  if (typeof v !== 'string') return null
  const s = v.trim()
  if (!s) return null
  if (/^-?\d+(?:\.\d+)?$/.test(s)) {
    const n = Number(s)
    return Number.isFinite(n) ? n : null
  }
  const t = Date.parse(s)
  return Number.isFinite(t) ? t : null
}

/**
 * 在事件流里找。纯函数（除了 solidIdsOf 的缓存），永不抛。
 *
 * @param {object[]} events
 * @param {string} query
 * @param {{days?:number, limit?:number, now?:number, kind?:string, solidIds?:Set<string>|string[], weigh?:boolean, includeSuperseded?:boolean, mode?:'literal'|'ranked', settings?:object, stageSpanDays?:number, factors?:{solid:Set<string>,scars:Set<string>,singles:Set<string>}, personIds?:string[], from?:number|string, to?:number|string, ledgerId?:string, ledgerPath?:string, links?:boolean}} o
 *   days: 0 或不传 = 全部；kind: 只看某一类；weigh: false = 不加显著性权重（测试/排查用）；
 *   includeSuperseded: true 才把被改口/推翻的旧句放回结果（审计视图用）；
 *   mode: 显式指定；不传则看 settings.recall.mode，再不行按 literal（老行为）；
 *   personIds: 只翻跟这几个人有关的账（连同这些人的会话）；from / to: 按事件时间闭区间收窄；
 *   ledgerId / ledgerPath: 链接缓存的账本身份（分叉账本不能只靠末事件 id 区分）；
 *   links: 显式关掉 1 跳扩散；不传则看 settings.recall.links，默认开，且只影响 ranked
 * @returns {{rows:{id:string,date:string,type:string,text:string,ago:number}[]}}
 */
export function searchEvents(events, query, o = {}) {
  const toks = tokensOf(query)
  if (!toks.length) return { rows: [] }
  const now = Number(o.now ?? Date.now())
  const daysRaw = o.days === undefined || o.days === null ? RECALL_DAYS : Number(o.days)
  const days = Number.isFinite(daysRaw) ? daysRaw : RECALL_DAYS
  const limit = Math.max(1, Math.min(20, Number(o.limit ?? RECALL_LIMIT)))
  const since = days > 0 ? now - days * DAY_MS : -Infinity
  const kind = String(o.kind ?? '').trim()
  const weigh = o.weigh !== false
  // 先收窄再算：人和时间只影响候选范围，不改变任何计分公式。
  const scoped = scopeEvents(events, o)
  const superseded = o.includeSuperseded === true ? null : supersededIdsOf(scoped)
  const solid = o.solidIds instanceof Set
    ? o.solidIds
    : new Set(Array.isArray(o.solidIds) ? o.solidIds.map(String) : [])
  const refs = weigh ? refCounts(scoped) : new Map()
  // 模式：显式参数优先，其次配置；只认 ranked，其余一律按 literal（老行为）。
  const modeRaw = String(o.mode ?? o.settings?.recall?.mode ?? 'literal').trim()
  const ranked = modeRaw === 'ranked'
  // 链接只影响 ranked；缺省开。设置里显式写 false 才关，关掉后与 P2 逐字节一致。
  const linksRaw = o.links !== undefined ? o.links : o.settings?.recall?.links
  // includeSuperseded 是审计视图：要逐条核对旧句，不做扩散，免得改口事件被链接带进来。
  const linksOn = ranked && linksRaw !== false && o.includeSuperseded !== true
  const ledgerId = String(o.ledgerPath ?? o.ledgerId ?? '').trim()
  const bm25 = ranked ? scoreQuery(buildIndex(scoped), query) : null
  let factors = ranked && weigh
    ? (o.factors ?? recallImportanceOf(scoped, Number(o.stageSpanDays ?? 30)))
    : null
  // 旧调用（工装/测试）用 solidIds 直接指定「哪些算 solid」；保留这个入口，
  // 与 deriveSelf 算出的 solid 取并集，不覆盖。
  if (factors && solid.size) {
    factors = { ...factors, solid: new Set([...factors.solid, ...solid]) }
  }

  const scored = []
  // ranked 时留一份「通过全部过滤、但没有词面命中」的事件，供 1 跳邻居使用。
  // literal 不建这张表，保证字面模式的路径一个字节都不多走。
  const eligible = ranked ? new Map() : null
  for (const ev of scoped) {
    if (!ev || SKIP_TYPES.has(ev.type)) continue
    if (superseded && superseded.has(String(ev.id))) continue
    if (kind && String(ev.type) !== kind) continue
    // 2026-11-07（用户 m07603）：只吐了 DSML 脚手架的那一轮，翻旧事时也不该
    // 被当成「她说过的话」端出来。
    const text = stripScaffold(stripPromptEcho(ev.text))
    if (!text) continue
    const ts = Date.parse(ev.ts)
    if (!Number.isFinite(ts) || ts < since) continue
    if (eligible) eligible.set(String(ev.id), { ev, text, ts })

    if (bm25) {
      const id = String(ev.id)
      const relevance = bm25.get(id) ?? 0
      if (!(relevance > 0)) continue
      let rank = relevance
      if (weigh) {
        // 三项相加：相关性（BM25）+ max(重要度, 类型加成) + 新鲜度。
        // 重要度仍是 solid / 疤 / 单候选三项相加，不改子项口径；类型只取 max，
        // 所以「既 solid 又是 refusal」是 max(3, 3) = 3，不是 3 + 3。
        let importance = 0
        if (factors.solid.has(id)) importance += 3
        if (factors.scars.has(id)) importance += 2
        if (factors.singles.has(id)) importance += 1
        const typeBonus = RECALL_TYPE_BONUS[String(ev.type ?? '')] ?? 0
        rank += Math.max(importance, typeBonus)
        rank += freshnessOf(ts, now)
      }
      scored.push({ rank, score: relevance, ts, ev, text })
      continue
    }

    const lower = text.toLowerCase()
    let score = 0
    for (const t of toks) {
      if (!lower.includes(t)) continue
      // 长片段更值钱：两字切片只算 1，整词算它自己的长度
      score += t.length >= 3 ? t.length : 1
    }
    if (score <= 0) continue

    // 显著性：字面命中之后，重要/被检验过的排前面。
    // 幅度刻意压小（最多 +6）：不能盖过「她问的那件事正好在里面」。
    let rank = score
    if (weigh) {
      if (solid.has(String(ev.id))) rank += 3
      rank += Math.min(3, refs.get(String(ev.id)) ?? 0)
    }
    scored.push({ rank, score, ts, ev, text })
  }

  const byRank = (a, b) => b.rank - a.rank || b.ts - a.ts
  // P5：只在 ranked 里做 1 跳扩散。取初步排序前 3 条，只认显式 refs 的边；
  // 邻居必须也通过上面的 superseded / kind / 时间 / 空文本过滤，不能把
  // 按人收窄时别人的话带进来。同一 id 多路命中取最高分。
  if (linksOn && scored.length) {
    const seeds = [...scored].sort(byRank).slice(0, 3).map((s) => ({ id: String(s.ev.id), rank: s.rank }))
    const links = eventLinks(events, ledgerId)
    const byId = new Map(scored.map((s) => [String(s.ev.id), s]))
    for (const seed of seeds) {
      const neighbors = links.get(seed.id)
      if (!neighbors) continue
      const linkedRank = spreadRank(seed.rank)
      for (const raw of neighbors) {
        const id = String(raw)
        const cand = eligible.get(id)
        if (!cand) continue
        const cur = byId.get(id)
        if (cur) {
          if (linkedRank > cur.rank) cur.rank = linkedRank
        } else {
          const item = { rank: linkedRank, score: 0, ts: cand.ts, ev: cand.ev, text: cand.text }
          scored.push(item)
          byId.set(id, item)
        }
      }
    }
  }

  scored.sort(byRank)
  const rows = scored.slice(0, limit).map(({ ts, ev, text }) => ({
    id: String(ev.id ?? ''),
    date: localDay(ts),
    ago: Math.max(0, Math.floor((now - ts) / DAY_MS)),
    type: String(ev.type ?? ''),
    text: text.length > RECALL_SNIPPET ? text.slice(0, RECALL_SNIPPET - 1) + '…' : text,
  }))
  return { rows }
}

/** 距今天数的新鲜度：今天 +2，按 30 天平滑衰减。 */
function freshnessOf(ts, now) {
  const ageDays = Math.max(0, (now - ts) / DAY_MS)
  return RECALL_FRESH_MAX * Math.exp(-ageDays / RECALL_FRESH_DAYS)
}

/** 渲染成她能读的一段（不是 JSON） */
export function renderRecall(rows) {
  if (!rows?.length) return '你翻了，没翻到。'
  const lines = ['你翻到的：']
  for (const r of rows) {
    // id 用小括号挂在最后：她要 revise / narration 时原样抄进来。
    // 没写 id 的老调用方（测试里的手写 fixture）就不显示括号，别凭空造一个。
    const mark = r.id ? `（${r.id}）` : ''
    const when = relativeTimeOf(r.ago)
    const ago = when ? `（${when}）` : ''
    // heard 是旁听来的：明确写成「他说」，别让她误以为是自己说的。
    const text = r.type === 'heard' ? `他说：${r.text}` : r.text
    lines.push(`- ${r.date}${ago}｜${text}${mark}`)
  }
  return lines.join('\n')
}

/**
 * brief 档（A20）：只报有没有、大概哪几条，不给整段。
 * 不列 id——她要 revise 时仍得用完整档再翻一次，避免把长 id 当正文背下来。
 */
export function renderBrief(rows) {
  if (!rows?.length) return '你翻了，没翻到。'
  const lines = [`你翻到 ${rows.length} 条：`]
  for (const r of rows) {
    const flat = String(r.text ?? '').replace(/\s+/g, ' ')
    const cut = flat.length > 24 ? `${flat.slice(0, 23)}…` : flat
    lines.push(`- ${r.date}｜${r.type}｜${cut}`)
  }
  return lines.join('\n')
}

/**
 * 她记得的人（A4）：只在 her_recall 里露出来，不进身份文档。
 *
 * `people.json` 不在事件流里，所以这里单独读一次。命中方式与事件一样按词切：
 * 问「阿泽」能翻到「叫他阿泽。在 QQ 群…」，问「考试」也能翻到「他说过考完再打」。
 */
export function matchPeople(list, query, limit = 3) {
  const toks = tokensOf(query)
  if (!toks.length) return []
  const out = []
  for (const p of list ?? []) {
    const imp = String(p?.impression ?? '')
    if (!imp) continue
    const name = String(p?.name ?? '')
    const hit = toks.some((t) => (name && name.toLowerCase().includes(t)) || imp.toLowerCase().includes(t))
    if (hit) out.push(p)
    if (out.length >= limit) break
  }
  return out
}

/**
 * 把工具参数里的「人」翻成 people.json 的 id。
 *
 * id 精确命中优先；否则名字包含这串的人全算（「小满」既能指本人，也能指
 * 「小满的猫」）。一个都认不出就返回 null——调用方按「没传」处理，不报错。
 */
function personIdsOf(list, raw) {
  const q = String(raw ?? '').trim()
  if (!q) return null
  const all = Array.isArray(list) ? list : []
  const exact = all.filter((p) => String(p?.id ?? '') === q)
  if (exact.length) return exact.map((p) => String(p.id))
  const needle = q.toLowerCase()
  const byName = all.filter((p) => String(p?.name ?? '').toLowerCase().includes(needle))
  if (!byName.length) return null
  return [...new Set(byName.map((p) => String(p.id)).filter(Boolean))]
}

/** 人那一段的写法：先说怎么称呼，再说印象正文。 */
export function renderPeople(list) {
  if (!list?.length) return ''
  return ['你记得的人：', ...list.map((p) => `- ${p.name || '这个人'}：${p.impression}`)].join('\n')
}

/**
 * 注册 her_recall 工具。
 * 返回值刻意不含条数、不含"还有 N 条"——那会变成"再翻一次"的诱惑。
 */
export function registerRecall(ctx, deps = {}) {
  const root = deps.root ?? rootDir()
  return ctx.tools.register(
    defineTool({
      name: 'her_recall',
      description:
        '翻你自己过去记下的事。想提"以前有一次"的时候先用它翻一翻，翻到了再说；翻不到就别编。默认翻全部时间，不只是最近。'
        + '要是你在回答"我到底有没有说过这句话"，先把 includeSuperseded 打开再翻一次——后来被你改口或推翻的那些话也在里面。',
      parameters: toJsonSchema({
        query: { type: 'string', required: true, description: '你想找的是什么，几个词就够。' },
        days: { type: 'number', required: false, description: `只想翻最近多少天就传几天；不传（或传 0）就是全部。` },
        kind: { type: 'string', required: false, description: '只看某一类，比如 utterance（自己说的）、diary（日记）、heard（你听过的话）、voice（读到的别人的话）。不传就是全部。' },
        brief: { type: 'boolean', required: false, description: '只想知道有没有、大概哪几条时用；不给整段。' },
        person: { type: 'string', required: false, description: '只看跟这个人有关的事，写名字或 id 都行；认不出这个人就当没传。' },
        from: { type: 'string', required: false, description: '只看这个时间之后的事，毫秒时间戳或 ISO 时间都行；写不清就不限。' },
        to: { type: 'string', required: false, description: '只看这个时间之前的事，毫秒时间戳或 ISO 时间都行；写不清就不限。' },
        limit: { type: 'number', required: false, description: '一次翻几条，最多 20。不传就是平时那几条；查证的时候可以放宽。' },
        includeSuperseded: { type: 'boolean', required: false, description: '连后来被你改口或推翻的旧句一起翻。要说"我没说过"之前，先用它翻一遍。' },
      }),
      output: {
        schema: {
          type: 'object',
          properties: {
            found: { type: 'boolean' },
            text: { type: 'string' },
          },
          required: ['found', 'text'],
        },
        render: (_args, out) => [{ type: 'text', text: out.text }],
      },
      async execute(args) {
        try {
          const { events } = await readEventsCached(root)
          const solidIds = solidIdsOf(events, Number(deps.stageSpanDays ?? 30))
          // 配置读不到就按 literal：翻旧事不该因为设置坏了整个失败。
          let settings = null
          try { ({ config: settings } = await loadConfig(root)) } catch { /* 回落 literal */ }
          // 人先解析：id 精确优先，名字包含也算；认不出就按 null 传下去（等于没传）。
          const peopleList = await createPeople(root).list().catch(() => [])
          const personIds = personIdsOf(peopleList, args?.person)
          const { rows } = searchEvents(events, args?.query, {
            days: args?.days,
            kind: args?.kind,
            // 查证用法（mem-001）：她要回答「我到底说过没有」时放宽条数、把被改口的旧句也放回来。
            // 默认仍是 8 条且过滤旧句——不传就是老行为，一个字没变。
            limit: args?.limit,
            includeSuperseded: args?.includeSuperseded === true,
            solidIds,
            settings,
            personIds,
            from: args?.from,
            to: args?.to,
            ledgerPath: paths(root).events,
          })
          // A4：顺便翻一翻她对某个人的印象。事件翻不到、人翻到了，也算翻到了。
          const hits = matchPeople(peopleList, args?.query)
          const chunks = []
          if (rows.length) chunks.push(args?.brief ? renderBrief(rows) : renderRecall(rows))
          if (hits.length) chunks.push(renderPeople(hits))
          // 翻不到就是翻不到。0.5.0 M3 曾在这里补一段「最近三天你做过什么」的
          // recentdigest 摘要；2026-12-12（core-037）那段随 recentdigest 一起删了：
          // 摘要不是她自己的记忆，重演/反思才是。翻不到时她仍可以去问、去看账。
          if (!chunks.length) return { found: false, text: '你翻了，没翻到。' }
          return { found: true, text: chunks.join('\n\n') }
        } catch {
          // 翻不动就说翻不动，不要装作记得
          return { found: false, text: '你翻了，没翻到。' }
        }
      },
    }),
  )
}

/**
 * 重演（2026-12-12，core-037）：把一件旧事用**现在的口吻**重述一遍。
 *
 * 与 her_recall 的分工：
 *   - her_recall 是翻账：给她原句与 id，只读；
 *   - her_replay 是重演：她翻到旧事之后，用自己的话把它重说一遍，写回账本。
 * 两者不合并：翻账不该顺手写账，重演也不该替她翻。
 *
 * 三条不能松的线：
 *   1. refs 必填 1–6 条，而且必须真的存在——存在性由 appendEvent 的 knownIds
 *      校验（REF_NOT_FOUND），不是这里数一下条数就算；
 *   2. **原句永远不被盖掉**：replay 是追加一条新事件，读端原句与重述并列；
 *   3. 触发是她自己的判断（被问、翻到、发现说法对不上），系统不派活。
 */

/** 一条重演最多引几件原事。 */
export const REPLAY_REFS_MAX = 6
/** 一条重演最长多少字（与 schema 上限一致，先挡一道好回话）。 */
export const REPLAY_TEXT_MAX = 2000

/** 拒收原因翻成一句她能读的话。 */
function replayNote(err) {
  const code = String(err?.code ?? '')
  if (code === 'REF_NOT_FOUND') return 'refs 里的 id 在账本里不存在；只指你 her_recall 翻得到的那几条。'
  if (code === 'REPLAY_NEEDS_REF') return '重演要指回被重述的那一句：refs 填 1–6 条原句 id。'
  if (code === 'EMPTY_TEXT') return '把重述的那句话写出来再记。'
  if (code === 'TOO_LONG') return `一次最多 ${REPLAY_TEXT_MAX} 字，短一点。`
  return '这条没记下。'
}

/**
 * 写一条重演（`replay` 事件）。
 *
 * refs 的存在性交给 appendEvent（knownIds → validateEvent）；这里先挡
 * 「没带 refs / 超过 6 条」两种明显的形状问题。
 *
 * @returns {Promise<{ok:boolean, id?:string, note:string}>}
 */
export async function writeReplay(root = rootDir(), { text = '', refs = [], via = '', sessionId = '', now = Date.now() } = {}) {
  const body = String(text ?? '').trim()
  if (!body) return { ok: false, note: '把重述的那句话写出来再记。' }
  if (body.length > REPLAY_TEXT_MAX) return { ok: false, note: `一次最多 ${REPLAY_TEXT_MAX} 字，短一点。` }
  const list = (Array.isArray(refs) ? refs : []).map((x) => String(x ?? '').trim()).filter(Boolean)
  if (!list.length) return { ok: false, note: '重演要指回被重述的那一句：refs 填 1–6 条原句 id。' }
  if (list.length > REPLAY_REFS_MAX) return { ok: false, note: `一条重演最多引 ${REPLAY_REFS_MAX} 件事。` }
  const viaText = String(via ?? '').trim().slice(0, 120)
  const { events } = await readEvents(root)
  const model = deriveSelf(events, {})
  try {
    const ev = await appendEvent(
      {
        type: 'replay',
        text: body,
        refs: list,
        ...(viaText ? { via: viaText } : {}),
        ...(sessionId ? { sessionId } : {}),
      },
      { day: model.day, stage: model.stage, source: 'tool', now },
      root,
    )
    return { ok: true, id: ev.id, note: '记下了。' }
  } catch (err) {
    return { ok: false, note: replayNote(err) }
  }
}

/**
 * 注册 `her_replay`。
 *
 * 描述不给清单（AGENTS §17）：说清「翻到旧事之后用现在的话重述、要指回原句」
 * 就够，不写「第一步、第二步」。说不说、重演哪一条，由她自己判断。
 */
export function registerReplay(ctx, deps = {}) {
  const root = deps.root ?? rootDir()
  return ctx.tools.register(
    defineTool({
      name: 'her_replay',
      description:
        '被问起旧事、或者你自己翻到旧事的时候：把你后来怎么理解它、现在会怎么说，重述一遍记下来。'
        + 'refs 指回被重述的原句（1–6 条 id，her_recall 里抄）；原句不会被盖掉，两条会并排放着。'
        + '如果你发现账上的说法和你现在的说法对不上，也用它把对不上的地方说清。',
      parameters: toJsonSchema({
        type: 'object',
        properties: {
          text: { type: 'string', minLength: 1, maxLength: REPLAY_TEXT_MAX, description: '你现在会怎么重述那件事。' },
          refs: {
            type: 'array',
            minItems: 1,
            maxItems: REPLAY_REFS_MAX,
            items: { type: 'string' },
            description: '被重述的原句 id（1–6 条），用 her_recall 翻到的那几条。',
          },
          via: { type: 'string', maxLength: 120, description: '可选的注记：这次是在什么情境下想起来的。' },
        },
        required: ['text', 'refs'],
      }),
      output: {
        schema: toJsonSchema({
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            id: { type: 'string' },
            note: { type: 'string' },
          },
          required: ['ok', 'note'],
        }),
        render: (_args, out) => [{ type: 'text', text: out.ok ? '[重演记下了]' : `[没记下：${out.note}]` }],
      },
      async execute(args = {}, exec) {
        const who = guardWrite(deps.tenant, exec, 'her_replay')
        if (!who.ok) return { ok: false, id: '', note: who.note || '这条没记下。' }
        try {
          return await writeReplay(root, {
            text: args.text,
            refs: args.refs,
            via: args.via,
            sessionId: who?.sessionId ?? '',
          })
        } catch {
          return { ok: false, id: '', note: '这条没记下。' }
        }
      },
    }),
  )
}

