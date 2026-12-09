import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { listForAdmin, deleteSticker, importSticker, setStickerLabel } from '../lib/stickeradmin.js'

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52])
const NAME = '0123456789abcdef_qq.png'

async function tmpRoot() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'stk-admin-'))
}

async function seed(root) {
  const day = path.join(root, 'media', 'stickers', '20261209')
  await fs.mkdir(day, { recursive: true })
  await fs.writeFile(path.join(day, NAME), PNG)
  return `media/stickers/20261209/${NAME}`
}

test('列表：数量 / 上限 / 条目', async () => {
  const root = await tmpRoot()
  const rel = await seed(root)
  const out = await listForAdmin(root)
  assert.equal(out.count, 1)
  assert.equal(out.max, 300)
  assert.ok(out.items.some((it) => it.rel === rel))
})

test('删除：库内可删；库外/不存在拒', async () => {
  const root = await tmpRoot()
  const rel = await seed(root)
  // 真·库外样本：media/other 下真实存在的文件（不是「不存在」路径）。
  await fs.mkdir(path.join(root, 'media', 'other'), { recursive: true })
  await fs.writeFile(path.join(root, 'media', 'other', 'x.png'), PNG)
  assert.equal((await deleteSticker(root, 'media/other/x.png')).ok, false)
  assert.equal((await deleteSticker(root, '../secret.txt')).ok, false)
  assert.equal((await deleteSticker(root, 'media/stickers/20261209/nope.png')).ok, false)
  assert.equal((await deleteSticker(root, rel)).ok, true)
  assert.equal((await listForAdmin(root)).count, 0)
})

test('导入：base64 → 落库；同图去重；坏 base64 拒', async () => {
  const root = await tmpRoot()
  const data = PNG.toString('base64')
  const a = await importSticker(root, { data })
  assert.equal(a.ok, true)
  const b = await importSticker(root, { data })
  assert.equal(b.skipped, 'dup')
  assert.equal((await listForAdmin(root)).count, 1)
  assert.equal((await importSticker(root, { data: '!!!' })).ok, false)
  assert.equal((await importSticker(root, {})).ok, false)
})

test('说明：设置后列表带出来；库外拒', async () => {
  const root = await tmpRoot()
  const rel = await seed(root)
  const r = await setStickerLabel(root, rel, '挑眉')
  assert.equal(r.ok, true)
  assert.equal((await listForAdmin(root)).items[0].label, '挑眉')
  assert.equal((await setStickerLabel(root, 'media/other/x.png', 'x')).ok, false)
})

test('labels.json 坏了：当空，不影响列表与收发', async () => {
  const root = await tmpRoot()
  await seed(root)
  await fs.writeFile(path.join(root, 'media', 'stickers', 'labels.json'), '{ 这不是 json')
  const out = await listForAdmin(root)
  assert.equal(out.count, 1)
  assert.equal(out.items[0].label, '')
})
