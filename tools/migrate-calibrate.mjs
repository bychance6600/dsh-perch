#!/usr/bin/env node
/**
 * M6 · 预注册校准链 CLI：按预注册 plan 跑多账本 dry-run + 共同前缀对照 + 语义对账 + 按 plan.criteria 出判定。
 * 用法：node tools/migrate-calibrate.mjs --plan PLAN.json [--out F] [--only 账本名] [--role calibrate|validate] [--sanitized-out F]
 *   plan 的 ledger 可带 `waiveLines: [正整数]` 与内联 `evaluations: {retrieval, selfRelation, continuity}`（随 planHash 冻结）。
 *   --only / --role 只用于 7.4 消融 / 7.8 反向轮换的补充跑（报告标 supplemental，不计入预注册结论）。
 * 退出码：0 = 判据全过，1 = 判据未过（见 report.verdict），2 = 参数/计划/哈希错误。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { planLegacyImport, parseLegacyLedger, LEDGER_CONVERTER_VERSION } from '../src/ledgerimport.js';
import { reconcileSemantics } from './offline/normative.js';
import { makeCalibrationPlan, commonEvents, comparePrefixOutputs, judgeCalibration, CALIBRATION_ROLES } from './offline/calibration.js';
import { sanitizeMigrationReport } from './offline/migreport.js';

function fail(msg, code = 2) { process.stderr.write(`${msg}\n`); process.exit(code); }
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
try {
  const argv = process.argv.slice(2), map = new Map();
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i].startsWith('--')) {
      if (argv[i + 1] === undefined || argv[i + 1].startsWith('--')) map.set(argv[i], ''); else { map.set(argv[i], argv[i + 1]); i += 1; }
    }
  }
  for (const k of map.keys()) if (!['--plan', '--out', '--only', '--role', '--sanitized-out'].includes(k)) fail(`bad-args: unknown ${k}`);
  const pf = map.get('--plan'), out = map.get('--out'), only = map.get('--only'), roleOverride = map.get('--role'), sanOut = map.get('--sanitized-out');
  if (!pf) fail('usage: node tools/migrate-calibrate.mjs --plan PLAN.json [--out F] [--only NAME] [--role calibrate|validate]');
  if (roleOverride !== undefined && !CALIBRATION_ROLES.includes(roleOverride)) fail('bad-args: --role must be calibrate|validate');
  if (roleOverride !== undefined && !only) fail('bad-args: --role requires --only (supplemental single-ledger run)');
  let t = readFileSync(pf, 'utf8'); if (t.charCodeAt(0) === 0xfeff) t = t.slice(1);
  let raw;
  try { raw = JSON.parse(t); } catch { fail('bad plan: bad-json'); }
  const made = makeCalibrationPlan(raw);
  if (!made.ok) fail(`bad plan: ${made.why}`);
  const plan = made.plan;
  if (typeof raw.planHash !== 'string' || raw.planHash !== plan.planHash) fail(`plan-hash-mismatch: file=${String(raw.planHash)} recomputed=${plan.planHash}`);
  if (plan.converterVersion !== LEDGER_CONVERTER_VERSION) fail(`converter-version-mismatch: plan=${plan.converterVersion} runtime=${LEDGER_CONVERTER_VERSION}`);
  let ledgers = plan.ledgers;
  if (only !== undefined) {
    ledgers = ledgers.filter((l) => l.name === only);
    if (ledgers.length !== 1) fail(`bad-args: --only matched ${ledgers.length} ledgers`);
  }
  const supplemental = only !== undefined || roleOverride !== undefined;
  const runs = [], migrated = new Map();
  for (const l of ledgers) {
    const role = roleOverride ?? l.role;
    if (!l.eventsFile) { runs.push({ ledger: l.name, role, loaded: false, ok: false, error: 'no-events-file' }); continue; }
    let rawText;
    try { rawText = readFileSync(l.eventsFile, 'utf8'); } catch (e) { runs.push({ ledger: l.name, role, loaded: false, ok: false, error: `read-failed:${e.message}` }); continue; }
    const waiveLines = Array.isArray(l.waiveLines) ? l.waiveLines : [];
    const evaluations = isObj(l.evaluations) ? l.evaluations : undefined;
    const p = planLegacyImport({ rawText, waiveLines, evaluations });
    if (!p.ok) { runs.push({ ledger: l.name, role, loaded: false, ok: false, error: p.why }); continue; }
    const olds = parseLegacyLedger(rawText).events;
    const rec = reconcileSemantics(olds, p.migratedEvents);
    const src = p.summary.sourceEvents, hm = p.summary.hashMatches;
    migrated.set(l.name, p.migratedEvents);
    runs.push({
      ledger: l.name, role, loaded: true, ok: p.gate.pass === true,
      gate: { pass: p.gate.pass, reason: p.gate.reason, categories: p.gate.categories, failedCategories: p.gate.failedCategories },
      summary: p.summary, reconcile: rec, converterVersion: p.converterVersion,
      waiveLines, evaluationsProvided: evaluations !== undefined,
      sourceEvents: src, hashMatches: hm, hashMatchRate: src === 0 ? 1 : hm / src,
    });
  }
  // 共同前缀对照：只对成功读入的账本两两配对；任一侧缺失 → skipped（判据按不过处理）。
  const prefixPairs = [];
  for (let i = 0; i < ledgers.length; i += 1) {
    for (let j = i + 1; j < ledgers.length; j += 1) {
      const an = ledgers[i].name, bn = ledgers[j].name;
      const a = migrated.get(an), b = migrated.get(bn);
      if (!a || !b) { prefixPairs.push({ pair: `${an}/${bn}`, skipped: true }); continue; }
      const c = commonEvents(a, b);
      prefixPairs.push({ pair: `${an}/${bn}`, commonCount: c.common.length, aOnly: c.aOnly.length, bOnly: c.bOnly.length, mismatches: comparePrefixOutputs(a, b) });
    }
  }
  const judged = judgeCalibration({ plan, runs, prefixPairs, supplemental: supplemental ? { only, roleOverride: roleOverride ?? null } : null });
  if (!judged.ok) fail(`judge-failed: ${judged.why}`);
  const report = {
    plan: { id: plan.id, converterVersion: plan.converterVersion, planHash: plan.planHash, criteria: plan.criteria, iterationsUsed: plan.iterationsUsed, createdAt: plan.createdAt },
    supplemental: supplemental ? { only: only ?? null, roleOverride: roleOverride ?? null, countsTowardPreregisteredVerdict: false } : null,
    countsTowardPreregisteredVerdict: !supplemental,
    pass: judged.pass, criteriaMet: judged.criteriaMet, verdict: judged.verdict, action: judged.action, reasons: judged.reasons,
    checks: judged.checks, retry: judged.retry, failureHandling: judged.failureHandling,
    runs, prefixPairs,
  };
  if (out) writeFileSync(out, JSON.stringify(report, null, 2), 'utf8');
  // M8 接线（F3）：可选 k-匿名上报视图（白名单字段 + 桶化；不含路径/哈希/正文/事件 ID/账本名）。
  if (sanOut) {
    const eventCount = runs.reduce((n, r) => n + (r.loaded === true && Number.isInteger(r.sourceEvents) ? r.sourceEvents : 0), 0);
    const san = sanitizeMigrationReport({
      converterVersion: plan.converterVersion, phase: 'calibrating', errorCode: judged.criteriaMet ? 'OK' : String(judged.verdict), eventCount,
      checks: { gatePass: judged.checks.gatePass.ok, semantics: judged.checks.semantics.ok, hashMatchRate: judged.checks.hashMatchRate.ok, prefixMatch: judged.checks.prefixMatch.ok, allowedIterations: judged.checks.allowedIterations.ok, ruleBinding: judged.checks.ruleBinding.ok },
    });
    writeFileSync(sanOut, JSON.stringify(san.ok ? san.report : { ok: false, why: san.why }, null, 2), 'utf8');
  }
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  process.exit(judged.criteriaMet ? 0 : 1);
} catch (e) { fail(`migrate-calibrate failed: ${e && e.message ? e.message : e}`); }
