/**
 * 第 3/4/6 层 · 投递纯接线（core-160）：群规则 / 群投递七条 / 她自己的回合 → 判定 →
 * 被挡记 speech-suppressed（outcome 恒 deferred_by_policy）→ 放行过 prepareOutbound。
 * 纯函数：零依赖、永不抛、不改入参、不读时钟、不落事件、无分数。
 */
import { evaluateGroup } from './groupgate.js';
import { groupDeliveryVerdict, suppressedRecord } from './speechgate.js';
import { ownTurnDelivery } from './ownturn.js';
import { prepareOutbound } from './outboundflow.js';

export const DELIVERY_CHANNELS = Object.freeze(['group', 'her-say-group', 'own-turn']);
export const SUPPRESSED_OUTCOME = 'deferred_by_policy';
export const PLAN_DELIVERY_DOES_NOT_RECORD_EVENTS = true;

const isPlainObject = (v) => {
  if (v === null || typeof v !== 'object') return false;
  try { const p = Object.getPrototypeOf(v); return p === Object.prototype || p === null; } catch { return false; }
};
const isSafeArray = (v) => { try { return Array.isArray(v); } catch { return false; } };
const read = (obj, key, fallback) => { try { const v = obj[key]; return v === undefined ? fallback : v; } catch { return fallback; } };
const fail = (reason) => ({ ok: false, allowed: false, reason, adapter: null, report: null });
const note = (verdict, suppressed, outbound) => ({ verdict, suppressed, outbound });

/** 放行后统一走 prepareOutbound（outgate → echo → thirdPerson 观测 → crossAudience → outputCheck → adapter）。永不抛。 */
function send(verdict, base) {
  const out = prepareOutbound(base);
  if (out.ok === true) {
    return { ok: true, allowed: true, reason: null, adapter: out.adapter, report: note(verdict, null, out.report) };
  }
  return { ok: false, allowed: false, reason: 'outbound-failed', adapter: null, report: note(verdict, null, out.report ?? null) };
}

/** 投递意图 → { ok, allowed, reason, adapter, report }；report 只含 {verdict, suppressed, outbound}。永不抛、不改入参。 */
export function planDelivery(input) {
  try {
    if (!isPlainObject(input)) return fail('bad-input');
    const channel = read(input, 'channel');
    if (!DELIVERY_CHANNELS.includes(channel)) return fail('bad-input');
    const target = read(input, 'target');
    if (!isPlainObject(target)) return fail('bad-target');
    const content = read(input, 'content');
    if (typeof content !== 'string' || content === '') return fail('empty-content');

    const eventsIn = read(input, 'events');
    const refsIn = read(input, 'refs');
    const base = {
      text: content,
      target,
      events: isSafeArray(eventsIn) ? eventsIn : [],
      refs: isSafeArray(refsIn) ? refsIn : [],
      audience: read(input, 'audience'),
      pool: read(input, 'pool'),
    };
    const policy = read(input, 'policy');
    const groupId = read(input, 'groupId', null);

    if (channel === 'group') {
      const v = evaluateGroup(read(input, 'group', {}) ?? {});
      const verdict = { allowed: v.allowed, why: v.why };
      if (!v.allowed) {
        const sup = suppressedRecord({ allowed: false, reason: v.why }, { groupId, ts: null });
        return { ok: true, allowed: false, reason: v.why, adapter: null, report: note(verdict, sup, null) };
      }
      return send(verdict, base);
    }

    if (channel === 'her-say-group') {
      const v = groupDeliveryVerdict(read(input, 'delivery', {}) ?? {}, policy);
      const verdict = { allowed: v.allowed, reason: v.reason };
      if (!v.allowed) {
        const sup = suppressedRecord(v, { groupId, ts: null });
        return { ok: true, allowed: false, reason: v.reason, adapter: null, report: note(verdict, sup, null) };
      }
      return send(verdict, base);
    }

    const v = ownTurnDelivery({
      directText: content,
      sentThisRound: read(input, 'sentThisRound'),
      sinceLastOwnerMin: read(input, 'sinceLastOwnerMin'),
      hour: read(input, 'hour'),
      minute: read(input, 'minute'),
    }, policy);
    const verdict = { ok: v.ok, allowed: v.allowed, reason: v.reason };
    if (!v.ok) {
      return { ok: false, allowed: false, reason: v.reason, adapter: null, report: note(verdict, null, null) };
    }
    if (!v.allowed) {
      return { ok: true, allowed: false, reason: v.reason, adapter: null, report: note(verdict, null, null) };
    }
    return send(verdict, base);
  } catch { return fail('bad-input'); }
}
