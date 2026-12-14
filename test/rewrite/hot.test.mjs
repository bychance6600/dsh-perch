import test from 'node:test';
import assert from 'node:assert/strict';

import { scanHotEntities } from '../../src/hot.js';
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

test('命中：消息含标签实体名 → hits 带该实体与相关事件；不含/空/非字符串 → hits 空', () => {
  const events = deepFreeze([
    make(1, 'e1', ['entity:兔子']),
    make(2, 'e2', ['entity:骨头']),
  ]);
  const hit = scanHotEntities(events, '兔子今天怎么样了');
  assert.deepEqual(hit.hits, [{
    entity: '兔子',
    names: ['兔子'],
    events: [{ seq: 1, id: 'e1', ts: TS }],
  }]);
  assert.deepEqual(hit.scanned, ['兔子', '骨头']);
  assert.deepEqual(hit.problems, []);
  for (const text of ['无关', '', '   ', null, undefined, 123, {}]) {
    assert.deepEqual(scanHotEntities(events, text).hits, []);
  }
});

test('别名：alias 与 canonical 都能命中，组 entity 为 canonical', () => {
  const events = deepFreeze([make(1, 'm1', ['entity:母亲'])]);
  const aliases = deepFreeze({ 妈: '母亲' });

  const byAlias = scanHotEntities(events, '我妈呢', { aliases });
  assert.deepEqual(byAlias.hits, [{
    entity: '母亲',
    names: ['妈'],
    events: [{ seq: 1, id: 'm1', ts: TS }],
  }]);
  assert.deepEqual(byAlias.scanned, ['妈', '母亲']);

  const byCanonical = scanHotEntities(events, '母亲最近', { aliases });
  assert.deepEqual(byCanonical.hits, [{
    entity: '母亲',
    names: ['母亲'],
    events: [{ seq: 1, id: 'm1', ts: TS }],
  }]);

  assert.deepEqual(scanHotEntities(events, '我妈呢').hits, [], '没有别名表时 alias 不命中');

  const noEvents = scanHotEntities([], '我妈呢', { aliases });
  assert.deepEqual(noEvents.hits, [{ entity: '母亲', names: ['妈'], events: [] }]);
});

test('合并：同 canonical 的别名与标签合成一个组，names 升序，相关事件按 seq 降序', () => {
  const events = deepFreeze([
    make(1, 'm1', ['entity:母亲']),
    make(2, 'l1', ['entity:老妈']),
  ]);
  const aliases = deepFreeze({ 老妈: '母亲' });

  const out = scanHotEntities(events, '母亲和老妈', { aliases });
  assert.equal(out.hits.length, 1);
  const hit = out.hits[0];
  assert.equal(hit.entity, '母亲');
  assert.deepEqual(hit.names, ['母亲', '老妈']);
  assert.deepEqual(hit.events, [
    { seq: 2, id: 'l1', ts: TS },
    { seq: 1, id: 'm1', ts: TS },
  ]);
  assert.deepEqual(out.scanned, ['母亲', '老妈']);
});

test('排序/截断：seq 降序 → id 升序，取前 limitPerEntity 条；非法 limit 抛 E_BAD_ARGUMENT', () => {
  const events = deepFreeze([
    make(10, 'b', ['entity:兔子']),
    make(10, 'a', ['entity:兔子']),
    make(9, 'z', ['entity:兔子']),
    make(8, 'c', ['entity:兔子']),
    make(7, 'd', ['entity:兔子']),
    make(6, 'e', ['entity:兔子']),
    make(5, 'f', ['entity:兔子']),
  ]);

  const out = scanHotEntities(events, '兔子', { limitPerEntity: 5 });
  assert.deepEqual(out.hits[0].events.map((e) => `${e.seq}:${e.id}`), [
    '10:a', '10:b', '9:z', '8:c', '7:d',
  ]);
  assert.equal(scanHotEntities(events, '兔子', { limitPerEntity: 7 }).hits[0].events.length, 7);

  for (const bad of [0, -1, 1.5, NaN, '5', null, Infinity]) {
    badArg(() => scanHotEntities(events, '兔子', { limitPerEntity: bad }));
  }
  badArg(() => scanHotEntities(events, '', { limitPerEntity: 0 }), '消息为空也先校验 limit');
});

test('排序：scanned 升序去重；hits 按 entity 升序', () => {
  const events = deepFreeze([
    make(1, 'a1', ['entity:兔子', 'entity:骨头', 'entity:兔子']),
    make(2, 'a2', ['entity:草地']),
  ]);
  const aliases = deepFreeze({ 妈: '母亲' });

  const out = scanHotEntities(events, '兔子 我妈 骨头 草地', { aliases });
  assert.deepEqual(out.scanned, ['兔子', '妈', '母亲', '草地', '骨头']);
  assert.deepEqual(out.hits.map((h) => h.entity), ['兔子', '母亲', '草地', '骨头']);
  assert.deepEqual(out.hits.map((h) => h.names), [['兔子'], ['妈'], ['草地'], ['骨头']]);
  assert.deepEqual(out.hits[1].events, [], '母亲没有相关事件也照样成组');
});

test('纯函数：深冻结不抛、不改入参、两次一致、无分数字段；稀疏/getter/撤销 Proxy 不抛', () => {
  const events = deepFreeze([
    make(1, 'e1', ['entity:兔子']),
    make(2, 'e2', ['entity:骨头']),
  ]);
  const aliases = deepFreeze({ 妈: '母亲' });
  const before = JSON.stringify([events, aliases]);

  const first = scanHotEntities(events, '兔子和我妈', { aliases });
  const second = scanHotEntities(events, '兔子和我妈', { aliases });
  assert.deepEqual(first, second);
  assert.equal(JSON.stringify([events, aliases]), before, '不改入参');
  assert.deepEqual(Object.keys(first), ['hits', 'scanned', 'problems']);
  for (const hit of first.hits) {
    assert.deepEqual(Object.keys(hit), ['entity', 'names', 'events']);
    assert.equal('score' in hit, false);
    for (const e of hit.events) assert.deepEqual(Object.keys(e), ['seq', 'id', 'ts']);
  }

  const sparse = [];
  sparse[1] = make(3, 's1', ['entity:兔子']);
  const sparseOut = scanHotEntities(sparse, '兔子');
  assert.equal(sparseOut.hits.length, 1);
  assert.deepEqual(sparseOut.hits[0].events, [{ seq: 3, id: 's1', ts: TS }]);
  assert.equal(sparseOut.problems.length, 1, '空位记一条 problem');

  const badSeq = [boom(make(4, 'b1', ['entity:兔子']), 'seq')];
  const badSeqOut = scanHotEntities(badSeq, '兔子');
  assert.deepEqual(badSeqOut.hits, []);
  assert.equal(badSeqOut.problems.length, 1);

  const badTags = [boom(make(5, 'b2', ['entity:兔子']), 'tags')];
  assert.doesNotThrow(() => scanHotEntities(badTags, '兔子'));

  const badAliases = {};
  Object.defineProperty(badAliases, '妈', { enumerable: true, get() { throw new Error('boom'); } });
  assert.doesNotThrow(() => scanHotEntities(events, '我妈', { aliases: badAliases }));

  assert.deepEqual(scanHotEntities(revokedProxy([]), '兔子'), { hits: [], scanned: [], problems: [] });
  assert.deepEqual(scanHotEntities(revokedProxy([make(1, 'x', ['entity:兔子'])]), '兔子'), {
    hits: [], scanned: [], problems: [],
  });
  assert.deepEqual(scanHotEntities([], '兔子', { aliases: revokedProxy({ 妈: '母亲' }) }), {
    hits: [], scanned: [], problems: [],
  });
});
