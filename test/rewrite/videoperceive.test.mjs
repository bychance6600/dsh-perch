import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FRAME_BUDGET, VISUAL_CHANGE_THRESHOLD, TEXT_EDGE_THRESHOLD, SIGNAL_NAMES, SUBTITLE_SOURCES,
  NO_VIDEO_BLOCK, GRID_LABEL_REQUIRED, formatTimecode, storyboardPlan, selectKeyframes,
  subtitleSource, makeVideoPerception,
} from '../../src/videoperceive.js';

function deepFreeze(v) { if (v !== null && typeof v === 'object') { for (const k of Object.keys(v)) deepFreeze(v[k]); Object.freeze(v); } return v; }
function revoked(target = {}) { const r = Proxy.revocable(target, {}); r.revoke(); return r.proxy; }
const getterThrow = (key) => Object.defineProperty({}, key, { enumerable: true, get() { throw new Error('boom'); } });
const getThrow = (target = {}) => new Proxy(target, { get() { throw new Error('boom'); } });
const protoThrow = new Proxy({}, { getPrototypeOf() { throw new Error('boom'); } });
const samples20 = () => Array.from({ length: 20 }, (_, i) => ({ t: i * 10, frameNo: i + 1 }));
const full = (extra = {}) => ({
  mediaRef: 'v:1', description: '电影片段', durationSec: 200, samples: samples20(), hardSubtitle: true,
  source_trust: 'trusted', visibility: 'public', perceivedAt: '2026-12-15T10:00:00Z', channel: 'bili', ...extra,
});

test('常量与 formatTimecode：冻结值、mm:ss/h:mm:ss、向下取整、坏值 null', () => {
  assert.deepEqual(FRAME_BUDGET, { storyboardCells: 12, keyframes: 3, total: 15 });
  assert.equal(Object.isFrozen(FRAME_BUDGET), true);
  assert.equal(VISUAL_CHANGE_THRESHOLD, 0.15); assert.equal(TEXT_EDGE_THRESHOLD, 0.10);
  assert.deepEqual(SIGNAL_NAMES, ['visual-change', 'text-edge-density', 'audio-voiced']);
  assert.equal(Object.isFrozen(SIGNAL_NAMES), true);
  assert.deepEqual(SUBTITLE_SOURCES, ['hard-subtitle-ocr', 'asr']);
  assert.equal(Object.isFrozen(SUBTITLE_SOURCES), true);
  assert.equal(NO_VIDEO_BLOCK, true); assert.equal(GRID_LABEL_REQUIRED, true);
  const ok = [[0, '00:00'], [0.9, '00:00'], [65, '01:05'], [65.99, '01:05'], [3599, '59:59'], [3600, '1:00:00'], [3661, '1:01:01']];
  for (const [s, out] of ok) assert.equal(formatTimecode(s), out);
  for (const bad of [-1, 'x', NaN, Infinity, -Infinity, undefined, null, {}, []]) assert.equal(formatTimecode(bad), null);
  assert.equal(formatTimecode(getterThrow('valueOf')), null);
});

test('selectKeyframes：三信号阈值、剔除 logo/片头片尾/黑场、排序、同 t 原序', () => {
  const list = [
    { t: 15, frameNo: 4, textEdgeChange: 0.5, isLogo: true },
    { t: 5, frameNo: 2, visualChange: 0.05, audioVoiced: true },
    { t: 0, frameNo: 1, visualChange: 0.2 },
    { t: 10, frameNo: 3, visualChange: 0.01 },
  ];
  assert.deepEqual(selectKeyframes(list), {
    ok: true,
    selected: [
      { frameNo: 1, t: 0, timecode: '00:00', reasons: ['visual-change'] },
      { frameNo: 2, t: 5, timecode: '00:05', reasons: ['audio-voiced'] },
    ],
  });
  assert.deepEqual(selectKeyframes(list, { max: 1 }).selected.map((k) => k.frameNo), [1]);
  const mixed = [
    { t: 0, frameNo: 1, isIntroOutro: true, visualChange: 1 },
    { t: 1, frameNo: 2, isBlack: true, audioVoiced: true },
    { t: 2, frameNo: 3, visualChange: 0.15, textEdgeChange: 0.10, audioVoiced: true },
    { t: 2, frameNo: 4, textEdgeChange: 0.0999, visualChange: 0.1499 },
    { t: 3, frameNo: 5, visualChange: NaN, textEdgeChange: Infinity, audioVoiced: 1 },
    { t: 4, frameNo: 6, visualChange: 0.14, textEdgeChange: 0.09 },
  ];
  assert.deepEqual(selectKeyframes(mixed).selected, [
    { frameNo: 3, t: 2, timecode: '00:02', reasons: ['visual-change', 'text-edge-density', 'audio-voiced'] },
  ]);
  const tie = [{ t: 1, frameNo: 9, visualChange: 1 }, { t: 1, frameNo: 8, visualChange: 1 }];
  assert.deepEqual(selectKeyframes(tie).selected.map((k) => k.frameNo), [9, 8]);
  assert.deepEqual(selectKeyframes(mixed), selectKeyframes(mixed));
  const many = Array.from({ length: 5 }, (_, i) => ({ t: i, frameNo: i + 1, audioVoiced: true }));
  for (const m of [0, -1, 1.5, 'x', NaN, null]) assert.equal(selectKeyframes(many, { max: m }).selected.length, 3);
  assert.equal(selectKeyframes(many, { max: 2 }).selected.length, 2); assert.equal(selectKeyframes(many, { max: 50 }).selected.length, 3);
  const dirty = [null, 'x', [], { t: -1, frameNo: 1, audioVoiced: true }, { t: 1, frameNo: 1.5, audioVoiced: true }, { t: 1 }, { t: 2, frameNo: 7, audioVoiced: true }];
  assert.deepEqual(selectKeyframes(dirty).selected.map((k) => k.frameNo), [7]);
  assert.deepEqual(selectKeyframes([]), { ok: true, selected: [] });
  assert.deepEqual(selectKeyframes(new Array(3)), { ok: true, selected: [] });
  const sparse = new Array(5); sparse[2] = { t: 4, frameNo: 3, audioVoiced: true };
  assert.deepEqual(selectKeyframes(sparse).selected.map((k) => k.frameNo), [3]);
  for (const bad of [null, undefined, 'x', {}, 5, () => {}, revoked([]), getThrow(), new Proxy([], { get() { throw new Error('boom'); } })]) {
    assert.doesNotThrow(() => selectKeyframes(bad));
    assert.deepEqual(selectKeyframes(bad), { ok: false, selected: null });
  }
  const arrGetter = [{ get t() { throw new Error('boom'); }, frameNo: 1 }];
  assert.deepEqual(selectKeyframes(arrGetter), { ok: false, selected: null });
  assert.equal(selectKeyframes(many, getThrow({ max: 2 })).ok, true);
});

test('storyboardPlan：20 样本均布 12 格、首尾、编号、covered/unsampled', () => {
  const r = storyboardPlan(samples20());
  assert.equal(r.ok, true);
  assert.deepEqual(r.cells.map((c) => c.cell), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  assert.deepEqual(r.cells.map((c) => c.frameNo), [1, 3, 4, 6, 8, 10, 11, 13, 15, 17, 18, 20]);
  assert.equal(r.cells[0].t, 0); assert.equal(r.cells[11].t, 190);
  assert.deepEqual(r.covered, { from: 0, to: 190 });
  assert.equal(r.unsampled.length, r.cells.length - 1);
  assert.deepEqual(r.unsampled[0], { from: r.cells[0].t, to: r.cells[1].t });
  assert.deepEqual(r.unsampled.at(-1), { from: r.cells[10].t, to: r.cells[11].t });
  assert.equal(new Set(r.cells.map((c) => c.t)).size, 12);
  for (const c of r.cells) assert.equal(c.timecode, formatTimecode(c.t));
  assert.deepEqual(Object.keys(r).sort(), ['cells', 'covered', 'ok', 'unsampled']);
});

test('storyboardPlan：剔除片头片尾/台标/黑场、跳过坏样本、空/稀疏/单样本', () => {
  const list = [
    { t: 0, frameNo: 1, isIntroOutro: true }, { t: 10, frameNo: 2, isLogo: true }, { t: 20, frameNo: 3, isBlack: true },
    { t: 30, frameNo: 4 }, { t: 40, frameNo: 5 }, { t: 50, frameNo: 6 },
    { t: -1, frameNo: 7 }, { t: 60, frameNo: 8.5 }, null, 'x', [],
  ];
  const r = storyboardPlan(list);
  assert.deepEqual(r.cells.map((c) => c.frameNo), [4, 5, 6]);
  assert.deepEqual(r.cells.map((c) => c.timecode), ['00:30', '00:40', '00:50']);
  assert.deepEqual(r.covered, { from: 30, to: 50 });
  assert.deepEqual(r.unsampled, [{ from: 30, to: 40 }, { from: 40, to: 50 }]);
  assert.deepEqual(storyboardPlan([]), { ok: true, cells: [], covered: null, unsampled: [] });
  assert.deepEqual(storyboardPlan([{ t: 1, frameNo: 1, isLogo: true }]), { ok: true, cells: [], covered: null, unsampled: [] });
  const sparse = new Array(5); sparse[0] = { t: 9, frameNo: 1 };
  assert.deepEqual(storyboardPlan(sparse), {
    ok: true, cells: [{ cell: 1, frameNo: 1, t: 9, timecode: '00:09' }], covered: { from: 9, to: 9 }, unsampled: [],
  });
});

test('storyboardPlan：cellsMax 均布含首尾、回落 12、越界取全部、1 格退化、排序', () => {
  const s21 = Array.from({ length: 21 }, (_, i) => ({ t: i * 10, frameNo: i + 1 }));
  const five = storyboardPlan(s21, { cellsMax: 5 });
  assert.deepEqual(five.cells.map((c) => c.frameNo), [1, 6, 11, 16, 21]);
  assert.deepEqual(five.cells.map((c) => c.t), [0, 50, 100, 150, 200]);
  assert.deepEqual(five.covered, { from: 0, to: 200 });
  assert.equal(five.unsampled.length, 4);
  for (const m of [0, -1, 1.5, 'x', NaN, null, Infinity]) assert.equal(storyboardPlan(s21, { cellsMax: m }).cells.length, 12);
  assert.deepEqual([storyboardPlan(samples20(), { cellsMax: 50 }).cells.length, storyboardPlan(samples20(), { cellsMax: 50 }).cells[11].frameNo], [12, 20]);
  const one = storyboardPlan(samples20(), { cellsMax: 1 });
  assert.deepEqual(one.cells.map((c) => c.frameNo), [1]);
  assert.deepEqual(one.covered, { from: 0, to: 0 });
  assert.deepEqual(one.unsampled, []);
  const unsorted = [{ t: 5, frameNo: 3 }, { t: 1, frameNo: 1 }, { t: 5, frameNo: 4 }, { t: 2, frameNo: 2 }];
  assert.deepEqual(storyboardPlan(unsorted).cells.map((c) => c.frameNo), [1, 2, 3, 4]);
});

test('storyboardPlan：坏数组/读抛/Proxy 不抛；深冻结不改入参；两次一致', () => {
  const bad = { ok: false, cells: null, covered: null, unsampled: null };
  for (const v of [null, undefined, 'x', 5, {}, () => {}]) assert.deepEqual(storyboardPlan(v), bad);
  const getterSample = [{ get t() { throw new Error('boom'); }, frameNo: 1 }];
  assert.deepEqual(storyboardPlan(getterSample), bad);
  assert.deepEqual(storyboardPlan(revoked([])), bad);
  assert.deepEqual(storyboardPlan(new Proxy([], { get() { throw new Error('boom'); } })), bad);
  const opts = { cellsMax: 5 };
  const input = deepFreeze({ samples: samples20(), opts });
  const a = storyboardPlan(input.samples, input.opts);
  const b = storyboardPlan(input.samples, input.opts);
  assert.equal(a.ok, true); assert.equal(a.cells.length, 5);
  assert.deepEqual(a, b);
  assert.notEqual(a.cells, b.cells);
  assert.equal(Object.isFrozen(a.cells), false);
  assert.deepEqual(input.opts, opts);
  assert.equal(storyboardPlan(input.samples, getThrow(opts)).ok, true);
  assert.doesNotThrow(() => storyboardPlan(input.samples, getterThrow('cellsMax')));
});

test('subtitleSource：硬字幕优先 OCR、否则 ASR、非对象 null、读抛不抛', () => {
  assert.equal(subtitleSource({ hardSubtitle: true }), 'hard-subtitle-ocr');
  assert.equal(subtitleSource({}), 'asr');
  assert.equal(subtitleSource({ hardSubtitle: 1 }), 'asr');
  assert.equal(subtitleSource({ hardSubtitle: 'true' }), 'asr');
  for (const v of [null, undefined, 'x', 5, [], new Date(), Object.create({})]) assert.equal(subtitleSource(v), null);
  assert.equal(subtitleSource(getterThrow('hardSubtitle')), null);
  assert.equal(subtitleSource(revoked()), null);
  assert.equal(subtitleSource(protoThrow), null);
});

test('makeVideoPerception：完整记录 + 视频素材 + 默认 transcript + 无 score', () => {
  const input = full();
  const r = makeVideoPerception(input);
  assert.equal(r.ok, true);
  assert.deepEqual(Object.keys(r).sort(), ['material', 'ok', 'record']);
  assert.deepEqual(Object.keys(r.record).sort(), [
    'budget', 'cells', 'covered', 'durationSec', 'frameTimecodes', 'keyframes', 'mediaRef', 'subtitleSource', 'unsampled',
  ]);
  assert.equal(r.record.mediaRef, 'v:1'); assert.equal(r.record.durationSec, 200);
  assert.equal(r.record.cells.length, 12);
  assert.deepEqual(r.record.keyframes, []);
  assert.deepEqual(r.record.covered, { from: 0, to: 190 });
  assert.equal(r.record.unsampled.length, 11);
  assert.equal(r.record.subtitleSource, 'hard-subtitle-ocr');
  assert.deepEqual(r.record.frameTimecodes, r.record.cells.map((c) => c.timecode));
  assert.deepEqual(r.record.frameTimecodes, storyboardPlan(input.samples).cells.map((c) => c.timecode));
  assert.deepEqual(r.record.budget, { storyboardCells: 12, keyframes: 3 });
  assert.equal(r.material.kind, 'video'); assert.equal(r.material.fidelity, 'transcript');
  assert.equal(r.material.body, '电影片段'); assert.equal(r.material.mediaRef, 'v:1');
  assert.equal(r.material.source_trust, 'trusted'); assert.equal(r.material.visibility, 'public');
  assert.equal(r.material.channel, 'bili'); assert.equal(r.material.perceivedAt, '2026-12-15T10:00:00Z');
  assert.equal(r.material.perceivedAs, 'direct'); assert.equal('description' in r.record, false);
  assert.equal('score' in r, false); assert.equal('score' in r.record, false); assert.equal('score' in r.material, false);
  assert.equal(JSON.stringify(r).includes('"score"'), false);
});

test('makeVideoPerception：样本信号进 keyframes、字幕 asr 回落、fidelity 透传/覆盖', () => {
  const samples = [
    { t: 0, frameNo: 1 }, { t: 5, frameNo: 2, audioVoiced: true, visualChange: 0.3 },
    { t: 10, frameNo: 3, textEdgeChange: 0.2, isBlack: true },
  ];
  const r = makeVideoPerception(full({ samples, hardSubtitle: false, fidelity: 'original', perceivedAs: 'user_injected' }));
  assert.equal(r.ok, true);
  assert.equal(r.record.subtitleSource, 'asr'); assert.deepEqual(r.record.cells.map((c) => c.frameNo), [1, 2]);
  assert.deepEqual(r.record.keyframes, [{ frameNo: 2, t: 5, timecode: '00:05', reasons: ['visual-change', 'audio-voiced'] }]);
  assert.deepEqual(r.record.frameTimecodes, ['00:00', '00:05']);
  assert.deepEqual(r.record.unsampled, [{ from: 0, to: 5 }]);
  assert.equal(r.material.fidelity, 'original');
  assert.equal(r.material.perceivedAs, 'user_injected');
  assert.equal(makeVideoPerception(full({ fidelity: null })).material.fidelity, 'transcript');
  const empty = makeVideoPerception(full({ samples: [] }));
  assert.equal(empty.ok, true);
  assert.deepEqual(empty.record.cells, []); assert.deepEqual(empty.record.keyframes, []);
  assert.equal(empty.record.covered, null);
  assert.deepEqual(empty.record.unsampled, []); assert.deepEqual(empty.record.frameTimecodes, []);
});

test('makeVideoPerception：各 reason 与校验顺序、getter/revoked 不抛', () => {
  for (const v of [null, undefined, 'x', 5, [], [full()], () => {}, new Date(), revoked(), getThrow(), protoThrow]) {
    assert.doesNotThrow(() => makeVideoPerception(v));
    assert.deepEqual(makeVideoPerception(v), { ok: false, reason: 'bad-input' });
  }
  assert.deepEqual(makeVideoPerception(getThrow(full())), { ok: false, reason: 'bad-input' });
  for (const m of ['', '  ', 7, undefined]) assert.deepEqual(makeVideoPerception(full({ mediaRef: m })), { ok: false, reason: 'no-media' });
  for (const d of ['', '  ', 7, undefined]) assert.deepEqual(makeVideoPerception(full({ description: d })), { ok: false, reason: 'no-standin' });
  for (const v of [-1, 'x', NaN, Infinity, null, undefined]) assert.deepEqual(makeVideoPerception(full({ durationSec: v })), { ok: false, reason: 'bad-duration' });
  for (const v of [null, 'x', {}, 7, undefined]) assert.deepEqual(makeVideoPerception(full({ samples: v })), { ok: false, reason: 'bad-samples' });
  assert.deepEqual(makeVideoPerception(full({ samples: [{ get t() { throw new Error('boom'); }, frameNo: 1 }] })), { ok: false, reason: 'bad-samples' });
  assert.deepEqual(makeVideoPerception(full({ source_trust: 'evil' })), { ok: false, reason: 'bad-trust' });
  assert.deepEqual(makeVideoPerception(full({ visibility: 'nope' })), { ok: false, reason: 'bad-visibility' });
  assert.deepEqual(makeVideoPerception(full({ channel: '' })), { ok: false, reason: 'bad-channel' });
  assert.deepEqual(makeVideoPerception(full({ perceivedAt: 'x' })), { ok: false, reason: 'bad-perceivedAt' });
  assert.deepEqual(makeVideoPerception(full({ fidelity: 'raw' })), { ok: false, reason: 'bad-fidelity' });
  assert.deepEqual(makeVideoPerception(full({ mediaRef: '', description: '' })), { ok: false, reason: 'no-media' });
  assert.deepEqual(makeVideoPerception(full({ description: '', durationSec: -1 })), { ok: false, reason: 'no-standin' });
});

test('makeVideoPerception：深冻结不改入参、稀疏 samples、getter 抛不抛、两次一致', () => {
  const input = full();
  const snapshot = JSON.stringify(input);
  const frozen = deepFreeze(full());
  const a = makeVideoPerception(frozen);
  const b = makeVideoPerception(frozen);
  assert.equal(a.ok, true); assert.deepEqual(a, b);
  assert.notEqual(a.record, b.record);
  assert.notEqual(a.record.cells, b.record.cells);
  assert.equal(JSON.stringify(input), snapshot);
  for (const key of ['mediaRef', 'description', 'durationSec', 'samples', 'hardSubtitle', 'source_trust']) {
    assert.doesNotThrow(() => makeVideoPerception(getterThrow(key)));
    assert.equal(makeVideoPerception(getterThrow(key)).ok, false);
  }
  const sparse = new Array(4); sparse[0] = { t: 0, frameNo: 1 }; sparse[2] = { t: 10, frameNo: 2, audioVoiced: true };
  const sp = makeVideoPerception(full({ samples: sparse }));
  assert.equal(sp.ok, true);
  assert.deepEqual(sp.record.cells.map((c) => c.frameNo), [1, 2]); assert.deepEqual(sp.record.keyframes.map((k) => k.frameNo), [2]);
  assert.equal(makeVideoPerception(full({ samples: revoked([]) })).ok, false);
});
