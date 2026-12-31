/** 集成层 · 投递结算语义（core-196）：纯函数、输入账本 events、永不抛。只 sent 结算；每轮最多 1 个表达提交；不拆条。 */
import { makeEvent, validateEvent } from './event.js'; import { speechOutcomeOfDelivery, DELIVERY_STATUSES } from './adaptercontract.js';
import { SPEECH_OUTCOMES } from './speechpolicy.js';
import { createHash } from 'node:crypto';
import { readEvents } from './snapshot.js';
import { openLedger, isLifecycleWriteFenced } from './ledger.js';
import { withLedgerAppendLock } from './ledgerlock.js';
import { currentEpoch } from './epochview.js';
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
    // P4-F2：F1 分段（dk1:…）迟到回执——同键、尝试号、可信桥证据；只补正一次；重复回执无效果；矛盾待核；不跨 epoch。
    const f1 = /^dk1:/.test(toolUseId) || args.epoch !== undefined;
    if (f1) {
      if (!existing || !existing.attempt) return { ok: false, why: 'no-attempt', events: [] };
      const epochNow = currentEpoch(events), attemptEpoch = dkEpochAt(events, existing.attempt);
      if (attemptEpoch !== null && attemptEpoch !== epochNow) return { ok: false, why: 'epoch-mismatch', events: [] };
      if (args.epoch !== undefined && args.epoch !== epochNow) return { ok: false, why: 'epoch-mismatch', events: [] };
      if (args.attemptId !== undefined && args.attemptId !== existing.attempt.id) return { ok: false, why: 'attempt-mismatch', events: [] };
      const evd = args.evidence, trusted = typeof evd === 'string' ? evd.trim() !== '' : (isObj(evd) && Object.keys(evd).length > 0);
      if (!trusted) return { ok: false, why: 'untrusted-receipt', events: [] };
      const currentOutcome = existing.result ? (existing.outcome ?? outcomeOfBody(existing.result.body)) : 'delivery_unknown';
      if (newOutcome === currentOutcome) return { ok: true, duplicate: true, events: [] };
      // attempt 无 result 时，第一条可信迟到回执写 delivery-result（带 dk:receipt）即已用掉唯一补正机会；
      // 此后任何不同 outcome 都必须停核，不得再追加 delivery-corrected。已有 result 的首次 corrected 仍只允许一次。
      const resultFromLate = existing.result !== null && tagsOf(existing.result).includes('dk:receipt');
      if (existing.corrected.length >= 1 || resultFromLate) return { ok: false, why: 'conflict', events: [] };
    }
    let id, type, refs; if (hasResult) { const oldOutcome = existing.outcome ?? outcomeOfBody(existing.result.body), used = new Set(existing.corrected.map((c) => c.id)); let n = existing.corrected.length; while (used.has(`${toolUseId}:corrected:${n}`)) n += 1; id = `${toolUseId}:corrected:${n}`; type = 'delivery-corrected'; refs = [existing.result.id]; tags.push(`corrected:${oldOutcome}->${newOutcome}`); } else { id = `${toolUseId}:result`; type = 'delivery-result'; refs = []; }
    if (f1) {
      tags.push('dk:v1', 'dk:receipt');
      try { const evd = args.evidence; const s = typeof evd === 'string' ? evd : JSON.stringify(evd); tags.push('dk:late:' + dkSha(s).slice(0, 16)); } catch { /* 证据标签仅用于核对 */ }
    }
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
    if (!res.ok) return { ok: false, why: res.why, events, appended: [] };
    const added = Array.isArray(res.events) ? res.events : [];
    return { ok: true, ...(res.duplicate === true ? { duplicate: true } : {}), events: [...events, ...added], appended: added };
  } catch { return { ok: false, why: 'bad-args', events: [], appended: [] }; }
}
/** P4-F2：锁内落迟到回执（同键/尝试号/可信桥证据；只补正一次；重复无效果；矛盾待核；不跨 epoch）。不发送任何东西。 */
export function recordLateReceipt(input) {
  try {
    const o = isObj(input) ? input : {};
    const file = dkStr(o.file) ? o.file : null;
    if (file === null) return { ok: false, why: 'missing-file' };
    return withLedgerAppendLock(file, () => {
      try {
        if (isLifecycleWriteFenced(file)) return { ok: false, why: 'stopped' };
        let events; try { events = readEvents(file); } catch { return { ok: false, why: 'read-failed' }; }
        const res = lateReceiptEvents({ ...o, events }, events);
        if (!res.ok) return { ok: false, why: res.why };
        const added = Array.isArray(res.events) ? res.events : [];
        if (res.duplicate === true || added.length === 0) return { ok: true, duplicate: true, appended: 0 };
        if (!dkAppend(openLedger({ file }), added[0])) return { ok: false, why: 'record-failed' };
        return { ok: true, appended: 1, id: added[0].id, type: added[0].type };
      } catch { return { ok: false, why: 'failed' }; }
    }, isObj(o.lockOptions) ? o.lockOptions : {});
  } catch { return { ok: false, why: 'lock-failed' }; }
}

/** ===== P4-F1（T-129）：共同业务键 / 稳定分段清单 / 跨进程锁内原子领取 =====
 * 业务键 = 实例 + epoch + 渠道/账号 + 目标作用域及稳定目标 + 原入站业务键（主动为首次持久化选择 id）
 *          + 规范用途 + 段号。用途只接受可信适配器给的 reply / resume:<承诺根> / proactive:<选择id>。
 * 根 id 由业务键哈希得到（dk1:<24hex>），与 toolUseId / 正文无关；段 1 单段时沿用根 id，多段为 <根>:s<k>。
 * 沿用 speech-intent（根登记，refs 为稳定分段清单）、delivery-attempt / delivery-result 与 :intent/:attempt/:result 后缀；
 * 段号/总数/用途/入站键/原 id 集写在版本化 tags（dk:v1）与 refs 里，不新增账本字段。 */
export const DELIVERY_KEY_VERSION = 'dk1';
export const DELIVERY_RESERVED_PURPOSES = Object.freeze(['reply']);
const DK_PURPOSE_RE = /^(reply|resume:[^\s]+|proactive:[^\s]+)$/;
const dkSha = (text) => createHash('sha256').update(String(text), 'utf8').digest('hex');
const dkStr = (v) => typeof v === 'string' && v.trim() !== '';
const dkAudOfTarget = (target) => {
  if (!isObj(target)) return null;
  if (target.kind === 'owner' && (target.id === null || target.id === undefined)) return { kind: 'owner', id: null };
  if ((target.kind === 'group' || target.kind === 'person') && dkStr(target.id)) return { kind: target.kind, id: String(target.id).trim() };
  return null;
};
/** 可信适配器才可设置的规范用途；模型给的名称不得直接当用途。 */
export function deliveryPurposeOf(raw) {
  try {
    if (typeof raw !== 'string') return null;
    // 不做宽松裁剪：'reply ' / 大小写变体都不是规范用途，模型不能靠改名绕过。
    return raw === raw.trim() && DK_PURPOSE_RE.test(raw) ? raw : null;
  } catch { return null; }
}
/** 接回用途：resume:<承诺根>。 */
export function deliveryPurposeForResume(promiseRoot) {
  try { return dkStr(promiseRoot) ? 'resume:' + promiseRoot.trim() : null; } catch { return null; }
}
/** 接回适配器 helper：在业务键输入上把用途置为 resume:<承诺根>（只接受可信适配器调用）。 */
export function resumeDeliveryParts(parts, promiseRoot) {
  try {
    const p = deliveryPurposeForResume(promiseRoot);
    return p && isObj(parts) ? { ...parts, purpose: p } : null;
  } catch { return null; }
}

/** 规范化业务键输入；任一稳定键缺失 → null（调用方不得执行任何效果）。 */
export function normalizeDeliveryBusiness(parts) {
  try {
    if (!isObj(parts)) return null;
    const instanceId = dkStr(parts.instanceId) ? parts.instanceId.trim() : null;
    const channel = dkStr(parts.channel) ? parts.channel.trim() : null;
    const accRaw = parts.accountId;
    const accountId = dkStr(accRaw) ? accRaw.trim() : (typeof accRaw === 'number' && Number.isFinite(accRaw) ? String(accRaw) : null);
    const inboundKey = dkStr(parts.inboundKey) ? parts.inboundKey.trim() : null;
    const purpose = deliveryPurposeOf(parts.purpose);
    const target = dkAudOfTarget(parts.target);
    const epoch = Number.isInteger(parts.epoch) && parts.epoch >= 1 ? parts.epoch : null;
    if (!instanceId || !channel || !accountId || !inboundKey || !purpose || !target || !epoch) return null;
    const tk = target.kind, tid = target.id === null ? '' : String(target.id).trim();
    const targetKey = tk === 'owner' ? 'owner:' : tk + ':' + tid;
    const scope = tk === 'owner' ? 'private:owner' : (tk === 'group' ? 'group:' : 'private:') + tid;
    const uniq = (list) => { const out = []; for (const x of list) if (dkStr(x) && !out.includes(x.trim())) out.push(x.trim()); return out; };
    const inboundKeys = uniq([inboundKey, ...(Array.isArray(parts.inboundKeys) ? parts.inboundKeys : [])]);
    const sourceIds = uniq(Array.isArray(parts.sourceIds) ? parts.sourceIds : []);
    return { instanceId, channel, accountId, scope, target: targetKey, inboundKey, inboundKeys, sourceIds, purpose, epoch };
  } catch { return null; }
}
/** 根业务键（不含段号）：JSON 串，作为 id 哈希输入。 */
export function deliveryRootKeyOf(parts) {
  const n = normalizeDeliveryBusiness(parts);
  if (!n) return null;
  return JSON.stringify([DELIVERY_KEY_VERSION, n.instanceId, String(n.epoch), n.channel, n.accountId, n.scope, n.target, n.inboundKey, n.purpose]);
}
/** 含段号的完整业务键。 */
export function deliveryBusinessKeyOf(parts, segment, total) {
  const root = deliveryRootKeyOf(parts);
  if (root === null || !Number.isInteger(segment) || segment < 1 || !Number.isInteger(total) || total < 1 || segment > total) return null;
  return JSON.stringify([root, 'seg', segment, total]);
}
/** 根 id 与稳定分段 id 清单。 */
export function deliveryRootIdOf(parts) {
  const rootKey = deliveryRootKeyOf(parts);
  if (rootKey === null) return null;
  return DELIVERY_KEY_VERSION + ':' + dkSha(rootKey).slice(0, 24);
}
export function deliverySegmentIdsOf(rootBase, total) {
  if (!dkStr(rootBase) || !Number.isInteger(total) || total < 1) return null;
  const out = [];
  for (let k = 1; k <= total; k += 1) out.push(total === 1 ? rootBase : rootBase + ':s' + k);
  return out;
}
function dkAppend(ledger, input) {
  try { ledger.append(input); return true; } catch { return false; }
}
/** 读回某根的分段状态（只读）：每段 attempt/result/outcome。 */
export function deliveryRootStateOf(events, rootBase) {
  try {
    const list = Array.isArray(events) ? events : [];
    const segs = [];
    const root = list.find((e) => isObj(e) && e.id === rootBase + ':intent') || null;
    const totalTag = root && Array.isArray(root.tags) ? root.tags.find((t) => typeof t === 'string' && t.startsWith('dk:segments:')) : null;
    const total = totalTag ? Number(totalTag.slice('dk:segments:'.length)) : 0;
    for (let k = 1; k <= total; k += 1) {
      const base = total === 1 ? rootBase : rootBase + ':s' + k;
      const attempt = list.find((e) => isObj(e) && e.id === base + ':attempt') || null;
      const result = list.find((e) => isObj(e) && e.id === base + ':result') || null;
      const fin = dkOutcomeOf(list, base);
      segs.push({ index: k, base, attempted: attempt !== null, result: result !== null, outcome: fin.hasResult ? (fin.outcome ?? 'delivery_unknown') : (attempt ? 'delivery_unknown' : null) });
    }
    return { rootBase, registered: root !== null, total, segments: segs };
  } catch { return { rootBase, registered: false, total: 0, segments: [] }; }
}
function dkRootsOf(events) {
  return events.filter((e) => isObj(e) && e.type === 'speech-intent' && Array.isArray(e.tags) && e.tags.includes('dk:v1') && e.tags.includes('dk-root'));
}
function dkOutcomeOf(events, base) {
  const res = events.find((e) => isObj(e) && e.id === base + ':result');
  const corr = events.filter((e) => isObj(e) && e.type === 'delivery-corrected' && typeof e.id === 'string' && (e.id === base + ':corrected' || e.id.startsWith(base + ':corrected:')));
  corr.sort((a, b) => { const ta = Date.parse(a.ts), tb = Date.parse(b.ts); return (Number.isFinite(ta) ? ta : 0) - (Number.isFinite(tb) ? tb : 0); });
  if (corr.length > 0) return { hasResult: true, outcome: outcomeOfBody(corr[corr.length - 1].body) };
  if (res) return { hasResult: true, outcome: outcomeOfBody(res.body) };
  return { hasResult: false, outcome: null };
}
function dkRecordedOutcomeOf(events, base) {
  const res = events.find((e) => isObj(e) && e.id === base + ':result');
  if (res) return { hasResult: true, outcome: outcomeOfBody(res.body) };
  return { hasResult: false, outcome: null };
}
function dkEpochAt(events, target) {
  try { let ep = 1; for (const e of events) { if (isObj(e) && e.type === 'reset-completed') ep += 1; if (e === target) return ep; } return null; } catch { return null; }
}
function dkIsCancelled(events, rootBase) {
  try { return events.some((e) => isObj(e) && e.type === 'speech-suppressed' && Array.isArray(e.tags) && e.tags.includes('dk:cancel') && e.tags.includes('dk:root:' + rootBase)); } catch { return false; }
}
/** P4-F2：取消一个逻辑动作。attempt 前取消 → 终止；部分段之后取消 → 只阻断余段。
 *  以现有 speech-suppressed 事件承载（tags dk:cancel / dk:root:<根>），不新增事件类型或账本字段；重复取消无效果。 */
export function cancelDelivery(input) {
  try {
    const o = isObj(input) ? input : {};
    const file = dkStr(o.file) ? o.file : null;
    if (file === null) return { ok: false, why: 'missing-file' };
    return withLedgerAppendLock(file, () => {
      try {
        if (isLifecycleWriteFenced(file)) return { ok: false, why: 'stopped' };
        let events; try { events = readEvents(file); } catch { return { ok: false, why: 'read-failed' }; }
        const epochNow = currentEpoch(events);
        if (Number.isInteger(o.epoch) && o.epoch !== epochNow) return { ok: false, why: 'epoch-mismatch' };
        let rootBase = dkStr(o.rootBase) ? o.rootBase.trim() : null;
        if (rootBase === null && isObj(o.parts)) rootBase = deliveryRootIdOf({ ...o.parts, epoch: epochNow });
        if (!dkStr(rootBase)) return { ok: false, why: 'missing-key' };
        if (dkIsCancelled(events, rootBase)) return { ok: true, rootBase, duplicate: true };
        const root = events.find((e) => isObj(e) && e.id === rootBase + ':intent') || null;
        const audience = validAud(o.audience) ?? validAud(root && root.audience) ?? { kind: 'owner', id: null };
        const ts = isoOf(o.now);
        const tags = ['dk:v1', 'dk:cancel', 'dk:root:' + rootBase];
        if (root) { for (const t of tagsOf(root)) if (t.startsWith('dk:purpose:') || t.startsWith('dk:segments:')) tags.push(t); }
        if (dkStr(o.reason)) tags.push('dk:reason:' + o.reason.trim());
        const input = { id: rootBase + ':cancel', turn_id: dkStr(o.turnId) ? o.turnId : 'tools', type: 'speech-suppressed', action: 'say', ts, recorded_at: ts, body: dkStr(o.body) ? o.body : 'cancelled', refs: [rootBase + ':intent'], tags, fidelity: 'original', source: { kind: 'her', person_id: null }, audience, taint: null, taint_refs: [] };
        if (!dkAppend(openLedger({ file }), input)) return { ok: false, why: 'register-failed', rootBase };
        return { ok: true, rootBase, appended: true };
      } catch { return { ok: false, why: 'failed' }; }
    }, isObj(o.lockOptions) ? o.lockOptions : {});
  } catch { return { ok: false, why: 'lock-failed' }; }
}
/** P4-F2：恢复/历史回放只读扫描——只算当前 epoch 各根每段状态，不发送、不写账；新增调用恒零。 */
export function deliveryRecoveryReport(events) {
  try {
    const list = Array.isArray(events) ? events : [];
    const current = currentEpoch(list);
    const roots = dkRootsOf(list).filter((r) => dkEpochAt(list, r) === current).map((r) => {
      const rootBase = typeof r.id === 'string' ? r.id.slice(0, -7) : null;
      const st = rootBase ? deliveryRootStateOf(list, rootBase) : { registered: false, total: 0, segments: [] };
      const cancelled = rootBase ? dkIsCancelled(list, rootBase) : false;
      return { rootBase, total: st.total, cancelled, unattempted: st.registered === true && !st.segments.some((s) => s.attempted), segments: st.segments.map((s) => ({ index: s.index, base: s.base, attempted: s.attempted, result: s.result, outcome: s.outcome })) };
    });
    return { ok: true, roots, actions: [], sends: 0 };
  } catch { return { ok: false, roots: [], actions: [], sends: 0 }; }
}
/** 锁内原子领取：重读当前 epoch → 核对身份与栅栏 → 首次登记根/段映射（或核对同键异文） → 领取下一段 attempt。
 * 无效果（缺键/身份不符/停止/锁失败/登记失败/同键异文/重复入站）时返回 ok:false 且不追加 attempt；已尝试未回执 → already-unknown（不重发）。 */
export function claimDelivery(input) {
  try {
    const o = isObj(input) ? input : {};
    const file = dkStr(o.file) ? o.file : null;
    if (file === null) return { ok: false, why: 'missing-file' };
    const lockOptions = isObj(o.lockOptions) ? o.lockOptions : {};
    try {
      return withLedgerAppendLock(file, () => claimDeliveryLocked(o, file), lockOptions);
    } catch (cause) {
      const code = cause && typeof cause === 'object' ? cause.code : null;
      return { ok: false, why: code === 'ELOCKTIMEOUT' || code === 'E_LEDGER_APPEND' ? 'lock-failed' : 'lock-failed' };
    }
  } catch { return { ok: false, why: 'bad-args' }; }
}
function claimDeliveryLocked(o, file) {
  try {
    if (isLifecycleWriteFenced(file)) return { ok: false, why: 'stopped' };
    let events;
    try { events = readEvents(file); } catch { return { ok: false, why: 'read-failed' }; }
    const epochNow = currentEpoch(events);
    if (o.epoch !== undefined && o.epoch !== null && o.epoch !== epochNow) return { ok: false, why: 'epoch-mismatch' };
    const norm = normalizeDeliveryBusiness({ ...o, epoch: epochNow });
    if (!norm) return { ok: false, why: 'missing-key' };
    if (o.expectedAccountId !== undefined && o.expectedAccountId !== null && String(o.expectedAccountId) !== norm.accountId) return { ok: false, why: 'identity-mismatch' };
    if (typeof o.isStopped === 'function') { let stopped = true; try { stopped = o.isStopped(events) === true; } catch { stopped = true; } if (stopped) return { ok: false, why: 'stopped' }; }
    let segs = [];
    if (Array.isArray(o.segments)) segs = o.segments.filter((x) => typeof x === 'string' && x !== '');
    else if (typeof o.text === 'string' && o.text !== '') segs = [o.text];
    if (segs.length === 0) return { ok: false, why: 'empty' };
    const total = segs.length;
    const rootKey = deliveryRootKeyOf({ ...o, epoch: epochNow });
    const rootBase = DELIVERY_KEY_VERSION + ':' + dkSha(rootKey).slice(0, 24);
    const segIds = deliverySegmentIdsOf(rootBase, total);
    const rootIntentId = rootBase + ':intent';
    const textHash = dkSha(JSON.stringify(segs));
    const audience = dkAudOfTarget(o.target);
    const ts = isoOf(o.now);
    const turnId = dkStr(o.turnId) ? o.turnId : 'tools';
    const accountTag = 'account:' + norm.accountId;
    const existingRoot = events.find((e) => isObj(e) && e.id === rootIntentId) || null;
    const cancelled = dkIsCancelled(events, rootBase);
    let attemptsSoFar = 0;
    if (existingRoot) {
      const tags = Array.isArray(existingRoot.tags) ? existingRoot.tags : [];
      const samePurpose = tags.includes('dk:purpose:' + norm.purpose);
      const sameTotal = tags.includes('dk:segments:' + total);
      const sameText = tags.includes('dk:text:' + textHash);
      if (!samePurpose || !sameTotal || !sameText) return { ok: false, why: 'conflict', rootBase, existingRoot: rootIntentId };
      for (let k = 1; k <= total; k += 1) if (events.some((e) => isObj(e) && e.id === segIds[k - 1] + ':attempt')) attemptsSoFar += 1;
      if (o.registerOnly === true) { if (attemptsSoFar > 0) return { ok: false, why: 'already-claimed', rootBase, total }; if (cancelled) return { ok: false, why: 'cancelled', rootBase }; return { ok: true, action: 'registered', rootBase, rootIntentId, total, segments: segIds, epoch: epochNow }; }
      if (cancelled && attemptsSoFar === 0) return { ok: false, why: 'cancelled', rootBase };
      // P4-F2：只有根（intent 已登记但尚未尝试）→ 不自动执行，须重新审视（reexamine:true）后才可领取。
      if (attemptsSoFar === 0 && o.reexamine !== true) return { ok: false, why: 'unattempted', rootBase, registered: true, total };
    } else {
      if (cancelled) return { ok: false, why: 'cancelled', rootBase };
      // 合并入站锁定原 id 集与别名：同一目标/用途下，已有登记与本次入站键或原 id 有交集 → 不得生成第二个根。
      const keys = new Set(norm.inboundKeys);
      const ids = new Set(norm.sourceIds);
      const scoped = ['dk:instance:' + norm.instanceId, 'dk:channel:' + norm.channel, 'dk:account:' + norm.accountId, 'dk:target:' + norm.target, 'dk:purpose:' + norm.purpose];
      for (const r of dkRootsOf(events)) {
        if (dkEpochAt(events, r) !== epochNow) continue; // 旧 epoch 的根不参与当前 epoch 的合并入站
        const tags = Array.isArray(r.tags) ? r.tags : [];
        if (!scoped.every((t) => tags.includes(t))) continue;
        let overlap = false;
        for (const t of tags) {
          if (typeof t !== 'string') continue;
          if (t.startsWith('dk:inbound:') && keys.has(t.slice('dk:inbound:'.length))) { overlap = true; break; }
          if (t.startsWith('dk:src:') && ids.has(t.slice('dk:src:'.length))) { overlap = true; break; }
        }
        if (overlap) return { ok: false, why: 'duplicate-inbound', existingRoot: r.id, rootBase: typeof r.id === 'string' ? r.id.slice(0, -7) : null };
      }
      const rootTags = ['dk:v1', 'dk-root', 'dk:purpose:' + norm.purpose, 'dk:segments:' + total, 'dk:text:' + textHash,
        'dk:instance:' + norm.instanceId, 'dk:channel:' + norm.channel, 'dk:account:' + norm.accountId, 'dk:target:' + norm.target, 'dk:scope:' + norm.scope, accountTag];
      for (const k of norm.inboundKeys) rootTags.push('dk:inbound:' + k);
      for (const id of norm.sourceIds) rootTags.push('dk:src:' + id);
      if (Array.isArray(o.tags)) for (const t of o.tags) if (typeof t === 'string' && t !== '' && !rootTags.includes(t)) rootTags.push(t);
      const rootInput = { id: rootIntentId, turn_id: turnId, type: 'speech-intent', action: 'say', ts, recorded_at: ts, body: segs.join('\n'), refs: segIds.slice(), tags: rootTags, fidelity: 'original', source: { kind: 'her', person_id: null }, audience, taint: null, taint_refs: [] };
      if (!dkAppend(openLedger({ file }), rootInput)) return { ok: false, why: 'register-failed', rootBase };
    }
    if (o.registerOnly === true) return { ok: true, action: 'registered', rootBase, rootIntentId, total, segments: segIds, epoch: epochNow };
    let segIndex = Number.isInteger(o.segment) && o.segment >= 1 && o.segment <= total ? o.segment : null;
    const attemptIdOf = (k) => segIds[k - 1] + ':attempt';
    if (segIndex === null) {
      for (let k = 1; k <= total; k += 1) if (!events.some((e) => isObj(e) && e.id === attemptIdOf(k))) { segIndex = k; break; }
      if (segIndex === null) {
        if (total === 1) segIndex = 1; // 单段已尝试 → 走 already-done/already-unknown，不重发
        else return { ok: false, why: 'all-attempted', rootBase, total };
      }
    }
    const segBase = segIds[segIndex - 1];
    const attemptId = segBase + ':attempt';
    const resultId = segBase + ':result';
    const existingAttempt = events.find((e) => isObj(e) && e.id === attemptId) || null;
    if (existingAttempt) {
      const r = dkOutcomeOf(events, segBase);
      if (r.hasResult) return { ok: false, why: 'already-done', outcome: r.outcome, rootBase, segmentBase: segBase, segmentIndex: segIndex, total };
      return { ok: false, why: 'already-unknown', outcome: 'delivery_unknown', rootBase, segmentBase: segBase, segmentIndex: segIndex, total };
    }
    // P4-F2：取消优先于冻结/续段——取消后任何未尝试段都不领取、不补发。
    if (cancelled) return { ok: false, why: 'cancelled', rootBase, segment: segIndex };
    // 前段已领取但无结果 → 未知冻结，后段不得领取（F1 不自动执行未尝试段）。
    for (let j = 1; j < segIndex; j += 1) {
      const a = events.find((e) => isObj(e) && e.id === attemptIdOf(j));
      if (!a) return { ok: false, why: 'frozen', rootBase, segment: j };
      // 冻结只看原段已落账的 result；迟到补正只修原记录，不据此自动续发未试段。
      const r = dkRecordedOutcomeOf(events, segIds[j - 1]);
      // 前段已领取但没有明确 delivered 回执（无结果=未知，或 failed）→ 后段冻结，不自动续发。
      if (!r.hasResult || r.outcome !== 'delivered') return { ok: false, why: 'frozen', rootBase, segment: j };
    }
    const segText = segs[segIndex - 1];
    const segTags = ['dk:v1', 'dk:purpose:' + norm.purpose, 'dk:seg:' + segIndex + '/' + total, 'dk:root:' + rootBase, 'dk:instance:' + norm.instanceId, 'dk:channel:' + norm.channel, 'dk:account:' + norm.accountId, 'dk:target:' + norm.target, accountTag];
    if (Array.isArray(o.tags)) for (const t of o.tags) if (typeof t === 'string' && t !== '' && !segTags.includes(t)) segTags.push(t);
    const attemptInput = { id: attemptId, turn_id: turnId, type: 'delivery-attempt', action: 'say', ts, recorded_at: ts, body: segText, refs: [rootIntentId], tags: segTags, fidelity: 'original', source: { kind: 'her', person_id: null }, audience, taint: null, taint_refs: [] };
    if (!dkAppend(openLedger({ file }), attemptInput)) return { ok: false, why: 'register-failed', rootBase };
    return { ok: true, action: 'send', why: 'claimed', rootBase, rootIntentId, rootKey, epoch: epochNow, segmentBase: segBase, segmentIndex: segIndex, total, text: segText, attemptId, resultId, purpose: norm.purpose, inboundKey: norm.inboundKey };
  } catch { return { ok: false, why: 'failed' }; }
}
/** 锁内落 delivery-result：已有结果 → 原样返回（重复回执无效果）；无 attempt → 拒绝；写失败 → record-failed（调用方按未知处理）。 */
export function finishDelivery(input) {
  try {
    const o = isObj(input) ? input : {};
    const file = dkStr(o.file) ? o.file : null;
    const claim = isObj(o.claim) ? o.claim : null;
    if (file === null || claim === null || !dkStr(claim.segmentBase) || !dkStr(claim.rootBase)) return { ok: false, why: 'bad-args' };
    return withLedgerAppendLock(file, () => {
      try {
        if (isLifecycleWriteFenced(file)) return { ok: false, why: 'stopped' };
        let events;
        try { events = readEvents(file); } catch { return { ok: false, why: 'read-failed' }; }
        // P4-F2：旧 epoch 的领取不能更新当前状态（重置后迟到结果/重复回执一律不落当前 epoch）。
        if (Number.isInteger(claim.epoch) && currentEpoch(events) !== claim.epoch) return { ok: false, why: 'epoch-mismatch' };
        const base = claim.segmentBase;
        const existing = events.find((e) => isObj(e) && e.id === base + ':result');
        if (existing) return { ok: true, outcome: outcomeOfBody(existing.body), duplicate: true };
        const attempt = events.find((e) => isObj(e) && e.id === base + ':attempt');
        if (!attempt) return { ok: false, why: 'no-attempt' };
        const status = o.status === 'sent' || o.status === 'failed' || o.status === 'unknown' ? o.status : null;
        let outcome = typeof o.outcome === 'string' && SPEECH_OUTCOMES.includes(o.outcome) ? o.outcome : null;
        if (outcome === null && status !== null) outcome = speechOutcomeOfDelivery(status) ?? 'delivery_unknown';
        if (outcome === null) outcome = 'delivery_unknown';
        const ts = isoOf(o.now);
        const tags = ['dk:v1', 'dk:root:' + claim.rootBase, 'dk:seg:' + (claim.segmentIndex ?? 1) + '/' + (claim.total ?? 1), 'dk:purpose:' + (claim.purpose ?? 'reply')];
        if (typeof o.retcode === 'string' || typeof o.retcode === 'number') tags.push('retcode:' + o.retcode);
        if (dkStr(o.accountId)) tags.push('account:' + o.accountId);
        const audience = validAud(o.audience) ?? validAud(attempt.audience) ?? { kind: 'owner', id: null };
        const input = { id: base + ':result', turn_id: dkStr(o.turnId) ? o.turnId : (dkStr(attempt.turn_id) ? attempt.turn_id : 'tools'), type: 'delivery-result', action: 'say', ts, recorded_at: ts, body: 'outcome:' + outcome, refs: [base + ':attempt'], tags, fidelity: 'original', source: { kind: 'her', person_id: null }, audience, taint: null, taint_refs: [] };
        if (!dkAppend(openLedger({ file }), input)) return { ok: false, why: 'record-failed' };
        return { ok: true, appended: true, outcome };
      } catch { return { ok: false, why: 'failed' }; }
    }, isObj(o.lockOptions) ? o.lockOptions : {});
  } catch { return { ok: false, why: 'lock-failed' }; }
}
