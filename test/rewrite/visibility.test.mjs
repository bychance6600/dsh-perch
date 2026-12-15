import test from 'node:test';
import assert from 'node:assert/strict';
import * as vis from '../../src/visibility.js';

const {
  eventVisible, filterVisible, sanitizeItem, epochOf, viewCleared, acceptLate, visibleEdge,
} = vis;

const NOW = 1000;
const OWNER = { viewer: 'owner', instanceId: 'inst-1' };
const GUEST = { viewer: 'guest', instanceId: 'inst-1' };
const ev = (id, audience) => ({
  id, seq: 0, type: 'heard', action: 'say', body: id,
  source: { kind: 'person', person_id: 'p1' }, audience, refs: [], tags: [],
});
const e1 = ev('e1', { kind: 'public', id: null });
const e2 = ev('e2', { kind: 'owner', id: null });
const e3 = ev('e3', { kind: 'person', id: 'p1' });
const e4 = ev('e4', { kind: 'person', id: 'p2' });
const e5 = ev('e5', { kind: 'group', id: 'g1' });
const ALL = [e1, e2, e3, e4, e5];
const nodes = { e1, e2, e3, e4, e5 };
const grant = () => ({ scopes: ['person:p1'], purpose: 'x', expiresAt: NOW + 1000, viewer: 'owner', instanceId: 'inst-1' });
const opt = { grants: [grant()], now: NOW };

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
function boomGetter(keys) {
  const o = {};
  for (const k of keys) Object.defineProperty(o, k, { get: () => { throw new Error('boom'); }, configurable: true, enumerable: true });
  return o;
}

test('eventVisible: owner/guest/有效 grant/过期 grant', () => {
  const seen = (reader, options) => ALL.filter((e) => eventVisible(reader, e, options)).map((e) => e.id);
  assert.deepEqual(seen(OWNER), ['e1', 'e2']);
  assert.deepEqual(seen(GUEST), ['e1']);
  assert.deepEqual(seen(OWNER, opt), ['e1', 'e2', 'e3']);
  assert.equal(eventVisible(OWNER, e3, opt), true);
  assert.deepEqual(seen(OWNER, { grants: [grant()], now: 3000 }), ['e1', 'e2']);
  assert.equal(eventVisible(OWNER, e3, { grants: [grant()], now: 3000 }), false);
  assert.deepEqual(seen(GUEST, opt), ['e1']);
  assert.equal(eventVisible(OWNER, e5, opt), false);
  // 坏 reader / 坏 event（永不抛）
  for (const [i, bad] of [null, undefined, 'owner', [], {}, { viewer: 'owner' }, { viewer: 'admin', instanceId: 'inst-1' }, revokedProxy(OWNER), boomGetter(['viewer'])].entries()) {
    assert.equal(eventVisible(bad, e1), false, `bad reader #${i}`);
    assert.equal(eventVisible(bad, e1, opt), false, `bad reader #${i}`);
  }
  for (const bad of [null, undefined, 'e1', 7, [], {}, { audience: null }, { audience: { kind: 'person' } }, { audience: { kind: 'nope' } }, revokedProxy({ audience: { kind: 'public' } }), boomGetter(['audience'])]) {
    assert.equal(eventVisible(OWNER, bad), false);
  }
  // 坏 options 不抛
  assert.equal(eventVisible(OWNER, e1, null), true);
  assert.equal(eventVisible(OWNER, e3, { grants: 'x', now: NOW }), false);
  assert.equal(eventVisible(OWNER, e1, boomGetter(['grants'])), true);
  assert.equal(eventVisible(OWNER, e3, revokedProxy({ grants: [grant()], now: NOW })), false);
});

test('filterVisible: 保序、新数组、不改入参、坏 events → []', () => {
  const snapshot = ALL.map((e) => ({ ...e }));
  const out = filterVisible(OWNER, ALL);
  assert.deepEqual(out, [e1, e2]);
  assert.notEqual(out, ALL);
  assert.equal(out[0], e1);
  assert.deepEqual(filterVisible(OWNER, ALL, opt), [e1, e2, e3]);
  assert.deepEqual(filterVisible(GUEST, ALL), [e1]);
  assert.deepEqual(ALL, snapshot);
  for (const bad of [null, undefined, 'x', 7, {}, new Set(ALL)]) assert.deepEqual(filterVisible(OWNER, bad), []);
  assert.deepEqual(filterVisible(OWNER, [e1, , e2]), [e1, e2]);
  assert.deepEqual(filterVisible(OWNER, [revokedProxy(e1), boomGetter(['audience']), e1]), [e1]);
  assert.deepEqual(filterVisible(OWNER, revokedProxy([e1])), []);
});

test('sanitizeItem: 删除未授权键、refs 过滤、不改入参、坏输入 → null', () => {
  const raw = {
    id: 'e3', seq: 5, body: 'x', refs: ['e1', 'e9'], reason: 'acl', why: 'w', problems: [1],
    code: 'E', stack: 's', cause: {}, details: {}, aliases: ['a'], alias: 'b', note: 'ok',
  };
  const snapshot = JSON.parse(JSON.stringify(raw));
  const out = sanitizeItem(raw, ['e1']);
  for (const k of ['seq', 'reason', 'why', 'problems', 'code', 'stack', 'cause', 'details', 'aliases', 'alias']) {
    assert.equal(Object.hasOwn(out, k), false, k);
  }
  assert.deepEqual(out.refs, ['e1']);
  assert.equal(out.note, 'ok');
  assert.equal(out.body, 'x');
  assert.equal(out.id, 'e3');
  assert.notEqual(out, raw);
  assert.deepEqual(raw, snapshot);
  assert.equal(sanitizeItem(null, ['e1']), null);
  assert.deepEqual(sanitizeItem({ refs: ['e1'] }, null).refs, []);
  assert.deepEqual(sanitizeItem({ refs: ['e1'] }, 'e1').refs, []);
  assert.deepEqual(sanitizeItem({ refs: ['e1'] }, {}).refs, []);
  assert.deepEqual(sanitizeItem({ refs: ['e2', 'e1', 7, 'e2'] }, ['e1', 'e2']).refs, ['e2', 'e1', 'e2']);
  assert.deepEqual(sanitizeItem({ refs: ['e1'] }, [revokedProxy({})]).refs, []);
  assert.equal(sanitizeItem({ refs: 'e1' }, ['e1']).refs, 'e1');
  assert.equal(sanitizeItem({ refs: null }, ['e1']).refs, null);
  assert.equal(Object.hasOwn(sanitizeItem({ id: 'x' }, ['e1']), 'refs'), false);
  assert.deepEqual(sanitizeItem({ seq: 1, alias: 'a' }, []), {});
  // 单次读 refs：有状态 getter 第一次返回未授权数组、之后 undefined，也须按第一次读到的值过滤
  let reads = 0;
  const shifting = { get refs() { return ++reads === 1 ? ['hidden-id'] : undefined; } };
  const filtered = sanitizeItem(shifting, []);
  assert.equal(reads, 1);
  assert.deepEqual(filtered.refs, []);
  for (const bad of [undefined, 'x', 7, [], null, new Date(), new Map(), revokedProxy({ a: 1 }), boomGetter(['a'])]) {
    assert.equal(sanitizeItem(bad, ['e1']), null);
  }
  assert.deepEqual(Object.keys(sanitizeItem({ __proto__: null, a: 1, seq: 2 }, [])).sort(), ['a']);
});

test('epochOf / viewCleared / acceptLate', () => {
  assert.equal(epochOf(OWNER), 'owner:inst-1:owner|public');
  assert.equal(epochOf(GUEST), 'guest:inst-1:public');
  assert.equal(epochOf({ viewer: 'owner', instanceId: 'inst-1', defaultScopes: [] }), 'owner:inst-1:owner|public');
  for (const bad of [{ viewer: 'owner' }, { viewer: 'owner', instanceId: '' }, { viewer: 'owner', instanceId: '   ' }, { viewer: 'admin', instanceId: 'i' }, null, undefined, 'owner', [], revokedProxy(OWNER), boomGetter(['instanceId'])]) {
    assert.equal(epochOf(bad), null);
  }
  assert.equal(typeof epochOf(OWNER), 'string');
  assert.equal(viewCleared('a', 'b'), true);
  assert.equal(viewCleared('a', 'a'), false);
  assert.equal(viewCleared('a', null), true);
  assert.equal(viewCleared(null, 'a'), true);
  assert.equal(viewCleared(null, null), true);
  assert.equal(viewCleared('a', 7), true);
  assert.equal(viewCleared(revokedProxy({}), 'a'), true);
  assert.equal(viewCleared(boomGetter(['x']), 'a'), true);
  assert.equal(acceptLate('a', 'a'), true);
  assert.equal(acceptLate('a', 'b'), false);
  assert.equal(acceptLate(null, null), false);
  assert.equal(acceptLate('a', null), false);
  assert.equal(acceptLate('', ''), false);
  assert.equal(acceptLate('a', ''), false);
  assert.equal(acceptLate(7, 7), false);
  assert.equal(acceptLate(revokedProxy({}), 'a'), false);
  // epoch 变化：实例变 / 权限（viewer）变都清空；迟到结果丢弃
  const ownerA = epochOf(OWNER);
  const ownerB = epochOf({ viewer: 'owner', instanceId: 'inst-2' });
  assert.equal(viewCleared(ownerA, ownerB), true);
  assert.equal(viewCleared(ownerA, epochOf(GUEST)), true);
  assert.equal(viewCleared(ownerA, ownerA), false);
  assert.equal(acceptLate(ownerA, epochOf({ ...OWNER })), true);
  assert.equal(acceptLate(ownerA, ownerB), false);
  assert.equal(acceptLate(ownerA, epochOf(GUEST)), false);
});

test('visibleEdge: 两端 + 依据都可见才显示', () => {
  const edge = (from, to, extra = {}) => ({ from, to, ...extra });
  assert.equal(visibleEdge(edge('e1', 'e2'), nodes, OWNER), true);
  assert.equal(visibleEdge(edge('e1', 'e2'), nodes, GUEST), false);
  assert.equal(visibleEdge(edge('e1', 'e2'), nodes, GUEST, opt), false);
  assert.equal(visibleEdge(edge('e3', 'e1'), nodes, OWNER), false);
  assert.equal(visibleEdge(edge('e3', 'e1'), nodes, OWNER, opt), true);
  assert.equal(visibleEdge(edge('e3', 'e1', { evidenceRefs: ['e1'] }), nodes, OWNER), false);
  assert.equal(visibleEdge(edge('e3', 'e1', { evidenceRefs: ['e1'] }), nodes, OWNER, opt), true);
  assert.equal(visibleEdge(edge('e1', 'e2', { evidenceRefs: ['e4'] }), nodes, OWNER, opt), false);
  assert.equal(visibleEdge(edge('e1', 'e2', { evidenceRefs: ['e3'] }), nodes, OWNER), false);
  assert.equal(visibleEdge(edge('e1', 'e2', { evidenceRefs: ['e3'] }), nodes, OWNER, opt), true);
  assert.equal(visibleEdge(edge('e1', 'e2', { evidenceRefs: ['e1', 'e4'] }), nodes, OWNER, opt), false);
  assert.equal(visibleEdge(edge('e1', 'e2', { evidenceRefs: ['e2'] }), nodes, OWNER), true);
  assert.equal(visibleEdge(edge('e1', 'e2', { evidenceRefs: [] }), nodes, OWNER), true);
  assert.equal(visibleEdge(edge('e9', 'e1'), nodes, OWNER), false);
  assert.equal(visibleEdge(edge('e1', 'e9'), nodes, OWNER), false);
  assert.equal(visibleEdge(edge('e1', 'e2', { evidenceRefs: ['e9'] }), nodes, OWNER), false);
  assert.equal(visibleEdge(edge('e1', 'e2', { evidenceRefs: 'e1' }), nodes, OWNER), false);
  assert.equal(visibleEdge(edge('e1', 'e2', { evidenceRefs: [1] }), nodes, OWNER), false);
  assert.equal(visibleEdge(edge('e1', 'e2', { evidenceRefs: [revokedProxy({})] }), nodes, OWNER), false);
  assert.equal(visibleEdge(edge('toString', 'e1'), {}, OWNER), false);
  assert.equal(visibleEdge(edge('e1', 'constructor'), {}, OWNER), false);
  for (const bad of [null, undefined, 'x', 7, [], e1, revokedProxy(edge('e1', 'e2')), boomGetter(['from'])]) {
    assert.equal(visibleEdge(bad, nodes, OWNER), false);
  }
  for (const bad of [null, undefined, 'x', 7, [], revokedProxy(nodes), boomGetter(['e1'])]) {
    assert.equal(visibleEdge(edge('e1', 'e2'), bad, OWNER), false);
  }
  assert.equal(visibleEdge(boomGetter(['from', 'to']), nodes, OWNER), false);
  assert.equal(visibleEdge({ from: 'e1', to: 'e2', get evidenceRefs() { throw new Error('boom'); } }, nodes, OWNER), false);
  assert.equal(visibleEdge(edge('e1', 'e2'), nodes, OWNER, revokedProxy({})) , true);
});

test('稳定性：深冻结入参不抛、两次一致、无 score 键', () => {
  const frozenAll = deepFreeze(ALL.map((e) => ({ ...e })));
  const frozenNodes = deepFreeze(Object.fromEntries(ALL.map((e) => [e.id, e])));
  const frozenOwner = deepFreeze({ ...OWNER });
  const frozenGuests = deepFreeze([grant()]);
  const frozenOpt = Object.freeze({ grants: frozenGuests, now: NOW });
  const frozenIds = deepFreeze(['e1', 'e2']);
  const item = deepFreeze({ id: 'e3', seq: 1, body: 'x', refs: ['e1', 'e9'], alias: 'a' });
  const run = () => [
    filterVisible(frozenOwner, frozenAll, frozenOpt).map((e) => e.id),
    eventVisible(frozenOwner, frozenAll[2], frozenOpt),
    sanitizeItem(item, frozenIds),
    epochOf(frozenOwner),
    viewCleared(epochOf(frozenOwner), 'x'),
    acceptLate('x', 'x'),
    visibleEdge({ from: 'e3', to: 'e1', evidenceRefs: ['e1'] }, frozenNodes, frozenOwner, frozenOpt),
  ];
  const a = run();
  const b = run();
  assert.deepEqual(a, b);
  assert.deepEqual(a[0], ['e1', 'e2', 'e3']);
  assert.deepEqual(a[2], { id: 'e3', body: 'x', refs: ['e1'] });
  assert.equal(a[6], true);
  // 无 score 键
  assert.deepEqual(Object.keys(vis).sort(), ['acceptLate', 'epochOf', 'eventVisible', 'filterVisible', 'sanitizeItem', 'viewCleared', 'visibleEdge']);
  assert.equal(Object.keys(vis).some((k) => /score/i.test(k)), false);
  assert.equal(Object.keys(a[2]).some((k) => /score/i.test(k)), false);
  assert.equal(JSON.stringify(a[2]).includes('score'), false);
});
