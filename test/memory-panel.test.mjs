/**
 * memory-panel.test.mjs —— 只读面板数据（core-039，块 B-3）
 *
 * 钉五件事：
 *   1. 分页：默认 10 条/页，page/size 可翻页，total 是全量反/重述条数；
 *   2. 摘要：列表只给 ≤120 字摘要，全文留在 items[].text 里供点开；
 *   3. refs：只交账上找得到、且不是私聊的原句，且交的是摘录；
 *   4. mismatch：重述与原句的字符级相似度低于 0.25 才标红（二字组 Dice），正常换说法不误伤；
 *   5. 只读：不写、不改输入，ref/reflect 的类型语义保持原样。
 */

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  panelPage,
  textSimilarity,
  excerptOf,
  PANEL_EXCERPT_MAX,
  PANEL_MISMATCH_THRESHOLD,
  PANEL_PAGE_SIZE,
} from '../lib/memory-page.js'

const NOW = Date.parse('2026-12-12T12:00:00+08:00')

function ts(minutesAgo) {
  return new Date(NOW - minutesAgo * 60_000).toISOString()
}

function ev(id, type, minutesAgo, text, extra = {}) {
  return { id, type, ts: ts(minutesAgo), text, refs: [], ...extra }
}

const byText = (items, text) => items.find((it) => it.text === text)

test('分页：默认 10 条/页，total 是全部反/重述，翻页只剩余数', () => {
  const events = []
  for (let i = 0; i < 12; i += 1) events.push(ev('ev_r' + i, 'reflect', 100 - i, '第' + i + '条反思'))

  const first = panelPage(events)
  assert.equal(first.ok, true)
  assert.equal(first.page, 0)
  assert.equal(first.size, PANEL_PAGE_SIZE)
  assert.equal(first.size, 10)
  assert.equal(first.total, 12)
  assert.equal(first.items.length, 10)

  const second = panelPage(events, { page: 1, size: 10 })
  assert.equal(second.items.length, 2)
  assert.equal(second.total, 12)

  const beyond = panelPage(events, { page: 9, size: 10 })
  assert.equal(beyond.items.length, 0)
  assert.equal(beyond.total, 12)

  // 非法分页参数收口：负数页回 0，0/NaN 尺寸回默认，超大尺寸有上限。
  assert.equal(panelPage(events, { page: -3 }).page, 0)
  assert.equal(panelPage(events, { size: 0 }).size, 10)
  assert.equal(panelPage(events, { size: 'x' }).size, 10)
  assert.ok(panelPage(events, { size: 999 }).size <= 50)
})

test('排序：reflect 与 replay 一起按时间倒序；同一时刻后写的那条在前', () => {
  const events = [
    ev('ev_old', 'reflect', 300, '最早'),
    ev('ev_mid', 'replay', 200, '中间', { refs: ['ev_old'] }),
    ev('ev_new', 'reflect', 100, '最新'),
    ev('ev_tie_a', 'reflect', 100, '同一刻先写'),
    ev('ev_tie_b', 'replay', 100, '同一刻后写', { refs: ['ev_old'] }),
  ]
  const page = panelPage(events)
  assert.deepEqual(page.items.map((it) => it.text), ['同一刻后写', '同一刻先写', '最新', '中间', '最早'])
  assert.deepEqual(page.items.map((it) => it.kind), ['replay', 'reflect', 'reflect', 'replay', 'reflect'])
  assert.equal(page.latestReflect.text, '同一刻先写')
})

test('摘要 ≤120 字，全文不丢，供点开看', () => {
  const long = '很'.repeat(200) + '尾巴'
  const page = panelPage([ev('ev_r', 'reflect', 1, long)])
  const item = page.items[0]
  assert.equal(Array.from(item.excerpt).length, PANEL_EXCERPT_MAX)
  assert.ok(item.excerpt.endsWith('…'))
  assert.equal(item.text, long, '列表只渲染摘要，但全文要随条目交出去')
  assert.equal(excerptOf('短句'), '短句')
})

test('refs 摘录：找得到的原句给摘录，找不到的 / 私聊的不摆出来', () => {
  const long = '原'.repeat(200)
  const events = [
    ev('ev_orig', 'utterance', 5, long),
    ev('ev_replay', 'replay', 1, '我重述一遍。', { refs: ['ev_orig', 'ev_missing', 'ev_private'] }),
    ev('ev_private', 'heard', 4, '私聊里的一句话', { visibility: 'private' }),
  ]
  const item = panelPage(events).items[0]
  assert.equal(item.kind, 'replay')
  assert.deepEqual(item.refs.map((r) => r.id), ['ev_orig'])
  assert.equal(item.refs[0].text, long, 'refs 原句给全文（r3 N3：原句一栏要能看全）')
})

test('mismatch：字符相似度低于 0.25 才标红，换一种说法不误伤', () => {
  const events = [
    ev('u1', 'utterance', 50, '那天我说我不喜欢被催。'),
    ev('u2', 'utterance', 40, '今天食堂的排骨太咸了。'),
    ev('u3', 'utterance', 45, '今天食堂的排骨太咸了，我不太想吃。'),
    ev('r_faithful', 'replay', 30, '我不喜欢被催，但我不躲了。', { refs: ['u1'] }),
    ev('r_paraphrase', 'replay', 20, '我现在会说我怕被催，但我不躲了。', { refs: ['u1'] }),
    ev('r_unrelated', 'replay', 10, '我打算明天早点睡。', { refs: ['u2'] }),
    ev('r_prefix', 'replay', 15, '我今天不想吃饭，想早点睡。', { refs: ['u3'] }),
    ev('r_dangling', 'replay', 5, '我自己也说不太清。', { refs: ['ev_missing'] }),
  ]
  const page = panelPage(events)
  assert.equal(byText(page.items, '我不喜欢被催，但我不躲了。').mismatch, false)
  assert.equal(byText(page.items, '我现在会说我怕被催，但我不躲了。').mismatch, false, '正常换说法不能标成对不上')
  assert.equal(byText(page.items, '我打算明天早点睡。').mismatch, true)
  assert.equal(byText(page.items, '我今天不想吃饭，想早点睡。').mismatch, true, '同前缀不同事要标红（r3 B2 反例）')
  assert.equal(byText(page.items, '我自己也说不太清。').mismatch, false, '没有原句可对照时不许指责')

  assert.ok(textSimilarity('我现在会说我怕被催，但我不躲了。', '那天我说我不喜欢被催。') >= PANEL_MISMATCH_THRESHOLD)
  assert.ok(textSimilarity('我打算明天早点睡。', '今天食堂的排骨太咸了。') < PANEL_MISMATCH_THRESHOLD)
  assert.ok(textSimilarity('我今天不想吃饭，想早点睡。', '今天食堂的排骨太咸了，我不太想吃。') < PANEL_MISMATCH_THRESHOLD)
})

test('reflect 条目没有 mismatch 字段；被标红的只有 replay', () => {
  const events = [
    ev('u1', 'utterance', 10, '今天风很大。'),
    ev('r1', 'reflect', 5, '我好像总在等风停。', { refs: ['u1'] }),
  ]
  const item = panelPage(events).items[0]
  assert.equal(item.kind, 'reflect')
  assert.equal('mismatch' in item, false)
  assert.deepEqual(item.refs, [{ id: 'u1', text: '今天风很大。' }])
})

test('顶部最新反思与分页无关：它落在第 2 页也照样单独给出', () => {
  const events = [ev('ev_old_reflect', 'reflect', 1000, '很早的一次反思')]
  for (let i = 0; i < 11; i += 1) events.push(ev('ev_p' + i, 'replay', 100 - i, '重述' + i, { refs: ['ev_old_reflect'] }))

  const first = panelPage(events, { page: 0, size: 10 })
  assert.equal(first.items.some((it) => it.kind === 'reflect'), false, '第一页没有反思也能给出顶部')
  assert.equal(first.latestReflect.kind, 'reflect')
  assert.equal(first.latestReflect.text, '很早的一次反思')
  assert.deepEqual(first.latestReflect.refs, [])
})

test('只读：不改输入、不预载、重复调用结果一致', () => {
  const events = [
    ev('u1', 'utterance', 10, '原句。'),
    ev('r1', 'replay', 5, '重述。', { refs: ['u1'] }),
    ev('x1', 'utterance', 3, '不面板里的事件。'),
  ]
  const before = JSON.parse(JSON.stringify(events))
  const a = panelPage(events, { page: 0, size: 10 })
  const b = panelPage(events, { page: 0, size: 10 })
  assert.deepEqual(a, b)
  assert.deepEqual(events, before, 'panelPage 不许改账本事件')
  assert.equal(a.total, 1, '只有 reflect / replay 计入')
  assert.ok(JSON.stringify(a).length > 0)
  assert.equal(panelPage([]).latestReflect, null)
  assert.equal(panelPage([]).total, 0)
})
