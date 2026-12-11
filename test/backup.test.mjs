/**
 * backup.test.mjs —— 目录快照备份 / 列表 / 恢复 / 回退（2026-12-11 块A-3 重做）
 *
 * 钉住：① 备份含整个数据目录（不含 logs/backups），带 manifest；② 列表按时间倒序，
 * 旧单文件 json 只列「不支持恢复」；③ 恢复先封存再复制，条数与关键文件对得上；
 * ④ 快照不完整不碰当前档；恢复后校验失败自动回退，当前档一个字节不少。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, readdir, stat, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'

import {
  SNAPSHOT_FORMAT,
  MANIFEST_NAME,
  backupArea,
  createSnapshot,
  checkSnapshot,
  listSnapshots,
  restoreSnapshot,
  quarantineDirFor,
  snapshotName,
} from '../lib/backup.js'
import { readEvents, appendEvent } from '../lib/store.js'
import { validateEvent, EVENT_SCHEMA_VERSION } from '../lib/schema.js'

async function makeRoot() {
  const box = await mkdtemp(join(tmpdir(), 'perch-backup-'))
  const root = join(box, 'root')
  await mkdir(join(root, 'diary'), { recursive: true })
  await mkdir(join(root, 'home'), { recursive: true })
  await writeFile(
    join(root, 'events.jsonl'),
    '{"id":"ev_01J0000000000000000000000A","v":1,"type":"utterance","text":"我看见了。","ts":"2026-10-25T00:00:00.000Z","day":1,"stage":1}\n' +
      '{"id":"ev_01J0000000000000000000000B","v":1,"type":"utterance","text":"第二句。","ts":"2026-10-25T00:01:00.000Z","day":1,"stage":1}\n',
  )
  await writeFile(join(root, 'config.json'), '{"chat":{"rotateAfter":40}}')
  await writeFile(join(root, 'owner.json'), '{"mid":"123","hasCookie":true}')
  await writeFile(join(root, 'diary', '2026-10-25.md'), '# 日记\n今天看到了海。\n')
  await writeFile(join(root, 'home', '她的身份.md'), '# 你是谁\n')
  await writeFile(join(root, 'avatar.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  // 不该进快照的两类
  await mkdir(join(root, 'logs'), { recursive: true })
  await writeFile(join(root, 'logs', 'dsh-perch.log'), '现场日志\n')
  await mkdir(join(root, 'backups'), { recursive: true })
  await writeFile(join(root, 'backups', 'old.json'), '{}')
  return { box, root }
}

async function clean(box) {
  await rm(box, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
}

test('备份 = 目录快照：全量复制、manifest 完整、logs 与 backups 不进快照', async () => {
  const { box, root } = await makeRoot()
  try {
    const now = new Date('2026-10-25T00:31:00')
    const r = await createSnapshot(root, { now })
    assert.equal(r.ok, true, r.why)
    assert.equal(r.name, snapshotName(now))
    assert.equal(dirname(r.dir), backupArea(root))
    assert.equal(basename(dirname(r.dir)), 'dsh-perch-backups')

    const m = r.manifest
    assert.equal(m.format, SNAPSHOT_FORMAT)
    assert.equal(m.schema, EVENT_SCHEMA_VERSION)
    assert.equal(m.events, 2)
    assert.equal(m.fileCount, m.files.length)
    assert.equal(m.bytes, m.files.reduce((n, f) => n + f.size, 0))
    const paths = m.files.map((f) => f.path).sort()
    assert.deepEqual(paths, [
      'avatar.png',
      'config.json',
      'diary/2026-10-25.md',
      'events.jsonl',
      'home/她的身份.md',
      'owner.json',
    ])
    assert.ok(!paths.some((p) => p.startsWith('logs/')), 'logs 不进快照')
    assert.ok(!paths.some((p) => p.startsWith('backups/')), 'backups 不进快照')
    assert.ok(m.skipped.some((s) => s.path.startsWith('logs/')), JSON.stringify(m.skipped))
    assert.ok(m.skipped.some((s) => s.path.startsWith('backups/')), JSON.stringify(m.skipped))

    // 清单落盘在快照里；二进制原样
    const onDisk = JSON.parse(await readFile(join(r.dir, MANIFEST_NAME), 'utf8'))
    assert.equal(onDisk.fileCount, 6)
    const png = await readFile(join(r.dir, 'avatar.png'))
    assert.deepEqual([...png], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    assert.match(await readFile(join(r.dir, 'diary', '2026-10-25.md'), 'utf8'), /今天看到了海/)

    // 校验：快照自身完整
    const chk = await checkSnapshot(r.dir)
    assert.equal(chk.ok, true, chk.why)
    assert.equal(chk.events, 2)
    assert.equal(chk.bytes, m.bytes)
  } finally {
    await clean(box)
  }
})

test('列表：按时间倒序；旧格式 json 单独列出且明确不支持恢复', async () => {
  const { box, root } = await makeRoot()
  try {
    const a = await createSnapshot(root, { now: new Date('2026-10-25T00:10:00') })
    const b = await createSnapshot(root, { now: new Date('2026-10-25T00:20:00') })
    assert.equal(a.ok, true, a.why)
    assert.equal(b.ok, true, b.why)
    // 旧格式：数据目录里的 backups/*.json + 备份区里的散落 json；reset-/pre-restore- 不算快照
    await writeFile(join(backupArea(root), '她的备份-20261024-1200.json'), '{"format":"dsh-perch-backup/1"}')
    await mkdir(join(backupArea(root), 'reset-20261025-000000'), { recursive: true })
    await writeFile(join(root, 'backups', 'old.json'), '{}')

    const list = await listSnapshots(root)
    assert.equal(list.snapshots.length, 2)
    assert.equal(list.snapshots[0].name, b.name, '新的排前面')
    assert.equal(list.snapshots[0].events, 2)
    assert.equal(list.snapshots[1].name, a.name)
    assert.ok(list.snapshots.every((s) => s.ok === true && s.files === 6))
    const legacyNames = list.legacy.map((x) => x.name).sort()
    assert.deepEqual(legacyNames, ['old.json', '她的备份-20261024-1200.json'])
    assert.ok(list.legacy.every((x) => x.legacy === true && /不支持恢复/.test(x.note)))
  } finally {
    await clean(box)
  }
})

test('恢复往返：先封存当前档 → 复制快照回来 → event 条数与关键文件一致', async () => {
  const { box, root } = await makeRoot()
  try {
    const snap = await createSnapshot(root, { now: new Date('2026-10-25T00:31:00') })
    assert.equal(snap.ok, true, snap.why)

    // 备份之后她又写了一句
    await appendEvent({ type: 'utterance', text: '备份之后说的话。' }, { day: 2, stage: 1 }, root)
    assert.equal((await readEvents(root)).events.length, 3)

    const r = await restoreSnapshot(snap.name, root)
    assert.equal(r.ok, true, r.why)
    assert.equal(r.restored, 6)
    assert.equal(r.events, 2)
    assert.ok(r.quarantined, '恢复前的档要封存')

    const after = await readEvents(root)
    assert.equal(after.events.length, 2, '恢复后回到备份那一刻')
    const cfg = JSON.parse(await readFile(join(root, 'config.json'), 'utf8'))
    assert.equal(cfg.chat.rotateAfter, 40)
    assert.equal(await readFile(join(root, 'avatar.png')).then((b) => b.length), 8)

    // 当前档（含多出来的那句）在封存目录里，一个字节没少
    const kept = await readEvents(r.quarantined)
    assert.equal(kept.events.length, 3)
    assert.ok(kept.events.some((e) => e.text === '备份之后说的话。'))
    // 快照本身没被恢复过程改坏
    assert.equal((await checkSnapshot(snap.dir)).ok, true)
  } finally {
    await clean(box)
  }
})

test('快照不完整：恢复直接拒绝，当前档一个字节不动', async () => {
  const { box, root } = await makeRoot()
  try {
    const snap = await createSnapshot(root, { now: new Date('2026-10-25T00:31:00') })
    assert.equal(snap.ok, true, snap.why)
    // 弄坏快照：删掉事件流
    await rm(join(snap.dir, 'events.jsonl'))
    const before = (await readEvents(root)).events.length

    const r = await restoreSnapshot(snap.name, root)
    assert.equal(r.ok, false)
    assert.match(r.why, /不完整|缺文件/)

    assert.equal((await readEvents(root)).events.length, before, '当前档不能被动过')
    const qs = (await readdir(backupArea(root))).filter((n) => n.startsWith('pre-restore-'))
    assert.deepEqual(qs, [], '校验在封存之前，不该留下 pre-restore')
  } finally {
    await clean(box)
  }
})

test('恢复后校验失败：自动回退到 pre-restore，当前档完好', async () => {
  const { box, root } = await makeRoot()
  try {
    const snap = await createSnapshot(root, { now: new Date('2026-10-25T00:31:00') })
    assert.equal(snap.ok, true, snap.why)
    await appendEvent({ type: 'utterance', text: '备份之后说的话。' }, { day: 2, stage: 1 }, root)
    assert.equal((await readEvents(root)).events.length, 3)

    // 复制完、校验前把恢复出来的事件流弄坏（模拟写到一半坏了）
    const r = await restoreSnapshot(snap.name, root, {
      beforeVerify: async (restored) => {
        await writeFile(join(restored, 'events.jsonl'), '这一行不是 json\n')
      },
    })
    assert.equal(r.ok, false)
    assert.equal(r.rolledBack, true, r.why)
    assert.match(r.why, /已退回恢复前的档/)

    const after = await readEvents(root)
    assert.equal(after.events.length, 3, '回退后必须是恢复前的档')
    assert.ok(after.events.some((e) => e.text === '备份之后说的话。'))
    const qs = (await readdir(backupArea(root))).filter((n) => n.startsWith('pre-restore-'))
    assert.deepEqual(qs, [], '回退后 pre-restore 要放回原位，不能留空壳')
  } finally {
    await clean(box)
  }
})

test('校验：路径可疑、字节数不对、比程序新，全都要拦', async () => {
  const { box, root } = await makeRoot()
  try {
    const snap = await createSnapshot(root, { now: new Date('2026-10-25T00:31:00') })
    const file = join(snap.dir, MANIFEST_NAME)
    const m = JSON.parse(await readFile(file, 'utf8'))

    await writeFile(file, JSON.stringify({ ...m, files: [{ path: '../../evil.json', size: 1 }] }))
    assert.match((await checkSnapshot(snap.dir)).why, /可疑/)

    await writeFile(file, JSON.stringify({ ...m, files: [{ path: 'events.jsonl', size: 999999 }] }))
    assert.match((await checkSnapshot(snap.dir)).why, /字节数对不上/)

    await writeFile(file, JSON.stringify({ ...m, schema: EVENT_SCHEMA_VERSION + 1 }))
    assert.match((await checkSnapshot(snap.dir)).why, /更新的版本/)

    await writeFile(file, JSON.stringify({ ...m, format: 'nope' }))
    assert.match((await checkSnapshot(snap.dir)).why, /只认/)
  } finally {
    await clean(box)
  }
})

test('封存目录名带 pre-restore 前缀，同一秒两次不撞名', async () => {
  const { box, root } = await makeRoot()
  try {
    const now = new Date('2026-10-25T00:00:00')
    const a = await quarantineDirFor(root, now)
    assert.match(a, /pre-restore-\d{8}-\d{6}$/)
    await mkdir(a, { recursive: true })
    const b = await quarantineDirFor(root, now)
    assert.notEqual(a, b)
    assert.match(b, /-2$/)
  } finally {
    await clean(box)
  }
})

test('事件格式版本：新事件带 v，老事件按 v1 读并计数', async () => {
  assert.equal(EVENT_SCHEMA_VERSION, 1)
  const ev = validateEvent({ type: 'utterance', text: '我看见了。' }, { day: 1, stage: 1 })
  assert.equal(ev.v, 1)

  const box = await mkdtemp(join(tmpdir(), 'perch-ver-'))
  try {
    // 模拟「加版本号之前写的事件」：没有 v 字段
    await writeFile(
      join(box, 'events.jsonl'),
      '{"id":"ev_01J0000000000000000000000B","type":"utterance","text":"老的一句。","ts":"2026-10-20T00:00:00.000Z","day":1,"stage":1}\n' +
        '这一行不是 json\n',
    )
    const r = await readEvents(box)
    assert.equal(r.events.length, 1)
    assert.equal(r.legacy, 1)
    assert.equal(r.skipped, 1)
    assert.equal(r.events[0].v, 1, '缺 v 的老事件在内存里补成 v1')

    await appendEvent({ type: 'utterance', text: '新的一句。' }, { day: 1, stage: 1 }, box)
    const r2 = await readEvents(box)
    assert.equal(r2.legacy, 1, '只有那条老的算 legacy')
    assert.equal(r2.events[1].v, 1)
  } finally {
    await clean(box)
  }
})

test('界面与路由都接上了（快照，不再是单文件导出）', async () => {
  const c = await readFile(new URL('../lib/client.js', import.meta.url), 'utf8')
  assert.match(c, /现在备份/)
  assert.match(c, /恢复到这一刻/)
  assert.match(c, /pre-restore-/)
  assert.ok(!c.includes('备份成一份文件'), '旧的单文件按钮要换掉')
  const o = await readFile(new URL('../lib/observe.js', import.meta.url), 'utf8')
  assert.match(o, /\['\/backup\/restore'/)
  assert.match(o, /createSnapshot\(root\)/)
  assert.match(o, /listSnapshots\(root\)/)
  // 恢复必须走「按快照名恢复 + 先封存」那条路，不许直接覆盖
  assert.match(o, /restoreSnapshot\(b\.name, root\)/)
})

test('备份期间源目录被追加：快照仍可恢复（清单按副本计数）', async () => {
  const { promises: fsp } = await import('node:fs')
  const root = join(await mkdtemp(join(tmpdir(), 'perch-backup-race-')), 'root')
  await mkdir(root, { recursive: true })
  const ev = join(root, 'events.jsonl'); await writeFile(ev, '{"a":1}\n')
  const orig = fsp.copyFile; fsp.copyFile = async (from, to, ...rest) => {
    await orig.call(fsp, from, to, ...rest)
    if (String(from) === ev) await fsp.appendFile(ev, '{"a":2}\n')
  }
  const snap = await createSnapshot(root).finally(() => { fsp.copyFile = orig })
  assert.equal((await checkSnapshot(snap.dir)).ok, true)
})
