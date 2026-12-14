import test from 'node:test';
import assert from 'node:assert/strict';

import { DEIXIS_WORDS, isDeixisOnly, l3State, resolveL3 } from '../../src/l3.js';
import { isPerchError } from '../../src/errors.js';

const TS = '2026-12-14T10:00:00+08:00';

function make(seq, id, over = {}) {
  return {
    seq, id, ts: TS, tags: [],
    source: { kind: 'her', person_id: null },
    audience: { kind: 'owner', id: null },
    ...over,
  };
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

function boom(base, key, message = 'boom') {
  const event = { ...base };
  Object.defineProperty(event, key, { get() { throw new Error(message); }, enumerable: true });
  return event;
}

const badArg = (fn) => assert.throws(fn, (err) => isPerchError(err) && err.code === 'E_BAD_ARGUMENT');

test('DEIXIS_WORDS 冻结原样；isDeixisOnly 只认纯指代', () => {
  assert.deepEqual([...DEIXIS_WORDS], ['那次', '上次', '上回', '那个事', '那件事', '那个', '当时', '之前']);
  assert.ok(Object.isFrozen(DEIXIS_WORDS));
  for (const q of ['那次', '上次那个事', '你还记得我们聊过那个吗', '上次的', '当时，那个事！', ' 之前 的 ']) assert.equal(isDeixisOnly(q), true, q);
  for (const q of ['那次你说什么', '你上次说的那个兔子', '', '   ', '吗', '的', '你还记得吗', '那个兔子']) assert.equal(isDeixisOnly(q), false, q);
  for (const bad of [null, undefined, 42, {}, ['那次'], Symbol('x')]) assert.equal(isDeixisOnly(bad), false);
});

test('l3State：三种实体识别（tag 优先、取第一个非空 entity:；source.person_id 次之；audience person 最后）', () => {
  const tagEvent = make(1, 'e1', {
    tags: ['别的', 'entity:', 'entity:阿兔', 'entity:后来'],
    source: { kind: 'system', person_id: 'p1' }, audience: { kind: 'person', id: 'u1' },
  });
  assert.deepEqual(l3State([tagEvent]).lastEntity, { name: '阿兔', seq: 1, kind: 'tag' });
  const sourceEvent = make(2, 'e2', { source: { kind: 'her', person_id: 'p1' }, audience: { kind: 'person', id: 'u1' } });
  assert.deepEqual(l3State([sourceEvent]).lastEntity, { name: 'p1', seq: 2, kind: 'person' });
  const audienceEvent = make(3, 'e3', { source: { kind: 'system', person_id: '' }, audience: { kind: 'person', id: 'u1' } });
  assert.deepEqual(l3State([audienceEvent]).lastEntity, { name: 'u1', seq: 3, kind: 'person' });
  const noneEvent = make(4, 'e4', {
    tags: ['entity:  '], source: { kind: 'her', person_id: '  ' }, audience: { kind: 'group', id: 'u1' },
  });
  assert.deepEqual(l3State([noneEvent]).lastEntity, null);
});

test('l3State：lastEntity 取最后一个实体；recentSeqs 升序含重复；同 seq 按输入序；sinceSeq 过滤', () => {
  const events = [
    make(3, 'c', { tags: ['entity:丙'] }), make(1, 'a', { tags: ['entity:甲'] }),
    make(3, 'b', { tags: ['entity:乙'] }), make(0, 'zero', { tags: ['entity:零'] }), make(2, 'x'),
  ];
  const out = l3State(events);
  assert.deepEqual(out.recentSeqs, [1, 2, 3, 3]);
  assert.deepEqual(out.lastEntity, { name: '乙', seq: 3, kind: 'tag' });
  assert.deepEqual(out.problems, []);
  const filtered = l3State(events, { sinceSeq: 1 });
  assert.deepEqual(filtered.recentSeqs, [2, 3, 3]);
  assert.deepEqual(filtered.lastEntity, { name: '乙', seq: 3, kind: 'tag' });
  assert.deepEqual(l3State(events, { sinceSeq: 99 }), { lastEntity: null, recentSeqs: [], problems: [] });
  assert.deepEqual(l3State(events, null).recentSeqs, [1, 2, 3, 3]);
});

test('l3State：坏条目 / 稀疏 / getter 抛错 / 撤销 Proxy 不抛；sinceSeq 非法抛 E_BAD_ARGUMENT', () => {
  const sparse = new Array(3);
  sparse[2] = make(5, 'e5', { tags: ['entity:兔'] });
  assert.deepEqual(l3State(sparse), { lastEntity: { name: '兔', seq: 5, kind: 'tag' }, recentSeqs: [5], problems: [] });
  const mixed = [null, 'x', 42, [], undefined, { seq: 'bad', id: 'b' }, make(2, 'e2')];
  const out = l3State(mixed);
  assert.deepEqual(out.recentSeqs, [2]);
  assert.equal(out.problems.length, 1);
  assert.ok(out.problems[0].why.includes('seq'));
  const broken = l3State([
    boom(make(1, 'e1'), 'seq', 'seq 炸了'),
    boom(make(2, 'e2', { tags: ['entity:兔'] }), 'tags', 'tags 炸了'),
    boom(make(3, 'e3'), 'id', 'id 炸了'),
    boom(make(4, 'e4'), 'ts', 'ts 炸了'),
    make(6, 'e6', { tags: ['entity:猫'] }),
  ]);
  assert.deepEqual(broken.recentSeqs, [6]);
  assert.equal(broken.problems.length, 4);
  assert.equal(broken.problems[0].seq, undefined);
  assert.equal(broken.problems[1].seq, 2);
  assert.ok(broken.problems[1].why.includes('tags 炸了'));
  const { proxy, revoke } = Proxy.revocable([make(1, 'e1')], {});
  revoke();
  assert.doesNotThrow(() => l3State(proxy));
  assert.deepEqual(l3State(proxy), { lastEntity: null, recentSeqs: [], problems: [] });
  for (const bad of [null, undefined, 'x', 7, {}, new Array(2)]) assert.doesNotThrow(() => l3State(bad));
  for (const bad of [-1, 1.5, NaN, Infinity, '0', null]) badArg(() => l3State([], { sinceSeq: bad }));
});

const HISTORY = [
  make(1, 'e1'), make(2, 'b', { tags: ['entity:阿兔'] }),
  make(3, 'a', { source: { kind: 'her', person_id: 'p1' } }), make(4, 'c', { audience: { kind: 'person', id: '阿兔' } }),
  make(5, 'd'),
];

test('resolveL3：纯指代 → 时间窗候选；实体锚定在前，组内 seq 降序；层与锚点齐全', () => {
  const out = resolveL3(HISTORY, '你还记得我们聊过那个吗');
  assert.equal(out.layer, 'L3');
  assert.deepEqual(out.lastEntity, { name: '阿兔', seq: 4, kind: 'person' });
  assert.deepEqual(out.results, [
    { seq: 4, id: 'c', ts: TS, layer: 'L3', anchor: 'entity' },
    { seq: 2, id: 'b', ts: TS, layer: 'L3', anchor: 'entity' },
    { seq: 5, id: 'd', ts: TS, layer: 'L3', anchor: 'recent' },
    { seq: 3, id: 'a', ts: TS, layer: 'L3', anchor: 'recent' },
    { seq: 1, id: 'e1', ts: TS, layer: 'L3', anchor: 'recent' },
  ]);
  assert.equal(out.abstained, false);
  assert.equal(out.reason, null);
  for (const item of out.results) {
    assert.deepEqual(Object.keys(item).sort(), ['anchor', 'id', 'layer', 'seq', 'ts']);
    assert.equal(item.layer, 'L3');
    assert.ok(item.anchor === 'entity' || item.anchor === 'recent');
  }
});

test('resolveL3：同 seq 按 id 普通字符串升序（不用 localeCompare）；无实体全 recent', () => {
  const events = [
    make(10, 'b', { tags: ['entity:猫'] }), make(10, 'a', { tags: ['entity:猫'] }),
    make(9, 'z', { tags: ['entity:猫'] }), make(11, 'm'),
  ];
  const out = resolveL3(events, '上次那个事');
  assert.deepEqual(out.results.map((r) => `${r.seq}:${r.id}:${r.anchor}`),
    ['10:a:entity', '10:b:entity', '9:z:entity', '11:m:recent']);
  assert.deepEqual(out.lastEntity, { name: '猫', seq: 10, kind: 'tag' });
  const noEntity = resolveL3([make(2, 'b'), make(1, 'a')], '那次');
  assert.deepEqual(noEntity.results.map((r) => `${r.seq}:${r.anchor}`), ['2:recent', '1:recent']);
  assert.equal(noEntity.lastEntity, null);
});

test('resolveL3：有内容词 / 非字符串 query → not-deictic 空结果；无历史 → no-history', () => {
  for (const q of ['那次你说什么', '你上次说的那个兔子', '', null, 42]) {
    const out = resolveL3(HISTORY, q);
    assert.deepEqual(out, { layer: 'L3', results: [], abstained: true, reason: 'not-deictic', lastEntity: null });
  }
  for (const events of [[], null, 'x', [make(1, 'old', { tags: ['entity:阿兔'] })]]) {
    const out = resolveL3(events, '那次', { sinceSeq: 1 });
    assert.deepEqual(out.results, []);
    assert.equal(out.abstained, true);
    assert.equal(out.reason, 'no-history');
    assert.equal(out.lastEntity, null);
  }
});

test('resolveL3：window 只取最后 window 条、lastEntity 仍看 sinceSeq 之后全部；limit 截断与 0', () => {
  const out = resolveL3(HISTORY, '那次', { sinceSeq: 1, window: 2 });
  assert.deepEqual(out.results.map((r) => `${r.seq}:${r.anchor}`), ['4:entity', '5:recent']);
  assert.deepEqual(out.lastEntity, { name: '阿兔', seq: 4, kind: 'person' });
  const outside = resolveL3([make(1, 'a', { tags: ['entity:兔'] }), make(2, 'b'), make(3, 'c')], '那次', { window: 1 });
  assert.deepEqual(outside.results.map((r) => `${r.seq}:${r.anchor}`), ['3:recent']);
  assert.deepEqual(outside.lastEntity, { name: '兔', seq: 1, kind: 'tag' });
  const limited = resolveL3(HISTORY, '那次', { limit: 2 });
  assert.deepEqual(limited.results.map((r) => r.seq), [4, 2]);
  assert.equal(limited.abstained, false);
  const zero = resolveL3(HISTORY, '那次', { limit: 0 });
  assert.deepEqual(zero.results, []);
  assert.equal(zero.abstained, true);
  assert.equal(zero.reason, 'no-history');
  assert.equal(l3State(HISTORY).recentSeqs.length, 5);
  const full = resolveL3([...Array(7)].map((_, i) => make(i + 1, `e${i + 1}`)), '那次');
  assert.deepEqual(full.results.map((r) => r.seq), [7, 6, 5, 4, 3]);
});

test('resolveL3：参数非法抛 E_BAD_ARGUMENT（即便 query 不是指代）；坏条目 / 稀疏 / getter / 撤销 Proxy 不抛', () => {
  for (const opts of [{ sinceSeq: -1 }, { sinceSeq: 1.5 }, { window: 0 }, { window: -2 }, { window: 1.5 },
    { limit: -1 }, { limit: 0.5 }, { limit: '1' }, { sinceSeq: NaN }, { window: null }, { limit: Infinity }]) {
    badArg(() => resolveL3(HISTORY, '那次', opts));
    badArg(() => resolveL3(HISTORY, '兔子', opts));
  }
  assert.doesNotThrow(() => resolveL3(HISTORY, '那次', null));
  const sparse = new Array(2);
  sparse[1] = make(4, 'e4', { tags: ['entity:兔'] });
  const sparseOut = resolveL3(sparse, '那次');
  assert.deepEqual(sparseOut.results.map((r) => r.seq), [4]);
  const withBroken = resolveL3([
    boom(make(1, 'e1'), 'tags', 'tags 炸了'),
    boom(make(2, 'e2'), 'id', 'id 炸了'),
    boom(make(3, 'e3'), 'seq', 'seq 炸了'),
    make(4, 'e4', { tags: ['entity:兔'] }),
  ], '那次');
  assert.deepEqual(withBroken.results.map((r) => r.seq), [4]);
  const { proxy, revoke } = Proxy.revocable([make(1, 'e1', { tags: ['entity:兔'] })], {});
  revoke();
  assert.doesNotThrow(() => resolveL3(proxy, '那次'));
  assert.equal(resolveL3(proxy, '那次').reason, 'no-history');
});

test('纯函数：深冻结入参不改、连调两次一致；结果条目逐条带 layer L3 与 anchor', () => {
  const events = deepFreeze([...HISTORY].reverse());
  const snapshot = JSON.stringify(events);
  const first = resolveL3(events, '那次');
  const second = resolveL3(events, '那次');
  assert.deepEqual(first, second);
  assert.deepEqual(l3State(events), l3State(events));
  assert.equal(JSON.stringify(events), snapshot);
  assert.ok(Object.isFrozen(events[0]));
  for (const item of first.results) {
    assert.equal(item.layer, 'L3');
    assert.ok(item.anchor === 'entity' || item.anchor === 'recent');
  }
});
