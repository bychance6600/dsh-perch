import test from 'node:test';
import assert from 'node:assert/strict';

import { retrievalTrace, conflictFacts, claimStance } from '../../src/pastcheck.js';
import { isPerchError } from '../../src/errors.js';

const TS = '2026-12-14T10:00:00+08:00';
const ev = (seq, id, body, tags = []) => ({ seq, id, ts: TS, body, tags });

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

const RESULT = { results: [{ seq: 1, layer: 'L0' }], abstained: false, reason: null, layersUsed: ['L0'], guesses: [] };
const EMPTY_TRACE = { results: [], abstained: true, reason: null, layersUsed: [], guesses: [], empty: true };
const EVENTS = [
  ev(1, 'a', '我在临江边上吃过面'),
  ev(2, 'b', '那天去了别处', ['entity:临江']),
  ev(3, 'c', '根本没去过', ['entity:别处']),
];

test('retrievalTrace：正常结果冻结、字段原样、浅拷贝且不改入参', () => {
  const before = JSON.stringify(RESULT);
  const trace = retrievalTrace('临江', RESULT);
  assert.deepEqual(trace, { query: '临江', ...RESULT, empty: false });
  assert.equal(JSON.stringify(RESULT), before);
  assert.notEqual(trace.results, RESULT.results);
  assert.notEqual(trace.layersUsed, RESULT.layersUsed);
  assert.notEqual(trace.guesses, RESULT.guesses);
  for (const part of [trace, trace.results, trace.layersUsed, trace.guesses]) {
    assert.equal(Object.isFrozen(part), true);
  }
  assert.equal(trace.empty, false);
  assert.equal('score' in trace, false);
  assert.equal('score' in trace.results[0], false);
  assert.throws(() => { trace.results = []; }, TypeError);
  assert.throws(() => { trace.results.push({ seq: 2 }); }, TypeError);
  assert.throws(() => { trace.layersUsed[0] = 'L9'; }, TypeError);
});

test('retrievalTrace：空结果也可见（empty + abstained），坏 result → 空痕迹冻结且不抛', () => {
  const trace = retrievalTrace('x', {
    results: [], abstained: true, reason: 'no-match', layersUsed: ['L0', 'L2'], guesses: ['换词'],
  });
  assert.deepEqual(trace, {
    query: 'x', results: [], abstained: true, reason: 'no-match', layersUsed: ['L0', 'L2'], guesses: ['换词'], empty: true,
  });
  assert.equal(Object.isFrozen(trace), true);
  for (const bad of [null, undefined, [], 'x', 42, new Date(), revokedProxy({ results: [] })]) {
    const t = retrievalTrace('x', bad);
    assert.deepEqual(t, { query: 'x', ...EMPTY_TRACE });
    assert.equal(t.empty, true);
    assert.equal(t.abstained, true);
    assert.equal(Object.isFrozen(t), true);
    assert.equal(Object.isFrozen(t.results), true);
  }
  assert.equal(retrievalTrace(42, null).query, '');
});

test('retrievalTrace：字段类型不对按契约兜底，getter 抛错 / 撤销 Proxy 字段 / 稀疏数组不抛', () => {
  const weird = { results: 'not-array', abstained: 'yes', reason: 42, layersUsed: { 0: 'L0' }, guesses: null };
  assert.deepEqual(retrievalTrace(7, weird), { query: '', ...EMPTY_TRACE, abstained: true });
  const zero = retrievalTrace('q', { results: [{ seq: 1 }], abstained: 0, reason: 'r', layersUsed: ['L0'], guesses: [] });
  assert.equal(zero.abstained, false);
  assert.equal(zero.empty, false);
  assert.equal(zero.reason, 'r');

  const sparse = [];
  sparse[2] = { seq: 3 };
  const sparseTrace = retrievalTrace('q', { results: sparse, abstained: false, reason: null, layersUsed: ['L0'], guesses: [] });
  assert.equal(sparseTrace.empty, false);
  assert.equal(sparseTrace.results.length, 3);
  assert.equal(Object.isFrozen(sparseTrace.results), true);

  const g = boom({ results: [], abstained: false, reason: 'r', layersUsed: ['L0'], guesses: [] }, 'results');
  const gTrace = retrievalTrace('q', g);
  assert.deepEqual(gTrace.results, []);
  assert.equal(gTrace.abstained, false);
  assert.equal(gTrace.reason, 'r');
  assert.deepEqual(gTrace.layersUsed, ['L0']);
  assert.equal(Object.isFrozen(gTrace.results), true);

  const rg = retrievalTrace('q', {
    results: revokedProxy([{ seq: 1 }]), abstained: true, reason: null, layersUsed: [], guesses: [],
  });
  assert.deepEqual(rg.results, []);
  assert.equal(rg.empty, true);
  assert.equal(Object.isFrozen(rg.results), true);
});

test('conflictFacts：body 含 term 或 entityNames 含 term 命中；seq 降序 → id 升序；四键原样无 score', () => {
  const before = JSON.stringify(EVENTS);
  const out = conflictFacts(EVENTS, '临江');
  assert.deepEqual(out, {
    matches: [
      { seq: 2, id: 'b', ts: TS, body: '那天去了别处' },
      { seq: 1, id: 'a', ts: TS, body: '我在临江边上吃过面' },
    ],
    problems: [],
  });
  assert.equal(JSON.stringify(EVENTS), before);
  for (const match of out.matches) {
    assert.deepEqual(Object.keys(match), ['seq', 'id', 'ts', 'body']);
    assert.equal('score' in match, false);
  }
  const same = [ev(5, 'b', 'x'), ev(5, 'a', 'x'), ev(5, 'c', 'x'), ev(4, 'z', 'x')];
  assert.deepEqual(conflictFacts(same, 'x').matches.map((m) => [m.seq, m.id]), [[5, 'a'], [5, 'b'], [5, 'c'], [4, 'z']]);
});

test('conflictFacts：term 空/空白/非字符串 → 空；includes 大小写敏感；entityNames 精确包含', () => {
  for (const term of ['', '   ', '\t\n', null, undefined, 42, {}, []]) {
    assert.deepEqual(conflictFacts(EVENTS, term), { matches: [], problems: [] });
  }
  assert.deepEqual(conflictFacts([ev(1, 'a', 'Hello')], 'hello').matches, []);
  assert.equal(conflictFacts([ev(1, 'a', 'Hello')], 'Hello').matches.length, 1);
  assert.equal(conflictFacts([ev(1, 'a', '没事', ['entity:临江'])], '临').matches.length, 0);
  assert.equal(conflictFacts([ev(1, 'a', '没事', ['entity:临江'])], '临江').matches.length, 1);
});

test('conflictFacts：limit 截断；limit 非法抛 E_BAD_ARGUMENT；非法 limit 优先于空 term', () => {
  assert.deepEqual(conflictFacts(EVENTS, '临江', { limit: 1 }).matches.map((m) => m.seq), [2]);
  assert.deepEqual(conflictFacts(EVENTS, '临江', { limit: 0 }).matches, []);
  assert.equal(conflictFacts(EVENTS, '临江', { limit: 5 }).matches.length, 2);
  assert.equal(conflictFacts(EVENTS, '临江', undefined).matches.length, 2);
  assert.equal(conflictFacts(EVENTS, '临江', null).matches.length, 2);
  for (const limit of [-1, 1.5, NaN, '3', Infinity, null]) {
    badArg(() => conflictFacts(EVENTS, '临江', { limit }));
  }
  badArg(() => conflictFacts(EVENTS, '', { limit: -1 }));
});

test('conflictFacts：坏条目进 problems 不抛；稀疏 / getter 抛错 / 撤销 Proxy 不抛；不改入参', () => {
  const events = [
    EVENTS[0], null, 7, { seq: 1.5, id: 'x', ts: TS, body: '临江' },
    boom(ev(9, 'g', '临江'), 'body'), boom(ev(10, 'h', '临江'), 'seq'),
  ];
  const out = conflictFacts(events, '临江');
  assert.deepEqual(out.matches.map((m) => m.seq), [1]);
  assert.deepEqual(out.problems.map((p) => p.seq), [undefined, undefined, 1.5, 9, undefined]);

  const sparse = [];
  sparse[2] = ev(3, 'c', '临江');
  const sparseOut = conflictFacts(sparse, '临江');
  assert.deepEqual(sparseOut.matches.map((m) => m.seq), [3]);
  assert.equal(sparseOut.problems.length, 2);

  const arr = [ev(1, 'a', '临江')];
  Object.defineProperty(arr, 1, { get() { throw new Error('boom'); } });
  const arrOut = conflictFacts(arr, '临江');
  assert.deepEqual(arrOut.matches.map((m) => m.seq), [1]);
  assert.equal(arrOut.problems.length, 1);

  assert.deepEqual(conflictFacts(revokedProxy(EVENTS), '临江'), { matches: [], problems: [] });
  assert.deepEqual(conflictFacts([EVENTS[0], revokedProxy(ev(2, 'b', '临江'))], '临江').problems,
    [{ seq: undefined, why: '事件必须是普通对象' }]);
  assert.deepEqual(conflictFacts(null, '临江'), { matches: [], problems: [] });
});

test('claimStance：absolute / vague / 都没有 / 非字符串；两标签不互斥、不改文本、无 score', () => {
  for (const word of ['绝无此事', '从来没有', '根本没有', '绝对没有', '从没']) {
    assert.deepEqual(claimStance(`我${word}去过那里`), { absolute: true, vague: false });
  }
  for (const word of ['记不清', '不记得', '想不起来', '好像没有', '也许没有']) {
    assert.deepEqual(claimStance(`我${word}了`), { absolute: false, vague: true });
  }
  assert.deepEqual(claimStance('我去了'), { absolute: false, vague: false });
  for (const bad of [null, undefined, 42, {}, [], new String('绝无此事')]) {
    assert.deepEqual(claimStance(bad), { absolute: false, vague: false });
  }
  assert.deepEqual(claimStance('我从来没有记不清过'), { absolute: true, vague: true });
  const text = '我绝无此事';
  claimStance(text);
  assert.equal(text, '我绝无此事');
  assert.equal('score' in claimStance('我去了'), false);
});

test('纯函数：深冻结入参不抛、两次一致、稀疏/getter/撤销 Proxy 不抛、结果无 score', () => {
  const frozenResult = deepFreeze({
    results: [{ seq: 1 }], abstained: false, reason: null, layersUsed: ['L0'], guesses: [],
  });
  assert.deepEqual(retrievalTrace('q', frozenResult), retrievalTrace('q', frozenResult));
  const frozenEvents = deepFreeze([ev(1, 'a', '临江'), ev(2, 'b', '别处', ['entity:临江'])]);
  assert.deepEqual(conflictFacts(frozenEvents, '临江'), conflictFacts(frozenEvents, '临江'));
  assert.equal(conflictFacts(frozenEvents, '临江').matches.length, 2);
  assert.deepEqual(claimStance('记不清'), claimStance('记不清'));

  const sparseResult = { results: new Array(2), abstained: true, reason: null, layersUsed: [], guesses: [] };
  sparseResult.results[1] = { seq: 1 };
  assert.equal(retrievalTrace('q', sparseResult).results.length, 2);

  const badEvents = [ev(1, 'a', '临江'), revokedProxy(ev(2, 'b', '临江'))];
  assert.equal(conflictFacts(badEvents, '临江').matches.length, 1);
  assert.equal(conflictFacts(badEvents, '临江').problems.length, 1);
});
