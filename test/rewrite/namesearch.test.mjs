import test from 'node:test';
import assert from 'node:assert/strict';

import { nameSearch, nameSearchWithIntent, intentOf } from '../../src/namesearch.js';
import { isPerchError } from '../../src/errors.js';

const TS = '2026-12-14T10:00:00+08:00';
const make = (seq, id, body, tags) => ({ seq, id, ts: TS, body, ...(tags === undefined ? {} : { tags }) });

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

test('命中：body 含 term 或 entity:<term>，seq 降序，layer 为 name', () => {
  const events = [
    { seq: 1, id: 'e1', body: '我叫小明', ts: TS },
    { seq: 2, id: 'e2', body: '无关', tags: ['entity:小明'] },
  ];
  const before = JSON.stringify(events);
  const out = nameSearch(events, '小明');
  assert.equal(JSON.stringify(events), before);
  assert.equal(out.term, '小明');
  assert.deepEqual(out.hits, [
    { seq: 2, id: 'e2', ts: undefined, layer: 'name' },
    { seq: 1, id: 'e1', ts: TS, layer: 'name' },
  ]);
  assert.equal(out.mentions, 2);
  assert.equal(out.distinctEntities, 1);
  assert.equal(out.intent, null);
  assert.deepEqual(out.problems, []);
  assert.deepEqual(nameSearch(events, '小名').hits, []);
  // entityNames 恰含 term：entity:小明同学 不算命中 '小明'；大小写敏感
  assert.deepEqual(nameSearch([{ seq: 1, id: 'x', tags: ['entity:小明同学'] }], '小明').hits, []);
  assert.deepEqual(nameSearch([{ seq: 1, id: 'y', body: 'XiaoMing' }], 'xiaoming').hits, []);
});

test('截断：hits 按 limit 截断，mentions 是截断前条数；limit 0；limit 非法抛 E_BAD_ARGUMENT', () => {
  const events = [1, 2, 3, 4, 5].map((n) => make(n, `e${n}`, '大家都叫小明'));
  const before = JSON.stringify(events);
  const two = nameSearch(events, '小明', { limit: 2 });
  assert.deepEqual(two.hits.map((h) => h.seq), [5, 4]);
  assert.equal(two.mentions, 5);
  assert.equal(JSON.stringify(events), before);
  const zero = nameSearch(events, '小明', { limit: 0 });
  assert.deepEqual(zero.hits, []);
  assert.equal(zero.mentions, 5);
  assert.equal(zero.distinctEntities, 1);
  assert.equal(nameSearch(events, '小明').hits.length, 5);
  for (const limit of [-1, 1.5, NaN, '3', Infinity, null]) {
    badArg(() => nameSearch(events, '小明', { limit }));
  }
});

test('多重性：命中事件里其它实体名去重 + term 自己；无其它实体仍为 1', () => {
  const withOther = [
    make(1, 'a', '小明在这', ['entity:小明', 'entity:画眉']),
    make(2, 'b', '又说小明', ['entity:小明', 'entity:画眉']),
  ];
  assert.equal(nameSearch(withOther, '小明').distinctEntities, 2);
  const withTwoOthers = [
    make(1, 'a', '小明和画眉和八哥', ['entity:小明', 'entity:画眉', 'entity:八哥']),
    make(2, 'b', '无关', ['entity:白鹭']),
  ];
  const multi = nameSearch(withTwoOthers, '小明');
  assert.equal(multi.distinctEntities, 3);
  assert.equal(multi.mentions, 1);
  const onlySelf = [make(1, 'c', '我叫小明', ['entity:小明'])];
  assert.equal(nameSearch(onlySelf, '小明').distinctEntities, 1);
  const bodyOnly = [make(1, 'd', '我叫小明')];
  assert.equal(nameSearch(bodyOnly, '小明').distinctEntities, 1);
  const noHits = [make(1, 'e', '没有命中', ['entity:白鹭'])];
  const none = nameSearch(noHits, '小明');
  assert.deepEqual(none.hits, []);
  assert.equal(none.mentions, 0);
  assert.equal(none.distinctEntities, 1);
});

test('term 空/空白/非字符串 → 全空不抛；intent 保存与 null', () => {
  const events = [make(1, 'e1', '我叫小明', ['entity:小明'])];
  for (const term of ['', '   ', null, undefined, 42, {}, []]) {
    assert.deepEqual(nameSearch(events, term, { intent: '看看有没有人在说小明' }), {
      term: '', hits: [], mentions: 0, distinctEntities: 0, intent: null, problems: [],
    });
  }
  const kept = nameSearch(events, '小明', { intent: '看看有没有人在说小明' });
  assert.equal(kept.intent, '看看有没有人在说小明');
  assert.equal(nameSearch(events, '小明', { intent: '  看看有没有人在说小明  ' }).intent, '看看有没有人在说小明');
  for (const intent of ['', '   ', null, 42, undefined]) {
    assert.equal(nameSearch(events, '小明', { intent }).intent, null);
  }
});

test('nameSearchWithIntent 等价；intentOf 只回 term 与 intent；坏输入回 null', () => {
  const events = [make(1, 'e1', '我叫小明', ['entity:小明'])];
  const viaHelper = nameSearchWithIntent(events, '小明', '看看有没有人在说小明', { limit: 1 });
  const direct = nameSearch(events, '小明', { ...{ limit: 1 }, intent: '看看有没有人在说小明' });
  assert.deepEqual(viaHelper, direct);
  assert.deepEqual(
    nameSearchWithIntent(events, '小明', null),
    nameSearch(events, '小明', { intent: null }),
  );
  assert.deepEqual(intentOf(viaHelper), { term: '小明', intent: '看看有没有人在说小明' });
  assert.deepEqual(intentOf(nameSearch(events, '小明')), { term: '小明', intent: null });
  for (const bad of [null, undefined, 42, 'x', [], boom({ term: '小明', intent: '为什么' }, 'intent'), revokedProxy({ term: '小明', intent: '为什么' })]) {
    assert.deepEqual(intentOf(bad), { term: null, intent: null });
  }
  assert.deepEqual(intentOf({}), { term: null, intent: null });
});

test('结果无分数/无告警/无判断字段', () => {
  const out = nameSearch([make(1, 'e1', '小明', ['entity:小明', 'entity:画眉'])], '小明', { intent: '只想看看' });
  assert.deepEqual(Object.keys(out).sort(), ['distinctEntities', 'hits', 'intent', 'mentions', 'problems', 'term']);
  assert.deepEqual(Object.keys(out.hits[0]).sort(), ['id', 'layer', 'seq', 'ts']);
  const text = JSON.stringify(out);
  for (const banned of ['score', 'alert', 'warning', 'fakePositive', 'confidence', 'rank']) {
    assert.equal(text.includes(banned), false);
  }
  assert.equal(out.intent, '只想看看');
});

test('纯函数：深冻结入参不抛、两次一致；稀疏数组/getter 抛错/撤销 Proxy 不抛', () => {
  const frozen = deepFreeze([
    make(1, 'a', '我叫小明', ['entity:小明', 'entity:画眉']),
    make(2, 'b', '无关', ['entity:小明']),
  ]);
  const first = nameSearch(frozen, '小明', deepFreeze({ limit: 5, intent: '为什么搜' }));
  const second = nameSearch(frozen, '小明', deepFreeze({ limit: 5, intent: '为什么搜' }));
  assert.deepEqual(first, second);
  assert.deepEqual(first.hits.map((h) => h.seq), [2, 1]);
  assert.equal(first.distinctEntities, 2);

  const sparse = [];
  sparse[2] = make(9, 's', '我叫小明');
  const sparseOut = nameSearch(sparse, '小明');
  assert.deepEqual(sparseOut.hits.map((h) => h.seq), [9]);
  assert.equal(sparseOut.problems.length, 2);

  const badEntries = [
    null,
    undefined,
    { seq: 1.5, id: 'f', body: '我叫小明' },
    { seq: '2', id: 'g', body: '我叫小明' },
    7,
    boom({ seq: 3, id: 'h', body: '我叫小明' }, 'seq'),
    boom({ seq: 3, id: 'h', body: '我叫小明' }, 'body'),
    revokedProxy({ seq: 3, id: 'h', body: '我叫小明' }),
  ];
  const badOut = nameSearch(badEntries, '小明');
  assert.deepEqual(badOut.hits, []);
  assert.equal(badOut.problems.length, badEntries.length);

  const revokedEvents = nameSearch(revokedProxy([make(1, 'a', '我叫小明')]), '小明');
  assert.deepEqual(revokedEvents.hits, []);
  assert.equal(revokedEvents.term, '小明');
  for (const bad of [null, undefined, 'x', 42, {}]) {
    const out = nameSearch(bad, '小明');
    assert.deepEqual(out.hits, []);
    assert.equal(out.mentions, 0);
    assert.equal(out.distinctEntities, 1);
  }
  assert.deepEqual(nameSearch([make(1, 'a', '我叫小明')], '小明', null).hits.length, 1);
});
