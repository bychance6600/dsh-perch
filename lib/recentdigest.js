/**
 * recentdigest.js —— 0.5.0 M3/M4：「最近三天你做过什么」的事实摘要。
 *
 * 只数发生过几件什么事，不抄正文、不带评价；别人的私聊不摊开。
 * 摘要只给这一轮一个立足点，不是第二份记忆。
 */

const DAY_MS = 86_400_000

/** 只这四类算「做过的事」。meta/judge 之类是内部流水，不进摘要。 */
const LABELS = {
  utterance: ['说过', '句'],
  diary: ['写过', '篇日记'],
  answer: ['答过', '次'],
  heard: ['听过', '句'],
}

const ORDER = ['utterance', 'diary', 'answer', 'heard']

function pad(n) {
  return String(n).padStart(2, '0')
}

/** 本地日（跟 recall 的 localDay 同一个口径，但要自己算，不能引 recall）。 */
function dayKey(ts) {
  const d = new Date(ts)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function monthDay(ts) {
  const d = new Date(ts)
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** 事件时间：at / ts 都认；认不出就跳过。 */
function timeOf(e) {
  const raw = e?.at ?? e?.ts ?? e?.time
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw
  const t = Date.parse(String(raw ?? ''))
  return Number.isFinite(t) ? t : NaN
}

/** 这条事件该不该进摘要（私聊只听她自己说，不摊开别人说的）。 */
function countable(e) {
  const type = String(e?.type ?? '')
  if (!LABELS[type]) return false
  if (type === 'heard' && String(e?.visibility ?? '') === 'private') return false
  return true
}

/**
 * 按天聚合，每天一行，最多 `days` 天、共 `maxLines` 行。
 * @returns {{days: Array<{day:string, items:Array<{type:string,n:number}>}>}}
 */
export function digestDays(events, o = {}) {
  const now = Number(o.now ?? Date.now())
  const days = Math.max(1, Math.min(7, Number(o.days ?? 3)))
  const maxLines = Math.max(1, Math.min(9, Number(o.maxLines ?? 5)))
  const since = now - days * DAY_MS
  const buckets = new Map()
  for (const e of events ?? []) {
    if (!countable(e)) continue
    const at = timeOf(e)
    if (!Number.isFinite(at) || at < since || at > now) continue
    const day = dayKey(at)
    const row = buckets.get(day) ?? {}
    row[String(e.type)] = (row[String(e.type)] ?? 0) + 1
    buckets.set(day, row)
  }
  const out = []
  for (const day of [...buckets.keys()].sort()) {
    const row = buckets.get(day)
    const items = ORDER.filter((t) => row[t]).map((t) => ({ type: t, n: row[t] }))
    if (items.length) out.push({ day, items })
  }
  return { days: out.slice(-maxLines) }
}

function phrase(item) {
  const [verb, unit] = LABELS[item.type]
  return `${verb} ${item.n} ${unit}`
}

/**
 * M3：her_recall 无命中时给她的立足点（≤5 行，第一行带「没翻到」）。
 */
export function recentDigestText(events, o = {}) {
  const now = Number(o.now ?? Date.now())
  const days = Math.max(1, Math.min(7, Number(o.days ?? 3)))
  const { days: rows } = digestDays(events, { now, days, maxLines: 4 })
  const head = `你翻了，没翻到。最近${days === 3 ? '三' : days}天你做过什么：`
  if (!rows.length) return `${head}\n- 这几天没什么动静。`
  const lines = rows.map((r) => `- ${monthDay(Date.parse(r.day + 'T12:00:00'))}｜${r.items.map(phrase).join('，')}`)
  return [head, ...lines].join('\n')
}

/**
 * M4：搬屋子首屏那一行（≤120 字，压成一句）。
 */
export function digestLine(events, o = {}) {
  const now = Number(o.now ?? Date.now())
  const maxChars = Math.max(20, Number(o.maxChars ?? 120))
  const { days: rows } = digestDays(events, { now, days: 3, maxLines: 3 })
  const total = new Map()
  for (const r of rows) for (const it of r.items) total.set(it.type, (total.get(it.type) ?? 0) + it.n)
  if (!total.size) return ''
  const body = ORDER.filter((t) => total.get(t)).map((t) => phrase({ type: t, n: total.get(t) })).join('、')
  const line = `最近三天：${body}。`
  return line.length > maxChars ? line.slice(0, maxChars - 1) + '…' : line
}
