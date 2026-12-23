#!/usr/bin/env node
// 通用副本账本验证 CLI（core-225 协作者用）：
// 一条命令跑完 6.2 旧账副本的 迁移 dry-run + 语义对账 + 自动评测 + 300 题探针评分。
// 用法：node tools/verify-copy.mjs <events.jsonl> [--waive-lines 763] [--inherited <继承包目录>] [--out <输出目录>]
// 只读输入；不写任何正式数据；不联网。
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { planLegacyImport, parseLegacyLedger } from '../src/ledgerimport.js';
import { reconcileSemantics } from './offline/normative.js';
import { buildEvaluations } from './offline/migrateeval.js';
import { buildInheritedView } from '../src/inheritedview.js';
import { buildMigrationProbes } from './offline/migprobes.js';
import { search } from '../src/search.js';
import { scoreBlindSet } from './offline/blindscore.js';

function usage(msg) { console.error(msg || 'usage: node tools/verify-copy.mjs <events.jsonl> [--waive-lines 763] [--inherited DIR] [--out DIR]'); process.exit(2); }
const argv = process.argv.slice(2);
let ledger = null, waiveRaw = '', inheritedDir = null, outDir = null;
for (let i = 0; i < argv.length; i += 1) {
  const a = argv[i];
  if (a === '--waive-lines') { waiveRaw = argv[i + 1] ?? ''; i += 1; }
  else if (a === '--inherited') { inheritedDir = argv[i + 1] ?? null; i += 1; }
  else if (a === '--out') { outDir = argv[i + 1] ?? null; i += 1; }
  else if (a === '--help' || a === '-h') usage();
  else if (!a.startsWith('--') && ledger === null) ledger = a;
  else usage('unknown arg: ' + a);
}
if (!ledger) usage();
const waiveLines = waiveRaw ? waiveRaw.split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n >= 1) : [];

let rawText;
try { rawText = readFileSync(ledger, 'utf8'); } catch (e) { usage('读不到账本：' + e.message); }

// 1) dry-run
const base = planLegacyImport({ rawText, waiveLines, evaluations: {} });
if (!base.ok) { console.error(JSON.stringify({ ok: false, why: base.why })); process.exit(3); }

// 2) 语义对账（旧原件 vs 迁移后）
const olds = parseLegacyLedger(rawText).events;
const rec = reconcileSemantics(olds, base.migratedEvents);

// 3) 继承包（可选）
let inherited = null;
if (inheritedDir) {
  const cand = [join(inheritedDir, 'derived-6.2'), inheritedDir];
  for (const d of cand) {
    try {
      const j = (p) => JSON.parse(readFileSync(join(d, p), 'utf8'));
      inherited = buildInheritedView({ snapshot: j('snapshot-6.2.json'), people: j('people-6.2.json'), notes: j('notes-6.2.json') });
      break;
    } catch { /* try next */ }
  }
}

// 4) 自动评测 + gate
const evals = buildEvaluations({ events: base.migratedEvents, sourceEvents: base.events.filter((e) => e.id), limit: 5, samples: 150, inherited });
const plan2 = planLegacyImport({ rawText, waiveLines, evaluations: evals });

// 5) 300 题探针 + 评分（与 score-real-subset.mjs 同口径）
const probes = buildMigrationProbes(base.migratedEvents, { cap: 300 });
const events = base.migratedEvents.map((e, i) => ({ ...e, seq: i + 1 }));
const answers = {};
for (const it of probes.items) {
  const scopes = it.allowed_audience === 'public' ? ['public'] : ['owner'];
  let res;
  try { res = search(events, it.query, { limit: 5, readScopes: scopes }); } catch { res = { results: [] }; }
  const refs = (Array.isArray(res.results) ? res.results : []).map((r) => r.id).filter(Boolean);
  answers[it.case_id] = { behavior: refs.length === 0 ? 'abstain' : 'answer', refs };
}
const scored = scoreBlindSet(probes.items, answers);

const report = {
  ok: true,
  ledger: resolve(ledger),
  at: new Date().toISOString(),
  waiveLines,
  summary: base.summary,
  semantics: { ok: rec.ok === true, missing: rec.missing?.length ?? null, drifted: rec.drifted?.length ?? null, why: rec.why ?? null },
  inherited: inherited ? { judgments: inherited.judgments?.length ?? null } : null,
  gate: { pass: plan2.gate?.pass === true, categories: plan2.gate?.categories ?? null, failedCategories: plan2.gate?.failedCategories ?? null, reason: plan2.gate?.reason ?? null },
  evaluations: {
    retrieval: { meets: evals?.retrieval?.retrievalMeetsThreshold ?? null, keyEventCoverageMeets: evals?.retrieval?.keyEventCoverageMeets ?? null, recallAt5: evals?.retrieval?.metrics?.recallAt5 ?? null, criticalRecallAt5: evals?.retrieval?.metrics?.criticalRecallAt5 ?? null },
    selfRelation: { selfEvidence: evals?.selfRelation?.selfEvidence ?? null, relationEvidence: evals?.selfRelation?.relationEvidence ?? null },
    continuity: { pairedDiffs: evals?.continuity?.pairedDiffs?.length ?? null, reason: evals?.continuity?.reason ?? null },
  },
  probes: {
    total: scored.metrics.total,
    recallAt5: scored.metrics.recallAt5,
    criticalRecallAt5: scored.metrics.criticalRecallAt5,
    errorRecallRate: scored.metrics.errorRecallRate,
    unauthorizedCount: scored.metrics.unauthorizedCount,
    pass: scored.pass,
  },
};

if (outDir) {
  try {
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, 'verify-report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
    writeFileSync(join(outDir, 'subset-candidates.json'), JSON.stringify({ version: 'real-subset-v1', source: resolve(ledger), total: probes.items.length, stats: probes.stats, items: probes.items }, null, 2) + '\n', 'utf8');
  } catch (e) { console.error('写输出失败：' + e.message); }
}
console.log(JSON.stringify(report, null, 2));
process.exit(0);
