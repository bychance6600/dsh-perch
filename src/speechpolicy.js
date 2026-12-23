/**
 * 第 4 层 · 主动开口与私聊策略（core-135）。
 * 纯函数：零依赖、不读时钟、不改入参、无分数、永不抛。
 * 陌生人默认永不主动（strangerProactive=true 才放开）；冷却/配额/规则只算 deferred_by_policy（不等于她选择沉默）；
 * 平台失败记 blocked_by_platform（不记成她沉默）；被挡的文本不自动补发。
 */

export const DEFAULT_POLICY = Object.freeze({
  perRoundMax: 1,
  ownerCooldownMin: 30,
  othersCooldownMin: 60,
  groupDailyMax: 5,
  quietStartHour: 23,
  quietEndHour: 8,
  acquaintanceEnabled: false,
  strangerProactive: false,
  sisterEnabled: true,
  strangerDmEnabled: true,
  ownerExempt: true,
});

export const SPEECH_OUTCOMES = Object.freeze([
  'chosen_silence',
  'deferred_by_policy',
  'blocked_by_platform',
  'delivered',
  'delivery_unknown',
]);

export const AUTO_RESEND = false;

const TARGET_KINDS = Object.freeze(['owner', 'sister', 'acquaintance', 'stranger', 'group']);
const INT_KEYS = Object.freeze({
  perRoundMax: [1, 10],
  ownerCooldownMin: [15, 30],
  othersCooldownMin: [1, 1440],
  groupDailyMax: [0, 100],
  quietStartHour: [0, 23],
  quietEndHour: [0, 23],
  // G14：分钟精度可选覆盖（0..1439）；缺省回落 quietStartHour/quietEndHour。
  quietStartMin: [0, 1439],
  quietEndMin: [0, 1439],
});
const BOOL_KEYS = Object.freeze([
  'acquaintanceEnabled', 'strangerProactive', 'sisterEnabled', 'strangerDmEnabled', 'ownerExempt',
]);

const isObject = (v) => v !== null && typeof v === 'object';
const isFiniteNonNeg = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const badInput = () => ({ allowed: false, reason: 'bad-input' });

/** 从 DEFAULT 起逐键校验覆盖；不合法/缺/getter 抛 → 保持默认；返回新普通对象。永不抛。 */
export function resolvePolicy(overrides = {}) {
  const out = { ...DEFAULT_POLICY };
  try {
    if (!isObject(overrides)) return out;
    for (const [key, [lo, hi]] of Object.entries(INT_KEYS)) {
      try {
        const v = overrides[key];
        if (Number.isInteger(v) && v >= lo && v <= hi) out[key] = v;
      } catch { /* 保持默认 */ }
    }
    for (const key of BOOL_KEYS) {
      try {
        const v = overrides[key];
        if (typeof v === 'boolean') out[key] = v;
      } catch { /* 保持默认 */ }
    }
  } catch { /* 保持默认 */ }
  return out;
}

function isPlainObject(v) {
  if (!isObject(v)) return false;
  try { const proto = Object.getPrototypeOf(v); return proto === Object.prototype || proto === null; } catch { return false; }
}

function policyForVerdict(policy) {
  if (policy === undefined) return DEFAULT_POLICY;
  try {
    if (!isPlainObject(policy)) return null;
    const raw = {};
    for (const key of Object.keys(INT_KEYS)) raw[key] = policy[key];
    for (const key of BOOL_KEYS) raw[key] = policy[key];
    return resolvePolicy(raw);
  } catch { return null; }
}

/** 当前分钟（或小时）是否落在 [start, end) 的跨夜区间；start===end 视为空区间。 */
function inQuietHours(hour, start, end) {
  if (start === end) return false;
  return start < end ? hour >= start && hour < end : hour >= start || hour < end;
}
/** 静默边界取分钟字段（若合法）否则小时*60。 */
function quietBoundary(p, keyMin, keyHour) {
  const mm = p[keyMin];
  return Number.isInteger(mm) && mm >= 0 && mm <= 1439 ? mm : p[keyHour] * 60;
}

/** 能不能主动开口 → { allowed, reason }。坏 input/policy → bad-input。永不抛。 */
export function proactiveVerdict(input, policy = DEFAULT_POLICY) {
  try {
    if (!isObject(input)) return badInput();
    const p = policyForVerdict(policy);
    if (p === null) return badInput();
    const kind = input.targetKind;
    if (typeof kind !== 'string' || !TARGET_KINDS.includes(kind)) return badInput();
    if (kind === 'stranger' && p.strangerProactive !== true) return { allowed: false, reason: 'stranger-never' };
    if (kind === 'acquaintance' && p.acquaintanceEnabled !== true) return { allowed: false, reason: 'switch-off' };
    if (kind === 'sister' && p.sisterEnabled !== true) return { allowed: false, reason: 'switch-off' };
    const sent = input.sentThisRound;
    if (isFiniteNonNeg(sent) && sent >= p.perRoundMax) return { allowed: false, reason: 'per-round' };
    const hour = input.hour, minute = input.minute;
    if (hour !== undefined && (!Number.isInteger(hour) || hour < 0 || hour > 23)) return badInput();
    if (minute !== undefined && (!Number.isInteger(minute) || minute < 0 || minute > 1439)) return badInput();
    const curMin = minute !== undefined ? minute : (hour !== undefined ? hour * 60 : undefined);
    if (curMin !== undefined) {
      const exempt = kind === 'owner' && p.ownerExempt === true;
      if (!exempt && inQuietHours(curMin, quietBoundary(p, 'quietStartMin', 'quietStartHour'), quietBoundary(p, 'quietEndMin', 'quietEndHour'))) return { allowed: false, reason: 'quiet-hours' };
    }
    const since = input.sinceLastContactMin;
    if (isFiniteNonNeg(since)) {
      const cooldown = kind === 'owner' ? p.ownerCooldownMin : p.othersCooldownMin;
      if (since < cooldown) return { allowed: false, reason: 'cooldown' };
    }
    const groupSent = input.groupSentToday;
    if (kind === 'group' && isFiniteNonNeg(groupSent) && groupSent >= p.groupDailyMax) {
      return { allowed: false, reason: 'group-quota' };
    }
    return { allowed: true, reason: null };
  } catch { return badInput(); }
}

/** 一次主动表达的结果五态之一；坏 input / 缺有效 verdict → null。永不抛。 */
export function resolveSpeechOutcome(input) {
  try {
    if (!isObject(input)) return null;
    if (input.chosenSilence === true) return 'chosen_silence';
    const verdict = input.verdict;
    if (!isObject(verdict) || typeof verdict.allowed !== 'boolean') return null;
    if (verdict.allowed === false) return 'deferred_by_policy';
    const send = input.send;
    const ok = isObject(send) ? send.ok : undefined;
    if (input.platformBlocked === true || ok === false) return 'blocked_by_platform';
    if (ok === true && send.confirmed === true) return 'delivered';
    return 'delivery_unknown';
  } catch { return null; }
}

/** 陌生人私聊开关：仅普通对象且 policy.strangerDmEnabled === true 才放行；不传参用 DEFAULT_POLICY。永不抛。 */
export function canAcceptStrangerDm(policy = DEFAULT_POLICY) {
  try {
    if (policy === DEFAULT_POLICY) return policy.strangerDmEnabled === true;
    if (!isPlainObject(policy)) return false;
    return policy.strangerDmEnabled === true;
  } catch { return false; }
}
