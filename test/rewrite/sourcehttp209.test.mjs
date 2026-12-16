import test from 'node:test';
import assert from 'node:assert/strict';
import { BILI_ENDPOINTS, DOUYIN_ENDPOINTS, BILI_HEADERS, DOUYIN_HEADERS, RISK_HTTP, DOUYIN_RISK_STATUS, createBilibiliTransport, createDouyinTransport } from '../../src/sourcehttp.js';
import { createCollector } from '../../src/sourcecollect.js';

const NOW = 1700000000, SECRET = 'SESSDATA=secret-cookie-209';
const resOk = (body) => ({ ok: true, status: 200, json: async () => body });
const mkFetch = (fn) => { const calls = []; return { calls, fetch: async (url, opts) => { calls.push({ url, opts }); const r = await (typeof fn === 'function' ? fn(url, opts) : fn); if (r instanceof Error) throw r; return r; } }; };
const noLeak = (o, ...ws) => { const s = JSON.stringify(o); for (const w of ws) assert.ok(!s.includes(w), 'leak ' + w); };
const qOf = (url) => Object.fromEntries(new URL(url).searchParams);
const vi = { bvid: 'BV1', title: '标题', owner: { name: 'UP' }, duration: 123, desc: '描述', pic: 'http://i/1.jpg' };
const dyIt = { aweme_id: 'dy1', desc: '文案', author: { nickname: '作者' }, duration: 12500, cover: 'c', share_url: '' };

test('冻结常量与端点映射', () => {
  assert.deepEqual(Object.keys(BILI_ENDPOINTS).sort(), ['comments', 'home', 'rank', 'search', 'video']);
  assert.deepEqual(Object.keys(DOUYIN_ENDPOINTS).sort(), ['comments', 'home', 'hot', 'search', 'video']);
  for (const x of [BILI_ENDPOINTS, DOUYIN_ENDPOINTS, BILI_HEADERS, DOUYIN_HEADERS, RISK_HTTP, DOUYIN_RISK_STATUS]) assert.ok(Object.isFrozen(x));
  assert.deepEqual([...RISK_HTTP], [403, 429]);
  assert.ok(BILI_ENDPOINTS.home.startsWith('https://api.bilibili.com/'));
  assert.ok(DOUYIN_ENDPOINTS.home.startsWith('https://www.douyin.com/aweme/v1/web/'));
  assert.ok(BILI_HEADERS.Referer.includes('bilibili.com') && BILI_HEADERS['User-Agent']);
  assert.ok(DOUYIN_HEADERS.Referer.includes('douyin.com'));
});

test('B站：缺 fetchImpl → not-configured；各 op URL/编码/headers/cookie 只 header', async () => {
  assert.deepEqual(await createBilibiliTransport({}).request({ op: 'home', params: { page_size: 3 } }), { ok: false, why: 'not-configured' });
  const f = mkFetch(resOk({ code: 0, data: { list: [vi] } }));
  const t = createBilibiliTransport({ fetchImpl: f.fetch, cookie: SECRET });
  const r = await t.request({ op: 'home', params: { page_size: 3 } });
  assert.equal(r.ok, true); assert.deepEqual(r.data, { list: [vi] });
  assert.equal(f.calls[0].opts.headers.Cookie, SECRET); assert.ok(f.calls[0].opts.headers['User-Agent']); assert.ok(f.calls[0].opts.headers.Referer);
  assert.ok(!f.calls[0].url.includes(SECRET)); noLeak(r, SECRET, 'secret-cookie');
  await t.request({ op: 'rank', params: { page_size: 2, wts: NOW, w_rid: 'abc' } });
  assert.ok(f.calls[1].url.startsWith(BILI_ENDPOINTS.rank + '?'));
  assert.deepEqual(qOf(f.calls[1].url), { page_size: '2', wts: String(NOW), w_rid: 'abc' });
  await t.request({ op: 'search', params: { keyword: '猫 & 狗/1', page: 1, page_size: 5, wts: NOW, w_rid: 'ff' } });
  const su = f.calls[2].url;
  assert.ok(su.includes('keyword=' + encodeURIComponent('猫 & 狗/1'))); assert.ok(!su.includes('猫 & 狗/1'));
  assert.deepEqual(qOf(su), { search_type: 'video', keyword: '猫 & 狗/1', page: '1', page_size: '5', wts: String(NOW), w_rid: 'ff' });
  await t.request({ op: 'video', params: { bvid: 'BV9' } });
  assert.ok(f.calls[3].url.startsWith(BILI_ENDPOINTS.video + '?'));
  assert.deepEqual(qOf(f.calls[3].url), { bvid: 'BV9' });
  await t.request({ op: 'comments', params: { bvid: 'BV9', page: 1, page_size: 4, wts: NOW, w_rid: 'beef' } });
  assert.ok(f.calls[4].url.startsWith(BILI_ENDPOINTS.comments + '?'));
  assert.deepEqual(qOf(f.calls[4].url), { type: '1', oid: 'BV9', pn: '1', ps: '4', wts: String(NOW), w_rid: 'beef' });
  assert.equal(f.calls[4].opts.headers.Cookie, SECRET);
});

test('B站：无 cookie 不发 Cookie；响应归一各形状', async () => {
  const f = mkFetch(resOk({ code: 0, data: { result: [vi] } }));
  const t = createBilibiliTransport({ fetchImpl: f.fetch });
  assert.deepEqual(await t.request({ op: 'search', params: { keyword: 'q', page: 1, page_size: 2 } }), { ok: true, data: { list: [vi] } });
  assert.ok(!('Cookie' in f.calls[0].opts.headers));
  const f2 = mkFetch((url) => {
    if (url.includes('ranking/v2')) return resOk({ code: 0, data: { data: { list: [vi] } } });
    if (url.includes('/x/web-interface/view')) return resOk({ code: 0, data: vi });
    return resOk({ code: 0, data: { replies: [{ rpid: 5, content: { message: 'm' }, member: { uname: 'u' } }] } });
  });
  const t2 = createBilibiliTransport({ fetchImpl: f2.fetch });
  assert.deepEqual(await t2.request({ op: 'rank', params: { page_size: 1 } }), { ok: true, data: { list: [vi] } });
  assert.deepEqual(await t2.request({ op: 'video', params: { bvid: 'BV1' } }), { ok: true, data: vi });
  const cr = await t2.request({ op: 'comments', params: { bvid: 'BV1' } });
  assert.equal(cr.ok, true); assert.equal(cr.data.replies[0].rpid, 5);
});

test('B站：风控码/HTTP 403/429 → risk；500/坏 JSON/抛/非 0 code/缺形状 → failed；永不抛', async () => {
  const mk = (fn) => createBilibiliTransport({ fetchImpl: mkFetch(fn).fetch });
  for (const [k, code] of [['code', -352], ['code', -412], ['code', 412], ['retcode', -352], ['retcode', -412], ['retcode', 412]]) {
    assert.deepEqual(await mk(resOk({ [k]: code, data: { list: [vi] } })).request({ op: 'home', params: { page_size: 1 } }), { ok: false, why: 'risk' });
  }
  for (const st of [403, 429]) assert.deepEqual(await mk({ ok: false, status: st, json: async () => ({}) }).request({ op: 'home', params: {} }), { ok: false, why: 'risk' });
  assert.deepEqual(await mk({ ok: false, status: 500, json: async () => ({}) }).request({ op: 'home', params: {} }), { ok: false, why: 'failed' });
  assert.deepEqual(await mk({ ok: true, status: 200, json: async () => { throw new Error('bad json'); } }).request({ op: 'home', params: {} }), { ok: false, why: 'failed' });
  assert.deepEqual(await mk(new Error('net down')).request({ op: 'home', params: {} }), { ok: false, why: 'failed' });
  assert.deepEqual(await mk(resOk({ code: -400, message: 'err' })).request({ op: 'home', params: {} }), { ok: false, why: 'failed' });
  assert.deepEqual(await mk(resOk({ code: 0 })).request({ op: 'home', params: {} }), { ok: false, why: 'failed' });
  assert.deepEqual(await mk(resOk({ code: 0, data: { replies: 'x' } })).request({ op: 'comments', params: { bvid: 'BV1' } }), { ok: false, why: 'failed' });
  const t = mk(resOk({ code: 0, data: { list: [] } }));
  for (const bad of [null, undefined, 7, 'x', [], { op: 'nope' }, { op: 'toString' }, { op: 'search', params: null }, { op: 'search', params: { keyword: '' } }, { op: 'video', params: {} }]) {
    const r = await t.request(bad); assert.equal(r.ok, false); assert.equal(r.why, 'failed');
  }
  assert.deepEqual(await createBilibiliTransport({ fetchImpl: async () => { throw new Error('x'); }, cookie: SECRET }).request({ op: 'home', params: {} }), { ok: false, why: 'failed' });
});

test('抖音：browserCall 优先收到 op/params；五 op 归一对齐；失败/risk 透传；不调 fetch', async () => {
  let fetchCalls = 0, got = [];
  const f = mkFetch(() => { fetchCalls += 1; return resOk({ status_code: 0 }); });
  const B = async (req) => {
    got.push(req);
    if (req.op === 'home') return { ok: true, data: { list: [dyIt] } };
    if (req.op === 'search') return { ok: true, data: { data: { aweme_list: [dyIt] } } };
    if (req.op === 'video') return { ok: true, data: { aweme_detail: dyIt } };
    if (req.op === 'comments') return { ok: true, data: { comments: [{ cid: 99, text: 't', user: { nickname: '乙' } }] } };
    return { ok: true, data: { list: [dyIt] } };
  };
  let cur = B;
  const t = createDouyinTransport({ browserCall: (r) => cur(r), fetchImpl: f.fetch });
  assert.deepEqual(await t.request({ op: 'home', params: { count: 3 } }), { ok: true, data: { list: [dyIt] } });
  assert.deepEqual(got[0], { op: 'home', params: { count: 3 } });
  assert.deepEqual(await t.request({ op: 'search', params: { keyword: '猫', count: 2 } }), { ok: true, data: { list: [dyIt] } });
  assert.deepEqual(got[1], { op: 'search', params: { keyword: '猫', count: 2 } });
  const vr = await t.request({ op: 'video', params: { aweme_id: 'dy1' } });
  assert.equal(vr.ok, true); assert.equal(vr.data.item, dyIt);
  const cr = await t.request({ op: 'comments', params: { aweme_id: 'dy1', count: 4 } });
  assert.equal(cr.ok, true); assert.equal(cr.data.comments[0].cid, 99);
  assert.equal((await t.request({ op: 'hot', params: {} })).ok, true);
  cur = async () => ({ ok: false, why: 'risk' });
  assert.deepEqual(await t.request({ op: 'home', params: {} }), { ok: false, why: 'risk' });
  cur = async () => ({ ok: false, why: 'other' });
  assert.deepEqual(await t.request({ op: 'home', params: {} }), { ok: false, why: 'failed' });
  cur = async () => { throw new Error('boom'); };
  assert.deepEqual(await t.request({ op: 'home', params: {} }), { ok: false, why: 'failed' });
  cur = async () => null;
  assert.deepEqual(await t.request({ op: 'home', params: {} }), { ok: false, why: 'failed' });
  assert.equal(fetchCalls, 0);
  assert.deepEqual(await createDouyinTransport({}).request({ op: 'home', params: {} }), { ok: false, why: 'not-configured' });
});

test('抖音 fetchImpl：URL/编码/headers；403/429 与 status_code 风控→risk；坏 JSON/抛/500→failed', async () => {
  const f = mkFetch(resOk({ status_code: 0, aweme_list: [dyIt], comments: [{ cid: 1 }], aweme_detail: dyIt }));
  const t = createDouyinTransport({ fetchImpl: f.fetch, timeoutMs: 50 });
  await t.request({ op: 'home', params: { count: 3 } });
  assert.ok(f.calls[0].url.startsWith(DOUYIN_ENDPOINTS.home + '?'));
  assert.deepEqual(qOf(f.calls[0].url), { count: '3' });
  assert.ok(f.calls[0].opts.headers['User-Agent'] && f.calls[0].opts.headers.Referer.includes('douyin.com'));
  await t.request({ op: 'search', params: { keyword: '猫 &/?', count: 2 } });
  assert.ok(f.calls[1].url.includes('keyword=' + encodeURIComponent('猫 &/?') + '&count=2'));
  await t.request({ op: 'video', params: { aweme_id: 'dy2' } });
  assert.deepEqual(qOf(f.calls[2].url), { aweme_id: 'dy2' });
  await t.request({ op: 'comments', params: { aweme_id: 'dy2', count: 4 } });
  assert.deepEqual(qOf(f.calls[3].url), { aweme_id: 'dy2', count: '4' });
  const h = await t.request({ op: 'hot', params: {} });
  assert.ok(f.calls[4].url === DOUYIN_ENDPOINTS.hot); assert.equal(h.ok, true);
  assert.equal((await t.request({ op: 'comments', params: { aweme_id: 'x' } })).data.comments[0].cid, 1);
  assert.equal((await t.request({ op: 'video', params: { aweme_id: 'x' } })).data.item.aweme_id, 'dy1');
  const mk = (fn) => createDouyinTransport({ fetchImpl: mkFetch(fn).fetch });
  for (const st of [403, 429]) assert.deepEqual(await mk({ status: st, ok: false, json: async () => ({}) }).request({ op: 'home', params: {} }), { ok: false, why: 'risk' });
  for (const code of [8, 2154, 1]) assert.deepEqual(await mk(resOk({ status_code: code, aweme_list: [dyIt] })).request({ op: 'home', params: {} }), { ok: false, why: 'risk' });
  assert.deepEqual(await mk({ status: 500, ok: false, json: async () => ({}) }).request({ op: 'home', params: {} }), { ok: false, why: 'failed' });
  assert.deepEqual(await mk({ ok: true, status: 200, json: async () => { throw new Error('bad'); } }).request({ op: 'home', params: {} }), { ok: false, why: 'failed' });
  assert.deepEqual(await mk(new Error('net')).request({ op: 'home', params: {} }), { ok: false, why: 'failed' });
  assert.deepEqual(await mk(resOk({ status_code: 0 })).request({ op: 'home', params: {} }), { ok: false, why: 'failed' });
  for (const bad of [null, { op: 'nope' }, { op: 'toString' }, { op: 'search', params: {} }, { op: 'video', params: null }]) {
    assert.equal((await t.request(bad)).why, 'failed');
  }
  const tok = 'sessionid=secret-token-209';
  const leakT = createDouyinTransport({ browserCall: async () => ({ ok: true, data: { list: [dyIt], token: tok } }) });
  noLeak(await leakT.request({ op: 'home', params: {} }), 'secret-token');
});

test('联调 createCollector：B站五 op → items；抖音五 op → items', async () => {
  const bf = mkFetch((url) => {
    if (url.includes('homepage/rcmd')) return resOk({ code: 0, data: { list: [vi] } });
    if (url.includes('ranking/v2')) return resOk({ code: 0, data: { list: [vi] } });
    if (url.includes('search/type')) return resOk({ code: 0, data: { result: [vi] } });
    if (url.includes('/x/web-interface/view')) return resOk({ code: 0, data: vi });
    return resOk({ code: 0, data: { replies: [{ rpid: 123, content: { message: '留言' }, member: { uname: '甲' } }] } });
  });
  const dg = [];
  const db = async (req) => {
    dg.push(req);
    if (req.op === 'home' || req.op === 'search' || req.op === 'hot') return { ok: true, data: { list: [dyIt] } };
    if (req.op === 'video') return { ok: true, data: { item: { ...dyIt, aweme_id: 'dy2', duration: 0 } } };
    return { ok: true, data: { comments: [{ cid: 99, text: '评'.repeat(250), user: { nickname: '乙' } }] } };
  };
  const c = createCollector({ bilibili: createBilibiliTransport({ fetchImpl: bf.fetch, cookie: SECRET }), douyin: createDouyinTransport({ browserCall: db }), now: () => NOW });
  const wantB = { id: 'BV1', source: 'bilibili', url: 'https://www.bilibili.com/video/BV1', title: '标题', author: 'UP', durationSec: 123, desc: '描述', cover: 'http://i/1.jpg' };
  const home = await c.look({ source: 'bilibili', what: 'home', limit: 3 });
  assert.deepEqual(home, { ok: true, items: [wantB] }); noLeak(home, SECRET);
  assert.equal(qOf(bf.calls[0].url).page_size, '3');
  for (const [what, args] of [['rank', { limit: 2 }], ['search', { query: '猫', limit: 5 }], ['video', { id: 'BV1' }], ['comments', { id: 'BV1', limit: 4 }]]) {
    const r = await c.look({ source: 'bilibili', what, ...args });
    assert.equal(r.ok, true, what); assert.equal(r.items.length, 1, what);
  }
  const com = await c.look({ source: 'bilibili', what: 'comments', id: 'BV1' });
  assert.equal(com.items[0].id, '123'); assert.equal(com.items[0].title, '留言');
  assert.deepEqual(qOf(bf.calls.at(-1).url), { type: '1', oid: 'BV1', pn: '1', ps: '10' });
  const dHome = await c.look({ source: 'douyin', what: 'home', limit: 3 });
  assert.deepEqual(dHome, { ok: true, items: [{ id: 'dy1', source: 'douyin', url: 'https://www.douyin.com/video/dy1', title: '文案', author: '作者', durationSec: 12.5, desc: '文案', cover: 'c' }] });
  assert.deepEqual(dg[0], { op: 'home', params: { count: 3 } });
  assert.equal((await c.look({ source: 'douyin', what: 'search', query: '猫', limit: 2 })).ok, true);
  assert.equal((await c.look({ source: 'douyin', what: 'video', id: 'dy2' })).items[0].durationSec, 0);
  const dc = await c.look({ source: 'douyin', what: 'comments', id: 'dy1', limit: 4 });
  assert.equal(dc.items[0].id, '99'); assert.equal(dc.items[0].title.length, 200);
  assert.equal((await c.look({ source: 'douyin', what: 'hot' })).ok, true);
});

test('联调：风控与失败经 collector 映射为 risk/failed', async () => {
  const riskB = createCollector({ bilibili: createBilibiliTransport({ fetchImpl: mkFetch(resOk({ code: -352, data: { list: [] } })).fetch, cookie: SECRET }), now: () => NOW });
  assert.deepEqual(await riskB.look({ source: 'bilibili', what: 'home' }), { ok: false, why: 'risk' });
  const risk429 = createCollector({ bilibili: createBilibiliTransport({ fetchImpl: mkFetch({ ok: false, status: 429, json: async () => ({}) }).fetch }), now: () => NOW });
  assert.deepEqual(await risk429.look({ source: 'bilibili', what: 'home' }), { ok: false, why: 'risk' });
  const failB = createCollector({ bilibili: createBilibiliTransport({ fetchImpl: mkFetch(new Error('net')).fetch }), now: () => NOW });
  assert.deepEqual(await failB.look({ source: 'bilibili', what: 'home' }), { ok: false, why: 'failed' });
  const riskD = createCollector({ douyin: createDouyinTransport({ browserCall: async () => ({ ok: false, why: 'risk' }) }), now: () => NOW });
  assert.deepEqual(await riskD.look({ source: 'douyin', what: 'hot' }), { ok: false, why: 'risk' });
  const failD = createCollector({ douyin: createDouyinTransport({ fetchImpl: mkFetch(resOk({ status_code: 0 })).fetch }), now: () => NOW });
  assert.deepEqual(await failD.look({ source: 'douyin', what: 'home' }), { ok: false, why: 'failed' });
});
