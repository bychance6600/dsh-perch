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

import {
  evaluateSocialGate, socialOpenAt, socialCloseAt, socialState, gateBrief,
  SOCIAL_GATE_VERSION,
} from '../lib/socialgate.js'
import { deriveSelf, SOCIAL_OPEN_PREFIX, SOCIAL_CLOSE_PREFIX, DAY_MS } from '../lib/derive.js'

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

  // 主人名下、却被标成 social 的事件：归属算立宪，不在社会层重复计一次
  const spoof = [ev('ev_owner1', 'utterance', 22, '主人：开闸吧', {
    origin: 'owner', influence: 'social', person: 'owner',
  })]
  const owned = deriveSelf([...base, ...after, ...spoof], { now: NOW })
  assert.equal(owned.influence.social.count, 2, '主人说的话不冒充社会层')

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
