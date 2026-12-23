#!/usr/bin/env node
/** M4 · 新旧差分 CLI：读冻结 6.2 重放结果（--old）与迁移后结果（--new），按判据出报告。 */
import { readFileSync, writeFileSync } from 'node:fs';
import { diffQueries } from './offline/migratediff.js';

function arg(map, key) { const v = map.get(key); return v; }
function fail(msg, code = 2) { process.stderr.write(`${msg}\n`); process.exit(code); }
try {
  const argv = process.argv.slice(2), map = new Map();
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i].startsWith('--')) {
      const k = argv[i], v = argv[i + 1];
      if (v === undefined || v.startsWith('--')) map.set(k, ''); else { map.set(k, v); i += 1; }
    }
  }
  const qf = arg(map, '--queries'), of = arg(map, '--old'), nf = arg(map, '--new'), out = arg(map, '--out');
  if (!qf || !of || !nf) fail('usage: node tools/migrate-diff.mjs --queries Q --old O --new N [--out F]');
  const read = (f) => { let t = readFileSync(f, 'utf8'); if (t.charCodeAt(0) === 0xfeff) t = t.slice(1); return JSON.parse(t); };
  const queries = read(qf), oldR = read(of), newR = read(nf);
  const report = diffQueries(queries, oldR, newR);
  if (out) writeFileSync(out, JSON.stringify(report, null, 2), 'utf8');
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  process.exit(report.ok && !report.summary.fail ? 0 : 1);
} catch (e) { fail(`migrate-diff failed: ${e && e.message ? e.message : e}`); }
