import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SEGMENTATION_MODES, VOICEPRINT_STATES, VOICEPRINT_OWNER_MIN, VOICEPRINT_OTHER_MAX,
  VAD_COVERAGE_MIN, SNR_DB_MIN, MEAN_CONFIDENCE_MIN, UNSEPARABLE_REASONS, VOICEPRINT_POLICY,
  DEFAULT_HARD_CUT_SEC, segmentationPlan, qualitySignal, placeTimecode, voiceprintState,
  diarizationReport, makeAudioPerception,
} from '../../src/audioperceive.js';

function deepFreeze(v) { if (v !== null && typeof v === 'object') { for (const k of Object.keys(v)) deepFreeze(v[k]); Object.freeze(v); } return v; }
function revoked(target = {}) { const r = Proxy.revocable(target, {}); r.revoke(); return r.proxy; }
const getterThrow = (key, base = {}) => Object.defineProperty(base, key, { enumerable: true, get() { throw new Error('boom'); } });
const getThrow = (target = {}) => new Proxy(target, { get() { throw new Error('boom'); } });
const protoThrow = new Proxy({}, { getPrototypeOf() { throw new Error('boom'); } });
const full = (extra = {}) => ({
  mediaRef: 'a:1', description: '一段对话', durationSec: 30, asrVersion: 'asr-1',
  vadSegments: [{ start: 0, end: 30 }], vadCoverage: 0.9, snrDb: 15, meanConfidence: 0.85,
  clusters: [{ cluster: 'SPEAKER_00', score: 0.9 }],
  source_trust: 'owner', visibility: 'owner', perceivedAt: '2026-12-15T10:00:00Z', channel: 'qq', ...extra,
});
const BAD_DIAR = { ok: false, labels: null, inseparable: true, reasons: ['bad-input'] }, BAD_SEG = { ok: false, mode: 'none', segments: null };

test('常量：冻结值', () => {
  assert.deepEqual(SEGMENTATION_MODES, ['vad', 'energy-fallback', 'hard-cut', 'none']); assert.equal(Object.isFrozen(SEGMENTATION_MODES), true);
  assert.deepEqual(VOICEPRINT_STATES, ['owner', 'other', 'uncertain']); assert.equal(Object.isFrozen(VOICEPRINT_STATES), true);
  assert.deepEqual([VOICEPRINT_OWNER_MIN, VOICEPRINT_OTHER_MAX, VAD_COVERAGE_MIN, SNR_DB_MIN, MEAN_CONFIDENCE_MIN, DEFAULT_HARD_CUT_SEC], [0.85, 0.5, 0.5, 10, 0.6, 20]);
  assert.deepEqual(UNSEPARABLE_REASONS, ['overlap', 'singing', 'music']); assert.equal(Object.isFrozen(UNSEPARABLE_REASONS), true);
  assert.deepEqual(VOICEPRINT_POLICY, { persist: 'owner-only-encrypted', other: 'session-only', domainSeparated: true, singleFactor: false }); assert.equal(Object.isFrozen(VOICEPRINT_POLICY), true);
});

test('segmentationPlan：VAD 优先、能量兜底、硬切兜底、none', () => {
  assert.deepEqual(segmentationPlan({ vadSegments: [{ start: 0, end: 1 }], energySegments: [{ start: 2, end: 3 }] }), { ok: true, mode: 'vad', segments: [{ start: 0, end: 1 }] });
  assert.deepEqual(segmentationPlan({ energySegments: [{ start: 2, end: 3 }] }), { ok: true, mode: 'energy-fallback', segments: [{ start: 2, end: 3 }] });
  assert.equal(segmentationPlan({ vadSegments: [{ start: 2, end: 2 }], energySegments: [{ start: 2, end: 3 }] }).mode, 'energy-fallback');
  assert.deepEqual(segmentationPlan({ durationSec: 50 }), { ok: true, mode: 'hard-cut', segments: [{ start: 0, end: 20 }, { start: 20, end: 40 }, { start: 40, end: 50 }] });
  assert.equal(segmentationPlan({ durationSec: 50, hardCutSec: 10 }).segments.length, 5);
  assert.deepEqual(segmentationPlan({ durationSec: 50, hardCutSec: 10 }).segments.at(-1), { start: 40, end: 50 });
  assert.equal(segmentationPlan({ durationSec: 15, hardCutSec: 20 }).segments.length, 1);
  for (const d of [undefined, null, 0, -1, 'x', NaN, Infinity]) assert.deepEqual(segmentationPlan({ durationSec: d, hardCutSec: 10 }), { ok: true, mode: 'none', segments: [] });
  for (const bad of [null, undefined, 'x', 5, [], () => {}, new Date(), revoked(), getThrow(), protoThrow, getterThrow('durationSec', { durationSec: 1 }), getterThrow('vadSegments'), getterThrow('hardCutSec', { durationSec: 10 })]) {
    assert.doesNotThrow(() => segmentationPlan(bad)); assert.deepEqual(segmentationPlan(bad), BAD_SEG);
  }
  assert.deepEqual(segmentationPlan({ vadSegments: revoked([]) }), BAD_SEG);
});

test('segmentationPlan：段校验、跳过坏项、升序、新对象、不改入参', () => {
  const good = deepFreeze([{ start: 5, end: 6 }, { start: 1, end: 2 }, { start: 3, end: 4 }]);
  const r = segmentationPlan({ vadSegments: good });
  assert.deepEqual(r, { ok: true, mode: 'vad', segments: [{ start: 1, end: 2 }, { start: 3, end: 4 }, { start: 5, end: 6 }] });
  assert.notEqual(r.segments[0], good[1]); assert.deepEqual(good, [{ start: 5, end: 6 }, { start: 1, end: 2 }, { start: 3, end: 4 }]);
  const dirty = [{ start: 7, end: 8 }, null, 'x', [], { start: -1, end: 2 }, { start: 3, end: 3 }, { start: NaN, end: 4 },
    { start: 1, end: Infinity }, { start: '0', end: 1 }, { start: 1, end: 2 }, { get start() { throw new Error('boom'); }, end: 9 }, new Date()];
  assert.deepEqual(segmentationPlan({ vadSegments: dirty }).segments, [{ start: 1, end: 2 }, { start: 7, end: 8 }]);
  const sparse = new Array(4); sparse[1] = { start: 2, end: 3 }; sparse[3] = { start: 0, end: 1 };
  assert.deepEqual(segmentationPlan({ vadSegments: sparse }).segments, [{ start: 0, end: 1 }, { start: 2, end: 3 }]);
  assert.deepEqual(segmentationPlan({ vadSegments: dirty }), segmentationPlan({ vadSegments: dirty }));
});

test('qualitySignal：阈值、顺序、缺项/非有限、坏 input', () => {
  assert.deepEqual(qualitySignal({ vadCoverage: 0.9, snrDb: 20, meanConfidence: 0.9 }), { unclear: false, reasons: [] });
  assert.deepEqual(qualitySignal({ vadCoverage: 0.2, snrDb: 5, meanConfidence: 0.3 }), { unclear: true, reasons: ['low-vad-coverage', 'low-snr', 'low-confidence'] });
  assert.deepEqual(qualitySignal({}), { unclear: true, reasons: ['low-vad-coverage', 'low-snr', 'low-confidence'] });
  assert.deepEqual(qualitySignal({ vadCoverage: 0.5, snrDb: 10, meanConfidence: 0.6 }), { unclear: false, reasons: [] });
  assert.deepEqual(qualitySignal({ vadCoverage: 0.49, snrDb: 10, meanConfidence: 0.6 }).reasons, ['low-vad-coverage']);
  assert.deepEqual(qualitySignal({ vadCoverage: 0.5, snrDb: 9.99, meanConfidence: 0.6 }).reasons, ['low-snr']);
  assert.deepEqual(qualitySignal({ vadCoverage: 0.5, snrDb: 10, meanConfidence: 0.59 }).reasons, ['low-confidence']);
  for (const x of [NaN, Infinity, -Infinity, '0.9', null]) assert.deepEqual(qualitySignal({ vadCoverage: x, snrDb: 10, meanConfidence: 0.6 }).reasons, ['low-vad-coverage']);
  assert.notEqual(qualitySignal({ vadCoverage: 0.9, snrDb: 20, meanConfidence: 0.9 }).reasons, qualitySignal({ vadCoverage: 0.9, snrDb: 20, meanConfidence: 0.9 }).reasons);
  for (const bad of [null, undefined, 'x', 5, [], () => {}, new Date(), revoked(), getThrow(), protoThrow, getterThrow('snrDb')]) {
    assert.doesNotThrow(() => qualitySignal(bad)); assert.deepEqual(qualitySignal(bad), { unclear: true, reasons: ['bad-input'] });
  }
});

test('placeTimecode：最大重叠、并列取先出现、无重叠/无有效格', () => {
  const cells = [{ cell: 1, from: 0, to: 10 }, { cell: 2, from: 10, to: 20 }];
  assert.deepEqual(placeTimecode({ start: 8, end: 12 }, cells), { ok: true, cell: 1, overlap: 2, range: { from: 8, to: 12 } });
  assert.deepEqual(placeTimecode({ start: 9, end: 15 }, cells), { ok: true, cell: 2, overlap: 5, range: { from: 9, to: 15 } });
  assert.deepEqual(placeTimecode({ start: 21, end: 25 }, cells), { ok: true, cell: null, overlap: 0, range: { from: 21, to: 25 } });
  assert.deepEqual(placeTimecode({ start: 0, end: 10 }, [{ cell: 9, from: 0, to: 5 }, { cell: 3, from: 5, to: 10 }]), { ok: true, cell: 9, overlap: 5, range: { from: 0, to: 10 } });
  assert.deepEqual(placeTimecode({ start: 0, end: 10 }, []), { ok: true, cell: null, overlap: 0, range: { from: 0, to: 10 } });
  assert.equal(placeTimecode({ start: 0, end: 1 }, [{ cell: 7, from: -5, to: 2 }]).cell, 7);
  const dirty = [null, 'x', [], { cell: NaN, from: 0, to: 1 }, { cell: Infinity, from: 0, to: 1 }, { cell: '1', from: 0, to: 1 }, { cell: 1, from: 0, to: 0 }, { cell: 2, from: 0, to: Infinity }, { cell: 2, from: 0, to: 5 }, { get to() { throw new Error('boom'); }, cell: 3, from: 0 }];
  assert.deepEqual(placeTimecode({ start: 0, end: 5 }, dirty), { ok: true, cell: 2, overlap: 5, range: { from: 0, to: 5 } });
  const sparse = new Array(3); sparse[1] = { cell: 4, from: 0, to: 5 }; assert.equal(placeTimecode({ start: 0, end: 5 }, sparse).cell, 4);
});

test('placeTimecode：坏 segment/cells、读抛/Proxy 不抛、深冻结不改、两次一致', () => {
  const fail = { ok: false, cell: null, overlap: null, range: null };
  for (const seg of [null, undefined, 'x', 5, [], {}, { start: 0, end: 0 }, { start: 2, end: 1 }, { start: -1, end: 2 }, { start: 0, end: Infinity }, getterThrow('start'), revoked(), protoThrow]) {
    assert.deepEqual(placeTimecode(seg, [{ cell: 1, from: 0, to: 5 }]), fail);
  }
  for (const cells of [null, undefined, 'x', 5, {}, new Date(), revoked([]), getThrow([]), new Proxy([], { get() { throw new Error('boom'); } })]) {
    assert.doesNotThrow(() => placeTimecode({ start: 0, end: 1 }, cells)); assert.deepEqual(placeTimecode({ start: 0, end: 1 }, cells), fail);
  }
  const seg = deepFreeze({ start: 8, end: 12 }), cells = deepFreeze([{ cell: 1, from: 0, to: 10 }, { cell: 2, from: 11, to: 20 }]);
  const a = placeTimecode(seg, cells); const b = placeTimecode(seg, cells);
  assert.deepEqual(a, { ok: true, cell: 1, overlap: 2, range: { from: 8, to: 12 } });
  assert.deepEqual(a, b); assert.notEqual(a, b); assert.notEqual(a.range, b.range);
  assert.deepEqual(seg, { start: 8, end: 12 }); assert.deepEqual(cells, [{ cell: 1, from: 0, to: 10 }, { cell: 2, from: 11, to: 20 }]);
});

test('voiceprintState：保守三态阈值、score 透出、忽略 owner、坏输入 fail-closed', () => {
  assert.deepEqual(voiceprintState({ score: 0.9 }), { state: 'owner', score: 0.9, singleFactor: false });
  assert.deepEqual(voiceprintState({ score: 0.85 }), { state: 'owner', score: 0.85, singleFactor: false });
  assert.deepEqual(voiceprintState({ score: 0.5 }), { state: 'other', score: 0.5, singleFactor: false });
  assert.deepEqual(voiceprintState({ score: 0.3 }), { state: 'other', score: 0.3, singleFactor: false });
  assert.deepEqual(voiceprintState({ score: 0.6 }), { state: 'uncertain', score: 0.6, singleFactor: false });
  assert.deepEqual(voiceprintState({ score: 0.51 }), { state: 'uncertain', score: 0.51, singleFactor: false });
  assert.deepEqual(voiceprintState({ score: 0.8499 }), { state: 'uncertain', score: 0.8499, singleFactor: false });
  assert.deepEqual(voiceprintState({ score: 0.9, owner: false }), { state: 'owner', score: 0.9, singleFactor: false });
  for (const bad of [null, undefined, 'x', 5, [], () => {}, new Date(), revoked(), getThrow(), protoThrow, getterThrow('score')]) {
    assert.doesNotThrow(() => voiceprintState(bad)); assert.deepEqual(voiceprintState(bad), { state: 'uncertain', score: null, singleFactor: false });
  }
  for (const score of [undefined, null, '0.9', NaN, Infinity, -Infinity]) assert.deepEqual(voiceprintState({ score }), { state: 'uncertain', score: null, singleFactor: false });
});

test('diarizationReport：三态标注、匿名、inseparable 三原因、无 clusters、坏项跳过', () => {
  const r = diarizationReport({ clusters: [{ cluster: 'SPEAKER_00', score: 0.9 }, { cluster: 'SPEAKER_01', score: 0.6 }], overlap: true });
  assert.deepEqual(r, { ok: true, labels: [{ cluster: 'SPEAKER_00', state: 'owner', anonymous: false }, { cluster: 'SPEAKER_01', state: 'uncertain', anonymous: true }], inseparable: true, reasons: ['overlap'] });
  assert.equal('score' in r.labels[0], false);
  assert.deepEqual(diarizationReport({ singing: true, music: true }), { ok: true, labels: [], inseparable: true, reasons: ['singing', 'music'] });
  assert.deepEqual(diarizationReport({ clusters: [], overlap: true, singing: true, music: true }).reasons, ['overlap', 'singing', 'music']);
  assert.deepEqual(diarizationReport({ clusters: [] }), { ok: true, labels: [], inseparable: false, reasons: [] });
  assert.deepEqual(diarizationReport({}), { ok: true, labels: [], inseparable: false, reasons: [] });
  assert.deepEqual(diarizationReport({ overlap: 'true', singing: 1, music: null }), { ok: true, labels: [], inseparable: false, reasons: [] });
  const dirty = [null, 'x', [], { cluster: '' }, { cluster: '  ' }, { cluster: 5 }, { cluster: 'S_OTHER', score: 0.3 }, { cluster: 'S_NA', score: NaN }, { cluster: 'S_UP', score: 0.9 }, { get score() { throw new Error('boom'); }, cluster: 'S_X' }];
  assert.deepEqual(diarizationReport({ clusters: dirty }).labels, [{ cluster: 'S_OTHER', state: 'other', anonymous: false },
    { cluster: 'S_NA', state: 'uncertain', anonymous: true }, { cluster: 'S_UP', state: 'owner', anonymous: false }]);
  const sparse = new Array(3); sparse[1] = { cluster: 'S1', score: 0.9 };
  assert.equal(diarizationReport({ clusters: sparse }).labels.length, 1);
  for (const v of [null, 'x', 5, [], revoked(), getThrow(), protoThrow, getterThrow('clusters'), { clusters: 'x' }, { clusters: null }, { clusters: 5 }, { clusters: {} }, { clusters: revoked([]) }]) {
    assert.doesNotThrow(() => diarizationReport(v)); assert.deepEqual(diarizationReport(v), BAD_DIAR);
  }
  const inp = deepFreeze({ clusters: [{ cluster: 'A', score: 0.9 }], overlap: true });
  assert.deepEqual(diarizationReport(inp), diarizationReport(inp));
  assert.deepEqual(inp, { clusters: [{ cluster: 'A', score: 0.9 }], overlap: true });
});

test('makeAudioPerception：完整记录 + 音频素材 + 无 score', () => {
  const input = full();
  const r = makeAudioPerception(input);
  assert.equal(r.ok, true);
  assert.deepEqual(Object.keys(r).sort(), ['material', 'ok', 'record']);
  assert.deepEqual(Object.keys(r.record).sort(), ['asrVersion', 'durationSec', 'inseparable', 'meanConfidence', 'mediaRef', 'range', 'segmentation', 'snrDb', 'speakerLabels', 'speechToText', 'unclear', 'unclearReasons', 'unseparableReasons', 'vadCoverage']);
  assert.deepEqual(r.record, { mediaRef: 'a:1', durationSec: 30, range: { from: 0, to: 30 }, asrVersion: 'asr-1',
    vadCoverage: 0.9, snrDb: 15, meanConfidence: 0.85, unclear: false, unclearReasons: [],
    segmentation: 'vad', speakerLabels: [{ cluster: 'SPEAKER_00', state: 'owner', anonymous: false }],
    inseparable: false, unseparableReasons: [], speechToText: 'host' });
  assert.equal(r.material.kind, 'audio'); assert.equal(r.material.fidelity, 'transcript'); assert.equal(r.material.body, '一段对话'); assert.equal(r.material.mediaRef, 'a:1');
  assert.equal(r.material.source_trust, 'owner'); assert.equal(r.material.visibility, 'owner');
  assert.equal(r.material.channel, 'qq'); assert.equal(r.material.perceivedAt, '2026-12-15T10:00:00Z'); assert.equal(r.material.perceivedAs, 'direct');
  assert.equal('score' in r.record, false); assert.equal('score' in r.material, false); assert.equal('score' in r, false);
  assert.equal(JSON.stringify(r).includes('"score"'), false);
});

test('makeAudioPerception：断句/质量/分离字段联动、fidelity 透传/默认', () => {
  const hard = makeAudioPerception(full({ vadSegments: undefined, durationSec: 45, asrVersion: 'asr-2', vadCoverage: NaN, snrDb: Infinity, meanConfidence: 'x' }));
  assert.equal(hard.ok, true); assert.equal(hard.record.segmentation, 'hard-cut');
  assert.equal(hard.record.vadCoverage, null); assert.equal(hard.record.snrDb, null); assert.equal(hard.record.meanConfidence, null);
  assert.equal(hard.record.unclear, true); assert.deepEqual(hard.record.unclearReasons, ['low-vad-coverage', 'low-snr', 'low-confidence']);
  const energy = makeAudioPerception(full({ vadSegments: undefined, energySegments: [{ start: 0, end: 5 }] }));
  assert.equal(energy.record.segmentation, 'energy-fallback');
  const none = makeAudioPerception(full({ vadSegments: undefined, durationSec: 0 }));
  assert.equal(none.ok, true); assert.equal(none.record.segmentation, 'none'); assert.deepEqual(none.record.range, { from: 0, to: 0 });
  const ins = makeAudioPerception(full({ clusters: [], overlap: true, singing: true }));
  assert.equal(ins.record.inseparable, true); assert.deepEqual(ins.record.unseparableReasons, ['overlap', 'singing']);
  const noc = makeAudioPerception(full({ clusters: undefined, singing: true }));
  assert.equal(noc.ok, true); assert.deepEqual(noc.record.speakerLabels, []); assert.equal(noc.record.inseparable, true);
  const f = makeAudioPerception(full({ fidelity: 'original', perceivedAs: 'user_injected' }));
  assert.equal(f.material.fidelity, 'original'); assert.equal(f.material.perceivedAs, 'user_injected');
  assert.equal(makeAudioPerception(full({ fidelity: null })).material.fidelity, 'transcript');
});

test('makeAudioPerception：reason 与校验顺序、坏输入/读抛不抛', () => {
  for (const v of [null, undefined, 'x', 5, [], () => {}, new Date(), revoked(), getThrow(), protoThrow]) {
    assert.doesNotThrow(() => makeAudioPerception(v)); assert.deepEqual(makeAudioPerception(v), { ok: false, reason: 'bad-input' });
  }
  for (const m of ['', '  ', 7, undefined]) assert.deepEqual(makeAudioPerception(full({ mediaRef: m })), { ok: false, reason: 'no-media' });
  for (const d of ['', '  ', 7, undefined]) assert.deepEqual(makeAudioPerception(full({ description: d })), { ok: false, reason: 'no-standin' });
  for (const v of [-1, 'x', NaN, Infinity, null, undefined]) assert.deepEqual(makeAudioPerception(full({ durationSec: v })), { ok: false, reason: 'bad-duration' });
  for (const v of ['', '  ', 7, undefined]) assert.deepEqual(makeAudioPerception(full({ asrVersion: v })), { ok: false, reason: 'bad-asr-version' });
  for (const v of ['x', null, {}]) assert.deepEqual(makeAudioPerception(full({ clusters: v })), { ok: false, reason: 'bad-clusters' });
  assert.deepEqual(makeAudioPerception(full({ source_trust: 'evil' })), { ok: false, reason: 'bad-trust' });
  assert.deepEqual(makeAudioPerception(full({ visibility: 'nope' })), { ok: false, reason: 'bad-visibility' });
  assert.deepEqual(makeAudioPerception(full({ channel: '' })), { ok: false, reason: 'bad-channel' });
  assert.deepEqual(makeAudioPerception(full({ perceivedAt: 'x' })), { ok: false, reason: 'bad-perceivedAt' });
  assert.deepEqual(makeAudioPerception(full({ fidelity: 'raw' })), { ok: false, reason: 'bad-fidelity' });
  assert.deepEqual(makeAudioPerception(full({ mediaRef: '', description: '' })), { ok: false, reason: 'no-media' });
  assert.deepEqual(makeAudioPerception(full({ description: '', durationSec: -1 })), { ok: false, reason: 'no-standin' });
  assert.deepEqual(makeAudioPerception(full({ durationSec: -1, asrVersion: '' })), { ok: false, reason: 'bad-duration' });
  assert.deepEqual(makeAudioPerception(full({ asrVersion: '', clusters: 'x' })), { ok: false, reason: 'bad-asr-version' });
  for (const key of ['mediaRef', 'description', 'durationSec', 'asrVersion', 'vadSegments', 'clusters', 'vadCoverage', 'source_trust']) {
    assert.doesNotThrow(() => makeAudioPerception(getterThrow(key, full())));
    assert.equal(makeAudioPerception(getterThrow(key, full())).ok, false);
  }
  assert.deepEqual(makeAudioPerception(getThrow(full())), { ok: false, reason: 'bad-input' });
});

test('makeAudioPerception：深冻结不改入参、稀疏、两次一致、结果独立', () => {
  const input = full();
  const snapshot = JSON.stringify(input);
  const frozen = deepFreeze(full());
  const a = makeAudioPerception(frozen); const b = makeAudioPerception(frozen);
  assert.equal(a.ok, true); assert.deepEqual(a, b);
  assert.notEqual(a, b); assert.notEqual(a.record, b.record); assert.notEqual(a.record.range, b.record.range);
  assert.notEqual(a.record.speakerLabels, b.record.speakerLabels); assert.notEqual(a.record.unclearReasons, b.record.unclearReasons);
  assert.equal(JSON.stringify(input), snapshot);
  const sparseClusters = new Array(3); sparseClusters[2] = { cluster: 'S', score: 0.9 };
  const sparseVad = new Array(3); sparseVad[1] = { start: 0, end: 30 };
  const sp = makeAudioPerception(full({ clusters: sparseClusters, vadSegments: sparseVad }));
  assert.equal(sp.ok, true); assert.equal(sp.record.speakerLabels.length, 1); assert.equal(sp.record.segmentation, 'vad');
  assert.deepEqual(makeAudioPerception(full({ clusters: revoked([]) })), { ok: false, reason: 'bad-clusters' });
  assert.deepEqual(makeAudioPerception(full({ vadSegments: revoked([]) })), { ok: false, reason: 'bad-segments' });
});
