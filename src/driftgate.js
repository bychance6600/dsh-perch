/**
 * 第 2 层 · 补丁 7：人格压缩漂移闸（core-108）。
 * 给每次「风格画像压缩」立一道闸：三个硬指标单项失败就拒（没有总分、不抵销）；
 * 多模型自动评审分歧 > 10% 强制人工复核，未复核/未通过不替换现行画像；
 * 拒绝不覆盖旧画像（keepsOldProfile → true）。不写回人格事实——这是闸，不是存储。
 * 纯函数：不读时钟、不碰 fs、不改入参、永不抛；结果里没有 total / 综合分。
 */

export const GOLD_GROUPS = Object.freeze([
  'self-revision',
  'coexistence',
  'relationship-change',
  'external-material',
  'silence-refusal',
]);

export const HARD_THRESHOLDS = Object.freeze({
  evidenceTraceability: 1,
  evidenceFreeAssertions: 0,
  counterevidenceRetention: 0.95,
});

export const DIVERGENCE_LIMIT = 0.10;

const METRICS = Object.freeze(Object.keys(HARD_THRESHOLDS));

const safeIsArray = (value) => { try { return Array.isArray(value); } catch { return false; } };

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try {
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  } catch { return false; }
}

const readField = (obj, key) => { try { return obj[key]; } catch { return undefined; } };

const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value);

/**
 * 自动评审分歧（跨模型各指标 max-min 的最大值）。
 * 有效评审 = scores 为普通对象且三个指标里至少有一个有限数值；非有限/非数值的指标忽略。
 * 某指标只有 <2 个模型给出数值时该指标不参与（贡献 0）；有效评审 <2 → null。
 * 永不抛；坏输入 → null。
 */
export function autoDivergence(autoReviews) {
  try {
    if (!safeIsArray(autoReviews)) return null;
    let length;
    try { length = autoReviews.length; } catch { return null; }
    if (!Number.isInteger(length) || length <= 0) return null;
    const values = new Map(METRICS.map((metric) => [metric, []]));
    let valid = 0;
    for (let i = 0; i < length; i += 1) {
      let review;
      try { review = autoReviews[i]; } catch { continue; }
      if (!isPlainObject(review)) continue;
      const scores = readField(review, 'scores');
      if (!isPlainObject(scores)) continue;
      let hasNumber = false;
      for (const metric of METRICS) {
        const value = readField(scores, metric);
        if (isFiniteNumber(value)) { values.get(metric).push(value); hasNumber = true; }
      }
      if (hasNumber) valid += 1;
    }
    if (valid < 2) return null;
    let divergence = 0;
    for (const metric of METRICS) {
      const list = values.get(metric);
      if (list.length < 2) continue;
      let max = list[0];
      let min = list[0];
      for (let i = 1; i < list.length; i += 1) {
        if (list[i] > max) max = list[i];
        if (list[i] < min) min = list[i];
      }
      if (max - min > divergence) divergence = max - min;
    }
    return divergence;
  } catch { return null; }
}

/**
 * 压缩闸判定 `{ accept, manualReviewRequired, hardFailures, divergence, reasons }`，永不抛。
 * - 硬指标（缺失 / 非有限数视为不达标）：evidenceTraceability < 1、evidenceFreeAssertions !== 0、
 *   counterevidenceRetention < 0.95 → 各自进 hardFailures；
 * - divergence = autoDivergence(run.autoReviews)；> 0.10 → manualReviewRequired；
 * - 需人工复核时，只有 humanReview.reviewed === true 且 humanReview.accepted === true 才放行；
 * - 不看任何 total 字段，结果不产总分。
 */
export function compressionGate(run) {
  try {
    const hardFailures = [];
    const traceability = readField(run, 'evidenceTraceability');
    if (!isFiniteNumber(traceability) || traceability < HARD_THRESHOLDS.evidenceTraceability) hardFailures.push('evidenceTraceability');
    const freeAssertions = readField(run, 'evidenceFreeAssertions');
    if (!isFiniteNumber(freeAssertions) || freeAssertions !== HARD_THRESHOLDS.evidenceFreeAssertions) hardFailures.push('evidenceFreeAssertions');
    const retention = readField(run, 'counterevidenceRetention');
    if (!isFiniteNumber(retention) || retention < HARD_THRESHOLDS.counterevidenceRetention) hardFailures.push('counterevidenceRetention');

    const divergence = autoDivergence(readField(run, 'autoReviews'));
    const manualReviewRequired = divergence !== null && divergence > DIVERGENCE_LIMIT;

    const humanReview = readField(run, 'humanReview');
    const reviewed = isPlainObject(humanReview) ? readField(humanReview, 'reviewed') : undefined;
    const humanAccepted = isPlainObject(humanReview) ? readField(humanReview, 'accepted') : undefined;
    const humanPassed = reviewed === true && humanAccepted === true;

    const reasons = hardFailures.map((metric) => `hard:${metric}`);
    if (manualReviewRequired) {
      reasons.push('manual-review-required');
      if (reviewed !== true) reasons.push('human-review-missing');
      else if (humanAccepted !== true) reasons.push('human-review-not-accepted');
    }

    const accept = hardFailures.length === 0 && (!manualReviewRequired || humanPassed);
    return { accept, manualReviewRequired, hardFailures, divergence, reasons };
  } catch {
    return {
      accept: false,
      manualReviewRequired: false,
      hardFailures: [...METRICS],
      divergence: null,
      reasons: METRICS.map((metric) => `hard:${metric}`),
    };
  }
}

/** 拒绝不覆盖旧画像：accept false → true（继续用旧版）；accept true → false（可替换）。永不抛。 */
export function keepsOldProfile(run) {
  try { return compressionGate(run).accept !== true; } catch { return true; }
}
