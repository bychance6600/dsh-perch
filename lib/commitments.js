/**
 * commitments.js —— 0.5.0 M5d：她说过要做的，落回唤醒时那张纸条上。
 *
 * 只提醒、不替她写纸条；只读派生、不落账本；只认 origin:'self'（主人话里
 * 的「我以后 / 我们说好」归 M5c 的印象口袋）。
 */

export const COMMIT_MAX = 3
export const COMMIT_CHARS = 40
export const COMMIT_DAYS = 7

/** 承诺做：「回头/等会/下次… + 我(要/会)+动作」或「把……划掉」这种。 */
const DO_RE = /(?:回头|等会|等会儿|下次|改天|明天|后天|晚点|有空)[^。！？!?；;\n]{0,20}?(?:我[^。！？!?；;\n]{0,20}?(?:会|要|去|来|帮|问|看|做|写|补|划|约|找|给|买|弄|修|洗|刷|收|整|收拾|试|学|改|删)|把[^。！？!?；;\n]{0,20}?(?:划|做|写|补|弄|改|删|发))/

/** 承诺不做：收口、放过、搁下。 */
const NOTDO_RE = /先不做|不做了|结了|算结|不做就行|先放|搁着|放过它|不弄了/

/** 答应：把话说死的那几种。 */
const PROMISE_RE = /我答应|说好了|说好|答应你|行[，。,]?\s*(?:不)?做/

/** 兑现：她后来自己交代做完了。 */
const DONE_RE = /划了|划掉|做了|结了|写好了|补上了|弄好了|办好了|删了|删掉|完成了/

function timeOf(e) {
  const raw = e?.at ?? e?.ts ?? e?.time
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw
  const t = Date.parse(String(raw ?? ''))
  return Number.isFinite(t) ? t : NaN
}

function pad(n) {
  return String(n).padStart(2, '0')
}

function monthDay(ts) {
  const d = new Date(ts)
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function sentences(text) {
  return String(text ?? '').split(/(?<=[。！？!?…\n])/).filter((s) => s.trim())
}

function bigrams(s) {
  const out = new Set()
  const t = String(s ?? '').replace(/[^\p{Script=Han}\p{L}\p{N}]/gu, '')
  for (let i = 0; i < t.length - 1; i += 1) out.add(t.slice(i, i + 2))
  return out
}

function share(a, b) {
  const x = bigrams(a)
  if (!x.size) return false
  for (const g of bigrams(b)) if (x.has(g)) return true
  return false
}

/**
 * 一段话里识别出的承诺。
 * @returns {Array<{kind:'do'|'notdo'|'promise', text:string}>}
 */
export function findCommitments(text) {
  const out = []
  for (const raw of sentences(text)) {
    const s = raw.trim()
    if (!s) continue
    let kind = ''
    if (PROMISE_RE.test(s)) kind = 'promise'
    else if (DO_RE.test(s)) kind = 'do'
    else if (NOTDO_RE.test(s)) kind = 'notdo'
    if (!kind) continue
    const t = s.length > COMMIT_CHARS ? s.slice(0, COMMIT_CHARS - 1) + '…' : s
    out.push({ kind, text: t })
  }
  return out
}

/**
 * 最近的、还没见兑现的承诺。新的在前，最多 `max` 条。
 *
 * @param {Array} events 账本事件
 * @param {{now?:number, days?:number, max?:number, notes?:Array}} o
 */
export function pendingCommitments(events, o = {}) {
  const now = Number(o.now ?? Date.now())
  const days = Math.max(1, Number(o.days ?? COMMIT_DAYS))
  const max = Math.max(1, Number(o.max ?? COMMIT_MAX))
  const since = now - days * 86_400_000
  const notes = Array.isArray(o.notes) ? o.notes : null
  const mine = (events ?? [])
    .filter((e) => String(e?.type ?? '') === 'utterance' && String(e?.origin ?? '') === 'self')
    .map((e) => ({ at: timeOf(e), text: String(e?.text ?? ''), behavior: e?.behavior ?? null }))
    .filter((e) => Number.isFinite(e.at) && e.at >= since && e.at <= now)
    .sort((a, b) => a.at - b.at)

  const found = []
  for (const e of mine) {
    // core-052 事实纯聚合：写入端识别过 behavior 的，直接认它；旧事件才回退分句正则。
    if (e.behavior && typeof e.behavior === 'object' && 'promise' in e.behavior) {
      if (e.behavior.promise) {
        const t = e.text.length > COMMIT_CHARS ? e.text.slice(0, COMMIT_CHARS - 1) + '…' : e.text
        found.push({ kind: 'promise', text: t, at: e.at })
      }
      continue
    }
    for (const c of findCommitments(e.text)) found.push({ ...c, at: e.at })
  }
  if (!found.length) return []

  // 同一句话说过两次只算一条（取最后一次）。
  const byText = new Map()
  for (const c of found) byText.set(c.text, c)
  const uniq = [...byText.values()].sort((a, b) => b.at - a.at)

  const alive = []
  for (const c of uniq) {
    // 兑现 1：她后来自己说「划了 / 做了 / 结了」并且跟这句有关。
    const done = mine.some((e) => e.at > c.at && DONE_RE.test(e.text) && share(e.text, c.text))
    if (done) continue
    // 兑现 2：跟纸条有关的承诺，纸已经空了（她划完了 / 换了张纸）。
    if (/纸上|纸条|那张纸|第\s*\d+\s*条/.test(c.text) && notes && notes.length === 0) continue
    alive.push({ ...c, day: monthDay(c.at) })
    if (alive.length >= max) break
  }
  return alive
}

/**
 * 唤醒时追加在纸条后面的一段；没有未兑现的承诺就返回空串。
 */
export function reminderBlock(events, o = {}) {
  const list = pendingCommitments(events, o)
  if (!list.length) return ''
  return ['你上回说过：', ...list.map((c) => `- ${c.day}「${c.text}」（还没见你兑现）`)].join('\n')
}
