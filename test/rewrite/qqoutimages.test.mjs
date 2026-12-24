// QQ 出站图片标记：独占一行的 [图片]media/... → OneBot image 段（base64://）；越界/缺失/过大只丢该行，正文照发。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { extractImageMarkerLines, readOutboundImage, prepareOutboundImages } from '../../src/qqoutimages.js';

const TMP = (t) => { const d = mkdtempSync(join(tmpdir(), 'perch-outimg-')); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };

test('extractImageMarkerLines：只拆像路径的独占行；非路径 [图片]token 留在正文；无标记原样', () => {
  const a = extractImageMarkerLines('给你看\n[图片]media/qq/comfy/a.png\n好看吗');
  assert.equal(a.text, '给你看\n好看吗');
  assert.deepEqual(a.markers, ['media/qq/comfy/a.png']);
  const b = extractImageMarkerLines('[图片]sk-secret-token');
  assert.equal(b.text, '[图片]sk-secret-token'); assert.deepEqual(b.markers, []);
  const raw = '没有标记的正文\n第二行';
  const c = extractImageMarkerLines(raw);
  assert.equal(c.text, raw); assert.deepEqual(c.markers, []);
  assert.deepEqual(extractImageMarkerLines(null), { text: '', markers: [] });
  // 旧版就支持的 [表情]<路径> 标记同样拆成图片段，非路径的留在正文
  const s1 = extractImageMarkerLines('挑一张给你。\n[表情]media/stickers/20261224/st_aaaaaaaaaaaaaaaa_inbound.gif\n发出去啦');
  assert.equal(s1.text, '挑一张给你。\n发出去啦');
  assert.deepEqual(s1.markers, ['media/stickers/20261224/st_aaaaaaaaaaaaaaaa_inbound.gif']);
  const s2 = extractImageMarkerLines('[表情]media/stickers/a.gif\n[图片]media/qq/b.png');
  assert.equal(s2.text, ''); assert.deepEqual(s2.markers, ['media/stickers/a.gif', 'media/qq/b.png']);
  const s3 = extractImageMarkerLines('[表情]sk-secret-token');
  assert.equal(s3.text, '[表情]sk-secret-token'); assert.deepEqual(s3.markers, []);
});

test('readOutboundImage：root/media 内文件读成 base64://；越界/不存在/太大/目录拒绝', (t) => {
  const root = TMP(t);
  mkdirSync(join(root, 'media', 'qq', 'comfy'), { recursive: true });
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
  writeFileSync(join(root, 'media', 'qq', 'comfy', 'a.png'), png);
  const ok = readOutboundImage(root, 'media/qq/comfy/a.png');
  assert.equal(ok.ok, true);
  assert.equal(ok.name, 'a.png');
  assert.equal(ok.bytes, png.length);
  assert.equal(ok.file, `base64://${png.toString('base64')}`);
  assert.equal(Buffer.from(ok.file.slice(9), 'base64').equals(png), true);
  assert.deepEqual([readOutboundImage(root, 'media/qq/comfy/missing.png').why], ['image-missing']);
  assert.deepEqual([readOutboundImage(root, '/etc/passwd').why], ['image-block']);
  assert.deepEqual([readOutboundImage(root, 'C:/Windows/win.ini').why], ['image-block']);
  assert.deepEqual([readOutboundImage(root, 'media/../outside.png').why], ['image-block']);
  assert.deepEqual([readOutboundImage(root, 'other/a.png').why], ['image-block']);
  assert.deepEqual([readOutboundImage(root, 'media/qq/comfy/a.png', { maxBytes: 2 }).why], ['image-too-large']);
  assert.deepEqual([readOutboundImage(root, 'media/qq/comfy').why], ['image-missing']);
  assert.deepEqual([readOutboundImage(null, 'media/qq/comfy/a.png').why], ['image-missing']);
  // 软链接逃逸（Windows 无权限时跳过）
  try {
    symlinkSync(join(root, 'outside.png'), join(root, 'media', 'qq', 'link.png'));
    assert.deepEqual([readOutboundImage(root, 'media/qq/link.png').why], ['image-missing']);
  } catch { /* 环境不允许建软链接 */ }
});

test('prepareOutboundImages：多图按序；缺一张只记 issue，其余图与正文照发', (t) => {
  const root = TMP(t);
  mkdirSync(join(root, 'media', 'qq'), { recursive: true });
  writeFileSync(join(root, 'media', 'qq', 'a.png'), Buffer.from([1, 2, 3]));
  writeFileSync(join(root, 'media', 'qq', 'b.png'), Buffer.from([4, 5]));
  const r = prepareOutboundImages('第一张\n[图片]media/qq/a.png\n[图片]media/qq/missing.png\n第二张 [图片]media/qq/b.png', { root });
  assert.equal(r.text, '第一张\n第二张 [图片]media/qq/b.png');
  assert.equal(r.images.length, 1); assert.equal(r.images[0].name, 'a.png');
  assert.deepEqual(r.issues.map((x) => x.why), ['image-missing']);
  const r2 = prepareOutboundImages('[图片]media/qq/a.png\n[图片]media/qq/b.png', { root });
  assert.equal(r2.text, ''); assert.deepEqual(r2.images.map((x) => x.name), ['a.png', 'b.png']); assert.equal(r2.issues.length, 0);
});

test('prepareOutboundImages：图片在工作台根也能找到；越界仍拒绝', (t) => {
  const base = TMP(t);
  const root = join(base, '.dsh-perch'), work = join(base, '.dsh-perch-workbench');
  mkdirSync(join(work, 'media', 'qq', 'comfy'), { recursive: true });
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 5, 6, 7]);
  writeFileSync(join(work, 'media', 'qq', 'comfy', 'w.png'), png);
  const r = prepareOutboundImages('给你看\n[图片]media/qq/comfy/w.png', { roots: [root, work] });
  assert.equal(r.text, '给你看'); assert.equal(r.images.length, 1); assert.equal(r.images[0].name, 'w.png');
  assert.equal(Buffer.from(r.images[0].file.slice(9), 'base64').equals(png), true);
  const bad = prepareOutboundImages('[图片]media/../outside.png', { roots: [root, work] });
  assert.equal(bad.images.length, 0); assert.deepEqual(bad.issues.map((x) => x.why), ['image-block']);
});

test('prepareOutboundImages：[表情] 指的是库内路径也能读出图片；越界仍拒绝', (t) => {
  const root = TMP(t);
  mkdirSync(join(root, 'media', 'stickers', '20261224'), { recursive: true });
  const gif = Buffer.from('GIF89a-ok');
  writeFileSync(join(root, 'media', 'stickers', '20261224', 'st_aaaaaaaaaaaaaaaa_inbound.gif'), gif);
  const r = prepareOutboundImages('挑一张给你。\n[表情]media/stickers/20261224/st_aaaaaaaaaaaaaaaa_inbound.gif\n发出去啦', { root });
  assert.equal(r.text, '挑一张给你。\n发出去啦');
  assert.equal(r.images.length, 1); assert.equal(r.images[0].name, 'st_aaaaaaaaaaaaaaaa_inbound.gif');
  assert.equal(Buffer.from(r.images[0].file.slice(9), 'base64').equals(gif), true);
  const bad = prepareOutboundImages('[表情]media/../outside.gif', { root });
  assert.equal(bad.images.length, 0); assert.deepEqual(bad.issues.map((x) => x.why), ['image-block']);
});
