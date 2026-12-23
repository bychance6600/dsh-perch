// M8 · 灰度/限流策略接线：tools/migrate-report.mjs 传入 legacy/new 版本、当前策略（--control/--control-file）、通道（--channel）与分桶键（--instance-id），
// 经 src/migcontrol.js 的 admit 决定是否允许本次迁移并打印决定；既有上报/熔断/聚合语义不变，不接真实宿主。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { rolloutBucket } from '../../tools/offline/migcontrol.js';

const cli = fileURLToPath(new URL('../../tools/migrate-report.mjs', import.meta.url));
const report = (over = {}) => ({ pluginVersion: '0.7.0', ledgerFormatVersion: 'v1', converterVersion: 'legacy-6.2-to-v1:1', osFamily: 'win32', osMajor: 11, phase: 'committed', errorCode: 'MIG-OK', eventCount: 120, durationMs: 2100, checks: { data: true }, rollbackOk: true, ...over });
const batches = [{ ok: true, report: report() }, { ok: false, report: report({ errorCode: 'MIG-FAIL' }) }];
const VERS = ['--legacy-version', '6.2.1', '--new-version', '1.0.0', '--os-family', 'win32', '--os-major', '11'];

function findId(pred) {
  for (let i = 0; i < 200000; i += 1) { const id = `inst-${i}`; if (pred(rolloutBucket(id))) return id; }
  throw new Error('no synthetic id matched bucket predicate');
}
const in1 = findId((b) => b < 100);
const in5 = findId((b) => b >= 100 && b < 500);

function sandbox(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-perch-m8ctl-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const inFile = path.join(dir, 'batches.json'); fs.writeFileSync(inFile, JSON.stringify(batches), 'utf8');
  const outFile = path.join(dir, 'anon.json');
  const run = (extra = [], out = outFile) => {
    const r = spawnSync(process.execPath, [cli, '--in', inFile, '--out', out, ...extra], { encoding: 'utf8' });
    let stdout = null; try { stdout = JSON.parse(r.stdout); } catch { /* 留给断言 */ }
    return { r, stdout, out };
  };
  return { dir, inFile, outFile, run };
}

test('旧调用（无新旗标）：输出不含 control 字段，报告/熔断/兼容摘要原样', (t) => {
  const s = sandbox(t);
  const { r, stdout, out } = s.run(['--min-bucket', '10']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal('control' in stdout, false);
  const saved = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal('control' in saved, false);
  assert.equal(stdout.rollout.total, 2); assert.equal(stdout.rollout.failures, 1);
  assert.equal(saved.reports.total, 2);
});

test('admit 放行：--control 当前策略（1% 档）+ 通道 canary + 桶内实例 → decision.ok；stdout/out 带决定且不泄露 instanceId；--control-file 同样', (t) => {
  const s = sandbox(t);
  const { r, stdout, out } = s.run([...VERS, '--instance-id', in1, '--channel', 'canary', '--control', JSON.stringify({ stage: 0 }), '--min-bucket', '10']);
  assert.equal(r.status, 0, r.stderr);
  const d = stdout.control.decision;
  assert.equal(d.ok, true); assert.equal(d.allowed, true); assert.equal(d.why, null);
  assert.equal(d.percent, 1); assert.equal(d.stage, 0); assert.equal(d.bucket, rolloutBucket(in1));
  assert.equal(stdout.control.channel, 'canary');
  assert.equal(stdout.control.request.channel, 'canary');
  assert.equal(stdout.control.request.legacyVersion, '6.2.1'); assert.equal(stdout.control.request.newVersion, '1.0.0');
  assert.equal(stdout.control.request.osFamily, 'win32'); assert.equal(stdout.control.request.osMajor, 11);
  // k-匿名：分桶键原串不进 stdout、不进落盘报告；只出现 bucket 数值
  assert.equal(r.stdout.includes(in1), false, 'stdout 不打印 instanceId');
  const saved = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.deepEqual(saved.control, stdout.control, 'out.control 与 stdout.control 一致');
  assert.equal(fs.readFileSync(out, 'utf8').includes(in1), false, '报告不落盘 instanceId');
  assert.equal('instanceId' in saved.control.request, false);
  // 报告/熔断/兼容语义没被灰度决定改动
  assert.equal(saved.ok, true); assert.equal(saved.rollout.total, 2); assert.equal(saved.rollout.failures, 1);
  assert.equal(saved.compat.summary.checked, 2);
  assert.equal(saved.reports.total, 2); assert.equal(stdout.anonymized.minBucket, 10);
  // --control-file（exportState 形状）
  const ctlFile = path.join(s.dir, 'control.json'); fs.writeFileSync(ctlFile, JSON.stringify({ version: 'migcontrol-v1', stopped: false, stopReason: null, stage: 3, paused: { legacyVersion: [], newVersion: [], converterVersion: [] } }));
  const r2 = s.run([...VERS, '--control-file', ctlFile, '--channel', 'stable']);
  assert.equal(r2.r.status, 0, r2.r.stderr);
  assert.equal(r2.stdout.control.decision.ok, true);
  assert.equal(r2.stdout.control.decision.percent, 100);
  assert.equal(r2.stdout.control.channel, 'stable', '缺省通道 stable');
  assert.equal(r2.stdout.control.decision.bucket, null, '100% 档缺 instanceId 也放行');
});

test('admit 拒绝各闸：out-of-cohort / missing-key / stopped / version-paused（legacy、new、converter）/ incompatible；报告仍生成、退出 0、out.ok 仍 true', (t) => {
  const s = sandbox(t);
  // 1% 档桶外实例
  let x = s.run([...VERS, '--instance-id', in5, '--control', JSON.stringify({ stage: 0 })]);
  assert.equal(x.r.status, 0, x.r.stderr);
  assert.equal(x.stdout.control.decision.ok, false); assert.equal(x.stdout.control.decision.allowed, false);
  assert.equal(x.stdout.control.decision.why, 'out-of-cohort'); assert.equal(x.stdout.control.decision.percent, 1);
  assert.equal(x.stdout.control.decision.bucket, rolloutBucket(in5));
  assert.equal(x.stdout.ok, true);
  // 1% 档缺 instanceId
  x = s.run([...VERS, '--control', JSON.stringify({ stage: 0 })]);
  assert.equal(x.stdout.control.decision.why, 'missing-key'); assert.equal(x.stdout.control.decision.ok, false);
  // 停止开关
  x = s.run([...VERS, '--instance-id', in1, '--control', JSON.stringify({ stopped: true, stopReason: 'error-budget-burn', stage: 3 })]);
  assert.equal(x.stdout.control.decision.ok, false); assert.equal(x.stdout.control.decision.why, 'stopped'); assert.equal(x.stdout.control.decision.reason, 'error-budget-burn');
  // 版本级暂停：legacy
  x = s.run([...VERS, '--instance-id', in1, '--control', JSON.stringify({ stage: 3, paused: { legacyVersion: ['6.2.1'] } })]);
  assert.equal(x.stdout.control.decision.why, 'version-paused'); assert.equal(x.stdout.control.decision.versionKind, 'legacyVersion'); assert.equal(x.stdout.control.decision.version, '6.2.1');
  // 版本级暂停：new（包装格式 {"state":..,"rate":..}）
  x = s.run(['--legacy-version', '6.2.1', '--new-version', '1.0.1', '--os-family', 'win32', '--os-major', '11', '--instance-id', in1, '--control', JSON.stringify({ state: { stage: 3, paused: { newVersion: ['1.0.1'] } }, rate: { maxPerMinute: 60, burst: 2 } })]);
  assert.equal(x.r.status, 0, x.r.stderr);
  assert.equal(x.stdout.control.decision.why, 'version-paused'); assert.equal(x.stdout.control.decision.versionKind, 'newVersion'); assert.equal(x.stdout.control.decision.version, '1.0.1');
  // 版本级暂停：converter（--converter-version 进请求）
  x = s.run([...VERS, '--converter-version', 'legacy-6.2-to-v1:1', '--control', JSON.stringify({ stage: 3, paused: { converterVersion: ['legacy-6.2-to-v1:1'] } })]);
  assert.equal(x.stdout.control.decision.why, 'version-paused'); assert.equal(x.stdout.control.decision.versionKind, 'converterVersion');
  assert.equal(x.stdout.control.request.converterVersion, 'legacy-6.2-to-v1:1');
  // 兼容闸：旧版本 6.1.0 → incompatible / block（即使 100% 档）
  x = s.run(['--legacy-version', '6.1.0', '--new-version', '1.0.0', '--os-family', 'win32', '--os-major', '11', '--control', JSON.stringify({ stage: 3 })]);
  assert.equal(x.stdout.control.decision.why, 'incompatible'); assert.equal(x.stdout.control.decision.action, 'block');
  // 缺 OS 信息 → fail-closed（needs-review），不放行
  x = s.run(['--legacy-version', '6.2.1', '--new-version', '1.0.0', '--instance-id', in1, '--control', JSON.stringify({ stage: 3 })]);
  assert.equal(x.stdout.control.decision.ok, false); assert.equal(x.stdout.control.decision.why, 'incompatible'); assert.equal(x.stdout.control.decision.action, 'needs-review');
  // 每个拒绝路径报告文件都照常写出
  const saved = JSON.parse(fs.readFileSync(x.out, 'utf8'));
  assert.equal(saved.ok, true); assert.equal(saved.rollout.total, 2); assert.equal(saved.reports.total, 2);
  assert.equal(saved.control.decision.why, 'incompatible');
});

test('参数/策略非法：坏 control JSON、非对象策略、坏通道名、control 与 control-file 同时给、策略文件读不到 → exit 2；不给策略默认 1% 档（fail-closed 缺键拒）', (t) => {
  const s = sandbox(t);
  assert.equal(s.run([...VERS, '--control', '{bad']).r.status, 2);
  assert.equal(s.run([...VERS, '--control', '[1,2]']).r.status, 2);
  assert.equal(s.run([...VERS, '--control', '"x"']).r.status, 2);
  assert.equal(s.run([...VERS, '--control-file', path.join(s.dir, 'nope.json')]).r.status, 2);
  assert.equal(s.run([...VERS, '--control-file', path.join(s.dir, 'nope.json')]).r.stderr.includes('bad-control'), true);
  const ctlFile = path.join(s.dir, 'c.json'); fs.writeFileSync(ctlFile, '{"stage":3}');
  assert.equal(s.run([...VERS, '--control', '{"stage":3}', '--control-file', ctlFile]).r.status, 2);
  const badChan = s.run([...VERS, '--control', '{"stage":3}', '--channel', 'bad channel!']);
  assert.equal(badChan.r.status, 2); assert.equal(badChan.r.stderr.includes('bad-channel'), true);
  assert.equal(s.run([...VERS, '--control', '{"stage":3}', '--channel', '']).r.status, 2);
  // 只给 --instance-id 不给策略：默认 1% 档 → 桶外/缺键拒（不会无意放到 100%）
  const d = s.run([...VERS, '--instance-id', in5]);
  assert.equal(d.r.status, 0, d.r.stderr);
  assert.equal(d.stdout.control.decision.ok, false); assert.equal(d.stdout.control.decision.why, 'out-of-cohort'); assert.equal(d.stdout.control.decision.percent, 1);
});
