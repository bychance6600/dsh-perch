// QQ 入站图片接线：URL 提取、格式嗅探、受限下载并经宿主 saveImage 变成 ImageBlock；坏输入/内网/失败不抛。
import test from 'node:test';
import assert from 'node:assert/strict';
import { qqImageUrlsOf, sniffImageMediaType, prepareQqImageBlocks, QQ_IMAGE_MAX } from '../../src/qqimages.js';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]);
const GIF = Buffer.from('GIF89a');
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WEBP')]);

test('qqImageUrlsOf / sniffImageMediaType：url 优先 file 兜底、去重、非 http 丢弃；四种宿主格式魔数', () => {
  const ev = { segments: [
    { type: 'image', data: { url: 'https://example.com/a.png', file: 'f1' } },
    { type: 'image', data: { url: 'https://example.com/a.png' } },
    { type: 'image', data: { file: 'https://example.com/b.jpg' } },
    { type: 'image', data: { file: 'local.png' } },
    { type: 'text', data: { text: 'x' } },
    null,
  ] };
  assert.deepEqual(qqImageUrlsOf(ev), ['https://example.com/a.png', 'https://example.com/b.jpg']);
  for (const bad of [null, undefined, {}, { segments: null }, { segments: [null, { type: 'image', data: null }] }]) assert.deepEqual(qqImageUrlsOf(bad), []);
  assert.equal(sniffImageMediaType(PNG), 'image/png');
  assert.equal(sniffImageMediaType(JPEG), 'image/jpeg');
  assert.equal(sniffImageMediaType(GIF), 'image/gif');
  assert.equal(sniffImageMediaType(WEBP), 'image/webp');
  for (const bad of [Buffer.alloc(0), Buffer.from('hello'), Buffer.alloc(3), null, 'x']) assert.equal(sniffImageMediaType(bad), null);
});

test('prepareQqImageBlocks：最多 4 张；下载→嗅探→saveImage 成图片块；截断/坏图/内网/保存失败计入 failed/skipped', async () => {
  assert.equal(QQ_IMAGE_MAX, 4);
  const saves = [];
  const fetchImpl = async (url) => {
    if (url.includes('bad')) return { ok: true, arrayBuffer: async () => Buffer.from('not image').buffer };
    if (url.includes('boom')) throw new Error('net');
    return { ok: true, arrayBuffer: async () => PNG.buffer.slice(PNG.byteOffset, PNG.byteOffset + PNG.byteLength) };
  };
  const saveImage = async (img) => { saves.push(img); return { attachmentId: `att-${saves.length}`, mediaType: img.mediaType, bytes: img.bytes.length, width: 1, height: 1, name: img.name }; };
  let r = await prepareQqImageBlocks({ urls: ['https://example.com/a.png', 'https://example.com/b.png', 'https://example.com/c.png'], fetchImpl, saveImage });
  assert.equal(r.ok, true); assert.equal(r.total, 3); assert.equal(r.attempted, 3); assert.equal(r.saved, 3); assert.equal(r.failed, 0); assert.equal(r.skipped, 0);
  assert.equal(r.blocks.length, 3);
  assert.deepEqual(r.blocks[0], { type: 'image', attachment: { attachmentId: 'att-1', mediaType: 'image/png', bytes: PNG.length, width: 1, height: 1, name: 'a.png' } });
  assert.deepEqual(saves.map((x) => x.name), ['a.png', 'b.png', 'c.png']);
  assert.ok(saves.every((x) => Buffer.isBuffer(x.bytes) && x.mediaType === 'image/png'));

  // 超过上限：只尝试 4 张，其余计 skipped
  saves.length = 0;
  const many = Array.from({ length: 6 }, (_, i) => `https://example.com/${i}.png`);
  r = await prepareQqImageBlocks({ urls: many, fetchImpl, saveImage });
  assert.equal(r.ok, true); assert.equal(r.total, 6); assert.equal(r.attempted, 4); assert.equal(r.saved, 4); assert.equal(r.skipped, 2); assert.equal(r.blocks.length, 4);
  // 内网 URL 不下载；坏图/网络错/保存失败计 failed；全失败 ok:false
  let fetched = 0;
  r = await prepareQqImageBlocks({ urls: ['http://127.0.0.1/x.png', 'https://example.com/bad.png', 'https://example.com/boom.png'], fetchImpl: async (u) => { fetched += 1; return fetchImpl(u); }, saveImage });
  assert.equal(r.ok, false); assert.equal(r.why, 'image-failed'); assert.equal(r.saved, 0); assert.equal(r.failed, 3); assert.equal(fetched, 2, '内网地址没发请求');
  r = await prepareQqImageBlocks({ urls: ['https://example.com/a.png'], fetchImpl, saveImage: async () => null });
  assert.deepEqual([r.ok, r.why, r.failed, r.blocks.length], [false, 'image-failed', 1, 0]);
  // 缺 fetch / 缺附件服务 / 空列表
  r = await prepareQqImageBlocks({ urls: ['https://example.com/a.png'], saveImage });
  assert.deepEqual([r.ok, r.why, r.saved], [false, 'no-fetch', 0]);
  r = await prepareQqImageBlocks({ urls: ['https://example.com/a.png'], fetchImpl });
  assert.deepEqual([r.ok, r.why, r.saved], [false, 'no-image-channel', 0]);
  r = await prepareQqImageBlocks({ urls: [], fetchImpl, saveImage });
  assert.equal(r.ok, true); assert.equal(r.total, 0); assert.equal(r.blocks.length, 0);
  // 坏入参不抛
  await assert.doesNotReject(() => prepareQqImageBlocks(null));
});
