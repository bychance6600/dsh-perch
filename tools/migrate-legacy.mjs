#!/usr/bin/env node
// 旧账迁移 CLI（仅副本）：--source F --target F --copy-root D [--mode dry-run|apply|rollback] [--manifest F] [--evaluations F] [--waive-lines csv] [--report F]（report 仅 dry-run）
import fs from 'node:fs';
import path from 'node:path';
import { assertCopyTarget, assertCopySource, planLegacyImport, applyLegacyImport, rollbackImport } from '../src/ledgerimport.js';
import { assetPlan, configMigrate, checkMediaAssets } from '../src/migrationassets.js';
const FLAGS = { '--source': 'source', '--target': 'target', '--copy-root': 'copyRoot', '--mode': 'mode', '--manifest': 'manifest', '--evaluations': 'evaluations', '--waive-lines': 'waiveLines', '--report': 'report' };
const opts = { mode: 'dry-run' };
const argv = process.argv.slice(2);
const bail = (code, msg) => { console.error(msg); process.exit(code); };
for (let i = 0; i < argv.length; i += 2) {
  const key = argv[i], val = argv[i + 1];
  if (!Object.hasOwn(FLAGS, key) || val === undefined || val.startsWith('--')) bail(2, `bad-args: ${String(key)}`);
  opts[FLAGS[key]] = val;
}
if (!opts.target || !opts.copyRoot || !['dry-run', 'apply', 'rollback'].includes(opts.mode)) bail(2, 'bad-args');
if (opts.mode !== 'rollback' && !opts.source) bail(2, 'bad-args');
const guardOk = assertCopyTarget({ targetFile: opts.target, copyRoot: opts.copyRoot }).ok && (opts.mode === 'rollback' || assertCopySource({ sourceFile: opts.source, copyRoot: opts.copyRoot }).ok);
if (!guardOk) { console.log(JSON.stringify({ ok: false, why: 'outside-copy' })); process.exit(3); }
let evaluations, waiveLines;
if (opts.evaluations) {
  try { evaluations = JSON.parse(fs.readFileSync(opts.evaluations, 'utf8')); } catch { bail(2, 'bad-evaluations'); }
}
if (opts.waiveLines !== undefined) {
  const parts = opts.waiveLines.split(',').map((s) => s.trim());
  waiveLines = parts.map(Number);
  if (parts.some((s) => !/^\d+$/.test(s)) || waiveLines.some((n) => !Number.isSafeInteger(n) || n < 1)) bail(2, 'bad-waive-lines');
}
if (opts.mode === 'dry-run') {
  if (opts.report !== undefined && !assertCopyTarget({ targetFile: opts.report, copyRoot: opts.copyRoot }).ok) { console.log(JSON.stringify({ ok: false, why: 'outside-copy' })); process.exit(3); }
  let rawText;
  try { rawText = fs.readFileSync(opts.source, 'utf8'); } catch { bail(2, 'bad-source'); }
  const plan = planLegacyImport({ rawText, evaluations, waiveLines });
  if (!plan.ok) bail(2, String(plan.why));
  if (opts.report !== undefined) {
    try { fs.writeFileSync(opts.report, JSON.stringify({ summary: plan.summary, reconciliation: plan.reconciliation, gate: plan.gate, references: plan.references }, null, 2), 'utf8'); } catch { bail(2, 'bad-report'); }
  }
  // M2 接线（F3）：dry-run 顺带给出非事件状态核对（只读；只输出键名/计数，不输出配置值、凭据或正文）。
  let assets = null;
  try {
    const oldRoot = path.dirname(path.resolve(opts.source));
    const ap = assetPlan(oldRoot, path.dirname(path.resolve(opts.target)));
    let config = null;
    const cfgFile = path.join(oldRoot, 'config.json');
    if (fs.existsSync(cfgFile)) {
      try {
        const cm = configMigrate(JSON.parse(fs.readFileSync(cfgFile, 'utf8')));
        config = { ok: cm.ok, migrated: cm.migrated, unknown: cm.unknown, dropped: cm.dropped, secrets: cm.secrets };
      } catch { config = { ok: false, why: 'bad-config' }; }
    }
    const media = checkMediaAssets(plan.migratedEvents, path.join(oldRoot, 'media'), fs);
    assets = { ok: true, itemCount: Array.isArray(ap?.items) ? ap.items.length : 0, unknownDefault: ap?.unknownDefault ?? null, config, media: { ok: media.ok, total: media.total, checkedCount: media.checkedCount, missingCount: Array.isArray(media.missing) ? media.missing.length : 0 } };
  } catch { assets = { ok: false, why: 'assets-audit-failed' }; }
  console.log(JSON.stringify({
    summary: plan.summary, reconciliation: { totals: plan.reconciliation.report?.totals ?? null },
    gate: { pass: plan.gate.pass, reason: plan.gate.reason, categories: plan.gate.categories, failedCategories: plan.gate.failedCategories, affectedIds: (plan.gate.affectedIds ?? []).slice(0, 20) },
    assets,
  }));
  process.exit(0);
}
if (opts.mode === 'apply') {
  const res = applyLegacyImport({ sourceFile: opts.source, targetFile: opts.target, copyRoot: opts.copyRoot, evaluations, waiveLines });
  console.log(JSON.stringify(res));
  process.exit(res.ok ? 0 : res.why === 'outside-copy' ? 3 : 1);
}
const res = rollbackImport({ targetFile: opts.target, manifestFile: opts.manifest, copyRoot: opts.copyRoot });
console.log(JSON.stringify(res));
process.exit(res.ok ? 0 : res.why === 'outside-copy' ? 3 : 1);
