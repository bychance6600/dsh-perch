import test from 'node:test';
import assert from 'node:assert/strict';
import {
  readerFromHost, defaultScopesFor, isDefaultReadable,
  grantReview, activeReviewScopes, effectiveScopes,
} from '../../src/authority.js';

const NOW = 1_000_000;
const OWNER = { viewer: 'owner', instanceId: 'inst-1' };
const GUEST = { viewer: 'guest', instanceId: 'inst-1' };

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}
function revokedProxy(target = {}) {
  const { proxy, revoke } = Proxy.revocable(target, {});
  revoke();
  return proxy;
}
function evil(overrides = {}) {
  const boom = () => { throw new Error('boom'); };
  const o = {};
  for (const k of ['viewer', 'instanceId', 'authenticated', 'scopes', 'purpose', 'expiresAt', 'now']) {
    Object.defineProperty(o, k, { get: boom, configurable: true });
  }
  for (const [k, v] of Object.entries(overrides)) Object.defineProperty(o, k, { value: v });
  return o;
}
const req = (over = {}) => ({ scopes: ['person:p1'], purpose: '看看', expiresAt: NOW + 60_000, ...over });
const grant = (over = {}) => grantReview(OWNER, req(over), { now: NOW }).grant;
test('readerFromHost: owner/guest 默认范围，身份或绑定不明 → null', () => {
  const owner = readerFromHost({ authenticated: true, viewer: 'owner', instanceId: 'inst-1' });
  assert.deepEqual(owner, { viewer: 'owner', instanceId: 'inst-1', defaultScopes: ['public', 'owner'] });
  const guest = readerFromHost({ authenticated: true, viewer: 'guest', instanceId: 'inst-1' });
  assert.deepEqual(guest, { viewer: 'guest', instanceId: 'inst-1', defaultScopes: ['public'] });
  assert.deepEqual(Object.keys(owner).sort(), ['defaultScopes', 'instanceId', 'viewer']);
  assert.notEqual(owner.defaultScopes, readerFromHost({ authenticated: true, viewer: 'owner', instanceId: 'inst-1' }).defaultScopes);
  owner.defaultScopes.push('person:x');
  assert.deepEqual(readerFromHost({ authenticated: true, viewer: 'owner', instanceId: 'inst-1' }).defaultScopes, ['public', 'owner']);
  for (const bad of [
    { authenticated: false, viewer: 'owner', instanceId: 'i' },
    { viewer: 'owner', instanceId: 'i' },
    { authenticated: 'true', viewer: 'owner', instanceId: 'i' },
    { authenticated: true, viewer: 'admin', instanceId: 'i' },
    { authenticated: true, viewer: 'owner' },
    { authenticated: true, viewer: 'owner', instanceId: '' },
    { authenticated: true, viewer: 'owner', instanceId: 7 },
    { authenticated: true, viewer: 'owner', instanceId: '   ' },
    null, undefined, 'owner', [], 7,
  ]) assert.equal(readerFromHost(bad), null, JSON.stringify(bad));
});
test('readerFromHost: 不信页面自报字段，只看宿主字段', () => {
  assert.equal(readerFromHost({ pageClaims: { viewer: 'owner', instanceId: 'i' } }), null);
  const g = readerFromHost({
    authenticated: true, viewer: 'guest', instanceId: 'i',
    pageClaims: { viewer: 'owner', instanceId: 'inst-page', readScopes: ['person:p1'] },
    viewerClaim: 'owner', ownerClaim: true, readScopesClaim: ['person:p1'],
  });
  assert.deepEqual(g, { viewer: 'guest', instanceId: 'i', defaultScopes: ['public'] });
  const host = { authenticated: true, viewer: 'owner', instanceId: 'inst-1' };
  Object.defineProperty(host, 'pageClaims', { get: () => { throw new Error('不该读 pageClaims'); }, enumerable: true });
  assert.equal(readerFromHost(host).viewer, 'owner');
});
test('defaultScopesFor 与 isDefaultReadable', () => {
  assert.deepEqual(defaultScopesFor('owner'), ['public', 'owner']);
  assert.deepEqual(defaultScopesFor('guest'), ['public']);
  assert.deepEqual(defaultScopesFor('admin'), []);
  assert.deepEqual(defaultScopesFor(undefined), []);
  assert.notEqual(defaultScopesFor('unknown'), defaultScopesFor('unknown'));
  const a = defaultScopesFor('owner');
  a.push('x');
  assert.deepEqual(defaultScopesFor('owner'), ['public', 'owner']);
  assert.equal(isDefaultReadable(OWNER, 'public'), true);
  assert.equal(isDefaultReadable(OWNER, 'owner'), true);
  assert.equal(isDefaultReadable(OWNER, 'person:p1'), false);
  assert.equal(isDefaultReadable(OWNER, 'group:g1'), false);
  assert.equal(isDefaultReadable(GUEST, 'public'), true);
  assert.equal(isDefaultReadable(GUEST, 'owner'), false);
  assert.equal(isDefaultReadable(GUEST, 'person:p1'), false);
  assert.equal(isDefaultReadable(null, 'public'), false);
  assert.equal(isDefaultReadable({ viewer: 'owner' }, 'owner'), true);
  assert.equal(isDefaultReadable({ viewer: 'guest' }, 'public'), true);
  assert.equal(isDefaultReadable({}, 'public'), false);
  assert.equal(isDefaultReadable(OWNER, 7), false);
});
test('grantReview: 主人 + 合法 person:* 授权 → ok true 且 grant 结构与拷贝正确', () => {
  const request = req({ extra: '不收', secret: 1 });
  const out = grantReview(OWNER, request, { now: NOW });
  assert.equal(out.ok, true);
  assert.equal(out.reason, null);
  assert.deepEqual(out.grant, { viewer: 'owner', instanceId: 'inst-1', scopes: ['person:p1'], purpose: '看看', expiresAt: NOW + 60_000 });
  assert.deepEqual(Object.keys(out.grant).sort(), ['expiresAt', 'instanceId', 'purpose', 'scopes', 'viewer']);
  assert.notEqual(out.grant.scopes, request.scopes);
  out.grant.scopes.push('person:p2');
  assert.deepEqual(request.scopes, ['person:p1']);
  const out2 = grantReview(OWNER, request, { now: NOW });
  request.scopes.push('person:p3');
  assert.deepEqual(out2.grant.scopes, ['person:p1']);
  assert.equal(grantReview(OWNER, req(), { now: NOW + 59_999 }).ok, true);
  assert.equal(grantReview(OWNER, req(), { now: new Date(NOW) }).ok, true);
  assert.equal(grantReview(OWNER, req(), { now: new Date(NOW).toISOString() }).ok, true);
  const iso = grantReview(OWNER, req({ expiresAt: new Date(NOW + 60_000).toISOString() }), { now: NOW });
  assert.equal(iso.ok, true);
  assert.equal(iso.grant.expiresAt, new Date(NOW + 60_000).toISOString());
  const dateGrant = grantReview(OWNER, req({ expiresAt: new Date(NOW + 60_000) }), { now: NOW });
  assert.equal(dateGrant.ok, true);
  assert.equal(dateGrant.grant.expiresAt instanceof Date, true);
});
test('grantReview: 非 owner / 坏 reader / 坏请求 / 坏范围 / 坏 purpose / 坏期限 / 坏 now', () => {
  for (const r of [null, undefined, 7, 'owner', [], {}, { viewer: 'admin', instanceId: 'i' }, { viewer: 'owner' }, { viewer: 'owner', instanceId: '' }]) {
    const out = grantReview(r, req(), { now: NOW });
    assert.equal(out.ok, false);
    assert.equal(out.grant, null);
    assert.equal(typeof out.reason, 'string');
  }
  const guestOut = grantReview(GUEST, req(), { now: NOW });
  assert.equal(guestOut.ok, false);
  assert.equal(guestOut.reason, 'not-owner');
  for (const scopes of [['owner'], ['public'], ['group:g1'], [], ['person:'], ['person:p1', 'owner'], ['person:p1', 'group:g1'], [''], ['person:p1', 'person:'], 'person:p1', null, undefined]) {
    const out = grantReview(OWNER, req({ scopes }), { now: NOW });
    assert.equal(out.ok, false, `scopes=${JSON.stringify(scopes)}`);
    assert.equal(out.reason, 'scope-not-private');
  }
  for (const purpose of ['', '   ', null, undefined, 7]) assert.equal(grantReview(OWNER, req({ purpose }), { now: NOW }).ok, false);
  assert.equal(grantReview(OWNER, req({ purpose: '' }), { now: NOW }).reason, 'bad-purpose');
  assert.equal(grantReview(OWNER, req({ expiresAt: NOW }), { now: NOW }).ok, false);
  assert.equal(grantReview(OWNER, req({ expiresAt: 500_000 }), { now: NOW }).ok, false);
  assert.equal(grantReview(OWNER, req({ expiresAt: NOW + 1 }), { now: NOW }).ok, true);
  for (const expiresAt of ['nope', null, Infinity]) assert.equal(grantReview(OWNER, req({ expiresAt }), { now: NOW }).ok, false);
  for (const now of ['x', null, undefined, NaN, Infinity, true, {}]) assert.equal(grantReview(OWNER, req(), { now }).reason, 'bad-now');
  assert.equal(grantReview(OWNER, req()).ok, false);
  assert.equal(grantReview(OWNER, req(), { now: '1970-01-01T00:16:40.000Z' }).ok, true);
  for (const request of [null, undefined, 7, 'x', [], new Date(NOW)]) {
    const out = grantReview(OWNER, request, { now: NOW });
    assert.equal(out.ok, false);
    assert.equal(out.grant, null);
  }
});
test('activeReviewScopes: 同实例未过期合法 grant，过期/换实例/坏项忽略，保序去重', () => {
  const g1 = grant();
  const g2 = grantReview(OWNER, req({ scopes: ['person:p2', 'person:p3'] }), { now: NOW }).grant;
  const gDup = grantReview(OWNER, req({ scopes: ['person:p1', 'person:p2'] }), { now: NOW }).grant;
  assert.deepEqual(activeReviewScopes(OWNER, [g1], { now: NOW }), ['person:p1']);
  assert.deepEqual(activeReviewScopes(OWNER, [g1], { now: NOW + 59_999 }), ['person:p1']);
  assert.deepEqual(activeReviewScopes(OWNER, [g1], { now: NOW + 60_000 }), []);
  assert.deepEqual(activeReviewScopes(OWNER, [g1], { now: 1_100_000 }), []);
  assert.deepEqual(activeReviewScopes({ viewer: 'owner', instanceId: 'inst-2' }, [g1], { now: NOW }), []);
  assert.deepEqual(activeReviewScopes(GUEST, [g1], { now: NOW }), []);
  assert.deepEqual(activeReviewScopes(OWNER, [g1, g2, gDup], { now: NOW }), ['person:p1', 'person:p2', 'person:p3']);
  const bad = [
    null, undefined, 7, 'x', [], {},
    { ...g1, viewer: 'guest' }, { ...g1, instanceId: 'inst-2' },
    { ...g1, expiresAt: 'nope' }, { ...g1, expiresAt: NOW }, { ...g1, expiresAt: 500_000 },
    { ...g1, scopes: ['owner'] }, { ...g1, scopes: ['person:p1', 'owner'] },
    { ...g1, scopes: [] }, { ...g1, scopes: 'person:p1' },
  ];
  assert.deepEqual(activeReviewScopes(OWNER, [null, g1, ...bad, g2], { now: NOW }), ['person:p1', 'person:p2', 'person:p3']);
  assert.deepEqual(activeReviewScopes(OWNER, [bad[0], bad[1]], { now: NOW }), []);
  const sparse = [];
  sparse[0] = g1;
  sparse[2] = g2;
  assert.deepEqual(activeReviewScopes(OWNER, sparse, { now: NOW }), ['person:p1', 'person:p2', 'person:p3']);
  for (const grants of [null, undefined, 7, 'x', {}, g1]) assert.deepEqual(activeReviewScopes(OWNER, grants, { now: NOW }), []);
  for (const now of [null, undefined, 'x', NaN, Infinity, {}]) assert.deepEqual(activeReviewScopes(OWNER, [g1], { now }), []);
  assert.deepEqual(activeReviewScopes(OWNER, [g1]), []);
});
test('effectiveScopes: 默认 ∪ 生效授权，guest 不含授权，坏 reader → []', () => {
  const g1 = grant();
  assert.deepEqual(effectiveScopes(OWNER, [g1], { now: NOW }), ['public', 'owner', 'person:p1']);
  assert.deepEqual(effectiveScopes(OWNER, [g1], { now: NOW + 60_000 }), ['public', 'owner']);
  assert.deepEqual(effectiveScopes(OWNER, [g1], { now: 1_100_000 }), ['public', 'owner']);
  assert.deepEqual(effectiveScopes(GUEST, [g1], { now: NOW }), ['public']);
  assert.deepEqual(effectiveScopes(OWNER, [], { now: NOW }), ['public', 'owner']);
  assert.deepEqual(effectiveScopes(OWNER, null, { now: NOW }), ['public', 'owner']);
  assert.deepEqual(effectiveScopes(OWNER, [g1], { now: 'x' }), ['public', 'owner']);
  assert.deepEqual(effectiveScopes(GUEST, [g1], { now: NOW + 60_000 }), ['public']);
  const dup = grantReview(OWNER, req({ scopes: ['person:p1', 'person:p1', 'person:p2'] }), { now: NOW }).grant;
  assert.deepEqual(effectiveScopes(OWNER, [dup, g1], { now: NOW }), ['public', 'owner', 'person:p1', 'person:p2']);
  for (const r of [null, undefined, 7, {}, { viewer: 'admin', instanceId: 'i' }, { viewer: 'owner' }, { viewer: 'owner', instanceId: '' }]) assert.deepEqual(effectiveScopes(r, [g1], { now: NOW }), []);
});
test('永不抛：getter 抛错 / 撤销 Proxy / 稀疏数组 / 深冻结入参不改、两次一致、无分数键', () => {
  const e = evil();
  assert.equal(readerFromHost(e), null);
  assert.equal(readerFromHost(evil({ authenticated: true })), null);
  assert.equal(isDefaultReadable(e, 'public'), false);
  assert.equal(grantReview(OWNER, e, { now: NOW }).ok, false);
  assert.equal(grantReview(OWNER, req(), { get now() { throw new Error('boom'); } }).ok, false);
  assert.equal(grantReview(e, req(), { now: NOW }).ok, false);
  assert.deepEqual(activeReviewScopes(OWNER, [e, grant()], { now: NOW }), ['person:p1']);
  assert.deepEqual(activeReviewScopes(e, [grant()], { now: NOW }), []);
  assert.deepEqual(activeReviewScopes(OWNER, [grant()], e), []);
  assert.deepEqual(effectiveScopes(OWNER, [e, grant()], { now: NOW }), ['public', 'owner', 'person:p1']);
  assert.deepEqual(effectiveScopes(OWNER, [grant()], e), ['public', 'owner']);
  const rp = revokedProxy();
  assert.equal(readerFromHost(rp), null);
  assert.equal(isDefaultReadable(rp, 'public'), false);
  assert.equal(grantReview(rp, req(), { now: NOW }).ok, false);
  assert.equal(grantReview(OWNER, rp, { now: NOW }).ok, false);
  assert.equal(grantReview(OWNER, req(), rp).ok, false);
  assert.deepEqual(activeReviewScopes(rp, [], { now: NOW }), []);
  assert.deepEqual(activeReviewScopes(OWNER, rp, { now: NOW }), []);
  assert.deepEqual(activeReviewScopes(OWNER, [rp], { now: NOW }), []);
  assert.deepEqual(effectiveScopes(rp, [], { now: NOW }), []);
  const host = deepFreeze({ authenticated: true, viewer: 'owner', instanceId: 'inst-1' });
  const request = deepFreeze(req());
  const grants = deepFreeze([grant(), grantReview(OWNER, req({ scopes: ['person:p2'] }), { now: NOW }).grant]);
  const opts = deepFreeze({ now: NOW });
  const before = JSON.stringify({ host, request, grants, opts });
  const snap = () => JSON.stringify([
    readerFromHost(host), isDefaultReadable(host, 'public'),
    grantReview(host, request, opts), activeReviewScopes(host, grants, opts), effectiveScopes(host, grants, opts),
  ]);
  const first = snap();
  assert.equal(snap(), first);
  assert.equal(JSON.stringify({ host, request, grants, opts }), before);
  const out = grantReview(OWNER, request, opts);
  assert.deepEqual(Object.keys(out).sort(), ['grant', 'ok', 'reason']);
  assert.deepEqual(Object.keys(out.grant).sort(), ['expiresAt', 'instanceId', 'purpose', 'scopes', 'viewer']);
  for (const obj of [readerFromHost(host), out, out.grant]) for (const key of Object.keys(obj)) assert.equal(/score|分数/i.test(key), false);
});
test('r1: scopes 单次快照校验，不读迭代器/不重复读元素，effectiveScopes reader 只读一次', () => {
  const iter = ['person:p1'];
  iter[Symbol.iterator] = function* () { yield 'group:g1'; };
  const g = grantReview(OWNER, req({ scopes: iter }), { now: NOW });
  assert.equal(g.ok, true);
  assert.deepEqual(g.grant.scopes, ['person:p1']);
  const stateful = (first) => { let n = 0; const arr = ['x']; Object.defineProperty(arr, 0, { enumerable: true, get: () => (n++ === 0 ? first : 'owner') }); return arr; };
  const ok = grantReview(OWNER, req({ scopes: stateful('person:p1') }), { now: NOW });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.grant.scopes, ['person:p1']);
  assert.equal(grantReview(OWNER, req({ scopes: stateful('owner') }), { now: NOW }).ok, false);
  const res = activeReviewScopes(OWNER, [{ viewer: 'owner', instanceId: 'inst-1', scopes: stateful('person:p1'), purpose: 'check', expiresAt: NOW + 1000 }], { now: NOW });
  assert.deepEqual(res, ['person:p1']);
  assert.equal(res.every((s) => s.startsWith('person:') && s.length > 7), true);
  let k = 0;
  const mutable = { instanceId: 'inst-1' };
  Object.defineProperty(mutable, 'viewer', { get: () => (k++ === 0 ? 'guest' : 'owner') });
  assert.deepEqual(effectiveScopes(mutable, [grant()], { now: NOW }), ['public']);
});
