// M10 预检：云雀/云湄 完整评测 + gate 复测（含 inherited-6.2 继承包）。
import { readFileSync } from 'node:fs';
import { planLegacyImport } from '../src/ledgerimport.js';
import { buildEvaluations } from './offline/migrateeval.js';
import { buildInheritedView } from '../src/inheritedview.js';
import { buildMigrationProbes } from './offline/migprobes.js';

const cases = [
  ['云雀', 'D:/perch/integration/2026-12-16/yunque-copy/events.jsonl', [763], 'D:/perch/integration/2026-12-16/yunque-copy/inherited-6.2'],
  ['云湄', 'D:/perch/integration/2026-12-16/data-root-62/events.jsonl', [763], 'D:/perch/integration/2026-12-16/data-root-copy/inherited-6.2'],
];
for (const [name, file, waive, inhDir] of cases) {
  const rawText = readFileSync(file, 'utf8');
  const plan = planLegacyImport({ rawText, waiveLines: waive, evaluations: {} });
  let inherited = null;
  try {
    const j = (p) => JSON.parse(readFileSync(`${inhDir}/derived-6.2/${p}`, 'utf8'));
    inherited = buildInheritedView({ snapshot: j('snapshot-6.2.json'), people: j('people-6.2.json'), notes: j('notes-6.2.json') });
  } catch { inherited = null; }
  const evals = buildEvaluations({ events: plan.migratedEvents, sourceEvents: plan.events.filter((e) => e.id), limit: 5, samples: 150, inherited });
  const plan2 = planLegacyImport({ rawText, waiveLines: waive, evaluations: evals });
  const probes = buildMigrationProbes(plan2.migratedEvents, { cap: 300 });
  console.log(JSON.stringify({ name, gatePass: plan2.gate.pass, failed: plan2.gate.failedCategories, categories: plan2.gate.categories,
    migrated: plan2.summary.migrated, pendingHuman: plan2.summary.pendingHuman, waived: plan2.summary.waivedCount,
    inheritedJudgments: inherited ? inherited.judgments.length : null,
    retrieval: { recallAt5: evals.retrieval.metrics.recallAt5, critical: evals.retrieval.metrics.criticalRecallAt5, meets: evals.retrieval.retrievalMeetsThreshold },
    probes: probes.stats }, null, 1));
}
