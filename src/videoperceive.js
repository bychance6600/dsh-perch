/** 第 5 层 · 看视频：故事板规划（≤12 格）、三信号关键格（≤3）、字幕优先（硬字幕 OCR / ASR）、补丁 14 记录。
 * 纯函数、只读、永不抛、不改入参、不读时钟、无 score；抽帧/烧格号/OCR/ASR/拼图由宿主集成层执行（NO_VIDEO_BLOCK）。 */
import { makeMaterial } from './materialunit.js';

export const FRAME_BUDGET = Object.freeze({ storyboardCells: 12, keyframes: 3, total: 15 });
export const VISUAL_CHANGE_THRESHOLD = 0.15;
export const TEXT_EDGE_THRESHOLD = 0.10;
export const SIGNAL_NAMES = Object.freeze(['visual-change', 'text-edge-density', 'audio-voiced']);
export const SUBTITLE_SOURCES = Object.freeze(['hard-subtitle-ocr', 'asr']);
export const NO_VIDEO_BLOCK = true;
export const GRID_LABEL_REQUIRED = true;

const DEFAULT_CELLS = FRAME_BUDGET.storyboardCells;
const DEFAULT_KEYFRAMES = FRAME_BUDGET.keyframes;

function isPlainObject(value) {
  try {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  } catch { return false; }
}
function nonEmptyString(value) { return typeof value === 'string' && value.trim().length > 0; }
function isNonNegNumber(value) { return typeof value === 'number' && Number.isFinite(value) && value >= 0; }
function isNonNegInt(value) { return typeof value === 'number' && Number.isInteger(value) && value >= 0; }
function finiteAtLeast(value, threshold) { return typeof value === 'number' && Number.isFinite(value) && value >= threshold; }
function readOption(options, key, fallback) {
  try {
    if (options === null || typeof options !== 'object') return fallback;
    const v = options[key];
    return Number.isInteger(v) && v > 0 ? v : fallback;
  } catch { return fallback; }
}

// 有效样本：普通对象、t 有限非负、frameNo 有限非负整数、非片头片尾/台标/黑场；按 t 升序（同 t 原序）；读抛由调用方兜住。
function collectSamples(samples) {
  const out = [];
  for (let i = 0; i < samples.length; i += 1) {
    const s = samples[i];
    if (!isPlainObject(s)) continue;
    const t = s.t;
    const frameNo = s.frameNo;
    if (!isNonNegNumber(t) || !isNonNegInt(frameNo)) continue;
    if (s.isIntroOutro === true || s.isLogo === true || s.isBlack === true) continue;
    out.push({ frameNo, t, index: i, sample: s });
  }
  out.sort((a, b) => (a.t - b.t) || (a.index - b.index));
  return out;
}

/** 秒 → 'mm:ss'（<3600）或 'h:mm:ss'；有限非负否则 null。向下取整秒，纯算术、不读时钟。永不抛。 */
export function formatTimecode(seconds) {
  try {
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return null;
    const total = Math.floor(seconds);
    const pad = (n) => String(n).padStart(2, '0');
    if (total < 3600) return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
    return `${Math.floor(total / 3600)}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
  } catch { return null; }
}

/** 故事板规划：剔除与过滤 → 均布选 ≤cellsMax 格（含首尾）→ { ok, cells, covered, unsampled }。坏数组/读抛 → ok:false。永不抛。 */
export function storyboardPlan(samples, options = {}) {
  try {
    if (!Array.isArray(samples)) return { ok: false, cells: null, covered: null, unsampled: null };
    const cellsMax = Math.min(readOption(options, 'cellsMax', DEFAULT_CELLS), DEFAULT_CELLS);
    const valid = collectSamples(samples);
    if (valid.length === 0) return { ok: true, cells: [], covered: null, unsampled: [] };
    let picked;
    if (valid.length <= cellsMax) picked = valid;
    else if (cellsMax === 1) picked = [valid[0]];
    else {
      const seen = new Set();
      picked = [];
      for (let i = 0; i < cellsMax; i += 1) {
        const idx = Math.round(i * (valid.length - 1) / (cellsMax - 1));
        if (!seen.has(idx)) { seen.add(idx); picked.push(valid[idx]); }
      }
    }
    const cells = picked.map((s, i) => ({ cell: i + 1, frameNo: s.frameNo, t: s.t, timecode: formatTimecode(s.t) }));
    const covered = { from: cells[0].t, to: cells[cells.length - 1].t };
    const unsampled = [];
    for (let i = 0; i + 1 < cells.length; i += 1) unsampled.push({ from: cells[i].t, to: cells[i + 1].t });
    return { ok: true, cells, covered, unsampled };
  } catch { return { ok: false, cells: null, covered: null, unsampled: null }; }
}

/** 三信号选帧：visual-change ≥0.15 / text-edge-density ≥0.10 / audio-voiced，按 t 升序取前 max（非正整数 → 3）。永不抛。 */
export function selectKeyframes(samples, options = {}) {
  try {
    if (!Array.isArray(samples)) return { ok: false, selected: null };
    const max = Math.min(readOption(options, 'max', DEFAULT_KEYFRAMES), DEFAULT_KEYFRAMES);
    const valid = collectSamples(samples);
    const selected = [];
    for (const s of valid) {
      if (selected.length >= max) break;
      const src = s.sample;
      const reasons = [];
      if (finiteAtLeast(src.visualChange, VISUAL_CHANGE_THRESHOLD)) reasons.push(SIGNAL_NAMES[0]);
      if (finiteAtLeast(src.textEdgeChange, TEXT_EDGE_THRESHOLD)) reasons.push(SIGNAL_NAMES[1]);
      if (src.audioVoiced === true) reasons.push(SIGNAL_NAMES[2]);
      if (reasons.length > 0) selected.push({ frameNo: s.frameNo, t: s.t, timecode: formatTimecode(s.t), reasons });
    }
    return { ok: true, selected };
  } catch { return { ok: false, selected: null }; }
}

/** 字幕通道：硬字幕 → 'hard-subtitle-ocr'；普通对象其它 → 'asr'；非对象 → null。永不抛。 */
export function subtitleSource(input) {
  try {
    if (!isPlainObject(input)) return null;
    return input.hardSubtitle === true ? SUBTITLE_SOURCES[0] : SUBTITLE_SOURCES[1];
  } catch { return null; }
}

/** 视频感知：校验文字替身 + 源 ref + 时长 + 样本 → 补丁 14 record 与 kind:'video' 素材。永不抛、不改入参、无 score。 */
export function makeVideoPerception(input) {
  try {
    if (!isPlainObject(input)) return { ok: false, reason: 'bad-input' };
    const mediaRef = input.mediaRef;
    if (!nonEmptyString(mediaRef)) return { ok: false, reason: 'no-media' };
    const description = input.description;
    if (!nonEmptyString(description)) return { ok: false, reason: 'no-standin' };
    const durationSec = input.durationSec;
    if (!isNonNegNumber(durationSec)) return { ok: false, reason: 'bad-duration' };
    const samples = input.samples;
    if (!Array.isArray(samples)) return { ok: false, reason: 'bad-samples' };
    const sb = storyboardPlan(samples);
    if (!sb.ok) return { ok: false, reason: 'bad-samples' };
    const kf = selectKeyframes(samples);
    if (!kf.ok) return { ok: false, reason: 'bad-samples' };
    const sub = subtitleSource({ hardSubtitle: input.hardSubtitle });
    const record = {
      mediaRef, durationSec, cells: sb.cells, keyframes: kf.selected,
      covered: sb.covered, unsampled: sb.unsampled, subtitleSource: sub,
      frameTimecodes: sb.cells.map((c) => c.timecode),
      budget: { storyboardCells: FRAME_BUDGET.storyboardCells, keyframes: FRAME_BUDGET.keyframes },
    };
    const made = makeMaterial({
      kind: 'video', fidelity: input.fidelity ?? 'transcript', body: description, mediaRef,
      source_trust: input.source_trust, visibility: input.visibility, perceivedAt: input.perceivedAt,
      channel: input.channel, publishedAt: input.publishedAt, originUrl: input.originUrl,
      id: input.id, perceivedAs: input.perceivedAs,
    });
    if (!made.ok) return { ok: false, reason: made.reason };
    return { ok: true, record, material: made.material };
  } catch { return { ok: false, reason: 'bad-input' }; }
}
