// M8 · 上报白名单/兼容矩阵/灰度熔断测试。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeMigrationReport, bucketCount, bucketDuration, aggregateRare } from '../../tools/offline/migreport.js';
import { legacyVariantSupport, compatibilityCheck, makeRollout } from '../../tools/offline/migcompat.js';

test('sanitizeMigrationReport：白名单+桶化', () => {
  const r = sanitizeMigrationReport({
    pluginVersion: '0.7.0', ledgerFormatVersion: 'v1', converterVersion: 'legacy-6.2-to-v1:1', osFamily: 'win32', osMajor: 11,
    phase: 'committing', errorCode: 'MIG-ACL-003', eventCount: 12345, durationMs: 4200, checks: { data: true, acl: false }, rollbackOk: true,
  });
  assert.equal(r.ok, true);
  assert.equal(r.report.eventCountBucket, '10000+');
  assert.equal(r.report.durationBucket, '1-5s');
  assert.equal('body' in r.report, false);
  assert.equal('path' in r.report, false);
  assert.equal(r.report.kMin, 10);
});

test('sanitizeMigrationReport：含禁字段 → 拒绝（不静默外泄）', () => {
  assert.equal(sanitizeMigrationReport({ phase: 'committing', body: 'x' }).ok, false);
  assert.equal(sanitizeMigrationReport({ phase: 'committing', hash: 'sha256:..' }).ok, false);
  assert.equal(sanitizeMigrationReport('not-obj').ok, false);
});

test('bucket/聚合', () => {
  assert.equal(bucketCount(0), '0');
  assert.equal(bucketCount(99), '1-100');
  assert.equal(bucketDuration(900), '0-1s');
  assert.deepEqual(aggregateRare(['a', 'a', 'a', 'a', 'a', 'b'], 5), ['a', 'other']);
});

test('compatibilityCheck：6.2 支持、6.0/6.1 太旧、0.x 阻断、未知 OS needs-review', () => {
  assert.equal(compatibilityCheck({ legacyVersion: '6.2.1', newVersion: '1.0.0', osFamily: 'win32', osMajor: 11 }).action, 'migrate');
  assert.equal(compatibilityCheck({ legacyVersion: '6.1.0', newVersion: '1.0.0', osFamily: 'win32', osMajor: 11 }).action, 'block');
  assert.equal(compatibilityCheck({ legacyVersion: '0.8.5', newVersion: '1.0.0', osFamily: 'win32', osMajor: 11 }).action, 'block');
  assert.equal(compatibilityCheck({ legacyVersion: '6.2.0', newVersion: '1.0.0', osFamily: 'freebsd', osMajor: 13 }).action, 'needs-review');
  assert.equal(compatibilityCheck({ legacyVersion: 'x.y', newVersion: '1.0.0', osFamily: 'win32', osMajor: 11 }).action, 'block');
});

test('灰度熔断：连续失败开闸；冷却后可关闭；窗口错误率开闸', () => {
  const r = makeRollout({ windowSize: 10, errorRate: 0.05, consecutiveFails: 5 });
  for (let i = 0; i < 4; i++) r.record('fail');
  assert.equal(r.state().open, false);
  r.record('fail');
  assert.equal(r.state().open, true);
  assert.equal(r.record('ok').open, true); // 开闸后不再记
  assert.equal(r.tryClose(Date.now() + 3600001).open, false);
  const r2 = makeRollout({ windowSize: 10, errorRate: 0.05, consecutiveFails: 100 });
  for (let i = 0; i < 10; i++) r2.record(i % 2 === 0 ? 'fail' : 'ok');
  assert.equal(r2.state().errorRate, 0.5);
  assert.equal(r2.state().open, true);
});
