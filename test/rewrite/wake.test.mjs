import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WAKE_SOURCE_KIND, WAKE_TIMEOUT_MS, EMPTY_TURN_ALLOWED, HIDE_TRIGGER_NEEDED, WAKE_SIDE_EFFECT_CHECKS,
  NUDGE_PATTERNS, OWN_TURN_LINE, SITUATION_PLACEMENT, isWakeSource, buildWakeMessage, followupCall,
  renderRow, wakeTimeoutVerdict,
} from '../../src/wake.js';

const revoked = () => { const r = Proxy.revocable({}, {}); r.revoke(); return r.proxy; };
const badProxy = () => new Proxy({}, { get() { throw new Error('boom'); }, ownKeys() { throw new Error('boom'); }, getPrototypeOf() { throw new Error('boom'); }, has() { throw new Error('boom'); } });
const throwing = (...keys) => { const o = {}; for (const k of keys) Object.defineProperty(o, k, { get() { throw new Error('boom'); }, enumerable: true }); return o; };
const deepFreeze = (o) => { Object.freeze(o); for (const v of Object.values(o)) if (v && typeof v === 'object') deepFreeze(v); return o; };
const BAD = [null, undefined, 'x', 42, true, [], () => {}, revoked(), badProxy(), new Array(4)];
const hasScore = (v) => (v && typeof v === 'object') && ('score' in v || Object.values(v).some(hasScore));
const badMsg = { ok: false, call: null, reason: 'bad-message' };
const badOut = { ok: false, message: null, reason: 'bad-input' };
const badTime = { ok: false, timedOut: false, timeoutMs: null };
const MSG_KEYS = ['content', 'display', 'emptyTurnAllowed', 'role', 'situationPlacement', 'source', 'timeoutMs'];

test('常量：值、冻结与禁催词表', () => {
  assert.equal(WAKE_SOURCE_KIND, 'perch-wake');
  assert.equal(WAKE_TIMEOUT_MS, 300000);
  assert.equal(EMPTY_TURN_ALLOWED, true);
  assert.equal(HIDE_TRIGGER_NEEDED, false);
  assert.equal(OWN_TURN_LINE, '这一轮是你自己的。');
  assert.equal(SITUATION_PLACEMENT, 'content');
  assert.equal(Object.isFrozen(WAKE_SIDE_EFFECT_CHECKS), true);
  assert.equal(Object.isFrozen(NUDGE_PATTERNS), true);
  assert.deepEqual([...WAKE_SIDE_EFFECT_CHECKS], ['persist', 'busy', 'turn-end', 'interrupt', 'ui-broadcast']);
  assert.deepEqual([...NUDGE_PATTERNS], ['你该说话了', '必须说话', '快说点什么', '必须开口']);
});

test('buildWakeMessage：处境进 content，完整形状（F4）', () => {
  const situation = '现在是下午三点，今天第二次醒来。';
  const r = buildWakeMessage({ situation });
  assert.deepEqual(r, {
    ok: true, reason: null,
    message: {
      role: 'user', content: '这一轮是你自己的。\n' + situation, source: { kind: 'perch-wake' },
      display: 'context', timeoutMs: 300000, emptyTurnAllowed: true, situationPlacement: 'content',
    },
  });
  assert.deepEqual(Object.keys(r.message).sort(), MSG_KEYS);
  assert.equal('system' in r.message || 'systemPrompt' in r.message || 'prompt' in r.message, false);
  assert.equal(hasScore(r), false);
});

test('buildWakeMessage：缺省/空处境不带换行', () => {
  for (const input of [undefined, {}, { situation: undefined }, { situation: null }, { situation: '' }]) {
    const r = buildWakeMessage(input);
    assert.equal(r.ok, true);
    assert.equal(r.reason, null);
    assert.equal(r.message.content, OWN_TURN_LINE);
    assert.equal(r.message.content.includes('\n'), false);
    assert.deepEqual(r.message.source, { kind: 'perch-wake' });
    assert.equal(r.message.display, 'context');
    assert.equal(r.message.emptyTurnAllowed, true);
    assert.equal(r.message.situationPlacement, 'content');
  }
});

test('buildWakeMessage：含禁催词（包含即拒）→ nudge-not-allowed', () => {
  for (const p of NUDGE_PATTERNS) {
    assert.deepEqual(buildWakeMessage({ situation: p }), { ok: false, message: null, reason: 'nudge-not-allowed' });
    assert.deepEqual(buildWakeMessage({ situation: '前文' + p + '后文' }), { ok: false, message: null, reason: 'nudge-not-allowed' });
  }
});

test('buildWakeMessage：坏输入与坏 situation', () => {
  assert.deepEqual(buildWakeMessage(null), badOut);
  for (const bad of BAD.filter((x) => x !== null && x !== undefined)) assert.deepEqual(buildWakeMessage(bad), badOut);
  for (const s of [123, true, {}, [], () => {}, Symbol('x'), new String('x'), NaN]) {
    assert.deepEqual(buildWakeMessage({ situation: s }), { ok: false, message: null, reason: 'bad-situation' });
  }
  assert.deepEqual(buildWakeMessage(throwing('situation')), { ok: false, message: null, reason: 'bad-situation' });
  assert.deepEqual(buildWakeMessage(badProxy()), badOut);
  assert.deepEqual(buildWakeMessage(revoked()), badOut);
});

test('isWakeSource：kind 匹配才真，坏一律假', () => {
  assert.equal(isWakeSource({ kind: 'perch-wake' }), true);
  assert.equal(isWakeSource({ kind: 'perch-wake', extra: 1 }), true);
  assert.equal(isWakeSource(Object.assign(Object.create(null), { kind: 'perch-wake' })), true);
  for (const bad of [{ kind: 'user' }, {}, { kind: 'PERCH-WAKE' }, { kind: 1 }, 'perch-wake', [], null, undefined,
    revoked(), badProxy(), throwing('kind'), new Array(3)]) assert.equal(isWakeSource(bad), false);
});

test('buildWakeMessage：不改入参、深冻结不抛、两次独立结果一致', () => {
  const input = deepFreeze({ situation: '手边的事', extra: { n: 1 } });
  const snap = JSON.stringify(input);
  const a = buildWakeMessage(input);
  const b = buildWakeMessage(input);
  assert.deepEqual(a, b);
  assert.notEqual(a.message, b.message);
  assert.notEqual(a.message.source, b.message.source);
  assert.deepEqual(JSON.parse(snap), input);
  assert.equal(JSON.stringify(input), snap);
  assert.equal(hasScore(a), false);
  a.message.content = 'tamper';
  assert.equal(buildWakeMessage(input).message.content, OWN_TURN_LINE + '\n手边的事');
  assert.deepEqual(buildWakeMessage(deepFreeze({})).message.content, OWN_TURN_LINE);
});

test('followupCall：描述对象，新对象，不含附加键', () => {
  const message = buildWakeMessage({ situation: '处境' }).message;
  const r = followupCall(message);
  assert.deepEqual(r, {
    ok: true, reason: null,
    call: { method: 'agent.followup', via: 'createUserMessage', message: { role: 'user', content: message.content, source: { kind: 'perch-wake' } } },
  });
  assert.deepEqual(Object.keys(r.call).sort(), ['message', 'method', 'via']);
  assert.deepEqual(Object.keys(r.call.message).sort(), ['content', 'role', 'source']);
  assert.deepEqual(Object.keys(r.call.message.source), ['kind']);
  assert.notEqual(r.call.message, message);
  assert.notEqual(r.call.message.source, message.source);
  assert.equal('timeoutMs' in r.call.message || 'display' in r.call.message, false);
  assert.equal(hasScore(r), false);
  const extra = followupCall({ ...message, display: 'context', timeoutMs: 300000, extra: 1 });
  assert.deepEqual(extra, r);
});

test('followupCall：坏 message 一律 bad-message', () => {
  const m = buildWakeMessage().message;
  for (const bad of BAD.concat([throwing('role'), throwing('content'), throwing('source'), { role: 'assistant', content: 'x', source: { kind: 'perch-wake' } },
    { ...m, content: '' }, { ...m, content: 123 }, { role: 'user', content: 'x' }, { ...m, source: { kind: 'user' } },
    { ...m, source: 'perch-wake' }, { role: 'user', content: 'x', source: null }])) {
    assert.deepEqual(followupCall(bad), badMsg);
  }
});

test('followupCall：不改入参、深冻结不抛、两次一致', () => {
  const message = deepFreeze(buildWakeMessage({ situation: '处境' }).message);
  const snap = JSON.stringify(message);
  const a = followupCall(message);
  const b = followupCall(message);
  assert.deepEqual(a, b);
  assert.notEqual(a.call, b.call);
  assert.equal(JSON.stringify(message), snap);
  assert.deepEqual(followupCall(message), followupCall(followupCall(message).call.message));
});

test('renderRow：非 user 来源的 user 消息是 context 行', () => {
  assert.equal(renderRow({ role: 'user', sourceKind: 'perch-wake' }), 'context-line');
  assert.equal(renderRow({ role: 'user', sourceKind: 'user' }), 'user-bubble');
  assert.equal(renderRow({ role: 'assistant', sourceKind: 'user' }), 'context-line');
  assert.equal(renderRow({ role: 'assistant', sourceKind: 'perch-wake' }), 'context-line');
  assert.equal(renderRow({ role: 'user' }), 'context-line');
  assert.equal(renderRow({ sourceKind: 'user' }), 'context-line');
  assert.equal(renderRow({}), 'context-line');
  const getterUser = { get role() { return 'user'; }, get sourceKind() { return 'user'; } };
  assert.equal(renderRow(getterUser), 'user-bubble');
  assert.equal(renderRow(deepFreeze({ role: 'user', sourceKind: 'user' })), 'user-bubble');
});

test('renderRow：坏输入一律 context-line，不抛', () => {
  for (const bad of BAD.concat([throwing('role'), throwing('sourceKind'), { role: 'user', sourceKind: 1 }])) {
    assert.equal(renderRow(bad), 'context-line');
  }
  assert.equal(HIDE_TRIGGER_NEEDED, false);
});

test('wakeTimeoutVerdict：5 分钟边界与自定义 timeout', () => {
  assert.deepEqual(wakeTimeoutVerdict(0), { ok: true, timedOut: false, timeoutMs: 300000 });
  assert.deepEqual(wakeTimeoutVerdict(299999), { ok: true, timedOut: false, timeoutMs: 300000 });
  assert.deepEqual(wakeTimeoutVerdict(300000), { ok: true, timedOut: true, timeoutMs: 300000 });
  assert.deepEqual(wakeTimeoutVerdict(300001), { ok: true, timedOut: true, timeoutMs: 300000 });
  assert.deepEqual(wakeTimeoutVerdict(100, { timeoutMs: 100 }), { ok: true, timedOut: true, timeoutMs: 100 });
  assert.deepEqual(wakeTimeoutVerdict(99, { timeoutMs: 100 }), { ok: true, timedOut: false, timeoutMs: 100 });
  assert.deepEqual(wakeTimeoutVerdict(150, { timeoutMs: 150.5 }), { ok: true, timedOut: false, timeoutMs: 150.5 });
  assert.deepEqual(wakeTimeoutVerdict(150.5, { timeoutMs: 150.5 }), { ok: true, timedOut: true, timeoutMs: 150.5 });
  assert.deepEqual(wakeTimeoutVerdict(0, { timeoutMs: 0.5 }), { ok: true, timedOut: false, timeoutMs: 0.5 });
  const a = wakeTimeoutVerdict(42); const b = wakeTimeoutVerdict(42);
  assert.deepEqual(a, b); assert.notEqual(a, b);
});

test('wakeTimeoutVerdict：坏 options 回落 300000', () => {
  for (const v of [0, -1, Infinity, -Infinity, NaN, '100', null, undefined, {}]) {
    assert.deepEqual(wakeTimeoutVerdict(100, { timeoutMs: v }), { ok: true, timedOut: false, timeoutMs: 300000 });
  }
  for (const bad of [null, 'x', 42, true, [], revoked(), badProxy(), throwing('timeoutMs'), new Array(2)]) {
    assert.deepEqual(wakeTimeoutVerdict(100, bad), { ok: true, timedOut: false, timeoutMs: 300000 });
  }
});

test('wakeTimeoutVerdict：坏 elapsedMs 一律 ok false', () => {
  for (const bad of [null, undefined, 'x', true, {}, [], NaN, Infinity, -Infinity, -1, Symbol('x'), revoked(), badProxy(), new Array(2)]) {
    assert.deepEqual(wakeTimeoutVerdict(bad), badTime);
  }
  assert.deepEqual(wakeTimeoutVerdict(100, deepFreeze({ timeoutMs: 100 })), { ok: true, timedOut: true, timeoutMs: 100 });
  assert.equal(hasScore(wakeTimeoutVerdict(1)), false);
});

test('永不抛：坏输入/稀疏/getter 抛错/撤销 Proxy 扫一遍', () => {
  const inputs = [...BAD, throwing('situation', 'kind', 'role', 'content', 'source', 'sourceKind', 'timeoutMs')];
  for (const x of inputs) {
    assert.doesNotThrow(() => isWakeSource(x));
    assert.doesNotThrow(() => buildWakeMessage(x));
    assert.doesNotThrow(() => followupCall(x));
    assert.doesNotThrow(() => renderRow(x));
    assert.doesNotThrow(() => wakeTimeoutVerdict(x));
    assert.doesNotThrow(() => wakeTimeoutVerdict(0, x));
  }
});
