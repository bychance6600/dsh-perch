import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildRetrievalSet, evaluateRetrieval, evaluateSelfRelation, evaluateContinuity, buildEvaluations, buildMigratedEvents, materializeLedger, EVAL_VERSION } from '../../src/migrateeval.js';
import { evaluateMigrationGate } from '../../src/migrationgate.js';
const OLDS = [
  { id: 'ev_u1', v: 1, ts: '2026-11-01T01:00:00.000Z', type: 'utterance', source: 'system', text: '今天的风很轻，我想坐在窗边看一会儿云。', refs: [] },
  { id: 'ev_r1', v: 1, ts: '2026-11-01T02:00:00.000Z', type: 'reflect', source: 'system', text: '我发现自己在慢慢学会等待。', refs: [] },
  { id: 'ev_s1', v: 1, ts: '2026-11-01T03:00:00.000Z', type: 'seed', source: 'system', text: '最开始的种子记忆。', refs: [] },
  { id: 'ev_h1', v: 1, ts: '2026-11-01T04:00:00.000Z', type: 'heard', origin: 'guest', person: 'p1', text: '来客说山上的雪化了。', refs: [] },
  { id: 'ev_h2', v: 1, ts: '2026-11-01T05:00:00.000Z', type: 'heard', origin: 'owner', text: '主人说明天要早起。', refs: [] },
  { id: 'ev_h3', v: 1, ts: '2026-11-01T06:00:00.000Z', type: 'heard', origin: 'world', text: '外面传来一阵钟声。', refs: [] },
  { id: 'ev_v1', v: 1, ts: '2026-11-01T07:00:00.000Z', type: 'revise', source: 'system', text: '我改口了，不再那样想。', refs: [] },
];
test('buildRetrievalSet：确定性抽样、query 规则、critical、去重', () => {
  const evs = [
    { seq: 1, id: 'a', type: 'utterance', body: '甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳' },
    { seq: 2, id: 'b', type: 'utterance', body: '短' },
    { seq: 3, id: 'c', type: 'see', body: '乙乙乙乙乙乙乙乙乙乙。后面还有' },
    { seq: 4, id: 'd', type: 'judgment', body: '甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳' },
  ];
  const s = buildRetrievalSet(evs, { samples: 10 });
  assert.deepEqual(s.queries.map((q) => q.id), ['a', 'c']);
  assert.equal(s.queries[0].critical, true);
  assert.equal(s.queries[1].critical, false);
  assert.equal(Array.from(s.queries[1].query).length, 10);
  assert.deepEqual(s.goldIds, ['a', 'c']);
  assert.match(s.note, /自建非盲样本集/);
  const ten = Array.from({ length: 10 }, (_, i) => ({ seq: 10 - i, id: 'e' + i, type: 'see', body: String.fromCharCode(0x4e00 + i * 50).repeat(8) }));
  assert.deepEqual(buildRetrievalSet(ten, { samples: 3 }).queries.map((q) => q.id), ['e9', 'e6', 'e3']);
  assert.deepEqual(buildRetrievalSet(ten, { samples: 3 }), buildRetrievalSet(ten, { samples: 3 }));
});
test('evaluateRetrieval：gold 在 top5、负查询 abstain、阈值 verdict、未测 gaps', () => {
  const evs = ['甲', '乙', '丙', '丁', '戊', '己'].map((ch, i) => ({ seq: i + 1, id: 'g' + i, ts: `2026-11-0${i + 1}T00:00:00.000Z`, type: i < 2 ? 'utterance' : 'see',
    tags: [], source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null }, body: ch.repeat(i < 2 ? 14 : 8) }));
  const set = buildRetrievalSet(evs, { samples: 10 });
  assert.equal(set.queries.length, 6);
  const r = evaluateRetrieval(evs, set, { limit: 5 });
  assert.equal(r.metrics.recallAt5, 1); assert.equal(r.metrics.criticalRecallAt5, 1);
  assert.equal(r.metrics.provenanceAccuracy, 1);
  assert.equal(r.metrics.abstainRate, 1); assert.equal(r.metrics.errorRecallRate, 0);
  assert.equal(r.metrics.unauthorizedCount, 0);
  assert.equal(r.metrics.typeConfusionRate, null);
  assert.equal(r.metrics.evidenceFreeAssertionRate, null);
  assert.equal(r.verdict.retrievalMeetsThreshold, true); assert.equal(r.verdict.keyEventCoverageMeets, true);
  assert.equal(r.retrievalMeetsThreshold, true);
  assert.ok(r.gaps.some((g) => /typeConfusion/.test(g)));
  const g = evaluateMigrationGate({ records: [], retrieval: r, selfRelation: { selfEvidence: true, relationEvidence: true }, continuity: { pairedDiffs: [{ category: 'c', lowerBound: 0 }] } });
  assert.equal(g.ok, true); assert.equal(g.categories.retrieval, true);
  const miss = evaluateRetrieval(evs, { queries: [{ id: 'g5', query: '完全不存在的查询词', critical: true }, { id: 'g0', query: 'zzz', critical: false }] }, { limit: 5 });
  assert.equal(miss.metrics.recallAt5, 0);
  assert.equal(miss.metrics.criticalRecallAt5, 0);
  assert.equal(miss.metrics.abstainRate, 1);
  assert.equal(miss.verdict.retrievalMeetsThreshold, false);
  assert.equal(miss.verdict.keyEventCoverageMeets, false);
});
test('evaluateSelfRelation：逐类 coverage、n/a、不造假', () => {
  const built = buildMigratedEvents(OLDS);
  assert.equal(built.ok, true);
  const mat = materializeLedger(built.events);
  assert.equal(mat.ok, true);
  assert.deepEqual(mat.events.map((e) => e.seq), [1, 2, 3, 4, 5, 6, 7]);
  const sr = evaluateSelfRelation(mat.events, OLDS);
  assert.equal(sr.selfRelation.selfEvidence, true); assert.equal(sr.selfRelation.relationEvidence, true);
  assert.equal(sr.counts.classes['self-utterance'].source, 1);
  assert.equal(sr.counts.classes['heard-guest'].migrated, 1);
  assert.equal(sr.counts.classes['heard-other'].source, 1);
  const noSeed = OLDS.filter((e) => e.type !== 'seed');
  const b2 = buildMigratedEvents(noSeed); const m2 = materializeLedger(b2.events);
  const sr2 = evaluateSelfRelation(m2.events, noSeed);
  assert.equal(sr2.selfRelation.selfEvidence, true);
  assert.equal(sr2.counts.classes['identity-seed'].ok, 'n/a');
  assert.ok(sr2.gaps.some((g) => /identity-seed/.test(g) && /n\/a/.test(g)));
  const sr3 = evaluateSelfRelation(mat.events.slice(1), OLDS);
  assert.equal(sr3.selfRelation.selfEvidence, false);
  assert.ok(sr3.gaps.some((g) => /self-utterance/.test(g)));
  const onlyHeard = OLDS.filter((e) => e.type === 'heard');
  const b3 = buildMigratedEvents(onlyHeard); const m3 = materializeLedger(b3.events);
  const sr4 = evaluateSelfRelation(m3.events, onlyHeard);
  assert.equal(sr4.selfRelation.selfEvidence, false);
  assert.equal(sr4.selfRelation.relationEvidence, true);
});
test('evaluateContinuity + gate：pairedDiffs 空不可得，gate continuity false', () => {
  const c = evaluateContinuity();
  assert.deepEqual(c.continuity.pairedDiffs, []);
  assert.equal(c.continuity.unavailable, true);
  assert.equal(c.continuity.reason, 'old-6.2-system-not-runnable-in-copy');
  assert.ok(c.gaps.length >= 1);
  const built = buildMigratedEvents(OLDS); const mat = materializeLedger(built.events);
  const ev = buildEvaluations({ events: mat.events, sourceEvents: OLDS, samples: 10 });
  assert.equal(ev.version, EVAL_VERSION);
  assert.equal(ev.selfRelation.selfEvidence, true);
  assert.equal(ev.retrieval.metrics.recallAt5, 6 / 7); // guest 私聊事件 owner 读不到 → 如实掉召回
  assert.equal(ev.retrieval.verdict.retrievalMeetsThreshold, false);
  assert.ok(ev.gaps.some((x) => /recallAt5/.test(x)));
  assert.equal(JSON.stringify(ev).includes('今天的风很轻'), false);
  const gate = evaluateMigrationGate({ records: [], data: { sourceEvents: 0, migratedEvents: 0, hashMatches: 0, hashTotal: 0 }, access: { privacyViolations: 0, provenanceErrors: 0 }, retrieval: ev.retrieval, selfRelation: ev.selfRelation, continuity: ev.continuity });
  assert.equal(gate.ok, true);
  assert.equal(gate.categories.retrieval, false);
  assert.equal(gate.categories['self-relation-evidence'], true);
  assert.equal(gate.categories.continuity, false);
  assert.equal(gate.pass, false);
});
test('migrate-eval CLI：坏参 exit 2、守卫 exit 3、副本内写盘、stdout 无正文、无 queries 原文', () => {
  const cli = fileURLToPath(new URL('../../tools/migrate-eval.mjs', import.meta.url));
  const run = (args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
  const dir = mkdtempSync(join(tmpdir(), 'migrate-eval-cli-'));
  try {
    const src = join(dir, 'events.legacy-copy.jsonl');
    writeFileSync(src, OLDS.map((o) => JSON.stringify(o)).join('\n') + '\n', 'utf8');
    assert.equal(run(['--source', src]).status, 2);
    assert.equal(run(['--source', src, '--copy-root', dir, '--limit', 'x']).status, 2);
    assert.equal(run(['--source', src, '--copy-root', dir, '--out', join(tmpdir(), 'nope-eval.json')]).status, 3);
    assert.equal(run(['--source', src, '--copy-root', join(dir, '.dsh-perch'), '--out', join(dir, '.dsh-perch', 'ev.json')]).status, 3);
    const out = join(dir, 'migration-evaluations.json');
    const ok = run(['--source', src, '--copy-root', dir, '--samples', '10', '--limit', '5', '--out', out]);
    assert.equal(ok.status, 0);
    assert.equal(ok.stdout.includes('今天的风很轻'), false);
    assert.equal(ok.stdout.includes('窗边'), false);
    const saved = readFileSync(out, 'utf8');
    assert.equal(saved.includes('今天的风很轻'), false);
    assert.equal(saved.includes('"queries"'), false);
    const j = JSON.parse(saved);
    assert.equal(j.version, EVAL_VERSION); assert.equal(j.retrieval.verdict.retrievalMeetsThreshold, false);
    assert.equal(j.retrieval.metrics.recallAt5, 6 / 7);
    assert.equal(j.selfRelation.selfEvidence, true);
    assert.equal(j.continuity.unavailable, true);
    assert.equal(j.meta.sourceEventsTotal, OLDS.length);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
