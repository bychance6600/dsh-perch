import test from 'node:test';
import assert from 'node:assert/strict';
import * as wg from '../../src/writeguard.js';
import {
  TRUST_LEVELS, ZONES, SOURCE_TRUST, trustOf, writeVerdict, makeMemoryEntry,
  grantProxy, isProxyActive, modeFor, proxyAllows,
} from '../../src/writeguard.js';

const NOW = 1000;
const EXP = 2000;
const req = (over = {}) => ({ grantedBy: 'owner', explicit: true, scopes: ['web', 'files'], purpose: '帮做事', expiresAt: EXP, ...over });
const goodGrant = () => grantProxy(req(), { now: NOW }).grant;

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}
function revokedProxy(target = {}) { const { proxy, revoke } = Proxy.revocable(target, {}); revoke(); return proxy; }
function boom(obj, keys) {
  for (const k of keys) Object.defineProperty(obj, k, { get: () => { throw new Error('boom'); }, configurable: true });
  return obj;
}

test('导出面与冻结常量：信任级、分区、来源映射齐全且冻结', () => {
  assert.deepEqual(Object.keys(wg).sort(), ['SOURCE_TRUST', 'TRUST_LEVELS', 'ZONES', 'grantProxy', 'isProxyActive', 'makeMemoryEntry', 'modeFor', 'proxyAllows', 'trustOf', 'writeVerdict']);
  assert.deepEqual(TRUST_LEVELS, ['owner', 'self', 'trusted', 'untrusted']);
  assert.deepEqual(ZONES, ['personality', 'rules', 'memory', 'session']);
  assert.equal(Object.isFrozen(TRUST_LEVELS) && Object.isFrozen(ZONES) && Object.isFrozen(SOURCE_TRUST), true);
  assert.deepEqual(SOURCE_TRUST, { owner: 'owner', self: 'self', system: 'trusted', trusted: 'trusted', comment: 'untrusted', danmaku: 'untrusted', stranger: 'untrusted', plugin: 'untrusted', guest: 'untrusted' });
  assert.throws(() => { TRUST_LEVELS.push('x'); }, TypeError);
  assert.throws(() => { SOURCE_TRUST.owner = 'untrusted'; }, TypeError);
});

test('trustOf：已知定级；未知/缺失/非串/原型键 → untrusted', () => {
  assert.equal(trustOf('owner'), 'owner');
  assert.equal(trustOf('self'), 'self');
  assert.equal(trustOf('system'), 'trusted');
  assert.equal(trustOf('trusted'), 'trusted');
  for (const s of ['comment', 'danmaku', 'stranger', 'plugin', 'guest', 'unknown-source', '', ' owner', 'OWNER', 'toString', 'constructor', '__proto__']) assert.equal(trustOf(s), 'untrusted', s);
  for (const bad of [null, undefined, 0, 7, true, {}, [], Symbol('owner'), () => 'owner', revokedProxy()]) assert.equal(trustOf(bad), 'untrusted');
});

test('writeVerdict：分区矩阵', () => {
  const v = writeVerdict;
  assert.deepEqual(v('comment', 'memory'), { ok: false, reason: 'untrusted-no-write' });
  assert.deepEqual(v('unknown', 'memory'), { ok: false, reason: 'untrusted-no-write' });
  assert.deepEqual(v(null, 'memory'), { ok: false, reason: 'untrusted-no-write' });
  assert.deepEqual(v('comment', 'session'), { ok: true, reason: null });
  assert.deepEqual(v('unknown', 'session'), { ok: true, reason: null });
  assert.deepEqual(v('comment', 'personality'), { ok: false, reason: 'personality-needs-owner-explicit' });
  assert.deepEqual(v('comment', 'personality', { explicitOwner: true }), { ok: false, reason: 'personality-needs-owner-explicit' });
  assert.deepEqual(v('self', 'personality', { explicitOwner: true }), { ok: false, reason: 'personality-needs-owner-explicit' });
  assert.deepEqual(v('owner', 'personality'), { ok: false, reason: 'personality-needs-owner-explicit' });
  assert.deepEqual(v('owner', 'personality', { explicitOwner: 'true' }), { ok: false, reason: 'personality-needs-owner-explicit' });
  assert.deepEqual(v('owner', 'personality', { explicitOwner: true }), { ok: true, reason: null });
  assert.deepEqual(v('owner', 'rules'), { ok: false, reason: 'rules-readonly' });
  assert.deepEqual(v('owner', 'nope'), { ok: false, reason: 'unknown-zone' });
  assert.deepEqual(v('owner', null), { ok: false, reason: 'unknown-zone' });
  for (const s of ['owner', 'self', 'system', 'trusted']) assert.deepEqual(v(s, 'memory'), { ok: true, reason: null }, s);
  for (const s of ['comment', 'danmaku', 'stranger', 'plugin', 'guest', undefined]) assert.equal(v(s, 'memory').reason, 'untrusted-no-write', String(s));
  const out = v('owner', 'memory');
  assert.deepEqual(Object.keys(out).sort(), ['ok', 'reason']);
  assert.equal('score' in out, false);
});

test('writeVerdict：坏 options/getter 抛错/撤销 Proxy/深冻结不抛且不改入参、两次一致', () => {
  const opts = { explicitOwner: true };
  deepFreeze(opts);
  assert.equal(writeVerdict('owner', 'personality', opts).ok, true);
  assert.deepEqual(writeVerdict('owner', 'personality', opts), writeVerdict('owner', 'personality', { explicitOwner: true }));
  assert.deepEqual(writeVerdict('owner', 'personality', { get explicitOwner() { throw new Error('boom'); } }), { ok: false, reason: 'personality-needs-owner-explicit' });
  assert.deepEqual(writeVerdict('owner', 'personality', revokedProxy({ explicitOwner: true })), { ok: false, reason: 'personality-needs-owner-explicit' });
  for (const bad of [null, undefined, 7, 'owner', [], true]) assert.equal(writeVerdict('owner', 'personality', bad).ok, false);
  assert.equal(writeVerdict('owner', 'session', revokedProxy()).ok, true);
  assert.equal(writeVerdict(revokedProxy(), 'memory').ok, false);
});

test('makeMemoryEntry：带来源与信任级；refs 只留字符串项拷贝；非法 → null', () => {
  assert.deepEqual(
    makeMemoryEntry({ body: '今天…', source: 'comment', refs: ['e1', 2] }),
    { body: '今天…', source: 'comment', trust: 'untrusted', refs: ['e1'] },
  );
  assert.deepEqual(makeMemoryEntry({ body: 'x', source: 'owner' }), { body: 'x', source: 'owner', trust: 'owner', refs: [] });
  assert.deepEqual(makeMemoryEntry({ body: 'x', source: 'system', refs: 'e1' }), { body: 'x', source: 'system', trust: 'trusted', refs: [] });
  assert.deepEqual(makeMemoryEntry({ body: 'x' }), { body: 'x', source: undefined, trust: 'untrusted', refs: [] });
  const refs = ['e1', 'e2'];
  const out = makeMemoryEntry({ body: 'x', source: 'self', refs });
  assert.deepEqual(out, { body: 'x', source: 'self', trust: 'self', refs: ['e1', 'e2'] });
  assert.notEqual(out.refs, refs);
  out.refs.push('e3');
  assert.deepEqual(refs, ['e1', 'e2']);
  assert.deepEqual(Object.keys(out).sort(), ['body', 'refs', 'source', 'trust']);
  assert.equal('score' in out, false);
  for (const bad of [
    { body: '', source: 'owner' }, { body: '   ', source: 'owner' }, { body: 7, source: 'owner' },
    { body: null, source: 'owner' }, null, undefined, 'body', 7, [], new Date(),
    Object.create({ body: 'x', source: 'owner' }),
  ]) assert.equal(makeMemoryEntry(bad), null);
});

test('makeMemoryEntry：稀疏/getter 抛错/撤销 Proxy/深冻结不抛', () => {
  assert.deepEqual(makeMemoryEntry({ body: 'x', source: 'owner', refs: [, 'a'] }).refs, ['a']);
  assert.equal(makeMemoryEntry(boom({ body: 'x', source: 'owner' }, ['body'])), null);
  assert.equal(makeMemoryEntry(boom({ body: 'x', source: 'owner' }, ['source'])), null);
  assert.equal(makeMemoryEntry(boom({ body: 'x', source: 'owner' }, ['refs'])), null);
  assert.equal(makeMemoryEntry({ body: 'x', source: 'owner', refs: revokedProxy([]) }), null);
  assert.equal(makeMemoryEntry(revokedProxy({ body: 'x', source: 'owner' })), null);
  const idxThrow = new Proxy(['a'], { get(t, p, r) { if (p === '0') throw new Error('boom'); return Reflect.get(t, p, r); } });
  assert.equal(makeMemoryEntry({ body: 'x', source: 'owner', refs: idxThrow }), null);
  const frozen = deepFreeze({ body: 'x', source: 'comment', refs: ['e1'] });
  assert.deepEqual(makeMemoryEntry(frozen), { body: 'x', source: 'comment', trust: 'untrusted', refs: ['e1'] });
});

test('grantProxy：所有者+显式+scopes+purpose+未过期才通过；字段/拷贝/期限原样', () => {
  const request = req({ scopes: ['web', 'files', 'web', 'files'], extra: '不收' });
  const out = grantProxy(request, { now: NOW });
  assert.deepEqual(out, {
    ok: true, reason: null,
    grant: { explicit: true, grantedBy: 'owner', scopes: ['web', 'files'], purpose: '帮做事', expiresAt: EXP },
  });
  assert.deepEqual(Object.keys(out.grant).sort(), ['expiresAt', 'explicit', 'grantedBy', 'purpose', 'scopes']);
  assert.notEqual(out.grant.scopes, request.scopes);
  out.grant.scopes.push('x');
  assert.deepEqual(request.scopes, ['web', 'files', 'web', 'files']);
  assert.deepEqual(grantProxy(req(), { now: NOW }), grantProxy(req(), { now: NOW }));
  const iso = '2026-12-15T00:00:00.000Z';
  const isoOut = grantProxy(req({ expiresAt: iso }), { now: Date.parse(iso) - 1 });
  assert.equal(isoOut.ok && isoOut.grant.expiresAt === iso, true);
  const date = new Date(EXP);
  const dateOut = grantProxy(req({ expiresAt: date }), { now: new Date(NOW) });
  assert.equal(dateOut.ok && dateOut.grant.expiresAt === date, true);
  assert.equal(grantProxy(req(), { now: new Date(NOW).toISOString() }).ok, true);
  assert.equal(grantProxy(req(), { now: EXP - 1 }).ok, true);
  assert.equal('score' in out || 'score' in out.grant, false);
});

test('grantProxy：失败原因逐项（not-owner/not-explicit/bad-scopes/bad-purpose/bad-expiry/expired/bad-now）', () => {
  const g = (over, opts = { now: NOW }) => grantProxy(req(over), opts);
  assert.deepEqual(g({ explicit: false }), { ok: false, reason: 'not-explicit', grant: null });
  const noExplicit = req();
  delete noExplicit.explicit;
  assert.deepEqual(grantProxy(noExplicit, { now: NOW }), { ok: false, reason: 'not-explicit', grant: null });
  for (const grantedBy of ['guest', 'owner ', undefined, null]) assert.equal(g({ grantedBy }).reason, 'not-owner');
  for (const scopes of [[], ['a', 2], ['a', ''], ['a', ' '], 'web', null, undefined, [, 'a']]) {
    assert.equal(g({ scopes }).reason, 'bad-scopes', JSON.stringify(scopes));
  }
  assert.equal(g({ scopes: revokedProxy(['web']) }).reason, 'bad-scopes');
  for (const purpose of ['', '   ', 7, null, undefined]) assert.equal(g({ purpose }).reason, 'bad-purpose');
  for (const expiresAt of ['not-a-date', null, undefined, NaN, Infinity, {}]) assert.equal(g({ expiresAt }).reason, 'bad-expiry');
  assert.equal(g({ expiresAt: EXP }, { now: EXP }).reason, 'expired');
  assert.equal(g({ expiresAt: NOW - 1 }).reason, 'expired');
  for (const opts of [{ now: null }, { now: NaN }, { now: Infinity }, { now: 'bad' }, { now: true }, {}, null, 7]) {
    assert.equal(grantProxy(req(), opts).reason, 'bad-now', JSON.stringify(opts));
  }
  assert.equal(grantProxy(req()).reason, 'bad-now');
  for (const bad of [null, 'x', 7, [], true]) {
    const r = grantProxy(bad, { now: NOW });
    assert.equal(r.ok === false && r.grant === null && typeof r.reason === 'string', true);
  }
});

test('grantProxy：单次读取快照防 getter 变值、getter 抛错/撤销 Proxy/深冻结不抛、不改入参', () => {
  assert.equal(grantProxy(boom({}, ['grantedBy', 'explicit', 'scopes', 'purpose', 'expiresAt']), { now: NOW }).ok, false);
  assert.equal(grantProxy(revokedProxy(req()), { now: NOW }).ok, false);
  assert.equal(grantProxy(req(), revokedProxy({ now: NOW })).ok, false);
  assert.equal(grantProxy(req(), boom({}, ['now'])).reason, 'bad-now');
  const arrThrow = new Proxy(['web'], { get(t, p, r) { if (p === '0') throw new Error('boom'); return Reflect.get(t, p, r); } });
  assert.equal(grantProxy(req({ scopes: arrThrow }), { now: NOW }).ok, false);
  let reads = 0;
  const flip = { explicit: true, scopes: ['web'], purpose: 'p', expiresAt: EXP };
  Object.defineProperty(flip, 'grantedBy', { get() { reads += 1; return reads === 1 ? 'owner' : 'guest'; }, enumerable: true });
  const flipOut = grantProxy(flip, { now: NOW });
  assert.equal(flipOut.ok, true);
  assert.equal(flipOut.grant.grantedBy, 'owner');
  assert.equal(reads, 1);
  const request = deepFreeze(req({ scopes: ['web', 'files'] }));
  const opts = deepFreeze({ now: NOW });
  const frozenOut = grantProxy(request, opts);
  assert.equal(frozenOut.ok, true);
  assert.deepEqual([request.scopes, opts], [['web', 'files'], { now: NOW }]);
  assert.deepEqual(grantProxy(request, opts), frozenOut);
});

test('isProxyActive / modeFor / proxyAllows：生效、边界过期、无 grant、范围、坏 now', () => {
  const grant = goodGrant();
  for (const now of [NOW, EXP - 1]) assert.equal(isProxyActive(grant, { now }), true);
  for (const now of [EXP, 3000]) assert.equal(isProxyActive(grant, { now }), false);
  assert.equal(isProxyActive(grant), false);
  assert.equal(isProxyActive(null, { now: NOW }), false);
  assert.equal(isProxyActive(undefined, { now: NOW }), false);
  assert.equal(isProxyActive(grant, { now: NaN }), false);
  assert.equal(modeFor(grant, { now: NOW }), 'proxy');
  for (const now of [3000, EXP]) assert.equal(modeFor(grant, { now }), 'personal');
  assert.equal(modeFor(grant), 'personal');
  assert.equal(modeFor(null, { now: NOW }), 'personal');
  assert.equal(modeFor(null), 'personal');
  for (const scope of ['web', 'files']) assert.equal(proxyAllows(grant, scope, { now: NOW }), true);
  assert.equal(proxyAllows(grant, 'schedule', { now: NOW }), false);
  for (const opts of [undefined, null, { now: 3000 }, { now: EXP }]) assert.equal(proxyAllows(grant, 'web', opts), false);
  for (const bad of ['', ' ', 7, null, undefined, 'WEB', 'web ']) assert.equal(proxyAllows(grant, bad, { now: NOW }), false);
  assert.equal(proxyAllows(null, 'web', { now: NOW }), false);
});

test('isProxyActive：伪造/缺字段/坏 scopes/purpose/期限的 grant 全部不生效', () => {
  const base = goodGrant();
  const bads = [
    { ...base, explicit: false }, { ...base, explicit: 'true' }, { ...base, explicit: undefined },
    { ...base, grantedBy: 'guest' }, { ...base, scopes: [] }, { ...base, scopes: 'web' },
    { ...base, scopes: ['web', 7] }, { ...base, scopes: ['web', ''] },
    { ...base, purpose: '' }, { ...base, purpose: '   ' }, { ...base, purpose: 7 }, { ...base, purpose: undefined },
    { ...base, expiresAt: 'bad' }, { ...base, expiresAt: new Date(NaN) }, { ...base, expiresAt: null },
    { ...base, expiresAt: NOW }, { ...base, expiresAt: NOW - 1 },
  ];
  for (const b of bads) assert.equal(isProxyActive(b, { now: NOW }), false, JSON.stringify(b));
  const { explicit, ...noExplicit } = base;
  const { grantedBy, ...noOwner } = base;
  const { scopes, ...noScopes } = base;
  const { purpose, ...noPurpose } = base;
  const { expiresAt, ...noExpiry } = base;
  for (const b of [noExplicit, noOwner, noScopes, noPurpose, noExpiry]) assert.equal(isProxyActive(b, { now: NOW }), false);
  assert.equal(isProxyActive(base, { now: new Date(NOW) }), true);
  assert.equal(isProxyActive({ ...base, expiresAt: new Date(EXP).toISOString() }, { now: NOW }), true);
  assert.equal(isProxyActive({ ...base, expiresAt: new Date(EXP) }, { now: NOW }), true);
  assert.equal(isProxyActive([], { now: NOW }), false);
  assert.equal(isProxyActive('grant', { now: NOW }), false);
});

test('isProxyActive/modeFor/proxyAllows：getter 抛错、撤销 Proxy、单次快照、深冻结不抛', () => {
  const base = goodGrant();
  const evil = boom({ ...base }, ['explicit', 'grantedBy', 'scopes', 'purpose', 'expiresAt']);
  assert.equal(isProxyActive(evil, { now: NOW }), false);
  assert.equal(modeFor(evil, { now: NOW }), 'personal');
  assert.equal(proxyAllows(evil, 'web', { now: NOW }), false);
  assert.equal(isProxyActive(revokedProxy({ ...base }), { now: NOW }), false);
  assert.equal(isProxyActive(base, revokedProxy({ now: NOW })), false);
  assert.equal(isProxyActive(base, boom({}, ['now'])), false);
  assert.equal(proxyAllows(base, 'web', boom({}, ['now'])), false);
  assert.equal(modeFor(base, boom({}, ['now'])), 'personal');
  let reads = 0;
  const flip = { explicit: true, scopes: ['web'], purpose: 'p', expiresAt: EXP };
  Object.defineProperty(flip, 'grantedBy', { get() { reads += 1; return reads === 1 ? 'owner' : 'guest'; }, enumerable: true });
  assert.equal(isProxyActive(flip, { now: NOW }), true);
  assert.equal(reads, 1);
  assert.equal(isProxyActive({ ...base, scopes: revokedProxy(['web']) }, { now: NOW }), false);
  const frozen = deepFreeze(goodGrant());
  assert.equal(isProxyActive(frozen, { now: NOW }), true);
  assert.equal(proxyAllows(frozen, 'web', { now: NOW }), true);
  assert.equal(modeFor(frozen, { now: NOW }), 'proxy');
  assert.equal(isProxyActive(frozen, { now: NOW }), isProxyActive(frozen, { now: NOW }));
});
