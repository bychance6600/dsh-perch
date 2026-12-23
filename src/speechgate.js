/**
 * 第 4 层 · her_say 群投递七条判据 + 留话形态（core-141）。
 * 纯函数：零依赖、不读时钟、不写盘、不改入参、无分数、永不抛。
 * 被政策挡下只记 speech-suppressed（outcome 恒 deferred_by_policy）。
 */
import { resolvePolicy, proactiveVerdict } from './speechpolicy.js';
import { PARTICIPATION_LEVELS } from './groupgate.js';

export const GROUP_DELIVERY_RULES = Object.freeze([
  'whitelist', 'participation', 'cooldown', 'quota', 'quiet-hours', 'per-round', 'no-stranger-mention',
]);
export const GROUP_COOLDOWN_MIN = 10;
export const SUPPRESSED_EVENT = 'speech-suppressed';
export const LEAVE_FORM = Object.freeze({ kind: 'sticky-note', surface: 'ui', tool: 'perch_say', to: 'owner', async: true, inbox: false });
export const LEAVE_EVENT_TYPES = Object.freeze(['speech-intent', 'delivery-attempt', 'delivery-result']);

const isObject = (v) => v !== null && typeof v === 'object';
const isFiniteNonNeg = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const bad = () => ({ allowed: false, reason: 'bad-input' });
function isPlainObject(v) {
  if (!isObject(v)) return false;
  try { const p = Object.getPrototypeOf(v); return p === Object.prototype || p === null; } catch { return false; }
}

const POLICY_KEYS = Object.freeze([
  'perRoundMax', 'ownerCooldownMin', 'othersCooldownMin', 'groupDailyMax', 'quietStartHour', 'quietEndHour', 'quietStartMin', 'quietEndMin',
  'acquaintanceEnabled', 'strangerProactive', 'sisterEnabled', 'strangerDmEnabled', 'ownerExempt', 'groupCooldownMin',
]);

/** 在 DEFAULT/resolvePolicy 之上补 groupCooldownMin（1..1440 整数，否则 10）；返回新对象，永不抛。 */
export function resolveGroupPolicy(overrides = {}) {
  let base;
  try { base = resolvePolicy(overrides); } catch { base = resolvePolicy(); }
  const out = { ...base };
  let cd = GROUP_COOLDOWN_MIN;
  try {
    if (isObject(overrides)) {
      const v = overrides.groupCooldownMin;
      if (Number.isInteger(v) && v >= 1 && v <= 1440) cd = v;
    }
  } catch { /* 保持默认 */ }
  out.groupCooldownMin = cd;
  return out;
}

function inQuietHours(hour, start, end) {
  if (start === end) return false;
  return start < end ? hour >= start && hour < end : hour >= start || hour < end;
}

/** 规则表：由 GROUP_DELIVERY_RULES 按序驱动，返回 null 表示本条不命中（继续下一条）。 */
const RULE_FNS = Object.freeze({
  whitelist: (i) => (i.whitelisted !== true ? { allowed: false, reason: 'not-whitelisted' } : null),
  participation: (i) => (
    !PARTICIPATION_LEVELS.includes(i.participation)
      ? { allowed: false, reason: 'bad-input' }
      : (i.participation === 'quiet' ? { allowed: false, reason: 'participation-quiet' } : null)
  ),
  cooldown: (i, p) => (
    isFiniteNonNeg(i.sinceLastGroupMin) && i.sinceLastGroupMin < p.groupCooldownMin
      ? { allowed: false, reason: 'group-cooldown' } : null
  ),
  quota: (i, p) => (
    isFiniteNonNeg(i.groupSentToday) && i.groupSentToday >= p.groupDailyMax
      ? { allowed: false, reason: 'group-quota' } : null
  ),
  'quiet-hours': (i, p) => {
    const h = i.hour, m = i.minute;
    if (h !== undefined && (!Number.isInteger(h) || h < 0 || h > 23)) return { allowed: false, reason: 'bad-input' };
    if (m !== undefined && (!Number.isInteger(m) || m < 0 || m > 1439)) return { allowed: false, reason: 'bad-input' };
    const curMin = m !== undefined ? m : (h !== undefined ? h * 60 : undefined);
    if (curMin === undefined) return null;
    const start = Number.isInteger(p.quietStartMin) && p.quietStartMin >= 0 && p.quietStartMin <= 1439 ? p.quietStartMin : p.quietStartHour * 60;
    const end = Number.isInteger(p.quietEndMin) && p.quietEndMin >= 0 && p.quietEndMin <= 1439 ? p.quietEndMin : p.quietEndHour * 60;
    return inQuietHours(curMin, start, end) ? { allowed: false, reason: 'quiet-hours' } : null;
  },
  'per-round': (i, p) => (
    isFiniteNonNeg(i.sentThisRound) && i.sentThisRound >= p.perRoundMax
      ? { allowed: false, reason: 'per-round' } : null
  ),
  'no-stranger-mention': (i) => (i.mentionStrangers === true ? { allowed: false, reason: 'mentions-stranger' } : null),
});

/** 群主动投递七条判据：全过 { allowed:true, reason:null }，否则 { allowed:false, reason }。永不抛。 */
export function groupDeliveryVerdict(input, policy) {
  try {
    if (!isPlainObject(input)) return bad();
    let raw = {};
    if (policy !== undefined) {
      if (!isPlainObject(policy)) return bad();
      raw = {};
      for (const key of POLICY_KEYS) raw[key] = policy[key];
    }
    const p = resolveGroupPolicy(raw);
    const snap = {
      whitelisted: input.whitelisted,
      participation: input.participation,
      sinceLastGroupMin: input.sinceLastGroupMin,
      groupSentToday: input.groupSentToday,
      hour: input.hour,
      minute: input.minute,
      sentThisRound: input.sentThisRound,
      mentionStrangers: input.mentionStrangers,
    };
    for (const rule of GROUP_DELIVERY_RULES) {
      const decide = RULE_FNS[rule];
      if (typeof decide !== 'function') continue;
      const out = decide(snap, p);
      if (out !== null) return out;
    }
    return { allowed: true, reason: null };
  } catch { return bad(); }
}

/** 被政策挡下 → speech-suppressed 记录对象（outcome 恒 deferred_by_policy）；放行/坏 verdict → null。永不抛。 */
export function suppressedRecord(verdict, meta = {}) {
  try {
    if (!isObject(verdict)) return null;
    if (verdict.allowed !== false) return null;
    let reason = 'bad-input';
    try {
      const r = verdict.reason;
      if (typeof r === 'string' && r) reason = r;
    } catch { reason = 'bad-input'; }
    let groupId = null;
    let ts = null;
    try {
      if (isObject(meta)) {
        try { const g = meta.groupId; if (typeof g === 'string' && g.trim().length > 0) groupId = g; } catch { /* null */ }
        try { const t = meta.ts; if (typeof t === 'string') ts = t; } catch { /* null */ }
      }
    } catch { /* null */ }
    return { kind: SUPPRESSED_EVENT, reasonCode: reason, outcome: 'deferred_by_policy', groupId, ts };
  } catch { return null; }
}

/** 留话 = her_say to=owner 形态，走 proactiveVerdict({ targetKind:'owner', ... })，策略行为与 135 一致。永不抛。 */
export function leaveVerdict(input, policy) {
  try {
    if (!isPlainObject(input)) return bad();
    const payload = {
      targetKind: 'owner',
      sentThisRound: input.sentThisRound,
      sinceLastContactMin: input.sinceLastContactMin,
      hour: input.hour,
      minute: input.minute,
    };
    return proactiveVerdict(payload, policy === undefined ? undefined : policy);
  } catch { return bad(); }
}

/** LEAVE_FORM 的浅拷贝新对象。永不抛。 */
export function leaveShape() {
  return { ...LEAVE_FORM };
}
