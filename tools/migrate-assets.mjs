#!/usr/bin/env node
// M2 迁移资产执行 CLI（仅副本）：--copy-root D --old-root O --new-root N [--out report.json]
// 把旧根非事件资产（附件/配置/keep/rebuild 分类）按 ASSET_TABLE 落到新根；不搬 events.jsonl（由 migrate-legacy.mjs 转换）。
import fs from 'node:fs';
import { migrateAssets } from './offline/migrationassets.js';
import { assertCopyDir, assertCopyTarget } from '../src/ledgerimport.js';

const FLAGS = { '--copy-root': 'copyRoot', '--old-root': 'oldRoot', '--new-root': 'newRoot', '--out': 'out' };
const opts = {};
const argv = process.argv.slice(2);
const bail = (code, msg) => { console.error(msg); process.exit(code); };
for (let i = 0; i < argv.length; i += 2) {
  const key = argv[i], val = argv[i + 1];
  if (!Object.hasOwn(FLAGS, key) || val === undefined || val.startsWith('--')) bail(2, `bad-args: ${String(key)}`);
  opts[FLAGS[key]] = val;
}
if (!opts.copyRoot || !opts.oldRoot || !opts.newRoot) bail(2, 'usage: node tools/migrate-assets.mjs --copy-root D --old-root O --new-root N [--out F]');
if (!assertCopyDir({ dir: opts.oldRoot, copyRoot: opts.copyRoot }).ok || !assertCopyDir({ dir: opts.newRoot, copyRoot: opts.copyRoot }).ok) {
  console.log(JSON.stringify({ ok: false, why: 'outside-copy' })); process.exit(3);
}
if (opts.out !== undefined && !assertCopyTarget({ targetFile: opts.out, copyRoot: opts.copyRoot }).ok) {
  console.log(JSON.stringify({ ok: false, why: 'outside-copy' })); process.exit(3);
}
const res = migrateAssets({ oldRoot: opts.oldRoot, newRoot: opts.newRoot, copyRoot: opts.copyRoot });
if (opts.out !== undefined) { try { fs.writeFileSync(opts.out, JSON.stringify(res, null, 2), 'utf8'); } catch { bail(2, 'bad-out'); } }
// 摘要：不含 config settings / secret 明文
const view = { ok: res.ok, why: res.why, copied: res.copied, rebuilt: res.rebuilt, kept: res.kept, legacy: res.legacy, unknown: res.unknown, delegated: res.delegated, config: res.config, media: res.media && { total: res.media.total, checkedCount: res.media.checkedCount, missing: res.media.missing }, missing: res.missing };
console.log(JSON.stringify(view, null, 2));
process.exit(res.ok ? 0 : res.why === 'outside-copy' ? 3 : 1);
