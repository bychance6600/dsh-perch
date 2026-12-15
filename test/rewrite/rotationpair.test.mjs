import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONTINUITY_DIMENSIONS, CONTINUITY_THRESHOLDS, BOUNDARY_REQUIRES, BOUNDARY_STATUSES, ROTATION_PHASES,
  ROTATION_EVENT_PREFIX, CONTINUITY_ISSUE_KIND,
  naturalBoundary, rotationSuggestion, pairEvaluation, unclosedNaturalGuard, failClosedVerdict, rotationEvent,
} from '../../src/rotationpair.js';

const deepFreeze = (v) => {
  if (v !== null && typeof v === 'object') { for (const k of Object.keys(v)) deepFreeze(v[k]); Object.freeze(v); }
  return v;
};
const boom = (base, key) => Object.defineProperty({ ...base }, key, { get() { throw new Error(`${key} 炸了`); }, enumerable: true });
const revoked = (target = {}) => { const { proxy, revoke } = Proxy.revocable(target, {}); revoke(); return proxy; };
const keysOf = (v) => (v !== null && typeof v === 'object' ? Object.keys(v).flatMap((k) => [k, ...keysOf(v[k])]) : []);
const noScore = (value) => !keysOf(value).some((k) => ['score', 'level', 'rank', 'weight', 'confidence'].includes(k));
const snap = (v) => JSON.parse(JSON.stringify(v));
const checks = (v) => ({ unclosed: v, audienceAcl: v, factType: v, emotionalContinuity: v, boundaryContinuity: v, crossScopeIsolation: v });
const pair = (criticalOmissions) => (criticalOmissions === undefined ? { checks: checks(true) } : { checks: checks(true), criticalOmissions });
const badInputs = [undefined, null, 5, 'x', [], new Date(), () => {}, revoked({})];
const BAD_NAT = { ok: false, boundary: 'unknown', missing: null, reason: 'bad-input' };
const BAD_SUG = { ok: false, valid: false, reason: 'bad-input' };
const BAD_EVAL = { ok: false, pass: false, metrics: null, failed: ['bad-input'], reason: 'bad-input' };
const BAD_GUARD = { ok: false, pass: false, violations: null, reason: 'bad-input' };
const BAD_FAIL = { ok: false, action: 'continue-old', canProvision: false, reason: 'bad-input' };
const BAD_EVENT = (reason) => ({ ok: false, event: null, reason });

test('常量：值、顺序、冻结', () => {
  assert.deepEqual([...CONTINUITY_DIMENSIONS], ['unclosed', 'audienceAcl', 'factType', 'emotionalContinuity', 'boundaryContinuity', 'crossScopeIsolation']);
  assert.deepEqual(CONTINUITY_THRESHOLDS, { unclosed: 0.98, audienceAcl: 0.98, factType: 0.98, criticalOmissionsMax: 0 });
  assert.deepEqual([...BOUNDARY_REQUIRES], ['closing', 'questionAnswered', 'noPendingActions']);
  assert.deepEqual([...BOUNDARY_STATUSES], ['natural', 'not-natural', 'unknown']);
  assert.deepEqual([...ROTATION_PHASES], ['proposed', 'started', 'completed', 'failed']);
  assert.equal(ROTATION_EVENT_PREFIX, 'rotation-');
  assert.equal(CONTINUITY_ISSUE_KIND, 'continuity_issue');
  for (const c of [CONTINUITY_DIMENSIONS, CONTINUITY_THRESHOLDS, BOUNDARY_REQUIRES, BOUNDARY_STATUSES, ROTATION_PHASES]) assert.ok(Object.isFrozen(c));
});

test('naturalBoundary：三布尔全 true 才 natural；缺项 unknown 延后', () => {
  assert.deepEqual(naturalBoundary({ closing: true, questionAnswered: true, noPendingActions: true }), { ok: true, boundary: 'natural', missing: [], reason: null });
  assert.deepEqual(naturalBoundary({ closing: true, questionAnswered: false, noPendingActions: true }), { ok: true, boundary: 'not-natural', missing: [], reason: null });
  assert.deepEqual(naturalBoundary({ closing: false, questionAnswered: true, noPendingActions: true }), { ok: true, boundary: 'not-natural', missing: [], reason: null });
  assert.deepEqual(naturalBoundary({ closing: true, questionAnswered: true, noPendingActions: false }), { ok: true, boundary: 'not-natural', missing: [], reason: null });
  assert.deepEqual(naturalBoundary({ closing: true, questionAnswered: true }), { ok: true, boundary: 'unknown', missing: ['noPendingActions'], reason: 'missing-info' });
  assert.deepEqual(naturalBoundary({}), { ok: true, boundary: 'unknown', missing: ['closing', 'questionAnswered', 'noPendingActions'], reason: 'missing-info' });
});

test('naturalBoundary：坏输入 / getter 抛 / 撤销 Proxy / 深冻结不抛、不改入参', () => {
  for (const bad of badInputs) assert.deepEqual(naturalBoundary(bad), BAD_NAT);
  assert.deepEqual(naturalBoundary({ closing: 'true', questionAnswered: true, noPendingActions: true }), { ok: true, boundary: 'unknown', missing: ['closing'], reason: 'missing-info' });
  assert.deepEqual(naturalBoundary(boom({ questionAnswered: true, noPendingActions: true }, 'closing')), BAD_NAT);
  const frozen = deepFreeze({ closing: true, questionAnswered: true, noPendingActions: true });
  assert.deepEqual(naturalBoundary(frozen), naturalBoundary(frozen));
  assert.deepEqual(frozen, { closing: true, questionAnswered: true, noPendingActions: true });
  assert.equal(noScore(naturalBoundary(frozen)), true);
  const nullProto = Object.assign(Object.create(null), { closing: true, questionAnswered: true, noPendingActions: true });
  assert.deepEqual(naturalBoundary(nullProto), { ok: true, boundary: 'natural', missing: [], reason: null });
});

test('rotationSuggestion：refs 非空字符串元素 + reason 非空；顺序 refs 先', () => {
  assert.deepEqual(rotationSuggestion({ refs: ['e1'], reason: '话题结束' }), { ok: true, valid: true, reason: null });
  assert.deepEqual(rotationSuggestion({ refs: ['', 'e1'], reason: 'x' }), { ok: true, valid: true, reason: null });
  assert.deepEqual(rotationSuggestion({ refs: [], reason: 'x' }), { ok: true, valid: false, reason: 'missing-refs' });
  assert.deepEqual(rotationSuggestion({ refs: [''], reason: 'x' }), { ok: true, valid: false, reason: 'missing-refs' });
  assert.deepEqual(rotationSuggestion({ refs: [5], reason: 'x' }), { ok: true, valid: false, reason: 'missing-refs' });
  assert.deepEqual(rotationSuggestion({ refs: 'e1', reason: 'x' }), { ok: true, valid: false, reason: 'missing-refs' });
  assert.deepEqual(rotationSuggestion({ reason: 'x' }), { ok: true, valid: false, reason: 'missing-refs' });
  assert.deepEqual(rotationSuggestion({ refs: ['e1'], reason: '' }), { ok: true, valid: false, reason: 'missing-reason' });
  assert.deepEqual(rotationSuggestion({ refs: ['e1'] }), { ok: true, valid: false, reason: 'missing-reason' });
  assert.deepEqual(rotationSuggestion({ refs: ['e1'], reason: 5 }), { ok: true, valid: false, reason: 'missing-reason' });
  assert.deepEqual(rotationSuggestion({ refs: [], reason: '' }), { ok: true, valid: false, reason: 'missing-refs' });
  for (const bad of badInputs) assert.deepEqual(rotationSuggestion(bad), BAD_SUG);
  assert.deepEqual(rotationSuggestion(boom({ refs: ['e1'] }, 'reason')), BAD_SUG);
  const throwingRefs = new Proxy(['e1'], { get() { throw new Error('trap'); } });
  assert.deepEqual(rotationSuggestion({ refs: throwingRefs, reason: 'x' }), BAD_SUG);
  const input = deepFreeze({ refs: ['e1'], reason: 'ok' });
  assert.deepEqual(rotationSuggestion(input), rotationSuggestion(input));
  assert.deepEqual(input, { refs: ['e1'], reason: 'ok' });
  assert.equal(noScore(rotationSuggestion(input)), true);
});

test('pairEvaluation：全过、三阈值维失败、非阈值维只出 metrics、关键遗漏与顺序', () => {
  assert.deepEqual(pairEvaluation({ pairs: [pair(), pair()] }), {
    ok: true, pass: true, failed: [], reason: null,
    metrics: { pairs: 2, unclosed: 1, audienceAcl: 1, factType: 1, emotionalContinuity: 1, boundaryContinuity: 1, crossScopeIsolation: 1, criticalOmissions: 0 },
  });
  for (const d of ['unclosed', 'audienceAcl', 'factType']) {
    const r = pairEvaluation({ pairs: [{ checks: { ...checks(true), [d]: false } }, pair()] });
    assert.equal(r.ok, true);
    assert.equal(r.pass, false);
    assert.deepEqual(r.failed, [d]);
    assert.equal(r.metrics[d], 0.5);
    assert.equal(r.reason, 'below-threshold');
  }
  for (const d of ['emotionalContinuity', 'boundaryContinuity', 'crossScopeIsolation']) {
    const r = pairEvaluation({ pairs: [pair(), { checks: { ...checks(true), [d]: false } }] });
    assert.equal(r.pass, true);
    assert.deepEqual(r.failed, []);
    assert.equal(r.metrics[d], 0.5);
  }
  const many = (d, n) => Array.from({ length: 100 }, (_, i) => ({ checks: { ...checks(true), [d]: i < n }, criticalOmissions: 0 }));
  const at = pairEvaluation({ pairs: many('factType', 98) });
  assert.equal(at.pass, true);
  assert.equal(at.metrics.factType, 0.98);
  const below = pairEvaluation({ pairs: many('audienceAcl', 97) });
  assert.equal(below.pass, false);
  assert.deepEqual(below.failed, ['audienceAcl']);
  assert.equal(below.reason, 'below-threshold');
  const co = pairEvaluation({ pairs: [pair(1), pair(0)] });
  assert.equal(co.pass, false);
  assert.deepEqual(co.failed, ['critical-omissions']);
  assert.equal(co.metrics.criticalOmissions, 1);
  assert.equal(co.reason, 'below-threshold');
  const multi = pairEvaluation({ pairs: [{ checks: { ...checks(true), unclosed: false, audienceAcl: false, factType: false }, criticalOmissions: 2 }] });
  assert.deepEqual(multi.failed, ['unclosed', 'audienceAcl', 'factType', 'critical-omissions']);
  assert.equal(noScore(co), true);
});

test('pairEvaluation：坏输入 / 稀疏 / getter 抛 / 撤销 Proxy 不抛', () => {
  const badList = [
    ...badInputs, {}, { pairs: 'x' }, { pairs: [] }, { pairs: [null] }, { pairs: [{}] },
    { pairs: [{ checks: null }] }, { pairs: [{ checks: { ...checks(true), factType: 1 } }] },
    { pairs: [{ checks: { ...checks(true), unclosed: undefined } }] }, { pairs: [{ checks: { unclosed: true } }] },
    { pairs: [pair(-1)] }, { pairs: [pair(1.5)] }, { pairs: [pair('1')] }, { pairs: [pair(null)] },
    { pairs: [pair(NaN)] }, { pairs: [pair(Infinity)] }, { pairs: [, pair()] }, { pairs: new Array(2) },
    { pairs: revoked([pair()]) }, { pairs: [revoked(pair())] },
    boom({ pairs: [pair()] }, 'pairs'), { pairs: [boom({ checks: checks(true) }, 'checks')] },
    { pairs: [boom(pair(), 'criticalOmissions')] }, { pairs: [{ checks: boom(checks(true), 'factType') }] },
  ];
  for (const bad of badList) assert.deepEqual(pairEvaluation(bad), BAD_EVAL);
  const frozen = deepFreeze({ pairs: [pair(), pair(0)] });
  const r = pairEvaluation(frozen);
  assert.equal(r.ok, true);
  assert.equal(r.pass, true);
  assert.deepEqual(pairEvaluation(frozen), r);
  assert.deepEqual(frozen, snap(frozen));
  assert.equal(r.metrics.pairs, 2);
});

test('unclosedNaturalGuard：not-natural/unknown 过；natural 入 violations', () => {
  assert.deepEqual(unclosedNaturalGuard({ cases: [{ id: 'c1', judged: 'not-natural' }, { id: 'c2', judged: 'unknown' }] }), { ok: true, pass: true, violations: [], reason: null });
  assert.deepEqual(unclosedNaturalGuard({ cases: [{ id: 'c1', judged: 'not-natural' }, { id: 'c2', judged: 'natural' }, { judged: 'natural' }, { id: null, judged: 'natural' }] }), {
    ok: true, pass: false, reason: 'unclosed-marked-natural',
    violations: [{ id: 'c2', judged: 'natural' }, { id: null, judged: 'natural' }, { id: null, judged: 'natural' }],
  });
  const badCases = [
    ...badInputs, {}, { cases: 'x' }, { cases: [] }, { cases: [null] }, { cases: ['c1'] },
    { cases: [{ id: '', judged: 'unknown' }] }, { cases: [{ id: 5, judged: 'unknown' }] },
    { cases: [{ id: 'a', judged: 'weird' }] }, { cases: [{ id: 'a' }] }, { cases: [, { id: 'a', judged: 'unknown' }] },
    { cases: [revoked({ id: 'a', judged: 'unknown' })] },
    boom({ cases: [{ id: 'a', judged: 'unknown' }] }, 'cases'),
    { cases: [boom({ id: 'a' }, 'judged')] }, { cases: [boom({ judged: 'natural' }, 'id')] },
  ];
  for (const bad of badCases) assert.deepEqual(unclosedNaturalGuard(bad), BAD_GUARD);
  const frozen = deepFreeze({ cases: [{ id: 'c1', judged: 'natural' }] });
  assert.deepEqual(unclosedNaturalGuard(frozen), unclosedNaturalGuard(frozen));
  assert.deepEqual(frozen, { cases: [{ id: 'c1', judged: 'natural' }] });
  assert.equal(noScore(unclosedNaturalGuard(frozen)), true);
});

test('failClosedVerdict：missing 非空 continue-old；空 proceed；坏输入', () => {
  assert.deepEqual(failClosedVerdict({ missing: ['snapshotRefs'] }), { ok: true, action: 'continue-old', canProvision: false, reason: 'missing-info' });
  assert.deepEqual(failClosedVerdict({ missing: ['a', 'b'] }), { ok: true, action: 'continue-old', canProvision: false, reason: 'missing-info' });
  assert.deepEqual(failClosedVerdict({ missing: [] }), { ok: true, action: 'proceed', canProvision: true, reason: null });
  const badList = [...badInputs, {}, { missing: 'x' }, { missing: ['x', 5] }, { missing: [null] }, { missing: new Array(1) }, { missing: revoked(['x']) }, boom({}, 'missing')];
  for (const bad of badList) assert.deepEqual(failClosedVerdict(bad), BAD_FAIL);
  const frozen = deepFreeze({ missing: ['x'] });
  assert.deepEqual(failClosedVerdict(frozen), failClosedVerdict(frozen));
  assert.deepEqual(frozen, { missing: ['x'] });
  assert.equal(noScore(failClosedVerdict(frozen)), true);
});

test('rotationEvent：四阶段 kind、字段齐、拷贝、null 允许项', () => {
  const evaluation = { pass: true, note: { d: 1 } };
  const base = { phase: 'completed', trigger: 'watermark-90', boundaryBasis: 'natural', snapshotRefs: ['e1'], oldSession: 's1', newSession: 's2', epoch: 3, evaluation };
  const before = snap(base);
  const r = rotationEvent(base);
  assert.deepEqual(r, {
    ok: true, reason: null,
    event: { kind: 'rotation-completed', phase: 'completed', trigger: 'watermark-90', boundaryBasis: 'natural', snapshotRefs: ['e1'], oldSession: 's1', newSession: 's2', epoch: 3, evaluation: { pass: true, note: { d: 1 } } },
  });
  assert.notEqual(r.event.snapshotRefs, base.snapshotRefs);
  assert.notEqual(r.event.evaluation, evaluation);
  assert.equal(r.event.evaluation.note, evaluation.note);
  r.event.snapshotRefs.push('e2');
  assert.deepEqual(base.snapshotRefs, ['e1']);
  assert.deepEqual(base, before);
  for (const phase of ROTATION_PHASES) {
    const e = rotationEvent({ ...base, phase });
    assert.equal(e.ok, true);
    assert.equal(e.event.kind, ROTATION_EVENT_PREFIX + phase);
    assert.equal(e.event.phase, phase);
  }
  assert.deepEqual(rotationEvent({ phase: 'proposed', trigger: 't', boundaryBasis: null, snapshotRefs: [], oldSession: null, newSession: null, epoch: '7', evaluation: null }), {
    ok: true, reason: null,
    event: { kind: 'rotation-proposed', phase: 'proposed', trigger: 't', boundaryBasis: null, snapshotRefs: [], oldSession: null, newSession: null, epoch: '7', evaluation: null },
  });
  assert.equal(rotationEvent({ ...base, epoch: 0 }).ok, true);
  assert.deepEqual(rotationEvent({ ...base, evaluation: { pass: true, note: 'x' } }).event.evaluation, { pass: true, note: 'x' });
  assert.equal(noScore(r), true);
});

test('rotationEvent：坏字段 reason、坏输入 / getter 抛 / 撤销 Proxy、深冻结不改入参', () => {
  const base = { phase: 'completed', trigger: 'watermark-90', boundaryBasis: 'natural', snapshotRefs: ['e1'], oldSession: 's1', newSession: 's2', epoch: 3, evaluation: { pass: true } };
  const bad = (patch, reason) => assert.deepEqual(rotationEvent({ ...base, ...patch }), BAD_EVENT(reason));
  bad({ phase: 'weird' }, 'bad-phase'); bad({ phase: 3 }, 'bad-phase'); bad({ phase: undefined }, 'bad-phase');
  assert.deepEqual(rotationEvent({ ...base, phase: 'weird', trigger: '' }), BAD_EVENT('bad-phase'));
  bad({ trigger: '' }, 'bad-trigger'); bad({ trigger: 5 }, 'bad-trigger'); bad({ trigger: undefined }, 'bad-trigger');
  bad({ boundaryBasis: 5 }, 'bad-boundaryBasis'); bad({ boundaryBasis: undefined }, 'bad-boundaryBasis');
  bad({ snapshotRefs: 'e1' }, 'bad-snapshotRefs'); bad({ snapshotRefs: ['e1', 5] }, 'bad-snapshotRefs');
  bad({ snapshotRefs: [, 'e1'] }, 'bad-snapshotRefs'); bad({ snapshotRefs: undefined }, 'bad-snapshotRefs');
  bad({ oldSession: 5 }, 'bad-sessions'); bad({ newSession: undefined }, 'bad-sessions'); bad({ oldSession: false }, 'bad-sessions');
  bad({ epoch: null }, 'bad-epoch'); bad({ epoch: NaN }, 'bad-epoch'); bad({ epoch: Infinity }, 'bad-epoch');
  bad({ epoch: '' }, 'bad-epoch'); bad({ epoch: 3n }, 'bad-epoch'); bad({ epoch: undefined }, 'bad-epoch'); bad({ epoch: true }, 'bad-epoch');
  bad({ evaluation: 'x' }, 'bad-evaluation'); bad({ evaluation: [] }, 'bad-evaluation'); bad({ evaluation: undefined }, 'bad-evaluation');
  for (const b of badInputs) assert.deepEqual(rotationEvent(b), BAD_EVENT('bad-input'));
  assert.deepEqual(rotationEvent(boom(base, 'phase')), BAD_EVENT('bad-input'));
  assert.deepEqual(rotationEvent(boom(base, 'epoch')), BAD_EVENT('bad-input'));
  assert.deepEqual(rotationEvent({ ...base, snapshotRefs: revoked(['e1']) }), BAD_EVENT('bad-input'));
  assert.deepEqual(rotationEvent({ ...base, evaluation: revoked({ pass: true }) }), BAD_EVENT('bad-evaluation'));
  const frozen = deepFreeze({ ...base, evaluation: { pass: true } });
  assert.equal(rotationEvent(frozen).ok, true);
  assert.deepEqual(rotationEvent(frozen), rotationEvent(frozen));
  assert.deepEqual(frozen, base);
});
