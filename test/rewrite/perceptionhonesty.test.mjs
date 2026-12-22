import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EVIDENCE_LEVELS, EVIDENCE_LABELS, HONEST_PREFIXES, LOW_CONFIDENCE_MAX, LOOKED_TIERS, UNOPENED_HINT, FAILURE_CODES,
  classifyEvidence, evidenceGate, replyFrame, lookedStatus, makePerceptionResult, tombstoneDerived,
} from '../../src/perceptionhonesty.js';
import { FIDELITIES } from '../../src/materialunit.js';
import { FAILURE_CODES as IB_FAILURE_CODES } from '../../src/injectbudget.js';

function deepFreeze(v) {
  if (v !== null && typeof v === 'object') {
    for (const k of Object.keys(v)) deepFreeze(v[k]);
    Object.freeze(v);
  }
  return v;
}
function revoked(target = {}) { const r = Proxy.revocable(target, {}); r.revoke(); return r.proxy; }
const protoThrow = new Proxy({}, { getPrototypeOf() { throw new Error('boom'); } });
const getThrow = (target = {}) => new Proxy(target, { get() { throw new Error('boom'); } });
const getterThrow = (key) => Object.defineProperty({}, key, { enumerable: true, get() { throw new Error('boom'); } });
const sparse = () => { const a = []; a.length = 3; return a; };
const noScore = (obj) => !Object.keys(obj).some((k) => /score/i.test(k));

test('常量冻结且取值固定', () => {
  assert.deepEqual([...EVIDENCE_LEVELS], ['in-material', 'recognized', 'inferred']);
  assert.deepEqual(EVIDENCE_LABELS, { 'in-material': '素材中可见/可听', recognized: '系统识别到', inferred: '根据内容推测' });
  assert.deepEqual(HONEST_PREFIXES, {
    'in-material': '素材中可见/可听：',
    recognized: '系统识别到（非亲眼）：',
    inferred: '根据内容推测：',
  });
  assert.equal(LOW_CONFIDENCE_MAX, 0.6);
  assert.deepEqual([...LOOKED_TIERS], ['none', 'partial', 'full']);
  assert.equal(UNOPENED_HINT, '别猜');
  assert.deepEqual([...FAILURE_CODES], ['unopenable', 'not-the-content', 'empty', 'unreadable']);
  assert.deepEqual([...FAILURE_CODES], [...IB_FAILURE_CODES]);
  for (const c of [EVIDENCE_LEVELS, EVIDENCE_LABELS, HONEST_PREFIXES, LOOKED_TIERS, FAILURE_CODES]) assert.ok(Object.isFrozen(c));
});

test('classifyEvidence：三级证据', () => {
  assert.deepEqual(classifyEvidence({ level: 'in-material' }), { ok: true, level: 'in-material', label: '素材中可见/可听', direct: true });
  assert.deepEqual(classifyEvidence({ level: 'recognized' }), { ok: true, level: 'recognized', label: '系统识别到', direct: false });
  assert.deepEqual(classifyEvidence({ level: 'inferred' }), { ok: true, level: 'inferred', label: '根据内容推测', direct: false });
  assert.deepEqual(classifyEvidence({ level: 'guess' }), { ok: false, level: null, label: null, direct: false });
  for (const bad of [null, undefined, 1, 'recognized', [], sparse(), {}, { source: 'recognized' }]) {
    assert.deepEqual(classifyEvidence(bad), { ok: false, level: null, label: null, direct: false });
  }
});

test('evidenceGate：无 ref 不进长期证据、低置信不当亲眼、in-material 不被置信拦', () => {
  assert.deepEqual(evidenceGate({ level: 'recognized', confidence: 0.9, hasMediaRef: true }), { allowed: true, reason: null });
  assert.deepEqual(evidenceGate({ level: 'recognized', confidence: 0.9, hasMediaRef: false }), { allowed: false, reason: 'no-media-ref' });
  assert.deepEqual(evidenceGate({ level: 'recognized', confidence: 0.4, hasMediaRef: true }), { allowed: false, reason: 'low-confidence' });
  assert.deepEqual(evidenceGate({ level: 'inferred', confidence: null, hasMediaRef: true }), { allowed: false, reason: 'low-confidence' });
  assert.deepEqual(evidenceGate({ level: 'in-material', confidence: 0.9, hasMediaRef: true }), { allowed: true, reason: null });
  assert.deepEqual(evidenceGate({ level: 'in-material', hasMediaRef: true }), { allowed: true, reason: null });
  assert.deepEqual(evidenceGate({ level: 'in-material', confidence: 0.1, hasMediaRef: true }), { allowed: true, reason: null });
  assert.deepEqual(evidenceGate({ level: 'in-material', hasMediaRef: false }), { allowed: false, reason: 'no-media-ref' });
  assert.deepEqual(evidenceGate({ level: 'in-material' }), { allowed: false, reason: 'no-media-ref' });
  assert.deepEqual(evidenceGate({ level: 'recognized', confidence: 0.6, hasMediaRef: true }), { allowed: true, reason: null });
  assert.deepEqual(evidenceGate({ level: 'recognized', confidence: 1, hasMediaRef: true }), { allowed: true, reason: null });
  assert.deepEqual(evidenceGate({ level: 'recognized', confidence: 1.5, hasMediaRef: true }), { allowed: false, reason: 'low-confidence' });
  assert.deepEqual(evidenceGate({ level: 'inferred', confidence: -0.1, hasMediaRef: true }), { allowed: false, reason: 'low-confidence' });
  assert.deepEqual(evidenceGate({ level: 'recognized', confidence: Number.NaN, hasMediaRef: true }), { allowed: false, reason: 'low-confidence' });
  assert.deepEqual(evidenceGate({ level: 'recognized', confidence: 0.9, hasMediaRef: 'yes' }), { allowed: false, reason: 'no-media-ref' });
  assert.deepEqual(evidenceGate({ level: 'guess', confidence: 1, hasMediaRef: true }), { allowed: false, reason: 'bad-input' });
  for (const bad of [null, undefined, 1, 'x', [], sparse(), {}]) {
    assert.deepEqual(evidenceGate(bad), { allowed: false, reason: 'bad-input' });
  }
});

test('replyFrame：只有 in-material 用直接措辞；非素材级低置信加标记', () => {
  assert.deepEqual(replyFrame({ level: 'in-material', confidence: 0.2 }), { ok: true, level: 'in-material', label: '素材中可见/可听', prefix: '素材中可见/可听：' });
  assert.deepEqual(replyFrame({ level: 'recognized', confidence: 0.9 }), { ok: true, level: 'recognized', label: '系统识别到', prefix: '系统识别到（非亲眼）：' });
  assert.deepEqual(replyFrame({ level: 'inferred', confidence: 0.3 }), {
    ok: true, level: 'inferred', label: '根据内容推测', prefix: '（识别置信低，仅作参考）根据内容推测：',
  });
  assert.equal(replyFrame({ level: 'recognized', confidence: 0.3 }).prefix, '（识别置信低，仅作参考）系统识别到（非亲眼）：');
  assert.equal(replyFrame({ level: 'recognized', confidence: 0.6 }).prefix, '系统识别到（非亲眼）：');
  assert.equal(replyFrame({ level: 'recognized' }).prefix, '（识别置信低，仅作参考）系统识别到（非亲眼）：');
  assert.equal(replyFrame({ level: 'inferred', confidence: Number.NaN }).prefix, '（识别置信低，仅作参考）根据内容推测：');
  assert.equal(replyFrame({ level: 'recognized', confidence: 1.5 }).prefix, '（识别置信低，仅作参考）系统识别到（非亲眼）：');
  assert.equal(replyFrame({ level: 'recognized', confidence: 1 }).prefix, '系统识别到（非亲眼）：');
  assert.deepEqual(replyFrame({ level: 'guess' }), { ok: false, level: null, label: null, prefix: null });
  for (const bad of [null, undefined, [], sparse(), {}]) {
    assert.deepEqual(replyFrame(bad), { ok: false, level: null, label: null, prefix: null });
  }
});

test('lookedStatus：看过分档与失败记账', () => {
  assert.deepEqual(lookedStatus({ opened: false }), { looked: false, tier: 'none', failure: 'unopenable', replyHint: '别猜' });
  assert.deepEqual(lookedStatus({ opened: false, failure: 'empty', sharedCardOnly: true }), { looked: false, tier: 'none', failure: 'empty', replyHint: '别猜' });
  assert.deepEqual(lookedStatus({ opened: false, failure: 'not-the-content' }), { looked: false, tier: 'none', failure: 'not-the-content', replyHint: '别猜' });
  assert.deepEqual(lookedStatus({ opened: false, failure: 'boom' }), { looked: false, tier: 'none', failure: 'unopenable', replyHint: '别猜' });
  assert.deepEqual(lookedStatus({ sharedCardOnly: true }), { looked: false, tier: 'none', failure: 'unopenable', replyHint: '别猜' });
  assert.deepEqual(lookedStatus({ opened: true }), { looked: true, tier: 'full', failure: null, replyHint: null });
  assert.deepEqual(lookedStatus({ opened: true, truncated: false }), { looked: true, tier: 'full', failure: null, replyHint: null });
  assert.deepEqual(lookedStatus({ opened: true, truncated: true }), { looked: true, tier: 'partial', failure: null, replyHint: null });
  assert.deepEqual(lookedStatus({ opened: true, sharedCardOnly: true }), { looked: false, tier: 'none', failure: 'unopenable', replyHint: '别猜' });
  assert.deepEqual(lookedStatus({ opened: true, sharedCardOnly: true, failure: 'empty' }), { looked: false, tier: 'none', failure: 'empty', replyHint: '别猜' });
  assert.deepEqual(lookedStatus({ opened: true, sharedCardOnly: false }), { looked: true, tier: 'full', failure: null, replyHint: null });
  assert.deepEqual(lookedStatus({ opened: true, truncated: true, sharedCardOnly: false }), { looked: true, tier: 'partial', failure: null, replyHint: null });
  for (const bad of [null, undefined, 1, 'opened', [], sparse()]) {
    assert.deepEqual(lookedStatus(bad), { looked: false, tier: 'none', failure: 'unreadable', replyHint: '别猜' });
  }
  assert.deepEqual(lookedStatus({}), { looked: false, tier: 'none', failure: 'unopenable', replyHint: '别猜' });
});

test('makePerceptionResult：补丁 14 记录字段齐', () => {
  const input = { mediaRef: 'img:1', processor: 'ocr', version: 'v1', range: { start: 0, end: 10 }, result: '一只猫', confidence: 0.9, fidelity: 'transcript' };
  const out = makePerceptionResult(input);
  assert.equal(out.ok, true);
  assert.deepEqual(out.record, {
    kind: 'perception-result', mediaRef: 'img:1', processor: 'ocr', version: 'v1', range: { start: 0, end: 10 }, result: '一只猫',
    confidence: 0.9, occluded: false, failed: false, fidelity: 'transcript', mediaDeleted: false,
  });
  assert.notEqual(out.record, input);
  assert.notEqual(out.record.range, input.range);
  assert.equal(out.record.fidelity, 'transcript');
  assert.equal(noScore(out.record), true);
  const full = makePerceptionResult({ ...input, range: undefined, confidence: null, occluded: true, failed: true, mediaDeleted: true, fidelity: 'inference' });
  assert.equal(full.ok, true);
  assert.equal(full.record.range, null);
  assert.equal(full.record.confidence, null);
  assert.equal(full.record.occluded, true);
  assert.equal(full.record.failed, true);
  assert.equal(full.record.mediaDeleted, true);
  assert.equal(full.record.fidelity, 'inference');
  const badFlags = makePerceptionResult({ ...input, occluded: 'yes', failed: 1, mediaDeleted: 0 });
  assert.equal(badFlags.record.occluded, false);
  assert.equal(badFlags.record.failed, false);
  assert.equal(badFlags.record.mediaDeleted, false);
  for (const f of FIDELITIES) assert.equal(makePerceptionResult({ ...input, fidelity: f }).ok, true);

  assert.deepEqual(makePerceptionResult({ ...input, confidence: 1.5 }), { ok: false, reason: 'bad-confidence' });
  assert.deepEqual(makePerceptionResult({ ...input, confidence: -0.1 }), { ok: false, reason: 'bad-confidence' });
  assert.deepEqual(makePerceptionResult({ ...input, confidence: Number.NaN }), { ok: false, reason: 'bad-confidence' });
  assert.deepEqual(makePerceptionResult({ ...input, confidence: '0.9' }), { ok: false, reason: 'bad-confidence' });
  assert.deepEqual(makePerceptionResult({ ...input, mediaRef: '' }), { ok: false, reason: 'no-media-ref' });
  const noRef = { ...input }; delete noRef.mediaRef;
  assert.deepEqual(makePerceptionResult(noRef), { ok: false, reason: 'no-media-ref' });
  assert.deepEqual(makePerceptionResult({ ...input, processor: undefined }), { ok: false, reason: 'bad-processor' });
  assert.deepEqual(makePerceptionResult({ ...input, version: '' }), { ok: false, reason: 'bad-version' });
  assert.deepEqual(makePerceptionResult({ ...input, result: '' }), { ok: false, reason: 'bad-result' });
  assert.deepEqual(makePerceptionResult({ ...input, result: undefined }), { ok: false, reason: 'bad-result' });
  assert.deepEqual(makePerceptionResult({ ...input, fidelity: 'guess' }), { ok: false, reason: 'bad-fidelity' });
  for (const range of [{ start: 0 }, { start: -1, end: 10 }, { start: 5, end: 5 }, { start: 0, end: Number.POSITIVE_INFINITY }, { start: '0', end: 10 }, [0, 10], 'x', 1]) {
    assert.deepEqual(makePerceptionResult({ ...input, range }), { ok: false, reason: 'bad-range' });
  }
  for (const bad of [null, undefined, 1, 'x', [], sparse(), {}]) {
    assert.equal(makePerceptionResult(bad).ok, false);
  }
  assert.deepEqual(makePerceptionResult(null), { ok: false, reason: 'bad-input' });
});

test('tombstoneDerived：保留来源类型与 mediaDeleted，不改原记录', () => {
  const base = { kind: 'perception-result', mediaRef: 'img:1', processor: 'ocr', version: 'v1', range: { start: 0, end: 5 }, result: '一只猫', confidence: 0.9, occluded: false, failed: false, fidelity: 'summary', mediaDeleted: false };
  const frozen = deepFreeze({ ...base });
  const out = tombstoneDerived(frozen);
  assert.notEqual(out, frozen);
  assert.deepEqual(out, { ...base, mediaDeleted: true });
  assert.equal(out.fidelity, 'summary');
  assert.equal(out.mediaRef, 'img:1');
  assert.equal(frozen.mediaDeleted, false);
  const old = makePerceptionResult({ ...base, fidelity: 'inference' }).record;
  const tomb = tombstoneDerived(old);
  assert.equal(tomb.mediaDeleted, true);
  assert.equal(old.mediaDeleted, false);
  assert.equal(tomb.fidelity, 'inference');
  for (const bad of [null, undefined, 1, 'x', [], sparse(), {}, { mediaRef: 'img:1' }, { mediaRef: '', fidelity: 'summary' }, { mediaRef: 'img:1', fidelity: 'guess' }]) {
    assert.equal(tombstoneDerived(bad), null);
  }
});

test('永不抛：getter 抛错 / 撤销 Proxy / 原型抛错 走失败值', () => {
  assert.deepEqual(classifyEvidence(getterThrow('level')), { ok: false, level: null, label: null, direct: false });
  assert.deepEqual(evidenceGate(getterThrow('level')), { allowed: false, reason: 'bad-input' });
  assert.deepEqual(evidenceGate(Object.defineProperty({ level: 'recognized', confidence: 0.9 }, 'hasMediaRef', { get() { throw new Error('boom'); } })), { allowed: false, reason: 'bad-input' });
  assert.deepEqual(evidenceGate(Object.defineProperty({ level: 'in-material' }, 'hasMediaRef', { get() { throw new Error('boom'); } })), { allowed: false, reason: 'bad-input' });
  assert.deepEqual(replyFrame(getterThrow('level')), { ok: false, level: null, label: null, prefix: null });
  assert.deepEqual(replyFrame(Object.defineProperty({ level: 'recognized', confidence: 0.9 }, 'confidence', { get() { throw new Error('boom'); } })), { ok: false, level: null, label: null, prefix: null });
  assert.deepEqual(lookedStatus(getterThrow('opened')), { looked: false, tier: 'none', failure: 'unreadable', replyHint: '别猜' });
  assert.deepEqual(lookedStatus(getterThrow('failure')), { looked: false, tier: 'none', failure: 'unreadable', replyHint: '别猜' });
  assert.deepEqual(makePerceptionResult(getterThrow('mediaRef')), { ok: false, reason: 'bad-input' });
  assert.deepEqual(makePerceptionResult({ mediaRef: 'img:1', get processor() { throw new Error('boom'); } }), { ok: false, reason: 'bad-input' });
  assert.equal(tombstoneDerived(getterThrow('mediaRef')), null);
  for (const fn of [classifyEvidence, evidenceGate, replyFrame, lookedStatus, makePerceptionResult, tombstoneDerived]) {
    assert.doesNotThrow(() => fn(revoked({})));
    assert.doesNotThrow(() => fn(protoThrow));
    assert.doesNotThrow(() => fn(getThrow({})));
  }
  assert.equal(classifyEvidence(revoked({})).ok, false);
  assert.deepEqual(evidenceGate(revoked({})), { allowed: false, reason: 'bad-input' });
  assert.equal(replyFrame(revoked({})).ok, false);
  assert.deepEqual(lookedStatus(revoked({})), { looked: false, tier: 'none', failure: 'unreadable', replyHint: '别猜' });
  assert.equal(makePerceptionResult(revoked({})).ok, false);
  assert.equal(tombstoneDerived(revoked({})), null);
});

test('深冻结不抛、不改入参、两次一致、无 score', () => {
  const obj = deepFreeze({ level: 'recognized', confidence: 0.9, hasMediaRef: true });
  assert.deepEqual(evidenceGate(obj), { allowed: true, reason: null });
  assert.deepEqual(evidenceGate(obj), evidenceGate(obj));
  const r = deepFreeze({ mediaRef: 'img:1', processor: 'asr', version: 'v2', range: { start: 1, end: 2 }, result: '一句话', confidence: 0.5, fidelity: 'transcript', occluded: true });
  const a = makePerceptionResult(r);
  const b = makePerceptionResult(r);
  assert.deepEqual(a, b);
  assert.equal(a.ok, true);
  assert.deepEqual(Object.keys(r).sort(), ['confidence', 'fidelity', 'mediaRef', 'occluded', 'processor', 'range', 'result', 'version']);
  const t1 = tombstoneDerived(r);
  const t2 = tombstoneDerived(r);
  assert.deepEqual(t1, t2);
  assert.equal(r.mediaDeleted, undefined);
  const ls = deepFreeze({ opened: true, truncated: true });
  assert.deepEqual(lookedStatus(ls), lookedStatus(ls));
  for (const out of [classifyEvidence(obj), evidenceGate(obj), replyFrame(obj), lookedStatus(ls), a.record, t1]) {
    assert.equal(noScore(out), true);
  }
  assert.deepEqual(Object.keys(r).filter((k) => /score/i.test(k)), []);
});
