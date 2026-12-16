import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
import * as S from '../../src/stickers.js'; import * as ST from '../../src/stickerstore.js'; import * as M from '../../src/toolsay.js';
import { readEvents } from '../../src/snapshot.js';
const T = Date.UTC(2026, 11, 16), NOW = '2026-12-16T10:00:00Z';
const mk = (fp, scope, extra = {}) => S.normalizeSticker({ fingerprint: fp, scope, ...extra }, T).sticker;
const rev = (o) => { const r = Proxy.revocable(o, {}); r.revoke(); return r.proxy; };
const tmp = (t) => { const d = fs.mkdtempSync(join(tmpdir(), 'h17-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
test('H17 枚举与 scope→visibility 映射', () => {
  assert.deepEqual([...S.STICKER_VISIBILITY_KINDS], ['public', 'owner', 'person', 'group', 'none']); assert.equal(Object.isFrozen(S.STICKER_VISIBILITY_KINDS), true);
  assert.equal(S.visibilityForScope('public'), 'public'); assert.equal(S.visibilityForScope('owner'), 'owner');
  assert.equal(S.visibilityForScope('private:p1'), 'person:p1'); assert.equal(S.visibilityForScope('group:g1'), 'group:g1');
  for (const b of [undefined, null, '', 'weird', 7, 'private:', 'private:  ', 'group: ', 'other:1', {}, rev({}), ' private:p1', 'public ']) assert.equal(S.visibilityForScope(b), 'none');
  assert.deepEqual(S.stickerSource({ scope: null }), { scope: null, channel: null, visibility: 'none' });
});
test('H17 normalizeSticker / collectSticker：scope 必填合法，缺/坏 bad-input 不入库', () => {
  for (const scope of [undefined, null, '', 'weird', 7, 'private:', 'group:  ']) {
    assert.deepEqual(S.normalizeSticker({ fingerprint: 'abc', scope }, T), { ok: false, why: 'bad-input', sticker: null });
    assert.deepEqual(S.collectSticker([], { fingerprint: 'abc', scope }, T), { ok: false, why: 'bad-input' });
  }
  for (const [scope, vis] of [['public', 'public'], ['owner', 'owner'], ['private:p1', 'person:p1'], ['group:g1', 'group:g1']]) {
    const r = S.normalizeSticker({ fingerprint: 'abc', scope }, T); assert.equal(r.ok, true); assert.equal(r.sticker.visibility, vis);
  }
  const lib = [], added = S.collectSticker(lib, { fingerprint: 'abc', scope: 'public' }, T);
  assert.equal(added.ok, true); assert.equal(lib.length, 0); assert.equal(added.library[0].visibility, 'public');
  assert.deepEqual(S.collectSticker([], { fingerprint: 'abc' }, T), { ok: false, why: 'bad-input' });
});
test('H17 stickerUsable / pickSticker：public|owner 全场合法目标、person/group 精确、none 不可用', () => {
  const pub = mk('p', 'public'), own = mk('o', 'owner'), per = mk('u', 'private:p1'), grp = mk('g', 'group:g1'), none = { ...mk('n', 'public'), scope: null, visibility: 'none' };
  for (const t of ['owner', 'private:owner', 'private:p1', 'group:g1']) { assert.equal(S.stickerUsable(pub, t), true); assert.equal(S.stickerUsable(own, t), true); assert.equal(S.stickerUsable(none, t), false); }
  assert.equal(S.stickerUsable(per, 'private:p1'), true); for (const t of ['owner', 'private:owner', 'group:g1']) assert.equal(S.stickerUsable(per, t), false);
  assert.equal(S.stickerUsable(grp, 'group:g1'), true); for (const t of ['owner', 'private:g1', 'group:g2']) assert.equal(S.stickerUsable(grp, t), false);
  for (const t of ['', null, undefined, 'public', 'g:1', 'private:', 'private:  ', 7]) assert.equal(S.stickerUsable(pub, t), false);
  for (const v of ['weird', 'none', 'person:', undefined]) assert.equal(S.stickerUsable({ visibility: v }, 'group:g1'), false);
  assert.equal(S.stickerUsable({ scope: null, visibility: 'owner' }, 'group:g1'), false);
  assert.equal(S.stickerUsable({ scope: 'public', visibility: 'none' }, 'group:g1'), true);
  assert.equal(S.stickerUsable({ scope: 'private:p1', visibility: 'owner' }, 'group:g1'), false);
  assert.equal(S.stickerUsable({ scope: 'private:p1', visibility: 'owner' }, 'private:p1'), true);
  assert.equal(S.pickSticker([{ id: 'st_forged', scope: null, visibility: 'owner', caption: '' }], { targetScope: 'group:g1' }).sticker, null);
  assert.deepEqual(S.pickSticker([{ id: 'st_forged2', scope: 'public', visibility: 'none', caption: '' }], { targetScope: 'group:g1' }), { ok: true, sticker: { id: 'st_forged2', caption: '', visibility: 'public' } });
  const lib = [none, per, grp, pub, own].map((s, i) => ({ ...s, lastUsedAt: i }));
  assert.equal(S.pickSticker(lib, { targetScope: 'group:g1' }).sticker.id, grp.id);
  assert.equal(S.pickSticker(lib, { targetScope: 'private:p1' }).sticker.id, per.id);
  assert.equal(S.pickSticker(lib, { targetScope: 'owner' }).sticker.id, pub.id);
  assert.deepEqual(S.pickSticker([none], { targetScope: 'group:g1' }), { ok: true, sticker: null });
});
test('H17 stickerstore：缺/坏 scope bad-input 不写文件不建索引；合法 scope 正常；rebuild 未知 scope → none', (t) => {
  const root = tmp(t), bytes = Buffer.from('img-h17');
  for (const scope of [undefined, '', 'weird', 'private:  ']) {
    assert.deepEqual(ST.saveSticker({ root, bytes, mime: 'image/png', scope, now: T }), { ok: false, why: 'bad-input' });
    assert.equal(fs.existsSync(join(root, 'media')), false);
  }
  const ok = ST.saveSticker({ root, bytes, mime: 'image/png', scope: 'public', now: T });
  assert.equal(ok.ok, true); assert.equal(ok.sticker.visibility, 'public');
  assert.deepEqual(ST.saveSticker({ root, bytes, mime: 'image/png', now: T }), { ok: false, why: 'bad-input' });
  const own = ST.saveSticker({ root, bytes: Buffer.from('img-h17-2'), mime: 'image/png', scope: 'owner', now: T });
  assert.equal(own.ok, true); assert.equal(own.sticker.visibility, 'owner');
  fs.unlinkSync(ST.stickerLibPath(root));
  const rb = ST.rebuildStickerLibrary({ root });
  assert.equal(rb.ok, true); assert.equal(rb.library.length, 2);
  for (const s of rb.library) { assert.equal(s.visibility, 'none'); for (const tg of ['owner', 'private:owner', 'group:g1']) assert.equal(S.stickerUsable(s, tg), false); }
});
function tsay(t, over = {}) {
  const dir = tmp(t), file = join(dir, 'ev.jsonl'), indexFile = join(dir, 'idem.jsonl');
  const deps = { file, indexFile, toolUseId: 'tu1', now: () => new Date(NOW), send: async () => ({ ok: true, confirmed: true }), speech: { sentThisRound: 0, sinceLastContactMin: 999, hour: 10 }, channelCaps: { sticker: true }, activeConversation: { audience: { kind: 'group', id: 'g0' } }, ...over };
  return { file, deps, events: () => readEvents(file), idx: () => M.readIdemIndex(indexFile) };
}
test('H17 toolsay 库模式：none/无 visibility 表情 denied、available/pick 跳过', async (t) => {
  const lib = [
    { id: 'st_a0000000000000aa', fingerprint: 'a', label: '无源', visibility: 'none' },
    { id: 'st_b0000000000000bb', fingerprint: 'b', label: '公共', scope: 'public', visibility: 'public' },
    { id: 'st_c0000000000000cc', fingerprint: 'c', label: '老图' },
    { id: 'st_d0000000000000dd', fingerprint: 'd', label: '群图', scope: 'group:g0', visibility: 'group:g0' },
  ];
  const h = tsay(t, { stickerLibrary: lib });
  assert.deepEqual(await M.perchSticker({ name: '无源' }, h.deps), { ok: false, why: 'denied', message: '这张表情现在用不了' });
  assert.deepEqual(await M.perchSticker({ name: '老图' }, h.deps), { ok: false, why: 'denied', message: '这张表情现在用不了' });
  assert.equal(h.events().length, 0); assert.equal(h.idx().length, 0);
  const u = await M.perchSticker({ name: '没有' }, h.deps);
  assert.equal(u.why, 'unknown-sticker'); assert.deepEqual([...u.available].sort(), ['公共', '群图'].sort());
  const ok = tsay(t, { stickerLibrary: lib });
  assert.deepEqual(await M.perchSticker({}, ok.deps), { ok: true }); assert.equal(ok.events()[0].body, 'st_b0000000000000bb');
  const gap = tsay(t, { stickerLibrary: lib.map((s) => (s.visibility === 'public' || s.visibility === 'group:g0' ? { ...s, scope: null, visibility: 'none' } : s)) });
  assert.deepEqual(await M.perchSticker({}, gap.deps), { ok: false, why: 'no-sticker', message: '现在没有能发的表情' }); assert.equal(gap.events().length, 0);
});
