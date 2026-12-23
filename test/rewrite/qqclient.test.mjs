import test from 'node:test';
import assert from 'node:assert/strict';
import { ALLOWED_ACTIONS, createOneBotClient } from '../../src/qqclient.js';
import { deliveryResult, normalizeInbound } from '../../src/adaptercontract.js';
import { qqCapabilities } from '../../src/qqadapter.js';
const ZERO5 = { connected: false, bridge: false, accountOnline: false, identityMatch: false, canSend: false };
const AT = new Date(1700000000000).toISOString();
class FakeWS {
  static inst = [];
  constructor(url) { this.url = url; this.sent = []; this.closed = 0; this.fail = false; FakeWS.inst.push(this); }
  send(s) { if (this.fail) throw new Error('boom'); this.sent.push(s); }
  close() { this.closed += 1; }
  emit(t, arg) {
    const h = this['on' + t];
    if (h) h(t === 'message' ? { data: typeof arg === 'string' ? arg : JSON.stringify(arg) } : undefined);
  }
  frames() { return this.sent.map((s) => JSON.parse(s)); }
  reply(i, obj) { this.emit('message', { ...obj, echo: this.frames()[i].echo }); } }
const mkTimers = () => {
  let id = 0; const m = new Map();
  return { timers: { setTimeout: (fn, ms) => (m.set(++id, { fn, ms }), id), clearTimeout: (k) => { m.delete(k); } }, list: () => [...m].map(([k, v]) => ({ id: k, ...v })),
    fire: (k) => { const e = m.get(k); if (!e) return false; m.delete(k); e.fn(); return true; }, count: () => m.size };
};
function mk(over = {}) {
  FakeWS.inst = [];
  const ft = over.ft || mkTimers(), events = [], statuses = [];
  const client = createOneBotClient({ wsUrl: 'ws://bridge:3001', accessToken: 'sec-token', WebSocket: FakeWS, now: () => 1700000000000,
    timers: ft.timers, onEvent: (e) => events.push(e), onStatus: (s) => statuses.push(s), ...over });
  return { client, ft, events, statuses };
}
const started = (over = {}) => { const t = mk(over); t.client.start(); const ws = FakeWS.inst[0]; ws.emit('open'); return { ...t, ws }; };
const groupMsg = (over = {}) => ({ post_type: 'message', message_type: 'group', group_id: 42, user_id: 123, self_id: 999, time: 1700000000, message_id: 77, sender: { nickname: '甲' }, message: [{ type: 'text', data: { text: 'hi ' } }, { type: 'at', data: { qq: 999 } }], ...over });
const env = (scope, text = 'hi') => ({ accountId: '999', scope, segments: [{ type: 'text', data: { text } }] }); const rev = () => { const r = Proxy.revocable({}, {}); r.revoke(); return r.proxy; };
test('常量/能力/坏入参：ALLOWED_ACTIONS 17 项冻结；capabilities；坏入参永不抛', async () => {
  assert.deepEqual([...ALLOWED_ACTIONS], ['send_private_msg', 'send_group_msg', 'send_msg', 'delete_msg', 'get_msg', 'get_forward_msg', 'get_login_info',
    'get_group_info', 'get_group_member_info', 'get_group_list', 'get_friend_list', 'get_image', 'get_record', 'can_send_image', 'can_send_record', 'get_status', 'get_version_info']);
  assert.equal(Object.isFrozen(ALLOWED_ACTIONS), true);
  assert.throws(() => ALLOWED_ACTIONS.push('x'));
  for (const bad of [null, undefined, 42, 'x', [], rev()]) {
    const c = createOneBotClient(bad);
    assert.deepEqual([c.status(), c.start(), await c.call('get_login_info'), await c.call('x'), await c.sendEnvelope(null), c.capabilities(), c.stop()],
      [ZERO5, { ok: false, why: 'no-config' }, { ok: false, why: 'not-connected' }, { ok: false, why: 'action-not-allowed' }, { ok: false, why: 'bad-target' }, qqCapabilities(), { ok: true, why: null }]);
    assert.deepEqual([c.call('get_status') instanceof Promise, c.sendEnvelope(env('group:1')) instanceof Promise], [true, true]);
  }
  assert.deepEqual(Object.keys(createOneBotClient({}).status()).sort(), ['accountOnline', 'bridge', 'canSend', 'connected', 'identityMatch']);
});
test('start/status：no-config 不建连；url 带 access_token；status 五项冻结无凭据；open→connected；stop 不重连', () => {
  FakeWS.inst = [];
  assert.deepEqual(createOneBotClient({ WebSocket: FakeWS }).start(), { ok: false, why: 'no-config' });
  assert.equal(FakeWS.inst.length, 0);
  const t = mk();
  assert.deepEqual([t.client.start(), t.client.start(), FakeWS.inst.length], [{ ok: true, why: null }, { ok: true, why: null }, 1]);
  const ws = FakeWS.inst[0];
  assert.equal(ws.url, 'ws://bridge:3001?access_token=sec-token');
  assert.deepEqual(t.client.status(), ZERO5);
  assert.equal(Object.isFrozen(t.client.status()), true);
  ws.emit('open');
  const st = t.client.status();
  assert.deepEqual(st, { connected: true, bridge: true, accountOnline: false, identityMatch: false, canSend: false });
  assert.deepEqual(Object.keys(st).sort(), ['accountOnline', 'bridge', 'canSend', 'connected', 'identityMatch']);
  for (const leak of ['sec-token', 'ws://bridge']) assert.equal(JSON.stringify({ st, statuses: t.statuses }).includes(leak), false);
  assert.deepEqual(t.client.stop(), { ok: true, why: null }); ws.emit('close');
  assert.deepEqual([ws.closed, t.client.status(), FakeWS.inst.length, t.ft.count()], [1, ZERO5, 1, 0]);
  const t2 = mk({ wsUrl: 'ws://b/ws?x=1', accessToken: 'a b&c' });
  t2.client.start();
  assert.equal(FakeWS.inst[0].url, 'ws://b/ws?x=1&access_token=a%20b%26c');
  t2.client.stop();
  const saved = globalThis.WebSocket; let made = 0; class GWS { constructor(u) { made += 1; this.url = u; } close() {} }
  try { globalThis.WebSocket = GWS; const g = createOneBotClient({ wsUrl: 'ws://fixture' }), r = g.start(); g.stop();
    assert.deepEqual([r, made], [{ ok: true, why: null }, 1]); globalThis.WebSocket = undefined;
    assert.deepEqual([createOneBotClient({ wsUrl: 'ws://fixture' }).start(), createOneBotClient({ wsUrl: 'ws://fixture', WebSocket: null }).start()], [{ ok: false, why: 'connect-failed' }, { ok: false, why: 'connect-failed' }]);
  } finally { globalThis.WebSocket = saved; }
});
test('入站：message/notice→统一事件；isSelf；meta 内部消费 accountOnline；坏 JSON/坏事件/request/未知忽略', () => {
  const t = started({ expectedAccountId: '999' }); const ws = t.ws;
  ws.emit('message', groupMsg());
  const ev = t.events[0];
  assert.equal(t.events.length, 1);
  assert.deepEqual([ev.kind, ev.channel, ev.accountId, ev.scope, ev.mentionedSelf, ev.isSelf, ev.ts, ev.messageId],
    ['message', 'qq', '999', 'group:42', true, false, 1700000000000, '77']);
  assert.equal(t.client.status().accountOnline, false);
  ws.emit('message', groupMsg({ user_id: 999, message: [{ type: 'text', data: { text: 'echo' } }] }));
  assert.equal(t.events[1].isSelf, true);
  ws.emit('message', { post_type: 'notice', notice_type: 'group_recall', self_id: 999, time: 10, group_id: 42, user_id: 111, operator_id: 222, message_id: 5 });
  ws.emit('message', { post_type: 'notice', notice_type: 'group_upload', self_id: 999, time: 10, group_id: 42, user_id: 111 });
  assert.deepEqual([t.events[2].kind, t.events[2].noticeType, t.events[3].kind, t.events[3].noticeType], ['notice', 'recall', 'notice', 'unknown']);
  const n = t.events.length;
  for (const raw of ['{bad', '[]', 'null', '42', { post_type: 'request', request_type: 'friend' }, { post_type: 'mystery' },
    { post_type: 'message' }, { post_type: 'notice' }, { post_type: 'meta_event', meta_event_type: 'other', self_id: 999 }]) ws.emit('message', raw);
  assert.deepEqual([t.events.length, t.client.status().accountOnline], [n, false]);
  ws.emit('message', { post_type: 'meta_event', meta_event_type: 'lifecycle', self_id: 999, time: 1 });
  assert.deepEqual([t.events.length, t.client.status().accountOnline, t.client.status().identityMatch, t.client.status().canSend], [n, true, true, true]);
  t.client.stop();
});
test('身份：expectedAccountId 缺省时从桥上报自动认领（未上报前 false）；显式 expected 严格校验；不符 false', async () => {
  const a = started();
  assert.deepEqual([a.client.status().accountOnline, a.client.status().identityMatch], [false, false]);
  a.ws.emit('message', { post_type: 'meta_event', meta_event_type: 'heartbeat', self_id: 999 });
  assert.deepEqual([a.client.status().accountOnline, a.client.status().identityMatch, a.client.status().canSend], [true, true, true]);
  a.client.stop();
  let learned = []; const auto = started({ onIdentity: (id) => learned.push(id) });
  auto.ws.emit('message', { post_type: 'meta_event', meta_event_type: 'heartbeat', self_id: 999 });
  assert.deepEqual(learned, ['999']); auto.client.stop();
  const t = started({ expectedAccountId: '999' }); const ws = t.ws;
  assert.deepEqual([t.client.status().accountOnline, t.client.status().identityMatch], [false, false]);
  ws.emit('message', { post_type: 'meta_event', meta_event_type: 'heartbeat', self_id: 1000 });
  assert.deepEqual([t.client.status().accountOnline, t.client.status().identityMatch], [true, false]);
  ws.emit('message', { post_type: 'meta_event', meta_event_type: 'lifecycle', self_id: 999, sub_type: 'connect' });
  assert.equal(t.client.status().identityMatch, true);
  const p1 = t.client.call('get_login_info');
  ws.reply(0, { status: 'ok', retcode: 0, data: { user_id: 1000 } });
  await p1;
  assert.equal(t.client.status().identityMatch, false);
  const p2 = t.client.call('get_login_info');
  ws.reply(1, { status: 'ok', retcode: 0, data: { user_id: 999 } });
  await p2;
  assert.deepEqual([t.client.status().identityMatch, t.client.status().canSend], [true, true]);
  t.client.stop();
});
test('call：未连接/白名单/帧+echo 乱序配回/响应归一/超时/发帧异常', async () => {
  const t = mk();
  assert.deepEqual(await t.client.call('get_login_info'), { ok: false, why: 'not-connected' });
  for (const bad of ['send_forward_msg', 'get_group_msg_history', 'set_group_kick', '']) assert.deepEqual(await t.client.call(bad, {}), { ok: false, why: 'action-not-allowed' });
  t.client.start(); const ws = FakeWS.inst[0]; ws.emit('open');
  const p1 = t.client.call('get_group_info', { group_id: '42' }), p2 = t.client.call('get_msg', { message_id: 5 });
  assert.equal(ws.sent.length, 2);
  const [f1, f2] = ws.frames();
  assert.deepEqual([f1.action, f1.params, typeof f1.echo, f1.echo !== f2.echo], ['get_group_info', { group_id: '42' }, 'string', true]);
  ws.emit('message', { status: 'ok', retcode: 0, data: { group_name: 'g' }, echo: f2.echo });
  assert.deepEqual(await p2, { ok: true, status: 'ok', retcode: 0, data: { group_name: 'g' } });
  ws.emit('message', { status: 'failed', retcode: 102, data: null, message: 'no', echo: f1.echo });
  assert.deepEqual(await p1, { ok: false, status: 'failed', retcode: 102, data: null, message: 'no' });
  const p3 = t.client.call('delete_msg', { message_id: 1 });
  ws.emit('message', { status: 'async', retcode: 1, data: null, echo: ws.frames()[2].echo });
  assert.deepEqual(await p3, { ok: false, status: 'async', retcode: 1, data: null });
  const p4 = t.client.call('get_status');
  const tm = t.ft.list().find((x) => x.ms === 15000); t.ft.fire(tm.id);
  assert.deepEqual(await p4, { ok: false, status: 'timeout', why: 'timeout' });
  ws.fail = true;
  assert.deepEqual(await t.client.call('get_status'), { ok: false, why: 'send-failed' });
  ws.fail = false;
  ws.emit('message', { status: 'ok', retcode: 0, data: {}, echo: 'perch-999' });
  const before = ws.sent.length;
  assert.deepEqual(await t.client.call('set_group_kick', {}), { ok: false, why: 'action-not-allowed' });
  assert.equal(ws.sent.length, before);
  const pr = t.client.call('get_login_info');
  ws.reply(ws.frames().length - 1, { status: 'failed', retcode: 401, message: 'authentication failed: sec-token ws://bridge:3001?access_token=sec-token' });
  const rr = await pr; assert.deepEqual([JSON.stringify(rr).includes('sec-token'), JSON.stringify(rr).includes('ws://bridge'), rr.message], [false, false, 'authentication failed: *** ***']);
  const pL = t.client.call('get_status'); ws.reply(ws.frames().length - 1, { status: 'failed', retcode: 1, message: 'x'.repeat(600) });
  assert.equal((await pL).message.length, 500);
  t.client.stop();
});
test('sendEnvelope：文本群/私→outbound 帧；sent/failed(retcode)/async/超时→unknown；坏信封/未连接', async () => {
  const t = mk();
  assert.deepEqual(await t.client.sendEnvelope(env('group:42')), { ok: false, why: 'not-connected' });
  assert.deepEqual(await t.client.sendEnvelope(env('bad:1')), { ok: false, why: 'bad-scope' });
  t.client.start(); const ws = FakeWS.inst[0]; ws.emit('open');
  ws.emit('message', { post_type: 'meta_event', meta_event_type: 'heartbeat', self_id: 999 });
  const pg = t.client.sendEnvelope(env('group:42'));
  const f0 = ws.frames()[0];
  assert.deepEqual(f0, { action: 'send_group_msg', params: { group_id: '42', message: [{ type: 'text', data: { text: 'hi' } }] }, echo: f0.echo });
  ws.reply(0, { status: 'ok', retcode: 0, data: { message_id: 123 } });
  assert.deepEqual(await pg, deliveryResult({ status: 'sent', messageId: '123', at: AT }));
  const pp = t.client.sendEnvelope(env('private:123', 'yo'));
  assert.deepEqual([ws.frames()[1].action, ws.frames()[1].params.user_id], ['send_private_msg', '123']);
  ws.reply(1, { status: 'ok', retcode: 0, data: { message_id: 124 } });
  assert.deepEqual(await pp, deliveryResult({ status: 'sent', messageId: '124', at: AT }));
  let n = 2;
  const send = (reply) => { const p = t.client.sendEnvelope(env('group:42')); ws.reply(n++, reply); return p; };
  assert.deepEqual(await send({ status: 'failed', retcode: 100, data: null, message: '禁言中' }), deliveryResult({ status: 'failed', error: '禁言中', retcode: 100, at: AT }));
  assert.deepEqual(await send({ status: 'failed', retcode: 'E1', wording: 'w' }), deliveryResult({ status: 'failed', error: 'w', retcode: 'E1', at: AT }));
  assert.deepEqual(await send({ status: 'failed', retcode: 7 }), deliveryResult({ status: 'failed', error: 'failed', retcode: 7, at: AT }));
  const ra = await send({ status: 'async', retcode: 1, data: { message_id: 999 } });
  assert.deepEqual(ra, deliveryResult({ status: 'unknown', at: AT }));
  assert.deepEqual(['messageId' in ra.result, 'error' in ra.result], [false, false]);
  assert.deepEqual(await send({ status: 'ok', retcode: 0, data: {} }), deliveryResult({ status: 'unknown', at: AT }));
  const pt = t.client.sendEnvelope(env('group:42'));
  const tm = t.ft.list().find((x) => x.ms === 15000); t.ft.fire(tm.id);
  const rt = await pt;
  assert.deepEqual(rt, deliveryResult({ status: 'unknown', at: AT }));
  assert.equal('messageId' in rt.result, false);
  ws.fail = true;
  assert.deepEqual(await t.client.sendEnvelope(env('group:42')), { ok: false, why: 'send-failed' });
  ws.fail = false;
  const pe = t.client.sendEnvelope(env('group:42')); ws.reply(ws.frames().length - 1, { status: 'failed', retcode: 401, message: 'bad sec-token' });
  const re = await pe; assert.deepEqual([re.result.status, re.result.error, JSON.stringify(re).includes('sec-token')], ['failed', 'bad ***', false]);
  const pc = t.client.sendEnvelope(env('group:42')), sentN = ws.sent.length;
  ws.emit('close');
  const rc = await pc;
  assert.deepEqual([rc, 'messageId' in rc.result, 'error' in rc.result, rc.result.at, ws.sent.length], [deliveryResult({ status: 'unknown', at: AT }), false, false, AT, sentN]);
  t.client.stop();
  const u = started();
  u.ws.emit('message', { post_type: 'meta_event', meta_event_type: 'heartbeat', self_id: 999 });
  const p2 = u.client.sendEnvelope(env('group:42'));
  u.client.stop();
  const r2 = await p2;
  assert.deepEqual([r2, 'messageId' in r2.result, 'error' in r2.result, r2.result.at, u.ws.sent.length], [deliveryResult({ status: 'unknown', at: AT }), false, false, AT, 1]);
});
test('限速：minSendIntervalMs 串行排队按间隔发，停止时排队的收尾 closed', async () => {
  const t = started({ minSendIntervalMs: 100, now: () => 1000 }); const ws = t.ws;
  ws.emit('message', { post_type: 'meta_event', meta_event_type: 'heartbeat', self_id: 999 });
  const p1 = t.client.sendEnvelope(env('group:42', 'a')), p2 = t.client.sendEnvelope(env('group:42', 'b'));
  assert.equal(ws.sent.length, 1);
  const entry = t.ft.list().find((x) => x.ms === 100);
  assert.ok(entry);
  assert.equal(JSON.parse(ws.sent[0]).params.message[0].data.text, 'a');
  t.ft.fire(entry.id);
  assert.deepEqual([ws.sent.length, JSON.parse(ws.sent[1]).params.message[0].data.text], [2, 'b']);
  ws.reply(0, { status: 'ok', retcode: 0, data: { message_id: 1 } });
  ws.reply(1, { status: 'ok', retcode: 0, data: { message_id: 2 } });
  assert.deepEqual([(await p1).result.status, (await p2).result.status], ['sent', 'sent']);
  const p3 = t.client.sendEnvelope(env('group:42', 'c'));
  assert.equal(t.ft.count(), 1);
  assert.deepEqual(t.client.stop(), { ok: true, why: null });
  assert.deepEqual(await p3, { ok: false, why: 'closed' });
  assert.equal(t.ft.count(), 0);
  const f = started({ minSendIntervalMs: 100, now: () => 1000 });
  f.ws.emit('message', { post_type: 'meta_event', meta_event_type: 'heartbeat', self_id: 999 });
  const p5 = f.client.sendEnvelope(env('group:42', 'd')), p6 = f.client.sendEnvelope(env('group:42', 'e'));
  f.ws.emit('close');
  assert.deepEqual([(await p5).result.status, await p6, f.ft.list().map((x) => x.ms), f.ws.closed], ['unknown', { ok: false, why: 'closed' }, [1000], 1]);
  f.ft.fire(f.ft.list()[0].id); assert.equal(FakeWS.inst[1].sent.length, 0); f.client.stop();
});
test('重连：close/error→backoff 指数重连，open 重置；挂起 call 收尾；stop 不重连', async () => {
  const t = started({ backoff: { base: 50, max: 100 } }); const ws1 = t.ws;
  const pendingCall = t.client.call('get_status');
  ws1.emit('close');
  assert.deepEqual([t.client.status(), await pendingCall], [ZERO5, { ok: false, why: 'closed' }]);
  const tm1 = t.ft.list().find((x) => x.ms === 50);
  assert.ok(tm1);
  t.ft.fire(tm1.id);
  assert.equal(FakeWS.inst.length, 2);
  const ws2 = FakeWS.inst[1];
  assert.equal(ws2.url, ws1.url);
  ws1.emit('close');
  assert.equal(t.ft.count(), 0);
  ws2.emit('error');
  const tm2 = t.ft.list().find((x) => x.ms === 100);
  assert.ok(tm2);
  t.ft.fire(tm2.id);
  const ws3 = FakeWS.inst[2];
  ws3.emit('open');
  ws3.emit('close');
  assert.equal(t.ft.list().some((x) => x.ms === 50), true);
  t.client.stop();
  assert.equal(t.ft.count(), 0);
  ws3.emit('close');
  assert.equal(FakeWS.inst.length, 3);
});
test('未知 notice 缺 group/user：假 WS → onEvent 收到 noticeType unknown / scope null，归一 ok 且 raw 原样', () => {
  const t = started();
  const raw = { post_type: 'notice', notice_type: 'group_upload', self_id: 999, time: 10, extra: { keep: true } };
  t.ws.emit('message', raw);
  const ev = t.events[0];
  assert.equal(t.events.length, 1);
  assert.deepEqual([ev.kind, ev.channel, ev.accountId, ev.noticeType, ev.scope, ev.actorId, ev.targetId, ev.ts], ['notice', 'qq', '999', 'unknown', null, null, null, 10000]);
  assert.deepEqual(ev.raw, raw);
  const norm = normalizeInbound(ev);
  assert.equal(norm.ok, true);
  assert.equal(norm.message.noticeType, 'unknown');
  assert.equal(norm.message.scope, null);
  assert.equal(norm.message.raw, ev.raw);
  assert.deepEqual(norm.message.raw, raw);
  t.ws.emit('message', { post_type: 'notice', notice_type: 'group_upload', self_id: 999, time: 10, group_id: 42, user_id: 111 });
  const g = t.events[1];
  assert.deepEqual([g.noticeType, g.scope], ['unknown', 'group:42']);
  assert.equal(normalizeInbound(g).ok, true);
  assert.equal(normalizeInbound({ ...ev, noticeType: 'recall' }).reason, 'bad-scope');
  assert.equal(normalizeInbound({ ...ev, scope: 42 }).reason, 'bad-scope');
  assert.equal(t.events.length, 2);
  t.client.stop();
});

test('健壮：WS 构造抛→connect-failed 不抛；onEvent/onStatus 抛不炸；响应缺口也不抛；无凭据外泄', async () => {
  const ft = mkTimers();
  const Boom = class { constructor() { throw new Error('secret ws://bridge?access_token=sec'); } };
  const c = createOneBotClient({ wsUrl: 'ws://bridge?x=1', accessToken: 'sec-token', WebSocket: Boom, timers: ft.timers });
  assert.deepEqual(c.start(), { ok: false, why: 'connect-failed' });
  assert.deepEqual([ft.count(), JSON.stringify(c.status()).includes('sec-token')], [0, false]);
  const t = started({ onEvent: () => { throw new Error('bad handler'); }, onStatus: () => { throw new Error('bad status'); } }); const ws = t.ws;
  ws.emit('message', { post_type: 'message', message_type: 'private', user_id: 1, self_id: 999, time: 1, message_id: 1, message: 'x' });
  assert.equal(t.client.status().connected, true);
  const p = t.client.call('get_status');
  ws.emit('message', { status: 'ok', retcode: 0, echo: ws.frames()[0].echo });
  const r = await p;
  assert.deepEqual([r.ok, r.data], [true, undefined]);
  assert.deepEqual([JSON.stringify(r).includes('sec-token'), JSON.stringify(t.client.status()).includes('ws://')], [false, false]);
  t.client.stop();
});
