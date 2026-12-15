import test from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../../src/roomstate.js';
const {
  ROOM_STATES, ROOM_ACTIONS, TRANSITIONS, ROOM_LATE_RULE,
  transitionRoom, planRoomSwap, roomTableCheck, epochFence, lateAppendVerdict, scopeInboxKey, buildRoomDebug,
} = R;
const revoked = () => { const p = Proxy.revocable({}, {}); p.revoke(); return p.proxy; };
const badProxy = () => new Proxy({}, {
  get() { throw new Error('boom'); },
  getPrototypeOf() { throw new Error('boom'); },
  ownKeys() { throw new Error('boom'); },
});
const throwGet = (key, base = {}) => {
  const o = { ...base };
  Object.defineProperty(o, key, { get() { throw new Error('boom'); }, enumerable: true });
  return o;
};
const deepFreeze = (o) => {
  if (o && typeof o === 'object') { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); }
  return o;
};
const hasScore = (r) => r !== null && typeof r === 'object' && Object.prototype.hasOwnProperty.call(r, 'score');
test('常量：取值冻结且本身冻结', () => {
  assert.deepEqual(ROOM_STATES, ['provisioning', 'active', 'retiring', 'archived', 'purged']);
  assert.deepEqual(ROOM_ACTIONS, ['provision', 'activate', 'retire', 'archive', 'purge']);
  assert.deepEqual(TRANSITIONS, {
    'null->provisioning': 'provision', 'provisioning->active': 'activate', 'active->retiring': 'retire',
    'retiring->archived': 'archive', 'archived->purged': 'purge',
  });
  assert.deepEqual(ROOM_LATE_RULE, {
    active: 'accept', archived: 'accept-late', purged: 'reject', retiring: 'accept', provisioning: 'reject',
  });
  for (const c of [ROOM_STATES, ROOM_ACTIONS, TRANSITIONS, ROOM_LATE_RULE]) assert.ok(Object.isFrozen(c));
});
test('transitionRoom：合法迁移表 + provisioning 幂等重试 + 坏输入', () => {
  const allowed = new Map([
    ['null:provision', 'provisioning'], ['provisioning:provision', 'provisioning'],
    ['provisioning:activate', 'active'], ['active:retire', 'retiring'],
    ['retiring:archive', 'archived'], ['archived:purge', 'purged'],
  ]);
  for (const s of [null, ...ROOM_STATES]) {
    for (const a of ROOM_ACTIONS) {
      const r = transitionRoom(s, a);
      const k = `${s}:${a}`;
      if (allowed.has(k)) assert.deepEqual(r, { ok: true, next: allowed.get(k), reason: null });
      else assert.deepEqual(r, { ok: false, next: s, reason: 'bad-transition' });
      assert.equal(hasScore(r), false);
    }
  }
  assert.deepEqual(transitionRoom('purged', 'activate'), { ok: false, next: 'purged', reason: 'bad-transition' });
  assert.deepEqual(transitionRoom('active', 'provision'), { ok: false, next: 'active', reason: 'bad-transition' });
  assert.deepEqual(transitionRoom('weird', 'activate'), { ok: false, next: null, reason: 'bad-input' });
  for (const a of [undefined, null, 'PROVISION', 1, {}, [], Symbol('s'), revoked(), badProxy()]) {
    assert.deepEqual(transitionRoom(null, a), { ok: false, next: null, reason: 'bad-input' });
  }
  for (const s of [undefined, 'ACTIVE', 1, {}, [], Symbol('s'), revoked(), badProxy()]) {
    assert.deepEqual(transitionRoom(s, 'activate'), { ok: false, next: null, reason: 'bad-input' });
  }
  assert.deepEqual(transitionRoom('active', 'retire'), transitionRoom('active', 'retire'));
});
test('planRoomSwap：先建→再绑→最后归档；same-session/bad-*；不改入参', () => {
  const input = { scope: 'qq:1', oldSessionId: 's1', newSessionId: 's2', reason: 'ctx 62%' };
  const snap = JSON.parse(JSON.stringify(input));
  const r = planRoomSwap(input);
  assert.deepEqual(r, {
    ok: true, reason: null, binding: { scope: 'qq:1', sessionId: 's2' },
    steps: [
      { op: 'provision', sessionId: 's2', scope: 'qq:1' },
      { op: 'bind', scope: 'qq:1', sessionId: 's2', cas: true },
      { op: 'archive', sessionId: 's1', afterBind: true },
    ],
  });
  assert.deepEqual(r.steps.map((s) => s.op), ['provision', 'bind', 'archive']);
  assert.deepEqual(input, snap);
  assert.deepEqual(planRoomSwap(input), planRoomSwap(input));
  assert.equal(hasScore(r), false);
  const first = planRoomSwap({ scope: 'qq:1', oldSessionId: null, newSessionId: 's2' });
  assert.equal(first.ok, true);
  assert.deepEqual(first.steps.map((s) => s.op), ['provision', 'bind']);
  assert.deepEqual(planRoomSwap({ scope: 'qq:1', newSessionId: 's2' }).steps.map((s) => s.op), ['provision', 'bind']);
  const fail = (reason) => ({ ok: false, steps: null, binding: null, reason });
  assert.deepEqual(planRoomSwap({ scope: 'qq:1', oldSessionId: 's2', newSessionId: 's2' }), fail('same-session'));
  const reasonOf = (o) => planRoomSwap(o).reason;
  assert.equal(reasonOf({ scope: '', oldSessionId: 's1', newSessionId: 's2' }), 'bad-scope');
  assert.equal(reasonOf({ scope: ' ', oldSessionId: 's1', newSessionId: 's2' }), 'bad-scope');
  assert.equal(reasonOf({ scope: 5, oldSessionId: 's1', newSessionId: 's2' }), 'bad-scope');
  assert.equal(reasonOf({ scope: 'a', oldSessionId: 's1', newSessionId: '' }), 'bad-session');
  assert.equal(reasonOf({ scope: 'a', oldSessionId: 's1', newSessionId: ' ' }), 'bad-session');
  assert.equal(reasonOf({ scope: 'a', oldSessionId: 's1', newSessionId: 7 }), 'bad-session');
  assert.equal(reasonOf({ scope: 'a', oldSessionId: '', newSessionId: 's2' }), 'bad-session');
  assert.equal(reasonOf({ scope: 'a', oldSessionId: 5, newSessionId: 's2' }), 'bad-session');
  assert.equal(reasonOf({ scope: 'a', oldSessionId: 's1', newSessionId: 's2', reason: 5 }), 'bad-input');
  for (const b of [undefined, null, 'x', 1, [], revoked(), badProxy()]) assert.deepEqual(planRoomSwap(b), fail('bad-input'));
  for (const k of ['scope', 'newSessionId', 'oldSessionId', 'reason']) {
    assert.equal(reasonOf(throwGet(k, { scope: 'a', newSessionId: 's2', oldSessionId: null, reason: 'r' })), 'bad-input');
  }
  const frozen = deepFreeze({ scope: 'qq:1', oldSessionId: 's1', newSessionId: 's2' });
  const rf = planRoomSwap(frozen);
  assert.equal(rf.ok, true);
  rf.steps[0].scope = 'mutated';
  rf.binding.scope = 'mutated';
  assert.deepEqual(frozen, { scope: 'qq:1', oldSessionId: 's1', newSessionId: 's2' });
});
test('roomTableCheck：部分唯一索引/重复会话/坏行/排序/不变量', () => {
  assert.deepEqual(
    roomTableCheck([{ scope: 'a', sessionId: 's1', state: 'active' }, { scope: 'a', sessionId: 's2', state: 'active' }]),
    { ok: false, problems: [{ index: 1, why: 'second-active', scope: 'a' }] },
  );
  const three = roomTableCheck([
    { scope: 'a', sessionId: 's1', state: 'active' },
    { scope: 'a', sessionId: 's2', state: 'active' },
    { scope: 'a', sessionId: 's3', state: 'active' },
  ]);
  assert.deepEqual(three.problems, [
    { index: 1, why: 'second-active', scope: 'a' }, { index: 2, why: 'second-active', scope: 'a' },
  ]);
  assert.deepEqual(
    roomTableCheck([{ scope: 'a', sessionId: 's1', state: 'archived' }, { scope: 'a', sessionId: 's2', state: 'archived' }]),
    { ok: true, problems: [] },
  );
  assert.deepEqual(
    roomTableCheck([{ scope: 'a', sessionId: 's1', state: 'active' }, { scope: 'b', sessionId: 's1', state: 'active' }]),
    { ok: false, problems: [{ index: 1, why: 'duplicate-session' }] },
  );
  assert.deepEqual(
    roomTableCheck([{ scope: 'a', sessionId: 's1', state: 'active' }, { scope: 'a', sessionId: 's1', state: 'active' }]),
    { ok: false, problems: [{ index: 1, why: 'second-active', scope: 'a' }, { index: 1, why: 'duplicate-session' }] },
  );
  assert.deepEqual(
    roomTableCheck([
      null, 5, [], { scope: 'a', sessionId: 's1', state: 'weird' },
      { scope: '', sessionId: 's2', state: 'active' }, { scope: 'a', sessionId: '', state: 'active' },
      { scope: 'a', sessionId: 's5', state: 'active' },
    ]),
    { ok: false, problems: [
      { index: 0, why: 'bad-row' }, { index: 1, why: 'bad-row' }, { index: 2, why: 'bad-row' },
      { index: 3, why: 'bad-state' }, { index: 4, why: 'bad-scope' }, { index: 5, why: 'bad-session' },
    ] },
  );
  const sparse = [{ scope: 'a', sessionId: 's1', state: 'active' }, , { scope: 'a', sessionId: 's2', state: 'active' }];
  assert.deepEqual(roomTableCheck(sparse), { ok: false, problems: [{ index: 1, why: 'bad-row' }, { index: 2, why: 'second-active', scope: 'a' }] });
  assert.deepEqual(
    roomTableCheck([{ scope: 'a', sessionId: 's1', state: 'weird' }, { scope: 'a', sessionId: 's1', state: 'active' }]),
    { ok: false, problems: [{ index: 0, why: 'bad-state' }] },
  );
  for (const b of [undefined, null, 'x', 1, {}, revoked(), badProxy(), { length: 0 }]) {
    assert.deepEqual(roomTableCheck(b), { ok: false, problems: null });
  }
  for (const k of ['state', 'scope', 'sessionId']) {
    assert.deepEqual(roomTableCheck([throwGet(k)]), { ok: false, problems: null });
  }
  const rows = [{ scope: 'a', sessionId: 's1', state: 'active' }, { scope: 'b', sessionId: 's2', state: 'retiring' }];
  const frozenRows = deepFreeze(JSON.parse(JSON.stringify(rows)));
  assert.deepEqual(roomTableCheck(frozenRows), { ok: true, problems: [] });
  assert.deepEqual(roomTableCheck(rows), roomTableCheck(rows));
  assert.deepEqual(rows, [{ scope: 'a', sessionId: 's1', state: 'active' }, { scope: 'b', sessionId: 's2', state: 'retiring' }]);
  assert.equal(hasScore(roomTableCheck(rows)), false);
  for (const p of roomTableCheck(rows).problems) assert.equal(hasScore(p), false);
});
test('epochFence：读侧 fail-closed（stale-session 先于 epoch-mismatch，坏输入 bad-input）', () => {
  assert.deepEqual(epochFence({ currentEpoch: 3, requestEpoch: 3, sessionState: 'active' }), { ok: true, accept: true, reason: null });
  assert.deepEqual(epochFence({ currentEpoch: 'e7', requestEpoch: 'e7', sessionState: 'retiring' }), { ok: true, accept: true, reason: null });
  assert.deepEqual(epochFence({ currentEpoch: 3, requestEpoch: 2, sessionState: 'active' }), { ok: true, accept: false, reason: 'epoch-mismatch' });
  assert.deepEqual(epochFence({ currentEpoch: 3, requestEpoch: '3', sessionState: 'active' }), { ok: true, accept: false, reason: 'epoch-mismatch' });
  for (const st of ['archived', 'purged', 'provisioning', 'weird', undefined, null, 5]) {
    assert.deepEqual(epochFence({ currentEpoch: 3, requestEpoch: 3, sessionState: st }), { ok: true, accept: false, reason: 'stale-session' });
  }
  assert.deepEqual(epochFence({ currentEpoch: 3, requestEpoch: 2, sessionState: 'archived' }), { ok: true, accept: false, reason: 'stale-session' });
  for (const bad of [NaN, Infinity, -Infinity, '', ' ', null, undefined, true, {}, [], 1n]) {
    assert.deepEqual(epochFence({ currentEpoch: bad, requestEpoch: 3, sessionState: 'active' }), { ok: false, accept: false, reason: 'bad-input' });
    assert.deepEqual(epochFence({ currentEpoch: 3, requestEpoch: bad, sessionState: 'active' }), { ok: false, accept: false, reason: 'bad-input' });
  }
  assert.deepEqual(epochFence({ currentEpoch: 3, sessionState: 'active' }), { ok: false, accept: false, reason: 'bad-input' });
  for (const b of [undefined, null, 'x', 1, [], revoked(), badProxy(), throwGet('currentEpoch'), throwGet('sessionState', { currentEpoch: 1, requestEpoch: 1 })]) {
    assert.deepEqual(epochFence(b), { ok: false, accept: false, reason: 'bad-input' });
  }
  const frozen = deepFreeze({ currentEpoch: 1, requestEpoch: 1, sessionState: 'active' });
  const r1 = epochFence(frozen);
  assert.deepEqual(r1, epochFence(frozen));
  assert.equal(hasScore(r1), false);
});
test('lateAppendVerdict / scopeInboxKey', () => {
  assert.deepEqual(lateAppendVerdict({ state: 'active' }), { ok: true, allowed: true, late: false, reason: null });
  assert.deepEqual(lateAppendVerdict({ state: 'retiring' }), { ok: true, allowed: true, late: false, reason: null });
  assert.deepEqual(lateAppendVerdict({ state: 'archived' }), { ok: true, allowed: true, late: true, reason: null });
  assert.deepEqual(lateAppendVerdict({ state: 'purged' }), { ok: true, allowed: false, late: false, reason: 'purged' });
  for (const st of ['provisioning', 'weird', undefined, null, 5, {}]) {
    assert.deepEqual(lateAppendVerdict({ state: st }), { ok: true, allowed: false, late: false, reason: 'bad-state' });
  }
  for (const b of [undefined, null, 'active', 1, [], revoked(), badProxy(), throwGet('state')]) {
    assert.deepEqual(lateAppendVerdict(b), { ok: false, allowed: false, late: false, reason: 'bad-input' });
  }
  const frozen = deepFreeze({ state: 'archived' });
  const r1 = lateAppendVerdict(frozen);
  assert.deepEqual(r1, lateAppendVerdict(frozen));
  assert.equal(hasScore(r1), false);
  assert.equal(scopeInboxKey('qq:1'), 'inbox:qq:1');
  assert.equal(scopeInboxKey(' qq:1 '), 'inbox: qq:1 ');
  for (const b of ['', ' ', '\t', null, undefined, 0, 5, true, {}, [], Symbol('s'), revoked(), badProxy()]) {
    assert.equal(scopeInboxKey(b), null);
  }
});
test('buildRoomDebug：换房原因 + 记忆包快照（JSON 安全拷贝、失败→null）', () => {
  const input = { rotationReason: 'context 62%', memoryBundle: { a: 1, nested: { b: [1, 2] } } };
  const snap = JSON.parse(JSON.stringify(input));
  const r = buildRoomDebug(input);
  assert.deepEqual(r, {
    ok: true, reason: null,
    record: { rotationReason: 'context 62%', memoryBundle: { a: 1, nested: { b: [1, 2] } }, hasSnapshot: true },
  });
  assert.notEqual(r.record.memoryBundle, input.memoryBundle);
  r.record.memoryBundle.nested.b.push(3);
  assert.deepEqual(input, snap);
  assert.deepEqual(buildRoomDebug({ rotationReason: 'r' }), {
    ok: true, reason: null, record: { rotationReason: 'r', memoryBundle: null, hasSnapshot: false },
  });
  assert.equal(buildRoomDebug({ rotationReason: 'r', memoryBundle: null }).record.hasSnapshot, false);
  assert.equal(buildRoomDebug({ rotationReason: 'r', memoryBundle: undefined }).record.memoryBundle, null);
  const str = buildRoomDebug({ rotationReason: 'r', memoryBundle: 'txt' });
  assert.equal(str.record.memoryBundle, 'txt');
  assert.equal(str.record.hasSnapshot, true);
  const arr = buildRoomDebug({ rotationReason: 'r', memoryBundle: [1, { x: 2 }] });
  assert.deepEqual(arr.record.memoryBundle, [1, { x: 2 }]);
  assert.equal(arr.record.hasSnapshot, true);
  assert.deepEqual(buildRoomDebug({ rotationReason: 'r', memoryBundle: { a: 1, b: undefined } }).record.memoryBundle, { a: 1 });
  for (const mb of [42, 0, true, false, new Date(), new Map(), new Set(), () => {}, 1n]) {
    assert.deepEqual(buildRoomDebug({ rotationReason: 'r', memoryBundle: mb }), { ok: false, record: null, reason: 'bad-input' });
  }
  for (const rr of [undefined, null, '', ' ', 5, {}, []]) {
    assert.deepEqual(buildRoomDebug({ rotationReason: rr, memoryBundle: { a: 1 } }), { ok: false, record: null, reason: 'bad-reason' });
  }
  for (const b of [undefined, null, 'x', 1, [], revoked(), badProxy(), throwGet('rotationReason'), throwGet('memoryBundle', { rotationReason: 'r' })]) {
    assert.deepEqual(buildRoomDebug(b), { ok: false, record: null, reason: 'bad-input' });
  }
  const badCopy = [
    { rotationReason: 'r', memoryBundle: { n: 1n } },
    { rotationReason: 'r', memoryBundle: { toJSON() { throw new Error('boom'); } } },
    (() => { const c = { rotationReason: 'r' }; c.memoryBundle = { self: c }; return c; })(),
  ];
  for (const o of badCopy) {
    assert.deepEqual(buildRoomDebug(o), { ok: true, reason: null, record: { rotationReason: 'r', memoryBundle: null, hasSnapshot: false } });
  }
  const frozen = deepFreeze({ rotationReason: 'x', memoryBundle: { a: [1] } });
  const a = buildRoomDebug(frozen);
  const b = buildRoomDebug(frozen);
  assert.deepEqual(a, b);
  assert.equal(hasScore(a), false);
  assert.equal(hasScore(a.record), false);
});
test('通用：所有函数遇坏输入/撤销 Proxy/getter 抛错不抛、无 score、两次一致', () => {
  const fns = [transitionRoom, planRoomSwap, roomTableCheck, epochFence, lateAppendVerdict, scopeInboxKey, buildRoomDebug];
  const nasties = [
    undefined, null, 0, 1, 'x', true, false, [], {}, () => {}, Symbol('s'), 1n, revoked(), badProxy(),
    throwGet('scope', { rotationReason: 'r', scope: 's' }),
  ];
  for (const fn of fns) {
    for (const n of nasties) {
      const out = fn(n);
      assert.equal(hasScore(out), false, `${fn.name} score`);
      assert.deepEqual(fn(n), out, `${fn.name} 两次一致`);
    }
  }
});
