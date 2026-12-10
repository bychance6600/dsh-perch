/**
 * recall-audit.test.mjs —— her_recall 的「查证」用法（mem-001）
 *
 * 只测三件事：
 *   1. 默认行为没变：不传参数 → 仍 8 条封顶、仍过滤被改口/推翻的旧句；
 *   2. 传 includeSuperseded → 旧句能翻到，但 kind / 时间收窄仍然生效；
 *   3. 工具参数表里真的接上了 limit 与 includeSuperseded（引擎早就支持，缺口在注册层）。
 *
 * 排序公式不在这里重测（那是 recall-factors / bm25 的事）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { registerRecall, searchEvents, RECALL_LIMIT } from '../lib/recall.js'

const NOW = Date.parse('2026-11-12T00:00:00.000Z')
const T0 = Date.parse('2026-10-01T00:00:00.000Z')

function ev(id, text, extra = {}) {
  return {
    v: 1,
    id,
    type: 'utterance',
    source: 'system',
    text,
    ts: new Date(T0).toISOString(),
    ...extra,
  }
}

/** 12 条都命中「云」；ev_U0 被 ev_R1 改口推翻。 */
function baseEvents() {
  const rows = []
  for (let i = 0; i < 12; i++) {
    rows.push(ev(`ev_U${String(i).padStart(2, '0')}`, `云今天很薄 ${i}`, { ts: new Date(T0 + i * 1000).toISOString() }))
  }
  rows.push(ev('ev_R1', '我改口了，云是厚的', {
    type: 'revise',
    verdict: 'refuted',
    refs: ['ev_U00'],
    ts: new Date(T0 + 60_000).toISOString(),
  }))
  return rows
}

async function withRoot(fn) {
  const root = await mkdtemp(join(tmpdir(), 'fish-recall-audit-'))
  try {
    return await fn(root)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

function captureSpec(root) {
  let spec = null
  registerRecall({ tools: { register: (s) => { spec = s } } }, { root })
  return spec
}

test('默认行为没变：不传参数仍是 8 条封顶', () => {
  const rows = searchEvents(baseEvents(), '云', { now: NOW }).rows
  assert.equal(rows.length, RECALL_LIMIT)
  assert.equal(rows.length, 8)
})

test('默认仍过滤被改口推翻的旧句（ev_U0 不出现）', () => {
  const rows = searchEvents(baseEvents(), '云', { now: NOW, limit: 20 }).rows
  assert.ok(!rows.some((r) => r.id === 'ev_U00'), '默认不该把被推翻的旧句翻出来')
})

test('includeSuperseded 才把被推翻的旧句放回来', () => {
  const rows = searchEvents(baseEvents(), '云', { now: NOW, limit: 20, includeSuperseded: true }).rows
  assert.ok(rows.some((r) => r.id === 'ev_U00'), '审计视图应翻到被推翻的那句')
})

test('limit 放宽但封顶 20，不会无限翻', () => {
  const many = []
  for (let i = 0; i < 40; i++) many.push(ev(`ev_M${String(i).padStart(2, '0')}`, `云第 ${i} 次`, { ts: new Date(T0 + i * 1000).toISOString() }))
  assert.equal(searchEvents(many, '云', { now: NOW, limit: 5 }).rows.length, 5)
  assert.equal(searchEvents(many, '云', { now: NOW, limit: 20 }).rows.length, 20)
  assert.equal(searchEvents(many, '云', { now: NOW, limit: 500 }).rows.length, 20, '上限 20')
})

test('审计视图不放开 kind：includeSuperseded 时仍只吐 utterance', () => {
  const events = baseEvents()
  events.push(ev('ev_H1', '云今天很薄（heard）', { type: 'heard', ts: new Date(T0 + 120_000).toISOString() }))
  const rows = searchEvents(events, '云', {
    now: NOW,
    limit: 20,
    kind: 'utterance',
    includeSuperseded: true,
  }).rows
  assert.ok(rows.length > 0)
  assert.ok(rows.every((r) => r.type === 'utterance'), 'kind 收窄必须仍然生效')
})

test('审计视图不放开时间收窄：超出 to 的旧句仍被挡', () => {
  const events = baseEvents()
  const rows = searchEvents(events, '云', {
    now: NOW,
    limit: 20,
    includeSuperseded: true,
    to: T0 + 5_000,
  }).rows
  assert.ok(rows.every((r) => Date.parse(r.date) <= Date.parse('2026-10-01')), '时间收窄必须仍然生效')
  assert.ok(rows.length <= 6)
})

test('工具参数表接上了 limit 与 includeSuperseded，其余参数没少', async () => {
  await withRoot(async (root) => {
    const spec = captureSpec(root)
    const props = Object.keys(spec.parameters.properties ?? spec.parameters ?? {})
    for (const k of ['query', 'days', 'kind', 'brief', 'person', 'from', 'to', 'limit', 'includeSuperseded']) {
      assert.ok(props.includes(k), `缺参数 ${k}`)
    }
    assert.ok(String(spec.description).includes('includeSuperseded'), '描述里要点出查证用法')
  })
})

test('端到端：不传 includeSuperseded 翻不到旧句，传了才翻到', async () => {
  await withRoot(async (root) => {
    const events = baseEvents()
    await writeFile(join(root, 'events.jsonl'), events.map((e) => JSON.stringify(e)).join('\n') + '\n', 'utf8')
    const spec = captureSpec(root)

    const plain = await spec.execute({ query: '云', limit: 20 })
    assert.equal(plain.found, true)
    assert.ok(!plain.text.includes('ev_U00'), '默认不该出现被推翻的旧句')

    const audit = await spec.execute({ query: '云', limit: 20, includeSuperseded: true })
    assert.equal(audit.found, true)
    assert.ok(audit.text.includes('ev_U00'), '审计视图应出现被推翻的旧句')
  })
})
