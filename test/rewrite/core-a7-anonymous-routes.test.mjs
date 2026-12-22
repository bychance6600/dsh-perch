// A7（只审不改）匿名 / 未审路由审查：三条匿名只读路由维持现役契约，这里把它们的暴露面与边界钉死。
// 真实 plugin.apply 挂载 + 真实路由 handler + 不传 peer（匿名）；临时目录 + 合成账本/合成 rooms 绑定/合成凭据；不触正式数据/网络/模型。
// 钉住：host-compat 响应白名单；qq-status 仅 5 个布尔；entry 只读 rooms 绑定且字段白名单（active 时 target/openSession 为既有契约值）；
//       三条都不含任何凭据、不触发 readEvents 账本读取、不写账本；guest 不因此多出任何权限。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs, { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply, clearReadEventsCache, readEventsCacheStats } from '../../plugin/index.js';
import { openLedger } from '../../src/ledger.js';
import { readEvents } from '../../src/snapshot.js';
import { createRoomStore } from '../../src/roomtx.js';

const DAY = '2026-12-20';
const SCOPE = 'perch-main';
const SESSION = 'sess-a7-active';
const GUEST = { authenticated: true, viewer: 'guest', instanceId: 'a7-guest' };
// 合成诱饵凭据：只放在配置/rooms 绑定里，任何匿名响应都不该出现它们。
const SECRETS = Object.freeze({
  token: 'synthetic-token-A7-9f3c',
  sessionSecret: 'synthetic-sessionSecret-A7-77aa',
  cookie: 'synthetic-cookie-A7-5c1d',
  authorization: 'synthetic-auth-A7-3e8b',
});
const CRED_KEY = /(token|secret|cookie|authorization|password|passwd|credential|apikey|api_key)/i;
function credentialKeys(value, out = []) {
  if (Array.isArray(value)) { for (const item of value) credentialKeys(item, out); }
  else if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) { if (CRED_KEY.test(k)) out.push(k); credentialKeys(v, out); }
  }
  return out;
}
function assertNoSecrets(raw, label) {
  for (const [k, v] of Object.entries(SECRETS)) assert.equal(raw.includes(v), false, `${label}: 响应不得出现 ${k} 凭据`);
  assert.deepEqual(credentialKeys(JSON.parse(raw)), [], `${label}: 响应树里不得有凭据类键`);
}

const evt = (i, over = {}) => ({
  id: `a7-ev-${i}`, turn_id: 'turn-a7', type: 'utterance', action: 'say',
  ts: new Date(Date.parse(`${DAY}T10:00:00.000Z`) + i * 1000).toISOString(),
  body: `合成正文-${i}`, source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null }, ...over,
});

/** 临时根 + 合成账本（owner 私有 1 条 + public 1 条）+ 可选 active rooms 绑定 + 账本读取计数拦截器。 */
async function setupEnv(t, { bind = null } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'perch-a7-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const ledgerFile = join(root, 'events.jsonl');
  const ledger = openLedger({ file: ledgerFile });
  ledger.append(evt(0, { id: 'a7-owner-0', body: '合成的私有正文' }));
  ledger.append(evt(1, { id: 'a7-public-1', body: '合成的公开正文', source: { kind: 'other', person_id: '900000101' }, audience: { kind: 'public', id: null } }));
  if (bind !== null) { const r = await createRoomStore({ root }).bind(SCOPE, bind, 1); assert.equal(r.ok, true, '合成 rooms 绑定成功'); }
  clearReadEventsCache();
  const orig = fs.readFileSync;
  const spy = { reads: 0 };
  fs.readFileSync = function patched(p, ...rest) { if (p === ledgerFile) spy.reads += 1; return orig.call(this, p, ...rest); };
  t.after(() => { fs.readFileSync = orig; });
  readEvents(ledgerFile); // 自检：拦截器确实拦得到 snapshot.readEvents 的账本读
  assert.ok(spy.reads >= 1, '账本读取拦截器生效（自检）');
  spy.reads = 0;
  const config = {
    ledgerFile, settingsRoot: root, instanceId: 'core-a7',
    qq: { enabled: false, wsUrl: `ws://bridge.invalid:3001/?access_token=${SECRETS.token}`, accessToken: SECRETS.token, accountId: '100000001' },
  };
  return { root, ledgerFile, spy, orig, config };
}

/** 完整宿主（六项能力都在，host-compat compatible:true）；extra 是额外属性（放合成凭据诱饵）。 */
function healthyCtx(extra = {}) {
  const routes = new Map(); const disposers = [];
  const ctx = {
    webServer: { register(route) { routes.set(route.path, route); return () => {}; } },
    tools: { register() { return () => {}; }, guard() { return () => {}; }, restrict() {} },
    on() { return () => {}; },
    effect(fn) { const d = fn(); if (typeof d === 'function') disposers.push(d); return d; },
    ...extra,
  };
  return { ctx, routes, disposers };
}
function mountHealthy(t, config, extra = {}) {
  const h = healthyCtx(extra);
  apply(h.ctx, config);
  t.after(() => { for (const d of h.disposers.splice(0).reverse()) { try { d(); } catch { /* 清理不抛 */ } } });
  return h;
}

async function call(route, url, peer) {
  const res = {
    statusCode: 0, headers: {}, body: undefined,
    setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; },
    end(c) { if (c !== undefined) this.body = String(c); },
  };
  await route.handler({ method: 'GET', url }, res, peer); // peer 不传 = 匿名
  let json = null; try { json = res.body ? JSON.parse(res.body) : null; } catch { json = null; }
  return { status: res.statusCode, headers: res.headers, raw: res.body, json };
}
/** 账本指纹（用未打补丁的原始 readFileSync，不计入 reads）。 */
function ledgerFingerprint(env) {
  const raw = env.orig(env.ledgerFile, 'utf8'); const st = statSync(env.ledgerFile);
  return { raw, size: st.size, mtimeMs: st.mtimeMs };
}
function assertLedgerUntouched(env, before, label) {
  const after = ledgerFingerprint(env);
  assert.equal(after.raw, before.raw, `${label}: 账本字节不变（只读、不写账本）`);
  assert.equal(after.size, before.size, `${label}: 账本 size 不变`);
  assert.equal(after.mtimeMs, before.mtimeMs, `${label}: 账本 mtime 不变`);
}

test('① host-compat 匿名只读：不传 peer 也 200，响应仅 ok/compatible/missing/message；健康与降级两态；不泄凭据、不读不写账本', async (t) => {
  const env = await setupEnv(t);
  const h = mountHealthy(t, env.config, { apiSecret: SECRETS.sessionSecret, cookie: SECRETS.cookie, authorization: SECRETS.authorization });
  env.spy.reads = 0; // 挂载期的治理/恢复读取不计入请求
  const before = ledgerFingerprint(env); const stats0 = readEventsCacheStats();
  const route = h.routes.get('/perch/api/host-compat');
  assert.ok(route && route.kind === 'exact', 'host-compat 路由已注册');

  const r = await call(route, '/perch/api/host-compat'); // 匿名：不传 peer
  assert.equal(r.status, 200);
  assert.equal(r.headers['content-type'], 'application/json; charset=utf-8');
  assert.equal(r.headers['cache-control'], 'no-store');
  assert.deepEqual(Object.keys(r.json).sort(), ['compatible', 'message', 'missing', 'ok']);
  assert.deepEqual(r.json, { ok: true, compatible: true, missing: [], message: '' });
  assertNoSecrets(r.raw, 'host-compat(healthy)');
  const again = await call(route, '/perch/api/host-compat');
  assert.deepEqual(again.json, r.json, '重复匿名调用结果稳定');
  assert.equal(env.spy.reads, 0, 'host-compat 不触发 readEvents / 任何账本读取');
  assert.deepEqual(readEventsCacheStats(), stats0, '不触碰读路径缓存');
  assertLedgerUntouched(env, before, 'host-compat');

  // 既有 405 + Allow: GET 不变
  const res405 = { statusCode: 0, headers: {}, body: undefined, setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; }, end(c) { if (c !== undefined) this.body = String(c); } };
  await route.handler({ method: 'POST', url: '/perch/api/host-compat' }, res405);
  assert.equal(res405.statusCode, 405); assert.equal(res405.headers.allow, 'GET'); assert.equal(res405.body, undefined);

  // 降级宿主（只有 webServer.register + effect）：照常挂载，报告仍只有四键，缺项只带 api/label/critical
  const routes = new Map();
  const degraded = {
    webServer: { register(x) { routes.set(x.path, x); return () => {}; } }, effect(fn) { return fn(); },
    apiSecret: SECRETS.sessionSecret, cookie: SECRETS.cookie, authorization: SECRETS.authorization,
  };
  apply(degraded, {});
  const droute = routes.get('/perch/api/host-compat');
  assert.ok(droute, '降级宿主也挂载 host-compat');
  const d = await call(droute, '/perch/api/host-compat'); // 匿名：不传 peer
  assert.equal(d.status, 200);
  assert.deepEqual(Object.keys(d.json).sort(), ['compatible', 'message', 'missing', 'ok']);
  assert.deepEqual([d.json.ok, d.json.compatible], [false, false]);
  assert.deepEqual(d.json.missing.map((m) => m.api).sort(), ['on', 'tools.guard', 'tools.register', 'tools.restrict']);
  for (const m of d.json.missing) {
    assert.deepEqual(Object.keys(m).sort(), ['api', 'critical', 'label']);
    assert.equal(m.critical, false); assert.equal(typeof m.label, 'string');
  }
  assert.equal(d.json.message, '宿主版本不兼容/缺某能力：工具注册能力、工具守卫能力、工具白名单能力、事件监听能力');
  assert.deepEqual(credentialKeys(d.json), []);
  assert.equal(d.raw.includes('apiSecret'), false, '不回显 ctx 额外属性');
  assert.equal(d.raw.includes('function'), false, '不回显 ctx 内部函数');
  assertNoSecrets(d.raw, 'host-compat(degraded)');
});

test('② qq-status 匿名只读：不传 peer 也 200，只吐 5 个布尔；token/URL/账号不回显；不读不写账本；guest 不多拿字段', async (t) => {
  const env = await setupEnv(t);
  const h = mountHealthy(t, env.config);
  env.spy.reads = 0;
  const before = ledgerFingerprint(env); const stats0 = readEventsCacheStats();
  const route = h.routes.get('/perch/api/qq-status');
  assert.ok(route && route.kind === 'exact', 'qq-status 路由已注册');

  const r1 = await call(route, '/perch/api/qq-status'); // 匿名：不传 peer
  assert.equal(r1.status, 200);
  assert.equal(r1.headers['content-type'], 'application/json; charset=utf-8');
  assert.equal(r1.headers['cache-control'], 'no-store');
  assert.deepEqual(Object.keys(r1.json).sort(), ['ok', 'status']);
  assert.equal(r1.json.ok, true);
  assert.deepEqual(Object.keys(r1.json.status).sort(), ['accountOnline', 'bridge', 'canSend', 'connected', 'identityMatch']);
  for (const v of Object.values(r1.json.status)) assert.equal(typeof v, 'boolean', '五项必须都是布尔');
  assert.deepEqual(r1.json.status, { connected: false, bridge: false, accountOnline: false, identityMatch: false, canSend: false }, '渠道全关 → 五项全 false');
  for (const needle of [SECRETS.token, 'access_token', 'ws://', 'wss://', 'bridge.invalid', '100000001']) {
    assert.equal(r1.raw.includes(needle), false, `qq-status 不得回显 ${needle}`);
  }
  assertNoSecrets(r1.raw, 'qq-status');
  const r2 = await call(route, '/perch/api/qq-status', GUEST);
  assert.equal(r2.raw, r1.raw, 'guest 拿到的与匿名逐字节一致（零新增字段）');
  assert.equal(env.spy.reads, 0, 'qq-status 不触发 readEvents / 任何账本读取');
  assert.deepEqual(readEventsCacheStats(), stats0, '不触碰读路径缓存');
  assertLedgerUntouched(env, before, 'qq-status');
});

test('③ entry 匿名只读 rooms 绑定：无绑定 → first 规则；active → 仅契约字段（target/openSession 既有值），绑定行里的凭据诱饵不外泄；不读不写账本', async (t) => {
  // 无绑定态
  const env1 = await setupEnv(t);
  const h1 = mountHealthy(t, env1.config);
  env1.spy.reads = 0;
  const before1 = ledgerFingerprint(env1); const stats1 = readEventsCacheStats();
  const first = await call(h1.routes.get('/perch/api/entry'), '/perch/api/entry'); // 匿名：不传 peer
  assert.equal(first.status, 200);
  assert.deepEqual(Object.keys(first.json).sort(), ['mode', 'ok', 'openSession', 'reason', 'show', 'stop', 'target']);
  assert.deepEqual(first.json, { ok: true, mode: 'first', show: true, reason: 'no-binding', target: null, openSession: null, stop: null });
  assert.equal(env1.spy.reads, 0, '无绑定 entry 不读账本');
  assert.deepEqual(readEventsCacheStats(), stats1);
  assertLedgerUntouched(env1, before1, 'entry(first)');

  // active 绑定态：先写合法绑定，再往 rooms 行里塞凭据诱饵字段（roomTableCheck 允许额外字段；entry 不该透出它们）
  const env = await setupEnv(t, { bind: SESSION });
  const roomsFile = join(env.root, 'rooms', 'rooms.json');
  const roomsObj = JSON.parse(env.orig(roomsFile, 'utf8'));
  assert.equal(roomsObj.rows.length, 1);
  roomsObj.rows[0].cookie = SECRETS.cookie;
  roomsObj.rows[0].authorization = SECRETS.authorization;
  roomsObj.rows[0].sessionSecret = SECRETS.sessionSecret;
  roomsObj.rows[0].accessToken = SECRETS.token;
  writeFileSync(roomsFile, JSON.stringify(roomsObj));
  const roomsBefore = env.orig(roomsFile, 'utf8'); const roomsStatBefore = statSync(roomsFile).mtimeMs;
  const h = mountHealthy(t, env.config);
  env.spy.reads = 0;
  const before = ledgerFingerprint(env); const stats0 = readEventsCacheStats();
  const route = h.routes.get('/perch/api/entry');

  const a = await call(route, '/perch/api/entry'); // 匿名：不传 peer
  assert.equal(a.status, 200);
  const expected = {
    ok: true, mode: 'continue', show: true, reason: null,
    target: { scope: SCOPE, sessionId: SESSION },
    openSession: { method: 'UiWorkspace.openSession', target: { scope: SCOPE, sessionId: SESSION } },
    stop: null,
  };
  assert.deepEqual(a.json, expected, 'active 时 target/openSession 为既有契约允许值（只 scope + sessionId）');
  assert.deepEqual(Object.keys(a.json).sort(), ['mode', 'ok', 'openSession', 'reason', 'show', 'stop', 'target']);
  assert.deepEqual(Object.keys(a.json.target).sort(), ['scope', 'sessionId']);
  assert.deepEqual(Object.keys(a.json.openSession).sort(), ['method', 'target']);
  assert.deepEqual(Object.keys(a.json.openSession.target).sort(), ['scope', 'sessionId']);
  for (const leaked of ['cookie', 'authorization', 'sessionSecret', 'accessToken', 'updatedAt', 'epoch', 'state']) {
    assert.equal(a.raw.includes(leaked), false, `entry 响应不得透出绑定行字段 ${leaked}`);
  }
  assertNoSecrets(a.raw, 'entry(active)');
  assert.equal(a.raw.includes('synthetic-cookie'), false);
  // guest 拿到的与匿名完全一致（既有匿名只读契约；不额外多给任何字段）
  const g = await call(route, '/perch/api/entry', GUEST);
  assert.equal(g.raw, a.raw, 'guest 与匿名逐字节一致');
  assert.equal(env.spy.reads, 0, 'entry 不触发 readEvents / 任何账本读取');
  assert.deepEqual(readEventsCacheStats(), stats0, '不触碰读路径缓存');
  assertLedgerUntouched(env, before, 'entry(active)');
  assert.equal(env.orig(roomsFile, 'utf8'), roomsBefore, 'rooms 绑定文件只读、字节不变');
  assert.equal(statSync(roomsFile).mtimeMs, roomsStatBefore, 'rooms 绑定文件 mtime 不变');
});

test('④ guest 不因此多出任何权限：三条响应与匿名逐字节一致；today 仍按 ACL 只见 public；owner-only/settings 仍拒 guest 与未认证', async (t) => {
  const env = await setupEnv(t, { bind: SESSION });
  const h = mountHealthy(t, env.config);
  env.spy.reads = 0;
  const before = ledgerFingerprint(env);

  for (const path of ['/perch/api/host-compat', '/perch/api/qq-status', '/perch/api/entry']) {
    const route = h.routes.get(path);
    const a = await call(route, path); // 匿名
    const g = await call(route, path, GUEST); // guest
    assert.equal(a.status, 200); assert.equal(g.status, 200);
    assert.equal(g.raw, a.raw, `${path}: guest 与匿名拿到的完全一致（零新增字段）`);
    assertNoSecrets(a.raw, `${path}(anonymous)`);
  }
  assert.equal(env.spy.reads, 0, '三条匿名只读路由（匿名或 guest 调）都不读账本');
  assertLedgerUntouched(env, before, '三条匿名路由');

  // guest 读今天页：仍只看得见 public，看不见 owner 私域（不从匿名 entry 规则多出任何读权）
  const today = await call(h.routes.get('/perch/api/today'), `/perch/api/today?date=${DAY}&tz=UTC`, GUEST);
  assert.equal(today.status, 200); assert.equal(today.json.ok, true);
  assert.deepEqual(today.json.items.map((x) => x.id), ['a7-public-1'], 'guest 只见 public 事件');
  assert.equal(today.raw.includes('a7-owner-0'), false);
  assert.equal(today.raw.includes('合成的私有正文'), false);

  // owner-only / 设置路由：guest 403、未认证 401（既有契约，未因 A7 放开）
  for (const path of ['/perch/api/owner-notes', '/perch/api/settings']) {
    const g = await call(h.routes.get(path), path, GUEST);
    assert.equal(g.status, 403, `${path}: guest 仍 403`); assert.deepEqual(g.json, { ok: false, reason: 'forbidden' });
    const u = await call(h.routes.get(path), path, { authenticated: false });
    assert.equal(u.status, 401, `${path}: 未认证仍 401`); assert.deepEqual(u.json, { ok: false, reason: 'unauthenticated' });
  }
  // 未认证读 today 仍 unauthenticated，不因三条匿名只读放宽
  const uToday = await call(h.routes.get('/perch/api/today'), `/perch/api/today?date=${DAY}&tz=UTC`, { authenticated: false });
  assert.equal(uToday.json.ok, false); assert.equal(uToday.json.reason, 'unauthenticated');
  assert.equal(env.spy.reads, 1, '只有显式读 today 的 guest 请求读了账本一次；其余被拒请求不读账本');
  assertLedgerUntouched(env, before, 'guest 边界用例');
  // guest 读到的公开正文与账本一致可读（确实走过真实读路径而非被无故拒绝）
  const pubBody = await call(h.routes.get('/perch/api/bodies'), '/perch/api/bodies?ids=a7-public-1', GUEST);
  assert.equal(pubBody.status, 200);
  assert.equal(JSON.stringify(pubBody.json).includes('合成的公开正文'), true, 'guest 可见 public 正文（真实 reads 路径）');
  const privBody = await call(h.routes.get('/perch/api/bodies'), '/perch/api/bodies?ids=a7-owner-0', GUEST);
  assert.equal(JSON.stringify(privBody.json).includes('合成的私有正文'), false, 'guest 经 bodies 也看不到 owner 正文');
});
