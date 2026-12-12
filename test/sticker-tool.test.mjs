import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { registerSendSticker } from '../lib/sticker.js'
import { PERCH_TOOLS } from '../lib/restrict.js'

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52])
const NAME = '0123456789abcdef_qq.png'

/** 假 ctx：把 defineTool 的 spec 收进 box，测试直接调 execute / render。 */
function fakeCtx() {
  const box = { spec: null }
  return { ctx: { tools: { register: (spec) => { box.spec = spec; return () => {} } } }, box }
}

async function tmpRoot() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'stk-tool-'))
}

async function seed(root, name = NAME) {
  const day = path.join(root, 'media', 'stickers', '20261209')
  await fs.mkdir(day, { recursive: true })
  await fs.writeFile(path.join(day, name), PNG)
}

test('send_sticker 在 PERCH_TOOLS 里（白名单不摘它）', () => {
  assert.ok(PERCH_TOOLS.includes('send_sticker'))
})

test('不传参：从库里随手挑一张，输出一行 [表情]media/stickers/…，没配说明要明说', async () => {
  const root = await tmpRoot()
  await seed(root)
  const { ctx, box } = fakeCtx()
  registerSendSticker(ctx, { root })
  const out = await box.spec.execute({})
  assert.equal(out.ok, true)
  assert.match(out.line, /^\[表情\]media[\\/]stickers[\\/]20261209[\\/]0123456789abcdef_qq\.png$/)
  assert.match(out.note, /还没配/)
  assert.match(box.spec.output.render({}, out)[0].text, /还没配/)
})

test('传库内路径：照发那一张', async () => {
  const root = await tmpRoot()
  await seed(root)
  const { ctx, box } = fakeCtx()
  registerSendSticker(ctx, { root })
  const out = await box.spec.execute({ path: 'media/stickers/20261209/' + NAME })
  assert.equal(out.ok, true)
  assert.match(out.line, /^\[表情\]media[\\/]stickers[\\/]20261209[\\/]0123456789abcdef_qq\.png$/)
})

test('库外路径一律拒（media/qq、..、绝对路径）', async () => {
  const root = await tmpRoot()
  await fs.mkdir(path.join(root, 'media', 'qq'), { recursive: true })
  await fs.writeFile(path.join(root, 'media', 'qq', 'x.png'), PNG)
  const { ctx, box } = fakeCtx()
  registerSendSticker(ctx, { root })
  for (const p of ['media/qq/x.png', '../secret.txt', path.join(root, 'media', 'qq', 'x.png')]) {
    const out = await box.spec.execute({ path: p })
    assert.equal(out.ok, false, '应拒：' + p)
    assert.equal(out.line, '')
  }
})

test('空库：给提示、不编一张', async () => {
  const root = await tmpRoot()
  const { ctx, box } = fakeCtx()
  registerSendSticker(ctx, { root })
  const out = await box.spec.execute({})
  assert.equal(out.ok, false)
  assert.equal(out.line, '')
  assert.match(out.note, /没有/)
})

test('render：发出去时原样给那一行（没配说明时附一句「还没配」），没发时给原因', async () => {
  const root = await tmpRoot()
  await seed(root)
  const { ctx, box } = fakeCtx()
  registerSendSticker(ctx, { root })
  const ok = await box.spec.execute({})
  const text = box.spec.output.render({}, ok)[0].text
  assert.ok(text.startsWith(ok.line), '标记行必须在最前面、原样')
  assert.match(text, /还没配/)
  const no = await box.spec.execute({ path: 'media/qq/x.png' })
  assert.match(box.spec.output.render({}, no)[0].text, /没发/)
})

test('带说明发：说明记下，下次挑到带出来（云湄 2026-12-09 的请求）', async () => {
  const root = await tmpRoot()
  await seed(root)
  const { ctx, box } = fakeCtx()
  registerSendSticker(ctx, { root })
  const out = await box.spec.execute({ path: 'media/stickers/20261209/0123456789abcdef_qq.png', label: '挑眉' })
  assert.equal(out.ok, true)
  assert.equal(out.label, '挑眉')
  const pick = await box.spec.execute({})
  assert.equal(pick.label, '挑眉', '下次挑到同一张能带出说明')
  assert.match(box.spec.output.render({}, pick)[0].text, /挑眉/)
})
