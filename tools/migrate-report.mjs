#!/usr/bin/env node
// M8 · 迁移上报/灰度/兼容矩阵 CLI：读一批本地迁移批次记录（数组）→ 兼容判定 + 灰度熔断 + k-匿名聚合报告。
// 用法：node tools/migrate-report.mjs --in batches.json --out anon-report.json [--min-bucket 10] [--min-code 5] [--window-size 100] [--error-rate 0.05] [--consecutive-fails 5] [--legacy-version 6.2.1 --new-version 1.0.0 --os-family win32 --os-major 11]
// M8 灰度/限流准入（可选，任一新旗标出现即启用；不影响原有上报/熔断/聚合字段）：--control '<exportState JSON>' 或 --control-file F（也接受 {"state":{...},"rate":{...}} 包装），
//   --instance-id KEY（灰度分桶键，只用于 admit，不落盘/不打印），--channel NAME（灰度通道标签，缺省 stable；只作标签与审计，不改变 admit 判据），
//   --converter-version V（可选，参与版本级暂停）。legacy/new 版本、os 族/大版本沿用上面的同名旗标。
//   决策经 src/migcontrol.js 的 createMigrationControl(...).admit(req)：停止开关 → 版本暂停 → 兼容 → 熔断 → 灰度桶 → 限流；结果写入 out.control 并打印到 stdout.control；
//   out.ok 仍表示报告生成成功（true），是否允许本次迁移看 control.decision.ok / allowed；拒绝也退出 0。参数/策略 JSON 非法退出 2。无新旗标时输出与旧版一致。
// batches.json 每项：{ ok:boolean（该次迁移结果）, report?:{pluginVersion,...,eventCount,durationMs,errorCode,checks...}, compat?:{legacyVersion,newVersion,osFamily,osMajor} }；report 字段可直接摊平在项上。
import fs from 'node:fs';
import { aggregateMigrationReports, sanitizeMigrationReport } from './offline/migreport.js';
import { compatibilityCheck, makeRollout } from './offline/migcompat.js';
import { createMigrationControl } from './offline/migcontrol.js';

const FLAGS = { '--in': 'in', '--out': 'out', '--min-bucket': 'minBucket', '--min-code': 'minCode', '--window-size': 'windowSize', '--error-rate': 'errorRate', '--consecutive-fails': 'consecutiveFails', '--legacy-version': 'legacyVersion', '--new-version': 'newVersion', '--os-family': 'osFamily', '--os-major': 'osMajor', '--control': 'control', '--control-file': 'controlFile', '--instance-id': 'instanceId', '--channel': 'channel', '--converter-version': 'converterVersion' };
const opts = {}; const argv = process.argv.slice(2);
const bail = (code, msg) => { console.error(msg); process.exit(code); };
for (let i = 0; i < argv.length; i += 2) {
  const key = argv[i], val = argv[i + 1];
  if (!Object.hasOwn(FLAGS, key) || val === undefined) bail(2, `bad-args: ${String(key)}`);
  opts[FLAGS[key]] = val;
}
if (!opts.in || !opts.out) bail(2, 'usage: node tools/migrate-report.mjs --in batches.json --out anon-report.json [options]');
const int = (v, d) => (v !== undefined && /^\d+$/.test(v) ? Number(v) : d);
const num = (v, d) => (v !== undefined && Number.isFinite(Number(v)) ? Number(v) : d);
let batches;
try { batches = JSON.parse(fs.readFileSync(opts.in, 'utf8')); } catch { bail(2, 'bad-in'); }
if (!Array.isArray(batches)) bail(2, 'bad-in');

const minBucket = int(opts.minBucket, 10), minCode = int(opts.minCode, 5);
const reports = [];
const outcomes = [];
const compat = [];
for (const b of batches) {
  if (b === null || typeof b !== 'object') continue;
  const rep = b.report && typeof b.report === 'object' ? b.report : b;
  reports.push(rep);
  outcomes.push(b.ok === true ? 'ok' : 'fail');
  if (b.compat && typeof b.compat === 'object') compat.push(compatibilityCheck(b.compat));
  else if (opts.legacyVersion !== undefined) compat.push(compatibilityCheck({ legacyVersion: opts.legacyVersion, newVersion: opts.newVersion, osFamily: opts.osFamily, osMajor: int(opts.osMajor, NaN) }));
}
const anon = aggregateMigrationReports(reports, { minBucket, minCodeCount: minCode });
const rollout = makeRollout({ windowSize: int(opts.windowSize, 100), errorRate: num(opts.errorRate, 0.05), consecutiveFails: int(opts.consecutiveFails, 5) });
let rolloutState = rollout.state();
for (const o of outcomes) rolloutState = rollout.record(o);
const compatSummary = { checked: compat.length, migrate: compat.filter((c) => c.action === 'migrate').length, block: compat.filter((c) => c.action === 'block').length, 'needs-review': compat.filter((c) => c.action === 'needs-review').length };

// M8 灰度/限流准入（M8 接线）：legacy/new 版本 + 当前策略（--control/--control-file）+ 通道（--channel）+ 分桶键（--instance-id）经 migcontrol.admit 决定是否允许本次迁移。
let controlOut = null;
if (['control', 'controlFile', 'instanceId', 'channel', 'converterVersion'].some((k) => opts[k] !== undefined)) {
  const channel = opts.channel === undefined ? 'stable' : opts.channel;
  if (!/^[A-Za-z0-9._-]{1,32}$/.test(channel)) bail(2, 'bad-channel');
  if (opts.control !== undefined && opts.controlFile !== undefined) bail(2, 'bad-control');
  let policy = {};
  if (opts.control !== undefined || opts.controlFile !== undefined) {
    try { policy = JSON.parse(opts.controlFile !== undefined ? fs.readFileSync(opts.controlFile, 'utf8') : opts.control); } catch { bail(2, 'bad-control'); }
  }
  if (policy === null || typeof policy !== 'object' || Array.isArray(policy)) bail(2, 'bad-control');
  // 当前策略：exportState() 形状直接作 state；带 state 的包装另可带 rate/windowSize/errorRate/consecutiveFails/stages。
  const ctlOpts = {};
  if (policy.state !== null && typeof policy.state === 'object' && !Array.isArray(policy.state)) {
    ctlOpts.state = policy.state;
    for (const k of ['rate', 'windowSize', 'errorRate', 'consecutiveFails', 'stages']) if (policy[k] !== undefined) ctlOpts[k] = policy[k];
  } else if (Object.keys(policy).length > 0) ctlOpts.state = policy;
  const ctl = createMigrationControl(ctlOpts);
  const request = { channel }; // 只放可公开的版本/通道标签；instanceId 不进输出（k-匿名）
  if (opts.legacyVersion !== undefined) request.legacyVersion = opts.legacyVersion;
  if (opts.newVersion !== undefined) request.newVersion = opts.newVersion;
  if (opts.converterVersion !== undefined) request.converterVersion = opts.converterVersion;
  if (opts.osFamily !== undefined) request.osFamily = opts.osFamily;
  const osMajor = int(opts.osMajor, NaN);
  if (Number.isInteger(osMajor)) request.osMajor = osMajor;
  const decision = ctl.admit(opts.instanceId !== undefined ? { ...request, instanceId: opts.instanceId } : request);
  controlOut = { channel, request, decision };
}
const out = { ok: true, generatedAt: new Date().toISOString(), rollout: rolloutState, compat: { summary: compatSummary, results: compat }, reports: anon, ...(controlOut ? { control: controlOut } : {}) };
try { fs.writeFileSync(opts.out, JSON.stringify(out, null, 2) + '\n', 'utf8'); } catch { bail(2, 'bad-out'); }
// stdout 仅摘要，不含任何报告原文
console.log(JSON.stringify({ ok: true, batches: batches.length, rollout: { open: rolloutState.open, total: rolloutState.total, failures: rolloutState.failures, errorRate: rolloutState.errorRate }, compat: compatSummary, anonymized: { reported: anon.reported, skipped: anon.skipped, minBucket: anon.minBucket, suppressed: anon.suppressed }, out: opts.out, ...(controlOut ? { control: controlOut } : {}) }));
process.exit(0);
