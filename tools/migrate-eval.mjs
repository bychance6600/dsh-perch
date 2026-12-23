#!/usr/bin/env node
// 迁移后评测 CLI（仅副本）：--source F --copy-root D [--out F] [--samples 150] [--waive-lines csv] [--limit 5] [--generation judged.json] [--inherited dir]
// 流程：读旧账 → planLegacyImport → materializeLedger(tmp 分配 seq) → 三类评测（--inherited 默认 <copyRoot>/inherited-6.2）→ 原子写副本内 out；stdout 不含正文。
import fs from 'node:fs';
import path from 'node:path';
import { assertCopySource, assertCopyTarget, assertCopyDir, planLegacyImport } from '../src/ledgerimport.js';
import { materializeLedger, buildEvaluations } from './offline/migrateeval.js';
import { buildInheritedView } from '../src/inheritedview.js';
const FLAGS = { '--source': 'source', '--copy-root': 'copyRoot', '--out': 'out', '--samples': 'samples', '--waive-lines': 'waiveLines', '--limit': 'limit', '--generation': 'generation', '--inherited': 'inherited' };
const INH_FILES = { snapshot: 'snapshot-6.2.json', people: 'people-6.2.json', notes: 'notes-6.2.json', worldbook: 'worldbook-6.2.json' };
const opts = { samples: '150', limit: '5' };
const argv = process.argv.slice(2);
const bail = (code, msg) => { console.error(msg); process.exit(code); };
for (let i = 0; i < argv.length; i += 2) {
  const key = argv[i], val = argv[i + 1];
  if (!Object.hasOwn(FLAGS, key) || val === undefined || val.startsWith('--')) bail(2, `bad-args: ${String(key)}`);
  opts[FLAGS[key]] = val;
}
if (!opts.source || !opts.copyRoot) bail(2, 'bad-args');
const samples = /^\d+$/.test(opts.samples) ? Number(opts.samples) : NaN;
const limit = /^\d+$/.test(opts.limit) ? Number(opts.limit) : NaN;
if (!Number.isSafeInteger(samples) || samples < 1 || !Number.isSafeInteger(limit) || limit < 1) bail(2, 'bad-args');
const out = opts.out ?? path.join(opts.copyRoot, 'migration-evaluations.json');
const inhDir = opts.inherited ?? path.join(opts.copyRoot, 'inherited-6.2');
const inhDerived = path.join(inhDir, 'derived-6.2');
// core-221 审查 BLOCK：--inherited 目录与 derived-6.2/*.json 真实路径（realpath/junction）都须在真实 copyRoot 内、真实链不含 .dsh* 段
const guard = assertCopySource({ sourceFile: opts.source, copyRoot: opts.copyRoot }).ok && assertCopyTarget({ targetFile: out, copyRoot: opts.copyRoot }).ok
  && (opts.generation === undefined || assertCopyTarget({ targetFile: opts.generation, copyRoot: opts.copyRoot }).ok)
  && assertCopyDir({ dir: inhDir, copyRoot: opts.copyRoot }).ok && assertCopyDir({ dir: inhDerived, copyRoot: opts.copyRoot }).ok
  && Object.values(INH_FILES).every((f) => assertCopySource({ sourceFile: path.join(inhDerived, f), copyRoot: opts.copyRoot }).ok);
if (!guard) { console.log(JSON.stringify({ ok: false, why: 'outside-copy' })); process.exit(3); }
let waiveLines;
if (opts.waiveLines !== undefined) {
  const parts = opts.waiveLines.split(',').map((s) => s.trim());
  waiveLines = parts.map(Number);
  if (parts.some((s) => !/^\d+$/.test(s)) || waiveLines.some((n) => !Number.isSafeInteger(n) || n < 1)) bail(2, 'bad-waive-lines');
}
let rawText, generation;
try { rawText = fs.readFileSync(opts.source, 'utf8'); } catch { bail(2, 'bad-source'); }
if (opts.generation !== undefined) {
  let gText;
  try { gText = fs.readFileSync(opts.generation, 'utf8'); } catch { bail(2, 'bad-generation'); }
  try { generation = JSON.parse(gText); } catch { bail(2, 'bad-generation'); }
}
const plan = planLegacyImport({ rawText, waiveLines });
if (!plan.ok) bail(2, String(plan.why));
const mat = materializeLedger(plan.migratedEvents);
if (!mat.ok) bail(2, 'bad-materialize');
const inhGaps = [], errs = {};
let inherited;
let inhOk = false; try { inhOk = fs.statSync(inhDerived).isDirectory(); } catch { inhOk = false; }
if (!inhOk) { errs.snapshot = errs.people = errs.notes = 'missing:inherited-6.2/derived-6.2'; inherited = buildInheritedView({ errors: errs }); inhGaps.push('inherited：missing:inherited-6.2/derived-6.2（目录缺失，空继承）'); }
else {
  const readInh = (key, name) => { const file = path.join(inhDerived, name);
    // core-221 r2：读取前复核文件自身 realpath（文件符号链接→copyRoot 外/.dsh* 链 → exit 3，不读不写）
    if (fs.existsSync(file) && !assertCopySource({ sourceFile: file, copyRoot: opts.copyRoot }).ok) { console.log(JSON.stringify({ ok: false, why: 'outside-copy' })); process.exit(3); }
    let txt; try { txt = fs.readFileSync(file, 'utf8'); } catch { errs[key] = `missing:${name}`; inhGaps.push(`inherited：missing:${name}（空处理）`); return undefined; }
    try { return JSON.parse(txt); } catch { errs[key] = `bad-json:${name}`; inhGaps.push(`inherited：bad-json:${name}（空处理）`); return undefined; } };
  inherited = buildInheritedView({ snapshot: readInh('snapshot', INH_FILES.snapshot), people: readInh('people', INH_FILES.people), notes: readInh('notes', INH_FILES.notes), worldbook: readInh('worldbook', INH_FILES.worldbook), errors: errs });
}
const ev = buildEvaluations({ events: mat.events, sourceEvents: plan.events, limit, samples, generation, inherited });
const result = { ...ev, meta: { ...ev.meta, sourceEventsTotal: plan.summary.sourceEventsTotal, waived: plan.summary.waivedCount, converterVersion: plan.converterVersion, generatedAt: new Date().toISOString() } };
if (inhGaps.length > 0) result.gaps.push(...inhGaps);
try {
  const tmp = `${out}.tmp-${process.pid}`;
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(result, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, out);
} catch { bail(2, 'bad-out'); }
console.log(JSON.stringify({ retrieval: { verdict: result.retrieval.verdict, metrics: result.retrieval.metrics }, selfRelation: result.selfRelation, continuity: result.continuity, generation: result.generation, inherited: result.inherited ? result.inherited.counts : null, gaps: result.gaps, meta: { samples: result.meta.samples, critical: result.meta.critical, sourceEvents: result.meta.sourceEvents, migratedEvents: result.meta.migratedEvents, sourceEventsTotal: result.meta.sourceEventsTotal, waived: result.meta.waived, converterVersion: result.meta.converterVersion } }));
process.exit(0);
