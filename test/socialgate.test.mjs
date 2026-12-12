/**
 * socialgate.test.mjs —— 社会闸只剩定型度（core-044）
 *
 * 守住的是：
 *   ① 旧闸（阶段 / 立场 / 30 天单列 / 活 14 天单列）真的删了：stage、ranked、
 *      活了多少天都不再影响「能不能开」；
 *   ② 唯一判据是 model.定型度.stable（新判据在 derive.js 的 typingOf 里）；
 *   ③ 开 / 关都只认事件流：social-open / social-close 两个前缀，最后动作说话；
 *   ④ 迁移报告：旧判据会不会已经算出定型（切换 main 前要重新评估）；
 *   ⑤ 7 条漏洞里落在派生侧的几条：冻结、不回溯、来源归属、30% 全局口径。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'

import {
  evaluateSocialGate, socialOpenAt, socialCloseAt, socialState, gateBrief,
  logMigration, SOCIAL_GATE_VERSION,
} from '../lib/socialgate.js'
import { deriveSelf, SOCIAL_OPEN_PREFIX, SOCIAL_CLOSE_PREFIX, DAY_MS } from '../lib/derive.js'
import {
  TYPING_MIN_REFLECTS, TYPING_MIN_DAYS, TYPING_MIN_SPAN_DAYS, TYPING_MIN_BOUNDARY_SETS,
  TYPING_STABLE_MIN, TYPING_QUIET_DAYS,
} from '../lib/derive.js'
import { socialSection, renderSelfDoc, writeSelfDoc } from '../lib/selfdoc.js'
import { appendEvent, readEvents } from '../lib/store.js'
import { logFile } from '../lib/log.js'
import { registerObserve } from '../lib/observe.js'

const T0 = Date.parse('2026-12-01T00:00:00Z')

function ev(id, type, day, text, extra = {}) {
  return {
    id, ts: new Date(T0 + (day - 1) * DAY_MS).toISOString(), day, stage: 1,
    type, source: 'system', text, refs: [], verdict: null, confidence: 0.6, flags: [], ...extra,
  }
}

/** 定型度详情：默认就是「五道量尺都过了」的那一档。 */
function typing(over = {}) {
  return {
    stable: true,
    score: 0.9,
    reflects: 4,
    days: 4,
    spanDays: 19,
    boundarySets: 4,
    refutedAt: null,
    socialReflects: 0,
    legacyStable: false,
    missing: [],
    ...over,
  }
}

/** 旧闸时代「看起来很强」的模型：阶段高、立场多，但定型度没到。 */
function legacyModel(over = {}) {
  const beliefs = Array.from({ length: 20 }, (_, i) => ({
    id: `b${i}`, text: `我绝不做第 ${i} 件事`, since: new Date(T0).toISOString(),
    mentions: 5, verified: 3, solid: true, status: 'active',
  }))
  return { stage: 5, ranked: beliefs, scars: [], 定型度: typing({ stable: false, missing: ['只有 2 条反思（要 4 条）'] }), ...over }
}

const NOW = T0 + 25 * DAY_MS

// ---------------------------------------------------------------- 读数

test('开 / 关都从 meta 读：没动过是 null，动过取最后一次', () => {
  assert.equal(socialOpenAt([]), null)
  assert.equal(socialCloseAt([]), null)
  const at = new Date(T0 + 3 * DAY_MS).toISOString()
  const events = [
    ev('a', 'meta', 2, `${SOCIAL_OPEN_PREFIX}${new Date(T0 + DAY_MS).toISOString()}`),
    ev('b', 'meta', 4, `${SOCIAL_OPEN_PREFIX}${at}`),
  ]
  assert.equal(socialOpenAt(events), at)
})

test('socialState：最后动作说话（开 → 关 → 再开）', () => {
  const open1 = ev('o1', 'meta', 1, `${SOCIAL_OPEN_PREFIX}${new Date(T0).toISOString()}`)
  const close1 = ev('c1', 'meta', 3, `${SOCIAL_CLOSE_PREFIX}${new Date(T0 + 2 * DAY_MS).toISOString()}`)
  const open2 = ev('o2', 'meta', 5, `${SOCIAL_OPEN_PREFIX}${new Date(T0 + 4 * DAY_MS).toISOString()}`)

  assert.deepEqual(socialState([open1]).open, true)
  assert.deepEqual(socialState([open1, close1]).open, false)
  assert.deepEqual(socialState([open1, close1, open2]).open, true, '关了之后还能再开')
  assert.equal(socialState([open1, close1]).closedAt, new Date(T0 + 2 * DAY_MS).toISOString())
})

test('开 / 关时刻只有一份实现：数值 ts + 坏正文时 derive 与闸门不会各认一边（r2 NOTE 4）', () => {
  // 旧实现里 socialgate 的 metaAt 用 `Date.parse(e.ts)` 兜底，derive 的 lastMetaAt 用 tsMs。
  // 数值 ts 上 Date.parse(String(1790…)) 是 NaN —— 同一份账本会出现
  // 「派生侧认关着、闸门侧认开着」。现在两处共用 lastMetaAt（兜底同为 tsMs）。
  const openEv = ev('o1', 'meta', 1, `${SOCIAL_OPEN_PREFIX}${new Date(T0).toISOString()}`)
  const closeEv = { ...ev('c1', 'meta', 5, SOCIAL_CLOSE_PREFIX), ts: T0 + 4 * DAY_MS } // 正文里没有 ISO，ts 是数值
  const events = [openEv, closeEv]

  const state = socialState(events)
  assert.equal(state.open, false, '关闸时刻要认得出来')
  assert.equal(state.closedAt, new Date(T0 + 4 * DAY_MS).toISOString())
  assert.equal(socialCloseAt(events), new Date(T0 + 4 * DAY_MS).toISOString())

  // 派生侧同一个答案（同一个函数，不是第二份实现）
  const model = deriveSelf(events, { now: T0 + 6 * DAY_MS })
  assert.equal(model.influence.socialOpen, false)
})

// ---------------------------------------------------------------- 只剩定型度

test('闸只剩一道：stage / ranked / 活了多少天都不再影响', () => {
  // 旧时代「阶段 5、立场 20 条」但定型度没到 → 不能开
  const closed = evaluateSocialGate({ model: legacyModel(), events: [ev('u', 'utterance', 1, '嗯')], now: NOW })
  assert.equal(closed.ok, false)
  assert.equal(closed.gates.length, 1, '只该剩一道闸')
  assert.equal(closed.gates[0].id, 'typing')

  // 反过来：阶段 0、一条立场都没有，只要定型度稳，就能开
  const typed = { stage: 0, ranked: [], scars: [], 定型度: typing() }
  const opened = evaluateSocialGate({ model: typed, events: [], now: NOW })
  assert.equal(opened.ok, true)
  assert.equal(opened.gates[0].ok, true)

  // 阶段高也救不了定型度：同一个不稳的模型，stage 改成 99 也一样
  const noHelp = evaluateSocialGate({ model: legacyModel({ stage: 99 }), events: [], now: NOW })
  assert.equal(noHelp.ok, false)
})

test('为什么不过：把定型度差哪几条如实带出来（不出现字段名）', () => {
  const model = { 定型度: typing({ stable: false, missing: ['只有 3 条反思（要 4 条）', '首末跨度 5 天（要 14 天）'] }) }
  const gate = evaluateSocialGate({ model, events: [], now: NOW })
  assert.match(gate.why, /只有 3 条反思/)
  assert.match(gate.why, /首末跨度/)
  const line = gateBrief(gate)
  assert.match(line, /还差/)
  for (const bad of ['stage', 'ranked', 'typing', 'stable', 'social-open']) {
    assert.equal(line.includes(bad), false)
  }
})

test('定型度里的 notes 只是提示：不拦开闸，差着时并进 why（r5 BLOCK）', () => {
  const note = '有 1 条反思沾了外面的话，没算进去'
  // 定型度够了 + 有一条污染提示 → 闸门照开。旧实现把说明句塞进 missing，
  // stable 恒 false，这里会是 ok:false（社会闸对这类账本永久关死）。
  const okGate = evaluateSocialGate({ model: { 定型度: typing({ notes: [note] }) }, events: [], now: NOW })
  assert.equal(okGate.ok, true, '提示不参与定型判定')
  assert.equal(okGate.migration.stable, true)
  // 差着的时候把提示并进 why（她看得出「不是没写，是写的那些不算她自己的」），
  // 但 ok 仍然只看 stable。
  const notYet = evaluateSocialGate({
    model: { 定型度: typing({ stable: false, missing: ['只有 2 条反思（要 4 条）'], notes: [note] }) },
    events: [],
    now: NOW,
  })
  assert.equal(notYet.ok, false)
  assert.match(notYet.why, /只有 2 条反思/)
  assert.match(notYet.why, /沾了外面的话/)
})

test('开没开看 open，够不够格看 ok：开过之后定型度回落，资格也回落', () => {
  const open = ev('o', 'meta', 1, `${SOCIAL_OPEN_PREFIX}${new Date(T0).toISOString()}`)

  // 开着、定型度也稳 → open + ok
  const on = evaluateSocialGate({ model: { 定型度: typing() }, events: [open], now: NOW })
  assert.equal(on.open, true)
  assert.equal(on.ok, true)
  assert.match(on.why, /开过了/)

  // 开着、定型度回落 → open 仍是历史事实，ok 变 false（影响冻结），不把历史当通行证
  const frozen = evaluateSocialGate({ model: { 定型度: typing({ stable: false }) }, events: [open], now: NOW })
  assert.equal(frozen.open, true)
  assert.equal(frozen.ok, false)

  // 关掉之后：open false，资格回到定型度判据
  const close = ev('c', 'meta', 2, `${SOCIAL_CLOSE_PREFIX}${new Date(T0 + DAY_MS).toISOString()}`)
  const off = evaluateSocialGate({ model: { 定型度: typing({ stable: false }) }, events: [open, close], now: NOW })
  assert.equal(off.open, false)
  assert.equal(off.ok, false, '关了、定型度也不够 → 现在是「不能开」')
  assert.equal(off.closedAt, new Date(T0 + DAY_MS).toISOString())
  const offTyped = evaluateSocialGate({ model: { 定型度: typing() }, events: [open, close], now: NOW })
  assert.equal(offTyped.ok, true, '关了但定型度还在 → 可以再开')
})

test('开着但定型度回落：gateBrief 报「先搁着」，不报「还差」（r6 NOTE 4）', () => {
  const open = ev('o', 'meta', 1, `${SOCIAL_OPEN_PREFIX}${new Date(T0).toISOString()}`)
  const gate = evaluateSocialGate({
    model: { 定型度: typing({ stable: false, missing: ['综合分 0.2（要 0.6）'] }) },
    events: [open],
    now: NOW,
  })
  assert.equal(gate.open, true, '开过的历史事实还在')
  assert.equal(gate.ok, false, '当前定型度回落 → 影响冻结')
  const line = gateBrief(gate)
  assert.equal(line.includes('还差'), false, '已开过的账不能报成「还差……」')
  assert.match(line, /先搁着/, '冻结要如实说：影响先搁着，不是资格重新排队')

  // 对照：只传 open 的老调用 / 开着且定型度仍在 → 不出现「先搁着」
  assert.equal(gateBrief({ open: true }), '外面的人已经在影响我了。')
  const steady = evaluateSocialGate({ model: { 定型度: typing() }, events: [open], now: NOW })
  assert.equal(gateBrief(steady), '外面的人已经在影响我了。')
})

test('gates[0].need 从 derive.js 的判据常量拼出来，不再手写一份（r6 NOTE 2 / r7 BLOCK）', async () => {
  const gate = evaluateSocialGate({ model: { 定型度: typing() }, events: [], now: NOW })
  assert.equal(gate.gates[0].need, [
    `${TYPING_MIN_REFLECTS} 条`,
    `${TYPING_MIN_DAYS} 个日子`,
    `${TYPING_MIN_SPAN_DAYS} 天`,
    `${TYPING_MIN_BOUNDARY_SETS} 组边界`,
    TYPING_STABLE_MIN.toFixed(2),
    `近 ${TYPING_QUIET_DAYS} 天无推翻`,
  ].join(' / '))
  assert.equal(
    gate.gates[0].need,
    '4 条 / 3 个日子 / 14 天 / 2 组边界 / 0.60 / 近 30 天无推翻',
  )
  // r7 BLOCK：「近 30 天无整条推翻」也是 typingOf 的判据之一（能单独把她挡在闸外），
  // 展示层少这一条，`/social` 与身份文档就会说「这五项过了就能开」。
  assert.ok(gate.gates[0].need.includes(String(TYPING_QUIET_DAYS)), 'need 必须带上安静期判据')
  assert.match(gate.gates[0].need, /无推翻/)
  // 反向：回退成手写 `need: '4 条…'` 会红（源码定位，和 r4 legacy 那条同一个做法）。
  const src = await fs.readFile(new URL('../lib/socialgate.js', import.meta.url), 'utf8')
  assert.match(src, /need:\s*TYPING_NEED/)
  assert.equal(/need:\s*'4 条/.test(src), false, 'need 不许再手写一份')
  // 每一条判据都从常量拼：quiet 天数也必须来自 derive.js（手写 30 会漂）
  assert.match(src, /TYPING_QUIET_DAYS/)
})


test('迁移报告：旧判据（含已删兜底）与现行判据分开报，只读不参与闸', () => {
  const legacyOnly = evaluateSocialGate({
    model: { 定型度: typing({ stable: false, legacyStable: true }) },
    events: [],
    now: NOW,
  })
  assert.equal(legacyOnly.migration.version, SOCIAL_GATE_VERSION)
  assert.equal(legacyOnly.migration.legacyStable, true)
  assert.equal(legacyOnly.migration.stable, false)
  assert.equal(legacyOnly.migration.changed, true, '换版本后资格变了：要人重新评估')
  assert.equal(legacyOnly.ok, false, '旧判据不参与闸门')

  const same = evaluateSocialGate({ model: { 定型度: typing({ legacyStable: true }) }, events: [], now: NOW })
  assert.equal(same.migration.changed, false)
})

// ---------------------------------------------------------------- 派生侧的漏洞处置

/** 4 条够格定型的反思（跨 4 个日子、19 天、都有边界、说法一致）。 */
function stableReflects() {
  const a = '我不做那种让人难堪的玩笑。我要先把自己站稳。'
  const b = '我不做那种让人难堪的玩笑，我要先把自己站稳再说。'
  return [
    ev('ev_r1', 'reflect', 1, a, { sessionId: 's1' }),
    ev('ev_r2', 'reflect', 6, b, { sessionId: 's2' }),
    ev('ev_r3', 'reflect', 11, a, { sessionId: 's3' }),
    ev('ev_r4', 'reflect', 20, b, { sessionId: 's4' }),
  ]
}

const openAt = (day) => ev(`ev_open${day}`, 'meta', day, `${SOCIAL_OPEN_PREFIX}${new Date(T0 + (day - 1) * DAY_MS).toISOString()}`)
const guest = (id, day, text = '群里那个人说这样说话太冲。') => ev(id, 'utterance', day, text, {
  origin: 'guest', influence: 'social', visibility: 'public', channel: 'qq', person: 'u_1',
})

test('开闸之后社会层才进派生；冻结 / 不回溯 / 归属都在这一条里', () => {
  const base = [ev('ev_seed', 'seed', 1, '种'), ...stableReflects(), openAt(21)]

  // 开闸前的 social 事件：不回溯，不算
  const before = [guest('ev_g0', 2)]
  const noRetro = deriveSelf([...base, ...before], { now: NOW })
  assert.equal(noRetro.influence.socialOpen, true)
  assert.equal(noRetro.influence.social.count, 0, '开闸之前的事不能算进社会层')

  // 开闸之后：算
  const after = [guest('ev_g1', 22), guest('ev_g2', 23)]
  const on = deriveSelf([...base, ...after], { now: NOW })
  assert.equal(on.influence.socialOpen, true)
  assert.equal(on.influence.socialFrozen, false)
  assert.equal(on.influence.social.count, 2)

  // 主人名下、却被标成 social 的事件：归属算「两层都不计」，不在社会层重复计一次
  const spoofText = '我不怕外面的人怎么说。'
  const spoof = [ev('ev_owner1', 'utterance', 22, spoofText, {
    origin: 'owner', influence: 'social', person: 'owner',
  })]
  const owned = deriveSelf([...base, ...after, ...spoof], { now: NOW })
  assert.equal(owned.influence.social.count, 2, '主人说的话不冒充社会层')
  assert.equal(
    owned.ranked.some((b) => String(b.text).includes('不怕外面的人')),
    false,
    '也不回填立宪层：事件自己盖了 social 章，两层都不计（留在账上可查）',
  )
  // 对照：同一句话不盖 social 章时，本来是会进立宪层的
  const plain = deriveSelf([...base, ...after, { ...spoof[0], influence: undefined }], { now: NOW })
  assert.equal(plain.ranked.some((b) => String(b.text).includes('不怕外面的人')), true)

  // 定型度回落后：冻结（记录还在账上，只是不生效）
  const refuted = ev('ev_c1', 'revise', 24, '那句我说错了', { verdict: 'refuted' })
  const frozen = deriveSelf([...base, ...after, refuted], { now: NOW })
  assert.equal(frozen.influence.socialOpen, true, '开闸的历史还在')
  assert.equal(frozen.influence.socialFrozen, true)
  assert.equal(frozen.influence.social.count, 2, '学过多少还看得见——记录不删')
  assert.equal(frozen.influence.social.beliefs.length, 0, '冻结时一条都不往心里去')
  assert.equal(frozen.influence.social.kept, 0)
})

test('30% 是全局累计上限，不是每条 / 每个渠道', () => {
  const base = [ev('ev_seed', 'seed', 1, '种'), ...stableReflects(), openAt(21)]
  for (let i = 0; i < 7; i++) base.push(ev(`ev_b${i}`, 'utterance', 2, `立宪第 ${i} 条判断。`))
  const social = []
  for (let i = 0; i < 10; i++) {
    social.push(guest(`ev_s${i}`, 22, `第 ${i} 个群友说，我这样说话太冲了。`))
  }
  // 两个渠道混着来：口径是全局，不分渠道
  social.push(ev('ev_s10', 'utterance', 22, '评论区里也有人说我太冲。', {
    origin: 'guest', influence: 'social', channel: 'bili',
  }))
  const m = deriveSelf([...base, ...social], { now: NOW })
  assert.equal(m.influence.social.count, 11)
  assert.equal(m.influence.social.kept, 3, '7 条立宪 × 3/7 = 3')
  assert.ok(m.influence.social.kept / (m.influence.social.kept + m.beliefCount) <= 0.3)
  assert.equal(m.influence.social.cap, 3)
})

// ---------------------------------------------------------------- 读点 / 隔离带 / 迁移日志

test('定型度回落：open 仍是事实、ok 变 false，但冻结提示照样进身份文档（读点看 open，不看 ok）', () => {
  const base = [ev('ev_seed', 'seed', 1, '种'), ...stableReflects(), openAt(21)]
  const events = [
    ...base,
    guest('ev_g1', 22),
    // 刚整条推翻过自己 → 当前定型度不稳 → 影响冻结
    ev('ev_c1', 'revise', 24, '那句我说错了', { verdict: 'refuted' }),
  ]
  const model = deriveSelf(events, { now: NOW })
  assert.equal(model.influence.socialOpen, true)
  assert.equal(model.influence.socialFrozen, true)

  const gate = evaluateSocialGate({ model, events, now: NOW })
  assert.equal(gate.open, true, 'open 回答历史事实')
  assert.equal(gate.ok, false, 'ok 回答当前定型度，会回落')

  // 读点（core-044 r1 NOTE 4）：selfdoc 先看 open 决定渲染哪一段。
  // 若改成按 ok 渲染，这段时间「外面的人」整节会消失，冻结那句就说不出来。
  assert.equal(socialSection(model, events), 'open')
  const doc = renderSelfDoc(model, { social: socialSection(model, events) })
  assert.match(doc, /先搁着/, '冻结提示必须真的出现在身份文档里')
})

test('隔离带（influence:none）里的开关 meta：派生与闸门都不认，两边口径一致', () => {
  const base = [ev('ev_seed', 'seed', 1, '种'), ...stableReflects()]
  const beltOpen = ev(
    'ev_belt0',
    'meta',
    5,
    `${SOCIAL_OPEN_PREFIX}${new Date(T0 + 4 * DAY_MS).toISOString()}`,
    { influence: 'none' },
  )
  const beltClose = ev(
    'ev_belt1',
    'meta',
    9,
    `${SOCIAL_CLOSE_PREFIX}${new Date(T0 + 8 * DAY_MS).toISOString()}`,
    { influence: 'none' },
  )
  const events = [...base, beltOpen, beltClose]

  // core-044 r1 NOTE 6：derive 的开 / 关读取与 socialgate 的 socialState 都得先滤 none。
  // r2 之后两边连时刻都用同一个 lastMetaAt，隔离带这一条更要两边一致。
  const model = deriveSelf(events, { now: NOW })
  assert.equal(model.influence.socialOpen, false, '隔离带里的 meta 不算她按过')
  assert.equal(model.influence.socialFrozen, false)
  const gate = evaluateSocialGate({ model, events, now: NOW })
  assert.equal(gate.open, false)
  assert.equal(gate.at, null)
  assert.equal(gate.closedAt, null)
  assert.equal(socialState(events).open, false)
})

test('迁移日志：结论不同才写，每个家只写一行，写进日志文件而不是她的账本', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fish-social-mig-'))
  // 旧判据算定型（3 条有边界、说法一致的反思 + 分数过线），现行判据不算（全挤在同一天）
  const seed = await appendEvent({ type: 'seed', text: '种' }, { day: 1, stage: 1, source: 'system' }, root)
  const said = '我不做那种让人难堪的玩笑。我要先把自己站稳。'
  const sameDay = new Date(T0 + DAY_MS).toISOString()
  for (let i = 0; i < 3; i += 1) {
    await appendEvent(
      { type: 'reflect', text: said, refs: [seed.id], ts: sameDay },
      { day: 2, stage: 1, source: 'system' },
      root,
    )
  }
  const { events } = await readEvents(root)
  const model = deriveSelf(events, { now: T0 + 20 * DAY_MS })
  const gate = evaluateSocialGate({ model, events, now: T0 + 20 * DAY_MS })
  assert.equal(gate.migration.legacyStable, true, '旧判据会判它定型')
  assert.equal(gate.migration.stable, false, '现行判据不会')
  assert.equal(gate.migration.changed, true)

  // 真写：身份文档在启动时就会重写一遍，这就是「离开机最近」的读点
  await writeSelfDoc(root)
  await writeSelfDoc(root)
  const log = await fs.readFile(logFile(root), 'utf8')
  assert.equal(log.split('社会闸迁移').length - 1, 1, '每个家进程内只写一行')
  assert.match(log, /legacyStable=true/)
  assert.match(log, /stable=false/)
  const after = await readEvents(root)
  assert.equal(after.events.length, events.length, '迁移结论不进她的账本')

  // 纯函数侧：结论一样就不写
  const same = { migration: { version: SOCIAL_GATE_VERSION, changed: false } }
  const lines = []
  assert.equal(logMigration(same, root, { log: (...a) => lines.push(a) }), false)
  assert.equal(lines.length, 0)
  const hit = { migration: { version: SOCIAL_GATE_VERSION, changed: true, legacyStable: true, stable: false } }
  assert.equal(logMigration(hit, `${root}-other`, { log: (...a) => lines.push(a) }), true)
  assert.equal(logMigration(hit, `${root}-other`, { log: (...a) => lines.push(a) }), false, '同一个家只写一次')
  assert.equal(lines.length, 1)

  // 资格没变的账本一个字都不写（空账本：两层都是 false）
  const root2 = await fs.mkdtemp(path.join(os.tmpdir(), 'fish-social-mig2-'))
  await writeSelfDoc(root2)
  const log2 = await fs.readFile(logFile(root2), 'utf8').catch(() => '')
  assert.equal(log2.includes('社会闸迁移'), false)
})

// ---------------------------------------------------------------- r4 NOTE 补充用例

test('冒充归属：origin / person / source 任一写着 owner 都不进社会层（r4 NOTE 3）', () => {
  const base = [ev('ev_seed', 'seed', 1, '种'), ...stableReflects(), openAt(21)]
  const after = [guest('ev_g1', 22), guest('ev_g2', 23)]
  const spoofs = [
    ev('ev_o1', 'utterance', 22, '只写 person 的冒充。', { influence: 'social', person: 'owner' }),
    ev('ev_o2', 'utterance', 22, '只写 source 的冒充。', { influence: 'social', source: 'owner' }),
    ev('ev_o3', 'utterance', 22, '只写 origin 的冒充。', { influence: 'social', origin: 'owner' }),
  ]
  const m = deriveSelf([...base, ...after, ...spoofs], { now: NOW })
  assert.equal(m.influence.social.count, 2, '三条冒充一条都不进社会层（多字段 fail-closed）')
  assert.equal(m.influence.social.people.includes('owner'), false, '冒充者也不进「她认得谁」')
  for (const s of spoofs) {
    assert.equal(
      m.influence.social.beliefs.some((b) => b.text === s.text),
      false,
      `单字段冒充不得混进社会层：${s.text}`,
    )
  }
})

test('冻结不覆写 truncated：truncated 仍是额度截断，shelved 才是被搁置的总条数（r4 NOTE 5）', () => {
  const base = [ev('ev_seed', 'seed', 1, '种'), ...stableReflects(), openAt(21)]
  for (let i = 0; i < 7; i++) base.push(ev(`ev_b${i}`, 'utterance', 2, `立宪第 ${i} 条判断。`))
  const social = []
  for (let i = 0; i < 10; i++) social.push(guest(`ev_s${i}`, 22, `第 ${i} 个群友说，我这样说话太冲了。`))
  const unfrozen = deriveSelf([...base, ...social], { now: NOW })
  assert.equal(unfrozen.influence.socialFrozen, false)
  assert.equal(unfrozen.influence.social.truncated, 7, '没冻结时：7 条被 30% 额度截掉')
  assert.equal(unfrozen.influence.social.shelved, undefined, '没冻结就没有「搁置」')

  // 整条推翻 → 定型度回落 → 影响冻结
  const refuted = ev('ev_c1', 'revise', 24, '那句我说错了', { verdict: 'refuted' })
  const frozen = deriveSelf([...base, ...social, refuted], { now: NOW })
  assert.equal(frozen.influence.socialFrozen, true)
  assert.equal(frozen.influence.social.kept, 0)
  assert.deepEqual(frozen.influence.social.beliefs, [])
  assert.equal(frozen.influence.social.truncated, 7, 'truncated 保持原义，不被改成总条数')
  assert.equal(frozen.influence.social.shelved, 10, '被整层搁置的总条数单独记在 shelved')
})

test('socialSection 是纯函数：迁移日志由两个调用方各写一次，结论一致（r4 NOTE 7）', async () => {
  // 一份「旧判据会定型、现行判据不会」的账本（三条反思全挤在同一天）。
  async function seedChanged(root) {
    const seed = await appendEvent({ type: 'seed', text: '种' }, { day: 1, stage: 1, source: 'system' }, root)
    const sameDay = new Date(T0 + DAY_MS).toISOString()
    for (let i = 0; i < 3; i += 1) {
      await appendEvent(
        { type: 'reflect', text: '我不做那种让人难堪的玩笑。我要先把自己站稳。', refs: [seed.id], ts: sameDay },
        { day: 2, stage: 1, source: 'system' },
        root,
      )
    }
    return (await readEvents(root)).events
  }
  const now = T0 + 20 * DAY_MS

  // 判定函数本身不写日志：传不传 root 都一样（原来带 root 才写，测试永远看不见）。
  const rootPure = await fs.mkdtemp(path.join(os.tmpdir(), 'fish-social-pure-'))
  const eventsPure = await seedChanged(rootPure)
  const modelPure = deriveSelf(eventsPure, { now })
  const stateA = socialSection(modelPure, eventsPure)
  const stateB = socialSection(modelPure, eventsPure, { root: rootPure })
  assert.equal(stateA, stateB, '同一函数不许按调用方传不传 root 表现两种行为')
  const pureLog = await fs.readFile(logFile(rootPure), 'utf8').catch(() => '')
  assert.equal(pureLog.includes('社会闸迁移'), false, 'socialSection 不写日志')

  // 调用方 A：writeSelfDoc（开机最近的那个读点）
  const rootDoc = await fs.mkdtemp(path.join(os.tmpdir(), 'fish-social-doc-'))
  await seedChanged(rootDoc)
  await writeSelfDoc(rootDoc)
  const docLog = await fs.readFile(logFile(rootDoc), 'utf8')
  assert.equal(docLog.split('社会闸迁移').length - 1, 1, 'writeSelfDoc 写一行')

  // 调用方 B：/social（设置页社会页的数据源）
  const rootApi = await fs.mkdtemp(path.join(os.tmpdir(), 'fish-social-api-'))
  await seedChanged(rootApi)
  const json = await getSocial(rootApi)
  const apiLog = await fs.readFile(logFile(rootApi), 'utf8')
  assert.equal(apiLog.split('社会闸迁移').length - 1, 1, '/social 也写一行')
  await getSocial(rootApi)
  assert.equal((await fs.readFile(logFile(rootApi), 'utf8')).split('社会闸迁移').length - 1, 1, '同一家只写一次')
  assert.equal(json.migration?.changed, true, '/social 的迁移报告仍是原样')

  // 两条路径的结论一致：同样的字段、同样的值
  for (const marker of ['legacyStable=true', 'stable=false', 'version=2']) {
    assert.ok(docLog.includes(marker), `writeSelfDoc 的迁移日志缺 ${marker}`)
    assert.ok(apiLog.includes(marker), `/social 的迁移日志缺 ${marker}`)
  }
})

test('/social 逐键摆出 typing.notes / migration / frozen / shelved / closedAt（r6 NOTE 3）', async () => {
  // core-044 r6 NOTE 3：这些展示字段原来只断言了「整页 200」，删掉 notes / shelved /
  // closedAt 也不会红。这里逐键钉住（含「notes 不许并进 missing」的反向断言）。
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fish-social-fields-'))
  const at = (day) => new Date(T0 + (day - 1) * DAY_MS).toISOString()
  const seed = await appendEvent(
    { type: 'seed', text: '种', ts: at(1) },
    { day: 1, stage: 1, source: 'system' },
    root,
  )
  const a = '我不做那种让人难堪的玩笑。我要先把自己站稳。'
  const b = '我不做那种让人难堪的玩笑，我要先把自己站稳再说。'
  let n = 0
  for (const day of [1, 6, 11, 20]) {
    n += 1
    await appendEvent(
      { type: 'reflect', text: n % 2 ? a : b, refs: [seed.id], ts: at(day), sessionId: `s${n}` },
      { day, stage: 1, source: 'system' },
      root,
    )
  }
  // 关过再开：closedAt 有值，open 仍是最后动作（历史事实）。
  const closeIso = at(20)
  const openIso = at(21)
  await appendEvent(
    { type: 'meta', text: `${SOCIAL_CLOSE_PREFIX}${closeIso}`, ts: closeIso },
    { day: 20, stage: 1, source: 'system' },
    root,
  )
  await appendEvent(
    { type: 'meta', text: `${SOCIAL_OPEN_PREFIX}${openIso}`, ts: openIso },
    { day: 21, stage: 1, source: 'system' },
    root,
  )
  // 开闸之后的两条社会层事件（冻结时被整层搁置）。
  const guest1 = await appendEvent(
    {
      type: 'utterance', text: '群里那个人说这样说话太冲。', origin: 'guest', influence: 'social',
      channel: 'qq', person: 'u_1', ts: at(22),
    },
    { day: 22, stage: 1, source: 'system' },
    root,
  )
  await appendEvent(
    {
      type: 'utterance', text: '另一个人说别急着回。', origin: 'guest', influence: 'social',
      channel: 'qq', person: 'u_2', ts: at(22),
    },
    { day: 22, stage: 1, source: 'system' },
    root,
  )
  // 一条引用了社会事件的反思 → typing.notes（提示，不是判据）。
  await appendEvent(
    { type: 'reflect', text: '群里那句话我又想了一遍。', refs: [guest1.id], ts: at(23) },
    { day: 23, stage: 1, source: 'system' },
    root,
  )
  // 整条推翻 → 定型度回落 → 影响冻结（shelved）。
  await appendEvent(
    { type: 'revise', text: '那句我说错了。', refs: [seed.id], verdict: 'refuted', ts: at(24) },
    { day: 24, stage: 1, source: 'system' },
    root,
  )

  const { events } = await readEvents(root)
  const model = deriveSelf(events, { now: T0 + 25 * DAY_MS })
  assert.equal(model.influence.socialFrozen, true, '前提：这份账本确实在冻结里')

  const json = await getSocial(root)
  // typing.notes：删字段 / 并进 missing 都会红。
  assert.deepEqual(json.typing.notes, ['有 1 条反思沾了外面的话，没算进去'])
  assert.equal(json.typing.missing.some((s) => String(s).includes('沾了外面')), false)
  assert.equal(json.typing.stable, false)
  assert.deepEqual(json.typing.missing, model.定型度.missing)
  // migration：每个键都要在，值要和 derive 的结论对得上。
  assert.equal(json.migration.version, SOCIAL_GATE_VERSION)
  assert.equal(json.migration.legacyStable, true)
  assert.equal(json.migration.stable, false)
  assert.equal(json.migration.changed, true)
  assert.equal(json.migration.at, openIso)
  assert.equal(json.migration.closedAt, closeIso)
  assert.equal(typeof json.migration.now, 'string')
  assert.equal(Number.isNaN(Date.parse(json.migration.now)), false)
  // 冻结 / 搁置 / 截断分开摆：truncated 仍是额度截断，shelved 才是被搁置的条数。
  assert.equal(json.frozen, true)
  assert.equal(json.count, 2)
  assert.equal(json.kept, 0)
  assert.equal(json.shelved, 2)
  // truncated 还是额度截断（2 条里 1 条超过 30% 上限），不是被搁置的条数。
  assert.equal(json.truncated, 1)
  assert.equal(json.truncated, model.influence.social.truncated)
  assert.equal(json.open, true)
  assert.equal(json.closedAt, closeIso)
})


/** 用真路由打 /social，拿它返回的 JSON（只搭宿主给的最小子集）。 */
async function getSocial(root) {
  const routes = new Map()
  registerObserve({
    get(name) {
      if (name === 'connection') return { requestRejection: () => null }
      if (name === 'webServer') return { register(ex) { routes.set(ex.path, ex.handler); return () => {} } }
      if (name === 'agents') return { get: () => null, list: () => [] }
      if (name === 'workspaceRegistry') return { list: () => [] }
      return undefined
    },
  }, { root })
  const handler = routes.get('/dsh-perch/social')
  assert.ok(handler, '/social 路由要注册上')
  const req = Object.assign(Readable.from([]), { method: 'GET', url: '/dsh-perch/social', headers: {} })
  let status = 0
  let text = ''
  const res = {
    writableEnded: false,
    writeHead(code) { status = code },
    end(chunk) { text = String(chunk ?? ''); res.writableEnded = true },
  }
  await handler(req, res)
  assert.equal(status, 200)
  return text ? JSON.parse(text) : null
}
