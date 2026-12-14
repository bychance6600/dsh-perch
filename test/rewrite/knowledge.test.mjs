import test from 'node:test';
import assert from 'node:assert/strict';

import { SUPERSEDE_TAG, knowledgeFacts, activeKnowledge } from '../../src/knowledge.js';

const TS = '2026-12-14T00:00:00.000Z';
const OWNER = { kind: 'owner', person_id: null };

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

function ev(seq, id, over = {}) {
  return {
    id, seq, ts: TS, action: 'see', type: 'see', body: `事实 ${id}`,
    source: OWNER, audience: { kind: 'owner', id: null }, refs: ['ev-0'], tags: [], ...over,
  };
}

function mark(seq, id, refs, over = {}) {
  return {
    id, seq, ts: TS, action: 'think', type: 'think', body: `更新 ${id}`,
    source: { kind: 'system', person_id: null }, audience: { kind: 'owner', id: null },
    refs, tags: [SUPERSEDE_TAG], ...over,
  };
}

function boom(base, key, message = 'boom') {
  const event = { ...base };
  Object.defineProperty(event, key, { get() { throw new Error(message); }, enumerable: true });
  return event;
}

const shape = (seq, id, sourceKind, body, refs, supersededBy) => ({
  id, seq, ts: TS, body, refs, sourceKind, supersededBy,
});
const FACT_KEYS = ['body', 'id', 'refs', 'seq', 'sourceKind', 'supersededBy', 'ts'];

test('常量：SUPERSEDE_TAG 原样', () => {
  assert.equal(SUPERSEDE_TAG, 'superseded');
});

test('候选：非 her 的 see + 非空 body 进；her / think / say / 空 body / 未知来源 / 非普通对象 不进', () => {
  const out = knowledgeFacts([
    ev(1, 'owner'),
    ev(2, 'other', { source: { kind: 'other', person_id: 'p1' } }),
    ev(3, 'world', { source: { kind: 'world', person_id: null } }),
    ev(4, 'system', { source: { kind: 'system', person_id: null } }),
    ev(5, 'her', { source: { kind: 'her', person_id: null } }),
    ev(6, 'think', { action: 'think' }),
    ev(7, 'say', { action: 'say' }),
    ev(8, 'empty', { body: '' }),
    ev(9, 'blank', { body: '   ' }),
    ev(10, 'unknown', { source: { kind: 'alien', person_id: null } }),
    ev(11, 'nosrc', { source: null }),
    Object.assign(new (class Thing {})(), ev(12, 'classy')),
  ]);
  assert.deepEqual(out.problems, []);
  assert.deepEqual(out.facts, [
    shape(1, 'owner', 'owner', '事实 owner', ['ev-0'], null),
    shape(2, 'other', 'other', '事实 other', ['ev-0'], null),
    shape(3, 'world', 'world', '事实 world', ['ev-0'], null),
    shape(4, 'system', 'system', '事实 system', ['ev-0'], null),
  ]);
  for (const fact of out.facts) assert.deepEqual(Object.keys(fact).sort(), FACT_KEYS);
});

test('事实条目字段坏：id / ts / refs 不合法 → problems，不进 facts', () => {
  const noRefs = ev(7, 'r7');
  delete noRefs.refs;
  const out = knowledgeFacts([
    ev(1, undefined),
    ev(2, 'x', { id: 42 }),
    ev(3, 't3', { ts: 123 }),
    { ...ev(4, 't4'), ts: undefined },
    ev(5, 'r5', { refs: 'ev-0' }),
    ev(6, 'r6', { refs: ['ev-0', 7] }),
    noRefs,
  ]);
  assert.deepEqual(out.facts, []);
  assert.deepEqual(out.problems.map((p) => p.seq), [1, 2, 3, 4, 5, 6, 7]);
  for (const p of out.problems) {
    assert.equal(typeof p.why, 'string');
    assert.ok(p.why.length > 0);
  }
  assert.ok(out.problems[0].why.includes('id'));
  assert.ok(out.problems[1].why.includes('id'));
  assert.ok(out.problems[2].why.includes('ts'));
  assert.ok(out.problems[3].why.includes('ts'));
  assert.ok(out.problems[4].why.includes('refs'));
  assert.ok(out.problems[5].why.includes('refs'));
  assert.ok(out.problems[6].why.includes('refs'));
});

test('superseded：后面任意来源事件 tags 含 superseded 且 refs 指 id → 取 seq 最小那条；不看前/同 seq', () => {
  const out = knowledgeFacts([
    ev(1, 'e1'),
    ev(2, 'e2'),
    ev(6, 'e3'),
    ev(3, 'e4'),
    mark(5, 'm4', ['e1', 'e2']),
    mark(4, 'm-earlier', ['e3']),
    mark(6, 'm-same', ['e3']),
    mark(9, 'm-later', ['e1']),
    mark(7, 'm-her', ['e4'], { source: { kind: 'her', person_id: null } }),
    mark(8, 'm-notag', ['e4'], { tags: [] }),
    mark(8, 'm-otherref', ['nope']),
  ]);
  assert.deepEqual(out.problems, []);
  assert.deepEqual(out.facts.map((f) => [f.id, f.seq, f.supersededBy]), [
    ['e1', 1, 'm4'],
    ['e2', 2, 'm4'],
    ['e4', 3, 'm-her'],
    ['e3', 6, null],
  ]);
  assert.equal(out.facts.length, 4, '旧事实不删');
  assert.equal(out.facts[0].body, '事实 e1');
});

test('superseded：没有 supersede 的标记事件 → null；同一 seq 多条取输入靠前那条', () => {
  const out = knowledgeFacts([
    ev(1, 'e1'),
    ev(2, 'e2'),
    mark(3, 'm-first', ['e1']),
    mark(3, 'm-second', ['e1']),
  ]);
  assert.deepEqual(out.facts.map((f) => [f.id, f.supersededBy]), [
    ['e1', 'm-first'],
    ['e2', null],
  ]);
});

test('activeKnowledge：只留 supersededBy === null 的，形状与 facts 里的一致、不另算', () => {
  const events = [
    ev(3, 'e3'),
    ev(1, 'e1'),
    mark(2, 'm2', ['e1']),
    ev(4, 'e4'),
  ];
  const all = knowledgeFacts(events);
  const active = activeKnowledge(events);
  assert.deepEqual(active, all.facts.filter((f) => f.supersededBy === null));
  assert.deepEqual(active, [all.facts[1], all.facts[2]]);
  assert.deepEqual(active.map((f) => f.id), ['e3', 'e4']);
  for (const fact of active) assert.deepEqual(Object.keys(fact).sort(), FACT_KEYS);
  assert.equal(activeKnowledge([]).length, 0);
});

test('排序：seq 升序，同 seq 按输入顺序；facts 键恰为七个，无任何分数键', () => {
  const out = knowledgeFacts([ev(2, 'b'), ev(1, 'x'), ev(2, 'a'), ev(1, 'y')]);
  assert.deepEqual(out.facts.map((f) => f.id), ['x', 'y', 'b', 'a']);
  for (const fact of out.facts) assert.equal(Object.keys(fact).length, 7);
  assert.deepEqual(Object.keys(out.facts[0]).sort(), FACT_KEYS);
  const forbidden = /score|weight|confidence|count|total|sum|rank/i;
  const seen = [];
  const walk = (value) => {
    if (value === null || typeof value !== 'object') return;
    for (const key of Object.keys(value)) {
      seen.push(key);
      walk(value[key]);
    }
  };
  walk(out);
  assert.ok(seen.length > 0);
  for (const key of seen) assert.ok(!forbidden.test(key), `出现了不允许的键：${key}`);
});

test('坏条目 / 稀疏 / 非数组 → 不抛；null 原型普通对象照常认', () => {
  const nullProto = Object.assign(Object.create(null), ev(3, 'np'));
  const mixed = [null, 'x', 42, [], undefined, ev(1.5, 'half'), ev('3', 'str'), ev(undefined, 'noseq'), nullProto];
  mixed[12] = ev(9, 's9');
  const out = knowledgeFacts(mixed);
  assert.deepEqual(out.facts.map((f) => f.id), ['np', 's9']);
  assert.deepEqual(out.problems, []);
  assert.deepEqual(knowledgeFacts(new Array(3)), { facts: [], problems: [] });
  for (const fn of [knowledgeFacts, activeKnowledge]) {
    for (const bad of [new Array(3), [null, 'x'], null, undefined, 'x', 7, {}]) {
      assert.doesNotThrow(() => fn(bad));
    }
  }
  assert.deepEqual(activeKnowledge(null), []);
});

test('getter 抛错 → 进 problems 不抛；数组索引 getter 抛错也进 problems', () => {
  const out = knowledgeFacts([
    boom(ev(1, 'b1'), 'body', 'body 炸了'),
    boom(ev(2, 'b2'), 'source', 'source 炸了'),
    boom(ev(3, 'b3'), 'id', 'id 炸了'),
    boom(ev(4, 'b4'), 'refs', 'refs 炸了'),
    boom(ev(5, 'b5'), 'seq', 'seq 炸了'),
  ]);
  assert.deepEqual(out.facts, []);
  assert.deepEqual(out.problems.map((p) => p.seq), [1, 2, 3, 4, undefined]);
  assert.ok(out.problems[0].why.includes('body 炸了'));
  assert.ok(out.problems[1].why.includes('source 炸了'));
  assert.ok(out.problems[2].why.includes('id 炸了'));
  assert.ok(out.problems[3].why.includes('refs 炸了'));
  assert.ok(out.problems[4].why.includes('seq 炸了'));

  const events = [ev(1, 'ok')];
  Object.defineProperty(events, '1', { get() { throw new Error('entry getter failed'); } });
  events.length = 2;
  const entryOut = knowledgeFacts(events);
  assert.deepEqual(entryOut.facts.map((f) => f.id), ['ok']);
  assert.equal(entryOut.problems.length, 1);
  assert.equal(entryOut.problems[0].seq, undefined);
  assert.ok(entryOut.problems[0].why.includes('entry getter failed'));

  const revoked = Proxy.revocable(ev(1, 'rp'), {});
  revoked.revoke();
  assert.doesNotThrow(() => knowledgeFacts([revoked.proxy]));
  assert.deepEqual(knowledgeFacts([revoked.proxy]).facts, []);
  const revokedArray = Proxy.revocable([ev(1, 'ra')], {});
  revokedArray.revoke();
  assert.doesNotThrow(() => knowledgeFacts(revokedArray.proxy));
  assert.doesNotThrow(() => activeKnowledge(revokedArray.proxy));
});

test('纯函数：深冻结入参不被改；连调两次结果相同；返回的 refs 是拷贝', () => {
  const events = deepFreeze([
    ev(5, 's5', { refs: ['a', 'b'] }),
    ev(1, 's1'),
    mark(9, 'r9', ['s5']),
    ev(2, 's2'),
    mark(3, 'r3', ['s2']),
  ]);
  const snapshot = JSON.stringify(events);
  assert.deepEqual(knowledgeFacts(events), knowledgeFacts(events));
  const direct1 = knowledgeFacts(events);
  const direct2 = knowledgeFacts(events);
  assert.deepEqual(direct1, direct2);
  assert.deepEqual(activeKnowledge(events), activeKnowledge(events));
  assert.equal(JSON.stringify(events), snapshot);
  assert.notEqual(direct1.facts[0].refs, events[1].refs);
  assert.deepEqual(direct1.facts.map((f) => [f.id, f.supersededBy]), [
    ['s1', null], ['s2', 'r3'], ['s5', 'r9'],
  ]);
  direct1.facts[0].refs.push('mutated');
  direct1.facts[0].body = '改了';
  assert.deepEqual(events[1].refs, ['ev-0']);
  assert.equal(events[1].body, '事实 s1');
});
