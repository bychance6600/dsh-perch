/**
 * 集成层 · 调度 tick（core-192）。纯函数：零依赖、不读时钟、不写盘、不改入参、永不抛。
 * planDay / tickWake（领取）/ wake 三事件 / interrupted 补写 / preFollowupRecheck / 取上下文 / 逛一屏结算。
 * 不启动定时器、不真调 agent.followup（归宿主集成）；调度只给机会不造话题。
 */
import { DEFAULT_POLICY, resolveSchedulePolicy, scheduleDay } from './scheduler.js';
import { selectWakeContext } from './ownturn.js';
import { settleRoam, normalizeState } from './sourcepolicy.js';
import { readSettings } from './settingsschema.js';

export const WAKE_OUTCOMES = Object.freeze(['ok', 'interrupted', 'abandoned', 'timeout']);
export const FALLBACK_TS = '1970-01-01T00:00:00.000Z';
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/, TZ_RE = /(?:Z|[+-]\d{2}:\d{2})$/;
const isObj = (v) => { try { return v !== null && typeof v === 'object' && !Array.isArray(v); } catch { return false; } };
const str = (v) => typeof v === 'string' && v !== '';
const normTs = (ts) => {
  try {
    if (typeof ts === 'number' && Number.isFinite(ts)) return new Date(ts).toISOString();
    if (typeof ts === 'string' && TZ_RE.test(ts) && !Number.isNaN(Date.parse(ts))) return ts;
  } catch { /* 坏时间 */ }
  return null;
};
/** 字段齐全、可通过 event.js validateEvent 的账本事件（19 字段都在场）。 */
function ledgerEvent(type, id, ts, body, refs, tags) {
  return { seq: null, id, turn_id: 'scheduler', type, ts, recorded_at: ts, body, body_hash: null, refs, tags, fidelity: 'original',
    source: { kind: 'system', person_id: null }, audience: { kind: 'owner', id: null }, inferred: false, taint: null,
    taint_refs: [], prev_hash: null, self_hash: null, action: null };
}
/** 'HH:MM' → 当天分钟数（00:00 → 0，23:59 → 1439）；非字符串/格式不对 → null。永不抛。 */
function hhmmToMinute(v) {
  try {
    if (typeof v !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) return null;
    return Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5));
  } catch { return null; }
}
/**
 * A15（A4 余项）：真实设置 → 调度 policy。只读 day 组（windowStart/windowEnd/wakesPerDay/minGapMin/ownerActiveWindowMin/eveningSummary）；
 * 入参可以是 settingsstore.readSettingsStore 的 settings、readSettings 的归一出参或原始 config.json 对象（先经 readSettings 归一，坏值回落默认）。
 * world 组的同名 windowStart/windowEnd 不参与。windowEnd <= windowStart（如 00:00 或跨夜）→ 整个 window 回落默认（resolveSchedulePolicy 既有口径），
 * 其余字段各自生效；缺/坏入参 → DEFAULT_POLICY 等价策略。返回新对象，不改入参；永不抛。
 * 注意：保存当天即生效/次日生效的 changedOn、previousPolicy 需调用方另行传入（settingsstore 目前不记变更日期）。永不抛。 */
export function schedulePolicyFromSettings(settings) {
  try {
    const src = isObj(settings) ? settings : {};
    const day = readSettings(src).settings.day;
    const start = hhmmToMinute(day.windowStart), end = hhmmToMinute(day.windowEnd);
    const overrides = {
      wakesPerDay: day.wakesPerDay, minGapMin: day.minGapMin,
      ownerActiveWindowMin: day.ownerActiveWindowMin, eveningSummary: day.eveningSummary,
    };
    if (start !== null && end !== null && start < end) overrides.window = { start, end };
    return resolveSchedulePolicy(overrides);
  } catch { return resolveSchedulePolicy(); }
}
/** 槽位 / 领取稳定 id。永不抛。 */
export function wakeSlotId(date, index) { try { return `wake:${date}:${index}`; } catch { return null; } }
export function claimIdOf(date, index, instanceId) { try { return `wake-opportunity:${date}:${index}:${instanceId}`; } catch { return null; } }
/** 当天排期：seed = date|instanceId；changedOn===date 用 previousPolicy ?? policy（配置改次日生效）。 */
export function planDay(input) {
  try {
    const o = isObj(input) ? input : {}, date = o.date, instanceId = o.instanceId;
    if (typeof date !== 'string' || !DAY_RE.test(date) || !str(instanceId)) return { ok: false, slots: null, reason: 'bad-input' };
    const p = resolveSchedulePolicy(o.changedOn === date ? (o.previousPolicy ?? o.policy) : o.policy);
    return scheduleDay({ seed: `${date}|${instanceId}`, window: p.window, wakesPerDay: p.wakesPerDay, minGapMin: p.minGapMin,
      ownerActiveWindowMin: p.ownerActiveWindowMin, eveningSummary: p.eveningSummary });
  } catch { return { ok: false, slots: null, reason: 'bad-input' }; }
}
/** wake-opportunity 事件；坏输入 → null。 */
export function wakeOpportunityEvent(input) {
  try {
    const o = isObj(input) ? input : {}, { date, index, instanceId } = o, ts = normTs(o.ts);
    if (typeof date !== 'string' || !DAY_RE.test(date) || !Number.isInteger(index) || index < 0 || !str(instanceId) || ts === null) return null;
    return ledgerEvent('wake-opportunity', claimIdOf(date, index, instanceId), ts, `wake-opportunity ${date}#${index}`, [],
      [`date:${date}`, `slot:${index}`, `instance:${instanceId}`]);
  } catch { return null; }
}
/** wake-outcome 事件：id=${claimId}:outcome，refs=[claimId]，tags=[outcome:<x>]；坏输入 → null。 */
export function wakeOutcomeEvent(input) {
  try {
    const o = isObj(input) ? input : {}, claimId = o.claimId, outcome = o.outcome, ts = normTs(o.ts);
    if (!str(claimId) || !WAKE_OUTCOMES.includes(outcome) || ts === null) return null;
    return ledgerEvent('wake-outcome', `${claimId}:outcome`, ts, `wake-outcome ${outcome}`, [claimId], [`outcome:${outcome}`]);
  } catch { return null; }
}
/** 超时只写 wake-outcome timeout（「不等了」，不假装模型已停）。 */
export function timeoutWake(input) {
  try { const o = isObj(input) ? input : {}; return wakeOutcomeEvent({ claimId: o.claimId, outcome: 'timeout', ts: o.ts }); } catch { return null; }
}
/** 当天该实例的 wake-opportunity 领取数（按 tags 的 date/instance）。 */
export function countWakesToday(events, options) {
  try {
    if (!Array.isArray(events)) return 0;
    const o = isObj(options) ? options : {}, date = o.date, instanceId = o.instanceId;
    if (typeof date !== 'string' || !DAY_RE.test(date) || !str(instanceId)) return 0;
    const dt = `date:${date}`, it = `instance:${instanceId}`;
    let n = 0;
    for (const e of events) {
      try { if (isObj(e) && e.type === 'wake-opportunity' && Array.isArray(e.tags) && e.tags.includes(dt) && e.tags.includes(it)) n += 1; } catch { /* 跳过坏项 */ }
    }
    return n;
  } catch { return 0; }
}
/** 账本里最近一次 owner 真人发言距今分钟数： utterance（QQ/主动说）或 see（DSH 主人消息，dshcapture 记 see+owner）且 source.kind==='owner'；没有 → null。 */
export function ownerActiveMinAgoFromEvents(events, nowMs) {
  try {
    if (!Array.isArray(events) || typeof nowMs !== 'number' || !Number.isFinite(nowMs)) return null;
    let best = null;
    for (const e of events) {
      try {
        if (!isObj(e) || (e.type !== 'utterance' && e.type !== 'see')) continue;
        const src = e.source;
        if (!isObj(src) || src.kind !== 'owner' || typeof e.ts !== 'string') continue;
        const t = Date.parse(e.ts); if (!Number.isFinite(t)) continue;
        const delta = (nowMs - t) / 60000;
        if (delta >= 0 && (best === null || delta < best)) best = delta;
      } catch { /* 跳过坏项 */ }
    }
    return best;
  } catch { return null; }
}
function latestWakeTs(events) {
  let latest = null;
  for (const e of events) {
    try {
      if (!isObj(e) || e.type !== 'wake-opportunity') continue;
      const t = typeof e.ts === 'string' ? Date.parse(e.ts) : NaN;
      if (Number.isFinite(t) && (latest === null || t > latest)) latest = t;
    } catch { /* 跳过坏项 */ }
  }
  return latest;
}
const skip = (why) => ({ ok: true, action: 'skip', why });
const badTick = () => ({ ok: false, action: 'skip', why: 'bad-input' });
/** tick 决策：rest-day → wakesPerDay 0 → 分钟槽位 → already-claimed → daily-limit → min-gap（跨日）→ busy → owner-active → claim。 */
export function tickWake(input) {
  try {
    if (!isObj(input)) return badTick();
    const { date, minute, nowMs, instanceId, events } = input;
    if (typeof date !== 'string' || !DAY_RE.test(date) || !Number.isInteger(minute) || minute < 0 || minute > 1439
      || typeof nowMs !== 'number' || !Number.isFinite(nowMs) || !str(instanceId) || !Array.isArray(events)) return badTick();
    let signals = {};
    try { if (isObj(input.signals)) signals = input.signals; } catch { signals = {}; }
    const { policy, changedOn, previousPolicy } = input;
    const p = resolveSchedulePolicy(changedOn === date ? (previousPolicy ?? policy) : policy);
    const plan = planDay({ date, instanceId, policy, changedOn, previousPolicy });
    if (!plan.ok) return badTick();
    let restDay = false, busy = false, sigActive = null;
    try { restDay = signals.isRestDay === true; } catch { restDay = false; }
    if (restDay) return skip('rest-day');
    if (p.wakesPerDay === 0) return skip('daily-limit');
    let index = plan.slots.indexOf(minute);
    let evening = false;
    if (index < 0) {
      // 晚间总结：开启时在窗口最后一分钟（end-1）给一次机会，占当天额度、同受 already-claimed/daily-limit/min-gap/busy/owner-active 闸门。
      if (p.eveningSummary === true && minute === p.window.end - 1 && p.wakesPerDay > 0) { index = plan.slots.length; evening = true; }
      else return skip('not-scheduled');
    }
    const claimId = claimIdOf(date, index, instanceId);
    for (const e of events) { try { if (isObj(e) && e.id === claimId) return skip('already-claimed'); } catch { /* 跳过坏项 */ } }
    if (countWakesToday(events, { date, instanceId }) >= p.wakesPerDay) return skip('daily-limit');
    const latest = latestWakeTs(events);
    if (latest !== null && nowMs - latest < p.minGapMin * 60000) return skip('min-gap');
    try { busy = signals.busy === true; } catch { busy = false; }
    if (busy) return skip('busy');
    try { const sa = signals.ownerActiveMinAgo; if (typeof sa === 'number' && Number.isFinite(sa)) sigActive = sa; } catch { sigActive = null; }
    const active = sigActive === null ? ownerActiveMinAgoFromEvents(events, nowMs) : sigActive;
    if (typeof active === 'number' && Number.isFinite(active) && active >= 0 && active < p.ownerActiveWindowMin) return skip('owner-active');
    const event = wakeOpportunityEvent({ date, index, instanceId, slotMinute: minute, ts: nowMs });
    if (!event) return badTick();
    return { ok: true, action: 'claim', why: evening ? 'evening-summary' : 'due', slotIndex: index, claim: { id: claimId, event } };
  } catch { return badTick(); }
}
/** 取世界后、followup 前复查：忙 / 主人在活动 → proceed:false（已领取算一次）。 */
export function preFollowupRecheck(input) {
  try {
    if (!isObj(input)) return { ok: false, proceed: false, why: 'bad-input' };
    if (input.busy === true) return { ok: true, proceed: false, why: 'busy' };
    let win = input.ownerActiveWindowMin;
    if (!Number.isInteger(win) || win < 1 || win > 240) win = DEFAULT_POLICY.ownerActiveWindowMin;
    const active = input.ownerActiveMinAgo;
    if (typeof active === 'number' && Number.isFinite(active) && active >= 0 && active < win) return { ok: true, proceed: false, why: 'owner-active' };
    return { ok: true, proceed: true, why: 'ok' };
  } catch { return { ok: false, proceed: false, why: 'bad-input' }; }
}
/** 已领取但没有 wake-outcome 的 claim → 启动时补写 interrupted；ts 缺省用 claim 自己的 ts。 */
export function interruptedClaims(events, options) {
  try {
    if (!Array.isArray(events)) return [];
    const o = isObj(options) ? options : {}, date = o.date, instanceId = o.instanceId;
    if (typeof date !== 'string' || !DAY_RE.test(date) || !str(instanceId)) return [];
    const dt = `date:${date}`, it = `instance:${instanceId}`, claims = [], done = new Set();
    for (const e of events) {
      try {
        if (!isObj(e)) continue;
        if (e.type === 'wake-outcome') {
          if (typeof e.id === 'string' && e.id.endsWith(':outcome')) done.add(e.id.slice(0, -8));
          if (Array.isArray(e.refs)) for (const r of e.refs) if (typeof r === 'string') done.add(r);
        } else if (e.type === 'wake-opportunity' && Array.isArray(e.tags) && e.tags.includes(dt) && e.tags.includes(it) && str(e.id)) claims.push(e);
      } catch { /* 跳过坏项 */ }
    }
    const out = [];
    for (const c of claims) {
      if (done.has(c.id)) continue;
      const event = wakeOutcomeEvent({ claimId: c.id, outcome: 'interrupted', ts: normTs(o.ts) ?? normTs(c.ts) });
      if (event) out.push({ claimId: c.id, event });
    }
    return out;
  } catch { return []; }
}
/** H05：按候选选本轮上下文（无候选允许空回合、不造话题、不写 intention-created）；空候选也给合法事件。 */
export function selectContextForClaim(input) {
  try {
    if (!isObj(input) || !str(input.claimId)) return { ok: false, selected: null, event: null };
    const claimId = input.claimId, sel = selectWakeContext(input);
    if (!sel.ok) return { ok: false, selected: null, event: null };
    const ts = normTs(input.ts) ?? normTs(input.nowMs) ?? FALLBACK_TS;
    const event = ledgerEvent('wake-context-selected', `wake-context:${claimId}`, ts, `wake-context-selected ${claimId}`,
      [claimId, ...sel.refs], sel.selected.map((s) => `candidate:${s.kind}:${s.ref}`));
    return { ok: true, selected: sel.selected, event };
  } catch { return { ok: false, selected: null, event: null }; }
}
/** H06：一屏跨平台合并只 settleRoam 一次；非全成功不扣；额度耗尽/采集失败仍 proceed:true。 */
export function settleWorldScreen(input) {
  try {
    const o = isObj(input) ? input : {}, day = o.day, dailyQuota = o.dailyQuota, now = o.now, state = o.state;
    let fullOk = false;
    try { fullOk = o.screenOk === true && o.partial !== true && o.allOk !== false; } catch { fullOk = false; }
    const pre = normalizeState(state, typeof day === 'string' ? day : undefined);
    const settled = settleRoam(pre, { what: 'home', ok: fullOk, day, dailyQuota, now });
    return { ok: true, proceed: true, state: settled.state, counted: fullOk && settled.allowed === true && settled.state.used === pre.used + 1 };
  } catch { return { ok: true, proceed: true, state: normalizeState(undefined, undefined), counted: false }; }
}
