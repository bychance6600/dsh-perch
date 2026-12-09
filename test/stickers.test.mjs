import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { collect, listStickers, pickOne, prune, sha256Of, stickersRoot } from '../lib/stickers.js'

async function tmpRoot() {
  return await fs.mkdtemp(path.join(os.tmpdir(), 'stk-'))
}

/** 一个带 PNG 魔数的假图（sniffMime 只认魔数）。 */
function png(fill = 1, n = 64) {
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(n, fill)])
}

test('收一张：落 media/stickers/<day>/<sha16>_<源>.png', async () => {
  const root = await tmpRoot()
  const buf = png(1)
  const got = await collect({ root, buf, source: 'qq' })
  assert.equal(got.ok, true)
  assert.match(got.path, /media[\\/]stickers[\\/]\d{8}[\\/][a-f0-9]{16}_qq\.png$/)
  assert.ok((await fs.stat(got.path)).size > 0)
  assert.equal(got.sha256, sha256Of(buf))
  assert.equal((await stickersRoot(root)).endsWith(path.join('media', 'stickers')), true)
})

test('同 sha256 重复收：跳过，不重写', async () => {
  const root = await tmpRoot()
  const buf = png(2)
  const a = await collect({ root, buf, source: 'qq' })
  const b = await collect({ root, buf, source: 'tg' })
  assert.equal(a.ok, true)
  assert.equal(b.ok, true)
  assert.equal(b.skipped, 'dup')
  assert.equal((await listStickers(root)).length, 1)
})

test('跨天同 sha256 也算重复（库级去重，审查 r1 BLOCK）', async () => {
  const root = await tmpRoot()
  const buf = png(4)
  const a = await collect({ root, buf, source: 'qq', now: Date.parse('2026-12-01T03:00:00Z') })
  const b = await collect({ root, buf, source: 'qq', now: Date.parse('2026-12-02T03:00:00Z') })
  assert.equal(a.ok, true)
  assert.equal(b.skipped, 'dup')
  assert.equal((await listStickers(root)).length, 1)
})

test('allow=false 不收；空文件拒', async () => {
  const root = await tmpRoot()
  assert.equal((await collect({ root, buf: png(3), allow: false })).ok, false)
  assert.equal((await collect({ root, buf: Buffer.alloc(0) })).ok, false)
})

test('超上限：按 mtime 淘汰最久没动的那张', async () => {
  const root = await tmpRoot()
  const now = Date.now()
  const a = await collect({ root, buf: png(11) })
  const b = await collect({ root, buf: png(12) })
  const c = await collect({ root, buf: png(13) })
  // 显式错开 mtime，别赌文件系统时间精度。
  await fs.utimes(a.path, new Date(now - 3 * 3600e3), new Date(now - 3 * 3600e3))
  await fs.utimes(b.path, new Date(now - 2 * 3600e3), new Date(now - 2 * 3600e3))
  await fs.utimes(c.path, new Date(now - 1 * 3600e3), new Date(now - 1 * 3600e3))
  const { removed } = await prune({ root, maxCount: 2 })
  assert.equal(removed, 1)
  const list = await listStickers(root)
  assert.equal(list.length, 2)
  assert.ok(!list.some((x) => x.path === a.path))
  assert.ok(list.some((x) => x.path === c.path))
})

test('30 天没用过就淘汰', async () => {
  const root = await tmpRoot()
  const now = Date.now()
  const old = await collect({ root, buf: png(21) })
  const fresh = await collect({ root, buf: png(22) })
  await fs.utimes(old.path, new Date(now - 40 * 24 * 3600e3), new Date(now - 40 * 24 * 3600e3))
  const { removed } = await prune({ root })
  assert.equal(removed, 1)
  const list = await listStickers(root)
  assert.equal(list.length, 1)
  assert.equal(list[0].path, fresh.path)
})

test('挑一张：返回库内一张，并刷新「用过」时间', async () => {
  const root = await tmpRoot()
  const got = await collect({ root, buf: png(31) })
  const before = (await fs.stat(got.path)).mtimeMs
  await new Promise((r) => setTimeout(r, 25))
  const pick = await pickOne({ root, rand: () => 0 })
  assert.equal(pick.path, got.path)
  const after = (await fs.stat(pick.path)).mtimeMs
  assert.ok(after > before, `mtime 应被刷新：${before} → ${after}`)
})

test('空库挑一张返回 null', async () => {
  const root = await tmpRoot()
  assert.equal(await pickOne({ root }), null)
})
