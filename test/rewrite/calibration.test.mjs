// M6 · 预注册校准链测试：计划哈希绑定、共同事件发现、共同前缀对照、消融报告。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { makeCalibrationPlan, judgeCalibration, bodyKeyOf, commonEvents, comparePrefixOutputs, ablationReport, DEFAULT_CRITERIA } from '../../tools/offline/calibration.js';

const mig = (id, text, extra = {}) => ({ id, type: 'utterance', ts: '2026-11-02T13:00:00.115Z', body: text, refs: [], tags: ['old-account'], source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null }, action: 'say', ...extra });

test('makeCalibrationPlan：版本绑定 + 判据冻结 + 计划哈希稳定', () => {
  const m = makeCalibrationPlan({ id: 'cal-1', converterVersion: 'legacy-6.2-to-v1:1', ledgers: [{ name: '云雀', role: 'calibrate', eventsFile: 'a.jsonl' }, { name: '云湄', role: 'validate', eventsFile: 'b.jsonl' }], now: '2026-12-17T10:00:00Z' });
  assert.equal(m.ok, true);
  assert.equal(m.plan.ledgers[0].role, 'calibrate');
  assert.equal(m.plan.ledgers[1].role, 'validate');
  assert.deepEqual(m.plan.criteria, DEFAULT_CRITERIA);
  const m2 = makeCalibrationPlan({ id: 'cal-1', converterVersion: 'legacy-6.2-to-v1:1', ledgers: [{ name: '云雀', role: 'calibrate', eventsFile: 'a.jsonl' }, { name: '云湄', role: 'validate', eventsFile: 'b.jsonl' }], now: '2026-12-17T10:00:00Z' });
  assert.equal(m.plan.planHash, m2.plan.planHash);
  // 判据变更 → 计划哈希变
  const m3 = makeCalibrationPlan({ id: 'cal-1', converterVersion: 'legacy-6.2-to-v1:1', ledgers: [{ name: '云雀', role: 'calibrate', eventsFile: 'a.jsonl' }], criteria: { ...DEFAULT_CRITERIA, allowedIterations: 9 }, now: '2026-12-17T10:00:00Z' });
  assert.notEqual(m.plan.planHash, m3.plan.planHash);
});

test('bodyKeyOf：同 id 同正文同键；正文不同键不同；不依赖迁移元数据', () => {
  const a = mig('ev_1', '在。');
  const b = mig('ev_1', '在。', { seq: 1 });
  const c = mig('ev_1', '在。', { seq: 999, turn_id: 'legacy:ev_1' });
  assert.equal(bodyKeyOf(a), bodyKeyOf(b));
  assert.equal(bodyKeyOf(a), bodyKeyOf(c));
  assert.notEqual(bodyKeyOf(a), bodyKeyOf(mig('ev_1', '不在了。')));
});

test('commonEvents：共同/单侧划分正确', () => {
  const a = [mig('ev_1', 'x'), mig('ev_2', 'y')];
  const b = [mig('ev_1', 'x'), mig('ev_3', 'z')];
  const c = commonEvents(a, b);
  assert.equal(c.common.length, 1);
  assert.equal(c.common[0].key, bodyKeyOf(mig('ev_1', 'x')));
  assert.deepEqual(c.aOnly, [bodyKeyOf(mig('ev_2', 'y'))]);
  assert.deepEqual(c.bOnly, [bodyKeyOf(mig('ev_3', 'z'))]);
});

test('comparePrefixOutputs：同键输出语义一致 → 无 mismatch；一处漂移 → 报字段', () => {
  const a = [mig('ev_1', '在。')];
  const bSame = [mig('ev_1', '在。', { seq: 5 })]; // seq 不在语义投影里
  assert.equal(comparePrefixOutputs(a, bSame).length, 0);
  const bDrift = [mig('ev_1', '在。', { audience: { kind: 'public', id: null } })];
  const m = comparePrefixOutputs(a, bDrift);
  assert.equal(m.length, 1);
  assert.equal(m[0].fields.includes('audience'), true);
});

test('ablationReport：统计面 + 前缀对照', () => {
  const a = [mig('ev_1', 'x'), mig('ev_2', 'y')];
  const b = [mig('ev_1', 'x')];
  const r = ablationReport(a, b);
  assert.equal(r.commonCount, 1);
  assert.equal(r.aOnlyCount, 1);
  assert.equal(r.bOnlyCount, 0);
  assert.equal(r.prefixMismatches.length, 0);
});

test('F2 makeCalibrationPlan：保留未知顶层字段与 ledger 的 waiveLines/evaluations；now 保留但沿用旧哈希口径', () => {
  const base = { id: 'cal-f2', converterVersion: 'legacy-6.2-to-v1:1', now: '2026-12-20T08:07:16.032Z',
    ledgers: [{ name: 'A', role: 'calibrate', eventsFile: 'a.jsonl', waiveLines: [763, 2], evaluations: { retrieval: { retrievalMeetsThreshold: true, keyEventCoverageMeets: true }, selfRelation: { selfEvidence: true, relationEvidence: true }, continuity: { pairedDiffs: [{ category: 'retrieval', lowerBound: 0 }] } } }],
    criteria: { ...DEFAULT_CRITERIA, failureHandling: { validationFailure: 'stop' }, ruleBinding: { converterVersion: 'legacy-6.2-to-v1:1' } },
    extraTop: { note: 'kept' }, label: 'unknown-top' };
  const m = makeCalibrationPlan(base);
  assert.equal(m.ok, true);
  assert.equal(m.plan.now, base.now);
  assert.deepEqual(m.plan.extraTop, { note: 'kept' });
  assert.equal(m.plan.label, 'unknown-top');
  assert.deepEqual(m.plan.ledgers[0].waiveLines, [763, 2]);
  assert.deepEqual(m.plan.ledgers[0].evaluations, base.ledgers[0].evaluations);
  // 重放（JSON 往返）哈希一致
  const replay = makeCalibrationPlan(JSON.parse(JSON.stringify(m.plan)));
  assert.equal(replay.ok, true);
  assert.equal(replay.plan.planHash, m.plan.planHash);
  assert.equal(replay.plan.now, m.plan.now);
  // now 不参与哈希：去掉 now 后按旧口径重算 == planHash（已落盘 f465… 可原样重放）
  const { now, planHash, ...rest } = m.plan;
  const legacy = 'sha256:' + createHash('sha256').update(JSON.stringify(rest), 'utf8').digest('hex');
  assert.equal(legacy, planHash);
  // 其它未知顶层字段参与哈希；篡改即变
  const tampered = makeCalibrationPlan({ ...base, extraTop: { note: 'changed' } });
  assert.notEqual(tampered.plan.planHash, m.plan.planHash);
  // ledger 的 waiveLines/evaluations 也参与哈希
  const w2 = makeCalibrationPlan({ ...base, ledgers: [{ ...base.ledgers[0], waiveLines: [763] }] });
  assert.notEqual(w2.plan.planHash, m.plan.planHash);
  const e2 = makeCalibrationPlan({ ...base, ledgers: [{ ...base.ledgers[0], evaluations: { retrieval: { retrievalMeetsThreshold: false } } }] });
  assert.notEqual(e2.plan.planHash, m.plan.planHash);
});

test('F2 makeCalibrationPlan：坏 criteria / 坏 waiveLines / 坏 evaluations 一律拒绝', () => {
  const okBase = { id: 'c', converterVersion: 'v', ledgers: [{ name: 'A', role: 'calibrate', eventsFile: 'a' }], now: '2026-01-01T00:00:00Z' };
  assert.equal(makeCalibrationPlan({ ...okBase, criteria: { hashMatchRate: 2 } }).why, 'bad-criteria');
  assert.equal(makeCalibrationPlan({ ...okBase, criteria: { gatePass: 'yes' } }).why, 'bad-criteria');
  assert.equal(makeCalibrationPlan({ ...okBase, criteria: { allowedIterations: -1 } }).why, 'bad-criteria');
  assert.equal(makeCalibrationPlan({ ...okBase, criteria: { maxPrefixMismatch: 1.5 } }).why, 'bad-criteria');
  assert.equal(makeCalibrationPlan({ ...okBase, ledgers: [{ name: 'A', role: 'calibrate', eventsFile: 'a', waiveLines: [0] }] }).why, 'bad-ledger');
  assert.equal(makeCalibrationPlan({ ...okBase, ledgers: [{ name: 'A', role: 'calibrate', eventsFile: 'a', waiveLines: ['3'] }] }).why, 'bad-ledger');
  assert.equal(makeCalibrationPlan({ ...okBase, ledgers: [{ name: 'A', role: 'calibrate', eventsFile: 'a', evaluations: [] }] }).why, 'bad-ledger');
});

test('judgeCalibration：判据逐项解释 + 迭代上限 + 角色归因', () => {
  const goodGate = { pass: true, failedCategories: [] };
  const okRec = { ok: true };
  const plan = makeCalibrationPlan({ id: 'j', converterVersion: 'v', now: '2026-01-01T00:00:00Z', ledgers: [{ name: 'A', role: 'calibrate' }, { name: 'B', role: 'validate' }] }).plan;
  const run = (name, role, over = {}) => ({ ledger: name, role, loaded: true, gate: goodGate, reconcile: okRec, converterVersion: 'v', sourceEvents: 10, hashMatches: 10, ...over });
  const both = [run('A', 'calibrate'), run('B', 'validate')];
  const pairOk = [{ pair: 'A/B', commonCount: 2, mismatches: [] }];
  const p1 = judgeCalibration({ plan, runs: both, prefixPairs: pairOk });
  assert.equal(p1.criteriaMet, true); assert.equal(p1.verdict, 'pass'); assert.equal(p1.action, 'accept');
  // gate 不过且 B 是 validate → validation-failed，不得同本重跑当通过
  const p2 = judgeCalibration({ plan, runs: [run('A', 'calibrate'), run('B', 'validate', { gate: { pass: false } })], prefixPairs: pairOk });
  assert.equal(p2.criteriaMet, false); assert.equal(p2.verdict, 'validation-failed'); assert.equal(p2.retry.mayIterateCalibrate, false);
  assert.deepEqual(p2.retry.validateFailedLedgers, ['B']);
  // 只有 calibrate 失败 → calibration-failed，额度内可迭代
  const p3 = judgeCalibration({ plan, runs: [run('A', 'calibrate', { gate: { pass: false } }), run('B', 'validate')], prefixPairs: pairOk });
  assert.equal(p3.verdict, 'calibration-failed'); assert.equal(p3.retry.mayIterateCalibrate, true); assert.equal(p3.action, 'iterate-calibrate-within-budget');
  // 迭代用尽 → 停止交主人裁定
  const planEx = makeCalibrationPlan({ id: 'j', converterVersion: 'v', now: '2026-01-01T00:00:00Z', iterationsUsed: 3, ledgers: [{ name: 'A', role: 'calibrate' }, { name: 'B', role: 'validate' }] }).plan;
  const p4 = judgeCalibration({ plan: planEx, runs: [run('A', 'calibrate', { gate: { pass: false } }), run('B', 'validate')], prefixPairs: pairOk });
  assert.equal(p4.retry.mayIterateCalibrate, false); assert.equal(p4.action, 'stop-arbitration-owner');
  // 超过 allowedIterations → iteration-cap-exceeded
  const planOver = makeCalibrationPlan({ id: 'j', converterVersion: 'v', now: '2026-01-01T00:00:00Z', iterationsUsed: 4, ledgers: [{ name: 'A', role: 'calibrate' }, { name: 'B', role: 'validate' }] }).plan;
  const p5 = judgeCalibration({ plan: planOver, runs: both, prefixPairs: pairOk });
  assert.equal(p5.criteriaMet, false); assert.equal(p5.verdict, 'iteration-cap-exceeded'); assert.equal(p5.action, 'stop-arbitration-owner');
  assert.equal(p5.checks.allowedIterations.ok, false);
  // hashMatchRate 阈值
  const pHash = judgeCalibration({ plan, runs: [run('A', 'calibrate', { hashMatches: 9 }), run('B', 'validate')], prefixPairs: pairOk });
  assert.equal(pHash.criteriaMet, false); assert.equal(pHash.checks.hashMatchRate.actual, 19 / 20); assert.equal(pHash.reasons.includes('hashMatchRate'), true);
  // prefix 不一致数：默认 0 不过；maxPrefixMismatch=1 过
  const badPair = [{ pair: 'A/B', commonCount: 2, mismatches: [{ key: 'k', fields: ['audience'] }] }];
  const pPrefix1 = judgeCalibration({ plan, runs: both, prefixPairs: badPair });
  assert.equal(pPrefix1.criteriaMet, false); assert.equal(pPrefix1.reasons.includes('prefixMatch'), true);
  const planMax1 = makeCalibrationPlan({ id: 'j', converterVersion: 'v', now: '2026-01-01T00:00:00Z', criteria: { maxPrefixMismatch: 1 }, ledgers: [{ name: 'A', role: 'calibrate' }, { name: 'B', role: 'validate' }] }).plan;
  assert.equal(judgeCalibration({ plan: planMax1, runs: both, prefixPairs: badPair }).criteriaMet, true);
  // 缺对 / skipped 对 → 不过
  assert.equal(judgeCalibration({ plan, runs: both, prefixPairs: [] }).checks.prefixMatch.ok, false);
  assert.equal(judgeCalibration({ plan, runs: both, prefixPairs: [{ pair: 'A/B', skipped: true }] }).checks.prefixMatch.ok, false);
  // 补充跑：判据结果照记，但 verdict 标 supplemental-*
  const pS = judgeCalibration({ plan, runs: [run('A', 'calibrate')], prefixPairs: [], supplemental: { only: 'A' } });
  assert.equal(pS.criteriaMet, true); assert.equal(pS.verdict, 'supplemental-pass'); assert.equal(pS.action, 'supplemental-only');
});
