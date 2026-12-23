// M8 · 上报 k-匿名聚合 + 兼容矩阵/灰度熔断 CLI 接线测试。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { sanitizeMigrationReport, aggregateMigrationReports } from '../../tools/offline/migreport.js';

const cli = fileURLToPath(new URL('../../tools/migrate-report.mjs', import.meta.url));
const base = (over = {}) => ({ pluginVersion: '0.7.0', ledgerFormatVersion: 'v1', converterVersion: 'legacy-6.2-to-v1:1', osFamily: 'win32', osMajor: 11, phase: 'committed', errorCode: 'MIG-OK', eventCount: 120, durationMs: 2100, checks: { data: true }, rollbackOk: true, ...over });

test('sanitize：值级白名单 —— 带路径/正文的错误码与非法 checks 键被清洗，不回显原文', () => {
  const r = sanitizeMigrationReport(base({ errorCode: 'C:\\Users\\me\\secret.txt', checks: { 'ok': true, '../bad key': true, 'has space': false }, phase: 'not-a-phase' }));
  assert.equal(r.ok, true);
  assert.equal('errorCode' in r.report, false);
  assert.equal('phase' in r.report, false);
  assert.deepEqual(r.report.checks, { ok: true });
  assert.equal(JSON.stringify(r.report).includes('secret'), false);
  // 追加的敏感键 → 整条拒绝
  assert.equal(sanitizeMigrationReport(base({ stack: 'Error at ...' })).ok, false);
  assert.equal(sanitizeMigrationReport(base({ records: [] })).ok, false);
});

test('aggregateMigrationReports：分组计数 < k 并入 other；other 仍 < k 则整体抑制；稀有错误码聚合', () => {
  // 14 条 MIG-OK + 1 条稀有码（共 15）；minBucket=10
  const inputs = [];
  for (let i = 0; i < 14; i += 1) inputs.push(base({ errorCode: 'MIG-OK', eventCount: i < 12 ? 50 : 120 }));
  inputs.push(base({ errorCode: 'MIG-RARE', checks: { data: true, acl: false } }));
  const agg = aggregateMigrationReports(inputs, { minBucket: 10, minCodeCount: 5 });
  assert.equal(agg.ok, true);
  assert.equal(agg.total, 15); assert.equal(agg.reported, 15); assert.equal(agg.skipped, 0);
  // 字段分组：eventCountBucket '1-100' 12 条保留；'101-1000' 3 条 <10 → other(3) 仍 <10 → 抑制
  const buckets = agg.fields.eventCountBucket;
  assert.deepEqual(buckets, [{ value: '1-100', count: 12 }]);
  assert.equal(agg.fields.phase.some((x) => x.value === 'committed'), true);
  // 错误码：MIG-RARE 先被聚合为 other（<5）；MIG-OK 14 ≥ 10 保留；other 1 <10 抑制
  assert.deepEqual(agg.errorCodes, [{ value: 'MIG-OK', count: 14 }]);
  // checks：data:true 15 保留；acl:false 仅 1 次 → 整项抑制
  assert.deepEqual(agg.checks, { data: { true: 15, false: 0 } });
  assert.equal(agg.suppressed >= 4, true, String(agg.suppressed));
  // 含禁字段的一条 → 整条 skipped
  const agg2 = aggregateMigrationReports([...inputs, base({ body: '正文泄露' })], { minBucket: 10 });
  assert.equal(agg2.skipped, 1); assert.equal(agg2.reported, 15);
  assert.equal(JSON.stringify(agg2).includes('正文泄露'), false);
});

test('aggregateMigrationReports：other 合计 ≥ k 时作为 other 桶发布', () => {
  const inputs = [];
  for (let i = 0; i < 25; i += 1) inputs.push(base({ errorCode: `MIG-C${i % 5}`, eventCount: i < 12 ? 50 : i < 22 ? 500 : 5000 }));
  // 每码 5 条 < minBucket 10 → 全并入 other 合计 25 ≥ 10 → other 发布
  const agg = aggregateMigrationReports(inputs, { minBucket: 10, minCodeCount: 2 });
  assert.deepEqual(agg.errorCodes, [{ value: 'other', count: 25 }]);
  for (const x of agg.fields.eventCountBucket) assert.equal(x.count >= 10 || x.value === 'other', true, JSON.stringify(x));
});

test('CLI migrate-report：灰度熔断开闸 + 兼容矩阵摘要 + k-匿名报告落盘（stdout 不含正文/路径）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-perch-m8-'));
  try {
    const batches = [];
    for (let i = 0; i < 20; i += 1) batches.push({ ok: i < 15, report: base({ errorCode: i < 15 ? 'MIG-OK' : 'MIG-FAIL', eventCount: 120 }), compat: { legacyVersion: i === 0 ? '6.1.0' : '6.2.1', newVersion: '1.0.0', osFamily: 'win32', osMajor: 11 } });
    const inFile = path.join(dir, 'batches.json'); fs.writeFileSync(inFile, JSON.stringify(batches));
    const outFile = path.join(dir, 'anon.json');
    const r = spawnSync(process.execPath, [cli, '--in', inFile, '--out', outFile, '--window-size', '20', '--consecutive-fails', '5', '--error-rate', '0.05', '--min-bucket', '10'], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const stdout = JSON.parse(r.stdout);
    assert.equal(stdout.rollout.open, true); // 20 条中 5 条 fail → 连续 5 次失败 + 25% > 5%
    assert.equal(stdout.compat.block, 1);
    assert.equal(stdout.compat.migrate, 19);
    assert.equal(stdout.anonymized.minBucket, 10);
    const out = JSON.parse(fs.readFileSync(outFile, 'utf8'));
    assert.equal(out.rollout.open, true);
    assert.equal(out.compat.summary.migrate, 19);
    // 全部 20 条都写 win32:11 → 分组 20 ≥ 10 保留；错误码 MIG-OK 15 ≥10 保留、MIG-FAIL 5 <10 → 聚合 other(5) 仍 <10 抑制
    assert.equal(out.reports.fields.osFamily.some((x) => x.value === 'win32' && x.count === 20), true);
    assert.deepEqual(out.reports.errorCodes, [{ value: 'MIG-OK', count: 15 }]);
    assert.equal(r.stdout.includes('C:\\Users'), false);
    // 坏参退出 2
    const bad = spawnSync(process.execPath, [cli, '--in', path.join(dir, 'nope.json'), '--out', outFile], { encoding: 'utf8' });
    assert.equal(bad.status, 2);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
