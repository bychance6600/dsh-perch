import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PERSONA_PARTS, COMPRESS_THRESHOLDS, COMPRESS_DECISIONS, COMPRESS_HARD_METRICS,
  COMPRESS_EVENT_KIND, GROWTH_EVENT_KIND, COMPRESS_NOT_FACT,
  makeCompressRecord, compressVerdict, applyCompress, rollbackProfile, isCompressEvent,
} from '../../src/profilegate.js';

const base = () => ({
  inputRefs: ['e1'], compressorModel: 'm', compressorVersion: 'v1', taskSetVersion: 'ts1',
  scores: { evidenceTraceability: 1, unsupportedAssertions: 0, counterEvidenceRetention: 0.96 },
  autoReview: { score: 0.9 }, humanReview: null,
});
const withScores = (patch, extra = {}) => { const i = base(); i.scores = { ...i.scores, ...patch }; return { ...i, ...extra }; };
const verdictOf = (input) => compressVerdict(makeCompressRecord(input).record);
const okState = { active: null, history: [] };
const okVerdict = { decision: 'accepted' };

test('常量：三分法/硬指标/阈值/决策冻结且事件类型分开', () => {
  assert.deepEqual([...PERSONA_PARTS], ['anchor', 'structured-state', 'style-profile']);
  assert.deepEqual([...COMPRESS_HARD_METRICS], ['evidenceTraceability', 'unsupportedAssertions', 'counterEvidenceRetention']);
  assert.deepEqual([...COMPRESS_DECISIONS], ['accepted', 'rejected', 'pending-human']);
  assert.deepEqual(COMPRESS_THRESHOLDS, { evidenceTraceability: 1, unsupportedAssertionsMax: 0, counterEvidenceRetention: 0.95, disagreementMax: 0.10 });
  assert.equal(COMPRESS_EVENT_KIND, 'cache-compress');
  assert.equal(GROWTH_EVENT_KIND, 'growth');
  assert.equal(COMPRESS_NOT_FACT, true);
  assert.notEqual(COMPRESS_EVENT_KIND, GROWTH_EVENT_KIND);
  for (const c of [PERSONA_PARTS, COMPRESS_THRESHOLDS, COMPRESS_DECISIONS, COMPRESS_HARD_METRICS]) assert.equal(Object.isFrozen(c), true);
});

test('makeCompressRecord：字段齐、新对象、无总分、不改入参、两次一致', () => {
  const input = base();
  const before = JSON.stringify(input);
  const r = makeCompressRecord(input);
  assert.equal(r.ok, true);
  assert.equal(r.reason, null);
  assert.equal(r.record.kind, 'cache-compress');
  assert.deepEqual(r.record.inputRefs, ['e1']);
  assert.notEqual(r.record.inputRefs, input.inputRefs);
  assert.equal(r.record.compressorModel, 'm');
  assert.equal(r.record.compressorVersion, 'v1');
  assert.equal(r.record.taskSetVersion, 'ts1');
  assert.deepEqual(r.record.scores, input.scores);
  assert.notEqual(r.record.scores, input.scores);
  assert.equal('total' in r.record, false);
  assert.equal('score' in r.record, false);
  assert.equal(JSON.stringify(input), before);
  assert.deepEqual(makeCompressRecord(input), r);
  const src = { ...base(), humanReview: { score: 0.8 } };
  const kept = makeCompressRecord(src);
  src.autoReview.score = 0.1; src.humanReview.score = 0.2;
  assert.equal(kept.record.autoReview.score, 0.9); assert.equal(kept.record.humanReview.score, 0.8);
  assert.notEqual(kept.record.autoReview, src.autoReview); assert.notEqual(kept.record.humanReview, src.humanReview);
});

test('makeCompressRecord：各类坏输入原因', () => {
  const cases = [
    [null, 'bad-input'], [undefined, 'bad-input'], [42, 'bad-input'], [[], 'bad-input'], [new Map(), 'bad-input'],
    [{ ...base(), inputRefs: [] }, 'bad-inputRefs'], [{ ...base(), inputRefs: 'e1' }, 'bad-inputRefs'],
    [{ ...base(), inputRefs: [1] }, 'bad-inputRefs'], [{ ...base(), inputRefs: [''] }, 'bad-inputRefs'],
    [{ ...base(), compressorModel: '' }, 'bad-model'], [{ ...base(), compressorModel: 7 }, 'bad-model'],
    [{ ...base(), compressorVersion: '' }, 'bad-version'], [{ ...base(), taskSetVersion: '' }, 'bad-taskSet'],
    [{ ...base(), scores: null }, 'bad-evidenceTraceability'],
    [withScores({ evidenceTraceability: 1.1 }), 'bad-evidenceTraceability'],
    [withScores({ evidenceTraceability: NaN }), 'bad-evidenceTraceability'],
    [withScores({ evidenceTraceability: Infinity }), 'bad-evidenceTraceability'],
    [withScores({ evidenceTraceability: '1' }), 'bad-evidenceTraceability'],
    [withScores({ unsupportedAssertions: 1.5 }), 'bad-unsupportedAssertions'],
    [withScores({ unsupportedAssertions: -1 }), 'bad-unsupportedAssertions'],
    [withScores({ unsupportedAssertions: Infinity }), 'bad-unsupportedAssertions'],
    [withScores({ counterEvidenceRetention: 2 }), 'bad-counterEvidenceRetention'],
    [withScores({ counterEvidenceRetention: -0.1 }), 'bad-counterEvidenceRetention'],
  ];
  for (const [input, reason] of cases) assert.deepEqual(makeCompressRecord(input), { ok: false, record: null, reason });
  assert.equal(makeCompressRecord({ ...base(), inputRefs: new Array(2) }).reason, 'bad-inputRefs');
  assert.equal(makeCompressRecord({ ...base(), inputRefs: new Proxy(['e1'], {}) }).reason, 'bad-inputRefs');
  const rp = Proxy.revocable(['e1'], {}); rp.revoke();
  assert.equal(makeCompressRecord({ ...base(), inputRefs: rp.proxy }).reason, 'bad-inputRefs');
});

test('compressVerdict：硬指标单项失败即拒，多项全列，无总分抵销', () => {
  assert.deepEqual(verdictOf(base()), { ok: true, decision: 'accepted', reasons: [], gatePassed: true });
  assert.deepEqual(verdictOf(withScores({ evidenceTraceability: 0.9 })), { ok: true, decision: 'rejected', reasons: ['evidence-traceability'], gatePassed: false });
  assert.deepEqual(verdictOf(withScores({ unsupportedAssertions: 1 })), { ok: true, decision: 'rejected', reasons: ['unsupported-assertions'], gatePassed: false });
  assert.deepEqual(verdictOf(withScores({ counterEvidenceRetention: 0.94 })), { ok: true, decision: 'rejected', reasons: ['counter-evidence-retention'], gatePassed: false });
  assert.deepEqual(verdictOf(withScores({ evidenceTraceability: 0.5, unsupportedAssertions: 2, counterEvidenceRetention: 0.9 })),
    { ok: true, decision: 'rejected', reasons: ['evidence-traceability', 'unsupported-assertions', 'counter-evidence-retention'], gatePassed: false });
  const offset = withScores({ evidenceTraceability: 0.9 }, { total: 1, score: 1, autoReview: { score: 1 }, humanReview: { score: 1, reject: false } });
  assert.deepEqual(verdictOf(offset), { ok: true, decision: 'rejected', reasons: ['evidence-traceability'], gatePassed: false });
});

test('compressVerdict：人工复核优先于分歧，分歧 > 0.10 未复核不替换', () => {
  const cases = [
    [{ autoReview: { score: 0.9, humanReviewRequired: true }, humanReview: null }, 'pending-human', ['human-review-required'], false],
    [{ autoReview: { score: 0.9 }, humanReview: { score: 0.7, reject: false } }, 'accepted', [], true],
    [{ autoReview: { score: 0.9 }, humanReview: { score: 0.7 } }, 'pending-human', ['model-disagreement'], false],
    [{ autoReview: { score: 0.9 }, humanReview: { score: 0.85, reject: false } }, 'accepted', [], true],
    [{ autoReview: { score: 0.9 }, humanReview: { score: 0.9, reject: true } }, 'rejected', ['human-rejected'], false],
    [{ autoReview: { score: 0.9 }, humanReview: { score: 0.7, reject: true } }, 'rejected', ['human-rejected'], false],
    [{ autoReview: { score: 0.9 }, humanReview: { score: 0.85 } }, 'accepted', [], true],
    [{ autoReview: { score: 0.9 }, humanReview: { score: 0.8 } }, 'accepted', [], true],
    [{ autoReview: { score: 0.9 }, humanReview: { score: 0.79 } }, 'pending-human', ['model-disagreement'], false],
    [{ autoReview: { score: 0.8 }, humanReview: { score: 0.7, reject: false } }, 'accepted', [], true],
    [{ autoReview: { score: 0.4 }, humanReview: { score: 0.3, reject: false } }, 'accepted', [], true],
    [{ autoReview: { score: 0.9 }, humanReview: { score: 0.79, reject: false } }, 'accepted', [], true],
    [{ autoReview: { score: 0.9 }, humanReview: { score: 0.89 } }, 'accepted', [], true],
    [{ autoReview: null, humanReview: null }, 'accepted', [], true],
  ];
  for (const [patch, decision, reasons, gatePassed] of cases) assert.deepEqual(verdictOf({ ...base(), ...patch }), { ok: true, decision, reasons, gatePassed });
});

test('compressVerdict：坏 record 一律 bad-input', () => {
  for (const bad of [null, undefined, 1, 'x', [], {}, withScores({ evidenceTraceability: 1.5 })]) {
    assert.deepEqual(compressVerdict(bad), { ok: false, decision: 'rejected', reasons: ['bad-input'], gatePassed: false });
  }
  assert.deepEqual(compressVerdict(base()), { ok: true, decision: 'accepted', reasons: [], gatePassed: true });
});

test('永不抛：getter 抛错、撤销 Proxy、稀疏、深冻结、两次一致', () => {
  const { proxy, revoke } = Proxy.revocable({}, {});
  revoke();
  const throwingRefs = { get inputRefs() { throw new Error('boom'); } };
  const throwingScores = { ...base(), scores: { get evidenceTraceability() { throw new Error('boom'); } } };
  const throwingHistory = { get history() { throw new Error('boom'); }, active: null };
  const throwingVerdict = { get decision() { throw new Error('boom'); } };
  const calls = [
    () => makeCompressRecord(throwingRefs), () => makeCompressRecord(proxy), () => makeCompressRecord(throwingScores),
    () => compressVerdict(proxy), () => compressVerdict(throwingRefs), () => compressVerdict(throwingScores),
    () => applyCompress(proxy, {}, okVerdict), () => applyCompress(okState, proxy, okVerdict),
    () => applyCompress(okState, {}, proxy), () => applyCompress(okState, {}, throwingVerdict),
    () => applyCompress(throwingHistory, {}, okVerdict), () => rollbackProfile(proxy),
    () => rollbackProfile(throwingHistory), () => isCompressEvent(proxy), () => isCompressEvent(throwingRefs),
  ];
  for (const call of calls) assert.doesNotThrow(call);
  assert.deepEqual(makeCompressRecord(proxy), { ok: false, record: null, reason: 'bad-input' });
  assert.equal(makeCompressRecord(throwingScores).reason, 'bad-evidenceTraceability');
  assert.equal(compressVerdict(proxy).ok, false);
  assert.equal(compressVerdict(throwingRefs).ok, false);
  assert.equal(applyCompress(okState, {}, proxy).reason, 'bad-verdict');
  assert.equal(rollbackProfile(proxy).ok, false);
  assert.equal(isCompressEvent(proxy), false);
  const throwingAuto = { ...base(), autoReview: { get score() { throw new Error('boom'); } } };
  assert.equal(makeCompressRecord(throwingAuto).reason, 'bad-input');
  assert.equal(compressVerdict(throwingAuto).decision, 'rejected');

  const deepFreeze = (o) => {
    if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); }
    return o;
  };
  const frozenInput = deepFreeze(base());
  const m1 = makeCompressRecord(frozenInput);
  assert.equal(m1.ok, true);
  assert.deepEqual(m1, makeCompressRecord(frozenInput));
  const rec = deepFreeze(m1.record);
  assert.deepEqual(compressVerdict(rec), { ok: true, decision: 'accepted', reasons: [], gatePassed: true });
  const frozenState = deepFreeze({ active: { version: 'v1' }, history: [] });
  const frozenNext = deepFreeze({ version: 'v2' });
  const a1 = applyCompress(frozenState, frozenNext, okVerdict);
  assert.equal(a1.applied, true);
  assert.deepEqual(a1, applyCompress(frozenState, frozenNext, okVerdict));
  assert.equal(rollbackProfile(deepFreeze(a1.state)).rolledBack, true);
});

test('applyCompress：accepted 才替换并保留旧版；其余不覆盖、不改入参', () => {
  const state = { active: { version: 'v1', text: '旧' }, history: [] };
  const snap = JSON.stringify(state);
  const next = { version: 'v2', text: '新' };
  const r = applyCompress(state, next, { decision: 'accepted' });
  assert.equal(r.ok, true);
  assert.equal(r.applied, true);
  assert.equal(r.reason, null);
  assert.deepEqual(r.state.active, { version: 'v2', text: '新' });
  assert.notEqual(r.state.active, next);
  assert.deepEqual(r.state.history, [{ version: 'v1', text: '旧' }]);
  assert.equal(JSON.stringify(state), snap);
  assert.equal(JSON.stringify(next), JSON.stringify({ version: 'v2', text: '新' }));
  for (const decision of ['rejected', 'pending-human']) {
    const s2 = { active: { version: 'v1', text: '旧' }, history: [] };
    const before = JSON.stringify(s2);
    const r2 = applyCompress(s2, next, { decision });
    assert.equal(r2.ok, true);
    assert.equal(r2.applied, false);
    assert.equal(r2.reason, null);
    assert.deepEqual(r2.state.active, s2.active);
    assert.deepEqual(r2.state.history, s2.history);
    assert.notEqual(r2.state, s2);
    assert.equal(JSON.stringify(s2), before);
  }
  assert.equal(applyCompress(okState, next, okVerdict).state.history.length, 0);
  assert.equal(applyCompress(okState, next, { decision: 'accepted', gatePassed: false }).applied, true);
});

test('applyCompress：坏 state/next/verdict 原因', () => {
  for (const bad of [null, 1, 'x', [], { active: null }, { active: null, history: {} }, { history: [] }, { active: 'v1', history: [] }]) {
    assert.deepEqual(applyCompress(bad, {}, okVerdict), { ok: false, state: null, applied: false, reason: 'bad-input' });
  }
  for (const bad of [null, 1, 'x', [], new Map()]) assert.deepEqual(applyCompress(okState, bad, okVerdict), { ok: false, state: null, applied: false, reason: 'bad-input' });
  for (const bad of [null, 1, [], {}, { decision: 'maybe' }, { decision: 'ACCEPTED' }]) assert.deepEqual(applyCompress(okState, {}, bad), { ok: false, state: null, applied: false, reason: 'bad-verdict' });
});

test('rollbackProfile：回滚上一有效版 / no-history / 坏输入', () => {
  const state = { active: { version: 'v1', text: '旧' }, history: [] };
  const after = applyCompress(state, { version: 'v2', text: '新' }, okVerdict).state;
  const snap = JSON.stringify(after);
  const r = rollbackProfile(after);
  assert.equal(r.ok, true);
  assert.equal(r.rolledBack, true);
  assert.equal(r.reason, null);
  assert.deepEqual(r.state.active, { version: 'v1', text: '旧' });
  assert.deepEqual(r.state.history, []);
  assert.equal(JSON.stringify(after), snap);
  const again = rollbackProfile(r.state);
  assert.equal(again.ok, true);
  assert.equal(again.rolledBack, false);
  assert.equal(again.reason, 'no-history');
  assert.deepEqual(again.state, { active: { version: 'v1', text: '旧' }, history: [] });
  const two = applyCompress(after, { version: 'v3' }, okVerdict).state;
  const b1 = rollbackProfile(two);
  assert.equal(b1.state.active.version, 'v2');
  assert.equal(b1.state.history.length, 1);
  for (const bad of [null, 1, [], {}, { active: null }, { active: null, history: {} }]) {
    assert.deepEqual(rollbackProfile(bad), { ok: false, state: null, rolledBack: false, reason: 'bad-input' });
  }
});

test('isCompressEvent：只认 cache-compress，与 growth 分开', () => {
  assert.equal(isCompressEvent({ kind: 'cache-compress' }), true);
  assert.equal(isCompressEvent(makeCompressRecord(base()).record), true);
  assert.equal(isCompressEvent({ kind: 'growth' }), false);
  assert.equal(isCompressEvent({ kind: 'growth', compress: true }), false);
  for (const bad of [null, undefined, 1, 'cache-compress', [], new Date(), () => {}]) assert.equal(isCompressEvent(bad), false);
});
