/**
 * social-house.test.mjs —— 社会层开闸的隔离测试屋（2026-11-08；core-044 重做）
 *
 * 这不是又一份 social.test。那边验的是工具的入口（理由引用 / 冷却 / 开关）；
 * 这里把真实事件流、真实定型度闸、真实 `social_open` / `social_close`、
 * 真实 `deriveSelf` 串起来，回答几个只有串起来才看得见的问题：
 *
 *   ① 定型度差着的时候，调用 `social_open` 一个字节都不写；
 *   ② 定型度够了才写一条 `social-open:`，再调不写第二条；
 *   ③ 开闸后 `deriveSelf` 立刻认，没开时 social 事件不进派生；
 *   ④ 1000 条陌生人的 social 事件不碰 beliefs，只落在 influence.social；
 *   ⑤ 设置页社会页只有看，没有替她开的按钮。
 *
 * 测试屋不启 DSH、不连 QQ、不碰她真正的家。闸门函数、工具、事件流、派生都是真的
 * （core-044 起不再给模型打桩：闸只剩定型度，造一份够格的账本比桩更诚实）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { registerSocialOpen } from '../lib/social.js'
import { deriveSelf, SOCIAL_OPEN_PREFIX } from '../lib/derive.js'
import { appendEvent, readEvents } from '../lib/store.js'

const T0 = Date.parse('2026-11-02T00:00:00Z')
const DAY = 86400000

function ev(id, type, day, text, extra = {}) {
  return {
    id, ts: new Date(T0 + (day - 1) * DAY).toISOString(), day, stage: 1, type,
    source: 'system', text, refs: [], verdict: null, confidence: 0.6, flags: [],
    ...extra,
  }
}

/** 4 条够格定型的反思：跨 4 个日子、19 天、都有边界、说法一致。 */
function steadyReflects() {
  const a = '我不做那种让人难堪的玩笑。我要先把自己站稳。'
  const b = '我不做那种让人难堪的玩笑，我要先把自己站稳再说。'
  return [
    ev('ev_r1', 'reflect', 1, a, { sessionId: 's1' }),
    ev('ev_r2', 'reflect', 6, b, { sessionId: 's2' }),
    ev('ev_r3', 'reflect', 11, a, { sessionId: 's3' }),
    ev('ev_r4', 'reflect', 20, b, { sessionId: 's4' }),
  ]
}

/** 普通事件流：seed + 几条闲话 + 4 条够格的反思。 */
function longStream({ reflects = steadyReflects() } = {}) {
  const out = [ev('ev_seed', 'seed', 1, '种')]
  for (const d of [2, 5, 9, 14, 18]) {
    out.push(ev(`ev_u${d}`, 'utterance', d, `第 ${d} 天我注意到一件事。`))
  }
  out.push(...reflects)
  return out
}

async function tmpRoot() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'fish-social-house-'))
}

function fakeCtx() {
  const tools = []
  return {
    tools: { register: (spec) => { tools.push(spec); return spec } },
    toolsList: tools,
  }
}

/** 真实闸 + 真实工具（不再给模型打桩）。 */
function registerHouse(ctx, root) {
  return registerSocialOpen(ctx, { root })
}

async function writeAll(root, list) {
  for (const e of list) {
    if (e.type === 'reflect') {
      // reflect 的 refs 指向合成事件 id（不是 ULID），appendEvent 的存在性校验对不上；
      // 这份夹具固定，直接追加到账本（core-038 r4 已备案）。
      await fs.appendFile(path.join(root, 'events.jsonl'), `${JSON.stringify(e)}\n`)
      continue
    }
    await appendEvent(e, { day: 1, stage: 1, source: 'system' }, root)
  }
}

async function listOf(root) {
  return (await readEvents(root)).events
}

const REASON = '我想清楚了：外面的人可以教我怎么处世，但改不了我信什么。'

test('测试屋：定型度差着时，social_open 一个字都不写', async () => {
  const root = await tmpRoot()
  // 三条反思、跨度 5 天：条数与跨度都不够
  await writeAll(root, longStream({ reflects: steadyReflects().slice(0, 3).map((e, i) => ({
    ...e, day: 1 + i, ts: new Date(T0 + i * DAY).toISOString(),
  })) }))
  const before = await listOf(root)
  const reflectId = before.find((e) => e.type === 'reflect').id

  const ctx = fakeCtx()
  registerHouse(ctx, root)
  const out = await ctx.toolsList[0].execute({ reason: REASON, refs: [reflectId] })

  assert.equal(out.ok, false)
  assert.match(out.note, /反思|跨度|定型/)
  assert.equal((await listOf(root)).length, before.length, '差着的时候一个事件都不写')
})

test('测试屋：定型度够了才写一条；derive 立刻认；再调不写第二条', async () => {
  const root = await tmpRoot()
  await writeAll(root, longStream())
  const before = await listOf(root)
  const reflectId = before.find((e) => e.type === 'reflect').id

  const ctx = fakeCtx()
  registerHouse(ctx, root)
  const out = await ctx.toolsList[0].execute({ reason: REASON, refs: [reflectId] })
  assert.equal(out.ok, true)
  assert.ok(out.at)

  const events = await listOf(root)
  assert.equal(events.length, before.length + 1)
  const metas = events.filter((e) => String(e.text ?? '').startsWith(SOCIAL_OPEN_PREFIX))
  assert.equal(metas.length, 1)
  assert.equal(deriveSelf(events).influence.socialOpen, true)
  assert.equal(deriveSelf(events).influence.socialFrozen, false, '够格开闸的账本，定型度也是稳的')

  const again = fakeCtx()
  registerHouse(again, root)
  const second = await again.toolsList[0].execute({ reason: REASON, refs: [reflectId] })
  assert.equal(second.ok, false)
  assert.match(second.note, /已经开过/)
  assert.equal((await listOf(root)).length, before.length + 1)
})

test('测试屋：1000 条陌生人 social 不改 beliefs，只落在 influence.social', async () => {
  const root = await tmpRoot()
  await writeAll(root, longStream())

  const before = await listOf(root)
  const reflectId = before.find((e) => e.type === 'reflect').id
  const ctx = fakeCtx()
  registerHouse(ctx, root)
  await ctx.toolsList[0].execute({ reason: REASON, refs: [reflectId] })

  const opened = await listOf(root)
  const openMeta = opened.find((e) => String(e.text ?? '').startsWith(SOCIAL_OPEN_PREFIX))
  assert.ok(openMeta)
  const openTs = Date.parse(openMeta.ts)
  const base = deriveSelf(opened)

  // 开闸之后才发生的 social 事件（不回溯到开闸之前）
  const guests = []
  for (let i = 0; i < 1000; i += 1) {
    guests.push({
      ...ev(`ev_g${i}`, 'utterance', 21, `群里第 ${i} 个陌生人说，我这样说话太冲了。`, {
        origin: 'guest',
        influence: 'social',
        visibility: 'public',
        channel: 'qq',
        person: `u_${i}`,
      }),
      ts: new Date(openTs + 1000 + i).toISOString(),
    })
  }
  await writeAll(root, guests)

  const after = deriveSelf(await listOf(root))
  assert.equal(after.influence.socialOpen, true)
  assert.equal(after.influence.socialFrozen, false)
  assert.deepEqual(after.ranked, base.ranked, 'social 不能动 beliefs')
  assert.equal(after.influence.social.count, 1000)
  assert.ok(after.influence.social.kept > 0)
  assert.equal(
    after.ranked.some((b) => String(b.text).includes('陌生人')),
    false,
    '陌生人的话不能变成她对自己的判断',
  )
})

test('测试屋：设置页社会页只有看，没有替她开的按钮', async () => {
  const src = await fs.readFile(new URL('../lib/client.js', import.meta.url), 'utf8')
  const start = src.indexOf('const socialPage')
  const end = src.indexOf('const channelsPage', start)
  assert.ok(start > 0 && end > start)
  const block = src.slice(start, end)
  assert.match(block, /只读|只能看/)
  assert.equal(/h\(\s*['"]button/.test(block), false, '社会页不该有按钮')
})
