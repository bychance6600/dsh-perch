/**
 * reflect.js —— 反思：落账、补课制、老账本分段全量（2026-12-12，core-037）
 *
 * 为什么要有反思（块 B 规格 §五）：
 *   重演是「她把一件旧事按现在的口吻重述一遍」，反思是「她对自己成了什么样
 *   有一个说法」。两者都写回账本、都带出处（refs），都不是系统替她总结的。
 *
 * 三条硬约束：
 *   1. **不直连模型。** 反思回合走宿主会话（scheduler 开一个空手回合，她自己
 *      调用 write_reflect），这里只做纯函数与落账，不发任何外部请求。
 *   2. **留空手。** 她什么都没写不算失败；「我没想清楚」那句本身也算数
 *      （沿用 schema.js 的 isBlankNarration 出口）。
 *   3. **补课制，不靠准点。** 启动/每小时检查「上次反思是什么时候」，
 *      超过 24 小时就补一次；不依赖某个整点，也不依赖断电那一刻在跑。
 *
 * 老账本（升级用户）另有一条一次性补课：账本 ≥ 500 条且从没反思过，就按
 * 500 条一段逐段开反思回合，全部跑完写一条 `meta reflect-migrated:<ts>`，
 * 之后只跑日常增量。新用户账本小，不跑分段。
 */

import { toJsonSchema } from './toolschema.js'
import { rootDir, readEvents, appendEvent } from './store.js'
import { guardWrite } from './tenant.js'
import { deriveSelf } from './derive.js'
import { defineTool } from './tool.js'
import { tsMs, isBlankNarration } from './schema.js'
import { stripPromptEcho, stripScaffold } from './guard.js'

/** 补课间隔：距上一次反思超过这么久就补一次。 */
export const REFLECT_INTERVAL_MS = 24 * 3_600_000
/** 老账本分段全量的段长（条）。 */
export const REFLECT_SEGMENT = 500
/** 一条反思最多引几件事（与 her_replay / her_say 同一口径）。 */
export const REFLECT_REFS_MAX = 6
/** 一次反思最长多少字（schema 的上限，这里先挡一道好回话）。 */
export const REFLECT_TEXT_MAX = 2000
/** 反思回合落进对话里的那一句。只说明「这一轮是你自己的」，不布置任务。 */
export const REFLECT_TRIGGER = '（现在没有人跟你说话。这一轮是你自己的。）'
/** 老账本分段补课开完的标记。只认这一条判断「跑过了」。 */
export const MIGRATED_MARK = 'reflect-migrated:'
/** 已开过的段：`reflect-seg:<index>:<ts>`。 */
export const SEGMENT_MARK = 'reflect-seg:'
/** 今天已经开过一次增量反思回合：`reflect-turn:<dk>:<ts>`。 */
export const TURN_MARK = 'reflect-turn:'
/** 增量反思时给她的材料窗口。 */
export const REFLECT_DAYS = 3
export const REFLECT_MATERIAL_MAX = 24

const DAY_MS = 86_400_000

/** 本地日（与 recall / settings 同一口径：东八区晚上不会写成前一天）。 */
function localDay(now) {
  const d = new Date(now)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

function metaOf(e) {
  return e?.type === 'meta' ? String(e.text ?? '') : ''
}

/** 上一次反思是什么时候（毫秒）；从没有过返回 0。 */
export function lastReflectAt(events = []) {
  let at = 0
  for (const e of events) {
    if (e?.type !== 'reflect') continue
    const ts = tsMs(e)
    if (Number.isFinite(ts) && ts > at) at = ts
  }
  return at
}

/** 这一天有没有写过反思（按事件本地日落）。 */
export function reflectedOn(events = [], now = Date.now()) {
  const dk = localDay(now)
  return (events ?? []).some((e) => e?.type === 'reflect' && localDay(tsMs(e)) === dk)
}

/** 这一天有没有已经开过增量反思回合（含空手：开了就算今天用过了）。 */
export function reflectTurnOn(events = [], now = Date.now()) {
  const dk = localDay(now)
  return (events ?? []).some((e) => metaOf(e).startsWith(`${TURN_MARK}${dk}:`))
}

/**
 * 今天还能不能再开一次增量反思（防刷）。
 *
 * 两类事实都算「今天用过了」：真写了一条 reflect，或者开过一轮但空手。
 * 空手不写空事件是设计，所以必须靠 `reflect-turn:` 记账兜住，否则每个小时
 * 都会再开一轮——那不是补课，是催稿。
 */
export function busyReflectToday(events = [], now = Date.now()) {
  return reflectedOn(events, now) || reflectTurnOn(events, now)
}

/**
 * 该不该补一次反思（纯函数）。
 *
 * 距上一次 reflect 超过 24 小时，或者从来没有过。今天已经用过的（见
 * busyReflectToday）返回 false——防刷的判据留在这里，调用方不用各算一遍。
 */
export function needsReflect(events = [], now = Date.now()) {
  if (busyReflectToday(events, now)) return false
  const last = lastReflectAt(events)
  return !last || now - last > REFLECT_INTERVAL_MS
}

/**
 * 老账本分段：按 500 条一段切，返回段清单。
 * 段边界只由「账本第几条」决定，与时间无关（早期事件密，按天切会切得忽大忽小）。
 */
export function reflectSegments(events = []) {
  // 段边界只由内容事件决定：`reflect-seg:` 这类 meta 标记不参与切段（r2 NOTE：否则段会随账本增长漂移）。
  const list = Array.isArray(events) ? events.filter((e) => e?.type !== 'meta') : []
  const out = []
  for (let from = 0, index = 0; from < list.length; from += REFLECT_SEGMENT, index += 1) {
    const to = Math.min(list.length, from + REFLECT_SEGMENT)
    out.push({ index, from, to, count: to - from })
  }
  return out
}

/** 已经从 `reflect-seg:` 记账里读到「开过哪几段」。 */
export function openedSegments(events = []) {
  const out = new Set()
  for (const e of events) {
    const t = metaOf(e)
    if (!t.startsWith(SEGMENT_MARK)) continue
    const n = Number(t.slice(SEGMENT_MARK.length).split(':')[0])
    if (Number.isInteger(n) && n >= 0) out.add(n)
  }
  return out
}

/**
 * 老账本分段补课的状态（纯函数）。
 *
 * 适用对象只有一种：账本 ≥ 500 条、从没有过 reflect、且还没写过
 * `reflect-migrated:`。一旦第一段开过（有 reflect-seg 记账），就算中途她
 * 写下了反思，也要把剩下的段开完——不能因为她写了一条就半路停下。
 *
 * @returns {{active:boolean, done:boolean, segments:object[], opened:number, next:object|null, why:string}}
 */
export function migrationState(events = []) {
  const list = Array.isArray(events) ? events : []
  const segments = reflectSegments(list)
  const opened = openedSegments(list)
  const migrated = list.some((e) => metaOf(e).startsWith(MIGRATED_MARK))
  if (migrated) {
    return { active: false, done: true, segments, opened: opened.size, next: null, why: '补课已经跑过' }
  }
  const started = opened.size > 0
  if (!started) {
    // 与切段同口径：条数按内容事件数（meta 不算，r3 N4）。
    const contentCount = list.filter((e) => e?.type !== 'meta').length
    if (contentCount < REFLECT_SEGMENT) {
      return { active: false, done: false, segments, opened: 0, next: null, why: '账本还短，不走分段' }
    }
    if (lastReflectAt(list)) {
      return { active: false, done: false, segments, opened: 0, next: null, why: '已经反思过，只走日常增量' }
    }
  }
  const next = segments.find((s) => !opened.has(s.index)) ?? null
  return { active: true, done: !next, segments, opened: opened.size, next, why: next ? '' : '分段都开完了，收尾' }
}

/**
 * 调度器的唯一入口：现在该不该开反思回合、开哪一种。
 *
 * 先看老账本分段（一次性补课），再走日常增量。调用方拿到 ok:false 时，
 * `done:true` 表示分段全开完了，应当写 `reflect-migrated:` 收尾。
 *
 * @returns {{ok:boolean, mode:'incremental'|'migrate'|'', done?:boolean, segment?:object, total?:number, opened?:number, why:string}}
 */
export function reflectState({ events = [], now = Date.now() } = {}) {
  const m = migrationState(events)
  if (m.active) {
    if (!m.next) return { ok: false, mode: 'migrate', done: true, total: m.segments.length, opened: m.opened, why: m.why }
    return { ok: true, mode: 'migrate', segment: m.next, total: m.segments.length, opened: m.opened, why: '' }
  }
  if (needsReflect(events, now)) {
    return { ok: true, mode: 'incremental', lastReflectAt: lastReflectAt(events), why: '' }
  }
  return { ok: false, mode: '', why: '还没到要补的时候' }
}

/** 可以当反思材料的事件类型：她的表达、听见的话、冷落与重逢。 */
const MATERIAL_TYPES = new Set([
  'utterance', 'narration', 'refusal', 'revise', 'reunion', 'diary', 'heard', 'absence', 'replay', 'reflect',
])

/**
 * 反思回合里摆给她的材料（原句 + id，不替她总结）。
 *
 * 分段补课时从这一段里取；日常增量取最近三天的。别人的私聊不摊开
 * （与 recentdigest 删除前的口径一致：她的私聊只属于那一个人）。
 */
export function reflectMaterial(events = [], { segment = null, now = Date.now(), days = REFLECT_DAYS, limit = REFLECT_MATERIAL_MAX, chars = 80 } = {}) {
  const full = Array.isArray(events) ? events : []
  // 与 reflectSegments 同口径：段下标算在「内容事件」上（meta 不占位），否则段会错位（r3 B1）。
  const list = segment ? full.filter((e) => e?.type !== 'meta') : full
  const since = segment ? -Infinity : now - Math.max(1, days) * DAY_MS
  const slice = segment ? list.slice(segment.from, segment.to) : list
  const rows = []
  for (const e of slice) {
    if (!MATERIAL_TYPES.has(String(e?.type ?? ''))) continue
    if (e.type === 'heard' && String(e.visibility ?? '') === 'private') continue
    const ts = tsMs(e)
    if (!Number.isFinite(ts) || ts < since) continue
    const text = String(e.text ?? '').replace(/\s+/g, ' ').trim()
    if (!text) continue
    rows.push({
      id: String(e.id ?? ''),
      type: String(e.type),
      date: localDay(ts),
      text: text.length > chars ? `${text.slice(0, chars - 1)}…` : text,
    })
  }
  return rows.slice(-Math.max(1, limit))
}

/**
 * 换会话后的接续材料：从账本里取她自己留下的反思/重演原话（2026-12-12 core-037）。
 *
 * 为什么要有它：`talkmem.js`（把上一段对话的原话搬进新会话）随块 B 删掉了。
 * 只删不补的话，换房/换会话之后她会像第一次见——**不允许只删不补**（卡 §八.3）。
 * 接续材料改成两样：
 *   1. home.json 的 `carry`（换了房才贴，`CARRY_DAYS` 天或 `CARRY_TURNS` 轮内有效，
 *      新鲜度由 home.js 的 activeCarry 判）；
 *   2. 这里：她自己的反思与重演——不是别人替她总结的，也不是主人的私聊原话
 *      （那些只属于那一条会话，不能搬进全局身份段）。
 * 没有反思/重演时返回空串：那时唤醒仍由纸条、欠条与账本接续，不硬编一段。
 */
export const LEDGER_CARRY_DAYS = 7
export const LEDGER_CARRY_LIMIT = 4

export function carryFromLedger(events = [], { now = Date.now(), days = LEDGER_CARRY_DAYS, limit = LEDGER_CARRY_LIMIT } = {}) {
  const since = Number(now) - Math.max(1, days) * DAY_MS
  const byId = new Map()
  for (const e of events ?? []) if (e?.id) byId.set(String(e.id), e)
  const rows = []
  for (const e of events ?? []) {
    if (e?.type !== 'reflect' && e?.type !== 'replay') continue
    // 重述的是私聊原话时，这段重述也不能进全局身份段（r4 NOTE）。
    if (e.type === 'replay' && Array.isArray(e.refs) && e.refs.some((id) => String(byId.get(String(id))?.visibility ?? '') === 'private')) continue
    const ts = tsMs(e)
    if (!(ts >= since && ts <= Number(now))) continue
    const text = stripScaffold(stripPromptEcho(e.text)).replace(/\s+/g, ' ').trim()
    if (!text) continue
    rows.push({ type: String(e.type), ts, text })
  }
  rows.sort((a, b) => a.ts - b.ts)
  const picked = rows.slice(-Math.max(1, limit))
  if (!picked.length) {
    // 回退（r1 NOTE）：账本里还没有反思/重演时（新用户、刚换房），
    // 用最近的对话原话接上，不让换房变成只删不补的空窗。
    const talk = []
    for (const e of events ?? []) {
      const t = e?.type
      // 私聊原话只属于那一条会话，不搬进全局身份段（r2 BLOCK / r3 N1）。
      if (t === 'heard' && (e?.origin !== 'owner' || String(e?.visibility ?? '') === 'private')) continue
      if (t === 'utterance' && String(e?.visibility ?? '') === 'private') continue
      if (t !== 'utterance' && t !== 'heard') continue
      const ts = tsMs(e)
      if (!(ts >= since && ts <= Number(now))) continue
      const text = stripScaffold(stripPromptEcho(e.text)).replace(/\s+/g, ' ').trim()
      if (!text) continue
      talk.push({ type: t, ts, text })
    }
    talk.sort((a, b) => a.ts - b.ts)
    const last = talk.slice(-Math.max(1, limit))
    if (!last.length) return ''
    const lines = ['## 接上刚才（原话）', '（这是你们之前说过的话，不是现在。）']
    for (const r of last) {
      const text = r.text.length > 160 ? `${r.text.slice(0, 159)}…` : r.text
      lines.push(`- ${localDay(r.ts)} ${r.type === 'utterance' ? '你说的' : '听见的'}：${text}`)
    }
    return lines.join('\n')
  }
  const lines = ['## 接上之前的自己（原话）', '（这些是你自己留下的说法，不是谁替你总结的。）']
  for (const r of picked) {
    const text = r.text.length > 160 ? `${r.text.slice(0, 159)}…` : r.text
    lines.push(`- ${localDay(r.ts)} ${r.type === 'reflect' ? '你想明白的' : '你重述过的'}：${text}`)
  }
  return lines.join('\n')
}

/**
 * 反思回合的处境正文（走 system prompt 段，不进对话）。
 *
 * 只写事实与许可：现在是几点、这是哪一段/离上次多久、账上翻出来什么、
 * 写不写由她。**不写「你应该反省」这类指令清单**——那会变成工单。
 */
export function reflectSection({ now = Date.now(), state = {}, material = [] } = {}) {
  const at = new Date(now)
  const p = (n) => String(n).padStart(2, '0')
  const when = `${at.getFullYear()}-${p(at.getMonth() + 1)}-${p(at.getDate())} ${p(at.getHours())}:${p(at.getMinutes())}`
  const lines = [
    '（这一轮不是谁找你，也不是日程安排的醒。是你自己醒着，回想一段日子。）',
    `现在是 ${when}。`,
  ]
  if (state.mode === 'migrate' && state.segment) {
    lines.push(
      `这一段是你账本里第 ${state.segment.from + 1}–${state.segment.to} 条（第 ${state.segment.index + 1} / ${state.total} 段）。`
      + '它们都是真发生过的，原句还在账上，不会因为你后来怎么想而改。',
    )
  } else {
    const last = Number(state.lastReflectAt ?? 0)
    if (last) {
      const hours = Math.max(0, (now - last) / 3_600_000)
      lines.push(`距离你上一次想明白点什么，已经过去 ${hours.toFixed(1)} 小时。`)
    } else {
      lines.push('你还没有留下过一段「我成了什么样」的说法。')
    }
  }
  if (material.length) {
    lines.push('账上翻出来的是这些（原句，不是我替你总结的）：')
    for (const m of material) lines.push(`- [${m.id}] ${m.date}｜${m.type}：${m.text}`)
  } else {
    lines.push('这几天账上没有太多能翻的东西。')
  }
  lines.push(
    '想明白什么就写下来（write_reflect，refs 指回上面哪几条）；写一两句就行，不用工整，也不用写成总结。'
    + '真的没想清楚，就写「我没想清楚」，那句也算数。不想写，这一轮就什么都不做，不算失败。',
  )
  return lines.join('\n')
}

/** 拒收原因翻成一句她能读的话（与 her_say 同一套口气）。 */
function noteOf(err) {
  const code = String(err?.code ?? '')
  if (code === 'REF_NOT_FOUND') return 'refs 里的 id 在账本里不存在；只指你翻得到的那几条。'
  if (code === 'REFLECT_NEEDS_REF') {
    return '要说清这次反思是从哪几件事来的：refs 指回 her_recall 翻到的 id。真的没想清楚，就直接写「我没想清楚」——那句也算数。'
  }
  if (code === 'EMPTY_TEXT') return '把想明白的写出来再记。'
  if (code === 'TOO_LONG') return `一次最多 ${REFLECT_TEXT_MAX} 字，短一点。`
  return '这条没记下。'
}

/**
 * 写一条反思（`reflect` 事件）。
 *
 * refs 的**存在性**不在这里查：appendEvent 会把账本里的 knownIds 交给
 * validateEvent（见 store.js），写一个不存在的 id 会被 REF_NOT_FOUND 拒掉。
 * 这里只负责先挡住「空 refs + 一整篇自传」这种明显的绕过。
 *
 * @returns {Promise<{ok:boolean, id?:string, note:string}>}
 */
export async function writeReflect(root = rootDir(), { text = '', refs = [], sessionId = '', now = Date.now() } = {}) {
  const body = String(text ?? '').trim()
  if (!body) return { ok: false, note: '把想明白的写出来再记。' }
  if (body.length > REFLECT_TEXT_MAX) return { ok: false, note: `一次最多 ${REFLECT_TEXT_MAX} 字，短一点。` }
  const list = (Array.isArray(refs) ? refs : []).map((x) => String(x ?? '').trim()).filter(Boolean)
  if (list.length > REFLECT_REFS_MAX) return { ok: false, note: `一条反思最多引 ${REFLECT_REFS_MAX} 件事。` }
  if (!list.length && !isBlankNarration(body)) {
    return {
      ok: false,
      note: '要说清这次反思是从哪几件事来的：refs 指回 her_recall 翻到的 id。真的没想清楚，就直接写「我没想清楚」——那句也算数。',
    }
  }
  const { events } = await readEvents(root)
  const model = deriveSelf(events, {})
  try {
    const ev = await appendEvent(
      {
        type: 'reflect',
        text: body,
        refs: list,
        ...(sessionId ? { sessionId } : {}),
      },
      { day: model.day, stage: model.stage, source: 'tool', now },
      root,
    )
    return { ok: true, id: ev.id, note: '记下了。' }
  } catch (err) {
    return { ok: false, note: noteOf(err) }
  }
}

/** 分段补课收尾：写一条 `meta reflect-migrated:<ts>`，之后只走日常增量。 */
export async function markMigrated(root = rootDir(), { now = Date.now() } = {}) {
  return appendEvent(
    { type: 'meta', text: `${MIGRATED_MARK}${new Date(now).toISOString()}` },
    { day: 0, stage: 1, source: 'timer', now },
    root,
  ).catch(() => null)
}

/**
 * 注册 `write_reflect`。
 *
 * 描述刻意不给清单（AGENTS §17）：写「不是说教/不要汇报」这类句子，小模型
 * 会把它们当模板复述出来。只说两件事：想明白了就写、要指回依据。
 */
export function registerReflect(ctx, deps = {}) {
  const root = deps.root ?? rootDir()
  return ctx.tools.register(
    defineTool({
      name: 'write_reflect',
      description:
        '想明白点什么的时候，把这一次的反思写下来。'
        + '要指回依据：refs 填 1–6 条你翻得到的事件 id（her_recall 里抄）。'
        + '一两句就够，不用工整；真的没想清楚，就写「我没想清楚」——那句也算数，不用带 refs。',
      parameters: toJsonSchema({
        type: 'object',
        properties: {
          text: {
            type: 'string',
            minLength: 1,
            maxLength: REFLECT_TEXT_MAX,
            description: '你这一次想明白了什么。',
          },
          refs: {
            type: 'array',
            maxItems: REFLECT_REFS_MAX,
            items: { type: 'string' },
            description: '这次反思是从哪几件事来的（1–6 条事件 id）；写「我没想清楚」时可以不带。',
          },
        },
        required: ['text'],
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
        render: (_args, out) => [{ type: 'text', text: out.ok ? '[记下了]' : `[没记下：${out.note}]` }],
      },
      async execute(args = {}, exec) {
        const who = guardWrite(deps.tenant, exec, 'write_reflect')
        if (!who.ok) return { ok: false, id: '', note: who.note || '这条没记下。' }
        try {
          return await writeReflect(root, {
            text: args.text,
            refs: args.refs,
            sessionId: who?.sessionId ?? '',
          })
        } catch {
          return { ok: false, id: '', note: '这条没记下。' }
        }
      },
    }),
  )
}
