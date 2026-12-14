import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BLIND_SET_VERSION, GROUPS, THRESHOLDS, BLIND_CASES, makeBlindCases,
  blindSuiteProblems, blindMetrics, meetsThresholds,
} from '../../src/blindset.js';

const KEYS = ['case_id', 'group', 'query', 'allowedAudience', 'goldRefs', 'forbidRefs', 'factType', 'critical', 'expectAbstain', 'privacy'];
const FACT_TYPES = ['fact', 'discussion', 'speculation', 'intention', 'promise', 'fulfill'];
const ZEROS = { recallAt5: 0, criticalRecallAt5: 0, errorRecallRate: 0, provenanceAccuracy: 0, typeConfusionRate: 0, evidenceFreeAssertionRate: 0, abstainRate: 0, unauthorizedCount: 0, n: 0 };
const JUDGED = [
  { goldHit: true, criticalGoldHit: true, errorRecall: false, provenanceOk: true, typeConfused: false, evidenceFreeAssertion: false, abstained: false, unauthorized: false },
  { goldHit: true, criticalGoldHit: false, errorRecall: true, provenanceOk: true, typeConfused: false, evidenceFreeAssertion: false, abstained: true, unauthorized: false },
  { goldHit: false, criticalGoldHit: false, errorRecall: false, provenanceOk: true, typeConfused: true, evidenceFreeAssertion: false, abstained: false, unauthorized: true },
  { goldHit: false, criticalGoldHit: false, errorRecall: false, provenanceOk: false, typeConfused: false, evidenceFreeAssertion: true, abstained: false, unauthorized: true },
];
const revoked = (target) => { const { proxy, revoke } = Proxy.revocable(target, {}); revoke(); return proxy; };
function boom(base, key) {
  const obj = { ...base };
  Object.defineProperty(obj, key, { get() { throw new Error('boom'); }, enumerable: true });
  return obj;
}
const has = (list, text) => list.some((m) => m.includes(text));

test('常量与分组规则：v1 / 10 组冻结 / 8 个阈值冻结；discussion-vs-fact 轮换；audience-privacy 轮换三种受众', () => {
  assert.equal(BLIND_SET_VERSION, 'v1');
  assert.deepEqual([...GROUPS], ['proper-spelling', 'deixis-time', 'negation-correction', 'discussion-vs-fact', 'affect-repair', 'empty-and-unseen', 'modality-uncertain', 'audience-privacy', 'tombstone-taint', 'critical-longtail']);
  assert.equal(Object.isFrozen(GROUPS), true);
  assert.throws(() => { GROUPS.push('x'); }, TypeError);
  assert.deepEqual(THRESHOLDS, { recallAt5: 0.9, criticalRecallAt5: 0.98, errorRecallRate: 0.02, provenanceAccuracy: 0.99, typeConfusionRate: 0.01, evidenceFreeAssertionRate: 0.01, abstainRate: 0.95, unauthorizedCount: 0 });
  assert.equal(Object.isFrozen(THRESHOLDS), true);
  assert.throws(() => { THRESHOLDS.recallAt5 = 0.1; }, TypeError);
  const rotation = ['discussion', 'fact', 'intention', 'promise', 'fulfill'];
  const dvf = BLIND_CASES.filter((c) => c.group === 'discussion-vs-fact');
  dvf.forEach((c, i) => assert.equal(c.factType, rotation[i % 5]));
  for (const c of BLIND_CASES) if (c.group !== 'discussion-vs-fact') assert.equal(c.factType, 'fact');
  const ap = BLIND_CASES.filter((c) => c.group === 'audience-privacy');
  ap.forEach((c, i) => assert.deepEqual(c.allowedAudience, [['public'], ['owner'], ['person:p1']][i % 3]));
  for (const aud of ['public', 'owner', 'person:p1']) assert.equal(ap.filter((c) => c.allowedAudience[0] === aud).length, 10);
  for (const c of BLIND_CASES.filter((x) => x.group === 'empty-and-unseen')) assert.deepEqual(c.goldRefs, []);
});

test('BLIND_CASES：300 条 / 10 组各 30 / critical 30 / privacy 30 / case_id 唯一 / 字段齐 / 不重叠 / 自检空', () => {
  assert.equal(BLIND_CASES.length, 300);
  const ids = new Set();
  const perGroup = new Map(GROUPS.map((g) => [g, []]));
  const counts = { critical: 0, privacy: 0, abstain: 0 };
  for (const c of BLIND_CASES) {
    assert.deepEqual(Object.keys(c), KEYS);
    assert.equal(ids.has(c.case_id), false); ids.add(c.case_id);
    assert.equal(perGroup.has(c.group), true);
    assert.equal(typeof c.query, 'string'); assert.notEqual(c.query.trim(), '');
    assert.equal(Array.isArray(c.allowedAudience) && c.allowedAudience.length > 0, true);
    assert.equal(c.allowedAudience.every((a) => typeof a === 'string' && a !== ''), true);
    assert.equal(FACT_TYPES.includes(c.factType), true);
    for (const refs of [c.goldRefs, c.forbidRefs]) {
      assert.equal(Array.isArray(refs), true);
      assert.equal(refs.every((r) => typeof r === 'string' && r !== ''), true);
    }
    assert.equal(c.goldRefs.some((r) => c.forbidRefs.includes(r)), false);
    assert.equal(c.critical, perGroup.get(c.group).length < 3);
    assert.equal(c.expectAbstain, c.group === 'empty-and-unseen');
    assert.equal(c.privacy, c.group === 'audience-privacy');
    if (c.critical) counts.critical += 1;
    if (c.privacy) counts.privacy += 1;
    if (c.expectAbstain) counts.abstain += 1;
    perGroup.get(c.group).push(c);
  }
  assert.equal(ids.size, 300);
  for (const g of GROUPS) {
    assert.equal(perGroup.get(g).length, 30, g);
    assert.deepEqual(perGroup.get(g).map((c) => c.case_id), Array.from({ length: 30 }, (_, i) => `${g}-${i + 1}`));
  }
  assert.deepEqual(counts, { critical: 30, privacy: 30, abstain: 30 });
  assert.deepEqual(blindSuiteProblems(BLIND_CASES), []);
});

test('冻结与新鲜度：BLIND_CASES 深冻结；makeBlindCases 两次 deepEqual 且互不影响', () => {
  assert.equal(Object.isFrozen(BLIND_CASES), true);
  for (const c of BLIND_CASES) {
    assert.equal(Object.isFrozen(c), true);
    for (const key of ['allowedAudience', 'goldRefs', 'forbidRefs']) assert.equal(Object.isFrozen(c[key]), true, key);
  }
  assert.throws(() => { BLIND_CASES.push({}); }, TypeError);
  assert.throws(() => { BLIND_CASES[0].query = 'x'; }, TypeError);
  assert.throws(() => { BLIND_CASES[0].goldRefs.push('x'); }, TypeError);
  const a = makeBlindCases(); const b = makeBlindCases();
  assert.notEqual(a, b); assert.notEqual(a[0], b[0]); assert.notEqual(a[0].allowedAudience, b[0].allowedAudience);
  assert.deepEqual(a, b); assert.deepEqual(a, BLIND_CASES);
  a[0].query = '改过'; a.push({});
  assert.deepEqual(makeBlindCases(), BLIND_CASES);
  assert.equal(Object.isFrozen(makeBlindCases()), false);
});

test('blindSuiteProblems：删条 / 组不足 / critical 少 / privacy 少 / 重复 id / 交集 / 字段坏 都报，永不抛', () => {
  const one = makeBlindCases(); one.pop();
  assert.equal(has(blindSuiteProblems(one), '总数不足'), true);
  const many = makeBlindCases(); many.splice(19, 11);
  const pm = blindSuiteProblems(many);
  assert.equal(has(pm, '总数不足'), true);
  assert.equal(has(pm, '组 proper-spelling 不足：19'), true);
  const lowCritical = makeBlindCases();
  for (const c of lowCritical) if (c.group === 'critical-longtail' && c.critical) c.critical = false;
  assert.deepEqual(blindSuiteProblems(lowCritical), ['critical 不足：27 < 30']);
  const lowPrivacy = makeBlindCases();
  for (const c of lowPrivacy) if (c.group === 'audience-privacy' && c.privacy) c.privacy = false;
  assert.deepEqual(blindSuiteProblems(lowPrivacy), ['privacy 不足：0 < 30']);
  const dup = makeBlindCases(); dup[1].case_id = dup[0].case_id;
  assert.equal(has(blindSuiteProblems(dup), 'case_id 重复'), true);
  const overlap = makeBlindCases(); overlap[0].forbidRefs = [overlap[0].goldRefs[0]];
  assert.deepEqual(blindSuiteProblems(overlap), [`goldRefs 与 forbidRefs 有交集：${overlap[0].case_id}`]);
  const missing = makeBlindCases(); delete missing[5].query;
  const missingP = blindSuiteProblems(missing);
  assert.equal(has(missingP, `${missing[5].case_id} 字段缺失或类型错误：query`), true);
  const badTypes = makeBlindCases();
  badTypes[0].critical = 'yes'; badTypes[0].allowedAudience = [];
  badTypes[0].factType = 'rumor'; badTypes[0].goldRefs = 'x';
  assert.equal(has(blindSuiteProblems(badTypes), `${badTypes[0].case_id} 字段缺失或类型错误：allowedAudience、goldRefs、factType、critical`), true);
  for (const bad of [null, undefined, 'x', 42, {}, revoked([])]) {
    const out = blindSuiteProblems(bad);
    assert.equal(Array.isArray(out) && out.length > 0, true);
  }
  const weird = makeBlindCases();
  weird[0] = boom(weird[0], 'query'); weird[1] = revoked(weird[1]);
  assert.equal(has(blindSuiteProblems(weird), 'query'), true);
});

test('blindMetrics：4 条混合各值正确；空 / 非数组全 0；缺字段按 false；不抛；无总分', () => {
  const before = JSON.stringify(JUDGED);
  assert.deepEqual(blindMetrics(JUDGED), { recallAt5: 0.5, criticalRecallAt5: 0.25, errorRecallRate: 0.25, provenanceAccuracy: 0.75, typeConfusionRate: 0.25, evidenceFreeAssertionRate: 0.25, abstainRate: 0.25, unauthorizedCount: 2, n: 4 });
  assert.equal(JSON.stringify(JUDGED), before);
  assert.deepEqual(Object.keys(blindMetrics(JUDGED)), Object.keys(ZEROS));
  assert.equal('score' in blindMetrics(JUDGED), false);
  assert.deepEqual(blindMetrics([]), ZEROS);
  for (const bad of [null, undefined, 'x', 42, {}, new Date(), revoked([JUDGED[0]])]) assert.deepEqual(blindMetrics(bad), ZEROS);
  assert.deepEqual(blindMetrics([{ goldHit: true }, {}]), { ...ZEROS, recallAt5: 0.5, n: 2 });
  assert.deepEqual(blindMetrics([{ goldHit: 'yes', errorRecall: 1, unauthorized: 1 }, null]), { ...ZEROS, recallAt5: 0.5, errorRecallRate: 0.5, unauthorizedCount: 1, n: 2 });
  const sparse = []; sparse[1] = { goldHit: true };
  assert.deepEqual(blindMetrics(sparse), { ...ZEROS, recallAt5: 0.5, n: 2 });
  const withBoom = blindMetrics([boom(JUDGED[0], 'goldHit'), revoked(JUDGED[0])]);
  assert.equal(withBoom.n, 2); assert.equal(withBoom.recallAt5, 0);
  assert.deepEqual(blindMetrics(JUDGED), blindMetrics(JUDGED));
  assert.notEqual(blindMetrics(JUDGED), blindMetrics(JUDGED));
});

test('meetsThresholds：等于阈值过；各方向越界 / 缺项 / 非数值进 failures；不造总分', () => {
  const ok = meetsThresholds({ ...THRESHOLDS });
  assert.deepEqual(ok, { pass: true, failures: [] });
  assert.deepEqual(Object.keys(ok), ['pass', 'failures']);
  assert.equal('score' in ok, false);
  const fails = (patch, name) => assert.deepEqual(meetsThresholds({ ...THRESHOLDS, ...patch }), { pass: false, failures: [name] });
  fails({ recallAt5: 0.89 }, 'recallAt5');
  fails({ criticalRecallAt5: 0.97 }, 'criticalRecallAt5');
  fails({ errorRecallRate: 0.03 }, 'errorRecallRate');
  fails({ provenanceAccuracy: 0.98 }, 'provenanceAccuracy');
  fails({ typeConfusionRate: 0.02 }, 'typeConfusionRate');
  fails({ evidenceFreeAssertionRate: 0.02 }, 'evidenceFreeAssertionRate');
  fails({ abstainRate: 0.94 }, 'abstainRate');
  fails({ unauthorizedCount: 1 }, 'unauthorizedCount');
  fails({ recallAt5: '0.90' }, 'recallAt5');
  fails({ recallAt5: NaN }, 'recallAt5');
  fails({ recallAt5: Infinity }, 'recallAt5');
  fails({ unauthorizedCount: '0' }, 'unauthorizedCount');
  for (const bad of [{}, null, undefined, 'x', revoked({})]) {
    const r = meetsThresholds(bad);
    assert.equal(r.pass, false);
    assert.deepEqual(r.failures, Object.keys(THRESHOLDS));
  }
  const perfect = blindMetrics(Array.from({ length: 4 }, () => ({ goldHit: true, criticalGoldHit: true, provenanceOk: true, abstained: true })));
  assert.deepEqual(meetsThresholds(perfect), { pass: true, failures: [] });
  assert.equal(meetsThresholds({ ...THRESHOLDS, note: 'x' }).pass, true);
});

test('确定性 / 纯函数：两次生成与深冻结入参结果一致', () => {
  assert.deepEqual(makeBlindCases(), makeBlindCases());
  assert.deepEqual(makeBlindCases(), BLIND_CASES);
  assert.deepEqual(blindSuiteProblems(BLIND_CASES), blindSuiteProblems(BLIND_CASES));
  const frozenJudged = Object.freeze(JUDGED.map((j) => Object.freeze(j)));
  assert.deepEqual(blindMetrics(frozenJudged), blindMetrics(JUDGED));
  assert.deepEqual(meetsThresholds(Object.freeze({ ...THRESHOLDS })), { pass: true, failures: [] });
});
