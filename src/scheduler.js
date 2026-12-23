/**
 * 第 6 层 · 调度（core-151）。纯函数：零依赖、不读时钟、不改入参、无分数、永不抛。
 * 随机排期（同 seed 确定性）；窗口/次数/最小间隔/忙闲/主人活动/晚间总结闸门；
 * 歇一天三段链路：她发起 requestRest → 主人裁决 decideRest → 调度器读 isRestDay 跳过。
 */
export const DEFAULT_POLICY = Object.freeze({
  window: Object.freeze({ start: 480, end: 1380 }),
  wakesPerDay: 4, minGapMin: 45, ownerActiveWindowMin: 30, eveningSummary: true,
});
export const REST_STATUS = Object.freeze(['pending', 'approved', 'declined']);
export const WAKE_WHY = Object.freeze([
  'due', 'evening-summary', 'rest-day', 'outside-window', 'daily-limit',
  'min-gap', 'busy', 'owner-active', 'not-scheduled', 'bad-input',
]);
export const REST_MARKER = Object.freeze({ rest: true });
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const isObj = (v) => { try { return v !== null && typeof v === 'object' && !Array.isArray(v); } catch { return false; } };
const isIntIn = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const isFiniteNum = (v) => typeof v === 'number' && Number.isFinite(v);
/** G13：作息窗口是否包含该分钟。start<end 当日区间；start>end 跨夜（[start,24:00)∪[0,end)）；start===end 全天。 */
export function scheduleWindowContains(window, minute) {
  try {
    if (!isObj(window) || !isIntIn(minute, 0, 1439)) return false;
    const s = window.start, e = window.end;
    if (!isIntIn(s, 0, 1439) || !isIntIn(e, 0, 1440)) return false;
    if (s === e) return true;
    if (s < e) return minute >= s && minute < e;
    return minute >= s || minute < e;
  } catch { return false; }
}
/** G13：作息窗口长度（分钟）。start===end 视为全天 1440。 */
export function scheduleWindowMinutes(window) {
  try {
    if (!isObj(window)) return 0;
    const s = window.start, e = window.end;
    if (!isIntIn(s, 0, 1439) || !isIntIn(e, 0, 1440)) return 0;
    if (s === e) return 1440;
    return s < e ? e - s : 1440 - s + e;
  } catch { return 0; }
}
/** G13：窗口最后一个分钟（晚间总结用；与 start<end 旧口径兼容）。 */
export function scheduleWindowLastMinute(window) {
  try {
    if (!isObj(window) || !isIntIn(window.end, 0, 1440)) return 1439;
    const e = window.end === 0 ? 1440 : window.end;
    return (e - 1) % 1440;
  } catch { return 1439; }
}
/** 从 DEFAULT 起逐键校验覆盖；坏值/缺/getter 抛 → 该键保持默认；新对象（window 也是新对象）。永不抛。 */
export function resolveSchedulePolicy(overrides = {}) {
  const out = {
    window: { start: DEFAULT_POLICY.window.start, end: DEFAULT_POLICY.window.end },
    wakesPerDay: DEFAULT_POLICY.wakesPerDay, minGapMin: DEFAULT_POLICY.minGapMin,
    ownerActiveWindowMin: DEFAULT_POLICY.ownerActiveWindowMin, eveningSummary: DEFAULT_POLICY.eveningSummary,
  };
  if (!isObj(overrides)) return out;
  try {
    const w = overrides.window;
    if (isObj(w)) {
      const start = w.start; const end = w.end;
      // G13：允许 start===end（全天）与 start>end（跨夜）。
      if (isIntIn(start, 0, 1439) && isIntIn(end, 0, 1440)) out.window = { start, end };
    }
  } catch { /* 保持默认 */ }
  try { const v = overrides.wakesPerDay; if (isIntIn(v, 0, 4)) out.wakesPerDay = v; } catch { /* 默认 */ }
  try { const v = overrides.minGapMin; if (isIntIn(v, 1, 720)) out.minGapMin = v; } catch { /* 默认 */ }
  try { const v = overrides.ownerActiveWindowMin; if (isIntIn(v, 1, 240)) out.ownerActiveWindowMin = v; } catch { /* 默认 */ }
  try { const v = overrides.eveningSummary; if (typeof v === 'boolean') out.eveningSummary = v; } catch { /* 默认 */ }
  return out;
}
/** FNV-1a 32 位字符串 hash。 */
function hashSeed(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i += 1) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}
/** mulberry32：确定性 PRNG，返回 [0,1)。 */
function mulberry32(a) {
  let t = a >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}
/** 一天排期：seed 非空串或有限数；slots 整数分钟、窗内升序、相邻差 ≥ minGapMin、随机不均匀。永不抛。 */
export function scheduleDay(input) {
  try {
    if (!isObj(input)) return { ok: false, slots: null, reason: 'bad-input' };
    const seed = input.seed;
    const seedOk = (typeof seed === 'string' && seed.length > 0) || isFiniteNum(seed);
    if (!seedOk) return { ok: false, slots: null, reason: 'bad-seed' };
    const p = resolveSchedulePolicy(input);
    const { start } = p.window;
    // G13：跨夜/全天窗口按从 start 起的连续分钟轴排期（可能超过 1440），最后折回当天 0–1439。
    const len = scheduleWindowMinutes(p.window);
    const end = start + len;
    if (len <= 0) return { ok: true, slots: [], reason: null };
    // 半开区间 [start,end) 内最多能放的槽数；L 恰为 minGap 整数倍时比卡面公式少 1，否则与卡面公式一致
    const fit = Math.max(1, Math.floor((end - 1 - start) / p.minGapMin) + 1);
    const count = Math.min(p.wakesPerDay, fit);
    if (count === 0) return { ok: true, slots: [], reason: null };
    const rng = mulberry32(hashSeed((typeof seed === 'number' ? 'n:' : 's:') + String(seed)));
    // slack：在保证最小间隔与 end 开区间的前提下可随机挪动的分钟总数
    const slack = Math.max(0, end - 1 - start - (count - 1) * p.minGapMin);
    const cuts = [];
    for (let i = 0; i < count; i += 1) cuts.push(Math.floor(rng() * (slack + 1)));
    cuts.sort((a, b) => a - b);
    const slots = [start + cuts[0]];
    for (let i = 1; i < count; i += 1) slots.push(slots[i - 1] + p.minGapMin + (cuts[i] - cuts[i - 1]));
    return { ok: true, slots: slots.map((m) => m % 1440).sort((a, b) => a - b), reason: null };
  } catch {
    return { ok: false, slots: null, reason: 'bad-input' };
  }
}
/** minute 是整数且 slots 数组含该分钟 → true；坏 → false。永不抛。 */
export function isDue(slots, minute) {
  try { return Number.isInteger(minute) && Array.isArray(slots) && slots.includes(minute); } catch { return false; }
}
/** 歇一天·第一段：只能她发起 → { ok, request, reason }。永不抛。 */
export function requestRest(input) {
  try {
    if (!isObj(input)) return { ok: false, request: null, reason: 'bad-input' };
    const day = input.day;
    if (typeof day !== 'string' || !DAY_RE.test(day)) return { ok: false, request: null, reason: 'bad-day' };
    if (input.by !== 'her') return { ok: false, request: null, reason: 'not-her' };
    const reason = input.reason;
    if (!(reason === null || (typeof reason === 'string' && reason.length > 0))) {
      return { ok: false, request: null, reason: 'bad-input' };
    }
    return { ok: true, request: { day, by: 'her', reason, status: 'pending' }, reason: null };
  } catch {
    return { ok: false, request: null, reason: 'bad-input' };
  }
}
/** 歇一天·第二段：只能主人裁决 pending 请求 → { ok, status, marker, reason }。永不抛。 */
export function decideRest(request, decision) {
  try {
    if (!isObj(request) || request.status !== 'pending' || request.by !== 'her'
      || typeof request.day !== 'string' || !DAY_RE.test(request.day)) {
      return { ok: false, status: null, marker: null, reason: 'bad-request' };
    }
    let by; let approve;
    try {
      if (isObj(decision)) { by = decision.by; approve = decision.approve; }
    } catch {
      return { ok: false, status: null, marker: null, reason: 'not-owner' };
    }
    if (by !== 'owner') return { ok: false, status: null, marker: null, reason: 'not-owner' };
    if (approve === true) {
      return { ok: true, status: 'approved', marker: { day: request.day, rest: true }, reason: null };
    }
    return { ok: true, status: 'declined', marker: null, reason: null };
  } catch {
    return { ok: false, status: null, marker: null, reason: 'bad-request' };
  }
}
/** 歇一天·第三段：调度器每天读标记 → 任一 { day===day, rest===true } → true；坏 → false。永不抛。 */
export function isRestDay(markers, day) {
  try {
    if (typeof day !== 'string' || !DAY_RE.test(day) || !Array.isArray(markers)) return false;
    for (let i = 0; i < markers.length; i += 1) {
      try {
        const m = markers[i];
        if (!isObj(m)) continue;
        const md = m.day; const rest = m.rest;
        if (typeof md === 'string' && DAY_RE.test(md) && md === day && rest === true) return true;
      } catch { /* 跳过坏项 */ }
    }
    return false;
  } catch {
    return false;
  }
}
/** 该不该叫醒 → { ok, wake, why }。顺序固定；坏 input → bad-input（fail-closed）。永不抛。 */
export function shouldWake(input, policy) {
  try {
    if (!isObj(input)) return { ok: false, wake: false, why: 'bad-input' };
    const p = resolveSchedulePolicy(policy);
    if (p.wakesPerDay === 0) return { ok: true, wake: false, why: 'daily-limit' };
    if (input.isRestDay === true) return { ok: true, wake: false, why: 'rest-day' };
    const minute = input.minute;
    if (!isIntIn(minute, 0, 1439)) return { ok: false, wake: false, why: 'bad-input' };
    if (!scheduleWindowContains(p.window, minute)) return { ok: true, wake: false, why: 'outside-window' };
    const wakesToday = input.wakesToday;
    if (isFiniteNum(wakesToday) && wakesToday >= 0 && wakesToday >= p.wakesPerDay) {
      return { ok: true, wake: false, why: 'daily-limit' };
    }
    const last = input.lastWakeMinute;
    if (isFiniteNum(last)) {
      const gap = minute - last;
      if (gap >= 0 && gap < p.minGapMin) return { ok: true, wake: false, why: 'min-gap' };
    }
    if (input.busy === true) return { ok: true, wake: false, why: 'busy' };
    const active = input.ownerActiveMinAgo;
    if (isFiniteNum(active) && active >= 0 && active < p.ownerActiveWindowMin) {
      return { ok: true, wake: false, why: 'owner-active' };
    }
    if (input.scheduled === true) return { ok: true, wake: true, why: 'due' };
    if (input.eveningSummary === true && p.eveningSummary === true) {
      return { ok: true, wake: true, why: 'evening-summary' };
    }
    return { ok: true, wake: false, why: 'not-scheduled' };
  } catch {
    return { ok: false, wake: false, why: 'bad-input' };
  }
}
