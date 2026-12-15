/**
 * 第 8 层 · H5 人格压缩闸（core-168，补丁 7）。
 * 三分法：定锚（人工逐字冻结）/ 结构化状态（不进压缩）/ 风格画像（带证据 refs 的有损缓存）。
 * 纯函数：不读时钟、不碰 fs、不改入参、永不抛；没有总分，硬指标单项失败即拒绝。
 * 压缩事件（cache-compress）与成长事件（growth）分开，压缩产物不写回人格事实。
 */

export const PERSONA_PARTS = Object.freeze(['anchor', 'structured-state', 'style-profile']);
export const COMPRESS_THRESHOLDS = Object.freeze({
  evidenceTraceability: 1, unsupportedAssertionsMax: 0, counterEvidenceRetention: 0.95, disagreementMax: 0.10,
});
export const COMPRESS_DECISIONS = Object.freeze(['accepted', 'rejected', 'pending-human']);
export const COMPRESS_HARD_METRICS = Object.freeze(['evidenceTraceability', 'unsupportedAssertions', 'counterEvidenceRetention']);
export const COMPRESS_EVENT_KIND = 'cache-compress';
export const GROWTH_EVENT_KIND = 'growth';
export const COMPRESS_NOT_FACT = true;

const isPlain = (value) => {
  if (value === null || typeof value !== 'object') return false;
  try {
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  } catch { return false; }
};

const isArray = (value) => { try { return Array.isArray(value); } catch { return false; } };
const rd = (obj, key) => { try { return obj[key]; } catch { return undefined; } };
const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const isUnit = (value) => isFiniteNumber(value) && value >= 0 && value <= 1;
const isNonEmptyString = (value) => typeof value === 'string' && value.length > 0;

const recordBad = (reason) => ({ ok: false, record: null, reason });

/** 造一条 cache-compress 压缩记录；永不抛，坏输入给出具体 reason。 */
export function makeCompressRecord(input) {
  try {
    if (!isPlain(input)) return recordBad('bad-input');
    const inputRefs = rd(input, 'inputRefs');
    if (!isArray(inputRefs)) return recordBad('bad-inputRefs');
    const length = inputRefs.length;
    if (!Number.isInteger(length) || length <= 0) return recordBad('bad-inputRefs');
    const refs = [];
    for (let i = 0; i < length; i += 1) {
      const ref = rd(inputRefs, i);
      if (!isNonEmptyString(ref)) return recordBad('bad-inputRefs');
      refs.push(ref);
    }
    const compressorModel = rd(input, 'compressorModel');
    if (!isNonEmptyString(compressorModel)) return recordBad('bad-model');
    const compressorVersion = rd(input, 'compressorVersion');
    if (!isNonEmptyString(compressorVersion)) return recordBad('bad-version');
    const taskSetVersion = rd(input, 'taskSetVersion');
    if (!isNonEmptyString(taskSetVersion)) return recordBad('bad-taskSet');
    const scores = rd(input, 'scores');
    if (!isPlain(scores)) return recordBad('bad-evidenceTraceability');
    const evidenceTraceability = rd(scores, 'evidenceTraceability');
    if (!isUnit(evidenceTraceability)) return recordBad('bad-evidenceTraceability');
    const unsupportedAssertions = rd(scores, 'unsupportedAssertions');
    if (!Number.isInteger(unsupportedAssertions) || unsupportedAssertions < 0) return recordBad('bad-unsupportedAssertions');
    const counterEvidenceRetention = rd(scores, 'counterEvidenceRetention');
    if (!isUnit(counterEvidenceRetention)) return recordBad('bad-counterEvidenceRetention');

    const autoReview = rd(input, 'autoReview');
    if (autoReview !== null && autoReview !== undefined && !isPlain(autoReview)) return recordBad('bad-autoReview');
    const humanReview = rd(input, 'humanReview');
    if (humanReview !== null && humanReview !== undefined && !isPlain(humanReview)) return recordBad('bad-humanReview');

    return {
      ok: true,
      record: {
        kind: COMPRESS_EVENT_KIND,
        inputRefs: refs,
        compressorModel,
        compressorVersion,
        taskSetVersion,
        scores: { evidenceTraceability, unsupportedAssertions, counterEvidenceRetention },
        autoReview: autoReview === undefined ? null : autoReview,
        humanReview: humanReview === undefined ? null : humanReview,
      },
      reason: null,
    };
  } catch { return recordBad('bad-input'); }
}

const verdictBad = () => ({ ok: false, decision: 'rejected', reasons: ['bad-input'], gatePassed: false });
const verdict = (decision, reasons, gatePassed) => ({ ok: true, decision, reasons, gatePassed });

/**
 * 压缩闸判定：硬指标（单项失败即拒、按 COMPRESS_HARD_METRICS 顺序短接）→
 * 人工拒绝 → 分歧（双方有限 0..1 分，|diff| > 0.10 要人工明确接受）→ 无分歧。
 */
export function compressVerdict(record) {
  try {
    const made = makeCompressRecord(record);
    if (!made.ok) return verdictBad();
    const { scores, autoReview: auto, humanReview: human } = made.record;

    const hard = [];
    if (scores.evidenceTraceability < COMPRESS_THRESHOLDS.evidenceTraceability) hard.push('evidence-traceability');
    if (scores.unsupportedAssertions > COMPRESS_THRESHOLDS.unsupportedAssertionsMax) hard.push('unsupported-assertions');
    if (scores.counterEvidenceRetention < COMPRESS_THRESHOLDS.counterEvidenceRetention) hard.push('counter-evidence-retention');
    if (hard.length > 0) return verdict('rejected', hard, false);

    const humanReject = human ? rd(human, 'reject') : undefined;
    if (humanReject === true) return verdict('rejected', ['human-rejected'], false);

    const autoScore = auto ? rd(auto, 'score') : undefined;
    const humanScore = human ? rd(human, 'score') : undefined;
    const reviewRequired = auto ? rd(auto, 'humanReviewRequired') === true : false;

    if (isUnit(autoScore) && isUnit(humanScore) && Math.abs(autoScore - humanScore) > COMPRESS_THRESHOLDS.disagreementMax) {
      return humanReject === false ? verdict('accepted', [], true) : verdict('pending-human', ['model-disagreement'], false);
    }

    if (!isUnit(humanScore)) {
      if (reviewRequired) return verdict('pending-human', ['human-review-required'], false);
      return verdict('accepted', [], true);
    }
    if (humanReject === false) return verdict('accepted', [], true);
    if (humanReject === undefined && !reviewRequired) return verdict('accepted', [], true);
    return verdict('pending-human', ['human-review-required'], false);
  } catch { return verdictBad(); }
}

const stateBad = () => ({ ok: false, state: null, applied: false, reason: 'bad-input' });
const readState = (state) => {
  if (!isPlain(state)) return null;
  const history = rd(state, 'history');
  if (!isArray(history)) return null;
  const active = rd(state, 'active');
  if (active !== null && !isPlain(active)) return null;
  return { active, history };
};

/** accepted 才替换现行画像，旧 active 浅拷贝入 history；rejected/pending-human 不覆盖。永不抛、不改入参。 */
export function applyCompress(state, next, verdictInput) {
  try {
    const base = readState(state);
    if (!base) return stateBad();
    if (!isPlain(next)) return stateBad();
    const decision = isPlain(verdictInput) ? rd(verdictInput, 'decision') : undefined;
    if (!COMPRESS_DECISIONS.includes(decision)) {
      return { ok: false, state: null, applied: false, reason: 'bad-verdict' };
    }
    const history = [...base.history];
    const active = base.active === null ? null : { ...base.active };
    if (decision === 'accepted') {
      if (base.active !== null) history.push({ ...base.active });
      return { ok: true, state: { active: { ...next }, history }, applied: true, reason: null };
    }
    return { ok: true, state: { active, history }, applied: false, reason: null };
  } catch { return stateBad(); }
}

/** 回滚到 history 末位（上一有效版）；空栈 rolledBack:false reason 'no-history'。永不抛、不改入参。 */
export function rollbackProfile(state) {
  try {
    const base = readState(state);
    if (!base) return { ok: false, state: null, rolledBack: false, reason: 'bad-input' };
    const history = [...base.history];
    if (history.length === 0) {
      return {
        ok: true,
        state: { active: base.active === null ? null : { ...base.active }, history: [] },
        rolledBack: false,
        reason: 'no-history',
      };
    }
    const previous = history.pop();
    if (!isPlain(previous)) return { ok: false, state: null, rolledBack: false, reason: 'bad-input' };
    return { ok: true, state: { active: { ...previous }, history }, rolledBack: true, reason: null };
  } catch { return { ok: false, state: null, rolledBack: false, reason: 'bad-input' }; }
}

/** 只认 cache-compress；growth 事件不算压缩事件。永不抛。 */
export function isCompressEvent(value) {
  try { return isPlain(value) && rd(value, 'kind') === COMPRESS_EVENT_KIND; } catch { return false; }
}
