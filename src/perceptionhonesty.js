/**
 * 第 5 层 · 感知的诚实（core-149）：三级证据（素材中可见/可听、系统识别到、根据内容推测）、
 * 门（无素材 ref 不进长期证据、非素材级低置信不得当亲眼/亲耳）、回复措辞前缀、看过分档
 * （none/partial/full，打不开写「别猜」并记账，分享卡片不算）、补丁 14 的 perception-result
 * 记录与清理媒体后的墓碑。纯函数；永不抛；不改入参；不读时钟；无分数。
 */
import { FIDELITIES } from './materialunit.js';

export const EVIDENCE_LEVELS = Object.freeze(['in-material', 'recognized', 'inferred']);
export const EVIDENCE_LABELS = Object.freeze({
  'in-material': '素材中可见/可听',
  recognized: '系统识别到',
  inferred: '根据内容推测',
});
export const HONEST_PREFIXES = Object.freeze({
  'in-material': '素材中可见/可听：',
  recognized: '系统识别到（非亲眼）：',
  inferred: '根据内容推测：',
});
export const LOW_CONFIDENCE_MAX = 0.6;
export const LOW_CONFIDENCE_MARK = '（识别置信低，仅作参考）';
export const LOOKED_TIERS = Object.freeze(['none', 'partial', 'full']);
export const UNOPENED_HINT = '别猜';
export const FAILURE_CODES = Object.freeze(['unopenable', 'not-the-content', 'empty', 'unreadable']);

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
function inList(list, value) { return typeof value === 'string' && list.includes(value); }
function nonEmptyString(value) { return typeof value === 'string' && value.length > 0; }
function confidentEnough(confidence) {
  return typeof confidence === 'number' && Number.isFinite(confidence)
    && confidence >= LOW_CONFIDENCE_MAX && confidence <= 1;
}
function finiteFlag(value) { return value === true; }

/** 三级证据：level 合法 → {ok:true, level, label, direct}；其余 → 失败值。永不抛。 */
export function classifyEvidence(input) {
  const bad = { ok: false, level: null, label: null, direct: false };
  try {
    if (!isPlainObject(input)) return bad;
    const level = input.level;
    if (!inList(EVIDENCE_LEVELS, level)) return bad;
    return { ok: true, level, label: EVIDENCE_LABELS[level], direct: level === 'in-material' };
  } catch { return bad; }
}

/** 证据门：无素材 ref 的识别结果不进长期证据；非素材级低置信不得当亲眼/亲耳；in-material 不被置信拦。永不抛。 */
export function evidenceGate(input) {
  const deny = (reason) => ({ allowed: false, reason });
  try {
    if (!isPlainObject(input)) return deny('bad-input');
    const { level, confidence, hasMediaRef } = input;
    if (!inList(EVIDENCE_LEVELS, level)) return deny('bad-input');
    if (level !== 'in-material' && hasMediaRef !== true) return deny('no-media-ref');
    if (level !== 'in-material' && !confidentEnough(confidence)) return deny('low-confidence');
    if (level === 'in-material' && hasMediaRef !== true) return deny('no-media-ref');
    return { allowed: true, reason: null };
  } catch { return deny('bad-input'); }
}

/** 回复措辞：只有 in-material 用直接措辞；非素材级低置信加低置信标记。永不抛。 */
export function replyFrame(input) {
  const bad = { ok: false, level: null, label: null, prefix: null };
  try {
    if (!isPlainObject(input)) return bad;
    const level = input.level;
    if (!inList(EVIDENCE_LEVELS, level)) return bad;
    const confidence = input.confidence;
    let prefix = HONEST_PREFIXES[level];
    if (level !== 'in-material' && !confidentEnough(confidence)) prefix = LOW_CONFIDENCE_MARK + prefix;
    return { ok: true, level, label: EVIDENCE_LABELS[level], prefix };
  } catch { return bad; }
}

/** 看过分档：打不开或只有分享卡片 → 不算看过、写「别猜」、失败记账；开了截断 → partial；开了完整 → full。永不抛。 */
export function lookedStatus(input) {
  const fail = { looked: false, tier: 'none', failure: 'unreadable', replyHint: UNOPENED_HINT };
  try {
    if (!isPlainObject(input)) return fail;
    const opened = input.opened;
    const truncated = input.truncated;
    const failure = input.failure;
    const sharedCardOnly = input.sharedCardOnly;
    if (sharedCardOnly === true || opened !== true) {
      return {
        looked: false,
        tier: 'none',
        failure: inList(FAILURE_CODES, failure) ? failure : 'unopenable',
        replyHint: UNOPENED_HINT,
      };
    }
    if (truncated === true) return { looked: true, tier: 'partial', failure: null, replyHint: null };
    return { looked: true, tier: 'full', failure: null, replyHint: null };
  } catch { return fail; }
}

/** 补丁 14：perception-result 记录（新对象，不含原文）；同一素材不同版本由 version 区分不覆盖。永不抛。 */
export function makePerceptionResult(input) {
  try {
    if (!isPlainObject(input)) return { ok: false, reason: 'bad-input' };
    const mediaRef = input.mediaRef;
    if (!nonEmptyString(mediaRef)) return { ok: false, reason: 'no-media-ref' };
    const processor = input.processor;
    if (!nonEmptyString(processor)) return { ok: false, reason: 'bad-processor' };
    const version = input.version;
    if (!nonEmptyString(version)) return { ok: false, reason: 'bad-version' };
    const result = input.result;
    if (!nonEmptyString(result)) return { ok: false, reason: 'bad-result' };
    const fidelity = input.fidelity;
    if (!inList(FIDELITIES, fidelity)) return { ok: false, reason: 'bad-fidelity' };

    const rawRange = input.range;
    let range = null;
    if (rawRange !== null && rawRange !== undefined) {
      if (!isPlainObject(rawRange)) return { ok: false, reason: 'bad-range' };
      const start = rawRange.start;
      const end = rawRange.end;
      const sane = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
      if (!sane(start) || !sane(end) || !(end > start)) return { ok: false, reason: 'bad-range' };
      range = { ...rawRange };
    }

    const rawConfidence = input.confidence;
    let confidence = null;
    if (rawConfidence !== null && rawConfidence !== undefined) {
      if (typeof rawConfidence !== 'number' || !Number.isFinite(rawConfidence) || rawConfidence < 0 || rawConfidence > 1) {
        return { ok: false, reason: 'bad-confidence' };
      }
      confidence = rawConfidence;
    }

    return {
      ok: true,
      record: {
        kind: 'perception-result',
        mediaRef,
        processor,
        version,
        range,
        result,
        confidence,
        occluded: finiteFlag(input.occluded),
        failed: finiteFlag(input.failed),
        fidelity,
        mediaDeleted: finiteFlag(input.mediaDeleted),
      },
    };
  } catch { return { ok: false, reason: 'bad-input' }; }
}

/** 清理媒体后墓碑派生文本：保留来源类型（fidelity）与原媒体已删除状态；新对象；坏输入 null。永不抛。 */
export function tombstoneDerived(record) {
  try {
    if (!isPlainObject(record)) return null;
    if (!nonEmptyString(record.mediaRef)) return null;
    if (!inList(FIDELITIES, record.fidelity)) return null;
    return { ...record, mediaDeleted: true };
  } catch { return null; }
}
