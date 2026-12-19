/**
 * acceptance-0.2.0.test.mjs —— 0.2.0 六项机制的验收边界（本地、合成、不碰真账本）
 *
 * 这里只钉「边界」与「性质」：真账本的矩阵与旧版本对照在 tools/acceptance-0.2.0.mjs。
 * 合成事件全在临时账本里，不写 ~/.dsh-perch。
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import {
  deriveSelf,
  recentCountsOf,
  recencyOf,
  similarity,
  RECENT_REPLY_MS,
  RECENT_WINDOW_DAYS,
} from '../lib/derive.js'
import {
  FOLD_NEUTRAL,
  FORGET_MATCH_MIN,
  foldedTopic,
  nowLine,
  personaLine,
  recencyLine,
} from '../lib/persona.js'
import { searchEvents } from '../lib/recall.js'
import { newId } from '../lib/schema.js'

const T0 = Date.parse('2026-11-10T12:00:00.000Z')
const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

function ev(at, body) {
  return { id: newId(at), ts: new Date(at).toISOString(), influence: 'constitution', ...body }
}

function said(at, text) {
  return ev(at, { type: 'utterance', text })
}

/**
 * 两条等长（101 字）文本，只共享开头 k+1 个字，即恰好共享 k 个二元组。
 * Dice = 2k/(100+100) = k/100，所以 k=44/45/46 就是 0.44/0.45/0.46。
 */
function longPair(k) {
  const chars = Array.from({ length: 500 }, (_, i) => String.fromCodePoint(0x4e00 + i))
  const base = chars.slice(0, k + 1).join('')
  const tail = 100 - k
  return [base + chars.slice(200, 200 + tail).join(''), base + chars.slice(300, 300 + tail).join('')]
}

test('近况 unanswered：30 分钟窗口卡在 29:59 / 30:00 / 30:01', () => {
  const heard = (before) => [
    ev(T0 - before, { type: 'heard', origin: 'owner', text: '在吗' }),
  ]
  assert.equal(recentCountsOf(heard(30 * MIN - 1000), T0).unanswered, 0)
  assert.equal(recentCountsOf(heard(30 * MIN), T0).unanswered, 1)
  assert.equal(recentCountsOf(heard(30 * MIN + 1000), T0).unanswered, 1)
})

test('近况 unanswered：29:59 内她接上了，就不算', () => {
  const t = T0 - 31 * MIN
  const events = [
    ev(t, { type: 'heard', origin: 'owner', text: '在吗' }),
    said(t + 29 * MIN + 59_000, '在'),
  ]
  assert.equal(recentCountsOf(events, T0).unanswered, 0)
})

test('近况 7 天窗口卡在第 6 天 23:59 / 第 7 天 00:00 / 00:01', () => {
  const caseAt = (before) => {
    const events = [ev(T0 - before, { type: 'heard', origin: 'owner', text: '在吗' })]
    return recentCountsOf(events, T0)
  }
  assert.equal(caseAt(6 * DAY + 23 * HOUR + 59 * MIN).unanswered, 1)
  assert.equal(caseAt(7 * DAY).unanswered, 1) // 实现取闭区间：正好 7 天仍算在窗内
  assert.equal(caseAt(7 * DAY + MIN).unanswered, 0)
  assert.equal(RECENT_WINDOW_DAYS, 7)
  assert.equal(RECENT_REPLY_MS, 30 * MIN)
})

test('近况四项全 0：整句不出现，提示词里没有「最近七天」', () => {
  const model = deriveSelf([], { now: T0 })
  assert.deepEqual(recencyOf(model), { unanswered: 0, refusals: 0, corrected: 0, wakes: 0 })
  assert.equal(recencyLine(model), '')
  const text = personaLine(model, { now: T0 })
  assert.equal(text.includes('最近七天'), false)
})

test('近况只写陈述句：不含因果词与建议词', () => {
  const events = [
    ev(T0 - 2 * DAY, { type: 'heard', origin: 'owner', text: '早点睡' }),
    ev(T0 - 3 * DAY, { type: 'refusal', text: '我不想说' }),
    ev(T0 - 4 * DAY, { type: 'revise', text: '我改口了', verdict: 'refuted', refs: [] }),
    ev(T0 - HOUR, { type: 'meta', text: 'wake:2026-11-10T11:00:00.000Z' }),
  ]
  const line = recencyLine(deriveSelf(events, { now: T0 }))
  assert.equal(line, '最近七天：他说的有 1 次我没接；我说了 1 次不；被纠正过 1 次；醒过 1 次。')
  for (const word of ['所以', '因此', '应该', '你需要', '别']) {
    assert.equal(line.includes(word), false, line + ' 不该含「' + word + '」')
  }
})

test('nowLine：给「现在」一个钟（2026-12-02 分不清时间；core-229 只挪位置，函数与分钟精度不变）', () => {
  const line = nowLine(T0)
  assert.ok(/^现在是 \d{4}年\d{1,2}月\d{1,2}日，周[日一二三四五六]，\d{2}:\d{2}。$/.test(line), line)
  assert.ok(line.startsWith('现在是 2026年11月10日，周二，'), line)
  // 同一分钟内的任意秒落到同一行；跨分钟必变——不降到天/小时精度。
  assert.equal(nowLine(T0 + 59_000), line)
  const next = nowLine(T0 + MIN)
  assert.notEqual(next, line)
  const d = new Date(T0 + MIN)
  const p = (n) => String(n).padStart(2, '0')
  assert.ok(next.endsWith(`，${p(d.getHours())}:${p(d.getMinutes())}。`), next)
})

// core-229（2026-12-19）：时刻不再进身份文档 / system prompt 前缀——它走动态上下文动态追加。
test('core-229：personaLine 的「现在」段不再带当前时刻（只留存在天数等事实）', () => {
  const model = deriveSelf([], { now: T0 })
  const text = personaLine(model, { now: T0 })
  assert.ok(text.includes('## 现在'), '「## 现在」段仍保留')
  assert.ok(text.includes('你存在了'), '存在天数仍保留')
  assert.ok(!text.includes(nowLine(T0)), '身份文档不许再含 nowLine 文本')
  assert.ok(!text.includes(nowLine(T0 + MIN)), '换一个时刻也不该出现')
  assert.ok(!/现在是 \d{4}年\d{1,2}月\d{1,2}日/.test(text), '身份文档里不许再出现「现在是 YYYY年…」')
})

test('遗忘阈值：Dice 0.44 不命中，0.45 与 0.46 命中', () => {
  for (const k of [44, 45, 46]) {
    const [topicA, topicB] = longPair(k)
    assert.equal(Number(similarity(topicA, topicB).toFixed(2)), k / 100, String(k))
    const old = ev(T0 - 10 * DAY, { type: 'heard', origin: 'owner', text: topicA })
    const model = deriveSelf([
      said(T0 - 3 * DAY, '今天风很大'),
      said(T0 - 2 * DAY, '楼下有只猫'),
      ev(T0 - DAY, { type: 'revise', text: '我后来换了说法', verdict: 'refuted', refs: [old.id] }),
      old,
    ], { now: T0 })
    const got = foldedTopic(model, topicB)
    if (k === 44) assert.equal(got, '', '0.44 必须不命中')
    else assert.equal(got, topicA, String(k))
  }
  assert.equal(FORGET_MATCH_MIN, 0.45)
})

test('折叠话题命中只回旧话本身：不再生成否认台词', () => {
  const [topicA, topicB] = longPair(46)
  const old = ev(T0 - 10 * DAY, { type: 'heard', origin: 'owner', text: topicA })
  const model = deriveSelf([
    said(T0 - 3 * DAY, '今天风很大'),
    said(T0 - 2 * DAY, '楼下有只猫'),
    ev(T0 - DAY, { type: 'revise', text: '我后来换了说法', verdict: 'refuted', refs: [old.id] }),
    old,
  ], { now: T0 })
  const hit = foldedTopic(model, topicB)
  assert.equal(hit, topicA, '命中时把旧话原文交回调用方')
  const line = personaLine(model, { now: T0, message: topicB })
  assert.equal(line.includes('记不清原话了'), false, '折起来不等于忘了')
  assert.equal(line.includes(FOLD_NEUTRAL), false, '查不查得到由调用方决定，persona 不预置')
  assert.equal(FOLD_NEUTRAL.split('。').filter(Boolean).length, 1)
  for (const word of ['翻', '检索', '召回', '没找着那一条']) {
    assert.equal(FOLD_NEUTRAL.includes(word), false, `中性事实不该含「${word}」`)
  }
})

test('遗忘不命中返回空串', () => {
  const [topicA] = longPair(46)
  const old = ev(T0 - 10 * DAY, { type: 'heard', origin: 'owner', text: topicA })
  const model = deriveSelf([
    said(T0 - 3 * DAY, '今天风很大'),
    said(T0 - 2 * DAY, '楼下有只猫'),
    ev(T0 - DAY, { type: 'revise', text: '我后来换了说法', verdict: 'refuted', refs: [old.id] }),
    old,
  ], { now: T0 })
  assert.equal(foldedTopic(model, '完全不相干的一句话'), '')
  assert.equal(foldedTopic(model, ''), '')
})

test('遗忘的 refTexts 超过 200 字时被截断', () => {
  const chars = Array.from({ length: 500 }, (_, i) => String.fromCodePoint(0x4e00 + i))
  const longText = chars.slice(0, 300).join('')
  const old = ev(T0 - 10 * DAY, { type: 'heard', origin: 'owner', text: longText })
  const model = deriveSelf([
    said(T0 - 3 * DAY, '今天风很大'),
    said(T0 - 2 * DAY, '楼下有只猫'),
    ev(T0 - DAY, { type: 'revise', text: '我后来换了说法', verdict: 'refuted', refs: [old.id] }),
    old,
  ], { now: T0 })
  const b = (model.beliefs ?? []).find((x) => Array.isArray(x.refTexts) && x.refTexts.length)
  assert.ok(b, '应有带 refTexts 的判断')
  assert.equal(b.refTexts[0].length, 200)
  assert.equal(b.refTexts[0], longText.slice(0, 200))
})

test('遗忘纯函数：同样账本 + 同样的话，两次结果完全相同', () => {
  const [topicA, topicB] = longPair(45)
  const old = ev(T0 - 10 * DAY, { type: 'heard', origin: 'owner', text: topicA })
  const events = [
    said(T0 - 3 * DAY, '今天风很大'),
    said(T0 - 2 * DAY, '楼下有只猫'),
    ev(T0 - DAY, { type: 'revise', text: '我后来换了说法', verdict: 'refuted', refs: [old.id] }),
    old,
  ]
  const a = deriveSelf(events, { now: T0 })
  const b = deriveSelf(events, { now: T0 })
  assert.equal(foldedTopic(a, topicB), topicA)
  assert.equal(foldedTopic(a, topicB), foldedTopic(b, topicB))
  assert.equal(personaLine(a, { now: T0, message: topicB }), personaLine(b, { now: T0, message: topicB }))
})

test('时间区间是闭区间：正好等于事件时刻命中，差 1 毫秒不命中', () => {
  const e = ev(T0, { type: 'utterance', text: '边界词' })
  const run = (o) => searchEvents([e], '边界词', { mode: 'literal', now: T0, limit: 8, ...o })
  assert.equal(run({ from: T0, to: T0 }).rows.length, 1)
  assert.equal(run({ from: T0, to: new Date(T0).toISOString() }).rows.length, 1)
  assert.equal(run({ from: T0 + 1, to: T0 + 2 }).rows.length, 0)
  assert.equal(run({ from: T0 - 2, to: T0 - 1 }).rows.length, 0)
})

test('ranked 关掉 links 时不带邻居；打开时链接把不匹配的邻居带出来', () => {
  const a = said(T0 - 2 * DAY, '我想学会不逃开')
  // b 不含 query 词，只能靠 a 的显式 refs 边被带出来。
  const b = ev(T0 - DAY, { type: 'test', text: '今天风很大', refs: [a.id] })
  const q = '逃开'
  const off = searchEvents([a, b], q, { mode: 'ranked', links: false, now: T0 }).rows
  assert.deepEqual(off.map((r) => r.id), [a.id])
  const on = searchEvents([a, b], q, { mode: 'ranked', links: true, now: T0 }).rows
  assert.deepEqual(on.map((r) => r.id), [a.id, b.id])
})
