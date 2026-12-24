import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as S from '../../src/stickers.js';

const T = Date.UTC(2026, 11, 16);
const DAY = 86400000;
const mk = (fp, now = T, extra = {}) => S.normalizeSticker({ fingerprint: fp, scope: 'owner', ...extra }, now).sticker;
const rev = (t = {}) => { const r = Proxy.revocable(t, {}); r.revoke(); return r.proxy; };
function deepF(v) { if (v && typeof v === 'object') { for (const k of Object.keys(v)) deepF(v[k]); Object.freeze(v); } return v; }
const bads = [null, undefined, 7, 'x', {}, rev()];

test('常量：300/30/200 与枚举冻结', () => {
  assert.equal(S.STICKER_LIBRARY_LIMIT, 300);
  assert.equal(S.STICKER_IDLE_DAYS, 30);
  assert.equal(S.STICKER_CAPTION_MAX, 200);
  assert.deepEqual([...S.STICKER_VISIBILITY_KINDS], ['public', 'owner', 'person', 'group', 'none']);
  assert.deepEqual([...S.STICKER_DEGRADE], ['sticker', 'image', 'unsupported']);
  assert.equal(Object.isFrozen(S.STICKER_VISIBILITY_KINDS), true);
  assert.equal(Object.isFrozen(S.STICKER_DEGRADE), true);
});
test('静态：零依赖、不读时钟/随机、不碰 fs/网络', () => {
  const src = readFileSync(new URL('../../src/stickers.js', import.meta.url), 'utf8');
  assert.equal(/^\s*import\s/m.test(src), false);
  assert.equal(/(?:require\(|node:fs|readFile|writeFile|Date\.now|new Date|Math\.random|fetch\(|https?:)/.test(src), false);
});
test('visibilityForScope / stickerKey', () => {
  assert.equal(S.visibilityForScope('public'), 'public');
  assert.equal(S.visibilityForScope('owner'), 'owner');
  assert.equal(S.visibilityForScope('private:10001'), 'person:10001');
  assert.equal(S.visibilityForScope('group:42'), 'group:42');
  for (const b of ['', 'g:1', 'private:', 'private:  ', 'other:1', null, undefined, 7, {}, rev()]) assert.equal(S.visibilityForScope(b), 'none');
  assert.equal(S.stickerKey('abcdef0123456789abcdef'), 'st_abcdef0123456789');
  assert.equal(S.stickerKey('sha-256:AA-bb_cc/dd-ee_ff-gg_hh'), 'st_sha256AAbbccddee');
  for (const b of ['', '---', null, 7, rev()]) assert.equal(S.stickerKey(b), null);
});
test('normalizeSticker：fingerprint 必填、scope 推 visibility、字段形状、坏输入', () => {
  const input = { fingerprint: 'a'.repeat(64), channel: 'qq', scope: 'private:10001', mime: 'image/png', label: '猫', extra: 1 };
  const before = JSON.stringify(input);
  const r = S.normalizeSticker(input, T);
  assert.equal(r.ok, true);
  assert.deepEqual(r.sticker, {
    id: 'st_' + 'a'.repeat(16), fingerprint: 'a'.repeat(64), channel: 'qq', scope: 'private:10001',
    visibility: 'person:10001', mime: 'image/png', label: '猫', caption: '', addedAt: T, lastUsedAt: null, usedCount: 0,
  });
  assert.equal(JSON.stringify(input), before);
  assert.equal(S.normalizeSticker({ fingerprint: 'abc', scope: 'owner' }).sticker.visibility, 'owner');
  assert.equal(S.normalizeSticker({ fingerprint: 'abc', scope: 'public' }).sticker.visibility, 'public');
  assert.deepEqual(S.normalizeSticker({ fingerprint: 'abc' }, T), { ok: false, why: 'bad-input', sticker: null });
  assert.equal(S.normalizeSticker({ fingerprint: 'abc', scope: 'owner' }).sticker.addedAt, 0);
  assert.equal(S.normalizeSticker({ fingerprint: 'abc', scope: 'owner' }, new Date(T)).sticker.addedAt, T);
  assert.equal(S.normalizeSticker({ fingerprint: 'abc', scope: 'group:42' }, NaN).sticker.visibility, 'group:42');
  for (const bad of [{}, { fingerprint: '' }, { fingerprint: '   ' }, { fingerprint: '---' }, { fingerprint: 7 }, { fingerprint: null }, { fingerprint: 'abc' }, { fingerprint: 'abc', scope: 'weird' }, { fingerprint: 'abc', scope: 'private:  ' }, null, 'x', 7, [], rev(), { get fingerprint() { throw new Error('x'); } }]) {
    assert.deepEqual(S.normalizeSticker(bad, T), { ok: false, why: 'bad-input', sticker: null });
  }
});
test('collectSticker：新增 added、同 fingerprint deduped 不新建、坏入参', () => {
  const lib0 = [];
  const r1 = S.collectSticker(lib0, { fingerprint: 'f1', scope: 'owner', channel: 'qq' }, T);
  assert.equal(r1.ok, true); assert.equal(r1.status, 'added'); assert.deepEqual(r1.evicted, []);
  assert.equal(r1.library.length, 1); assert.equal(lib0.length, 0);
  assert.equal(r1.sticker.id, S.stickerKey('f1'));
  const r2 = S.collectSticker(r1.library, { fingerprint: 'f1', scope: 'owner', channel: 'qq', label: '别的' }, T + 1);
  assert.equal(r2.status, 'deduped'); assert.equal(r2.library.length, 1);
  assert.equal(r2.sticker, r1.sticker); assert.equal(r2.evicted, undefined);
  assert.equal(r1.library[0].addedAt, T); assert.equal(r1.library[0].label, null);
  const r3 = S.collectSticker([mk('x1'), mk('f1'), mk('x2')], { fingerprint: 'f1', scope: 'owner' }, T);
  assert.equal(r3.status, 'deduped'); assert.equal(r3.library.length, 3); assert.equal(r3.library[2].fingerprint, 'x2');
  const keep = [mk('k')]; assert.equal(S.collectSticker(keep, { fingerprint: 'n', scope: 'owner' }, NaN).why, 'bad-input'); assert.equal(keep.length, 1); assert.equal(keep[0].fingerprint, 'k');
  for (const b of [Infinity, -Infinity, undefined, null, 'x', new Date(NaN)]) assert.deepEqual(S.collectSticker([], { fingerprint: 'n', scope: 'owner' }, b), { ok: false, why: 'bad-input' });
  assert.deepEqual(S.collectSticker(null, { fingerprint: 'f1' }, T), { ok: false, why: 'bad-input' });
  assert.deepEqual(S.collectSticker([], { fingerprint: '' }, T), { ok: false, why: 'bad-input' });
});
test('上限 300：第 301 张淘汰最久未动，并列保序靠前', () => {
  let lib = [];
  for (let i = 0; i < 300; i += 1) lib = S.collectSticker(lib, { fingerprint: 'f' + i, scope: 'owner' }, T - (300 - i) * 1000).library;
  const r = S.collectSticker(lib, { fingerprint: 'f300', scope: 'owner' }, T);
  assert.equal(r.ok, true); assert.equal(r.status, 'replaced'); assert.equal(r.library.length, 300);
  assert.equal(r.evicted.length, 1); assert.equal(r.evicted[0].fingerprint, 'f0');
  assert.equal(r.library.some((s) => s.fingerprint === 'f0'), false);
  assert.equal(r.library.some((s) => s.fingerprint === 'f300'), true);
  assert.equal(lib.length, 300);
  const many = [mk('a', T), mk('b', T)];
  for (let i = 0; i < 299; i += 1) many.push(mk('n' + i, T + 1000 + i));
  const ev = S.evictStickers(many, T);
  assert.equal(ev.evicted.length, 1); assert.equal(ev.evicted[0].fingerprint, 'a');
  assert.equal(ev.library.length, 300); assert.equal(ev.library.some((s) => s.fingerprint === 'b'), true);
  const dirty = [...lib, null, 7]; const rn = S.collectSticker(dirty, { fingerprint: 'f301', scope: 'owner' }, T);
  assert.equal(rn.ok, true); assert.equal(rn.library.length, 300); assert.equal(rn.library.every((s) => s !== null && typeof s === 'object'), true);
});
test('30 天未动淘汰；useSticker 触碰后不被淘汰且 usedCount+1；not-found', () => {
  const old = mk('old', T - 40 * DAY), used = mk('used', T - 40 * DAY), fresh = mk('fresh', T);
  used.lastUsedAt = T - 10 * DAY;
  const lib = [old, used, fresh];
  const snapshot = JSON.stringify(lib);
  const r = S.evictStickers(lib, T);
  assert.deepEqual(r.evicted.map((s) => s.fingerprint), ['old']);
  assert.deepEqual(r.library.map((s) => s.fingerprint), ['used', 'fresh']);
  assert.equal(JSON.stringify(lib), snapshot);
  assert.equal(r.library[0], used);
  assert.equal(S.evictStickers([mk('edge', T - 30 * DAY)], T).library.length, 0);
  assert.equal(S.evictStickers([mk('edge', T - 30 * DAY + 1)], T).library.length, 1);
  assert.equal(S.evictStickers([mk('old2', 1)], 0).library.length, 1);
  assert.equal(S.evictStickers([old], undefined).library.length, 1);
  assert.equal(S.evictStickers([old], NaN).library.length, 1); assert.equal(S.evictStickers([old], new Date(NaN)).library.length, 1);
  const c = S.collectSticker([old], { fingerprint: 'new3', scope: 'owner' }, T);
  assert.equal(c.status, 'replaced'); assert.equal(c.evicted[0].fingerprint, 'old');
  const u1 = S.useSticker(lib, old.id, T - 5 * DAY);
  assert.equal(u1.ok, true); assert.equal(u1.sticker.lastUsedAt, T - 5 * DAY); assert.equal(u1.sticker.usedCount, 1);
  assert.equal(lib[0].lastUsedAt, null); assert.equal(lib[0].usedCount, 0);
  assert.equal(u1.library[0], u1.sticker);
  assert.equal(S.evictStickers(u1.library, T).library.some((s) => s.id === old.id), true);
  const u2 = S.useSticker(u1.library, old.id, new Date(T));
  assert.equal(u2.sticker.usedCount, 2); assert.equal(u2.sticker.lastUsedAt, T);
  assert.deepEqual(S.useSticker(u1.library, 'st_missing', T), { ok: false, why: 'not-found' });
  assert.deepEqual(S.useSticker(null, old.id, T), { ok: false, why: 'bad-input' });
  assert.deepEqual(S.useSticker(lib, 7, T), { ok: false, why: 'bad-input' });
  assert.deepEqual(S.useSticker(lib, old.id, NaN), { ok: false, why: 'bad-input' }); assert.equal(lib[0].usedCount, 0);
});
test('captionSticker：≤200 码点、超长 too-long、空串清除、not-found、不改入参', () => {
  const s = mk('c1');
  const lib = [s];
  const set = S.captionSticker(lib, s.id, '猫猫笑');
  assert.equal(set.ok, true); assert.equal(set.library[0].caption, '猫猫笑'); assert.equal(s.caption, '');
  assert.equal(S.captionSticker(set.library, s.id, '😀'.repeat(200)).ok, true);
  assert.deepEqual(S.captionSticker(set.library, s.id, '😀'.repeat(201)), { ok: false, why: 'too-long' });
  const cleared = S.captionSticker(set.library, s.id, '');
  assert.equal(cleared.ok, true); assert.equal(cleared.library[0].caption, '');
  assert.deepEqual(S.captionSticker(lib, 'nope', 'x'), { ok: false, why: 'not-found' });
  assert.deepEqual(S.captionSticker(lib, s.id, 7), { ok: false, why: 'bad-input' });
  assert.deepEqual(S.captionSticker(null, s.id, 'x'), { ok: false, why: 'bad-input' });
});
test('可见范围：private→person 仅同私聊、group 仅同群、owner 全场；坏输入 false', () => {
  const priv = mk('p', T, { scope: 'private:10001' });
  const grp = mk('g', T, { scope: 'group:42' });
  const own = mk('o', T);
  assert.equal(priv.visibility, 'person:10001'); assert.equal(grp.visibility, 'group:42'); assert.equal(own.visibility, 'owner');
  assert.equal(S.stickerUsable(priv, 'private:10001'), true);
  for (const t of ['group:42', 'private:10002', 'owner', '', null]) assert.equal(S.stickerUsable(priv, t), false);
  assert.equal(S.stickerUsable(grp, 'group:42'), true);
  for (const t of ['group:43', 'private:42', 'owner']) assert.equal(S.stickerUsable(grp, t), false);
  for (const t of ['group:42', 'private:10001', 'private:2', 'group:9']) assert.equal(S.stickerUsable(own, t), true);
  for (const bad of [null, {}, { visibility: 'person:' }, { visibility: 'nope' }, rev()]) assert.equal(S.stickerUsable(bad, 'group:1'), false);
  assert.equal(S.stickerUsable(own, null), false);
  assert.deepEqual(S.stickerSource(priv), { scope: 'private:10001', channel: null, visibility: 'person:10001' });
  assert.equal(S.stickerSource(null), null);
});
test('pickSticker：只挑 usable、挑不到 null、query 不分大小写、最旧优先并列保序、path', () => {
  const a = { ...mk('a', T, { scope: 'private:1', label: 'Happy Cat' }), caption: '猫猫' };
  const b = { ...mk('b', T, { scope: 'group:42', label: 'CAT' }), caption: '睡觉' };
  const c = { ...mk('c', T, { scope: 'group:43' }), caption: 'happy' };
  const d = { ...mk('d', T), caption: 'HI', label: 'dog' };
  const lib = [a, b, c, d];
  assert.deepEqual(S.pickSticker(lib, { targetScope: 'group:42' }), { ok: true, sticker: { id: b.id, caption: '睡觉', visibility: 'group:42' } });
  const used = S.useSticker(lib, b.id, T + 5).library;
  assert.equal(S.pickSticker(used, { targetScope: 'group:42' }).sticker.id, d.id);
  assert.deepEqual(S.pickSticker([a], { targetScope: 'group:42' }), { ok: true, sticker: null });
  const lib2 = [{ ...a, lastUsedAt: T - 3 }, { ...d, caption: 'Happy', label: 'x', lastUsedAt: T - 2 }];
  assert.equal(S.pickSticker(lib2, { targetScope: 'private:1' }).sticker.id, a.id);
  assert.equal(S.pickSticker(lib2, { targetScope: 'private:1', query: 'CAT' }).sticker.id, a.id);
  assert.equal(S.pickSticker([d], { targetScope: 'group:1', query: 'hi' }).sticker.id, d.id);
  assert.equal(S.pickSticker([d], { targetScope: 'group:1', query: 'cat' }).sticker, null);
  const t1 = { ...a, lastUsedAt: T - 1 }, t2 = { ...a, id: 'st_second', lastUsedAt: T - 1 };
  assert.equal(S.pickSticker([t1, t2], { targetScope: 'private:1' }).sticker.id, t1.id);
  const withPath = { ...d, path: 'media/stickers/x.png' };
  assert.equal(S.pickSticker([withPath], { targetScope: 'group:1' }).sticker.path, 'media/stickers/x.png');
  assert.equal('path' in S.pickSticker([d], { targetScope: 'group:1' }).sticker, false);
  for (const args of [[null, { targetScope: 'g:1' }], [[], null], [[], {}], [lib, { targetScope: 'g:1', query: 7 }], [[d], { targetScope: 'g:1', query: {} }]]) {
    assert.deepEqual(S.pickSticker(...args, T), { ok: false, why: 'bad-input' });
  }
});
test('stickerUseVerdict：新旧能力形态、三态、sticker 缺失不影响、坏入参', () => {
  assert.equal(S.stickerUseVerdict(null, { send: ['sticker', 'image'] }), 'sticker');
  assert.equal(S.stickerUseVerdict(null, { send: ['sticker'] }), 'sticker');
  assert.equal(S.stickerUseVerdict(null, { send: ['image'] }), 'image');
  for (const c of [{ send: [] }, { send: ['text'] }, {}, null, { sticker: false, image: false }, 'x', 7, rev()]) assert.equal(S.stickerUseVerdict(null, c), 'unsupported');
  assert.equal(S.stickerUseVerdict(null, { sticker: true }), 'sticker');
  assert.equal(S.stickerUseVerdict(null, { sticker: false, image: true }), 'image');
  assert.equal(S.stickerUseVerdict(mk('v'), { send: ['image'] }), 'image');
  assert.equal(S.stickerUseVerdict(null, { send: ['image'], sticker: true }), 'image', '给了 send 数组就以数组为准，sticker:true 不把 image-only 渠道当成原生表情');
});
test('永不抛、不改入参、坏 library/坏条目跳过', () => {
  const frozen = deepF([mk('x'), null, 7, { id: 'bad' }]);
  const snap = JSON.stringify(frozen);
  const lib = [...frozen, rev()];
  assert.equal(S.evictStickers(lib, T).library.length, 2);
  assert.equal(S.collectSticker(lib, { fingerprint: 'y', scope: 'owner' }, T).library.length, 3);
  assert.equal(S.useSticker(lib, 'bad', T).sticker.id, 'bad');
  assert.equal(S.captionSticker(lib, frozen[0].id, 'x').ok, true);
  assert.equal(JSON.stringify(frozen), snap);
  for (const b of bads) {
    assert.equal(S.visibilityForScope(b), 'none');
    assert.equal(S.stickerUsable(b, 'group:1'), false);
    assert.equal(S.normalizeSticker(b, T).ok, false);
    assert.equal(S.collectSticker(b, { fingerprint: 'z' }, T).ok, false);
    assert.equal(S.useSticker(b, 'id', T).ok, false);
    assert.equal(S.captionSticker(b, 'id', 'x').ok, false);
    assert.equal(S.pickSticker(b, { targetScope: 'group:1' }, T).ok, false);
    assert.equal(S.stickerUseVerdict(b, b), 'unsupported');
    assert.deepEqual(S.evictStickers(b, T), { library: [], evicted: [] });
  }
  for (const b of [null, undefined, 7, 'x', [], rev()]) assert.equal(S.stickerSource(b), null);
});
