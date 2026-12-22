import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ENTRY_MODES, STOP_REASONS, HOST_OPEN_SESSION, NO_SESSION_CACHE, NO_GLOBAL_RECENT,
  NO_AUTO_SEND, NO_AUTO_PROVISION, FIRST_USE_NEVER_CONTINUE, RETURN_PATH, continueEntry,
} from '../../src/continueentry.js';

const full = (over = {}) => ({
  scope: 'qq:1',
  binding: { sessionId: 's1', state: 'active', epoch: 3 },
  requestEpoch: 3,
  authorized: true,
  hostSupportsOpenSession: true,
  ...over,
});
const badShape = {
  ok: false, mode: 'stop', show: false, reason: 'bad-input', target: null, openSession: null,
  stop: { returnPath: 'home', safeStop: true },
};
const stopShape = (reason) => ({
  ok: true, mode: 'stop', show: false, reason, target: null, openSession: null,
  stop: { returnPath: 'home', safeStop: true },
});
const assertStop = (r, reason) => {
  assert.deepEqual(r, stopShape(reason));
  assert.equal(Object.prototype.hasOwnProperty.call(r, 'score'), false);
};
const revoked = () => { const p = Proxy.revocable({}, {}); p.revoke(); return p.proxy; };
const throwGet = (base, key) => {
  const o = { ...base };
  Object.defineProperty(o, key, { get() { throw new Error('boom'); }, enumerable: true });
  return o;
};
const deepFreeze = (o) => {
  if (o && typeof o === 'object') { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); }
  return o;
};

test('常量：冻结且值对', () => {
  assert.deepEqual(ENTRY_MODES, ['continue', 'first', 'stop']);
  assert.deepEqual(STOP_REASONS, ['no-binding', 'swap-incomplete', 'stale-epoch', 'forbidden', 'no-host-support', 'bad-input']);
  assert.equal(HOST_OPEN_SESSION, 'UiWorkspace.openSession');
  for (const v of [NO_SESSION_CACHE, NO_GLOBAL_RECENT, NO_AUTO_SEND, NO_AUTO_PROVISION, FIRST_USE_NEVER_CONTINUE]) {
    assert.equal(v, true);
  }
  assert.equal(RETURN_PATH, 'home');
  for (const c of [ENTRY_MODES, STOP_REASONS]) {
    assert.equal(Object.isFrozen(c), true);
    assert.throws(() => { c.push('x'); }, TypeError);
  }
});

test('首次：无绑定 / 缺 sessionId → mode first，不出现「继续」', () => {
  const want = { ok: true, mode: 'first', show: true, reason: 'no-binding', target: null, openSession: null, stop: null };
  assert.deepEqual(
    continueEntry({ scope: 'qq:1', binding: null, authorized: true, hostSupportsOpenSession: true }), want,
  );
  // 只有 binding === null 才是无绑定；缺 binding / undefined 是坏输入（见坏输入用例）
  assert.equal(continueEntry({ scope: 'qq:1', authorized: true, hostSupportsOpenSession: true }).reason, 'bad-input');
  assert.equal(continueEntry({ scope: 'qq:1', binding: undefined, authorized: true, hostSupportsOpenSession: true }).reason, 'bad-input');
  assert.deepEqual(
    continueEntry({ scope: 'qq:1', binding: { sessionId: '', state: 'active', epoch: 3 }, authorized: true, hostSupportsOpenSession: true }),
    want,
  );
  assert.deepEqual(
    continueEntry({ scope: 'qq:1', binding: { sessionId: '   ', state: 'active', epoch: 3 }, authorized: true, hostSupportsOpenSession: true }),
    want,
  );
  assert.deepEqual(
    continueEntry({ scope: 'qq:1', binding: { state: 'active', epoch: 3 }, authorized: false, hostSupportsOpenSession: false }),
    want,
  );
  assert.equal(want.mode === 'continue', false);
});

test('继续：全过 → continue，target + UiWorkspace.openSession 描述', () => {
  const want = {
    ok: true, mode: 'continue', show: true, reason: null,
    target: { scope: 'qq:1', sessionId: 's1' },
    openSession: { method: 'UiWorkspace.openSession', target: { scope: 'qq:1', sessionId: 's1' } },
    stop: null,
  };
  assert.deepEqual(
    continueEntry({ scope: 'qq:1', binding: { sessionId: 's1', state: 'active', epoch: 3 }, requestEpoch: 3, authorized: true, hostSupportsOpenSession: true }),
    want,
  );
  // 缺 requestEpoch → 取 binding.epoch 通过
  assert.deepEqual(
    continueEntry({ scope: 'qq:1', binding: { sessionId: 's1', state: 'active', epoch: 3 }, authorized: true, hostSupportsOpenSession: true }),
    want,
  );
  // 字符串 epoch 相等（!== 比较）
  assert.equal(continueEntry(full({ scope: 'dm:9', binding: { sessionId: 's7', state: 'active', epoch: 'e7' }, requestEpoch: 'e7' })).mode, 'continue');
  assert.deepEqual(continueEntry(full({ scope: 'dm:9', binding: { sessionId: 's7', state: 'active', epoch: 'e7' }, requestEpoch: 'e7' })).target, { scope: 'dm:9', sessionId: 's7' });
});

test('停止：换房未完成（state 非 active）', () => {
  for (const state of ['provisioning', 'retiring', 'archived', 'purged', 'bogus', null, undefined]) {
    assertStop(continueEntry(full({ binding: { sessionId: 's1', state, epoch: 3 } })), 'swap-incomplete');
  }
  // 优先于 epoch / authorized / host
  assertStop(continueEntry(full({ binding: { sessionId: 's1', state: 'archived', epoch: 99 }, requestEpoch: 2, authorized: false, hostSupportsOpenSession: false })), 'swap-incomplete');
});

test('停止：epoch 失效（!== 比较）', () => {
  assertStop(continueEntry(full({ requestEpoch: 2 })), 'stale-epoch');
  assertStop(continueEntry(full({ requestEpoch: '3' })), 'stale-epoch');
  assertStop(continueEntry(full({ requestEpoch: null })), 'stale-epoch');
  assertStop(continueEntry(full({ requestEpoch: {} })), 'stale-epoch');
  assertStop(
    continueEntry(full({ binding: { sessionId: 's1', state: 'active', epoch: null }, requestEpoch: undefined })),
    'stale-epoch',
  );
  // 优先于 authorized / host
  assertStop(continueEntry(full({ requestEpoch: 2, authorized: false, hostSupportsOpenSession: false })), 'stale-epoch');
});

test('停止：forbidden', () => {
  for (const authorized of [false, undefined, null, 'true', 1]) {
    assertStop(continueEntry(full({ authorized })), 'forbidden');
  }
  // 优先于 host
  assertStop(continueEntry(full({ authorized: false, hostSupportsOpenSession: false })), 'forbidden');
});

test('停止：no-host-support（不伪造可点 target）', () => {
  for (const hostSupportsOpenSession of [false, undefined, null, 'true', 1]) {
    const r = continueEntry(full({ hostSupportsOpenSession }));
    assertStop(r, 'no-host-support');
    assert.equal(r.target, null);
    assert.equal(r.openSession, null);
    assert.deepEqual(r.stop, { returnPath: 'home', safeStop: true });
  }
});

test('坏输入：非对象 / 坏 scope / 坏 binding → bad-input 形状', () => {
  const sparse = [];
  sparse[2] = 1;
  for (const x of [null, undefined, 0, 1, 'x', true, [], [1], sparse, () => {}, new Date(0)]) {
    assert.deepEqual(continueEntry(x), badShape);
  }
  for (const scope of ['', '   ', null, undefined, 1, true, {}, []]) {
    assert.deepEqual(continueEntry(full({ scope })), badShape);
  }
  for (const binding of ['x', [], 5, true]) {
    assert.deepEqual(continueEntry(full({ binding })), badShape);
  }
  // binding 缺失 / undefined 不是无绑定，是坏输入
  const noBindingKey = full();
  delete noBindingKey.binding;
  assert.deepEqual(continueEntry(noBindingKey), badShape);
  assert.deepEqual(continueEntry(full({ binding: undefined })), badShape);
  assert.deepEqual(continueEntry({ scope: 'qq:1', authorized: true, hostSupportsOpenSession: true }), badShape);
  assert.deepEqual(badShape, {
    ok: false, mode: 'stop', show: false, reason: 'bad-input', target: null, openSession: null,
    stop: { returnPath: 'home', safeStop: true },
  });
});

test('坏输入不抛：getter 抛错 / 撤销 Proxy / 全抛 Proxy', () => {
  assert.deepEqual(continueEntry(revoked()), badShape);
  const trapProxy = new Proxy({}, {
    get() { throw new Error('boom'); },
    getPrototypeOf() { throw new Error('boom'); },
    ownKeys() { throw new Error('boom'); },
  });
  assert.doesNotThrow(() => continueEntry(trapProxy));
  assert.equal(continueEntry(trapProxy).ok, false);
  for (const key of ['scope', 'binding', 'authorized', 'hostSupportsOpenSession', 'requestEpoch']) {
    const o = throwGet(full(), key);
    assert.doesNotThrow(() => continueEntry(o));
    assert.equal(continueEntry(o).reason, 'bad-input');
    assert.equal(continueEntry(o).ok, false);
  }
  for (const key of ['sessionId', 'state', 'epoch']) {
    const o = full({ binding: throwGet({ sessionId: 's1', state: 'active', epoch: 3 }, key) });
    assert.doesNotThrow(() => continueEntry(o));
    assert.equal(continueEntry(o).reason, 'bad-input');
  }
  assert.doesNotThrow(() => continueEntry(full({ binding: revoked() })));
  assert.equal(continueEntry(full({ binding: revoked() })).reason, 'bad-input');
});

test('深冻结不抛、不改入参', () => {
  const inp = deepFreeze(full());
  const before = JSON.stringify(inp);
  assert.equal(continueEntry(inp).mode, 'continue');
  assert.equal(JSON.stringify(inp), before);
  assert.equal(continueEntry(deepFreeze({ scope: 'qq:1', binding: null, authorized: true, hostSupportsOpenSession: true })).mode, 'first');
  assertStop(continueEntry(deepFreeze(full({ requestEpoch: 2 }))), 'stale-epoch');
  assertStop(continueEntry(deepFreeze(full({ hostSupportsOpenSession: false }))), 'no-host-support');

  const m = full();
  const snap = JSON.stringify(m);
  continueEntry(m);
  assert.equal(JSON.stringify(m), snap);
});

test('binding.epoch 只读一次：缺省 requestEpoch 时用同一个值', () => {
  let calls = 0;
  const binding = { sessionId: 's1', state: 'active' };
  Object.defineProperty(binding, 'epoch', {
    get() { calls += 1; return calls === 1 ? 3 : 2; }, enumerable: true,
  });
  const r = continueEntry(full({ binding, requestEpoch: undefined }));
  assert.equal(r.mode, 'continue');
  assert.equal(calls, 1);
});

test('现查不缓存：每次只依据本次 input，新对象、无 score', () => {
  const a = continueEntry(full());
  const b = continueEntry(full());
  assert.deepEqual(a, b);
  assert.notEqual(a, b);
  assert.notEqual(a.target, b.target);
  assert.notEqual(a.openSession, b.openSession);
  assert.notEqual(a.openSession.target, a.target);

  // 改一次结果不影响下一次
  a.target.sessionId = 'tampered';
  a.openSession.target.sessionId = 'tampered';
  assert.deepEqual(continueEntry(full()).target, { scope: 'qq:1', sessionId: 's1' });

  // 换绑定立刻反映
  const r1 = continueEntry(full());
  const r2 = continueEntry(full({ binding: { sessionId: 's2', state: 'active', epoch: 3 } }));
  assert.deepEqual(r1.target, { scope: 'qq:1', sessionId: 's1' });
  assert.deepEqual(r2.target, { scope: 'qq:1', sessionId: 's2' });
  assert.equal(continueEntry(full({ binding: { sessionId: 's1', state: 'archived', epoch: 3 } })).reason, 'swap-incomplete');

  assert.deepEqual(Object.keys(r1), ['ok', 'mode', 'show', 'reason', 'target', 'openSession', 'stop']);
  assert.equal(JSON.stringify(r1).includes('score'), false);
  for (const r of [r1, continueEntry(full({ binding: null })), continueEntry(full({ requestEpoch: 2 })), continueEntry(null)]) {
    assert.equal(Object.prototype.hasOwnProperty.call(r, 'score'), false);
  }
});
