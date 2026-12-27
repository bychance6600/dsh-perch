// 抖音 perch_look 真采集（wire/world-runtime·C）：worlddouyin.js + plugin 默认接线。
// 注入 fake transport/fetch 覆盖 home/search/video/comments/hot；验证/未登录/坏响应/浏览器起不来 → ok:false 不冒充；只读（无点赞评论，不带 cookie 的公开 fetch 仅热榜）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply } from '../../plugin/index.js';
import { createDouyinCollector, createDouyinTransport, createDouyinMediaResolver, findDouyinBrowser, awemeIdOf, normalizeDouyinFeed, normalizeDouyinSearch, normalizeDouyinSearchApi, normalizeDouyinHot, mapDouyinDetail, douyinMediaOf, douyinInputHeaders, normalizeDouyinComments, feedScript, searchScript, searchFocusScript, itemScript, commentScript, transportUserAgent, FEED_HOME, HOT_URL, DOUYIN_UA } from '../../src/worlddouyin.js';
import { writeSettingsStore } from '../../src/settingsstore.js';
import { readEvents } from '../../src/snapshot.js';

const TMP = (t) => { const d = mkdtempSync(join(tmpdir(), 'perch-worlddouyin-')); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };
const mkCtx = (reg) => ({ webServer: { register: () => () => {} }, effect(fn) { return fn(); }, tools: { register(tool) { reg.push(tool); return () => {}; }, guard: () => () => {}, restrict: () => () => {} } });
const VID = '7300000000000000001';

function fakeTransport(over = {}) {
  const log = { nav: [], eval: [], closed: 0, started: 0 };
  const transport = {
    async start() { log.started += 1; return over.start ?? { ok: true }; },
    async navigate(url) { log.nav.push(url); return over.nav ?? { ok: true }; },
    async evaluate(expr, opts) {
      log.eval.push({ expr, opts });
      const e = String(expr);
      if (e.includes('/aweme/v1/web/tab/feed/')) {
        if (over.feed instanceof Error) throw over.feed;
        return over.feed ?? { ok: true, value: JSON.stringify({ status_code: 0, aweme_list: [
          { aweme_id: VID, desc: '推荐文案 屏蔽词', author: { nickname: '推荐作者' }, video: { duration: 37000 }, statistics: { digg_count: 456 } },
          { aweme_id: '7300000000000000002', desc: '推荐第二条', author: { nickname: '作者二' }, video: { duration: 12000 }, statistics: { digg_count: 7 } },
        ] }) };
      }
      if (e.includes('a[href*="/video/"]')) return over.search ?? { ok: true, value: JSON.stringify([{ href: '/video/7300000000000000003', txt: '合集 03:27 4.2万 一条搜索标题' }]) };
      if (e.includes('og:description')) return over.item ?? { ok: true, value: JSON.stringify({ desc: '详情文案', author: '详情作者', src: 'https://v.example/x.mp4', dur: 37 }) };
      if (e.includes('comment-item')) return over.comments ?? { ok: true, value: JSON.stringify([{ txt: '评论一', user: '甲' }, { txt: '评论二', user: '乙' }, { txt: '', user: '丙' }]) };
      return { ok: false, why: 'page-script-error' };
    },
    async close() { log.closed += 1; },
  };
  return { transport, log };
}

test('抖音采集纯函数：作品号识别、推荐流/搜索/热榜/详情/评论归一；坏返回不冒充', () => {
  assert.equal(awemeIdOf('7300000000000000001'), '7300000000000000001');
  assert.equal(awemeIdOf('https://www.douyin.com/video/7300000000000000001?from=x'), '7300000000000000001');
  assert.equal(awemeIdOf('https://www.douyin.com/?modal_id=7300000000000000001'), '7300000000000000001');
  assert.equal(awemeIdOf('https://v.douyin.com/abc/'), null); assert.equal(awemeIdOf('123'), null); assert.equal(awemeIdOf(''), null); assert.equal(awemeIdOf(null), null);
  const feed = normalizeDouyinFeed(JSON.stringify({ aweme_list: [{ aweme_id: VID, desc: '文案', author: { nickname: '甲' }, video: { duration: 37000 }, statistics: { digg_count: 456 } }, { aweme_id: 'bad' }, null] }));
  assert.equal(feed.length, 1); assert.deepEqual([feed[0].id, feed[0].source, feed[0].url, feed[0].title, feed[0].author, feed[0].durationSec, feed[0].likes, feed[0].extra.likes], [VID, 'douyin', `https://www.douyin.com/video/${VID}`, '文案', '甲', 37, 456, 456]);
  assert.equal(feed[0].cover, null, '不伪造封面');
  const feed2 = normalizeDouyinFeed({ aweme_list: [
    { aweme_id: '7300000000000000005', desc: '', author: { nickname: '无文案作者' } },
    { aweme_id: '7300000000000000006', desc: '直播占位', author: null, cell_room: { room_id: '1' } },
    { aweme_id: '7300000000000000007', desc: '推广', author: { nickname: '广' }, is_ads: 1 },
    { aweme_id: '7300000000000000008', desc: '无作者', author: { nickname: '' } },
  ] });
  assert.deepEqual(feed2.map((x) => [x.id, x.title, x.author]), [['7300000000000000005', '无文案作者的视频', '无文案作者']], '占位卡/无作者跳过；空文案用作者回退');
  const api = normalizeDouyinSearchApi(JSON.stringify({ status_code: 0, data: [
    { type: 1, aweme_info: { aweme_id: '7300000000000000009', desc: '接口搜索', author: { nickname: '搜作者' } } },
    { type: 6, aweme_info: { aweme_id: '7300000000000000012', desc: '', author: null, cell_room: {} } },
  ] }));
  assert.deepEqual(api.map((x) => [x.id, x.title, x.author, x.extra.kind]), [['7300000000000000009', '接口搜索', '搜作者', 'douyin-search']]);
  const stream = '1378b ' + JSON.stringify({ status_code: 0, data: [{ type: 1, aweme_info: { aweme_id: '7300000000000000010', desc: '流式一', author: { nickname: '流作者' } } }] }) + ' 0a {"ack":1} 20 ' + JSON.stringify({ status_code: 0, data: [{ type: 1, aweme_info: { aweme_id: '7300000000000000011', desc: '流式二', author: { nickname: '流作者二' } } }] });
  assert.deepEqual(normalizeDouyinSearchApi(stream).map((x) => [x.id, x.title]), [['7300000000000000010', '流式一'], ['7300000000000000011', '流式二']], 'stream 多块 JSON 也能取');
  assert.deepEqual(normalizeDouyinSearchApi({ status_code: 0, aweme_list: [{ aweme_id: '7300000000000000013', desc: '顶层列表', author: { nickname: '列表作者' } }] }).map((x) => x.id), ['7300000000000000013'], '顶层 aweme_list 也能取');
  assert.equal(normalizeDouyinSearchApi('not json'), null);
  assert.equal(normalizeDouyinFeed('<html>验证码</html>'), null); assert.equal(normalizeDouyinFeed({ status_code: 0 }), null); assert.equal(normalizeDouyinFeed({ aweme_list: [] }).length, 0); assert.equal(normalizeDouyinFeed(null), null);
  const sr = normalizeDouyinSearch(JSON.stringify([{ href: '/video/7300000000000000003', txt: '合集 03:27 4.2万 一条搜索标题' }, { href: '/video/7300000000000000003', txt: '重复' }, { href: '/user/123', txt: '用户' }]));
  assert.deepEqual(sr.map((x) => [x.id, x.title, x.author, x.durationSec]), [['7300000000000000003', '一条搜索标题', '', null]]);
  assert.equal(normalizeDouyinSearch('not json'), null); assert.equal(normalizeDouyinSearch({}), null);
  const hot = normalizeDouyinHot({ data: { word_list: [{ word: '热词一', hot_value: 123, position: 1 }, { word: '热词一' }, { word: '热词二' }] } });
  assert.deepEqual(hot.map((x) => [x.id, x.title, x.extra.rank]), [['dy-hot:1', '热词一', 1], ['dy-hot:2', '热词二', 2]]);
  assert.equal(hot[1].extra.hot, 0, '缺热度字段如实为 0，不编热度');
  assert.deepEqual(normalizeDouyinHot({ word_list: [{ word: '老接口词' }] }).map((x) => x.title), ['老接口词']);
  assert.equal(normalizeDouyinHot('<html>'), null); assert.equal(normalizeDouyinHot({}), null);
  // 详情脚本：结构化（对象或 JSON 字符串）；空壳 → null
  const det = mapDouyinDetail(JSON.stringify({ desc: ' 详 情 ', author: '作者', src: 'https://x/v.mp4', dur: 37.4 }), VID);
  assert.deepEqual([det.id, det.title, det.author, det.durationSec, det.extra.hasVideoSrc], [VID, '详 情', '作者', 37, true]);
  assert.equal(mapDouyinDetail({}, VID), null); assert.equal(mapDouyinDetail('bad', VID), null);
  const cm = normalizeDouyinComments(JSON.stringify([{ txt: '评论一', user: '甲' }, { txt: '评论一', user: '甲' }, { txt: '  ', user: '乙' }]), VID);
  assert.equal(cm.length, 2); assert.equal(cm[0].id, cm[1].id, '同一 user+txt 同一 id（去重）'); assert.ok(cm[0].id.startsWith(`dy-comment:${VID}:`)); assert.equal(cm[0].url, undefined, '评论不共用视频 URL');
  assert.equal(normalizeDouyinComments('bad', VID), null); assert.equal(normalizeDouyinComments([], VID).length, 0);
  assert.ok(feedScript(6).includes('/aweme/v1/web/tab/feed/') && feedScript(6).includes('credentials:\'include\'')); assert.ok(feedScript(6).includes('count=6'));
  assert.ok(feedScript(6, 3).includes('refresh_index=3')); assert.ok(searchFocusScript().includes('searchbar-input'));
  assert.ok(searchScript(4).includes('a[href*="/video/"]')); assert.ok(itemScript().includes('video-desc')); assert.ok(commentScript(3).includes('comment-item'));
  assert.deepEqual(findDouyinBrowser('C:/definitely/not/here.exe', 'win32'), '');
  assert.equal(transportUserAgent({}), DOUYIN_UA, 'headless 采集默认覆盖 HeadlessChrome UA');
  assert.equal(transportUserAgent({ headless: false }), '', '可见登录窗口不覆盖 UA');
});

test('抖音采集器：home/search/video/comments 走浏览器只读；hot 走公开 fetch；返回真实映射；每次关闭浏览器', async () => {
  const { transport, log } = fakeTransport();
  const collector = createDouyinCollector({ transport, sleep: async () => {}, waitMs: 0, searchRetryMs: 0 });
  // home
  let r = await collector({ source: 'douyin', what: 'home', limit: 5 });
  assert.equal(r.ok, true); assert.deepEqual(r.items.map((x) => x.id), [VID, '7300000000000000002']);
  assert.deepEqual([r.items[0].title, r.items[0].author, r.items[0].durationSec, r.items[0].likes, r.items[0].url, r.items[0].views], ['推荐文案 屏蔽词', '推荐作者', 37, 456, `https://www.douyin.com/video/${VID}`, undefined]);
  assert.equal(log.nav.at(-1), FEED_HOME); assert.equal(log.eval.at(-1).opts.awaitPromise, true);
  // search
  r = await collector({ source: 'douyin', what: 'search', query: '猫', limit: 4 });
  assert.equal(r.ok, true); assert.deepEqual(r.items.map((x) => [x.id, x.title]), [['7300000000000000003', '一条搜索标题']]);
  assert.ok(log.nav.at(-1).startsWith('https://www.douyin.com/search/')); assert.ok(log.nav.at(-1).includes('type=video'));
  // video
  r = await collector({ source: 'douyin', what: 'video', id: 'https://www.douyin.com/video/7300000000000000004?x=1', limit: 3 });
  assert.equal(r.ok, true); assert.deepEqual(r.items.map((x) => [x.id, x.title, x.author, x.durationSec, x.extra.hasVideoSrc]), [['7300000000000000004', '详情文案', '详情作者', 37, true]]);
  assert.equal(log.nav.at(-1), 'https://www.douyin.com/video/7300000000000000004');
  // comments
  r = await collector({ source: 'douyin', what: 'comments', id: VID, limit: 5 });
  assert.equal(r.ok, true); assert.deepEqual(r.items.map((x) => x.title), ['评论一', '评论二']); assert.equal(new Set(r.items.map((x) => x.id)).size, 2);
  assert.ok(r.items[0].id.includes(VID)); assert.equal(r.items[0].url, undefined);
  assert.equal(log.started, 4); assert.equal(log.closed, 4, '每次采集结束都关浏览器');
  // hot：公开 fetch，不带 cookie，普通 UA + referer
  const calls = [];
  const hotFetch = async (url, init) => { calls.push({ url, headers: { ...(init.headers || {}) } }); if (String(url).startsWith(HOT_URL)) throw new Error('net'); return { ok: true, status: 200, text: async () => JSON.stringify({ word_list: [{ word: '老接口热词' }] }) }; };
  r = await createDouyinCollector({ fetchImpl: hotFetch, sleep: async () => {}, waitMs: 0 })({ source: 'douyin', what: 'hot', limit: 4 });
  assert.equal(r.ok, true); assert.deepEqual(r.items.map((x) => x.title), ['老接口热词']);
  assert.equal(calls.length, 2, '第一个口失败 → 备用口'); assert.ok(calls.every((c) => c.headers['user-agent'] === DOUYIN_UA && c.headers.referer === 'https://www.douyin.com/' && !Object.keys(c.headers).some((k) => k.toLowerCase() === 'cookie')));
});

test('抖音采集器：搜索直开搜索页，抓新版 search/item 与旧版 general/search 响应；推荐流跳过占位卡并多批补足', async () => {
  const log = { nav: [], closed: 0 };
  const mk = (part, payload) => ({
    async start() { return { ok: true }; },
    async navigate(url) { log.nav.push(url); return { ok: true }; },
    async evaluate() { return { ok: false }; },
    async responseBodies(p) { return p === part ? [payload] : []; },
    async close() { log.closed += 1; },
  });
  const newBody = JSON.stringify({ status_code: 0, data: [{ type: 1, aweme_info: { aweme_id: '7300000000000000020', desc: '新版搜索', author: { nickname: '搜作者' } } }] });
  let r = await createDouyinCollector({ transport: mk('/aweme/v1/web/search/item/', newBody), sleep: async () => {}, waitMs: 0, searchRetryMs: 0 })({ source: 'douyin', what: 'search', query: '猫', limit: 4 });
  assert.deepEqual([r.ok, r.items.map((x) => [x.id, x.title, x.author]), log.nav, log.closed], [true, [['7300000000000000020', '新版搜索', '搜作者']], ['https://www.douyin.com/search/%E7%8C%AB?type=video'], 1]);
  const oldBody = '1378b ' + JSON.stringify({ status_code: 0, data: [{ type: 1, aweme_info: { aweme_id: '7300000000000000021', desc: '旧版搜索', author: { nickname: '旧作者' } } }] });
  r = await createDouyinCollector({ transport: mk('/aweme/v1/web/general/search/', oldBody), sleep: async () => {}, waitMs: 0, searchRetryMs: 0 })({ source: 'douyin', what: 'search', query: '猫', limit: 4 });
  assert.deepEqual([r.ok, r.items.map((x) => [x.id, x.title])], [true, [['7300000000000000021', '旧版搜索']]]);
  let call = 0;
  const t2 = {
    async start() { return { ok: true }; }, async navigate() { return { ok: true }; }, async close() {},
    async evaluate(expr) {
      if (!String(expr).includes('/aweme/v1/web/tab/feed/')) return { ok: false };
      call += 1;
      if (call === 1) return { ok: true, value: JSON.stringify({ aweme_list: [{ aweme_id: '7300000000000000030', desc: '一', author: { nickname: '甲' } }, { aweme_id: '7713590233228380955', desc: '', author: null, cell_room: {} }] }) };
      return { ok: true, value: JSON.stringify({ aweme_list: [{ aweme_id: '7300000000000000030', desc: '一', author: { nickname: '甲' } }, { aweme_id: '7300000000000000031', desc: '', author: { nickname: '乙' } }] }) };
    },
  };
  r = await createDouyinCollector({ transport: t2, sleep: async () => {}, waitMs: 0 })({ source: 'douyin', what: 'home', limit: 2 });
  assert.deepEqual([r.ok, r.items.map((x) => [x.id, x.title]), call], [true, [['7300000000000000030', '一'], ['7300000000000000031', '乙的视频']], 2]);
});

test('抖音采集器：搜索首屏空会等一会重试一次；浏览器起不来/验证码/未登录/空结果/页面失败/参数错 → ok:false 不冒充，且总会 close', async () => {
  // 搜索重试：第一次空，第二次有结果
  let n = 0; const log = { eval: 0, closed: 0 };
  const retry = { async start() { return { ok: true }; }, async navigate() { return { ok: true }; }, async evaluate(expr) { log.eval += 1; if (!String(expr).includes('a[href*="/video/"]')) return { ok: false, why: 'unexpected' }; n += 1; if (n === 1) return { ok: true, value: '[]' }; return { ok: true, value: JSON.stringify([{ href: `/video/${VID}`, txt: '第二次出来' }]) }; }, async close() { log.closed += 1; } };
  let r = await createDouyinCollector({ transport: retry, sleep: async () => {}, waitMs: 0, searchRetryMs: 1 })({ source: 'douyin', what: 'search', query: '猫' });
  assert.deepEqual([r.ok, r.items.map((x) => x.title), log.eval, log.closed], [true, ['第二次出来'], 2, 1]);
  // start 失败（没浏览器）→ 该 why 透传，不 navigate/evaluate，close 仍被调（若 transport 给了 close；这里我们只在 created 后 finally close）
  let closed = 0;
  const noBrowser = { async start() { return { ok: false, why: 'no-browser' }; }, async navigate() { throw new Error('不该导航'); }, async evaluate() { throw new Error('不该求值'); }, async close() { closed += 1; } };
  r = await createDouyinCollector({ transport: noBrowser, sleep: async () => {} })({ source: 'douyin', what: 'home' });
  assert.deepEqual([r.ok, r.why, closed], [false, 'no-browser', 1]);
  // 验证码/未登录：feed 返回 HTML 或没有 aweme_list → verify-or-login
  for (const value of ['<html>验证码</html>', JSON.stringify({ status_code: 0, data: {} }), JSON.stringify({ user_list: [] })]) {
    const { transport, log: lg } = fakeTransport({ feed: { ok: true, value } });
    r = await createDouyinCollector({ transport, sleep: async () => {}, waitMs: 0 })({ source: 'douyin', what: 'home' });
    assert.deepEqual([r.ok, r.why, lg.closed], [false, 'verify-or-login', 1], value.slice(0, 30));
  }
  // 空推荐 → empty（ok:true items:[] 不冒充）
  { const { transport } = fakeTransport({ feed: { ok: true, value: JSON.stringify({ aweme_list: [] }) } });
    r = await createDouyinCollector({ transport, sleep: async () => {}, waitMs: 0 })({ source: 'douyin', what: 'home' });
    assert.deepEqual([r.ok, r.why], [false, 'empty']); }
  // evaluate 抛错/返回 ok:false → page-failed；navigate 失败 → navigate-failed
  { const { transport, log: lg } = fakeTransport({ feed: new Error('eval boom') });
    r = await createDouyinCollector({ transport, sleep: async () => {}, waitMs: 0 })({ source: 'douyin', what: 'home' });
    assert.deepEqual([r.ok, r.why, lg.closed], [false, 'page-failed', 1]); }
  { const { transport, log: lg } = fakeTransport({ feed: { ok: false, why: 'evaluate-failed' } });
    r = await createDouyinCollector({ transport, sleep: async () => {}, waitMs: 0 })({ source: 'douyin', what: 'home' });
    assert.deepEqual([r.ok, r.why, lg.closed], [false, 'page-failed', 1]); }
  { const { transport, log: lg } = fakeTransport({ nav: { ok: false, why: 'navigate-failed' } });
    r = await createDouyinCollector({ transport, sleep: async () => {}, waitMs: 0 })({ source: 'douyin', what: 'search', query: '猫' });
    assert.deepEqual([r.ok, r.why, lg.closed, lg.eval.length], [false, 'navigate-failed', 1, 0]); }
  // video DOM 空壳 → empty；comments 没有评论 → empty；search 重试后仍空 → empty
  { const { transport } = fakeTransport({ item: { ok: true, value: JSON.stringify({ desc: '', author: '', src: '', dur: 0 }) } });
    r = await createDouyinCollector({ transport, sleep: async () => {}, waitMs: 0 })({ source: 'douyin', what: 'video', id: VID });
    assert.deepEqual([r.ok, r.why], [false, 'empty']); }
  { const { transport } = fakeTransport({ comments: { ok: true, value: JSON.stringify([]) } });
    r = await createDouyinCollector({ transport, sleep: async () => {}, waitMs: 0 })({ source: 'douyin', what: 'comments', id: VID });
    assert.deepEqual([r.ok, r.why], [false, 'empty']); }
  { const { transport } = fakeTransport({ search: { ok: true, value: '[]' } });
    r = await createDouyinCollector({ transport, sleep: async () => {}, waitMs: 0, searchRetryMs: 0 })({ source: 'douyin', what: 'search', query: '猫' });
    assert.deepEqual([r.ok, r.why], [false, 'empty']); }
  // 参数错 / 无 profile / 无 transport
  const { transport: t } = fakeTransport();
  const c = createDouyinCollector({ transport: t, sleep: async () => {}, waitMs: 0, searchRetryMs: 0 });
  assert.deepEqual([(await c({ source: 'douyin', what: 'rank' })).why, (await c({ source: 'douyin', what: 'search', query: ' ' })).why, (await c({ source: 'douyin', what: 'video', id: 'bad' })).why, (await c({ source: 'douyin', what: 'comments', id: 'x' })).why], ['bad-args', 'bad-args', 'bad-args', 'bad-args']);
  assert.deepEqual((await createDouyinCollector({ fetchImpl: async () => ({ ok: false, status: 500 }), sleep: async () => {} })({ source: 'douyin', what: 'home' })).why, 'no-profile-dir');
  assert.deepEqual((await createDouyinCollector({ profileDir: 'x', transportFactory: () => null })({ source: 'douyin', what: 'home' })).why, 'no-transport');
  // 热榜两口都失败 → empty
  assert.deepEqual((await createDouyinCollector({ fetchImpl: async () => ({ ok: true, status: 200, text: async () => '<html>' }), sleep: async () => {} })({ source: 'douyin', what: 'hot' })).why, 'empty');
  // 真 transport：没浏览器/空 profile → 明确失败（不启动进程、不造假）
  assert.deepEqual(await createDouyinTransport({ browserPath: 'C:/definitely/not/here.exe', profileDir: 'x' }).start(), { ok: false, why: 'no-browser' });
  assert.deepEqual(await createDouyinTransport({ profileDir: '' }).start(), { ok: false, why: 'no-profile-dir' });
});

test('plugin 默认 look 接抖音采集器：home 成功经 lookintake 入账 see/see world+untrusted（黑名单生效）；start 失败 → collect-failed 不记账不扣配额', async (t) => {
  const d = TMP(t); const file = join(d, 'events.jsonl');
  assert.equal(writeSettingsStore({ root: d, patch: { world: { worldEnabled: true, dailyQuota: 6, windowStart: '00:00', windowEnd: '00:00', blacklistKeywords: ['屏蔽'] } } }).ok, true);
  let mode = 'ok'; const log = { started: 0, closed: 0, nav: [] };
  const factory = () => ({
    async start() { log.started += 1; return mode === 'down' ? { ok: false, why: 'no-browser' } : { ok: true }; },
    async navigate(url) { log.nav.push(url); return { ok: true }; },
    async evaluate(expr) {
      if (String(expr).includes('/aweme/v1/web/tab/feed/')) return { ok: true, value: JSON.stringify({ aweme_list: [
        { aweme_id: VID, desc: '推荐文案 屏蔽词', author: { nickname: '推荐作者' }, video: { duration: 37000 }, statistics: { digg_count: 456 } },
        { aweme_id: '7300000000000000002', desc: '抖音留下的一条', author: { nickname: '作者二' }, video: { duration: 120000 }, statistics: { digg_count: 7 } },
      ] }) };
      return { ok: false, why: 'page-script-error' };
    },
    async close() { log.closed += 1; },
  });
  const reg = [];
  apply(mkCtx(reg), { settingsRoot: d, ledgerFile: file, capabilities: {}, lookState: { day: new Date().toLocaleDateString('en-CA'), used: 0, riskUntil: 0, riskHalved: false }, fetchImpl: async () => ({ ok: false, status: 500 }), douyinTransportFactory: factory });
  const look = reg.find((x) => x.name === 'perch_look');
  let r = await look.execute({ source: 'douyin', what: 'home', limit: 5 }, { callId: 'dy-1' });
  assert.equal(r.ok, true); assert.deepEqual(r.items.map((x) => x.id), ['7300000000000000002'], '「屏蔽」关键词那条被滤掉');
  assert.equal(r.state.used, 1); assert.equal(log.started, 1); assert.equal(log.closed, 1);
  let evs = readEvents(file); assert.equal(evs.length, 1);
  assert.deepEqual([evs[0].type, evs[0].action, evs[0].source, evs[0].taint], ['see', 'see', { kind: 'world', person_id: null }, 'untrusted']);
  assert.ok(evs[0].tags.includes('host-see') && evs[0].tags.includes('look') && evs[0].tags.includes('untrusted'));
  assert.ok(evs[0].body.startsWith('[look] source=douyin what=home n=1') && evs[0].body.includes('抖音留下的一条') && !evs[0].body.includes('屏蔽词'));
  // 浏览器起不来 → collect-failed，不记账、不扣配额（used 仍 1）
  mode = 'down';
  r = await look.execute({ source: 'douyin', what: 'home' }, { callId: 'dy-2' });
  assert.deepEqual([r.ok, r.why, r.state, readEvents(file).length], [false, 'collect-failed', undefined, 1]);
  assert.equal(log.started, 2); assert.equal(log.closed, 2);
  // 下一次成功（换一条新的）used=2
  mode = 'ok';
  r = await look.execute({ source: 'douyin', what: 'home', limit: 1 }, { callId: 'dy-3' });
  assert.equal(r.ok, true); assert.equal(r.state.used, 2);
});

test('plugin 默认 look 抖音搜索走新版 search/item 响应（不再 collect-failed）', async (t) => {
  const d = TMP(t); const file = join(d, 'events.jsonl');
  assert.equal(writeSettingsStore({ root: d, patch: { world: { worldEnabled: true, dailyQuota: 6, windowStart: '00:00', windowEnd: '00:00' } } }).ok, true);
  const body = JSON.stringify({ status_code: 0, data: [{ type: 1, aweme_info: { aweme_id: VID, desc: '新版接口搜到', author: { nickname: '搜作者' }, video: { duration: 120000 } } }] });
  const log = { nav: [], closed: 0 };
  const factory = () => ({
    async start() { return { ok: true }; },
    async navigate(url) { log.nav.push(url); return { ok: true }; },
    async evaluate() { return { ok: false }; },
    async responseBodies(part) { return part === '/aweme/v1/web/search/item/' ? [body] : []; },
    async close() { log.closed += 1; },
  });
  const reg = [];
  apply(mkCtx(reg), { settingsRoot: d, ledgerFile: file, capabilities: {}, lookState: { day: new Date().toLocaleDateString('en-CA'), used: 0, riskUntil: 0, riskHalved: false }, fetchImpl: async () => ({ ok: false, status: 500 }), douyinTransportFactory: factory });
  const look = reg.find((x) => x.name === 'perch_look');
  const r = await look.execute({ source: 'douyin', what: 'search', query: '猫', limit: 4 }, { callId: 'dy-search-1' });
  assert.equal(r.ok, true); assert.deepEqual(r.items.map((x) => [x.id, x.title, x.author]), [[VID, '新版接口搜到', '搜作者']]);
  assert.ok(log.nav.at(-1).startsWith('https://www.douyin.com/search/') && log.nav.at(-1).includes('type=video'));
  assert.equal(log.closed, 1);
});


test('抖音媒体翻译纯函数：详情 JSON 取直链/时长/标题作者；直链优先、协议相对补齐、id 不符/无流不冒充', () => {
  const detail = { aweme_detail: {
    aweme_id: VID, desc: ' 电影 解读 ', author: { nickname: ' 作者 ' }, duration: 652040,
    video: {
      play_addr: { url_list: ['https://www.douyin.com/aweme/v1/play/?video_id=1', '//v11-weba.douyinvod.com/a/b?k=1'] },
      download_addr: { url_list: ['https://v26-web.douyinvod.com/watermark'] },
      bit_rate: [{ play_addr: { url_list: ['https://v26-web.douyinvod.com/low'] } }],
    },
  } };
  const m = douyinMediaOf(JSON.stringify(detail), VID);
  assert.deepEqual([m.id, m.streamUrl, m.durationSec, m.title, m.author], [VID, 'https://v11-weba.douyinvod.com/a/b?k=1', 652.04, '电影 解读', '作者']);
  assert.equal(douyinMediaOf(JSON.stringify(detail), '7300000000000000999'), null, '作品号对不上不认');
  assert.equal(douyinMediaOf({ aweme_detail: { aweme_id: VID, video: { play_addr: { url_list: ['blob:https://www.douyin.com/x'] } } } }, VID), null, 'blob 不算流');
  const onlyGeneric = douyinMediaOf({ aweme_detail: { aweme_id: VID, video: { play_addr: { url_list: ['https://www.douyin.com/aweme/v1/play/?video_id=9'] } } } }, VID);
  assert.equal(onlyGeneric.streamUrl, 'https://www.douyin.com/aweme/v1/play/?video_id=9', '只有通用口时也保留');
  assert.equal(douyinMediaOf('not json', VID), null); assert.equal(douyinMediaOf({}, VID), null);
  const h = douyinInputHeaders([{ name: 'sessionid', value: 'fake-dy-cookie', domain: '.douyin.com' }, { name: 'other', value: 'no', domain: '.example.com' }, { name: 'bad', value: 'a\r\nX: y', domain: '.bytedance.com' }]);
  assert.ok(h.includes('Referer: https://www.douyin.com/') && h.includes(`User-Agent: ${DOUYIN_UA}`));
  assert.ok(h.includes('Cookie: sessionid=fake-dy-cookie') && !h.includes('other=no'));
  assert.ok(!h.includes('\r\nX: y'), 'cookie 值里的换行被清掉');
});

test('抖音媒体翻译器：导航详情 → 轮询 detail 响应 → 返回流/请求头 → 每次关浏览器；失败明确不冒充', async () => {
  const detail = JSON.stringify({ aweme_detail: {
    aweme_id: VID, desc: '详情标题', author: { nickname: '详情作者' }, duration: 37000,
    video: { play_addr: { url_list: ['https://v11-weba.douyinvod.com/x/y?k=1'] } },
  } });
  const log = { started: 0, closed: 0, nav: [], reads: 0 };
  let calls = 0;
  const transport = {
    async start() { log.started += 1; return { ok: true }; },
    async navigate(u) { log.nav.push(u); return { ok: true }; },
    async responseBodies(part) { log.reads += 1; return part === '/aweme/v1/web/aweme/detail/' && calls++ >= 1 ? [detail] : []; },
    async cookies() { return { ok: true, cookies: [{ name: 'sessionid', value: 'fake-cookie', domain: '.douyin.com' }] }; },
    async close() { log.closed += 1; },
  };
  const resolve = createDouyinMediaResolver({ transport, waitMs: 50, pollMs: 1, sleep: () => new Promise((r) => setTimeout(r, 1)) });
  let r = await resolve(`https://www.douyin.com/video/${VID}?from=1`);
  assert.deepEqual([r.ok, r.label, r.id, r.streamUrl, r.durationSec, r.title, r.author], [true, '抖音视频', VID, 'https://v11-weba.douyinvod.com/x/y?k=1', 37, '详情标题', '详情作者']);
  assert.ok(r.inputHeaders.includes('Referer: https://www.douyin.com/') && r.inputHeaders.includes('Cookie: sessionid=fake-cookie'));
  assert.deepEqual([log.nav.at(-1), log.closed, log.reads >= 2], [`https://www.douyin.com/video/${VID}`, 1, true], '导航后轮询到响应再关浏览器');
  // 非抖音链接不启动 transport
  r = await resolve('https://example.com/video/123');
  assert.deepEqual([r.ok, r.why], [false, 'unsupported']); assert.equal(log.started, 1);
  // 无 detail / 有 detail 但无流 / 启动失败 / 导航失败 → 明确失败且关闭
  const mk = (over) => { const l = { closed: 0 }; return { l, t: { async start() { return over.start ?? { ok: true }; }, async navigate() { return over.nav ?? { ok: true }; }, async responseBodies() { return over.bodies ?? []; }, async close() { l.closed += 1; } } }; };
  const e1 = mk({ bodies: [] }); r = await createDouyinMediaResolver({ transport: e1.t, waitMs: 0 })(`https://www.douyin.com/video/${VID}`);
  assert.deepEqual([r.ok, r.why], [false, 'empty']); assert.equal(e1.l.closed, 1);
  const e2 = mk({ bodies: [JSON.stringify({ aweme_detail: { aweme_id: VID, video: {} } })] }); r = await createDouyinMediaResolver({ transport: e2.t, waitMs: 0 })(`https://www.douyin.com/video/${VID}`);
  assert.deepEqual([r.ok, r.why], [false, 'no-stream']); assert.equal(e2.l.closed, 1);
  const e3 = mk({ start: { ok: false, why: 'no-browser' } }); r = await createDouyinMediaResolver({ transport: e3.t, waitMs: 0 })(`https://www.douyin.com/video/${VID}`);
  assert.deepEqual([r.ok, r.why], [false, 'no-browser']); assert.equal(e3.l.closed, 1);
  const e4 = mk({ nav: { ok: false } }); r = await createDouyinMediaResolver({ transport: e4.t, waitMs: 0 })(`https://www.douyin.com/video/${VID}`);
  assert.deepEqual([r.ok, r.why], [false, 'navigate-failed']); assert.equal(e4.l.closed, 1);
});

test('plugin 接线：perch_watch 遇到抖音链接走翻译器→通用故事板；流地址/cookie 不进文本和账本', async (t) => {
  const d = TMP(t); const file = join(d, 'events.jsonl');
  const dummyFfmpeg = join(d, 'ffmpeg.exe'); writeFileSync(dummyFfmpeg, '');
  const STREAM = 'https://v11-weba.douyinvod.com/secret-stream?k=1';
  const detail = JSON.stringify({ aweme_detail: {
    aweme_id: VID, desc: '电影英雄详细解读', author: { nickname: '李牧' }, duration: 652040,
    video: { play_addr: { url_list: [STREAM] } },
  } });
  const log = { started: 0, closed: 0 };
  const factory = () => ({
    async start() { log.started += 1; return { ok: true }; },
    async navigate() { return { ok: true }; },
    async responseBodies() { return [detail]; },
    async cookies() { return { ok: true, cookies: [{ name: 'sessionid', value: 'fake-dy-cookie', domain: '.douyin.com' }] }; },
    async close() { log.closed += 1; },
  });
  const ref = { attachmentId: 'att-dy', mediaType: 'image/jpeg', bytes: 4, width: 658, height: 498 };
  const extractCalls = [];
  const reg = [];
  const ctx = {
    webServer: { register: () => () => {} }, effect(fn) { return fn(); },
    get(name) {
      if (name === 'attachments') return { saveImage: async () => ref };
      if (name === 'llm') return { resolveModelInfo: async () => ({ inputModalities: ['image', 'text'] }) };
      return undefined;
    },
    tools: { register(tool) { reg.push(tool); return () => {}; }, guard: () => () => {}, restrict: () => () => {} },
  };
  apply(ctx, {
    settingsRoot: d, ledgerFile: file, capabilities: { web: true }, budgetOk: true, authorized: true, workspaceRoot: d,
    env: { DSH_ROOST_FFMPEG: dummyFfmpeg }, douyinTransportFactory: factory,
    extractStoryboardImpl: async (o) => {
      extractCalls.push(o);
      return { ok: true, image: { bytes: Buffer.from([7, 7, 7, 7]), mediaType: 'image/jpeg', width: 658, height: 498, name: 'sb.jpg' },
        cells: [{ cell: 1, frameNo: 1, t: 30, timecode: '00:30' }], grid: { cols: 1, rows: 1 }, missingCells: [] };
    },
  });
  const watch = reg.find((x) => x.name === 'perch_watch');
  const r = await watch.execute({ url: `https://www.douyin.com/video/${VID}`, frames: 1 }, { callId: 'dy-watch-1', agent: { options: { provider: 'p', model: 'm' } } });
  assert.equal(r.ok, true); assert.equal(r.hasVisual, true);
  assert.deepEqual(r.images, [ref]);
  assert.equal(extractCalls.length, 1);
  assert.equal(extractCalls[0].input, STREAM);
  assert.equal(extractCalls[0].durationSec, 652.04);
  assert.ok(extractCalls[0].inputHeaders.includes('Referer: https://www.douyin.com/') && extractCalls[0].inputHeaders.includes('Cookie: sessionid=fake-dy-cookie'));
  assert.ok(r.text.includes('【抖音视频】电影英雄详细解读 — 李牧（' + VID + '）') && r.text.includes('【画面故事板】1 格') && r.text.includes('只看画面'));
  assert.ok(!JSON.stringify(r).includes(STREAM) && !JSON.stringify(r).includes('fake-dy-cookie'), '流地址和 cookie 不对外暴露');
  assert.deepEqual([log.started, log.closed], [1, 1]);
  const evs = readEvents(file);
  assert.equal(evs.length, 1);
  assert.ok(evs[0].body.includes('【抖音视频】') && !evs[0].body.includes(STREAM) && !evs[0].body.includes('fake-dy-cookie'));
});

test('抖音采集器：搜索先走首页搜索框（直开 /search 会被验证码拦），抓 general/search 响应', async () => {
  const log = { nav: [], eval: [], insert: [], enter: 0, closed: 0 };
  const payload = '1f07e\r\n' + JSON.stringify({ status_code: 0, data: [{ type: 1, aweme_info: { aweme_id: '7300000000000000022', desc: '首页搜索', author: { nickname: '搜作者' } } }] });
  const tr = {
    async start() { return { ok: true }; },
    async navigate(u) { log.nav.push(u); return { ok: true }; },
    async evaluate(expr) { const e = String(expr); log.eval.push(e); if (e.includes('searchbar-input')) return { ok: true, value: 'focused' }; if (e.includes('location.href')) return { ok: true, value: 'https://www.douyin.com/root/search/%E7%8C%AB?type=general' }; return { ok: false }; },
    async insertText(text) { log.insert.push(text); return { ok: true }; },
    async pressEnter() { log.enter += 1; return { ok: true }; },
    async responseBodies(part) { return part.includes('/aweme/v1/web/general/search/') ? [payload] : []; },
    async close() { log.closed += 1; },
  };
  const r = await createDouyinCollector({ transport: tr, sleep: async () => {}, waitMs: 0, searchRetryMs: 0 })({ source: 'douyin', what: 'search', query: '猫', limit: 4 });
  assert.deepEqual([r.ok, r.items.map((x) => [x.id, x.title, x.author])], [true, [['7300000000000000022', '首页搜索', '搜作者']]]);
  assert.equal(log.nav[0], FEED_HOME); assert.equal(log.nav.some((u) => u.includes('/search/')), false, '不走直开 /search（会撞验证码）');
  assert.deepEqual(log.insert, ['猫']); assert.equal(log.enter, 1); assert.equal(log.closed, 1);
});
