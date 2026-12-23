#!/usr/bin/env node
// 7.9 覆盖矩阵跑一遍（只合成数据、只读内存/不写正式数据）：每个用例生成旧账 → 真实 planLegacyImport → 输出每行摘要。
// 用法：node tools/migcorpus-matrix.mjs [--seed N]
import { generateLegacyCorpus, migrationCoverageCases, MIGCORPUS_VERSION } from './offline/migcorpus.js';
import { planLegacyImport } from '../src/ledgerimport.js';

const EVAL = { retrieval: { retrievalMeetsThreshold: true, keyEventCoverageMeets: true }, selfRelation: { selfEvidence: true, relationEvidence: true }, continuity: { pairedDiffs: [{ category: 'c', lowerBound: -0.02 }] } };
const argv = process.argv.slice(2);
let seed = 1;
if (argv.length > 0) {
  if (argv.length !== 2 || argv[0] !== '--seed' || !/^\d+$/.test(argv[1])) { console.error('usage: node tools/migcorpus-matrix.mjs [--seed N]'); process.exit(2); }
  seed = Number(argv[1]);
}
const rows = [];
for (const c of migrationCoverageCases()) {
  const t0 = performance.now();
  const corpus = generateLegacyCorpus({ seed, scale: c.scale, legacyVersion: c.legacyVersion, variant: c.variant });
  const genMs = Math.round(performance.now() - t0);
  const t1 = performance.now();
  const plan = planLegacyImport({ rawText: corpus.rawText, evaluations: EVAL });
  const planMs = Math.round(performance.now() - t1);
  rows.push({
    label: c.label, dimension: c.dimension, variant: c.variant, scale: c.scale, legacyVersion: c.legacyVersion, digest: corpus.digest, bytes: corpus.meta.bytes, genMs, planMs,
    planOk: plan.ok === true, migrated: plan.summary?.migrated ?? null, rejected: plan.summary?.rejected ?? null, pendingHuman: plan.summary?.pendingHuman ?? null,
    hashMatches: plan.summary?.hashMatches ?? null, dataIntegrity: plan.gate?.categories?.['data-integrity'] ?? null, failedCategories: plan.gate?.failedCategories ?? null,
  });
}
console.log(JSON.stringify({ ok: true, generatorVersion: MIGCORPUS_VERSION, seed, cases: rows.length, rows }, null, 1));
process.exit(0);
