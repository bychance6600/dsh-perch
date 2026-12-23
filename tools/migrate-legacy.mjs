#!/usr/bin/env node
// 旧账迁移 CLI（仅副本）：--source F --target F --copy-root D [--mode dry-run|apply|rollback|selfcheck] [--manifest F] [--evaluations F] [--waive-lines csv] [--report F] [--state-dir D]（report 仅 dry-run）
// M3 接线：带 --state-dir 时 apply/rollback/selfcheck 走迁移状态机 + 迁移锁（migrationstate.js）；不带则保持原行为。
import fs from 'node:fs';
import path from 'node:path';
import { assertCopyTarget, assertCopySource, assertCopyDir, planLegacyImport, applyLegacyImport, rollbackImport, LEDGER_CONVERTER_VERSION } from '../src/ledgerimport.js';
import { assetPlan, configMigrate, checkMediaAssets } from './offline/migrationassets.js';
import { openLedger } from '../src/ledger.js';
import { readEvents } from '../src/snapshot.js';
import { STATE_FILE, readPhase, writePhase, acquireMigrationLock, releaseMigrationLock, canRollback } from '../src/migrationstate.js';
const FLAGS = { '--source': 'source', '--target': 'target', '--copy-root': 'copyRoot', '--mode': 'mode', '--manifest': 'manifest', '--evaluations': 'evaluations', '--waive-lines': 'waiveLines', '--report': 'report', '--state-dir': 'stateDir' };
const opts = { mode: 'dry-run' };
const argv = process.argv.slice(2);
const bail = (code, msg) => { console.error(msg); process.exit(code); };
for (let i = 0; i < argv.length; i += 2) {
  const key = argv[i], val = argv[i + 1];
  if (!Object.hasOwn(FLAGS, key) || val === undefined || val.startsWith('--')) bail(2, `bad-args: ${String(key)}`);
  opts[FLAGS[key]] = val;
}
if (!opts.target || !opts.copyRoot || !['dry-run', 'apply', 'rollback', 'selfcheck'].includes(opts.mode)) bail(2, 'bad-args');
if (opts.mode !== 'rollback' && opts.mode !== 'selfcheck' && !opts.source) bail(2, 'bad-args');
const guardOk = assertCopyTarget({ targetFile: opts.target, copyRoot: opts.copyRoot }).ok && (opts.mode === 'rollback' || opts.mode === 'selfcheck' || assertCopySource({ sourceFile: opts.source, copyRoot: opts.copyRoot }).ok);
if (!guardOk) { console.log(JSON.stringify({ ok: false, why: 'outside-copy' })); process.exit(3); }
let stateFile = null, stateDir = null;
if (opts.stateDir !== undefined) {
  if (!assertCopyDir({ dir: opts.stateDir, copyRoot: opts.copyRoot }).ok) { console.log(JSON.stringify({ ok: false, why: 'outside-copy' })); process.exit(3); }
  stateDir = path.resolve(opts.stateDir); stateFile = path.join(stateDir, STATE_FILE);
}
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
// M3：带状态目录的 apply/rollback/selfcheck —— 迁移锁 + 相位机。
function withLock(fn) {
  fs.mkdirSync(stateDir, { recursive: true });
  const lock = acquireMigrationLock(stateDir, fs);
  if (!lock.ok) return { res: { ok: false, why: lock.why }, code: 1 };
  try { return fn(); } finally { releaseMigrationLock(stateDir, fs, lock.token); }
}
function done(fn) { const { res, code } = withLock(fn); console.log(JSON.stringify(res)); process.exit(code); }
if (stateDir) {
  if (opts.mode === 'selfcheck') {
    done(() => {
      const st = readPhase(stateFile, fs);
      if (!st.ok) return { res: { ok: false, why: st.why, phase: st.phase }, code: 1 };
      if (st.phase !== 'committed') return { res: { ok: false, why: 'not-committed-phase', phase: st.phase }, code: 1 };
      let ok = false, written = 0, why = null;
      try {
        const manifest = JSON.parse(fs.readFileSync(`${path.resolve(opts.target)}.migration.json`, 'utf8'));
        written = readEvents(opts.target).length;
        ok = written === manifest.summary.migrated && openLedger({ file: opts.target }).verifyChain().ok === true;
        if (!ok) why = 'selfcheck-mismatch';
      } catch { ok = false; why = 'selfcheck-error'; }
      if (ok) {
        const w = writePhase(stateFile, fs, 'verified', { converterVersion: LEDGER_CONVERTER_VERSION, newEventsCount: 0, selfCheckPassed: true });
        if (!w.ok) return { res: { ok: false, why: 'state-write-failed', phase: 'committed', written }, code: 1 };
        return { res: { ok: true, phase: 'verified', written }, code: 0 };
      }
      // 自检失败 → 恢复旧账；恢复成功进 rollback-done，否则 failed 交人工。
      const rb = rollbackImport({ targetFile: opts.target, copyRoot: opts.copyRoot, fsImpl: fs });
      if (rb.ok) { const w1 = writePhase(stateFile, fs, 'rollback-done', { converterVersion: LEDGER_CONVERTER_VERSION, newEventsCount: 0 }); if (!w1.ok) return { res: { ok: false, why: 'state-write-failed', recovered: true, phase: st.phase }, code: 1 }; return { res: { ok: false, why, recovered: true, phase: 'rollback-done' }, code: 1 }; }
      const w2 = writePhase(stateFile, fs, 'failed', { converterVersion: LEDGER_CONVERTER_VERSION, newEventsCount: 0 });
      return { res: { ok: false, why: w2.ok ? why : 'state-write-failed', recovered: false, phase: w2.ok ? 'failed' : st.phase }, code: 1 };
    });
  }
  if (opts.mode === 'apply') {
    done(() => {
      const st = readPhase(stateFile, fs);
      if (!st.ok) return { res: { ok: false, why: st.why, phase: st.phase }, code: 1 };
      if (st.phase !== 'idle' && st.phase !== 'failed' && st.phase !== 'rollback-done') return { res: { ok: false, why: 'bad-phase', phase: st.phase }, code: 1 };
      const wp = writePhase(stateFile, fs, 'preparing', { converterVersion: LEDGER_CONVERTER_VERSION, newEventsCount: 0 });
      if (!wp.ok) return { res: { ok: false, why: 'state-write-failed' }, code: 1 };
      const res = applyLegacyImport({ sourceFile: opts.source, targetFile: opts.target, copyRoot: opts.copyRoot, evaluations, waiveLines });
      const wc = writePhase(stateFile, fs, res.ok ? 'committed' : 'failed', { converterVersion: LEDGER_CONVERTER_VERSION, newEventsCount: 0 });
      if (!wc.ok) return { res: { ok: false, why: 'state-write-failed', applied: res.ok === true, detail: res }, code: 1 };
      return { res, code: res.ok ? 0 : res.why === 'outside-copy' ? 3 : 1 };
    });
  }
  // rollback + 状态机：只允许 committed/verified 且 0 新增（否则禁回滚、只能前滚）。
  done(() => {
    const st = readPhase(stateFile, fs);
    if (!st.ok) return { res: { ok: false, why: st.why, phase: st.phase }, code: 1 };
    const gate = canRollback(st.raw);
    if (!gate.ok) return { res: { ok: false, why: 'rollback-forbidden', detail: gate.why }, code: 1 };
    const res = rollbackImport({ targetFile: opts.target, manifestFile: opts.manifest, copyRoot: opts.copyRoot });
    if (res.ok) { const wr = writePhase(stateFile, fs, 'rollback-done', { converterVersion: LEDGER_CONVERTER_VERSION, newEventsCount: 0 }); if (!wr.ok) return { res: { ok: false, why: 'state-write-failed', detail: res }, code: 1 }; }
    return { res, code: res.ok ? 0 : res.why === 'outside-copy' ? 3 : 1 };
  });
}
if (opts.mode === 'apply') {
  const res = applyLegacyImport({ sourceFile: opts.source, targetFile: opts.target, copyRoot: opts.copyRoot, evaluations, waiveLines });
  console.log(JSON.stringify(res));
  process.exit(res.ok ? 0 : res.why === 'outside-copy' ? 3 : 1);
}
const res = rollbackImport({ targetFile: opts.target, manifestFile: opts.manifest, copyRoot: opts.copyRoot });
console.log(JSON.stringify(res));
process.exit(res.ok ? 0 : res.why === 'outside-copy' ? 3 : 1);
