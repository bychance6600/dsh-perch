/**
 * reflect.test.mjs —— core-037 反思机制：补课制、老账本分段、空手、接续材料、
 * 定型兜底出口（卡 §八.4）。
 *
 * 不测「模型会不会反省」——那是宿主会话里的事；这里只钉纯函数与落账：
 *   · 什么时候该补（>24h / 从没有 / 今天已用过）；
 *   · 老账本 ≥500 条且从没反思 → 每 500 条一段，只跑一次；
 *   · 没想清楚就写「我没想清楚」是合法出口（空手不写空事件）；
 *   · talkmem 删除后，换房接续来自她自己的反思/重演原话；
 *   · 定型度旧的兜底出口已删（core-044）：写得够多但一直飘，不再降级判为定型。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('调度接线：maybeReflect 在 tick 里真的被调用（不许只定义不调用）', () => {
  // 2026-12-12 r1 BLOCK：调度器里只写了定义、tick 没调用，补课/分段全是死代码。
  const s = readFileSync(new URL('../lib/scheduler.js', import.meta.url), 'utf8')
  assert.ok((s.match(/maybeReflect\(/g) || []).length >= 2, 'maybeReflect 必须有调用点')
})

import {
  needsReflect, busyReflectToday, reflectedOn, reflectTurnOn, lastReflectAt,
  reflectSegments, migrationState, reflectState, reflectMaterial, reflectSection,
  writeReflect, carryFromLedger,
  REFLECT_SEGMENT, REFLECT_INTERVAL_MS,
} from '../lib/reflect.js'
import { appendEvent, readEvents } from '../lib/store.js'
import { typingOf } from '../lib/derive.js'

const HOUR = 3_600_000
const DAY = 86_400_000
const NOW = Date.parse('2026-12-12T10:00:00+08:00')

function ev(id, type, ts, text, extra = {}) {
  return { id, v: 1, type, ts: new Date(ts).toISOString(), text, ...extra }
}

const reflect = (id, ts, text) => ev(id, 'reflect', ts, text, { refs: ['ev_seed'] })
const meta = (id, ts, text) => ev(id, 'meta', ts, text)

async function withRoot(fn) {
  const root = await mkdtemp(join(tmpdir(), 'fish-reflect-'))
  try {
    return await fn(root)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

// ---------------------------------------------------------------- 补课判定

test('needsReflect：从没有过、或距上次超过 24h 要补；刚补过不要', () => {
  assert.equal(needsReflect([], NOW), true, '没有反思 → 该补')
  assert.equal(needsReflect([reflect('ev_r1', NOW - 25 * HOUR, '我想明白了一点。')], NOW), true)
  assert.equal(needsReflect([reflect('ev_r1', NOW - 2 * HOUR, '我想明白了一点。')], NOW), false)
  // 边界：刚好 24h 不算超过
  assert.equal(needsReflect([reflect('ev_r1', NOW - REFLECT_INTERVAL_MS, 'x')], NOW), false)
  assert.equal(needsReflect([reflect('ev_r1', NOW - REFLECT_INTERVAL_MS - 1, 'x')], NOW), true)
  // ts 坏了按「从没有过」处理，不当作刚补过
  assert.equal(needsReflect([{ type: 'reflect', ts: 'not-a-date' }], NOW), true)
})

test('busyReflectToday：今天写过反思、或今天开过反思回合（空手）都算用过了', () => {
  assert.equal(reflectedOn([reflect('ev_r1', NOW, 'x')], NOW), true)
  assert.equal(reflectedOn([reflect('ev_r1', NOW - DAY, 'x')], NOW), false)
  assert.equal(reflectTurnOn([meta('ev_m1', NOW, `reflect-turn:${new Date(NOW).getFullYear()}-12-12:${NOW}`)], NOW), true)
  assert.equal(busyReflectToday([reflect('ev_r1', NOW, 'x')], NOW), true)
  assert.equal(busyReflectToday([meta('ev_m1', NOW, `reflect-turn:2026-12-12:${NOW}`)], NOW), true)
  assert.equal(busyReflectToday([reflect('ev_r1', NOW - 2 * DAY, 'x')], NOW), false)
  // 今天已经用过 → needsReflect 也返回 false（防刷只在这一处判）
  assert.equal(needsReflect([reflect('ev_r1', NOW, 'x')], NOW), false)
})

test('lastReflectAt：取最新的一条；没有就是 0', () => {
  assert.equal(lastReflectAt([]), 0)
  assert.equal(lastReflectAt([reflect('ev_r1', NOW - 3 * DAY, 'a'), reflect('ev_r2', NOW - DAY, 'b')]), NOW - DAY)
})

// ---------------------------------------------------------------- 老账本分段

test('分段：每 500 条一段，段边界按账本条数、最后一段不满也算', () => {
  const events = Array.from({ length: 1200 }, (_, i) => ev(`ev_${i}`, 'utterance', NOW - (1200 - i) * 1000, `第${i}句`))
  const segs = reflectSegments(events)
  assert.equal(REFLECT_SEGMENT, 500)
  assert.equal(segs.length, 3)
  assert.deepEqual(segs.map((s) => [s.from, s.to, s.count]), [[0, 500, 500], [500, 1000, 500], [1000, 1200, 200]])
  assert.deepEqual(reflectSegments([]), [], '空账本没有段')
})

test('分段材料覆盖全部内容事件（meta 不占段位，r3 B1）', () => {
  const events = []
  for (let i = 0; i < 600; i++) {
    const ts = new Date(NOW - 1e6 + i).toISOString()
    events.push({ id: `m${i}`, type: 'meta', ts, text: 'x' })
    events.push(ev(`u${i}`, 'utterance', ts, `第${i}句`))
  }
  const seen = new Set()
  for (const s of reflectSegments(events)) {
    for (const r of reflectMaterial(events, { segment: s, now: NOW, limit: 500, chars: 40 })) seen.add(r.id)
  }
  assert.equal(seen.size, 600, '每一条内容事件都要进到某一段的材料里')
})

test('migrationState：只在 ≥500 条、从没反思、没跑过时生效；开过的段不重开', () => {
  const big = Array.from({ length: 620 }, (_, i) => ev(`ev_${i}`, 'utterance', NOW - 620 * 1000 + i * 1000, `第${i}句`))
  assert.equal(migrationState(big.slice(0, 499)).active, false, '499 条不走分段')
  const st = migrationState(big)
  assert.equal(st.active, true)
  assert.equal(st.next.index, 0, '从第一段开始')
  assert.equal(st.opened, 0)

  // 开过第 0 段：下一段是 1（她中途写没写反思都不影响把段开完）
  const withSeg = [...big, meta('ev_m0', NOW, `reflect-seg:0:${new Date(NOW).toISOString()}`)]
  assert.equal(migrationState(withSeg).next.index, 1)

  // 跑完（写了 reflect-migrated）→ 不再分段，也不再看账本大小
  const done = [...withSeg, meta('ev_m1', NOW, `reflect-migrated:${new Date(NOW).toISOString()}`)]
  const dst = migrationState(done)
  assert.equal(dst.active, false)
  assert.equal(dst.done, true)

  // 已经反思过的新账本（不足 500 也一样）不走分段
  const withReflect = [...big, reflect('ev_r1', NOW - HOUR, '我想明白了。')]
  assert.equal(migrationState(withReflect).active, false)
})

test('reflectState：老账本先分段补课，跑完一段再报下一段；小账本走日常增量', () => {
  const big = Array.from({ length: 600 }, (_, i) => ev(`ev_${i}`, 'utterance', NOW - 600 * 1000 + i * 1000, `第${i}句`))
  const first = reflectState({ events: big, now: NOW })
  assert.equal(first.ok, true)
  assert.equal(first.mode, 'migrate')
  assert.equal(first.segment.index, 0)
  assert.equal(first.total, 2)

  // 第一段开完：下一次报第二段
  const afterFirst = [...big, meta('ev_m0', NOW, `reflect-seg:0:x`)]
  assert.equal(reflectState({ events: afterFirst, now: NOW }).segment.index, 1)

  // 两段都开完：done，调用方写 reflect-migrated 收尾
  const afterAll = [...afterFirst, meta('ev_m1', NOW, 'reflect-seg:1:x')]
  const end = reflectState({ events: afterAll, now: NOW })
  assert.equal(end.ok, false)
  assert.equal(end.done, true)

  // 小账本 + 上次反思超过 24h → 日常增量
  const small = [reflect('ev_r1', NOW - 25 * HOUR, 'x')]
  const inc = reflectState({ events: small, now: NOW })
  assert.equal(inc.ok, true)
  assert.equal(inc.mode, 'incremental')

  // 小账本 + 今天已经反思过 → 不补
  assert.equal(reflectState({ events: [reflect('ev_r1', NOW - HOUR, 'x')], now: NOW }).ok, false)
})

// ---------------------------------------------------------------- 材料与处境

test('reflectMaterial：只摆她自己的表达/听见的话，跳过 meta 与别人的私聊，超长截断', () => {
  const events = [
    ev('ev_u', 'utterance', NOW - 1000, '今天风很大。'),
    ev('ev_h', 'heard', NOW - 900, '主人：在吗', { origin: 'owner' }),
    ev('ev_p', 'heard', NOW - 800, '陌生人：我的私事', { visibility: 'private' }),
    ev('ev_meta', 'meta', NOW - 700, 'wake:2026-12-12 x'),
    ev('ev_r', 'reflect', NOW - 600, '我发现自己总在等别人先开口。'),
    ev('ev_long', 'utterance', NOW - 500, '很'.repeat(200)),
  ]
  const rows = reflectMaterial(events, { now: NOW })
  const ids = rows.map((r) => r.id)
  assert.ok(ids.includes('ev_u') && ids.includes('ev_h') && ids.includes('ev_r'))
  assert.ok(!ids.includes('ev_meta'), 'meta 不是材料')
  assert.ok(!ids.includes('ev_p'), '别人的私聊不摊开')
  assert.ok(rows.find((r) => r.id === 'ev_long').text.length <= 80)
  // 分段模式只看那一段
  const seg = reflectMaterial(events, { segment: { from: 0, to: 1 }, now: NOW })
  assert.deepEqual(seg.map((r) => r.id), ['ev_u'])
})

test('reflectSection：给事实与 id、允许短和空手，不写指令式清单', () => {
  const text = reflectSection({
    now: NOW,
    state: { mode: 'migrate', segment: { index: 0, from: 0, to: 500 }, total: 2 },
    material: [{ id: 'ev_a', date: '2026-12-01', type: 'utterance', text: '我不喜欢被催。' }],
  })
  assert.match(text, /第 1–500 条/)
  assert.match(text, /第 1 \/ 2 段/)
  assert.match(text, /\[ev_a\]/)
  assert.match(text, /我没想清楚/, '留空手的出口要在')
  assert.match(text, /一两句/, '允许写短（§八.5）')
  assert.match(text, /不算失败/)
  assert.ok(!/你应该|必须写|请总结/.test(text), '不写指令式清单')

  const inc = reflectSection({ now: NOW, state: { mode: 'incremental', lastReflectAt: NOW - 30 * HOUR }, material: [] })
  assert.match(inc, /30\.0 小时/)
  assert.match(inc, /没有太多能翻的东西/)
})

// ---------------------------------------------------------------- 落账

test('writeReflect：带 refs 才落账；「我没想清楚」可无 refs；空 refs 的长篇照拒', () => withRoot(async (root) => {
  const seed = await appendEvent({ type: 'utterance', text: '今天外面下雨了。' }, { day: 1, stage: 1, source: 'system' }, root)

  const ok = await writeReflect(root, { text: '我发现自己总在等别人先开口。', refs: [seed.id] })
  assert.equal(ok.ok, true)
  let { events } = await readEvents(root)
  const got = events.filter((e) => e.type === 'reflect')
  assert.equal(got.length, 1)
  assert.deepEqual(got[0].refs, [seed.id])
  assert.equal(got[0].source, 'tool', '走她的工具写')

  const blank = await writeReflect(root, { text: '我没想清楚' })
  assert.equal(blank.ok, true, '「我没想清楚」那句也算数')
  ;({ events } = await readEvents(root))
  assert.equal(events.filter((e) => e.type === 'reflect').length, 2)
  assert.deepEqual(events.at(-1).refs, [])

  const bad = await writeReflect(root, { text: '我这一年变了很多。' })
  assert.equal(bad.ok, false, '没 refs 的整篇自述不许落账')
  assert.match(bad.note, /refs/)

  const unknown = await writeReflect(root, { text: '我想明白了一点。', refs: ['ev_AAAAAAAAAAAAAAAAAAAAAAAA'] })
  assert.equal(unknown.ok, false, 'refs 不存在要拒（appendEvent 的 knownIds）')
  assert.match(unknown.note, /不存在/)

  ;({ events } = await readEvents(root))
  assert.equal(events.filter((e) => e.type === 'reflect').length, 2, '拒收不产生事件')

  const many = await writeReflect(root, { text: 'x'.repeat(2001), refs: [seed.id] })
  assert.equal(many.ok, false)
  assert.match(many.note, /2000/)
}))

// ---------------------------------------------------------------- 接续材料（§八.3）

test('carryFromLedger：换房接续来自她自己的反思/重演；旧的、别人的话都不进来', () => {
  assert.equal(carryFromLedger([], { now: NOW }), '')
  const rows = [
    reflect('ev_r1', NOW - DAY, '我想做那种让人安心的玩笑。'),
    ev('ev_rp', 'replay', NOW - 2 * HOUR, '那天我说我不喜欢被催。', { refs: ['ev_seed'] }),
    ev('ev_h', 'heard', NOW - HOUR, '主人：我的私事', { origin: 'owner' }),
    reflect('ev_old', NOW - 30 * DAY, '很久以前的想法。'),
  ]
  const text = carryFromLedger(rows, { now: NOW })
  assert.match(text, /接上之前的自己/)
  assert.match(text, /我想做那种让人安心的玩笑/)
  assert.match(text, /那天我说我不喜欢被催/, '重演也是她自己的原话')
  assert.ok(!text.includes('我的私事'), '主人的私聊不搬进全局身份段')
  assert.ok(!text.includes('很久以前的想法'), '超过窗口的不贴')
})

test('carryFromLedger 回退：没有反思时用最近对话接上，但私聊/群友原话不进来（r2 BLOCK）', () => {
  const rows = [
    ev('ev_u', 'utterance', NOW - HOUR, '我在看窗外。'),
    ev('ev_h', 'heard', NOW - 30 * 60e3, '主人：我的私事', { origin: 'owner', visibility: 'private' }),
    ev('ev_g', 'heard', NOW - 20 * 60e3, '群友：晚上好', { origin: 'guest', visibility: 'public' }),
  ]
  const text = carryFromLedger(rows, { now: NOW })
  assert.match(text, /接上刚才/, '回退分支要有接续')
  assert.match(text, /我在看窗外/, '她自己的话可以接续')
  assert.ok(!text.includes('我的私事'), '私聊原话不进全局 carry')
  assert.ok(!text.includes('晚上好'), '群友的话不进来（只接她与主人的对话）')
})

test('重述私聊原话的 replay 不进全局 carry（r4 NOTE）', () => {
  const rows = [
    ev('ev_priv', 'heard', NOW - HOUR, '主人：私事X', { origin: 'owner', visibility: 'private' }),
    ev('ev_rp', 'replay', NOW - 30 * 60e3, '你说过私事X', { refs: ['ev_priv'] }),
  ]
  const text = carryFromLedger(rows, { now: NOW })
  assert.ok(!text.includes('私事X'), '重述私聊内容的 replay 不能进全局身份段')
})

// ---------------------------------------------------------------- 定型兜底已删（core-044）

test('定型兜底已删：写得够多但一直飘，不再降级判为定型', () => {
  const reflectEv = (id, ts, text, extra = {}) => ({
    id, type: 'reflect', text, ts: new Date(ts).toISOString(), ...extra,
  })
  const b1 = '我不做那种让人难堪的玩笑。'
  const b2 = '我决定不替谁圆场了。'
  const others = ['今天风很大，窗子响了一晚上。', '楼下的猫又蹲在门口。', '我把杯子洗了，水有点凉。', '睡不着，数了很久的呼吸。']
  // 六条反思、两条边界——旧判据（含兜底）会说「定型」，新判据不认：
  // 全挤在同一天、跨度 0、分数也过不了 0.6。
  const six = [others[0], others[1], others[2], b1, b2, others[3]]
    .map((text, i) => reflectEv(`ev_${i}`, NOW - i * 1000, text))
  const m = typingOf(six, { now: NOW })
  assert.equal(m.stable, false, '兜底出口已删：写得够多不等于定型')
  assert.ok(m.score < 0.6, `这条用例要求分数确实差一点，实际 ${m.score}`)
  assert.match(m.missing.join('；'), /跨度|日子|综合分/)

  // 迁移报告仍然认得旧判据（只读、不参与闸门）
  assert.equal(m.legacyStable, true, '旧判据下它会被误判成定型——这正是要删兜底的原因')
})
