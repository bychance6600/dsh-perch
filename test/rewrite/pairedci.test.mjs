// wire/cont-oracle · 连续性同题配对统计（src/pairedci.js）：合成数据，纯函数、确定性、门禁接线、无造假。
import test from 'node:test';
import assert from 'node:assert/strict';
import { pairHits, pairedStats, pairedContinuity, PAIREDCI_Z_ONE_SIDED_95 } from '../../tools/offline/pairedci.js';
import { mcnemarExact, pairedNonInferiority } from '../../tools/offline/blindstats.js';
import { evaluateMigrationGate } from '../../src/migrationgate.js';

const gateFor = (continuity) => evaluateMigrationGate({
  records: [], data: { sourceEvents: 0, migratedEvents: 0, hashMatches: 0, hashTotal: 0 }, access: { privacyViolations: 0, provenanceErrors: 0 },
  retrieval: { retrievalMeetsThreshold: true, keyEventCoverageMeets: true }, selfRelation: { selfEvidence: true, relationEvidence: true }, continuity,
});

test('pairedStats：丢失率差/配对差/Wald 单侧 95% 下界与 blindstats.pairedNonInferiority 同式，McNemar 精确 p 复用', () => {
  // n=10: both=4, b=1（旧中新丢）, c=3（旧失新得）, neither=2
  const pairs = [
    ...Array.from({ length: 4 }, () => ({ oldHit: true, newHit: true })),
    { oldHit: true, newHit: false },
    ...Array.from({ length: 3 }, () => ({ oldHit: false, newHit: true })),
    ...Array.from({ length: 2 }, () => ({ oldHit: false, newHit: false })),
  ];
  const s = pairedStats(pairs);
  assert.equal(s.n, 10); assert.equal(s.both, 4); assert.equal(s.b, 1); assert.equal(s.c, 3); assert.equal(s.neither, 2);
  assert.equal(s.oldHits, 5); assert.equal(s.newHits, 7);
  assert.equal(s.oldHitRate, 0.5); assert.equal(s.newHitRate, 0.7);
  assert.equal(s.oldLossRate, 0.5); assert.equal(s.newLossRate, 0.3);
  assert.equal(s.lossRateDiff, -0.2); // 新侧丢失率低 20pp
  assert.equal(s.diff, 0.2); // 配对差 = 新命中率 − 旧命中率 = −lossRateDiff
  assert.equal(s.discordant, 4);
  const se = Math.sqrt((1 + 3) - (2 * 2) / 10) / 10;
  assert.equal(s.se, se);
  assert.equal(s.lowerBound, 0.2 - PAIREDCI_Z_ONE_SIDED_95 * se);
  // 与既有预注册实现同式同值（严格相等：同样运算顺序）
  const nonInf = pairedNonInferiority(pairs.map((p) => ({ old: p.oldHit, new: p.newHit })), 0.02);
  assert.equal(nonInf.lowerBound, s.lowerBound);
  assert.equal(nonInf.se, s.se);
  assert.equal(s.mcnemarPValue, mcnemarExact(pairs.map((p) => ({ old: p.oldHit, new: p.newHit }))).pValue);
  assert.equal(s.mcnemarPValue, 0.625); // 2*(C(4,0)+C(4,1))/2^4
  assert.equal(s.method, 'paired-wald-one-sided-95');
  assert.equal(JSON.stringify(s).includes('qid'), false);
});

test('pairedStats：n=0 不冒充 0（比率为 null）；全一致无差时下界 0、McNemar p=1', () => {
  const empty = pairedStats([]);
  assert.equal(empty.n, 0); assert.equal(empty.lowerBound, null); assert.equal(empty.diff, null); assert.equal(empty.oldLossRate, null);
  const same = pairedStats(Array.from({ length: 12 }, (_, i) => ({ oldHit: i < 8, newHit: i < 8 })));
  assert.equal(same.diff, 0); assert.equal(same.se, 0); assert.equal(same.lowerBound, 0); assert.equal(same.mcnemarPValue, 1);
});

test('pairedContinuity：按 category 分组（all + critical/non-critical/显式类目），同文别名算命中，确定性可复现、不改入参', () => {
  const queries = [
    { qid: 'a', critical: true, category: 'critical' },
    { qid: 'b', critical: true, category: 'critical' },
    { qid: 'c', critical: false, category: 'non-critical' },
    { qid: 'd', critical: false, category: 'non-critical' },
    { qid: 'e', critical: false, category: ' custom ' },
  ];
  const oldResults = [
    { qid: 'a', found: true, refs: ['a'] },
    { qid: 'b', found: true, refs: ['b'] },
    { qid: 'c', found: false, refs: [] },
    { qid: 'd', found: false, refs: [] },
    { qid: 'e', found: true, refs: ['zzz'], expectedAbstain: false }, // refs 不含 gold → 旧未命中
  ];
  const newResults = [
    { qid: 'a', found: true, refs: ['a-alias'] }, // 同文别名命中
    { qid: 'b', found: false, refs: [] },
    { qid: 'c', found: true, refs: ['c'] },
    { qid: 'd', found: false, refs: [] },
    { qid: 'e', found: true, refs: ['e'] },
  ];
  const input = { queries, oldResults, newResults, oldGold: { a: ['a'] }, newGold: { a: ['a-alias'], c: ['c', 'c2'] } };
  const snapshot = JSON.stringify(input);
  const a = pairedContinuity(input), b = pairedContinuity(input);
  assert.deepEqual(a, b); // 无随机、无时钟
  assert.equal(JSON.stringify(input), snapshot); // 不改入参
  assert.equal(a.unavailable, false); assert.equal(a.n, 5); assert.equal(a.skippedCount, 0);
  assert.deepEqual(a.pairedDiffs.map((d) => d.category), ['all', 'critical', 'non-critical', 'custom']);
  const by = Object.fromEntries(a.pairedDiffs.map((d) => [d.category, d]));
  assert.deepEqual([by.all.n, by.all.oldHits, by.all.newHits, by.all.b, by.all.c], [5, 2, 3, 1, 2]);
  assert.equal(by.all.diff, 0.2); assert.equal(by.all.lossRateDiff, -0.2);
  assert.deepEqual([by.critical.n, by.critical.oldHits, by.critical.newHits, by.critical.b, by.critical.c], [2, 2, 1, 1, 0]);
  assert.equal(by.critical.lossRateDiff, 0.5); // 新侧在 critical 上丢得多
  assert.deepEqual([by['non-critical'].n, by['non-critical'].oldHits, by['non-critical'].newHits, by['non-critical'].b, by['non-critical'].c], [2, 0, 1, 0, 1]);
  assert.deepEqual([by.custom.n, by.custom.oldHits, by.custom.newHits], [1, 0, 1]);
  for (const d of a.pairedDiffs) assert.equal(d.lowerBound, d.diff - PAIREDCI_Z_ONE_SIDED_95 * d.se);
  assert.equal(JSON.stringify(a).includes('"a"'), false); // 汇总不含 qid
});

test('pairedContinuity：缺结果/重复 qid/坏项跳过且不抛；零可配对 → pairedDiffs []、unavailable true', () => {
  const queries = [{ qid: 'q1', critical: true }, { qid: 'q2', critical: false }, { qid: 'q1', critical: true }, null, { qid: '' }];
  const oldResults = [{ qid: 'q1', refs: ['q1'] }, { qid: 'q1', refs: [] }];
  const newResults = [{ qid: 'q1', refs: ['q1'] }, { qid: 'q2', refs: ['q2'] }];
  const r = pairedContinuity({ queries, oldResults, newResults });
  assert.equal(r.unavailable, false); assert.equal(r.n, 1);
  assert.equal(r.pairedDiffs.length, 2); // all + critical（q1 critical）
  assert.equal(r.skippedCount, 4);
  assert.equal(r.skippedByReason['duplicate-qid'], 1);
  assert.equal(r.skippedByReason['old-missing'], 1);
  assert.equal(r.skippedByReason['bad-query'], 2);
  for (const bad of [undefined, null, 42, 'x', {}, { queries: 'x' }, { queries: [{ qid: 'only' }], oldResults: [], newResults: [] }]) {
    const out = pairedContinuity(bad);
    assert.equal(out.unavailable, true); assert.deepEqual(out.pairedDiffs, []);
    assert.equal(typeof out.reason, 'string');
    assert.equal(gateFor(out).categories.continuity, false);
  }
  assert.equal(pairHits(null).ok, false);
  assert.equal(pairedStats(null).n, 0);
});

test('migrationgate 消费真结果：下界达标过、不达标不过（阈值仍 −0.02，未改判据）', () => {
  const mk = (n, criticalCount, oldHitFn, newHitFn) => {
    const queries = Array.from({ length: n }, (_, i) => ({ qid: 'q' + i, critical: i < criticalCount }));
    const oldResults = queries.map((q, i) => ({ qid: q.qid, refs: oldHitFn(i) ? [q.qid] : [] }));
    const newResults = queries.map((q, i) => ({ qid: q.qid, refs: newHitFn(i) ? [q.qid] : [] }));
    return pairedContinuity({ queries, oldResults, newResults });
  };
  // 100 题全为旧失新得：各分组 diff=1、下界 1 → gate continuity true
  const gain = mk(100, 60, () => false, () => true);
  assert.equal(gateFor(gain).categories.continuity, true);
  assert.equal(gateFor(gain).pass, true);
  // 71 题 critical，旧 70 命中、新 69 命中（b=1,c=0）：lowerBound ≈ −0.0371 < −0.02 → gate continuity false
  const regress = mk(71, 71, (i) => i !== 70, (i) => i < 69);
  const crit = regress.pairedDiffs.find((d) => d.category === 'critical');
  assert.equal(crit.n, 71); assert.equal(crit.b, 1); assert.equal(crit.c, 0);
  assert.ok(crit.lowerBound < -0.02);
  assert.equal(crit.lowerBound, pairedNonInferiority(Array.from({ length: 71 }, (_, i) => ({ old: i !== 70, new: i < 69 })), 0.02).lowerBound);
  const g = gateFor(regress);
  assert.equal(g.categories.continuity, false); assert.equal(g.pass, false); assert.deepEqual(g.failedCategories, ['continuity']);
  // 旧缺陷豁免字段不伪造：pairedci 输出项无 oldDefect/label，gate 按数值判
  for (const d of regress.pairedDiffs) { assert.equal(Object.hasOwn(d, 'oldDefect'), false); assert.equal(Object.hasOwn(d, 'label'), false); }
});
