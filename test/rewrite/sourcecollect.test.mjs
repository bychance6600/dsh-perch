// 来源登录与脱敏（sourcecollect）现役面：redactUrl、B站扫码登录状态机、抖音浏览器登录状态机。
// 旧只读采集器 createCollector 与 WBI 签名/归一链零现役消费者（看世界走宿主工具 + toolruntime + hostsee），
// 已随其专属用例（冻结采集常量、mixinKey/wbiSign、B站/抖音五 op、风控、失败畸形、bad-args）一并删除。
import test from 'node:test';
import assert from 'node:assert/strict';
import { redactUrl, createBiliLogin, createDouyinLogin } from '../../src/sourcecollect.js';
const seq = (list) => { const calls = []; return { calls, request: async (req) => { calls.push(req); const r = list.shift(); if (r instanceof Error) throw r; return r; } }; };
const hasNo = (obj, ...words) => { const s = JSON.stringify(obj); for (const w of words) assert.ok(!s.includes(w), 'leak ' + w); };

test('redactUrl 脱敏凭据参数 + B站 start 返回脱敏 url', async () => {
  assert.equal(redactUrl('https://qr.example/login?token=SECRET_TOKEN'), 'https://qr.example/login?token=***');
  assert.equal(redactUrl('https://x.example/a?x=1&access_token=ABC&secret=2&a_b=3'), 'https://x.example/a?x=1&access_token=***&secret=***&a_b=3');
  assert.equal(redactUrl('https://qr.example/cb#access_token=HASH_SECRET&state=ok'), 'https://qr.example/cb#access_token=***&state=ok');
  for (const bad of [null, 7, '', 'not a url', undefined]) assert.equal(redactUrl(bad), null);
  const L = createBiliLogin({ request: async () => ({ ok: true, key: 'k', url: 'https://qr.example/login?token=SECRET_TOKEN' }) });
  const r = await L.start();
  assert.ok(!JSON.stringify(r).includes('SECRET_TOKEN')); assert.ok(JSON.stringify(r).includes('token=***'));
  assert.ok(!JSON.stringify(L.status()).includes('SECRET_TOKEN')); assert.equal(r.url, 'https://qr.example/login?token=***');
});

test('B站登录：pending→scanned→success，cookie 仅 cookie() 可见，reset 清空', async () => {
  const q = seq([{ ok: true, key: 'k1', url: 'https://qr.example/k1' }, { ok: true, state: 'pending' }, { ok: true, state: 'scanned' }, { ok: true, state: 'success', cookie: 'SESSDATA=secret-cookie' }]);
  const L = createBiliLogin({ request: q.request, now: () => 0 });
  assert.deepEqual(await L.start(), { ok: true, key: 'k1', url: 'https://qr.example/k1', state: 'pending' });
  assert.deepEqual(L.status(), { state: 'pending', loggedIn: false }); assert.equal(L.cookie(), null); hasNo(L.status(), 'cookie', 'secret', 'url');
  assert.deepEqual(await L.poll('k1'), { ok: true, state: 'pending' }); assert.equal(L.status().state, 'pending');
  assert.deepEqual(await L.poll('k1'), { ok: true, state: 'scanned' }); assert.equal(L.status().state, 'scanned'); assert.equal(L.cookie(), null);
  const p = await L.poll('k1');
  assert.deepEqual(p, { ok: true, state: 'success' }); hasNo(p, 'cookie', 'secret', 'SESSDATA');
  assert.deepEqual(L.status(), { state: 'success', loggedIn: true }); hasNo(L.status(), 'cookie', 'secret', 'SESSDATA', 'qr.example');
  assert.equal(L.cookie(), 'SESSDATA=secret-cookie');
  assert.deepEqual(q.calls[1], { op: 'qr.poll', params: { key: 'k1' } });
  L.reset(); assert.deepEqual(L.status(), { state: 'idle', loggedIn: false }); assert.equal(L.cookie(), null);
});

test('B站登录：expired 可重开，失败/抛不抛，success 缺 cookie 记 failed', async () => {
  const q = seq([{ ok: true, key: 'a', url: 'https://qr.example/a' }, { ok: true, state: 'expired' }, { ok: true, key: 'b', url: 'https://qr.example/b' }, { ok: true, state: 'success', cookie: 'C2' }]);
  const L = createBiliLogin({ request: q.request });
  await L.start(); assert.deepEqual(await L.poll(), { ok: true, state: 'expired' });
  assert.deepEqual(L.status(), { state: 'expired', loggedIn: false }); assert.equal(L.cookie(), null);
  assert.equal((await L.start()).state, 'pending');
  assert.deepEqual(await L.poll('b'), { ok: true, state: 'success' }); assert.equal(L.cookie(), 'C2');
  const q2 = seq([{ ok: true, key: 'x', url: 'https://qr.example/x' }, { ok: true, state: 'success', cookie: 'C1' }, { ok: true, state: 'expired' }, { ok: true, key: 'y', url: 'https://qr.example/y' }, { ok: false }]);
  const L2 = createBiliLogin({ request: q2.request });
  await L2.start(); await L2.poll('x'); assert.equal(L2.cookie(), 'C1'); assert.equal(L2.status().loggedIn, true);
  assert.deepEqual(await L2.poll('x'), { ok: true, state: 'expired' }); assert.equal(L2.cookie(), null); assert.equal(L2.status().loggedIn, false);
  await L2.start(); assert.equal(L2.cookie(), null); assert.equal((await L2.poll('y')).state, 'failed'); assert.equal(L2.cookie(), null); assert.equal(L2.status().loggedIn, false);
  const q3 = seq([{ ok: true, key: 'x', url: 'https://qr.example/x' }, { ok: true, state: 'success', cookie: 'C3' }, { ok: false }]);
  const L3 = createBiliLogin({ request: q3.request }); await L3.start(); await L3.poll('x'); assert.equal(L3.cookie(), 'C3');
  assert.equal((await L3.start()).ok, false); assert.equal(L3.cookie(), null); assert.equal(L3.status().loggedIn, false);
  for (const bad of [{ request: async () => { throw new Error('boom'); } }, { request: async () => ({ ok: false }) }, { request: async () => ({ ok: true, key: 'k' }) }, { request: () => 'bad' }, {}, null]) {
    const X = createBiliLogin(bad);
    const s = await X.start(); assert.equal(s.ok, false); assert.equal(s.state, 'failed'); assert.equal(X.status().loggedIn, false); assert.equal(X.cookie(), null);
    const p = await X.poll('k'); assert.equal(p.ok, false); assert.equal(p.state, 'failed');
  }
  const noCookie = createBiliLogin({ request: async (req) => (req.op === 'qr.poll' ? { ok: true, state: 'success' } : { ok: true, key: 'k', url: 'https://qr.example/k' }) });
  await noCookie.start(); assert.deepEqual(await noCookie.poll('k'), { ok: false, state: 'failed' });
  assert.equal(noCookie.status().loggedIn, false); assert.equal(noCookie.cookie(), null);
  assert.deepEqual(await createBiliLogin({ request: async () => ({ ok: true, state: 'other' }) }).poll('k'), { ok: false, state: 'failed' });
});

test('抖音登录：browser.start/check，cookie 仅 cookie()，status 只有 loggedIn，失败/reset', async () => {
  const q = seq([{ ok: true, url: 'https://login.example/x?secret=SECRET' }, { ok: true, loggedIn: false }, { ok: true, loggedIn: true, cookie: 'sessionid=abc' }, { ok: true, loggedIn: false }]);
  const L = createDouyinLogin({ request: q.request });
  const s = await L.start(); assert.equal(s.ok, true); assert.equal(s.state, 'pending'); hasNo(s, 'url', 'SECRET', 'cookie');
  assert.deepEqual(L.status(), { loggedIn: false }); assert.equal(L.cookie(), null);
  let ck = await L.check(); assert.equal(ck.ok, true); assert.equal(ck.loggedIn, false); assert.deepEqual(L.status(), { loggedIn: false }); assert.equal(L.cookie(), null);
  ck = await L.check(); assert.equal(ck.ok, true); assert.equal(ck.loggedIn, true); hasNo(ck, 'cookie', 'abc', 'sessionid', 'url');
  assert.deepEqual(L.status(), { loggedIn: true }); hasNo(L.status(), 'cookie', 'abc', 'sessionid', 'url', 'secret');
  assert.equal(L.cookie(), 'sessionid=abc');
  ck = await L.check(); assert.equal(ck.loggedIn, false); assert.equal(L.cookie(), null); assert.deepEqual(L.status(), { loggedIn: false });
  assert.deepEqual(q.calls.map((x) => x.op), ['browser.start', 'browser.check', 'browser.check', 'browser.check']);
  L.reset(); assert.deepEqual(L.status(), { loggedIn: false }); assert.equal(L.cookie(), null);
  for (const bad of [{ request: async () => { throw new Error('boom'); } }, { request: async () => ({ ok: false }) }, { request: () => 7 }, {}, null]) {
    const X = createDouyinLogin(bad);
    assert.deepEqual(await X.start(), { ok: false, state: 'failed' });
    const c = await X.check(); assert.equal(c.ok, false); assert.equal(c.loggedIn, false); assert.deepEqual(X.status(), { loggedIn: false });
  }
  const noCookie = createDouyinLogin({ request: async () => ({ ok: true, loggedIn: true }) });
  assert.equal((await noCookie.check()).ok, false); assert.equal(noCookie.status().loggedIn, false); assert.equal(noCookie.cookie(), null);
});
