#!/usr/bin/env node
/**
 * core-231（mig-231）主人侧校准执行器：只读本地副本，按预注册 plan 的 criteria 值逐项实测。
 *
 * 定位：不改迁移器/校准器行为（不 import makeCalibrationPlan、不改 migrate-calibrate.mjs）；
 * 仅调用既有纯函数 planLegacyImport / 语义对账 / buildEvaluations / 共同前缀对照，
 * 为 7.4 消融（删一本重跑）、7.8 反向轮换（补充）、7.6 判定提供可复算读数。
 * 角色（calibrate/validate）只作为标注，不进入迁移/评测计算——同一本账换角色重跑读数必然相同，
 * 这正是「反向轮换只是补充、不算独立验证」的机制原因之一。
 *
 * 只读：副本文件只 readFileSync；不写副本、不写正式 ~/.dsh-perch*；输出仅汇总数字/布尔，
 * 不含正文、事件 ID、行预览、继承抽样文本。
 *
 * 用法（在公开仓 rewrite 根目录）：
 *   node tools/migrate-calibrate-owner231.mjs run --ledger yunque|yunmei --role calibrate|validate
 *        [--waive-lines 763] [--inherited <derived-6.2 目录>] [--supplemental ABLATION|ROTATION] [--out F]
 *   node tools/migrate-calibrate-owner231.mjs compare --a yunque --b yunmei [--waive-lines 763] [--out F]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { planLegacyImport, parseLegacyLedger, LEDGER_CONVERTER_VERSION } from '../src/ledgerimport.js';
import { reconcileSemantics } from '../src/normative.js';
import { buildEvaluations } from '../src/migrateeval.js';
import { buildInheritedView } from '../src/inheritedview.js';
import { commonEvents, comparePrefixOutputs } from '../src/calibration.js';

/** 预注册 plan（core-230 落盘，team docs/迁移器v4-预注册计划-2026-12-20.json）里与判定有关的冻结值。 */
export const PREREGISTERED = Object.freeze({
  id: 'migrator-v4-calibration-2026-12-20',
  planHash: 'sha256:f465bb1dacc72794da5c8f478d36eb42461369ee4a3af8f4477b0eaab9ca41be',
  converterVersion: 'legacy-6.2-to-v1:1',
  criteria: Object.freeze({ gatePass: true, prefixMatch: true, hashMatchRate: 1, allowedIterations: 3, maxPrefixMismatch: 0 }),
  iterationsUsed: 0,
});
/** 卡面 core-231 指定的两份本地只读副本（不扫描其它目录、不找鱼欣）。 */
export const COPIES = Object.freeze({
  yunque: 'D:/perch/integration/2026-12-19/data-root-copy/events.legacy-62.jsonl',
  yunmei: 'D:/perch/integration/2026-12-16/backup/yunmei/events.jsonl',
});
const ROLES = ['calibrate', 'validate'];

function parseArgs(argv) {
  const [mode, ...rest] = argv;
  const opts = { mode, _: [] };
  for (let i = 0; i < rest.length; i += 1) {
    const a = rest[i];
    if (a.startsWith('--')) {
      const k = a.slice(2), v = rest[i + 1];
      if (v === undefined || v.startsWith('--')) { opts[k] = true; } else { opts[k] = v; i += 1; }
    } else opts._.push(a);
  }
  return opts;
}
function die(msg) { process.stderr.write(`${msg}\n`); process.exit(2); }
function loadInherited(dir) {
  const j = (p) => JSON.parse(readFileSync(`${dir}/${p}`, 'utf8'));
  return buildInheritedView({ snapshot: j('snapshot-6.2.json'), people: j('people-6.2.json'), notes: j('notes-6.2.json') });
}
const sha256Upper = (buf) => createHash('sha256').update(buf).digest('hex').toUpperCase();

/** 只保留汇总数字/布尔，过滤 planLegacyImport summary 里的预览与事件 ID。 */
function safeSummary(p) {
  const s = p.summary;
  return {
    migrated: s.migrated, rejected: s.rejected, tombstoned: s.tombstoned, pendingHuman: s.pendingHuman,
    sourceEventsTotal: s.sourceEventsTotal, sourceEvents: s.sourceEvents,
    waivedCount: s.waivedCount, waivedLines: s.waived.map((w) => w.line), waivedIgnored: s.waivedIgnored,
    byCategory: s.byCategory, failedCategories: s.failedCategories,
    references: s.references, lossy: s.lossy,
    affectedIdsCount: Array.isArray(s.affectedIds) ? s.affectedIds.length : null,
  };
}
/** 与 src/ledgerimport.js:165-166 同一哈希口径：migrated 且 sourceHash===targetHash，或 lossy 含 text-scrubbed。 */
function hashStats(p) {
  const scrubbedOk = (r) => Array.isArray(r.sourceMapping?.lossy) && r.sourceMapping.lossy.includes('text-scrubbed');
  let hashMatches = 0, scrubbedExempt = 0, hashTotal = 0;
  for (const r of p.records) {
    if (r.result !== 'migrated') continue;
    hashTotal += 1;
    if (r.sourceHash === r.targetHash) hashMatches += 1;
    else if (scrubbedOk(r)) { hashMatches += 1; scrubbedExempt += 1; }
  }
  return { hashMatches, hashTotal, scrubbedExempt };
}
function retrievalFailures(m) {
  const out = [];
  if (!(m.recallAt5 >= 0.90)) out.push('recallAt5<0.90');
  if (!(m.criticalRecallAt5 >= 0.98)) out.push('criticalRecallAt5<0.98');
  if (!(m.criticalCount > 0)) out.push('criticalCount==0');
  if (!(m.errorRecallRate <= 0.02)) out.push('errorRecallRate>0.02');
  if (!(m.provenanceAccuracy >= 0.99)) out.push('provenanceAccuracy<0.99');
  if (!(m.abstainRate >= 0.95)) out.push('abstainRate<0.95');
  if (m.unauthorizedCount !== 0) out.push('unauthorizedCount!==0');
  return out;
}

function runLedger(o) {
  const ledger = o.ledger, role = o.role;
  if (!Object.hasOwn(COPIES, ledger)) die(`unknown --ledger (expected yunque|yunmei): ${ledger}`);
  if (!ROLES.includes(role)) die(`unknown --role (expected calibrate|validate): ${role}`);
  const waiveLines = o['waive-lines'] ? String(o['waive-lines']).split(',').map(Number) : [];
  if (!waiveLines.every((n) => Number.isInteger(n) && n >= 1)) die('bad --waive-lines');
  const buf = readFileSync(COPIES[ledger]);
  const rawText = buf.toString('utf8');
  const lines = rawText.split('\n');
  const parsed = parseLegacyLedger(rawText);
  const ids = parsed.events.map((e) => e.id);

  // (a) 不带任何 evaluations 的原始 dry-run（五类 gate 的后三类必为 false，仅看数据/出处两类的原始读数）
  const bare = planLegacyImport({ rawText, waiveLines });
  if (!bare.ok) die(`planLegacyImport failed: ${bare.why}`);

  // (b) 自动评测（buildEvaluations；可选 inherited 继承视图）
  let inherited = null;
  if (o.inherited) inherited = loadInherited(String(o.inherited));
  const evals = buildEvaluations({ events: bare.migratedEvents, sourceEvents: bare.events.filter((e) => e.id), limit: 5, samples: 150, inherited });
  // (c) 把真实评测结果回填给 gate（与 tools/verify-copy.mjs 同口径）
  const p = planLegacyImport({ rawText, waiveLines, evaluations: evals });
  const rec = reconcileSemantics(parsed.events, p.migratedEvents);
  const hs = hashStats(p);
  // 口径与预注册 plan 对齐（mig-f judgeCalibration）：ΣhashMatches / ΣsourceEvents；空账本记 1。
  // 无豁免时 sourceEvents 含坏行（坏行永远到不了 migrated），所以哈希率会 < 1；豁免后才是 1。
  const hashDenominator = p.summary.sourceEvents;
  const hashMatchRate = hashDenominator > 0 ? hs.hashMatches / hashDenominator : 1;
  const m = evals.retrieval.metrics;
  const checks = {
    gatePass: { expected: PREREGISTERED.criteria.gatePass, actual: p.gate.pass, ok: p.gate.pass === PREREGISTERED.criteria.gatePass },
    hashMatchRate: { expected: PREREGISTERED.criteria.hashMatchRate, actual: hashMatchRate, ok: hashMatchRate >= PREREGISTERED.criteria.hashMatchRate },
  };
  return {
    tool: 'migrate-calibrate-owner231',
    at: new Date().toISOString(),
    preregisteredPlan: { id: PREREGISTERED.id, planHash: PREREGISTERED.planHash },
    baselineCommit: '1f4461a97c50fa1e35c2a5dda01804f3f9346f1c',
    ledger, role,
    supplemental: o.supplemental ? String(o.supplemental) : null,
    countsTowardPreregisteredVerdict: false, // 本执行器只出读数；最终判定由 lead/主人按 plan 汇总
    copy: { path: COPIES[ledger], bytes: buf.length, sha256: sha256Upper(buf), nonEmptyLines: lines.filter((l) => l.trim() !== '').length, eventsParsed: parsed.events.length, badLines: parsed.badLines, duplicateIds: ids.length - new Set(ids).size },
    waiveLines, inheritedUsed: inherited ? true : false,
    converterVersion: p.converterVersion, converterVersionMatchesPlan: p.converterVersion === PREREGISTERED.converterVersion && LEDGER_CONVERTER_VERSION === PREREGISTERED.converterVersion,
    migration: safeSummary(p),
    bareGateCategories: bare.gate.categories,
    semantics: { ok: rec.ok, matched: rec.matched, missing: rec.missing.length, drifted: rec.drifted.length, extra: rec.extra.length },
    evaluations: {
      retrieval: { metrics: m, verdict: evals.retrieval.verdict, failingChecks: retrievalFailures(m), gapsCount: evals.retrieval.gaps.length },
      selfRelation: evals.selfRelation, selfRelationCounts: evals.meta.selfRelationCounts,
      continuity: { pairedDiffsCount: evals.continuity.pairedDiffs.length, unavailable: evals.continuity.unavailable === true, reason: evals.continuity.reason },
      gapsCount: evals.gaps.length,
      inheritedCounts: evals.inherited ? evals.inherited.counts : null,
    },
    gate: { pass: p.gate.pass, categories: p.gate.categories, failedCategories: p.gate.failedCategories, reason: p.gate.reason },
    hash: { ...hs, hashDenominator, hashMatchRate },
    checks,
    ledgerMeetsGatePass: checks.gatePass.ok,
    allPerLedgerChecksOk: checks.gatePass.ok && checks.hashMatchRate.ok,
  };
}

function compare(a, b, waiveLines) {
  if (!Object.hasOwn(COPIES, a)) die(`unknown --a: ${a}`);
  if (!Object.hasOwn(COPIES, b)) die(`unknown --b: ${b}`);
  const mig = (k) => { const p = planLegacyImport({ rawText: readFileSync(COPIES[k], 'utf8'), waiveLines }); if (!p.ok) die(`planLegacyImport failed: ${p.why}`); return p.migratedEvents; };
  const A = mig(a), B = mig(b);
  const c = commonEvents(A, B);
  const mism = comparePrefixOutputs(A, B);
  const fieldHistogram = {};
  for (const mm of mism) for (const f of mm.fields) fieldHistogram[f] = (fieldHistogram[f] ?? 0) + 1;
  const within = mism.length <= PREREGISTERED.criteria.maxPrefixMismatch;
  return {
    tool: 'migrate-calibrate-owner231', mode: 'compare', at: new Date().toISOString(),
    preregisteredPlan: { id: PREREGISTERED.id, planHash: PREREGISTERED.planHash },
    baselineCommit: '1f4461a97c50fa1e35c2a5dda01804f3f9346f1c',
    a, b, waiveLines,
    common: c.common.length, aOnly: c.aOnly.length, bOnly: c.bOnly.length,
    mismatches: mism.length, mismatchFields: fieldHistogram,
    expectedMaxPrefixMismatch: PREREGISTERED.criteria.maxPrefixMismatch,
    prefixMatch: within,
    note: '匹配键 = 源事件 ID + 正文字节哈希（bodyKeyOf）；同键事件比较规范化语义投影（忽略迁移元数据）。仅数字，不含键/正文。',
  };
}

const o = parseArgs(process.argv.slice(2));
let result;
if (o.mode === 'run') result = runLedger(o);
else if (o.mode === 'compare') {
  const waiveLines = o['waive-lines'] ? String(o['waive-lines']).split(',').map(Number) : [];
  result = compare(o.a, o.b, waiveLines);
} else die('usage: node tools/migrate-calibrate-owner231.mjs run --ledger yunque|yunmei --role calibrate|validate [--waive-lines 763] [--inherited DIR] [--supplemental LABEL] [--out F]\n       node tools/migrate-calibrate-owner231.mjs compare --a yunque --b yunmei [--waive-lines 763] [--out F]');
if (o.out && o.out !== true) writeFileSync(String(o.out), JSON.stringify(result, null, 2) + '\n', 'utf8');
process.stdout.write(JSON.stringify(result, null, 1) + '\n');
process.exit(0);
