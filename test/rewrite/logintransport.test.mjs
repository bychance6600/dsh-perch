import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { createBiliRequest, createDouyinRequest, BILI_QR_GENERATE_URL, BILI_QR_POLL_URL, DOUYIN_LOGIN_URL } from '../../src/logintransport.js';
import { ensureSecretKey, loadSecretKey, readSecretField, writeSecretField, secretKeyFile } from '../../src/secretstore.js';
import { createLoginManager } from '../../src/loginmanager.js';
import { apply } from '../../plugin/index.js';

const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'login-transport-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const resOf = (json, setCookies = []) => ({ ok: true, status: 200, headers: { getSetCookie: () => setCookies }, text: async () => JSON.stringify(json) });

test('secretstore：ensure/load 0600 幂等、字段合并、空值删除、错 key/坏文件不抛', (t) => {
  const root = tmp(t);
  assert.equal(loadSecretKey({ root }), undefined);
  const key = ensureSecretKey({ root });
  assert.match(key, /^[0-9a-f]{64}$/);
  assert.equal(fs.readFileSync(secretKeyFile(root), 'utf8').trim(), key);
  assert.equal(ensureSecretKey({ root }), key, '已有 key 不覆盖');
  assert.equal(loadSecretKey({ root }), key);
  const explicit = 'd'.repeat(64);
  assert.equal(loadSecretKey({ root, explicitKey: explicit }), explicit);
  assert.equal(loadSecretKey({ root, explicitKey: 'short' }), key, '非法显式 key 回落文件');
  const r1 = writeSecretField({ root, key, field: 'accessToken', value: 'TOK-SECRET' });
  assert.equal(r1.ok, true);
  const r2 = writeSecretField({ root, key, field: 'bilibiliCookie', value: 'SESSDATA=COOKIE-SECRET' });
  assert.equal(r2.ok, true);
  assert.equal(readSecretField({ root, key, field: 'accessToken' }), 'TOK-SECRET', '写其它字段保留 accessToken');
  assert.equal(readSecretField({ root, key, field: 'bilibiliCookie' }), 'SESSDATA=COOKIE-SECRET');
  const raw = fs.readFileSync(path.join(root, 'secrets.json'), 'utf8');
  assert.ok(!raw.includes('TOK-SECRET') && !raw.includes('COOKIE-SECRET'), '磁盘不含明文');
  assert.equal(writeSecretField({ root, key, field: 'accessToken', value: '' }).ok, true);
  assert.equal(readSecretField({ root, key, field: 'accessToken' }), null, '空值删除');
  assert.equal(readSecretField({ root, key, field: 'bilibiliCookie' }), 'SESSDATA=COOKIE-SECRET');
  assert.equal(readSecretField({ root, key: 'e'.repeat(64), field: 'bilibiliCookie' }), null, '错 key 不泄露');
  assert.equal(writeSecretField({ root, key: 'bad', field: 'x', value: 'y' }).why, 'no-key');
  assert.equal(readSecretField({ root, key: 'bad', field: 'x' }), null);
  fs.writeFileSync(path.join(root, 'secrets.json'), '{bad');
  assert.equal(writeSecretField({ root, key, field: 'x', value: 'y' }).why, 'secret-locked');
  assert.equal(readSecretField({ root, key, field: 'x' }), null);
});

test('createBiliRequest：扫码开始/轮询状态/Set-Cookie 与 data.url 兜底、错误映射、永不抛', async () => {
  const calls = [];
  const fetchImpl = async (url, opt) => {
    calls.push({ url, headers: opt.headers });
    if (url === BILI_QR_GENERATE_URL) return resOf({ code: 0, data: { qrcode_key: 'KEY-1', url: 'https://passport.bilibili.com/h5-app/passport/login/scan?qrcode_key=KEY-1' } });
    if (url.includes('qrcode_key=BAD')) return resOf({ code: 0, data: { code: '' } });
    if (url.includes('qrcode_key=TIMEOUT')) throw new Error('raw-secret-network-error');
    if (url.includes('qrcode_key=REDIR')) return resOf({ code: 0, data: { code: 0, url: 'https://passport.biligame.com/crossDomain?DedeUserID=42&SESSDATA=SESS-SECRET&bili_jct=JCT-SECRET&gourl=x' } });
    const key = new URL(url).searchParams.get('qrcode_key');
    if (key === 'PENDING') return resOf({ code: 0, data: { code: 86101 } });
    if (key === 'SCANNED') return resOf({ code: 0, data: { code: 86090 } });
    if (key === 'EXPIRED') return resOf({ code: 0, data: { code: 86038 } });
    if (key === 'HEADER') return resOf({ code: 0, data: { code: 0, url: '' } }, [
      'SESSDATA=HDR-SESS; Path=/; HttpOnly',
      'bili_jct=HDR-JCT; Path=/',
      'DedeUserID=7; Path=/',
      'other_cookie=IGNORE; Path=/',
    ]);
    if (key === 'EMPTY') return resOf({ code: 0, data: { code: 0, url: '' } });
    return resOf({ code: -1, data: null });
  };
  const req = createBiliRequest({ fetchImpl, userAgent: 'TEST-UA' });
  const start = await req({ op: 'qr.start' });
  assert.deepEqual(start, { ok: true, key: 'KEY-1', url: 'https://passport.bilibili.com/h5-app/passport/login/scan?qrcode_key=KEY-1' });
  assert.equal(calls[0].headers['user-agent'], 'TEST-UA');
  assert.equal(calls[0].url, BILI_QR_GENERATE_URL);
  assert.deepEqual(await req({ op: 'qr.poll', params: { key: 'PENDING' } }), { ok: true, state: 'pending' });
  assert.deepEqual(await req({ op: 'qr.poll', params: { key: 'SCANNED' } }), { ok: true, state: 'scanned' });
  assert.deepEqual(await req({ op: 'qr.poll', params: { key: 'EXPIRED' } }), { ok: true, state: 'expired' });
  assert.equal(calls.some((c) => c.url.startsWith(BILI_QR_POLL_URL + '?qrcode_key=')), true);
  assert.deepEqual(await req({ op: 'qr.poll', params: { key: 'HEADER' } }), { ok: true, state: 'success', cookie: 'SESSDATA=HDR-SESS; bili_jct=HDR-JCT; DedeUserID=7' });
  const redir = await req({ op: 'qr.poll', params: { key: 'REDIR' } });
  assert.deepEqual(redir, { ok: true, state: 'success', cookie: 'SESSDATA=SESS-SECRET; bili_jct=JCT-SECRET; DedeUserID=42' });
  assert.ok(!JSON.stringify(await req({ op: 'qr.poll', params: { key: 'EMPTY' } })).includes('SESS'));
  assert.deepEqual(await req({ op: 'qr.poll', params: { key: 'EMPTY' } }), { ok: false, why: 'no-cookie' });
  assert.deepEqual(await req({ op: 'qr.poll', params: { key: 'TIMEOUT' } }), { ok: false, why: 'network' });
  assert.deepEqual(await req({ op: 'qr.poll', params: { key: 'BAD' } }), { ok: false, why: 'api-error' });
  assert.deepEqual(await req({ op: 'qr.poll', params: { key: '' } }), { ok: false, why: 'bad-args' });
  assert.deepEqual(await req({ op: 'nope' }), { ok: false, why: 'unsupported' });
  const noFetch = createBiliRequest({ fetchImpl: null });
  assert.deepEqual(await noFetch({ op: 'qr.start' }), { ok: false, why: 'network' });
});

test('createDouyinRequest：默认可见浏览器启动/导航、cookie 判定与域名过滤、失败关闭、兜底 document.cookie', async () => {
  const log = [];
  let mode = 'ok';
  const makeFake = (opts) => {
    log.push({ type: 'factory', opts });
    let cookiesList = [];
    return {
      async start() { log.push({ type: 'start' }); return mode === 'start-fail' ? { ok: false, why: 'no-browser' } : { ok: true }; },
      async navigate(url) { log.push({ type: 'navigate', url }); return mode === 'nav-fail' ? { ok: false, why: 'navigate-failed' } : { ok: true }; },
      async cookies() { log.push({ type: 'cookies' }); if (mode === 'cookie-fail') return { ok: false, why: 'cookies-failed' }; return { ok: true, cookies: cookiesList }; },
      async evaluate(expr) { log.push({ type: 'evaluate', expr }); return { ok: true, value: 'sessionid=DOC-SECRET; other=1' }; },
      async close() { log.push({ type: 'close' }); },
      _set(list) { cookiesList = list; },
    };
  };
  let fake = null;
  const req = createDouyinRequest({ profileDir: 'C:/tmp/dy-profile', transportFactory: (o) => { fake = makeFake(o); return fake; } });
  assert.deepEqual(await req({ op: 'browser.check' }), { ok: true, loggedIn: false }, '未启动时未登录');
  assert.deepEqual(await req({ op: 'browser.start' }), { ok: true });
  assert.equal(log[0].opts.profileDir, 'C:/tmp/dy-profile'); assert.equal(log[0].opts.headless, false, '默认打开可见窗口');
  assert.deepEqual(log.slice(1, 3), [{ type: 'start' }, { type: 'navigate', url: DOUYIN_LOGIN_URL }]);
  assert.deepEqual(await req({ op: 'browser.check' }), { ok: true, loggedIn: false }, '没有登录 cookie');
  fake._set([{ name: 'sessionid', value: 'DY-SECRET', domain: '.douyin.com' }, { name: 'other', value: 'x', domain: '.douyin.com' }, { name: 'SESSDATA', value: 'bili', domain: '.bilibili.com' }]);
  const ok = await req({ op: 'browser.check' });
  assert.deepEqual(ok, { ok: true, loggedIn: true, cookie: 'sessionid=DY-SECRET' });
  assert.equal(log.some((x) => x.type === 'close'), false, '检测到登录不立刻关浏览器，避免用户还在登录时窗口一闪就没了');
  mode = 'cookie-fail';
  await req({ op: 'browser.start' });
  assert.ok(log.some((x) => x.type === 'close'), '再次打开登录浏览器时关闭上一个');
  assert.deepEqual(await req({ op: 'browser.check' }), { ok: false, why: 'cookies-failed' });
  mode = 'nav-fail';
  assert.deepEqual(await req({ op: 'browser.start' }), { ok: false, why: 'navigate-failed' });
  assert.ok(log.at(-1).type === 'close');
  mode = 'start-fail';
  assert.deepEqual(await req({ op: 'browser.start' }), { ok: false, why: 'no-browser' });
  const noProfile = createDouyinRequest({ profileDir: '', transportFactory: () => { throw new Error('should-not-call'); } });
  assert.deepEqual(await noProfile({ op: 'browser.start' }), { ok: false, why: 'no-profile-dir' });
  const noCookies = createDouyinRequest({ profileDir: 'C:/tmp/dy2', transportFactory: () => ({ async start() { return { ok: true }; }, async navigate() { return { ok: true }; }, async evaluate() { return { ok: true, value: 'sessionid=DOC-SECRET; x=1' }; }, async close() {} }) });
  await noCookies({ op: 'browser.start' });
  assert.deepEqual(await noCookies({ op: 'browser.check' }), { ok: true, loggedIn: true, cookie: 'sessionid=DOC-SECRET' });
  // manager 串起来：请求成功后 cookie 只经闭包/回调
  const got = [];
  const m = createLoginManager({ douyinRequest: async (r) => (r.op === 'browser.start' ? { ok: true } : { ok: true, loggedIn: true, cookie: 'sessionid=M-SECRET' }), onCookie: (ch, c) => got.push([ch, c]) });
  assert.deepEqual(await m.douyinOpen(), { ok: true, state: 'pending' });
  assert.deepEqual(await m.douyinStatus(), { ok: true, loggedIn: true });
  assert.deepEqual(got, [['douyin', 'sessionid=M-SECRET']]);
  assert.ok(!JSON.stringify(m.status()).includes('M-SECRET'));
});

test('插件挂载：默认接上 B 站扫码与抖音浏览器传输，成功 cookie 加密保存，重启后显示已登录且不联网', async (t) => {
  const root = tmp(t);
  let opened = null, cookieList = [];
  const factory = (opts) => { opened = opts; return {
    async start() { return { ok: true }; }, async navigate() { return { ok: true }; },
    async cookies() { return { ok: true, cookies: cookieList }; }, async evaluate() { return { ok: true, value: '' }; }, async close() {},
  }; };
  const biliCalls = [];
  const fetchImpl = async (url) => {
    biliCalls.push(String(url));
    if (String(url) === BILI_QR_GENERATE_URL) return resOf({ code: 0, data: { qrcode_key: 'QR-KEY', url: 'https://passport.bilibili.com/h5-app/passport/login/scan?qrcode_key=QR-KEY' } });
    return resOf({ code: 0, data: { code: 0, url: 'https://passport.biligame.com/crossDomain?DedeUserID=42&SESSDATA=SESS-SECRET&bili_jct=JCT-SECRET' } });
  };
  const mount = (extra) => {
    const routes = [];
    apply({ webServer: { register(r) { routes.push(r); return () => {}; } }, effect(fn) { fn(); }, get: () => null }, { settingsRoot: root, ...extra });
    return Object.fromEntries(routes.map((r) => [r.path, r]));
  };
  const call = async (rt, method, body) => {
    const res = { statusCode: null, headers: {}, body: undefined, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(c) { if (c !== undefined) this.body = String(c); } };
    await rt.handler({ method, url: rt.path, body }, res, { authenticated: true, viewer: 'owner', instanceId: 'o1' });
    return { s: res.statusCode, t: res.body || '', j: res.body ? JSON.parse(res.body) : null };
  };
  const h1 = mount({ fetchImpl, douyinTransportFactory: factory });
  const st0 = await call(h1['/perch/api/login/status'], 'GET');
  assert.deepEqual(st0.j, { ok: true, bilibili: { state: 'idle', loggedIn: false }, douyin: { loggedIn: false } });
  const begin = await call(h1['/perch/api/login/bilibili/begin'], 'POST');
  assert.equal(begin.s, 200); assert.deepEqual([begin.j.ok, begin.j.state, begin.j.key], [true, 'pending', 'QR-KEY']);
  assert.equal(biliCalls[0], BILI_QR_GENERATE_URL);
  const st1 = await call(h1['/perch/api/login/status'], 'GET');
  assert.deepEqual(st1.j, { ok: true, bilibili: { state: 'success', loggedIn: true }, douyin: { loggedIn: false } });
  assert.ok(biliCalls[1].startsWith(BILI_QR_POLL_URL + '?qrcode_key=QR-KEY'));
  assert.ok(!/SESS|JCT|cookie/i.test(st1.t), '响应不含凭据');
  assert.ok(fs.existsSync(path.join(root, 'keys', 'secret.key')));
  const disk1 = fs.readFileSync(path.join(root, 'secrets.json'), 'utf8');
  assert.ok(!disk1.includes('SESS-SECRET') && !disk1.includes('JCT-SECRET'), '落盘无明文');
  const open = await call(h1['/perch/api/login/douyin/open'], 'POST');
  assert.equal(open.s, 200); assert.deepEqual(open.j, { ok: true, state: 'pending' });
  assert.equal(opened.profileDir, path.join(root, 'douyin-profile'));
  assert.equal(opened.headless, false, '登录打开可见浏览器窗口');
  const loginPage = await call(h1['/perch/api/login/status'], 'GET');
  assert.equal(loginPage.j.douyin.loggedIn, false);
  cookieList = [{ name: 'sessionid', value: 'DY-SECRET', domain: '.douyin.com', expires: Math.floor(Date.now() / 1000) + 3600 }];
  const st2 = await call(h1['/perch/api/login/status'], 'GET');
  assert.equal(st2.j.douyin.loggedIn, true);
  assert.ok(!/DY-SECRET|SESS|JCT|cookie|sessionid/i.test(st2.t), '响应不含凭据');
  const disk2 = fs.readFileSync(path.join(root, 'secrets.json'), 'utf8');
  assert.ok(!disk2.includes('DY-SECRET'), '落盘无明文');
  let external = 0;
  const h2 = mount({
    fetchImpl: async () => { external += 1; throw new Error('should-not-fetch'); },
    douyinTransportFactory: () => { external += 1; throw new Error('should-not-open'); },
  });
  const restored = await call(h2['/perch/api/login/status'], 'GET');
  assert.deepEqual(restored.j, { ok: true, bilibili: { state: 'idle', loggedIn: true }, douyin: { loggedIn: true } });
  assert.equal(external, 0);
});
