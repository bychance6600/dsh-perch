#!/usr/bin/env node
// 7.9 合成旧账语料生成器 CLI（仅合成数据，不读/不写正式数据）。
// 用法：node tools/gen-migcorpus.mjs [--seed N] [--scale N] [--variant clean|missing-fields|bad-lines|truncated-line|truncated-text|duplicate-ids|out-of-order|multilingual|timezone] [--legacy-version 6.2.x] [--out corpus.jsonl]
// 不给 --out 只打印摘要（含 digest）；给 --out 把 rawText 原样写入该文件（副本目录内自选）。
import fs from 'node:fs';
import { generateLegacyCorpus, MIGCORPUS_VERSION } from './offline/migcorpus.js';

const FLAGS = { '--seed': 'seed', '--scale': 'scale', '--variant': 'variant', '--legacy-version': 'legacyVersion', '--out': 'out' };
const opts = {}; const argv = process.argv.slice(2);
const bail = (code, msg) => { console.error(msg); process.exit(code); };
for (let i = 0; i < argv.length; i += 2) {
  const key = argv[i], val = argv[i + 1];
  if (!Object.hasOwn(FLAGS, key) || val === undefined || val.startsWith('--')) bail(2, `bad-args: ${String(key)}`);
  opts[FLAGS[key]] = val;
}
const intOf = (s) => (/^\d+$/.test(String(s)) ? Number(s) : NaN);
const genOpts = {
  seed: opts.seed !== undefined ? intOf(opts.seed) : 1,
  scale: opts.scale !== undefined ? intOf(opts.scale) : 10,
  variant: opts.variant ?? 'clean',
  legacyVersion: opts.legacyVersion ?? '6.2.1',
};
if (!Number.isInteger(genOpts.seed)) bail(2, 'bad-seed');
if (!Number.isInteger(genOpts.scale)) bail(2, 'bad-scale');
const corpus = generateLegacyCorpus(genOpts);
if (!corpus.digest) bail(2, `bad-args: ${corpus.error ?? corpus.why}`);
if (opts.out !== undefined) {
  try { fs.writeFileSync(opts.out, corpus.rawText, 'utf8'); } catch { bail(2, 'bad-out'); }
}
console.log(JSON.stringify({
  ok: true, generatorVersion: MIGCORPUS_VERSION, digest: corpus.digest, seed: corpus.seed, scale: corpus.scale, legacyVersion: corpus.legacyVersion,
  variant: corpus.variant, events: corpus.events.length, bytes: corpus.meta.bytes, lines: corpus.meta.lines, out: opts.out ?? null,
  badLines: corpus.meta.badLines, pending: corpus.meta.pending, duplicates: corpus.meta.duplicates,
}));
process.exit(0);
