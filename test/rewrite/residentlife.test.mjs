import test from 'node:test';
import assert from 'node:assert/strict';
import {
  L0_INNER_LAYERS, RESIDENT_CLOSE_REASONS, SILENT_DROP, EVICTED_DEGRADED_TO, L2_PLACEHOLDER_TEMPLATE,
  closeVerdict, evictResident, l2Placeholder,
} from '../../src/residentlife.js';

const deepFreeze = (v) => {
  if (v !== null && typeof v === 'object') { for (const k of Object.keys(v)) deepFreeze(v[k]); Object.freeze(v); }
  return v;
};
const boom = (base, key) => {
  const o = { ...base };
  Object.defineProperty(o, key, { get() { throw new Error(`${key} 炸了`); }, enumerable: true });
  return o;
};
const revoked = (target = {}) => { const { proxy, revoke } = Proxy.revocable(target, {}); revoke(); return proxy; };
const keysOf = (value) => {
  const seen = [];
  const walk = (v) => { if (v !== null && typeof v === 'object') for (const k of Object.keys(v)) { seen.push(k); walk(v[k]); } };
  walk(value);
  return seen;
};
const noScore = (value) => !keysOf(value).some((k) => ['score', 'level', 'rank', 'weight', 'confidence'].includes(k));
const snapshot = (v) => JSON.parse(JSON.stringify(v));
const BAD_CLOSE = { ok: false, closed: false, reason: 'bad-input' };
const BAD_EVICT = { ok: false, kept: null, evicted: null, silentDrop: false, anchorsOverLimit: false, reason: 'bad-input' };
const BAD_L2 = { ok: false, text: null, count: null };
const item = (id, layer, tokens, extra = {}) => ({ id, layer, tokens, ...extra });

test('常量：值、顺序、冻结', () => {
  assert.deepEqual([...L0_INNER_LAYERS], ['anchor', 'relationship', 'promise', 'time-anchor', 'style']);
  assert.deepEqual([...RESIDENT_CLOSE_REASONS], ['resolved', 'superseded', 'expired', 'revoked']);
  assert.equal(SILENT_DROP, false);
  assert.equal(EVICTED_DEGRADED_TO, 'pointer');
  assert.equal(L2_PLACEHOLDER_TEMPLATE, '有 {n} 条更早的内容');
  assert.ok(Object.isFrozen(L0_INNER_LAYERS));
  assert.ok(Object.isFrozen(RESIDENT_CLOSE_REASONS));
});

test('closeVerdict：四原因 + active/缺省不关 + resolved 优先', () => {
  assert.deepEqual(closeVerdict({ status: 'active' }), { ok: true, closed: false, reason: null });
  for (const r of ['resolved', 'superseded', 'expired', 'revoked']) {
    assert.deepEqual(closeVerdict({ status: r }), { ok: true, closed: true, reason: r });
  }
  assert.deepEqual(closeVerdict({ resolved: true }), { ok: true, closed: true, reason: 'resolved' });
  assert.deepEqual(closeVerdict({ resolved: true, status: 'active' }), { ok: true, closed: true, reason: 'resolved' });
  assert.deepEqual(closeVerdict({ resolved: true, status: 'revoked' }), { ok: true, closed: true, reason: 'resolved' });
  assert.deepEqual(closeVerdict({}), { ok: true, closed: false, reason: null });
  assert.deepEqual(closeVerdict({ status: undefined }), { ok: true, closed: false, reason: null });
  assert.deepEqual(closeVerdict({ resolved: false, status: 'active' }), { ok: true, closed: false, reason: null });
  assert.deepEqual(closeVerdict({ resolved: 'true' }), { ok: true, closed: false, reason: null });
  for (const s of ['weird', 5, null, '', 'Active', true, []]) {
    assert.deepEqual(closeVerdict({ status: s }), { ok: false, closed: false, reason: 'bad-status' });
  }
});

test('closeVerdict：坏输入 / getter 抛 / 撤销 Proxy / 深冻结不抛', () => {
  for (const bad of [undefined, null, 5, 'x', [], new Date(), () => {}, Symbol('s')]) {
    assert.deepEqual(closeVerdict(bad), BAD_CLOSE);
  }
  assert.deepEqual(closeVerdict(revoked()), BAD_CLOSE);
  assert.deepEqual(closeVerdict(boom({}, 'resolved')), BAD_CLOSE);
  assert.deepEqual(closeVerdict(boom({ resolved: false }, 'status')), BAD_CLOSE);
  assert.deepEqual(closeVerdict(deepFreeze({ status: 'expired' })), { ok: true, closed: true, reason: 'expired' });
  const nullProto = Object.assign(Object.create(null), { status: 'active' });
  assert.deepEqual(closeVerdict(nullProto), { ok: true, closed: false, reason: null });
  const input = { status: 'superseded' };
  const before = snapshot(input);
  assert.deepEqual(closeVerdict(input), closeVerdict(input));
  assert.deepEqual(input, before);
});

test('evictResident：三域示例（150 预算）与 anchor 超预算', () => {
  const items = [
    item('a1', 'anchor', 100), item('r1', 'relationship', 50),
    item('p1', 'promise', 50), item('s1', 'style', 50),
  ];
  const before = snapshot(items);
  const r = evictResident(items, 150);
  assert.deepEqual(r, {
    ok: true,
    kept: [{ id: 'a1', layer: 'anchor', tokens: 100 }, { id: 'r1', layer: 'relationship', tokens: 50 }],
    evicted: [
      { id: 'p1', layer: 'promise', tokens: 50, reason: 'budget', degradedTo: 'pointer' },
      { id: 's1', layer: 'style', tokens: 50, reason: 'budget', degradedTo: 'pointer' },
    ],
    silentDrop: false, anchorsOverLimit: false, reason: null,
  });
  assert.deepEqual(evictResident(items, 150), r);
  assert.deepEqual(items, before);
  assert.equal(noScore(r), true);
  for (const k of r.kept) assert.deepEqual(Object.keys(k).sort(), ['id', 'layer', 'tokens']);
  for (const e of r.evicted) assert.deepEqual(Object.keys(e).sort(), ['degradedTo', 'id', 'layer', 'reason', 'tokens']);
  assert.deepEqual(evictResident([item('a1', 'anchor', 200)], 100), {
    ok: true, kept: [{ id: 'a1', layer: 'anchor', tokens: 200 }], evicted: [],
    silentDrop: false, anchorsOverLimit: true, reason: null,
  });
  assert.deepEqual(evictResident([item('a1', 'anchor', 100), item('a2', 'anchor', 100)], 100).kept.map((x) => x.id), ['a1', 'a2']);
});

test('evictResident：层优先级、同层原序、断点后低层不装、贪心', () => {
  const items = [
    item('s1', 'style', 5), item('p2', 'promise', 5), item('t1', 'time-anchor', 1), item('r1', 'relationship', 50),
    item('a2', 'anchor', 10), item('a1', 'anchor', 90), item('p1', 'promise', 5),
  ];
  const before = snapshot(items);
  const r = evictResident(items, 120);
  assert.deepEqual(r.kept.map((x) => x.id), ['a2', 'a1']);
  assert.deepEqual(r.evicted.map((x) => x.id), ['r1', 'p2', 'p1', 't1', 's1']);
  assert.ok(r.evicted.every((x) => x.reason === 'budget' && x.degradedTo === 'pointer'));
  assert.equal(r.anchorsOverLimit, false);
  assert.deepEqual(items, before);
  const all = [
    item('s1', 'style', 1), item('s2', 'style', 2), item('t1', 'time-anchor', 3), item('r1', 'relationship', 4),
    item('p1', 'promise', 5), item('p2', 'promise', 6),
  ];
  const r2 = evictResident(all, 100);
  assert.deepEqual(r2.kept.map((x) => `${x.id}:${x.tokens}`), ['r1:4', 'p1:5', 'p2:6', 't1:3', 's1:1', 's2:2']);
  assert.deepEqual(r2.evicted, []);
  assert.deepEqual(evictResident([], 0), { ok: true, kept: [], evicted: [], silentDrop: false, anchorsOverLimit: false, reason: null });
  assert.deepEqual(evictResident([item('a', 'anchor', 0), item('r', 'relationship', 10), item('p', 'promise', 0)], 10).evicted, []);
  assert.deepEqual(evictResident([item('r', 'relationship', 10), item('p', 'promise', 5)], 10).kept.map((x) => x.id), ['r']);
  assert.deepEqual(evictResident([item('r', 'relationship', 10), item('p', 'promise', 1)], 10).evicted.map((x) => x.id), ['p']);
  assert.deepEqual(evictResident([item('r', 'relationship', 10), item('p', 'promise', 0)], 10).kept.map((x) => x.id), ['r', 'p']);
});

test('evictResident：坏项跳过、稀疏数组跳过、无 text 泄漏、不改入参', () => {
  const items = [
    item('r1', 'relationship', 10, { text: '保留原文' }),
    item('', 'promise', 1), item('p-bad', 'nope', 1), item('p-neg', 'promise', -1),
    item('p-inf', 'promise', Infinity), item('p-str', 'promise', '5'), item('p-nan', 'promise', NaN),
    null, 5, [], 'x', , , , ,
    item('a1', 'anchor', 20),
  ];
  const before = items.slice();
  const r = evictResident(items, 25);
  assert.deepEqual(r.kept, [{ id: 'a1', layer: 'anchor', tokens: 20 }]);
  assert.deepEqual(r.evicted, [{ id: 'r1', layer: 'relationship', tokens: 10, reason: 'budget', degradedTo: 'pointer' }]);
  assert.equal(JSON.stringify(r).includes('保留原文'), false);
  assert.deepEqual(evictResident(items, 100).kept.map((x) => x.id), ['a1', 'r1']);
  assert.deepEqual(items, before);
  const frozen = deepFreeze([item('a2', 'anchor', 5), item('p1', 'promise', 5), item('s1', 'style', 30)]);
  assert.deepEqual(evictResident(frozen, 10).evicted.map((x) => x.id), ['s1']);
  assert.deepEqual(evictResident(frozen, 10).kept.map((x) => x.id), ['a2', 'p1']);
});

test('evictResident：坏输入 / getter 抛 / 撤销 Proxy 不抛', () => {
  for (const badItems of [undefined, null, {}, 'x', () => {}, revoked([])]) {
    assert.deepEqual(evictResident(badItems, 10), BAD_EVICT);
  }
  for (const badLimit of [-1, NaN, Infinity, '10', null, undefined, 10n]) {
    assert.deepEqual(evictResident([item('a', 'anchor', 1)], badLimit), BAD_EVICT);
  }
  assert.deepEqual(evictResident([item('s', 'style', 1)], -0), { ok: true, kept: [], evicted: [{ id: 's', layer: 'style', tokens: 1, reason: 'budget', degradedTo: 'pointer' }], silentDrop: false, anchorsOverLimit: false, reason: null });
  const throwingArr = new Proxy([item('a', 'anchor', 1)], { get() { throw new Error('trap'); } });
  assert.deepEqual(evictResident(throwingArr, 10), BAD_EVICT);
  assert.deepEqual(evictResident([boom({ layer: 'style', tokens: 1 }, 'id')], 10), BAD_EVICT);
  const revokedItem = revoked(item('r', 'relationship', 1));
  assert.deepEqual(evictResident([revokedItem, item('a', 'anchor', 1)], 10).kept.map((x) => x.id), ['a']);
});

test('l2Placeholder：三域示例 + 边界 + 坏输入', () => {
  assert.deepEqual(l2Placeholder({ earlierCount: 3 }), { ok: true, text: '有 3 条更早的内容', count: 3 });
  assert.deepEqual(l2Placeholder({ earlierCount: 0 }), { ok: true, text: null, count: 0 });
  assert.deepEqual(l2Placeholder({ earlierCount: 1 }), { ok: true, text: '有 1 条更早的内容', count: 1 });
  assert.deepEqual(l2Placeholder({ earlierCount: 12345 }), { ok: true, text: '有 12345 条更早的内容', count: 12345 });
  for (const bad of [{ earlierCount: -1 }, { earlierCount: 1.5 }, { earlierCount: '3' }, { earlierCount: NaN }, { earlierCount: Infinity }, { earlierCount: 3n }]) {
    assert.deepEqual(l2Placeholder(bad), BAD_L2);
  }
  assert.deepEqual(l2Placeholder({}), BAD_L2);
  for (const bad of [undefined, null, 3, 'x', [], new Date()]) assert.deepEqual(l2Placeholder(bad), BAD_L2);
  const input = deepFreeze({ earlierCount: 3 });
  assert.deepEqual(l2Placeholder(input), l2Placeholder(input));
  assert.equal(input.earlierCount, 3);
});

test('l2Placeholder：getter 抛 / 撤销 Proxy 不抛；无 score', () => {
  assert.deepEqual(l2Placeholder(revoked({ earlierCount: 3 })), BAD_L2);
  assert.deepEqual(l2Placeholder(boom({}, 'earlierCount')), BAD_L2);
  assert.equal(noScore(l2Placeholder({ earlierCount: 3 })), true);
  assert.equal(noScore(closeVerdict({ status: 'active' })), true);
});
