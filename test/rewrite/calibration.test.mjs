// M6 · 预注册校准链测试：计划哈希绑定、共同事件发现、共同前缀对照、消融报告。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeCalibrationPlan, bodyKeyOf, commonEvents, comparePrefixOutputs, ablationReport, DEFAULT_CRITERIA } from '../../src/calibration.js';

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
