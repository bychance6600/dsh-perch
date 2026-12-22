import test from 'node:test';
import assert from 'node:assert/strict';

import { HAZARDS, hazardsOf, provenanceChain } from '../../src/hazards.js';
import { isPerchError } from '../../src/errors.js';

const TS = '2026-12-14T10:00:00+08:00';
const IDS = [
  'owner-old-text', 'diagnosis-term', 'peer-ai', 'namesake-bio',
  'being-discussed', 'empathy', 'relayed', 'aggregate-drift',
];
const ENTRY_KEYS = ['id', 'seq', 'speaker', 'sourceKind', 'personId'];
const FORBIDDEN = ['trust', 'weight', 'score', 'rank', 'confidence'];

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

function ev(id, seq, over = {}) {
  return {
    id, seq, ts: TS, body: 'x',
    source: { kind: 'owner', person_id: null },
    audience: { kind: 'owner', id: null },
    refs: [], tags: [],
    ...over,
  };
}

function boom(base, key, message = 'boom') {
  const atom = { ...base };
  Object.defineProperty(atom, key, { get() { throw new Error(message); }, enumerable: true });
  return atom;
}

function revokedProxy(target = {}) {
  const { proxy, revoke } = Proxy.revocable(target, {});
  revoke();
  return proxy;
}

function keysOf(value) {
  const seen = [];
  const walk = (v) => {
    if (v !== null && typeof v === 'object') {
      for (const key of Object.keys(v)) { seen.push(key); walk(v[key]); }
    }
  };
  walk(value);
  return seen;
}

function threeHop() {
  const e1 = ev('e1', 1, { source: { kind: 'world', person_id: null }, refs: [] });
  const e2 = ev('e2', 2, { source: { kind: 'other', person_id: 'p:7' }, refs: ['e1'] });
  const e3 = ev('e3', 3, { source: { kind: 'owner', person_id: null }, refs: ['e2'] });
  return [e3, e2, e1];
}

test('HAZARDS：恰好 8 个 id 的封闭清单，冻结', () => {
  assert.equal(HAZARDS.length, 8);
  assert.ok(Object.isFrozen(HAZARDS));
  assert.deepEqual([...HAZARDS], IDS);
  assert.throws(() => { HAZARDS.push('nope'); }, TypeError);
  assert.throws(() => { HAZARDS[0] = 'x'; }, TypeError);
});

test('hazardsOf：只认 hazard:<id> 且 id 在清单内，保序去重，越界忽略', () => {
  assert.deepEqual(
    hazardsOf(ev('e1', 1, { tags: ['hazard:empathy', 'hazard:nope', 'hazard:peer-ai', 'hazard:empathy'] })),
    ['empathy', 'peer-ai'],
  );
  assert.deepEqual(
    hazardsOf({ tags: [...IDS.map((x) => `hazard:${x}`), 'hazard:empathy', 'plain'] }),
    IDS,
  );
  assert.deepEqual(
    hazardsOf({ tags: ['hazard:', 'hazard:EMPATHY', 'hazard:__proto__', 'hazard:constructor', 'x:empathy', 'hazard:relayed'] }),
    ['relayed'],
  );
  assert.deepEqual(hazardsOf(ev('e3', 3)), []);
  assert.deepEqual(hazardsOf(ev('e4', 4, { tags: [1, null, 'hazard:empathy'] })), ['empathy']);
  assert.deepEqual(hazardsOf({ tags: 'hazard:empathy' }), []);
  assert.deepEqual(hazardsOf({ tags: { 0: 'hazard:empathy' } }), []);
  assert.deepEqual(hazardsOf({}), []);
  for (const bad of [null, undefined, 'x', 42, true, [], () => {}, new Date(), new (class Thing {})()]) {
    assert.deepEqual(hazardsOf(bad), []);
  }
  assert.deepEqual(hazardsOf(boom({ tags: ['hazard:empathy'] }, 'tags')), []);
  assert.deepEqual(hazardsOf(revokedProxy({ tags: ['hazard:empathy'] })), []);
  const sparse = new Array(3);
  sparse[2] = 'hazard:relayed';
  assert.deepEqual(hazardsOf({ tags: sparse }), ['relayed']);
  const badTag = ['hazard:empathy', 'hazard:peer-ai'];
  Object.defineProperty(badTag, '1', { get() { throw new Error('tag 炸了'); }, enumerable: true });
  assert.deepEqual(hazardsOf({ tags: badTag }), []);
});

test('provenanceChain：转述链三跳，chain[0] 是起点，末尾是最早出处', () => {
  const result = provenanceChain(threeHop(), 'e3');
  assert.deepEqual(result.problems, []);
  assert.equal(result.chain.length, 3);
  assert.deepEqual(result.chain.map((x) => x.id), ['e3', 'e2', 'e1']);
  assert.deepEqual(result.chain.map((x) => x.seq), [3, 2, 1]);
  assert.deepEqual(result.chain.map((x) => x.speaker), ['owner', 'other', 'world']);
  assert.deepEqual(result.chain.map((x) => x.sourceKind), ['owner', 'other', 'world']);
  assert.deepEqual(result.chain.map((x) => x.personId), [null, 'p:7', null]);
  assert.equal(result.chain[0].id, 'e3');
  assert.equal(result.chain[2].id, 'e1');
});

test('provenanceChain：找不到起点 / 指不存在 / 截断 / 防环 / refs 取第一个可匹配的', () => {
  const events = threeHop();
  assert.deepEqual(provenanceChain(events, 'e9').chain, []);
  assert.deepEqual(provenanceChain(events, '').chain, []);
  assert.deepEqual(provenanceChain(events, null).chain, []);
  assert.deepEqual(provenanceChain([], 'e1').chain, []);

  const dangling = provenanceChain([ev('e1', 1, { refs: ['nope'] })], 'e1');
  assert.deepEqual(dangling.chain.map((x) => x.id), ['e1']);
  assert.deepEqual(dangling.problems, []);

  assert.deepEqual(provenanceChain(events, 'e3', { maxDepth: 1 }).chain.map((x) => x.id), ['e3']);
  assert.deepEqual(provenanceChain(events, 'e3', { maxDepth: 2 }).chain.map((x) => x.id), ['e3', 'e2']);

  // 环 e1 <-> e2：不死循环，chain 最多 2 条
  const loop = provenanceChain([ev('e1', 1, { refs: ['e2'] }), ev('e2', 2, { refs: ['e1'] })], 'e1');
  assert.equal(loop.chain.length, 2);
  assert.deepEqual(loop.chain.map((x) => x.id), ['e1', 'e2']);
  assert.ok(loop.problems.length >= 1);
  // 自环：chain 只 1 条
  assert.equal(provenanceChain([ev('s', 1, { refs: ['s'] })], 's').chain.length, 1);

  // refs 里第一个可匹配的字符串（非字符串 / 不存在 id 跳过）
  const pick = provenanceChain([
    ev('a', 1, { refs: [7, 'zzz', 'b', 'c'] }),
    ev('b', 2, { refs: [] }),
    ev('c', 3, { refs: [] }),
  ], 'a');
  assert.deepEqual(pick.chain.map((x) => x.id), ['a', 'b']);
});

test('provenanceChain：默认最多 8 跳', () => {
  const events = [];
  for (let i = 1; i <= 12; i += 1) events.push(ev(`e${i}`, i, { refs: i > 1 ? [`e${i - 1}`] : [] }));
  const result = provenanceChain(events, 'e12');
  assert.equal(result.chain.length, 8);
  assert.deepEqual(result.chain.map((x) => x.id), ['e12', 'e11', 'e10', 'e9', 'e8', 'e7', 'e6', 'e5']);
});

test('provenanceChain：maxDepth/options 非法抛 E_BAD_ARGUMENT', () => {
  const calls = [
    ...[0, -1, 1.5, NaN, Infinity, '2', null, {}, () => {}].map((maxDepth) => () => provenanceChain([], 'e1', { maxDepth })),
    ...[0, 'x', [], true, () => {}, new Date()].map((options) => () => provenanceChain([], 'e1', options)),
  ];
  for (const call of calls) {
    let caught = null;
    try { call(); } catch (error) { caught = error; }
    assert.ok(caught !== null, '应抛 E_BAD_ARGUMENT');
    assert.ok(isPerchError(caught));
    assert.equal(caught.code, 'E_BAD_ARGUMENT');
  }
  const optsBoom = {};
  Object.defineProperty(optsBoom, 'maxDepth', { get() { throw new Error('选项炸了'); }, enumerable: true });
  assert.throws(() => provenanceChain([], 'e1', optsBoom), (error) => error?.code === 'E_BAD_ARGUMENT');
  for (const options of [undefined, null, {}, { maxDepth: 2 }]) {
    assert.deepEqual(provenanceChain([], 'e1', options).chain, []);
  }
});

test('provenanceChain：provenanceOf 为 null 的事件跳过、记 problems 并停止', () => {
  const badStart = ev('bad', 1, { source: null, refs: ['good'] });
  const r1 = provenanceChain([badStart, ev('good', 2)], 'bad');
  assert.deepEqual(r1.chain, []);
  assert.equal(r1.problems.length, 1);
  assert.equal(r1.problems[0].id, 'bad');
  assert.equal(r1.problems[0].seq, 1);
  assert.equal(typeof r1.problems[0].why, 'string');

  // 中间一跳出处坏了：已进 chain 的保留，坏的那条跳过并停止
  const r2 = provenanceChain([
    ev('e3', 3, { refs: ['e2'] }),
    ev('e2', 2, { source: { kind: 'tool', person_id: null }, refs: ['e1'] }),
    ev('e1', 1, { refs: [] }),
  ], 'e3');
  assert.deepEqual(r2.chain.map((x) => x.id), ['e3']);
  assert.equal(r2.problems.length, 1);
  assert.equal(r2.problems[0].id, 'e2');

  // source 属性 getter 抛错 → provenanceOf null，同样不抛
  const r3 = provenanceChain([boom(ev('x', 1, { refs: [] }), 'source')], 'x');
  assert.deepEqual(r3.chain, []);
  assert.equal(r3.problems.length, 1);
});

test('链条目形状：键恰为五个，值来自事件与 provenanceOf，无分数/可信度键', () => {
  const events = threeHop();
  const result = provenanceChain(events, 'e3');
  for (const entry of result.chain) {
    assert.deepEqual(Object.keys(entry).sort(), [...ENTRY_KEYS].sort());
  }
  assert.deepEqual(Object.keys(result).sort(), ['chain', 'problems']);
  assert.deepEqual(keysOf(result).filter((k) => FORBIDDEN.includes(k)), []);
  assert.deepEqual(provenanceChain(events, 'e3'), result);
});

test('纯函数：深冻结入参不抛、不改入参、两次一致，返回新数组', () => {
  const events = deepFreeze(threeHop());
  const before = JSON.stringify(events);
  const first = provenanceChain(events, 'e3');
  const second = provenanceChain(events, 'e3');
  assert.deepEqual(first, second);
  assert.equal(JSON.stringify(events), before);
  first.chain.push({ id: 'x' });
  first.problems.push({ why: 'x' });
  assert.equal(provenanceChain(events, 'e3').chain.length, 3);
  assert.deepEqual(provenanceChain(events, 'e3', deepFreeze({ maxDepth: 2 })).chain.map((x) => x.id), ['e3', 'e2']);
  assert.equal(JSON.stringify(events), before);

  const frozenEvent = deepFreeze(ev('e1', 1, { tags: ['hazard:empathy', 'hazard:relayed'] }));
  const frozenBefore = JSON.stringify(frozenEvent);
  assert.deepEqual(hazardsOf(frozenEvent), ['empathy', 'relayed']);
  assert.equal(JSON.stringify(frozenEvent), frozenBefore);
});

test('稀疏数组 / getter 抛错 / 撤销 Proxy：不抛，坏条目进 problems', () => {
  const sparse = new Array(3);
  sparse[2] = ev('e1', 1, { refs: [] });
  const r = provenanceChain(sparse, 'e1');
  assert.deepEqual(r.chain.map((x) => x.id), ['e1']);
  assert.ok(r.problems.length >= 2);
  const mixed = provenanceChain([null, undefined, 7, 'x', [], ev('e1', 1, { refs: [] })], 'e1');
  assert.deepEqual(mixed.chain.map((x) => x.id), ['e1']);
  assert.ok(mixed.problems.length >= 5);

  const badEntries = [
    boom(ev('e2', 2, { refs: [] }), 'id'),
    boom(ev('e3', 3, { refs: [] }), 'seq'),
    revokedProxy(ev('e4', 4, { refs: [] })),
    ev('e5', 5, { refs: [] }),
  ];
  const r2 = provenanceChain(badEntries, 'e5');
  assert.deepEqual(r2.chain.map((x) => x.id), ['e5']);
  assert.ok(r2.problems.length >= 3);

  assert.doesNotThrow(() => provenanceChain(revokedProxy([ev('e1', 1)]), 'e1'));
  assert.deepEqual(provenanceChain(revokedProxy([ev('e1', 1)]), 'e1').chain, []);
  for (const bad of [null, undefined, 'x', 42, {}, (() => {})]) {
    const out = provenanceChain(bad, 'e1');
    assert.deepEqual(out.chain, []);
    assert.ok(Array.isArray(out.problems));
  }
  const refsBoom = ['e1'];
  Object.defineProperty(refsBoom, '0', { get() { throw new Error('refs 炸了'); }, enumerable: true });
  const r3 = provenanceChain([ev('e2', 2, { refs: refsBoom }), ev('e1', 1)], 'e2');
  assert.deepEqual(r3.chain, []);
  assert.equal(r3.problems.length, 1);
});
