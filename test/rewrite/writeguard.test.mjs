// 写闸契约（writeguard）保留面：信任级 / 分区 / 来源词表 / writeVerdict / makeMemoryEntry。
// 旧署理段（grantProxy / isProxyActive / modeFor / proxyAllows）随 authorityops 退役、零消费者，已从源码与测试一并删除。
import test from 'node:test';
import assert from 'node:assert/strict';
import * as wg from '../../src/writeguard.js';
import {
  TRUST_LEVELS, ZONES, SOURCE_TRUST, trustOf, writeVerdict, makeMemoryEntry,
} from '../../src/writeguard.js';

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
  assert.deepEqual(Object.keys(wg).sort(), ['SOURCE_TRUST', 'TRUST_LEVELS', 'ZONES', 'makeMemoryEntry', 'trustOf', 'writeVerdict']);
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
