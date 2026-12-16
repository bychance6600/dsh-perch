/** 集成层 · 投递结算语义（core-196）：纯函数、输入账本 events、永不抛。只 sent 结算；每轮最多 1 个表达提交；不拆条。 */
import { makeEvent, validateEvent } from './event.js'; import { speechOutcomeOfDelivery, DELIVERY_STATUSES } from './adaptercontract.js';
import { SPEECH_OUTCOMES } from './speechpolicy.js';
export const SPLIT_MESSAGES = false;
export const BUBBLE_SPLIT = false;
const HOUR = 3600000, AUD = ['owner', 'person', 'group', 'public'], EXCLUDED_TAGS = ['deferred_by_policy', 'suppressed', 'deferred', 'chosen_silence'];
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v), str = (v) => typeof v === 'string' && v.length > 0;
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined), tagsOf = (e) => (isObj(e) && Array.isArray(e.tags) ? e.tags.filter((t) => typeof t === 'string') : []);
function outcomeOfBody(body) { const b = typeof body === 'string' ? body : '', o = b.startsWith('outcome:') ? b.slice(8) : ''; return SPEECH_OUTCOMES.includes(o) ? o : 'delivery_unknown'; }
function tuOf(e) {
  if (!isObj(e)) return null;
  const id = typeof e.id === 'string' ? e.id : '';
  if (e.type === 'speech-intent' || e.type === 'delivery-attempt' || e.type === 'delivery-result') { const suf = e.type === 'speech-intent' ? ':intent' : e.type === 'delivery-attempt' ? ':attempt' : ':result'; return id.endsWith(suf) ? id.slice(0, -suf.length) : null; }
  if (e.type === 'delivery-corrected') { const m = /^(.+):corrected(?::\d+)?$/.exec(id); return m ? m[1] : null; }
  return null;
}
function finalOf(entry) { if (entry.corrected.length > 0) return outcomeOfBody(entry.corrected[entry.corrected.length - 1].body); if (entry.result) return outcomeOfBody(entry.result.body); return entry.attempt ? 'delivery_unknown' : null; }
function statusOf(o) { return o === 'delivered' ? 'sent' : o === 'blocked_by_platform' ? 'failed' : o === 'delivery_unknown' ? 'unknown' : null; }
function kindOf(e) { const t = tagsOf(e); return t.includes('sticker') ? 'sticker' : t.includes('leave') ? 'leave' : t.includes('direct-output') ? 'direct' : null; }
/** 按 toolUseId 配 intent/attempt/result/corrected（id 最后一段后缀；前缀可含冒号）。返回对象列表。 */
export function pairDeliveries(events) {
  try {
    const list = [], byTu = new Map(), byId = new Map(), evs = [];
    if (!Array.isArray(events)) return list; for (const e of events) { try { if (isObj(e)) evs.push(e); } catch { /* skip */ } }
    for (const e of evs) if (typeof e.id === 'string' && !byId.has(e.id)) byId.set(e.id, e); const known = new Set(); for (const e of evs) { const t = tuOf(e); if (str(t)) known.add(t); }
    const resolve = (e, seen = new Set()) => {
      const d = tuOf(e); if (str(d)) return d;
      if (!isObj(e) || !Array.isArray(e.refs) || seen.has(e)) return null;
      seen.add(e); for (const r of e.refs) {
        if (typeof r !== 'string' || r === '') continue;
        if (known.has(r)) return r;
        if (r.endsWith(':intent')) return r.slice(0, -7); if (r.endsWith(':attempt')) return r.slice(0, -8); if (r.endsWith(':result')) return r.slice(0, -7);
        const m = /^(.+):corrected(?::\d+)?$/.exec(r); if (m) return m[1];
        const t = byId.get(r); if (t) { const tt = resolve(t, seen); if (str(tt)) return tt; }
      }
      return null;
    };
    for (const e of evs) {
      let tu; try { tu = resolve(e); } catch { tu = null; } if (!str(tu)) continue; let entry = byTu.get(tu);
      if (!entry) { entry = { toolUseId: tu, intent: null, attempt: null, result: null, corrected: [], outcome: null, status: null, kind: null }; byTu.set(tu, entry); list.push(entry); }
      if (e.type === 'speech-intent') { if (!entry.intent) entry.intent = e; } else if (e.type === 'delivery-attempt') { if (!entry.attempt) entry.attempt = e; } else if (e.type === 'delivery-result') { if (!entry.result) entry.result = e; } else if (e.type === 'delivery-corrected') entry.corrected.push(e);
    }
    for (const entry of list) { entry.corrected.sort((a, b) => { const ta = Date.parse(a.ts), tb = Date.parse(b.ts); return (Number.isFinite(ta) ? ta : 0) - (Number.isFinite(tb) ? tb : 0); }); entry.kind = kindOf(entry.intent) ?? kindOf(entry.attempt) ?? kindOf(entry.result); entry.outcome = finalOf(entry); entry.status = statusOf(entry.outcome); }
    return list;
  } catch { return []; }
}
/** 该轮已表达提交数（speech-intent；deferred/suppressed 不算）。 */
export function roundSubmissions(events, opts = {}) {
  try {
    const turnId = isObj(opts) ? opts.turnId : undefined;
    if (!Array.isArray(events) || !str(turnId)) return 0;
    let n = 0; for (const e of events) { try { if (!isObj(e) || e.type !== 'speech-intent' || e.turn_id !== turnId) continue; if (tagsOf(e).some((t) => EXCLUDED_TAGS.includes(t))) continue; n += 1; } catch { /* skip */ } }
    return n;
  } catch { return 0; }
}
/** 每轮最多 1 个表达提交 → {ok, allowed, count}。unknown 不退（只数 intent）。 */
export function roundVerdict(events, opts = {}) { try { const count = roundSubmissions(events, opts); return { ok: true, allowed: count < 1, count }; } catch { return { ok: true, allowed: false, count: 1 }; } }
/** 只按 sent 结算（最终 outcome=delivered）；时间按原 attempt ts（无 attempt 用 intent ts）。 */
export function settledDeliveryCount(events, opts = {}) {
  try {
    const o = isObj(opts) ? opts : {}, nowMs = num(o.nowMs), windowMs = num(o.windowMs), tag = typeof o.tag === 'string' ? o.tag : null, stickerOnly = o.stickerOnly === true;
    let n = 0;
    for (const d of pairDeliveries(events)) {
      if (d.outcome !== 'delivered' || (stickerOnly && d.kind !== 'sticker') || (tag !== null && !tagsOf(d.intent).includes(tag))) continue;
      const base = d.attempt ?? d.intent, t = base ? Date.parse(base.ts) : NaN;
      if (!Number.isFinite(t) || (nowMs !== undefined && (t > nowMs || (windowMs !== undefined && t <= nowMs - windowMs)))) continue;
      n += 1;
    }
    return n;
  } catch { return 0; }
}
/** 最近一次 delivered 的原 attempt 时刻距 now 的分钟数；无 → null。 */
export function coolDownSinceMinutes(events, opts = {}) {
  try {
    const nowMs = num(isObj(opts) ? opts.nowMs : undefined);
    if (nowMs === undefined) return null; let latest = null;
    for (const d of pairDeliveries(events)) {
      const base = d.outcome === 'delivered' ? (d.attempt ?? d.intent) : null, t = base ? Date.parse(base.ts) : NaN;
      if (!Number.isFinite(t) || t > nowMs) continue;
      if (latest === null || t > latest) latest = t;
    }
    return latest === null ? null : Math.max(0, (nowMs - latest) / 60000);
  } catch { return null; }
}
/** 1 小时内 delivered 且 intent tags 含 sticker 的条数（表情 20/h 从 sent 数）。 */
export function stickerHourlySent(events, opts = {}) { try { const nowMs = num(isObj(opts) ? opts.nowMs : undefined); return nowMs === undefined ? 0 : settledDeliveryCount(events, { nowMs, windowMs: HOUR, stickerOnly: true }); } catch { return 0; } }
function isoOf(ts) { try { if (ts !== undefined && ts !== null && ts !== '') { const d = ts instanceof Date ? ts : new Date(ts); if (!Number.isNaN(d.getTime())) return d.toISOString(); } } catch { /* default */ } try { return new Date().toISOString(); } catch { return '1970-01-01T00:00:00.000Z'; } }
function validAud(a) { return isObj(a) && AUD.includes(a.kind) && (typeof a.id === 'string' || a.id === null) ? { kind: a.kind, id: a.id } : null; }
/** 迟到回执 → 追加事件（无 result 写 delivery-result；已有 result 写 delivery-corrected，refs 原 result）。 */
export function lateReceiptEvents(args, eventsArg) {
  try {
    if (!isObj(args)) return { ok: false, why: 'bad-args' };
    const { toolUseId, status, ts } = args; if (!str(toolUseId) || !DELIVERY_STATUSES.includes(status)) return { ok: false, why: 'bad-args' };
    const events = Array.isArray(eventsArg) ? eventsArg : Array.isArray(args.events) ? args.events : [], existing = pairDeliveries(events).find((e) => e.toolUseId === toolUseId) ?? null;
    const newOutcome = speechOutcomeOfDelivery(status) ?? 'delivery_unknown', when = isoOf(ts), baseEv = existing ? (existing.result ?? existing.attempt ?? existing.intent) : null;
    const audience = validAud(args.audience) ?? validAud(baseEv && baseEv.audience) ?? { kind: 'owner', id: null }, turnId = str(args.turnId) ? args.turnId : (baseEv && str(baseEv.turn_id) ? baseEv.turn_id : 'tools');
    const tags = [], hasResult = existing !== null && existing.result !== null;
    let id, type, refs; if (hasResult) { const oldOutcome = existing.outcome ?? outcomeOfBody(existing.result.body), used = new Set(existing.corrected.map((c) => c.id)); let n = existing.corrected.length; while (used.has(`${toolUseId}:corrected:${n}`)) n += 1; id = `${toolUseId}:corrected:${n}`; type = 'delivery-corrected'; refs = [existing.result.id]; tags.push(`corrected:${oldOutcome}->${newOutcome}`); } else { id = `${toolUseId}:result`; type = 'delivery-result'; refs = []; }
    if (status === 'failed' && args.retcode !== undefined && args.retcode !== null) tags.push(`retcode:${args.retcode}`); if (str(args.accountId)) tags.push(`account:${args.accountId}`);
    const input = { id, turn_id: turnId, type, action: 'say', ts: when, recorded_at: when, body: `outcome:${newOutcome}`, refs, tags, fidelity: 'original', source: { kind: 'her', person_id: null }, audience, inferred: false, taint: null, taint_refs: [] };
    let ev; try { ev = makeEvent(input, { now: () => new Date(when) }); } catch { return { ok: false, why: 'bad-event' }; } return validateEvent(ev).ok ? { ok: true, events: [ev] } : { ok: false, why: 'bad-event' };
  } catch { return { ok: false, why: 'bad-args' }; }
}
/** 纯函数：返回 {ok, events:[...existing, ...appended], appended}，不改入参。 */
export function applyLateReceipt(args) {
  try {
    if (!isObj(args)) return { ok: false, why: 'bad-args', events: [], appended: [] };
    const events = Array.isArray(args.events) ? args.events.slice() : [], res = lateReceiptEvents({ ...args, events }, events);
    return res.ok ? { ok: true, events: [...events, ...res.events], appended: res.events } : { ok: false, why: res.why, events, appended: [] };
  } catch { return { ok: false, why: 'bad-args', events: [], appended: [] }; }
}
