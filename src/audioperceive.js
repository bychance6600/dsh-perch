/** 第 5 层 · 听：断句规划（VAD 为主 → 能量兜底 → 硬切兜底 → none）、质量信号、时间码贴格、
 * 声纹三态（保守阈值、非唯一判据）、说话人分离报告、补丁 14 音频记录。
 * 纯函数、只读、永不抛、不改入参、不读时钟；VAD/ASR/声纹/加密由宿主集成层执行。 */
import { makeMaterial } from './materialunit.js';

export const SEGMENTATION_MODES = Object.freeze(['vad', 'energy-fallback', 'hard-cut', 'none']);
export const VOICEPRINT_STATES = Object.freeze(['owner', 'other', 'uncertain']);
export const VOICEPRINT_OWNER_MIN = 0.85, VOICEPRINT_OTHER_MAX = 0.5;
export const VAD_COVERAGE_MIN = 0.5, SNR_DB_MIN = 10, MEAN_CONFIDENCE_MIN = 0.6, DEFAULT_HARD_CUT_SEC = 20;
export const UNSEPARABLE_REASONS = Object.freeze(['overlap', 'singing', 'music']);
export const VOICEPRINT_POLICY = Object.freeze({ persist: 'owner-only-encrypted', other: 'session-only', domainSeparated: true, singleFactor: false });
const MAX_HARD_CUT_SEGMENTS = 10000;

function isPlainObject(value) {
  try {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  } catch { return false; }
}
function nonEmptyString(value) { return typeof value === 'string' && value.trim().length > 0; }
function isFiniteNumber(value) { return typeof value === 'number' && Number.isFinite(value); }
const isNonNeg = (value) => isFiniteNumber(value) && value >= 0;
const isPos = (value) => isFiniteNumber(value) && value > 0;
const finiteOrNull = (value) => (isFiniteNumber(value) ? value : null);

function toSegments(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (let i = 0; i < list.length; i += 1) {
    try {
      const item = list[i];
      if (!isPlainObject(item)) continue;
      const start = item.start;
      const end = item.end;
      if (!isNonNeg(start) || !isNonNeg(end) || !(end > start)) continue;
      out.push({ start, end });
    } catch { /* 坏项跳过 */ }
  }
  out.sort((a, b) => a.start - b.start);
  return out;
}
/** 断句规划：VAD 为主 → 能量兜底 → 硬切兜底（默认 20s）→ none；坏 input → ok:false。永不抛。 */
export function segmentationPlan(input) {
  try {
    if (!isPlainObject(input)) return { ok: false, mode: 'none', segments: null };
    const vad = toSegments(input.vadSegments);
    if (vad.length > 0) return { ok: true, mode: 'vad', segments: vad };
    const energy = toSegments(input.energySegments);
    if (energy.length > 0) return { ok: true, mode: 'energy-fallback', segments: energy };
    const durationSec = input.durationSec;
    if (!isPos(durationSec)) return { ok: true, mode: 'none', segments: [] };
    const rawCut = input.hardCutSec;
    let cut = isPos(rawCut) ? rawCut : DEFAULT_HARD_CUT_SEC;
    if (durationSec / cut > MAX_HARD_CUT_SEGMENTS) cut = durationSec / MAX_HARD_CUT_SEGMENTS;
    const segments = [];
    for (let start = 0; start < durationSec;) {
      const end = Math.min(start + cut, durationSec);
      if (!(end > start)) break;
      segments.push({ start, end });
      start = end;
    }
    return { ok: true, mode: 'hard-cut', segments };
  } catch { return { ok: false, mode: 'none', segments: null }; }
}
/** 质量信号：VAD 覆盖率 / 信噪比 / 置信均值三阈值，缺项或非有限一律加原因（固定顺序）。永不抛。 */
export function qualitySignal(input) {
  try {
    if (!isPlainObject(input)) return { unclear: true, reasons: ['bad-input'] };
    const vadCoverage = input.vadCoverage;
    const snrDb = input.snrDb;
    const meanConfidence = input.meanConfidence;
    const reasons = [];
    if (!(isFiniteNumber(vadCoverage) && vadCoverage >= VAD_COVERAGE_MIN)) reasons.push('low-vad-coverage');
    if (!(isFiniteNumber(snrDb) && snrDb >= SNR_DB_MIN)) reasons.push('low-snr');
    if (!(isFiniteNumber(meanConfidence) && meanConfidence >= MEAN_CONFIDENCE_MIN)) reasons.push('low-confidence');
    return { unclear: reasons.length > 0, reasons };
  } catch { return { unclear: true, reasons: ['bad-input'] }; }
}
/** 时间码贴格：取重叠最大的格（并列取先出现），最大重叠为 0 时 cell null；range 恒为 segment 区间。永不抛。 */
export function placeTimecode(segment, cells) {
  const fail = () => ({ ok: false, cell: null, overlap: null, range: null });
  try {
    if (!isPlainObject(segment)) return fail();
    const start = segment.start;
    const end = segment.end;
    if (!isNonNeg(start) || !isNonNeg(end) || !(end > start)) return fail();
    if (!Array.isArray(cells)) return fail();
    let bestCell = null;
    let bestOverlap = 0;
    for (let i = 0; i < cells.length; i += 1) {
      try {
        const item = cells[i];
        if (!isPlainObject(item)) continue;
        const cell = item.cell;
        const from = item.from;
        const to = item.to;
        if (!isFiniteNumber(cell) || !isFiniteNumber(from) || !isFiniteNumber(to) || !(to > from)) continue;
        const overlap = Math.max(0, Math.min(end, to) - Math.max(start, from));
        if (overlap > bestOverlap) { bestOverlap = overlap; bestCell = cell; }
      } catch { /* 坏项跳过 */ }
    }
    return { ok: true, cell: bestCell, overlap: bestOverlap, range: { from: start, to: end } };
  } catch { return fail(); }
}
/** 声纹三态：score ≥0.85 owner / ≤0.5 other / 其余或非数 uncertain；不是唯一身份判据。永不抛。 */
export function voiceprintState(input) {
  try {
    if (!isPlainObject(input)) return { state: 'uncertain', score: null, singleFactor: false };
    const raw = input.score;
    const score = isFiniteNumber(raw) ? raw : null;
    let state = 'uncertain';
    if (score !== null) {
      if (score >= VOICEPRINT_OWNER_MIN) state = 'owner';
      else if (score <= VOICEPRINT_OTHER_MAX) state = 'other';
    }
    return { state, score, singleFactor: false };
  } catch { return { state: 'uncertain', score: null, singleFactor: false }; }
}
/** 说话人分离报告：聚类 → 声纹三态 + 匿名标记；overlap/singing/music → inseparable 诚实报告。永不抛。 */
export function diarizationReport(input) {
  const fail = () => ({ ok: false, labels: null, inseparable: true, reasons: ['bad-input'] });
  try {
    if (!isPlainObject(input)) return fail();
    const clusters = input.clusters;
    if (clusters !== undefined && !Array.isArray(clusters)) return fail();
    const labels = [];
    if (clusters !== undefined) {
      for (let i = 0; i < clusters.length; i += 1) {
        try {
          const item = clusters[i];
          if (!isPlainObject(item)) continue;
          const cluster = item.cluster;
          if (!nonEmptyString(cluster)) continue;
          const state = voiceprintState({ score: item.score }).state;
          labels.push({ cluster, state, anonymous: state === 'uncertain' });
        } catch { /* 坏 cluster 项跳过 */ }
      }
    }
    const overlap = input.overlap === true;
    const singing = input.singing === true;
    const music = input.music === true;
    const flags = [overlap, singing, music];
    const reasons = UNSEPARABLE_REASONS.filter((_, i) => flags[i]);
    return { ok: true, labels, inseparable: overlap || singing || music, reasons };
  } catch { return fail(); }
}
/** 音频感知：校验 ref/文字替身/时长/ASR 版本/断句/质量/分离 → 补丁 14 record 与 kind:'audio' 素材。永不抛、不改入参、无 score。 */
export function makeAudioPerception(input) {
  try {
    if (!isPlainObject(input)) return { ok: false, reason: 'bad-input' };
    const mediaRef = input.mediaRef;
    if (!nonEmptyString(mediaRef)) return { ok: false, reason: 'no-media' };
    const description = input.description;
    if (!nonEmptyString(description)) return { ok: false, reason: 'no-standin' };
    const durationSec = input.durationSec;
    if (!isNonNeg(durationSec)) return { ok: false, reason: 'bad-duration' };
    const asrVersion = input.asrVersion;
    if (!nonEmptyString(asrVersion)) return { ok: false, reason: 'bad-asr-version' };
    const vadSegments = input.vadSegments, energySegments = input.energySegments, hardCutSec = input.hardCutSec;
    const seg = segmentationPlan({ vadSegments, energySegments, durationSec, hardCutSec });
    if (!seg.ok) return { ok: false, reason: 'bad-segments' };
    const vadCoverage = input.vadCoverage, snrDb = input.snrDb, meanConfidence = input.meanConfidence;
    const q = qualitySignal({ vadCoverage, snrDb, meanConfidence });
    const clusters = input.clusters, overlap = input.overlap, singing = input.singing, music = input.music;
    const diar = diarizationReport({ clusters, overlap, singing, music });
    if (!diar.ok) return { ok: false, reason: 'bad-clusters' };
    const record = {
      mediaRef, durationSec, range: { from: 0, to: durationSec }, asrVersion,
      vadCoverage: finiteOrNull(vadCoverage), snrDb: finiteOrNull(snrDb), meanConfidence: finiteOrNull(meanConfidence),
      unclear: q.unclear, unclearReasons: q.reasons,
      segmentation: seg.mode, speakerLabels: diar.labels,
      inseparable: diar.inseparable, unseparableReasons: diar.reasons,
      speechToText: 'host',
    };
    const made = makeMaterial({
      kind: 'audio', fidelity: input.fidelity ?? 'transcript', body: description, mediaRef,
      source_trust: input.source_trust, visibility: input.visibility, perceivedAt: input.perceivedAt,
      channel: input.channel, publishedAt: input.publishedAt, originUrl: input.originUrl,
      id: input.id, perceivedAs: input.perceivedAs,
    });
    if (!made.ok) return { ok: false, reason: made.reason };
    return { ok: true, record, material: made.material };
  } catch { return { ok: false, reason: 'bad-input' }; }
}
