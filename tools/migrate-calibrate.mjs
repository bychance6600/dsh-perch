#!/usr/bin/env node
/** M6 · 预注册校准链 CLI：按计划跑多账本 dry-run + 共同前缀对照 + 语义对账，出报告。 */
import { readFileSync, writeFileSync } from 'node:fs';
import { planLegacyImport, parseLegacyLedger } from '../src/ledgerimport.js';
import { reconcileSemantics } from '../src/normative.js';
import { makeCalibrationPlan, commonEvents, comparePrefixOutputs } from '../src/calibration.js';

function fail(msg, code = 2) { process.stderr.write(`${msg}\n`); process.exit(code); }
try {
  const argv = process.argv.slice(2), map = new Map();
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i].startsWith('--')) {
      if (argv[i + 1] === undefined || argv[i + 1].startsWith('--')) map.set(argv[i], ''); else { map.set(argv[i], argv[i + 1]); i += 1; }
    }
  }
  const pf = map.get('--plan'), out = map.get('--out');
  if (!pf) fail('usage: node tools/migrate-calibrate.mjs --plan PLAN.json [--out F]');
  let t = readFileSync(pf, 'utf8'); if (t.charCodeAt(0) === 0xfeff) t = t.slice(1);
  const raw = JSON.parse(t);
  const made = makeCalibrationPlan(raw);
  if (!made.ok) fail(`bad plan: ${made.why}`);
  const plan = made.plan;
  const runs = [];
  for (const l of plan.ledgers) {
    if (!l.eventsFile) { runs.push({ ledger: l.name, ok: false, why: 'no-events-file' }); continue; }
    let rawText;
    try { rawText = readFileSync(l.eventsFile, 'utf8'); } catch (e) { runs.push({ ledger: l.name, ok: false, why: `read-failed:${e.message}` }); continue; }
    const p = planLegacyImport({ rawText, waiveLines: [] });
    if (!p.ok) { runs.push({ ledger: l.name, ok: false, why: p.why }); continue; }
    const olds = parseLegacyLedger(rawText).events;
    const rec = reconcileSemantics(olds, p.migratedEvents);
    runs.push({ ledger: l.name, role: l.role, ok: p.gate.pass === true, gate: { pass: p.gate.pass, failedCategories: p.gate.failedCategories }, summary: p.summary, reconcile: rec });
  }
  // 共同前缀对照需要 migratedEvents：统一重跑取回。
  const migrated = new Map();
  for (const l of plan.ledgers) {
    if (!l.eventsFile) continue;
    try {
      let rawText = readFileSync(l.eventsFile, 'utf8');
      const p = planLegacyImport({ rawText, waiveLines: [] });
      if (p.ok) migrated.set(l.name, p.migratedEvents);
    } catch { /* 忽略 */ }
  }
  const prefixPairs = [];
  const names = plan.ledgers.map((l) => l.name);
  for (let i = 0; i < names.length; i += 1) {
    for (let j = i + 1; j < names.length; j += 1) {
      const a = migrated.get(names[i]), b = migrated.get(names[j]);
      if (!a || !b) { prefixPairs.push({ pair: `${names[i]}/${names[j]}`, skipped: true }); continue; }
      const c = commonEvents(a, b);
      prefixPairs.push({ pair: `${names[i]}/${names[j]}`, commonCount: c.common.length, aOnly: c.aOnly.length, bOnly: c.bOnly.length, mismatches: comparePrefixOutputs(a, b) });
    }
  }
  const gateAllPass = runs.every((r) => r.ok);
  const reconAllOk = runs.every((r) => r.ok && r.reconcile.ok);
  const prefixAllOk = prefixPairs.every((p) => p.skipped === true || p.mismatches.length === 0);
  const report = { plan: { id: plan.id, converterVersion: plan.converterVersion, planHash: plan.planHash, criteria: plan.criteria, iterationsUsed: plan.iterationsUsed }, runs, prefixPairs, pass: gateAllPass && reconAllOk && prefixAllOk };
  if (out) writeFileSync(out, JSON.stringify(report, null, 2), 'utf8');
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  process.exit(report.pass ? 0 : 1);
} catch (e) { fail(`migrate-calibrate failed: ${e && e.message ? e.message : e}`); }
