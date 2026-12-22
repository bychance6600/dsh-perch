import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { apply } from '../../plugin/index.js';
import { writeSettingsStore } from '../../src/settingsstore.js';
import { ensureSecretKey, secretKeyFile, readSecretField } from '../../src/secretstore.js';
import { secretsFile } from '../../src/ledgerstore.js';

const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'perch-setqq-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const resOf = () => ({ statusCode: null, headers: {}, body: undefined, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(c) { if (c !== undefined) this.body = String(c); } });
const OWNER = { authenticated: true, viewer: 'owner', instanceId: 'o1' };
async function call(rt, method, url, body) {
  const res = resOf(), req = { method, url, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) };
  await rt.handler(req, res, OWNER);
  return { s: res.statusCode, h: res.headers, t: res.body || '', j: res.body ? JSON.parse(res.body) : null };
}
const until = async (pred) => { for (let i = 0; i < 100 && !pred(); i += 1) await new Promise((r) => setImmediate(r)); };

class FakeWS {
  static inst = [];
  constructor(url) { this.url = url; this.sent = []; this.closed = 0; FakeWS.inst.push(this); }
  send(s) { this.sent.push(s); }
  close() { this.closed += 1; }
  emit(t, arg) { const h = this['on' + t]; if (h) h(t === 'message' ? { data: JSON.stringify(arg) } : undefined); }
  frames() { return this.sent.map((s) => JSON.parse(s)); }
}

function makeCtx() {
  const routes = [], tools = [], disposers = [];
  const off = () => {};
  const ctx = {
    webServer: { register(r) { routes.push(r); return off; } },
    tools: { register(t) { tools.push(t); return off; }, guard() { return off; }, restrict() { return off; } },
    effect(fn) { const d = fn(); disposers.push(d); return d; },
  };
  return { ctx, routes, tools, dispose: () => { for (const d of disposers) if (typeof d === 'function') d(); } };
}

test('settings → QQ runtime：从加密设置建 client、ownerId 生效、保存后按新配置重连、清理关闭', async (t) => {
  const root = tmp(t); const key = ensureSecretKey({ root });
  assert.equal(key, ensureSecretKey({ root }));
  const w = writeSettingsStore({ root, secretKey: key, patch: { 'qq.enabled': true, 'qq.bridgeUrl': 'ws://127.0.0.1:3001', 'qq.ownerId': '10001, 10002', 'qq.accessToken': 'TOK-SECRET-1' } });
  assert.equal(w.ok, true);
  const saved = globalThis.WebSocket; FakeWS.inst = [];
  globalThis.WebSocket = FakeWS;
  const { ctx, routes, tools, dispose } = makeCtx();
  try {
    apply(ctx, { settingsRoot: root, ledgerFile: path.join(root, 'ledger', 'events.jsonl'), indexFile: path.join(root, 'ledger', 'events.jsonl.idem.jsonl'), workspaceRoot: root, instanceId: 'i1', activeConversation: { audience: { kind: 'group', id: '9' } }, capabilities: {} });
    assert.ok(FakeWS.inst.length >= 1, '保存的设置让 QQ runtime 建连');
    const ws = FakeWS.inst[0];
    assert.equal(ws.url.includes('access_token=TOK-SECRET-1'), true, '连接 URL 带出加密令牌（仅内存）');
    ws.emit('open'); ws.emit('message', { post_type: 'meta_event', meta_event_type: 'heartbeat', self_id: 999 });
    const healthRoute = routes.find((r) => r.path === '/perch/api/health');
    const h = await call(healthRoute, 'GET', '/perch/api/health');
    const qqItem = h.j.items.find((i) => i.key === 'qq');
    assert.deepEqual([qqItem.status, qqItem.message], ['ok', 'QQ 桥已连接']);
    // owner 外发用设置里的 ownerId（多值取第一个）而不是字面 owner
    const say = tools.find((x) => x.name === 'perch_say');
    assert.ok(say);
    const pending = say.execute({ to: 'owner', text: '在吗' }, { callId: 'c1' });
    await until(() => ws.sent.length === 1);
    const frame = ws.frames()[0];
    assert.equal(frame.action, 'send_private_msg'); assert.equal(frame.params.user_id, '10001');
    ws.emit('message', { status: 'ok', retcode: 0, data: { message_id: 1 }, echo: frame.echo });
    assert.deepEqual(await pending, { ok: true, outcome: 'delivered' });
    // 设置页保存新地址 + 新令牌 → 运行时先停旧连接再建新连接
    const setRoute = routes.find((r) => r.path === '/perch/api/settings');
    const post = await call(setRoute, 'POST', '/perch/api/settings', { 'qq.bridgeUrl': 'ws://127.0.0.1:3002', 'qq.accessToken': 'TOK-SECRET-2' });
    assert.equal(post.s, 200); assert.equal(post.j.ok, true); assert.equal(post.j.hasAccessToken, true); assert.ok(!post.t.includes('TOK-SECRET-2'));
    assert.ok(ws.closed >= 1, '旧连接已关闭');
    assert.ok(FakeWS.inst.length >= 2, '按新设置重建连接');
    assert.equal(FakeWS.inst.at(-1).url.includes('access_token=TOK-SECRET-2'), true);
    // 关闭开关 → 断开且不保留连接
    const off = await call(setRoute, 'POST', '/perch/api/settings', { 'qq.enabled': false });
    assert.equal(off.s, 200); assert.ok(FakeWS.inst.at(-1).closed >= 1, '关闭后停掉连接');
    assert.equal(readSecretField({ root, key, field: 'accessToken' }), 'TOK-SECRET-2');
    assert.ok(!fs.readFileSync(path.join(root, 'config.json'), 'utf8').includes('TOK-SECRET'));
  } finally {
    dispose();
    globalThis.WebSocket = saved;
  }
});

test('登录路由：B 站扫码结果/抖音登录 cookie 加密落盘，响应不回显明文，旧 owner.json 作为初始 B 站登录态', async (t) => {
  const root = tmp(t); const savedBili = 'SESSDATA=OLD-OWNER-SECRET';
  fs.writeFileSync(path.join(root, 'owner.json'), JSON.stringify({ cookie: savedBili, savedAt: '2026-12-01T00:00:00Z', account: { mid: '1', name: 'x', savedAt: '2026-12-01T00:00:00Z' } }));
  let pollCount = 0;
  const fetchImpl = async (url) => {
    if (String(url).includes('/qrcode/generate')) return { ok: true, status: 200, headers: { getSetCookie: () => [] }, text: async () => JSON.stringify({ code: 0, data: { qrcode_key: 'QRKEY', url: 'https://passport.bilibili.com/h5-app/passport/login/scan?qrcode_key=QRKEY' } }) };
    pollCount += 1;
    if (pollCount === 1) return { ok: true, status: 200, headers: { getSetCookie: () => [] }, text: async () => JSON.stringify({ code: 0, data: { code: 86101 } }) };
    return { ok: true, status: 200, headers: { getSetCookie: () => ['SESSDATA=NEW-BILI-SECRET; Path=/; HttpOnly', 'bili_jct=NEW-JCT; Path=/', 'DedeUserID=77; Path=/'] }, text: async () => JSON.stringify({ code: 0, data: { code: 0, url: '' } }) };
  };
  const douyinCalls = [];
  const douyinRequest = async (r) => {
    douyinCalls.push(r.op);
    if (r.op === 'browser.start') return { ok: true };
    return { ok: true, loggedIn: true, cookie: 'sessionid=NEW-DY-SECRET' };
  };
  const { ctx, routes, dispose } = makeCtx();
  try {
    apply(ctx, { settingsRoot: root, ledgerFile: path.join(root, 'ledger', 'events.jsonl'), workspaceRoot: root, instanceId: 'i1', capabilities: { sticker: true }, fetchImpl, douyinRequest });
    const m = Object.fromEntries(routes.map((r) => [r.path, r]));
    const st0 = await call(m['/perch/api/login/status'], 'GET', '/perch/api/login/status');
    assert.equal(st0.s, 200); assert.equal(st0.j.bilibili.loggedIn, true, '旧 owner.json 识别为已登录'); assert.ok(!st0.t.includes('OLD-OWNER-SECRET'));
    const begin = await call(m['/perch/api/login/bilibili/begin'], 'POST', '/perch/api/login/bilibili/begin', {});
    assert.equal(begin.s, 200); assert.equal(begin.j.state, 'pending'); assert.ok(begin.j.svg.startsWith('<svg')); assert.ok(!/SESSDATA|passport\.bilibili/.test(begin.t.replace(/"url":"[^"]*"/, '')));
    const st1 = await call(m['/perch/api/login/status'], 'GET', '/perch/api/login/status');
    assert.equal(st1.j.bilibili.loggedIn, true); assert.ok(!st1.t.includes('NEW-BILI-SECRET'));
    const st2 = await call(m['/perch/api/login/status'], 'GET', '/perch/api/login/status');
    assert.equal(st2.j.bilibili.state, 'success'); assert.ok(!st2.t.includes('NEW-BILI-SECRET'));
    const dOpen = await call(m['/perch/api/login/douyin/open'], 'POST', '/perch/api/login/douyin/open', {});
    assert.equal(dOpen.s, 200);
    const st3 = await call(m['/perch/api/login/status'], 'GET', '/perch/api/login/status');
    assert.equal(st3.j.douyin.loggedIn, true); assert.ok(!st3.t.includes('NEW-DY-SECRET'));
    assert.deepEqual(douyinCalls, ['browser.start', 'browser.check']);
    // 新登录 cookie 写入加密 secrets.json；旧 owner.json 原样只读
    assert.equal(fs.existsSync(secretKeyFile(root)), true);
    const key = fs.readFileSync(secretKeyFile(root), 'utf8').trim();
    assert.equal(readSecretField({ root, key, field: 'bilibiliCookie' }), 'SESSDATA=NEW-BILI-SECRET; bili_jct=NEW-JCT; DedeUserID=77');
    assert.equal(readSecretField({ root, key, field: 'douyinCookie' }), 'sessionid=NEW-DY-SECRET');
    const secText = fs.readFileSync(secretsFile(root), 'utf8');
    assert.ok(!secText.includes('NEW-BILI-SECRET') && !secText.includes('NEW-DY-SECRET'));
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'owner.json'), 'utf8')).cookie, savedBili, '旧 owner.json 不被改写');
  } finally { dispose(); }
});
