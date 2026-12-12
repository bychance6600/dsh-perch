/**
 * recall.test.mjs —— core-037 her_replay：重演写回账本、原句不被盖。
 *
 * 只钉三件事：
 *   1. 工具注册：参数表里 text / refs 必填，refs 1–6 条；her_recall 仍在；
 *   2. 落账：refs 存在的重演写出一条 `replay`，原句还留在账上（追加，不是覆盖）；
 *   3. 拒收：refs 不存在 / 没带 refs / 超过 6 条，一条都不写。
 *
 * 检索排序不在这里重测（那是 recall-factors / bm25 的事）。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { registerRecall, registerReplay, writeReplay } from '../lib/recall.js'
import { appendEvent, readEvents } from '../lib/store.js'

async function withRoot(fn) {
  const root = await mkdtemp(join(tmpdir(), 'fish-recall-'))
  try {
    return await fn(root)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

function captureSpec(register) {
  let spec = null
  const off = register({ tools: { register: (s) => { spec = s; return () => {} } } }, { root: '/tmp/unused' })
  assert.equal(typeof off, 'function', '注册应当返回卸载函数')
  return spec
}

test('her_replay 注册：text / refs 必填，refs 1–6 条；her_recall 仍在', () => {
  const replay = captureSpec(registerReplay)
  assert.equal(replay.name, 'her_replay')
  assert.equal(replay.parameters.type, 'object')
  assert.deepEqual(replay.parameters.required, ['text', 'refs'])
  assert.equal(replay.parameters.properties.refs.minItems, 1)
  assert.equal(replay.parameters.properties.refs.maxItems, 6)
  assert.equal(typeof replay.execute, 'function')
  assert.equal(typeof replay.output.render, 'function')

  const recall = captureSpec(registerRecall)
  assert.equal(recall.name, 'her_recall', 'her_recall 不许被删——重演的前提')
})

test('writeReplay：refs 存在 → 写一条 replay，占位不盖原句', () => withRoot(async (root) => {
  const original = await appendEvent(
    { type: 'utterance', text: '那天我说我不喜欢被催。' },
    { day: 1, stage: 1, source: 'system' },
    root,
  )
  const before = await readEvents(root)

  const r = await writeReplay(root, {
    text: '我现在会说我怕被催，但我不躲了。',
    refs: [original.id],
    via: '被问起那天',
  })
  assert.equal(r.ok, true)

  const { events } = await readEvents(root)
  assert.equal(events.length, before.events.length + 1, '重演是追加一条')
  const replay = events.at(-1)
  assert.equal(replay.type, 'replay')
  assert.equal(replay.source, 'tool')
  assert.deepEqual(replay.refs, [original.id])
  assert.equal(replay.via, '被问起那天')

  // 原句还在，逐字未变；重演没有替换它
  const still = events.find((e) => e.id === original.id)
  assert.ok(still, '原句必须还在')
  assert.equal(still.text, '那天我说我不喜欢被催。')
  assert.equal(still.type, 'utterance')
}))

test('writeReplay：refs 不存在 / 没带 / 超过 6 条都拒收，账本不涨', () => withRoot(async (root) => {
  const original = await appendEvent(
    { type: 'utterance', text: '原句。' },
    { day: 1, stage: 1, source: 'system' },
    root,
  )
  const n0 = (await readEvents(root)).events.length

  const unknown = await writeReplay(root, { text: '重述。', refs: ['ev_BBBBBBBBBBBBBBBBBBBBBBBB'] })
  assert.equal(unknown.ok, false)
  assert.match(unknown.note, /不存在/)

  const missing = await writeReplay(root, { text: '重述。' })
  assert.equal(missing.ok, false)

  const many = await writeReplay(root, {
    text: '重述。',
    refs: [original.id, 'ev_1', 'ev_2', 'ev_3', 'ev_4', 'ev_5', 'ev_6'],
  })
  assert.equal(many.ok, false)

  const empty = await writeReplay(root, { text: '   ', refs: [original.id] })
  assert.equal(empty.ok, false)

  assert.equal((await readEvents(root)).events.length, n0, '拒收不产生事件')
}))
