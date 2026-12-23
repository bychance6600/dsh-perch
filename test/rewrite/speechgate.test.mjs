import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GROUP_DELIVERY_RULES, GROUP_COOLDOWN_MIN, SUPPRESSED_EVENT,
  LEAVE_FORM, LEAVE_EVENT_TYPES, resolveGroupPolicy, groupDeliveryVerdict,
  suppressedRecord, leaveVerdict, leaveShape,
} from '../../src/speechgate.js';

const BASE = Object.freeze({
  whitelisted: true, participation: 'balanced', sinceLastGroupMin: 10,
  groupSentToday: 4, hour: 10, sentThisRound: 0, mentionStrangers: false,
});
const GO = Object.freeze({ allowed: true, reason: null });
const BAD = Object.freeze({ allowed: false, reason: 'bad-input' });
const gv = (over = {}, policy) => groupDeliveryVerdict({ ...BASE, ...over }, policy);

test('常量：七条规则/默认值/留话形态/事件类型均冻结', () => {
  assert.deepEqual([...GROUP_DELIVERY_RULES],
    ['whitelist', 'participation', 'cooldown', 'quota', 'quiet-hours', 'per-round', 'no-stranger-mention']);
  assert.ok(Object.isFrozen(GROUP_DELIVERY_RULES));
  assert.equal(GROUP_COOLDOWN_MIN, 10);
  assert.equal(SUPPRESSED_EVENT, 'speech-suppressed');
  assert.ok(Object.isFrozen(LEAVE_FORM));
  assert.equal(LEAVE_FORM.kind, 'sticky-note');
  assert.equal(LEAVE_FORM.surface, 'ui');
  assert.equal(LEAVE_FORM.tool, 'perch_say');
  assert.equal(LEAVE_FORM.to, 'owner');
  assert.equal(LEAVE_FORM.async, true);
  assert.equal(LEAVE_FORM.inbox, false);
  assert.equal('via' in LEAVE_FORM, false);
  assert.deepEqual({ ...LEAVE_FORM },
    { kind: 'sticky-note', surface: 'ui', tool: 'perch_say', to: 'owner', async: true, inbox: false });
  assert.ok(Object.isFrozen(LEAVE_EVENT_TYPES));
  assert.deepEqual([...LEAVE_EVENT_TYPES], ['speech-intent', 'delivery-attempt', 'delivery-result']);
  const s = leaveShape();
  assert.deepEqual(s, LEAVE_FORM);
  assert.deepEqual(s, { kind: 'sticky-note', surface: 'ui', tool: 'perch_say', to: 'owner', async: true, inbox: false });
  assert.notEqual(s, LEAVE_FORM);
  s.to = 'x';
  assert.equal(LEAVE_FORM.to, 'owner');
  assert.equal(Object.isFrozen(leaveShape()), false);
  assert.equal('via' in leaveShape(), false);
  assert.equal(leaveShape().tool, 'perch_say');
});

test('resolveGroupPolicy：默认/边界/坏值回落/永不抛/新对象', () => {
  const d = resolveGroupPolicy();
  assert.equal(d.groupCooldownMin, 10);
  assert.equal(d.perRoundMax, 1);
  assert.equal(d.groupDailyMax, 5);
  assert.equal(d.quietStartHour, 23);
  assert.equal(d.quietEndHour, 8);
  assert.equal(resolveGroupPolicy({ groupCooldownMin: 20 }).groupCooldownMin, 20);
  assert.equal(resolveGroupPolicy({ groupCooldownMin: 1 }).groupCooldownMin, 1);
  assert.equal(resolveGroupPolicy({ groupCooldownMin: 1440 }).groupCooldownMin, 1440);
  for (const bad of [0, 1441, -5, 1.5, '20', null, undefined, NaN, Infinity, true]) {
    assert.equal(resolveGroupPolicy({ groupCooldownMin: bad }).groupCooldownMin, 10);
  }
  for (const bad of [null, 'x', 5, [], () => {}]) {
    assert.doesNotThrow(() => resolveGroupPolicy(bad));
    assert.equal(resolveGroupPolicy(bad).groupCooldownMin, 10);
  }
  const thrower = new Proxy({}, { get() { throw new Error('boom'); } });
  const p = resolveGroupPolicy(thrower);
  assert.equal(p.groupCooldownMin, 10);
  assert.equal(p.ownerCooldownMin, 30);
  const revoked = Proxy.revocable({}, {});
  revoked.revoke();
  assert.equal(resolveGroupPolicy(revoked.proxy).groupCooldownMin, 10);
  const df = Object.freeze({ ...BASE, nested: Object.freeze({ a: 1 }) });
  assert.equal(resolveGroupPolicy(df).groupCooldownMin, 10);
  const src = Object.freeze({ groupCooldownMin: 30 });
  const r1 = resolveGroupPolicy(src);
  r1.groupCooldownMin = 99;
  assert.equal(resolveGroupPolicy(src).groupCooldownMin, 30);
  assert.notEqual(resolveGroupPolicy(src), resolveGroupPolicy(src));
});

test('七条判据逐条 + 全过', () => {
  assert.deepEqual(gv(), GO);
  assert.deepEqual(Object.keys(gv()), ['allowed', 'reason']);
  assert.deepEqual(gv({ whitelisted: false }), { allowed: false, reason: 'not-whitelisted' });
  assert.deepEqual(gv({ whitelisted: 'true' }), { allowed: false, reason: 'not-whitelisted' });
  assert.deepEqual(gv({ participation: 'quiet' }), { allowed: false, reason: 'participation-quiet' });
  assert.deepEqual(gv({ participation: 'loud' }), BAD);
  assert.deepEqual(gv({ participation: undefined }), BAD);
  assert.deepEqual(gv({ participation: 'lively' }), GO);
  assert.deepEqual(gv({ sinceLastGroupMin: 5 }), { allowed: false, reason: 'group-cooldown' });
  assert.deepEqual(gv({ sinceLastGroupMin: 9.99 }), { allowed: false, reason: 'group-cooldown' });
  assert.deepEqual(gv({ sinceLastGroupMin: 10 }), GO);
  assert.deepEqual(gv({ sinceLastGroupMin: 15 }, { groupCooldownMin: 20 }), { allowed: false, reason: 'group-cooldown' });
  assert.deepEqual(gv({ sinceLastGroupMin: 20 }, { groupCooldownMin: 20 }), GO);
  assert.deepEqual(gv({ sinceLastGroupMin: 5 }, { groupCooldownMin: 0 }), { allowed: false, reason: 'group-cooldown' });
  assert.deepEqual(gv({ sinceLastGroupMin: undefined }), GO);
  assert.deepEqual(gv({ sinceLastGroupMin: -1 }), GO);
  assert.deepEqual(gv({ groupSentToday: 5 }), { allowed: false, reason: 'group-quota' });
  assert.deepEqual(gv({ groupSentToday: 4 }), GO);
  assert.deepEqual(gv({ groupSentToday: 2 }, { groupDailyMax: 2 }), { allowed: false, reason: 'group-quota' });
  assert.deepEqual(gv({ hour: 2 }), { allowed: false, reason: 'quiet-hours' });
  assert.deepEqual(gv({ hour: 23 }), { allowed: false, reason: 'quiet-hours' });
  assert.deepEqual(gv({ hour: 7 }), { allowed: false, reason: 'quiet-hours' });
  assert.deepEqual(gv({ hour: 0 }), { allowed: false, reason: 'quiet-hours' });
  assert.deepEqual(gv({ hour: 8 }), GO);
  assert.deepEqual(gv({ hour: 22 }), GO);
  assert.deepEqual(gv({ hour: 99 }), BAD);
  assert.deepEqual(gv({ hour: -1 }), BAD);
  assert.deepEqual(gv({ hour: 10.5 }), BAD);
  assert.deepEqual(gv({ hour: '10' }), BAD);
  assert.deepEqual(gv({ hour: undefined }), GO);
  assert.deepEqual(gv({ hour: 2 }, { quietStartHour: 22, quietEndHour: 6 }), { allowed: false, reason: 'quiet-hours' });
  assert.deepEqual(gv({ hour: 6 }, { quietStartHour: 22, quietEndHour: 6 }), GO);
  assert.deepEqual(gv({ sentThisRound: 1 }), { allowed: false, reason: 'per-round' });
  assert.deepEqual(gv({ sentThisRound: 0 }), GO);
  assert.deepEqual(gv({ sentThisRound: undefined }), GO);
  assert.deepEqual(gv({ mentionStrangers: true }), { allowed: false, reason: 'mentions-stranger' });
  assert.deepEqual(gv({ mentionStrangers: false }), GO);
  assert.deepEqual(gv({ mentionStrangers: 1 }), GO);
});

test('顺序：GROUP_DELIVERY_RULES 先命中先返回', () => {
  assert.deepEqual(groupDeliveryVerdict({ whitelisted: false, participation: 'quiet', sinceLastGroupMin: 0 }),
    { allowed: false, reason: 'not-whitelisted' });
  assert.deepEqual(groupDeliveryVerdict({ whitelisted: true, participation: 'quiet', sinceLastGroupMin: 0 }),
    { allowed: false, reason: 'participation-quiet' });
  assert.deepEqual(groupDeliveryVerdict({ ...BASE, sinceLastGroupMin: 0, groupSentToday: 99 }),
    { allowed: false, reason: 'group-cooldown' });
  assert.deepEqual(groupDeliveryVerdict({ ...BASE, groupSentToday: 99, hour: 2 }),
    { allowed: false, reason: 'group-quota' });
  assert.deepEqual(groupDeliveryVerdict({ ...BASE, hour: 2, sentThisRound: 5 }),
    { allowed: false, reason: 'quiet-hours' });
  assert.deepEqual(groupDeliveryVerdict({ ...BASE, sentThisRound: 5, mentionStrangers: true }),
    { allowed: false, reason: 'per-round' });
});

test('坏输入/坏策略/稀疏/getter 抛/撤销 Proxy 永不抛', () => {
  for (const x of [null, undefined, 'x', 7, [], () => {}, new Proxy({}, { get() { throw new Error('x'); } })]) {
    assert.deepEqual(groupDeliveryVerdict(x), BAD);
  }
  for (const p of [null, 'x', 7, [], true, new Proxy({}, { get() { throw new Error('x'); } })]) {
    assert.deepEqual(groupDeliveryVerdict({ ...BASE }, p), BAD);
  }
  const revoked = Proxy.revocable({}, {});
  revoked.revoke();
  assert.deepEqual(groupDeliveryVerdict({ ...BASE }, revoked.proxy), BAD);
  assert.deepEqual(groupDeliveryVerdict(revoked.proxy, {}), BAD);
  assert.deepEqual(groupDeliveryVerdict(new Proxy({ ...BASE }, { get() { throw new Error('x'); } })), BAD);
  assert.deepEqual(groupDeliveryVerdict({ whitelisted: true }), BAD);
  assert.deepEqual(groupDeliveryVerdict({}), { allowed: false, reason: 'not-whitelisted' });
});

test('不改入参、两次一致、深冻结不抛、无 score', () => {
  const input = Object.freeze({ ...BASE, sinceLastGroupMin: 20, extra: Object.freeze([1]) });
  const policy = Object.freeze({ groupCooldownMin: 20, quietStartHour: 22, quietEndHour: 6 });
  const snapIn = JSON.stringify(input);
  const snapPol = JSON.stringify(policy);
  const r1 = groupDeliveryVerdict(input, policy);
  const r2 = groupDeliveryVerdict(input, policy);
  assert.deepEqual(r1, r2);
  assert.deepEqual(r1, GO);
  assert.equal(JSON.stringify(input), snapIn);
  assert.equal(JSON.stringify(policy), snapPol);
  assert.deepEqual(Object.keys(r1).sort(), ['allowed', 'reason']);
  assert.ok(!JSON.stringify(r1).includes('score'));
  assert.deepEqual(groupDeliveryVerdict(Object.freeze({ ...BASE, hour: 2 }), Object.freeze({})),
    { allowed: false, reason: 'quiet-hours' });
});

test('suppressedRecord：只出 speech-suppressed/deferred_by_policy', () => {
  const rec = suppressedRecord({ allowed: false, reason: 'group-quota' },
    { groupId: '100', ts: '2026-12-15T10:00:00Z' });
  assert.deepEqual(rec, {
    kind: 'speech-suppressed', reasonCode: 'group-quota', outcome: 'deferred_by_policy',
    groupId: '100', ts: '2026-12-15T10:00:00Z',
  });
  assert.equal(rec.kind, SUPPRESSED_EVENT);
  assert.notEqual(rec.outcome, 'chosen_silence');
  assert.deepEqual(Object.keys(rec), ['kind', 'reasonCode', 'outcome', 'groupId', 'ts']);
  assert.equal(suppressedRecord({ allowed: true, reason: null }), null);
  for (const v of [null, undefined, 'x', 5, {}, { allowed: 'false', reason: 'x' }, { reason: 'x' }]) {
    assert.equal(suppressedRecord(v), null);
  }
  const revoked = Proxy.revocable({}, {});
  revoked.revoke();
  assert.equal(suppressedRecord(revoked.proxy), null);
  assert.equal(suppressedRecord(new Proxy({}, { get() { throw new Error('x'); } })), null);
  assert.deepEqual(suppressedRecord({ allowed: false }), {
    kind: 'speech-suppressed', reasonCode: 'bad-input', outcome: 'deferred_by_policy', groupId: null, ts: null,
  });
  assert.equal(suppressedRecord({ allowed: false, reason: 5 }).reasonCode, 'bad-input');
  assert.equal(suppressedRecord({ allowed: false, reason: 'group-cooldown' }).reasonCode, 'group-cooldown');
  for (const meta of [null, 'x', 5, [], new Proxy({}, { get() { throw new Error('x'); } })]) {
    const r = suppressedRecord({ allowed: false, reason: 'group-quota' }, meta);
    assert.equal(r.reasonCode, 'group-quota');
    assert.equal(r.groupId, null);
    assert.equal(r.ts, null);
  }
  assert.equal(suppressedRecord({ allowed: false, reason: 'x' }, { groupId: '', ts: 5 }).groupId, null);
  const rNoG = suppressedRecord({ allowed: false, reason: 'x' }, { groupId: '  ', ts: 't' });
  assert.equal(rNoG.groupId, null);
  assert.equal(rNoG.ts, 't');
  let reads = 0;
  const stateful = suppressedRecord({ allowed: false, get reason() { reads += 1; return reads === 1 ? 'group-quota' : 7; } });
  assert.equal(stateful.reasonCode, 'group-quota');
  assert.equal(reads, 1);
  assert.equal(suppressedRecord({ allowed: false, reason: '' }).reasonCode, 'bad-input');
  const r1 = suppressedRecord({ allowed: false, reason: 'per-round' }, { groupId: 'g' });
  const r2 = suppressedRecord({ allowed: false, reason: 'per-round' }, { groupId: 'g' });
  assert.deepEqual(r1, r2);
  assert.notEqual(r1, r2);
});

test('leaveVerdict：owner 同一套 proactive 规则（默认冷却 30 分钟）', () => {
  assert.deepEqual(leaveVerdict({ sentThisRound: 0, sinceLastContactMin: 30, hour: 10 }), GO);
  assert.deepEqual(leaveVerdict({ sentThisRound: 0, sinceLastContactMin: 29, hour: 10 }), { allowed: false, reason: 'cooldown' });
  assert.deepEqual(leaveVerdict({ sentThisRound: 1, sinceLastContactMin: 30, hour: 10 }), { allowed: false, reason: 'per-round' });
  assert.deepEqual(leaveVerdict({ sentThisRound: 0, sinceLastContactMin: 30, hour: 2 }), GO);
  assert.deepEqual(leaveVerdict({ sentThisRound: 0, sinceLastContactMin: 30, hour: 23 }), GO);
  assert.deepEqual(leaveVerdict({ sentThisRound: 0, sinceLastContactMin: 30, hour: 99 }), BAD);
  assert.deepEqual(leaveVerdict({ sentThisRound: 0, sinceLastContactMin: 25, hour: 10 }, { ownerCooldownMin: 30 }),
    { allowed: false, reason: 'cooldown' });
  assert.deepEqual(leaveVerdict({ sentThisRound: 0, sinceLastContactMin: 20, hour: 10 }, { ownerCooldownMin: 30 }),
    { allowed: false, reason: 'cooldown' });
  assert.deepEqual(leaveVerdict({ sentThisRound: 0, sinceLastContactMin: 30, hour: 10 }, { ownerCooldownMin: 30 }), GO);
  assert.deepEqual(leaveVerdict({ sentThisRound: 0, sinceLastContactMin: 30, hour: 2 }, { ownerExempt: false }),
    { allowed: false, reason: 'quiet-hours' });
  assert.deepEqual(leaveVerdict({ sentThisRound: 0, sinceLastContactMin: 30 }), GO);
  for (const x of [null, undefined, 'x', 5, [], () => {}]) {
    assert.deepEqual(leaveVerdict(x), BAD);
  }
  for (const p of [null, 'x', 5, [], new Proxy({}, { get() { throw new Error('x'); } })]) {
    assert.deepEqual(leaveVerdict({ sentThisRound: 0, sinceLastContactMin: 30, hour: 10 }, p), BAD);
  }
  const revoked = Proxy.revocable({}, {});
  revoked.revoke();
  assert.deepEqual(leaveVerdict(revoked.proxy), BAD);
  assert.deepEqual(leaveVerdict({ sentThisRound: 0, sinceLastContactMin: 16 }, revoked.proxy), BAD);
  assert.deepEqual(leaveVerdict(new Proxy({ sentThisRound: 0 }, { get() { throw new Error('x'); } })), BAD);
  const input = Object.freeze({ sentThisRound: 0, sinceLastContactMin: 16, hour: 10 });
  const policy = Object.freeze({ ownerCooldownMin: 16 });
  const snap = JSON.stringify(input);
  const r1 = leaveVerdict(input, policy);
  assert.deepEqual(r1, GO);
  assert.deepEqual(leaveVerdict(input, policy), r1);
  assert.equal(JSON.stringify(input), snap);
  assert.deepEqual(Object.keys(r1).sort(), ['allowed', 'reason']);
});


test('G14：群投递静默时段支持分钟精度与 quietStartMin/quietEndMin', () => {
  assert.deepEqual(gv({ minute: 22 * 60 + 59 }), GO);
  assert.deepEqual(gv({ minute: 23 * 60 }), { allowed: false, reason: 'quiet-hours' });
  assert.deepEqual(gv({ minute: 7 * 60 + 59 }), { allowed: false, reason: 'quiet-hours' });
  assert.deepEqual(gv({ minute: 8 * 60 }), GO);
  const custom = { quietStartMin: 22 * 60 + 30, quietEndMin: 7 * 60 + 30 };
  assert.deepEqual(gv({ minute: 22 * 60 + 29 }, custom), GO);
  assert.deepEqual(gv({ minute: 22 * 60 + 30 }, custom), { allowed: false, reason: 'quiet-hours' });
  assert.deepEqual(gv({ minute: 7 * 60 + 29 }, custom), { allowed: false, reason: 'quiet-hours' });
  assert.deepEqual(gv({ minute: 7 * 60 + 30 }, custom), GO);
  for (const bad of [1440, -1, 1.5, '1380']) assert.deepEqual(gv({ minute: bad }), BAD);
  assert.deepEqual(gv({ minute: 22 * 60 + 59 }, { quietStartHour: 22, quietEndHour: 6 }), { allowed: false, reason: 'quiet-hours' });
});
