import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply, hostSend } from '../../plugin/index.js';
import { normalizeInbound } from '../../src/adaptercontract.js';

const ZERO5 = { connected: false, bridge: false, accountOnline: false, identityMatch: false, canSend: false };
const QQ_PATH = '/perch/api/qq-status';

class FakeWS {
  static inst = [];
  constructor(url) { this.url = url; this.sent = []; this.closed = 0; FakeWS.inst.push(this); }
  send(s) { this.sent.push(s); }
  close() { this.closed += 1; }
  emit(t, arg) {
    const h = this['on' + t];
    if (h) h(t === 'message' ? { data: typeof arg === 'string' ? arg : JSON.stringify(arg) } : undefined);
  }
  frames() { return this.sent.map((s) => JSON.parse(s)); }
  reply(i, obj) { this.emit('message', { ...obj, echo: this.frames()[i].echo }); }
}

function fakeTimers() {
  let seq = 0; const m = new Map();
  return {
    timers: { setTimeout: (fn, ms) => { m.set(++seq, { fn, ms }); return seq; }, clearTimeout: (id) => { m.delete(id); } },
    count: () => m.size,
    fireAll: () => { for (const [id, e] of [...m]) { m.delete(id); e.fn(); } },
  };
}

function makeCtx() {
  const seen = { routes: [], registered: [], disposers: [], disposed: 0 };
  const off = () => { seen.disposed += 1; };
  const tools = {
    register(tool) { seen.registered.push(tool); return off; },
    guard() { return off; },
    restrict() { return off; },
  };
  const ctx = {
    webServer: { register(route) { seen.routes.push(route); return off; } },
    tools,
    effect(fn, label) { const d = fn(); seen.disposers.push({ d, label }); return d; },
  };
  return { ctx, seen };
}

function cfgOf(t, extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-hostqq-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return {
    ledgerFile: join(dir, 'ledger.jsonl'), indexFile: join(dir, 'idem.jsonl'), workspaceRoot: dir, instanceId: 'i1',
    ownerId: '1001', activeConversation: { audience: { kind: 'group', id: '9' } }, ...extra,
  };
}

function freshRes() {
  return { statusCode: null, headers: {}, body: undefined, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(c) { if (c !== undefined) this.body = String(c); } };
}
function ask(route, method = 'GET') {
  const res = freshRes();
  route.handler({ method }, res);
  return res;
}
const disposeAll = (seen) => { for (const x of seen.disposers) if (typeof x.d === 'function') x.d(); };
const until = async (pred) => { for (let i = 0; i < 200 && !pred(); i += 1) await new Promise((r) => setImmediate(r)); };
const sayTool = (seen) => seen.registered.find((x) => x.name === 'perch_say');

test('host: 渠道全关短路（不 new WebSocket/不建文件/不起定时器），qq-status 只读脱敏与 405/500', (t) => {
  const saved = globalThis.WebSocket; let made = 0;
  class SpyWS { constructor() { made += 1; } close() {} }
  globalThis.WebSocket = SpyWS;
  try {
    const variants = [
      (ft) => null,
      (ft) => ({ enabled: false, wsUrl: 'ws://bridge:1', accessToken: 'tok', timers: ft.timers }),
      (ft) => ({ enabled: true, wsUrl: '   ', accessToken: 'tok', timers: ft.timers }),
      (ft) => ({ enabled: true, timers: ft.timers }),
    ];
    for (const mk of variants) {
      const ft = fakeTimers();
      const qq = mk(ft), cfg = cfgOf(t);
      if (qq) cfg.qq = qq;
      const { ctx, seen } = makeCtx();
      apply(ctx, cfg);
      assert.equal(seen.routes.length, 44);
      const route = seen.routes.find((r) => r.path === QQ_PATH);
      assert.ok(route, 'qq-status 路由已注册');
      assert.equal(route.kind, 'exact');
      const res = ask(route);
      assert.equal(res.statusCode, 200);
      assert.equal(res.headers['content-type'], 'application/json; charset=utf-8');
      assert.equal(res.headers['cache-control'], 'no-store');
      assert.deepEqual(JSON.parse(res.body), { ok: true, status: ZERO5 });
      assert.equal(ft.count(), 0, '全关不起定时器');
      assert.equal(existsSync(cfg.ledgerFile), false, '全关不建文件');
    }
    assert.equal(made, 0, '全关不 new WebSocket');
    // 非 GET → 405 + Allow
    const { ctx, seen } = makeCtx();
    apply(ctx, {});
    const route = seen.routes.find((r) => r.path === QQ_PATH);
    for (const method of ['POST', 'PUT', 'DELETE']) {
      const r = ask(route, method);
      assert.equal(r.statusCode, 405); assert.equal(r.headers.allow, 'GET'); assert.equal(r.body, undefined);
    }
    // handler 异常 → 500
    const res500 = freshRes();
    assert.doesNotThrow(() => route.handler({ get method() { throw new Error('boom'); } }, res500));
    assert.equal(res500.statusCode, 500);
    assert.equal(res500.headers['cache-control'], 'no-store');
    assert.equal(res500.body, '{"ok":false,"reason":"server-error"}');
  } finally { globalThis.WebSocket = saved; }
});

test('host: enabled+wsUrl 建 client/start，状态五项布尔且响应不含凭据，清理 stop', (t) => {
  FakeWS.inst = [];
  const ft = fakeTimers();
  const { ctx, seen } = makeCtx();
  const cfg = cfgOf(t, { qq: { enabled: true, wsUrl: 'ws://bridge:3001', accessToken: 'tok-secret-XYZ', accountId: '999', WebSocket: FakeWS, timers: ft.timers } });
  apply(ctx, cfg);
  assert.ok(FakeWS.inst.length >= 1, 'FakeWS 已构造（start 已调）');
  const ws = FakeWS.inst[0];
  const route = seen.routes.find((r) => r.path === QQ_PATH);
  let res = ask(route), body = JSON.parse(res.body);
  assert.deepEqual(Object.keys(body.status).sort(), ['accountOnline', 'bridge', 'canSend', 'connected', 'identityMatch']);
  assert.deepEqual(body.status, ZERO5);
  assert.equal(res.body.includes('tok-secret-XYZ'), false);
  assert.equal(res.body.includes('ws://bridge'), false);
  ws.emit('open');
  body = JSON.parse(ask(route).body);
  assert.equal(body.status.connected, true); assert.equal(body.status.bridge, true);
  assert.equal(body.status.accountOnline, false); assert.equal(body.status.canSend, false);
  ws.emit('message', { post_type: 'meta_event', meta_event_type: 'heartbeat', self_id: 999 });
  res = ask(route); body = JSON.parse(res.body);
  assert.deepEqual(body.status, { connected: true, bridge: true, accountOnline: true, identityMatch: true, canSend: true });
  assert.equal(res.body.includes('tok-secret-XYZ'), false);
  assert.equal(res.body.includes('ws://bridge'), false);
  assert.equal(Object.keys(body.status).length, 5);
  disposeAll(seen);
  assert.ok(ws.closed >= 1, '清理时 client.stop()');
});

test('工具外发串 qqclient：owner→send_private_msg，failed/async/timeout 对应 outcome', async (t) => {
  FakeWS.inst = [];
  const ft = fakeTimers();
  const { ctx, seen } = makeCtx();
  const cfg = cfgOf(t, { qq: { enabled: true, wsUrl: 'ws://bridge:3001', accessToken: 'tok', accountId: '999', WebSocket: FakeWS, timers: ft.timers, callTimeoutMs: 5000 } });
  apply(ctx, cfg);
  const ws = FakeWS.inst[0]; ws.emit('open');
  ws.emit('message', { post_type: 'meta_event', meta_event_type: 'heartbeat', self_id: 999 });
  const say = sayTool(seen);
  let p = say.execute({ to: 'owner', text: '在吗' }, { callId: 's1' });
  await until(() => ws.sent.length === 1);
  const f = ws.frames()[0];
  assert.equal(f.action, 'send_private_msg');
  assert.equal(f.params.user_id, '1001');
  assert.deepEqual(f.params.message, [{ type: 'text', data: { text: '在吗' } }]);
  ws.reply(0, { status: 'ok', retcode: 0, data: { message_id: 123 } });
  let r = await p;
  assert.deepEqual(r, { ok: true, outcome: 'delivered' });
  assert.equal(JSON.stringify(r).includes('tok'), false);
  // failed → blocked_by_platform
  p = say.execute({ to: 'owner', text: '在吗-fail' }, { callId: 's2' });
  await until(() => ws.sent.length === 2);
  ws.reply(1, { status: 'failed', retcode: 100, message: 'nope' });
  r = await p;
  assert.equal(r.ok, true); assert.equal(r.outcome, 'blocked_by_platform');
  // async → delivery_unknown
  p = say.execute({ to: 'owner', text: '在吗-async' }, { callId: 's3' });
  await until(() => ws.sent.length === 3);
  ws.reply(2, { status: 'async', retcode: 1 });
  r = await p;
  assert.equal(r.ok, true); assert.equal(r.outcome, 'delivery_unknown');
  // timeout → delivery_unknown（假定时器触发 callTimeoutMs）
  p = say.execute({ to: 'owner', text: '在吗-timeout' }, { callId: 's4' });
  await until(() => ws.sent.length === 4 && ft.count() > 0);
  ft.fireAll();
  r = await p;
  assert.equal(r.ok, true); assert.equal(r.outcome, 'delivery_unknown');
  disposeAll(seen);
});

test('工具外发：无 qq（disabled）→ blocked_by_platform（no-transport）；显式 config.send 优先', async (t) => {
  const a = makeCtx();
  apply(a.ctx, cfgOf(t, { qq: { enabled: false, wsUrl: 'ws://bridge:3001', accessToken: 'tok' } }));
  const ra = await sayTool(a.seen).execute({ to: 'owner', text: '没开' }, { callId: 'q1' });
  assert.equal(ra.ok, true); assert.equal(ra.outcome, 'blocked_by_platform');
  disposeAll(a.seen);

  FakeWS.inst = [];
  const calls = [];
  const b = makeCtx();
  const cfgB = cfgOf(t, {
    send: async (payload) => { calls.push(payload); return { status: 'sent', messageId: 'm1' }; },
    qq: { enabled: true, wsUrl: 'ws://bridge:3001', accessToken: 'tok', accountId: '999', WebSocket: FakeWS },
  });
  apply(b.ctx, cfgB);
  const ws = FakeWS.inst[0];
  const rb = await sayTool(b.seen).execute({ to: 'owner', text: '自定义' }, { callId: 'q2' });
  assert.equal(rb.ok, true); assert.equal(rb.outcome, 'delivered');
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { channel: 'default', to: 'owner', target: null, audience: { kind: 'owner', id: null }, text: '自定义' });
  assert.equal(ws.sent.length, 0, '显式 send 优先，不经 qqclient');
  disposeAll(b.seen);
});

test('hostSend scope 映射：group/person/owner → group:<id>/private:<id>；坏目标/空文本/无传输拒', async () => {
  const seen = [];
  const qqState = { accountId: '999', client: { async sendEnvelope(env) { seen.push(env); return { ok: true, result: { status: 'sent', messageId: 'm1', error: null, at: null } }; } } };
  const cfg = { ownerId: '1001' };
  assert.deepEqual(await hostSend(qqState, cfg, { audience: { kind: 'group', id: '42' }, text: '群里' }), { status: 'sent', messageId: 'm1', error: null, at: null });
  assert.deepEqual(seen[0], { accountId: '999', scope: 'group:42', segments: [{ type: 'text', data: { text: '群里' } }] });
  await hostSend(qqState, cfg, { audience: { kind: 'person', id: '77' }, text: '私聊' });
  assert.equal(seen[1].scope, 'private:77');
  await hostSend(qqState, cfg, { audience: { kind: 'owner', id: null }, text: '给主人' });
  assert.equal(seen[2].scope, 'private:1001');
  await hostSend(qqState, {}, { audience: { kind: 'owner', id: null }, text: '缺省主人' });
  assert.equal(seen[3].scope, 'private:owner');
  assert.deepEqual(await hostSend(qqState, cfg, { audience: { kind: 'group', id: '' }, text: 'x' }), { ok: false, why: 'bad-target' });
  assert.deepEqual(await hostSend(qqState, cfg, { audience: { kind: 'nope', id: '1' }, text: 'x' }), { ok: false, why: 'bad-target' });
  assert.deepEqual(await hostSend(qqState, cfg, { audience: { kind: 'group', id: '42' }, text: '   ' }), { ok: false, why: 'empty' });
  assert.deepEqual(await hostSend({ client: null }, cfg, { audience: { kind: 'group', id: '42' }, text: 'x' }), { ok: false, why: 'no-transport' });
  const failState = { accountId: '999', client: { async sendEnvelope() { return { ok: false, why: 'not-connected' }; } } };
  assert.deepEqual(await hostSend(failState, cfg, { audience: { kind: 'group', id: '42' }, text: 'x' }), { ok: false, why: 'not-connected' });
  const bareState = { accountId: '999', client: { async sendEnvelope() { return { ok: true }; } } };
  assert.deepEqual(await hostSend(bareState, cfg, { audience: { kind: 'group', id: '42' }, text: 'x' }), { ok: false, why: 'send-failed' });
});

test('顺手修：qqclient 头注释为正常 UTF-8 中文，无乱码', () => {
  const src = readFileSync(new URL('../../src/qqclient.js', import.meta.url), 'utf8');
  const head = src.split('\n')[0];
  assert.ok(head.startsWith('/* 第 4 层'), head.slice(0, 20));
  assert.ok(head.includes('OneBot 11'));
  assert.equal(head.includes('\uFFFD'), false);
  assert.ok(!/[锛銆鎴鏍]/.test(head));
});

test('顺手修：normalizeInbound 单次读取快照（可枚举 getter 各读一次，非枚举不读，抛→bad-input）', () => {
  const base = { kind: 'message', channel: 'qq', messageId: 'm1', ts: 1, accountId: '999', scope: 'private:1', sender: { id: '1' }, text: 'hi', segments: [], addressedTo: [], mentionedSelf: false, replyTo: null, raw: {} };
  let kn = 0, en = 0, hidden = 0;
  const input = { ...base, extra: 'keep' };
  Object.defineProperty(input, 'kind', { enumerable: true, get() { kn += 1; return 'message'; } });
  Object.defineProperty(input, 'extra', { enumerable: true, get() { en += 1; return 'keep'; } });
  Object.defineProperty(input, 'hidden', { enumerable: false, get() { hidden += 1; return 1; } });
  const r = normalizeInbound(input);
  assert.equal(r.ok, true);
  assert.deepEqual([kn, en, hidden], [1, 1, 0]);
  assert.notEqual(r.message, input);
  assert.equal(Object.getPrototypeOf(r.message), Object.prototype);
  assert.equal(r.message.extra, 'keep');
  assert.equal('hidden' in r.message, false);
  assert.equal(r.message.text, 'hi');
  // meta：未知字段保留，可枚举 getter 也只读一次
  let mn = 0;
  const meta = { kind: 'meta' };
  Object.defineProperty(meta, 'x', { enumerable: true, get() { mn += 1; return 7; } });
  const rm = normalizeInbound(meta);
  assert.equal(rm.ok, true); assert.equal(mn, 1);
  assert.deepEqual(rm.message, { kind: 'meta', x: 7 });
  // 自有可枚举 __proto__：当普通数据键保留，不触发原型 setter、不改原型
  const pp = { kind: 'meta' };
  Object.defineProperty(pp, '__proto__', { value: { injected: true }, enumerable: true });
  const rp = normalizeInbound(pp);
  assert.equal(rp.ok, true);
  assert.equal(Object.hasOwn(rp.message, '__proto__'), true);
  assert.equal(Object.getPrototypeOf(rp.message), Object.prototype);
  assert.deepEqual(rp.message['__proto__'], { injected: true });
  assert.equal(rp.message.injected, undefined);
  // getter 抛 → 保持 bad-input 失败形状
  const boom = { ...base };
  Object.defineProperty(boom, 'text', { enumerable: true, get() { throw new Error('boom'); } });
  assert.deepEqual(normalizeInbound(boom), { ok: false, message: null, reason: 'bad-input' });
});
