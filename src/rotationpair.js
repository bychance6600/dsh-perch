/** 第 8 层 · 补丁 17 换房连续性（core-170）：纯函数，永不抛、只读、不改入参、不读时钟；无 score。 */

export const CONTINUITY_DIMENSIONS = Object.freeze(['unclosed', 'audienceAcl', 'factType', 'emotionalContinuity', 'boundaryContinuity', 'crossScopeIsolation']);
export const CONTINUITY_THRESHOLDS = Object.freeze({ unclosed: 0.98, audienceAcl: 0.98, factType: 0.98, criticalOmissionsMax: 0 });
export const BOUNDARY_REQUIRES = Object.freeze(['closing', 'questionAnswered', 'noPendingActions']);
export const BOUNDARY_STATUSES = Object.freeze(['natural', 'not-natural', 'unknown']);
export const ROTATION_PHASES = Object.freeze(['proposed', 'started', 'completed', 'failed']);
export const ROTATION_EVENT_PREFIX = 'rotation-';
export const CONTINUITY_ISSUE_KIND = 'continuity_issue';

const THRESHOLD_SLACK = 1e-9;

const isPlain = (v) => {
  try {
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
    const p = Object.getPrototypeOf(v);
    return p === Object.prototype || p === null;
  } catch { return false; }
};
const nonEmptyStr = (v) => typeof v === 'string' && v.length > 0;

/** 自然边界：三布尔全 true 才 natural；任一 false → not-natural；缺/非布尔 → unknown（允许延后）。 */
export function naturalBoundary(input) {
  try {
    if (!isPlain(input)) return { ok: false, boundary: 'unknown', missing: null, reason: 'bad-input' };
    const missing = [];
    const values = [];
    for (const k of BOUNDARY_REQUIRES) {
      const v = input[k];
      if (typeof v === 'boolean') values.push(v);
      else missing.push(k);
    }
    if (missing.length > 0) return { ok: true, boundary: 'unknown', missing, reason: 'missing-info' };
    return { ok: true, boundary: values.every(Boolean) ? 'natural' : 'not-natural', missing: [], reason: null };
  } catch { return { ok: false, boundary: 'unknown', missing: null, reason: 'bad-input' }; }
}

/** 模型建议换房：refs 至少一个非空串元素（不去重），reason 非空串。 */
export function rotationSuggestion(input) {
  try {
    if (!isPlain(input)) return { ok: false, valid: false, reason: 'bad-input' };
    const refs = input.refs;
    if (!Array.isArray(refs) || !refs.some((r) => nonEmptyStr(r))) return { ok: true, valid: false, reason: 'missing-refs' };
    if (!nonEmptyStr(input.reason)) return { ok: true, valid: false, reason: 'missing-reason' };
    return { ok: true, valid: true, reason: null };
  } catch { return { ok: false, valid: false, reason: 'bad-input' }; }
}

const badPairEval = () => ({ ok: false, pass: false, metrics: null, failed: ['bad-input'], reason: 'bad-input' });

/** 成对评测：三项准确率 ≥0.98 且关键遗漏总计 0 才 pass；其余三维只出 metrics。 */
export function pairEvaluation(input) {
  try {
    if (!isPlain(input)) return badPairEval();
    const pairs = input.pairs;
    if (!Array.isArray(pairs) || pairs.length === 0) return badPairEval();
    const trues = {};
    for (const d of CONTINUITY_DIMENSIONS) trues[d] = 0;
    let criticalOmissions = 0;
    for (let i = 0; i < pairs.length; i += 1) {
      const pair = pairs[i];
      if (!isPlain(pair)) return badPairEval();
      const checks = pair.checks;
      if (!isPlain(checks)) return badPairEval();
      for (const d of CONTINUITY_DIMENSIONS) {
        const c = checks[d];
        if (typeof c !== 'boolean') return badPairEval();
        if (c) trues[d] += 1;
      }
      const omit = pair.criticalOmissions === undefined ? 0 : pair.criticalOmissions;
      if (!Number.isInteger(omit) || omit < 0) return badPairEval();
      criticalOmissions += omit;
    }
    const metrics = { pairs: pairs.length };
    for (const d of CONTINUITY_DIMENSIONS) metrics[d] = trues[d] / pairs.length;
    metrics.criticalOmissions = criticalOmissions;
    const failed = [];
    for (const d of CONTINUITY_DIMENSIONS) {
      const limit = CONTINUITY_THRESHOLDS[d];
      if (typeof limit === 'number' && metrics[d] < limit - THRESHOLD_SLACK) failed.push(d);
    }
    if (criticalOmissions > CONTINUITY_THRESHOLDS.criticalOmissionsMax) failed.push('critical-omissions');
    const pass = failed.length === 0;
    return { ok: true, pass, metrics, failed, reason: pass ? null : 'below-threshold' };
  } catch { return badPairEval(); }
}

const badGuard = () => ({ ok: false, pass: false, violations: null, reason: 'bad-input' });

/** 未闭合情境不得被标成 natural；违规项给出 {id, judged}。 */
export function unclosedNaturalGuard(input) {
  try {
    if (!isPlain(input)) return badGuard();
    const cases = input.cases;
    if (!Array.isArray(cases) || cases.length === 0) return badGuard();
    const violations = [];
    for (let i = 0; i < cases.length; i += 1) {
      const item = cases[i];
      if (!isPlain(item)) return badGuard();
      const rawId = item.id;
      const id = rawId === undefined ? null : rawId;
      if (id !== null && !nonEmptyStr(id)) return badGuard();
      const judged = item.judged;
      if (!BOUNDARY_STATUSES.includes(judged)) return badGuard();
      if (judged === 'natural') violations.push({ id, judged });
    }
    const pass = violations.length === 0;
    return { ok: true, pass, violations, reason: pass ? null : 'unclosed-marked-natural' };
  } catch { return badGuard(); }
}

const badFailClosed = () => ({ ok: false, action: 'continue-old', canProvision: false, reason: 'bad-input' });

/** fail-closed：缺必要信息 → 继续旧会话、不建新会话；无缺 → proceed。 */
export function failClosedVerdict(input) {
  try {
    if (!isPlain(input)) return badFailClosed();
    const missing = input.missing;
    if (!Array.isArray(missing)) return badFailClosed();
    for (let i = 0; i < missing.length; i += 1) {
      if (typeof missing[i] !== 'string') return badFailClosed();
    }
    if (missing.length > 0) return { ok: true, action: 'continue-old', canProvision: false, reason: 'missing-info' };
    return { ok: true, action: 'proceed', canProvision: true, reason: null };
  } catch { return badFailClosed(); }
}

const badEvent = (reason) => ({ ok: false, event: null, reason });

/** 换房事件：rotation-<phase>，含触发/边界依据/快照 refs/新旧 session/epoch/评测（浅拷贝）。 */
export function rotationEvent(input) {
  try {
    if (!isPlain(input)) return badEvent('bad-input');
    const phase = input.phase;
    if (!ROTATION_PHASES.includes(phase)) return badEvent('bad-phase');
    const trigger = input.trigger;
    if (!nonEmptyStr(trigger)) return badEvent('bad-trigger');
    const boundaryBasis = input.boundaryBasis;
    if (boundaryBasis !== null && typeof boundaryBasis !== 'string') return badEvent('bad-boundaryBasis');
    const rawRefs = input.snapshotRefs;
    if (!Array.isArray(rawRefs)) return badEvent('bad-snapshotRefs');
    const snapshotRefs = [];
    for (let i = 0; i < rawRefs.length; i += 1) {
      const ref = rawRefs[i];
      if (typeof ref !== 'string') return badEvent('bad-snapshotRefs');
      snapshotRefs.push(ref);
    }
    const oldSession = input.oldSession;
    const newSession = input.newSession;
    const isSession = (s) => s === null || typeof s === 'string';
    if (!isSession(oldSession) || !isSession(newSession)) return badEvent('bad-sessions');
    const epoch = input.epoch;
    const isEpoch = (e) => (typeof e === 'number' && Number.isFinite(e)) || nonEmptyStr(e);
    if (!isEpoch(epoch)) return badEvent('bad-epoch');
    const evaluation = input.evaluation;
    if (evaluation !== null && !isPlain(evaluation)) return badEvent('bad-evaluation');
    const event = {
      kind: ROTATION_EVENT_PREFIX + phase, phase, trigger, boundaryBasis, snapshotRefs, oldSession, newSession, epoch,
      evaluation: evaluation === null ? null : { ...evaluation },
    };
    return { ok: true, event, reason: null };
  } catch { return badEvent('bad-input'); }
}
