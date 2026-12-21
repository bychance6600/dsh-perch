import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as mod from '../../src/migrationgate.js';
const { MIGRATION_CATEGORIES, MIGRATION_RESULTS, CI_LOWER_BOUND, OLD_DEFECT_LABEL, makeMigrationRecord, valueReconciliation, evaluateMigrationGate } = mod;

const base = () => ({
  sourceId: 's1', targetId: 't1', converterVersion: 'v1', sourceHash: 'h1', targetHash: 'h1',
  sourceMapping: { events: '1:1' }, acl: ['owner'], taint: false, result: 'migrated',
});
const rec = (over = {}) => makeMigrationRecord({ ...base(), ...over }).record;
const revoked = () => { const p = Proxy.revocable({}, {}); p.revoke(); return p.proxy; };
const revokedArr = () => { const p = Proxy.revocable([], {}); p.revoke(); return p.proxy; };
const withThrow = (o, k) => Object.defineProperty({ ...o }, k, { get() { throw new Error('boom'); }, enumerable: true });
const getterObj = (...keys) => {
  const o = {};
  for (const k of keys) Object.defineProperty(o, k, { get() { throw new Error('boom'); }, enumerable: true });
  return o;
};
const deepFreeze = (o) => {
  if (o && typeof o === 'object') { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); }
  return o;
};
const D = { sourceEvents: 10, migratedEvents: 10, hashMatches: 10, hashTotal: 10 };
const A = { privacyViolations: 0, provenanceErrors: 0 };
const R = { retrievalMeetsThreshold: true, keyEventCoverageMeets: true };
const S = { selfEvidence: true, relationEvidence: true };
const C = () => ({ pairedDiffs: [{ category: 'c1', lowerBound: -0.02 }] });
const allPass = (over = {}) => ({ data: D, access: A, retrieval: R, selfRelation: S, continuity: C(), records: [], ...over });

test('常量冻结且值对，导出固定，无 score', () => {
  assert.deepEqual([...MIGRATION_CATEGORIES], ['data-integrity', 'provenance-access', 'retrieval', 'self-relation-evidence', 'continuity']);
  assert.deepEqual([...MIGRATION_RESULTS], ['migrated', 'rejected', 'tombstoned', 'pending-human']);
  assert.equal(CI_LOWER_BOUND, -0.02);
  assert.equal(OLD_DEFECT_LABEL, 'old-defect');
  for (const a of [MIGRATION_CATEGORIES, MIGRATION_RESULTS]) assert.equal(Object.isFrozen(a), true);
  assert.deepEqual(Object.keys(mod).sort(), ['CI_LOWER_BOUND', 'MIGRATION_CATEGORIES', 'MIGRATION_RESULTS', 'OLD_DEFECT_LABEL', 'evaluateMigrationGate', 'makeMigrationRecord', 'valueReconciliation'].sort());
  const src = readFileSync(new URL('../../src/migrationgate.js', import.meta.url), 'utf8');
  assert.equal(/\bscore\b/i.test(src), false);
});

test('makeMigrationRecord：合法记录字段齐、新对象、不改入参', () => {
  const input = deepFreeze(base());
  const r = makeMigrationRecord(input);
  assert.equal(r.ok, true); assert.equal(r.reason, null);
  assert.deepEqual(Object.keys(r.record), ['kind', 'sourceId', 'targetId', 'converterVersion', 'sourceHash', 'targetHash', 'sourceMapping', 'acl', 'taint', 'result']);
  assert.equal(r.record.kind, 'migration-record');
  assert.deepEqual({ ...r.record }, { ...base(), kind: 'migration-record' });
  assert.notEqual(r.record, input); assert.notEqual(r.record.sourceMapping, input.sourceMapping); assert.notEqual(r.record.acl, input.acl);
  assert.deepEqual(input, base());
  assert.equal(makeMigrationRecord({ ...base(), sourceMapping: 's->t' }).record.sourceMapping, 's->t');
  const mapArr = ['s->t'];
  const m2 = makeMigrationRecord({ ...base(), sourceMapping: mapArr });
  assert.deepEqual(m2.record.sourceMapping, ['s->t']); assert.notEqual(m2.record.sourceMapping, mapArr);
  const mapObj = { a: '1' };
  const m3 = makeMigrationRecord({ ...base(), sourceMapping: mapObj });
  assert.deepEqual(m3.record.sourceMapping, { a: '1' }); assert.notEqual(m3.record.sourceMapping, mapObj);
  const taintArr = ['pii'];
  const ok = makeMigrationRecord({ ...base(), acl: [], taint: taintArr });
  assert.equal(ok.ok, true); assert.deepEqual(ok.record.acl, []); assert.deepEqual(ok.record.taint, ['pii']); assert.notEqual(ok.record.taint, taintArr);
  assert.equal(makeMigrationRecord({ ...base(), taint: true }).record.taint, true);
  assert.deepEqual(makeMigrationRecord(base()), makeMigrationRecord(base()));
});

test('makeMigrationRecord：字段校验原因码', () => {
  const bad = [
    [null, 'bad-input'], [undefined, 'bad-input'], [[], 'bad-input'], ['x', 'bad-input'], [7, 'bad-input'],
    [{ ...base(), sourceId: '' }, 'bad-sourceId'], [{ ...base(), sourceId: '  ' }, 'bad-sourceId'], [{ ...base(), sourceId: 1 }, 'bad-sourceId'],
    [{ ...base(), targetId: '' }, 'bad-targetId'], [{ ...base(), converterVersion: null }, 'bad-converterVersion'],
    [{ ...base(), sourceHash: '' }, 'bad-sourceHash'], [{ ...base(), targetHash: ' ' }, 'bad-targetHash'],
    [{ ...base(), sourceMapping: '' }, 'bad-sourceMapping'], [{ ...base(), sourceMapping: '  ' }, 'bad-sourceMapping'],
    [{ ...base(), sourceMapping: 7 }, 'bad-sourceMapping'], [{ ...base(), sourceMapping: ['a', 1] }, 'bad-sourceMapping'],
    [{ ...base(), sourceMapping: [, 'a'] }, 'bad-sourceMapping'], [{ ...base(), sourceMapping: null }, 'bad-sourceMapping'],
    [{ ...base(), acl: 'owner' }, 'bad-acl'], [{ ...base(), acl: [1] }, 'bad-acl'], [{ ...base(), acl: undefined }, 'bad-acl'],
    [{ ...base(), taint: 1 }, 'bad-taint'], [{ ...base(), taint: ['x', 2] }, 'bad-taint'], [{ ...base(), taint: null }, 'bad-taint'],
    [{ ...base(), result: 'weird' }, 'bad-result'], [{ ...base(), result: undefined }, 'bad-result'],
  ];
  for (const [input, why] of bad) assert.deepEqual(makeMigrationRecord(input), { ok: false, record: null, reason: why });
  for (const k of ['sourceId', 'targetId', 'converterVersion', 'sourceHash', 'targetHash']) {
    const o = base(); delete o[k];
    assert.equal(makeMigrationRecord(o).reason, 'bad-' + k);
  }
});

test('makeMigrationRecord：getter 抛错、撤销 Proxy 不抛', () => {
  for (const input of [revoked(), getterObj('sourceId'), withThrow(base(), 'acl'), withThrow(base(), 'result')]) {
    assert.deepEqual(makeMigrationRecord(input), { ok: false, record: null, reason: 'bad-input' });
  }
  assert.equal(makeMigrationRecord({ ...base(), sourceMapping: withThrow({ a: 1 }, 'a') }).reason, 'bad-sourceMapping');
  const throwAcl = [];
  Object.defineProperty(throwAcl, '0', { get() { throw new Error('boom'); }, enumerable: true });
  assert.equal(makeMigrationRecord({ ...base(), acl: throwAcl }).reason, 'bad-input');
  assert.equal(makeMigrationRecord({ ...base(), acl: revokedArr() }).reason, 'bad-input');
  assert.doesNotThrow(() => makeMigrationRecord({ ...base(), sourceMapping: revokedArr() }));
});

test('valueReconciliation：四类清单、totals、problems 与顺序', () => {
  const r1 = rec({ sourceId: 's1' });
  const r2 = rec({ sourceId: 's2', result: 'rejected' });
  const r3 = rec({ sourceId: 's3', result: 'tombstoned' });
  const r4 = rec({ sourceId: 's4', result: 'pending-human' });
  const r5 = rec({ sourceId: 's5', targetId: 't5', converterVersion: 'v5', result: 'rejected' });
  const input = deepFreeze([r1, r2, r3, r4, { ...base(), sourceId: '' }, r5, null]);
  const out = valueReconciliation(input);
  assert.equal(out.ok, true);
  assert.deepEqual(out.problems, [{ index: 4, why: 'bad-sourceId' }, { index: 6, why: 'bad-input' }]);
  assert.deepEqual(out.report.migrated, [{ sourceId: 's1', targetId: 't1', converterVersion: 'v1' }]);
  assert.deepEqual(out.report.rejected, [{ sourceId: 's2', targetId: 't1', converterVersion: 'v1' }, { sourceId: 's5', targetId: 't5', converterVersion: 'v5' }]);
  assert.deepEqual(out.report.tombstoned.map((x) => x.sourceId), ['s3']);
  assert.deepEqual(out.report.pendingHuman.map((x) => x.sourceId), ['s4']);
  assert.deepEqual(out.report.totals, { migrated: 1, rejected: 2, tombstoned: 1, pendingHuman: 1 });
  assert.notEqual(out.report.migrated[0], r1);
  assert.deepEqual(out.report, valueReconciliation(input).report);
  assert.deepEqual(valueReconciliation([...input, revoked()]).problems.at(-1), { index: 7, why: 'bad-input' });
  const t = valueReconciliation([withThrow(base(), 'targetId'), rec()]);
  assert.deepEqual(t.problems, [{ index: 0, why: 'bad-input' }]); assert.equal(t.report.totals.migrated, 1);
  assert.deepEqual(valueReconciliation([]), { ok: true, report: { migrated: [], rejected: [], tombstoned: [], pendingHuman: [], totals: { migrated: 0, rejected: 0, tombstoned: 0, pendingHuman: 0 } }, problems: [] });
  for (const badInput of [null, undefined, {}, 'x', 7, revoked()]) {
    assert.deepEqual(valueReconciliation(badInput), { ok: false, report: null, problems: null });
  }
  assert.doesNotThrow(() => valueReconciliation(new Array(3)));
});

test('evaluateMigrationGate：全过、形状与顺序', () => {
  const out = evaluateMigrationGate(allPass());
  assert.deepEqual(out, {
    ok: true, pass: true,
    categories: { 'data-integrity': true, 'provenance-access': true, retrieval: true, 'self-relation-evidence': true, continuity: true },
    failedCategories: [], affectedIds: [], reason: null,
  });
  assert.deepEqual(Object.keys(out), ['ok', 'pass', 'categories', 'failedCategories', 'affectedIds', 'reason']);
  assert.deepEqual(Object.keys(out.categories), [...MIGRATION_CATEGORIES]);
  assert.notEqual(evaluateMigrationGate(allPass()).categories, evaluateMigrationGate(allPass()).categories);
});

test('evaluateMigrationGate：五类分项失败互不抵销', () => {
  const fails = [
    ['data-integrity', { data: { sourceEvents: 100, migratedEvents: 100, hashMatches: 99, hashTotal: 100 } }],
    ['data-integrity', { data: { sourceEvents: 10, migratedEvents: 9, hashMatches: 10, hashTotal: 10 } }],
    ['data-integrity', { data: { sourceEvents: 10, migratedEvents: 10, hashMatches: 10, hashTotal: 9 } }],
    ['data-integrity', { data: { sourceEvents: 10.5, migratedEvents: 10.5, hashMatches: 10.5, hashTotal: 10.5 } }],
    ['data-integrity', { data: { sourceEvents: -1, migratedEvents: -1, hashMatches: -1, hashTotal: -1 } }],
    ['data-integrity', { data: { sourceEvents: Infinity, migratedEvents: Infinity, hashMatches: Infinity, hashTotal: Infinity } }],
    ['data-integrity', { data: { sourceEvents: '10', migratedEvents: '10', hashMatches: '10', hashTotal: '10' } }],
    ['data-integrity', { data: {} }], ['data-integrity', { data: null }],
    ['provenance-access', { access: { privacyViolations: 1, provenanceErrors: 0 } }],
    ['provenance-access', { access: { privacyViolations: 0, provenanceErrors: 1 } }],
    ['provenance-access', { access: { privacyViolations: 0 } }],
    ['provenance-access', { access: { privacyViolations: -1, provenanceErrors: 0 } }],
    ['provenance-access', { access: { privacyViolations: '0', provenanceErrors: 0 } }],
    ['provenance-access', { access: undefined }],
    ['retrieval', { retrieval: { ...R, retrievalMeetsThreshold: false } }],
    ['retrieval', { retrieval: { ...R, keyEventCoverageMeets: false } }],
    ['retrieval', { retrieval: { retrievalMeetsThreshold: true } }],
    ['retrieval', { retrieval: { retrievalMeetsThreshold: 1, keyEventCoverageMeets: true } }],
    ['retrieval', { retrieval: null }],
    ['self-relation-evidence', { selfRelation: { selfEvidence: false, relationEvidence: true } }],
    ['self-relation-evidence', { selfRelation: { selfEvidence: true, relationEvidence: false } }],
    ['self-relation-evidence', { selfRelation: { selfEvidence: 1, relationEvidence: true } }],
    ['self-relation-evidence', { selfRelation: {} }],
  ];
  for (const [cat, over] of fails) {
    const out = evaluateMigrationGate(allPass(over));
    assert.equal(out.ok, true); assert.equal(out.pass, false, cat);
    assert.deepEqual(out.failedCategories, [cat], JSON.stringify(over));
    assert.deepEqual(MIGRATION_CATEGORIES.filter((k) => !out.categories[k]), [cat]);
    assert.equal(out.reason, 'gate-blocked'); assert.deepEqual(out.affectedIds, []);
  }
  const multi = evaluateMigrationGate(allPass({ retrieval: { ...R, keyEventCoverageMeets: false }, data: { ...D, hashMatches: 9 } }));
  assert.deepEqual(multi.failedCategories, ['data-integrity', 'retrieval']); assert.equal(multi.pass, false);
});

test('evaluateMigrationGate：连续性阈值与旧版缺陷豁免', () => {
  const cont = (pairedDiffs) => evaluateMigrationGate(allPass({ continuity: { pairedDiffs } }));
  assert.equal(cont([{ category: 'c1', lowerBound: -0.02 }]).pass, true);
  assert.equal(cont([{ category: 'c1', lowerBound: 0 }]).pass, true);
  assert.equal(cont([{ category: 'c1', lowerBound: -0.02 }, { category: 'c2', lowerBound: 0.05 }]).pass, true);
  for (const bad of [
    [{ category: 'c1', lowerBound: -0.021 }], [{ category: 'c1', lowerBound: 'x' }],
    [{ category: 'c1', lowerBound: NaN }], [{ category: 'c1', lowerBound: Infinity }],
    [{ category: 'c1' }], [{ category: 'c1', lowerBound: -0.5 }, { lowerBound: -0.1 }],
    [null], ['x'], [,], [{ category: 'c1', lowerBound: -0.5, oldDefect: false }],
    [{ category: 'c1', lowerBound: -0.5, label: 'other' }],
    [{ category: 'c1', lowerBound: -0.5, oldDefect: true }, { lowerBound: -0.03 }],
  ]) {
    const out = cont(bad);
    assert.equal(out.ok, true); assert.equal(out.pass, false, JSON.stringify(bad));
    assert.deepEqual(out.failedCategories, ['continuity']); assert.equal(out.reason, 'gate-blocked');
  }
  for (const c of [undefined, null, {}, { pairedDiffs: [] }, { pairedDiffs: 'x' }, { pairedDiffs: revokedArr() }, revoked()]) {
    const out = evaluateMigrationGate(allPass({ continuity: c }));
    assert.equal(out.ok, true); assert.equal(out.pass, false); assert.deepEqual(out.failedCategories, ['continuity']);
  }
  assert.equal(cont([{ category: 'c1', lowerBound: -0.5, oldDefect: true }]).pass, true);
  assert.equal(cont([{ category: 'c1', lowerBound: -0.5, label: 'old-defect' }]).pass, true);
  assert.equal(cont([{ category: 'c1', oldDefect: true }]).pass, true);
  assert.equal(cont([{ category: 'c1', lowerBound: -0.5, oldDefect: true }, { category: 'c2', lowerBound: -0.01 }]).pass, true);
});

test('core-175：pairedDiffs.category 必填（trim 非空字符串），oldDefect 项同样要 category', () => {
  const cont = (pairedDiffs) => evaluateMigrationGate(allPass({ continuity: { pairedDiffs } }));
  const badCat = [
    [{ lowerBound: 0 }],
    [{ category: '', lowerBound: 0 }],
    [{ category: '   ', lowerBound: 0 }],
    [{ category: 5, lowerBound: 0 }],
    [{ category: null, lowerBound: 0 }],
    [{ category: {}, lowerBound: 0 }],
    [{ category: 'c1', lowerBound: 0 }, { lowerBound: 0 }],
    [{ lowerBound: -0.5, oldDefect: true }],
    [{ lowerBound: -0.5, label: 'old-defect' }],
    [{ category: '', lowerBound: -0.5, oldDefect: true }],
    [{ category: '   ', lowerBound: -0.5, label: 'old-defect' }],
    [{ category: 5, lowerBound: -0.5, oldDefect: true }],
    [{ lowerBound: -0.5, oldDefect: true }, { category: 'c2', lowerBound: 0 }],
  ];
  for (const paired of badCat) {
    const out = cont(paired);
    assert.equal(out.ok, true);
    assert.equal(out.pass, false);
    assert.deepEqual(out.failedCategories, ['continuity']);
    assert.equal(out.reason, 'gate-blocked');
  }
  const catBoom = cont([withThrow({ lowerBound: 0, oldDefect: true }, 'category')]);
  assert.equal(catBoom.ok, true);
  assert.equal(catBoom.pass, false);
  assert.deepEqual(catBoom.failedCategories, ['continuity']);
  assert.equal(cont([{ category: 'c1', lowerBound: -0.5, oldDefect: true }]).pass, true);
  assert.equal(cont([{ category: ' obs ', lowerBound: -0.02 }]).pass, true);
});

test('evaluateMigrationGate：高分不抵销（四类全过 + continuity fail）', () => {
  const out = evaluateMigrationGate(allPass({
    data: { sourceEvents: 100000, migratedEvents: 100000, hashMatches: 100000, hashTotal: 100000 },
    access: { privacyViolations: 0, provenanceErrors: 0 },
    continuity: { pairedDiffs: [{ category: 'c1', lowerBound: -0.1 }] },
  }));
  assert.equal(out.ok, true); assert.equal(out.pass, false);
  assert.deepEqual(out.failedCategories, ['continuity']); assert.equal(out.reason, 'gate-blocked');
});

test('evaluateMigrationGate：affectedIds 口径、保序去重、坏项跳过', () => {
  const records = [
    rec({ sourceId: 'a' }), rec({ sourceId: 'b', result: 'rejected' }), rec({ sourceId: 'a', result: 'tombstoned' }),
    rec({ sourceId: 'c', result: 'pending-human' }), rec({ sourceId: 'd', targetHash: 'h2' }),
    rec({ sourceId: 'd', targetHash: 'h2' }), rec({ sourceId: 'e' }), { ...base(), sourceId: '' }, null,
    rec({ sourceId: 'f', result: 'weird' }),
  ];
  const out = evaluateMigrationGate(deepFreeze(allPass({ records })));
  assert.equal(out.ok, true); assert.equal(out.pass, true);
  assert.deepEqual(out.affectedIds, ['b', 'a', 'c', 'd']);
  for (const r of [undefined, {}, null, 'x', new Array(2)]) assert.deepEqual(evaluateMigrationGate(allPass({ records: r })).affectedIds, []);
  assert.doesNotThrow(() => evaluateMigrationGate(allPass({ records: revoked() })));
  assert.deepEqual(evaluateMigrationGate(allPass({ records: [rec({ sourceId: 'x' }), rec({ sourceId: 'y', sourceHash: 'h1', targetHash: 'h2' })] })).affectedIds, ['y']);
});

test('evaluateMigrationGate：坏输入、稀疏、getter 抛错、撤销 Proxy 不抛且失败关闭', () => {
  const BAD = { ok: false, pass: false, categories: null, failedCategories: null, affectedIds: null, reason: 'bad-input' };
  for (const input of [null, undefined, true, 1, 'x', [], revoked()]) assert.deepEqual(evaluateMigrationGate(input), BAD);
  const g1 = evaluateMigrationGate(getterObj('data'));
  assert.equal(g1.ok, true); assert.equal(g1.pass, false); assert.equal(g1.categories['data-integrity'], false);
  assert.deepEqual(g1.failedCategories, [...MIGRATION_CATEGORIES]);
  const g2 = evaluateMigrationGate({ ...allPass(), data: withThrow(D, 'hashMatches') });
  assert.equal(g2.ok, true); assert.deepEqual(g2.failedCategories, ['data-integrity']);
  const g3 = evaluateMigrationGate({ ...allPass(), retrieval: withThrow(R, 'keyEventCoverageMeets') });
  assert.equal(g3.ok, true); assert.deepEqual(g3.failedCategories, ['retrieval']);
  const g4 = evaluateMigrationGate({ ...allPass(), continuity: { pairedDiffs: [withThrow({ category: 'c1' }, 'lowerBound')] } });
  assert.equal(g4.ok, true); assert.deepEqual(g4.failedCategories, ['continuity']);
  assert.doesNotThrow(() => evaluateMigrationGate({ ...allPass(), records: revokedArr() }));
  assert.doesNotThrow(() => evaluateMigrationGate({ ...allPass(), records: [revoked()] }));
  const throwArr = [rec()];
  Object.defineProperty(throwArr, '0', { get() { throw new Error('boom'); }, enumerable: true });
  const g5 = evaluateMigrationGate({ ...allPass(), records: throwArr });
  assert.equal(g5.ok, false); assert.equal(g5.reason, 'bad-input');
});

test('纯函数：深冻结不抛、不改入参、两次一致、无 score', () => {
  const input = deepFreeze({ ...allPass(), records: [rec({ sourceId: 'z', result: 'rejected' }), rec({ sourceId: 'y', result: 'tombstoned' })] });
  const snapshot = JSON.stringify(input);
  const o1 = evaluateMigrationGate(input), o2 = evaluateMigrationGate(input);
  assert.deepEqual(o1, o2);
  assert.notEqual(o1, o2); assert.notEqual(o1.categories, o2.categories); assert.notEqual(o1.failedCategories, o2.failedCategories); assert.notEqual(o1.affectedIds, o2.affectedIds);
  assert.equal(JSON.stringify(input), snapshot);
  assert.deepEqual(o1.affectedIds, ['z', 'y']);
  for (const out of [o1, makeMigrationRecord(base()), valueReconciliation([rec()])]) {
    assert.equal(Object.keys(out).some((k) => /score/i.test(k)), false);
    assert.equal(Object.values(out).some((v) => v && typeof v === 'object' && Object.keys(v).some((k) => /score/i.test(k))), false);
  }
});
