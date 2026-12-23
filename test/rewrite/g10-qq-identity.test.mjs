// G10：QQ expectedAccountId 真正拦住错账号的入站消息/通知与自动发送，并校验信封 accountId。
// 全部合成假号/假 WS/临时账本，不连 QQ、不真发。
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOneBotClient } from '../../src/qqclient.js';
import { inbound } from '../../src/qqadapter.js';
import { readEvents } from '../../src/snapshot.js';
import { createQqInboundHandler } from '../../plugin/index.js';

const SELF = '999', OWNER = '100000001', OTHER = '100000002', GROUP = '800000001';
const TIME = 1790000000;
const T = (text) => ({ type: 'text', data: { text } });
class FakeWS {
  static inst = [];
  constructor(url) { this.url = url; this.sent = []; this.closed = 0; FakeWS.inst.push(this); }
  send(s) { this.sent.push(s); }
  close() { this.closed += 1; }
  emit(t, arg) { const h = this['on' + t]; if (h) h(t === 'message' ? { data: typeof arg === 'string' ? arg : JSON.stringify(arg) } : undefined); }
  frames() { return this.sent.map((s) => JSON.parse(s)); }
  reply(i, obj) { this.emit('message', { ...obj, echo: this.frames()[i].echo }); }
}
const timers = () => { let id = 0; const m = new Map(); return { timers: { setTimeout: (fn, ms) => (m.set(++id, { fn, ms }), id), clearTimeout: (k) => { m.delete(k); } }, list: () => [...m].map(([k, v]) => ({ id: k, ...v })), fire: (k) => { const e = m.get(k); if (!e) return false; m.delete(k); e.fn(); return true; } }; };
function started(over = {}) {
  FakeWS.inst = [];
  const ft = over.ft || timers(), events = [];
  const client = createOneBotClient({ wsUrl: 'ws://bridge:3001', WebSocket: FakeWS, now: () => 1700000000000, timers: ft.timers, onEvent: (e) => events.push(e), ...over });
  client.start(); const ws = FakeWS.inst[0]; ws.emit('open');
  return { client, ws, ft, events };
}
const env = (accountId, scope = 'group:42', text = 'hi') => ({ accountId, scope, segments: [{ type: 'text', data: { text } }] });
const rawPrivate = (o = {}) => ({ post_type: 'message', message_type: 'private', self_id: SELF, user_id: OWNER, message_id: 'm1', time: TIME, message: [T('hi')], ...o });
const rawNotice = (o = {}) => ({ post_type: 'notice', notice_type: 'group_recall', self_id: SELF, time: TIME, group_id: GROUP, user_id: OTHER, operator_id: OTHER, message_id: 1, ...o });
const rawGroup = (o = {}) => ({ post_type: 'message', message_type: 'group', self_id: SELF, user_id: OTHER, group_id: GROUP, message_id: 'g1', time: TIME, message: [T('hi')], ...o });

test('G10 qqclient：expectedAccountId 不符时入站 message/notice 丢弃，sendEnvelope 拒发且不发帧', async () => {
  const t = started({ expectedAccountId: SELF });
  assert.equal(t.client.status().identityMatch, false);
  // meta 报错账号 → 身份不符
  t.ws.emit('message', { post_type: 'meta_event', meta_event_type: 'heartbeat', self_id: 1000 });
  assert.deepEqual([t.client.status().accountOnline, t.client.status().identityMatch, t.client.status().canSend], [true, false, false]);
  // 错账号的 message/notice 都不交 onEvent
  t.ws.emit('message', rawPrivate({ self_id: 1000 }));
  t.ws.emit('message', rawNotice({ self_id: 1000 }));
  t.ws.emit('message', rawGroup({ self_id: 1000 }));
  assert.equal(t.events.length, 0, '错账号入站全部丢弃');
  // 发送前身份不符 → 拒发，且没有帧
  assert.deepEqual(await t.client.sendEnvelope(env(SELF)), { ok: false, why: 'identity-mismatch' });
  assert.equal(t.ws.sent.length, 0);
  // 正确身份事件可恢复并放行入站与发送
  t.ws.emit('message', { post_type: 'meta_event', meta_event_type: 'heartbeat', self_id: SELF });
  t.ws.emit('message', rawPrivate({ message_id: 'ok-1' }));
  assert.equal(t.events.length, 1);
  assert.equal(t.events[0].accountId, SELF);
  const p = t.client.sendEnvelope(env(SELF));
  assert.equal(t.ws.sent.length, 1);
  t.ws.reply(0, { status: 'ok', retcode: 0, data: { message_id: 'm1' } });
  assert.equal((await p).result.status, 'sent');
  t.client.stop();
});

test('G10 qqclient：身份确认前不发；信封 accountId 与期望/桥上报账号不符拒发', async () => {
  // 未见到任何身份（仅 open）→ not-ready，不真发
  const a = started();
  assert.deepEqual(await a.client.sendEnvelope(env(SELF)), { ok: false, why: 'not-ready' });
  assert.equal(a.ws.sent.length, 0);
  // 心跳给出桥账号 999 后：信封写 888 → account-mismatch
  a.ws.emit('message', { post_type: 'meta_event', meta_event_type: 'heartbeat', self_id: SELF });
  assert.deepEqual(await a.client.sendEnvelope(env('888')), { ok: false, why: 'account-mismatch' });
  assert.equal(a.ws.sent.length, 0);
  // 信封 999 正常发出
  const p = a.client.sendEnvelope(env(SELF));
  assert.equal(a.ws.sent.length, 1);
  a.ws.reply(0, { status: 'ok', retcode: 0, data: { message_id: 'm2' } });
  assert.equal((await p).result.status, 'sent');
  a.client.stop();

  // 配了 expectedAccountId：哪怕还没收到 meta，正确 self_id 的入站也可确认身份，但发送仍要等 meta 在线
  const b = started({ expectedAccountId: SELF });
  b.ws.emit('message', rawPrivate({ message_id: 'pre-meta' }));
  assert.equal(b.events.length, 1);
  assert.equal(b.client.status().identityMatch, true);
  assert.deepEqual(await b.client.sendEnvelope(env(SELF)), { ok: false, why: 'not-ready' });
  b.ws.emit('message', { post_type: 'meta_event', meta_event_type: 'heartbeat', self_id: SELF });
  const pb = b.client.sendEnvelope(env(SELF));
  assert.equal(b.ws.sent.length, 1);
  b.ws.reply(0, { status: 'ok', retcode: 0, data: { message_id: 'm3' } });
  assert.equal((await pb).result.status, 'sent');
  b.client.stop();
});

test('G10 qqclient：排队中的发送在身份失效后不发出', async () => {
  const t = started({ expectedAccountId: SELF, minSendIntervalMs: 100, now: () => 1000 });
  t.ws.emit('message', { post_type: 'meta_event', meta_event_type: 'heartbeat', self_id: SELF });
  const p1 = t.client.sendEnvelope(env(SELF, 'group:42', 'a'));
  const p2 = t.client.sendEnvelope(env(SELF, 'group:42', 'b'));
  assert.equal(t.ws.sent.length, 1);
  // 排队期间桥上报了错账号 → 第二帧拒发
  t.ws.emit('message', { post_type: 'meta_event', meta_event_type: 'heartbeat', self_id: 1000 });
  const entry = t.ft.list().find((x) => x.ms === 100);
  assert.ok(entry);
  t.ft.fire(entry.id);
  assert.deepEqual(await p2, { ok: false, why: 'identity-mismatch' });
  assert.equal(t.ws.sent.length, 1, '第二帧没有发出');
  t.ws.reply(0, { status: 'ok', retcode: 0, data: { message_id: 'm1' } });
  assert.equal((await p1).result.status, 'sent');
  t.client.stop();
});

test('G10 plugin 入站 handler：显式期望账号不符的事件直接丢弃不落账', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-g10-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const ledgerFile = join(dir, 'events.jsonl');
  const cfg = { ledgerFile, ownerId: OWNER, expectedAccountId: SELF };
  const on = createQqInboundHandler(cfg, { accountId: SELF, client: null });
  const wrong = inbound(rawPrivate({ self_id: 1000, message_id: 'wrong-1' }));
  assert.equal(wrong.ok, true);
  on(wrong.event);
  assert.equal(existsSync(ledgerFile), false, '错账号不落账');
  const right = inbound(rawPrivate({ self_id: SELF, message_id: 'right-1' }));
  on(right.event);
  const evs = readEvents(ledgerFile);
  assert.equal(evs.length, 1);
  assert.equal(evs[0].id, `in:qq:${SELF}:right-1`);
  // qq.expectedAccountId 同样生效
  const dir2 = mkdtempSync(join(tmpdir(), 'perch-g10-q-'));
  t.after(() => rmSync(dir2, { recursive: true, force: true }));
  const ledger2 = join(dir2, 'events.jsonl');
  const on2 = createQqInboundHandler({ ledgerFile: ledger2, ownerId: OWNER, qq: { expectedAccountId: SELF } }, { accountId: SELF, client: null });
  on2(inbound(rawPrivate({ self_id: 1000, message_id: 'wrong-2' })).event);
  assert.equal(existsSync(ledger2), false);
});
