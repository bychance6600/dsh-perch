import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_POLICY, SPEECH_OUTCOMES, AUTO_RESEND, resolvePolicy, proactiveVerdict, resolveSpeechOutcome, canAcceptStrangerDm } from '../../src/speechpolicy.js';

const badProxy = () => new Proxy({}, { get() { throw new Error('boom'); }, ownKeys() { throw new Error('boom'); }, getPrototypeOf() { throw new Error('boom'); } });
const deepFreeze = (o) => { Object.freeze(o); for (const v of Object.values(o)) if (v && typeof v === 'object') deepFreeze(v); return o; };
const throwingProps = (...keys) => { const o = {}; for (const k of keys) Object.defineProperty(o, k, { get() { throw new Error('boom'); }, enumerable: true }); return o; };

test('常量：DEFAULT_POLICY / SPEECH_OUTCOMES 冻结，AUTO_RESEND=false', () => {
  assert.equal(Object.isFrozen(DEFAULT_POLICY) && Object.isFrozen(SPEECH_OUTCOMES), true);
  assert.deepEqual({ ...DEFAULT_POLICY }, { perRoundMax: 1, ownerCooldownMin: 30, othersCooldownMin: 60, groupDailyMax: 5, quietStartHour: 23, quietEndHour: 8, acquaintanceEnabled: false, strangerProactive: false, sisterEnabled: true, strangerDmEnabled: true, ownerExempt: true });
  assert.deepEqual([...SPEECH_OUTCOMES], ['chosen_silence', 'deferred_by_policy', 'blocked_by_platform', 'delivered', 'delivery_unknown']);
  assert.equal(AUTO_RESEND, false);
});

test('resolvePolicy：区间与类型严格校验，不合法保持默认', () => {
  assert.equal(resolvePolicy({ ownerCooldownMin: 20 }).ownerCooldownMin, 20);
  assert.equal(resolvePolicy({ ownerCooldownMin: 5 }).ownerCooldownMin, 30);
  assert.equal(resolvePolicy({ ownerCooldownMin: 60 }).ownerCooldownMin, 30);
  assert.equal(resolvePolicy({ ownerCooldownMin: 30 }).ownerCooldownMin, 30);
  assert.equal(resolvePolicy({ ownerCooldownMin: 14 }).ownerCooldownMin, 30);
  assert.equal(resolvePolicy({ ownerCooldownMin: 15.5 }).ownerCooldownMin, 30);
  assert.equal(resolvePolicy({ ownerCooldownMin: '20' }).ownerCooldownMin, 30);
  assert.equal(resolvePolicy({ othersCooldownMin: 0 }).othersCooldownMin, 60);
  assert.equal(resolvePolicy({ othersCooldownMin: 1 }).othersCooldownMin, 1);
  assert.equal(resolvePolicy({ othersCooldownMin: 1440 }).othersCooldownMin, 1440);
  assert.equal(resolvePolicy({ othersCooldownMin: 1441 }).othersCooldownMin, 60);
  assert.equal(resolvePolicy({ perRoundMax: 10 }).perRoundMax, 10);
  assert.equal(resolvePolicy({ perRoundMax: 11 }).perRoundMax, 1);
  assert.equal(resolvePolicy({ perRoundMax: 0 }).perRoundMax, 1);
  assert.equal(resolvePolicy({ perRoundMax: 2.5 }).perRoundMax, 1);
  assert.equal(resolvePolicy({ groupDailyMax: 10 }).groupDailyMax, 10);
  assert.equal(resolvePolicy({ groupDailyMax: 0 }).groupDailyMax, 0);
  assert.equal(resolvePolicy({ groupDailyMax: 101 }).groupDailyMax, 5);
  assert.equal(resolvePolicy({ quietStartHour: 24 }).quietStartHour, 23);
  assert.equal(resolvePolicy({ quietStartHour: -1 }).quietStartHour, 23);
  assert.equal(resolvePolicy({ quietEndHour: 6 }).quietEndHour, 6);
  assert.equal(resolvePolicy({ quietEndHour: 24 }).quietEndHour, 8);
  assert.equal(resolvePolicy({ acquaintanceEnabled: 'yes' }).acquaintanceEnabled, false);
  assert.equal(resolvePolicy({ acquaintanceEnabled: 1 }).acquaintanceEnabled, false);
  assert.equal(resolvePolicy({ acquaintanceEnabled: true }).acquaintanceEnabled, true);
  assert.equal(resolvePolicy({ sisterEnabled: false }).sisterEnabled, false);
  assert.equal(resolvePolicy({ strangerDmEnabled: false }).strangerDmEnabled, false);
  assert.equal(resolvePolicy({ ownerExempt: false }).ownerExempt, false);
  assert.equal(resolvePolicy({ strangerProactive: true, sisterEnabled: false }).strangerProactive, true);
});

test('resolvePolicy：缺键/坏对象/getter 抛/Proxy 不抛，返回新对象且不改入参', () => {
  const base = resolvePolicy();
  assert.notEqual(base, DEFAULT_POLICY); assert.deepEqual(base, { ...DEFAULT_POLICY });
  for (const bad of [null, undefined, 'x', 42, true, badProxy(), [], () => {}]) {
    const r = resolvePolicy(bad);
    assert.deepEqual(r, { ...DEFAULT_POLICY });
    assert.notEqual(r, DEFAULT_POLICY);
    assert.equal(Object.getPrototypeOf(r), Object.prototype);
  }
  const r = resolvePolicy(throwingProps('ownerCooldownMin', 'acquaintanceEnabled'));
  assert.equal(r.ownerCooldownMin, 30);
  assert.equal(r.acquaintanceEnabled, false);

  const input = deepFreeze({ ownerCooldownMin: 20, groupDailyMax: 10, extra: 'x' });
  const snap = JSON.stringify(input);
  const out = resolvePolicy(input);
  assert.equal(out.ownerCooldownMin, 20);
  assert.equal(out.groupDailyMax, 10);
  assert.equal('extra' in out, false);
  assert.equal(JSON.stringify(input), snap);
  out.ownerCooldownMin = 30;
  assert.equal(input.ownerCooldownMin, 20);
  assert.equal(DEFAULT_POLICY.ownerCooldownMin, 30);
});

test('proactiveVerdict：owner 豁免静默时段、默认冷却 30 分钟', () => {
  assert.deepEqual(proactiveVerdict({ targetKind: 'owner', sentThisRound: 0, hour: 2 }), { allowed: true, reason: null });
  assert.deepEqual(proactiveVerdict({ targetKind: 'owner', sentThisRound: 0, hour: 23 }), { allowed: true, reason: null });
  assert.deepEqual(proactiveVerdict({ targetKind: 'owner', sentThisRound: 0, sinceLastContactMin: 5 }), { allowed: false, reason: 'cooldown' });
  assert.deepEqual(proactiveVerdict({ targetKind: 'owner', sentThisRound: 0, sinceLastContactMin: 29 }), { allowed: false, reason: 'cooldown' });
  assert.deepEqual(proactiveVerdict({ targetKind: 'owner', sentThisRound: 0, sinceLastContactMin: 30 }), { allowed: true, reason: null });
  assert.deepEqual(proactiveVerdict({ targetKind: 'owner', sentThisRound: 0, sinceLastContactMin: 31 }), { allowed: true, reason: null });
  assert.deepEqual(proactiveVerdict({ targetKind: 'owner', sentThisRound: 0, hour: 2 }, resolvePolicy({ ownerExempt: false })), { allowed: false, reason: 'quiet-hours' });
  assert.deepEqual(proactiveVerdict({ targetKind: 'owner', sentThisRound: 0, sinceLastContactMin: 20 }, resolvePolicy({ ownerCooldownMin: 20 })), { allowed: true, reason: null });
  assert.deepEqual(proactiveVerdict({ targetKind: 'owner', sentThisRound: 1 }), { allowed: false, reason: 'per-round' });
  assert.deepEqual(proactiveVerdict({ targetKind: 'owner', sentThisRound: 0 }), { allowed: true, reason: null });
});

test('proactiveVerdict：acquaintance 默认关、开了之后守冷却与静默时段', () => {
  const a = { targetKind: 'acquaintance', sentThisRound: 0, hour: 10, sinceLastContactMin: 61 };
  assert.deepEqual(proactiveVerdict(a), { allowed: false, reason: 'switch-off' });
  const on = resolvePolicy({ acquaintanceEnabled: true });
  assert.deepEqual(proactiveVerdict(a, on), { allowed: true, reason: null });
  assert.deepEqual(proactiveVerdict({ ...a, sinceLastContactMin: 30 }, on), { allowed: false, reason: 'cooldown' });
  assert.deepEqual(proactiveVerdict({ ...a, sinceLastContactMin: 60 }, on), { allowed: true, reason: null });
  assert.deepEqual(proactiveVerdict({ targetKind: 'acquaintance', sentThisRound: 0, hour: 2 }, on), { allowed: false, reason: 'quiet-hours' });
  for (const hour of [23, 0, 7]) {
    assert.deepEqual(proactiveVerdict({ targetKind: 'acquaintance', sentThisRound: 0, hour }, on), { allowed: false, reason: 'quiet-hours' });
  }
  for (const hour of [8, 22]) {
    assert.deepEqual(proactiveVerdict({ targetKind: 'acquaintance', sentThisRound: 0, hour }, on), { allowed: true, reason: null });
  }
});

test('proactiveVerdict：sister 默认开，可关；stranger 永不主动', () => {
  assert.deepEqual(proactiveVerdict({ targetKind: 'sister', sentThisRound: 0, hour: 10 }), { allowed: true, reason: null });
  assert.deepEqual(proactiveVerdict({ targetKind: 'sister', sentThisRound: 0, hour: 10, sinceLastContactMin: 30 }), { allowed: false, reason: 'cooldown' });
  assert.deepEqual(proactiveVerdict({ targetKind: 'sister', sentThisRound: 0, hour: 10 }, resolvePolicy({ sisterEnabled: false })), { allowed: false, reason: 'switch-off' });
  assert.deepEqual(proactiveVerdict({ targetKind: 'sister', sentThisRound: 0, hour: 2 }), { allowed: false, reason: 'quiet-hours' });
  assert.deepEqual(proactiveVerdict({ targetKind: 'sister', sentThisRound: 0, hour: 10, sinceLastContactMin: 60 }), { allowed: true, reason: null });
  const stranger = { targetKind: 'stranger', sentThisRound: 0, hour: 10 };
  assert.deepEqual(proactiveVerdict(stranger), { allowed: false, reason: 'stranger-never' });
  assert.deepEqual(proactiveVerdict(stranger, resolvePolicy({ strangerProactive: true })), { allowed: true, reason: null }, 'strangerProactive=true 才放开陌生人主动');
  assert.deepEqual(proactiveVerdict(stranger, DEFAULT_POLICY), { allowed: false, reason: 'stranger-never' });
  assert.deepEqual(proactiveVerdict({ targetKind: 'stranger', sentThisRound: 0, hour: 2 }), { allowed: false, reason: 'stranger-never' });
});

test('proactiveVerdict：group 配额/每轮/last-other 冷却', () => {
  const g = { targetKind: 'group', sentThisRound: 0, hour: 10 };
  assert.deepEqual(proactiveVerdict({ ...g, groupSentToday: 4 }), { allowed: true, reason: null });
  assert.deepEqual(proactiveVerdict({ ...g, groupSentToday: 5 }), { allowed: false, reason: 'group-quota' });
  assert.deepEqual(proactiveVerdict({ ...g, groupSentToday: 6 }), { allowed: false, reason: 'group-quota' });
  assert.deepEqual(proactiveVerdict({ ...g, groupSentToday: 5 }, resolvePolicy({ groupDailyMax: 10 })), { allowed: true, reason: null });
  assert.deepEqual(proactiveVerdict({ ...g, groupSentToday: 0 }, resolvePolicy({ groupDailyMax: 0 })), { allowed: false, reason: 'group-quota' });
  assert.deepEqual(proactiveVerdict({ ...g, sentThisRound: 1 }), { allowed: false, reason: 'per-round' });
  assert.deepEqual(proactiveVerdict({ ...g, groupSentToday: 0, sinceLastContactMin: 30 }), { allowed: false, reason: 'cooldown' });
  assert.deepEqual(proactiveVerdict({ ...g, groupSentToday: 0, sinceLastContactMin: 60 }), { allowed: true, reason: null });
  assert.deepEqual(proactiveVerdict({ targetKind: 'group', sentThisRound: 0, hour: 2 }), { allowed: false, reason: 'quiet-hours' });
});

test('proactiveVerdict：判定顺序与 bad-input', () => {
  // 顺序：陌生人先于 switch-off/每轮；switch-off 先于每轮
  assert.deepEqual(proactiveVerdict({ targetKind: 'stranger', sentThisRound: 99, hour: 99 }), { allowed: false, reason: 'stranger-never' });
  assert.deepEqual(proactiveVerdict({ targetKind: 'acquaintance', sentThisRound: 5, hour: 2 }), { allowed: false, reason: 'switch-off' });
  assert.deepEqual(proactiveVerdict({ targetKind: 'sister', sentThisRound: 1, hour: 2 }), { allowed: false, reason: 'per-round' });
  // per-round 先于 hour 校验
  assert.deepEqual(proactiveVerdict({ targetKind: 'sister', sentThisRound: 1, hour: 99 }), { allowed: false, reason: 'per-round' });
  // 缺 hour 跳过静默判定
  assert.deepEqual(proactiveVerdict({ targetKind: 'sister', sentThisRound: 0 }), { allowed: true, reason: null });
  // 缺/非数 since 不触发冷却
  assert.deepEqual(proactiveVerdict({ targetKind: 'sister', sentThisRound: 0, sinceLastContactMin: '5' }), { allowed: true, reason: null });
  assert.deepEqual(proactiveVerdict({ targetKind: 'sister', sentThisRound: 0, sinceLastContactMin: -1 }), { allowed: true, reason: null });
  assert.deepEqual(proactiveVerdict({ targetKind: 'sister', sentThisRound: 0, sinceLastContactMin: NaN }), { allowed: true, reason: null });
  // bad input
  for (const bad of [null, undefined, 'owner', 42, {}, { targetKind: 'robot' }, { targetKind: 1 }, { targetKind: null }]) {
    assert.deepEqual(proactiveVerdict(bad), { allowed: false, reason: 'bad-input' });
  }
  for (const hour of [99, -1, 24, 1.5, '10', NaN, null, Infinity]) {
    assert.deepEqual(proactiveVerdict({ targetKind: 'sister', sentThisRound: 0, hour }), { allowed: false, reason: 'bad-input' });
  }
  // 坏 policy：非普通对象或读字段抛错 → bad-input（fail-closed）
  for (const p of [null, 'x', 42, true, [], () => {}, badProxy()]) {
    assert.deepEqual(proactiveVerdict({ targetKind: 'owner', sentThisRound: 0 }, p), { allowed: false, reason: 'bad-input' });
  }
  assert.deepEqual(proactiveVerdict({ targetKind: 'owner', sentThisRound: 0 }, throwingProps('ownerCooldownMin')), { allowed: false, reason: 'bad-input' });
  assert.deepEqual(proactiveVerdict({ targetKind: 'sister', sentThisRound: 0, hour: 10 }, throwingProps('acquaintanceEnabled')), { allowed: false, reason: 'bad-input' });
  // 单个字段值不合法仍回落默认
  assert.deepEqual(proactiveVerdict({ targetKind: 'owner', sentThisRound: 0, sinceLastContactMin: 10 }, { ownerCooldownMin: 5 }), { allowed: false, reason: 'cooldown' });
  assert.deepEqual(proactiveVerdict({ targetKind: 'owner', sentThisRound: 0 }, Object.create(null)), { allowed: true, reason: null });
  assert.deepEqual(proactiveVerdict(badProxy()), { allowed: false, reason: 'bad-input' });
});

test('proactiveVerdict：不改入参、两次一致、无 score、深冻结不抛', () => {
  const input = deepFreeze({ targetKind: 'sister', sentThisRound: 0, sinceLastContactMin: 70, groupSentToday: 0, hour: 10 });
  const policy = deepFreeze(resolvePolicy({ acquaintanceEnabled: true }));
  const snap = JSON.stringify([input, policy]);
  const r1 = proactiveVerdict(input, policy);
  const r2 = proactiveVerdict(input, policy);
  assert.deepEqual(r1, { allowed: true, reason: null });
  assert.deepEqual(r1, r2);
  assert.deepEqual(Object.keys(r1).sort(), ['allowed', 'reason']);
  assert.equal(JSON.stringify([input, policy]), snap);
  assert.deepEqual(proactiveVerdict(throwingProps('targetKind')), { allowed: false, reason: 'bad-input' });
  const r = proactiveVerdict(deepFreeze({ targetKind: 'sister', sentThisRound: 0, hour: 10 }), badProxy());
  assert.deepEqual(r, { allowed: false, reason: 'bad-input' });
});

test('resolveSpeechOutcome：五态与优先级', () => {
  assert.equal(resolveSpeechOutcome({ chosenSilence: true }), 'chosen_silence');
  assert.equal(resolveSpeechOutcome({ chosenSilence: true, verdict: { allowed: true }, platformBlocked: true }), 'chosen_silence');
  assert.equal(resolveSpeechOutcome({ chosenSilence: true, verdict: { allowed: false, reason: 'cooldown' } }), 'chosen_silence');
  assert.equal(resolveSpeechOutcome({ verdict: { allowed: false, reason: 'cooldown' } }), 'deferred_by_policy');
  assert.equal(resolveSpeechOutcome({ verdict: { allowed: true }, platformBlocked: true }), 'blocked_by_platform');
  assert.equal(resolveSpeechOutcome({ verdict: { allowed: true }, send: { ok: false } }), 'blocked_by_platform');
  assert.equal(resolveSpeechOutcome({ verdict: { allowed: true }, send: { ok: true, confirmed: true } }), 'delivered');
  assert.equal(resolveSpeechOutcome({ verdict: { allowed: true }, send: { ok: true } }), 'delivery_unknown');
  assert.equal(resolveSpeechOutcome({ verdict: { allowed: true } }), 'delivery_unknown');
  assert.equal(resolveSpeechOutcome({ verdict: { allowed: true, reason: null }, send: { ok: true, confirmed: false } }), 'delivery_unknown');
  assert.equal(resolveSpeechOutcome({ verdict: { allowed: true }, send: { ok: false, confirmed: true } }), 'blocked_by_platform');
  assert.equal(resolveSpeechOutcome({ verdict: { allowed: false, reason: 'quiet-hours' }, platformBlocked: true }), 'deferred_by_policy');
  // 平台失败 ≠ 她选择沉默
  assert.notEqual(resolveSpeechOutcome({ verdict: { allowed: true }, send: { ok: false } }), 'chosen_silence');
  // 每个非 null 结果都在枚举里
  const outs = [{ chosenSilence: true }, { verdict: { allowed: false } }, { verdict: { allowed: true }, platformBlocked: true }, { verdict: { allowed: true }, send: { ok: true, confirmed: true } }, { verdict: { allowed: true } }].map(resolveSpeechOutcome);
  for (const o of outs) assert.equal(SPEECH_OUTCOMES.includes(o), true);
});

test('resolveSpeechOutcome：坏 input / 缺 verdict → null，永不抛', () => {
  for (const bad of [null, undefined, 'x', 42, {}, { verdict: null }, { verdict: 'x' }, { verdict: {} }, { verdict: { allowed: 'yes' } }, { send: { ok: true } }, badProxy()]) {
    assert.equal(resolveSpeechOutcome(bad), null);
  }
  assert.equal(resolveSpeechOutcome(throwingProps('chosenSilence')), null);
  assert.equal(resolveSpeechOutcome(throwingProps('verdict')), null);
  assert.equal(resolveSpeechOutcome(throwingProps('send')), null);
  assert.equal(resolveSpeechOutcome({ verdict: { allowed: true }, send: throwingProps('ok') }), null);
});

test('canAcceptStrangerDm：仅普通对象且严格 true 才开；坏 policy fail-closed', () => {
  assert.equal(canAcceptStrangerDm(), true);
  assert.equal(canAcceptStrangerDm(undefined), true);
  assert.equal(canAcceptStrangerDm(DEFAULT_POLICY), true);
  assert.equal(canAcceptStrangerDm(resolvePolicy({ strangerDmEnabled: false })), false);
  assert.equal(canAcceptStrangerDm({ strangerDmEnabled: true }), true);
  assert.equal(canAcceptStrangerDm({ strangerDmEnabled: false }), false);
  assert.equal(canAcceptStrangerDm({ strangerDmEnabled: 'no' }), false);
  assert.equal(canAcceptStrangerDm({ strangerDmEnabled: 1 }), false);
  assert.equal(canAcceptStrangerDm({}), false);
  for (const bad of [null, 'x', 42, true, [], () => {}, badProxy()]) assert.equal(canAcceptStrangerDm(bad), false);
  assert.equal(canAcceptStrangerDm(throwingProps('strangerDmEnabled')), false);
  const lieProxy = new Proxy({ strangerDmEnabled: true }, { get() { throw new Error('boom'); } });
  assert.equal(canAcceptStrangerDm(lieProxy), false);
});

test('resolveSpeechOutcome：不改入参、两次一致、无 score、深冻结不抛', () => {
  const input = deepFreeze({ chosenSilence: false, verdict: { allowed: true, reason: null }, platformBlocked: false, send: { ok: true, confirmed: true } });
  const snap = JSON.stringify(input);
  const o1 = resolveSpeechOutcome(input);
  const o2 = resolveSpeechOutcome(input);
  assert.equal(o1, 'delivered');
  assert.equal(o1, o2);
  assert.equal(JSON.stringify(input), snap);
  assert.equal(JSON.stringify(input).includes('score'), false);
  assert.equal(Object.keys(proactiveVerdict({ targetKind: 'owner', sentThisRound: 0 })).includes('score'), false);
});


test('G14：分钟级静默边界与 quietStartMin/quietEndMin', () => {
  const p = { targetKind: 'sister', sentThisRound: 0, sinceLastContactMin: 60 };
  assert.deepEqual(proactiveVerdict({ ...p, minute: 22 * 60 + 59 }), { allowed: true, reason: null });
  assert.deepEqual(proactiveVerdict({ ...p, minute: 23 * 60 }), { allowed: false, reason: 'quiet-hours' });
  assert.deepEqual(proactiveVerdict({ ...p, minute: 7 * 60 + 59 }), { allowed: false, reason: 'quiet-hours' });
  assert.deepEqual(proactiveVerdict({ ...p, minute: 8 * 60 }), { allowed: true, reason: null });
  const custom = resolvePolicy({ quietStartMin: 22 * 60 + 30, quietEndMin: 7 * 60 + 30 });
  assert.equal(custom.quietStartMin, 1350); assert.equal(custom.quietEndMin, 450);
  assert.equal(custom.quietStartHour, 23); assert.equal(custom.quietEndHour, 8);
  assert.deepEqual(proactiveVerdict({ ...p, minute: 22 * 60 + 29 }, custom), { allowed: true, reason: null });
  assert.deepEqual(proactiveVerdict({ ...p, minute: 22 * 60 + 30 }, custom), { allowed: false, reason: 'quiet-hours' });
  assert.deepEqual(proactiveVerdict({ ...p, minute: 7 * 60 + 29 }, custom), { allowed: false, reason: 'quiet-hours' });
  assert.deepEqual(proactiveVerdict({ ...p, minute: 7 * 60 + 30 }, custom), { allowed: true, reason: null });
  assert.deepEqual(proactiveVerdict({ targetKind: 'owner', sentThisRound: 0, minute: 23 * 60 }), { allowed: true, reason: null });
  assert.deepEqual(proactiveVerdict({ targetKind: 'owner', sentThisRound: 0, minute: 23 * 60 }, resolvePolicy({ ownerExempt: false })), { allowed: false, reason: 'quiet-hours' });
  for (const bad of [1440, -1, 1.5, '1380', NaN]) assert.deepEqual(proactiveVerdict({ ...p, minute: bad }), { allowed: false, reason: 'bad-input' });
  assert.equal(resolvePolicy({ quietStartMin: 1440 }).quietStartMin, undefined);
  assert.equal(resolvePolicy({ quietEndMin: 450 }).quietEndMin, 450);
  assert.deepEqual(proactiveVerdict({ ...p, hour: 23 }), { allowed: false, reason: 'quiet-hours' });
});
