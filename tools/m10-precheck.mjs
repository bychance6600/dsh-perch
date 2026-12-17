// M10 预检：云雀/云湄 完整评测 + gate 复测（M1–M7 修正后）。
import { readFileSync } from 'node:fs';
import { planLegacyImport } from '../src/ledgerimport.js';
import { buildEvaluations } from '../src/migrateeval.js';
import { buildMigrationProbes } from '../src/migprobes.js';

for (const [name, file, waive] of [
  ['云雀', 'D:/perch/integration/2026-12-16/yunque-copy/events.jsonl', [763]],
  ['云湄', 'D:/perch/integration/2026-12-16/data-root-62/events.jsonl', [763]],
]) {
  const rawText = readFileSync(file, 'utf8');
  const plan = planLegacyImport({ rawText, waiveLines: waive, evaluations: {} });
  const evals = buildEvaluations({ events: plan.migratedEvents, sourceEvents: plan.events.filter((e) => e.id), limit: 5, samples: 150 });
  const plan2 = planLegacyImport({ rawText, waiveLines: waive, evaluations: evals });
  const probes = buildMigrationProbes(plan2.migratedEvents, { cap: 300 });
  console.log(JSON.stringify({ name, gatePass: plan2.gate.pass, failed: plan2.gate.failedCategories, categories: plan2.gate.categories,
    migrated: plan2.summary.migrated, pendingHuman: plan2.summary.pendingHuman, waived: plan2.summary.waivedCount,
    probes: probes.stats }, null, 1));
}
