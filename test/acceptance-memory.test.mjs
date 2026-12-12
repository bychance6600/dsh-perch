/**
 * acceptance-memory.test.mjs —— 记忆验收工装的纯函数
 *
 * 不碰真账本、不跑全量回归；真账本矩阵在 tools/acceptance-memory.mjs。
 * 合成数据只用来钉：kinds 统计与账本逐行计数。
 * 页面桩（坐标 / 布局 / 过滤）随 core-039 的 3D 图谱一起退役，
 * 只读面板的用例见 memory-page.test.mjs 与 memory-panel.test.mjs。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import {
  countKinds,
  readLedger,
  parseArgs,
  EXPECTED_KIND_COUNTS,
} from '../tools/acceptance-memory.mjs'

const T0 = Date.parse('2026-11-10T12:00:00.000Z')

function node(id, overrides = {}) {
  return {
    id,
    kind: 'belief',
    text: '今天风很大',
    at: new Date(T0).toISOString(),
    conf: 0.7,
    status: 'active',
    supersededBy: null,
    mentions: 1,
    ...overrides,
  }
}

function sampleData() {
  return {
    ok: true,
    stage: 2,
    stageName: '开始记得',
    events: 4,
    stats: { beliefs: 2, scars: 1, refuted: 1, refined: 0, tension: 0, hard: 0 },
    nodes: [
      node('a', { text: '楼下那只猫今天又来了' }),
      node('b', { text: '我不喜欢下雨天', status: 'refuted', supersededBy: 'a' }),
      node('c', { text: '今天风很大' }),
      node('d', { kind: 'scar', text: '那次我没说出口' }),
    ],
    edges: [{ s: 'b', t: 'a', kind: 'refuted', w: 0.6 }],
  }
}

test('parseArgs：默认根目录与 --skip-regression', () => {
  const a = parseArgs([])
  assert.equal(a.skipRegression, false)
  assert.ok(a.root.endsWith('.dsh-perch-samples'))
  const b = parseArgs(['--root', '/tmp/x', '--json', '--skip-regression'])
  // Windows 上 path.resolve('/tmp/x') 会变成 'D:\tmp\x'，别拿字面量比。
  assert.equal(b.root, resolve('/tmp/x'))
  assert.equal(b.json, true)
  assert.equal(b.skipRegression, true)
  assert.throws(() => parseArgs(['--nope']), /不认识的参数/)
})

test('countKinds：按 kind 计数与 JSON 字节数', () => {
  const got = countKinds(sampleData().nodes)
  assert.equal(got.total, 4)
  assert.equal(got.byKind.belief.count, 3)
  assert.equal(got.byKind.scar.count, 1)
  assert.ok(got.byKind.belief.bytes > 0)
  assert.ok(got.bytes > 0)
  assert.deepEqual(Object.keys(EXPECTED_KIND_COUNTS), ['belief', 'utterance', 'heard'])
})

test('readLedger：逐行计数、字节与坏行数；缺文件报清楚', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-acc-'))
  try {
    const file = join(dir, 'events.jsonl')
    await writeFile(file, [
      JSON.stringify({ id: '1', type: 'utterance', text: 'a' }),
      JSON.stringify({ id: '2', type: 'heard', text: 'b' }),
      '{坏行',
      '',
    ].join('\n'), 'utf8')
    const got = readLedger(dir)
    assert.equal(got.lines, 3)
    assert.equal(got.types.utterance.count, 1)
    assert.equal(got.types.heard.count, 1)
    assert.equal(got.types.unknown.count, 1)
    assert.equal(got.parseErrors, 1)
    assert.ok(got.bytes > 0)
    assert.throws(() => readLedger(join(dir, 'nope')), /读不到账本/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
