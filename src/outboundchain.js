/** 集成层 · 出站链（core-198，H04/H05）：followup 组装 + 超时信号 + 出站闸链到 speechOutcomeOfDelivery。纯编排：send/append 注入、不联网、不自动重投、不拆条；永不抛、Promise resolve。 */
import { makeEvent, validateEvent } from './event.js'; import { buildWakeMessage, followupCall, WAKE_TIMEOUT_MS, WAKE_SOURCE_KIND } from './wake.js';
import { selectContextForClaim, wakeOutcomeEvent } from './schedulehost.js'; import { prepareOutbound } from './outboundflow.js';
import { roundVerdict, applyLateReceipt } from './deliverysemantics.js'; import { speechOutcomeOfDelivery } from './adaptercontract.js';
import { proactiveVerdict } from './speechpolicy.js'; import { groupDeliveryVerdict } from './speechgate.js';
const isObj = (v) => { try { return v !== null && typeof v === 'object' && !Array.isArray(v); } catch { return false; } };
const str = (v) => typeof v === 'string' && v.trim() !== '';
const bad = (why = 'bad-args') => ({ ok: false, why });
const VIA = ['perch_say', 'direct', 'wake'], AUD = ['owner', 'person', 'group'];
const msOf = (v) => { try { if (typeof v === 'function') v = v(); if (typeof v === 'number' && Number.isFinite(v)) return v; if (v instanceof Date) return v.getTime(); if (typeof v === 'string' && v.trim() !== '') { const t = Date.parse(v); if (Number.isFinite(t)) return t; } } catch { /* 坏时间 */ } return NaN; };
const normAudience = (a) => { if (!isObj(a) || !AUD.includes(a.kind)) return null; if (a.kind === 'owner') return { kind: 'owner', id: null }; return str(a.id) ? { kind: a.kind, id: a.id } : null; };
/** 投递结果归一：sent/failed/unknown；selfLoop → unknown；旧 ok/confirmed 兼容。 */
function statusOf(r) {
  try { if (!isObj(r) || r.selfLoop === true) return 'unknown'; if (r.status === 'sent' || r.status === 'failed' || r.status === 'unknown') return r.status; if (r.ok === false) return 'failed'; return r.ok === true && r.confirmed === true ? 'sent' : 'unknown'; } catch { return 'unknown'; }
}
/** H05：wake 消息 + followup 调用 + selectContextForClaim 写 wake-context-selected（空候选允许）。 */
export function buildFollowup(input) {
  try {
    if (!isObj(input)) return bad();
    const claim = isObj(input.claim) ? input.claim : {};
    const claimId = str(claim.claimId) ? claim.claimId : str(claim.id) ? claim.id : str(input.claimId) ? input.claimId : null;
    if (!claimId) return bad();
    const wi = isObj(input.wakeInput) ? input.wakeInput : {}, world = isObj(input.world) ? input.world : {};
    const wm = buildWakeMessage({ situation: wi.situation !== undefined ? wi.situation : world.situation !== undefined ? world.situation : '' }); if (!wm.ok) return bad(wm.reason || 'bad-message');
    const fc = followupCall(wm.message); if (!fc.ok) return bad(fc.reason || 'bad-message');
    const ci = { candidates: [], ...(isObj(input.contextInput) ? input.contextInput : {}), claimId };
    if (ci.ts === undefined && claim.ts !== undefined) ci.ts = claim.ts;
    const sc = selectContextForClaim(ci); if (!sc.ok) return bad('bad-context');
    const events = sc.event && validateEvent(sc.event).ok ? [sc.event] : [];
    return { ok: true, followup: { message: fc.call.message, source: WAKE_SOURCE_KIND, timeoutMs: WAKE_TIMEOUT_MS, claimId }, events };
  } catch { return bad(); }
}
/** H04：5 分钟从 followup 成功起算；超时只发 wake-outcome timeout（不等了），不假装模型已停、不阻断 late turn/end。 */
export function followupTimeout(input) {
  try {
    if (!isObj(input) || !str(input.claimId)) return bad();
    const start = msOf(input.followupStartedAt), now = msOf(input.now);
    if (!Number.isFinite(start) || !Number.isFinite(now) || now < start) return bad();
    const elapsed = now - start;
    if (elapsed <= WAKE_TIMEOUT_MS) return { ok: true, timedOut: false, elapsed };
    const event = wakeOutcomeEvent({ claimId: input.claimId, outcome: 'timeout', ts: new Date(now).toISOString() });
    return event ? { ok: true, timedOut: true, elapsed, event } : bad();
  } catch { return bad(); }
}
/** 上一轮未结束（busy）不开下一轮。 */
export function canStartNextTurn(input) { try { return isObj(input) && input.busy !== true; } catch { return false; } }
/**
 * 每轮最多 1 个表达提交 → prepareOutbound 全链 → speechgate/speechpolicy 判定 → intent/attempt/send/result。
 * 拦截/静默/deferred/无 send 一律不写 attempt/result；send 抛/selfLoop → unknown；不自动重投。
 */
export async function deliverOutbound(input) {
  try {
    if (!isObj(input)) return bad();
    const draft = input.draft, deps = isObj(input.deps) ? input.deps : null, text = draft ? draft.text : undefined;
    if (!isObj(draft) || !deps || !str(text)) return bad();
    const audience = normAudience(draft.audience), via = draft.via, events = Array.isArray(deps.events) ? deps.events : [];
    if (!audience || !VIA.includes(via)) return bad();
    if (typeof deps.send !== 'function') return { ok: false, why: 'no-send' };
    const turnId = str(draft.turnId) ? draft.turnId : null, toolUseId = str(draft.toolUseId) ? draft.toolUseId : turnId;
    const nowMs = msOf(input.now !== undefined ? input.now : deps.now !== undefined ? deps.now : Date.now());
    if (!toolUseId || !Number.isFinite(nowMs)) return bad();
    const ts = new Date(nowMs).toISOString();
    if (turnId !== null && roundVerdict(events, { turnId }).allowed === false) return { ok: true, outcome: 'silent', why: 'round-limit', events: [] };
    const target = audience.kind === 'group' ? { scene: 'group', peerId: audience.id } : { scene: 'private', peerId: audience.kind === 'owner' ? (str(draft.ownerId) ? draft.ownerId : 'owner') : audience.id };
    const out = prepareOutbound(deps.outboundInput !== undefined ? deps.outboundInput : { text, target, events });
    const blockedBy = out.report && out.report.blockedBy ? out.report.blockedBy : null;
    if (blockedBy) return { ok: true, outcome: 'blocked', blockedBy, events: [] };
    if (out.ok !== true) return { ok: false, why: out.reason || 'outbound-failed', events: [] };
    const publicText = out.text, gates = isObj(deps.gates) ? deps.gates : null;
    if (gates) {
      if (gates.chosenSilence === true || gates.silence === true) return { ok: true, outcome: 'chosen_silence', events: [] };
      const sp = isObj(gates.speech) ? gates.speech : {};
      let verdict;
      if (isObj(gates.verdict) && typeof gates.verdict.allowed === 'boolean') verdict = gates.verdict;
      else if (audience.kind === 'group') verdict = groupDeliveryVerdict(isObj(gates.groupInput) ? gates.groupInput : isObj(gates.delivery) ? gates.delivery : {}, gates.policy);
      else verdict = proactiveVerdict({ targetKind: audience.kind === 'owner' ? 'owner' : 'acquaintance', sentThisRound: sp.sentThisRound ?? gates.sentThisRound, sinceLastContactMin: sp.sinceLastContactMin ?? gates.sinceLastContactMin, groupSentToday: sp.groupSentToday ?? gates.groupSentToday, hour: sp.hour ?? gates.hour }, gates.policy);
      if (!verdict || verdict.allowed !== true) return { ok: true, outcome: 'deferred_by_policy', events: [] };
    }
    const base = { turn_id: turnId ?? 'tools', action: 'say', ts, recorded_at: ts, refs: [], tags: via === 'direct' ? ['direct-output'] : [], fidelity: 'original', source: { kind: 'her', person_id: null }, audience, inferred: false, taint: null, taint_refs: [] }; let intent, attempt, result;
    try { intent = makeEvent({ ...base, id: `${toolUseId}:intent`, type: 'speech-intent', body: publicText }); attempt = makeEvent({ ...base, id: `${toolUseId}:attempt`, type: 'delivery-attempt', body: publicText }); } catch { return bad('bad-event'); }
    if (!validateEvent(intent).ok || !validateEvent(attempt).ok) return bad('bad-event');
    const ap = typeof deps.append === 'function' ? deps.append : null; if (ap) { try { await ap(intent); await ap(attempt); } catch { return { ok: false, why: 'io' }; } }
    const envelope = { text: publicText, to: audience.kind, target: audience.kind === 'owner' ? null : audience.id, audience, via, turnId, toolUseId, intentId: intent.id, attemptId: attempt.id };
    if (str(draft.channel)) envelope.channel = draft.channel;
    let raw; try { raw = await deps.send(envelope); } catch { raw = { status: 'unknown' }; }
    const status = statusOf(raw), outcome = speechOutcomeOfDelivery(status) ?? 'delivery_unknown';
    let retcode = null; try { if (status === 'failed' && isObj(raw) && raw.retcode !== undefined && raw.retcode !== null) retcode = raw.retcode; } catch { retcode = null; }
    try { result = makeEvent({ ...base, id: `${toolUseId}:result`, type: 'delivery-result', body: `outcome:${outcome}`, refs: [attempt.id], tags: retcode === null ? [] : [`retcode:${retcode}`] }); } catch { return bad('bad-event'); }
    if (!validateEvent(result).ok) return bad('bad-event');
    if (ap) { try { await ap(result); } catch { return { ok: false, why: 'io', sent: true, status }; } }
    const evs = [intent, attempt, result], messageId = isObj(raw) && typeof raw.messageId === 'string' ? raw.messageId : undefined;
    return messageId === undefined ? { ok: true, outcome, events: evs } : { ok: true, outcome, events: evs, messageId };
  } catch { return bad(); }
}
/** 迟到回执：直接复用 deliverysemantics.applyLateReceipt（不改语义）。 */
export function lateReceipt(args) { return applyLateReceipt(args); }
/** 三态 → 五态唯一转换点。 */
export function outcomeOf(status) { return speechOutcomeOfDelivery(status); }
