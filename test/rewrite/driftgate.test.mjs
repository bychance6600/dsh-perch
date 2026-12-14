import test from 'node:test';
import assert from 'node:assert/strict';

import {
  GOLD_GROUPS, HARD_THRESHOLDS, DIVERGENCE_LIMIT,
  autoDivergence, compressionGate, keepsOldProfile,
} from '../../src/driftgate.js';

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

const PASS = { evidenceTraceability: 1, evidenceFreeAssertions: 0, counterevidenceRetention: 0.95 };
const passRun = (over = {}) => ({ ...PASS, ...over });
const review = (model, scores) => ({ model, scores });
const pair = (a, b) => [review('m-a', a), review('m-b', b)];
const METRICS = ['evidenceTraceability', 'evidenceFreeAssertions', 'counterevidenceRetention'];

function boom(base, key, message = 'boom') {
  const obj = { ...base };
  Object.defineProperty(obj, key, { get() { throw new Error(message); }, enumerable: true });
  return obj;
}

function revokedProxy(target) {
  const { proxy, revoke } = Proxy.revocable(target, {});
  revoke();
  return proxy;
}

test('常量：金标 5 组 / 硬阈值 / 分歧上限都冻结且原样', () => {
  assert.deepEqual([...GOLD_GROUPS], [
    'self-revision', 'coexistence', 'relationship-change', 'external-material', 'silence-refusal',
  ]);
  assert.ok(Object.isFrozen(GOLD_GROUPS));
  assert.deepEqual({ ...HARD_THRESHOLDS }, {
    evidenceTraceability: 1, evidenceFreeAssertions: 0, counterevidenceRetention: 0.95,
  });
  assert.ok(Object.isFrozen(HARD_THRESHOLDS));
  assert.equal(DIVERGENCE_LIMIT, 0.1);
});

test('全达标无 autoReviews → accept true；manualReviewRequired false；hardFailures []；keepsOldProfile false', () => {
  const out = compressionGate(passRun());
  assert.equal(out.accept, true);
  assert.equal(out.manualReviewRequired, false);
  assert.deepEqual(out.hardFailures, []);
  assert.equal(out.divergence, null);
  assert.equal(keepsOldProfile(passRun()), false);
  assert.deepEqual(Object.keys(out).sort(), ['accept', 'divergence', 'hardFailures', 'manualReviewRequired', 'reasons']);
  assert.equal('total' in out, false);
  assert.equal('score' in out, false);
});

test('每个硬指标单独失败 → 对应 hardFailures、accept false、keepsOldProfile true；total 再高也不看', () => {
  const cases = [
    ['evidenceTraceability', { evidenceTraceability: 0.99 }],
    ['evidenceFreeAssertions', { evidenceFreeAssertions: 1 }],
    ['evidenceFreeAssertions', { evidenceFreeAssertions: 0.01 }],
    ['counterevidenceRetention', { counterevidenceRetention: 0.94 }],
  ];
  for (const [metric, over] of cases) {
    for (const withTotal of [false, true]) {
      const run = passRun(withTotal ? { ...over, total: 1 } : over);
      const out = compressionGate(run);
      assert.deepEqual(out.hardFailures, [metric]);
      assert.equal(out.accept, false);
      assert.ok(out.reasons.includes(`hard:${metric}`));
      assert.equal(keepsOldProfile(run), true);
    }
  }
  const allBad = compressionGate({ evidenceTraceability: 0, evidenceFreeAssertions: 2, counterevidenceRetention: 0.5, total: 999 });
  assert.deepEqual(allBad.hardFailures, METRICS);
  assert.equal(allBad.accept, false);
});

test('分歧 0.05 → 不触发复核直接通过；0.11 → 触发复核，按 humanReview 判定', () => {
  const low = pair(
    { evidenceTraceability: 1, evidenceFreeAssertions: 0, counterevidenceRetention: 0.95 },
    { evidenceTraceability: 0.95, evidenceFreeAssertions: 0.05, counterevidenceRetention: 0.9 },
  );
  const lowOut = compressionGate(passRun({ autoReviews: low }));
  assert.ok(lowOut.divergence < 0.10);
  assert.equal(lowOut.manualReviewRequired, false);
  assert.equal(lowOut.accept, true);
  assert.equal(keepsOldProfile(passRun({ autoReviews: low })), false);

  const high = pair(
    { evidenceTraceability: 1, evidenceFreeAssertions: 0, counterevidenceRetention: 0.95 },
    { evidenceTraceability: 0.89, evidenceFreeAssertions: 0.11, counterevidenceRetention: 0.84 },
  );
  const base = passRun({ autoReviews: high });
  const noReview = compressionGate(base);
  assert.ok(noReview.divergence > 0.10);
  assert.equal(noReview.manualReviewRequired, true);
  assert.equal(noReview.accept, false);
  assert.ok(noReview.reasons.includes('manual-review-required'));
  assert.ok(noReview.reasons.includes('human-review-missing'));
  assert.equal(keepsOldProfile(base), true);

  const passed = compressionGate(passRun({ autoReviews: high, humanReview: { reviewed: true, accepted: true } }));
  assert.equal(passed.manualReviewRequired, true);
  assert.equal(passed.accept, true);
  assert.equal(passed.reasons.includes('human-review-missing'), false);
  assert.equal(keepsOldProfile(passRun({ autoReviews: high, humanReview: { reviewed: true, accepted: true } })), false);

  const rejected = compressionGate(passRun({ autoReviews: high, humanReview: { reviewed: true, accepted: false } }));
  assert.equal(rejected.accept, false);
  assert.ok(rejected.reasons.includes('human-review-not-accepted'));
  assert.equal(keepsOldProfile(passRun({ autoReviews: high, humanReview: { reviewed: true, accepted: false } })), true);

  for (const humanReview of [
    { reviewed: false, accepted: true },
    { reviewed: false },
    { reviewed: 'true', accepted: 'true' },
    { accepted: true },
    undefined, null, 'yes', [],
  ]) {
    const out = compressionGate(passRun({ autoReviews: high, humanReview }));
    assert.equal(out.accept, false, `humanReview=${JSON.stringify(humanReview)} 不该放行`);
    assert.ok(out.reasons.includes('human-review-missing'), `humanReview=${JSON.stringify(humanReview)}`);
    assert.ok(out.reasons.includes('manual-review-required'));
    assert.equal(keepsOldProfile(passRun({ autoReviews: high, humanReview })), true);
  }
  for (const humanReview of [{ reviewed: true, accepted: 1 }, { reviewed: true, accepted: 'true' }, { reviewed: true }]) {
    const out = compressionGate(passRun({ autoReviews: high, humanReview }));
    assert.equal(out.accept, false, `humanReview=${JSON.stringify(humanReview)} 不该放行`);
    assert.ok(out.reasons.includes('human-review-not-accepted'), `humanReview=${JSON.stringify(humanReview)}`);
    assert.equal(keepsOldProfile(passRun({ autoReviews: high, humanReview })), true);
  }
});

test('autoDivergence：<2 个有效评审或非数组 → null；compressionGate 不触发复核', () => {
  for (const bad of [
    null, undefined, 'x', 42, {}, [], [review('m-a', PASS)], [review('m-a', PASS), null],
    [review('m-a', PASS), { model: 'm-b', scores: null }], [review('m-a', PASS), { model: 'm-b' }],
    [review('m-a', { evidenceTraceability: '1', evidenceFreeAssertions: NaN, counterevidenceRetention: Infinity })],
    [review('m-a', PASS), { model: 'm-b', scores: { evidenceTraceability: '1', evidenceFreeAssertions: null } }],
  ]) {
    assert.equal(autoDivergence(bad), null);
  }
  for (const autoReviews of [null, 'x', {}, [review('m-a', PASS)]]) {
    const out = compressionGate(passRun({ autoReviews }));
    assert.equal(out.divergence, null);
    assert.equal(out.manualReviewRequired, false);
    assert.equal(out.accept, true);
  }
});

test('autoDivergence：取各指标跨模型 max-min 的最大值，忽略非数值维度', () => {
  assert.equal(autoDivergence(pair(
    { evidenceTraceability: 1, evidenceFreeAssertions: 0, counterevidenceRetention: 0.95 },
    { evidenceTraceability: 1, evidenceFreeAssertions: 0, counterevidenceRetention: 0.95 },
  )), 0);
  // 只有 counterevidenceRetention 分歧 0.2 → 取它
  const d = autoDivergence(pair(
    { evidenceTraceability: 1, evidenceFreeAssertions: 0, counterevidenceRetention: 0.95 },
    { evidenceTraceability: 1, evidenceFreeAssertions: 0, counterevidenceRetention: 0.75 },
  ));
  assert.ok(Math.abs(d - 0.2) < 1e-9);
  // 两模型只在共有维度上比较；单模型维度不参与
  const partial = autoDivergence([
    review('m-a', { evidenceTraceability: 1 }),
    review('m-b', { evidenceTraceability: 0.8, counterevidenceRetention: 0.3 }),
  ]);
  assert.ok(Math.abs(partial - 0.2) < 1e-9);
  // 三模型取全局 max-min
  const three = autoDivergence([
    review('m-a', { evidenceTraceability: 0.9 }),
    review('m-b', { evidenceTraceability: 1 }),
    review('m-c', { evidenceTraceability: 0.7 }),
  ]);
  assert.ok(Math.abs(three - 0.3) < 1e-9);
});

test('缺失硬指标字段 → 对应 hardFailures 不抛；坏输入不抛', () => {
  const missing = compressionGate({});
  assert.deepEqual(missing.hardFailures, METRICS);
  assert.equal(missing.accept, false);
  assert.deepEqual(compressionGate({ evidenceTraceability: 1 }).hardFailures, ['evidenceFreeAssertions', 'counterevidenceRetention']);
  assert.deepEqual(compressionGate({ ...PASS, counterevidenceRetention: undefined }).hardFailures, ['counterevidenceRetention']);
  assert.deepEqual(compressionGate({ ...PASS, evidenceTraceability: NaN }).hardFailures, ['evidenceTraceability']);
  assert.deepEqual(compressionGate({ ...PASS, evidenceFreeAssertions: -0 }).hardFailures, []);
  assert.deepEqual(compressionGate({ ...PASS, evidenceFreeAssertions: '0' }).hardFailures, ['evidenceFreeAssertions']);
  assert.deepEqual(compressionGate({ ...PASS, evidenceFreeAssertions: -0.01 }).hardFailures, ['evidenceFreeAssertions']);
  assert.deepEqual(compressionGate({ ...PASS, evidenceTraceability: 1.2 }).hardFailures, []);

  for (const bad of [null, undefined, 'x', 42, [], [PASS], revokedProxy(passRun()), () => {}]) {
    let out;
    assert.doesNotThrow(() => { out = compressionGate(bad); });
    assert.equal(out.accept, false);
    assert.equal('total' in out, false);
    assert.equal('score' in out, false);
    assert.equal(keepsOldProfile(bad), true);
  }
  for (const metric of METRICS) {
    const run = boom(passRun(), metric);
    assert.doesNotThrow(() => compressionGate(run));
    assert.ok(compressionGate(run).hardFailures.includes(metric));
  }
  const boomHuman = boom(passRun({ autoReviews: [] }), 'humanReview');
  assert.equal(compressionGate(boomHuman).accept, true);
  const boomReviews = boom(passRun(), 'autoReviews');
  assert.equal(compressionGate(boomReviews).divergence, null);
});

test('autoDivergence 对坏输入永不抛：稀疏 / getter 抛错 / 撤销 Proxy', () => {
  const sparse = [];
  sparse.length = 3;
  sparse[0] = review('m-a', PASS);
  assert.equal(autoDivergence(sparse), null);

  const boomElement = [review('m-a', PASS), boom(review('m-b', PASS), 'scores')];
  assert.equal(autoDivergence(boomElement), null);
  // 单个维度 getter 抛错只丢那一维，其余维度照常比：两模型其余维度一致 → 0
  const boomScores = [review('m-a', PASS), review('m-b', boom(PASS, 'evidenceTraceability'))];
  assert.equal(autoDivergence(boomScores), 0);

  const arr = [review('m-a', PASS), review('m-b', PASS)];
  const { proxy, revoke } = Proxy.revocable(arr, {});
  revoke();
  assert.equal(autoDivergence(proxy), null);
  assert.equal(autoDivergence(revokedProxy({})), null);
  assert.equal(autoDivergence([review('m-a', PASS), revokedProxy(review('m-b', PASS))]), null);
});

test('纯函数：深冻结入参不抛、两次一致、入参未被改写', () => {
  const input = deepFreeze(passRun({
    total: 1,
    autoReviews: pair(
      { evidenceTraceability: 1, evidenceFreeAssertions: 0, counterevidenceRetention: 0.95 },
      { evidenceTraceability: 0.95, evidenceFreeAssertions: 0.05, counterevidenceRetention: 0.9 },
    ),
    humanReview: { reviewed: true, accepted: true },
  }));
  const snapshot = JSON.stringify(input);
  const first = compressionGate(input);
  const second = compressionGate(input);
  assert.deepEqual(first, second);
  assert.equal(JSON.stringify(input), snapshot);
  assert.equal(keepsOldProfile(input), keepsOldProfile(input));
  assert.equal(keepsOldProfile(deepFreeze(passRun())), false);
  const frozenReviews = deepFreeze(pair(PASS, { ...PASS, evidenceTraceability: 0.5 }));
  assert.doesNotThrow(() => autoDivergence(frozenReviews));
  assert.equal(autoDivergence(frozenReviews), 0.5);
});
