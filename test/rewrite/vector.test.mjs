import test from 'node:test';
import assert from 'node:assert/strict';

import { cosine, rerankL1 } from '../../src/vector.js';

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

/** 与 rankL0(...).results 同形状的一条候选。 */
function hit(seq, over = {}) {
  return { seq, id: `e${seq}`, score: 1, layer: 'L0', ts: '2026-12-14T10:00:00.000Z', ...over };
}

function event(seq, body) {
  return { seq, id: `e${seq}`, body, ts: '2026-12-14T10:00:00.000Z' };
}

/** 按文本里出现的关键字给 3 维向量。 */
const embed = (text) => ['猫', '狗', '鱼'].map((w) => (text.includes(w) ? 1 : 0));

function assertNear(actual, expected) {
  assert.equal(typeof actual, 'number');
  assert.ok(Math.abs(actual - expected) < 1e-12, `期望 ${expected}，实际 ${actual}`);
}

function assertDegraded(out, hits) {
  assert.equal(out.degraded, true);
  assert.equal(typeof out.reason, 'string');
  assert.ok(out.reason.length > 0);
  assert.deepEqual(out.results.map((r) => r.seq), hits.map((h) => h.seq), '降级保持原顺序');
}

test('cosine：正常值、零向量、长度不等、非数组/含非数字 → null', () => {
  assert.equal(cosine([1, 0], [1, 0]), 1);
  assert.equal(cosine([1, 0], [0, 1]), 0);
  assertNear(cosine([1, 2], [2, 4]), 1);
  assertNear(cosine([1, 2], [-1, -2]), -1);
  assert.equal(cosine([0, 0], [1, 0]), null, '零向量无方向');
  assert.equal(cosine([1, 2], [1, 2, 3]), null, '长度不等');
  assert.equal(cosine([], []), null);
  assert.equal(cosine(null, [1]), null);
  assert.equal(cosine([1], 'x'), null);
  assert.equal(cosine([1, NaN], [1, 1]), null);
  assert.equal(cosine([1, Infinity], [1, 1]), null);
  assert.equal(cosine([1, '2'], [1, 2]), null);
  assert.equal(cosine(undefined, undefined), null);
  // 溢出/下溢回归：有限大数、有限小数都不能误判成零向量
  assert.equal(cosine([1e308, 1e308], [1e308, 1e308]), 1);
  assert.equal(cosine([1e-300, 1e-300], [1e-300, 1e-300]), 1);
  assert.equal(cosine([1e308, 0], [0, 1e308]), 0);
  assert.equal(cosine([1e308, 0], [1e308, 0]), 1);
});

test('rerankL1：按 cosine 降序重排；无事件 body 的排最后且 vectorScore 为 null', () => {
  const events = [
    event(1, '狗在叫'),
    event(2, '猫和狗'),
    event(3, '猫在窗台'),
    event(4, '今天下雨'),
    // seq 5 没有事件
  ];
  const hits = [hit(1), hit(2), hit(3), hit(4), hit(5)];
  const out = rerankL1({ events, hits, query: '猫', embed });

  assert.equal(out.degraded, false);
  assert.equal(out.reason, null);
  assert.deepEqual(out.results.map((r) => r.seq), [3, 2, 1, 4, 5]);
  assertNear(out.results[0].vectorScore, 1);
  assertNear(out.results[1].vectorScore, Math.SQRT1_2);
  assertNear(out.results[2].vectorScore, 0);
  assert.equal(out.results[3].vectorScore, null, '无字面重叠（零向量）→ null');
  assert.equal(out.results[4].vectorScore, null, '找不到事件 → null');
});

test('rerankL1：只重排——seq 集合与条数同 hits，layer 保持 L0，每条 rerankedBy:L1，原字段保留', () => {
  const events = [event(1, '狗'), event(2, '猫和狗'), event(3, '猫在窗台')];
  const hits = [
    hit(1, { score: 2.5, ts: '2026-12-01T00:00:00.000Z' }),
    hit(2, { score: 1.5 }),
    hit(3, { score: 3 }),
  ];
  const out = rerankL1({ events, hits, query: '猫', embed });

  assert.equal(out.results.length, hits.length);
  assert.deepEqual(new Set(out.results.map((r) => r.seq)), new Set(hits.map((h) => h.seq)));
  for (const r of out.results) {
    assert.equal(r.layer, 'L0');
    assert.equal(r.rerankedBy, 'L1');
    const orig = hits.find((h) => h.seq === r.seq);
    assert.equal(r.id, orig.id);
    assert.equal(r.score, orig.score);
    assert.equal(r.ts, orig.ts);
    assert.ok('vectorScore' in r);
  }
});

test('rerankL1：同分保持原相对顺序；无分 hit 之间也保持原相对顺序', () => {
  // 两条都是 0 分（不含猫、狗、鱼之外的维度相同：都只含“鱼”→ cos 0）
  const events = [event(1, '鱼'), event(2, '鱼也在'), event(3, '没有关键字'), event(4, '也没有')];
  const hits = [hit(1), hit(2), hit(3), hit(4), hit(9)];
  const out = rerankL1({ events, hits, query: '猫', embed });

  // 1、2 同分 0；3、4 零向量无分；9 无事件无分 → 后三个按原顺序 3,4,9
  assert.deepEqual(out.results.map((r) => r.seq), [1, 2, 3, 4, 9]);
  assertNear(out.results[0].vectorScore, 0);
  assertNear(out.results[1].vectorScore, 0);
  assert.equal(out.results[2].vectorScore, null);
  assert.equal(out.results[3].vectorScore, null);
  assert.equal(out.results[4].vectorScore, null);
});

test('rerankL1：hits 为空 → results 为空（不造答案）', () => {
  const out = rerankL1({ events: [event(1, '猫')], hits: [], query: '猫', embed });
  assert.deepEqual(out.results, []);
  assert.equal(out.degraded, false);
});

test('rerankL1：降级——embed 不是函数 / 抛错 / 非法向量 → 原顺序 + degraded + reason', () => {
  const events = [event(1, '狗'), event(2, '猫在窗台')];
  const hits = [hit(1), hit(2)];

  const noFn = rerankL1({ events, hits, query: '猫', embed: 'nope' });
  assertDegraded(noFn, hits);
  assertDegraded(rerankL1({ events, hits, query: '猫' }), hits);

  const queryThrows = rerankL1({
    events, hits, query: '猫',
    embed: () => { throw new Error('模型挂了'); },
  });
  assertDegraded(queryThrows, hits);

  const bodyThrows = rerankL1({
    events, hits, query: '猫',
    embed: (text) => {
      if (text === '猫') return [1, 0];
      throw new Error('body 挂了');
    },
  });
  assertDegraded(bodyThrows, hits);

  const queryNaN = rerankL1({ events, hits, query: '猫', embed: () => [NaN] });
  assertDegraded(queryNaN, hits);

  const bodyIllegal = rerankL1({
    events, hits, query: '猫',
    embed: (text) => (text === '猫' ? [1, 0] : ['不是数字']),
  });
  assertDegraded(bodyIllegal, hits);

  const bodyEmpty = rerankL1({
    events, hits, query: '猫',
    embed: (text) => (text === '猫' ? [1, 0] : []),
  });
  assertDegraded(bodyEmpty, hits);

  // 降级结果是新拷贝，不改入参
  assert.notEqual(queryThrows.results, hits);
  assert.notEqual(queryThrows.results[0], hits[0]);
  assert.equal('rerankedBy' in hits[0], false);
});

test('rerankL1：坏 events/hits 不抛，回空结果 + degraded + reason', () => {
  const cases = [
    { events: null, hits: [hit(1)], query: '猫', embed },
    { events: 'x', hits: [hit(1)], query: '猫', embed },
    { events: [event(1, '猫')], hits: null, query: '猫', embed },
    { events: [event(1, '猫')], hits: 'x', query: '猫', embed },
    { events: null, hits: null, query: '猫', embed },
  ];
  for (const input of cases) {
    let out;
    assert.doesNotThrow(() => { out = rerankL1(input); });
    assert.deepEqual(out.results, []);
    assert.equal(out.degraded, true);
    assert.equal(typeof out.reason, 'string');
  }
  assert.doesNotThrow(() => rerankL1(null));
  assert.doesNotThrow(() => rerankL1());
  assert.deepEqual(rerankL1(undefined).results, []);
  assert.deepEqual(rerankL1('x').results, []);

  // 读取入参属性就抛错的 getter：同样不抛，回空结果 + degraded + reason
  const throwingInputs = [
    { get hits() { throw new Error('hits getter'); } },
    { get events() { throw new Error('events getter'); } },
    { get query() { throw new Error('query getter'); } },
    { get embed() { throw new Error('embed getter'); } },
  ];
  for (const input of throwingInputs) {
    let out;
    assert.doesNotThrow(() => { out = rerankL1(input); });
    assert.deepEqual(out.results, []);
    assert.equal(out.degraded, true);
    assert.equal(typeof out.reason, 'string');
  }
});

test('rerankL1：纯函数——深冻结入参不抛、两次一致、入参未被改', () => {
  const events = deepFreeze([event(1, '狗在叫'), event(2, '猫和狗'), event(3, '猫在窗台')]);
  const hits = deepFreeze([hit(1), hit(2), hit(3)]);
  const snapshot = JSON.stringify({ events, hits });

  let out1;
  let out2;
  assert.doesNotThrow(() => {
    out1 = rerankL1({ events, hits, query: '猫', embed });
    out2 = rerankL1({ events, hits, query: '猫', embed });
  });
  assert.deepEqual(out1, out2);
  assert.equal(JSON.stringify({ events, hits }), snapshot, '入参未被改');
  assert.deepEqual(out1.results.map((r) => r.seq), [3, 2, 1]);
  assert.equal(hits.some((h) => 'vectorScore' in h || 'rerankedBy' in h), false);
});
