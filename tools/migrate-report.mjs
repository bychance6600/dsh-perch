#!/usr/bin/env node
// M8 · 迁移上报/灰度/兼容矩阵 CLI：读一批本地迁移批次记录（数组）→ 兼容判定 + 灰度熔断 + k-匿名聚合报告。
// 用法：node tools/migrate-report.mjs --in batches.json --out anon-report.json [--min-bucket 10] [--min-code 5] [--window-size 100] [--error-rate 0.05] [--consecutive-fails 5] [--legacy-version 6.2.1 --new-version 1.0.0 --os-family win32 --os-major 11]
// batches.json 每项：{ ok:boolean（该次迁移结果）, report?:{pluginVersion,...,eventCount,durationMs,errorCode,checks...}, compat?:{legacyVersion,newVersion,osFamily,osMajor} }；report 字段可直接摊平在项上。
import fs from 'node:fs';
import { aggregateMigrationReports, sanitizeMigrationReport } from '../src/migreport.js';
import { compatibilityCheck, makeRollout } from '../src/migcompat.js';

const FLAGS = { '--in': 'in', '--out': 'out', '--min-bucket': 'minBucket', '--min-code': 'minCode', '--window-size': 'windowSize', '--error-rate': 'errorRate', '--consecutive-fails': 'consecutiveFails', '--legacy-version': 'legacyVersion', '--new-version': 'newVersion', '--os-family': 'osFamily', '--os-major': 'osMajor' };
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
const out = { ok: true, generatedAt: new Date().toISOString(), rollout: rolloutState, compat: { summary: compatSummary, results: compat }, reports: anon };
try { fs.writeFileSync(opts.out, JSON.stringify(out, null, 2) + '\n', 'utf8'); } catch { bail(2, 'bad-out'); }
// stdout 仅摘要，不含任何报告原文
console.log(JSON.stringify({ ok: true, batches: batches.length, rollout: { open: rolloutState.open, total: rolloutState.total, failures: rolloutState.failures, errorRate: rolloutState.errorRate }, compat: compatSummary, anonymized: { reported: anon.reported, skipped: anon.skipped, minBucket: anon.minBucket, suppressed: anon.suppressed }, out: opts.out }));
process.exit(0);
