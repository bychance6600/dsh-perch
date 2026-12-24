import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import * as S from '../../src/stickerstore.js';
const DAY = 86400000, T = Date.UTC(2026, 11, 16);
const buf = (n) => Buffer.from('img' + n);
const mk = (t) => { const d = fs.mkdtempSync(join(tmpdir(), 'sst-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const save = (root, n, over = {}) => S.saveSticker({ root, bytes: buf(n), mime: 'image/png', label: 'l' + n, channel: 'qq', scope: 'group:g0', now: T, ...over });

test('工具：ext/filename/mediaPath/isInsideMedia（含 .. 与软链逃逸）', (t) => {
  assert.equal(S.stickerExt('image/png'), 'png'); assert.equal(S.stickerExt('image/jpeg'), 'jpg'); assert.equal(S.stickerExt('a.JPG'), 'jpg'); assert.equal(S.stickerExt('x.gif'), 'gif'); assert.equal(S.stickerExt('a.webp'), 'webp'); assert.equal(S.stickerExt('x.bin'), 'bin'); assert.equal(S.stickerExt(null), 'bin');
  const id = 'st_0123456789abcdef';
  assert.equal(S.stickerFilename({ id, mime: 'image/png' }, 'q q!/'), `${id}_qq.png`); assert.equal(S.stickerFilename({ id, mime: 'image/png' }), `${id}_qq.png`);
  assert.equal(S.mediaPathFor('/r', { id, mime: 'image/png', addedAt: T, source: 'qq' }, 'png'), join('/r', 'media', 'stickers', '20261216', `${id}_qq.png`));
  assert.equal(S.stickerLibPath('/r'), join('/r', 'media', 'stickers', 'index.json'));
  const root = mk(t), other = mk(t);
  assert.equal(S.isInsideMedia(root, join(root, 'media', 'stickers', 'a.png')), true);
  assert.equal(S.isInsideMedia(root, join(root, 'media', '..', 'escape.txt')), false);
  assert.equal(S.isInsideMedia(root, join(other, 'a.png')), false);
  for (const b of [null, 7, '', {}]) assert.equal(S.isInsideMedia(b, join(root, 'media', 'a')), false);
  const fake = { realpathSync: (p) => (String(p).startsWith(join(root, 'media')) ? join(other, 'media') : fs.realpathSync(p)) };
  assert.equal(S.isInsideMedia(root, join(root, 'media', 'stickers', 'a.png'), fake), false);
});
test('saveSticker：写盘/索引/去重/坏输入/超限/坏 root/坏索引', (t) => {
  const root = mk(t);
  const r = save(root, 1, { caption: '哈哈' });
  assert.equal(r.ok, true); assert.equal(r.status, 'added');
  const fp = createHash('sha256').update(buf(1)).digest('hex'), id = 'st_' + fp.slice(0, 16);
  const rel = `media/stickers/20261216/${id}_qq.png`;
  assert.equal(r.sticker.id, id); assert.equal(r.sticker.fingerprint, fp); assert.equal(r.sticker.relPath, rel);
  assert.equal(r.sticker.caption, '哈哈'); assert.equal(r.sticker.visibility, 'group:g0'); assert.equal(r.sticker.label, 'l1');
  assert.deepEqual(fs.readFileSync(join(root, rel)), buf(1));
  const idx = JSON.parse(fs.readFileSync(S.stickerLibPath(root), 'utf8'));
  assert.equal(idx.version, 1); assert.equal(idx.stickers.length, 1); assert.equal(idx.stickers[0].relPath, rel);
  const lib = S.loadStickerLibrary({ root });
  assert.equal(lib.length, 1); assert.equal(lib[0].caption, '哈哈'); assert.equal(S.loadStickerLibrary({ root: mk(t) }).length, 0);
  const d = save(root, 1);
  assert.equal(d.status, 'deduped'); assert.equal(d.library.length, 1); assert.equal(fs.readdirSync(join(root, 'media', 'stickers', '20261216')).length, 1);
  const r2 = save(root, 2); assert.equal(r2.status, 'added'); assert.equal(r2.library.length, 2);
  for (const bytes of [null, new Uint8Array(0), Buffer.alloc(S.STICKER_BYTES_MAX + 1), 'str']) assert.equal(S.saveSticker({ root, bytes, mime: 'image/png', now: T }).ok, false);
  for (const badRoot of [null, '', 7, {}]) assert.equal(S.saveSticker({ root: badRoot, bytes: buf(9), mime: 'image/png', now: T }).ok, false);
  fs.writeFileSync(S.stickerLibPath(root), '{bad');
  assert.deepEqual(S.loadStickerLibrary({ root }), []);
  const r3 = save(root, 3); assert.equal(r3.ok, true); assert.equal(r3.library.length, 1);
});
test('上限 300 淘汰最旧并删文件；prune 30 天淘汰删文件、media 外文件不删', (t) => {
  const root = mk(t);
  let first;
  for (let i = 0; i < 300; i += 1) { const r = save(root, i, { now: T - (300 - i) * 1000 }); if (i === 0) first = r.sticker; }
  assert.equal(S.loadStickerLibrary({ root }).length, 300);
  const r = save(root, 300, { now: T });
  assert.equal(r.status, 'replaced'); assert.equal(r.library.length, 300); assert.equal(r.evicted.length, 1); assert.equal(r.evicted[0].id, first.id);
  assert.equal(fs.existsSync(join(root, first.relPath)), false); assert.equal(r.library.some((s) => s.id === first.id), false);
  const p = mk(t);
  const old = save(p, 1, { now: T - 31 * DAY }), old2 = save(p, 2, { now: T - 31 * DAY }), keep = save(p, 3, { now: T - 10 * DAY });
  const outside = join(p, 'outside.txt'); fs.writeFileSync(outside, 'x');
  const idxPath = S.stickerLibPath(p), idx = JSON.parse(fs.readFileSync(idxPath, 'utf8'));
  idx.stickers.find((s) => s.id === old2.sticker.id).relPath = 'outside.txt';
  fs.writeFileSync(idxPath, JSON.stringify(idx));
  const out = S.pruneStickerLibrary({ root: p, now: T });
  assert.equal(out.ok, true); assert.deepEqual(out.evicted.map((s) => s.id).sort(), [old.sticker.id, old2.sticker.id].sort());
  assert.equal(fs.existsSync(join(p, old.sticker.relPath)), false);
  assert.equal(fs.existsSync(join(p, old2.sticker.relPath)), true);
  assert.equal(fs.existsSync(outside), true);
  assert.equal(out.library.length, 1); assert.equal(out.library[0].id, keep.sticker.id); assert.deepEqual(S.loadStickerLibrary({ root: p }).map((s) => s.id), [keep.sticker.id]);
});
test('rebuildStickerLibrary：无索引扫目录建条目写回；有索引直接用；未知文件不删', (t) => {
  const root = mk(t);
  const r = save(root, 1, { now: T, label: '猫', scope: 'private:p1' });
  fs.unlinkSync(S.stickerLibPath(root));
  const unknown = join(root, 'media', 'stickers', '20261216', 'unknown.txt'); fs.writeFileSync(unknown, 'u');
  assert.equal(S.loadStickerLibrary({ root }).length, 0);
  const rb = S.rebuildStickerLibrary({ root });
  assert.equal(rb.ok, true); assert.equal(rb.library.length, 1);
  const s = rb.library[0];
  assert.equal(s.id, r.sticker.id); assert.equal(s.fingerprint, r.sticker.id.slice(3)); assert.equal(s.visibility, 'none'); assert.equal(s.channel, null); assert.equal(s.scope, null); assert.equal(s.mime, 'image/png'); assert.equal(s.label, null);
  assert.equal(s.addedAt, T); assert.equal(s.lastUsedAt, null); assert.equal(s.usedCount, 0); assert.equal(s.relPath, r.sticker.relPath);
  assert.equal(fs.existsSync(unknown), true); assert.equal(S.loadStickerLibrary({ root }).length, 1);
  assert.equal(S.rebuildStickerLibrary({ root: mk(t) }).library.length, 0);
  assert.equal(S.rebuildStickerLibrary({ root: null }).ok, false);
  const idx = JSON.parse(fs.readFileSync(S.stickerLibPath(root), 'utf8')); assert.equal(idx.stickers.length, 1);
});
test('越界写盘拒：media realpath 指外 / media 或 stickers 为 junction → outside-media 且不写不删', (t) => {
  const root = mk(t), other = mk(t), calls = [], wrap = (fn, n) => (...a) => { calls.push(n); return fn(...a); };
  const fake = { ...fs, realpathSync: wrap((p) => (String(p) === join(root, 'media') ? join(other, 'media') : fs.realpathSync(p)), 'realpath'), mkdirSync: wrap(fs.mkdirSync, 'mkdir'), writeFileSync: wrap(fs.writeFileSync, 'write'), renameSync: wrap(fs.renameSync, 'rename'), unlinkSync: wrap(fs.unlinkSync, 'unlink') };
  assert.deepEqual(S.pruneStickerLibrary({ root, now: T, fsImpl: fake }), { ok: false, why: 'outside-media' }); assert.equal(S.rebuildStickerLibrary({ root, fsImpl: fake }).why, 'outside-media');
  assert.equal(S.saveSticker({ root, bytes: buf(1), mime: 'image/png', scope: 'group:g0', now: T, fsImpl: fake }).why, 'outside-media'); assert.deepEqual(S.loadStickerLibrary({ root, fsImpl: fake }), []); assert.deepEqual(calls.filter((c) => c !== 'realpath'), []);
  for (const where of ['media', 'stickers']) {
    const base = mk(t), r = join(base, 'root'), ext = join(base, 'outside'); fs.mkdirSync(where === 'media' ? r : join(r, 'media'), { recursive: true }); fs.mkdirSync(ext);
    try { fs.symlinkSync(ext, where === 'media' ? join(r, 'media') : join(r, 'media', 'stickers'), 'junction'); } catch { continue; }
    assert.equal(S.pruneStickerLibrary({ root: r, now: T }).why, 'outside-media'); assert.equal(S.rebuildStickerLibrary({ root: r }).why, 'outside-media'); assert.equal(S.saveSticker({ root: r, bytes: buf(1), mime: 'image/png', scope: 'public', now: T }).why, 'outside-media');
    assert.equal(S.loadStickerLibrary({ root: r }).length, 0); assert.deepEqual(fs.readdirSync(ext), []);
  }
});

test('rebuildStickerLibrary：空索引不再自锁；旧版无 st_ 前缀文件也能重建并可用，未知文件忽略', (t) => {
  const root = mk(t);
  const day = join(root, 'media', 'stickers', '20261216');
  fs.mkdirSync(day, { recursive: true });
  fs.writeFileSync(join(day, '86bc088c5b44fcb7_qq.gif'), 'GIF89a');
  fs.writeFileSync(join(day, 'unknown.txt'), 'u');
  fs.writeFileSync(S.stickerLibPath(root), JSON.stringify({ version: 1, stickers: [] }));
  const rb = S.rebuildStickerLibrary({ root });
  assert.equal(rb.ok, true);
  assert.equal(rb.library.length, 1);
  const s = rb.library[0];
  assert.equal(s.id, 'st_86bc088c5b44fcb7');
  assert.equal(s.fingerprint, '86bc088c5b44fcb7');
  assert.equal(s.channel, 'qq');
  assert.equal(s.mime, 'image/gif');
  assert.equal(s.scope, 'public');
  assert.equal(s.visibility, 'public');
  assert.equal(s.relPath, 'media/stickers/20261216/86bc088c5b44fcb7_qq.gif');
  assert.equal(S.loadStickerLibrary({ root }).length, 1, '空索引已被重建写回');
  assert.equal(S.isInsideMedia(root, join(root, s.relPath)), true);
});
