import test from 'node:test';
import assert from 'node:assert/strict';

import { entityNames, cooccurrence, resolveL2 } from '../../src/l2.js';
import { isPerchError } from '../../src/errors.js';

const TS = '2026-12-14T10:00:00+08:00';
const make = (seq, id, tags) => ({ seq, id, ts: TS, tags });

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

function boom(base, key) {
  const event = { ...base };
  Object.defineProperty(event, key, { get() { throw new Error('boom'); }, enumerable: true });
  return event;
}

function revokedProxy(target) {
  const { proxy, revoke } = Proxy.revocable(target, {});
  revoke();
  return proxy;
}

const badArg = (fn) => assert.throws(fn, (err) => isPerchError(err) && err.code === 'E_BAD_ARGUMENT');

const E = {
  rabbitBone: make(1, 'a', ['entity:兔子', 'entity:骨头']), rabbitGrass: make(2, 'b', ['entity:兔子', 'entity:草地']),
  rabbitOnly: make(3, 'c', ['entity:兔子']),
};

test('entityNames：entity:<name> 保序去重、trim 后非空、坏输入永不抛', () => {
  assert.deepEqual(entityNames(make(1, 'x', ['entity:兔子', '别的', 'entity:骨头', 'entity:兔子'])), ['兔子', '骨头']);
  assert.deepEqual(entityNames(make(2, 'x', ['entity:', 'entity:   ', 'entity:  兔子 ', 'entity:骨头'])), ['  兔子 ', '骨头']);
  assert.deepEqual(entityNames(make(3, 'x', ['entity:兔子', 42, null, {}, 'ENTITY:骨头'])), ['兔子']);
  for (const bad of [null, undefined, 42, 'entity:兔子', {}, [], { seq: 1, tags: 'entity:兔子' }]) assert.deepEqual(entityNames(bad), []);
  assert.deepEqual(entityNames(boom({ seq: 1, tags: ['entity:兔子'] }, 'tags')), []);
  assert.deepEqual(entityNames({ seq: 1, tags: [revokedProxy(['entity:兔子'])] }), []);
  assert.deepEqual(entityNames(revokedProxy({ seq: 1, tags: ['entity:兔子'] })), []);
});

test('cooccurrence：节点按事件条数、边 a<b 去重计数、lastSeq 取 max', () => {
  const events = [
    make(1, 'a', ['entity:兔子', 'entity:骨头']),
    make(2, 'b', ['entity:兔子', 'entity:草地']),
    make(3, 'c', ['entity:兔子']),
    make(5, 'd', ['entity:兔子', 'entity:兔子', 'entity:骨头']),
  ];
  const graph = cooccurrence(events);
  assert.deepEqual(graph.nodes, [
    { name: '兔子', count: 4 }, { name: '草地', count: 1 }, { name: '骨头', count: 2 },
  ]);
  assert.deepEqual(graph.edges, [
    { a: '兔子', b: '草地', count: 1, lastSeq: 2 },
    { a: '兔子', b: '骨头', count: 2, lastSeq: 5 },
  ]);
  assert.deepEqual(graph.problems, []);
});

test('cooccurrence：同事件重复实体不重复连边；a<b 普通字符串序', () => {
  const graph = cooccurrence([make(1, 'a', ['entity:乙', 'entity:甲', 'entity:甲', 'entity:乙'])]);
  assert.deepEqual(graph.nodes, [{ name: '乙', count: 1 }, { name: '甲', count: 1 }]);
  assert.equal(graph.edges.length, 1);
  const edge = graph.edges[0];
  assert.ok(edge.a < edge.b);
  assert.equal(edge.count, 1);
  assert.equal(edge.lastSeq, 1);
});

test('cooccurrence：坏条目进 problems 跳过，稀疏数组不抛，不改入参、深冻结可重复', () => {
  const events = [E.rabbitBone, null, undefined, { seq: 1.5, tags: ['entity:兔子'] }, { seq: '2', tags: ['entity:兔子'] }, 7];
  const before = JSON.stringify(events);
  const graph = cooccurrence(events);
  assert.equal(JSON.stringify(events), before);
  assert.deepEqual(graph.nodes, [{ name: '兔子', count: 1 }, { name: '骨头', count: 1 }]);
  assert.deepEqual(graph.problems.map((p) => p.seq), [undefined, undefined, 1.5, '2', undefined]);
  assert.deepEqual(cooccurrence([boom({ seq: 4, tags: ['entity:兔子'] }, 'seq')]), {
    nodes: [], edges: [], problems: [{ seq: undefined, why: '事件属性读取失败：boom' }],
  });

  const sparse = [];
  sparse[2] = E.rabbitBone;
  const sparseGraph = cooccurrence(sparse);
  assert.deepEqual(sparseGraph.nodes, [{ name: '兔子', count: 1 }, { name: '骨头', count: 1 }]);
  assert.equal(sparseGraph.problems.length, 2);

  const frozen = deepFreeze([E.rabbitBone, E.rabbitGrass]);
  assert.deepEqual(cooccurrence(frozen), cooccurrence(frozen));
  assert.deepEqual(cooccurrence(null), { nodes: [], edges: [], problems: [] });
  assert.deepEqual(cooccurrence(revokedProxy([E.rabbitBone])), { nodes: [], edges: [], problems: [] });
});

test('resolveL2：query 里子串命中的实体作锚，候选须 ≥2 实体且含锚，seq 降序', () => {
  const events = [E.rabbitBone, E.rabbitGrass, E.rabbitOnly];
  const before = JSON.stringify(events);
  const out = resolveL2({ events, query: '上次跟兔子一起出来的那个东西' });
  assert.equal(JSON.stringify(events), before);
  assert.equal(out.layer, 'L2');
  assert.deepEqual(out.anchorEntities, ['兔子']);
  assert.equal(out.abstained, false);
  assert.equal(out.reason, null);
  assert.deepEqual(out.results, [
    { seq: 2, id: 'b', ts: TS, layer: 'L2', entities: ['兔子', '草地'] },
    { seq: 1, id: 'a', ts: TS, layer: 'L2', entities: ['兔子', '骨头'] },
  ]);
  for (const r of out.results) {
    assert.equal(r.layer, 'L2');
    assert.deepEqual(r.entities, [...new Set(r.entities)].sort());
  }
});

test('resolveL2：排序 seq 降序 → id 升序（普通比较），非字符串 id 保序，limit 截断', () => {
  const events = [
    make(5, 'b', ['entity:兔子', 'entity:骨头']),
    make(5, 'a', ['entity:兔子', 'entity:草地']),
    make(5, 7, ['entity:兔子', 'entity:骨头']),
    make(4, 'z', ['entity:兔子', 'entity:骨头']),
  ];
  assert.deepEqual(resolveL2({ events, query: '兔子', limit: 2 }).results.map((r) => [r.seq, r.id]), [[5, 'a'], [5, 'b']]);
  assert.deepEqual(resolveL2({ events, query: '兔子' }).results.map((r) => [r.seq, r.id]), [[5, 'a'], [5, 'b'], [5, 7], [4, 'z']]);
  assert.deepEqual(resolveL2({ events, query: '兔子', limit: 0 }), {
    layer: 'L2', results: [], abstained: true, reason: 'no-hops', anchorEntities: ['兔子'],
  });
});

test('resolveL2：多锚按 name 升序；无实体 no-entity；有锚无共现 no-hops', () => {
  const multi = resolveL2({ events: [E.rabbitBone], query: '骨头和兔子' });
  assert.deepEqual(multi.anchorEntities, ['兔子', '骨头']);
  assert.equal(multi.results.length, 1);
  assert.deepEqual(resolveL2({ events: [E.rabbitBone], query: '面包' }), {
    layer: 'L2', results: [], abstained: true, reason: 'no-entity', anchorEntities: [],
  });
  assert.deepEqual(resolveL2({ events: [E.rabbitOnly], query: '兔子' }), {
    layer: 'L2', results: [], abstained: true, reason: 'no-hops', anchorEntities: ['兔子'],
  });
});

test('resolveL2：limit 非法抛 E_BAD_ARGUMENT；坏 events/query 不抛进 no-entity', () => {
  for (const limit of [-1, 1.5, NaN, '3', Infinity, null]) {
    badArg(() => resolveL2({ events: [E.rabbitBone], query: '兔子', limit }));
  }
  for (const bad of [
    { events: null, query: '兔子' },
    { events: [E.rabbitBone], query: 123 },
    { events: 'x', query: '兔子' },
    { events: revokedProxy([E.rabbitBone]), query: '兔子' },
    null,
  ]) {
    assert.deepEqual(resolveL2(bad), {
      layer: 'L2', results: [], abstained: true, reason: 'no-entity', anchorEntities: [],
    });
  }
});

test('resolveL2：坏条目/getter 抛错/稀疏数组不抛，不改入参', () => {
  const events = [E.rabbitBone, null, boom({ seq: 9, id: 'x', ts: TS, tags: ['entity:兔子', 'entity:骨头'] }, 'tags')];
  const sparse = [];
  sparse[1] = E.rabbitGrass;
  const frozen = deepFreeze([E.rabbitBone, E.rabbitGrass]);
  assert.deepEqual(resolveL2({ events: frozen, query: '兔子' }), resolveL2({ events: frozen, query: '兔子' }));
  assert.deepEqual(resolveL2({ events, query: '兔子' }).results.map((r) => r.seq), [1]);
  assert.deepEqual(resolveL2({ events: sparse, query: '兔子' }).results.map((r) => r.seq), [2]);
});
