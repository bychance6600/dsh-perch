// M10 · 真实小集候选（机器预标）：从迁移账本生成探针题，gold/forbidden/behavior 机器可判，critical 预标。
import { readFileSync, writeFileSync } from 'node:fs';
import { planLegacyImport } from '../src/ledgerimport.js';
import { buildMigrationProbes } from './offline/migprobes.js';

const [ledgerFile, outFile, waiveRaw] = process.argv.slice(2);
if (!ledgerFile || !outFile) { console.error('usage: node tools/gen-real-subset.mjs <events.jsonl> <out.json> [waiveLines:1,2]'); process.exit(2); }
const waive = (waiveRaw ?? '').split(',').map((s) => Number.parseInt(s, 10)).filter((n) => Number.isInteger(n) && n > 0);
const raw = readFileSync(ledgerFile, 'utf8');
const plan = planLegacyImport({ rawText: raw, waiveLines: waive, evaluations: {} });
if (!plan.ok) { console.error('plan failed', plan.why); process.exit(3); }
const probes = buildMigrationProbes(plan.migratedEvents, { cap: 300 });
const items = probes.items.map((p) => ({
  ...p,
  fact_type: p.kind === 'exact' ? 'fact' : p.kind === 'boundary' ? 'fact' : 'fact',
  critical: p.kind === 'boundary' || p.kind === 'revive',
  prelabeled: true,
  prelabel_note: `机器预标（kind=${p.kind}）；critical/语义字段请主人确认`,
}));
writeFileSync(outFile, JSON.stringify({ version: 'real-subset-v1', source: ledgerFile, total: items.length, stats: probes.stats, items }, null, 2), 'utf8');
console.log(JSON.stringify({ out: outFile, total: items.length, stats: probes.stats }));
