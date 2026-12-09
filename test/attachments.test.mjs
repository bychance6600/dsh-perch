import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { ATTACHMENT_KINDS, isInsideMedia, normalizeAttachment } from '../lib/channels/attachments.js'

async function tmpRoot() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'att-'))
  const media = path.join(root, 'media')
  await fs.mkdir(media, { recursive: true })
  return { root, media }
}

test('合法附件：归一化补齐字段，路径落在 media 内', async () => {
  const { root, media } = await tmpRoot()
  const p = path.join(media, 'x.png')
  await fs.writeFile(p, 'x')
  const got = normalizeAttachment({ type: 'image', localPath: p, channel: 'qq', from: 'u_1', size: 1 }, { root })
  assert.equal(got.ok, true)
  assert.equal(got.attachment.kind, 'image')
  assert.equal(got.attachment.channel, 'qq')
  assert.equal(got.attachment.localPath, path.resolve(p))
  assert.equal(got.attachment.label, '')
  assert.equal(got.attachment.size, 1)
})

test('路径不在 media 内一律拒（含 .. 穿越）', async () => {
  const { root, media } = await tmpRoot()
  const outside = path.join(root, 'secret.txt')
  await fs.writeFile(outside, 'x')
  assert.equal(normalizeAttachment({ kind: 'image', localPath: outside }, { root }).ok, false)
  const traversal = path.join(media, '..', 'secret.txt')
  assert.equal(normalizeAttachment({ kind: 'image', localPath: traversal }, { root }).ok, false)
  assert.equal(isInsideMedia(root, media), true)
  assert.equal(isInsideMedia(root, outside), false)
})

test('超大小上限 / 类型不认识 / 缺路径 / 缺 root 都拒', async () => {
  const { root, media } = await tmpRoot()
  const p = path.join(media, 'big.bin')
  await fs.writeFile(p, Buffer.alloc(16))
  assert.equal(normalizeAttachment({ kind: 'image', localPath: p, size: 7 * 1024 * 1024 }, { root }).ok, false)
  assert.equal(normalizeAttachment({ kind: 'emoji', localPath: p }, { root }).ok, false)
  assert.equal(normalizeAttachment({ kind: 'image' }, { root }).ok, false)
  assert.equal(normalizeAttachment({ kind: 'image', localPath: p }).ok, false)
})

test('认识的附件类型就是这四种', () => {
  assert.deepEqual(ATTACHMENT_KINDS, ['image', 'sticker', 'voice', 'file'])
})
