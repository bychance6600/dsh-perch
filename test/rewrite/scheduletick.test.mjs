import test from 'node:test';
import assert from 'node:assert/strict';
import { validateEvent } from '../../src/event.js';
import { resolveSchedulePolicy, scheduleDay, shouldWake } from '../../src/scheduler.js';
import { makeWakeEvent } from '../../src/ownturn.js';
import { settleRoam, DAILY_ROAM_QUOTA_MAX } from '../../src/sourcepolicy.js';
import * as H from '../../src/schedulehost.js';

const DATE = '2026-12-16', INST = 'her-1', T0 = Date.parse('2026-12-16T10:00:00+08:00');
const revoked = () => { const r = Proxy.revocable({}, {}); r.revoke(); return r.proxy; };
const badProxy = () => new Proxy({}, { get() { throw new Error('boom'); }, ownKeys() { throw new Error('boom'); }, getPrototypeOf() { throw new Error('boom'); } });
const the = (...keys) => { const o = {}; for (const k of keys) Object.defineProperty(o, k, { get() { throw new Error('boom'); }, enumerable: true }); return o; };
const deepFreeze = (o) => { Object.freeze(o); for (const v of Object.values(o)) if (v && typeof v === 'object') deepFreeze(v); return o; };
const BAD = [null, undefined, 'x', 42, true, [], () => {}, revoked(), badProxy()];
const iso = (ms) => new Date(ms).toISOString();
const ev = (over = {}) => ({
  seq: null, id: 'ev-1', turn_id: 't1', type: 'utterance', ts: iso(T0), recorded_at: iso(T0), body: 'x', body_hash: null,
  refs: [], tags: [], fidelity: 'original', source: { kind: 'owner', person_id: null }, audience: { kind: 'owner', id: null },
  inferred: false, taint: null, taint_refs: [], prev_hash: null, self_hash: null, action: null, ...over,
});
const okEvent = (e, type) => { assert.equal(validateEvent(e).ok, true, JSON.stringify(validateEvent(e).problems)); assert.equal(e.type, type); };
const POL = { wakesPerDay: 2, minGapMin: 45, ownerActiveWindowMin: 30, window: { start: 480, end: 1380 } };
const PLAN = H.planDay({ date: DATE, instanceId: INST, policy: POL }).slots;
const tick = (over = {}) => ({ date: DATE, minute: PLAN[0], nowMs: T0, instanceId: INST, events: [], policy: POL, ...over });
const throwingTs = () => { const o = { date: DATE, index: 1, instanceId: INST }; Object.defineProperty(o, 'ts', { get() { throw new Error('boom'); } }); return o; };

test('scheduler 边界：wakesPerDay 0–4；0 → 空槽位 / daily-limit（含 eveningSummary）', () => {
  assert.equal(resolveSchedulePolicy({ wakesPerDay: 0 }).wakesPerDay, 0); assert.equal(resolveSchedulePolicy({ wakesPerDay: 4 }).wakesPerDay, 4);
  for (const v of [5, -1, 4.5, '1', null, NaN, Infinity]) assert.equal(resolveSchedulePolicy({ wakesPerDay: v }).wakesPerDay, 4);
  assert.deepEqual(scheduleDay({ seed: 's', wakesPerDay: 0 }), { ok: true, slots: [], reason: null });
  for (const p of [{ wakesPerDay: 0 }, { wakesPerDay: 0, eveningSummary: true }]) {
    assert.deepEqual(shouldWake({ minute: 600, scheduled: true, eveningSummary: true }, p), { ok: true, wake: false, why: 'daily-limit' });
  }
  assert.equal(shouldWake({ minute: 1370, eveningSummary: true }, { wakesPerDay: 0, eveningSummary: true }).why, 'daily-limit');
  for (const minute of [0, 1439]) assert.deepEqual(shouldWake({ minute, scheduled: true, eveningSummary: true }, { wakesPerDay: 0, eveningSummary: true }), { ok: true, wake: false, why: 'daily-limit' });
  assert.deepEqual(shouldWake({ minute: 600, isRestDay: true, scheduled: true }, { wakesPerDay: 0 }), { ok: true, wake: false, why: 'daily-limit' });
  for (const n of [1, 2, 3, 4]) assert.equal(scheduleDay({ seed: 's', wakesPerDay: n }).slots.length, n);
});
test('planDay / id / 三事件：确定性、改配置立即生效（忽略旧 changedOn/previousPolicy）、validateEvent 合法', () => {
  const a = H.planDay({ date: DATE, instanceId: INST, policy: { wakesPerDay: 2 } });
  assert.equal(a.ok, true); assert.equal(a.slots.length, 2);
  assert.deepEqual(a, H.planDay({ date: DATE, instanceId: INST, policy: { wakesPerDay: 2 } }));
  assert.deepEqual(H.planDay({ date: DATE, instanceId: INST }), scheduleDay({ seed: `${DATE}|${INST}` }));
  // G13：用户改完立即生效，不给 previousPolicy 延迟
  assert.equal(H.planDay({ date: DATE, instanceId: INST, policy: { wakesPerDay: 1 }, previousPolicy: { wakesPerDay: 3 }, changedOn: DATE }).slots.length, 1);
  assert.equal(H.planDay({ date: '2026-12-17', instanceId: INST, policy: { wakesPerDay: 1 }, previousPolicy: { wakesPerDay: 3 }, changedOn: DATE }).slots.length, 1);
  assert.equal(H.planDay({ date: DATE, instanceId: INST, policy: { wakesPerDay: 1 }, previousPolicy: null, changedOn: DATE }).slots.length, 1);
  assert.equal(H.planDay({ date: DATE, instanceId: INST, policy: { wakesPerDay: 1 }, changedOn: '2026-12-15' }).slots.length, 1);
  for (const bad of [null, {}, { date: 'x', instanceId: INST }, { date: DATE, instanceId: '' }]) assert.equal(H.planDay(bad).ok, false);
  assert.equal(H.wakeSlotId(DATE, 2), `wake:${DATE}:2`); assert.equal(H.claimIdOf(DATE, 2, INST), `wake-opportunity:${DATE}:2:${INST}`);
  assert.equal(H.wakeOpportunityEvent(throwingTs()), null);
  const e = H.wakeOpportunityEvent({ date: DATE, index: 2, instanceId: INST, slotMinute: 600, ts: T0 });
  okEvent(e, 'wake-opportunity');
  assert.equal(e.id, H.claimIdOf(DATE, 2, INST)); assert.deepEqual(e.refs, []); assert.deepEqual(e.tags, [`date:${DATE}`, 'slot:2', `instance:${INST}`]);
  assert.deepEqual(e.source, { kind: 'system', person_id: null }); assert.deepEqual(e.audience, { kind: 'owner', id: null });
  assert.equal(e.turn_id, 'scheduler'); assert.equal(e.body, `wake-opportunity ${DATE}#2`);
  const o = H.wakeOutcomeEvent({ claimId: e.id, outcome: 'ok', ts: T0 });
  okEvent(o, 'wake-outcome'); assert.equal(o.id, `${e.id}:outcome`); assert.deepEqual(o.refs, [e.id]); assert.deepEqual(o.tags, ['outcome:ok']);
  for (const x of ['ok', 'interrupted', 'abandoned', 'timeout']) okEvent(H.wakeOutcomeEvent({ claimId: e.id, outcome: x, ts: T0 }), 'wake-outcome');
  assert.equal(H.wakeOutcomeEvent({ claimId: e.id, outcome: 'nope', ts: T0 }), null);
  const t = H.timeoutWake({ claimId: e.id, ts: T0 });
  okEvent(t, 'wake-outcome'); assert.deepEqual(t.tags, ['outcome:timeout']);
  assert.equal(makeWakeEvent({ type: 'wake-opportunity', triggerReason: 'schedule' }).ok, true); assert.equal(Object.isFrozen(H.WAKE_OUTCOMES), true);
  for (const bad of [null, undefined, 'x', 42, {}, { date: 'x' }, { date: DATE, index: -1, instanceId: INST, ts: T0 }, { date: DATE, index: 1, instanceId: INST, ts: 'bad' }]) assert.equal(H.wakeOpportunityEvent(bad), null);
  assert.equal(H.wakeOutcomeEvent(null), null); assert.equal(H.timeoutWake(null), null); assert.equal(H.wakeSlotId(undefined, undefined), 'wake:undefined:undefined');
});
test('ownerActiveMinAgoFromEvents / countWakesToday：认 owner 真人 utterance 与 DSH see', () => {
  const at = (min) => iso(T0 - min * 60000); const owner = ev({ ts: at(5) });
  assert.equal(H.ownerActiveMinAgoFromEvents([owner], T0), 5);
  // G07：DSH 绑定会话里的主人消息落账是 see + source.kind==='owner'，也必须算主人刚说过话。
  assert.equal(H.ownerActiveMinAgoFromEvents([ev({ type: 'see', action: 'see', ts: at(2) }), owner], T0), 2);
  assert.equal(H.ownerActiveMinAgoFromEvents([ev({ type: 'see', source: { kind: 'other', person_id: null }, ts: at(1) }), owner], T0), 5);
  assert.equal(H.ownerActiveMinAgoFromEvents([ev({ type: 'see', source: { kind: 'her', person_id: null }, ts: at(1) }), owner], T0), 5);
  assert.equal(H.ownerActiveMinAgoFromEvents([ev({ source: { kind: 'other', person_id: null }, ts: at(2) }), ev({ source: { kind: 'system', person_id: null }, ts: at(2) }), ev({ source: { kind: 'her', person_id: null }, ts: at(2) })], T0), null);
  assert.equal(H.ownerActiveMinAgoFromEvents([], T0), null); assert.equal(H.ownerActiveMinAgoFromEvents([ev({ ts: iso(T0 + 60000) })], T0), null);
  assert.equal(H.ownerActiveMinAgoFromEvents([ev({ ts: at(10) }), ev({ id: 'ev-2', ts: at(3) })], T0), 3);
  for (const bad of BAD) { assert.doesNotThrow(() => H.ownerActiveMinAgoFromEvents(bad, T0)); assert.equal(H.ownerActiveMinAgoFromEvents(bad, T0), null); }
  assert.equal(H.ownerActiveMinAgoFromEvents([owner], 'x'), null);
  const arr = deepFreeze([owner]), snap = JSON.stringify(arr);
  assert.equal(H.ownerActiveMinAgoFromEvents(arr, T0), 5); assert.equal(JSON.stringify(arr), snap);
  assert.equal(H.countWakesToday([H.wakeOpportunityEvent({ date: DATE, index: 0, instanceId: INST, ts: T0 })], { date: DATE, instanceId: INST }), 1);
  assert.equal(H.countWakesToday([H.wakeOpportunityEvent({ date: DATE, index: 0, instanceId: 'other', ts: T0 })], { date: DATE, instanceId: INST }), 0);
  assert.equal(H.countWakesToday([ev()], { date: DATE, instanceId: INST }), 0);
  for (const bad of BAD) { assert.doesNotThrow(() => H.countWakesToday(bad, bad)); assert.equal(H.countWakesToday(bad, bad), 0); }
});
test('tickWake：槽位 / rest-day / already-claimed / daily-limit / 跨日 min-gap / bad-input', () => {
  const nonSlot = Array.from({ length: 1440 }, (_, i) => i).find((m) => !PLAN.includes(m));
  assert.deepEqual(H.tickWake(tick({ minute: nonSlot })), { ok: true, action: 'skip', why: 'not-scheduled' });
  assert.deepEqual(H.tickWake(tick({ signals: { isRestDay: true } })), { ok: true, action: 'skip', why: 'rest-day' });
  assert.deepEqual(H.tickWake(tick({ signals: { isRestDay: true }, minute: nonSlot })).why, 'rest-day');
  const r = H.tickWake(tick());
  assert.equal(r.ok, true); assert.equal(r.action, 'claim'); assert.equal(r.why, 'due'); assert.equal(r.slotIndex, 0); assert.equal(r.claim.id, H.claimIdOf(DATE, 0, INST));
  okEvent(r.claim.event, 'wake-opportunity');
  assert.equal(r.claim.event.id, r.claim.id); assert.deepEqual(r.claim.event.tags, [`date:${DATE}`, 'slot:0', `instance:${INST}`]); assert.equal(r.claim.event.ts, iso(T0));
  assert.equal(H.tickWake(tick({ events: [r.claim.event] })).why, 'already-claimed');
  assert.equal(H.tickWake(tick({ events: [r.claim.event], minute: PLAN[1] })).why, 'min-gap');
  const c0 = H.wakeOpportunityEvent({ date: DATE, index: 5, instanceId: INST, ts: T0 - 120 * 60000 });
  const c1 = H.wakeOpportunityEvent({ date: DATE, index: 6, instanceId: INST, ts: T0 - 60 * 60000 });
  assert.equal(H.countWakesToday([c0, c1], { date: DATE, instanceId: INST }), 2);
  assert.deepEqual(H.tickWake(tick({ events: [c0, c1] })), { ok: true, action: 'skip', why: 'daily-limit' });
  assert.equal(H.tickWake(tick({ policy: { ...POL, wakesPerDay: 0 } })).why, 'daily-limit');
  const D2 = '2026-12-17', P2 = { window: { start: 0, end: 60 }, wakesPerDay: 1, minGapMin: 45 };
  const s2 = H.planDay({ date: D2, instanceId: INST, policy: P2 }).slots[0], now2 = Date.parse('2026-12-17T00:00:00+08:00') + s2 * 60000;
  const y = H.wakeOpportunityEvent({ date: DATE, index: 0, instanceId: INST, ts: now2 - 15 * 60000 });
  assert.equal(H.tickWake({ date: D2, minute: s2, nowMs: now2, instanceId: INST, events: [y], policy: P2 }).why, 'min-gap');
  const yOld = H.wakeOpportunityEvent({ date: DATE, index: 0, instanceId: INST, ts: now2 - 46 * 60000 });
  assert.equal(H.tickWake({ date: D2, minute: s2, nowMs: now2, instanceId: INST, events: [yOld], policy: P2 }).action, 'claim');
  const badTick = { ok: false, action: 'skip', why: 'bad-input' };
  for (const bad of BAD) { assert.doesNotThrow(() => H.tickWake(bad)); assert.deepEqual(H.tickWake(bad), badTick); }
  for (const patch of [{ date: 'x' }, { minute: 1440 }, { minute: 1.5 }, { nowMs: NaN }, { instanceId: '' }, { events: null }]) assert.deepEqual(H.tickWake(tick(patch)), badTick, JSON.stringify(patch));
  assert.doesNotThrow(() => H.tickWake(the('date', 'minute', 'nowMs', 'instanceId', 'events')));
});
test('tickWake：busy / owner-active（signals 优先，缺则账本只算 owner 真人）', () => {
  assert.deepEqual(H.tickWake(tick({ signals: { busy: true } })), { ok: true, action: 'skip', why: 'busy' });
  assert.deepEqual(H.tickWake(tick({ signals: { ownerActiveMinAgo: 10 } })), { ok: true, action: 'skip', why: 'owner-active' });
  assert.equal(H.tickWake(tick({ signals: { ownerActiveMinAgo: 30 } })).action, 'claim');
  assert.equal(H.tickWake(tick({ signals: { ownerActiveMinAgo: 0 } })).why, 'owner-active');
  const at = (min) => iso(T0 - min * 60000);
  assert.equal(H.tickWake(tick({ events: [ev({ ts: at(5) })] })).why, 'owner-active');
  assert.equal(H.tickWake(tick({ events: [ev({ type: 'see', ts: at(5) })] })).why, 'owner-active');
  assert.equal(H.tickWake(tick({ events: [ev({ type: 'see', source: { kind: 'other', person_id: null }, ts: at(5) })] })).action, 'claim');
  assert.equal(H.tickWake(tick({ events: [ev({ source: { kind: 'system', person_id: null }, ts: at(5) })] })).action, 'claim');
  assert.equal(H.tickWake(tick({ events: [ev({ source: { kind: 'other', person_id: null }, ts: at(5) })] })).action, 'claim');
  assert.equal(H.tickWake(tick({ events: [ev({ ts: at(5) })], signals: { ownerActiveMinAgo: 90 } })).action, 'claim');
  assert.equal(H.tickWake(tick({ signals: {} })).action, 'claim');
});
test('preFollowupRecheck / interruptedClaims / timeout 后 busy 仍阻塞', () => {
  assert.deepEqual(H.preFollowupRecheck({ busy: true, ownerActiveMinAgo: 99 }), { ok: true, proceed: false, why: 'busy' });
  assert.deepEqual(H.preFollowupRecheck({ busy: false, ownerActiveMinAgo: 10 }), { ok: true, proceed: false, why: 'owner-active' });
  assert.equal(H.preFollowupRecheck({ busy: false, ownerActiveMinAgo: 30 }).proceed, true); assert.equal(H.preFollowupRecheck({}).proceed, true); assert.equal(H.preFollowupRecheck(null).ok, false);
  const claim = H.tickWake(tick()).claim, out = H.interruptedClaims([claim.event], { date: DATE, instanceId: INST });
  assert.equal(out.length, 1); assert.equal(out[0].claimId, claim.id); okEvent(out[0].event, 'wake-outcome');
  assert.deepEqual(out[0].event.tags, ['outcome:interrupted']); assert.deepEqual(out[0].event.refs, [claim.id]); assert.equal(out[0].event.ts, claim.event.ts);
  const done = H.wakeOutcomeEvent({ claimId: claim.id, outcome: 'ok', ts: T0 });
  assert.deepEqual(H.interruptedClaims([claim.event, done], { date: DATE, instanceId: INST }), []);
  assert.deepEqual(H.interruptedClaims([claim.event, { ...done, id: 'custom-outcome', refs: [claim.id] }], { date: DATE, instanceId: INST }), []);
  assert.deepEqual(H.interruptedClaims([claim.event], { date: '2026-12-17', instanceId: INST }), []);
  assert.deepEqual(H.interruptedClaims([claim.event], { date: DATE, instanceId: 'other' }), []);
  assert.deepEqual(H.interruptedClaims(null, { date: DATE, instanceId: INST }), []);
  const timeout = H.timeoutWake({ claimId: claim.id, ts: T0 + 300000 });
  okEvent(timeout, 'wake-outcome'); assert.deepEqual(timeout.tags, ['outcome:timeout']);
  const t1 = H.tickWake(tick({ minute: PLAN[1], nowMs: T0 + 60 * 60000, events: [claim.event, timeout], signals: { busy: true } }));
  assert.equal(t1.action, 'skip'); assert.equal(t1.why, 'busy');
  assert.equal(H.tickWake(tick({ minute: PLAN[1], nowMs: T0 + 60 * 60000, events: [claim.event, timeout] })).action, 'claim');
});
test('selectContextForClaim：调 ownturn 候选选择；空候选也给合法事件，不造话题', () => {
  const claimId = H.claimIdOf(DATE, 0, INST);
  const r = H.selectContextForClaim({ claimId, candidates: [{ kind: 'open-plan', ref: 'p1' }, { kind: 'bad', ref: 'x' }], ts: T0 });
  assert.equal(r.ok, true); assert.deepEqual(r.selected, [{ kind: 'open-plan', ref: 'p1' }]);
  okEvent(r.event, 'wake-context-selected'); assert.equal(r.event.id, `wake-context:${claimId}`);
  assert.equal(r.event.refs[0], claimId); assert.equal(r.event.refs.includes('p1'), true); assert.equal(JSON.stringify(r).includes('intention-created'), false);
  const empty = H.selectContextForClaim({ claimId, candidates: [] });
  assert.equal(empty.ok, true); assert.deepEqual(empty.selected, []); okEvent(empty.event, 'wake-context-selected');
  assert.deepEqual(empty.event.refs, [claimId]); assert.equal(JSON.stringify(empty).includes('intention-created'), false);
  assert.deepEqual(H.selectContextForClaim({ claimId, candidates: [{ kind: 'open-plan', ref: 'p1' }], recentSelectedRefs: ['p1'] }).selected, []);
  assert.equal(H.selectContextForClaim({ claimId, candidates: 'x' }).ok, false); assert.equal(H.selectContextForClaim(null).ok, false);
  assert.equal(H.selectContextForClaim({ claimId: '', candidates: [] }).ok, false);
});
test('settleWorldScreen：全成功只扣 1 次；partial/失败不扣；额度耗尽仍 proceed；坏输入不抛', () => {
  const st = { day: DATE, used: 0, riskUntil: 0, riskHalved: false }, base = { state: st, day: DATE, dailyQuota: DAILY_ROAM_QUOTA_MAX, now: T0 };
  const r = H.settleWorldScreen({ ...base, screenOk: true, partial: false });
  assert.deepEqual({ ok: r.ok, proceed: r.proceed, counted: r.counted }, { ok: true, proceed: true, counted: true });
  assert.equal(r.state.used, 1); assert.equal(st.used, 0);
  assert.equal(H.settleWorldScreen({ ...base, screenOk: true, allOk: true }).state.used, 1);
  assert.equal(H.settleWorldScreen({ ...base, screenOk: true, partial: true }).counted, false);
  assert.equal(H.settleWorldScreen({ ...base, screenOk: true, partial: true }).state.used, 0);
  assert.equal(H.settleWorldScreen({ ...base, screenOk: true, allOk: false }).counted, false);
  const fail = H.settleWorldScreen({ ...base, screenOk: false });
  assert.deepEqual({ ok: fail.ok, proceed: fail.proceed, counted: fail.counted, used: fail.state.used }, { ok: true, proceed: true, counted: false, used: 0 });
  const full = { day: DATE, used: 6, riskUntil: 0, riskHalved: false }, quota = H.settleWorldScreen({ ...base, state: full, screenOk: true });
  assert.deepEqual({ ok: quota.ok, proceed: quota.proceed, counted: quota.counted, used: quota.state.used }, { ok: true, proceed: true, counted: false, used: 6 });
  const roll = H.settleWorldScreen({ ...base, state: full, day: '2026-12-17', screenOk: true });
  assert.equal(roll.counted, true); assert.deepEqual([roll.state.day, roll.state.used], ['2026-12-17', 1]);
  const direct = settleRoam(st, { what: 'home', ok: true, day: DATE, dailyQuota: DAILY_ROAM_QUOTA_MAX, now: T0 });
  assert.equal(r.state.used, direct.state.used);
  for (const bad of BAD) { assert.doesNotThrow(() => H.settleWorldScreen(bad)); const x = H.settleWorldScreen(bad); assert.equal(x.ok, true); assert.equal(x.proceed, true); assert.equal(x.counted, false); }
  assert.doesNotThrow(() => H.settleWorldScreen(the('screenOk', 'partial', 'state', 'day', 'dailyQuota', 'now')));
});
test('永不抛：全导出函数扫坏输入；不改入参', () => {
  const src = deepFreeze({ date: DATE, index: 1, instanceId: INST, slotMinute: 600, ts: T0, claimId: 'c', outcome: 'ok', candidates: [], state: { day: DATE, used: 0, riskUntil: 0, riskHalved: false }, screenOk: true, day: DATE, dailyQuota: 6, now: T0 });
  const snap = JSON.stringify(src);
  H.planDay(src); H.wakeOpportunityEvent(src); H.wakeOutcomeEvent(src); H.timeoutWake(src); H.countWakesToday([], src); H.ownerActiveMinAgoFromEvents([], T0);
  H.tickWake(src); H.preFollowupRecheck(src); H.interruptedClaims([], src); H.selectContextForClaim(src); H.settleWorldScreen(src);
  assert.equal(JSON.stringify(src), snap);
  for (const bad of BAD) {
    for (const fn of [H.planDay, H.wakeOpportunityEvent, H.wakeOutcomeEvent, H.timeoutWake, H.preFollowupRecheck, H.selectContextForClaim, H.settleWorldScreen]) assert.doesNotThrow(() => fn(bad));
    assert.doesNotThrow(() => H.countWakesToday(bad, bad)); assert.doesNotThrow(() => H.interruptedClaims(bad, bad));
    assert.doesNotThrow(() => H.wakeSlotId(bad, bad)); assert.doesNotThrow(() => H.claimIdOf(bad, bad, bad));
  }
});
