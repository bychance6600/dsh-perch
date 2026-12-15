/**
 * core-174 第 4 层·补丁 11/12 事件纯构造：
 * 纯函数；零依赖；永不抛；不改入参；不读时钟；无 score。
 * 只定事件形状（含隐私标注与参数变更记录）；真实落账/写入/隐私规则执行归集成层。
 */
const F = Object.freeze;
export const SPEECH_EVENT_TYPES = F(['speech-intent', 'speech-suppressed', 'delivery-attempt', 'delivery-result']);
export const SPEECH_OUTCOMES = F(['chosen_silence', 'deferred_by_policy', 'blocked_by_platform', 'delivered', 'delivery_unknown']);
export const CONTACT_EVENT_TYPES = F([
  'contact-consent', 'contact-stop-requested', 'contact-resumed',
  'delivery-corrected', 'interaction-repair-proposed', 'interaction-repair-response',
]);
export const SPEECH_EVENTS_PRIVACY = true;
export const POLICY_CHANGE_KIND = 'speech-policy-change';

const isObj = (v) => {
  if (v === null || typeof v !== 'object') return false;
  try {
    const p = Object.getPrototypeOf(v);
    return p === Object.prototype || p === null;
  } catch { return false; }
};
const THROW = Symbol('throw');
const read = (o, k) => { try { return o[k]; } catch { return THROW; } };
const isStr = (v) => typeof v === 'string';
const nonEmpty = (v) => isStr(v) && v.length > 0;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isTurn = (v) => isNum(v) && Number.isInteger(v) && v >= 0;
const isTime = (v) => nonEmpty(v) || isNum(v);
const isPolicyVersion = (v) => nonEmpty(v) || (isNum(v) && v >= 0);
const isValue = (v) => isStr(v) || isNum(v) || typeof v === 'boolean' || v === null;
/** 普通对象浅拷贝；拷贝中 getter 抛错返回 undefined。 */
const shallowCopy = (v) => { try { return { ...v }; } catch { return undefined; } };

export function isSpeechOutcome(outcome) {
  try { return typeof outcome === 'string' && SPEECH_OUTCOMES.includes(outcome); } catch { return false; }
}

export function makeSpeechEvent(input) {
  const bad = (reason) => ({ ok: false, event: null, reason });
  try {
    if (!isObj(input)) return bad('bad-input');
    const type = read(input, 'type');
    if (!isStr(type) || !SPEECH_EVENT_TYPES.includes(type)) return bad('bad-type');
    const target = read(input, 'target');
    if (!nonEmpty(target)) return bad('bad-target');
    const channel = read(input, 'channel');
    if (!nonEmpty(channel)) return bad('bad-channel');
    const rule = read(input, 'rule');
    if (!nonEmpty(rule)) return bad('bad-rule');
    const policyVersion = read(input, 'policyVersion');
    if (!isPolicyVersion(policyVersion)) return bad('bad-policyVersion');
    const turn = read(input, 'turn');
    if (!isTurn(turn)) return bad('bad-turn');
    const rawOutcome = read(input, 'outcome');
    if (rawOutcome !== undefined && !isSpeechOutcome(rawOutcome)) return bad('bad-outcome');
    const outcome = rawOutcome === undefined ? null : rawOutcome;
    const rawReceipt = read(input, 'receipt');
    let receipt = null;
    if (rawReceipt !== undefined && rawReceipt !== null) {
      if (!isObj(rawReceipt)) return bad('bad-receipt');
      receipt = shallowCopy(rawReceipt);
      if (receipt === undefined) return bad('bad-receipt');
    }
    return {
      ok: true,
      event: { kind: type, type, target, channel, rule, policyVersion, turn, outcome, receipt, privacy: SPEECH_EVENTS_PRIVACY },
      reason: null,
    };
  } catch { return bad('bad-input'); }
}

export function makeContactEvent(input) {
  const bad = (reason) => ({ ok: false, event: null, reason });
  try {
    if (!isObj(input)) return bad('bad-input');
    const type = read(input, 'type');
    if (!isStr(type) || !CONTACT_EVENT_TYPES.includes(type)) return bad('bad-type');
    const actor = read(input, 'actor');
    if (!nonEmpty(actor)) return bad('bad-actor');
    const ts = read(input, 'ts');
    if (!isTime(ts)) return bad('bad-ts');
    const rawTurn = read(input, 'turn');
    if (rawTurn !== undefined && !isTurn(rawTurn)) return bad('bad-turn');
    const turn = rawTurn === undefined ? null : rawTurn;
    const rawDetail = read(input, 'detail');
    let detail = null;
    if (rawDetail !== undefined && rawDetail !== null) {
      if (!isObj(rawDetail)) return bad('bad-detail');
      detail = shallowCopy(rawDetail);
      if (detail === undefined) return bad('bad-detail');
    }
    return {
      ok: true,
      event: { kind: type, type, actor, ts, turn, detail },
      reason: null,
    };
  } catch { return bad('bad-input'); }
}

export function makePolicyChangeRecord(input) {
  const bad = (reason) => ({ ok: false, record: null, reason });
  try {
    if (!isObj(input)) return bad('bad-input');
    const actor = read(input, 'actor');
    if (!nonEmpty(actor)) return bad('bad-actor');
    const effectiveAt = read(input, 'effectiveAt');
    if (!isTime(effectiveAt)) return bad('bad-effectiveAt');
    const param = read(input, 'param');
    if (!nonEmpty(param)) return bad('bad-param');
    const value = read(input, 'value');
    if (!isValue(value)) return bad('bad-value');
    return {
      ok: true,
      record: { kind: POLICY_CHANGE_KIND, actor, effectiveAt, param, value },
      reason: null,
    };
  } catch { return bad('bad-input'); }
}
