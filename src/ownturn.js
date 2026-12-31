/**
 * 第 6 层 · 她自己的回合（主动开口来源，core-153）。
 * 纯函数：零依赖、不读时钟、不写盘、不改入参、无分数、永不抛。
 * 提示只给事实与候选 refs；不催；无候选允许空回合；调度器不写 intention-created。
 */
import { leaveVerdict } from './speechgate.js';

export const OWN_TURN_PREFIX = '这一轮是你自己的。';
export const OWN_TURN_OPTIONS = Object.freeze(['her_say', 'her_recall', 'write_reflect', 'look', 'nothing']);
export const NUDGE_PATTERNS = Object.freeze(['你该说话了', '必须说话', '快说点什么', '必须开口', '必须完成', '必须回应']);
export const CANDIDATE_KINDS = Object.freeze([
  'open-plan', 'ongoing-interest', 'open-question', 'recent-relationship-event', 'expressed-intention',
]);
export const NO_CANDIDATE_REASONS = Object.freeze([
  'no-current-intention', 'not-suitable', 'scheduler-not-triggered', 'technical-failure',
]);
export const OWN_TURN_EVENTS = Object.freeze(['wake-opportunity', 'wake-context-selected', 'wake-outcome']);
export const SCHEDULER_MAY_CREATE_INTENTION = false;
export const OWN_TURN_DELIVERY_TARGET = 'owner-qq-private';
export const DEFAULT_MAX_CANDIDATES = 3;

const isNonEmptyString = (v) => typeof v === 'string' && v.length > 0;
function isPlainObject(v) {
  try {
    if (v === null || typeof v !== 'object') return false;
    const p = Object.getPrototypeOf(v);
    return p === Object.prototype || p === null;
  } catch { return false; }
}
function readBool(input, key) {
  try { return input[key] === true; } catch { return false; }
}
function readRecent(input) {
  try { const r = input.recentSelectedRefs; return Array.isArray(r) ? r : []; } catch { return []; }
}

/** 同一意愿去重窗口：ref 在 recentSelectedRefs 里时，只有新经历或明确继续才放行。永不抛。 */
export function dedupeAllow(input) {
  try {
    if (!isPlainObject(input)) return false;
    const ref = input.ref;
    if (!isNonEmptyString(ref)) return false;
    const recent = readRecent(input);
    if (!recent.includes(ref)) return true;
    return readBool(input, 'newExperience') || readBool(input, 'explicitContinue');
  } catch { return false; }
}

const badSelect = () => ({ ok: false, selected: null, refs: null, reason: 'bad-input' });
/** 从五类候选中挑本轮上下文；坏项/已关闭/去重窗口内跳过；无候选允许空回合。永不抛。 */
export function selectWakeContext(input) {
  try {
    if (!isPlainObject(input)) return badSelect();
    const candidates = input.candidates;
    if (!Array.isArray(candidates)) return badSelect();
    const recent = readRecent(input);
    const newExperience = readBool(input, 'newExperience');
    const explicitContinue = readBool(input, 'explicitContinue');
    let max = DEFAULT_MAX_CANDIDATES;
    try { const m = input.maxCandidates; if (Number.isInteger(m) && m > 0) max = m; } catch { /* 默认 */ }
    const selected = [];
    for (const c of candidates) {
      if (selected.length >= max) break;
      try {
        if (!isPlainObject(c)) continue;
        const kind = c.kind;
        if (!CANDIDATE_KINDS.includes(kind)) continue;
        const ref = c.ref;
        if (!isNonEmptyString(ref)) continue;
        if (c.state === 'closed') continue;
        if (c.stale === true) continue;
        if (!dedupeAllow({ ref, recentSelectedRefs: recent, newExperience, explicitContinue: explicitContinue || c.state === 'pending-reconfirm' || c.reopened === true })) continue;
        selected.push({ kind, ref });
      } catch { /* 坏项跳过 */ }
    }
    return { ok: true, selected, refs: selected.map((r) => r.ref), reason: selected.length ? 'candidates' : 'no-candidate' };
  } catch { return badSelect(); }
}

/** 本轮提示：只有「这一轮是你自己的。」+ 可选事实上下文；禁催词。永不抛。 */
export function buildOwnTurnContent(input = {}) {
  try {
    if (!isPlainObject(input)) return { ok: false, content: null, reason: 'bad-input' };
    const context = input.context;
    if (context === undefined || context === null || context === '') {
      return { ok: true, content: OWN_TURN_PREFIX, reason: null };
    }
    if (typeof context !== 'string') return { ok: false, content: null, reason: 'bad-context' };
    for (const p of NUDGE_PATTERNS) {
      if (context.includes(p)) return { ok: false, content: null, reason: 'nudge-not-allowed' };
    }
    return { ok: true, content: OWN_TURN_PREFIX + '\n' + context, reason: null };
  } catch { return { ok: false, content: null, reason: 'bad-input' }; }
}

/** 无候选四态（顺序固定：技术失败 → 调度未触发 → 无当前意愿 → 暂不适合）；全通过 null。永不抛。 */
export function classifyNoCandidate(input) {
  try {
    if (!isPlainObject(input)) return 'technical-failure';
    if (input.technicalFailed === true) return 'technical-failure';
    if (input.schedulerTriggered !== true) return 'scheduler-not-triggered';
    if (input.hasCandidates !== true) return 'no-current-intention';
    if (input.suitable !== true) return 'not-suitable';
    return null;
  } catch { return 'technical-failure'; }
}

const badEvent = (reason) => ({ ok: false, event: null, reason });
/** 调度事件记录（三事件之一），拒绝 intention-created；返回新对象。永不抛。 */
export function makeWakeEvent(input) {
  try {
    if (!isPlainObject(input)) return badEvent('bad-input');
    const type = input.type;
    if (typeof type !== 'string' || !OWN_TURN_EVENTS.includes(type)) return badEvent('bad-type');
    const triggerReason = input.triggerReason;
    if (!isNonEmptyString(triggerReason)) return badEvent('bad-trigger');
    const candidateRefs = [];
    try {
      const raw = input.candidateRefs;
      if (Array.isArray(raw)) {
        for (const r of raw) {
          try { if (typeof r === 'string') candidateRefs.push(r); } catch { /* 跳过 */ }
        }
      }
    } catch { /* 按空数组 */ }
    let outcome = null;
    try { const o = input.outcome; outcome = typeof o === 'string' ? o : null; } catch { /* null */ }
    let deliveryStatus = null;
    try { const d = input.deliveryStatus; deliveryStatus = typeof d === 'string' ? d : null; } catch { /* null */ }
    return {
      ok: true,
      event: { kind: 'wake-event', type, triggerReason, candidateRefs, outcome, deliveryStatus },
      reason: null,
    };
  } catch { return badEvent('bad-input'); }
}

/** F5：她自己的回合里直接写的字 → 主人 QQ 私聊；规则复用 speechgate.leaveVerdict（同 her_say）。永不抛。 */
export function ownTurnDelivery(input, policy) {
  try {
    if (!isPlainObject(input)) return { ok: false, allowed: false, reason: 'bad-input' };
    if (!isNonEmptyString(input.directText)) return { ok: false, allowed: false, reason: 'no-text' };
    const v = leaveVerdict({
      sentThisRound: input.sentThisRound,
      sinceLastContactMin: input.sinceLastOwnerMin,
      hour: input.hour,
      minute: input.minute,
    }, policy);
    return { ok: true, allowed: v.allowed, reason: v.reason };
  } catch { return { ok: false, allowed: false, reason: 'bad-input' }; }
}
