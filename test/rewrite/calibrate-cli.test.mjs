// M6 · 预注册校准 CLI 集成测试（F1/F2）：criteria 解释、evaluations/waiveLines 透传、补充跑、哈希校验。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { makeCalibrationPlan, DEFAULT_CRITERIA } from '../../tools/offline/calibration.js';
import { LEDGER_CONVERTER_VERSION } from '../../src/ledgerimport.js';

const CLI = fileURLToPath(new URL('../../tools/migrate-calibrate.mjs', import.meta.url));
const EVAL_OK = { retrieval: { retrievalMeetsThreshold: true, keyEventCoverageMeets: true }, selfRelation: { selfEvidence: true, relationEvidence: true }, continuity: { pairedDiffs: [{ category: 'retrieval', lowerBound: 0 }] } };
const oldU = (id, text, over = {}) => ({ id, type: 'utterance', ts: '2026-11-02T13:54:13.115Z', source: 'system', origin: 'self', text, refs: [], visibility: 'private', ...over });
const linesOf = (events) => events.map((e) => (typeof e === 'string' ? e : JSON.stringify(e))).join('\n') + '\n';
const A = [oldU('ev_a1', '在。'), oldU('ev_a2', '今天看了一部讲灯塔的电影。'), '{not-json', oldU('ev_a3', '晚安。')];
const B = [oldU('ev_a1', '在。'), oldU('ev_a2', '今天看了一部讲灯塔的电影。'), oldU('ev_a3', '晚安。'), oldU('ev_b1', '新账独有的后半句。')];

function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), 'mig-cal-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function planFile(dir, spec) {
  const made = makeCalibrationPlan({ id: 'cal-cli', converterVersion: LEDGER_CONVERTER_VERSION, now: '2026-12-20T08:07:16.032Z', ...spec });
  assert.equal(made.ok, true, made.why);
  const f = join(dir, `plan-${Math.random().toString(16).slice(2)}.json`);
  writeFileSync(f, JSON.stringify(made.plan, null, 2), 'utf8');
  return f;
}
function runCli(args) {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
  let report = null;
  try { report = JSON.parse(r.stdout); } catch { /* 非 JSON 输出 */ }
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, report };
}

test('CLI：waiveLines + 内联 evaluations 透传 → gate 五类全过，前缀对照一致，exit 0', (t) => {
  const dir = workspace(t);
  const fa = join(dir, 'a.jsonl'), fb = join(dir, 'b.jsonl');
  writeFileSync(fa, linesOf(A), 'utf8'); writeFileSync(fb, linesOf(B), 'utf8');
  const pf = planFile(dir, { ledgers: [
    { name: '云雀', role: 'calibrate', eventsFile: fa, waiveLines: [3], evaluations: EVAL_OK },
    { name: '云湄', role: 'validate', eventsFile: fb, evaluations: EVAL_OK },
  ] });
  const { status, report, stderr } = runCli(['--plan', pf]);
  assert.equal(status, 0, stderr + JSON.stringify(report?.checks));
  assert.equal(report.pass, true); assert.equal(report.criteriaMet, true); assert.equal(report.verdict, 'pass');
  assert.equal(report.countsTowardPreregisteredVerdict, true); assert.equal(report.supplemental, null);
  assert.equal(report.runs.length, 2);
  assert.equal(report.runs[0].gate.pass, true); assert.equal(report.runs[0].summary.waivedCount, 1);
  assert.deepEqual(report.runs[0].waiveLines, [3]); assert.equal(report.runs[0].evaluationsProvided, true);
  assert.equal(report.runs[0].hashMatchRate, 1); assert.equal(report.runs[1].gate.pass, true);
  assert.equal(report.prefixPairs.length, 1); assert.equal(report.prefixPairs[0].commonCount, 3);
  assert.equal(report.prefixPairs[0].mismatches.length, 0);
  assert.equal(report.checks.gatePass.ok, true); assert.equal(report.checks.hashMatchRate.actual, 1);
  assert.equal(report.checks.prefixMatch.mismatchCount, 0); assert.equal(report.checks.allowedIterations.ok, true);
  assert.deepEqual(report.plan.criteria.gatePass, DEFAULT_CRITERIA.gatePass);
});

test('CLI：不带 evaluations → gate 的 retrieval/self-relation-evidence/continuity 必 false，不能判通过', (t) => {
  const dir = workspace(t);
  const fa = join(dir, 'a.jsonl'), fb = join(dir, 'b.jsonl');
  writeFileSync(fa, linesOf(A), 'utf8'); writeFileSync(fb, linesOf(B), 'utf8');
  const pf = planFile(dir, { ledgers: [
    { name: '云雀', role: 'calibrate', eventsFile: fa, waiveLines: [3] },
    { name: '云湄', role: 'validate', eventsFile: fb },
  ] });
  const { status, report } = runCli(['--plan', pf]);
  assert.equal(status, 1);
  assert.equal(report.pass, false); assert.equal(report.checks.gatePass.ok, false);
  for (const r of report.runs) {
    assert.equal(r.gate.pass, false);
    for (const c of ['retrieval', 'self-relation-evidence', 'continuity']) assert.equal(r.gate.failedCategories.includes(c), true, c);
    assert.equal(r.gate.categories['data-integrity'], true);
    assert.equal(r.evaluationsProvided, false);
  }
  assert.equal(report.verdict, 'validation-failed');
  assert.equal(report.action, 'validation-failed-no-same-ledger-rerun');
  assert.equal(report.retry.mayRerunSameValidateLedgerAsPass, false);
});

test('CLI：不豁免坏行 → 只有 calibrate 失败 → calibration-failed；额度内可迭代，用尽停交主人', (t) => {
  const dir = workspace(t);
  const fa = join(dir, 'a.jsonl'), fb = join(dir, 'b.jsonl');
  writeFileSync(fa, linesOf(A), 'utf8'); writeFileSync(fb, linesOf(B), 'utf8');
  const ledA = { name: '云雀', role: 'calibrate', eventsFile: fa, evaluations: EVAL_OK };
  const ledB = { name: '云湄', role: 'validate', eventsFile: fb, evaluations: EVAL_OK };
  const pf1 = planFile(dir, { ledgers: [ledA, ledB] });
  const r1 = runCli(['--plan', pf1]);
  assert.equal(r1.status, 1);
  assert.equal(r1.report.verdict, 'calibration-failed');
  assert.equal(r1.report.action, 'iterate-calibrate-within-budget');
  assert.equal(r1.report.retry.mayIterateCalibrate, true);
  assert.deepEqual(r1.report.retry.calibrateFailedLedgers, ['云雀']);
  assert.equal(r1.report.runs[0].loaded, true);
  assert.equal(r1.report.runs[0].gate.categories['data-integrity'], false);
  const pf2 = planFile(dir, { iterationsUsed: 3, ledgers: [ledA, ledB] });
  const r2 = runCli(['--plan', pf2]);
  assert.equal(r2.status, 1);
  assert.equal(r2.report.verdict, 'calibration-failed');
  assert.equal(r2.report.action, 'stop-arbitration-owner');
  assert.equal(r2.report.retry.mayIterateCalibrate, false);
});

test('CLI：iterationsUsed 超过 allowedIterations → iteration-cap-exceeded（即使其余全绿）', (t) => {
  const dir = workspace(t);
  const fa = join(dir, 'a.jsonl'), fb = join(dir, 'b.jsonl');
  writeFileSync(fa, linesOf(A), 'utf8'); writeFileSync(fb, linesOf(B), 'utf8');
  const pf = planFile(dir, { iterationsUsed: 4, ledgers: [
    { name: '云雀', role: 'calibrate', eventsFile: fa, waiveLines: [3], evaluations: EVAL_OK },
    { name: '云湄', role: 'validate', eventsFile: fb, evaluations: EVAL_OK },
  ] });
  const { status, report } = runCli(['--plan', pf]);
  assert.equal(status, 1);
  assert.equal(report.verdict, 'iteration-cap-exceeded');
  assert.equal(report.action, 'stop-arbitration-owner');
  assert.equal(report.checks.gatePass.ok, true);
  assert.equal(report.checks.allowedIterations.ok, false);
  assert.equal(report.checks.allowedIterations.allowed, 3); assert.equal(report.checks.allowedIterations.used, 4);
});

test('CLI：hashMatchRate / prefixMatch / maxPrefixMismatch 来自 plan.criteria', (t) => {
  const dir = workspace(t);
  const fa = join(dir, 'a.jsonl'), fb = join(dir, 'b.jsonl');
  writeFileSync(fa, linesOf(A), 'utf8'); writeFileSync(fb, linesOf(B), 'utf8');
  const ledA = { name: '云雀', role: 'calibrate', eventsFile: fa, evaluations: EVAL_OK };
  const ledB = { name: '云湄', role: 'validate', eventsFile: fb, evaluations: EVAL_OK };
  // 无豁免：4 源（3 好 + 1 坏行）里 3 哈希匹配 → 0.75；关掉 gate/prefix 后只由 hashMatchRate 阈值决定
  const pfLo = planFile(dir, { criteria: { ...DEFAULT_CRITERIA, gatePass: false, prefixMatch: false, hashMatchRate: 0.75 }, ledgers: [ledA] });
  const lo = runCli(['--plan', pfLo]);
  assert.equal(lo.status, 0, JSON.stringify(lo.report?.checks));
  assert.equal(lo.report.checks.hashMatchRate.actual, 0.75);
  assert.equal(lo.report.checks.gatePass.required, false); assert.equal(lo.report.checks.prefixMatch.required, false);
  const pfHi = planFile(dir, { criteria: { ...DEFAULT_CRITERIA, gatePass: false, prefixMatch: false, hashMatchRate: 0.9 }, ledgers: [ledA] });
  const hi = runCli(['--plan', pfHi]);
  assert.equal(hi.status, 1); assert.equal(hi.report.criteriaMet, false);
  assert.equal(hi.report.reasons.includes('hashMatchRate'), true);
  // 前缀不一致：同 id 同正文，audience 一个 private(owner) 一个 public → 1 处 mismatch
  const fc = join(dir, 'c.jsonl'), fd = join(dir, 'd.jsonl');
  writeFileSync(fc, linesOf([oldU('ev_p', '同一句话。')]), 'utf8');
  writeFileSync(fd, linesOf([oldU('ev_p', '同一句话。', { visibility: 'public' })]), 'utf8');
  const ledC = { name: '甲', role: 'calibrate', eventsFile: fc, evaluations: EVAL_OK };
  const ledD = { name: '乙', role: 'validate', eventsFile: fd, evaluations: EVAL_OK };
  const pfP0 = planFile(dir, { ledgers: [ledC, ledD] });
  const p0 = runCli(['--plan', pfP0]);
  assert.equal(p0.status, 1);
  assert.equal(p0.report.prefixPairs[0].mismatches.length, 1);
  assert.equal(p0.report.checks.prefixMatch.mismatchCount, 1);
  assert.equal(p0.report.checks.prefixMatch.ok, false);
  assert.equal(p0.report.verdict, 'validation-failed'); // 不一致对含 validate 角色
  const pfP1 = planFile(dir, { criteria: { ...DEFAULT_CRITERIA, maxPrefixMismatch: 1 }, ledgers: [ledC, ledD] });
  const p1 = runCli(['--plan', pfP1]);
  assert.equal(p1.status, 0, JSON.stringify(p1.report?.checks));
  assert.equal(p1.report.checks.prefixMatch.mismatchCount, 1); assert.equal(p1.report.checks.prefixMatch.ok, true);
});

test('CLI：planHash 被篡改/缺失 → exit 2，不跑账本', (t) => {
  const dir = workspace(t);
  const fa = join(dir, 'a.jsonl');
  writeFileSync(fa, linesOf(A), 'utf8');
  const pf = planFile(dir, { ledgers: [{ name: '云雀', role: 'calibrate', eventsFile: fa, waiveLines: [3], evaluations: EVAL_OK }] });
  const raw = JSON.parse(readFileSync(pf, 'utf8'));
  raw.criteria = { ...raw.criteria, allowedIterations: 9 };
  writeFileSync(pf, JSON.stringify(raw), 'utf8');
  const bad = runCli(['--plan', pf]);
  assert.equal(bad.status, 2); assert.equal(bad.report, null); assert.match(bad.stderr, /plan-hash-mismatch/);
  delete raw.planHash;
  writeFileSync(pf, JSON.stringify(raw), 'utf8');
  const missing = runCli(['--plan', pf]);
  assert.equal(missing.status, 2); assert.match(missing.stderr, /plan-hash-mismatch/);
});

test('CLI：--only/--role 补充跑（消融/反向轮换）不算预注册结论；失败标 supplemental-fail', (t) => {
  const dir = workspace(t);
  const fa = join(dir, 'a.jsonl'), fb = join(dir, 'b.jsonl');
  writeFileSync(fa, linesOf(A), 'utf8'); writeFileSync(fb, linesOf(B), 'utf8');
  const pfOk = planFile(dir, { ledgers: [
    { name: '云雀', role: 'calibrate', eventsFile: fa, waiveLines: [3], evaluations: EVAL_OK },
    { name: '云湄', role: 'validate', eventsFile: fb, evaluations: EVAL_OK },
  ] });
  const out = join(dir, 'out.json');
  const ok = runCli(['--plan', pfOk, '--only', '云雀', '--role', 'validate', '--out', out]);
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(ok.report.runs.length, 1); assert.equal(ok.report.runs[0].role, 'validate');
  assert.equal(ok.report.verdict, 'supplemental-pass'); assert.equal(ok.report.criteriaMet, true);
  assert.equal(ok.report.countsTowardPreregisteredVerdict, false);
  assert.equal(ok.report.supplemental.countsTowardPreregisteredVerdict, false);
  assert.deepEqual(ok.report.supplemental.only, '云雀'); assert.equal(ok.report.supplemental.roleOverride, 'validate');
  assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')).verdict, 'supplemental-pass');
  // 失败补跑：不是 validation-failed
  const pfBad = planFile(dir, { ledgers: [{ name: '云雀', role: 'calibrate', eventsFile: fa, evaluations: EVAL_OK }] });
  const bad = runCli(['--plan', pfBad, '--only', '云雀', '--role', 'validate']);
  assert.equal(bad.status, 1); assert.equal(bad.report.verdict, 'supplemental-fail');
  assert.equal(bad.report.retry.mayRerunSameValidateLedgerAsPass, false);
  // 参数闸
  assert.equal(runCli(['--plan', pfOk, '--role', 'validate']).status, 2);
  assert.equal(runCli(['--plan', pfOk, '--only', '不存在']).status, 2);
  assert.equal(runCli(['--plan', pfOk, '--only', '云雀', '--role', 'boss']).status, 2);
});

test('CLI：--sanitized-out 输出 M8 白名单 k-匿名视图（无路径/哈希/账本名/正文）', (t) => {
  const dir = workspace(t);
  const fa = join(dir, 'a.jsonl'), fb = join(dir, 'b.jsonl'), sf = join(dir, 'sanitized.json');
  writeFileSync(fa, linesOf(A), 'utf8'); writeFileSync(fb, linesOf(B), 'utf8');
  const pf = planFile(dir, { ledgers: [
    { name: '云雀', role: 'calibrate', eventsFile: fa, waiveLines: [3], evaluations: EVAL_OK },
    { name: '云湄', role: 'validate', eventsFile: fb, evaluations: EVAL_OK },
  ] });
  const { status, report } = runCli(['--plan', pf, '--sanitized-out', sf]);
  assert.equal(status, 0, JSON.stringify(report?.checks));
  const san = JSON.parse(readFileSync(sf, 'utf8'));
  assert.equal(san.errorCode, 'OK'); assert.equal(san.phase, 'calibrating');
  assert.equal(san.converterVersion, LEDGER_CONVERTER_VERSION);
  assert.equal(san.checks.gatePass, true); assert.equal(san.checks.prefixMatch, true);
  assert.equal(typeof san.eventCountBucket, 'string'); assert.equal(san.kMin, 10);
  const text = JSON.stringify(san);
  for (const leak of [dir, 'a.jsonl', '云雀', '云湄', '在。', '晚安', report.plan.planHash]) assert.equal(text.includes(leak), false, leak);
});
