import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { coldRestoreProbe } from '../tools/replay-probe.mjs'

const probePath = fileURLToPath(new URL('../tools/replay-probe.mjs', import.meta.url))

const EVENTS = [
  {
    id: 'ev_probe_1', v: 1, ts: '2026-11-30T10:00:00.000Z', day: 1, stage: 1,
    type: 'seed', source: 'system', text: '探针样本 seed', refs: [], verdict: null, confidence: 1, flags: []
  },
  {
    id: 'ev_probe_2', v: 1, ts: '2026-11-30T10:05:00.000Z', day: 1, stage: 1,
    type: 'utterance', source: 'tool', text: '探针样本里的一句话', refs: [], verdict: null, confidence: 1, flags: []
  }
]

function bundle(overrides = {}) {
  return {
    format: 'dsh-perch-backup/1',
    schema: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    files: [
      { path: 'events.jsonl', enc: 'utf8', data: EVENTS.map((e) => JSON.stringify(e)).join('\n') + '\n' },
      { path: 'owner.json', enc: 'utf8', data: JSON.stringify({ account: { mid: 'owner-x', name: '示例主人' } }) + '\n' }
    ],
    skipped: [],
    bytes: 0,
    ...overrides
  }
}

function sampleDir(payload) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-replay-probe-'))
  writeFileSync(join(dir, 'backup.json'), typeof payload === 'string' ? payload : JSON.stringify(payload))
  return dir
}

test('从备份恢复后返回条目数、最后时间戳与身份字段', async (t) => {
  const dir = sampleDir(bundle())
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const out = await coldRestoreProbe(dir)
  assert.deepEqual(out, {
    entries: 2,
    lastTimestamp: '2026-11-30T10:05:00.000Z',
    identity: { owner_mid: 'owner-x', owner_name: '示例主人' }
  })
})

test('backup.json 不是合法 JSON 时失败，不输出假结果', async (t) => {
  const dir = sampleDir('{不是 JSON')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  await assert.rejects(() => coldRestoreProbe(dir), /不是合法 JSON/)
})

test('备份里缺 owner.json 时失败', async (t) => {
  const b = bundle()
  b.files = b.files.filter((f) => f.path !== 'owner.json')
  const dir = sampleDir(b)
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  await assert.rejects(() => coldRestoreProbe(dir), /缺 owner\.json/)
})

test('备份里没有事件时失败', async (t) => {
  const b = bundle()
  b.files = b.files.filter((f) => f.path !== 'events.jsonl')
  const dir = sampleDir(b)
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  await assert.rejects(() => coldRestoreProbe(dir), /没有事件流/)
})

test('schema 比程序新时拒收', async (t) => {
  const dir = sampleDir(bundle({ schema: 999 }))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  await assert.rejects(() => coldRestoreProbe(dir), /更新/)
})

test('CLI 用 --dir 输出一行 JSON', (t) => {
  const dir = sampleDir(bundle())
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const stdout = execFileSync(process.execPath, [probePath, '--dir', dir], { encoding: 'utf8' })
  const lines = stdout.trim().split('\n')
  assert.equal(lines.length, 1)
  const out = JSON.parse(lines[0])
  assert.equal(out.entries, 2)
  assert.equal(out.lastTimestamp, '2026-11-30T10:05:00.000Z')
  assert.deepEqual(out.identity, { owner_mid: 'owner-x', owner_name: '示例主人' })
})
