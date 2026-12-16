import test from 'node:test';
import assert from 'node:assert/strict';
import { BILI_ACTIONS, DOUYIN_ACTIONS, COLLECT_MAX_ITEMS, RISK_RETCODES, WBI_MIXIN_KEY_ENC_TAB, mixinKey, wbiSign, redactUrl, createCollector, createBiliLogin, createDouyinLogin } from '../../src/sourcecollect.js';
const NOW = 1700000000, RAW = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ!@', K = { imgKey: RAW.slice(0, 32), subKey: RAW.slice(32) };
const MIX = 'KLi2R8nwfOavW3JzrH5Nx9GjtseDcCFd';
const seq = (list) => { const calls = []; return { calls, request: async (req) => { calls.push(req); const r = list.shift(); if (r instanceof Error) throw r; return r; } }; };
const biliData = (calls) => { const b = { keys: () => K, data: null, request: async (req) => { calls.push(req); return { ok: true, data: b.data }; } }; return b; };
const dyData = (calls) => { const d = { data: null, request: async (req) => { calls.push(req); return { ok: true, data: d.data }; } }; return d; };
const hasNo = (obj, ...words) => { const s = JSON.stringify(obj); for (const w of words) assert.ok(!s.includes(w), 'leak ' + w); };

test('冻结常量与 WBI 重排表', () => {
  assert.deepEqual([...BILI_ACTIONS], ['home', 'rank', 'search', 'video', 'comments']);
  assert.deepEqual([...DOUYIN_ACTIONS], ['home', 'search', 'video', 'comments', 'hot']);
  assert.equal(COLLECT_MAX_ITEMS, 10);
  assert.deepEqual([...RISK_RETCODES], [-352, -412, 412]);
  assert.equal(WBI_MIXIN_KEY_ENC_TAB.length, 64);
  assert.deepEqual([...WBI_MIXIN_KEY_ENC_TAB].sort((a, b) => a - b), [...Array(64).keys()]);
  for (const x of [BILI_ACTIONS, DOUYIN_ACTIONS, RISK_RETCODES, WBI_MIXIN_KEY_ENC_TAB]) assert.ok(Object.isFrozen(x));
});
test('mixinKey 重排取前 32 与 wbiSign 固定值/不改入参/坏输入', () => {
  assert.equal(mixinKey(K.imgKey, K.subKey), MIX);
  assert.equal(mixinKey('a'.repeat(32), 'b'.repeat(32)), 'bbaabaababaababbababbabaaaababba');
  const params = { keyword: 'bili 测试', page: 1, page_size: 5 }, copy = { ...params };
  const sig = wbiSign(params, K, NOW);
  assert.deepEqual(sig, { wts: 1700000000, w_rid: '93bb1bfb70a0c8b2d44743b6f5b11ce2', query: 'keyword=bili%20%E6%B5%8B%E8%AF%95&page=1&page_size=5&wts=1700000000' });
  assert.deepEqual(params, copy);
  assert.equal(sig.w_rid.length, 32); assert.match(sig.w_rid, /^[0-9a-f]{32}$/);
  assert.deepEqual(wbiSign({ b: 2, a: 1, c: undefined, d: null }, K, NOW), wbiSign({ a: 1, b: 2 }, K, NOW));
  assert.equal(wbiSign({ a: 1 }, K, 1700000000.9).wts, 1700000000);
  for (const bad of [[null, K, NOW], [{}, null, NOW], [{}, { imgKey: 'a', subKey: '' }, NOW], [{}, K, NaN], [[], K, NOW], [{ a: 1 }, K, '1']]) assert.equal(wbiSign(...bad), null);
  for (const bad of [[1, 'a'], ['', 'a'], ['a', ''], [null, null], ['a', 2]]) assert.equal(mixinKey(...bad), '');
});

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
test('B站五 op：请求参数、WBI 签名、归一字段', async () => {
  const calls = [], b = biliData(calls), c = createCollector({ bilibili: b, douyin: null, now: () => NOW });
  const vi = { bvid: 'BV1', title: '标题', owner: { name: 'UP' }, duration: 123, desc: '描述', pic: 'http://i/1.jpg' };
  const want = { id: 'BV1', source: 'bilibili', url: 'https://www.bilibili.com/video/BV1', title: '标题', author: 'UP', durationSec: 123, desc: '描述', cover: 'http://i/1.jpg' };
  b.data = { list: [vi] };
  assert.deepEqual(await c.look({ source: 'bilibili', what: 'home', limit: 3 }), { ok: true, items: [want] });
  assert.deepEqual(calls.at(-1), { op: 'home', params: { page_size: 3 } });
  b.data = { list: [vi, vi, vi] };
  assert.equal((await c.look({ source: 'bilibili', what: 'rank', limit: 2 })).items.length, 2);
  assert.equal(calls.at(-1).op, 'rank'); assert.deepEqual(Object.keys(calls.at(-1).params).sort(), ['page_size', 'w_rid', 'wts']);
  assert.equal(calls.at(-1).params.page_size, 2); assert.equal(calls.at(-1).params.wts, NOW); assert.equal(calls.at(-1).params.w_rid, wbiSign({ page_size: 2 }, K, NOW).w_rid);
  b.data = { list: [vi] };
  assert.equal((await c.look({ source: 'bilibili', what: 'search', query: '猫', limit: 5 })).ok, true);
  assert.equal(calls.at(-1).op, 'search'); assert.deepEqual(calls.at(-1).params, { keyword: '猫', page: 1, page_size: 5, wts: NOW, w_rid: wbiSign({ keyword: '猫', page: 1, page_size: 5 }, K, NOW).w_rid });
  b.data = { ...vi, title: 'V' };
  assert.deepEqual((await c.look({ source: 'bilibili', what: 'video', id: 'BV9' })).items.map((x) => x.id).length, 1);
  assert.equal(calls.at(-1).op, 'video'); assert.deepEqual(calls.at(-1).params, { bvid: 'BV9' }); assert.ok(!('wts' in calls.at(-1).params));
  b.data = { replies: [{ rpid: 123, content: { message: '留言' }, member: { uname: '甲' } }] };
  assert.deepEqual(await c.look({ source: 'bilibili', what: 'comments', id: 'BV9', limit: 4 }), { ok: true, items: [{ id: '123', source: 'bilibili', url: null, title: '留言', author: '甲', durationSec: null, desc: '', cover: null }] });
  assert.deepEqual(calls.at(-1).params, { bvid: 'BV9', page: 1, page_size: 4, wts: NOW, w_rid: wbiSign({ bvid: 'BV9', page: 1, page_size: 4 }, K, NOW).w_rid });
  const acalls = [], ac = createCollector({ bilibili: { keys: async () => K, request: async (req) => { acalls.push(req); return { ok: true, data: { list: [] } }; } }, now: () => NOW });
  assert.equal((await ac.look({ source: 'bilibili', what: 'search', query: 'q' })).ok, true);
  assert.equal(acalls[0].params.wts, NOW); assert.equal(acalls[0].params.w_rid, wbiSign({ keyword: 'q', page: 1, page_size: 10 }, K, NOW).w_rid);
  const badAsync = createCollector({ bilibili: { keys: async () => { throw new Error('k'); }, request: async () => ({ ok: true, data: { list: [] } }) }, now: () => NOW });
  assert.equal((await badAsync.look({ source: 'bilibili', what: 'search', query: 'q' })).ok, true);
});

test('B站 归一：limit 默认 10、title/desc 截 200、坏条目跳过', async () => {
  const calls = [], b = biliData(calls), c = createCollector({ bilibili: b, now: () => NOW });
  const mk = (i) => ({ bvid: 'BV' + i, title: 'T', owner: { name: 'U' }, duration: i, desc: 'D', pic: 'p' });
  b.data = { list: Array.from({ length: 12 }, (_, i) => mk(i)) };
  assert.equal((await c.look({ source: 'bilibili', what: 'home' })).items.length, 10);
  assert.equal(calls.at(-1).params.page_size, 10);
  b.data = { list: [null, 7, { bvid: '' }, { bvid: 'BVX', title: '长'.repeat(250), desc: '描'.repeat(250), owner: null, duration: 'x', pic: '' }] };
  const r = await c.look({ source: 'bilibili', what: 'rank', limit: 10 });
  assert.equal(r.ok, true); assert.equal(r.items.length, 1);
  assert.deepEqual(r.items[0], { id: 'BVX', source: 'bilibili', url: 'https://www.bilibili.com/video/BVX', title: '长'.repeat(200), author: '', durationSec: null, desc: '描'.repeat(200), cover: null });
  b.data = { list: [] }; assert.deepEqual(await c.look({ source: 'bilibili', what: 'home' }), { ok: true, items: [] });
  b.data = { list: [null, 7] }; assert.deepEqual(await c.look({ source: 'bilibili', what: 'home' }), { ok: true, items: [] });
});

test('抖音五 op：请求参数、归一字段、duration 毫秒转秒、share_url、截断', async () => {
  const calls = [], d = dyData(calls), c = createCollector({ bilibili: null, douyin: d, now: () => NOW });
  const it = { aweme_id: 'dy1', desc: '文案', author: { nickname: '作者' }, duration: 12500, cover: 'c', share_url: '' };
  const want = { id: 'dy1', source: 'douyin', url: 'https://www.douyin.com/video/dy1', title: '文案', author: '作者', durationSec: 12.5, desc: '文案', cover: 'c' };
  d.data = { list: [it] };
  assert.deepEqual(await c.look({ source: 'douyin', what: 'home', limit: 3 }), { ok: true, items: [want] });
  assert.deepEqual(calls.at(-1), { op: 'home', params: { count: 3 } });
  d.data = { list: [{ ...it, share_url: 'https://www.douyin.com/share/x' }] };
  assert.equal((await c.look({ source: 'douyin', what: 'search', query: '猫', limit: 2 })).items[0].url, 'https://www.douyin.com/share/x');
  assert.deepEqual(calls.at(-1), { op: 'search', params: { keyword: '猫', count: 2 } });
  d.data = { item: { ...it, aweme_id: 'dy2', duration: 0 } };
  let r = await c.look({ source: 'douyin', what: 'video', id: 'dy2' });
  assert.equal(r.ok, true); assert.equal(r.items[0].durationSec, 0); assert.deepEqual(calls.at(-1), { op: 'video', params: { aweme_id: 'dy2' } });
  d.data = { item: [{ ...it }] }; assert.equal((await c.look({ source: 'douyin', what: 'video', id: 'dy1' })).items[0].id, 'dy1');
  d.data = { comments: [{ cid: 99, text: '评'.repeat(250), user: { nickname: '乙' }, digg_count: 5 }] };
  assert.deepEqual(await c.look({ source: 'douyin', what: 'comments', id: 'dy1', limit: 4 }), { ok: true, items: [{ id: '99', source: 'douyin', url: null, title: '评'.repeat(200), author: '乙', durationSec: null, desc: '', cover: null }] });
  assert.deepEqual(calls.at(-1), { op: 'comments', params: { aweme_id: 'dy1', count: 4 } });
  d.data = { list: [it] };
  assert.equal((await c.look({ source: 'douyin', what: 'hot' })).ok, true);
  assert.deepEqual(calls.at(-1), { op: 'hot', params: {} });
  d.data = { list: Array.from({ length: 12 }, (_, i) => ({ ...it, aweme_id: 'd' + i })) };
  assert.equal((await c.look({ source: 'douyin', what: 'home' })).items.length, 10);
  d.data = { list: [{ ...it, aweme_id: 'dy3' }] }; assert.equal((await c.look({ source: 'douyin', what: 'video', id: 'dy3' })).items[0].id, 'dy3');
  d.data = { item: null, list: { ...it, aweme_id: 'dy4' } }; assert.equal((await c.look({ source: 'douyin', what: 'video', id: 'dy4' })).items[0].id, 'dy4');
});

test('风控识别：why risk 与 data.code/retcode', async () => {
  const mk = (resp, source = 'bilibili') => createCollector({ bilibili: { request: async () => resp }, douyin: { request: async () => resp }, now: () => NOW }).look({ source, what: 'home' });
  assert.deepEqual(await mk({ ok: false, why: 'risk' }), { ok: false, why: 'risk' });
  assert.deepEqual(await mk({ ok: false, why: 'risk' }, 'douyin'), { ok: false, why: 'risk' });
  for (const code of [-352, -412, 412]) for (const key of ['code', 'retcode']) {
    assert.deepEqual(await mk({ ok: true, data: { [key]: code, list: [] } }), { ok: false, why: 'risk' });
    assert.deepEqual(await mk({ ok: true, data: { [key]: code, list: [] } }, 'douyin'), { ok: false, why: 'risk' });
  }
  assert.equal((await mk({ ok: true, data: { code: 0, list: [] } })).ok, true);
});

test('失败与畸形：failed 不抛', async () => {
  const mk = (resp, extra = {}) => createCollector({ bilibili: { request: typeof resp === 'function' ? resp : async () => resp, ...extra }, douyin: { request: typeof resp === 'function' ? resp : async () => resp }, now: () => NOW }).look({ source: 'bilibili', what: 'home' });
  for (const resp of [{ ok: false, why: 'other' }, { ok: false }, { ok: true }, { ok: true, data: {} }, { ok: true, data: { list: 'x' } }, null, 7, 'x']) assert.deepEqual(await mk(resp), { ok: false, why: 'failed' });
  assert.deepEqual(await mk(async () => { throw new Error('boom'); }), { ok: false, why: 'failed' });
  assert.deepEqual(await mk(() => { throw new Error('boom'); }), { ok: false, why: 'failed' });
  assert.deepEqual(await createCollector({ bilibili: {}, now: () => NOW }).look({ source: 'bilibili', what: 'home' }), { ok: false, why: 'failed' });
  const mkOp = (data, x) => createCollector({ bilibili: { request: async () => ({ ok: true, data }) }, douyin: { request: async () => ({ ok: true, data }) }, now: () => NOW }).look(x);
  for (const [data, x] of [[{}, { source: 'bilibili', what: 'video', id: 'BV1' }], [{}, { source: 'bilibili', what: 'comments', id: 'BV1' }], [{ replies: 'x' }, { source: 'bilibili', what: 'comments', id: 'BV1' }], [{}, { source: 'douyin', what: 'video', id: '1' }], [{}, { source: 'douyin', what: 'comments', id: '1' }]]) assert.deepEqual(await mkOp(data, x), { ok: false, why: 'failed' });
  const okUnsigned = createCollector({ bilibili: { keys: () => { throw new Error('k'); }, request: async (req) => ({ ok: true, data: { list: [] } }) }, now: () => { throw new Error('n'); } });
  assert.deepEqual(await okUnsigned.look({ source: 'bilibili', what: 'search', query: 'x' }), { ok: true, items: [] });
});

test('bad-args 与不改入参', async () => {
  const calls = [], b = biliData(calls), d = dyData(calls), c = createCollector({ bilibili: b, douyin: d, now: () => NOW });
  const bad = [null, undefined, 7, [], 'x', { source: 'bilibili', what: 'hot' }, { source: 'douyin', what: 'rank' }, { source: 'other', what: 'home' },
    { source: 'bilibili', what: 'search' }, { source: 'bilibili', what: 'search', query: '  ' }, { source: 'bilibili', what: 'video' }, { source: 'douyin', what: 'video', id: '' },
    { source: 'bilibili', what: 'comments', id: 3 }, { source: 'bilibili', what: 'home', limit: 0 }, { source: 'bilibili', what: 'home', limit: 11 },
    { source: 'bilibili', what: 'home', limit: 1.5 }, { source: 'bilibili', what: 'home', limit: '3' }, { source: 'bilibili', what: 'comments', id: '  ' }];
  for (const a of bad) assert.deepEqual(await c.look(a), { ok: false, why: 'bad-args' });
  assert.equal(calls.length, 0);
  b.data = { list: [] }; d.data = { list: [] };
  const args = Object.freeze({ source: 'bilibili', what: 'search', query: '猫', limit: 2 });
  assert.equal((await c.look(args)).ok, true);
  assert.equal(calls.at(-1).op, 'search'); assert.equal(calls.at(-1).params.keyword, '猫'); assert.equal(calls.at(-1).params.page_size, 2);
  assert.equal((await c.look(Object.freeze({ source: 'douyin', what: 'hot' }))).ok, true); assert.deepEqual(calls.at(-1), { op: 'hot', params: {} });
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
