import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_POLICY, REST_STATUS, WAKE_WHY, REST_MARKER, resolveSchedulePolicy, scheduleDay, isDue, requestRest, decideRest, isRestDay, shouldWake } from '../../src/scheduler.js';

const revoked = () => { const r = Proxy.revocable({}, {}); r.revoke(); return r.proxy; };
const badProxy = () => new Proxy({}, { get() { throw new Error('boom'); }, ownKeys() { throw new Error('boom'); }, getPrototypeOf() { throw new Error('boom'); } });
const throwingProps = (...keys) => { const o = {}; for (const k of keys) Object.defineProperty(o, k, { get() { throw new Error('boom'); }, enumerable: true }); return o; };
const propThrow = (base, key) => { const o = { ...base }; Object.defineProperty(o, key, { get() { throw new Error('boom'); }, enumerable: true }); return o; };
const deepFreeze = (o) => { Object.freeze(o); for (const v of Object.values(o)) if (v && typeof v === 'object') deepFreeze(v); return o; };
const gaps = (slots) => slots.slice(1).map((s, i) => s - slots[i]);
const BAD_INPUTS = [null, undefined, 'x', 42, true, [], () => {}, revoked(), badProxy()];
const WAKE = { minute: 600, wakesToday: 0, lastWakeMinute: null, busy: false, ownerActiveMinAgo: null, isRestDay: false, scheduled: true };
const DEF = { window: { start: 480, end: 1380 }, wakesPerDay: 4, minGapMin: 45, ownerActiveWindowMin: 30, eveningSummary: true };
const noWake = (why) => ({ ok: true, wake: false, why });
const wake = (why) => ({ ok: true, wake: true, why });
const badWake = { ok: false, wake: false, why: 'bad-input' };

test('常量：冻结且与契约一致', () => {
  assert.equal(Object.isFrozen(DEFAULT_POLICY) && Object.isFrozen(DEFAULT_POLICY.window), true);
  assert.deepEqual(JSON.parse(JSON.stringify(DEFAULT_POLICY)), DEF);
  assert.equal(Object.isFrozen(REST_STATUS) && Object.isFrozen(WAKE_WHY) && Object.isFrozen(REST_MARKER), true);
  assert.deepEqual([...REST_STATUS], ['pending', 'approved', 'declined']);
  assert.deepEqual([...WAKE_WHY], ['due', 'evening-summary', 'rest-day', 'outside-window', 'daily-limit', 'min-gap', 'busy', 'owner-active', 'not-scheduled', 'bad-input']);
  assert.deepEqual({ ...REST_MARKER }, { rest: true });
});
test('resolveSchedulePolicy：合法覆盖逐键接受（含边界）', () => {
  assert.deepEqual(resolveSchedulePolicy({ window: { start: 0, end: 1440 }, wakesPerDay: 4, minGapMin: 720, ownerActiveWindowMin: 240, eveningSummary: false }),
    { window: { start: 0, end: 1440 }, wakesPerDay: 4, minGapMin: 720, ownerActiveWindowMin: 240, eveningSummary: false });
  assert.equal(resolveSchedulePolicy({ wakesPerDay: 0 }).wakesPerDay, 0);
  assert.deepEqual(resolveSchedulePolicy({ window: { start: 0, end: 1 }, wakesPerDay: 1, minGapMin: 1, ownerActiveWindowMin: 1, eveningSummary: true }),
    { window: { start: 0, end: 1 }, wakesPerDay: 1, minGapMin: 1, ownerActiveWindowMin: 1, eveningSummary: true });
  assert.deepEqual(resolveSchedulePolicy({ window: { start: 1439, end: 1440 } }).window, { start: 1439, end: 1440 });
  assert.deepEqual(resolveSchedulePolicy({ window: { start: 600, end: 780 } }).window, { start: 600, end: 780 });
});
test('resolveSchedulePolicy：坏值/缺键/坏对象/抛错回落默认，新对象不改入参', () => {
  const r0 = resolveSchedulePolicy();
  assert.deepEqual(r0, DEF); assert.notEqual(r0, DEFAULT_POLICY); assert.notEqual(r0.window, DEFAULT_POLICY.window);
  for (const w of [null, 'x', [], { start: -1, end: 100 }, { start: 1440, end: 100 }, { start: 0, end: 1441 }, { start: 1.5, end: 10 }, { start: '480', end: 1000 }, { start: 0 }, { end: 1000 }, { start: 0, end: 'x' }]) {
    assert.deepEqual(resolveSchedulePolicy({ window: w }).window, DEF.window, JSON.stringify(w));
  }
  // G13：start===end 全天；start>end 跨夜（原样保存，不再回落默认）
  assert.deepEqual(resolveSchedulePolicy({ window: { start: 100, end: 100 } }).window, { start: 100, end: 100 });
  assert.deepEqual(resolveSchedulePolicy({ window: { start: 200, end: 100 } }).window, { start: 200, end: 100 });
  assert.deepEqual(resolveSchedulePolicy({ window: { start: 1320, end: 0 } }).window, { start: 1320, end: 0 });
  for (const v of [5, 25, -1, 4.5, '4', null, NaN, Infinity]) assert.equal(resolveSchedulePolicy({ wakesPerDay: v }).wakesPerDay, 4);
  for (const v of [0, 721, -1, 1.5, '45', null, NaN]) assert.equal(resolveSchedulePolicy({ minGapMin: v }).minGapMin, 45);
  for (const v of [0, 241, -1, 30.5, '30', null, NaN]) assert.equal(resolveSchedulePolicy({ ownerActiveWindowMin: v }).ownerActiveWindowMin, 30);
  for (const v of ['true', 1, 0, null, undefined]) assert.equal(resolveSchedulePolicy({ eveningSummary: v }).eveningSummary, true);
  assert.deepEqual(resolveSchedulePolicy({ wakesPerDay: 3, window: { start: 100, end: 100 }, minGapMin: 'x', eveningSummary: false }), { ...DEF, window: { start: 100, end: 100 }, wakesPerDay: 3, eveningSummary: false });
  for (const bad of BAD_INPUTS) { const r = resolveSchedulePolicy(bad); assert.deepEqual(r, DEF); assert.notEqual(r, DEFAULT_POLICY); }
  assert.deepEqual(resolveSchedulePolicy(throwingProps('window', 'wakesPerDay', 'minGapMin', 'ownerActiveWindowMin', 'eveningSummary')), DEF);
  assert.deepEqual(resolveSchedulePolicy({ window: throwingProps('start', 'end'), wakesPerDay: 2 }), { ...DEF, wakesPerDay: 2 });
  let reads = 0; const once = resolveSchedulePolicy({ get wakesPerDay() { return ++reads === 1 ? 4 : 99; } }); assert.equal(once.wakesPerDay, 4); assert.equal(reads, 1);
  const input = deepFreeze({ window: deepFreeze({ start: 600, end: 780 }), wakesPerDay: 2, extra: 'x' });
  const snap = JSON.stringify(input); const out = resolveSchedulePolicy(input);
  assert.equal(JSON.stringify(input), snap); assert.equal(out.window.start, 600); assert.notEqual(out.window, input.window); assert.equal('extra' in out, false);
  out.window.start = 1; out.wakesPerDay = 9;
  assert.equal(input.window.start, 600); assert.equal(input.wakesPerDay, 2); assert.equal(DEFAULT_POLICY.window.start, 480);
});
test('scheduleDay：默认 s1 随机分布、约束齐全、确定性、不同 seed 不全等', () => {
  const r1 = scheduleDay({ seed: 's1' });
  assert.equal(r1.ok, true); assert.equal(r1.reason, null); assert.equal(r1.slots.length, 4);
  for (const m of r1.slots) { assert.equal(Number.isInteger(m), true); assert.equal(m >= 480 && m < 1380, true); }
  assert.deepEqual([...r1.slots].sort((a, b) => a - b), r1.slots);
  for (const g of gaps(r1.slots)) assert.equal(g >= 45, true);
  assert.equal(new Set(gaps(r1.slots)).size > 1, true);
  const r1b = scheduleDay({ seed: 's1' });
  assert.deepEqual(r1b, r1); assert.notEqual(r1b.slots, r1.slots);
  const s2 = scheduleDay({ seed: 's2' }); assert.equal(s2.ok, true); assert.equal(s2.slots.length, 4); assert.notDeepEqual(s2.slots, r1.slots);
  const n = scheduleDay({ seed: 42 });
  assert.equal(n.ok, true); assert.equal(n.slots.length, 4); assert.deepEqual(scheduleDay({ seed: 42 }), n);
  assert.deepEqual(Object.keys(r1).sort(), ['ok', 'reason', 'slots']);
  assert.equal(JSON.stringify(r1).includes('score'), false);
});
test('scheduleDay：自定义窗/次数/间隔与窄窗 maxFit 截断', () => {
  const r = scheduleDay({ seed: 's1', wakesPerDay: 2, window: { start: 600, end: 780 }, minGapMin: 45 });
  assert.equal(r.ok, true); assert.equal(r.slots.length, 2); assert.equal(r.reason, null);
  for (const m of r.slots) assert.equal(m >= 600 && m < 780, true);
  assert.equal(gaps(r.slots)[0] >= 45, true);
  const narrow = scheduleDay({ seed: 's1', window: { start: 0, end: 60 }, wakesPerDay: 4, minGapMin: 45 });
  assert.equal(narrow.ok, true); assert.equal(narrow.slots.length, 2);
  assert.equal(0 <= narrow.slots[0] && narrow.slots[0] < 60, true); assert.equal(narrow.slots[1] >= 45 && narrow.slots[1] < 60, true);
  const tiny = scheduleDay({ seed: 's1', window: { start: 10, end: 40 }, wakesPerDay: 4, minGapMin: 45 });
  assert.equal(tiny.slots.length, 1); assert.equal(tiny.slots[0] >= 10 && tiny.slots[0] < 40, true);
  const many = scheduleDay({ seed: 's2', wakesPerDay: 4 });
  assert.equal(many.slots.length, 4);
  for (const g of gaps(many.slots)) assert.equal(g >= 45, true);
  assert.equal(many.slots[many.slots.length - 1] < 1380, true);
  assert.deepEqual(scheduleDay({ seed: 's1', wakesPerDay: 0 }), { ok: true, slots: [], reason: null });
  assert.deepEqual(scheduleDay({ seed: 's1', wakesPerDay: 5 }).slots, scheduleDay({ seed: 's1', wakesPerDay: 4 }).slots);
  const one = scheduleDay({ seed: 's3', wakesPerDay: 1 });
  assert.equal(one.slots.length, 1); assert.equal(one.slots[0] >= 480 && one.slots[0] < 1380, true);
});
test('scheduleDay：坏 seed / 坏 input / getter 抛错 / 撤销 Proxy / 深冻结 / 不改入参', () => {
  const badSeed = { ok: false, slots: null, reason: 'bad-seed' }; const badIn = { ok: false, slots: null, reason: 'bad-input' };
  for (const seed of [undefined, '', {}, [], null, true, () => {}, NaN, Infinity, -Infinity]) { assert.deepEqual(scheduleDay({ seed }), badSeed, String(seed)); }
  assert.deepEqual(scheduleDay({ wakesPerDay: 2 }), badSeed);
  for (const bad of BAD_INPUTS) assert.deepEqual(scheduleDay(bad), badIn);
  assert.deepEqual(scheduleDay(throwingProps('seed')), badIn);
  const t = throwingProps('window', 'wakesPerDay', 'minGapMin', 'ownerActiveWindowMin'); t.seed = 's1'; const fallback = scheduleDay(t);
  assert.equal(fallback.ok, true); assert.equal(fallback.slots.length, 4);
  const input = deepFreeze({ seed: 's1', window: deepFreeze({ start: 600, end: 780 }), wakesPerDay: 2, minGapMin: 45 });
  const snap = JSON.stringify(input); const a = scheduleDay(input); const b = scheduleDay(input);
  assert.equal(a.ok, true); assert.equal(a.slots.length, 2); assert.deepEqual(a, b); assert.equal(JSON.stringify(input), snap);
  a.slots.push(999); assert.equal(JSON.stringify(input), snap); assert.equal(scheduleDay(input).slots.length, 2);
});
test('isDue：命中/未命中/坏输入/永不抛', () => {
  const slots = scheduleDay({ seed: 's1' }).slots;
  assert.equal(isDue(slots, slots[0]), true); assert.equal(isDue(slots, slots[3]), true);
  assert.equal(isDue(slots, -1), false); assert.equal(isDue(slots, 480), false);
  assert.equal(isDue(slots, slots[0] + 0.5), false); assert.equal(isDue(slots, '586'), false);
  assert.equal(isDue(slots, NaN), false); assert.equal(isDue(null, 600), false); assert.equal(isDue(slots, undefined), false);
  for (const bad of BAD_INPUTS) assert.equal(isDue(bad, 586), false);
  assert.equal(isDue([600], 600), true); assert.equal(isDue(new Proxy([], { get() { throw new Error('boom'); } }), 1), false);
});
test('歇一天·requestRest：只能她发起，pending 形状', () => {
  assert.deepEqual(requestRest({ day: '2026-12-16', by: 'her', reason: '累了' }), { ok: true, request: { day: '2026-12-16', by: 'her', reason: '累了', status: 'pending' }, reason: null });
  assert.deepEqual(requestRest({ day: '2026-12-16', by: 'her', reason: null }), { ok: true, request: { day: '2026-12-16', by: 'her', reason: null, status: 'pending' }, reason: null });
  assert.equal(REST_STATUS.includes('pending'), true);
  assert.deepEqual(requestRest({ day: '2026-12-16', by: 'owner', reason: 'x' }), { ok: false, request: null, reason: 'not-her' });
  assert.deepEqual(requestRest({ day: '2026-12-16', reason: 'x' }), { ok: false, request: null, reason: 'not-her' });
  for (const reason of [undefined, '', 0, 42, true]) assert.deepEqual(requestRest({ day: '2026-12-16', by: 'her', reason }), { ok: false, request: null, reason: 'bad-input' }, String(reason));
  for (const day of ['2026/12/16', '2026-12-1', '20261216', '', null, undefined, '2026-12-16T00:00']) assert.deepEqual(requestRest({ day, by: 'her', reason: 'x' }), { ok: false, request: null, reason: 'bad-day' }, String(day));
  for (const bad of BAD_INPUTS) assert.deepEqual(requestRest(bad), { ok: false, request: null, reason: 'bad-input' });
  assert.deepEqual(requestRest(throwingProps('day')), { ok: false, request: null, reason: 'bad-input' });
  assert.deepEqual(requestRest(propThrow({ day: '2026-12-16', by: 'her' }, 'reason')), { ok: false, request: null, reason: 'bad-input' });
  const input = deepFreeze({ day: '2026-12-16', by: 'her', reason: '累了' }); const snap = JSON.stringify(input);
  assert.equal(requestRest(input).ok, true); assert.equal(JSON.stringify(input), snap);
});
test('歇一天·decideRest：只能主人裁决，批准出 marker、拒绝 marker null、不改 req', () => {
  const req = requestRest({ day: '2026-12-16', by: 'her', reason: '累了' }).request;
  const reqSnap = JSON.stringify(req);
  const approved = decideRest(req, { by: 'owner', approve: true });
  assert.deepEqual(approved, { ok: true, status: 'approved', marker: { day: '2026-12-16', rest: true }, reason: null });
  assert.deepEqual({ ...approved.marker }, { day: '2026-12-16', rest: true });
  const declined = { ok: true, status: 'declined', marker: null, reason: null };
  assert.deepEqual(decideRest(req, { by: 'owner', approve: false }), declined);
  assert.deepEqual(decideRest(req, { by: 'owner', approve: 'true' }), declined);
  assert.deepEqual(decideRest(req, { by: 'owner' }), declined);
  const notOwner = { ok: false, status: null, marker: null, reason: 'not-owner' };
  for (const d of [{ by: 'her', approve: true }, { by: 'owner2', approve: true }, { approve: true }, null, undefined, 'owner', [], badProxy(), revoked()]) assert.deepEqual(decideRest(req, d), notOwner);
  const badReq = { ok: false, status: null, marker: null, reason: 'bad-request' };
  const badReqs = [null, undefined, {}, 'req', [], revoked(), badProxy(), { ...req, status: 'approved' }, { ...req, status: 'declined' }, { ...req, status: undefined }, { ...req, by: 'owner' }, { ...req, by: undefined }, { ...req, day: '2026/12/16' }, { ...req, day: undefined }, { day: '2026-12-16', by: 'her' }, { status: 'pending', by: 'her', day: 'x' }];
  for (const bad of badReqs) assert.deepEqual(decideRest(bad, { by: 'owner', approve: true }), badReq);
  assert.deepEqual(decideRest(throwingProps('status'), { by: 'owner', approve: true }), badReq);
  const fr = deepFreeze({ day: '2026-12-16', by: 'her', reason: '累了', status: 'pending' });
  assert.equal(decideRest(fr, deepFreeze({ by: 'owner', approve: true })).status, 'approved');
  assert.deepEqual(decideRest(req, { by: 'owner', approve: true }), approved);
  assert.equal(JSON.stringify(req), reqSnap); assert.equal(req.status, 'pending'); assert.equal('marker' in req, false);
});
test('歇一天·isRestDay 读标记；三段闭环（批准→跳过，拒绝→照常）', () => {
  const req = requestRest({ day: '2026-12-16', by: 'her', reason: '累了' }).request;
  const marker = decideRest(req, { by: 'owner', approve: true }).marker;
  assert.equal(isRestDay([marker], '2026-12-16'), true); assert.equal(isRestDay([marker], '2026-12-17'), false);
  assert.equal(isRestDay([{ day: '2026-12-16', rest: false }], '2026-12-16'), false);
  assert.equal(isRestDay([{ day: '2026-12-16', rest: 'true' }], '2026-12-16'), false);
  assert.equal(isRestDay([{ day: '2026-12-16' }], '2026-12-16'), false);
  assert.equal(isRestDay([{ rest: true }], '2026-12-16'), false);
  assert.equal(isRestDay([{ rest: true }], undefined), false); assert.equal(isRestDay([REST_MARKER], undefined), false); assert.equal(isRestDay([REST_MARKER], null), false); assert.equal(isRestDay([{ day: '2026-12-16', rest: true }], '2026-12-16'), true);
  assert.equal(isRestDay([null, 'x', 1, [], { day: '2026-12-16', rest: true }], '2026-12-16'), true);
  assert.equal(isRestDay([null, 'x', 1, [], {}], '2026-12-16'), false);
  for (const bad of [null, undefined, 'x', 42, {}, { day: '2026-12-16', rest: true }, revoked(), badProxy(), throwingProps('0')]) assert.equal(isRestDay(bad, '2026-12-16'), false);
  const throwingItem = new Proxy({}, { get() { throw new Error('boom'); } });
  assert.equal(isRestDay([throwingItem, marker], '2026-12-16'), true); assert.equal(isRestDay([throwingItem], '2026-12-16'), false);
  assert.equal(isRestDay(deepFreeze([{ day: '2026-12-16', rest: true }]), '2026-12-16'), true);
  const declined = decideRest(req, { by: 'owner', approve: false });
  assert.equal(isRestDay([declined.marker], '2026-12-16'), false);
  assert.deepEqual(shouldWake({ ...WAKE, minute: 400, wakesToday: 99, lastWakeMinute: 599, busy: true, ownerActiveMinAgo: 1, isRestDay: isRestDay([marker], '2026-12-16') }), noWake('rest-day'));
  assert.deepEqual(shouldWake({ ...WAKE, isRestDay: isRestDay([marker], '2026-12-17') }), wake('due'));
});
test('shouldWake：三域示例逐条 + 边界值', () => {
  const cases = [
    [{}, wake('due')], [{ isRestDay: true }, noWake('rest-day')], [{ minute: 400 }, noWake('outside-window')],
    [{ minute: 1380 }, noWake('outside-window')], [{ minute: 480 }, wake('due')], [{ minute: 1379 }, wake('due')],
    [{ wakesToday: 4 }, noWake('daily-limit')], [{ wakesToday: 3 }, wake('due')],
    [{ lastWakeMinute: 580 }, noWake('min-gap')], [{ lastWakeMinute: 600 }, noWake('min-gap')],
    [{ lastWakeMinute: 555 }, wake('due')], [{ lastWakeMinute: 605 }, wake('due')],
    [{ busy: true }, noWake('busy')], [{ busy: 'true' }, wake('due')],
    [{ ownerActiveMinAgo: 5 }, noWake('owner-active')], [{ ownerActiveMinAgo: 29 }, noWake('owner-active')],
    [{ ownerActiveMinAgo: 30 }, wake('due')], [{ ownerActiveMinAgo: 0 }, noWake('owner-active')],
    [{ ownerActiveMinAgo: -5 }, wake('due')],
    [{ scheduled: false, eveningSummary: true }, wake('evening-summary')],
    [{ scheduled: false, eveningSummary: false }, noWake('not-scheduled')],
    [{ scheduled: false }, noWake('not-scheduled')],
    [{ scheduled: undefined, eveningSummary: true }, wake('evening-summary')],
    [{ scheduled: 'true', eveningSummary: 'true' }, noWake('not-scheduled')],
  ];
  for (const [patch, want] of cases) assert.deepEqual(shouldWake({ ...WAKE, ...patch }), want, JSON.stringify(patch));
  for (const w of [-1, -100, null, undefined, '4', NaN, Infinity]) assert.deepEqual(shouldWake({ ...WAKE, wakesToday: w }), wake('due'), String(w));
  for (const l of [null, undefined, '580', NaN, Infinity]) assert.deepEqual(shouldWake({ ...WAKE, lastWakeMinute: l }), wake('due'), String(l));
  for (const a of [null, undefined, '5', NaN, Infinity]) assert.deepEqual(shouldWake({ ...WAKE, ownerActiveMinAgo: a }), wake('due'), String(a));
});
test('shouldWake：判定顺序固定（命中即返回）与自定义 policy', () => {
  assert.deepEqual(shouldWake({ ...WAKE, isRestDay: true, minute: -1 }), noWake('rest-day'));
  assert.deepEqual(shouldWake({ ...WAKE, isRestDay: true, minute: 400, scheduled: false }), noWake('rest-day'));
  assert.deepEqual(shouldWake({ ...WAKE, minute: 400, wakesToday: 4, lastWakeMinute: 590, busy: true, ownerActiveMinAgo: 1 }), noWake('outside-window'));
  assert.deepEqual(shouldWake({ ...WAKE, wakesToday: 4, lastWakeMinute: 590, busy: true, ownerActiveMinAgo: 1 }), noWake('daily-limit'));
  assert.deepEqual(shouldWake({ ...WAKE, lastWakeMinute: 590, busy: true, ownerActiveMinAgo: 1 }), noWake('min-gap'));
  assert.deepEqual(shouldWake({ ...WAKE, busy: true, ownerActiveMinAgo: 1 }), noWake('busy'));
  assert.deepEqual(shouldWake({ ...WAKE, ownerActiveMinAgo: 1, scheduled: true }), noWake('owner-active'));
  assert.deepEqual(shouldWake({ ...WAKE, scheduled: true, eveningSummary: true }), wake('due'));
  assert.deepEqual(shouldWake({ ...WAKE, minute: 360, wakesToday: 2 }, { window: { start: 300, end: 400 }, wakesPerDay: 2 }), noWake('daily-limit'));
  assert.deepEqual(shouldWake({ ...WAKE, minute: 360 }, { window: { start: 300, end: 400 }, wakesPerDay: 2 }), wake('due'));
  assert.deepEqual(shouldWake({ ...WAKE, lastWakeMinute: 580 }, { minGapMin: 20 }), wake('due'));
  assert.deepEqual(shouldWake({ ...WAKE, lastWakeMinute: 585 }, { minGapMin: 20 }), noWake('min-gap'));
  assert.deepEqual(shouldWake({ ...WAKE, ownerActiveMinAgo: 10 }, { ownerActiveWindowMin: 10 }), wake('due'));
  assert.deepEqual(shouldWake({ ...WAKE, ownerActiveMinAgo: 9 }, { ownerActiveWindowMin: 10 }), noWake('owner-active'));
  assert.deepEqual(shouldWake({ ...WAKE, scheduled: false, eveningSummary: true }, { eveningSummary: false }), noWake('not-scheduled'));
  assert.deepEqual(shouldWake({ ...WAKE, wakesToday: 3 }, { wakesPerDay: 3 }), noWake('daily-limit'));
  assert.deepEqual(shouldWake({ ...WAKE, minute: 600, scheduled: true, eveningSummary: true }, { wakesPerDay: 0 }), noWake('daily-limit'));
  for (const p of [null, 'x', 42, [], badProxy(), revoked(), throwingProps('wakesPerDay', 'window')]) assert.deepEqual(shouldWake(WAKE, p), wake('due'));
});
test('shouldWake：坏 input / getter 抛错 / 撤销 Proxy / 永不抛', () => {
  for (const bad of BAD_INPUTS) assert.deepEqual(shouldWake(bad), badWake);
  for (const minute of [-1, 1440, 1439.5, 1.5, '600', null, undefined, NaN, Infinity, true]) assert.deepEqual(shouldWake({ ...WAKE, minute }), badWake, String(minute));
  for (const key of ['isRestDay', 'minute', 'wakesToday', 'lastWakeMinute', 'busy', 'ownerActiveMinAgo', 'scheduled', 'eveningSummary']) assert.deepEqual(shouldWake(throwingProps(key)), badWake, key);
  assert.deepEqual(shouldWake({ ...WAKE, minute: 0 }), noWake('outside-window'));
});
test('shouldWake：不改入参、两次一致、深冻结不抛、无 score、why 全在枚举', () => {
  const input = deepFreeze({ ...WAKE, minute: 700, wakesToday: 1, lastWakeMinute: 600 });
  const policy = deepFreeze(resolveSchedulePolicy({ wakesPerDay: 4, minGapMin: 30 }));
  const snap = JSON.stringify([input, policy]);
  const r1 = shouldWake(input, policy);
  assert.deepEqual(r1, wake('due')); assert.deepEqual(r1, shouldWake(input, policy));
  assert.deepEqual(Object.keys(r1).sort(), ['ok', 'wake', 'why']);
  assert.equal(JSON.stringify([input, policy]), snap);
  assert.equal(JSON.stringify([input, r1]).includes('score'), false);
  const outputs = [
    shouldWake(WAKE), shouldWake({ ...WAKE, scheduled: false, eveningSummary: true }), shouldWake({ ...WAKE, isRestDay: true }),
    shouldWake({ ...WAKE, minute: 400 }), shouldWake({ ...WAKE, wakesToday: 4 }), shouldWake({ ...WAKE, lastWakeMinute: 590 }),
    shouldWake({ ...WAKE, busy: true }), shouldWake({ ...WAKE, ownerActiveMinAgo: 1 }), shouldWake({ ...WAKE, scheduled: false, eveningSummary: false }),
    shouldWake(null),
  ];
  assert.deepEqual(outputs.map((o) => o.why), [...WAKE_WHY]);
});
