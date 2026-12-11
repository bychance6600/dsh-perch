/**
 * reset.test.mjs —— 「重开一局」（2026-12-11 块A-3 重做）
 *
 * 守四件事：① 整包改名封存到 `reset-<时间戳>`，事件流不删；② 钥匙（owner/config/.dev）
 * 抄回新目录；③ 宿主侧栏旧会话在同一流程里归档（原 retire.js 已并入 reset.js）；
 * ④ 宿主没有归档接口 / 本来就没有档时如实降级，不假装成功。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, readdir, stat, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { resetAll, backupDirFor, describeState, readHomeRecord, retireHomeSessions } from '../lib/reset.js'
import { readEvents } from '../lib/store.js'

async function makeRoot() {
  const box = await mkdtemp(join(tmpdir(), 'perch-reset-'))
  const root = join(box, 'root')
  await mkdir(join(root, 'diary'), { recursive: true })
  await mkdir(join(root, 'home'), { recursive: true })
  await writeFile(join(root, 'events.jsonl'), '{"id":"ev_1","v":1,"type":"utterance","text":"重开之前说的话。","ts":"2026-10-25T00:00:00.000Z","day":1,"stage":1}\n')
  await writeFile(join(root, 'config.json'), '{"chat":{"rotateAfter":40}}')
  await writeFile(join(root, 'owner.json'), '{"mid":"123"}')
  await writeFile(join(root, 'diary', '2026-10-25.md'), '# 日记\n')
  await writeFile(join(root, 'home.json'), JSON.stringify({ wsId: 'ws-1', sessionId: 's-1', title: '跟她说话' }))
  return { box, root }
}

function fakeCtx({ ws = null, strict = false, throwIds = [] } = {}) {
  const calls = []
  const reg = {
    list: () => (ws ? [ws] : []),
    archiveSession: async (sessionId, opts) => {
      calls.push({ sessionId, opts })
      if (strict && opts !== undefined) throw new TypeError('takes 1 argument')
      if (throwIds.includes(sessionId)) throw new Error('session-active')
      return ['ok']
    },
  }
  return { calls, ctx: { get: (k) => (k === 'workspaceRegistry' ? reg : null) } }
}

async function clean(box) {
  await rm(box, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
}

test('重置：封存整包 + 抄回钥匙 + 归档旧会话 + 新目录没有事件流', async () => {
  const { box, root } = await makeRoot()
  try {
    const before = await describeState(root)
    assert.equal(before.exists, true)
    assert.equal(before.events, 1)
    assert.equal(before.hasHome, true)

    const ws = { id: 'ws-1', path: join(root, 'home'), sessionIds: ['s-1', 's-2'] }
    const { ctx, calls } = fakeCtx({ ws })
    const r = await resetAll(root, { ctx, now: new Date('2026-10-25T00:31:00') })
    assert.equal(r.ok, true, r.why)
    assert.match(r.movedTo, /dsh-perch-backups[\\/]reset-20261025-003100$/)
    assert.deepEqual([...r.archived].sort(), ['s-1', 's-2'])
    assert.equal(r.retireWhy, '', r.retireWhy)
    assert.equal(calls.length, 2)

    // 旧的一切在封存目录里，事件流一行不少
    const kept = await readEvents(r.movedTo)
    assert.equal(kept.events.length, 1)
    assert.equal(kept.events[0].text, '重开之前说的话。')
    assert.equal(await readFile(join(r.movedTo, 'diary', '2026-10-25.md'), 'utf8'), '# 日记\n')

    // 新目录：钥匙在，人生不在了
    assert.equal(JSON.parse(await readFile(join(root, 'owner.json'), 'utf8')).mid, '123')
    assert.equal(JSON.parse(await readFile(join(root, 'config.json'), 'utf8')).chat.rotateAfter, 40)
    await assert.rejects(async () => stat(join(root, 'events.jsonl')), '新的一局不该带着旧账本')
  } finally {
    await clean(box)
  }
})

test('重置：宿主没接口时照样成功但如实说；归档失败只带 why', async () => {
  const { box, root } = await makeRoot()
  try {
    const r = await resetAll(root, { now: new Date('2026-10-25T00:32:00') })
    assert.equal(r.ok, true, r.why)
    assert.deepEqual(r.archived, [])
    assert.match(r.retireWhy, /workspaceRegistry/)
    assert.equal((await readEvents(r.movedTo)).events.length, 1)
  } finally {
    await clean(box)
  }
  const { box: box2, root: root2 } = await makeRoot()
  try {
    const ws = { id: 'ws-1', path: join(root2, 'home'), sessionIds: ['s-1', 's-2'] }
    const { ctx } = fakeCtx({ ws, throwIds: ['s-2'] })
    const r = await resetAll(root2, { ctx, now: new Date('2026-10-25T00:33:00') })
    assert.equal(r.ok, true, r.why)
    assert.deepEqual(r.archived, ['s-1'])
    assert.deepEqual(r.failed, ['s-2'])
    assert.match(r.retireWhy, /没归档成/)
  } finally {
    await clean(box2)
  }
})

test('重置：本来就没有档；封存目录名同一秒两次不撞名', async () => {
  const box = await mkdtemp(join(tmpdir(), 'perch-reset-name-'))
  try {
    const root = join(box, 'root')
    const r = await resetAll(join(box, 'nope'))
    assert.equal(r.ok, true)
    assert.equal(r.movedTo, '')
    assert.match(r.why, /本来就没有档/)

    const now = new Date('2026-10-25T00:00:00')
    const a = await backupDirFor(root, now)
    assert.match(a, /reset-20261025-000000$/)
    await mkdir(a, { recursive: true })
    const b = await backupDirFor(root, now)
    assert.notEqual(a, b)
    assert.match(b, /-2$/)
  } finally {
    await clean(box)
  }
})

test('retireHomeSessions 语义随 reset.js 保留（老宿主降级、逐条不抛）', async () => {
  const { box, root } = await makeRoot()
  try {
    const ws = { id: 'ws-1', path: join(root, 'home'), sessionIds: ['s-1'] }
    const strict = fakeCtx({ ws, strict: true })
    const r1 = await retireHomeSessions(strict.ctx, { root })
    assert.equal(r1.ok, true)
    assert.deepEqual(r1.archived, ['s-1'])
    assert.equal(strict.calls.length, 2)
    assert.equal(strict.calls[1].opts, undefined)

    const ws9 = { id: 'ws-9', path: join(root, 'home'), sessionIds: ['s-9'] }
    const fake = fakeCtx({ ws: ws9 })
    const r2 = await retireHomeSessions(fake.ctx, { root, home: { wsId: 'ws-9', sessionId: 's-7' } })
    assert.deepEqual([...r2.archived].sort(), ['s-7', 's-9'])

    const r3 = await retireHomeSessions({ get: () => null }, { root })
    assert.equal(r3.ok, false)
    assert.match(r3.why, /workspaceRegistry/)

    await rm(join(root, 'home.json'))
    assert.equal(await readHomeRecord(root), null)
  } finally {
    await clean(box)
  }
})

test('旧版目录迁移逻辑已不在重置链路里（没有 dsh-roost / dsh-fish 的名字）', async () => {
  const src = await readFile(new URL('../lib/reset.js', import.meta.url), 'utf8')
  assert.ok(!/dsh-roost|dsh-fish/.test(src), 'reset.js 里不该再有旧目录改名迁移')
  const files = await readdir(new URL('../lib', import.meta.url))
  assert.ok(!files.includes('retire.js'), 'retire.js 已并入 reset.js')
  assert.ok(!files.includes('homes.js'), 'homes.js 已删除，家谱并入诊断包')
})
